// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "pcscreen.h"

namespace td::mac {
// mac/displays.js target and mac/drop.js _destination and _destAt.
class DropTarget {
public:
  using Done = std::function<void(std::string)>;
  struct Hooks {
    std::function<ScreenDisplay()> target;
    std::function<std::string()> folder;
    std::string desktop;
    std::function<void(std::function<void(const Json &)>)> cursor;
    std::function<void(const Json &, std::function<void(const Json &)>)> window;
    std::function<void(std::function<void(const std::string &)>)> finder;
    std::function<void(std::string, std::function<void(bool)>)> exists;
  };
  static ScreenDisplay display(const std::vector<ScreenDisplay> &, const Json &file, const std::string &virtualId, bool apps);
  static std::string match(const Json &bounds, const std::string &windows);
  static void point(const Hooks &, const Json &offer, Done);
  static void at(const Hooks &, const Json &point, Done);
};
} // namespace td::mac
