// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{phoneout,phonetray}.cpp for phoneout.js: a step a line in, what they did and showed out. The phone is made up, the disk is real.
#include "../phoneout.h"
#include "hand.h"
#include <fstream>
#include <iostream>

using namespace td;

namespace {
Json said = Json::List{}, env;
int uuids = 0, numbers = 0, taps = 0;
void say(Json::List l) { said.push(Json(std::move(l))); }
std::map<std::string, std::function<void(bool, const std::vector<std::string> &)>> expected;
std::map<int, std::function<bool(const Json &)>> tapped;
std::map<std::string, std::function<void(bool)>> pulls;

void common(phoneout::Hooks &h, const std::string &root) {
  h.peer = []() -> std::optional<PhoneHub::Peer> {
    const Json &p = env["peer"];
    if (p.kind() != Json::Object) return std::nullopt;
    PhoneHub::Peer o;
    o.id = p["id"].s(), o.os = p["os"].s();
    return o;
  };
  h.ble = [] { return env["ble"].yes(); };
  h.on = [](const char *what) { return env["on"][what].yes(); };
  h.state = [] { return env["state"]; };
  h.send = [](const Json &m) { say({"send", m}); };
  h.uuid = [] { return "u" + std::to_string(++uuids); };
  h.expect = [](const std::string &batch, const std::string &dir, std::function<void(bool, const std::vector<std::string> &)> fn) { say({"expect", batch, dir}), expected[batch] = std::move(fn); };
  h.progress = [](const std::string &batch) { return env["progress"][batch]; };
  h.stopBatch = [](const std::string &batch) { say({"stopBatch", batch}); };
  h.root = root;
}
int tap(std::function<bool(const Json &)> fn) { return tapped[++taps] = std::move(fn), taps; }

std::unique_ptr<PhoneOut> pages(Clock &c, Loop *loop, const std::string &root) {
  PhoneOut::Hooks h;
  common(h, root);
  h.tap = tap;
  h.data = [](const Json &m) { say({"data", m}); };
  h.drag = [](const std::vector<std::string> &files, const std::string &thumb) {
    Json l = Json::List{};
    for (const auto &f : files) l.push(f);
    say({"drag", l, thumb});
  };
  h.open = [](const std::string &f) { say({"open", f}); };
  return std::make_unique<PhoneOut>(c, loop, h);
}
std::unique_ptr<PhoneTray> tray(Clock &c, Loop *loop, const std::string &root) {
  PhoneTray::Hooks h;
  common(h, root);
  h.tap = tap;
  h.untap = [](int id) { tapped.erase(id); };
  h.device = [] { return env["dev"].s(); };
  h.show = [](const Json &m) { say({"show", m}); };
  h.drag = [](const std::string &f, const std::string &thumb) { say({"drag", f, thumb}); };
  h.act = [](const Json &m) { say({"act", m}); };
  h.recent = [] {
    std::vector<std::pair<std::string, int64_t>> l;
    for (const Json &x : env["recent"].list()) l.emplace_back(x["path"].s(), int64_t(x["at"].num()));
    return l;
  };
  h.adb = [] { return env["adb"].yes(); };
  h.pull = [](const std::string &from, const std::string &to, std::function<void(bool)> fn) { say({"pull", from, to}), pulls[to] = std::move(fn); };
  h.number = [] { return 1000000000 + ++numbers; };
  h.gone = [] { say({"gone"}); };
  return std::make_unique<PhoneTray>(c, loop, h);
}

// With a loop and the disk on its thread: two photos dragged out, and nothing left once it's gone.
int real(const std::string &root) {
  Loop loop;
  env = Json{{"peer", Json{{"id", "p"}, {"os", "android"}}}, {"on", Json{{"media", true}}}, {"state", Json{{"media", Json{{"backup", true}}}}}};
  auto p = pages(loop, &loop, root);
  p->act(Json{{"a", "drag"}, {"items", Json::List{Json{{"id", "1"}, {"name", "a.jpg"}, {"size", 1}}, Json{{"id", "2"}, {"name", "a.jpg"}, {"size", 1}}}}});
  std::vector<std::pair<std::string, std::string>> come;
  for (const Json &x : said.list()) if (x.at(0).is("expect")) come.emplace_back(x.at(1).s(), x.at(2).s());
  for (const auto &[batch, dir] : come) std::ofstream(dir + "/a.jpg") << 'x', expected[batch](true, {dir + "/a.jpg"});
  const Json last = said.at(said.list().size() - 1);
  bool there = true;
  for (const Json &f : last.at(1).list()) there = there && std::ifstream(f.s()).good();
  loop.after(200, [&] { loop.stop(); });
  loop.run();
  p.reset();
  std::cout << Json{{"last", last}, {"there", there}}.text() << '\n';
  return 0;
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 2) return real(argv[2]);
  Hand clock;
  std::unique_ptr<PhoneOut> p;
  std::unique_ptr<PhoneTray> t;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    said = Json::List{};
    if (m["env"].kind() == Json::Object) env = m["env"];
    const Json &s = m["step"];
    const std::string what = s.at(0).s();
    Json value;
    if (what == "new") {
      p.reset(), t.reset(), expected.clear(), tapped.clear(), pulls.clear(), clock.timers.clear();
      uuids = numbers = 0, clock.at = int64_t(s.at(3).num()), said = Json::List{};
      if (s.at(1).is("pages")) p = pages(clock, nullptr, s.at(2).s());
      else t = tray(clock, nullptr, s.at(2).s());
    } else if (what == "name") value = phoneout::safeName(s.at(1).s());
    else if (what == "url") value = phoneout::url(s.at(1).s());
    else if (what == "pass") clock.pass(int64_t(s.at(1).num()));
    else if (what == "act") p ? p->act(s.at(1)) : t->handle(s.at(1));
    else if (what == "reset") p->reset();
    else if (what == "changed") t->changed();
    else if (what == "arrived") t->arrived();
    else if (what == "close") t->close(s.at(1).yes());
    else if (what == "end") p.reset();
    else if (what == "owns") value = p ? p->owns(s.at(1).s()) : t->owns(s.at(1).s());
    else if (what == "answer") {
      value = false;
      for (const auto &x : std::map<int, std::function<bool(const Json &)>>(tapped)) if (x.second(s.at(1))) value = true;
    } else if (what == "placed") {
      if (const auto x = expected.find(s.at(1).s()); x != expected.end()) {
        const auto fn = x->second;
        std::vector<std::string> l;
        for (const auto &f : s.at(3).list()) l.push_back(f.s());
        expected.erase(x), fn(s.at(2).yes(), l);
      }
    } else if (what == "pulled") {
      const auto x = pulls.find(s.at(1).s());
      if (x != pulls.end()) {
        const auto fn = x->second;
        pulls.erase(x), fn(s.at(2).yes());
      }
    }
    std::cout << Json{{"said", said}, {"value", value}}.text() << std::endl;
  }
}
