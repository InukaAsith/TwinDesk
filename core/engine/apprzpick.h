// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "apppart.h"
#include "rzpick.h"
namespace td {
class AppRzPick {
public:
  struct Hooks {
    std::function<Json()> cursorWorkArea;
    std::function<bool()> dark;
  };
  AppRzPick(const AppPart &, Hooks);
  RzPick chooser;

private:
  void open(int, const Json &);
  AppPart p_;
  Hooks h_;
  bool focused_ = false;
  std::unique_ptr<Pages::Page> page_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};
}
