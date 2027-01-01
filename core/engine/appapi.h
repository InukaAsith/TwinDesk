// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Local API (localapi.h) in TwinDesk without Node.js: what a person's own scripts may ask, joined to the app's parts.
#pragma once
#include "appdebug.h"
#include "apppairs.h"
#include "kvminput.h"
#include "localapi.h"

namespace td {

class AppApi {
public:
  struct Hooks {
    AppPairs &pairs;
    KvmInput &kvm;
    std::function<Json()> peers; // several: MeshHub::peers(true)
    std::function<std::string()> selected;
    std::function<void(const std::string &section, const Json &partial)> set;
    std::function<void()> sound; // several: a pair's sound was switched
    std::function<void(const std::vector<std::string> &paths, std::function<void(const std::string &)>)> send; // one device
    std::function<void(const std::string &)> clipboard;
    std::string self; // this computer's id
    AppDebug *debug = nullptr; // several
    std::function<Json(const std::string &what, const Json &body)> tasks; // TaskAlerts::act
  };
  AppApi(const AppPart &part, Hooks h);
  void apply(); // settings.app.localApi
  // What plugins read and set through it: layout, pair, audio, kvm. wrong: why it didn't.
  Json get(const std::string &what) const;
  Json post(const std::string &what, const Json &body, std::string &wrong);
  Json view() const { return Json{{"on", api_->on()}, {"file", api_->on() ? file_ : ""}, {"notify", api_->on() ? notify_ : ""}}; }

private:
  Ids ids() const; // the others
  std::string launcher() const; // written again each time: the app may have moved
  const AppPart p_;
  const Hooks h_;
  const std::string file_;
  std::string notify_;
  std::unique_ptr<ControlApi> control_;
  std::unique_ptr<LayoutApi> layout_;
  std::unique_ptr<LocalApi> api_;
};

} // namespace td
