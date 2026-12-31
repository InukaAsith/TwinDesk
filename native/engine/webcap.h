// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's screen and sound for one web device at a time: shared/web/webcap.js, with what its hidden window does
// (webcap-renderer.js) in a program of its own: tdscreen for the screen (its sound with it), tdsound for sound alone.
// It says rtc.offer and rtc.ice with their session; the page's rtc.answer and rtc.ice come to remote().
// engine/test/webhost.js holds it against today's.
#pragma once
#include "pcscreen.h"
#include <functional>
#include <memory>

namespace td {

// A program that's told and says one JSON object a line (child.h); ends when it's deleted.
struct WebProgram {
  virtual ~WebProgram() = default;
  virtual void say(const Json &m) = 0;
};
// which: "share", "camera", "view" (tdscreen's), "sound" (tdsound). Neither function is called inside run(), nor after the
// program is deleted; it may be deleted in both.
using WebRun = std::function<std::unique_ptr<WebProgram>(const std::string &which, std::function<void(const Json &)> said, std::function<void()> gone)>;
WebRun webPrograms(Loop &loop, std::string tdscreen, std::string tdsound);

class WebCap {
public:
  using Display = std::optional<ScreenDisplay>;
  struct Hooks {
    WebRun run;
    std::function<void(const std::string &mode, const Json &dev, std::function<void(Display)>)> display; // which screen; none: there's none
    std::function<void(const std::string &mode, const Json &dev)> release; // after it
    std::function<void(std::function<void(std::string label, std::string error)>)> sound; // this computer's, counted (Loopback's); may be missing
    std::function<void()> soundOff;
    std::function<void(const Json &)> out;
    std::function<void(const std::string &)> status;
    std::function<void(const std::string &)> log; // may be missing
    bool wayland = false;
  };
  explicit WebCap(Hooks h) : on_(std::move(h)) {}
  ~WebCap() { *alive_ = false; }
  WebCap(const WebCap &) = delete;

  void start(const Json &opts); // {video, audio, mode, dev, maxH, fps, mbps}
  void stop();
  void remote(const Json &m); // rtc.answer, rtc.ice
  bool active() const { return bool(now_); }

private:
  struct Now {
    int session = 0;
    Json opts, dev;
    std::string mode, label;
    bool held = false, offered = false, live = false; // held: the sound
    std::unique_ptr<WebProgram> program;
  };
  void sounded(const std::string &label, const std::string &error);
  void share(const Display &d);
  void soundOnly();
  void said(int session, const Json &m);
  void heard(int session, const Json &m); // tdsound's
  void gone(int session);
  void status(const std::string &s) { on_.status(s); }
  void warn(const std::string &s) { if (on_.log) on_.log("[webcap] " + s); }
  template <class F> auto of(int session, F f) { // nothing for one that's over
    return [this, session, alive = alive_, f = std::move(f)](auto &&...a) {
      if (*alive && now_ && now_->session == session) f(std::forward<decltype(a)>(a)...);
    };
  }

  const Hooks on_;
  int sessions_ = 0;
  std::unique_ptr<Now> now_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
