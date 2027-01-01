// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone in windows here: {linux,windows,mac}/phoneview.js. Its screen, its apps each on a display of their own, its camera, and
// windows nobody sees that play its sound or its microphone. Which there are, what each says and shows, and what their keys, buttons
// and fingers do on the phone. One for each phone.
//
// A picture or sound never comes through here: PhoneShow hands it to the PhoneWindow from the thread it comes in on. So this may live on
// the main thread; the pointer that crosses to the phone isn't here at all (phonekvm.h).
#pragma once
#include "apppanel.h"
#include "phoneapps.h"
#include "phonekeys.h"
#include "phonelock.h"
#include "scrcpy.h"
#include <array>

namespace td {

// A window with its page or its rail: the shell's (native/screen's viewer). What happens to it goes to PhoneViews::window and said.
class PhoneWindow {
public:
  using Box = phoneapps::Shape::Box;
  virtual ~PhoneWindow() = default; // closes it, without a word
  virtual bool minimized() const = 0;
  virtual bool visible() const = 0;
  virtual bool focused() const = 0;
  virtual bool maximized() const = 0;
  virtual bool full() const = 0;
  virtual bool top() const = 0;
  virtual Box box(bool inside) const = 0; // where it is; without its frame
  virtual void place(const Box &b, bool inside) = 0;
  virtual void ratio(double r, int bar) = 0; // it keeps this shape when it's resized. bar: a height on top that isn't counted (the Mac's)
  virtual void show() = 0;
  virtual void hide() = 0;
  virtual void focus() = 0;
  virtual void restore() = 0;
  virtual void close() = 0;
  virtual void full(bool on) = 0;
  virtual void top(bool on) = 0;
  virtual void send(const std::string &what, const Json &m) = 0; // opts, status, size, netaudio
};

// What a window shows: a Scrcpy, a NativeScreen, an iPhone on a cable, a phone through another computer.
class PhoneShow : public PhoneControl {
public:
  virtual void start(std::function<void(const Scrcpy::Why *error)> done) = 0; // never inside the call; an error too when it's stopped before
  virtual bool byPlace() const { return false; } // keys go by their place: keyCode, not key
  virtual void keyCode(const std::string & /*code*/, bool /*down*/) {}
  virtual bool hardware() const { return false; } // uhid* work
  virtual bool android() const { return true; }   // the phone at the other end
  virtual void press(int action, int keycode, int meta, int repeat) = 0;
  virtual void button(int keycode) { tap(keycode); }
  virtual void simple(int /*Scrcpy::Simple*/) {}
  virtual void setClipboard(const std::string &s, bool /*paste*/) { text(s); }
  virtual void setDisplayPower(bool) {}
  virtual void setTorch(bool) {}
  virtual void resizeDisplay(int, int) {}
  virtual void startApp(const std::string &) {}
  virtual std::string id() const { return ""; }
  virtual std::vector<std::string> lines() const { return {}; } // scrcpy's
  virtual bool pictured() const { return false; }               // its first picture came
};

class PhoneViews {
public:
  enum Os { Linux, Windows, Mac };
  struct Peer {
    std::string id, name, os, transport;
    int session = 0; // another number for each time it connects
    bool up = true;  // authenticated, open, not let go of
  };
  struct Bridge { // PhoneBridge, now
    std::string state, serial, via; // via: "" none, usb, wifi
    bool native = false;            // mirrorVia
    AppPanel::Control control;      // the Mac's
  };
  struct Phone { // what it said of itself: {…}, [{id, name, icon}], [{id, kind}], …
    Json info, apps, users, profiles;
  };
  struct Screen { // the main one
    int w = 0, h = 0; // without the bars
    double scale = 1;
  };
  struct ShowHooks {
    std::function<void(uint32_t w, uint32_t h)> size;
    std::function<void(const Scrcpy::Why &)> closed; // once
    std::function<void()> waiting; // for Start to be tapped there
    std::function<void()> noOpus;  // it can't: it's opened again, raw
  };
  struct Want { // for Hooks::show
    std::string kind; // adb, native, relay, usb
    std::string serial, usb;
    Json options, relay; // as the JavaScript's Session has them
  };
  struct Hooks {
    // {kind, app, title, titleKey, titleName, width, height, inside (that's without its frame), sink, controls}. Its page isn't ready yet: what
    // it's sent is kept here till "loaded".
    std::function<std::unique_ptr<PhoneWindow>(int id, const Json &)> window;
    std::function<std::shared_ptr<PhoneShow>(int id, PhoneWindow &, const Want &, ShowHooks)> show;
    std::function<std::optional<Peer>()> peer;
    std::function<Bridge()> bridge;
    std::function<Phone()> phone;
    std::function<Screen()> screen;
    std::function<PhoneWindow::Box(const PhoneWindow::Box &)> display; // the screen a window is on, all of it
    std::function<void(const Json &)> send;     // to the phone
    std::function<void(const std::string &where, const Json &)> popup; // a text, or {key, vars}
    std::function<std::string(const std::string &text, const Json &vars)> t; // in the person's language
    std::function<void(const Json &phone)> save; // settings.phone
    std::function<void()> change;               // PhoneBridge::views, the page, the Dock's
    std::function<void(int id)> sized;          // its picture is of another size; may be missing
    std::function<void()> focus;                // a window got or lost it, or may hold a side now (blocksEdge)
    std::function<void()> tell, sound;          // the bridge's: what the phone's pages show; where its sound comes from
    std::function<void(int ms, std::function<void(const std::string &serial)>)> waitSerial;
    std::function<void(const std::string &serial, const std::string &line, int ms, Adb::Done)> shell;
    std::function<phonelock::Finger()> finger;
    std::function<void(int control, int keycode)> tap; // the Mac's, through the control session
    std::function<void(int control, bool on)> power;
    // What a window says is first for its rail (its picture saved or recorded, its tray of files). True: it was that's.
    std::function<bool(int id, const Json &)> rail;
    std::function<bool(int id, const std::string &path)> ours; // a file of its tray let go over it
    std::function<void(int id)> gone;                          // a window is
    std::function<std::string(const std::vector<std::string> &paths)> files; // to the phone; what they're called together, "": none went
    // May be missing.
    std::function<void(std::function<void()>)> wifi; // on Bluetooth: Wi-Fi first, then that. A screen or an app is opened through it
    std::function<bool()> gate;                 // false: closed while away (phonestate.js)
    std::function<bool(const Json &)> noAdb;    // it opens that once wireless debugging is up
    std::function<Json(const std::string &phone)> cable; // {relay} or {udid, control}: where an iPhone's cable is
    std::function<void(const std::string &udid)> usbScreen; // its stream is wanted here: there's one for each
    std::function<void(std::function<void(const Json &)>)> iphones; // on our cables: [{id, name, control}] (the Mac's)
    // Linux: that window can't decode an iPhone's HEVC, H.264 from now on (phonepicture.h). ended: why there's no more. False: it does already.
    std::function<bool(int id, std::function<void(const std::string &why)> ended)> h264;
    std::function<bool()> vcam;                 // the virtual camera is there
    std::function<void(const std::string &)> log;
  };
  PhoneViews(Clock &clock, Os os, Json settings, Hooks h, bool wayland = false);
  ~PhoneViews();
  PhoneViews(const PhoneViews &) = delete;
  PhoneViews &operator=(const PhoneViews &) = delete;

