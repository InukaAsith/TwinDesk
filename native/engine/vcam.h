// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Where a running camera's picture goes (shared/vcam.js): to the Camera tab, a small JPEG, and while Virtual camera is on to a camera every
// app here can pick ("TwinDesk Camera": NV12, 1280x720, to the driver's feed; black without frames). The windows that show a camera say
// hello and are told what to do. Off until it's turned on; turning it on installs the camera the first time (camdriver.h).
#pragma once
#include "json.h"
#include "loop.h"
#include <memory>
#include <set>

namespace td {

class CamDriver { // one system's
public:
  struct Is {
    bool supported = true, installed = false;
    std::string message, error; // error: it couldn't be asked
  };
  struct Feed {
    virtual ~Feed() = default;        // it's ended
    virtual void write(std::string frame) = 0;
    virtual void letGo() = 0;         // no more frames: it ends by itself
  };
  struct Of { // a feed's
    std::function<void()> exit;       // it ended; not inside feed()
    std::function<void()> drain;      // the frame it was given has gone
  };
  using Checked = std::function<void(const Is &)>;
  using Done = std::function<void(const std::string &error)>; // "": it's done
  virtual ~CamDriver() = default;

  virtual bool always() const { return false; } // the feed runs all the while it's on (Linux: apps see the camera only while something writes to it)
  virtual std::vector<std::pair<std::string, std::string>> targets() const { return {}; } // cameras it can feed (the Mac): value, name
  virtual std::string name(const std::string &) const { return "TwinDesk Camera"; }
  virtual bool removable(const std::string &) const { return true; }
  virtual void check(const std::string &target, Checked done) = 0;
  virtual void install(std::function<void(const std::string &)> say, const std::string &target, Done done) = 0; // say: what it waits for
  virtual void remove(const std::string &target, Done done) = 0;
  virtual std::unique_ptr<Feed> feed(const std::string &target, Of of) = 0;
};

class VirtualCam {
public:
  static constexpr size_t kFrame = 1280 * 720 * 3 / 2;
  struct Hooks {
    std::function<void()> save, change;
    std::function<void(bool ready)> ready;                  // it's on and installed, or not any more
    std::function<void(int window, const Json &)> tell;     // {vcam, rotate, mirror} (vcam:set)
    std::function<void(const std::string &jpeg)> page;      // the tab's picture, where our window is open
  };
  // cfg: settings.camera, changed in place. driver: null where there's none.
  VirtualCam(Clock &clock, Json &cfg, std::unique_ptr<CamDriver> driver, Hooks h);
  ~VirtualCam();
  VirtualCam(const VirtualCam &) = delete;
  VirtualCam &operator=(const VirtualCam &) = delete;

  void check();
  void setOn(bool on);
  void remove(); // it goes from this computer
  void turn();   // a quarter, clockwise
  void setMirror(bool on);
  void setTarget(const std::string &target);
  void frame(std::string nv12);
  void preview(const std::string &jpeg);
  void hello(int window);
  void gone(int window) { windows_.erase(window); }
  void stop() { stopFeed(); }
  bool ready() const { return on() && is_.installed; }
  Json view() const; // state.vcam

private:
  bool on() const { return cfg_["virtual"].yes(); }
  int rotate() const;
  bool mirror() const { return cfg_["mirror"].yes(); }
  std::string target() const;
  void install();
  void tell(int window);
  void tellAll();
  void startFeed();
  void stopFeed();
  void sync();
  void set() { sync(), change(); }
  void change() { if (h_.change) h_.change(); }
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }

  Clock &clock_;
  Json &cfg_;
  const std::unique_ptr<CamDriver> driver_;
  const Hooks h_;
  struct {
    bool checked = false, supported = false, installed = false;
    std::string busy, message;
  } is_;
  std::unique_ptr<CamDriver::Feed> feed_;
  int fed_ = 0; // which feed that is
  bool blocked_ = false, wasReady_ = false;
  int64_t lastFrame_ = 0, lastPreview_ = 0;
  int idle_ = 0, live_ = 0, picture_ = 0;
  std::set<int> windows_;
  std::map<int, std::unique_ptr<CamDriver::Feed>> leaving_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
