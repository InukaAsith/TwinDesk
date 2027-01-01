// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// {linux,windows}/apps.js: apps cropped out of Monitor 2, not the per-window rtc2 viewer.
#pragma once
#include "json.h"
#include "loop.h"

namespace td {
class MacApps {
public:
  using S = std::string;
  using Result = std::function<void(bool)>;
  struct Hooks {
    bool windows = false;
    std::function<bool()> allowed;
    std::function<bool(const Json &)> send;
    std::function<S()> peerName;
    std::function<void()> change, watch;
    std::function<void(const Json &)> monitor, popup;
    std::function<void(const S &, std::function<void(S)>)> shortcutName;
    std::function<void(const S &id, const S &name, const Json &app)> placeholder;
    std::function<void(const S &id)> destroy;
    std::function<void(const Json &app, std::function<void(S)> error)> write;
  };
  MacApps(Clock &c, Hooks h) : clock_(c), h_(std::move(h)) {}
  MacApps(const MacApps &) = delete;
  ~MacApps();
  bool message(const Json &);
  void closed();
  void refresh();
  void launch(const Json &);
  void pin(const S &, bool tell, Result);
  void opened(const S &);
  bool opening() const { return !opening_.empty(); }
  void resend() { h_.monitor(windows_); }
  Json view() const;
  Json dress(double wid, const Json &stream, double scale, const Json &work);
  static S key(const S &id);
  static S desktop(const Json &app, const S &peer, const std::vector<S> &command, const S &icon);
  static S linkName(const S &name);
  static Json shortcut(const Json &app, const S &peer, const S &target, const S &icon);
  static bool validWindow(const Json &);

private:
  Clock &clock_;
  Hooks h_;
  Json list_ = Json::List{}, windows_ = Json::List{}, picture_;
  S message_;
  bool loading_ = false;
  std::map<S, int> opening_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  Json app(const S &) const;
};
} // namespace td
