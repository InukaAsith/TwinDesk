// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/{callaudio,callsound}.cpp for callaudio.js: a step a line in, what they did and show out. Programs, windows and the phone are made up.
#include "../callaudio.h"
#include "../jstext.h"
#include "hand.h"
#include <iostream>
#ifndef _WIN32
#include <sys/stat.h>
#include <unistd.h>
#endif

using namespace td;

namespace {
Json said;
void say(Json::List l) { said.push(Json(std::move(l))); }

struct World {
  Json env; // what's asked of it at once
  std::string no;
  std::map<int, std::function<void(const Json &)>> asked; // programs that will answer
  std::map<int, std::function<void(const std::string &)>> out, err; // those that go on
  std::map<int, std::function<void(const Json &)>> gone;
  std::map<int, bool> over;
  std::map<int, std::pair<std::function<void()>, std::function<void(std::string_view)>>> lines;
  std::map<int, CallSound::Ear> ears;
  std::map<int, std::pair<std::function<void(const Json &)>, std::function<void()>>> pages;
  std::map<std::string, int> next;
  uint8_t dice = 0;
  std::unique_ptr<CallAudio> audio;
  std::unique_ptr<CallSound> sound;
  std::unique_ptr<CallBridge> bridge;
} *w = nullptr;
int ask(Json::List l, std::function<void(const Json &)> fn) {
  const int n = ++w->next["ask"];
  l.insert(l.begin(), {Json("ask"), Json(n)});
  say(std::move(l));
  return w->asked[n] = std::move(fn), n;
}
Json list(const std::vector<std::string> &c) {
  Json l = Json::List{};
  for (const auto &s : c) l.push(s);
  return l;
}

struct Follow final : CallAudioLinux::Job {
  int n = ++w->next["job"];
  ~Follow() override { if (!w->over[n]) say({"kill", n}); }
};
struct Line final : CallLine {
  int n = ++w->next["job"];
  ~Line() override { if (!w->over[n]) ::say({"end", n}); }
  void say(const Json &m) override { ::say({"to", n, m}); }
};
struct Shell final : CallSound::Job {
  int n = ++w->next["job"];
  ~Shell() override { if (!w->over[n]) say({"kill", n}); }
  void letGo() override { say({"end", n}); }
};
struct Tcp final : CallSound::Line {
  int n = ++w->next["tcp"];
  ~Tcp() override { say({"hang", n}); }
  void write(const std::string &b) override { say({"wrote", n, js::base64(b)}); }
  size_t waiting() const override { return size_t(w->env["waiting"].num()); }
};
struct Win final : CallSound::Window {
  int n = ++w->next["win"];
  ~Win() override { say({"shut", n}); }
  void mute(bool on) override { say({"win", n, Json{{"mute", on}}}); }
  void play(std::string_view b) override { say({"win", n, Json{{"pcm", js::base64(b)}}}); }
};
struct Page final : CallBridge::Window {
  int n = ++w->next["win"];
  bool over = false;
  ~Page() override { if (!w->over[-n]) say({"shut", n}); }
  void tell(const Json &m) override { say({"win", n, m}); }
};
Json picks() { return w->env["picks"]; }

PhoneHub::AudioHooks hooks() {
  return {[] { return w->env["saved"].s(); }, [](const std::string &id) { w->env.set("saved", id), say({"save", id}); },
          [] { say({"change", w->audio ? w->audio->view() : Json()}); }, [](const std::string &a) { say({"address", a}); }};
}
CallLines helper() {
  return [](auto fn, auto gone) {
    auto l = std::make_unique<Line>();
    const int n = l->n;
    w->out[n] = [fn](const std::string &t) {
      Json m;
      if (Json::parse(t, m) && m.kind() == Json::Object) fn(m);
    };
    w->gone[n] = [gone](const Json &) { gone(); };
    return std::unique_ptr<CallLine>(std::move(l));
  };
}
} // namespace

