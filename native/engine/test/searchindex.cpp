// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What searchindex.h has for each app, for searchindex.js.
#include "../json.h"
#include "../searchindex.h"
#include <iostream>
using namespace td;

int main() {
  Json o = Json::List{};
  for (const auto app : {searchindex::Mac, searchindex::Windows, searchindex::Linux}) {
    Json l = Json::List{};
    for (const auto &f : searchindex::forApp(app)) l.push(Json::List{f.id, f.entry->title, f.entry->words});
    o.push(std::move(l));
  }
  std::cout << o.text() << '\n';
}
