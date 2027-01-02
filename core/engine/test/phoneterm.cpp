// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's terminal here (phoneterm.h): who may, what comes back after a lost connection, and a real shell (pty.h).
// Also what Manage apps reads from the phone (appkeep.h).
#include "../appkeep.h"
#include "../js.h"
#include "../phoneterm.h"
#include <cstdio>
#include <cstdlib>

using namespace td;
#define CHECK(x) ((x) ? void() : (std::printf("FAIL: %s:%d: %s\n", __FILE__, __LINE__, #x), std::exit(1)))

struct Fake : Pty {
  struct Seen { std::string in; int cols = 0, rows = 0; bool paused = false, gone = false; Pty::Hooks h; };
  std::shared_ptr<Seen> s;
  explicit Fake(std::shared_ptr<Seen> x) : s(std::move(x)) {}
  ~Fake() override { s->gone = true; }
  void write(const std::string &b) override { s->in += b; }
  void size(int c, int r) override { s->cols = c, s->rows = r; }
  void pause(bool on) override { s->paused = on; }
};

static void rules(Loop &loop) {
  std::vector<std::string> allowed;
  std::vector<std::shared_ptr<Fake::Seen>> shells;
  Json said = Json::List{};
  bool on = true, there = true;
  int asked = 0;
  std::function<void(bool)> answer;
  PhoneTerm::Hooks h;
  h.name = "PC", h.on = [&] { return on; }, h.allowed = [&] { return allowed; }, h.allow = [&](const auto &l) { allowed = l; };
  h.peer = [&](const std::string &id) { return there && (id == "ph" || id == "pc") ? std::make_optional(PhoneTerm::Peer{"Pixel", id == "ph"}) : std::nullopt; };
  h.ask = [&](const std::string &n, std::function<void(bool)> f) { CHECK(n == "Pixel"), asked++, answer = std::move(f); };
  h.send = [&](const std::string &id, const Json &m) { CHECK(id == "ph"), said.push(m); };
  h.changed = [] {}, h.log = [](const std::string &) {};
  h.open = [&](int c, int r, Pty::Hooks k, std::string &) { auto s = std::make_shared<Fake::Seen>(); s->cols = c, s->rows = r, s->h = std::move(k), shells.push_back(s); return std::make_unique<Fake>(s); };
  PhoneTerm t(loop, std::move(h));
  const auto last = [&] { return said.list().back(); };
  const auto ask = [&](const char *kind, const char *id) { return Json{{"t", kind}, {"id", id}, {"cols", 90}, {"rows", 30}}; };

  t.welcome("pc"), t.welcome("ph");
  CHECK(said.list().size() == 1 && last()["t"].is("term.can") && last()["allowed"].is(false)); // a computer isn't told
  CHECK(!t.message(Json{{"t", "term.names"}}, "ph")); // the computers' own
  t.message(ask("term.open", "x"), "pc");
  CHECK(!asked && shells.empty());
  t.message(ask("term.open", "a"), "ph"), t.message(ask("term.open", "b"), "ph");
  CHECK(asked == 1 && shells.empty() && last()["t"].is("term.wait"));
  t.message(Json{{"t", "term.in"}, {"id", "b"}, {"d", js::base64("rm\n")}}, "ph");
  answer(false);
  CHECK(shells.empty() && last()["why"].is("not_allowed") && last()["id"].is("b"));
  t.message(ask("term.open", "a"), "ph");
  answer(true);
  CHECK(shells.size() == 1 && shells[0]->cols == 90 && shells[0]->in.empty() && last()["t"].is("term.opened") && allowed.size() == 1);
  t.message(Json{{"t", "term.in"}, {"id", "a"}, {"d", js::base64("ls\n")}}, "ph");
  CHECK(shells[0]->in == "ls\n");

  // Its own switch: off ends its shells, on asks the person here again.
  t.message(Json{{"t", "term.allow"}, {"on", false}}, "ph");
  CHECK(allowed.empty() && shells[0]->gone && last()["t"].is("term.can") && last()["allowed"].is(false));
  t.message(Json{{"t", "term.allow"}, {"on", true}}, "ph"), t.message(Json{{"t", "term.allow"}, {"on", true}}, "ph");
  CHECK(asked == 3 && allowed.empty());
  answer(false);
  CHECK(last()["t"].is("term.can") && last()["allowed"].is(false));
  t.message(Json{{"t", "term.allow"}, {"on", true}}, "ph"), answer(true);
  CHECK(asked == 4 && allowed.size() == 1 && shells.size() == 1 && last()["t"].is("term.can") && last()["allowed"].is(true));
  shells.clear(), t.message(ask("term.open", "a"), "ph");
  CHECK(shells.size() == 1);

  // It waits for a phone that reads slowly.
  shells[0]->h.out(std::string(PhoneTerm::kAhead, 'x'));
  CHECK(!shells[0]->paused);
  shells[0]->h.out("y");
  CHECK(shells[0]->paused);
  t.message(Json{{"t", "term.ack"}, {"id", "a"}, {"n", int(PhoneTerm::kAhead)}}, "ph");
  CHECK(!shells[0]->paused);

  // Away and back: the same shell, with what it drew meanwhile.
  there = false, t.closed("ph");
  const size_t n = said.list().size();
  shells[0]->h.out("\nwhile away\n");
  CHECK(said.list().size() == n && !shells[0]->gone);
  there = true, t.message(ask("term.open", "a"), "ph");
  CHECK(shells.size() == 1);
  std::string drawn;
  for (size_t i = n; i < said.list().size(); i++) if (said.at(i)["t"].is("term.out")) drawn += js::unbase64(said.at(i)["d"].s());
  CHECK(drawn.size() >= 11 && drawn.size() <= PhoneTerm::kKept * 2 && drawn.substr(drawn.size() - 11) == "while away\n");
  for (const char *id : {"c", "d", "e", "f", "g", "h"}) t.message(ask("term.open", id), "ph");
  CHECK(shells.size() == size_t(PhoneTerm::kMost) && last()["why"].is("many"));

  CHECK(t.view(Json::List{Json{{"id", "ph"}, {"name", "Pixel"}, {"os", "android"}}, Json{{"id", "pc"}, {"os", "win"}}}).list().size() == 1);
  t.set("ph", false); // the page's switch: at once
  for (const auto &s : shells) CHECK(s->gone);
  on = false, t.message(ask("term.open", "a"), "ph");
  CHECK(last()["why"].is("off") && asked == 4);
}

