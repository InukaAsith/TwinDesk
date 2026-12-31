// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The question before this computer locks by itself, shared/proximity-lock-prompt.js: a small window at the top right of the screen the pointer is on
// that counts down, with Cancel. Anything that keeps it from being seen cancels: it closes, is hidden or stuck, its page isn't there in 5 s. On
// Wayland the desktop places it, and the count starts once it gives it the keyboard. show, update and hide are ProximityGuard's hooks.
#pragma once
#include "apppart.h"
#include "words.h"

namespace td {

class AppLockPrompt {
public:
  struct Hooks {
    std::function<Words()> words;
    std::function<bool()> unlocked; // ProximityGuard::unlocked: never over a lock screen
    std::function<bool()> dark;     // the page's colours, before it's there
    bool wayland = false;
  };
  AppLockPrompt(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {}
  ~AppLockPrompt() { hide(); }
  AppLockPrompt(const AppLockPrompt &) = delete;
  AppLockPrompt &operator=(const AppLockPrompt &) = delete;
  void show(int seconds, bool away, std::function<void()> cancel, std::function<void()> ready);
  void update(int seconds);
  void hide();

private:
  struct Asking {
    std::unique_ptr<Pages::Page> page;
    std::function<void()> cancel, ready;
    int loading = 0;
    bool there = false, shown = false, started = false;
  };
  void open(const std::shared_ptr<Asking> &a, int seconds, bool away, const Json *work);
  void begun(const std::shared_ptr<Asking> &a);
  void stop(const std::shared_ptr<Asking> &a);
  std::string message(int seconds) const;
  const AppPart p_;
  const Hooks h_;
  std::shared_ptr<Asking> now_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
