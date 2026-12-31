// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/phonebridge.cpp for phonebridge.js: a step a line in, what it did, its view and what the pointer's half knows out.
#include "../phonebridge.h"
#include "hand.h"
#include <iostream>
#include <list>

using namespace td;

namespace {
Json said = Json::List{};
void say(const char *what, Json v = Json()) { said.push(Json::List{what, std::move(v)}); }
PhoneBridge::Peer peer(const Json &p) { return {p["deviceId"].s(), p["name"].s(), p["os"].s(), p["address"].s(), p["transport"].s(), p["session"].i()}; }
} // namespace

int main() {
  Hand clock;
  std::list<std::function<void(const Json &)>> asked; // of adb: what waits for its answer, oldest first
  std::unique_ptr<AdbUse> use;
  std::unique_ptr<PhoneBridge> b;
  Json around, known; // around: how things are outside
  PhoneKvm::State state;
  bool driving = false, stays = false;
  std::function<void(double)> progress;
  std::function<void(const std::string &, const std::string &)> apk;
  std::function<void(const adb::Args &, int, Adb::Done)> run;
  std::string line;
  for (; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    const Json &op = m["op"], a = op.at(1), x = op.at(2);
    const std::string &what = op.at(0).s();
    said = Json::List{};
    around = m["around"];
    bool ends = false;
    if (what == "new") {
      b.reset(), use.reset();
      for (const auto &fn : std::exchange(asked, {})) fn(Json{{"list", Json::List{}}}); // these come too late
      const int64_t at = clock.at;
      clock.pass(60000), clock.at = at;
      driving = false;
      const bool several = x.yes(), mac = a.is("mac");
      stays = several && !mac;
      PhoneBridge::Calls c;
      c.available = [&] { return around["available"].yes(); };
      c.exists = [&] { return around["exists"].yes(); };
      c.wake = [] { say("wake"); };
      const auto raw = [&](const adb::Args &args, int ms, Adb::Done done) {
        Json l = Json::List{};
        for (const auto &s : args) l.push(s);
        say("run", Json::List{l, ms});
        asked.push_back([done](const Json &r) { if (done) done({r["code"].i(), r["out"].s(), r["err"].s()}); });
      };
      c.run = run = [&, raw](const adb::Args &args, int ms, Adb::Done done) { use->around(args, done, [=](Adb::Done d) { raw(args, ms, d); }); };
      c.devices = [&](std::function<void(std::vector<adb::Device>)> done) {
        say("devices");
        asked.push_back([done](const Json &r) {
          std::vector<adb::Device> l;
          for (const Json &d : r["list"].list()) l.push_back({d["serial"].s(), d["state"].s()});
          done(l);
        });
      };
      c.mdns = [&](std::function<void(std::vector<adb::Service>)> done) {
        say("mdns");
        asked.push_back([done](const Json &r) {
          std::vector<adb::Service> l;
          for (const Json &d : r["list"].list()) l.push_back({"", d["type"].is("pairing"), d["address"].s(), d["port"].i()});
          done(l);
        });
      };
      c.pair = [&](const std::string &address, int port, const std::string &code, Adb::Answer done) {
        say("pair", Json::List{address, port, code});
        asked.push_back([done](const Json &r) { done(r["ok"].yes(), r["text"].s()); });
      };
      c.connect = [&](const std::string &address, int port, Adb::Answer done) {
        say("connect", Json::List{address, port});
        asked.push_back([done](const Json &r) { done(r["ok"].yes(), r["text"].s()); });
      };
      use = std::make_unique<AdbUse>(clock, c.connect, [raw](const std::string &serial, Adb::Done done) { raw({"disconnect", serial}, 5000, done); });
      PhoneBridge::Hooks h;
      h.send = [](const Json &v) { say("send", v); };
      h.clip = [](const std::string &t) { say("clip", t); };
      h.popup = [](const std::string &where, const Json &v) { say("popup", Json::List{where, v}); };
      h.change = [] { say("change"); };
      h.save = [](const Json &v) { say("save", v); };
      h.saveKnown = [](const Json &v) { say("known", v); };
      h.forget = [] { say("forget"); };
      h.connect = [](const std::string &id) { say("ask", id); };
      h.wired = [&](const std::string &) { return around["cable"].s(); };
      h.finger = [&] { return std::make_pair(around["finger"]["ready"].yes(), around["finger"]); };
      h.apk = [&](std::function<void(double)> p, std::function<void(const std::string &, const std::string &)> done) { say("apk"), progress = p, apk = done; };
      h.views = [&] {
        const Json &v = around["views"];
        PhoneBridge::Views r;
        r.list = v["list"], r.camera = v["camera"], r.any = !v["list"].list().empty();
        for (const Json &w : v["list"].list()) {
          r.app |= w["kind"].is("app"), r.cam |= w["kind"].is("camera"), r.screen |= w["kind"].is("screen");
          r.adb |= !w["native"].yes() && !w["net"].yes() && !w["kind"].is("netsound");
        }
        r.screenSound = v["screenWithSound"].yes(), r.nativeSound = v["nativeScreenSound"].yes(), r.a11y = v["a11y"].yes(), r.active = v["activeApp"].s();
        return r;
      };
      h.closeViews = [&] { say("closeViews"); };
      h.closeScreens = [] { say("closeScreens"); };
      h.releasePanel = [] { say("panel"); };
      h.sound = [](bool on) { say("sound", on); };
      h.netSound = [](bool on) { say("netSound", on); };
      h.mic = [](bool on, const std::string &o) { say("mic", Json::List{on, o}); };
      h.netMic = [](bool on, const std::string &o) { say("netMic", Json::List{on, o}); };
      h.netAudio = [](const Json &v) { say("netAudio", v); };
      h.netMicAudio = [](const Json &v) { say("netMicAudio", v); };
      h.screenState = [](const Json &v) { say("screen", v); };
      PhoneBridge::Hand hand;
      hand.know = [&](const PhoneKvm::State &s) { state = s; };
      hand.session = [](int n, const std::string &serial) { say("session", Json::List{n, serial}); };
      hand.use = [](int, bool back) { say("use", back); };
      hand.stop = [&](int n, bool lost) { say("stop", n), ends |= lost && !stays; };
      hand.leave = [&] { if (std::exchange(driving, false)) say("leave"), ends = true; };
      hand.clipboard = [](int n) { say("clipboard", n); };
      PhoneBridge::Options o;
      o.os = mac ? PhoneKvm::Mac : a.is("windows") ? PhoneKvm::Windows : PhoneKvm::Linux;
      o.several = several, o.settings = m["settings"], o.known = m["known"];
      state = {};
      b = std::make_unique<PhoneBridge>(clock, c, *use, o, h, hand);
    }
    if (what == "client") b->client(peer(a));
    if (what == "closed") b->closed(a ? std::optional<PhoneBridge::Peer>(peer(a)) : std::nullopt);
    if (what == "transport") b->transport(peer(a));
    if (what == "info") b->info(a);
    if (what == "adb") b->adbState(a);
    if (what == "message") b->message(a, peer(x));
    if (what == "settings") b->settings(a);
    if (what == "around") b->views();
    if (what == "pass") clock.pass(a.i());
    if (what == "answer") {
      const auto fn = std::move(asked.front());
      asked.pop_front(), fn(a);
    }
    if (what == "started") {
      const std::string e = x.s();
      b->started(a.i(), x ? &e : nullptr);
    }
    if (what == "ended") b->ended(a.i(), x.s()), ends |= !stays;
    if (what == "copied") b->copied(a.i(), x.s());
    if (what == "driving") b->driving(driving = a.yes());
    if (what == "retry") b->retry();
    if (what == "pair") b->pair(a.s(), x.s());
    if (what == "paired") b->paired();
    if (what == "modes") b->modesChanged();
    if (what == "install") b->install();
    if (what == "progress") progress(a.num());
    if (what == "apk") std::exchange(apk, nullptr)(a.s(), x.s());
    if (what == "hold") b->relayHold(a.yes());
    if (what == "nudge") b->nudge();
    if (what == "use") {
      adb::Args args;
      for (const Json &s : a.list()) args.push_back(s.s());
      run(args, 15000, nullptr);
    }
    if (what == "wait") b->waitSerial(a.i(), [](const std::string &s) { say("serial", s); });
    if (ends) b->driving(driving = false);
    const auto &s = state;
    std::cout << Json{{"said", said}, {"view", b->view()}, {"setup", b->setupView()},
                      {"state", Json{{"state", s.state}, {"serial", s.serial}, {"name", s.name}, {"display", s.display}, {"phone", s.phone}, {"kvm", s.kvm}, {"swap", s.swap},
                                     {"phoneInput", s.phoneInput}, {"typesThere", s.typesThere}, {"blocked", s.blocked}, {"resting", s.resting}, {"tv", s.tv}, {"a11y", s.a11y}, {"app", s.app}, {"finger", s.finger}}}}
                     .text()
              << '\n';
  }
}
