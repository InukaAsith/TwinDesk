// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A phone's screen without wireless debugging: shared/nativescreen.js. The phone captures it itself (Start is tapped there once) and
// sends H.264 over TdStream (phonetake.h) or, an older one or without a way for it, on the session's HTTPS port; touches and keys go
// back as phone.in. To a window it's what a Scrcpy is.
// It lives on the loop of the session it speaks through, and only hands the frames on.
#pragma once
#include "packets.h"
#include "phoneinput.h"
#include <list>

namespace td {

class Mirrored;

// Those that wait for their picture or take it: who an HTTPS request or phone.mirror.state is for.
class NativeScreens {
public:
  static constexpr const char *kPath = "/twindesk/mirror", *kHeader = "x-twindesk-mirror";
  Mirrored *find(const std::string &secret) const; // the header's. null: 403
  void state(const Json &m);
  void closeAll(const std::string &why = "the connection closed");

private:
  friend class Mirrored;
  std::list<Mirrored *> live_;
};

// A screen whose picture comes as the body of an HTTPS request with its secret: a NativeScreen, or a phone's through another computer.
class Mirrored {
public:
  const std::string &secret() const { return secret_; }
  // Its picture's request. A newer one drops the one before it.
  int stream(std::function<void()> drop);
  bool feed(int stream, std::string_view b); // false: drop it, it's rubbish or over
  void end(int stream) { if (stream == stream_) stream_ = 0, drop_ = nullptr; }

protected:
  friend class NativeScreens;
  Mirrored(NativeScreens &all, std::string secret) : all_(all), secret_(std::move(secret)) {}
  virtual ~Mirrored();
  Mirrored(const Mirrored &) = delete;
  Mirrored &operator=(const Mirrored &) = delete;
  virtual void state(const Json &m) = 0;
  virtual void shut(const Scrcpy::Why &w) = 0;
  virtual void sized(uint32_t w, uint32_t h) = 0;
  virtual void framed(Scrcpy::Frame &&f) = 0;
  void live() { all_.live_.push_back(this); }
  void over(); // nothing comes any more
  NativeScreens &all_;
  const std::string secret_;
  bool closed_ = false;

private:
  std::function<void()> drop_;
  int stream_ = 0, streams_ = 0;
  Packets in_;
  std::shared_ptr<bool> here_ = std::make_shared<bool>(true);
};

class NativeScreen final : public PhoneControl, public Mirrored {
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
    // Over TdStream, from this port of the phone's with this key: bytes, and gone when it ended by itself. It ends with what's
    // returned. Not set: only the request.
    std::function<std::shared_ptr<PhoneLine>(int port, const std::string &key, std::function<void(std::string_view)> bytes, std::function<void()> gone)> take;
  };
  NativeScreen(Clock &clock, NativeScreens &all, Options o, Hooks h, std::string secret); // secret: 32 random hex digits
  ~NativeScreen() override;
  NativeScreen(const NativeScreen &) = delete;
  NativeScreen &operator=(const NativeScreen &) = delete;

  void start(std::function<void(const Scrcpy::Why *error)> done); // may be answered inside the call; after closed when it fails
  void state(const Json &m) override; // phone.mirror.state
  void stop() override;
  bool closed() const override { return closed_; }
  const Options &options() const { return o_; }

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
  struct At {
    double x, y, w, h;
  };
  At at(double x, double y, double w, double h) const; // in the phone's own pixels
  void fail(const std::string &key);
  void take(const Json &from);
  void shut(const Scrcpy::Why &w) override;
  void sized(uint32_t w, uint32_t h) override { width_ = w, height_ = h, h_.size(w, h); }
  void framed(Scrcpy::Frame &&f) override { h_.video(std::move(f)); }

  Clock &clock_;
  const Options o_;
  const Hooks h_;
  PhoneInput input_;
  std::function<void(const Scrcpy::Why *)> done_;
  bool on_ = false;
  int timer_ = 0;
  uint32_t width_ = 0, height_ = 0;
  double screenW_ = 0, screenH_ = 0;
  void tell(Json m); // phone.in
  std::string taken_; // the key of the last one
  std::weak_ptr<PhoneLine> line_; // that one, where the phone listens on it too
  uint32_t told_ = 0; // phone.in's that were numbered
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
