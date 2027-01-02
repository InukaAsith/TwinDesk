// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share screen with one device, both ways, through TdStream (docs/tdstream.md): pcscreen.cpp and screen.cpp say what is
// wanted, the program core/screen/tdscreen.cpp does it, and the session carries four messages between the two:
//   tds.offer  sharer -> viewer  {session, port, key, width, height}  the sharer's UDP port; the key is new each time
//   tds.answer viewer -> sharer  {session, port}
//   tds.stop   sharer -> viewer  {session}
//   tds.leave  viewer -> sharer  {session, why?}   the line didn't come up, or broke
// An app's window goes the same way, with kind: 'window' and wid in the offer, to who said tds: 1 in papp.policy; its end is
// rtc2.stop, as WebRTC's is. When TdStream finds no way it's WebRTC in the same session.
// Only with a device whose hello or welcome said tds: 1. Older TwinDesks, phones and browsers get WebRTC: sender.cpp out, and
// rtc.* in for the window, as today.
#pragma once
#include "child.h"
#include "pcscreen.h"
#include "screen.h"
#include "screenlook.h"
#include "sender.h"
#include <set>

namespace td {

class Screens {
public:
  struct Hooks {
    std::function<bool()> connected, tds; // tds: it has TdStream too
    std::function<std::string()> address, transport, peerOs, peerName;
    std::function<void(const Json &)> send;
    std::function<PcScreen::Config()> config;
    std::function<bool()> viaRtc; // what's shown here comes through WebRTC (Receive screen's own). May be missing
    std::function<void(std::function<void(bool)>)> field; // has a text field of this computer the keys? It answers, or not at all. May be missing
    std::function<void()> change;
    // These may be missing.
    std::function<void(Json &)> state; // PcScreen's
    std::function<const void *()> screenSocket; // sender.h
    std::function<Json()> ice;
    std::function<bool()> inputAllowed;
    std::function<void(const Json &, const ScreenRect &)> input;
    std::function<void()> inputRelease;
    std::function<bool()> mayTouch; // our mouse and keys over a shown screen go there: not while they cross
    std::function<void()> front;      // its window has the keys, or no longer: has()
    std::function<void(bool)> focus; // a shown screen's window has the keys, or no longer
    std::function<void(const std::string &)> log;
    std::function<void(std::function<void(std::string label, std::string error)>)> sound; // this computer's, to go with the screen: Loopback's
    std::function<void()> soundOff;
    // Of a window's stream (window(), below), as Sender's.
    std::function<void(int session, const std::string &status, const std::string &error)> windowState;
    std::function<void(int session, const Json &)> windowStats;
    std::function<std::string()> kdeCapture; // KdeMoves::binary
    std::function<void(PcScreen::Hooks &)> extend; // this system's virtual monitor, one for all devices: Vdd::join
    std::function<void(const std::string &)> popup; // Wayland: what to choose in the desktop's picker
    std::function<bool()> apps; // a Mac's app windows are open here, or opening
    std::function<void(const Json &)> cut; // what the viewer says of one: `made`, `closed`
    std::function<Json()> playing; // {on, volume}: Receive screen's own (monitor.mute, monitor.volume)
    // Its window. at: where it is, {x, y, w, h, full, whole (maximized)} in the system's pixels, or null: not known.
    std::function<Json(const Json &at)> monitor; // the monitor it's on, or the main one: {w, h} in points, {width, height} in pixels, scale
    std::function<Json()> bounds;                // where it opens: {x, y, w, h}
    std::function<void(const Json &at)> closing; // where it was
    std::function<void(const std::string &)> place; // the sharer's map: which of our monitors it fills
    std::function<bool()> full;                     // does it open in full screen? (a Mac's Receive page)
    std::function<bool()> follows;                  // may it open by itself?
    std::function<std::string(const std::string &, const Json &)> t; // the app's words; missing: nothing lies over the picture
    std::function<Json()> looks;                    // {bar, framegen}: Receive screen's own
    std::function<void(bool)> framegen;             // its button
    std::function<void(const std::vector<std::string> &, const Json &at)> drop; // files dropped on it. at: where in the picture, or null
  };
  // Multi-device: each stream has one of these, `ch` 0 the main one, 1 to 3 the more of our screens there, or theirs here.
  struct Which { int ch = -1; std::string self; };

  Screens(Loop &loop, std::string program, Hooks hooks, Which which = {-1, ""}); // program: where tdscreen is
  ~Screens();

  // From the session (Server's or Link's hooks).
  void welcome();
  void closed();
  void transport() { noTds_ = false, broke_ = 0, pcScreen_.apply(); }
  void message(const Json &m, const void *ws = nullptr); // ws: the connection it came through
  static bool ours(const Json &m); // is it one for message()?

