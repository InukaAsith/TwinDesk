// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/wifi.cpp for wifi.js: what's asked of it in, what it says out.
#include "../wifi.h"
#include "time.h"
#include <atomic>
#include <iostream>

using namespace td;

int main(int argc, char **argv) {
  Loop loop;
  std::atomic<bool> keep{argc > 1 && std::string(argv[1]) == "keep"};
  const auto say = [](Json::List l) { std::cout << Json(std::move(l)).text() << std::endl; };
  Wifi::Options o;
  o.tool = Wifi::defaultTool(), o.toolSource = getenv("TWINDESK_WIFIAP_SRC"), o.hurry = 50;
  o.keepWifi = [&] { return keep.load(); }, o.onChange = [&] { say({"change"}); }, o.log = [&](const std::string &s) { say({"log", s}); };
  Wifi w(loop, o);
  lines(loop, [&](const std::string &line) {
    Json m;
    Json::parse(line, m);
    const std::string op = m.at(0).s(), a = m.at(1).s(), b = m.at(2).s();
    const auto told = [&, op](const std::string &error) { say({op, error, Json()}); };
    const auto ok = [&, op](bool v) { say({op, "", v}); };
    if (op == "view") say({"view", w.can(), w.canHost("mac"), w.canHost("android"), w.band5(), w.side()});
    else if (op == "keep") keep = m.at(1).yes();
    else if (op == "ble") w.bleTimeout();
    else if (op == "refresh") w.refresh(ok);
    else if (op == "setup") w.setup(ok);
    else if (op == "host") w.host(a, b, told);
    else if (op == "join") w.join(a, b, told);
    else if (op == "unhost") w.unhost([told] { told(""); });
    else if (op == "leave") w.leave([told] { told(""); });
  });
}
