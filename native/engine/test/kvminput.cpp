// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The mouse never waits, from end to end: two computers' crossing (kvminput.h) in one program, each with a helper of its own,
// which is this program too. One helper moves, clicks, scrolls and types a thousand times a second, the other gets it; between
// them nothing but what the app has. The main thread, with the session on it, stops for 300 ms at a time: nothing may come
// later for it. Everything has to come once, in order, and a click where the pointer was. With one device and with several.
#include "../kvminput.h"
#include <algorithm>
#include <chrono>
#include <iostream>
#include <mutex>
#include <thread>
using namespace td;
using namespace std::chrono;

constexpr int kMoves = 3000, kEvery = 6; // something else after every sixth
static double ms() { return duration<double, std::milli>(steady_clock::now().time_since_epoch()).count(); } // the same in every process

// What's put in between the moves, in turn: always a pair that lets go of what it pressed.
static Json other(int n) {
  switch (n % 5) {
    case 0: return Json{{"t", "k.md"}, {"b", 0}};
    case 1: return Json{{"t", "k.mu"}, {"b", 0}};
    case 2: return Json{{"t", "k.wh"}, {"dx", 0}, {"dy", n + 1}, {"mode", "pixel"}};
    case 3: return Json{{"t", "k.kd"}, {"code", "KeyA"}};
    default: return Json{{"t", "k.ku"}, {"code", "KeyA"}};
  }
}

// ---- a helper ----

static int helper() {
  std::mutex out;
  const auto say = [&](const Json &m) {
    const std::string s = m.text() + "\n";
    std::lock_guard<std::mutex> g(out);
    fwrite(s.data(), 1, s.size(), stdout), fflush(stdout);
  };
  say(Json{{"event", "ready"}});
  std::thread hand;
  Json times = Json::List{}; // what came, and when
  double x = 0;
  for (std::string line; std::getline(std::cin, line);) {
    const double t = ms();
    Json m;
    if (!Json::parse(line, m)) return 3;
    const std::string cmd = m["cmd"].s();
    if (cmd == "inject") {
      const Json &ev = m["ev"];
      if (ev["t"].is("k.mm")) x += ev["dx"].num();
      times.push(Json(Json::List{ev["t"], x, t, ev["dy"]}));
    } else if (cmd == "test.go") {
      hand = std::thread([&] {
        Json made = Json::List{};
        auto next = steady_clock::now();
        for (int k = 1, n = 0; k <= kMoves; k++) {
          std::this_thread::sleep_until(next += milliseconds(1));
          made.push(ms());
          say(Json{{"event", "ev"}, {"ev", Json{{"t", "k.mm"}, {"dx", 1}, {"dy", 0}}}});
          if (k % kEvery) continue;
          made.push(ms());
          say(Json{{"event", "ev"}, {"ev", other(n++)}});
        }
        say(Json{{"event", "test.made"}, {"times", made}});
      });
    }
    if (m["id"].kind() == Json::Number) say(Json{{"id", m["id"]}, {"ok", true}, {"came", cmd == "test.came" ? times : Json()}, {"x", x}});
  }
  if (hand.joinable()) hand.join();
  return 0;
}

// ---- the two computers ----

struct Result {
  double move = 0, rest = 0, worst = 0, moveMost = 0; // ms; the first two: 95 of 100 were faster
  std::string wrong;
};

// The helpers as they are (real): one for each of two X displays, and what's done on the first is linux-helper/dev/xt.c's.
struct Real {
  std::string helper, xt, display[2];
  std::string measure; // kvmlatency.sh: this runs while the two share a mouse, in place of what's tried here
  bool operator()(const std::string &what) const { return system(("DISPLAY=" + display[0] + " " + xt + " " + what).c_str()) == 0; }
  std::string at(int i) const { // where the pointer is on that one
    std::string s;
    FILE *p = popen(("DISPLAY=" + display[i] + " xdotool getmouselocation").c_str(), "r");
    for (int c; p && (c = fgetc(p)) != EOF;) s += char(c);
    if (p) pclose(p);
    return s.substr(0, s.find(" screen"));
  }
};

