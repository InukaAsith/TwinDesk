// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A scrcpy-server session on a phone: {linux,windows,mac}/scrcpy.js. The server is pushed and started, then up to three connections
// in order: video, audio, control. Several may run at once: one for the mouse, keyboard and clipboard, the mirror, one for each app's
// window. Skip adbd (direct): the connections go to a small relay on the phone over Wi-Fi, sealed, and through adb when it
// can't be reached.
// It lives on the loop of the Adb it's given, and knows no other: the one with the pointer goes on Input's, with an Adb there.
#pragma once
#include "adb.h"
#include "phoneinput.h"

namespace td {

class Packets;

class Scrcpy final : public PhoneControl {
public:
  struct Options {
    bool video = true, audio = false, control = true;
    int maxSize = 0, videoBitRate = 0;
    double maxFps = 0;
    std::optional<std::string> newDisplay; // "WxH/dpi": a display of its own, for an app
    bool flex = false;
    std::optional<int> displayId;
    bool clipboardAutosync = false, opus = false, powerOn = true, stayAwake = false, keepActive = false, direct = false, lowLatency = false;
    std::string audioSource, videoSource, cameraFacing, cameraSize, cameraAspectRatio;
    std::optional<std::string> cameraId;
    int cameraFps = 0;
    bool cameraHighSpeed = false, cameraTorch = false;
    bool own = false; // the phone's TwinDesk does it (PhoneServer.kt), and scrcpy's where that can't
  };
  static Options options(const Json &m); // the JavaScript's, by the same names
  struct Why { // in words, and as the pages' texts have it; key "": only words
    std::string text, key;
    Json vars;
  };
  struct Frame {
    bool config = false, key = false;
    int64_t pts = 0;
    std::string data;
  };
  struct Hooks {
    std::function<void()> ready;
    std::function<void(const std::string &)> name, clipboard;
    std::function<void(uint32_t w, uint32_t h)> size;
    std::function<void(Frame &&)> video, audio;
    std::function<void(uint32_t)> audioCodec; // 0, 1: it can't
    std::function<void(const Why &)> closed; // once
    std::function<void(const std::string &)> log;
    std::function<void(const std::string &)> line; // its server said it
    std::vector<std::string> relays; // where the relay's jar may be
    // own: its picture over TdStream, as NativeScreen's take. host: the phone's address, for a serial that doesn't tell it. May be missing.
    std::function<std::shared_ptr<PhoneLine>(const std::string &host, int port, const std::string &key, std::function<void(std::string_view)> bytes, std::function<void()> gone)> take;
    // own: its sound by the sound lane too (docs/protocol.md), played there for as long as what comes back lives. May be missing.
    std::function<std::shared_ptr<void>(const std::string &host, int port, int ms, const std::string &key)> sound;
    std::string host;
  };
  Scrcpy(Loop &loop, Adb &adb, std::string serial, Options o, Hooks h);
  ~Scrcpy() override; // as stop(), without a word

  void start(std::function<void(const Why *error)> done); // null: it's up. Never inside the call
  void stop() override;
  bool closed() const override { return closed_; }
  bool opus() const { return opus_; } // its sound comes as Opus
  uint32_t width() const { return width_; }
  uint32_t height() const { return height_; }
  bool pictured() const { return videoStarted_; } // its first picture came
  const std::string &id() const { return scid_; }
  const std::vector<std::string> &lines() const { return said_; } // its server's last 50

