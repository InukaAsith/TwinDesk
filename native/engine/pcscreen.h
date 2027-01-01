// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share screen, the sharer's side: linux/pcscreen.js. Which screen goes out, how large, when, and what the viewer is told
// and may ask. What captures, sends and shows is behind the hooks. engine/test/pcscreen.js holds it against the JavaScript.
#pragma once
#include "json.h"
#include "loop.h"
#include "screenset.h"
#include <map>
#include <memory>
#include <optional>
#include <tuple>

namespace td {

struct ScreenDisplay { // as Electron's screen module tells it
  std::string id, label;
  double x = 0, y = 0, w = 0, h = 0, scale = 1, hz = 0;
  bool internal = false, primary = false;
};
struct ScreenRect {
  double x = 0, y = 0, w = 0, h = 0;
};

class PcScreen final : public ScreenUnit {
public:
  struct Config { // settings.pcScreen, and steady: settings.monitor.pacing
    std::string monitor, extendSize = "mac";
    double mbps = 20;
    int fps = 0, maxHeight = 0; // maxHeight -1: as large as the screen made for the viewer
    bool sound = false, remote = true, input = true, steady = false;
    bool webrtc = false; // through WebRTC also where both have TdStream (screens.cpp)
    std::string codec; // h264 or h265: sender.cpp's
    std::string capture; // Windows: auto, dda or wgc (native/screen)
    std::string colors; // full: 4:4:4 where the viewer shows it (TdStream)
    int soundKbps = 0; // 0: by the line (TdStream)
  };
  struct Source { std::string id, name, displayId; };
  struct Start { // what sender.js gets
    std::string sourceId, audioLabel;
    ScreenRect rect; // of the display, in the helper's pixels
    int width = 0, height = 0;
    double detailWidth = 0, detailHeight = 0; // detailSource: a phone zoomed in gets the monitor's own pixels; 0: none
    int fps = 60;
    double mbps = 20;
    bool steady = false;
  };
  struct Monitor { // the virtual one, as the desktop has it
    std::string name;
    double x = 0, y = 0, w = 0, h = 0;
  };
  struct Virtual { bool installed = false, checked = false; std::string kind; bool on = false; std::optional<Monitor> mon; };
  using Picked = std::map<std::string, Source>; // Wayland: what the portal gave, until sharing is stopped; one for all devices

  // Those with a callback may answer at once or later, on the loop's thread, and always do.
  struct Hooks {
    std::function<bool()> connected, inputAllowed;
    std::function<std::string()> transport, peerOs; // "ip" or "ble"
    std::function<void(const Json &)> send;
    std::function<Config()> config;
    std::function<std::vector<ScreenDisplay>()> displays;
    std::function<void(std::function<void(std::vector<Source>)>)> sources; // Wayland: opens the desktop's picker
    std::function<void(std::function<void(std::string label, std::string error)>)> sound;
    std::function<void()> soundOff, inputRelease, change;
    std::function<void(const Json &, const ScreenRect &)> input; // in.* over the shared screen
    std::function<int(const Start &)> start; // a session's number
    std::function<void(int session, bool tell)> stop;
    // Extend: the virtual monitor (vdd.js). addMode true: it has to go off and on for that size.
    std::function<Virtual()> virtualState;
    std::function<bool(int w, int h)> addMode;
    std::function<void(bool on, std::function<void(std::optional<Monitor>)>)> virtualOn;
    std::function<void(const Monitor &, int w, int h, std::function<void()>)> virtualSize;
    std::function<void(std::function<void(std::optional<Monitor>)>)> virtualFind;
    // Windows (windows/vdd.js): the driver reads its sizes when it starts: off and on again, the added monitors with it. Else missing.
    std::function<void(std::function<void()>)> virtualRestart;
    bool windows = false; // windows/pcscreen.js where it does otherwise
    bool touch = true; // fingers go in as fingers (in.tc); a Mac can't
    // These may be missing.
    std::function<void(const std::string &)> popup, log;
    std::function<void()> needDriver;
    std::function<void(Json &)> state; // what else screen.state says: a Mac's desktops (appmacspaces.h)
    std::function<bool()> extendFree; // multi-device: no other device is on Extend
  };

