// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "lane.h"
extern "C" {
#include "../tdfast/tdfast.h"
}
#include "crypto.h"
#include "js.h"
#include <atomic>
#include <cstdlib>

namespace td {

namespace {

constexpr double kHold = 512;       // from the lane: no event held further ahead (the session's copy fills it)
constexpr size_t kWssHold = 4096;   // a gap on the session itself that never fills: past this many, go on without it
constexpr double kExact = 9007199254740991; // the whole numbers a double tells apart

std::atomic<bool> tcp{false};
std::atomic<uint32_t> ids{0};

bool whole(const Json &j) { return j.kind() == Json::Number && j.num() == std::floor(j.num()) && std::fabs(j.num()) <= kExact; }
uint32_t u32(const Json &j) { // j >>> 0
  const double d = j.num();
  return std::isfinite(d) ? uint32_t(int64_t(std::fmod(std::trunc(d), 4294967296.0))) : 0;
}
bool fenceOf(const Json &m, Lane::Totals &t) {
  const Json &c = m["mc"];
  if (!whole(m["mn"]) || m["mn"].num() < 0 || m["mn"].num() > 4294967295.0) return false;
  if (c.at(0).kind() != Json::Number || c.at(1).kind() != Json::Number || !std::isfinite(c.at(0).num()) || !std::isfinite(c.at(1).num())) return false;
  t = {u32(m["route"]), uint32_t(m["mn"].num()), c.at(0).num(), c.at(1).num()};
  return true;
}
int portOf(const Json &il) { // Number(il.port)
  if (il.kind() != Json::Object || !il["v"].is(1)) return 0;
  const Json &p = il["port"];
  const bool digits = !p.s().empty() && p.s().size() < 6 && p.s().find_first_not_of("0123456789") == std::string::npos;
  const double d = digits ? atoi(p.c()) : p.kind() == Json::Number && whole(p) ? p.num() : 0;
  return d >= 1 && d <= 65535 ? int(d) : 0;
}

// The sessions tdfast may call for, by a number of each one's own: a call still on its way when one ends finds nothing.
std::mutex lock;
std::map<uintptr_t, std::shared_ptr<LaneCalls>> live;
uintptr_t lastCall = 0;
std::map<uint32_t, std::function<void(uint32_t, std::string)>> padsOf; // by the lane's id

} // namespace

struct LaneCalls {
  Loop &loop;
  Lane *lane; // the loop's thread only; null once the session has ended
  uint32_t id; // the lane's
  uintptr_t n = 0;
  // Under `lock`: moves add up until the loop gets to them.
  double dx = 0, dy = 0;
  bool asked = false;
  std::function<bool(double, double)> direct;