int real() {
#ifndef _WIN32
  Loop loop;
  const auto log = [](Json::List l) { std::cout << Json(std::move(l)).text() << std::endl; };
  const auto h = CallAudioLinux::programs(loop);
  const auto run = [&](const char *name, std::vector<std::string> c, int ms, bool why) {
    h.run(c, ms, [=](const CallAudioLinux::Result &r) {
      Json j{{"ok", r.ok}, {"missing", r.missing}, {"late", r.late}, {"out", r.out}, {"err", r.err}};
      if (why) j.set("why", r.why);
      log({name, j});
    });
  };
  run("missing", {"td-no-such-program"}, 5000, false);
  run("fails", {"sh", "-c", "echo o; echo 'why not' >&2; exit 3"}, 5000, false);
  run("silent", {"sh", "-c", "exit 4"}, 5000, true);
  run("late", {"sleep", "20"}, 300, false);
  run("fine", {"sh", "-c", "echo é; echo noted >&2"}, 5000, false);
  const auto a = h.watch({"sh", "-c", "printf 'one\\ntw'; sleep 0.2; echo o"}, [&](const std::string &l) { log({"line", l}); }, [&](bool m) { log({"watched", m}); });
  const auto b = h.watch({"td-no-such-program"}, [](const std::string &) {}, [&](bool m) { log({"nothing to watch", m}); });
  char file[] = "/tmp/td-calls-XXXXXX";
  const int fd = mkstemp(file);
  const std::string script = "#!/bin/sh\nread l; echo \"{\\\"ev\\\":\\\"got\\\",\\\"m\\\":$l}\"\n";
  if (write(fd, script.data(), script.size()) < 0 || fchmod(fd, 0755) != 0) return 1;
  close(fd);
  std::unique_ptr<CallLine> l = callProgram(loop, file)([&](const Json &m) { log({"helper", m}); }, [&] { log({"helper gone"}); });
  l->say(Json{{"cmd", "info"}});
  std::string rest;
  Program::Options o;
  o.input = "key\n", o.hold = true;
  o.out = [&](const std::string &p) { rest += p; };
  bool ended = false;
  Program held(loop, {"sh", "-c", "read k; echo got $k; cat >/dev/null; echo let go; exit 7"}, o, [&](const Program::Result &r) {
    ended = true;
    log({"held", rest.substr(0, rest.find('\n'))}), log({"held", rest.substr(rest.find('\n') + 1, 6)}), log({"held ended", r.code});
  });
  loop.after(600, [&] {
    if (ended || rest != "got key\n") log({"it ended by itself"});
    held.letGo();
  });
  loop.after(1500, [&] { loop.stop(); });
  loop.run();
  unlink(file);
#endif
  return 0;
}