  PcScreen(Clock &clock, Hooks hooks, std::shared_ptr<Picked> picked, bool wayland, int channel = -1); // channel: a stream of multi-device
  ~PcScreen() override;
  PcScreen(const PcScreen &) = delete;
  PcScreen &operator=(const PcScreen &) = delete;

  // What happens around it.
  void welcome();
  void extend(); // the switch here: without its driver, that is asked for and Mirror starts
  void closed();
  void message(const Json &m); // screen.ctl, screen.policy, in.*
  void sender(int session, const std::string &status, const std::string &error);
  void otherWay(int session); // it failed before the picture got through, and starts again another way
  void senderStats(int session, const Json &st);
  void displaysChanged() { apply(); } // the way there changed too
  void awake(); // unlocked, or back from sleep

  void setMode(std::string mode) override; // off, mirror, extend, last
  void sizeExtend();
  void giveUp() { mode_ = "off"; } // its device left: the virtual display goes to another one as it is
  bool busy() const override { return busy_; }
  void apply();
  void sendState() override;
  void tellAgain() { stateKey_.clear(), sendState(); }
  void applyInput();
  Json monitors() const;
  void shutdown();
  void place(const std::string &monitor, const std::string &there) override { monitorId_ = monitor, place_ = there; } // the sharing map
  void place(const std::string &there) override { place_ = there; }
  void fail(const std::string &error) override { status_.error = error; }

  const std::string &mode() const override { return mode_; }
  std::string monitor() const override { return monitorId_; }
  std::string placed() const override { return place_; }
  bool takesMore() const override { return mac_.multi && *mac_.multi; }
  bool watched() const override { return mac_.accept; }
  std::pair<std::string, std::string> how() const override { return {status_.status, status_.error}; }
  int session() const { return sending_ ? sending_->session : 0; }
  Json view() const;
  Json seen() const; // which display its viewer is shown, for a Mac's desktops
  static ScreenRect screenRect(const ScreenDisplay &d, bool wayland);
  static int fps(const ScreenDisplay &d, int cap);

private:
  struct Sending {
    int session;
    std::string displayId;
    ScreenRect rect;
    std::string key;
    bool loop;
    std::string pickKey;
    bool reused;
  };
  using Next = std::function<void()>;
  void applyOnce(Next done);
  void target(std::function<void(std::optional<ScreenDisplay>)> fn);
  void pick(const ScreenDisplay &d, std::function<void(std::optional<Source>)> fn);
  void input(const Json &m);
  void onCtl(const Json &m);
  void policy(const Json &m);
  void viewerOff();
  void retryLater();
  void failedBeforeLive(const std::string &message);
  void gaveUp(const std::string &message);
  void stopSend(bool tell);
  void why(const std::string &reason);
  std::pair<int, int> extendSize() const;
  std::pair<int, int> streamSize(double w, double h) const;
  std::vector<std::string> modes() const;
  bool wanted() const;
  template <class F> auto safe(F f) { // nothing once we're gone
    return [alive = alive_, f = std::move(f)](auto &&...a) { if (*alive) f(std::forward<decltype(a)>(a)...); };
  }

  Clock &loop_;
  const Hooks on_;
  const std::shared_ptr<Picked> picked_;
  const bool wayland_;
  const int channel_;
  std::string mode_ = "off", lastMode_ = "mirror", monitorId_, place_, stateKey_, pickKey_, whyNot_;
  struct {
    bool accept = false, told = false;
    std::optional<bool> multi;
    int width = 0, height = 0;
  } mac_; // its screen.policy
  struct {
    std::string status = "off", error, name;
    double width = 0, height = 0;
  } status_;
  std::optional<Sending> sending_;
  Json stats_;
  bool busy_ = false, live_ = false, applying_ = false, again_ = false, viewerStop_ = false, missLogged_ = false;
  int retries_ = 0, retryTimer_ = 0, policyTimer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
