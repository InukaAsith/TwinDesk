// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The mouse and keyboard going from one computer to another, several devices: {linux,windows,mac}/mesh/kvm.js. At home,
// driving a device, or driven by one (`partner`). It lives on Input's thread (input.h), and so do its layout and its helper:
// a hook never waits for the main thread, it leaves things for it (Input::tell) and answers from what it was told before.
// engine/test/kvm.js holds it against the three.
#pragma once
#include "keys.h"
#include "kvmparts.h"
#include "lane.h"
#include "layoutsync.h"
#include "moves.h"
#include "portals.h"
#include "presets.h"

namespace td {

class MeshKvm {
public:
  enum Os { Mac, Win, Linux };
  enum Mode { Home, Driving, Driven };
  struct Peer { // a device whose session is up, or was
    std::string id, name, os;
    bool connected = true, ble = false; // ble: its session runs through Bluetooth
    bool mesh = true;   // false: an app for one device
    bool dialled = false; // it called us
    LanePtr lane;
  };
  struct Drag { // files that go over an edge with the pointer
    std::string id;
    int count = 0, files = 0;
    double bytes = 0;
  };
  struct Hooks {
    std::function<void(const std::string &id, const Json &m)> send; // on the session
    std::function<void(const Json &kvm)> save; // settings.kvm, changed here
    std::function<void(const std::string &id)> select; // another device is the selected one now
    std::function<bool(const std::string &id, bool out)> allowed; // the pair's Mouse and keyboard: out, we drive it
    std::function<void(const std::string &id, bool on)> busy; // its link is asked all the time whether it's there
    std::function<double(const std::string &id)> heard; // when it last said something, on any clock
    std::function<double(const std::string &id)> queued = [](const std::string &) { return 0; }; // bytes waiting for its link
    std::function<double()> bleQueued = [] { return 0; };

    // The helper. done: later, never inside the call; false: with what went wrong.
    std::function<void(const std::string &cmd, Json args, int ms, std::function<void(bool, const Json &)> done)> request;
    std::function<void(const std::string &cmd, Json args)> helper;
    std::function<void(double dx, double dy)> inject; // one summed move
    std::function<std::function<bool(double, double)>()> direct; // the same from any thread, without this one; may be missing, or give none

    // A phone driven from here (phone-bridge.js).
    std::function<bool(const std::string &id)> phoneOf = [](const std::string &) { return false; };
    std::function<bool(const std::string &id)> phoneReady = [](const std::string &) { return true; };
    std::function<void(const Json &m, const std::string &id)> phone;

    // Files. prepare looks at no disk: this is the mouse's thread.
    std::function<std::optional<Drag>(const std::vector<std::string> &paths, const std::string &to)> prepare;
    std::function<void(const Drag &)> begin; // right after kvm.take or kvm.home
    std::function<void(const std::string &id)> unsent; // home before the button was let go: they don't go
    std::function<bool(const std::string &id)> takesDrags; // the Mac's: it wants them
    std::function<bool()> dragSides = [] { return false; }; // the Mac's: someone does, and our switch is on
    std::function<Drag()> carried = [] { return Drag(); }; // the other device's drag that's here; id empty: none
    std::function<void()> dragHere;    // the Mac's: we were taken with one
    std::function<void()> dragPlaced;  // … and the pointer is where it came in
    std::function<void(const std::string &from)> dragBack; // one comes with the pointer that came home
    std::function<void()> dragCancel;  // Escape
    std::function<void()> dragDrop;    // the button was let go of here
    std::function<void()> dragGone;    // not driven any more

    std::function<bool(const std::string &side)> blocked = [](const std::string &) { return false; }; // a phone's window in front reaches it
    std::function<bool(const Json &ev)> fileKeys = [](const Json &) { return false; }; // copy and paste of files, among the keys while driving
    std::function<void()> fileKeysReset = [] {};
    std::function<void()> clipboard; // what was copied goes along
    std::function<void(const Json &ev, const std::string &to)> moveWindow; // a window held with the move key went over
    std::function<void(const Json &)> flick, strip; // shared/flick.js
    std::function<void(Side side, bool leaving)> flash; // Linux's crossing animation
    std::function<void()> releaseInput; // the Mac's: what a viewer pressed here
    std::function<Json()> accel = [] { return kNone; }; // Linux's: the desktop's mouse acceleration
    std::function<void(const std::string &arg)> missionControl; // the Mac's
    std::function<void(std::function<void()> none)> launcher;   // the Mac's Apps or Launchpad; none: it has neither

