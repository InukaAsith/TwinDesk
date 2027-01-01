// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacdrag.h"
#include "crypto.h"
#include "js.h"
#include "jstext.h"
#include "nfc.h"
#include "places.h"
#include <algorithm>
#include <cmath>
#include <filesystem>
#include <utility>

namespace td::mac {
namespace {
namespace fs = std::filesystem;
constexpr size_t limit = 10000;
double number(const Json &m, const char *key) {
  const Json &v = m[key];
  if (!m.has(key)) return NAN;
  if (v.kind() == Json::Null) return 0;
  if (v.kind() == Json::Bool) return v.yes() ? 1 : 0;
  if (v.kind() != Json::String) return v.num(NAN);
  const std::string s = js::trim(v.s());
  if (s.empty()) return 0;
  char *end = nullptr;
  const double n = std::strtod(s.c_str(), &end);
  return end == s.c_str() + s.size() ? n : NAN;
}
std::string show(std::string path, const std::string &home) {
  if (!home.empty() && !path.compare(0, home.size(), home)) path.replace(0, home.size(), "~");
  return path;
}
void removeTree(const std::string &root) {
  std::error_code ec;
  fs::remove_all(fs::u8path(root), ec);
}
} // namespace

// Validate every prefix, including folders shared by two different files.
bool DragIn::prepare(const Json &m, Session &d) {
  const auto &items = m["items"].list(), &files = m["list"].list(), &dirs = m["dirs"].list();
  if (items.empty() || items.size() > limit || files.size() > limit || dirs.size() > limit) return false;
  std::map<std::string, std::string> folded;
  std::set<std::string> names, nested;
  const auto valid = [&](const std::string &rel) {
    if (rel.empty() || js::length(rel) > 4096) return false;
    int depth = 0;
    for (size_t start = 0;;) {
      const size_t slash = rel.find('/', start);
      const auto part = rel.substr(start, slash - start);
      if (++depth > 32 || part.empty() || part == "." || part == ".." || js::length(part) > 255 ||
          std::any_of(part.begin(), part.end(), [](unsigned char c) { return c < 32 || c == ':' || c == 92; })) return false;
      const auto prefix = rel.substr(0, slash);
      if (folded.emplace(js::lower(nfc(prefix)), prefix).first->second != prefix) return false;
      if (slash == rel.npos) return true;
      start = slash + 1;
    }
  };
  for (const auto &it : items) {
    const auto &name = it["name"].s();
    if (name.find('/') != name.npos || !valid(name) || !names.insert(name).second) return false;
  }
  for (const auto &f : files) {
    const auto &rel = f["rel"].s();
    const auto top = rel.substr(0, rel.find('/'));
    const double size = number(f, "size");
    if (!names.count(top) || !valid(rel) || !d.byName.emplace(rel, d.files.size()).second ||
        !(size >= 0 && size <= 17592186044416.0)) return false;
    if (top != rel) nested.insert(top);
    d.files.push_back({size, rel, ""});
  }
  for (const auto &it : items) {
    const auto &name = it["name"].s();
    const bool dir = js::truthy(it["dir"]);
    if (!dir && nested.count(name)) return false;
    if (dir || d.byName.count(name)) d.items.push(Json{{"name", name}, {"dir", dir}});
  }
  if (d.items.list().empty()) return false;
  for (const auto &dir : dirs) {
    const auto &r = dir.s();
    if (!names.count(r.substr(0, r.find('/'))) || !valid(r)) return false;
    d.dirs.push_back(r);
  }
  std::error_code ec;
  const auto root = fs::u8path(d.root);
  if (!places::folder(root.parent_path().u8string()).empty() || !fs::create_directory(root, ec)) return false;
  fs::permissions(root, fs::perms::owner_all, ec);
  if (ec) return false;
  for (const auto &r : d.dirs) if (!places::folder(places::join(d.root, r)).empty()) return false;
  return true;
}

DragIn::~DragIn() {
  alive_.reset();
  clock_.cancel(earlyTimer_);
  if (!cur_) return;
  clock_.cancel(cur_->timer);
  h_.disk([root = cur_->root] { removeTree(root); return [] {}; });
}
void DragIn::refuse(const Json &m, const char *result) {
  h_.send(Json{{"t", "drag.end"}, {"drag", m["drag"]}, {"result", result}});
}
void DragIn::start(const Json &m) {
  const auto &id = m["drag"].s();
  if (id.empty() || js::length(id) > 64) return;
  cancel();
  if (!h_.edge()) return refuse(m, "cancelled");
  const bool home = clock_.now() < std::exchange(homeUntil_, 0);
  if (!home && !h_.driven()) {
    clock_.cancel(earlyTimer_);
    early_ = m, held_.clear();
    earlyTimer_ = clock_.after(1500, [this] {
      earlyTimer_ = 0;
      refuse(std::exchange(early_, Json()));
      for (const auto &o : std::exchange(held_, {})) h_.send(Json{{"t", "file.refuse"}, {"id", o["id"]}, {"why", "not_allowed"}});
    });
    return;
  }
  if (!h_.accepts() || cur_) return refuse(m);
  auto d = cur_ = std::make_shared<Session>();
  d->id = id, d->root = places::join(h_.base, randomHex(16));
  h_.changed();
  // Until the private folder is ready, even offers following the take must wait.
  h_.disk([this, alive = std::weak_ptr<bool>(alive_), d, m] {
    const bool ok = prepare(m, *d);
    if (!ok) removeTree(d->root);
    return [this, alive, d, ok] {
      if (alive.expired() || cur_ != d) return;
      auto offers = std::move(d->offers);
      if (!ok) {
        cur_.reset();
        refuse(Json{{"drag", d->id}});
        h_.changed();
      }
      else {
        d->ready = true;
        h_.begin(Json{{"drag", d->id}, {"items", d->items}}, [this, alive, d](bool began) {
          if (!alive.expired() && cur_ == d && !began) end("failed");
        });
      }
      replay(std::move(offers));
    };
  });
}
void DragIn::replay(std::vector<Json> offers) {
  for (const auto &m : offers) h_.replay(m);
}
void DragIn::driven() {
  if (!early_) return;
  clock_.cancel(earlyTimer_);
  earlyTimer_ = 0;
  auto offers = std::exchange(held_, {});
  start(std::exchange(early_, Json()));
  replay(std::move(offers));
}
bool DragIn::hold(const Json &m) {
  auto *queue = early_ && m["drag"].is(early_["drag"].s()) ? &held_ :
    cur_ && !cur_->ready && m["drag"].is(cur_->id) ? &cur_->offers : nullptr;
  if (!queue || queue->size() >= limit) return false;
  queue->push_back(m);
  return true;
}
std::string DragIn::path(const Json &m) {
  if (!cur_ || !cur_->ready || !m["drag"].is(cur_->id)) return "";
  auto i = cur_->byName.find(m["rel"].s());
  if (i == cur_->byName.end()) return "";
  auto &f = cur_->files[i->second];
  if (!f.id.empty() || number(m, "size") != f.size || m["id"].s().empty()) return "";
  f.id = m["id"].s();
  return places::join(cur_->root, f.rel);
}
void DragIn::arrived(const Json &m, bool ok) {
  if (!cur_ || !cur_->ready || !m["drag"].is(cur_->id)) return;
  auto i = cur_->byName.find(m["rel"].s());
  if (i == cur_->byName.end()) return;
  auto &f = cur_->files[i->second];
  if (!m["id"].is(f.id)) return;
  f.state = ok ? File::Here : File::Failed;
  write();
}
void DragIn::cancel() {
  if (!cur_ || cur_->accepted) return;
  if (cur_->ready) h_.helper("dragCancel", Json{std::initializer_list<std::pair<std::string, Json>>{}});
  end("cancelled");
}
void DragIn::closed() {
  clock_.cancel(earlyTimer_);
  earlyTimer_ = 0, homeUntil_ = 0, early_ = Json(), held_.clear();
  cancel();
}
void DragIn::event(const std::string &name, const Json &m) {
  auto d = cur_;
  if (!d || !d->ready || !m["drag"].is(d->id)) return;
  if (name == "dragStarted" || name == "dragEnded") {
    d->started = true;
    h_.started();
    if (name == "dragEnded") {
      if (!m["result"].is("dropped")) return end(m["result"].is("failed") ? "failed" : "cancelled");
      d->accepted = true;
      clock_.cancel(d->timer);
      d->timer = clock_.after(120000, [this, d] { if (d == cur_) end(d->written ? "dropped" : "failed"); });
    }
    h_.changed();
  } else if (name == "dragWrite") {
    const double n = number(m, "index");
    const auto &dest = m["path"].s();
    if (!(n >= 0 && n < d->items.list().size() && n == std::floor(n)) || dest.empty() || dest.front() != '/')
      return h_.helper("dragWritten", Json{{"drag", d->id}, {"index", std::isfinite(n) ? Json(n) : Json()}, {"error", "bad request"}});
    d->accepted = true;
    const auto at = std::find_if(d->writes.begin(), d->writes.end(), [n](const auto &w) { return w.first == n; });
    if (at == d->writes.end()) d->writes.emplace_back(int(n), dest);
    else at->second = dest;
    h_.changed();
    write();
  }
}
// Process ready promises in request order. A folder still waiting for a file
// does not prevent an unrelated item from being written.
void DragIn::write() {
  const auto d = cur_;
  if (!d || d->writing) return;
  for (auto i = d->writes.begin(); i != d->writes.end(); ++i) {
    const int index = i->first;
    const std::string dest = i->second;
    const auto &it = d->items.at(size_t(index));
    const auto name = it["name"].s(), prefix = name + "/";
    std::vector<File> mine;
    bool wait = false;
    for (const auto &f : d->files) {
      if (f.rel != name && f.rel.compare(0, prefix.size(), prefix)) continue;
      if (f.state == File::Waiting) { wait = true; break; }
      mine.push_back(f);
    }
    if (wait) continue;
    d->writes.erase(i);
    d->writing = true;
    h_.disk([this, alive = std::weak_ptr<bool>(alive_), d, name, prefix, index, dest, dir = it["dir"].yes(),
             home = h_.home, mine = std::move(mine)] {
      std::vector<Json> replies;
      std::string error;
      int failed = 0;
      double size = 0;
      if (dir) {
        std::error_code e;
        if (std::filesystem::exists(dest, e) && !std::filesystem::is_empty(dest, e)) error = places::kTaken + places::base(dest); // never into somebody else's (#932)
        else error = places::folder(dest);
        for (const auto &r : d->dirs) if (error.empty() && !r.compare(0, prefix.size(), prefix))
          error = places::folder(places::join(dest, r.substr(prefix.size())));
      }
      for (const auto &f : mine) {
        if (!error.empty()) break;
        size += f.size;
        if (f.state == File::Failed) { ++failed; continue; }
        const auto to = dir && f.rel != name ? places::join(dest, f.rel.substr(prefix.size())) : dest;
        error = places::place(places::join(d->root, f.rel), to);
        if (error.empty()) replies.push_back(Json{{"t", "file.done"}, {"id", f.id}, {"ok", true}, {"path", show(to, home)}});
      }
      const bool whole = error.empty(), moved = whole && (dir || !failed); // a file that never came is nowhere (#932)
      if (whole && failed) {
        error = std::to_string(failed) + " file(s) didn’t arrive";
        for (const auto &f : mine) if (f.state == File::Failed)
          replies.push_back(Json{{"t", "file.done"}, {"id", f.id}, {"ok", false}, {"error", "not received"}});
      }
      return [this, alive, d, name, index, dest, error, size, moved, replies = std::move(replies)] {
        if (alive.expired() || cur_ != d) return;
        for (const auto &m : replies) h_.send(m);
        h_.remember(name, moved ? dest : "", moved ? size : 0, error);
        written(index, error);
        d->writing = false;
        d->where = places::dir(dest);
        if (++d->written >= int(d->items.list().size())) return end(error.empty() ? "dropped" : "failed");
        write();
      };
    });
    return;
  }
}
void DragIn::written(int index, const std::string &error) {
  Json m{{"drag", cur_->id}, {"index", index}};
  if (!error.empty()) m.set("error", error);
  h_.helper("dragWritten", m);
}
void DragIn::end(const std::string &result) {
  auto d = std::exchange(cur_, {});
  if (!d) return;
  clock_.cancel(d->timer);
  if (!d->started) h_.started();
  for (const auto &w : d->writes)
    h_.helper("dragWritten", Json{{"drag", d->id}, {"index", w.first}, {"error", "cancelled"}});
  Json msg{{"t", "drag.end"}, {"drag", d->id}, {"result", result}};
  const bool dropped = result == "dropped";
  if (dropped && !d->where.empty()) msg.set("where", show(d->where, h_.home));
  h_.send(msg);
  if (!dropped) h_.abort(d->id);
  for (const auto &o : d->offers) h_.send(Json{{"t", "file.refuse"}, {"id", o["id"]}, {"why", "not_allowed"}});
  h_.changed();
  clock_.after(dropped ? 0 : 1000, [alive = std::weak_ptr<bool>(alive_), disk = h_.disk, root = d->root] {
    if (!alive.expired()) disk([root] { removeTree(root); return [] {}; });
  });
}
} // namespace td::mac
