// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// localapi.cpp for localapi.js: starts with the settings, map and devices its first line has, says {port} and {did: [what was asked
// of the app]} a line at a time; {"op": "did"}, "stop", "start".
#include "../localapi.h"
#include "lines.h"
using namespace td;

int main(int, char **argv) {
  Loop loop;
  Json did = Json::List{}, env, consent = kNone;
  std::unique_ptr<LayoutSync> sync;
  std::unique_ptr<ControlApi> control;
  std::unique_ptr<LayoutApi> map;
  std::unique_ptr<LocalApi> api;
  const auto say = [](const Json &m) { std::cout << m.text() << std::endl; };
  const auto known = [&] {
    Ids o;
    for (const Json &x : env["known"].list()) o.push_back(x.s());
    return o;
  };
  const auto get = [&](const std::string &id, const std::string &f, const std::string &dir) { return consent[id + " " + f + " " + dir].yes(); };
  const auto set = [&](const std::string &id, const std::string &f, const std::string &dir, bool on) { consent.set(id + " " + f + " " + dir, on), did.push(Json::List{"set", id, f, dir, on}); };
  lines(loop, [&](const std::string &l) {
    Json q;
    if (!Json::parse(l, q)) return;
    if (q["op"].is("new")) {
      env = q;
      LocalApi::Hooks h;
      if (q["mesh"].yes()) {
        LayoutSync::Options o;
        o.self = "pc", o.stored = q["layout"], o.knownIds = known;
        o.peers = [] { return std::vector<clip::PoolPeer>(); }, o.store = [](const Json &) {}, o.keepDisplays = [](const Json &) {};
        sync = std::make_unique<LayoutSync>(std::move(o));
        map = std::make_unique<LayoutApi>(LayoutApi{sync.get(), [get](const std::string &id) { return get(id, "cursor", "out") && get(id, "cursor", "in"); }, [&did](const std::string &id, bool on) { did.push(Json::List{"cursor", id, on}); }, known});
        h.debug = [&](const std::string &what, const Json &b, const Reply &r) {
          did.push(Json::List{"debug", what, b});
          what == "job" ? r(false, "no such job") : r(true, Json{{"ok", true}});
        };
        h.layout = map.get();
      }
      ControlApi::Hooks c;
      c.known = [known] {
        Ids o = known();
        o.erase(std::remove(o.begin(), o.end(), "pc"), o.end());
        return o;
      };
      c.selected = [] { return "mac"; };
      c.features = {{"clipboard", {"out", "in"}}, {"notifs", {"out", "in"}}, {"audio", {"out", "in"}}, {"terminal", {"in"}}, {"other", {"out"}}};
      c.get = get, c.set = set, c.audio = [&env] { return env["audio"]; };
      c.setAudio = [&](const Json &p) {
        did.push(Json::List{"audio", p});
        for (const auto &[k, v] : p.map()) env.ref("audio").set(k, v);
      };
      c.reapplyAudio = [&] { did.push(Json::List{"reapply"}); };
      c.kvm = [] { return std::make_pair(std::string("driving"), std::string("mac")); };
      control = std::make_unique<ControlApi>(std::move(c));
      h.file = argv[1], h.control = control.get();
      h.status = [](const Reply &r) { r(true, Json{{"connected", true}, {"device", "Studio"}}); };
      h.send = [&](const std::vector<std::string> &p, const Reply &r) {
        Json list = Json::List{};
        for (const auto &x : p) list.push(x);
        did.push(Json::List{"send", list});
        loop.post([r, n = p.size()] { n > 1 ? r(true, Json()) : r(true, "queued"); });
      };
      h.clipboard = [&](const std::string &t) { did.push(Json::List{"clip", t}); };
      h.taskAlerts = [&](const std::string &what, const Json &b) { return did.push(Json::List{"task", what, b}), Json{{"code", 200}, {"body", Json{{"ok", true}}}}; };
      api = std::make_unique<LocalApi>(loop, std::move(h));
      say(Json{{"on", api->start()}, {"port", api->port()}});
    } else if (q["op"].is("did")) say(std::exchange(did, Json::List{}));
    else if (q["op"].is("stop")) api->stop(), say(Json{{"on", api->on()}});
    else if (q["op"].is("start")) say(Json{{"on", api->start()}, {"port", api->port()}});
  });
}
