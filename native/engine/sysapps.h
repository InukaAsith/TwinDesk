// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/sysapps.js. Preinstalled Android apps, including those removed for the user.
#pragma once
#include "adb.h"

namespace td {
class SysApps {
public:
  using Done = std::function<void(Json)>;
  struct Hooks {
    std::function<std::string()> serial; // the selected phone, only while ready
    std::function<void(adb::Args, int, Adb::Done)> run;
  };
  explicit SysApps(Hooks h) : h_(std::move(h)) {}
  SysApps(const SysApps &) = delete;
  static bool kept(const std::string &);
  static Json parseLists(const std::string &, const std::string &, const std::string &);
  void list(Done);
  void remove(const std::string &pkg, Done, Json user = 0);
  void restore(const std::string &pkg, Done, Json user = 0);

private:
  Hooks h_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  void sh(const std::string &, Adb::Done);
  void change(bool restore, const std::string &, Done, const Json &);
};
} // namespace td
