// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// obs.cpp and https.cpp for obs.js and deckagents.js: words on stdin, a line of stdout for each answer.
#include "../https.h"
#include "../obs.h"
#include <iostream>
using namespace td;

int main(int argc, char **argv) {
  Loop loop;
  Obs::Config c;
  auto obs = std::make_unique<Obs>(loop, [&] { return c; }, argc > 1 ? atoi(argv[1]) : 4000, argc > 2 ? atoi(argv[2]) : 30000);
  const auto say = [](Json j) { std::cout << j.text() << std::endl; };
  std::thread in([&] {
    for (std::string l; std::getline(std::cin, l);) loop.post([&, l] {
      Json q;
      if (!Json::parse(l, q)) return loop.stop();
      const std::string &op = q.at(0).s();
      const Json n = q.at(1);
      const Obs::Reply told = [&, n](const std::string &why, const Json &v) { say(Json::List{n, why, v}); };
      if (op == "config") c.port = q.at(2).i(), c.pass = q.at(3).s(), told("", Json());
      else if (op == "run") obs->run(q.at(2).s(), q.at(3).s(), told);
      else if (op == "state") obs->state(told);
      else if (op == "close") obs->close(), told("", Json());
      else if (op == "roots") https::roots = q.at(2).s(), told("", Json());
      else if (op == "get") {
        https::Headers h;
        for (const auto &[k, v] : q.at(3).map()) h.emplace_back(k, v.s());
        https::get(loop, q.at(2).s(), h, q.at(4).i(), 1 << 20, [told](const https::Answer &a) { told(a.why, Json{{"status", a.status}, {"body", a.body}}); });
      }
    });
    loop.post([&] { loop.stop(); });
  });
  loop.run();
  in.join();
}
