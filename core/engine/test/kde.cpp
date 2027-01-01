// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// kdemoves.cpp with two devices' appwindows.cpp behind kde.js's words. `real` <folder>: its bridge as a program.
#include "../js.h"
#include "../kdemoves.h"
#include "world.h"
using namespace td;
using namespace td::apps;

namespace {
const char *const kIds[] = {"a", "b"};

struct State : World {
  Json settings, on, kvm, crossing;
  int sessions = 0, bridges = 0;
  struct Bridge : KdeMoves::Bridge {
    State *w;
    int id;
    KdeMoves::Line said, closed;
    void say(const std::string &line) override {
      Json m;
      Json::parse(line, m);
      w->World::say({"bridge", id, m});
    }
    void end() override { w->World::say({"bridge end", id}); }
    void kill() override { w->World::say({"bridge kill", id}); }
  };
  std::map<int, std::weak_ptr<Bridge>> bridge;
  std::unique_ptr<KdeMoves> kde; // outlives the devices'
  std::map<std::string, std::unique_ptr<AppWindows>> pcs;
};

#ifdef __linux__
int real(const std::string &folder) { // a stand-in for bridge.py says what it hears
  Loop loop;
  std::string log;
  std::shared_ptr<KdeMoves::Bridge> b, none;
  int left = 5;
  const auto done = [&] { if (!--left) loop.stop(); };
  b = kde::bridge(loop, folder, [&](const std::string &l) {
    log += l + "|";
    if (l == "\"go\"") b->say("{\"n\":1}"), b->say("{\"n\":2}"), b->end();
  }, [&](const std::string &why) { log += "closed:" + why + "|", b.reset(), done(); });
  none = kde::bridge(loop, folder + "/deaf", [&](const std::string &l) { log += l; }, [&](const std::string &why) { if (why.find("bridge.py") == std::string::npos) log += "no reason: " + why; none.reset(), done(); });
  std::string checked, info, bad;
  kde::check(loop, folder + "/kde-capture", [&](const std::string &why, const std::string &out) { checked = why + "/" + out, done(); });
  kde::component(loop, folder, "check", [&](const std::string &why, const Json &i) { info = why + "/" + i.text(), done(); });
  kde::component(loop, folder, "bad", [&](const std::string &why, const Json &) { bad = why, done(); });
  loop.after(20000, [&] { log += "too late", loop.stop(); });
  loop.run();
  std::cout << log << "\n" << checked << info << "\n" << bad;
  return 0;
}
#endif
} // namespace

