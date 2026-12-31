// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// plays.cpp and wakes.cpp behind plays.js's words.
#include "../plays.h"
#include "../wakes.h"
#include "world.h"
using namespace td;

namespace {
World w;
Json facts;
std::unique_ptr<PcNow> pc;
std::unique_ptr<NowPlaying> phone;
std::unique_ptr<OwnMedia> own;
std::unique_ptr<CallPause> pause;
std::unique_ptr<Wake> wake;
std::unique_ptr<SleepWake> sleeps;
std::unique_ptr<KeepAwake> keep;
std::unique_ptr<AutoPhone> near_;
Json saved;
std::vector<std::string> words(const Json &l) {
  std::vector<std::string> o;
  for (const Json &x : l.list()) o.push_back(x.s());
  return o;
}

void make(const Json &v) {
  pc.reset(), phone.reset(), own.reset(), pause.reset(), wake.reset(), sleeps.reset(), keep.reset(), near_.reset();
  w.log = Json::List{}, w.clock.l.clear(), w.clock.t = 1700000000000, w.clock.seq = 0, w.calls = 0, w.asked.clear(), facts = v, saved = v["peers"];
  const std::string what = v["what"].s();
  const auto send = [](const Json &m) { w.say({"send", m}); };
  const auto change = [] { w.say({"change"}); };
  const auto log = [](const std::string &s) { w.say({"log", s}); };
  if (what == "pc") {
    PcNow::Hooks h;
    h.media = {[](bool on) { w.say({"active", on}); }, [] { return facts["state"]; }, [] { return facts["art"].s(); }, [](const std::string &a) { w.say({"do", a}); }};
    h.phone = [](bool &ble) { return ble = facts["ble"].yes(), facts["phone"].yes(); }, h.send = send;
    pc = std::make_unique<PcNow>(h);
  } else if (what == "phone") {
    phone = std::make_unique<NowPlaying>(NowPlaying::Hooks{[] { return w.clock.now(); }, [] { return !facts["on"].is(false); }, [] { return facts["android"].yes(); }, send, change});
  } else if (what == "own") {
    OwnMedia::Hooks h;
    h.os = v["os"].s();
    h.helper = [](const std::string &cmd, Json a, auto done) { w.ask(cmd, a, [done](const std::string &why, const Json &r) { done(why.empty(), r); }); };
    h.now = [](auto done) { w.ask("now", Json(), [done](const std::string &why, const Json &r) { done(why.empty() ? r : Json()); }); };
    h.act = [](const std::string &a) { w.say({"act", a}); }, h.seek = [](double s) { w.say({"seek", s}); };
    h.cover = [](const std::string &, auto done) { done(""); };
    own = std::make_unique<OwnMedia>(w.clock, h);
  } else if (what == "pause") {
    pause = std::make_unique<CallPause>(w.clock, CallPause::Hooks{[](auto done) { w.ask("poll", Json(), [done](const std::string &, const Json &) { done(); }); }, [] { return facts["playing"].yes(); }, [](const std::string &a) { w.say({"do", a}); }, [] { return facts["on"].yes(); }});
  } else if (what == "wake") {
    Wake::Hooks h;
    h.peers = [] { return saved; }, h.save = [](const Json &p) { saved = p, w.say({"save", p}); }, h.change = change;
    h.macs = [] { return words(facts["macs"]); }, h.address = [] { return facts["address"].s(); }, h.broadcasts = [] { return words(facts["broadcasts"]); };
    h.cast = [](const std::vector<std::string> &p, const std::vector<std::string> &hosts) {
      Json l = Json::List{};
      for (const auto &x : p) for (const auto &host : hosts) for (const int port : {9, 7}) {
        std::string hex;
        for (const char c : x) hex += "0123456789abcdef"[uint8_t(c) >> 4], hex += "0123456789abcdef"[uint8_t(c) & 15];
        l.push(Json::List{hex, host, port});
      }
      w.say({"cast", l});
    };
    h.look = [](auto done) { w.ask("look", Json(), [done](const std::string &why, const Json &l) { done(why, l); }); };
    h.turn = [](bool on, auto done) { w.ask("turn", on, [done](const std::string &why, const Json &) { done(why); }); };
    h.log = log, h.declined = "Windows didn’t allow it";
    wake = std::make_unique<Wake>(w.clock, h);
    wake->check();
  } else if (what == "sleep") {
    SleepWake::Hooks h;
    h.several = v["several"].yes();
    h.sleep = [](bool on) { return w.say({"sleep", on}), on ? words(facts["guests"]) : std::vector<std::string>{}; };
    h.back = [](const std::string &id) { if (!facts["several"]) return facts["here"].list().size() > 0; for (const Json &x : facts["here"].list()) if (x.is(id)) return true; return false; };
    h.address = [](const std::string &id) { return facts["seen"][id].s(); }, h.invite = [](const std::string &a) { w.say({"invite", a}); }, h.log = log;
    sleeps = std::make_unique<SleepWake>(w.clock, h);
  } else if (what == "keep") keep = std::make_unique<KeepAwake>(w.clock, [] { return facts["want"].yes(); }, [](bool on) { w.say({"hold", on}); });
  else if (what == "near") {
    near_ = std::make_unique<AutoPhone>(w.clock, AutoPhone::Hooks{[] { return facts["on"].yes(); }, [] { return facts["nearby"]; }, [] { return facts["idle"].yes(); }, [](const std::string &a) { w.say({"invite", a}); }, log});
    near_->check();
  }
}

Json took(const std::string &op, const Json &q) {
  w.log = Json::List{};
  const Json &a = q.at(1), &b = q.at(2);
  Json out;
  if (op == "new") make(a);
  else if (op == "facts") { for (const auto &[k, v] : a.map()) facts.set(k, v); }
  else if (op == "tick") w.clock.forward(a.i());
  else if (op == "answer") w.answer(q);
  else if (op == "message") pc ? pc->message(a) : phone->message(a);
  else if (op == "changed") pc->changed();
  else if (op == "closed") pc ? pc->closed() : phone->closed();
  else if (op == "apply") phone->apply();
  else if (op == "control") phone->control(a.s(), b);
  else if (op == "ask") own->ask(a, [](const Json &v) { w.say({"own", v}); });
  else if (op == "call") pause->call(a);
  else if (op == "learn") wake->learn(a["id"].s(), a["name"].s(), a["os"].s(), a["m"]);
  else if (op == "info") w.say({"send", wake->info()});
  else if (op == "wake") w.say({"woke", wake->wake(a.s())});
  else if (op == "set") wake->set(a.yes());
  else if (op == "check") near_ ? near_->check() : wake->check();
  else if (op == "suspend") sleeps->suspend();
  else if (op == "resume") near_ ? near_->awake() : sleeps->resume();
  else if (op == "update") keep->update();
  else if (op == "end") keep.reset();
  else if (op == "kick") near_->kick();
#ifdef __linux__
  else if (op == "adapters") return Json::List{Wake::adapters(a.s()), Wake::script(Wake::adapters(a.s()), b.yes())};
#endif
  if (phone) out = phone->view();
  if (wake) out = wake->view();
  return Json::List{w.log, out};
}
} // namespace

int main() { return questions(took); }
