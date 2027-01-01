// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The input lane (docs/protocol.md, `il`): shared/inputlane.js over the helpers' own lane, native/tdfast, which has the
// socket, the packets and the totals. Here: offering and accepting it, numbering what's driven, and the order of what
// drives us. engine/test/lane.js holds it against the JavaScript one.
#pragma once
#include "json.h"
#include "loop.h"
#include <atomic>
#include <functional>
#include <map>
#include <memory>
#include <set>
#include <string>

namespace td {

struct LaneCalls; // lane.cpp: what tdfast's thread hands to the loop

// One session's lane at a time; its socket is there from the start and stays till the end.
class Lane {
public:
  explicit Lane(Loop &loop);
  ~Lane();
  Lane(const Lane &) = delete;
  Lane &operator=(const Lane &) = delete;

  static void tcpOnly(bool on); // General › Advanced › Input protocol: TCP
  static bool off();            // that, or TWINDESK_NO_IL
  static std::function<void(const std::string &)> verbose; // Debug › Verbose log; set before any lane, called on theirs

  Json helloField() const; // hello's `il`, or null: no lane
  Json offer(const Json &il, const std::string &ip); // the host, on hello's: starts it; welcome's `il`, or null
  bool accept(const Json &il, const std::string &ip); // the guest, on welcome's: false, and stopped, without one
  void stop();

  uint32_t id() const { return id_; }
  bool started() const { return bool(calls_); }
  bool up() const { return up_; }
  double rtt() const { return rtt_; } // ms; -1: not known yet
  // What the page shows of it, read on any thread, also after its end: its time in ms, kNew up without one yet, kDown.
  enum { kDown = -2, kNew = -1 };
  using Pulse = std::shared_ptr<std::atomic<int>>;
  const Pulse &pulse() const { return pulse_; }
  void active(bool on); // driving or driven: asked more often whether it's there

  // Driving. The lane a route went to last is the one move() and fence() use.
  struct Totals {
    uint32_t route = 0, mn = 0;
    double cx = 0, cy = 0;
  };
  enum Went { Nowhere, OnSession, OnLane }; // OnSession: the lane is down, the totals go with a k.mm
  void route(uint32_t route); // 0: not driving
  bool driving() const { return driving_; }
  Went move(double dx, double dy, Totals &t);
  uint32_t fence(Totals &t, bool waits = true); // the next event's number, and where the moves before it ended; 0: none. waits: the moves after it do
  void event(const std::string &json, uint32_t es);

  // Driven.
  void driven(uint32_t route, double speed); // 0: not driven
  void hold(bool on); // its moves wait, and then come as one
  void fenced(const Totals &t); // as far as this, now
  void done(uint32_t es); // that event is through: a move that waited for it goes

  // The crossing itself (kvm.*): with another app that does so too (KvmInput says it beside `il`), each is numbered (`cs`) and goes here
  // as well as on the session, which waits for the main threads. Whichever comes first counts, each once and in their order: here only
  // the very next one, a gap is the session's to fill.
  void crossings(bool on) { crossings_ = on && calls_; }
  void v3(); // both sides know tdv3 (docs/protocol.md): for this session
  Json cross(Json m); // before it goes on the session
  bool next(const Json &m) const { return crossings_ && m["cs"].num() == double(crossIn_) + 1; }
  bool crossed(const Json &m); // came on either: false: it was here already

  // A shared controller's states go past all of this, from and to a thread of their own: both may be called on any thread, by the lane's id.
  static void pads(uint32_t id, std::function<void(uint32_t n, std::string state)> on); // called on tdfast's thread; null: no more
  static bool pad(uint32_t id, uint32_t n, const std::string &state); // 12 bytes; false: the lane isn't up

  std::function<void()> onStart, onUp, onDown;
  std::function<void(double, double)> onMove; // speed applied, each once, in order with the events
  std::function<void(const Json &)> onEvent; // with its es
  void drain(); // the moves that have come, now
  // Until the next driven(): moves go to fn at once, on tdfast's thread, and not to onMove. Where fn says false they do. Those before
  // an event are there before onEvent's fenced() returns, those after it wait for done().
  void direct(std::function<bool(double, double)> fn);
  bool directed() const { return directed_; }

private:
  friend struct LaneCalls;
  bool start(bool host, const std::string &key, const std::string &ip, int port);
  void went(bool up, double rtt);

