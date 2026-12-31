// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{notifs,notifpop,notifrules,notifylinux}.cpp for notifs.js: a step a line in, what they did and show out. The system's own
// notifications, the windows, the links and the programs are made up.
#include "../notifs.h"
#include "../notifylinux.h"
#include "../jstext.h"
#include "hand.h"
#include <iostream>

using namespace td;

namespace {
Json said, env, windows;
bool changed = false;
void say(Json::List l) { said.push(Json(std::move(l))); }

struct Window final : PopWindow {
  int id;
  Json j;
  static std::map<int, Window *> all;
  Window(int n, bool capsule, int w, int h) : id(n), j{{"id", n}, {"capsule", capsule}, {"size", Json::List{w, h}}, {"shown", 0}, {"focus", 0}} { all[n] = this; }
  ~Window() override { all.erase(id); }
  void place(const Box &b) override { j.set("at", Json::List{b.x, b.y, b.w, b.h}); }
  void state(const Json &s) override { j.set("state", s); }
  void show() override { j.set("shown", j["shown"].num() + 1); }
  void focus() override { j.set("focus", j["focus"].num() + 1); }
};
std::map<int, Window *> Window::all;

struct All {
  Json settings;
  Notifs::Os os = Notifs::Linux;
  bool solo = false, watching = false, first = true;
  std::string clip;
  std::vector<Notifs::Peer> peers;
  std::unique_ptr<notif::Codes> codes;
  std::unique_ptr<Notifs> notifs;
  std::unique_ptr<NotifPop> pop;
  std::vector<std::function<void()>> soon;
  ~All() { notifs.reset(), pop.reset(), codes.reset(); }
};

struct Job final : NotifyJob { // a program, made up
  int n;
  explicit Job(int k) : n(k) {}
  ~Job() override { say({"off", n}); }
  void end() override { say({"kill", n}); }
};
struct Programs {
  struct One {
    std::function<void(const std::string &)> out;
    std::function<void(int)> done;
  };
  std::map<int, One> all;
  int next = 0;
  std::unique_ptr<NotifyWatch> watch;
  std::unique_ptr<NotifyButtons> buttons;
  ~Programs() { watch.reset(), buttons.reset(); }
};
} // namespace

// With real programs of those names (shell scripts, found first): what they're told and say, and that they end with us.
int real(const std::string &dir) {
#ifndef _WIN32
  Loop loop;
  const auto log = [](Json::List l) { std::cout << Json(std::move(l)).text() << std::endl; };
  auto w = std::make_unique<NotifyWatch>(loop, NotifyWatch::Hooks{notifyPrograms(loop), [&](bool r) { log({"readable", r}); }, [&](const Json &j) { log({"said", j["app"], j["title"], j["body"]}); }});
  NotifyButtons b(loop, {notifyPrograms(loop), [&](int id, const Json &) { log({"plain", id}); }, [](int) {}, [&](int id, const Json &j) { log({"noted", id, j}); }, dir + "/icons", "own.png"});
  w->want(true);
  b.note(1, Json{{"title", "-T"}, {"body", "B $HOME"}, {"actions", Json::List{"One", "Two"}}, {"icon", "data:image/png;base64,QUJD"}});
  b.note(2, Json{{"title", "stays"}, {"body", ""}, {"actions", Json::List{"One"}}});
  loop.after(1500, [&] { b.unnote(2), w->want(false); });
  loop.after(2000, [&] { loop.stop(); });
  loop.run();
#endif
  return 0;
}

