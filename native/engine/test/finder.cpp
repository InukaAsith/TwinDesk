// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ discovery for discovery.js, a line at a time. finder.js: today's, behind the same words.
#include "../discovery.h"
#include "../js.h"
#include "../lantype.h"
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

using namespace td;

static std::vector<Iface> ifacesOf(const Json &l) {
  std::vector<Iface> o;
  for (const Json &i : l.list()) o.push_back({i.at(0).s(), i.at(1).s(), i.at(2).s(), Ifaces::text(Ifaces::number(i.at(1).s()) | ~Ifaces::number(i.at(2).s()))});
  return o;
}
static Json strings(const std::vector<std::string> &l) {
  Json o = Json::List{};
  for (const auto &s : l) o.push(s);
  return o;
}

int main(int, char **argv) { // linux|windows, {udp, standard, ifaces, gateways, rc}
  const auto say = [](Json m) { std::cout << m.text() << std::endl; };
  Json set;
  Json::parse(argv[2], set);
  Loop loop;
  {
    auto ifaces = ifacesOf(set["ifaces"]);
    Json::List near;
    Discovery::Options o;
    o.id = "me", o.name = "Mé", o.fp = "ab", o.port = 47800, o.win = std::string(argv[1]) == "windows", o.reclaim = set["rc"].yes();
    o.ports.udp = set["udp"].i(), o.ports.standard = set["standard"].i();
    o.ifaces = [&] { return ifaces; };
    o.mac = std::string(argv[1]) == "mac";
    if (o.mac) o.rank = [](const std::string &a, const std::vector<Iface> &) { const int n = int(Ifaces::number(a) >> 8 & 255); return n == 1 ? 3 : n == 2 || n == 3 ? 2 : 1; };
    if (o.win) o.gateways = [&] { return Ifaces::gateways(set["gateways"].s()); };
    o.log = [&](const std::string &s) { say(Json::List{"log", s}); };
    Discovery d(loop, o);
    const auto still = [](Json x) { if (x.has("lastSeen")) x.set("lastSeen", 0); return x; };
    d.onChange = [&] { say(Json::List{"change", d.list(), d.status()}); };
    d.onInvite = [&](const Json &x) { say(Json::List{"invite", still(x)}); };
    d.extras.push_back({[&] { return near; }, [&](const std::string &id, bool person) { say(Json::List{"ble", id, person}); }, [&](const std::string &id) { say(Json::List{"ble clear", id}); }});
    std::string in;
    fcntl(0, F_SETFL, O_NONBLOCK);
    loop.watch(0, false, [&](bool, bool) {
      char b[65536];
      const ssize_t n = read(0, b, sizeof b);
      if (n == 0) return loop.stop();
      if (n > 0) in.append(b, size_t(n));
      for (size_t e; (e = in.find('\n')) != std::string::npos; in.erase(0, e + 1)) {
        Json m;
        Json::parse(in.substr(0, e), m);
        const std::string &op = m["op"].s(), &a = m["a"].s();
        if (op == "start") d.start();
        else if (op == "stop") d.stop(), say(Json::List{"stopped"});
        else if (op == "list") say(Json::List{"list", d.list(), d.status()});
        else if (op == "get") say(Json::List{"get", still(d.get(a)), o.mac ? Json() : d.near(a)});
        else if (op == "clear") o.mac ? void() : d.clearInvite(a);
        else if (op == "probe") d.probe(a);
        else if (op == "invite") d.invite(a, m["auto"].yes());
        else if (op == "refresh") d.refresh();
        else if (op == "ask") d.ask(a, [&, a](const Json &x) { say(Json::List{"asked", a, still(x)}); });
        else if (op == "ifaces") ifaces = ifacesOf(m["l"]);
        else if (op == "near") near = m["l"].list();
        else if (op == "self") d.self(a, m["port"].i());
        else if (op == "lan") {
          const auto l = ifacesOf(m["l"]);
          const auto mac = lantype::portsOf(m["ports"].s());
          lantype::Ports names;
          for (const auto &[k, v] : m["names"].map()) names[k] = v.s();
          Json x = Json::List{"lan", lantype::ifaceFor(a, l)};
          for (const Iface &i : l) x.push(lantype::kindOf(i.name, "mac", mac));
          x.push(lantype::rankOf(a, l, "linux", names)), x.push(lantype::rankOf(a, l, "win", names)), x.push(lantype::rankOf(a, l, "mac", mac));
          for (const Iface &i : l) x.push(lantype::kindOf(i.name, "win", names));
          say(x);
        } else if (op == "quiet") d.wantProbes = false;
        else if (op == "pure") {
          const auto l = ifacesOf(m["l"]);
          const auto p = ports::of(m["app"]);
          say(Json::List{"pure", strings(Ifaces::rank(l, m["peer"].s(), m["prefer"].s(), m["def"].s())), Ifaces::defaultOne(m["routes"].s()), Ifaces::choices(l), p.tcp, p.udp, p.one, strings(Ifaces::gateways(set["gateways"].s()))});
        }
      }
    });
    loop.run();
    loop.unwatch(0);
  }
  return 0;
}
