// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One for each Mac: its apps' windows are cut out of its shared screen (Screens::cuts), whose viewer needn't be seen for it.
#pragma once
#include "apppart.h"
#include "disk.h"
#include "macapps.h"

namespace td {
class AppMacApps {
public:
  using S = std::string;
  struct Hooks {
    Disk &disk;
    bool windows;
    S menu;
    std::vector<S> launcher; // what starts us, and with what
    std::function<S()> peerName;
    std::function<bool()> allowed;
    std::function<bool(const Json &)> send;
    std::function<void(const Json &)> monitor, popup;
    std::function<S(const S &, const Json &)> text;
    std::function<void()> watch, ensureHidden;
  };
  AppMacApps(AppPart, Hooks);
  AppMacApps(const AppMacApps &) = delete;
  ~AppMacApps();
  bool call(const S &, const Json &, std::function<void(const Json &)>);
  bool message(const Json &m) { return apps_->message(m); }
  void closed() { apps_->closed(); }
  void resend() { apps_->resend(); }
  bool opening() const { return apps_->opening(); }
  Json view() const { return apps_->view(); }
  bool any() const { return apps_->opening() || apps_->view()["open"].num() > 0; } // the screen is wanted for them
  bool event(const Json &);
  // For the window that came up (screens.h): how large it is, there, and its icon. None: its app closed meanwhile.
  Json dress(const Json &made, const Json &stream);

private:
  AppPart p_;
  Hooks h_;
  std::map<S, int> placeholders_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  std::unique_ptr<MacApps> apps_;
  void placeholder(const S &, const S &, const Json &);
  void write(const Json &, std::function<void(S)>);
  void shortcutName(const S &, std::function<void(S)>);
  void readLinks(const S &, std::shared_ptr<std::vector<S>>, std::function<void(S)>);
};
} // namespace td