static Result run(const char *self, bool several, bool freeze, const Real *real = nullptr) {
  Loop loop;
  Result out;
  std::unique_ptr<KvmInput> pc[2];
  const std::string ids[2] = {"a", "b"};
  std::string where[2] = {"home", "home"};
  Json made, helpers = kNone;
  int ready = 0;
  bool there = false;
  const auto fail = [&](const std::string &why) { if (out.wrong.empty()) out.wrong = why; loop.stop(); };
  for (int i = 0; i < 2; i++) {
    KvmInput::Options o;
    o.several = several, o.self = ids[i];
    o.settings = Json{{"kvm", Json{{"mouse", true}, {"keyboard", true}, {"driveOther", true}, {"beDriven", true}, {"linked", true}, {"speed", 1}, {"side", i ? "left" : "right"}, {"jumps", Json(Json::List{})}}},
      {"keys", Json{{"lockKeys", ""}}}, {"files", Json{{"edgeDrag", false}}}};
    if (several) o.settings.set("layout", Json{{"rev", 3}, {"by", "a"}, {"cells", Json{{"a", Json{{"x", 0}, {"y", 0}}}, {"b", Json{{"x", 1}, {"y", 0}}}}}});
    o.displays = Json::List{Json{{"id", "1"}, {"x", 0}, {"y", 0}, {"w", 1920}, {"h", 1080}, {"primary", true}}};
    KvmInput::Device d;
    d.connected = d.online = true;
    o.state.devices[ids[1 - i]] = d;
    o.selected = ids[1 - i];
    o.helper.command = [self, real, i] {
      return real ? std::vector<std::string>{"/usr/bin/env", "DISPLAY=" + real->display[i], i ? "MACSHARE_HELPER_TEST_XTEST=0" : "MACSHARE_HELPER_TEST_XTEST=1", "XDG_SESSION_TYPE=x11", real->helper} : std::vector<std::string>{self, "helper"};
    };
    KvmInput::Hooks h;
    h.send = [&, i](const std::string &, const Json &m) { // the session: on the main thread, as it is
      loop.post([&, i, m] {
        if (!pc[1 - i]) return;
        pc[1 - i]->line(ids[i])->heard = ms();
        pc[1 - i]->message(m, ids[i]);
      });
    };
    h.helper = [&](bool on, const std::string &why) { on ? void(ready++) : fail("a helper ended: " + why); };
    h.event = [&](const std::string &name, const Json &m) { if (name == "test.made") made = m["times"]; };
    h.where = [&, i](MeshKvm::Mode m, MeshKvm::Mode) { where[i] = m == MeshKvm::Home ? "home" : m == MeshKvm::Driving ? "driving" : "driven"; };
    if (getenv("LOUD")) h.log = [i](const std::string &s) { std::cerr << i << " " << s << "\n"; };
    pc[i] = std::make_unique<KvmInput>(loop, std::move(o), std::move(h));
    pc[i]->start();
  }
  // Looked at every few milliseconds, by the main thread.
  const auto until = [&](const char *what, int most, const std::function<bool()> &fn) {
    const double end = ms() + most;
    std::function<void()> look = [&] {
      if (fn()) return loop.stop();
      if (ms() > end) return fail(std::string("never ") + what);
      loop.after(5, look);
    };
    if (out.wrong.empty()) loop.after(1, look), loop.run();
    return out.wrong.empty();
  };
  const auto finish = [&] {
    for (int left = 2, i = 0; i < 2; i++) pc[i]->shutdown([&] { if (!--left) loop.stop(); }), i == 1 ? loop.run() : void();
    for (auto &p : pc) p = nullptr;
    return out;
  };

  // The session comes up, with a lane: b called a.
  Json hello, il;
  const LanePtr guest = pc[1]->lane(hello), host = pc[0]->offer(hello, "127.0.0.1", il);
  if (!guest || !host || !pc[1]->accept(guest, il, "127.0.0.1")) return out.wrong = "no lane", finish();
  for (int i = 0; i < 2; i++) {
    MeshKvm::Peer p;
    p.id = ids[1 - i], p.name = i ? "A" : "B", p.os = "linux", p.dialled = !i, p.lane = i ? guest : host;
    pc[i]->up(p);
  }
  if (!until("ready", 8000, [&] { return ready == 2; })) return finish();
  // Its lane is up on both before anything moves.
  if (!until("up", 8000, [&] {
    int n = 0;
    for (int i = 0; i < 2; i++) {
      const auto look = [&] { n += (i ? guest : host)->up(); }; // a lane is asked on its own thread
      several ? pc[i]->mesh([&](MeshKvm &, LayoutSync &) { look(); }) : pc[i]->one([&](Kvm &) { look(); });
    }
    return n == 2;
  })) return finish();
  pc[0]->change("kvm", Json{{"linked", true}});
  pc[0]->config();
  std::function<void()> ping = [&] { // the engine asks a link that's in use all the time, and gets an answer
    for (int i = 0; i < 2; i++) if (pc[i]) pc[i]->line(ids[1 - i])->heard = ms();
    loop.after(200, ping);
  };
  ping();
  if (real && !real->measure.empty()) {
    pc[0]->change("kvm", Json{{"resistancePx", getenv("RESISTANCE") ? atoi(getenv("RESISTANCE")) : 120}});
    std::thread t([&] {
      if (system(real->measure.c_str())) out.wrong = "not measured";
      loop.post([&] { loop.stop(); });
    });
    loop.run(), t.join();
    return finish();
  }
  if (real) { // the first helper takes made-up input for a mouse; the other one may not: what it puts in would be its own mouse moving. Over the right edge, a click and a key there, back over the left one
    const auto wait = [&](int t) { loop.after(t, [&] { loop.stop(); }), loop.run(); };
    // Stop quick flicks: one stops at the edge, a push that lasts crosses. Off, the flick does.
    const auto flicks = [&](bool stop) { pc[0]->change("kvm", Json{{"resistancePx", 0}, {"stopFlicks", stop}}), pc[0]->config(), wait(200); };
    flicks(true), (*real)("move 1500 500"), wait(300);
    (*real)("rel 300 0 rel 300 0 rel 300 0"), wait(300);
    if (where[0] != "home") return out.wrong = "a quick flick crossed", finish();
    (*real)("move 1900 500"), wait(300);
    for (int k = 0; k < 40 && where[0] == "home"; k++) (*real)("rel 10 0"), wait(15);
    if (!until("over by a push", 3000, [&] { return where[0] == "driving" && where[1] == "driven"; })) return finish();
    wait(700), pc[0]->mesh([](MeshKvm &m, LayoutSync &) { m.home(); }), pc[0]->one([](Kvm &m) { m.home(); });
    if (!until("home", 3000, [&] { return where[0] == "home" && where[1] == "home"; })) return finish();
    flicks(false), wait(600), (*real)("move 1500 500"), wait(300);
    (*real)("rel 300 0 rel 300 0 rel 300 0"), wait(300);
    for (int k = 0; k < 40 && where[0] == "home"; k++) (*real)("rel 10 0"), wait(15);
    if (!until("over", 3000, [&] { return where[0] == "driving" && where[1] == "driven"; })) return finish();
    wait(700);
    const std::string in = real->at(1);
    (*real)("rel 300 120"), wait(200);
    const std::string moved = real->at(1);
    (*real)("click 1 sleep 50 key 38"), wait(200);
    std::cout << "over: the pointer came in at " << in << ", then went to " << moved << "\n";
    for (int k = 0; k < 100 && where[0] == "driving"; k++) (*real)("rel -20 0"), wait(15);
    until("back", 3000, [&] { return where[0] == "home" && where[1] == "home"; });
    std::cout << "back: the pointer is at " << real->at(0) << "\n";
    if (out.wrong.empty() && real->at(1) == moved) out.wrong = "the way back wasn't the mouse's";
    if (out.wrong.empty() && in == moved) out.wrong = "it didn't move there";
    return finish();
  }
  const auto edge = [&] {
    if (several) pc[0]->mesh([](MeshKvm &k, LayoutSync &) { k.helperEvent("edge", Json{{"side", "right"}, {"offset", 0.5}}); });
    else pc[0]->one([](Kvm &k) { k.helperEvent("edge", Json{{"side", "right"}, {"offset", 0.5}}); });
  };
  // Over and back with the main thread in here all the while, and the session with it: the lane alone does it. Lossy, the session
  // may have to help. What the session then brings late has all been here, and changes nothing.
  const auto modes = [&] {
    std::string s;
    for (int i = 0; i < 2; i++) several ? pc[i]->mesh([&](MeshKvm &k, LayoutSync &) { s += std::to_string(int(k.mode())); }) : pc[i]->one([&](Kvm &k) { s += std::to_string(int(k.mode())); });
    return s;
  };
  const std::string home = modes(), over = std::to_string(int(MeshKvm::Driving)) + std::to_string(int(MeshKvm::Driven));
  const auto comes = [&](const char *what, const std::string &want, int k) {
    for (const double end = ms() + 200; ms() < end; std::this_thread::sleep_for(microseconds(300))) if (modes() == want) return true;
    if (getenv("TWINDESK_LANE_LOSS")) return until(what, 3000, [&] { return modes() == want; });
    out.wrong = std::string(what) + " " + std::to_string(k) + " waited for the main thread: " + modes();
    return false;
  };
  const Json back{{"side", "left"}, {"offset", 0.5}};
  const auto crossing = [&](int k) {
    edge();
    if (!comes("over", over, k)) return false;
    if (k % 3 == 2) several ? pc[0]->mesh([](MeshKvm &m, LayoutSync &) { m.home(); }) : pc[0]->one([](Kvm &m) { m.home(); }); // the driver's own way home
    else several ? pc[1]->mesh([&](MeshKvm &m, LayoutSync &) { m.helperEvent("return", back); }) : pc[1]->one([&](Kvm &m) { m.helperEvent("return", back); });
    return comes("back", home, k);
  };
  const auto pause = [&](int t) { loop.after(t, [&] { loop.stop(); }), loop.run(); };
  const double began = ms();
  for (int k = 0; k < 100; k++) {
    if (!crossing(k)) return finish();
    if (k % 10 == 9) for (int n = 0; n < 10; n++) if (pause(5), modes() != home) return out.wrong = "a late copy crossed again", finish();
  }
  if (getenv("LOUD")) std::cerr << "100 crossings in " << ms() - began << " ms\n";
  // And once over, late copies of those before don't send it home.
  for (int k = 0; k < 3; k++) if (!crossing(k)) return finish();
  edge();
  if (!comes("over", over, 103)) return finish();
  pause(1500); // longer than an answer may take
  if (modes() != over) return out.wrong = "a late copy sent it home", finish();
  if (!until("over", 4000, [&] { return where[0] == "driving" && where[1] == "driven"; })) return finish();
  // The main thread stops, again and again, and with it the session: once for so long that the other computer would be taken
  // for gone, if it were the one that's silent.
  int stops = 0;
  std::function<void()> stop = [&] {
    std::this_thread::sleep_for(milliseconds(stops++ ? 300 : 2300));
    loop.after(60, stop);
  };
  if (freeze) loop.after(20, stop);
  pc[0]->helper("test.go");
  if (!until("made", 30000, [&] { return made.kind() == Json::Array; })) return finish();
  Json came;
  std::function<void()> ask = [&] {
    pc[1]->request("test.came", kNone, [&](const std::string &why, const Json &m) {
      if (!why.empty()) return fail(why);
      if (m["x"].num() < kMoves) return void(loop.after(20, ask));
      came = m["came"], there = true;
    });
  };
  ask();
  if (!until("through", 5000, [&] { return there; })) return finish();
  if (where[0] != "driving" || where[1] != "driven") out.wrong = "not over any more";

  // Each once, and a click where the pointer was when it was made. Movements don't wait for keys and scrolls, so those may find
  // it further on. In order, but for a scroll that got lost: that one may be passed (lane.h, EventOrder).
  const bool lossy = getenv("TWINDESK_LANE_LOSS");
  std::vector<bool> had(kMoves / kEvery);
  std::vector<double> moves, rest;
  const Json::List &t = made.list();
  int x = 0, n = 0;
  const auto madeAt = [&](int k) { return t[size_t(k - 1 + (k - 1) / kEvery)].num(); }; // the k-th move
  for (const Json &c : came.list()) {
    const double at = c.list()[2].num();
    if (c.list()[0].is("k.mm")) {
      for (const int to = int(c.list()[1].num()); x < to;) if (++x <= kMoves) moves.push_back(at - madeAt(x));
      continue;
    }
    int which = c.list()[0].is("k.wh") ? int(c.list()[3].num()) - 1 : -1; // a scroll says which it is
    for (int k = 0; which < 0 && k < int(had.size()); k++) if (!had[size_t(k)] && !other(k)["t"].is("k.wh")) which = k;
    if (which < 0 || which >= int(had.size()) || had[size_t(which)] || !c.list()[0].is(other(which)["t"].s())) { out.wrong = c.text() + " as number " + std::to_string(n); break; }
    const double off = c.list()[1].num() - (which + 1) * kEvery;
    const bool click = c.list()[0].is("k.md") || c.list()[0].is("k.mu");
    if (off < 0 || (off > 0 && click)) { out.wrong = c.text() + " came in another place"; break; }
    if (!lossy && which != n) { out.wrong = c.text() + " out of turn"; break; }
    had[size_t(which)] = true;
    rest.push_back(at - t[size_t((which + 1) * (kEvery + 1) - 1)].num()), n++;
  }
  if (out.wrong.empty() && (x != kMoves || n != kMoves / kEvery)) out.wrong = std::to_string(x) + " moves, " + std::to_string(n) + " others";
  if (out.wrong.empty()) {
    std::sort(moves.begin(), moves.end()), std::sort(rest.begin(), rest.end());
    out.move = moves[moves.size() * 95 / 100], out.rest = rest[rest.size() * 95 / 100], out.worst = std::max(moves.back(), rest.back()), out.moveMost = moves[moves.size() * 99 / 100];
    stop = [] {};
    pc[0]->shutdown(nullptr); // the app is closed while it drives: the other one gets its own mouse back
    until("home", 4000, [&] { return where[0] == "home" && where[1] == "home"; });
  }
  return finish();
}

