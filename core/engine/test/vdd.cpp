// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// vdd_linux.cpp behind vdd.js's words.   real <folder>: its hooks with real programs and files.   here <folder>: this very
// desktop's virtual monitor on, resized, off (vdd-sway.sh)
#include "../vdd_linux.h"
#include "../js.h"
#include "world.h"
using namespace td;

namespace {
Json of(const std::optional<Vdd::Monitor> &m) { return m ? Json{{"name", m->name}, {"x", m->x}, {"y", m->y}, {"width", m->w}, {"height", m->h}} : Json(); }

struct State : World {
  std::vector<std::pair<std::string, std::string>> files; // in the order they came
  std::string *file(const std::string &p) { for (auto &f : files) if (f.first == p) return &f.second; return nullptr; }
  void put(const std::string &p, const std::string &t) { if (auto *f = file(p)) *f = t; else files.emplace_back(p, t); }
  int processes = 0;
  struct Process : Vdd::Process {
    State *w;
    int id;
    std::function<void(const std::string &)> line;
    std::function<void()> gone;
    void end() override { w->World::say({"end", id}); }
    void kill() override { w->World::say({"kill", id}); }
  };
  std::map<int, std::shared_ptr<Process>> process;
  std::unique_ptr<Vdd> vdd;
};

int real(const std::string &dir) {
  Loop loop;
  const auto h = Vdd::real(loop);
  std::string log;
  std::shared_ptr<Vdd::Process> p;
  int left = 4;
  const auto done = [&] { if (!--left) loop.stop(); };
  h.write(dir + "/a", "text");
  log += h.read(dir + "/a").value_or("?") + (h.there(dir + "/a") ? " there" : "") + " " + std::to_string(h.names(dir).size());
  h.remove(dir + "/a");
  log += std::string(h.there(dir + "/a") ? " there" : " gone") + (h.read(dir + "/a") ? " read" : "") + (h.read("/sys/kernel/mm/transparent_hugepage/enabled") || !h.there("/sys/kernel/mm/transparent_hugepage/enabled") ? " sys|" : "|");
  std::string a, b, c;
  h.run({"sh", "-c", "echo out; echo err >&2; exit 126"}, 5000, [&](const Vdd::Answer &r) { a = r.out + r.err + std::to_string(r.code) + (r.ok ? "ok" : ""), done(); });
  h.run({"/none/such"}, 5000, [&](const Vdd::Answer &r) { b = r.ok || r.err.empty() ? "bad" : "no program", done(); });
  h.run({"sleep", "9"}, 100, [&](const Vdd::Answer &r) { c = r.ok ? "bad" : "too long", done(); });
  p = h.start({"sh", "-c", "echo '{\"monitor\":1}'; cat >/dev/null; echo over"}, [&](const std::string &l) { log += l + "|"; if (l != "over") p->end(); }, [&] { log += "gone|", done(); });
  loop.after(20000, [&] { log += "too late", loop.stop(); });
  loop.run();
  std::cout << log << a << b << c;
  return 0;
}

int here(const std::string &dir) {
  Loop loop;
  auto h = Vdd::real(loop);
  h.ask = [](const std::string &, const std::string &, std::function<void(bool)> done) { done(false); };
  h.change = [] {};
  h.log = [](const std::string &s) { std::cerr << s << "\n"; };
  Vdd v(loop, Vdd::here(dir, false), h);
  const auto say = [&](const char *what, const std::optional<Vdd::Monitor> &m) { std::cout << what << " " << of(m).text() << " " << v.view()["message"].s() << std::endl; };
  v.check([&] {
    std::cout << v.view()["kind"].s() << (v.view()["installed"].yes() ? " can" : " can't: " + v.view()["message"].s()) << std::endl;
    v.addMode(1600, 900);
    v.setOn(true, [&](bool, std::optional<Vdd::Monitor> m) {
      say("on", m);
      v.setMode(1280, 720, [&](std::optional<Vdd::Monitor> m) {
        say("resized", m);
        v.setOn(false, [&](bool, std::optional<Vdd::Monitor>) { v.find([&](std::optional<Vdd::Monitor> m) { say("off", m), loop.stop(); }); });
      });
    });
  });
  loop.after(20000, [&] { std::cout << "too late" << std::endl, loop.stop(); });
  loop.run();
  return 0;
}
} // namespace

