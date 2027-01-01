// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{foldershare,shareserver,mounter}.cpp for foldershare.js: a step a line in, what it did out. With a key and a certificate as
// arguments: the servers as they are, on their threads, for real requests.
#include "../foldershare.h"
#include "../jstext.h"
#include "hand.h"
#include <iostream>
#ifdef _WIN32
#include <winsock2.h>
#else
#include <unistd.h>
#endif

using namespace td;

namespace {

Json said = Json::List{}, env;
void say(Json::List l) { said.push(Json(std::move(l))); }
std::vector<std::function<void()>> later; // what a promise does after the step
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
struct FakeNet final : ShareNet {
  int port = 0, ports = 5000, proxies = 6000;
  bool proxied = false;
  void serve(std::vector<std::string> folders, std::function<void(int, const std::string &)> done) override {
    std::string e;
    for (const auto &f : folders) {
      if (!e.empty()) break;
      say({"mkdir", f});
      for (const Json &x : env["bad"].list()) if (x.is(f)) e = "EACCES: permission denied, mkdir '" + f + "'";
    }
    if (e.empty() && !port) {
      if (!env["tls"]) e = "no certificate yet";
      else port = ++ports, say({"serve", port});
    }
    later.push_back([this, done, e] { done(port, e); });
  }
  void close() override {
    if (port) say({"serve off"});
    port = 0;
  }
  void cut() override { say({"cut"}); }
  void proxy(ShareProxy::To to, std::function<void(int, const std::string &)> done) override {
    unproxy();
    proxied = true;
    say({"proxy", to.host, to.port, to.fp});
    later.push_back([done, p = ++proxies] { done(p, ""); });
  }
  void unproxy() override {
    if (proxied) say({"unproxy"});
    proxied = false;
  }
};

Json settings;
void set(const Json &m) {
  for (const auto &[k, v] : m.map()) settings.ref("hub").set(k, v);
}
FolderShare::Hooks hooks() {
  FolderShare::Hooks h;
  h.peer = []() -> std::optional<PhoneHub::Peer> { return env["peer"] ? std::optional(PhoneHub::Peer{env["peer"]["id"].s(), "Phone", "android"}) : std::nullopt; };
  h.address = [] { return env["peer"]["address"].s(); };
  h.ble = [] { return env["peer"]["ble"].yes(); };
  h.settings = []() -> const Json & { return settings; };
  h.fallback = "/home/me/MacShare", h.home = "/home/me", h.computer = "box.local";
  return h;
}

int real(const std::string &key, const std::string &cert, const std::string &home) {
  Loop loop;
  std::unique_ptr<FolderShare> f;
  const auto out = [](const Json &m) { std::cout << m.text() << std::endl; };
  struct Finder final : Mounter {
    std::function<void(const Json &)> out;
    void mount(const To &to, std::function<void(const std::string &, const std::string &)> done) override { out(Json{{"mount", to.url}}), done("Z:", ""); }
    void mountedAt(int, std::function<void(const std::string &)> done) override { done("Z:"); }
    void unmount(const std::string &, std::function<void()> done) override { done(); }
    void unmountNow(const std::string &) override {}
    void reveal(const std::string &) override {}
  };
  auto m = std::make_unique<Finder>();
  m->out = out;
  FolderShare::Hooks h = hooks();
  h.home = home, h.fallback = home + "/MacShare";
  char name[256] = "";
  gethostname(name, sizeof name - 1);
  h.computer = name;
  h.set = set, h.change = [] {};
  h.send = [&](const Json &x) { out(Json{{"say", x}}); };
  h.log = [&](const std::string &s) { out(Json{{"log", s}}); };
  h.cable = [](const std::string &) { return std::string("usb"); };
  h.adb = [&](adb::Args a, int, Adb::Done done) { // forward: where the phone's port is here
    Adb::Result r;
    r.code = 0, r.out = a[2] == "forward" ? a[4].substr(4) + "\n" : "";
    loop.post([done, r] { done(r); });
  };
  h.tls = [=] { return std::pair(key, cert); };
  std::thread in([&] {
    loop.post([&] { f = std::make_unique<FolderShare>(loop, &loop, std::move(m), std::move(h)); });
    for (std::string line; std::getline(std::cin, line);) loop.post([&, line] {
      Json x;
      if (!Json::parse(line, x)) return;
      if (x["env"]) env = x["env"];
      if (x["settings"]) settings = x["settings"];
      if (x["offer"]) f->offer(x["offer"]);
      if (x["started"]) f->started();
      if (x["stopped"]) f->stopped();
      if (x["act"]) f->act(x["act"].at(0).s(), x["act"].at(1));
    });
    loop.post([&] { f.reset(), loop.stop(); });
  });
  loop.run();
  in.join();
  return 0;
}

Json parsed(const Json &s) {
  const std::string &w = s.at(1).s();
  const auto names = [&] {
    std::vector<std::string> l;
    for (const Json &x : s.at(2).list()) l.push_back(x.s());
    return l;
  };
  if (w == "gvfs") return mounted::gvfs(names(), s.at(3).i());
  if (w == "netUse") return mounted::netUse(s.at(2).s(), s.at(3).i());
  if (w == "table") return mounted::table(s.at(2).s(), s.at(3).i());
  if (w == "gioError") return mounted::gioError(s.at(2).s(), s.at(3).s(), s.at(4).yes());
  if (w == "netError") return mounted::netError(s.at(2).s(), s.at(3).s());
  return mounted::labelKey(s.at(2).s());
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 3) {
    const auto read = [](const char *p) { std::ifstream f(p); return std::string(std::istreambuf_iterator<char>(f), {}); };
    return real(read(argv[1]), read(argv[2]), argv[3]);
  }
  Hand clock;
  std::unique_ptr<FolderShare> f;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    said = Json::List{};
    if (m["env"]) env = m["env"];
    if (m["settings"]) settings = m["settings"];
    const Json &s = m["step"];
    const Json &w = s.at(0);
    Json value;
    if (w.is("new")) {
      f.reset(), clock.timers.clear(), asked.clear(), asks = 0, said = Json::List{};
      FolderShare::Hooks h = hooks();
      h.set = [](const Json &x) { set(x), say({"set", settings["hub"]["shareMount"], settings["hub"]["shareServe"], settings["hub"]["shareFolder"]}); };
      h.send = [](const Json &x) { say({"say", x}); };
      h.change = [] { say({"change"}); };
      h.log = [](const std::string &x) { say({"log", x}); };
      if (s.at(1)["adb"]) h.adb = [](adb::Args a, int ms, Adb::Done done) {
        std::string c;
        for (const auto &x : a) c += (c.empty() ? "" : " ") + x;
        say({"adb", c, ms});
        asked[++asks] = [done](const Json &x) {
          Adb::Result r;
          r.out = x["out"].s(), r.err = x["err"].s();
          done(r);
        };
      };
      h.cable = [](const std::string &) { return env["cable"].s(); };
      if (s.at(1)["choose"]) h.choose = [](std::function<void(const std::string &)> done) { say({"choose"}), asked[++asks] = [done](const Json &x) { done(x["path"].s()); }; };
      if (s.at(1)["wifi"]) h.wifi = [](bool on, std::function<void(bool)> done) {
        say({"wifi", on});
        if (on) asked[++asks] = [done](const Json &x) { done(x["ok"].yes()); };
      };
      h.token = "feedfacefeedfacefeedfacefeedface";
      h.net = std::make_unique<FakeNet>();
      f = std::make_unique<FolderShare>(clock, nullptr, std::make_unique<FakeMounter>(), std::move(h));
    } else if (w.is("started")) f->started();
    else if (w.is("stopped")) f->stopped();
    else if (w.is("offer")) f->offer(s.at(1));
    else if (w.is("act")) f->act(s.at(1).s(), s.at(2));
    else if (w.is("pass")) clock.pass(s.at(1).i());
    else if (w.is("answer")) {
      const auto fn = std::move(asked[s.at(1).i()]);
      asked.erase(s.at(1).i());
      if (fn) fn(s.at(2));
    } else if (w.is("end")) f.reset();
    else if (w.is("parse")) value = parsed(s);
    while (!later.empty()) {
      const auto l = std::move(later);
      later.clear();
      for (const auto &fn : l) fn();
    }
    Json o{{"did", said}, {"value", value}};
    if (f) {
      o.set("view", f->view());
      Json states = Json::List{};
      for (const char *a : {"192.168.1.5", "::ffff:192.168.1.5", "127.0.0.1", "10.0.0.9"}) {
        const ShareState st = f->state(a);
        Json roots = Json::List{};
        for (const auto &r : st.roots) roots.push(Json{{"name", r.name}, {"path", r.path}});
        states.push(Json::List{st.allowed, st.serving, st.folder, st.top ? roots : Json()});
      }
      o.set("states", states);
    }
    std::cout << o.text() << std::endl;
  }
}
