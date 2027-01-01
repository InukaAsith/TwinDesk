// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "apppart.h"
#include "rzsolo.h"
namespace td {
class AppRzSolo {
public:
  struct Hooks {
    std::function<Json(const std::string &)> session;
    std::function<void()> welcome, closed;
    std::function<bool(const Json &)> receive;
  };
  AppRzSolo(AppPart, Hooks);
  void welcome(const std::string &id) { link.welcome(id); }
  void closed(const std::string &) { link.recheck(); }
  bool message(const Json &, const std::string &);
  Json view() const { return Json{{"mesh", link.blocked()}, {"meshWith", link.view()}}; }
  RzSolo link;

private:
  std::function<bool(const Json &)> receive_;
};
}
