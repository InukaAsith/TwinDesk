// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ link (link.cpp) for link.js: told what to do a line at a time, says what happened. guest.js: today's, behind
// the same words.
#include "../bleinput.h"
#include "../link.h"
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

using namespace td;

int main(int, char **argv) { // linux|windows, mesh|one, the pairing
  const auto say = [](Json m) { std::cout << m.text() << std::endl; };
  Loop loop;
  {
    Quiet quiet(loop);
    Json seen, pairing;
    Json::parse(argv[3], pairing);
    bool blocked = false, busy = true, partner = false, tail = false, near = false;
    int pipe = 0;
    std::string last;
    Link::Options o;
    o.id = "me", o.name = "Mé", o.win = std::string(argv[1]) == "windows", o.mesh = std::string(argv[2]) == "mesh", o.mac = std::string(argv[1]) == "mac";
    if (o.mac) {
      o.rank = [](const std::string &a, const std::vector<Iface> &) { return a.rfind("127.0.0.", 0) == 0 ? atoi(a.c_str() + 8) : a.rfind("127.", 0) == 0 || a.find('.') == std::string::npos ? 0 : 200; };
      Json l;
      Json::parse(getenv("IFACES") ? getenv("IFACES") : "{}", l);
      std::vector<Iface> have;
      for (const auto &[name, x] : l.map()) for (const Json &i : x.list()) have.push_back({name, i["address"].s(), i["netmask"].s(), ""});
      o.ifaces = [have] { return have; };
      o.upgradeCooldown = 3500, o.upgradeTimeout = 1200;
    }
    o.load = [&] { return pairing; };
    o.save = [&](const Json &p) { say(Json::List{"save", p}); };
    o.clear = [&] { say(Json::List{"clear"}); };
    o.resolve = [&](const std::string &) { return seen; };
    o.blocked = [&] { return blocked; };
    o.busy = [&] { return busy; };
    o.partner = [&] { return partner; };
    o.tailnet = [&] { return tail; };
    Link link(loop, quiet, o);
    const auto ble = std::make_shared<Link::Ble>();
    ble->near = [&](const std::string &) { return near; };
    ble->open = [&](const std::string &, std::function<void(int, const std::string &)> done) { loop.post([done, pipe] { done(pipe, pipe ? "" : "the pipe broke"); }); };
    link.useBle(ble);
    link.onState([&] {
      const Json s = link.snapshot();
      Json l = s["link"];
      l.set("rtt", Json());
      const std::string t = Json(Json::List{"state", l, s["pairing"], s["paired"]}).text();
      if (t != last) std::cout << (last = t) << std::endl;
    });
    for (const char *t : {"welcome", "closed", "transport"}) link.on(t, [&, t = std::string(t)](const Json &) { say(Json::List{"event", t, link.authed(), !link.authed() ? "" : link.ble() ? "ble" : "ip"}); });
    for (const char *t : {"clip", "rtc.offer", "k.mm"}) link.on(t, [&](const Json &m) { say(Json::List{"message", m}); });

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
        const std::string &op = m["op"].s();
        if (op == "start") link.start();
        else if (op == "pair") link.startPairing({m["address"].s(), m["macName"].s(), m["id"].s(), m["route"].s(), m["port"].i()});
        else if (op == "confirm") link.confirmCode();
        else if (op == "cancel") link.cancelPair();
        else if (op == "disconnect") link.disconnect();
        else if (op == "connect") link.connect(m["takeover"].yes());
        else if (op == "forget") link.forget();
        else if (op == "yield") link.yieldSession();
        else if (op == "poke") link.poke();
        else if (op == "destroy") o.mesh ? link.destroy() : void();
        else if (op == "route") link.setRoute(m["address"].s());
        else if (op == "send") say(Json::List{"sent", link.send(m["m"])});
        else if (op == "seen") seen = m["v"], m["better"].yes() ? void(link.upgradeIfBetter()) : void();
        else if (op == "blocked") blocked = m["on"].yes();
        else if (op == "busy") busy = m["on"].yes(), partner = m["partner"].yes();
        else if (op == "tailnet") tail = m["on"].yes();
        else if (op == "ble") near = m["near"].yes(), pipe = m["port"].i();
        else if (op == "hold") quiet.hold(m["key"].s(), m["on"].yes());
        else if (op == "bleInput") link.useRoute([](const LinkSockPtr &a, const LinkSockPtr &c, const Json &x) { return bleRoute(a, c, x, [](const LinkSockPtr &s) { return s->open(); }); });
        else if (op == "bleAgain") link.bleAgain();
      }
    });
    loop.run();
    loop.unwatch(0);
  }
  return 0;
}
