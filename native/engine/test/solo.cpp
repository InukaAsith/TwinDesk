// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ link of a Mac with one device (maclink.cpp) for maclink.js, a line at a time. solo.js: today's, behind the same words.
#include "../maclink.h"
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

using namespace td;

int main(int, char **argv) { // the hosts
  const auto say = [](Json m) { std::cout << m.text() << std::endl; };
  Loop loop;
  {
    Quiet quiet(loop);
    std::map<std::string, Json> seen;
    Json hosts;
    Json::parse(argv[1], hosts);
    bool blocked = false, tail = false;
    std::string last;
    std::unique_ptr<MacLink> link;
    MacLink::Options o;
    o.id = "me", o.name = "Mé";
    o.load = [&] { return hosts; };
    o.save = [&](const Json &l) { say(Json::List{"save", l}); };
    o.resolve = [&](const std::string &id) { return seen[id]; };
    o.canConnect = [&] { return !blocked; };
    o.tailnet = [&] { return tail; };
    MacLink::Events on;
    on.change = [&] {
      const std::string t = Json(Json::List{"state", link->view()}).text();
      if (t != last) std::cout << (last = t) << std::endl;
    };
    on.welcome = [&](const Json &) { say(Json::List{"event", "welcome", (*link->host())["id"], (*link->host())["name"]}); };
    on.closed = [&] { say(Json::List{"event", "closed", link->authed()}); };
    on.message = [&](const Json &m) { say(Json::List{"message", m}); };
    link = std::make_unique<MacLink>(loop, quiet, o, on);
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
        const std::string &op = m["op"].s(), &id = m["id"].s();
        const Json &p = m["prefer"];
        if (op == "start") link->start();
        else if (op == "stop") link->stop();
        else if (op == "pair") link->startPairing(m["address"].s(), m["port"].i(), m["name"].s());
        else if (op == "confirm") link->confirmCode();
        else if (op == "cancel") link->cancelPair();
        else if (op == "disconnect") link->disconnect();
        else if (op == "connect") link->connect(m["takeover"].yes(), p.kind() == Json::String ? p.s() : p["id"].s(), p["address"].s(), p["port"].i());
        else if (op == "forget") link->forget(id);
        else if (op == "poke") link->poke();
        else if (op == "send") link->send(m["m"]);
        else if (op == "seen") seen[id] = m["v"];
        else if (op == "blocked") blocked = m["on"].yes();
        else if (op == "tailnet") tail = m["on"].yes();
        else if (op == "hold") quiet.hold(m["key"].s(), m["on"].yes());
      }
    });
    loop.run();
    loop.unwatch(0);
    on.change = nullptr;
  }
  return 0;
}
