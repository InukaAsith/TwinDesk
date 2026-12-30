// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/ble.cpp for ble.js: a line of what happens in, what it did out. The helper and the clock are made up, the
// connections real. `helper <program>`: helper.cpp with a program of the test's.
#include "../ble.h"
#include "../crypto.h"
#include <fcntl.h>
#include <iostream>
#include <unistd.h>

using namespace td;

namespace {

struct Time final : Clock {
  struct T {
    int id;
    int64_t at;
    std::function<void()> fn;
  };
  int64_t t = 1700000000000;
  int seq = 0;
  std::vector<T> l;
  int64_t now() override { return t; }
  int after(int ms, std::function<void()> fn) override { return l.push_back({++seq, t + std::max(ms, 1), std::move(fn)}), seq; }
  void cancel(int id) override { l.erase(std::remove_if(l.begin(), l.end(), [&](const T &x) { return x.id == id; }), l.end()); }
  void forward(int ms) {
    for (const int64_t end = t + ms;;) {
      const auto x = std::min_element(l.begin(), l.end(), [](const T &a, const T &b) { return a.at != b.at ? a.at < b.at : a.id < b.id; });
      if (x == l.end() || x->at > end) return void(t = end);
      t = std::max(t, x->at);
      const auto fn = std::move(x->fn);
      l.erase(x);
      fn();
    }
  }
};

Json::List heard;
void say(Json::List l) { heard.push_back(std::move(l)); }
const Json kEmpty{std::initializer_list<std::pair<std::string, Json>>{}};

struct Made final : Helper {
  Made(Loop &l, Json &c) : Helper(l, {}), loop(l), cfg(c) {}
  Loop &loop;
  Json &cfg;
  Json data = kEmpty;
  static std::string bytes(const std::string &s) {
    static const std::string abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string o;
    uint32_t n = 0;
    int bits = 0;
    for (const char c : s) if (const size_t v = abc.find(c); v != std::string::npos) if (n = n << 6 | uint32_t(v), bits += 6; bits >= 8) bits -= 8, o += char(n >> bits & 255);
    return o;
  }
  bool running() const override { return !(cfg["running"].kind() == Json::Bool && !cfg["running"].yes()); }
  bool send(const std::string &cmd, Json args) override {
    if (!running()) return false;
    if (cmd == "bleSend" || cmd == "blpSend") {
      const std::string b = bytes(args["data"].s()), dev = args["dev"].s();
      data.set(dev, data[dev].s() + toHex(b));
      if (cfg["ack"].yes()) loop.post([this, dev, n = b.size(), ev = cmd == "bleSend" ? "ble.sent" : "blp.sent"] { event(ev, Json{{"dev", dev}, {"bytes", uint64_t(n)}}); });
      return true;
    }
    say({"send", cmd, args.kind() == Json::Null ? kEmpty : args});
    return true;
  }
  void request(const std::string &cmd, Json args, Reply done, int ms) override {
    if (!running()) return loop.post([done] { done("helper not running", Json()); });
    say({"request", cmd, args.kind() == Json::Null ? kEmpty : args, cmd == "bleStart" ? ms : 0});
    loop.post([done, why = cmd == "bleStart" ? cfg["fail"].s() : ""] { done(why, Json()); });
  }
  void emit(const std::string &name, const Json &m) { event(name, m); }
  void again() { ready(); }
};

int program(const char *path) { // helper.cpp itself
  Loop loop;
  int starts = 0, n = 0;
  Helper::Options o;
  o.command = [&] { return std::vector<std::string>{path, std::to_string(++starts)}; };
  Helper h(loop, o);
  const auto print = [](const Json &m) { std::cout << m.text() << std::endl; };
  h.onEvent.push_back([&](const std::string &name, const Json &m) { print(Json::List{"event", name, uint64_t(m["big"].s().size())}); });
  h.onExit.push_back([&] { print(Json::List{"exit", h.error()}); });
  h.onReady.push_back([&] {
    print(Json::List{"ready", starts});
    const auto told = [&](const char *what) { return [&, what](const std::string &e, const Json &m) { print(Json::List{what, e, m["n"]}); if (++n == 4) h.send("die"); if (n == 6) h.stop(), loop.after(50, [&] { loop.stop(); }); }; };
    if (starts == 1) h.request("add", Json{{"n", 1}}, told("add")), h.request("no", Json(), told("no")), h.request("never", Json(), told("never"), 100), h.request("add", Json{{"n", 2}}, told("add2")), h.send("event");
    if (starts == 1) h.request("later", Json(), told("later"), 5000);
    if (starts == 2) h.request("add", Json{{"n", 3}}, told("again"));
  });
  h.start();
  loop.run();
  return 0;
}

} // namespace

