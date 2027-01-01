// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{tether,tetherrelay,sockets}.cpp for tether.js: a step a line in, what they did out. With an argument: a real network, on its threads.
#include "../tether.h"
#include "fakenet.h"
#include "hand.h"
#include <iostream>

using namespace td;

namespace {
Json said = Json::List{}, env;
int secrets = 0, randoms = 0;
std::string counted(int n) { // a secret that can be told
  std::string s = std::to_string(++secrets);
  return std::string(size_t(n) * 2 - s.size(), '0') + s;
}
uint32_t shuffled() { return uint32_t(++randoms) * 2654435761u; }

int real(const std::string &say) { // offered; the phone's side is tether.js's
  Loop loop;
  Tether::Hooks h;
  h.peer = [] { return PhoneHub::Peer{"p", "Pixel", "android"}; };
  bool on = true;
  h.on = [&] { return on; };
  h.set = [&](bool x) { on = x; };
  std::string port;
  h.send = [&](const Json &m) { if (m["on"].yes()) std::cout << Json{{"port", port}, {"token", m["token"]}}.text() << std::endl; };
  h.change = [] {};
  h.cable = [](const std::string &) { return std::string("S"); };
  h.adb = [&](adb::Args a, int, Adb::Done done) {
    if (a.back() != "tcp:31417") port = a.back().substr(4);
    loop.post([done] { Adb::Result r; r.code = 0; done(r); });
  };
  h.log = [](const std::string &s) { std::cout << Json{{"log", s}}.text() << std::endl; };
  auto t = std::make_unique<Tether>(loop, &loop, h);
  t->started();
  t->message(Json{{"t", "tether.state"}, {"can", true}, {"state", "off"}});
  loop.after(atoi(say.c_str()), [&] { std::cout << t->view().text() << std::endl, t.reset(), loop.stop(); });
  loop.run();
  return 0;
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 1) return real(argv[1]);
  Hand clock;
  FakeNet net;
  net.say = [](Json::List l) { said.push(Json(std::move(l))); };
  std::unique_ptr<Relay> relay;
  std::unique_ptr<IpPackets> packets;
  std::unique_ptr<Tether> t;
  std::map<int, Adb::Done> asked;
  int asks = 0;
  bool broken = false;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    said = Json::List{};
    if (m["env"].kind() == Json::Object) env = m["env"];
    const Json &s = m["step"];
    const Json &w = s.at(0);
    if (w.is("new")) {
      t.reset(), packets.reset(), relay.reset(), clock.timers.clear(), asked.clear();
      secrets = randoms = asks = net.next = 0, net.port = 40000, clock.at = int64_t(s.at(2).num()), said = Json::List{}, broken = false;
      if (s.at(1).is("relay")) {
        Relay::Hooks h;
        h.write = [](std::string p) { said.push(Json::List{"out", toHex(p)}); };
        h.dns = [] { return std::string("9.9.9.9"); }, h.dnsPort = 5353, h.random = shuffled;
        relay = std::make_unique<Relay>(clock, net, h);
        packets = std::make_unique<IpPackets>([&](std::string_view p) { relay->feed(p); });
      } else {
        Tether::Hooks h;
        h.peer = []() -> std::optional<PhoneHub::Peer> {
          if (env["peer"].kind() != Json::Object) return std::nullopt;
          return PhoneHub::Peer{env["peer"]["id"].s(), env["peer"]["name"].s(), "android"};
        };
        h.on = [] { return env["on"].yes(); };
        h.set = [](bool on) { env.set("on", on), said.push(Json::List{"set", on}); };
        h.send = [](const Json &m) { said.push(Json::List{"say", m}); };
        h.change = [] {};
        h.cable = [](const std::string &) { return env["cable"].s(); };
        h.adb = [&](adb::Args a, int ms, Adb::Done done) {
          std::string l;
          for (const auto &x : a) l += (l.empty() ? "" : " ") + x;
          said.push(Json::List{"adb", l, ms}), asked[++asks] = std::move(done);
        };
        h.log = [](const std::string &s) { said.push(Json::List{"log", s}); };
        h.secret = counted, h.random = shuffled, h.dns = [] { return std::string("9.9.9.9"); }, h.net = &net;
        t = std::make_unique<Tether>(clock, nullptr, h);
      }
    } else if (w.is("packet")) relay->feed(unhex(s.at(1).s()));
    else if (w.is("stream")) { if (!broken && !packets->push(unhex(s.at(1).s()))) broken = true, said.push(Json::List{"broken"}); }
    else if (w.is("pass")) clock.pass(int64_t(s.at(1).num()));
    else if (w.is("end")) relay.reset(), t.reset();
    else if (w.is("started")) t->started();
    else if (w.is("stopped")) t->stopped();
    else if (w.is("message")) t->message(s.at(1));
    else if (w.is("act")) t->act(s.at(1).s(), s.at(2));
    else if (w.is("nothing")) {}
    else if (w.is("adb")) {
      if (const auto x = asked.find(s.at(1).i()); x != asked.end()) {
        const auto fn = x->second;
        asked.erase(x);
        Adb::Result r;
        r.code = s.at(2).i(), r.err = s.at(3).s();
        fn(r);
      }
    } else net.step(s);
    Json o{{"said", said}};
    if (relay) o.set("view", Json::List{double(relay->counts->up), double(relay->counts->down), int(relay->counts->flows)});
    if (t) o.set("view", t->view());
    std::cout << o.text() << std::endl;
  }
  t.reset(), relay.reset();
}
