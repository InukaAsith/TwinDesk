// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "apppart.h"
#include "mediapos.h"
namespace td {
class AppMediaPos {
public:
  struct Hooks {
    std::string os;
    Mpris::Run run;
  };
  AppMediaPos(const AppPart &, Hooks);
  ~AppMediaPos() { *alive_ = false; }
  MediaPos media;

private:
  void browser(std::function<void(const Mpris::Playing &)>);
  Hooks h_;
  Clock &clock_;
  std::map<std::string, int64_t> last_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};
}
