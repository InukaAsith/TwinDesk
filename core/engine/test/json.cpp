// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "../json.h"
#include <iostream>
int main() {
  std::ios::sync_with_stdio(false);
  for (std::string l; std::getline(std::cin, l);) {
    td::Json v;
    std::cout << (td::Json::parse(l, v) ? v.text() : "no") << "\n";
  }
}