static void shell(Loop &loop) {
  std::string got, why;
  bool ended = false;
  std::unique_ptr<Pty> p;
  Pty::Hooks h;
  h.out = [&](const std::string &b) { got += b; };
  h.end = [&] { ended = true, loop.stop(); };
  p = Pty::open(loop, 101, 33, h, why);
  if (!p) return void(std::printf("no shell here (%s)\n", why.c_str()));
  p->size(97, 31);
#ifdef _WIN32
  p->write("echo (\"sum \" + (40+2)); exit\r");
#else
  p->write("echo sum $((40+2)); stty size; exit\n");
#endif
  loop.after(20000, [&] { loop.stop(); });
  loop.run();
  CHECK(ended);
  CHECK(got.find("sum 42") != std::string::npos);
#ifndef _WIN32
  CHECK(got.find("31 97") != std::string::npos);
#endif
}

int main() {
  {
    CHECK(appkeep::paths("package:/system/app/A/A.apk\r\npackage:/data/app/~~x==/b-1/split_c.apk\npackage:/x;rm.apk\nError\n").size() == 2);
    const Json n = appkeep::names("app com.a.b " + js::base64("Caf\xc3\xa9 app") + " iVBORw0=\nWARNING: linker\napp com.c.d " + js::base64("D") + " -\napp ../x QQ== -\n");
    CHECK(n.map().size() == 2 && n["com.a.b"]["name"].is("Caf\xc3\xa9 app") && n["com.a.b"]["icon"].is("data:image/png;base64,iVBORw0=") && n["com.c.d"]["icon"].is(""));
    CHECK(appkeep::folderFor("My/../Phone").find('/') == std::string::npos);
  }
  Loop loop;
  rules(loop);
  shell(loop);
  std::printf("phoneterm: ok\n");
}
