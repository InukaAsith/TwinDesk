// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// keys, moves and portals a line at a time for keys.js: ["what", …] in, all that came of it out. The clock is the test's.
#include "../keys.h"
#include "../moves.h"
#include "../portals.h"
#include <iostream>
using namespace td;

struct Fake : Clock {
  int64_t at = 1000000;
  int next = 0;
  std::map<std::pair<int64_t, int>, std::function<void()>> timers;
  int64_t now() override { return at; }
  int after(int ms, std::function<void()> fn) override { return timers[{at + std::max(ms, 1), ++next}] = std::move(fn), next; }
  void cancel(int id) override {
    for (auto x = timers.begin(); x != timers.end(); ++x) if (x->first.second == id) return void(timers.erase(x));
  }
  void pass(int ms) {
    const int64_t to = at + ms;
    while (!timers.empty() && timers.begin()->first.first <= to) {
      at = timers.begin()->first.first;
      const auto fn = std::move(timers.begin()->second);
      timers.erase(timers.begin()), fn();
    }
    at = to;
  }
};

int main(int, char **argv) {
  Fake clock;
  Json log{Json::List{}};
  const auto say = [&](Json::List l) { log.push(Json(std::move(l))); };
  std::vector<std::function<void()>> soon, turn;
  std::vector<std::pair<std::string, std::function<void(bool, const Json &)>>> asked;
  const auto run = [](std::vector<std::function<void()>> &l) {
    while (!l.empty()) {
      const auto now = std::exchange(l, {});
      for (const auto &fn : now) fn();
    }
  };
  const HelperCalls helper{[&](const std::string &cmd, Json args, std::function<void(bool, const Json &)> done) { say({"ask", cmd, args}), asked.emplace_back(cmd, std::move(done)); },
                           [&](const std::string &cmd, Json args) { say({"send", cmd, args}); }};
  Json jumps = kNone, lock = "Scrolllock";
  bool always = false;
  double backlog = 0, limit = 100, maxWait = 0;
  int delay = 0;
  auto keys = std::make_unique<KeyLayout>(clock, helper, [&] { return always; });
  LockKey lockKey([&] { return lock.s(); });
  JumpKeys jumpKeys([&] { return jumps; }, [&](const std::string &id) { say({"jump", id}); });
  std::unique_ptr<CapsSync> caps;
  KvmMoves moves(clock, {[&](double x, double y) { say({"move", x, y}); }, [&](std::function<void()> fn) { turn.push_back(std::move(fn)); }, [&] { return delay; },
                         [&] { return backlog; }, [&] { return limit; }, [&] { return maxWait < 0 ? INFINITY : maxWait; }});
  Silence silence([&] { return double(clock.at); });
  std::string line;
  while (std::getline(std::cin, line)) {
    Json q;
    if (!Json::parse(line, q)) return 2;
    const std::string what = q.at(0).s();
    const Json &a = q.at(1), &b = q.at(2), &c = q.at(3);
    log = Json(Json::List{});
    if (what == "pass") clock.pass(a.i());
    if (what == "turn") run(turn);
    if (what == "answer" && !asked.empty()) { // the one asked first
      const auto x = std::move(asked.front());
      asked.erase(asked.begin()), x.second(a.yes(), b[x.first]);
    }
    if (what == "always") always = a.yes();
    if (what == "refresh") keys->refresh();
    if (what == "tag") say({"tag", keys->tag(a)});
    if (what == "typed") say({"typed", keys->typed(a.s())});
    if (what == "press") {
      const auto t = keys->press(a.s());
      say({"press", t.swallow, t.text});
    }
    if (what == "code") {
      const auto x = keys->code(a["t"].is("k.kd"), a["code"].s(), a["ch"], a["tx"], a["im"]);
      say({"code", x ? Json(*x) : Json()});
    }
    if (what == "reset") keys->reset(), lockKey.reset(), jumpKeys.reset();
    if (what == "lockkeys") lock = a;
    if (what == "jumps") jumps = jumps::clean(a), say({"jumps", jumps});
    if (what == "lock") say({"lock", int(lockKey.intercept(a))}), say({"jumped", jumpKeys.intercept(a)});
    if (what == "valid") say({lockkey::valid(a, "F14"), lockkey::label(lockkey::valid(a, "F14"), b.s()), crossing::emergency(a), crossing::modifier(a), crossing::validBits(a), crossing::bits(a)});
    if (what == "caps") caps = std::make_unique<CapsSync>(clock, helper, a.is("mac") ? CapsSync::Mac : a.is("win") ? CapsSync::Win : CapsSync::Linux, [&](std::function<void()> fn) { soon.push_back(std::move(fn)); }, argv[1]);
    if (what == "driving") caps->driving();
    if (what == "forwarded") caps->forwardedKey(a.s());
    if (what == "expect") caps->expect();
    if (what == "taken") caps->taken();
    if (what == "release") caps->release();
    if (what == "handOver") caps->handOver([&](Json m) { say({"to", m}); }, a.yes()), say({"after"});
    if (what == "peer") caps->onPeer(a);
    if (what == "add") moves.add(a.num(), b.num());
    if (what == "flush") moves.flush();
    if (what == "drop") moves.drop();
    if (what == "way") delay = a.i(), backlog = b.num(), maxWait = c.num();
    if (what == "silent") silence.start();
    if (what == "heard") say({silence.ms(a.num())});
    if (what == "portals") {
      const Json &mine = a["mine"], &theirs = a["theirs"], &rules = a["rules"], &end = a["end"], &offset = a["offset"];
      const double at = offset.num();
      const auto or0 = [](std::optional<double> v) { return v ? Json(*v) : Json(); };
      const Json n = portals::normalize(rules), l = n ? n : a["good"];
      say({n, portals::normalize(rules, true), portals::endpoint(end), portals::resolve(mine, theirs, l), portals::named(mine, theirs, l), portals::withNames(mine, theirs, l), portals::landing(theirs, a["to"])});
      say({portals::helperRules(mine, l), portals::helperList(portals::helperRules(mine, l)), portals::helperEnd(mine, end), portals::exposed(mine, end), portals::usableTarget(mine, end), or0(portals::desktopOffset(mine, end, at))});
      const Json checked = portals::endpoint(end);
      const auto p = portals::entryPoint(mine, end, at);
      say({p ? Json{{"x", p->first}, {"y", p->second}} : Json()});
      for (const Json &r : l.list()) say({or0(portals::mapOffset(r, at)), portals::usableSource(mine, r), portals::usableLocal(mine, r), portals::overlaps(r["source"], checked ? checked : r["target"])});
    }
    run(soon);
    std::cout << log.text() << std::endl;
  }
}
