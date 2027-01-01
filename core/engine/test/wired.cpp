// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{wired,iosnet}.cpp for wired.js: a step a line in, what they did out. With an argument: real connections, usbmuxd's place taken by it.
#include "../iosnet.h"
#include "../wired.h"
#include "fakenet.h"
#include "hand.h"
#include <iostream>
#include <thread>

using namespace td;

namespace {
Json said = Json::List{}, env;
void say(Json::List l) { said.push(Json(std::move(l))); }
std::vector<Wired::Phone> phones() {
  std::vector<Wired::Phone> l;
  for (const Json &p : env["phones"].list()) l.push_back({p["id"].s(), p["name"].s(), p["os"].s(), p["address"].s(), p["ble"].yes(), p["ice"].yes(), reinterpret_cast<const void *>(intptr_t(p["n"].i()))});
  return l;
}

struct There final : Sockets { // the real ones, with usbmuxd at a port of the test's
  There(Loop &l, int p) : real(l), port(p) {}
  std::shared_ptr<TcpSock> tcp(const std::string &ip, int p) override { return real.tcp(ip, p == 27015 ? port : p); }
  std::shared_ptr<TcpSock> local(const std::string &) override { return real.tcp("127.0.0.1", port); }
  std::shared_ptr<Datagrams> udp() override { return real.udp(); }
  std::unique_ptr<Listener> listen(int p, std::function<void(std::shared_ptr<TcpSock>)> fn, std::string &e) override { return real.listen(p, std::move(fn), e); }
  LoopSockets real;
  const int port;
};
int real(int mux, int server) { // until the test ends it
  Loop loop;
  There net(loop, mux);
  IosNet::Hooks h;
  h.id = "me-id", h.change = [] {};
  auto ios = std::make_unique<IosNet>(loop, net, h);
  ios->ports({server, 0});
  loop.after(20000, [&] { loop.stop(); });
  std::thread in([&] { std::string s; std::getline(std::cin, s), loop.stop(); });
  loop.run(), ios.reset(), in.join();
  return 0;
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 2) return real(atoi(argv[1]), atoi(argv[2]));
  Hand clock;
  FakeNet net;
  net.say = [](Json::List l) { say(std::move(l)); };
  std::unique_ptr<IosNet> ios;
  std::unique_ptr<PhoneHop> hop;
  std::unique_ptr<Wired> wired;
  std::map<int, std::function<void(const Json &)>> waits;
  int asks = 0, secrets = 0;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    said = Json::List{}, env = m["env"];
    const Json &s = m["step"], &w = s.at(0), &a = s.at(1);
    Json value;
    const auto wait = [&](std::function<void(const Json &)> fn) { waits[++asks] = std::move(fn); };
    if (w.is("new")) {
      ios.reset(), wired.reset(), hop.reset(), waits.clear(), net.next = 0, net.socks.clear(), clock.timers.clear();
      clock.at = int64_t(s.at(2).num()), asks = secrets = 0, said = Json::List{};
      if (a.is("cable")) {
        IosNet::Hooks h;
        h.id = "me-id", h.change = [] { say({"change"}); };
        ios = std::make_unique<IosNet>(clock, net, h);
        ios->ports({47800, 0});
      } else {
        Wired::Hooks h;
        h.id = "me-id", h.name = [] { return env["name"].s(); }, h.port = [] { return 47800; }, h.phones = phones, h.paired = [] { return env["paired"].yes(); }, h.adbThere = [] { return env["adb"].yes(); };
        h.devices = [&, wait](std::function<void(std::vector<adb::Device>)> done) {
          say({"devices"});
          wait([done](const Json &r) {
            std::vector<adb::Device> l;
            for (const Json &d : r.list()) l.push_back({d["serial"].s(), d["state"].s()});
            done(l);
          });
        };
        h.adb = [&, wait](adb::Args args, int ms, Adb::Done done) {
          std::string c;
          for (const auto &x : args) c += (c.empty() ? "" : " ") + x;
          say({"adb", c, ms}), wait([done](const Json &r) { done({r["code"].i(), r["out"].s(), r["err"].s()}); });
        };
        h.present = [wait](std::function<void(bool)> done) { say({"present"}), wait([done](const Json &r) { done(r.yes()); }); };
        h.relay = [wait](std::function<void(bool)> done) { say({"relay"}), wait([done](const Json &r) { done(r.yes()); }); };
        h.ice = [] { return Json{{"iceServers", Json::List{Json{{"urls", "turn:127.0.0.1:47802?transport=tcp"}, {"username", "td"}, {"credential", "x"}}}}, {"iceTransportPolicy", "relay"}}; };
        h.give = [](const void *p, const Json &ice) { say({"give", int(intptr_t(p)), ice}); };
        h.change = [] { say({"change"}); }, h.log = [](const std::string &) {};
        h.secret = [&secrets](int n) { const std::string x = std::to_string(++secrets); return std::string(size_t(n) * 2 - x.size(), '0') + x; };
        hop = std::make_unique<PhoneHop>(clock, nullptr, env["folder"].s());
        wired = std::make_unique<Wired>(clock, h, hop.get());
      }
    } else if (w.is("pass")) clock.pass(a.i());
    else if (w.is("answer")) {
      const auto fn = std::move(waits[a.i()]);
      waits.erase(a.i()), fn(s.at(2));
    } else if (ios) {
      if (w.is("name")) ios->name(a.s());
      else if (w.is("ports")) ios->ports({47800, a.i()});
      else if (w.is("ask")) ios->askLink(a.s(), [n = s.at(2)](const std::string &id, const std::string &name) { say({"linked", n, id.empty() ? Json() : Json{{"id", id}, {"name", name}}}); });
      else if (w.is("end")) ios.reset();
      else net.step(s);
    } else if (w.is("poll")) wired->poll();
    else if (w.is("said")) wired->said(a.s(), "Pixel", s.at(2));
    else if (w.is("knows")) value = wired->knows(a);
    else if (w.is("toCable")) value = wired->toCable(a.s());
    else if (w.is("connect")) value = wired->connect(a.s());
    else if (w.is("relay")) wired->relay();
    else if (w.is("iceFor")) value = wired->iceFor(phones().at(size_t(a.i())));
    Json view = Json::List{};
    if (ios) for (const auto &d : ios->view()) view.push(Json{{"serial", d.serial}, {"app", d.app}});
    if (wired) {
      for (const auto &p : phones()) view.push(Json::List{wired->serialOf(p.id), wired->cableSerial(p.id)});
      view.push(wired->wired());
    }
    std::cout << Json{{"said", said}, {"value", value}, {"view", view}}.text() << std::endl;
  }
}
