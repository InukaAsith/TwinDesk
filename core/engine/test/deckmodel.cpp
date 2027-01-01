// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// deckmodel.cpp a line at a time for deckmodel.js: ["what", …] in, what it says out.
#include "../deckmodel.h"
#include <iostream>
using namespace td;

int main() {
  deck::now = [] { return int64_t(1790000000000); };
  for (std::string line; std::getline(std::cin, line);) {
    Json q, o;
    if (!Json::parse(line, q)) return 2;
    const std::string &w = q.at(0).s();
    const Json &a = q.at(1), &b = q.at(2);
    if (w == "normalize") o = deck::normalize(a);
    else if (w == "action") o = deck::action(a);
    else if (w == "forDevice") o = deck::forDevice(a, b.yes());
    else if (w == "fromDevice") o = deck::fromDevice(a, b);
    else if (w == "number") o = Json::number(deck::toNumber(a));
    else if (w == "url") o = deck::url(a);
    else if (w == "codes") {
      o = Json::List{};
      for (const std::string &c : deck::codesOf(deck::combo(a), b.yes())) o.push(c);
    } else if (w == "look") {
      const Json l = deck::normalize(a), *t = deck::find(l, b.s());
      o = Json::List{t ? *t : Json(), deck::uses(l, "obs"), deck::uses(l, "keys"), Json::List(deck::widgets(l))};
    } else return 3;
    std::cout << o.text() << '\n';
  }
}
