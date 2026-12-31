// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// sender.cpp, role.h and screencodec.h behind sender.js's words: a script on stdin, what they say on stdout.
#include "../role.h"
#include "../screencodec.h"
#include "../sender.h"
#include <iostream>
#include <memory>

using namespace td;

int main() {
  std::unique_ptr<Sender> s;
  RoleSwap swap;
  Json e;
  const auto say = [](Json::List m) { std::cout << Json(std::move(m)).text() << "\n"; };
  static const char sockets[3] = {};
  const auto socket = [&](const Json &v) -> const void * { return v.kind() == Json::Number && v.num() > 0 ? &sockets[v.i() % 3] : nullptr; };
  Sender::Hooks h;
  h.connected = [&] { return e["connected"].yes(); };
  h.send = [&](const Json &m) { say({"send", m}); };
  h.peerOs = [&] { return e["os"].s(); };
  h.toWin = [&](const Json &m) { say({"win", m}); };
  h.state = [&](int n, const std::string &status, const std::string &error) { say({"state", n, status, error}); };
  h.stats = [&](int n, const Json &m) { say({"stats", n, m}); };
  h.screenSocket = [&] { return socket(e["socket"]); };
  h.codec = [&] { return e["codec"].s(); };
  h.ice = [&] { return e["ice"]; };
  for (std::string l; std::getline(std::cin, l);) {
    Json o;
    if (!Json::parse(l, o)) return 1;
    const std::string &op = o["op"].s();
    std::cout << l << "\n";
    if (op == "new") s = std::make_unique<Sender>(h), e = Json(), swap = {}, swap.name = "N";
    else if (op == "set") for (const auto &x : o["v"].map()) e.set(x.first, x.second);
    else if (op == "start") say({"session", s->start(o["o"])});
    else if (op == "stop") s->stop(o["session"].i(), o["tell"].yes());
    else if (op == "inset") s->inset(o["session"].i(), o["inset"]);
    else if (op == "geometry") s->windowGeometry(o["session"].i(), o["info"]);
    else if (op == "message") s->message(o["m"], socket(o["ws"]));
    else if (op == "closed") s->closed();
    else if (op == "out") s->fromWin(o["m"]);
    else if (op == "swap") for (const Json &m : swap(o["m"])) say({"swapped", m});
    else if (op == "sizes") {
      Json all = Json::List{};
      for (const auto &x : screencodec::detailSizes(o["w"].num(), o["h"].num(), o["width"].i(), o["height"].i())) all.push(Json{{"width", x.width}, {"height", x.height}});
      say({"sizes", all});
    } else return 2;
  }
  return 0;
}
