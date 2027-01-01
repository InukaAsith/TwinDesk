// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/wifiwin.cpp for wifiwin.js: a line of what happens in, what it did out.
#include "../wifiwin.h"
#include "time.h"
#include <iostream>

using namespace td;

int main() {
  Loop loop;
  Time clock;
  Json::List heard;
  Json addresses;
  std::multimap<std::string, std::function<void(const Json &)>> asked; // by what's asked: two in one moment may come either way round
  std::unique_ptr<WifiWin> w;
  const auto say = [&](Json::List l) { heard.push_back(std::move(l)); };
  lines(loop, [&](const std::string &line) {
    Json m;
    Json::parse(line, m);
    const std::string op = m["op"].s(), ssid = m["ssid"].s(), pass = m["pass"].s();
    const auto done = [&, op, ssid](const std::string &e) { say({op, ssid, e}); };
    if (op == "start") {
      w.reset(), clock.l.clear(), clock.t = 1700000000000, asked.clear(), heard.clear(), addresses = m["addresses"];
      WifiWin::Hooks h;
      h.netsh = [&](const std::vector<std::string> &args, std::function<void(bool, const std::string &)> fn) {
        Json l = Json::List{};
        for (const std::string &a : args) l.push(a);
        say({"netsh", l}), asked.emplace("netsh" + l.text(), [fn, kind = args[0]](const Json &a) { const Json &r = a[kind == "show" ? "show" : "netsh"]; fn(r["ok"].yes(), r["out"].s()); });
      };
      h.helper = [&](const char *cmd, Json args, int ms, Helper::Reply fn) {
        say({cmd, args, ms}), asked.emplace(cmd, [fn, k = std::string(cmd)](const Json &a) { a[k]["error"] ? fn(a[k]["error"].s(), Json()) : fn("", a[k]); });
      };
      h.addresses = [&] {
        std::vector<WifiWin::Address> l;
        for (const Json &a : addresses.list()) l.push_back({a.at(0).s(), a.at(1).s()});
        return l;
      };
      h.location = [&] { say({"location"}); };
      w = std::make_unique<WifiWin>(clock, h);
    } else if (op == "answer") {
      if (!asked.empty()) {
        const auto at = std::next(asked.begin(), m["k"].i() % int(asked.size()));
        const auto fn = std::move(at->second);
        asked.erase(at), fn(m["with"]);
      }
    } else if (op == "forward") clock.forward(m["ms"].i());
    else if (op == "addresses") addresses = m["l"];
    else if (op == "host") w->host(ssid, pass, done);
    else if (op == "join") w->join(ssid, pass, done);
    else if (op == "unhost") w->unhost();
    else if (op == "leave") w->leave();
    else if (op == "refresh") w->refresh([&](bool changed) { say({"changed", changed}); });
    std::cout << Json(Json::List{heard, w->can(), w->canHost(), w->refusedLocation()}).text() << std::endl;
    heard.clear();
  });
}