  // What's asked for here.
  void openScreen();
  void openIosScreen() { openIos("", "", 0, 0); }
  void openCamera(const Json &o); // {facing, quality, size, show, do}
  void openApp(const std::string &key, const std::string &name = "");
  void openNotified(const std::string &key, const std::string &name); // its notification was clicked
  Json options(const std::string &kind, const Json &extra = Json()) const; // sessionOpts
  void openRelay(const Json &relay); // {host, id, os, name}
  bool openCable(const std::string &phone, const std::string &name); // false: it isn't on one
  void screenAct(const std::string &key); // rotate, screenPower
  void close(int id);
  void closeAway(); // the phone went: its screen, apps and camera (phonestate.h), not one through a cable or of another computer
  void closeAll();
  void quit() { quitting_ = true; } // a camera's window closes now too

  // What the bridge asks for.
  void sound(bool on);
  void mic(bool on, const std::string &out);
  void netSound(bool on);
  void netMic(bool on, const std::string &out);
  void netAudio(const Json &m);
  void netMicAudio(const Json &m);

  // What happens around it.
  void message(const Json &m); // phone.activeApp, awake, camera, mirror
  void closed();               // the phone's session is
  void bridged();              // the bridge changed
  void settings(Json s) { s_ = std::move(s); }
  void applyOpts();            // its switches changed
  void applyControls();        // Windows': the side panel or the bar
  void panelPreferenceChanged(); // the Mac's: keepPanelOff

  // The windows'. shown (ready to be), loaded, focus, blur, moved, resize, resized, minimize, restore, show, close, closed. False: it's not to
  // close, it's hidden.
  bool window(int id, const std::string &what);
  void said(int id, const Json &m);
  void dropped(int id, const Json &paths);