int main(int argc, char **argv) {
  if (argc > 1 && std::string(argv[1]) == "helper") return helper();
  if (argc > 5 && std::string(argv[1]) == "real") { // real <helper> <xt> <display> <display>: kvmreal.sh
    const Real real{argv[2], argv[3], {argv[4], argv[5]}, argc > 6 ? argv[6] : ""};
    const bool several = std::string(argv[2]).find("multi") != std::string::npos;
    const Result r = run(argv[0], several, false, &real);
    std::cout << (r.wrong.empty() ? "ok   " : "FAIL ") << (several ? "several" : "one device") << ", today's helper " << r.wrong << "\n";
    return !r.wrong.empty();
  }
  int bad = 0;
  for (const bool several : {true, false}) {
    const Result calm = run(argv[0], several, false), frozen = run(argv[0], several, true);
    const double most = std::max(calm.move, calm.rest) + 25;
    const auto say = [&](const char *what, const Result &r, bool good) {
      printf("%s %-14s %-26s moves %.1f ms, clicks, scrolls and keys %.1f ms, 99 of 100 moves %.1f ms, the slowest %.1f ms%s%s\n", good ? "ok  " : "FAIL", several ? "several" : "one device", what, r.move, r.rest, r.moveMost, r.worst, r.wrong.empty() ? "" : ": ", r.wrong.c_str());
      bad += !good;
    };
    say("nothing else going on", calm, calm.wrong.empty() && calm.move < 100);
    say("the main thread stopping", frozen, frozen.wrong.empty() && std::max(frozen.move, frozen.rest) < most);
  }
  return bad != 0;
}