    std::function<void()> change; // the view
    std::function<void(bool on, bool here, bool ble)> linked; // the big card
    std::function<void(bool on, Mode)> lock;
    std::function<void(Mode, Mode was)> where;
    std::function<void(const std::string &)> log;
  };
  struct Options {
    Os os = Linux;
    std::string self;
    Json settings; // kvm, keys and files of them, checked
    std::string selected;
    std::function<void(std::function<void()>)> soon;  // after what's running now
    std::function<void(std::function<void()>)> later; // after everything that came in with this
    std::function<bool()> flickOff = [] { return false; };
    bool dockSwipes = true;   // the Mac's: it takes made-up swipes (before macOS 27)
    bool gestureKeys = false; // the Mac's: gestures as keys
  };
  MeshKvm(Clock &clock, LayoutSync &layout, Options o, Hooks h);
  ~MeshKvm();
  MeshKvm(const MeshKvm &) = delete;
  MeshKvm &operator=(const MeshKvm &) = delete;

  // What happens around it.
  void up(Peer p);
  void down(const std::string &id);
  void transport(const std::string &id, bool ble);
  void selected(const std::string &id);
  void forget(const std::string &id);
  void settings(Json s);
  void config(); // something it asks for changed (files wanted, a phone's window in front, acceleration)
  void layoutChanged();
  void message(const Json &m, const std::string &from); // kvm.*, k.*, drag.policy; a phone's too, from phone()
  void helperReady(bool started = true); // false: it was running before us
  void helperExit();
  void helperEvent(const std::string &name, const Json &m);
  void dragDone(const std::string &id); // the Mac's: our files were taken or dropped

  // What the person asks for.
  void setShared(bool on);
  void setLinked(bool on, bool tell = true, bool card = true);
  void setLinkedFor(const std::string &id, bool on);
  void setLocked(bool on, bool tell = true);
  void toggleLock();
  bool setPortals(const Json &rules, const std::string &peer);
  bool jumpTo(const std::string &id, const Json &to = Json());
  void home();
  bool passing() const { return bool(sub_); } // what drives us goes on to a phone of ours
  void shutdown();

  Mode mode() const { return mode_; }
  const std::string &partner() const { return partner_; }
  bool keyboardOnly() const { return keyboardOnly_; }
  bool linked() const;
  bool paused() const { return pausedFor(selected_); }
  bool locked() const { return locked_; }
  bool peerDrags() const { return takes(selected_); }
  double laneRtt() const { return lanes_.rtt(); } // -1: no lane up
  LanePtr laneOf(const std::string &id) const { const Peer *p = peer(id); return p ? p->lane : nullptr; } // null: none
  std::optional<Json> flickTo(const std::string &side, double at) const;
  std::optional<WindowTo> windowTo(const std::string &side, double offset) const; // Linux's
  Json view();
  PresetInput &presets() { return presets_; } // Keyboard › Key presets records a shortcut with it

private:
  struct Take {
    std::vector<std::string> paths;
    Json at, flags;
  };
  struct Sub { // driven by a computer, its input goes on to a phone through our own bridge
    std::string to;
    Side side = NoSide;
    double route = 0;
    bool viaTake = false;
  };
  struct Way { // a portal of the driver's that leads back
    std::string id;
    Json target, modifiers;
  };

  const Json &k() const { return s_["kvm"]; }
  void set(const char *key, Json v) { s_.ref("kvm").set(key, std::move(v)); }
  void setLinkedBy(const std::string &id, bool on);
  void save() { h_.save(k()); }

  const Peer *peer(const std::string &id) const;
  bool up(const std::string &id) const;
  Ids connected() const;
  std::string osOf(const std::string &id) const;
  std::string nameOf(const std::string &id) const;
  std::string them(std::string text, const std::string &id);
  bool bleTo(const std::string &id) const;
  bool pausedFor(const std::string &id) const;
  bool onBle() const { return bleTo(selected_); }
  bool linkedFor(const std::string &id) const;
  bool canDrive(const std::string &id) const;
  bool reaches(const std::string &id) const; // …whatever the mouse's and keyboard's switches say
  bool isPhone(const std::string &id) const;
  bool bridged(const std::string &id) const { return !id.empty() && h_.phoneOf(id); }
  Side sideTo(const std::string &id) const; // the side that leads there
  bool select(const std::string &id);
  void send(const std::string &id, const Json &m) { h_.send(id, lanes_.cross(id, m)); }
  void setBle(bool on);
  void bleCheck(const std::string &id);
  void linkedNow(bool on, bool tell, bool ble = false) { h_.linked(on, tell, ble); }

  LayoutSync::EdgeConfig edges() const;
  bool takes(const std::string &id) const;
  bool dragsOut(const std::string &id) const;
  bool flicks(const std::string &id) const;
  Json flickSides(const std::vector<Side> &cross) const;
  std::string whyNot(const std::string &id, bool paths) const;
  void configMac();
  void tapError(const Json &e);

