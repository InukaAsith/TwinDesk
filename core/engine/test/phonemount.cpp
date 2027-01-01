// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{phonemount,usbadb}.cpp for phonemount.js: a step a line in, what it did out. With a system, an adb and a secret as arguments: the
// server as it is, on its thread, for real requests.
#include "../jstext.h"
#include "../phonemount.h"
#include "../usbadb.h"
#include "hand.h"
#include <iostream>

using namespace td;

namespace {

Json said = Json::List{}, env;
void say(Json::List l) { said.push(Json(std::move(l))); }
std::vector<std::function<void()>> later;
std::map<int, std::function<void(const Json &)>> asked;
int asks = 0;

struct FakeMounter final : Mounter {
  void mount(const To &to, std::function<void(const std::string &, const std::string &)> done) override {
    say({"mount", to.url, to.user, to.password, to.volume, to.port}), asked[++asks] = [done](const Json &a) { done(a["at"].s(), a["error"].s()); };
  }
  void mountedAt(int port, std::function<void(const std::string &)> done) override { say({"mountedAt", port}), asked[++asks] = [done](const Json &a) { done(a["at"].s()); }; }
  void unmount(const std::string &at, std::function<void()> done) override { say({"unmount", at}), asked[++asks] = [done](const Json &) { done(); }; }
  void unmountNow(const std::string &at) override { say({"unmountNow", at}); }
  void reveal(const std::string &at) override { say({"reveal", at}); }
};
struct FakeServer final : PhoneMount::Server {
  int port = 0, ports = 5000;
  void listen(std::function<void(int, const std::string &)> done) override {
    if (!port) port = ++ports, say({"listen", port});
    later.push_back([done, p = port] { done(p, ""); });
  }
  void close() override {
    if (port) say({"close"});
    port = 0;
  }
  void volume(const std::string &) override {}
  void clear() override {}
};
adb::Sys sys(const std::string &s) { return s == "mac" ? adb::Mac : s == "windows" ? adb::Windows : adb::Linux; }

int real(const std::string &how, const std::string &adb, const std::string &secret) {
  Loop loop;
  std::unique_ptr<PhoneMount> m;
  struct Here final : Mounter {
    void mount(const To &to, std::function<void(const std::string &, const std::string &)> done) override { std::cout << Json{{"url", to.url}}.text() << std::endl, done("Z:", ""); }
    void mountedAt(int, std::function<void(const std::string &)> done) override { done("Z:"); }
    void unmount(const std::string &, std::function<void()> done) override { done(); }
    void unmountNow(const std::string &) override {}
    void reveal(const std::string &) override {}
  };
  std::list<std::unique_ptr<Program>> running;
  int uses = 0;
  PhoneMount::Hooks h;
  h.adbHere = h.linked = [] { return true; };
  h.present = [](std::function<void(bool)> done) { done(true); };
  h.bin = [adb] { return adb; };
  h.wifi = [] { return std::string(); };
  h.name = [] { return std::string("POCO & <Ä> 'x'"); };
  h.change = [] {};
  h.use = [&](const std::string &, bool on) { uses += on ? 1 : -1; };
  h.adb = [&](adb::Args a, int ms, Adb::Done done) {
    a.insert(a.begin(), adb);
    Program::Options o;
    o.ms = ms;
    const auto at = running.insert(running.end(), nullptr);
    *at = std::make_unique<Program>(loop, a, o, [&running, at, done](const Program::Result &r) {
      const auto keep = std::move(*at);
      running.erase(at);
      done(r);
    });
  };
  h.password = "pass", h.secret = secret;
  std::thread in([&] {
    loop.post([&] { m = std::make_unique<PhoneMount>(loop, &loop, sys(how), std::make_unique<Here>(), std::move(h)), m->mount(); });
    for (std::string line; std::getline(std::cin, line);) loop.post([&] { std::cout << Json{{"uses", uses}}.text() << std::endl; });
    loop.post([&] { m.reset(), running.clear(), loop.stop(); });
  });
  loop.run();
  in.join();
  return 0;
}

} // namespace