int main(int argc, char **argv) {
  if (argc > 2) return (argv[1] == std::string("here") ? here : real)(argv[2]);
  std::unique_ptr<State> w;
  return questions([&](const std::string &op, const Json &q) -> Json {
    const Json &a = q.at(1), &b = q.at(2);
    if (op == "new") {
      w.reset(), w = std::make_unique<State>();
      State *x = w.get();
      Vdd::Here h;
      h.wayland = a["wayland"].yes(), h.packaged = a["packaged"].yes(), h.swaySock = a["sway"].s(), h.helper = "/h/connector", h.policy = "/p/policy", h.data = "/data", h.home = "/home/me";
      Vdd::Hooks o;
      o.run = [x](const std::vector<std::string> &c, int ms, std::function<void(const Vdd::Answer &)> done) {
        Json l = Json::List{};
        for (const auto &s : c) l.push(s);
        x->ask("run", Json(Json::List{l, ms}), [done](const std::string &, const Json &v) { done({v["ok"].yes(), v["out"].s(), v["err"].s(), v["code"].i()}); });
      };
      o.start = [x](const std::vector<std::string> &c, auto line, auto gone) {
        const auto p = std::make_shared<State::Process>();
        p->w = x, p->id = ++x->processes, p->line = line, p->gone = gone;
        x->process[p->id] = p;
        x->say({"start", p->id, c.at(2) == Vdd::scripts().at("VIRTUAL"), c.at(3), c.at(4)});
        return p;
      };
      o.ask = [x](const std::string &m, const std::string &d, std::function<void(bool)> done) { x->ask("dialog", Json(Json::List{m, d}), [done](const std::string &, const Json &v) { done(v.yes()); }); };
      o.change = [x] { if (x->vdd) x->say({"changed", x->vdd->view()}); };
      o.read = [x](const std::string &p) -> std::optional<std::string> { if (const auto *f = x->file(p)) return *f; return {}; };
      o.there = [x](const std::string &p) { return x->file(p) != nullptr; };
      o.names = [x](const std::string &p) {
        std::vector<std::string> l;
        for (const auto &[k, v] : x->files) {
          if (k.compare(0, p.size() + 1, p + "/")) continue;
          const std::string n = k.substr(p.size() + 1, k.find('/', p.size() + 1) - p.size() - 1);
          if (std::find(l.begin(), l.end(), n) == l.end()) l.push_back(n);
        }
        return l;
      };
      o.write = [x](const std::string &p, const std::string &t) { x->say({"write", p, t}), x->put(p, t); };
      o.remove = [x](const std::string &p) { for (auto f = x->files.begin(); f != x->files.end(); ++f) if (f->first == p) return x->say({"remove", p}), void(x->files.erase(f)); };
      x->vdd = std::make_unique<Vdd>(x->clock, h, o);
    } else if (op == "files") for (const auto &[k, v] : a.map()) w->put(k, v.s());
    else if (op == "check") w->vdd->check([&] { w->say({"checked"}); });
    else if (op == "install") w->vdd->install([&] { w->say({"installed"}); });
    else if (op == "remove") w->vdd->remove([&] { w->say({"removed"}); });
    else if (op == "on") w->vdd->setOn(a.yes(), [&, a](bool ok, std::optional<Vdd::Monitor> m) { w->say({"turned", a, ok && !a.yes() ? Json(true) : ok ? of(m) : Json(false)}); });
    else if (op == "size") w->say({"again", w->vdd->addMode(a.i(), b.i())});
    else if (op == "mode") w->vdd->setMode(a.i(), b.i(), [&](std::optional<Vdd::Monitor> m) { w->say({"mode", of(m)}); });
    else if (op == "find") w->vdd->find([&](std::optional<Vdd::Monitor> m) { w->say({"found", of(m)}); });
    else if (op == "said") { if (const auto p = w->process[a.i()]) p->line(b.s()); }
    else if (op == "gone") { if (const auto p = std::exchange(w->process[a.i()], nullptr)) p->gone(); }
    else if (op == "answer") w->answer(q);
    else if (op == "tick") w->clock.forward(a.i());
    return std::exchange(w->log, Json(Json::List{}));
  });
}