  PcScreen &pcScreen() { return pcScreen_; }
  const std::vector<ScreenDisplay> &displays() const { return displays_; }
  bool looked() const { return knows_; } // it knows them: none is none
  Screen &screen() { return screen_; }
  const Screen &screen() const { return screen_; }
  bool there() const { return bool(viewer_); } // its window's program
  bool shown() const { return window_.there && window_.shown; }
  void keep(); // its window's place, for the next time
  void hide() { if (viewer_) screen_.hide(); } // no picture for it any more
  void cell(double x, double y, int n, int of) { if (viewer_) viewer_->say({{"op", "cell"}, {"x", x}, {"y", y}, {"n", n}, {"of", of}}); } // its part of the monitor that has x, y
  bool has() const { return viewer_ && has_; } // has the other screen's window the keys?
  void full(bool on) { if (shown()) viewer_->say({{"op", "full"}, {"on", on}}); }
  void input(); // `mayTouch` may have changed
  void applyAudio(); // `playing` has changed
  void relook(); // the words, or `looks`, may have
  void dropped(const Json &view); // how the files go (FileDrop::view)
  void findMonitors(std::function<void()> then = nullptr); // and again when they may have changed
  Json view() const;

  // A Mac's apps, cut out of its screen (appmacapps.h): app.windows' list, with titles. The viewer is there for them though it isn't seen.
  void cuts(const Json &list);
  void dress(const Json &m) { if (viewer_ && m) viewer_->say(m); }
  void ensureHidden();
  void appsChanged(); // `apps` may have

  // This computer's apps on the other one (appwindows.h): a window's stream, or a menu's over it.
  int window(const Json &opts); // as Sender::start
  Json engine() const; // what carries the picture now, ours there or theirs here: {codec, encoder}, or null
  void windowsTds(bool on) { windowsTds_ = on; } // it shows them through TdStream too
  void windowInset(int session, const Json &inset) { sender_.inset(session, inset); }
  void windowGeometry(int session, const Json &info) { sender_.windowGeometry(session, info); }
  void windowStop(int session, bool tell = true) { sender_.stop(session, tell); }
  bool windowLive(int session) const { return sender_.live(session); }

private:
  struct Portal; // Wayland's picker
  void source(Json &m, const std::string &id) const; // where a capture gets it
  PcScreen::Hooks pcScreenHooks();
  Sender::Hooks senderHooks();
  Screen::Hooks screenHooks();
  // sharer
  int start(const PcScreen::Start &o);
  void stop(int session, bool tell);
  void sharerSaid(int session, const Json &m);
  void stats(int s, const Json &m);
  void ended(int session, const std::string &status, const std::string &error, bool otherWay = false); // otherWay: at once again, through WebRTC
  void windowSaid(int session, const Json &m);
  void windowAgain(int session, const std::string &why); // its line failed: another try, or WebRTC
  Json windowStart(int session, const Json &opts);
  bool noWay(bool live); // its line failed: true when it's WebRTC from now on
  void toWin(const Json &m);
  bool app(int session) const;
  // viewer
  void openWindow(bool quiet = false);
  void endViewer();
  void touched(const Json &m);
  void letGo();
  void viewerSaid(const Json &m);
  void offer(const Json &m);
  void relay(const Json &m);
  void viewerGone();
  void sayTitle();
  void pressed(const std::string &what);

  static Hooks tagged(Hooks h, int ch);

  Loop &loop_;
  const std::string program_;
  const Hooks on_;
  std::vector<ScreenDisplay> displays_;
  bool knows_ = false, has_ = false;
  std::unique_ptr<Child> finder_, sharer_, viewer_;
  std::vector<std::function<void()>> found_, foundNext_; // who waits for the monitors as they are now
  int sending_ = 0, watched_ = 0; // TdStream's sessions, ours out and theirs in
  Json cuts_ = Json::List{};
  bool quiet_ = false; // the viewer is there for the apps alone
  Json watching_; // WebRTC's in: its session
  ScreenRect rect_;
  struct Sending {
    std::shared_ptr<Child> child; // a menu's is its window's
    bool app = false; // a window, not the screen
    int number = 0;
    Json opts; // through TdStream: what it was started with
    std::string key;
    int n = 0; // which try of it: one before can still be heard of
    bool live = false;
  };
  int children_ = 0, tries_ = 0;
  std::map<int, Sending> windows_; // what sends through WebRTC, and apps' windows either way, by session
  bool live_ = false, audio_ = false; // audio_: the screen that comes has sound
  bool windowsTds_ = false;
  PcScreen::Config config() const; // `config`, and what the viewer chose
  bool wantsRtc_ = false; // the viewer chose WebRTC (its screen.policy)
  bool noTds_ = false; // its packets don't get through here: WebRTC until the next session, or another way to it
  int64_t broke_ = 0; // when its line broke last, after it had come up
  Json out_, in_; // the last stats
  std::pair<int, int> size_; // TdStream's picture, its pictures a second, and lines about it in the log
  int fps_ = 60, told_ = 0;
  std::pair<int64_t, Json> minute_; // its numbers a minute ago
  Screen::Window window_;
  Json at_; // where it is
  ScreenLook look_ = [] { // what lies over its picture
    ScreenLook l;
#ifdef __APPLE__
    l.mac();
#endif
    return l;
  }();
  std::string looked_, lastDrop_;
  int dropShown_ = 0;
  std::string title_;
  bool touch_ = false; // its window sends our mouse and keys
  std::set<std::string> keys_; // held there, as the next
  std::set<int> buttons_;
  std::pair<double, double> last_{0.5, 0.5};
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  std::shared_ptr<Portal> portal_; // none: not on Wayland
  Sender sender_;
  PcScreen pcScreen_;
  Screen screen_;
};

} // namespace td