  // What there is.
  Json list() const;
  bool focused() const;
  bool blocksEdge(const std::string &side) const; // several devices: the pointer stays, as it may be in a window that reaches that side
  Json cameraState() const;
  bool nativeScreenSound() const, screenWithSound() const;
  bool anyAdb() const; // one goes through adb: it isn't let go of
  const std::string &activeApp() const { return active_; }
  Json all() const; // for plugins: those that show something, as phoneview.js' views are
  bool a11y() const { return a11y_; }
  std::shared_ptr<PhoneShow> usbSession(const std::string &udid) const; // so a second stream isn't opened

private:
  struct View {
    int id;
    std::string kind, app, title, sink, usb, facing, error;
    bool native = false, net = false, hidden = false;
    Json relay, options; // options: the last start's
    std::unique_ptr<PhoneWindow> win;
    bool gone = false, ending = false, started = false, ready = false, shaped = false, screenOff = false, torch = false, swiping = false, resuming = false, keepOff = false;
    std::shared_ptr<PhoneShow> show;
    phonekeys::HidKeyboard hid; // on that show
    phonekeys::Type type;
    android::KeyState keys;
    std::set<std::string> eaten;
    std::optional<std::pair<uint32_t, uint32_t>> size, display;
    std::optional<phoneapps::Shape> shape;
    std::pair<int, int> chrome{0, 0};
    std::vector<std::pair<std::string, Json>> queue;
    std::string pendingSwipe;
    int shown = 0, flips = 0, moveTimer = 0, fitTimer = 0, swipeTimer = 0, tries = 0;
    int64_t fitAt = 0;
    std::optional<std::pair<int, int>> fitted;
    double ratio = 0;
    AppPanel::Held panel, frame; // frame: dark once this window has drawn its app
  };
  using V = std::shared_ptr<View>;
  using Why = Scrcpy::Why;
  using Done = std::function<void(const Why *error)>;
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) mutable { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  const Json &phone_() const { return s_["phone"]; }
  bool on(const char *what) const { const Json &x = phone_()[what]; return x.kind() != Json::Bool || x; } // unless switched off
  bool hiddenKind(const View &v) const { return v.kind == "sound" || v.kind == "netsound" || v.kind == "mic"; }
  V find(const std::function<bool(const View &)> &f) const;
  V kind(const char *k) const { return find([k](const View &v) { return v.kind == k; }); }
  bool live(const View &v) const { return !v.gone && v.size && v.show && !v.show->closed(); }
  bool here(const V &v) const;
  std::string word(const std::string &text, const Json &vars = Json()) const { return h_.t(text, vars); }
  Json cameraOptions(const std::string &facing, const Json &size = Json()) const;
  Json app(const std::string &key) const;
  std::pair<int, int> chrome() const;
  std::string controls() const { return phone_()["controls"].is("side") ? "side" : "top"; }
  Json opts(const View &v) const;
  void sendOpts();

  void screenNow();
  void appNow(const std::string &key, const std::string &name);
  V open(Json o); // {kind, app, title, titleKey, titleName, width, height, opts, hidden, sink, native, net, relay, usb}
  void openIos(const std::string &title, const std::string &titleKey, int w, int h);
  void front(View &v);
  void send(View &v, const std::string &what, Json m);
  void notified();
  void camDo(View &v, const std::string &what);
  void flip(const V &v, const std::string &facing);
  void flipTry(const V &v, const std::string &facing, int token, int attempt);
  void start(const V &v, Json options, Done done);
  void begin(const V &v, Json options, const std::string &serial, Done done);
  void beginMac(const V &v, Json options, const std::string &serial, Done done);
  std::shared_ptr<PhoneShow> make(const V &v, const Json &options, const std::string &serial);
  void startApp(const V &v, const std::shared_ptr<PhoneShow> &s, const std::string &serial, const std::string &maker, std::function<bool()> live);
  void showUnlock(View &v);
  void darkAfterFrame(const V &v, const std::shared_ptr<PhoneShow> &s, AppPanel::Held panel, AppPanel::Live live, std::function<void(bool)> done);
  void resumeDark(const V &v);
  void releasePanel() { if (panel_.release()) sendOpts(); }
  void resized(const V &v);
  void fit(View &v, bool keepHeight);
  void input(const V &v, const Json &m);
  void key(const V &v, const Json &m);
  bool special(const V &v, const std::string &code, bool down);
  void swipe(const V &v, const std::string &dir);
  void swipeStep(const V &v, const std::shared_ptr<PhoneShow> &s, int64_t from, std::array<int, 6> way);

  Clock &clock_;
  const Os os_;
  const bool wayland_;
  Json s_;
  const Hooks h_;
  AppPanel panel_;
  std::vector<V> views_;
  static int next_;
  std::string active_; // the app in front on the phone, as its Accessibility says
  bool a11y_ = false, quitting_ = false;
  int camMax_ = 0, shows_ = 0;
  struct Notified {
    std::string key, name;
    int64_t at;
    bool unlocked = false, answered = false;
  };
  std::shared_ptr<Notified> notified_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
