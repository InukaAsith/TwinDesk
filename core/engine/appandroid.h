// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An Android phone in TwinDesk without Node.js: wireless debugging (adb.h, phonebridge.h), its screen, apps, camera and sound in windows
// (phoneview.h, today's page in the shell's window), the mouse and keyboard on it (phonekvm.h, on input's thread), its screen without
// wireless debugging (ownscreen.h), and what it says of itself. An iPhone's screen and microphone go through it too.
#pragma once
#include "androidfull.h"
#include "appphone.h"
#include "apppart.h"
#include "disk.h"
#include "http.h"
#include "iosusb.h"
#include "mirrorsave.h"
#include "phonebridge.h"
#include "phonekey.h"
#include "phonehub.h"
#include "phonemanage.h"
#include "phonepicture.h"
#include "phoneshow.h"
#include <atomic>

namespace td {

class Child;
class AppAndroid {
public:
  using Back = std::function<void(const Json &m, const std::string &id)>; // KvmInput's Bridge
  struct Hooks {
    std::function<void(const char *kind, const Json &text)> popup;
    std::function<void(const std::string &text)> copied;   // the phone did
    std::function<void(const std::string &png)> picture;   // onto the clipboard
    std::function<void(const std::vector<std::string> &)> files; // to the phone
    std::function<void(const std::string &id)> connect;    // asks it to come back
    std::function<bool()> gate; // false: its windows stay closed, it isn't near
    std::function<void(std::function<void()>)> wifi;       // Wi-Fi first, on Bluetooth
    std::function<void()> focus;                           // blocked() may be another
    std::function<void()> drivable;                        // … and drivable()
    std::function<void(std::function<void()>)> input;      // on input's thread; dropped when that's over
    std::function<bool()> vcam;                            // the virtual camera is ready
    std::function<std::string(const std::string &id)> wired; // its serial on the USB cable its session goes through, or ""
    std::function<std::weak_ptr<AppPhone::Tray>(AppPhone::Tray::Window)> tray; // the strip of files of one of its windows
    std::string version;
    std::string self; // this computer's id
    std::string tdscreen; // the program, for a phone's own screen (phonetake.h). "": none
    // Several devices (iosmesh.h, androidrelay.h). May be missing.
    std::function<Json(const std::string &phone)> cable; // whose cable a phone is on: {relay: {host, id, os}} or {udid, control}
    std::function<void(const std::string &udid)> usbScreen; // its window opens here: there's one stream for each
    std::function<void(const char *what, int win, const Json &)> plugins; // for plugins' layers over its windows: windows, size, loaded, said {key, m}
    std::function<std::string(const std::string &)> text; // in the page's language
    std::function<void(const Json &)> manages; // settings.phone.manageApps is this now
    std::function<Disk &()> disk;
    std::vector<std::string> launcher; // Windows: what opens TwinDesk, for a shortcut or the taskbar
    std::string menu;                  // … and Start › TwinDesk Apps, its folder
    std::function<void(const std::string &key, const std::string &name)> dock; // the Mac's Add to Dock
    std::function<std::shared_ptr<PhoneShow>(const Json &relay, PhoneViews::ShowHooks, ShowTo)> relay; // a RelayScreen, always. Its pictures are handed on from the main thread
  };
  // Adb is one for every phone.
  struct Shared {
    Shared(Loop &loop, const std::filesystem::path &app, std::function<void(const std::string &)> log);
    ~Shared();
    std::unique_ptr<Adb> adb;
    std::unique_ptr<AdbUse> use;
    std::vector<std::pair<std::weak_ptr<bool>, std::function<void()>>> found; // it's known now whether it's there
    std::shared_ptr<bool> alive = std::make_shared<bool>(true);
    IosUsb &iphones(); // on our cables; made when first asked for
    std::function<std::unique_ptr<IosUsb>()> cables;
    std::unique_ptr<IosUsb> usb;
    std::unique_ptr<ShowThread> shows; // the last: it ends first
  };
  AppAndroid(AppPart part, Hooks h, std::shared_ptr<Shared> shared);
  ~AppAndroid(); // letGo() first
  AppAndroid(const AppAndroid &) = delete;
  AppAndroid &operator=(const AppAndroid &) = delete;

  // Input's thread: what the crossing says to the phone. Made once.
  Back hand(Loop &loop, Back back);
  void letGo(); // what's on input's thread goes, there

  void welcome(const AppPeer &p);
  void closed();
  void transport();
  bool message(const Json &m); // true: it was for this
  void settings(); // they changed
  void vcam(); // it's ready, or not any more
  void chose(const Json &partial, bool shown = true); // … by the phone's own pages; shown: it's this one they're about
  bool request(const HttpServer::AskedPtr &a); // a phone's own screen comes this way
  static bool pictures(OwnScreens &all, const HttpServer::AskedPtr &a, const std::shared_ptr<bool> &alive); // … or another computer's phone's; alive: `all` is
  bool asked(const HttpServer::AskedPtr &a) const; // … and it's this one's

