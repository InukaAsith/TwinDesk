// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// firewall.cpp, startlogin.cpp and inputaccess_linux.cpp behind systembits.js's words.
#include "../firewall.h"
#include "../inputaccess_linux.h"
#include "../js.h"
#include "../paddriver.h"
#include "../places.h"
#include "../startlogin.h"
#include "world.h"
using namespace td;

namespace {
World w;
std::vector<std::string> words(const Json &l) {
  std::vector<std::string> o;
  for (const Json &x : l.list()) o.push_back(x.s());
  return o;
}
Json list(const std::vector<std::string> &l) {
  Json o = Json::List{};
  for (const auto &x : l) o.push(x);
  return o;
}
void run(const std::vector<std::string> &command, int ms, std::function<void(const Firewall::Ran &)> done) {
  w.ask("run", Json{{"command", list(command)}, {"ms", ms}}, [done](const std::string &, const Json &r) { done({r["code"].i(), r["out"].s(), r["err"].s()}); });
}
ps::Args args(const Json &v) {
  ps::Args o;
  for (const auto &[k, x] : v.map()) o.push_back({k, x});
  return o;
}
void env(const Json &v) {
#ifndef _WIN32
  for (const auto &[k, x] : v.map()) x.kind() == Json::String ? setenv(k.c_str(), x.c(), 1) : unsetenv(k.c_str());
#else
  (void)v;
#endif
}
} // namespace

#ifdef __linux__
// The driver with a program of our own for twindesk-pad: what it gets on its stdin, and that it's gone when it's let go.
int feed(const std::string &writer) {
  Loop loop;
  Firewall::Ran ran;
  const auto d = pads::uinput(loop, writer, [&](const std::vector<std::string> &c, int, std::function<void(const Firewall::Ran &)> done) { ran.code = c[0] == "pkexec" ? 126 : 0, loop.post([done, &ran] { done(ran); }); }, "/dev/null");
  std::unique_ptr<pads::Driver::Feed> f;
  std::string said;
  bool broke = false;
  d->check([&](const std::string &, const Json &r) {
    said += r.text();
    d->install([&](const std::string &why) {
      said += why;
      f = d->feed("ds4", true, [&](bool) { broke = true; });
      f->write(pads::motion(Json{{"b", 1}})), f->write(pads::motion(Json()));
      loop.after(300, [&] { f.reset(), loop.after(300, [&] { loop.stop(); }); });
    });
  });
  loop.run();
  std::cout << Json(Json::List{said, broke}).text() << "\n";
  return 0;
}
#endif

int main(int argc, char **argv) {
#ifdef __linux__
  if (argc > 2 && std::string(argv[1]) == "feed") return feed(argv[2]);
#endif
  const std::string root = argc > 1 ? argv[1] : "";
  std::unique_ptr<Firewall> f;
  Json kept;
#ifdef __linux__
  std::unique_ptr<InputAccess> access;
#endif
  return questions([&](const std::string &op, const Json &q) -> Json {
    w.log = Json::List{};
    const Json &v = q.at(1);
    if (op == "interpret") return Firewall::interpret(v);
    if (op == "zones") return list(Firewall::zones(v.s()));
    if (op == "covers") return Firewall::covers(v.s(), q.at(2).i(), q.at(3).s());
    if (op == "argv") return list(ps::argv(args(v)));
    if (op == "quote") return ps::quote(v.s());
    if (op == "reason") return ps::reason(v.s(), "github.com");
    if (op == "refuse") return ps::refuse({v.yes(), q.at(2).yes()}, q.at(3).s());
    if (op == "env") return env(v), Json();
    if (op == "entry") return startlogin::entry(startlogin::command(v.s()));
    if (op == "plist") return startlogin::plist(words(v));
    if (op == "start") { // [what, self, mac]
      const std::string file = q.at(3).yes() ? startlogin::Mac::file() : startlogin::Linux::file();
      const startlogin::Linux l(file, startlogin::command(q.at(2).s()));
      const startlogin::Mac m(file, {q.at(2).s(), "--hidden"});
      const bool mac = q.at(3).yes();
      if (v.is("on")) mac ? m.set(true) : l.set(true);
      if (v.is("off")) mac ? m.set(false) : l.set(false);
      if (v.is("refresh") && !mac) l.refresh();
      return Json::List{mac ? m.on() : l.on(), places::taken(file) ? Json(places::read(file)) : Json()};
    }
    if (op == "firewall") {
      f.reset(), w = World(), kept = v["kept"];
      Firewall::Hooks h;
      h.run = run, h.kept = [&] { return kept; }, h.keep = [&](const Json &x) { w.say({"keep", x}), kept = x; };
      h.nixos = v["nixos"].yes(), h.tcp = v["tcp"].i(), h.udp = v["udp"].i(), h.change = [&] { w.say({"changed", f->view()}); };
      if (v["win"].yes()) {
        h.ps = [](const std::vector<std::string> &c, int ms, ps::Done done) { w.ask("ps", Json{{"command", list(c)}, {"ms", ms}}, [done](const std::string &why, const Json &r) { done(why, r.s()); }); };
        h.scripts = v["scripts"].s(), h.exe = v["exe"].s();
      }
      f = std::make_unique<Firewall>(w.clock, h);
    } else if (op == "check") f->check();
    else if (op == "fix") f->fix();
    else if (op == "answer") w.answer(q);
#ifdef __linux__
    else if (op == "kinds") {
      const auto k = InputAccess::kinds(v.s());
      return Json{{"keyboards", list(k.keyboards)}, {"pointers", list(k.pointers)}};
    } else if (op == "access") {
      w = World();
      access = std::make_unique<InputAccess>(run, root + "/bin", root);
      const auto s = access->session();
      const auto a = access->state();
      return Json::List{Json{{"type", s.type}, {"wsl", s.wsl}, {"desktop", s.desktop}}, a.view(), a.missing(), access->note(), access->blocker(), access->helper(root + "/bin/macshare-linuxhelper"), access->helper(root + "/bin/macshare-linuxhelper-multi")};
    } else if (op == "input") {
      const auto done = [](const std::string &why) { w.say({"done", why}); };
      v.is("fix") ? access->fix(done) : v.is("leave") ? access->leave(done) : access->remove(done);
    }
#endif
    return Json::List{w.log, f ? f->view() : Json()};
  });
}
