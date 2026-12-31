// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Receive AirPlay on a PC or Linux computer (AirPlay & SMB): shared/airplay/viewer.js. The receiver (airplay.h) while the switch is on, and
// a window with the picture while a device mirrors to it, in the device's shape, with its sound. Closing it stops the mirroring.
// Music an app sends here has no window: it plays from a hidden one, and what plays shows on the Audio and Overview pages.
// The receiver, the pictures and the sound are on a thread of their own, all the way to the pipe of the page: the main one never sees them.
#pragma once
#include "airplay.h"
#include <atomic>
#include <thread>

namespace td {

class AirPlayHost {
public:
  struct Box {
    double x = 0, y = 0, w = 0, h = 0;
  };
  struct Look { // viewer.html with preload-viewer.js; black, 420 × 860, no menu bar, plays by itself
    std::string title;
    bool show = true, taskbar = true, full = false;
  };
  class Window { // deleted: closed, and nothing more is heard of it
  public:
    virtual ~Window() = default;
    virtual std::function<void(const Json &)> teller() = 0; // 'airplay:in', for any thread. Bytes are {$b: base64}
    virtual void title(const std::string &s) = 0;
    virtual void show() = 0;
    virtual void full(bool on) = 0;
    virtual bool isFull() const = 0;
    virtual Box bounds() const = 0; // with its frame
    virtual Box area() const = 0; // its screen's, without the bars
    virtual void ratio(double r) = 0;
    virtual void contentSize(int w, int h) = 0;
    virtual void position(int x, int y) = 0;
  };
  struct Opts { // AirPlay & SMB's switches; settings.web.airplayMusic, airplaySound, airplayFull
    bool music = true, sound = true, full = false;
  };
  struct Rx { // the receiver, there
    virtual ~Rx() = default;
    virtual void start() = 0;
    virtual void stop() = 0;
    virtual void end() = 0;
    virtual void allowMusic(bool on) = 0;
    virtual Json view() const = 0;
    virtual void remote(const airplay::Remote &to, const std::string &cmd, std::function<void(bool)> done) = 0;
  };
  struct Hooks { // all on the main thread
    std::function<std::string()> name;
    std::function<Opts()> opts;
    std::function<void()> pushState;
    std::function<void(const std::string &title, const std::string &text)> say; // may be missing
    std::function<std::string(const std::string &key, const Json &vars)> t;
    std::function<std::unique_ptr<Window>(const Look &)> open;
    std::function<std::pair<int, int>()> display; // the main screen's pixels
    std::function<void(const std::string &picture, std::function<void(const std::string &url)>)> thumb; // 160 wide, as a data URL; "": not one
    std::function<std::string(const std::string &ip)> via; // "ethernet", "wifi", ""
    std::function<void(const std::string &)> log;
    bool advertise = true; // false: tests
  };
  // Tests: where the receiver goes and who it is. there, here: run on its thread, on the main one, in order.
  struct Lanes {
    std::function<void(std::function<void()>)> there, here;
    std::function<std::unique_ptr<Rx>(airplay::Receiver::Options, airplay::Receiver::Hooks)> make; // called there
  };

  AirPlayHost(Loop &loop, std::filesystem::path dir, Hooks h);
  AirPlayHost(Clock &clock, std::filesystem::path dir, Hooks h, Lanes l);
  ~AirPlayHost();
  AirPlayHost(const AirPlayHost &) = delete;
  AirPlayHost &operator=(const AirPlayHost &) = delete;

  Json view() const; // state.web.airplay
  void set(bool on);
  void end();
  void ctl(const std::string &what, std::function<void(bool)> done); // toggle, next, prev, stop
  void options(); // the switches changed: music takes effect for the next sender, sound and full screen now

  // The window's.
  void ready();
  void control(const std::string &cmd); // full, stop
  void size(double w, double h);
  void wentFull(bool on);
  bool key(const std::string &k); // Escape, F11: true, it's taken
  void closed(); // by hand, or gone by itself

private:
  struct Feed; // there: what goes to the page
  class Thread;
  struct Now { // music: what plays
    std::string title, artist, album, art;
    bool playing = false;
    double position = 0, duration = 0;
    int64_t at = 0;
  };
  template <class F> auto mine(F fn); // here, while this receiver is the one
  airplay::Receiver::Hooks heard(const std::shared_ptr<Feed> &f);
  void start();
  void stop();
  void session(const airplay::Info &i);
  void open(const airplay::Info &i);
  void close();
  void tell(Json m);
  void fit(double w, double h);
  void setPlaying(bool on);
  void tick();
  int64_t music_ = 0; // when the last of it came, before AirPlay was off
  void untick();
  bool musicOn() const { return session_ && !session_->mirroring; }

  std::unique_ptr<Thread> thread_;
  Clock &clock_;
  const std::filesystem::path dir_;
  const Hooks h_;
  const Lanes l_;
  std::shared_ptr<Feed> feed_; // none: it's off
  int turn_ = 0; // which receiver
  Json view_;
  std::optional<airplay::Info> session_;
  std::optional<airplay::Remote> remote_;
  std::unique_ptr<Window> win_;
  bool mirroring_ = false; // win_
  std::string whose_; // win_'s first session
  std::optional<Box> shape_;
  std::optional<Now> now_;
  int art_ = 0, tick_ = 0;
  const std::shared_ptr<bool> here_ = std::make_shared<bool>(true);
};

} // namespace td
