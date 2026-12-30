// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/netlink.cpp for netlink.js: a line of what happens in, what it did out.
#include "../js.h"
#include "../netlink.h"
#include "time.h"
#include <deque>
#include <iostream>

using namespace td;

int main() {
  Loop loop;
  Time clock;
  Json cfg;
  Json::List heard;
  std::vector<NetLink::Done> starts;
  std::unique_ptr<NetLink> net;
  NetLink::Session session;
  const auto say = [&](Json::List l) { heard.push_back(std::move(l)); };
  const auto radio = [&](const std::string &which) {
    NetLink::Radio r;
    r.can = [&, which] { return js::truthy(cfg[which]); };
    r.start = [&, which](const std::string &ssid, const std::string &pass, NetLink::Done done) { say({which + ".start", ssid, pass}), starts.push_back(std::move(done)); };
    r.stop = [&, which] { say({which + ".stop"}); };
    return r;
  };
  const std::function<void(int, std::function<void()>)> settle = [&](int turns, std::function<void()> then) { // what was posted, and what that posts
    if (!turns) return then();
    loop.post([&settle, turns, then] { settle(turns - 1, then); });
  };
  std::deque<Json> ops;
  std::function<void()> next, run;
  int64_t end = 0;
  const std::function<void()> walk = [&] { clock.step(end) ? settle(4, walk) : next(); };
  const std::function<void()> print = [&] {
    std::cout << Json(Json::List{heard, net->view(), net->possible()}).text() << std::endl;
    heard.clear();
    ops.pop_front();
    if (!ops.empty()) next = {}, loop.post([&] { run(); });
  };
  run = [&] {
    const Json m = ops.front();
    next = [&] { settle(4, print); };
    const std::string op = m["op"].s(), why = m["why"].s();
    if (op == "start") {
      net.reset(), clock.l.clear(), clock.t = 1700000000000, cfg = m["cfg"], heard.clear(), starts.clear();
      NetLink::Options o;
      o.os = cfg["os"].s(), o.host = radio("host"), o.join = radio("join");
      o.send = [&](const Json &x) { say({"send", x}); };
      o.current = [&]() -> const NetLink::Session * {
        const Json &c = cfg["current"];
        if (c.kind() != Json::Object) return nullptr;
        session = {c["deviceId"].s(), c["os"].s(), c["address"].s(), c["role"].is("guest"), c["transport"].is("ble")};
        return &session;
      };
      o.band5 = [&] { return !(cfg["band5"].kind() == Json::Bool && !cfg["band5"].yes()); };
      o.hotspot = [](const std::string &why, const std::string &peer) { return peer == "android" && why == "hotspot"; };
      o.cable = [&] { return cfg["cable"].yes(); }, o.fallback = [&] { return cfg["fallback"].yes(); };
      o.ifaces = [&] {
        std::vector<NetLink::Iface> l;
        for (const Json &i : cfg["ifaces"].list()) l.push_back({i["name"].s(), i["address"].s(), i["internal"].yes()});
        return l;
      };
      o.log = [&](const std::string &s) { say({"log", s}); };
      net = std::make_unique<NetLink>(loop, clock, o);
      net->onChange = {[&] { say({"change"}); }}, net->onDropped = {[&] { say({"dropped"}); }};
    } else if (op == "cfg") for (const auto &[k, v] : m["cfg"].map()) cfg.set(k, v);
    else if (op == "forward") return end = clock.t + m["ms"].i(), walk();
    else if (op == "radio") { if (!starts.empty()) if (const auto s = std::move(starts[size_t(m["k"].i()) % starts.size()])) s(m["error"].s()); }
    else if (op == "msg") net->onMessage(m["m"]);
    else if (op == "need") net->need(why, m["idle"].i(0), [&, why](bool ok) { say({"needed", why, ok}); });
    else if (op == "release") net->release(why);
    else if (op == "touch") net->touch(why);
    else if (op == "hold") { const bool held = net->holdOut(m["m"], [&](const Json &x) { say({"later", x}); }); say({"held", held}); }
    else if (op == "spot") net->joinHotspot(m["ssid"].s(), m["pass"].s(), [&](bool ok) { say({"spot", ok}); });
    else if (op == "started") net->started();
    else if (op == "transport") net->transport();
    else if (op == "ended") net->ended();
    else if (op == "caps") net->caps();
    else if (op == "cancel") net->cancel();
    else if (op == "drop") net->drop();
    next();
  };
  lines(loop, [&](const std::string &line) {
    Json m;
    Json::parse(line, m);
    ops.push_back(m);
    if (ops.size() == 1) run();
  });
}