  // ---- what it's told ----
  void touch(int action, int64_t pointer, double x, double y, double w, double h, double pressure = 1, int actionButton = 0, int buttons = 0) override; // -1: the mouse
  void mouse(int action, double x, double y, double w, double h, int actionButton, int buttons) override { touch(action, -1, x, y, w, h, buttons ? 1 : 0, actionButton, buttons); }
  bool fingers() const override { return true; }
  void finger(int action, int64_t which, double x, double y, double w, double h) override { touch(action, which, x, y, w, h); }
  void scroll(double x, double y, double w, double h, double hs, double vs, int buttons = 0) override;
  void key(int action, double keycode, double meta = 0, const std::string & = "") override { press(action, keycode, meta, 0); }
  void press(int action, double keycode, double meta, int repeat); // repeat: it's held
  void text(const std::string &s) override;
  void uhidCreate(int id, int vendor, int product, const std::string &name, const std::string &descriptor) override;
  void uhidInput(int id, const std::string &report) override;
  void uhidDestroy(int id);
  void backOrScreenOn(int action) override;
  void setClipboard(const std::string &s, bool paste = false);
  void getClipboard();
  void startApp(const std::string &name);
  void resizeDisplay(int w, int h);
  void setDisplayPower(bool on);
  void scanFile(const std::string &path);
  void setTorch(bool on);
  enum Simple { ExpandNotifications = 5, ExpandSettings = 6, CollapsePanels = 7, Rotate = 11, ResetVideo = 17, ZoomIn = 19, ZoomOut = 20 };
  void simple(Simple what);

  struct Camera {
    std::string id, facing;
    std::vector<std::string> sizes;
  };
  static std::vector<Camera> cameras(const std::string &text);
  static void listCameras(Loop &loop, Adb &adb, const std::string &serial, std::function<void(std::vector<Camera>)> done);

  static constexpr const char *kVersion = "5.0.1";
  static constexpr size_t kMost = 64u << 20; // of one frame

private:
  class Wire;
  struct Stream {
    int kind = 0; // 0 video, 1 audio, 2 control
    std::unique_ptr<Wire> wire;
    int step = 0;
    bool first = false;
    uint64_t flags = 0;
    size_t want = 0;
  };
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) mutable { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  void fail(const Why &w);
  bool gone(); // closed while it started: ends that
  void relay();
  void relayFailed(const std::string &why);
  void stopRelay();
  void theirs();
  void ours();
  bool retreat(const std::string &why);
  void taken(int port);
  void endTake();
  void pictured(uint32_t w, uint32_t h);
  void pictured(Frame &&f);
  void forward();
  void server();
  void first(int tries);
  void next();
  void up();
  void read(size_t k);
  bool step(Stream &s, std::string_view b, size_t &at);
  void said(const std::string &piece);
  void close(const Why &w);
  void send(std::string b);
  void log(const std::string &s) { if (h_.log) h_.log("[scrcpy " + scid_ + "] " + s); }

  Loop &loop_;
  Adb &adb_;
  const std::string serial_, scid_;
  const Options o_;
  const Hooks h_;
  std::string jar_, host_, key_; // key_: the relay's
  int port_ = 0, relayPort_ = 0, missed_ = 0, timer_ = 0;
  bool opus_ = false, closed_ = false, videoStarted_ = false, starting_ = false;
  std::optional<std::pair<int, int>> resize_;
  uint32_t width_ = 0, height_ = 0;
  int64_t seq_ = 1;
  std::vector<std::string> said_;
  std::vector<Stream> streams_;
  std::unique_ptr<Wire> trying_;
  std::unique_ptr<Program> server_, relay_;
  Why why_;
  std::function<void(const Why *)> done_;
  // The phone's TwinDesk. apk_: where it is; secret_: TdStream's key; tds_: what receives it, in_: its packets.
  std::string apk_, secret_;
  bool own_ = false, up_ = false;
  std::shared_ptr<void> hear_; // its sound, by the sound lane
  std::shared_ptr<PhoneLine> tds_;
  bool hands_ = false; // the phone listens there too
  uint32_t told_ = 0; // words that went on the control connection
  std::unique_ptr<Packets> in_;
  int64_t newest_ = -1; // the last picture's time: one that comes later the other way is old
  std::optional<std::pair<uint32_t, uint32_t>> size_; // before the next picture, with its setup_
  std::optional<Frame> setup_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
