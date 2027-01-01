// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/phonehub.cpp for phonehub.js: a step a line in ({op, env, hub}), what it did and what the page sees out. What stands beside it is made up.
#include "../js.h"
#include "../phonehub.h"
#include "hand.h"
#include <iostream>
#include <list>

using namespace td;

namespace {
Json said = Json::List{}, env, answers;
void say(Json::List l) { said.push(Json(std::move(l))); }
Json view(const char *who) { return env["views"][who]; }
std::list<std::function<void(const Json &, const std::string &)>> chats;

struct Audio final : PhoneHub::Audio {
  PhoneHub::AudioHooks h;
  explicit Audio(PhoneHub::AudioHooks h) : h(std::move(h)) { say({"audio", "made", this->h.device()}); }
  Json view() const override { return ::view("audio"); }
  void start(const std::string &p) override { say({"audio", "start", p}); }
  void stop() override { say({"audio", "stop"}); }
  void phone(const std::string &n) override { say({"audio", "phone", n}); }
  void unpair() override { say({"audio", "unpair"}); }
  void check() override { say({"audio", "check"}); }
  void idle() override { say({"audio", "idle"}); }
  void transfer(bool to) override { say({"audio", "transfer", to}); }
  void mute(bool to) override { say({"audio", "mute", to}); }
};
Audio *audio = nullptr;
struct Sound final : PhoneHub::Sound {
  Json view() const override { return ::view("sound"); }
  void start(const std::string &a) override { say({"sound", "start", a}); }
  void stop() override { say({"sound", "stop"}); }
  void mute(bool to) override { say({"sound", "mute", to}); }
  void forget() override { say({"sound", "forget"}); }
  void chats(std::function<void(const Json &, const std::string &)> done) override { say({"sound", "chats"}), ::chats.push_back(std::move(done)); }
};
struct Part final : PhoneHub::Part {
  const char *n;
  explicit Part(const char *n) : n(n) {}
  Json view() const override { return ::view(n); }
  void act(const std::string &a, const Json &r) override { say({n, "act", a, r}); }
  void started() override { say({n, "started"}); }
  void stopped() override { say({n, "stopped"}); }
  void offer(const Json &m) override { say({n, "offer", m}); }
};
struct Backup final : PhoneHub::Backup {
  const char *n;
  explicit Backup(const char *n) : n(n) { say({n, "made"}); }
  Json view() const override { return ::view(n); }
  void act(const Json &r) override { say({n, "act", r}); }
  void stop() override { say({n, "stop"}); }
  void kick(bool now) override { say({n, "kick", now}); }
  bool wanted() const override { return ::view(n)["wanted"].yes(); }
  void answer(const Json &m) override { say({n, "answer", m}); }
};
struct Out final : PhoneHub::Out {
  void act(const Json &r) override { say({"out", "act", r}); }
  void reset() override { say({"out", "reset"}); }
  bool owns(const std::string &p) override { return p.find("own") != std::string::npos; }
};
std::optional<PhoneHub::Peer> peerOf(const Json &p) {
  if (!p) return std::nullopt;
  return PhoneHub::Peer{p["id"].s(), p["name"].s(), p["os"].s(), p["session"].i()};
}
Json idOf(const PhoneHub::Peer &p) { return Json{{"id", p.id}, {"session", p.session}}; }
} // namespace

