// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the crossing needs of a Linux desktop that the helper can't tell it. linux/pointeraccel.js: the desktop's mouse acceleration and its touchpad's
// tap and scrolling, for the Wayland helper, which follows the pointer from the mouse's moves (GNOME, KDE, Hyprland, Sway, niri; elsewhere libinput's
// default). linux/inputmethod.js: the input method (Fcitx 5's or IBus's) goes along with the keys, and back to what it was after.
// kvminput.h has both; engine/test/desktopinput.js holds them against today's.
#pragma once
#include "keys.h"
#include <deque>

namespace td {

namespace accel { // {accelProfile, accelSpeed, padTap, padNatural}; null: it can't be told
using Env = std::function<std::string(const char *name)>; // "": not set
using Exec = std::function<void(std::vector<std::string> command, int ms, std::function<void(std::optional<std::string>)> done)>; // what it said, trimmed; none: it failed
Json byDefault();
Json kde(const std::string &kcminputrc);
Json sway(const std::string &inputs);
Json niri(const std::string &config);
std::string mode(const Env &env); // pointerMode: 'output' where an absolute pointer is mapped to the cursor's monitor (COSMIC), or TWINDESK_POINTER
void read(const Env &env, const Exec &exec, std::function<std::optional<std::string>(const std::string &path)> file, std::function<void(Json)> done);
Exec programs(Loop &loop, std::shared_ptr<bool> alive); // the real ones; nothing comes once *alive is false
} // namespace accel

// Read now and every 30 s, on Wayland only.
class PointerAccel {
public:
  PointerAccel(Clock &clock, accel::Env env, accel::Exec exec, std::function<std::optional<std::string>(const std::string &)> file, std::function<void(const Json &)> change);
  ~PointerAccel();
  PointerAccel(const PointerAccel &) = delete;
  PointerAccel &operator=(const PointerAccel &) = delete;
  Json get() const; // with pointerMode: what kvmConfig says

private:
  void again();
  Clock &clock_;
  const accel::Env env_;
  const accel::Exec exec_;
  const std::function<std::optional<std::string>(const std::string &)> file_;
  const std::function<void(const Json &)> change_;
  Json now_;
  int timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class InputMethods {
public:
  InputMethods(Clock &clock, accel::Exec exec) : clock_(clock), exec_(std::move(exec)) {}
  ~InputMethods() { *alive_ = false; }
  InputMethods(const InputMethods &) = delete;
  InputMethods &operator=(const InputMethods &) = delete;
  static std::string language(const std::string &engine); // "": not one we know

  // KeyLayout's calls with the input methods here in front of the helper's: keyLayout says im and selectInput, selectInput is done here.
  HelperCalls wrap(HelperCalls to);

private:
  struct Now {
    std::string engine;
    bool active = false; // it composes (Fcitx 5's 2; IBus: always)
  };
  using Found = std::function<void(std::optional<Now>)>;
  void run(std::vector<std::string> command, std::function<void(std::string)> then); // "": nothing, or it failed
  void kind(std::function<void()> then);
  void now(bool again, Found then);
  void enabled(std::function<void(std::vector<std::string>)> then);
  void select(const std::string &lang, std::function<void()> then);
  void next(std::vector<std::string> engines, size_t k, const std::string &lang, Now was, std::function<void()> then);
  void restore(std::function<void()> then);
  void turn();
  Clock &clock_;
  const accel::Exec exec_;
  std::string kind_; // fcitx5 or ibus, once one is found running
  std::optional<int64_t> checked_; // when none was last found: one started later is found without a restart, without a look every time
  bool probing_ = false, turning_ = false;
  std::vector<std::function<void()>> waiting_;
  std::optional<Now> before_; // in use before select, for restore
  std::deque<Json> queue_; // one switch at a time, in order
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
