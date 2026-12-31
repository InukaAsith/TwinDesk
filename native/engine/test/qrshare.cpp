// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// qrshare.h by a script (qrshare.js): a line in, what it said out.
#include "../qrshare.h"
#include <iostream>
#include <thread>

using namespace td;

int main(int argc, char **argv) {
  Loop loop;
  std::string dir = argc > 1 ? argv[1] : "";
  const auto out = [](const Json &m) { std::cout << m.text() << "\n" << std::flush; };
  QrShare::Hooks h;
  h.saveDir = [&] { return dir; };
  h.change = [&] { out(Json{{"change", true}}); };
  h.received = [&](const std::string &p) { out(Json{{"received", p}}); };
  auto q = std::make_unique<QrShare>(loop, 0, h);
  std::thread([&] {
    for (std::string line; std::getline(std::cin, line);) loop.post([&, line] {
      Json m;
      Json::parse(line, m);
      if (m["op"].is("start")) out(Json{{"view", q->start(m)}});
      else if (m["op"].is("stop")) q->stop(), out(Json{{"view", q->view()}});
      else if (m["op"].is("view")) out(Json{{"view", q->view()}});
      else if (m["op"].is("names")) {
        Json l = Json::List{};
        for (const Json &x : m["list"].list()) l.push(QrShare::safeName(x.s()));
        out(Json{{"view", l}});
      } else if (m["op"].is("human")) {
        Json l = Json::List{};
        for (const Json &x : m["list"].list()) l.push(QrShare::human(uint64_t(x.num())));
        out(Json{{"view", l}});
      }
    });
    loop.stop();
  }).detach();
  loop.run();
  q = nullptr;
}