int main(int argc, char **argv) {
  if (argc > 2) return real(argv[2]);
  Hand clock;
  std::unique_ptr<All> x;
  std::unique_ptr<Programs> pr;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    if (m.has("env")) env = m["env"];
    if (m.has("settings") && x) x->settings = m["settings"];
    const Json &op = m["op"], &a = op.at(1), &b = op.at(2);
    const std::string &what = op.at(0).s();
    said = Json::List{}, changed = false;
    Json got;
    if (what == "new") {
      x.reset(), clock.timers.clear(), clock.at = int64_t(a["at"].num());
      x = std::make_unique<All>();
      All *p = x.get();
      p->settings = m["settings"], p->solo = a["solo"].yes();
      p->os = a["os"].is("linux") ? Notifs::Linux : a["os"].is("windows") ? Notifs::Windows : Notifs::Mac;
      const auto copy = [p](const std::string &t) { p->clip = t, say({"copy", t}); };
      p->codes = std::make_unique<notif::Codes>(clock, notif::Codes::Hooks{copy, [p](auto then) { then(p->clip); }});
      NotifPop::Hooks w;
      w.window = [](int id, bool capsule, int wide, int high) { return std::make_unique<Window>(id, capsule, wide, high); };
      w.area = [] { const Json &s = env["area"]; return PopWindow::Box{s.at(0).num(), s.at(1).num(), s.at(2).num(), s.at(3).num()}; };
      w.settings = [p]() -> const Json & { return p->settings; };
      w.act = [p](const std::string &id, const Json &i) { return p->notifs->act(id, i); };
      w.reply = [p](const std::string &id, const std::string &t) { return p->notifs->reply(id, t); };
      w.dismiss = [p](const std::string &id) { return p->notifs->dismiss(id); };
      w.open = [p](const Json &i) { p->notifs->open(i); };
      w.copy = copy;
      p->pop = std::make_unique<NotifPop>(clock, p->os == Notifs::Windows, w);
      Notifs::Hooks h;
      h.settings = [p]() -> const Json & { return p->settings; };
      h.save = [p](const Json &s) { p->settings.set("muted", s["muted"]), say({"save", s["muted"]}); };
      h.peers = [p] { return p->peers; };
      h.send = [](const std::string &id, const Json &j) {
        say({"send", id, j});
        return std::none_of(env["deaf"].list().begin(), env["deaf"].list().end(), [&](const Json &d) { return d.is(id); });
      };
      if (a["consent"].yes()) h.consent = [](const std::string &id, bool out) { return env["pairs"][id][out ? "out" : "in"].yes(); };
      h.name = [](const std::string &id) { return id == "far" ? "" : "Old " + id; };
      h.self = [] { return std::string("Me"); };
      h.session = [](const std::string &) { return env["session"].s(); };
      h.watch = [p](bool on) {
        if (p->os == Notifs::Linux) {
          if (!on) return void(p->watching = false);
          if (p->watching) return;
          p->watching = env["readable"].yes();
        } else p->watching = on;
        p->soon.push_back([p, r = env["readable"].yes()] { p->notifs->readable(r); });
      };
      h.note = [p](int id, const Json &n) {
        const bool waits = p->os == Notifs::Linux && n["actions"] && env["buttons"].yes();
        Json as = n;
        if (p->os == Notifs::Linux && !waits) as.erase("actions"); // notifylinux.h does
        say({"note", id, as, waits});
        return waits;
      };
      h.unnote = [](int id) { say({"unnote", id}); };
      h.supported = [] { return env["supported"].yes(); };
      h.copy = copy;
      h.click = [](const Json &c) { say({"click", c}); };
      h.web = [](const Json &c) { say({"web", c}); };
      h.change = [] { changed = true; };
      p->notifs = std::make_unique<Notifs>(clock, p->os, p->solo, "me", h, a["pops"].yes() ? p->pop.get() : nullptr, *p->codes);
    } else if (what == "peers") {
      x->peers.clear();
      for (const Json &j : a.list()) x->peers.push_back({j["id"].s(), j["name"].s(), j["mesh"].yes()});
    } else if (what == "welcome") x->notifs->welcome(a.s());
    else if (what == "closed") x->notifs->closed(a.s());
    else if (what == "message") x->notifs->message(a.s(), b);
    else if (what == "local") x->notifs->local(a);
    else if (what == "noted") x->notifs->noted(a.i(), b);
    else if (what == "apply") x->notifs->applySettings();
    else if (what == "mute") x->notifs->mute(a.s(), b.yes());
    else if (what == "want") x->notifs->want(a.yes());
    else if (what == "phone") got = x->notifs->phone(a, b.s());
    else if (what == "act") got = x->notifs->act(a.s(), b);
    else if (what == "dismiss") got = x->notifs->dismiss(a.s());
    else if (what == "reply") got = x->notifs->reply(a.s(), b.s());
    else if (what == "clear") x->notifs->clear();
    else if (what == "up") x->notifs->watchAgain();
    else if (what == "clip") x->clip = a.s();
    else if (what == "quiet") got = x->codes->quiet(a.s());
    else if (what == "pop") x->pop->said(a.i(), b);
    else if (what == "shut") x->pop->closed(a.i());
    else if (what == "pass") clock.pass(a.i());
    else if (what == "code") got = notif::code(a.s());
    else if (what == "clean") got = notif::clean(a, b);
    // ---- Linux' programs ----
    else if (what == "programs") {
      x.reset(), pr.reset(), clock.timers.clear(), clock.at = int64_t(a["at"].num()), said = Json::List{};
      pr = std::make_unique<Programs>();
      Programs *p = pr.get();
      const NotifyRun run = [p](const std::vector<std::string> &c, bool hold, auto out, auto done) {
        Json l = Json::List{};
        for (const std::string &s : c) l.push(s);
        say({"run", ++p->next, c[0] == "sh" ? Json("watch") : l, hold});
        p->all[p->next] = {out, done};
        return std::make_unique<Job>(p->next);
      };
      p->watch = std::make_unique<NotifyWatch>(clock, NotifyWatch::Hooks{run, [](bool r) { say({"readable", r}); }, [](const Json &j) { say({"said", j}); }});
      p->buttons = std::make_unique<NotifyButtons>(clock, NotifyButtons::Hooks{run, [](int id, const Json &j) { say({"plain", id, j.has("actions")}); }, [](int id) { say({"unplain", id}); }, [](int id, const Json &j) { say({"noted", id, j}); }, a["dir"].s(), "own.png"});
    } else if (what == "want2") pr->watch->want(a.yes());
    else if (what == "out") pr->all[a.i()].out(js::unbase64(b.s()));
    else if (what == "done") pr->all[a.i()].done(b.i());
    else if (what == "note2") got = pr->buttons->note(a.i(), b);
    else if (what == "unnote2") pr->buttons->unnote(a.i());
    else return 2;
    if (x) while (!x->soon.empty()) {
      const auto l = std::exchange(x->soon, {});
      for (const auto &f : l) f();
    }
    windows = Json::List{};
    for (const auto &[id, w] : Window::all) windows.push(w->j);
    Json o{{"said", said}, {"got", got}, {"windows", windows}};
    if (x) o.set("view", x->notifs->view()), o.set("changed", changed), o.set("watching", x->watching);
    std::cout << o.text() << std::endl;
  }
}
