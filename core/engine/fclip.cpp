// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "fclip.h"
#include "js.h"

namespace td {

namespace {
constexpr int kKeep = 30 * 60000, kLooks = 10, kLook = 80, kSettle = 500;
constexpr size_t kItems = 1000;

std::vector<std::string> split(const std::string &s, char by) {
  std::vector<std::string> o;
  for (size_t at = 0;;) {
    const size_t e = s.find(by, at);
    o.push_back(s.substr(at, e - at));
    if (e == std::string::npos) return o;
    at = e + 1;
  }
}
std::string cut(const std::string &title) { // fclip.js short
  size_t a = 0, e = title.size();
  while (a < e && uint8_t(title[a]) <= ' ') a++;
  while (e > a && uint8_t(title[e - 1]) <= ' ') e--;
  const std::string t = title.substr(a, e - a);
  return js::length(t) > 40 ? js::cut(t, 39) + "…" : t;
}
Json counted(double n, const char *one, const char *many) { return Json{{"key", n == 1 ? one : many}, {"vars", Json{{"count", n}}}}; }
Json pasted(double n) { return counted(n, "Pasted {count} file", "Pasted {count} files"); }
std::string named(const Json &x) { return js::truthy(x) ? js::cut(js::str(x), 200) : ""; }
std::string replaced(std::string s, const std::string &what, const std::string &by) {
  const size_t at = s.find(what);
  return at == std::string::npos ? s : s.replace(at, what.size(), by);
}
} // namespace

// ---- the shortcuts while driving ----

FileKeys::Keys FileKeys::keys(const std::string &accelerator) {
  auto parts = split(accelerator, '+');
  std::string key = std::move(parts.back());
  parts.pop_back();
  std::sort(parts.begin(), parts.end());
  return {std::move(key), std::move(parts)};
}
void FileKeys::set(const Json &files) {
  const Json &s = files["shortcuts"];
  on_ = mac_ ? !(s.kind() == Json::Bool && !s) : bool(s);
  copy_ = keys(files["copyKeys"].s()), paste_ = keys(files["pasteKeys"].s());
}
FileKeys::Hit FileKeys::key(const std::string &code, bool down) {
  const auto mod = [&](const std::string &c) -> const char * {
    if (c == "ControlLeft" || c == "ControlRight") return "Control";
    if (c == "AltLeft" || c == "AltRight") return "Alt";
    if (c == "ShiftLeft" || c == "ShiftRight") return "Shift";
    return c == "MetaLeft" || c == "MetaRight" ? mac_ ? "Command" : "Super" : nullptr;
  };
  if (mod(code)) return down ? void(held_.insert(code)) : void(held_.erase(code)), Pass;
  if (!down) return eaten_.erase(code) ? Used : Pass;
  if (!on_) return Pass;
  std::set<std::string> mods;
  for (const std::string &c : held_) mods.insert(mod(c));
  const bool letter = code.size() == 4 && !code.compare(0, 3, "Key") && code[3] >= 'A' && code[3] <= 'Z';
  const bool digit = code.size() == 6 && !code.compare(0, 5, "Digit") && code[5] >= '0' && code[5] <= '9';
  const Keys now = {letter || digit ? code.substr(code.size() - 1) : code, {mods.begin(), mods.end()}};
  const Hit hit = now == copy_ ? Copy : now == paste_ ? Paste : Pass;
  if (hit != Pass) eaten_.insert(code);
  return hit;
}

// ---- who ----

FileClip::FileClip(Clock &c, Sys sys, bool mesh, Hooks h) : clock_(c), sys_(sys), mesh_(mesh), h_(std::move(h)) {
  if (sys_ != Linux) apply();
}
FileClip::~FileClip() {
  alive_.reset();
  if (localTimer_) clock_.cancel(localTimer_);
  for (const std::string &a : grabbed_) h_.release(a);
}
bool FileClip::shortcuts() const {
  const Json &s = cfg()["shortcuts"];
  return sys_ == Mac ? !(s.kind() == Json::Bool && !s) : bool(s);
}
bool FileClip::toCopied(const Json &m) {
  if (!mesh_) return h_.send("", m);
  return incoming_ && !incoming_->from.empty() && h_.send(incoming_->from, m);
}
void FileClip::toAll(const Json &m) {
  if (!mesh_) return void(h_.send("", m));
  for (const std::string &id : h_.peers()) h_.send(id, m);
}

void FileClip::message(const std::string &from, const Json &m) {
  const std::string &t = m["t"].s();
  if (t == "fclip.offer") {
    if (m["id"].kind() != Json::String || m["items"].kind() != Json::Array) return;
    auto in = std::make_shared<Incoming>();
    in->id = m["id"].s(), in->from = from, in->at = clock_.now();
    in->files = m["files"].num(), in->bytes = m["bytes"].num();
    in->items = Json::List{};
    for (const Json &x : m["items"].list()) {
      if (in->items.list().size() == kItems) break;
      in->items.push(Json{{"name", named(x["name"])}, {"dir", js::truthy(x["dir"])}, {"size", x["size"].num()}});
    }
    if (sys_ == Windows) { // the whole tree, for its own copy
      if (m["list"].kind() == Json::Array) in->list = m["list"];
      in->dirs = m["dirs"].kind() == Json::Array ? m["dirs"] : Json(Json::List{});
    }
    incoming_ = std::move(in);
    changed();
  } else if (t == "fclip.gone") {
    if (mesh_ && incoming_ && incoming_->from != from) return;
    if (incoming_ && m["id"].is(incoming_->id)) incoming_ = nullptr;
    if (pasting_ && m["id"].is(pasting_->id)) pasting_ = nullptr, home(Json{{"key", "Those files aren’t there any more"}});
    changed();
  } else if (t == "fclip.paste") {
    if (m["id"].kind() == Json::String) give(from, m["id"].s());
  } else if (t == "fclip.key") { // the shortcut of whoever drives this computer: done here, where its pointer is
    if (mesh_) {
      const auto k = h_.drive ? h_.drive() : std::nullopt;
      if (k && !(k->driven && k->partner == from)) return;
    }
    if (m["action"].is("copy")) copy();
    else if (m["action"].is("paste")) paste();
  }
}

void FileClip::closed(const std::string &id) {
  if (!mesh_) {
    if (sys_ == Mac && linked()) return; // another took its place
    if (sys_ == Windows) ++copies_, offer_.reset(), pending_ = 0;
    incoming_ = nullptr, pasting_ = nullptr;
    return changed();
  }
  if (incoming_ && incoming_->from == id) incoming_ = nullptr, pasting_ = nullptr, pending_ = 0;
  if (!linked()) ++copies_, offer_.reset(); // ours stays for the others until then
  changed();
}

// ---- the shortcuts at home ----

// Held only while something is connected: the rest of the time they're other apps' keys. (Linux: the helper watches them.)
void FileClip::apply() {
  if (sys_ == Linux) return changed();
  for (const std::string &a : std::exchange(grabbed_, {})) h_.release(a);
  error_.clear();
  if (shortcuts() && live_) {
    std::vector<std::string> bad;
    for (const char *action : {"copy", "paste"}) {
      const std::string a = cfg()[std::string(action) + "Keys"].s();
      if ((sys_ != Mac || !a.empty()) && h_.grab(a, action)) {
        grabbed_.push_back(a);
        continue;
      }
      bad.push_back(sys_ == Mac ? a : replaced(replaced(a, "Control", "Ctrl"), "Super", "Win"));
    }
    if (!bad.empty()) error_ = "Couldn’t use " + bad[0] + (bad.size() > 1 ? " and " + bad[1] : "") + ". Another app may have it.";
  }
  changed();
}
void FileClip::connected(bool on) {
  session_ = on;
  if (sys_ == Linux) return;
  on = on || local_; // files from a web device: the shortcut works without a session too
  if (on == live_) return;
  live_ = on;
  apply();
}
// With the pointer on the other computer and the keyboard not going along, so FileKeys never saw it, it's done over there.
void FileClip::shortcut(bool copies) {
  if (sys_ == Linux && !shortcuts()) return;
  const auto k = h_.drive ? h_.drive() : std::nullopt;
  if (k && k->driving && !k->keyboard) return sendKey(copies);
  copies ? copy() : paste();
}
void FileClip::sendKey(bool copies) {
  std::string to;
  if (mesh_) {
    if (const auto k = h_.drive ? h_.drive() : std::nullopt) to = k->partner;
    if (to.empty() && h_.selected) to = h_.selected();
    if (to.empty()) return;
  }
  h_.send(to, Json{{"t", "fclip.key"}, {"action", copies ? "copy" : "paste"}});
}

// ---- copy ----

void FileClip::copy() {
  if (copying_) return;
  if (!linked()) return home(Json{{"key", "Not connected"}});
  const uint64_t sequence = ++copies_;
  if (sys_ == Linux) {
    copying_ = true;
    return linuxSelection([this, sequence](const Paths &l) { copyPicked(l, sequence); });
  }
  h_.source(safe([this, sequence](const Source &s) { copyPicked(s.selected.empty() ? s.copied : s.selected, sequence); }));
}
void FileClip::copyPicked(const Paths &picked, uint64_t sequence) {
  const auto old = [this, sequence] { return sys_ == Windows && (!linked() || sequence != copies_); };
  if (old()) return;
  h_.there(picked, safe([this, old](Paths paths) {
    copying_ = false;
    if (old()) return;
    if (paths.empty()) return home(Json{{"key", sys_ == Linux ? "Select files in the file manager first" : sys_ == Windows ? "Select files in File Explorer first" : "Select files in Finder first"}});
    h_.plan(paths, safe([this, old, paths](const Plan &p) {
      if (old()) return;
      if (sys_ == Mac ? p.items.list().empty() : !p.files) return home(Json{{"key", "Nothing to copy there"}});
      if (offer_) toAll(Json{{"t", "fclip.gone"}, {"id", offer_->id}}); // the newest copy wins
      const auto &items = p.items.list();
      offer_ = Offer{h_.uuid(), paths, double(items.size()), p.files};
      toAll(Json{{"t", "fclip.offer"}, {"id", offer_->id}, {"items", p.items}, {"files", p.files}, {"bytes", p.bytes}, {"list", p.list}, {"dirs", p.dirs}});
      h_.popup("away", Json{{"key", "Copied {item} for {name}"}, {"vars", Json{{"item", items.size() == 1 ? items[0]["name"] : Json{{"key", "{count} items"}, {"vars", Json{{"count", items.size()}}}}}, {"name", h_.name()}}}});
      changed();
    }));
  }));
}
// A file manager (or the desktop) in front is sent Ctrl+C; it answers within a moment, or it was the same already.
void FileClip::linuxSelection(std::function<void(Paths)> fn) {
  h_.front(safe([this, fn = std::move(fn)](const Front &f) {
    const auto copied = [this](std::function<void(Paths)> to) { h_.source(safe([to = std::move(to)](const Source &s) { to(s.copied); })); };
    if (!f.manager && !f.desktop) return copied(fn);
    copied([this, fn](const Paths &before) {
      h_.press("ControlLeft", true), h_.press("KeyC", true), h_.press("KeyC", false), h_.press("ControlLeft", false);
      linuxLook(before, kLooks, fn);
    });
  }));
}
void FileClip::linuxLook(const Paths &before, int n, std::function<void(Paths)> fn) {
  clock_.after(kLook, safe([this, before, n, fn = std::move(fn)] {
    h_.source(safe([this, before, n, fn](const Source &s) {
      if (!s.copied.empty() && s.copied != before) return fn(s.copied);
      if (n > 1) return linuxLook(before, n - 1, fn);
      h_.source(safe([fn](const Source &s) { fn(s.copied); }));
    }));
  }));
}
// The other side pasted: our copied files, or that they're gone.
void FileClip::give(const std::string &id, const std::string &batch) {
  const auto key = std::make_pair(id, batch);
  if ((mesh_ || sys_ == Windows) && (h_.sending(id, batch) || giving_.count(key))) return; // a repeated shortcut while it's already going
  giving_.insert(key);
  const auto end = [this, key](bool ok) {
    giving_.erase(key);
    if (!ok) h_.send(key.first, Json{{"t", "fclip.gone"}, {"id", key.second}});
  };
  if (!offer_ || offer_->id != batch) return end(false);
  h_.there(offer_->paths, safe([this, id, batch, end](const Paths &there) {
    if (there.empty()) return end(false);
    h_.sendBatch(id, there, batch, safe(end));
  }));
}

// ---- paste ----

void FileClip::folder(const std::string &dir, std::function<void(std::string)> fn) {
  if (dir.empty()) return fn("");
  h_.there({dir}, safe([fn = std::move(fn)](const Paths &l) { fn(l.empty() ? "" : l[0]); }));
}

void FileClip::paste() {
  const auto inc = incoming_;
  if (local_ && (!inc || !linked() || local_->at > inc->at)) return pasteLocal();
  if (!linked()) return home(Json{{"key", "Not connected"}});
  if (!inc) return home(Json{{"key", "Nothing copied on {name}"}, {"vars", Json{{"name", h_.name()}}}});
  if (sys_ != Mac && (pasting_ || pending_)) return;
  if (sys_ == Linux) pasting_ = std::make_shared<Pasting>(Pasting{inc->id, {}});
  if (sys_ == Windows) pending_ = ++pends_;
  h_.front(safe([this, inc, turn = pending_](const Front &f) {
    if (sys_ == Windows) {
      if (pending_ != turn) return;
      pending_ = 0;
      if (!linked() || incoming_ != inc) return;
    }
    const bool app = !f.app.empty() && !f.ours;
    // An app in front (not the file manager, the desktop or TwinDesk itself): the files go into it.
    const auto into = [this, inc, f] {
      h_.pasteDir(safe([this, inc, f](const std::string &d) {
        if (sys_ == Linux && !d.empty() && !pasting_) return; // gone meanwhile
        folder(d, [this, inc, f](const std::string &d) {
          if (sys_ != Windows && d.empty()) return pasteNow(inc, "", {});
          pasteNow(inc, d, Into{f.window, f.title});
        });
      }));
    };
    if (sys_ == Windows && f.folder.empty() && app) return into();
    if (sys_ == Mac && !f.manager && app) return into();
    folder(sys_ == Mac && !f.manager ? "" : f.folder, [this, inc, f, app, into](const std::string &dir) {
      if (sys_ == Linux && dir.empty() && app && !f.manager && !f.desktop) return into();
      pasteNow(inc, dir, {});
    });
  }));
}
void FileClip::pasteNow(const std::shared_ptr<Incoming> &inc, const std::string &dir, std::optional<Into> into) {
  Batch b{inc->id, dir, inc->bytes, bool(into), !dir.empty() && !into};
  if (sys_ == Mac && !b.dir.empty() && b.dir.back() == '/') b.dir.pop_back(); // a window at "/": today's "", the received files' folder
  if (dir.empty()) b.dir = sys_ == Linux ? h_.received() : h_.desktop();
  const std::string from = mesh_ ? incoming_ ? incoming_->from : "" : "";
  const bool someone = !mesh_ || !from.empty();
  // Windows' own copy, with its dialog, when the whole tree is known; else straight in.
  const bool native = sys_ == Windows && !into && inc->list.kind() == Json::Array && h_.startPaste && someone &&
                      h_.startPaste(from, Json{{"batch", inc->id}, {"list", inc->list}, {"dirs", inc->dirs}, {"items", inc->items}, {"dir", b.dir}});
  if (!native && someone) h_.expect(from, b);
  if (sys_ == Linux) {
    if (pasting_ && into) pasting_->into = into; // one still under way from before keeps its own
  } else pasting_ = std::make_shared<Pasting>(Pasting{inc->id, into});
  toCopied(Json{{"t", "fclip.paste"}, {"id", inc->id}});
  if (!native) {
    const std::string title = sys_ == Windows && into ? into->title : "";
    Json p = title.empty() ? counted(inc->files, "Pasting {count} file…", "Pasting {count} files…") : counted(inc->files, "Pasting {count} file into {title}…", "Pasting {count} files into {title}…");
    if (sys_ == Windows) p.set("vars", Json{{"count", inc->files}, {"title", cut(title)}});
    h_.popup("driven", p);
  }
  changed();
}

void FileClip::landed(const Landed &b) {
  const auto p = pasting_;
  if (sys_ == Windows && (!p || b.batch != p->id)) return;
  pasting_ = nullptr;
  const Json done = b.ok ? pasted(b.files) : Json{{"key", "Pasted {count} of {total} files"}, {"vars", Json{{"count", b.files}, {"total", b.count}}}};
  const bool into = p && p->into && b.files && !b.placed.empty();
  if (into) pasteInto(b.placed, *p->into, done);
  else home(done);
  changed();
}
// pastefiles.js: on the clipboard as files, then the paste keys once the shortcut's own are likely let go. Windows' helper does both.
void FileClip::pasteInto(const Paths &paths, const Into &into, const Json &done) {
  const std::function<void(bool)> end = safe([this, into, done](bool ok) {
    if (!ok) return home(Json{{"key", "{result}: they’re on the clipboard, paste them with {keys}"}, {"vars", Json{{"result", done}, {"keys", sys_ == Mac ? "⌘V" : "Ctrl+V"}}}});
    if (sys_ != Windows || into.title.empty()) return home(done);
    home(Json{{"key", "{result} into {title}"}, {"vars", Json{{"result", done}, {"title", cut(into.title)}}}});
  });
  if (sys_ == Windows) return h_.pasteFiles(paths, into.window, end);
  h_.there(paths, safe([this, end](const Paths &there) {
    if (there.empty()) return end(false);
    h_.putFiles(there, safe([this, end](bool ok) {
      if (!ok) return end(false);
      clock_.after(kSettle, safe([this, end] {
        const char *mod = sys_ == Mac ? "MetaLeft" : "ControlLeft";
        h_.press(mod, true), h_.press("KeyV", true), h_.press("KeyV", false), h_.press(mod, false);
        end(true);
      }));
    }));
  }));
}

// ---- files a web device sent ----

// The paste shortcut pastes them here, as it does the other computer's. The other computer's newer copy goes first.
void FileClip::offerLocal(const Paths &paths) {
  h_.there(paths, safe([this](const Paths &there) {
    if (there.empty()) return;
    local_ = Local{there, clock_.now()};
    if (localTimer_) clock_.cancel(localTimer_);
    localTimer_ = clock_.after(kKeep, [this] {
      localTimer_ = 0, local_.reset();
      connected(session_);
      changed();
    });
    connected(session_);
    changed();
  }));
}
void FileClip::pasteLocal() {
  const Paths paths = local_->paths;
  const auto go = [this](const Front &f, const Paths &there) {
    const bool app = !f.app.empty() && !f.ours;
    const auto end = [this, there](const std::string &dir) {
      h_.copyInto(there, dir.empty() ? h_.desktop() : sys_ == Mac && dir.size() > 1 && dir.back() == '/' ? dir.substr(0, dir.size() - 1) : dir, safe([this, n = there.size()] { home(pasted(double(n))); }));
    };
    const auto into = [this, there, f] { pasteInto(there, Into{f.window, f.title}, pasted(double(there.size()))); };
    if ((sys_ == Windows && f.folder.empty() && app) || (sys_ == Mac && !f.manager && app)) return into();
    folder(sys_ == Mac && !f.manager ? "" : f.folder, [this, f, app, into, end](const std::string &dir) {
      if (sys_ == Linux && dir.empty() && app && !f.manager && !f.desktop) return into();
      end(dir);
    });
  };
  const auto gone = [this] { home(Json{{"key", "Those files aren’t there any more"}}); };
  if (sys_ == Linux) return h_.there(paths, safe([this, go, gone](const Paths &there) {
    if (there.empty()) return gone();
    h_.front(safe([go, there](const Front &f) { go(f, there); }));
  }));
  h_.front(safe([this, paths, go, gone](const Front &f) {
    h_.there(paths, safe([f, go, gone](const Paths &there) { there.empty() ? gone() : go(f, there); }));
  }));
}

Json FileClip::view() const {
  Json offer, in;
  if (offer_) offer = Json{{"files", offer_->files}, {"items", offer_->items}};
  if (incoming_) {
    const auto &l = incoming_->items.list();
    in = Json{{"files", incoming_->files}, {"items", l.size()}, {"name", l.size() == 1 ? l[0]["name"] : Json("")}};
  }
  const std::string why = sys_ != Linux ? error_ : shortcuts() && h_.helper && !h_.helper() ? "Needs the mouse and keyboard helper (General)" : "";
  return Json{{"error", why}, {"offer", offer}, {"incoming", in}, {"pasting", bool(pasting_)}};
}

} // namespace td
