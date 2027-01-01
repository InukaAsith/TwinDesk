// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The mouse never waits: two computers' input in one program, moves and clicks from one to the other every millisecond,
// while the main thread stops for 300 ms at a time. They have to arrive as fast as when it doesn't, each once, in order,
// a click where the pointer was; it may be further on when a key comes.
// The same with input on the main thread, as it was: there it has to be seen waiting, or this test sees nothing.
#include "../input.h"
#include <algorithm>
#include <atomic>
#include <chrono>
#include <iostream>
#include <optional>
using namespace td;
using namespace std::chrono;

constexpr int kMoves = 2400, kEvery = 8; // a click after every eighth
static double ms() { return duration<double, std::milli>(steady_clock::now().time_since_epoch()).count(); }

struct Result {
  double move = 0, click = 0, worst = 0; // ms; the first two: 95 of 100 were faster
  std::string wrong;
};

static Result run(bool own, bool freeze) {
  Loop loop;
  std::optional<Input> a, b; // who drives, who is driven
  if (own) a.emplace(loop), b.emplace(loop);
  const auto on = [&](std::optional<Input> &i, const std::function<void()> &fn) { i ? i->ask(fn) : fn(); };
  const auto to = [&](std::optional<Input> &i, std::function<void()> fn) { i ? i->post(std::move(fn)) : loop.post(std::move(fn)); };
  const auto make = [&](std::optional<Input> &i) { return i ? i->lane() : std::make_shared<Lane>(loop); };

  Result out;
  std::vector<std::atomic<double>> sent(kMoves + 1), clicked(kMoves / kEvery + 1);
  std::vector<double> moves, clicks;
  LanePtr drives, driven;
  std::unique_ptr<LaneMesh> from, into;
  int x = 0, n = 0, ups = 0; // x, n: the driven side's
  std::thread hand;
  const auto finish = [&](std::string wrong) { loop.post([&, wrong] { if (out.wrong.empty()) out.wrong = wrong; loop.stop(); }); };

  // The driven side.
  const auto at = [&](double dx) {
    const double t = ms();
    for (int k = int(dx); k > 0; k--) if (++x <= kMoves) moves.push_back(t - sent[size_t(x)]);
    if (x == kMoves && n == kMoves / kEvery) finish("");
  };
  const auto click = [&](const Json &m) {
    n++;
    if (!m["n"].is(n) || (m["t"].is("k.md") ? x != n * kEvery : x < n * kEvery)) return finish("click " + m["n"].text() + " as number " + std::to_string(n) + ", the pointer at " + std::to_string(x));
    clicks.push_back(ms() - clicked[size_t(n)]);
    at(0);
  };
  // The session between the two is on the main thread, as it is: what goes on it may be late, what's on the lane may not.
  const LaneDrive::Send session = [&](const Json &m) { loop.post([&, m] { to(b, [&, m] { into->wire(m, "a"); }); }); };
  const auto start = [&] {
    if (++ups < 2) return;
    hand = std::thread([&] { // the system's: a mouse that asks a thousand times a second
      auto next = steady_clock::now();
      for (int k = 1; k <= kMoves; k++) {
        std::this_thread::sleep_until(next += milliseconds(1));
        sent[size_t(k)] = ms();
        to(a, [&] { from->drive.move(1, 0, session); });
        if (k % kEvery) continue;
        const int c = k / kEvery;
        clicked[size_t(c)] = ms();
        to(a, [&, c] { from->drive.event(Json{{"t", c % 2 ? "k.md" : "k.kd"}, {"n", c}}, session); });
      }
    });
    std::function<void()> stop = [&] {
      std::this_thread::sleep_for(milliseconds(300));
      loop.after(60, stop);
    };
    if (freeze) loop.after(20, stop);
    loop.after(20000, [&] { finish("not all of it came"); });
    loop.run(); // from here on
  };

  Json hello, il;
  on(a, [&] {
    drives = make(a), hello = drives->helloField();
    LaneMesh::Options o;
    o.lane = o.il = [&](const std::string &) { return drives; };
    o.partner = [] { return "b"; }, o.route = [] { return 0; };
    from = std::make_unique<LaneMesh>(std::move(o));
    drives->onUp = [&] { loop.post([&] { ups++, loop.stop(); }); };
  });
  on(b, [&] {
    LaneMesh::Options o;
    o.lane = o.il = [&](const std::string &) { return driven; };
    o.partner = [] { return "a"; }, o.route = [] { return 1; };
    o.move = [&](double dx, double, const std::string &) { at(dx); };
    o.deliver = [&](const Json &m, const std::string &) { click(m); };
    into = std::make_unique<LaneMesh>(std::move(o));
    LanePool pool([&] { return make(b); });
    driven = pool.offer(hello, "127.0.0.1", il);
    if (driven) into->attach("a"), into->take("a", 1), driven->onUp = [&] { loop.post([&] { ups++, loop.stop(); }); };
  });
  if (!driven) return out.wrong = "no lane", out;
  on(a, [&] { drives->accept(il, "127.0.0.1"), from->drive.reset(1); });
  const int late = loop.after(8000, [&] { out.wrong = "never up", loop.stop(); });
  while (ups < 2 && out.wrong.empty()) loop.run();
  loop.cancel(late);
  if (out.wrong.empty()) ups = 1, start();
  if (hand.joinable()) hand.join();
  on(a, [&] { from = nullptr, drives->onUp = nullptr, drives->stop(); });
  on(b, [&] { into = nullptr, driven->onUp = nullptr, driven->stop(); });
  drives = driven = nullptr; // let go here, ended there
  a.reset(), b.reset();
  if (!out.wrong.empty()) return out;
  if (x != kMoves) out.wrong = std::to_string(x) + " moves";
  std::sort(moves.begin(), moves.end()), std::sort(clicks.begin(), clicks.end());
  out.move = moves[moves.size() * 95 / 100], out.click = clicks[clicks.size() * 95 / 100], out.worst = std::max(moves.back(), clicks.back());
  return out;
}

int main() {
  int bad = 0;
  const auto say = [&](const char *what, const Result &r, bool good) {
    printf("%s %-46s moves %.1f ms, clicks and keys %.1f ms, the slowest %.1f ms%s%s\n", good ? "ok  " : "FAIL", what, r.move, r.click, r.worst, r.wrong.empty() ? "" : ": ", r.wrong.c_str());
    bad += !good;
  };
  const Result calm = run(true, false), frozen = run(true, true), was = run(false, true);
  const double most = std::max(calm.move, calm.click) + 25;
  say("a thread of its own", calm, calm.wrong.empty());
  say("a thread of its own, the main one stopping", frozen, frozen.wrong.empty() && std::max(frozen.move, frozen.click) < most);
  say("on the main one, stopping: has to be slow", was, was.wrong.empty() && was.move > most && was.move > 100);
  return bad != 0;
}
