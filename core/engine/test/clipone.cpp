// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/clipone.cpp in the made-up world of clipone.js: one op a line in, what came of it out.
#include "../clipone.h"
#include "clipworld.h"

using namespace td;

namespace {

struct World final : ClipWorld {
  uint64_t session = 0; // the last one
  bool here = false;
  intptr_t socket = 0;
  std::string name;
  std::unique_ptr<ClipOne> clip;

  std::string pair(uint64_t s) { return s && !state["released"].has(std::to_string(s)) ? state["pairing"].s() : ""; }
  void begin(const Json &m) {
    clip.reset();
    session = 0, here = false, socket = 0;
    start(m);
    const ClipOne::Sys sys = m["sys"].is("mac") ? ClipOne::Mac : m["sys"].is("windows") ? ClipOne::Windows : ClipOne::Linux;
    ClipOne::Hooks h;
    h.settings = [this]() -> const Json & { return set; };
    h.files = [this]() -> const Json & { return state["files"]; };
    h.connected = [this] { return here; };
    h.send = [this](const Json &x) {
      const bool ok = here && !state["deaf"];
      say({ok ? "send" : "not sent", x});
      return ok;
    };
    h.backlog = [this] { return int64_t(state["backlog"].num()); };
    h.ble = [this] { return bool(state["ble"]); };
    h.name = [this, sys] { return here || sys != ClipOne::Mac ? name : ""; };
    if (sys == ClipOne::Mac) {
      h.pair = [this](uint64_t s) { return pair(s); };
      h.live = [this](uint64_t s, const void *x) { return here && s == session && x && x == reinterpret_cast<const void *>(socket); };
    }
    h.quiet = [this](const std::string &t) { return !quiet.empty() && t == quiet; };
    h.front = [this](std::function<void(std::string)> fn) { fn(state["front"].s()); };
    h.change = [this] { say({"change"}); };
    h.popup = [this](const Json &x) { say({"popup", x}); };
    h.remembered = [this](const clip::Item &i) { say({"remembered", i.picture ? Json() : Json{{"dir", i.dir}, {"at", i.at}, {"text", i.text}, {"size", i.size}, {"pinned", i.pinned}}}); };
    h.cleared = [this] { say({"cleared"}); };
    h.log = [this](const std::string &x) { say({"log", x}); };
    clip = std::make_unique<ClipOne>(*this, *this, sys, h);
  }
  void act(const Json &m) {
    const std::string &op = m["op"].s();
    if (op == "begin") return begin(m);
    if (op == "here") here = true, name = m["name"].s(), socket = ++next + 100, clip->welcome(++session);
    else if (op == "gone") here = false, clip->closed();
    else if (op == "got") clip->message(m["m"], session, reinterpret_cast<const void *>(m["old"].yes() ? 1 : socket));
    else if (op == "watching") clip->watching(m["on"].yes());
    else if (op == "pairs") clip->checkPair();
    else common(clip, m);
  }
};

} // namespace

int main() { return converse<World>(); }
