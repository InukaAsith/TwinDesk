// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// updates.cpp and selfupdate.cpp for updates.js: an order a line, and what they did as a line each. The clock is the test's.
//   updates-test            orders
//   updates-test get <url> [file]      a real download, through what this system has for it
//   updates-test real <platform> <exe> <dir> <file> <version>    installs it for real, then ends as the app does
#include "../js.h"
#include "../selfupdate.h"
#include "lines.h"
#include <filesystem>
#include <fstream>
#include <iostream>
#include <map>
#include <thread>

using namespace td;
namespace fs = std::filesystem;

struct Fake final : Clock {
  int64_t t = 1700000000000;
  std::map<std::pair<int64_t, int>, std::function<void()>> list;
  int next = 0;
  int64_t now() override { return t; }
  int after(int ms, std::function<void()> fn) override { return list[{t + std::max(ms, 1), ++next}] = std::move(fn), next; }
  void cancel(int id) override {
    for (auto x = list.begin(); x != list.end(); ++x) if (x->first.second == id) return void(list.erase(x));
  }
  void go(int64_t ms) {
    const int64_t end = t + ms;
    while (!list.empty() && list.begin()->first.first <= end) {
      t = list.begin()->first.first;
      const auto fn = std::move(list.begin()->second);
      list.erase(list.begin());
      fn();
    }
    t = end;
  }
};

static void say(const Json &m) { std::cout << m.text() << std::endl; }

struct Stand final : Updates::Self { // does as it's told, later
  std::string is;
  std::function<void()> checked;
  std::function<void(double)> progress;
  std::function<void(const std::string &, const std::string &)> loaded;
  Done installed;
  std::string kind() const override { return is; }
  void check(std::function<void()> done) override { say(Json::List{"self check"}), checked = done; }
  bool fits(const Json &d) const override { return js::str(d["name"]).find("odd") == std::string::npos; }
  void download(const Json &d, std::function<void(double)> p, std::function<void(const std::string &, const std::string &)> done) override { say(Json::List{"download", d["url"]}), progress = p, loaded = done; }
  void install(const std::string &file, const std::string &version, Done done) override { say(Json::List{"install", file, version}), installed = done; }
  void markStarted() override { say(Json::List{"started"}); }
};

static int get(const std::string &url, const std::string &file) {
  Loop loop;
  Fetch::Ask a;
  a.url = url, a.headers = {{"User-Agent", "TwinDesk"}}, a.file = file, a.ms = 60000, a.plain = url.rfind("http://127.0.0.1", 0) == 0;
  double last = 0;
  Fetch f(loop, a, [&](uint64_t got, uint64_t) { if (double(got) < last) exit(3); last = double(got); }, [&](const Fetch::Answer &r) {
    say(Json{{"status", r.status}, {"error", r.error}, {"got", r.got}, {"sha256", r.sha256}, {"body", r.body.substr(0, 200)}});
    loop.stop();
  });
  loop.run();
  // Its thread still puts away what OpenSSL keeps for it: looked at before, the memory checker takes that for lost.
  for (int k = 0; k < 1000 && fs::exists("/proc/self/task") && std::distance(fs::directory_iterator("/proc/self/task"), {}) > 1; k++) std::this_thread::sleep_for(std::chrono::milliseconds(5));
  return 0;
}

static int real(char **v) {
  Loop loop;
  SelfUpdate::System s;
  s.platform = v[0], s.exe = v[1], s.dir = v[2], s.installed = true;
  if (s.platform == "linux") s.appimage = s.exe;
  s.quit = [&] { loop.stop(); }, s.exit = [] { exit(4); };
  s.relaunch = [](const std::string &exe) { say(Json::List{"relaunch", exe}); };
  s.log = [](const std::string &l) { say(Json::List{"log", l}); };
  SelfUpdate u(loop, loop, s);
  u.install(v[3], v[4], [&](const std::string &e) {
    say(Json::List{"installed", e});
    if (!e.empty()) loop.stop();
    if (s.platform == "win") loop.after(3000, [&] { loop.stop(); }); // there the installer ends the app
  });
  loop.run();
  return 0;
}

