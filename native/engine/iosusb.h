// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's or iPad's screen over its USB cable, no app needed on it: shared/iosusb.js. From iOS 27 ios-control's helper does it (the
// device's own H.265, and input); before that, or when it can't, macOS's own capture through mac-helper, the picture only. Both say what
// happens as JSON on stderr and send scrcpy's packets on stdout.
#pragma once
#include "program.h"
#include "sharedshow.h"

namespace td {

struct IosDevice {
  std::string id, name, model;
  std::optional<bool> control; // from usbmuxd: whether it takes input (iOS 27). Not there: macOS's capture names it, by an id of its own
};

struct IosPlaces {
  std::string control, capture; // the two programs; capture: "" but on a Mac
  static IosPlaces here(const std::string &app); // the folder with ios-control/ and mac-helper/ in it
};

struct IosRun { // how they're run
  struct One {
    virtual ~One() = default; // ends it
    virtual void write(std::string b) = 0;
    virtual void letGo() = 0; // its stdin closes: it ends by itself
    virtual void end() = 0;
  };
  struct Heard {
    std::function<void(const std::string &)> out, err; // each piece as it comes
    std::function<void(int code, const std::string &never)> done; // never: why it couldn't be started. code -1: it was ended
  };
  std::function<std::shared_ptr<One>(std::vector<std::string> command, Heard)> start;
  std::function<void(std::vector<std::string> command, int ms, std::function<void(bool ok, const std::string &out)>)> ask; // execFile
  static IosRun real(Loop &loop);
};

class IosUsb { // the devices on the cable, and what every session needs
public:
  IosUsb(Clock &clock, IosPlaces places, IosRun run, std::function<void(const std::string &)> log) : clock(clock), places(std::move(places)), run(std::move(run)), log(std::move(log)) {}
  ~IosUsb();
  IosUsb(const IosUsb &) = delete;
  IosUsb &operator=(const IosUsb &) = delete;

  void list(std::function<void(std::vector<IosDevice>)> done); // now: on a Mac without the helper it takes two seconds
  void watch(std::function<void(std::vector<IosDevice>)> change); // as they come and go. Once; never without the helper

  Clock &clock;
  const IosPlaces places;
  const IosRun run;
  const std::function<void(const std::string &)> log;
  std::string ddi; // where Apple's developer disk image is (iosmesh.h), for the sessions that begin from now on

private:
  void again();
  std::function<void(std::vector<IosDevice>)> change_;
  std::shared_ptr<IosRun::One> watch_;
  std::string buf_;
  int timer_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class IosUsbScreen final : public SharedShow {
public:
  struct Options {
    std::string id; // "": the first
    std::optional<bool> control; // as IosDevice has it
    int maxSize = 0, videoBitRate = 0;
  };
  static Options options(const PhoneViews::Want &w);
  IosUsbScreen(IosUsb &usb, Options o, PhoneViews::ShowHooks h = {}, ShowTo to = {});
  ~IosUsbScreen() override;

  void start(std::function<void(const Scrcpy::Why *)> done) override;
  void stop() override { shutNow("stopped"); }
  bool controlled() const { return controlled_; } // it takes input
  bool android() const override { return false; }
  const std::string &config() const override { return config_; }
  bool byPlace() const override { return true; }

  // One finger: the mouse (-2 the window's left button, -1 its own pointer), or a touch here.
  void touch(int action, int64_t pointer, double x, double y, double w, double h, double = 1, int = 0, int = 0) override;
  void mouse(int action, double x, double y, double w, double h, int, int) override { touch(action, -1, x, y, w, h); }
  void scroll(double x, double y, double w, double h, double hs, double vs, int = 0) override; // a short drag from the pointer
  void keyCode(const std::string &code, bool down) override; // the device's own layout says what it types
  void key(int, double, double = 0, const std::string & = "") override {}
  void press(int, int, int, int) override {}
  void button(int keycode) override; // Android's: home, power, volume; recents is home twice
  void text(const std::string &s) override; // key by key, as a US keyboard
  void setClipboard(const std::string &, bool) override {}
  void backOrScreenOn(int) override {}
  void uhidCreate(int, int, int, const std::string &, const std::string &) override {}
  void uhidInput(int, const std::string &) override {}
  void simple(int what) override;

private:
  using Done = std::function<void(const Scrcpy::Why *)>;
  struct Run { // one of the programs
    std::shared_ptr<IosRun::One> one;
    Done done; // till it started
    bool control = false, begun = false;
    std::string error, line;
    Packets in;
  };
  void begin(bool control, Done done);
  void heard(const std::shared_ptr<Run> &r, const std::string &b);
  void shutNow(const std::string &why);
  void cmd(const Json &m);
  void wheel();
  void drag(int step, std::pair<double, double> from, std::pair<double, double> to);

  IosUsb &usb_; // it may be gone before this is, once this is closed
  Clock &clock_;
  const Options o_;
  std::shared_ptr<Run> run_;
  bool controlled_ = false;
  std::optional<int64_t> finger_;
  struct Wheel {
    double hs, vs, x, y;
  };
  std::optional<Wheel> wheel_;
  int wheelTimer_ = 0;
};

} // namespace td
