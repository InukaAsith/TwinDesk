// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../mediapos.h"
#include <iostream>
using namespace td;
int main() {
  std::string line;
  while (std::getline(std::cin, line)) {
    Json x;
    if (!Json::parse(line, x)) return 1;
    auto url = x["url"].s();
    Json events = Json::List{}, pos;
    MediaPos f(MediaPos::Hooks{x["os"].s(),
                               [&](auto &args, int ms, Mpris::Said done) {
                                 Json list = Json::List{};
                                 for (auto &s : args) list.push(s);
                                 events.push(Json::List{list, ms});
                                 done(&x["out"].s());
                               },
                               [&](auto done) {
                                 events.push("deckMedia");
                                 done(x);
                               },
                               [&](auto done) {
                                 events.push("browser");
                                 done(Mpris::Playing{x["asked"].yes(), x["playing"]});
                               }});
    f.position(x["app"].s(), [&](Json v) { pos = v; });
    std::cout << Json(Json::List{events, pos, f.isVideo(url), f.atTime(url, x["sec"])}).text() << std::endl;
  }
}
