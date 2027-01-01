// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{ancs,ancspeople,ancscall}.cpp for ancs.js: a step a line in, what they did and what the pages see out. The helper, the hands-free
// and the sound's bridge are made up.
#include "../ancscall.h"
#include "../ancspeople.h"
#include "hand.h"
#include <iostream>

using namespace td;

namespace {
Json said = Json::List{}, env;
void say(Json::List l) { said.push(Json(std::move(l))); }
Json args(const Json &j) { return j ? j : Json("{}"); }

struct Audio final : AncsCalls::Audio {
  PhoneHub::AudioHooks h;
  explicit Audio(PhoneHub::AudioHooks x) : h(std::move(x)) { say({"audio", "made"}); }
  Json view() const override { return env["audio"]["view"]; }
  void start(const std::string &p) override { say({"audio", "start", p}); }
  void stop() override { say({"audio", "stop"}), h.change(); }
  void phone(const std::string &) override {}
  void check() override { say({"audio", "check", h.device()}); }
  void idle() override {}
  void transfer(bool to) override { say({"audio", "transfer", to}); }
  void mute(bool to) override { say({"audio", "mute", to}); }
  bool line() const override { return env["line"].yes(); }
  std::string status() const override { return env["audio"]["status"].s(); }
  Json who() const override { return env["audio"]["who"]; }
  void answer() override { say({"audio", "answer"}); }
  void end() override { say({"audio", "end"}); }
  void dial(const std::string &n) override { say({"audio", "dial", n}); }
  void release() override { say({"audio", "release"}); }
};
Audio *audio = nullptr;
struct Bridge final : AncsCalls::Bridge {
  std::function<void()> change;
  std::string st = "off";
  explicit Bridge(std::function<void()> c) : change(std::move(c)) {}
  std::string state() const override { return st; }
  void start(const Json &o) override { say({"bridge", "start", o}), st = "starting", change(); }
  void mute(bool to) override { say({"bridge", "mute", to}); }
  void stop() override { say({"bridge", "stop"}), st = "off"; }
};
Bridge *bridge = nullptr;

struct All {
  Json settings;
  std::unique_ptr<Ancs> ancs;
  std::unique_ptr<AncsBook> book;
  std::unique_ptr<AncsText> text;
  std::unique_ptr<AncsCalls> calls;
  std::unique_ptr<AncsApp> app;
  ~All() { calls.reset(), app.reset(), text.reset(), book.reset(); }
};
} // namespace