int main(int argc, char **argv) {
  if (argc > 3) return real(argv[1], argv[2], argv[3]);
  Hand clock;
  std::unique_ptr<PhoneMount> m;
  std::unique_ptr<UsbAdb> usb;
  for (std::string line; std::getline(std::cin, line);) {
    Json x;
    if (!Json::parse(line, x)) return 1;
    said = Json::List{};
    if (x["env"]) env = x["env"];
    const Json &s = x["step"], &w = s.at(0);
    Json value;
    if (w.is("new")) {
      m.reset(), clock.timers.clear(), asked.clear(), asks = 0, said = Json::List{};
      PhoneMount::Hooks h;
      h.adbHere = [] { return env["available"].yes(); };
      h.linked = [] { return env["linked"].yes(); };
      h.present = [](std::function<void(bool)> done) { say({"present"}), asked[++asks] = [done](const Json &a) { done(a["yes"].yes()); }; };
      h.adb = [](adb::Args a, int ms, Adb::Done done) {
        std::string c;
        for (const auto &p : a) c += (c.empty() ? "" : " ") + p;
        say({"adb", c, ms});
        asked[++asks] = [done](const Json &a) {
          Adb::Result r;
          r.code = 0, r.out = a["out"].s();
          done(r);
        };
      };
      h.bin = [] { return std::string("adb"); };
      h.wifi = [] { return env["wifi"].s(); };
      h.name = [] { return env["linked"].yes() ? env["name"].s() : ""; };
      h.change = [] { say({"change"}); };
      h.password = "pass", h.secret = "cafe";
      h.server = std::make_unique<FakeServer>();
      m = std::make_unique<PhoneMount>(clock, nullptr, sys(s.at(1).s()), std::make_unique<FakeMounter>(), std::move(h));
    } else if (w.is("mount")) m->mount();
    else if (w.is("unmount")) m->unmount();
    else if (w.is("stop")) m->stop();
    else if (w.is("reveal")) m->reveal();
    else if (w.is("shutdown")) m->shutdown();
    else if (w.is("pass")) clock.pass(s.at(1).i());
    else if (w.is("answer")) {
      const auto fn = std::move(asked[s.at(1).i()]);
      asked.erase(s.at(1).i());
      if (fn) fn(s.at(2));
    } else if (w.is("names")) {
      Json l = Json::List{};
      for (const Json &n : s.at(1).list()) {
        Json one = Json::List{PhoneDav::type(n.s())};
        for (const auto k : {adb::Linux, adb::Windows, adb::Mac}) one.push(PhoneDav::hidden(k, n.s())), one.push(PhoneDav::kept(k, n.s()));
        l.push(one);
      }
      value = l;
    } else if (w.is("ioreg")) value = UsbAdb::ioreg(s.at(1).s());
    else if (w.is("count")) value = UsbAdb::count(s.at(1).s());
    else if (w.is("usb")) { // the cable, with a helper that watches or without
      usb = std::make_unique<UsbAdb>(clock, [](UsbAdb::Done done) { say({"system"}), done(env["cable"].yes()); });
      usb->onChange = [](bool on) { say({"usb", on}); };
    } else if (w.is("helper")) usb->answered(s.at(1).kind() == Json::Null ? std::nullopt : std::optional(s.at(1).yes()));
    else if (w.is("event")) usb->event(s.at(1).yes());
    else if (w.is("present")) usb->present([](bool on) { say({"here", on}); }), clock.pass(0);
    while (!later.empty()) {
      const auto l = std::move(later);
      later.clear();
      for (const auto &fn : l) fn();
    }
    Json o{{"did", said}, {"value", value}};
    if (m) o.set("view", m->view());
    std::cout << o.text() << std::endl;
  }
}
