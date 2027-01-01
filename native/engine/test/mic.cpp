// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// mic.cpp for mic.js.
#include "../mic.h"
#include "world.h"

using namespace td;

int main() {
  std::unique_ptr<World> w;
  std::unique_ptr<Mic> mic;
  std::unique_ptr<MicRoute> route;
  std::vector<std::function<void()>> soon;
  std::vector<std::string> up;
  std::string selected;
  Json cfg;
  const auto there = [&](const std::string &id) { return std::find(up.begin(), up.end(), id) != up.end(); };
  const auto with = [&] { return route ? route->target() : up.empty() ? "" : up[0]; };
  return questions([&](const std::string &op, const Json &q) {
    if (op == "new") {
      mic.reset(), route.reset(), up.clear(), selected.clear(), soon.clear();
      w = std::make_unique<World>(), cfg = q.at(1);
      Mic::Hooks h;
      h.cfg = [&] { return cfg; };
      h.connected = [&, with] { return !with().empty(); };
      h.send = [&, with](const Json &m) { route ? void(route->send(m)) : w->say({"send", "a", m}); };
      h.ice = [&, with] { return with().empty() ? Json() : Json{{"to", with()}}; };
      h.change = [] {};
      h.open = [&] { w->say({"open"}); };
      h.close = [&] { w->say({"close"}); };
      h.toWin = [&](const Json &m) { w->say({"win", m}); };
      h.pactl = [&](const std::vector<std::string> &a, Mic::Done fn) {
        if (!fn) return;
        Json l = Json::List{};
        for (const auto &s : a) l.push(s);
        w->ask("pactl", l, [fn](const std::string &why, const Json &v) { fn(why.empty(), v.s().substr(0, v.s().find_last_not_of("\n") + 1)); });
      };
      h.soon = [&](std::function<void()> f) { soon.push_back(std::move(f)); };
      if (q.at(2).yes()) {
        h.current = with, h.sticky = [&](const std::string &id) { route->sticky(id); };
        MicRoute::Hooks r;
        r.connected = there;
        r.phone = [](const std::string &id) { return id == "p"; };
        r.selected = [&] { return selected; };
        r.send = [&](const std::string &id, const Json &m) { w->say({"send", id, m}); };
        r.welcome = [&] { mic->welcome(); };
        r.closed = [&] { mic->closed(); };
        r.leave = [&] { mic->leave(); };
        r.message = [&](const Json &m) { mic->message(m); };
        route = std::make_unique<MicRoute>(r);
      }
      mic = std::make_unique<Mic>(h, q.at(3).is("linux") ? Mic::Linux : Mic::Windows);
      mic->apply(true);
    } else if (op == "up") {
      const std::string id = q.at(1).s();
      up.push_back(id);
      if (!route) mic->welcome();
      else if (selected.empty()) selected = id;
      if (route) route->refresh();
    } else if (op == "down") {
      const std::string id = q.at(1).s();
      up.erase(std::find(up.begin(), up.end(), id));
      if (!route) mic->closed();
      else {
        route->down(id);
        if (selected == id) {
          selected.clear();
          for (const char *x : {"p", "c", "b", "a"}) if (there(x)) selected = x; // the first of the hub's list
        }
        route->refresh();
      }
    } else if (op == "select") selected = q.at(1).s(), route->refresh();
    else if (op == "input") route->inputPeer(q.at(1).s(), q.at(2).yes());
    else if (op == "msg") route ? route->heard(q.at(1).s(), q.at(2)) : mic->message(q.at(2));
    else if (op == "cfg") {
      for (const auto &[k, v] : q.at(1).map()) cfg.set(k, v);
      mic->apply();
    } else if (op == "ready") mic->ready();
    else if (op == "state") mic->fromWin(Json{{"state", q.at(1)}});
    else if (op == "out") mic->fromWin(q.at(1));
    else if (op == "answer") w->answer(q);
    else if (op == "end") mic->shutdown();
    while (!soon.empty()) for (const auto &f : std::exchange(soon, {})) f();
    return Json{{"log", std::exchange(w->log, Json(Json::List{}))}, {"v", mic->view()}, {"to", route ? route->target() : ""}};
  });
}