  bool call(const std::string &name, const Json &args); // what the page asks for
  bool waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer);
  void notified(const Json &m); // a notification of its was clicked: {app, appName}
  Json view(Json o) const; // the phone's part of the page's state
  Json brief(Json o) const; // a line of it, for a list of phones
  bool tdStream() const; // a window of its is open, with its picture over TdStream
  bool drivable() const { return drivable_; } // the mouse can go there now
  std::string ready() const; // its serial while wireless debugging or the cable reaches it, or ""
  void shell(const std::string &line, int ms, Adb::Done done); // through that
  Json told() const; // for Debug: {info, bridge: {state, message}}
  std::unique_ptr<Program> screenshot(Program::Options o, Adb::Done done); // its screen, while it's ready
  std::unique_ptr<PhoneHub::Sound> sound(std::function<void()> change, std::function<std::string()> serial); // a call's, heard and spoken here, on the phone that's named. Gone before this is
  Json qr() const { return qrState_; }
  PhoneBridge *bridge() const { return bridge_.get(); } // for the parts that go through wireless debugging themselves
  Adb *adb() const { return adb_; }
  Json assets() const { return Json{{"wallpaper", wallpaper_}, {"apps", apps_}}; }
  void closeAway() { views_->closeAway(); }
  // Plugins' (shared/plugin-phonewindow.js): its windows, and what runs in the page of one. win: PhoneViews' number.
  Json windows() const { return views_->all(); }
  const std::string &front() const { return views_->activeApp(); }
  void openApp(const std::string &key, const std::string &name) { views_->openApp(key, name); }
  void openScreen() { views_->openScreen(); }
  bool has(int win) const { return windows_.count(win); }
  bool loading(int win) const;
  void input(int win, const Json &m) { views_->said(win, m); }
  void layer(int win, const Json &m);
  void run(int win, int world, const std::string &code, std::function<void(bool ok, const Json &)> then);
  void css(int win, const std::string &key, const Json &css);
  void openRelay(const Json &relay) { if (h_.relay) views_->openRelay(relay); } // another computer's phone: {host, id, os, name}
  Json opened() const { return views_->list(); }
  bool openCable(const std::string &phone, const std::string &name) { return views_->openCable(phone, name); }
  std::shared_ptr<SharedShow> usbSession(const std::string &udid) const { return std::dynamic_pointer_cast<SharedShow>(views_->usbSession(udid)); } // IosMesh's borrow
  // AndroidRelay's: its screen for another computer. Its pictures come on the main thread.
  void hold(bool on) { if (bridge_) bridge_->relayHold(on); }
  std::string why() const { return bridge_ ? bridge_->setupView()["message"].s() : ""; }
  std::shared_ptr<PhoneShow> relayed(PhoneViews::ShowHooks h, ShowTo to);
  std::set<std::string> blocked() const; // the sides a phone's window in front reaches: the pointer stays

private:
  struct Hand;
  struct Window;
  PhoneBridge::Peer peer(const AppPeer &p) const { return {p.deviceId, p.name, p.os, p.address, p.ble ? "ble" : "ip", session_}; }
  void info(const Json &m);
  void reset();
  void sessionOver(int n); // a control session is: its phone may rest
  void changed();
  std::shared_ptr<PhoneShow> show(int id, const PhoneViews::Want &w, PhoneViews::ShowHooks h);
  void install(const Json &paths);
  void installNext();
  void qrCode(bool on);
  bool rail(int id, const Json &m);
  void tray(int id, const Json &m);
  MirrorSave &keeps();
  void popup(const char *kind, const Json &text) { h_.popup(kind, text); }
  // Windows: a phone's app on its own in the taskbar and in Start, which open it
  Json app(const std::string &key) const;
  Json start(const std::string &key) const; // {target, args}
  void icon(const std::string &key, std::function<void(const std::string &file)> then, std::function<void()> first = {});
  void details(Window &w, const std::string &key, const std::string &name);
  void pin(const std::string &key, const std::string &name);

  const AppPart p_;
  const Hooks h_;
  const std::shared_ptr<Shared> shared_;
  Adb *const adb_;
  AdbUse *const use_;
  OwnScreens natives_;
  std::unique_ptr<PhoneKey> finger_; // Windows Hello opens it
  std::unique_ptr<PhoneBridge> bridge_;
  void soundLane(const Json &m);
  std::unique_ptr<Child> lane_; // plays its sound
  std::string laneNow_;
  std::unique_ptr<PhoneViews> views_;
  std::unique_ptr<AdbQr> code_;
  Json qrState_;
  std::map<int, Window *> windows_;
  std::map<int, std::weak_ptr<AppPhone::Tray>> trays_;
  std::shared_ptr<Hand> hand_; // input's thread's
  std::map<int, std::string> using_; // the control sessions' phones
  PhoneKvm::State state_;
  int session_ = 0;
  bool drivable_ = false;
  Json info_, state0_, apps_ = Json::List{}, profiles_ = Json::List{}, users_ = Json::List{}; // state0_: adb.state
  std::string wallpaper_, of_;
  int assets_ = 0;
  std::unique_ptr<AndroidFull> full_;
  std::unique_ptr<MirrorSave> keeps_; // with the first picture
  struct {
    std::vector<std::string> left, failed;
    std::string why, first;
    size_t total = 0, done = 0;
    bool on = false;
  } apks_;
  std::vector<std::function<void()>> profiled_; // who asked for the profiles' apps
  std::unique_ptr<PhoneManage> manage_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