  Loop &loop_;
  const uint32_t id_;
  int port_ = 0;
  std::shared_ptr<LaneCalls> calls_; // this session's
  bool up_ = false, active_ = false, driving_ = false;
  double rtt_ = -1;
  const Pulse pulse_ = std::make_shared<std::atomic<int>>(kDown);
  int64_t told_ = 0;
  bool crossings_ = false, directed_ = false;
  uint32_t crossOut_ = 0, crossIn_ = 0; // this session's
};
using LanePtr = std::shared_ptr<Lane>;

// Events in the order of their numbers, each once: a second copy goes, a gap holds the later ones until it's filled. Each kind has
// a lane of its own in that order, by `ka`, the number of the last key or click before it: a key or a scroll that has it waits
// for that one only, so no key and no movement waits for a scroll that got lost. A click, a gesture, Shift and the like have
// none and wait for all before them, and so does everything of an older version, which sends none and ignores ours.
class EventOrder {
public:
  void reset() { done_ = 0, held_.clear(), ahead_.clear(); }
  std::vector<Json> push(const Json &m, bool lane); // what can go now
  double done() const { return done_; }

private:
  double done_ = 0; // every number up to it is through
  bool through(double es) const { return es <= done_ || ahead_.count(es); }
  std::map<double, Json> held_;
  std::set<double> ahead_; // through before one that was before them
};

// The driving side.
class LaneDrive {
public:
  using Send = std::function<void(const Json &)>; // on the session
  explicit LaneDrive(std::function<LanePtr()> lane) : lane_(std::move(lane)) {}
  void reset(uint32_t route); // crossed over
  void idle(); // not driving any more
  bool move(double dx, double dy, const Send &send); // false: no lane, it goes as always
  void event(const Json &m, const Send &send); // on the session always, and on the lane
  bool quiet() const; // moves don't wait for the session's backlog

private:
  LanePtr now() const; // the lane, if it's the one that was given the route
  std::function<LanePtr()> lane_;
  std::weak_ptr<Lane> routed_;
  uint32_t key_ = 0; // the last key or click of this crossing; 0: none yet, the next one waits for all
};

// The driven side, of one lane.
class LaneDriven {
public:
  struct Options {
    std::function<uint32_t()> route; // the crossing we're driven by; 0: none
    std::function<void(const Json &)> deliver; // a click, key, wheel or gesture
    std::function<double()> speed;
  };
  LaneDriven(std::weak_ptr<Lane> lane, Options o) : lane_(std::move(lane)), o_(std::move(o)) {}
  void reset() { order_.reset(), early_ = {}, hasEarly_ = false; }
  void take(uint32_t route); // kvm.take
  void home(); // not driven any more
  void hold(bool on);
  void wssMove(const Json &m); // a k.mm with totals
  void event(const Json &m, bool lane);

private:
  void move(const Lane::Totals &t);
  std::weak_ptr<Lane> lane_;
  Options o_;
  EventOrder order_;
  Lane::Totals early_; // for a crossing whose kvm.take hasn't come yet
  bool hasEarly_ = false;
};

// The lanes of every device: what kvm asks.
class LaneMesh {
public:
  struct Options {
    std::function<LanePtr(const std::string &id)> lane; // while it can carry input: none on Bluetooth
    std::function<LanePtr(const std::string &id)> il; // started or not
    std::function<std::string()> partner; // who we drive or are driven by; "": nobody
    std::function<uint32_t()> route; // the crossing we're driven by
    std::function<void(double, double, const std::string &id)> move; // speed applied
    std::function<void(const Json &, const std::string &id)> deliver;
    std::function<double()> speed;
    std::function<void(const Json &, const std::string &id)> cross; // a kvm.* from its lane, its turn
  };
  explicit LaneMesh(Options o);
  ~LaneMesh();
  LaneMesh(const LaneMesh &) = delete;
  LaneMesh &operator=(const LaneMesh &) = delete;

  LaneDrive drive;
  void attach(const std::string &id); // it came up
  void forget(const std::string &id); // it's gone for good
  bool wire(const Json &m, const std::string &id); // input on the session; false: it goes as always
  Json cross(const std::string &id, const Json &m); // a message for its session: a kvm.* goes on the lane too
  bool crossed(const std::string &id, const Json &m); // false: this kvm.* has been here
  void take(const std::string &id, uint32_t route);
  void home(const std::string &id);
  void hold(const std::string &id, bool on); // a drag from there starts where the pointer came in
  void active(bool on);
  double rtt() const; // the partner's, while it's up; else -1

private:
  struct Entry {
    std::weak_ptr<Lane> lane;
    uint32_t lid; // its id: none is used twice
    std::shared_ptr<LaneDriven> driven;
  };
  static void unhook(const Entry &e);
  std::shared_ptr<LaneDriven> driven(const std::string &id);
  Options o_;
  std::map<std::string, Entry> lanes_;
};

// The host's lanes: one is always ready, so welcome can carry its port at once.
class LanePool {
public:
  explicit LanePool(Loop &loop) : LanePool([&loop] { return std::make_shared<Lane>(loop); }) {}
  explicit LanePool(std::function<LanePtr()> make) : make_(std::move(make)) { refill(); }
  // For a hello's `il`: the session's lane, and welcome's `il` in `field`; or none.
  LanePtr offer(const Json &il, const std::string &ip, Json &field);

private:
  void refill();
  std::function<LanePtr()> make_;
  LanePtr spare_;
};

bool laneType(const Json &m); // goes numbered when there's a lane

} // namespace td
