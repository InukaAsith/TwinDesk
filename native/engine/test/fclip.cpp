// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/fclip.cpp in the made-up world of fclip.js: one op a line in, what came of it out.
#include "../fclip.h"
#include "clipworld.h"

using namespace td;

namespace {

struct World final : ClipWorld {
  using Paths = FileClip::Paths;
  std::vector<std::string> peers;
  FileClip::Sys sys = FileClip::Linux;
  std::unique_ptr<FileClip> clip;
  std::unique_ptr<FileKeys> keys;
  int ids = 0;

  Paths strings(const Json &l) {
    Paths o;
    for (const Json &x : l.list()) o.push_back(x.s());
    return o;
  }
  Json list(const Paths &l) {
    Json o = Json::List{};
    for (const std::string &x : l) o.push(x);
    return o;
  }
  bool exists(const std::string &p) { return state["gone"][p].kind() == Json::Null; }
  // Linux' JavaScript makes its popups' words itself.
  static std::string words(const Json &p) {
    if (p.kind() != Json::Object) return js::str(p);
    std::string s = p["key"].s();
    for (const auto &[k, v] : p["vars"].map()) {
      const std::string what = "{" + k + "}";
      const size_t at = s.find(what);
      if (at != std::string::npos) s.replace(at, what.size(), words(v));
    }
    return s;
  }
  void begin(const Json &m) {
    clip.reset();
    peers.clear(), ids = 0;
    start(m);
    const bool mesh = m["mesh"].yes();
    sys = m["sys"].is("mac") ? FileClip::Mac : m["sys"].is("windows") ? FileClip::Windows : FileClip::Linux;
    FileClip::Hooks h;
    h.settings = [this]() -> const Json & { return set; };
    h.peers = [this] { return peers; };
    h.send = [this, mesh](const std::string &id, const Json &x) {
      const bool ok = (mesh ? std::find(peers.begin(), peers.end(), id) != peers.end() : !peers.empty()) && !state["deaf"][id];
      say({ok ? "send" : "not sent", id, x});
      return ok;
    };
    h.selected = [this] { return peers.empty() ? "" : peers.front(); };
    h.name = [this] { return peers.empty() ? "the other computer" : "PC " + peers.front(); };
    h.drive = [this]() -> std::optional<FileClip::Drive> {
      const Json &k = state["kvm"];
      if (k.kind() != Json::Object) return {};
      return FileClip::Drive{k["mode"].is("driving"), k["mode"].is("driven"), k["keyboard"].yes(), k["partner"].s()};
    };
    h.front = [this](std::function<void(FileClip::Front)> fn) {
      ask("front", [this, fn](bool ok) {
        const Json &f = state["front"];
        fn(ok && f.kind() == Json::Object ? FileClip::Front{f["app"].s(), f["title"].s(), sys == FileClip::Mac && !f["manager"].yes() ? "" : f["folder"].s(), f["manager"].yes(), f["desktop"].yes(), f["ours"].yes(), 7} : FileClip::Front{});
      });
    };
    h.source = [this](std::function<void(FileClip::Source)> fn) {
      ask("source", [this, fn](bool ok) {
        if (!ok) return fn({});
        fn({sys != FileClip::Linux && state["front"]["manager"].yes() ? strings(state["selected"]) : Paths{}, strings(state["copied"])});
      });
    };
    h.press = [this](const std::string &code, bool down) {
      say({"press", code, down});
      if (code == "KeyC" && down && state["answers"].yes()) state.set("copied", state["selected"]);
    };
    h.putFiles = [this](const Paths &l, std::function<void(bool)> fn) {
      ask("put", [this, l, fn](bool ok) {
        if (ok) say({"put files", list(l)});
        fn(ok);
      });
    };
    h.pasteFiles = [this](const Paths &l, double window, std::function<void(bool)> fn) {
      ask("put", [this, l, window, fn](bool ok) {
        if (ok) say({"put files", list(l), window});
        fn(ok);
      });
    };
    h.grab = [this](const std::string &a, const char *action) {
      const bool ok = !state["taken"][a].yes();
      say({"grab", a, action, ok});
      return ok;
    };
    h.release = [this](const std::string &a) { say({"release", a}); };
    h.helper = [this] { return !state["helperless"].yes(); };
    h.there = [this](const Paths &l, std::function<void(Paths)> fn) {
      Paths o;
      for (const std::string &p : l) if (exists(p)) o.push_back(p);
      fn(o);
    };
    h.plan = [](const Paths &l, std::function<void(FileClip::Plan)> fn) {
      FileClip::Plan p{Json::List{}, Json::List{}, Json::List{}};
      for (const std::string &x : l) {
        const std::string name = x.substr(x.rfind('/') + 1);
        if (name[0] == 'e') continue; // nothing in it
        p.items.push(Json{{"name", name}, {"dir", false}, {"size", 5}}), p.list.push(Json{{"rel", name}, {"size", 5}});
        p.files++, p.bytes += 5;
      }
      fn(p);
    };
    h.pasteDir = [this](std::function<void(std::string)> fn) { fn(state["full"].yes() ? "" : "/paste/new"); };
    h.copyInto = [this](const Paths &l, const std::string &dir, std::function<void()> fn) {
      for (const std::string &p : l) say({"copy", p, dir});
      fn();
    };
    h.desktop = [] { return "/home/Desktop"; };
    h.received = [] { return "/home/Received"; };
    h.sending = [this](const std::string &id, const std::string &b) { return state["sending"][id].is(b); };
    h.sendBatch = [this](const std::string &id, const Paths &l, const std::string &b, std::function<void(bool)> fn) {
      say({"batch", id, list(l), b});
      fn(!state["stuck"].yes());
    };
    h.expect = [this](const std::string &id, const FileClip::Batch &b) {
      if (sys == FileClip::Mac) say({"expect", id, b.id, b.dir, b.into});
      else say({"expect", id, b.id, b.dir, b.bytes, sys == FileClip::Windows ? b.into : !b.into && !b.folder});
    };
    h.startPaste = [this](const std::string &id, const Json &x) {
      if (state["foreign"].yes()) return false;
      say({"start paste", id, x});
      return true;
    };
    h.uuid = [this] { return "u" + std::to_string(++ids); };
    h.change = [this] { say({"change"}); };
    h.popup = [this](const char *kind, const Json &x) { say({"popup", kind, sys == FileClip::Linux ? Json(words(x)) : x}); };
    keys = std::make_unique<FileKeys>(sys == FileClip::Mac);
    keys->set(set);
    clip = std::make_unique<FileClip>(*this, sys, mesh, h);
  }
  void act(const Json &m) {
    const std::string &op = m["op"].s(), &id = m["id"].s();
    if (op == "begin") return begin(m);
    if (op == "here") peers.push_back(id), clip->connected(true);
    else if (op == "gone") peers.erase(std::find(peers.begin(), peers.end(), id)), clip->closed(id), clip->connected(!peers.empty());
    else if (op == "got") clip->message(id, m["m"]);
    else if (op == "shortcut") clip->shortcut(m["action"].is("copy"));
    else if (op == "key") {
      const auto hit = keys->key(m["code"].s(), m["down"].yes());
      if (hit == FileKeys::Copy || hit == FileKeys::Paste) clip->sendKey(hit == FileKeys::Copy);
      say({"used", hit != FileKeys::Pass});
    } else if (op == "reset") keys->reset();
    else if (op == "landed") {
      clip->landed({m["batch"].s(), m["ok"].yes(), m["files"].num(), m["count"].num(), strings(m["placed"])});
      Json::List l = said.list(); // the popup comes with the clipboard's answer, which is never at once outside this world
      std::stable_partition(l.begin(), l.end(), [](const Json &x) { return !x.at(0).is("popup"); });
      said = std::move(l);
    }
    else if (op == "local") clip->offerLocal(strings(m["paths"]));
    else if (op == "end") clip.reset(), said = Json::List{}; // it lets go of the shortcuts
    else basics(clip, m), keys->set(set);
  }
};

} // namespace

int main() { return converse<World>(); }
