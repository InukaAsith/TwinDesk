// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's screen without wireless debugging: shared/nativescreen.js. The phone captures it itself (Start is tapped there once) and
// sends H.264 on the session's HTTPS port; touches and keys go back as phone.in. To a window it's what a Scrcpy is.
// It lives on the loop of the session it speaks through, and only hands the frames on.
#pragma once
#include "phoneinput.h"
#include "scrcpy.h"
#include <list>

namespace td {

class NativeScreen;

// Those that wait for their picture or take it: who an HTTPS request or phone.mirror.state is for.
class NativeScreens {
public:
  static constexpr const char *kPath = "/twindesk/mirror", *kHeader = "x-twindesk-mirror";
  NativeScreen *find(const std::string &secret) const; // the header's. null: 403
  void state(const Json &m);
  void closeAll(const std::string &why = "the connection closed");

private:
  friend class NativeScreen;
  std::list<NativeScreen *> live_;
};

class NativeScreen final : public PhoneControl {
public:
  struct Options {
    int maxSize = 0, videoBitRate = 0, maxFps = 0;
    bool audio = false;
  };
  struct Peer {
    std::string os;
    bool ble = false;
  };
  struct Hooks {
    std::function<std::optional<Peer>()> peer;  // who is connected
    std::function<void(const Json &)> send;     // to the phone
    std::function<std::pair<std::string, bool>()> airplay; // our receiver's name for an iPhone ("": none), and whether it's off
    std::function<void()> waiting;              // for Start to be tapped there
    std::function<void(uint32_t w, uint32_t h)> size;
    std::function<void(Scrcpy::Frame &&)> video;
    std::function<void(const Scrcpy::Why &)> closed; // once
  };
  NativeScreen(Clock &clock, NativeScreens &all, Options o, Hooks h, std::string secret); // secret: 32 random hex digits
  ~NativeScreen() override;
  NativeScreen(const NativeScreen &) = delete;
  NativeScreen &operator=(const NativeScreen &) = delete;

  void start(std::function<void(const Scrcpy::Why *error)> done); // may be answered inside the call; after closed when it fails
  void state(const Json &m); // phone.mirror.state
  void stop() override;
  bool closed() const override { return closed_; }
  const Options &options() const { return o_; }
  const std::string &secret() const { return secret_; }

  // Its picture's request. A newer one drops the one before it.
  int stream(std::function<void()> drop);
  bool feed(int stream, std::string_view b); // false: drop it, it's rubbish or over
  void end(int stream) { if (stream == stream_) stream_ = 0, drop_ = nullptr; }

  void touch(int action, int64_t pointer, double x, double y, double w, double h, double pressure = 1, int actionButton = 0, int buttons = 0) override;
  void mouse(int action, double x, double y, double w, double h, int actionButton, int buttons) override;
  void scroll(double x, double y, double w, double h, double hs, double vs, int buttons = 0) override;
  void key(int action, double keycode, double meta = 0, const std::string &text = "") override { input_.key(action, keycode, meta, text); }
  void backOrScreenOn(int action) override { input_.backOrScreenOn(action); }
  void simple(Scrcpy::Simple what);
  void text(const std::string &) override {} // typing goes key by key
  void uhidCreate(int, int, int, const std::string &, const std::string &) override {}
  void uhidInput(int, const std::string &) override {}

private:
  friend class NativeScreens;
  struct At {
    double x, y, w, h;
  };
  At at(double x, double y, double w, double h) const; // in the phone's own pixels
  void fail(const std::string &key);
  void close(const Scrcpy::Why &w);

  Clock &clock_;
  NativeScreens &all_;
  const Options o_;
  const Hooks h_;
  const std::string secret_;
  PhoneInput input_;
  std::function<void(const Scrcpy::Why *)> done_;
  std::function<void()> drop_;
  bool closed_ = false, on_ = false;
  int timer_ = 0, stream_ = 0, streams_ = 0;
  uint32_t width_ = 0, height_ = 0;
  double screenW_ = 0, screenH_ = 0;
  std::string buf_;
  size_t want_ = 0; // of the frame that's coming, once its head is in
  bool head_ = false;
  uint64_t flags_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
