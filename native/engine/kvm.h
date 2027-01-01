// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
// The mouse and keyboard going from one computer to another, one device: {linux,windows,mac}/kvm.js. Everything about
// threads and hooks is as in meshkvm.h; a hook's `id` is the one device. engine/test/kvm1.js holds it against the three.
#pragma once
#include "kvmmap.h"
#include "meshkvm.h"

namespace td {

class Kvm {
public:
  using Os = MeshKvm::Os;
  using Mode = MeshKvm::Mode;
  using Drag = MeshKvm::Drag;
  struct Peer {
    std::string id, name, os;
    bool ble = false;     // its session runs through Bluetooth
    bool dialled = false; // it called us: we're the host
    LanePtr lane;
  };
  struct Hooks : MeshKvm::Hooks { // not asked here: select, allowed, takesDrags
    std::function<void(const std::string &id)> forgetDrag;    // the Mac's: ours goes on here, what was sent of it is nothing
    std::function<bool()> arming = [] { return false; };      // the Mac's: a drag from there is starting where the pointer came in
    std::function<void(const std::string &list)> numbers = [](const std::string &) {}; // a big number on each monitor for a moment
  };
  struct Options {
    Os os = MeshKvm::Linux;
    Json settings;                 // kvm, keys and files of them, checked
    Json displays = Json::List{};  // ours, checked
    std::function<void(std::function<void()>)> soon;  // after what's running now
    std::function<void(std::function<void()>)> later; // after everything that came in with this
    std::function<bool()> flickOff = [] { return false; };
    bool dockSwipes = true, gestureKeys = false; // the Mac's, as in meshkvm.h
  };
  Kvm(Clock &clock, Options o, Hooks h);
  ~Kvm();
  Kvm(const Kvm &) = delete;
  Kvm &operator=(const Kvm &) = delete;

  // What happens around it.
  void up(Peer p);
  void down();
  void transport(bool ble);
  void inputOver(bool ble) { overBle_ = ble; } // Mouse and keyboard over Bluetooth, beside a session on the network: no lane
  void settings(Json s);
  void config();
  void displays(Json mine); // ours changed: the last of a burst counts
  void message(const Json &m); // kvm.*, k.*, drag.policy
  void helperReady(bool started = true); // false: it was running before us
  void helperExit();
  void helperEvent(const std::string &name, const Json &m);
  void dragDone(const std::string &id); // our files were taken or dropped, or are all sent
  void dragArming();
  void dragStarted(); // the Mac's: it isn't arming any more

  // What the person asks for.
  void setLayout(const std::string &side); // Linux and Windows; on the Mac it's in the settings
  void moveTo(const std::string &side, const Json &along);
  void identify(bool tell = true);
  void setShared(bool on);
  void setLinked(bool on, bool tell = true, bool card = true);
  void setLocked(bool on, bool tell = true);
  void toggleLock();
  bool setPortals(const Json &rules, const std::string &peer = "");
  bool jumpTo(const std::string &id, const Json &to = Json());
  bool canPortalDrag(); // the Mac's: File Shelf's portal
  bool portalDrag(const std::vector<std::string> &paths);
  void home();
  void shutdown();

  Mode mode() const { return mode_; }
  bool keyboardOnly() const { return keyboardOnly_; }
  bool linked() const;
  bool paused() const;
  bool locked() const { return locked_; }
  bool peerDrags() const { return peerDrags_; }
  double laneRtt() const { return lanes_.rtt(); }
  std::optional<Json> flickTo(const std::string &side, double at) const;
  std::optional<WindowTo> windowTo(const std::string &side, double offset) const; // Linux's
  Json view();
  PresetInput &presets() { return presets_; }

private:
  struct Take { // the Mac's
    bool mouse = true;
    std::vector<std::string> paths;
    Json at, flags;
  };
  const Json &k() const { return s_["kvm"]; }
  void set(const char *key, Json v) { s_.ref("kvm").set(key, std::move(v)); }
  void save() { h_.save(k()); }
  void log(const std::string &s) { h_.log(s); }
  void note(const std::string &text) { message_ = text, h_.change(); }
  bool onBle() const { return connected_ && peer_.ble; }
  bool isPhone() const { return peer_.os == "android" || peer_.os == "ios"; }
  bool bridged() const { return connected_ && h_.phoneOf(peer_.id); }
  bool overBle_ = false;
  bool movesBle() const { return onBle() && !bridged(); }
  std::string them(std::string text);
  Side side() const; // of ours, that faces the other computer
  Json along() const;
  std::optional<KvmMap::Arrange> arrange() const { return map_.arrange(side(), k()["along"]); }
  Json toPeer(const Json &offset) const;
  void setPcSide(Side pcSide, const Json *along);
  void sendLayout(Side pcSide);
  void sendDisplays();
  void mapChanged();
  void onLayout(const Json &m);
  void restoreLinked();
  void setBle(bool on);
  void bleCheck();
  bool canDrive() const;
  bool dragsOut() const;
  bool flicks() const;
  void configMac();
  void checkPortals();
  void tapError(const Json &e);