int main(int argc, char **argv) {
  if (argc > 1 && std::string(argv[1]) == "/S") { // a stand-in for Windows' installer: says how it was started
    std::ofstream f(fs::u8path(argv[0]).parent_path() / "ran.txt");
    for (int k = 1; k < argc; k++) f << argv[k] << "\n";
    return 0;
  }
  if (argc > 2 && std::string(argv[1]) == "get") return get(argv[2], argc > 3 ? argv[3] : "");
  if (argc > 6 && std::string(argv[1]) == "real") return real(argv + 2);
  Loop loop;
  Fake clock;
  Json settings;
  bool busy = false;
  double idle = 0;
  std::vector<std::function<void(const Updates::Answer &)>> asked;
  Stand *self = nullptr;
  std::unique_ptr<Updates> u;
  std::unique_ptr<SelfUpdate> real;
  std::mutex lock; // the stand-in for programs is asked on the thread
  Json rules;
  std::vector<Json> ran;

  const auto run = [&](const std::vector<std::string> &c, int) {
    std::lock_guard<std::mutex> l(lock);
    Json::List words(c.begin(), c.end());
    ran.push_back(Json::List{"run", words});
    const std::string all = Json(words).text();
    Program::Result r;
    r.code = 0;
    for (const Json &x : rules.list()) if (all.find(x["has"].s()) != std::string::npos) {
      r.code = x["code"].i(), r.out = x["out"].s(), r.err = x["err"].s();
      if (x["app"]) fs::create_directories(fs::u8path(c.back()) / fs::u8path(x["app"].s()) / "Contents");
      if (x["drop"]) fs::remove_all(fs::u8path(c[2]) / fs::u8path(x["drop"].s()));
      break;
    }
    return r;
  };

  lines(loop, [&](const std::string &line) {
    Json m;
    if (!Json::parse(line, m)) return;
    const std::string op = m["op"].s();
    if (op == "version") say(Json::List{version::parse(m["a"].s()).has_value(), version::compare(m["a"].s(), m["b"].s())});
    if (op == "pick") say(version::pick(m["assets"], m["platform"].s(), m["arch"].s(), m["prefer"].s(), m["full"].yes()));
    if (op == "new") {
      u = nullptr, self = nullptr, asked.clear(), clock.list.clear();
      settings = m["settings"], busy = false, idle = 0;
      auto stand = m["self"].kind() == Json::String ? std::make_unique<Stand>() : nullptr;
      if (stand) stand->is = m["self"].s(), self = stand.get();
      Updates::Hooks h;
      h.settings = [&]() -> Json & { return settings; };
      h.save = [&] { say(Json::List{"save", settings["updates"]}); };
      h.changed = [&] { if (u) say(Json::List{"changed", u->view()}); };
      h.ask = [&](const std::string &url, const std::vector<std::pair<std::string, std::string>> &headers, int, std::function<void(const Updates::Answer &)> done) {
        Json all;
        for (const auto &[k, v] : headers) all.set(k, v);
        say(Json::List{"ask", url, all}), asked.push_back(done);
      };
      h.notify = [&](const std::string &a, const std::string &b) { say(Json::List{"notify", a, b}); };
      h.t = [](const std::string &k, const Json &v) { return k + v.text(); };
      h.openUrl = [&](const std::string &x) { say(Json::List{"open", x}); };
      h.showModal = [&] { say(Json::List{"modal"}); };
      h.busy = [&] { return busy; };
      h.idle = [&] { return idle; };
      const Json &o = m["o"];
      u = std::make_unique<Updates>(clock, Updates::Options{o["current"].s(), o["platform"].s(), o["arch"].s(), o["prefer"].s(), o["full"].yes(), o["store"].yes()}, h, std::move(stand));
      if (!u->self()) self = nullptr;
    }
    if (op == "start") u->start();
    if (op == "check") u->check(m["manual"].yes());
    if (op == "skip") u->skip(m["v"].s());
    if (op == "unskip") u->unskip();
    if (op == "open") u->open();
    if (op == "setInstall") u->setInstall(m["on"].yes());
    if (op == "setting") settings.ref("updates").set(m["k"].s(), m["v"]);
    if (op == "use") busy = m["busy"].yes(), idle = m["idle"].num();
    if (op == "tick") clock.go(int64_t(m["ms"].num())), say(Json::List{"ticked"});
    if (op == "answer" && !asked.empty()) {
      const auto fn = asked.front();
      asked.erase(asked.begin());
      fn({m["status"].i(), m["body"].s(), m["error"].s()});
    }
    if (self && op == "checked" && self->checked) self->is = m["kind"].s(), std::exchange(self->checked, nullptr)();
    if (self && op == "progress" && self->progress) self->progress(m["f"].num());
    if (self && op == "loaded" && self->loaded) self->progress = nullptr, std::exchange(self->loaded, nullptr)(m["file"].s(), m["error"].s());
    if (self && op == "installed" && self->installed) std::exchange(self->installed, nullptr)(m["error"].s());

    if (op == "self") { // the real one, with stand-ins for the programs it runs
      rules = m["rules"], ran.clear(), clock.list.clear();
      SelfUpdate::System s;
      s.platform = m["platform"].s(), s.dir = m["dir"].s(), s.exe = m["exe"].s(), s.appimage = m["appimage"].s(), s.installed = m["installed"].yes(), s.plain = true;
      s.quit = [&] { say(Json::List{"quit"}); }, s.exit = [&] { say(Json::List{"exit"}); };
      s.relaunch = [&](const std::string &x) { say(Json::List{"relaunch", x}); };
      s.log = [&](const std::string &x) { say(Json::List{"log", x}); };
      s.run = run;
      s.alone = [&](const std::vector<std::string> &c) {
        std::lock_guard<std::mutex> l(lock);
        ran.push_back(Json::List{"alone", Json::List(c.begin(), c.end())});
        return true;
      };
      s.there = [none = m["none"]](const std::string &p) { // the system's programs: all but some
        if (p.rfind("/usr/bin/", 0) != 0) return fs::exists(fs::u8path(p));
        return std::none_of(none.list().begin(), none.list().end(), [&](const Json &x) { return x.is(p); });
      };
      real = std::make_unique<SelfUpdate>(loop, clock, s);
      say(Json::List{"kind", real->kind()});
    }
    const auto told = [&] { for (const Json &x : ran) say(x); ran.clear(); };
    if (op == "mark") real->markStarted(), say(Json::List{"failed", real->failed()});
    if (op == "kind") real->check([&, told] { told(), say(Json::List{"kind", real->kind()}), say(Json::List{"done"}); });
    if (op == "fits") say(real->fits(m["d"]));
    if (op == "get") {
      const auto last = std::make_shared<double>(0);
      real->download(m["d"], [last](double f) { if (f < *last || f > 1) say(Json::List{"progress went back"}); *last = f; }, [last](const std::string &f, const std::string &e) { say(Json::List{"got", f, e, *last}), say(Json::List{"done"}); });
    }
    if (op == "put") real->install(m["file"].s(), m["version"].s(), [told](const std::string &e) { told(), say(Json::List{"put", e}), say(Json::List{"done"}); });
    if (op == "end") say(Json::List{"done"});
  });
}
