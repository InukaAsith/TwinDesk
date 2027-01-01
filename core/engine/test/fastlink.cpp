// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// fastlink.h: off unless asked for, one network at a time, never again after it failed, gone when no files are left.
#include "../fastlink.h"
#include "time.h"
#include <cassert>
#include <iostream>

using namespace td;

namespace {
struct Rig {
  Time clock;
  bool on = true, able = true;
  std::vector<std::string> out;
  std::function<void(const std::string &)> hosted;
  int hosts = 0, unhosts = 0;
  FastLink link{clock, options()};
  FastLink::Options options() {
    FastLink::Options o;
    o.send = [this](const Json &m) { out.push_back(m.has("ssid") ? "join" : m.has("ask") ? "ask" : m.has("on") ? "on" : "off"); };
    o.on = [this] { return on; }, o.able = [this] { return able; };
    o.host = [this](const std::string &, const std::string &pass, std::function<void(const std::string &)> done) { assert(pass.size() >= 8), hosts++, hosted = std::move(done); };
    o.unhost = [this] { unhosts++; };
    return o;
  }
  std::string said() {
    std::string s;
    for (const auto &x : std::exchange(out, {})) s += (s.empty() ? "" : " ") + x;
    return s;
  }
  void say(const char *text) {
    Json m;
    assert(Json::parse(text, m) && link.message(m));
  }
  void go(int seconds) { for (int i = 0; i < seconds; i++) clock.forward(1000), link.bytes(); }
  void up() {
    link.started();
    link.offered(5e9), go(5);
    assert(said() == "on ask");
    say(R"({"t":"net.fast","can":true})"), hosted("");
    assert(said() == "join" && hosts == 1);
    say(R"({"t":"net.fast","ok":true})");
    assert(link.up());
  }
};
} // namespace

int main() {
  { // the switch is off: not a word, not a network
    Rig r;
    r.on = false, r.link.started(), r.link.offered(5e9), r.go(60);
    assert(r.said().empty() && !r.hosts && r.clock.l.empty());
  }
  { // little to send, or a session it isn't for
    Rig r;
    r.link.started(), r.link.offered(50e6), r.go(60);
    assert(r.said() == "on" && !r.hosts);
    for (int i = 0; i < 4; i++) r.link.offered(50e6); // many smaller ones are as good
    r.go(5);
    assert(r.said() == "ask");
    Rig q;
    q.able = false, q.link.started(), q.link.offered(5e9), q.go(60);
    assert(q.said().empty());
  }
  { // up, kept while bytes move, gone 20 s after the last; up again for the next
    Rig r;
    r.up(), r.go(300);
    assert(r.link.up() && !r.unhosts);
    r.clock.forward(25000);
    assert(!r.link.up() && r.said() == "off" && r.unhosts == 1 && r.clock.l.empty());
    r.go(10);
    assert(r.said().empty());
    r.link.offered(1e9), r.go(5);
    assert(r.said() == "ask");
  }
  { // it couldn't join: not again in this session
    Rig r;
    r.link.started(), r.link.offered(5e9), r.go(5), r.say(R"({"t":"net.fast","can":true})"), r.hosted("");
    r.said(), r.say(R"({"t":"net.fast","off":true,"error":"couldn’t join"})");
    assert(r.unhosts == 1 && r.link.view()["error"].is("couldn’t join"));
    r.link.offered(5e9), r.go(60);
    assert(r.said().empty() && r.hosts == 1);
  }
  { // no answer (an older TwinDesk), nobody joins, the PC can't host, not now
    Rig r;
    r.link.started(), r.link.offered(5e9), r.go(60);
    assert(r.said() == "on ask" && !r.hosts && !r.unhosts);
    Rig q;
    q.link.started(), q.link.offered(5e9), q.go(5), q.say(R"({"t":"net.fast","can":true})"), q.hosted(""), q.go(70);
    assert(q.said() == "on ask join off" && q.unhosts == 1);
    Rig s;
    s.link.started(), s.link.offered(5e9), s.go(5), s.say(R"({"t":"net.fast","can":true})"), s.hosted("busy");
    s.go(60);
    assert(s.said() == "on ask" && s.unhosts == 1);
    Rig l;
    l.link.started(), l.link.offered(5e9), l.go(5), l.say(R"({"t":"net.fast","can":false,"later":true})"), l.go(60);
    assert(l.said() == "on ask");
    l.link.offered(5e9), l.go(5);
    assert(l.said() == "ask");
  }
  { // the session goes to Bluetooth, ends, or the switch goes off, while it's up and while the network starts
    Rig r;
    r.up(), r.able = false, r.link.moved();
    assert(r.said() == "off" && r.unhosts == 1);
    Rig q;
    q.up(), q.on = false, q.link.changed();
    assert(q.said() == "off" && q.unhosts == 1);
    Rig s;
    s.link.started(), s.link.offered(5e9), s.go(5), s.say(R"({"t":"net.fast","can":true})"), s.link.ended(), s.said(), s.hosted("");
    assert(s.said().empty() && s.unhosts == 1 && s.clock.l.empty());
  }
  std::cout << "fastlink: ok" << std::endl;
}
