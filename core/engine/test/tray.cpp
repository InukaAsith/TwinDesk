// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// words.cpp and tray.cpp behind tray.js's words.
#include "../js.h"
#include "../tray.h"
#include "world.h"
using namespace td;

namespace {
void click(const Json &items, const tray::Shown &shown, Json &did) { // everything in it, from the top down
  for (const Json &i : items.list()) {
    const Json what = shown.clicked(i["id"].i());
    if (what.kind() == Json::Array) did.push(what);
    click(i["items"], shown, did);
  }
}
Json seen(const Json &menu, bool keys = false) {
  static tray::Shown shown;
  const Json w = shown.wire(menu, keys);
  Json did = Json::List{};
  click(w, shown, did);
  return Json::List{w, did};
}
} // namespace

int main(int argc, char **argv) {
  const std::string folder = argc > 1 ? argv[1] : "";
  std::map<std::string, Words> words;
  const auto in = [&](const std::string &l) -> const Words & { return words.try_emplace(l, folder, l).first->second; };
  return questions([&](const std::string &op, const Json &q) -> Json {
    if (op == "word") return in(q.at(1).s())(q.at(2).s(), q.at(3));
    if (op == "pick") return Words::pick(q.at(1).s(), q.at(2).s());
    const Words &t = in(q.at(1).s());
    if (op == "menu") { // [os, several, facts]
      const Json &f = q.at(4);
      const bool mac = q.at(2).is("mac");
      const Json m = mac ? tray::macModel(f, t) : tray::model(f, t, q.at(2).s(), q.at(3).yes());
      return Json::List{seen(tray::menu(m, t)), mac ? seen(tray::menuBar(m, t), true) : Json(), mac ? Json() : Json(tray::status(f["s"], t)), !mac && tray::connected(f["s"])};
    }
    if (op == "roled") return tray::Shown().wire(tray::roled(q.at(2)), true);
    if (op == "icon") return tray::icon(q.at(2).s(), q.at(3).yes(), q.at(4).yes());
    if (op == "glyph") return js::base64(tray::glyph(q.at(2).yes(), q.at(3).i(), q.at(4).yes()));
    const Json m = tray::media(q.at(2));
    return Json::List{m, m ? seen(tray::mediaMenu(m, t)) : Json(), js::truthy(m) ? seen(tray::mediaMenu(m, t)) : Json()};
  });
}
