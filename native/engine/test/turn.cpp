// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// engine/turn.cpp for turn.js: turn-test <address> [shared]. Says its port and password; ends with its input.
#include "../turn.h"
#include <iostream>

int main(int argc, char **argv) {
  td::TurnThread t(argc > 2, argv[1]);
  if (!t.listen(0)) return std::cerr << t.error(), 1;
  std::cout << t.port() << " " << t.password() << std::endl;
  std::string line;
  while (std::getline(std::cin, line)) {}
}