  static void call(void *ctx, int32_t kind, double dx, double dy, const uint8_t *json, size_t len) { // on tdfast's thread, or inside a call of ours
    std::lock_guard<std::mutex> g(lock); // held while it's posted: the loop outlives what's in `live`
    const auto x = live.find(reinterpret_cast<uintptr_t>(ctx));
    if (x == live.end()) return;
    const auto me = x->second;
    if (kind == TD_MOVE) {
      if (me->direct && !me->asked && me->direct(dx, dy)) return;
      me->dx += dx, me->dy += dy;
      if (me->asked) return;
      me->asked = true;
      me->loop.post([me] { if (me->lane) me->lane->drain(); });
    } else if (kind == TD_EVENT && json) {
      me->loop.post([me, s = std::string(reinterpret_cast<const char *>(json), len)] {
        Json m;
        if (!me->lane || !Json::parse(s, m) || m["t"].kind() != Json::String || !whole(m["es"])) return;
        const auto fn = me->lane->onEvent;
        if (fn) fn(m);
      });
    } else if (kind == TD_PAD && json) {
      if (const auto p = padsOf.find(me->id); p != padsOf.end()) p->second(uint32_t(dx), std::string(reinterpret_cast<const char *>(json), len));
    } else if (kind == TD_UP || kind == TD_DOWN) {
      me->loop.post([me, up = kind == TD_UP, dx] { if (me->lane) me->lane->went(up, dx); });
    }
  }
};

// ---- the lane ----

void Lane::tcpOnly(bool on) { tcp = on; }
bool Lane::off() {
  const char *e = getenv("TWINDESK_NO_IL");
  return tcp || (e && *e);
}

Lane::Lane(Loop &loop) : loop_(loop), id_(++ids) {
  if (!off()) port_ = td_lane_bind(id_);
}
Lane::~Lane() {
  onDown = nullptr;
  stop();
  td_lane_close(id_);
  pads(id_, nullptr);
}

Json Lane::helloField() const { return off() || !port_ ? Json() : Json{{"v", 1}, {"port", port_}}; }

Json Lane::offer(const Json &il, const std::string &ip) {
  stop();
  const int port = portOf(il);
  if (off() || !port_ || !port) return Json();
  const std::string key = randomHex(32);
  if (!start(true, key, ip, port)) return Json();
  return Json{{"v", 1}, {"port", port_}, {"key", key}};
}
bool Lane::accept(const Json &il, const std::string &ip) {
  stop();
  const int port = portOf(il);
  if (off() || !port_ || !port || il["key"].kind() != Json::String || !isHex(il["key"].s(), 64)) return false;
  return start(false, il["key"].s(), ip, port);
}

bool Lane::start(bool host, const std::string &key, const std::string &ip, int port) {
  const auto c = std::make_shared<LaneCalls>(LaneCalls{loop_, this, id_});
  {
    std::lock_guard<std::mutex> g(lock);
    live[c->n = ++lastCall] = c;
  }
  calls_ = c;
  if (!td_lane_start(id_, host ? 0 : 1, key.c_str(), ip.c_str(), uint16_t(port), LaneCalls::call, reinterpret_cast<void *>(c->n))) return stop(), false;
  const auto fn = onStart;
  if (fn) fn();
  return true;
}

void Lane::stop() {
  if (!calls_) return;
  {
    std::lock_guard<std::mutex> g(lock);
    live.erase(calls_->n);
  }
  calls_->lane = nullptr;
  calls_ = nullptr;
  td_lane_stop(id_);
  driving_ = crossings_ = directed_ = false, crossOut_ = crossIn_ = 0, rtt_ = -1, *pulse_ = kDown;
  if (!up_) return;
  up_ = false;
  const auto fn = onDown;
  if (fn) fn();
}

std::function<void(const std::string &)> Lane::verbose;
void Lane::went(bool up, double rtt) {
  if (up) rtt_ = rtt;
  *pulse_ = !up ? kDown : rtt < 0 ? kNew : int(rtt + 0.5);
  if (up && verbose && loop_.now() - told_ > 10000) {
    told_ = loop_.now();
    char b[48];
    snprintf(b, sizeof b, "up, rtt %.1f ms", rtt);
    verbose(b);
  }
  if (up == up_) return;
  up_ = up;
  const auto fn = up ? onUp : onDown;
  if (fn) fn();
}

void Lane::v3() {
  if (calls_) td_lane_v3(id_, 1);
}
void Lane::active(bool on) {
  if (on != active_) active_ = on, td_lane_active(id_, on);
}

void Lane::route(uint32_t route) {
  td_lane_drive_reset(id_, route);
  driving_ = route && calls_;
}
Lane::Went Lane::move(double dx, double dy, Totals &t) {
  if (!driving_) return Nowhere;
  const int r = td_move(dx, dy, &t.route, &t.mn, &t.cx, &t.cy);
  return r == 1 ? OnLane : r == 0 ? OnSession : Nowhere;
}
uint32_t Lane::fence(Totals &t, bool waits) { return driving_ ? (waits ? td_fence : td_fence_free)(&t.route, &t.mn, &t.cx, &t.cy) : 0; }
void Lane::event(const std::string &json, uint32_t es) { td_lane_send_event(id_, reinterpret_cast<const uint8_t *>(json.data()), json.size(), es); }

Json Lane::cross(Json m) {
  if (!crossings_) return m;
  m.set("cs", uint64_t(++crossOut_));
  if (up_ && !js::truthy(m["drag"])) event(m.text(), 0); // files: the main thread has to be there for them
  return m;
}
bool Lane::crossed(const Json &m) {
  if (!crossings_ || !whole(m["cs"])) return true;
  if (m["cs"].num() <= crossIn_) return false;
  crossIn_ = u32(m["cs"]);
  return true;
}

void Lane::pads(uint32_t id, std::function<void(uint32_t, std::string)> on) {
  std::lock_guard<std::mutex> g(lock);
  if (on) padsOf[id] = std::move(on);
  else padsOf.erase(id);
}
bool Lane::pad(uint32_t id, uint32_t n, const std::string &b) { return td_lane_send_pad(id, n, reinterpret_cast<const uint8_t *>(b.data()), b.size()); }

// What these let go comes back through call(), on this thread: it's taken before anything after it.
void Lane::direct(std::function<bool(double, double)> fn) {
  directed_ = bool(fn);
  if (!calls_) return;
  std::lock_guard<std::mutex> g(lock);
  calls_->direct.swap(fn);
}
void Lane::driven(uint32_t route, double speed) { direct(nullptr), drain(), td_lane_driven(id_, route, speed), drain(); }
void Lane::hold(bool on) { drain(), td_lane_hold(id_, on), drain(); }
void Lane::done(uint32_t es) { td_lane_done(id_, es), drain(); }
void Lane::fenced(const Totals &t) {
  double dx = 0, dy = 0;
  const bool more = td_lane_fence_apply(id_, t.route, t.mn, t.cx, t.cy, &dx, &dy) == 1;
  td_lane_settle(id_);
  drain(); // came before it
  const auto fn = onMove;
  if (more && fn) fn(dx, dy);
}
void Lane::drain() {
  if (!calls_) return;
  double dx, dy;
  {
    std::lock_guard<std::mutex> g(lock);
    dx = calls_->dx, dy = calls_->dy;
    calls_->dx = calls_->dy = 0, calls_->asked = false;
  }
  const auto fn = onMove;
  if ((dx != 0 || dy != 0) && fn) fn(dx, dy);
}

// ---- the order of events ----

std::vector<Json> EventOrder::push(const Json &m, bool lane) {
  std::vector<Json> out;
  const double es = m["es"].num();
  if (!whole(m["es"]) || through(es) || held_.count(es) || (lane && es - done_ > kHold)) return out;
  held_[es] = m;
  if (!lane && held_.size() > kWssHold) done_ = std::max(done_, held_.begin()->first - 1);
  for (auto x = held_.begin(); x != held_.end();) {
    const Json &after = x->second["ka"];
    const bool next = x->first == done_ + 1;
    if (!next && !(whole(after) && after.num() > 0 && after.num() < x->first && through(after.num()))) { ++x; continue; }
    next ? void(done_++) : void(ahead_.insert(x->first));
    out.push_back(std::move(x->second)), held_.erase(x);
    while (!ahead_.empty() && *ahead_.begin() <= done_ + 1) done_ = std::max(done_, *ahead_.begin()), ahead_.erase(ahead_.begin());
    x = held_.begin(); // one that waited for this may be before it
  }
  return out;
}

bool laneType(const Json &m) {
  for (const char *t : {"k.md", "k.mu", "k.wh", "k.kd", "k.ku", "k.ge", "k.mod"}) if (m["t"].is(t)) return true;
  return false;
}

// ---- driving ----

LanePtr LaneDrive::now() const {
  const LanePtr l = lane_();
  return l && l == routed_.lock() && l->driving() ? l : nullptr;
}
void LaneDrive::reset(uint32_t route) {
  key_ = 0;
  const LanePtr l = lane_(), was = routed_.lock();
  if (was && was != l) was->route(0); // another device was driven before
  routed_ = l;
  if (l) l->route(route);
}
void LaneDrive::idle() {
  if (const LanePtr l = routed_.lock()) l->route(0);
  routed_.reset();
}
bool LaneDrive::move(double dx, double dy, const Send &send) {
  const LanePtr l = now();
  Lane::Totals t;
  const auto went = l ? l->move(dx, dy, t) : Lane::Nowhere;
  if (went == Lane::OnSession) send(Json{{"t", "k.mm"}, {"dx", dx}, {"dy", dy}, {"route", uint64_t(t.route)}, {"mn", uint64_t(t.mn)}, {"mc", Json::List{t.cx, t.cy}}});
  return went != Lane::Nowhere;
}
static bool heldWithOthers(const std::string &code) { // Shift and the like: a click or a scroll means something else with it
  for (const char *k : {"Shift", "Control", "Alt", "Meta", "OS", "Fn", "CapsLock"}) if (code.compare(0, strlen(k), k) == 0) return true;
  return code.empty();
}
void LaneDrive::event(const Json &m, const Send &send) {
  const LanePtr l = now();
  Lane::Totals t;
  // What it waits for on the other side, and what waits for it (EventOrder).
  const bool key = m["t"].is("k.kd") || m["t"].is("k.ku"), scroll = m["t"].is("k.wh"), click = m["t"].is("k.md") || m["t"].is("k.mu");
  const bool free = scroll || (key && !heldWithOthers(m["code"].s()));
  const uint32_t es = l ? l->fence(t, click) : 0;
  if (!es) return send(m);
  Json x = m;
  x.set("es", uint64_t(es)), x.set("route", uint64_t(t.route)), x.set("mn", uint64_t(t.mn)), x.set("mc", Json::List{t.cx, t.cy});
  if (free && key_) x.set("ka", uint64_t(key_));
  if (key || click) key_ = es;
  send(x);
  Json bare{};
  for (const auto &[k, v] : x.map()) if (k != "es") bare.set(k, v);
  l->event(bare.text(), es);
}
bool LaneDrive::quiet() const {
  const LanePtr l = lane_();
  return l && l->up();
}

// ---- driven ----

void LaneDriven::take(uint32_t route) {
  const LanePtr l = lane_.lock();
  if (!l) return;
  const bool early = hasEarly_ && early_.route == route;
  const Lane::Totals t = early_;
  hasEarly_ = false;
  l->driven(route, o_.speed ? o_.speed() : 1);
  if (early) move(t);
}
void LaneDriven::home() {
  if (const LanePtr l = lane_.lock()) l->driven(0, 1);
}
void LaneDriven::hold(bool on) {
  if (const LanePtr l = lane_.lock()) l->hold(on);
}
void LaneDriven::wssMove(const Json &m) {
  Lane::Totals t;
  if (fenceOf(m, t)) move(t);
}
void LaneDriven::move(const Lane::Totals &t) {
  const uint32_t route = o_.route();
  if (t.route == route) {
    if (const LanePtr l = lane_.lock()) l->fenced(t);
  } else if (t.route > route && (!hasEarly_ || early_.route != t.route || t.mn > early_.mn)) early_ = t, hasEarly_ = true;
}
void LaneDriven::event(const Json &m, bool lane) {
  if (lane && u32(m["route"]) != o_.route()) return; // before its kvm.take: the session's copy comes after that
  for (const Json &x : order_.push(m, lane)) {
    const LanePtr l = lane_.lock();
    if (!l) return;
    l->drain();
    Lane::Totals t;
    if (fenceOf(x, t) && t.route == o_.route()) l->fenced(t);
    Json bare;
    for (const auto &[k, v] : x.map()) if (k != "es" && k != "route" && k != "mn" && k != "mc" && k != "ka") bare.set(k, v);
    o_.deliver(bare);
    l->done(uint32_t(std::min(x["es"].num(), 4294967295.0)));
  }
}

// ---- every device's ----

LaneMesh::LaneMesh(Options o) : drive([this] { return o_.lane(o_.partner()); }), o_(std::move(o)) {}
static bool crossing(const Json &m) { return m["t"].s().rfind("kvm.", 0) == 0; }
LaneMesh::~LaneMesh() {
  for (const auto &[id, e] : lanes_) unhook(e);
}
void LaneMesh::unhook(const Entry &e) {
  if (const LanePtr l = e.lane.lock()) l->onStart = nullptr, l->onMove = nullptr, l->onEvent = nullptr;
}
void LaneMesh::attach(const std::string &id) {
  const LanePtr l = id.empty() ? nullptr : o_.il(id);
  const auto had = lanes_.find(id);
  if (!l || (had != lanes_.end() && had->second.lid == l->id())) return;
  if (had != lanes_.end()) unhook(had->second);
  const auto d = std::make_shared<LaneDriven>(l, LaneDriven::Options{
    [this, id] { return o_.partner() == id ? o_.route() : 0; },
    [this, id](const Json &m) { o_.deliver(m, id); },
    o_.speed,
  });
  lanes_[id] = {l, l->id(), d};
  l->onStart = [d] { d->reset(); };
  l->onMove = [this, id](double dx, double dy) { o_.move(dx, dy, id); };
  l->onEvent = [this, d, id, lane = std::weak_ptr<Lane>(l)](const Json &m) {
    if (laneType(m)) return d->event(m, true);
    const LanePtr l = lane.lock();
    if (l && o_.cross && l->next(m) && crossing(m)) o_.cross(m, id);
  };
}
void LaneMesh::forget(const std::string &id) {
  const auto x = lanes_.find(id);
  if (x == lanes_.end()) return;
  unhook(x->second);
  lanes_.erase(x);
}
std::shared_ptr<LaneDriven> LaneMesh::driven(const std::string &id) {
  const LanePtr l = id.empty() ? nullptr : o_.il(id);
  if (!l || !l->started()) return nullptr;
  attach(id);
  return lanes_.at(id).driven;
}
bool LaneMesh::wire(const Json &m, const std::string &id) {
  const bool move = m["t"].is("k.mm") && whole(m["mn"]);
  if (!move && !whole(m["es"])) return false;
  const auto d = driven(id);
  if (!d) return false;
  if (move) d->wssMove(m);
  else d->event(m, false);
  return true;
}
Json LaneMesh::cross(const std::string &id, const Json &m) {
  const LanePtr l = crossing(m) ? o_.lane(id) : nullptr;
  return l ? l->cross(m) : m;
}
bool LaneMesh::crossed(const std::string &id, const Json &m) {
  const LanePtr l = crossing(m) ? o_.il(id) : nullptr;
  return !l || l->crossed(m);
}
void LaneMesh::take(const std::string &id, uint32_t route) {
  if (const auto d = driven(id)) d->take(route);
}
void LaneMesh::home(const std::string &id) {
  if (const auto d = driven(id)) d->home();
}
void LaneMesh::hold(const std::string &id, bool on) {
  if (const auto d = driven(id)) d->hold(on);
}
void LaneMesh::active(bool on) {
  const std::string p = o_.partner();
  for (const auto &[id, e] : lanes_) if (const LanePtr l = e.lane.lock()) l->active(on && id == p);
}
double LaneMesh::rtt() const {
  const LanePtr l = o_.lane(o_.partner());
  return l && l->up() ? l->rtt() : -1;
}

// ---- the host's ----

void LanePool::refill() {
  if (!Lane::off() && !spare_) spare_ = make_();
}
LanePtr LanePool::offer(const Json &il, const std::string &ip, Json &field) {
  refill();
  if (!spare_) return nullptr;
  field = spare_->offer(il, ip);
  if (!field) return nullptr;
  const LanePtr l = std::move(spare_);
  spare_ = nullptr;
  refill();
  return l;
}

} // namespace td