int main() {
  Hand clock;
  std::unique_ptr<All> x;
  int keys = 0;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    if (m.has("env")) env = m["env"];
    const Json &op = m["op"], &a = op.at(1), &b = op.at(2);
    const std::string &what = op.at(0).s();
    said = Json::List{};
    const auto tell = [](const Json &t) { say({"tell", t}); };
    if (what == "new") {
      x.reset(), audio = nullptr, bridge = nullptr, clock.timers.clear(), said = Json::List{}, keys = 0;
      clock.at = int64_t(a["at"].num());
      x = std::make_unique<All>();
      All *p = x.get();
      p->settings = Ancs::clean(a["settings"]);
      Ancs::Hooks h;
      const auto helper = [](const std::string &c, const Json &q) { say({"helper", c, args(q)}); };
      h.helper = helper;
      h.notif = [](const Json &n) { say({"notif", n}); };
      h.call = [p] { if (p->calls) p->calls->ring(); };
      h.change = [p] {
        say({"change"});
        if (p->calls) p->calls->apply();
        if (p->app) p->app->tell();
      };
      h.save = [p](const Json &d) { say({"save", d}), p->settings.set("dev", d); };
      h.key = [&keys] {
        char k[17];
        std::snprintf(k, sizeof k, "%016x", ++keys);
        return std::string(k);
      };
      h.selfRetry = a["self"].yes(), h.windows = a["windows"].yes();
      p->ancs = std::make_unique<Ancs>(clock, p->settings, h);
      const auto name = [p] { return p->ancs->deviceName().empty() ? std::string("iPhone") : p->ancs->deviceName(); };
      const auto addr = [p] { return p->settings["dev"]["addr"].s().empty() ? p->ancs->addr() : p->settings["dev"]["addr"].s(); };
      if (a["book"]) {
        AncsBook::Hooks k;
        k.helper = helper, k.name = name, k.addr = addr;
        k.allowed = [p] { return p->settings["book"].yes(); };
        k.allow = [p] { say({"allow"}), p->settings.set("book", true); };
        k.change = [p] { p->ancs->changed(); };
        k.work = [](std::function<void()> job, std::function<void()> then) { job(), then(); };
        p->book = std::make_unique<AncsBook>(clock, k);
        p->ancs->book = p->book.get();
        AncsText::Hooks t;
        t.helper = helper, t.name = name, t.addr = addr, t.contacts = [p] { return p->book->contacts(); };
        p->text = std::make_unique<AncsText>(clock, p->ancs->log, t);
        p->ancs->text = p->text.get();
      }
      AncsCalls::Hooks c;
      if (a["audio"]) c.audio = [](PhoneHub::AudioHooks q) -> std::unique_ptr<AncsCalls::Audio> {
        if (env["noAudio"].yes()) return nullptr;
        auto n = std::make_unique<Audio>(std::move(q));
        audio = n.get();
        return n;
      };
      if (a["bridge"]) c.bridge = [](std::function<void()> ch) -> std::unique_ptr<AncsCalls::Bridge> {
        auto n = std::make_unique<Bridge>(std::move(ch));
        bridge = n.get();
        return n;
      };
      c.on = [p] { return p->settings["talk"].yes(); }, c.rings = [p] { return p->settings["ring"].yes(); };
      c.picks = [p] { return Json{{"mic", p->settings["mic"]}, {"out", p->settings["out"]}}; };
      c.canPick = a["canPick"].yes();
      c.show = [p] { say({"show", p->calls->view()}); }, c.close = [] { say({"close"}); }, c.change = [] { say({"push"}); };
      if (a["sound"]) c.soundSettings = [] { say({"soundSettings"}); };
      c.log = [](const std::string &l) { say({"log", l}); };
      p->calls = std::make_unique<AncsCalls>(clock, *p->ancs, c);
      AncsApp::Hooks q;
      q.paired = [] {
        std::vector<AncsApp::Paired> l;
        for (const Json &d : env["paired"].list()) l.push_back({d["id"].s(), d["os"].s(), d["name"].s()});
        return l;
      };
      q.mode = [p] { return p->settings["mode"].s(); };
      q.send = [](const AncsApp::Peer &to, const Json &t) { say({"send", to.id, to.session, t}); };
      p->app = std::make_unique<AncsApp>(*p->ancs, q);
      p->ancs->app = p->app.get();
    }
    Ancs &n = *x->ancs;
    const AncsApp::Peer peer{b["id"].s(), b["session"].i()};
    if (what == "device") n.device(a.s());
    if (what == "settings") x->settings = Ancs::merge(x->settings, a), n.applySettings(), x->calls->apply();
    if (what == "merge") say({Ancs::merge(a, b)});
    if (what == "event") n.event(a.s(), b);
    if (what == "ready") n.up();
    if (what == "exit") n.exit();
    if (what == "scan") n.scan();
    if (what == "bond") say({n.bond(a.s(), b.yes(), op.at(3).yes() ? std::function<void(const Json &)>(tell) : nullptr)});
    if (what == "bondStop") n.bondStop(a.yes() ? std::function<void(const Json &)>(tell) : nullptr);
    if (what == "act") {
      const Json r = n.act(a, [](const Json &r) { say({"replied", r}); });
      if (r) say({r});
    }
    if (what == "media") say({n.mediaButton(a, b.s()), n.phoneMedia(a)});
    if (what == "client") x->app->client(peer, b["os"].s());
    if (what == "closed") x->app->closed(peer);
    if (what == "ask") x->app->ask(a, peer);
    if (what == "audio" && audio) audio->h.change();
    if (what == "bridge" && bridge) bridge->st = a.s(), bridge->change();
    if (what == "nameOf") say({n.nameOf(a.s())});
    if (what == "stop") x->calls->stop(), audio = nullptr;
    clock.pass(what == "pass" ? a.i() : 0);
    const Json near = Json::List{};
    std::cout << Json{{"said", said}, {"view", n.view(near)}, {"calls", x->calls->view()}, {"wants", n.wantsCalls()}, {"runs", n.running()}}.text() << '\n';
  }
}
