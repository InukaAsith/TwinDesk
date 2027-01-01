// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/clip.cpp in the made-up world of clip.js: one op a line in, what came of it out.
#include "clipworld.h"

using namespace td;

namespace {

struct World final : ClipWorld {
  std::vector<Clip::Peer> peers;
  std::map<std::string, intptr_t> sockets;
  std::unique_ptr<Clip> clip;

  void begin(const Json &m) {
    clip.reset();
    peers.clear(), sockets.clear();
    start(m);
    const Clip::Sys sys = m["sys"].is("mac") ? Clip::Mac : m["sys"].is("windows") ? Clip::Windows : Clip::Linux;
    Clip::Hooks h;
    h.settings = [this]() -> const Json & { return set; };
    h.peers = [this] { return peers; };
    h.send = [this](const std::string &id, const Json &x) {
      const bool ok = std::any_of(peers.begin(), peers.end(), [&](const Clip::Peer &p) { return p.id == id; }) && !state["deaf"][id];
      say({ok ? "send" : "not sent", id, x});
      return ok;
    };
    h.selected = [this] { return peers.empty() ? "" : peers.front().id; };
    if (m["pairs"].kind() == Json::Object) h.consent = [this](const std::string &id, bool out) {
      const Json &p = state["pairs"][id][out ? "out" : "in"];
      return p.kind() == Json::Bool ? bool(p) : bool(set[out ? "send" : "receive"]);
    };
    h.backlog = [this](const std::string &id) { return int64_t(state["backlog"][id].num()); };
    h.ble = [this](const std::string &id) { return sockets.count(id) && bool(state["ble"][id]); }; // one that left: no
    if (sys == Clip::Mac) {
      h.socket = [this](const std::string &id) { return reinterpret_cast<const void *>(sockets.count(id) ? sockets[id] : 0); };
      h.pair = [this](const std::string &id) { return state["pairing"][id].s(); };
      h.paired = [this](const std::string &id, const std::string &p) { return state["pairing"][id].is(p); };
    }
    h.quiet = [this](const std::string &t) { return !quiet.empty() && t == quiet; };
    h.front = [this](std::function<void(std::string)> fn) { fn(state["front"].s()); };
    h.change = [this] { say({"change"}); };
    h.popup = [this](const Json &x) { say({"popup", x}); };
    h.remembered = [this](const clip::Item &i) { say({"remembered", i.picture ? Json() : Json{{"dir", i.dir}, {"at", i.at}, {"text", i.text}, {"size", i.size}, {"pinned", i.pinned}}}); };
    h.cleared = [this] { say({"cleared"}); };
    h.log = [this](const std::string &x) { say({"log", x}); };
    clip = std::make_unique<Clip>(*this, *this, sys, "me", h);
    if (sys == Clip::Windows) clip->watching(m["watched"].yes());
  }

  void act(const Json &m) {
    const std::string &op = m["op"].s(), &id = m["id"].s();
    if (op == "begin") return begin(m);
    if (op == "here") {
      peers.push_back({id, m["name"].s(), m["mesh"].yes()});
      sockets[id] = ++next + 100;
      clip->welcome(id);
    } else if (op == "gone") {
      peers.erase(std::remove_if(peers.begin(), peers.end(), [&](const Clip::Peer &p) { return p.id == id; }), peers.end());
      sockets.erase(id);
      clip->closed(id);
    } else if (op == "forgotten") clip->forgotten(id);
    else if (op == "got") clip->message(id, m["m"], reinterpret_cast<const void *>(m["old"].yes() ? 1 : sockets[id]));
    else common(clip, m);
  }
};

} // namespace

int main() { return converse<World>(); }