  Json mine() const { return theirs(o_.self); }
  Json theirs(const std::string &id) const;
  Ids portalPeers() const;
  Json rulesFor(const std::string &id) const;
  Json resolvedFor(const std::string &id);
  Json portalList();
  Json portalView();
  Json remoteSources();
  Json exits(const std::string &id) const;
  std::vector<Way> ways(const Json &v, const Json &target) const;
  void checkPortals();
  void onPortal(const Json &m);
  void portalTake(const Json &m, std::function<void(const Json &target)> done);

  void onEdge(const Json &m);
  void take(Json where, const std::string &id, const std::string &back = "", const Take &t = {});
  void takeMac(Json where, const std::string &id, const Take &t);
  void clearAccept();
  void selectBack();
  void release(const std::string &message);
  void goHome(const std::string &message, bool tell = false);
  void drive(const Json &m);
  void driveMove(double dx, double dy);
  void driveEvent(const Json &m);
  void onInput(const Json &ev);
  void onHotkey();
  bool lockKeyHere(const Json &ev);
  bool movesBle() const { return bleTo(partner_) && !bridged(partner_); }

  void onTake(const Json &m, const std::string &from);
  void onTakeMac(const Json &m, const std::string &from);
  void onHome(const Json &m, const std::string &from);
  void onHomeMac(const Json &m, const std::string &from);
  void onNext(const Json &m, const std::string &from);
  void onLink(const Json &m, const std::string &from);
  void onOldLayout(const Json &m, const std::string &from);
  void armReturn();
  void onReturn(const Json &m);
  void wire(const Json &m, const std::string &from);
  void input(const Json &m, const std::string &from);
  void inputMac(const Json &m, const std::string &from);
  void injectEv(const Json &ev);
  void laneMove(double dx, double dy, const std::string &from);
  void gesture(const Json &m, const std::string &from);
  bool canRelay(const std::string &to) const;
  void relayTo(const std::string &to, Side side, double offset, bool viaTake = false);
  void relayBack(std::optional<double> offset);
  void endRelay();
  void sendHome(std::optional<double> offset, const std::string &message = "", Side side = NoSide, const Json &drag = Json(), const Json &portal = Json());
  void drivenHome(const std::string &message, bool clip = true, bool drag = true);
  void linkLost(const std::string &message);
  void emergency();
  void setMode(Mode mode, const std::string &message);
  void silenceCheck();
  void note(const std::string &message) { message_ = message, h_.change(); }
  void flash(Side side, bool leaving);
  void every(int &timer, int ms, std::function<void()> fn);
  void log(const std::string &s) { h_.log(s); }
  HelperCalls calls();

  Clock &clock_;
  LayoutSync &layout_;
  const Options o_;
  const Hooks h_;
  const bool mac_, win_;
  std::shared_ptr<int> alive_ = std::make_shared<int>();
  Json s_;
  std::vector<Peer> peers_; // as they came

  Mode mode_ = Home;
  std::string partner_, selected_, selBack_, busy_, message_, lastName_;
  Silence silent_;
  double route_ = 0, peerRoute_ = 0, subRoute_ = 0;
  std::optional<Sub> sub_;
  bool keyboardOnly_ = false, locked_ = false, dragPending_ = false, drivenMouse_ = false, flags_ = false;
  int64_t lockAt_ = 0;
  int accept_ = 0, keepalive_ = 0, silence_ = 0;
  std::optional<Drag> dragOut_;
  std::vector<std::string> dragPaths_;
  std::map<std::string, bool> dragPolicy_;
  std::optional<bool> sentPolicy_;
  std::optional<std::string> sidesKey_, dragKey_;
  Json tapError_;
  Side leftBy_ = NoSide, returnSide_ = NoSide, viaSide_ = NoSide;
  std::optional<WheelScale> wheel_;
  bool wheelLines_ = false;

  bool portalHelper_ = false, localPortals_ = false; // the helper's
  std::map<std::string, std::pair<std::string, Json>> portalIds_; // the helper's name for it: whose, and the rule
  Json portalReturn_; // driven, come in through a portal: its end here
  std::string portalId_;
  std::vector<Way> ways_, exits_; // through it; beside the edges
  int pendingPortal_ = 0, portalAsked_ = 0;

  KvmMoves moves_, injectMoves_;
  LaneMesh lanes_;
  KeyLayout keys_;
  PresetInput presets_;
  LockKey lockKey_;
  JumpKeys jumps_;
  CapsSync caps_;
  kvmpart::Gestures gestures_;
};

} // namespace td
