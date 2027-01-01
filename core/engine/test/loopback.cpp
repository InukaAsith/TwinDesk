// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// loopback.cpp behind loopback.js's words: what's asked of pactl on stdout, its answers on stdin. With "real": the real pactl, one
// word a line (acquire, release, mute, unmute; the end of stdin is the app's quitting).
#include "../loopback.h"
#ifdef __linux__
#include "../loop.h"
#include <thread>
#include <unistd.h>
#endif
#include "../json.h"
#include <iostream>
#include <map>

using namespace td;

namespace {
void say(Json::List m) { std::cout << Json(std::move(m)).text() << std::endl; }

#ifdef __linux__
int real(int pid) {
  Loop loop;
  const auto log = [](const std::string &s) { say({"log", s}); };
  Loopback l(Loopback::system(loop, [pid] { return std::set<int>{getpid(), pid}; }, log));
  std::thread in([&] {
    for (std::string s; std::getline(std::cin, s);) loop.post([&, s] {
      if (s == "acquire") l.acquire([](bool ok, const std::string &t) { say({"acquired", ok, t}); });
      else if (s == "release") l.release();
      else l.setMute(s == "mute");
    });
    loop.post([&] { l.shutdown(), loop.after(500, [&] { loop.stop(); }); });
  });
  loop.run();
  in.join();
  return 0;
}
#endif
} // namespace

int main(int argc, char **argv) {
#ifdef __linux__
  if (argc > 1 && std::string(argv[1]) == "real") return real(argc > 2 ? atoi(argv[2]) : 0);
#endif
  (void)argc, (void)argv;
  std::map<int, Loopback::Done> asked;
  std::function<void(const std::string &)> line;
  std::set<int> pids;
  int n = 0;
  std::unique_ptr<Loopback> l; // last: it uses the above
  for (std::string t; std::getline(std::cin, t);) {
    Json o;
    if (!Json::parse(t, o)) return 1;
    const std::string &op = o["op"].s();
    if (op == "new") {
      l.reset(), asked.clear(), n = 0, line = nullptr;
      Loopback::Hooks h;
      h.pactl = [&](const Loopback::Args &a, Loopback::Done d) {
        Json::List s;
        for (const auto &x : a) s.push_back(x);
        say({"pactl", ++n, s}), asked[n] = std::move(d);
      };
      h.subscribe = [&](std::function<void(const std::string &)> f) {
        say({"subscribe"}), line = std::move(f);
        return [&] { say({"unsubscribe"}), line = nullptr; };
      };
      h.later = [](std::function<void()> f) { f(); };
      h.pids = [&] { return pids; };
      h.log = [](const std::string &s) { say({"log", s}); };
      l = std::make_unique<Loopback>(h);
      pids.clear();
      for (const Json &p : o["pids"].list()) pids.insert(p.i());
    } else if (op == "answer") {
      const auto it = asked.find(o["n"].i());
      if (it != asked.end()) {
        const auto d = std::move(it->second);
        asked.erase(it);
        if (d) d(o["ok"].yes(), o["text"].s());
      }
    } else if (op == "acquire") l->acquire([](bool ok, const std::string &s) { say({"acquired", ok, s}); });
    else if (op == "release") l->release();
    else if (op == "mute") l->setMute(o["on"].yes());
    else if (op == "line") {
      const auto f = line;
      if (f) f(o["l"].s());
    }
    else if (op == "shutdown") l->shutdown();
    say({"done"});
  }
  return 0;
}