int main(int argc, char **argv) {
  if (argc > 2) return program(argv[2]);
  Loop loop;
  Time clock;
  Json cfg;
  std::map<int, int64_t> ports;
  int port = 0;
  std::unique_ptr<Made> helper;
  std::unique_ptr<BleHost> host;
  std::unique_ptr<BleGuest> guest;
  std::unique_ptr<BleLook> look;
  std::unique_ptr<BlePhones> phones;
  ble::WifiQuiet quiet;
  const auto run = [&](const Json &m) {
    const std::string &op = m["op"].s(), &id = m["id"].s();
    if (op == "start") {
      host.reset(), guest.reset(), look.reset(), phones.reset(), helper.reset();
      heard.clear(), clock.l.clear(), clock.t = 1700000000000, ports.clear(), quiet = {};
      cfg = m["cfg"], port = m["port"].i();
      helper = std::make_unique<Made>(loop, cfg);
      const auto info = [&] { return cfg["info"]; };
      const ble::Fire change = {[] { say({"change"}); }};
      const ble::At at{[&] { return port; }, &ports};
      if (m["kind"].is("host")) {
        BleHost::Options o;
        o.at = at, o.info = info, o.enabled = [&] { return cfg["enabled"].yes(); }, o.hold = [&] { return cfg["hold"].yes(); }, o.holdAds = [&] { return cfg["ads"].yes(); }, o.keepTrying = [&] { return cfg["keep"].yes(); };
        o.accept = [&](const std::string &id, const std::string &, const std::string &) { for (const Json &x : cfg["refuse"].list()) if (x.is(id)) return false; return true; };
        host = std::make_unique<BleHost>(loop, clock, *helper, o);
        host->onChange = change, host->onState = {[](const std::string &s) { say({"state", s}); }};
      } else if (m["kind"].is("guest")) guest = std::make_unique<BleGuest>(loop, clock, *helper, info), guest->onChange = change, guest->onInvite = {[](const std::string &id) { say({"invite", id}); }};
      else if (m["kind"].is("look")) look = std::make_unique<BleLook>(clock, *helper, info), look->onChange = change;
      else phones = std::make_unique<BlePhones>(loop, clock, *helper, BlePhones::Options{at, info, {}}), phones->onChange = change;
    } else if (op == "cfg") {
      for (const auto &[k, v] : m["cfg"].map()) cfg.set(k, v);
      if (phones && m.has("autoLink")) phones->autoLink = m["autoLink"].yes();
    } else if (op == "ev") helper->emit(m["name"].s(), m["m"]);
    else if (op == "ready") helper->again();
    else if (op == "forward") clock.forward(m["ms"].i());
    else if (op == "apply") host->apply();
    else if (op == "invite") say({"invited", host ? host->invite(id, m["user"].yes()) : look ? look->invite(id) : phones->invite(id)});
    else if (op == "scan") guest ? guest->scan(m["on"].yes()) : phones->scan(m["on"].yes());
    else if (op == "burst") phones->burst(m["ms"].i());
    else if (op == "look") look ? look->look(m["on"].yes()) : phones->look(m["addr"].s(), m["steady"].yes());
    else if (op == "linked") say({"linked", phones->linked(id)});
    else if (op == "open") guest->open(id, [](const std::string &e, int p) { say({"opened", e, p}); });
    else if (op == "clear") guest->clearInvite(id);
    else if (op == "drop") guest->drop();
    else if (op == "trim") phones->trim();
    else if (op == "stop") guest ? guest->stop() : phones->stop();
    else if (op == "policy") {
      const int64_t now = int64_t(m["now"].num());
      const ble::Policy p = ble::policy(now, m["on"].yes(), m["window"].yes(), m["session"].yes(), m["ble"].yes(), int64_t(m["ended"].num()));
      say({"policy", p.look, p.keep, p.hold, ble::proven(now, int64_t(m["moved"].num()), int64_t(m["rx"].num())), quiet.check(now, m["on"].yes(), m["session"].yes() ? m["address"].s() : "", m["ble"].yes(), m["group"].yes())});
    }
    loop.after(m["wait"].i(12), [&] {
      const Json l = host ? host->list() : guest ? guest->list() : look ? look->list() : phones->list();
      std::cout << Json(Json::List{heard, l, host ? host->radio() : "", uint64_t(ports.size()), uint64_t(ble::Pipe::backlog()), helper->data}).text() << std::endl;
      heard.clear();
    });
  };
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
      run(m);
    }
  });
  loop.run();
  loop.unwatch(0);
}
