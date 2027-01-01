// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flick in TwinDesk without Node.js: what's drawn of flick.h, in a see-through window (shared/flick-window.js) or, on Wayland, by a
// program of its own (linux/flick-layer.js).
#pragma once
#include "apppart.h"
#include "flick.h"
#include "program.h"
#include "wallpaper.h"

namespace td {

// The window Flick draws in: one see-through window over the display the pointer is on, that takes no click and no focus. Made for
// an animation, gone soon after it. A drag that isn't a flick has a page and a small window of its own, at the border.
class FlickWindow : public FlickView {
public:
  struct Hooks {
    std::function<std::string()> language, accent;
    std::function<bool()> dragging; // a drag from another computer is held here now
    std::function<void(const flick::Box &, double scale, const Json &display, std::function<void(const std::string &)>)> still; // that part of the screen, as an address; missing: none
    std::function<bool(const Json &scene, Pages::Want &)> page; // a plugin's; false: it's off
  };
  FlickWindow(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)) {}
  ~FlickWindow() override { close(); }
  void show(const Json &m, const Json &scene) override { show(m, scene, {}); }
  bool holding() const override { return e_ && e_->what == "hold" && e_->over.empty(); }
  void close() override;

private:
  enum Timer { End, Gone, Last, Ready, Still, Follow, Timers };
  struct Shown { // what it shows
    std::string what, over;
    Json m;
  };
  void show(const Json &m, const Json &scene, std::function<void()> seen);
  void make(const Json &scene, const flick::Box &b, bool edge);
  void place(const Json &m, const Json &scene, const Json &display, std::function<void()> seen);
  void begun(const std::shared_ptr<Shown> &e, const Json &scene, const flick::Box &whole, const flick::Box &b, const std::string &still);
  void timer(Timer t, int ms, std::function<void()> fn = {});
  void at(std::function<void(double x, double y, const Json &display)> fn);
  void say(const Json &m);
  void over(), tired(), drop(), follow();
  const AppPart p_;
  const Hooks h_;
  std::unique_ptr<Pages::Page> page_;
  bool there_ = false, seen_ = false; // its page is; it's on the screen
  std::vector<std::function<void()>> ready_;
  std::string key_; // the page it has
  std::shared_ptr<Shown> e_;
  flick::Box b_;
  int timers_[Timers] = {};
  std::optional<std::vector<Json>> waiting_; // what comes while its beginning is still on its way
  std::unique_ptr<FlickWindow> under_; // the light under a scene
  int64_t since_ = 0;
  bool following_ = false, was_ = false;
  std::string last_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

#ifdef __linux__
// A layer-shell surface on Wayland, where the compositor has that. It runs for an animation. A plugin's scene is a page, which it can't show.
class FlickLayer : public FlickView {
public:
  FlickLayer(Loop &loop, std::vector<std::string> command, std::function<void(const std::string &)> log) : loop_(loop), command_(std::move(command)), log_(std::move(log)) {}
  ~FlickLayer() override { close(); }
  void show(const Json &m, const Json &scene) override;
  bool holding() const override { return shown_ && what_ == "hold" && over_.empty(); }
  void close() override;

private:
  void start(), done();
  void say(const Json &m) { if (p_) p_->write(m.text() + "\n"); }
  Loop &loop_;
  const std::vector<std::string> command_;
  const std::function<void(const std::string &)> log_;
  std::unique_ptr<Program> p_;
  std::string what_, over_, got_;
  bool shown_ = false, broken_ = false;
  int n_ = 0, gone_ = 0, last_ = 0;
};
#endif

class AppFlick {
public:
  struct Hooks {
    std::function<bool()> dragging;
    std::function<std::string()> language, accent;
    std::string layer;  // Linux: the program that draws on Wayland
    bool several = false;
    std::function<bool(const Json &scene, Pages::Want &)> page; // a plugin's (plugwins.h)
    Wallpaper *paper = nullptr;
  };
  AppFlick(AppPart part, Hooks h);
  ~AppFlick();
  Flick &flick() { return *flick_; }

private:
  const AppPart p_;
  const Hooks h_;
  bool able_ = false; // the layer draws
  std::unique_ptr<Program> check_;
  std::unique_ptr<Flick> flick_;
  int look_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
