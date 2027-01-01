// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// appwindows.cpp behind appwindows.js's words.
#include "../appwindows.h"
#include "../js.h"
#include "world.h"
using namespace td;
using namespace td::apps;

namespace {
struct State : World {
  Json on, list, settings, displays; // connected, ble, allowed, input, noArea, cursor…
  int sessions = 0;
  std::unique_ptr<AppWindows> pc;
  std::unique_ptr<MacApps> mac;
};
const Json kNothing(std::initializer_list<std::pair<std::string, Json>>{});
} // namespace

int main() {
  std::unique_ptr<State> w;
  return questions([&](const std::string &op, const Json &q) -> Json {
    if (op == "start") return startApps(q.at(1), [&](const std::string &id) { return q.at(2)[id.c_str()].s(); });
    if (op == "hidden") {
      Json o = Json::List{};
      for (const std::string &x : hiddenIds(q.at(1))) o.push(x);
      return o;
    }
    if (op == "mesh") { // [[what, id, …], …], from the first selected
      std::string selected = "a";
      Json o = Json::List{};
      MeshMoves m({[&] { return selected; }, [&](const std::string &id) { return id != "x" && (selected = id, true); }});
      for (const Json &x : q.at(1).list()) {
        if (x.at(0).is("policy")) m.policy(x.at(1).s(), x.at(2));
        else if (x.at(0).is("closed")) m.closed(x.at(1).s());
        else if (x.at(0).is("select")) selected = x.at(1).s();
        else {
          Json said;
          const bool ok = m.ready(x.at(1).s(), [&](bool v) { said = v; });
          o.push(Json::List{ok, said, selected, m.accepts(x.at(1).s())});
        }
      }
      return o;
    }
    if (op == "new") {
      if (w) for (auto &[k, f] : std::map(w->asked)) f("", Json());
      w.reset(), w = std::make_unique<State>();
      State *x = w.get();
      const Json &v = q.at(2);
      x->settings = v["settings"], x->on = v["on"], x->displays = v["displays"], x->list = v["list"];
      const auto on = [x](const char *k) { return [x, k] { return x->on[k].yes(); }; };
      const auto request = [x](const char *cmd, Json args, Done d) { x->ask(cmd, std::move(args), std::move(d)); };
      const auto helper = [x](const char *cmd, Json args) { x->say({"helper", cmd, std::move(args)}); };
      const auto send = [x](const Json &m) { x->say({"send", m}); };
      const auto start = [x](const Json &o) { return x->say({"start", ++x->sessions, o}), x->sessions; };
      const auto stop = [x](int n) { x->say({"stop", n}); };
      const auto changed = [x] { x->say({"changed"}); };
      const auto cursor = [x] { return std::pair(x->on["cx"].num(), x->on["cy"].num()); };
      if (q.at(1).is("mac")) {
        MacApps::Hooks h;
        h.request = request, h.helper = helper, h.send = send, h.start = start, h.stop = stop, h.changed = changed, h.cursor = cursor;
        h.connected = on("connected"), h.bluetooth = on("ble"), h.allowed = on("allowed"), h.swap = on("swap");
        h.settings = [x] { return x->settings; }, h.displays = [x] { return x->displays; }, h.virtualBounds = [x] { return x->on["virtual"]; };
        h.hold = [x](bool want, std::function<void()> f) { x->ask("hold", want, [f](const std::string &, const Json &) { f(); }); };
        h.fps = [x] { return x->on["hz"].num(); };
        x->mac = std::make_unique<MacApps>(x->clock, h);
      } else {
        const bool win = q.at(1).is("win");
        AppWindows::Hooks h;
        h.request = request, h.helper = helper, h.send = send, h.start = start, h.stop = stop, h.changed = changed, h.cursor = cursor;
        h.connected = on("connected"), h.bluetooth = on("ble"), h.allowed = on("allowed"), h.inputAllowed = on("input");
        h.settings = [x] { return x->settings; };
        h.list = [x, win](Done d) {
          if (x->list.kind() == Json::String) return d(x->list.s(), Json());
          d("", win ? startApps(x->list, [](const std::string &id) { return id.rfind("{6D8", 0) == 0 ? "C:\\Program Files" : ""; }) : x->list);
        };
        h.icon = [](const Json &a, std::function<void(const std::string &)> f) { f("icon:" + a["id"].s()); };
        h.launch = [x](const Json &a, Done d) { x->say({"launch", a["id"]}), x->on["fails"].yes() ? d("No such program", Json()) : d("", x->on["started"]); };
        h.process = [x](Id pid) { const Json &p = x->on["proc"][js::str(Json(pid)).c_str()]; return std::pair<Id, std::string>(p.at(0).num(), p.at(1).s()); };
        h.area = [](const Json &w) { return Json{{"maxW", 3000 + w["x"].num()}, {"maxH", 2000 + w["y"].num()}}; };
        h.fps = [] { return 60; };
        h.inset = [x](int n, const Json &i) { x->say({"inset", n, i}); };
        h.input = [x](const Json &m, std::function<void(double, double)> move, std::function<void()> raise, bool force) {
          x->say({"input", m["t"], bool(raise), force}), move(0.5, 0.25);
          if (raise && m["t"].is("in.md")) raise();
        };
        h.release = [x] { x->say({"release"}); };
        x->pc = std::make_unique<AppWindows>(x->clock, win ? AppWindows::Windows : AppWindows::Linux, v["wayland"].yes(), h);
      }
      return Json(Json::List{});
    }
    AppWindows *pc = w->pc.get();
    MacApps *mac = w->mac.get();
    const Json &a = q.at(1), &b = q.at(2);
    const auto told = [x = w.get()](const char *what) { return [x, what](bool ok) { x->say({what, ok}); }; };
    if (op == "on") for (const auto &[k, v] : a.map()) w->on.set(k, v);
    else if (op == "settings") w->settings = a;
    else if (op == "list") w->list = a;
    else if (op == "displays") w->displays = a;
    else if (op == "welcome") pc ? pc->welcome() : mac->client();
    else if (op == "closed") pc ? pc->closed() : mac->closed();
    else if (op == "msg") { if (!(pc ? pc->message(a) : mac->message(a))) w->say({"not ours"}); }
    else if (op == "shown") pc->shown();
    else if (op == "ready") pc ? pc->helperReady() : mac->helperReady();
    else if (op == "ended") pc ? pc->state(a.i(), b.s()) : mac->state(a.i(), b.s());
    else if (op == "apply") pc ? pc->apply() : mac->apply();
    else if (op == "own") {
      const auto f = [x = w.get()](const Json &l) { x->say({"own", l}); };
      pc ? pc->own([f](const std::string &why, const Json &l) { f(why.empty() ? l : Json(why)); }) : mac->own(f);
    } else if (op == "out") {
      if (mac) mac->moveOut(a.num(), b.num(), told("out"));
      else pc->moveOut(a.num(), b.kind() == Json::Array ? std::optional(std::pair(b.at(0).num(), b.at(1).num())) : std::nullopt, told("out"));
    } else if (op == "back") {
      const auto id = a.kind() == Json::Number ? std::optional<Id>(a.num()) : std::nullopt;
      pc ? pc->bringBack(id, b.yes()) : mac->bringBack(id, b.yes());
    } else if (op == "adopt") pc ? told("adopt")(pc->adopt(a.s())) : mac->adopt(a.s(), told("adopt"));
    else if (op == "unadopt") pc ? pc->unadopt(a.s()) : mac->unadopt(a.s());
    else if (op == "view") w->say({"view", pc ? pc->view() : mac->view()});
    else if (op == "over") pc ? pc->shutdown() : mac->shutdown();
    else if (op == "answer") w->answer(q);
    if (op == "tick") w->clock.forward(a.i());
    return std::exchange(w->log, Json(Json::List{}));
  });
}