int main() {
  Hand clock;
  std::list<Adb::Done> shells;
  std::list<std::function<void(std::vector<std::string>)>> chosen;
  std::list<std::function<void(const std::string &)>> picks;
  Json hub;
  std::unique_ptr<PhoneHub> p;
  std::unique_ptr<HubLink> link;
  std::vector<int> taps;
  int batches = 0;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    if (m.has("env")) env = m["env"];
    const Json &op = m["op"], &a = op.at(1), &b = op.at(2);
    const std::string &what = op.at(0).s();
    said = Json::List{};
    if (what == "new") {
      link.reset(), p.reset(), audio = nullptr, clock.timers.clear(), shells.clear(), chosen.clear(), picks.clear(), chats.clear(), taps.clear(), batches = 0;
      said = Json::List{};
      hub = m["hub"];
      PhoneHub::Hooks h;
      const auto say1 = [](const char *w) { return [w] { say({w}); }; };
      const bool many = a["many"].yes();
      h.peer = [&, many] { return many ? link->current() : peerOf(env["peer"]); };
      h.send = [&, many](const Json &x) { many ? void(link->send(x)) : say({"send", x}); };
      h.followDnd = [] { return env["dnd"].yes(); };
      h.save = [&] { say({"save", hub}); };
      h.change = say1("change"), h.unasked = say1("unasked");
      h.data = [](const Json &x) { say({"data", x}); };
      h.call = [&](const Json &x, const Json &was) {
        say({"call", x, was});
        if (link) link->refresh();
      };
      h.asked = [](const PhoneHub::Peer &x) { say({"asked", idOf(x)}); };
      h.uuid = [&] { return "batch" + std::to_string(++batches); };
      h.log = [](const std::string &) {};
      h.readable = [](const std::string &x) { return x.find("bad") == std::string::npos; };
      h.copy = [](const std::string &x) { say({"copy", js::base64(x)}); };
      h.open = [](const std::string &f, bool) { say({"open", f}); };
      h.temp = a["temp"].s();
      if (a["audio"]) h.audio = [](PhoneHub::AudioHooks x) -> std::unique_ptr<PhoneHub::Audio> {
        if (env["noAudio"].yes()) return nullptr;
        auto n = std::make_unique<Audio>(std::move(x));
        audio = n.get();
        return n;
      };
      if (a["sound"]) h.sound = [] { return std::make_unique<Sound>(); }, h.adb = [] { return env["adb"].yes(); }, h.shell = [&](const std::string &l, int ms, Adb::Done fn) { say({"shell", l, ms}), shells.push_back(std::move(fn)); };
      if (a["bt"]) h.btSettings = say1("btSettings");
      if (a["files"]) h.files = [](const std::vector<std::string> &l, const std::string &batch) {
        Json x = Json::List{};
        for (const auto &f : l) x.push(f);
        return say({"files", x, batch}), env["sends"].yes();
      };
      if (a["choose"]) h.choose = [&](std::function<void(std::vector<std::string>)> fn) { say({"choose"}), chosen.push_back(std::move(fn)); };
      if (a["share"]) h.share = [](const std::string &f, const std::string &t) { say({"share", f, t}); };
      h.out = [] { return std::make_unique<Out>(); };
      if (a["backup"]) h.backup = [] { return std::make_unique<Backup>("backup"); }, h.contacts = [] { return std::make_unique<Backup>("contacts"); }, h.backupOn = [] { return env["backupOn"].yes(); }, h.contactsOn = [] { return env["contactsOn"].yes(); };
      p = std::make_unique<PhoneHub>(clock, hub, h, a["audio"] ? "limit" : "", false);
      p->parts(a["parts"] ? std::make_unique<Part>("share") : nullptr, a["parts"] ? std::make_unique<Part>("tether") : nullptr, a["parts"] ? std::make_unique<Part>("phoneNet") : nullptr);
      if (many) {
        HubLink::Hooks l;
        l.active = [] { return peerOf(env["peer"]); };
        l.peer = [](const std::string &id) -> std::optional<HubLink::Peer> {
          for (const Json &x : env["peers"].list()) if (x["id"].is(id)) return peerOf(x);
          return std::nullopt;
        };
        l.send = [](const std::string &id, const Json &x) { return say({"to", id, x}), true; };
        l.held = [&] { return bool(p->call()); };
        l.client = [&](const HubLink::Peer &x) { p->client(x); };
        l.closed = [&](const HubLink::Peer &x) { p->closed(x); };
        l.message = [&](const Json &x, const HubLink::Peer &from) { p->message(x, from); };
        l.log = [](const std::string &x) { say({"log", x}); };
        link = std::make_unique<HubLink>(clock, std::move(l));
        if (link->current()) p->started();
      }
    }
    if (what == "client") link ? link->joined(*peerOf(a)) : p->client(*peerOf(a));
    if (what == "closed") link ? link->left(peerOf(a)) : p->closed(*peerOf(a));
    if (what == "refresh" && link) link->refresh();
    if (what == "message") link ? link->heard(a, *peerOf(b)) : p->message(a, *peerOf(b));
    if (what == "act") p->act(a);
    if (what == "copyImage") say({p->copyImage(a)});
    if (what == "shareImage") say({p->shareImage(a, b)});
    if (what == "openImage") say({p->openImage(a, b, false)});
    if (what == "tap") taps.push_back(p->tap([k = int(taps.size())](const Json &x) { return say({"tap", k, x["t"]}), k % 2 == 0 && env["taps"].yes(); }));
    if (what == "untap" && !taps.empty()) p->untap(taps.back()), taps.pop_back();
    if (what == "chats" && !chats.empty()) {
      const auto fn = chats.front();
      chats.pop_front(), fn(a, b.s());
    }
    if (what == "shell" && !shells.empty()) {
      const auto fn = shells.front();
      shells.pop_front(), fn(Adb::Result{a["code"].i(), a["out"].s(), a["err"].s()});
    }
    if (what == "chosen" && !chosen.empty()) {
      const auto fn = chosen.front();
      std::vector<std::string> l;
      for (const Json &x : a.list()) l.push_back(x.s());
      chosen.pop_front(), fn(l);
    }
    if (what == "audio" && audio) {
      if (a.is("change")) audio->h.change();
      if (a.is("address")) audio->h.address(b.s());
      if (a.is("save")) audio->h.save(b.s());
    }
    if (what == "textBackup") p->textBackup([&](std::function<void(const std::string &)> fn) { say({"pick"}), picks.push_back(std::move(fn)); },
                                            [](const std::string &f, const std::string &t) { return say({"write", f, t}), true; }, [](const Json &r) { say({"backed", r}); });
    if (what == "picked" && !picks.empty()) {
      const auto fn = picks.front();
      picks.pop_front(), fn(a.s());
    }
    if (what == "command") say({smsmanage::command(a.s(), b.s())});
    clock.pass(what == "pass" ? a.i() : 0);
    std::cout << Json{{"said", said}, {"view", p->view()}, {"quiet", p->quietCall()}, {"texts", p->textBackupState()}}.text() << '\n';
  }
}