int main(int argc, char **) {
  if (argc > 1) return real();
  Hand clock;
  std::unique_ptr<World> world;
  for (std::string line; std::getline(std::cin, line);) {
    Json m;
    if (!Json::parse(line, m)) return 1;
    const Json &op = m["op"], &a = op.at(1), &b = op.at(2);
    const std::string &what = op.at(0).s();
    said = Json::List{};
    if (what == "new") {
      world.reset(), clock.timers.clear(), said = Json::List{};
      world = std::make_unique<World>(), w = world.get();
      w->env = m["env"];
      if (a.is("linux")) {
        CallAudioLinux::Hooks s;
        s.run = [](const std::vector<std::string> &c, int ms, auto done) {
          ask({"run", list(c), ms}, [done](const Json &j) {
            CallAudioLinux::Result r;
            r.ok = j["ok"].yes(), r.missing = j["missing"].yes(), r.late = j["late"].yes(), r.out = j["out"].s(), r.err = j["err"].s(), r.why = j["why"].s();
            done(r);
          });
        };
        s.watch = [](const std::vector<std::string> &c, auto on, auto gone) {
          auto j = std::make_unique<Follow>();
          say({"spawn", j->n, list(c)});
          w->out[j->n] = on, w->gone[j->n] = [gone](const Json &r) { gone(r["missing"].yes()); };
          return std::unique_ptr<CallAudioLinux::Job>(std::move(j));
        };
        s.adapter = [] { return w->env["adapter"].yes(); };
        s.picks = picks;
        w->audio = std::make_unique<CallAudioLinux>(clock, hooks(), s);
      } else if (a.is("windows")) {
        CallAudioWindows::Hooks s;
        s.line = helper(), s.picks = picks, s.guard = b.yes(), s.certificate = "CER";
        s.there = [] { return w->env["there"].yes(); };
        s.package = [](bool force, auto done) { ask({"package", force}, done); };
        s.log = [](const std::string &t) { say({"log", t}); };
        w->audio = std::make_unique<CallAudioWindows>(clock, hooks(), s, w->no);
      } else if (a.is("mac")) w->audio = std::make_unique<CallAudioMac>(clock, hooks(), CallAudioMac::Hooks{helper(), [] { return w->env["there"].yes(); }});
      else if (a.is("sound")) {
        CallSound::Hooks s;
        s.adb = [] { return w->env["adb"].yes(); };
        s.serial = [] { return w->env["serial"].s(); };
        s.jar = [] { return w->env["there"].yes() ? std::string("JAR") : std::string(); };
        s.push = [](const std::string &p, const std::string &l, const std::string &r, Adb::Done done) {
          ask({"push", p, l, r}, [done](const Json &j) { done({j["code"].i(), j["out"].s(), j["err"].s()}); });
        };
        s.forward = [](const std::string &p, const std::string &n, auto done) { ask({"forward", p, n}, [done](const Json &j) { done(j["error"].s(), j["port"].i()); }); };
        s.unforward = [](const std::string &p, int port) { say({"unforward", p, port}); };
        s.shell = [](const std::string &p, const std::string &c, const std::string &in, auto out, auto err, auto gone) {
          auto j = std::make_unique<Shell>();
          say({"spawn", j->n, p, c, in});
          w->out[j->n] = out, w->err[j->n] = err, w->gone[j->n] = [gone](const Json &) { gone(); };
          return std::unique_ptr<CallSound::Job>(std::move(j));
        };
        s.dial = [](int port, auto up, auto data) {
          auto t = std::make_unique<Tcp>();
          say({"dial", t->n, port}), w->lines[t->n] = {up, data};
          return std::unique_ptr<CallSound::Line>(std::move(t));
        };
        s.window = [](CallSound::Ear e) {
          auto x = std::make_unique<Win>();
          say({"open", x->n}), w->ears[x->n] = e;
          return std::unique_ptr<CallSound::Window>(std::move(x));
        };
        if (b.yes()) s.microphone = [](auto then) { ask({"microphone"}, [then](const Json &j) { then(j["may"].yes()); }); };
        s.random = [](size_t n) {
          std::string o;
          while (o.size() < n) o += char(w->dice++);
          return o;
        };
        s.log = [](const std::string &t) { say({"log", t}); };
        w->sound = std::make_unique<CallSound>(clock, s, [] { say({"change", w->sound->view()}); });
      } else {
        w->bridge = std::make_unique<CallBridge>([](auto fn, auto closed) {
          auto p = std::make_unique<Page>();
          say({"open", p->n}), w->pages[p->n] = {fn, closed};
          return std::unique_ptr<CallBridge::Window>(std::move(p));
        }, [] { say({"change", Json::List{w->bridge->state(), w->bridge->why()}}); }, [](const std::string &t) { say({"log", t}); });
      }
    } else if (what == "env") for (const auto &[k, v] : a.map()) w->env.set(k, v);
    else if (what == "pass") clock.pass(a.i());
    else if (what == "answer") { const auto f = w->asked[a.i()]; f(b); }
    else if (what == "out") { const auto f = w->out[a.i()]; f(js::unbase64(b.s())); }
    else if (what == "err") { const auto f = w->err[a.i()]; f(js::unbase64(b.s())); }
    else if (what == "gone") { const auto f = w->gone[a.i()]; w->over[a.i()] = true, f(b); }
    else if (what == "up") { const auto f = w->lines[a.i()].first; f(); }
    else if (what == "data") { const auto f = w->lines[a.i()].second; f(js::unbase64(b.s())); }
    else if (what == "mic") { const auto f = w->ears[a.i()].sound; f(js::unbase64(b.s())); }
    else if (what == "ready") { const auto f = w->ears[a.i()].ready; f(); }
    else if (what == "failed") { const auto f = w->ears[a.i()].failed; f(b.s()); }
    else if (what == "page") { const auto f = w->pages[a.i()].first; f(b); }
    else if (what == "closed") { const auto f = w->pages[a.i()].second; w->over[-a.i()] = true, f(); }
    // ---- what the app does ----
    else if (w->bridge) {
      if (what == "start") w->bridge->start(a);
      else if (what == "mute") w->bridge->mute(a.yes());
      else if (what == "stop") w->bridge->stop();
      else return 2;
    } else if (w->sound) {
      if (what == "start") w->sound->start(a.s());
      else if (what == "mute") w->sound->mute(a.yes());
      else if (what == "stop") w->sound->stop();
      else if (what == "forget") w->sound->forget();
      else if (what == "chats") w->sound->chats([](const Json &l, const std::string &e) { say({"chats", l, e}); });
      else return 2;
    } else if (what == "start") w->audio->start(a.s());
    else if (what == "stop") w->audio->stop();
    else if (what == "phone") w->audio->phone(a.s());
    else if (what == "unpair") w->audio->unpair();
    else if (what == "check") w->audio->check();
    else if (what == "idle") w->audio->idle();
    else if (what == "transfer") w->audio->transfer(a.yes());
    else if (what == "mute") w->audio->mute(a.yes());
    else if (what == "answerCall") w->audio->answer();
    else if (what == "endCall") w->audio->end();
    else if (what == "release") w->audio->release();
    else if (what == "dial") w->audio->dial(a.s());
    else return 2;
    Json o{{"said", said}};
    if (w->audio) o.set("view", w->audio->view()), o.set("line", Json::List{w->audio->status(), w->audio->who()});
    if (w->sound) o.set("view", w->sound->view());
    if (w->bridge) o.set("view", Json::List{w->bridge->state(), w->bridge->why()});
    std::cout << o.text() << std::endl;
  }
}
