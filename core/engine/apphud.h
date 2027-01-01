// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The little notice at the bottom of the screen (hud.js) and the glow where the pointer crosses (linux/edgeflash.js) in TwinDesk
// without Node.js.
#pragma once
#include <list>
#include "apppart.h"
#include "layout.h"
#include "program.h"

namespace td {

class AppHud {
public:
  AppHud(AppPart part, std::function<std::string()> me) : p_(std::move(part)), me_(std::move(me)) {}
  ~AppHud();
  // kind: away, driven, home, lock; linkOn, linkOff: the big card, with sub. text: {key, vars}, translated on its page, or words
  // with {name} and {me} in them.
  void show(const char *kind, const Json &text, const Json &sub = Json());
  void session(bool on); // its window stays for the next one while there's one
  void numbers(const std::string &list); // Identify: a big number on each monitor for a moment. x,y,width,height,number;…
  void flash(Side side, bool leaving, const Json &at = Json()); // Linux; Windows' helper draws its own. at: {x, y}, else where the pointer is
  void anim(const Json &a) { anim_ = a; } // a plugin's, in place of ours (shared/crossanim.js); null: ours
  static const char *cantFlash(); // why nothing can be drawn there, or ""

private:
  struct One { // a window that goes when it wasn't used for a while
    std::unique_ptr<Pages::Page> page;
    bool there = false; // its page is
    std::vector<std::function<void()>> then;
    int hide = 0, idle = 0;
  };
  void open(One &o, const char *page, const char *preload, int w, int h);
  void on(One &o, std::function<void()> fn);
  void at(std::function<void(double x, double y, const Json &display)> fn); // the pointer, and the screen it's on
  Json nearest(double x, double y) const; // the display a point is on, or the nearest
  void rest(One &o, int ms);
  bool pops() const;
  Json named(const Json &v) const;
  const AppPart p_;
  const std::function<std::string()> me_;
  One hud_, glow_;
  Json anim_;
  std::string has_ = "null"; // has_: what glow_'s page was given
  std::list<One> numbers_;
  bool session_ = false, dropped_ = false;
  std::optional<bool> moves_; // the desktop's animations are on
  std::unique_ptr<Program> asked_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