  Json portalRules(); // null: one is bad
  bool ready(const Json &rules) const; // all of them can be used: the edge crosses
  Json portalView();
  void onPortal(const Json &m);
  void onPortalTake(const Json &m);

  void onEdge(const Json &m);
  void onHotkey();
  void onEv(const Json &ev);
  void take(Json where);
  void takeMac(Json where, const Take &t);
  void waitAccept();
  void clearAccept();
  void release(const std::string &text);
  void goHome(const std::string &text, bool tell = true);
  void drive(const Json &m);
  void driveMove(double dx, double dy);
  void driveEvent(const Json &m);
  bool lockKeyHere(const Json &ev);

  void onTake(const Json &m, bool placed = false);
  void onTakeMac(const Json &m, bool placed = false);
  void onHome(const Json &m);
  void crossing(const Json &m);
  Json returns() const; // armReturn's
  void rearm();
  void wire(const Json &m);
  void gesture(const Json &m);
  void input(const Json &m);
  void inputMac(const Json &m);
  void injectEv(const Json &ev);
  void sendHome(const Json &offset, const std::string &text = "", const Json &drag = Json());
  void drivenHome(const std::string &text, bool clip = true);
  void linkLost(const std::string &text);
  void emergency();
  void setMode(Mode mode, const std::string &text);
  void silenceCheck();
  void flash(Side side, bool leaving);
  void every(int &timer, int ms, std::function<void()> fn);
  void send(const Json &m) { if (connected_) h_.send(peer_.id, m); }
  HelperCalls calls();

  Clock &clock_;
  const Options o_;
  const Hooks h_;
  const bool mac_, win_;
  std::shared_ptr<int> alive_ = std::make_shared<int>();
  Json s_;
  Peer peer_; // the last one, connected or not
  bool connected_ = false;
  int connection_ = 0;

  Mode mode_ = MeshKvm::Home;
  std::string message_, lastName_;
  Silence silent_;
  double route_ = 0, peerRoute_ = 0;
  Side pcSide_ = NoSide; // Linux and Windows: where this computer is, seen from the other one
  bool keyboardOnly_ = false, locked_ = false, drivenMouse_ = false, flags_ = false, peerDrags_ = true, dragPending_ = false;
  int64_t lockAt_ = 0;
  int accept_ = 0, keepalive_ = 0, silence_ = 0, displaysTimer_ = 0;
  std::optional<Drag> dragOut_;
  std::vector<std::string> dragPaths_;
  std::optional<bool> sentPolicy_;
  std::optional<std::string> edgeOff_;
  Json tapError_;
  std::optional<WheelScale> wheel_;
  bool wheelLines_ = false;
  std::optional<std::pair<double, double>> held_; // moves while a drag starts here

  KvmMap map_;
  Json newDisplays_;
  Json portalReturn_; // driven, come in through a portal: its end here
  struct Pending {
    int n, connection;
    double route;
  };
  std::optional<Pending> pending_;
  int portalAsked_ = 0, helperChecks_ = 0;

  KvmMoves moves_, injectMoves_;
  LaneMesh lanes_;
  KeyLayout keys_;
  PresetInput presets_;
  LockKey lockKey_;
  CapsSync caps_;
  kvmpart::Gestures gestures_;
};

} // namespace td