int main(int argc, char **argv) {
#ifdef __linux__
  if (argc > 2 && std::string(argv[1]) == "real") return real(argv[2]);
#endif
  std::cout << (argc > 1 ? argv[1] : "");
  std::unique_ptr<State> w;
  return questions([&](const std::string &op, const Json &q) -> Json {
    const Json &a = q.at(1), &b = q.at(2);
    if (op == "eligible") return KdeMoves::eligible(a.s(), b.s());
    if (op == "target") {
      const Target t = target({"x", b.kind() == Json::Number ? std::optional(b.num()) : std::nullopt, a}, q.at(3).s(), q.at(4));
      const Size s = fit(q.at(4)["width"].num(), q.at(4)["height"].num(), t);
      return Json::List{t.width, t.height, t.scale, s.width, s.height};
    }
    if (op == "new") {
      if (w) w->pcs.clear();
      w.reset(), w = std::make_unique<State>();
      State *x = w.get();
      x->settings = a["settings"], x->on = a["on"], x->kvm = a["kvm"], x->crossing = a["crossing"];
      KdeMoves::Hooks h;
      h.settings = [x] { return x->settings; };
      h.kvm = [x] { return KdeMoves::Kvm{x->kvm["mode"].s(), x->kvm["partner"].s(), x->kvm["locked"].yes(), x->kvm["keyboard"].yes(), x->kvm["keyboardOnly"].yes()}; };
      h.cross = [x](const std::string &, double offset, std::function<void(std::optional<Crossing>)> done) {
        const Json &c = x->crossing;
        if (!x->kvm["mode"].is("home") || x->kvm["locked"].yes() || !(offset >= 0 && offset <= 1) || c.kind() != Json::Object) return done({});
        done(Crossing{c["to"].s(), c["offset"].num(), c["displays"]});
      };
      h.go = [x](const std::string &side, double offset, std::function<void(bool)> done) {
        const bool ok = !x->on["stuck"].yes();
        if (ok) x->say({"go", side, offset});
        done(ok);
      };
      h.helper = [x] { return x->on["helper"].yes(); };
      h.apps = [x](const std::string &id) { const auto p = x->pcs.find(id); return p == x->pcs.end() ? nullptr : p->second.get(); };
      h.ours = [](double pid) { return pid == 77; };
      h.returnFocused = [x](const std::string &id) { return x->say({"return focused", id}), x->on["focused"].yes(); };
      h.bridge = [x](KdeMoves::Line said, KdeMoves::Line closed) -> std::shared_ptr<KdeMoves::Bridge> {
        const auto p = std::make_shared<State::Bridge>();
        p->w = x, p->id = ++x->bridges, p->said = std::move(said), p->closed = std::move(closed);
        x->bridge[p->id] = p;
        x->say({"bridge start", p->id});
        return p;
      };
      h.check = [x](const std::string &binary, std::function<void(const std::string &, const std::string &)> done) {
        x->ask("check", binary, [done](const std::string &why, const Json &out) { done(why, out.s()); });
      };
      if (a["component"].yes()) h.component = [x](const std::string &action, std::function<void(const std::string &, const Json &)> done) { x->ask("component", action, done); };
      h.changed = [x] { x->say({"changed"}); };
      x->kde = std::make_unique<KdeMoves>(x->clock, "kde-capture", h);
      for (const std::string id : kIds) {
        AppWindows::Hooks p;
        const auto say = [x, id](const char *what, Json m) { x->say({what, id, std::move(m)}); };
        p.request = [](const char *, Json, Done d) { d("", Json{{"windows", Json(Json::List{})}}); };
        p.helper = [say](const char *cmd, Json args) { args.set("cmd", cmd), say("helper", args); };
        p.send = [say](const Json &m) { say("send", m); };
        p.start = [x, say](const Json &o) { return say("start", o), ++x->sessions; };
        p.stop = [say](int n) { say("stop", n); };
        p.inset = [](int, const Json &) {};
        p.geometry = [say](int n, const Json &i) { say("geometry", Json::List{n, i}); };
        p.changed = [x] { x->say({"changed"}); };
        p.cursor = [] { return std::pair(0.0, 0.0); };
        p.connected = [x, id] { return x->on["up"][id].yes(); }, p.bluetooth = [x, id] { return x->on["ble"][id].yes(); };
        p.allowed = [x] { return x->on["allowed"].yes(); }, p.inputAllowed = [] { return true; };
        p.settings = [x] { return x->settings; };
        p.list = [](Done d) { d("", Json::List{}); };
        p.fps = [] { return 60; }, p.release = [x, id] { x->say({"release", id}); };
        p.kde = x->kde.get(), p.device = [id] { return id; };
        x->pcs[id] = std::make_unique<AppWindows>(x->clock, AppWindows::Linux, true, p);
      }
      x->log = Json::List{};
      return Json(Json::List{});
    }
    State *const x = w.get();
    KdeMoves &k = *x->kde;
    const auto pc = [&](const Json &id) -> AppWindows & { return *x->pcs.at(id.s()); };
    if (op == "set") for (const auto &[key, v] : b.map()) (a.is("on") ? x->on : x->kvm).set(key, v);
    else if (op == "crossing") x->crossing = a;
    else if (op == "settings") x->settings = a;
    else if (op == "apply") for (const char *id : kIds) x->pcs.at(id)->apply();
    else if (op == "said" || op == "closed") {
      if (const auto p = x->bridge[a.i()].lock()) (op == "said" ? p->said : p->closed)(op == "said" && b.kind() != Json::String ? b.text() : b.s());
    } else if (op == "msg") pc(a).message(b);
    else if (op == "up") pc(a).welcome();
    else if (op == "down") pc(a).closed();
    else if (op == "state") pc(a).state(b.i(), q.at(3).s(), q.at(4).s());
    else if (op == "act") k.act(a.s());
    else if (op == "mode") k.modeChanged();
    else if (op == "suspend") k.suspend(a.yes());
    else if (op == "quit") k.quit();
    else if (op == "answer") x->answer(q);
    else if (op == "tick") x->clock.forward(a.i());
    else if (op == "view") x->say({"view", k.view(), k.ready(), k.error(), pc("a").view(), pc("b").view()});
    return std::exchange(x->log, Json(Json::List{}));
  });
}
