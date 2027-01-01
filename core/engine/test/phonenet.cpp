// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/phonenet.cpp for phonenet.js: a step a line in, what it did out. With the phone's port as an argument: a real network, on its threads.
#include "../phonenet.h"
#include "../jstext.h"
#include "../weburl.h"
#include "fakenet.h"
#include "hand.h"
#include <iostream>

using namespace td;

namespace {
Json said = Json::List{}, env;
int secrets = 0;
std::string counted(int n) {
  std::string s = std::to_string(++secrets);
  return std::string(size_t(n) * 2 - s.size(), '0') + s;
}

int real(int port, const std::string &gsettings) {
  Loop loop;
  PhoneNet::Hooks h;
  h.peer = [] { return PhoneHub::Peer{"p", "Phone", "android"}; };
  h.ble = [] { return false; };
  h.address = [] { return std::string("127.0.0.1"); };
  h.on = [] { return true; };
  h.set = [](bool) {};
  std::string token;
  h.send = [&](const Json &m) { token = m["token"].s(); };
  std::unique_ptr<PhoneNet> p;
  bool told = false;
  h.change = [&] {
    if (!p || told) return;
    const Json v = p->view();
    if (!v["state"].is("on")) return;
    told = true;
    std::cout << Json{{"port", v["port"]}, {"token", token}}.text() << std::endl;
  };
  h.log = [](const std::string &s) { std::cerr << s << '\n'; };
  h.file = gsettings.empty() ? "" : gsettings + "/proxy.json";
  p = std::make_unique<PhoneNet>(loop, &loop, gsettings.empty() ? nullptr : SysProxy::gnome(&loop, "GNOME"), h);
  p->started();
#ifdef __APPLE__
  const Json at = Json::List{"127.0.0.1"}; // nobody says no at 127.0.0.2 there
#else
  const Json at = Json::List{"127.0.0.2", "127.0.0.1"};
#endif
  p->message(Json{{"can", true}, {"state", "on"}, {"port", port}, {"addrs", at}});
  std::thread in([&] { // until its stdin ends
    while (std::cin.get() != EOF) {}
    loop.post([&] { std::cout << p->view().text() << std::endl, p.reset(), loop.stop(); });
  });
  loop.run();
  in.join();
  return 0;
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 1) return real(atoi(argv[1]), argc > 2 ? argv[2] : "");
  Hand clock;
  FakeNet net;
  net.say = [](Json::List l) { said.push(Json(std::move(l))); };
  std::unique_ptr<PhoneNet> p;
  std::map<int, std::function<void(const std::string &, const Json &)>> asked;
  int asks = 0;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    said = Json::List{};
    if (m["env"].kind() == Json::Object) env = m["env"];
    net.refuse = env["refuse"].s();
    const Json &s = m["step"];
    const Json &w = s.at(0);
    Json value;
    if (w.is("new")) {
      p.reset(), clock.timers.clear(), asked.clear();
      secrets = asks = net.next = 0, net.port = 40000, clock.at = int64_t(s.at(2).num()), said = Json::List{};
      PhoneNet::Hooks h;
      h.peer = []() -> std::optional<PhoneHub::Peer> {
        if (env["peer"].kind() != Json::Object) return std::nullopt;
        return PhoneHub::Peer{env["peer"]["id"].s(), env["peer"]["name"].s(), "android"};
      };
      h.ble = [] { return env["ble"].yes(); };
      h.address = [] { return std::string("::ffff:192.168.1.9"); };
      h.on = [] { return env["on"].yes(); };
      h.set = [](bool on) { env.set("on", on), said.push(Json::List{"set", on}); };
      h.send = [](const Json &m) { said.push(Json::List{"say", m}); };
      h.change = [] {};
      h.log = [](const std::string &s) { said.push(Json::List{"log", s}); };
      h.secret = counted, h.net = &net, h.file = s.at(3).s();
      std::unique_ptr<SysProxy> sys;
      if (s.at(1).is("win")) sys = SysProxy::windows([&](const std::string &cmd, Json args, std::function<void(const std::string &, const Json &)> done) {
        said.push(Json::List{"helper", cmd, args}), asked[++asks] = std::move(done);
      });
      if (s.at(1).is("gnome")) sys = SysProxy::gnome(nullptr, "ubuntu:GNOME", [](const std::vector<std::string> &c, std::string &out) {
        Json l = Json::List{"run"};
        for (const auto &x : c) l.push(x);
        said.push(l), out = env["gs"].s();
        return env["gsCode"].i();
      });
      p = std::make_unique<PhoneNet>(clock, nullptr, std::move(sys), h);
    } else if (w.is("pass")) clock.pass(int64_t(s.at(1).num()));
    else if (w.is("end")) p.reset();
    else if (w.is("started")) p->started();
    else if (w.is("stopped")) p->stopped();
    else if (w.is("message")) p->message(s.at(1));
    else if (w.is("act")) p->act(s.at(1).s(), s.at(2));
    else if (w.is("url")) {
      WebUrl u;
      std::string latin;
      for (size_t k = 0; k < s.at(1).s().size();) latin += char(js::letter(s.at(1).s(), k));
      if (WebUrl::parse(latin, u)) value = Json::List{u.host, u.path, u.search, u.port};
    } else if (w.is("helper")) {
      if (const auto x = asked.find(s.at(1).i()); x != asked.end()) {
        const auto fn = x->second;
        asked.erase(x), fn(s.at(2).s(), s.at(3));
      }
    }
    std::cout << Json{{"said", said}, {"value", value}, {"view", p ? p->view() : Json()}}.text() << std::endl;
  }
}
