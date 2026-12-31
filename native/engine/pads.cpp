// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "pads.h"
#include "js.h"
#include "jstext.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace pads {
namespace {

constexpr size_t kBytes = 12, kMotion = 28;

double number(const Json &v) {
  const double d = js::number(v);
  return std::isnan(d) ? 0 : d;
}
double whole(double d) { return std::floor(d + 0.5); } // Math.round
uint32_t bits(const Json &v) { // Number(v) >>> 0
  const double d = number(v);
  if (!std::isfinite(d)) return 0;
  const double m = std::fmod(std::trunc(d), 4294967296.0);
  return uint32_t(int64_t(m));
}
void put(std::string &o, size_t at, uint32_t v) { o[at] = char(v & 255), o[at + 1] = char(v >> 8 & 255); }
int half(const std::string &b, size_t at) { return int16_t(uint16_t(uint8_t(b[at]) | uint8_t(b[at + 1]) << 8)); }

} // namespace

std::string bytes(const Json &m) {
  std::string b(kBytes, '\0');
  const auto axis = [](const Json &v) { return uint32_t(int32_t(whole(std::max(-1.0, std::min(1.0, number(v))) * 32767))); };
  const auto trigger = [](const Json &v) { return char(uint8_t(whole(std::max(0.0, std::min(1.0, number(v))) * 255))); };
  put(b, 0, bits(m["b"]) & 0x3fff);
  put(b, 2, axis(m["lx"])), put(b, 4, axis(m["ly"])), put(b, 6, axis(m["rx"])), put(b, 8, axis(m["ry"]));
  b[10] = trigger(m["lt"]), b[11] = trigger(m["rt"]);
  return b;
}

std::string motion(const Json &m) {
  std::string b = bytes(m);
  b.resize(kMotion);
  put(b, 0, bits(m["b"]) & 0xffff);
  const auto three = [&](const Json &v, double k, size_t at) {
    for (size_t i = 0; i < 3; i++) put(b, at + 2 * i, uint32_t(int32_t(std::max(-32767.0, std::min(32767.0, whole(number(v.at(i)) * k))))));
  };
  three(m["g"], 16, 12);
  static const Json level = Json::List{0, 1, 0}; // when it doesn't say
  three(m["a"].kind() == Json::Array ? m["a"] : level, 8192, 18);
  const auto &t = m["tp"].list();
  const bool on = t.size() == 2 && std::all_of(t.begin(), t.end(), [](const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) && v.num() >= 0 && v.num() <= 1; });
  put(b, 24, on ? uint32_t(whole(t[0].num() * 1919)) : 0xffff), put(b, 26, on ? uint32_t(whole(t[1].num() * 942)) : 0xffff);
  return b;
}

bool touched(const std::string &b) {
  if (b.size() < kBytes) return false;
  return b[0] || b[1] || uint8_t(b[10]) > 25 || uint8_t(b[11]) > 25 || std::abs(half(b, 2)) > 5000 || std::abs(half(b, 4)) > 5000 || std::abs(half(b, 6)) > 5000 || std::abs(half(b, 8)) > 5000;
}

} // namespace pads

namespace {

constexpr int kIdleMs = 30000; // no state this long from the one playing here: unplugged
constexpr int kGapMs = 8; // at most 125 states a second
constexpr int kOfferMs = 20000; // the offer again, while shared
constexpr int kOfferTtl = 65000; // an offer not heard again this long is gone (the sender quit)
constexpr size_t kMostTo = 10;

std::string idOf(const Json &v) { return js::cut(v.s(), 80); }
bool unseen(uint32_t u) { // \p{Cc}, \p{Cf}
  static const std::pair<uint32_t, uint32_t> r[] = {{0, 0x1f}, {0x7f, 0x9f}, {0xad, 0xad}, {0x600, 0x605}, {0x61c, 0x61c}, {0x6dd, 0x6dd}, {0x70f, 0x70f}, {0x890, 0x891}, {0x8e2, 0x8e2}, {0x180e, 0x180e}, {0x200b, 0x200f},
    {0x202a, 0x202e}, {0x2060, 0x2064}, {0x2066, 0x206f}, {0xfeff, 0xfeff}, {0xfff9, 0xfffb}, {0x110bd, 0x110bd}, {0x110cd, 0x110cd}, {0x13430, 0x1343f}, {0x1bca0, 0x1bca3}, {0x1d173, 0x1d17a}, {0xe0001, 0xe0001}, {0xe0020, 0xe007f}};
  return std::any_of(std::begin(r), std::end(r), [&](const auto &x) { return u >= x.first && u <= x.second; });
}
std::string nameOf(const Json &v) {
  std::string o;
  for (size_t k = 0; k < v.s().size();) {
    const size_t from = k;
    if (!unseen(js::letter(v.s(), k))) o += v.s().substr(from, k - from);
  }
  return js::cut(js::trim(o), 80);
}
bool among(const Json &l, const std::string &id) { return std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x.is(id); }); }
std::string or_(const std::string &a, const char *b) { return a.empty() ? b : a; }

} // namespace

PadShare::PadShare(Clock &c, Hooks h) : clock_(c), h_(std::move(h)) { tick(); }
PadShare::~PadShare() {
  *alive_ = false;
  for (const int t : {idle_, beat_, usedTimer_}) if (t) clock_.cancel(t);
}

void PadShare::timer(int &id, int ms, std::function<void()> fn) { // clearTimeout, setTimeout
  if (id) clock_.cancel(id);
  id = fn ? clock_.after(ms, [&id, fn = std::move(fn)] { id = 0, fn(); }) : 0;
}

Json PadShare::clean(const Json &v) {
  const bool there = v.kind() == Json::Object || v.kind() == Json::Array;
  Json to = Json::List{};
  const auto add = [&](const Json &x) {
    const std::string id = idOf(x);
    if (!id.empty() && !among(to, id) && to.list().size() < kMostTo) to.push(id);
  };
  if (v["to"].kind() == Json::Array) for (const Json &x : v["to"].list()) add(x);
  else add(v["to"]); // one device before
  const bool some = !to.list().empty();
  return Json{{"on", v["on"].kind() == Json::Bool ? v["on"].yes() : there}, // from before the switch: on, as it was; none yet: off (light by default)
    {"share", v["share"].kind() == Json::Bool ? v["share"].yes() : v["to"].kind() == Json::Array ? !v["to"].list().empty() : some}, // from before its switch: shared where it went
    {"pad", js::cut(v["pad"].s(), 200)}, {"to", to}, {"receive", v["receive"].yes()}, {"from", idOf(v["from"])}, {"kind", v["kind"].is("ds4") ? "ds4" : "xbox"}};
}

Json PadShare::cfg() {
  const Json was = h_.pads(), c = clean(was);
  if (c.text() != was.text()) h_.put(c);
  return c;
}

bool PadShare::sharing() {
  const Json c = cfg();
  return c["on"].yes() && c["share"].yes() && !c["to"].list().empty();
}

void PadShare::set(const Json &p) {
  Json c = cfg();
  const Json before = sharing() ? c["to"] : Json(Json::List{});
  for (const char *k : {"on", "share", "receive"}) if (p.has(k)) c.set(k, p[k].yes());
  if (p.has("pad")) c.set("pad", js::cut(p["pad"].s(), 200));
  if (p.has("padName")) padName_ = nameOf(p["padName"]);
  if (p.has("to")) c.set("to", clean(Json{{"to", p["to"]}})["to"]);
  if (p.has("from")) c.set("from", idOf(p["from"]));
  if (p.has("kind")) c.set("kind", p["kind"].is("ds4") ? "ds4" : "xbox");
  h_.put(c), h_.save();
  const Json now = sharing() ? c["to"] : Json(Json::List{});
  for (const Json &d : before.list()) if (!among(now, d.s())) h_.send(d.s(), Json{{"t", "pad.off"}}); // no longer shared with it
  if (p.has("to") || p.has("on") || p.has("share") || p.has("padName") || p.has("pad")) offerAll(); // what it is, for the ones it goes to
  const bool here = c["on"].yes() && c["receive"].yes();
  if (!here || (!playing_.empty() && !c["from"].is(playing_))) unplug();
  if (p.has("kind") && feed_) unplug(); // plugged in again as the other one on the next state
  if (here || js::truthy(p["install"])) check(p["install"].yes());
  tick(), h_.change();
}

// ---- sending ----

void PadShare::offer(const std::string &to) { h_.send(to, Json{{"t", "pad.offer"}, {"name", or_(padName_, "Controller")}}); }

void PadShare::offerAll() {
  if (!sharing()) return;
  const Json to = cfg()["to"];
  for (const Json &d : to.list()) if (h_.connected(d.s())) offer(d.s());
}

// While shared: the offer again now and then (a computer that came later, or came back, sees it); offers heard here and not again go.
void PadShare::tick() {
  const bool want = sharing() || !offers_.empty();
  if (want && !beat_) timer(beat_, kOfferMs, [this] { beat(); });
  else if (!want && beat_) timer(beat_, 0, nullptr);
}

void PadShare::beat() {
  timer(beat_, kOfferMs, [this] { beat(); });
  offerAll();
  const int64_t old = clock_.now() - kOfferTtl;
  const auto gone = std::remove_if(offers_.begin(), offers_.end(), [&](const auto &x) { return x.second.at < old; });
  if (gone != offers_.end()) offers_.erase(gone, offers_.end()), h_.change();
  if (!sharing() && offers_.empty()) timer(beat_, 0, nullptr);
}

void PadShare::hello(const std::string &d) { if (sharing() && among(cfg()["to"], d) && h_.connected(d)) offer(d); }

void PadShare::window(const Json &st) {
  if (!sharing() || (st.kind() != Json::Object && st.kind() != Json::Array)) return;
  std::vector<std::string> to;
  const Json c = cfg();
  for (const Json &d : c["to"].list()) if (h_.connected(d.s())) to.push_back(d.s());
  if (to.empty()) return;
  Json m{{"t", "pad.state"}, {"b", pads::bits(st["b"]) & 0x3fff}};
  for (const char *k : {"lx", "ly", "rx", "ry", "lt", "rt"}) m.set(k, pads::number(st[k]) + 0.0);
  const std::string key = m.text();
  const int64_t now = clock_.now();
  if (key == lastKey_ && now - sentAt_ < 1000) return; // unchanged: once a second keeps it plugged in
  if (now - sentAt_ < kGapMs && key != lastKey_ && m["b"].num() == lastB_) return; // sticks only: thinned
  lastKey_ = key, lastB_ = m["b"].num(), sentAt_ = now;
  m.set("n", ++n_);
  const std::string b = pads::bytes(m);
  for (const auto &d : to) {
    if (h_.lane) h_.lane(d, n_, b); // the fast copy
    h_.send(d, m); // the sure one
  }
}

// ---- receiving ----

bool PadShare::took(const std::string &type, const Json &m, const std::string &from) {
  if (type == "pad.state") heard(m, from);
  else if (type == "pad.offer") offered(m, from);
  else if (type == "pad.off") {
    offers_.erase(std::remove_if(offers_.begin(), offers_.end(), [&](const auto &x) { return x.first == from; }), offers_.end());
    if (from == playing_) unplug();
    h_.change();
  } else return false;
  return true;
}

void PadShare::offered(const Json &m, const std::string &from) {
  if (from.empty()) return;
  const std::string n = or_(nameOf(m["name"]), "Controller");
  const auto had = std::find_if(offers_.begin(), offers_.end(), [&](const auto &x) { return x.first == from; });
  const bool news = had == offers_.end() || had->second.name != n;
  if (had == offers_.end()) offers_.push_back({from, {n, clock_.now()}});
  else had->second = {n, clock_.now()};
  tick();
  if (news) h_.change();
}

void PadShare::heard(const Json &m, const std::string &from) {
  if (from.empty()) return;
  const auto had = std::find_if(offers_.begin(), offers_.end(), [&](const auto &x) { return x.first == from; });
  if (had == offers_.end()) offered(Json(), from); // an older sender: no offer, its states say it
  else had->second.at = clock_.now();
  lanes_.insert(from); // its lane's copies count from now on
  std::optional<double> n;
  if (m["n"].kind() == Json::Number && std::trunc(m["n"].num()) == m["n"].num()) n = m["n"].num();
  apply(from, n, pads::bytes(m));
}

void PadShare::fast(const std::string &from, uint32_t n, const std::string &b) { if (b.size() == pads::kBytes && lanes_.count(from)) apply(from, n, b); }

// The newest copy only: one that comes after a newer one (the other path was faster) is dropped. A number far below the newest is the
// sender starting again.
bool PadShare::fresh(const std::string &from, std::optional<double> n) {
  if (!n) return true; // an older sender
  const auto x = last_.find(from);
  const double last = x == last_.end() ? 0 : x->second;
  if (*n <= last && last - *n < 10000) return false;
  last_[from] = *n;
  return true;
}

// Only the one picked here plays; everything else is ignored.
void PadShare::apply(const std::string &from, std::optional<double> n, const std::string &b) {
  const Json c = cfg();
  if (!c["on"].yes() || !c["receive"].yes() || !h_.load || from.empty()) return;
  if (!c["from"].s().empty() ? !c["from"].is(from) : !playing_.empty() && playing_ != from) return; // none picked: the first keeps it, as before
  playing_ = from;
  timer(idle_, kIdleMs, [this] { unplug(); });
  if (!fresh(from, n)) return;
  if (pads::touched(b)) used(true);
  if (feed_) return feed_->write(b);
  plug([this, b] { if (feed_) feed_->write(b); });
}

// Whether the driver is there (the page's Install button); install: put it in now (one prompt on Windows).
void PadShare::check(bool install) {
  if (!h_.load || !busy_.empty()) return;
  if (!driver_) driver_ = h_.load();
  if (!install && driverState_ == "ready") return;
  const auto over = [this, alive = alive_](const std::string &why) {
    if (!*alive) return;
    if (why.empty()) driverState_ = "ready";
    else message_ = why;
    busy_.clear(), h_.change();
  };
  driver_->check([this, alive = alive_, install, over](const std::string &why, const Json &r) {
    if (!*alive) return;
    if (!why.empty()) return over(why);
    if (!js::truthy(r["supported"])) return driverState_ = or_(r["message"].s(), "Not on this computer"), h_.change();
    if (js::truthy(r["installed"])) return driverState_ = "ready", h_.change();
    driverState_ = "missing";
    if (!install) return h_.change();
    busy_ = "Installing…", message_.clear(), h_.change();
    driver_->install(over);
  });
}

void PadShare::plug(std::function<void()> then) {
  if (!busy_.empty() || feed_) return;
  if (!driver_) driver_ = h_.load();
  busy_ = "Checking…", h_.change();
  const auto over = [this, alive = alive_, then = std::move(then)](const std::string &why) {
    if (!*alive) return;
    busy_.clear(), message_ = why;
    Json c = cfg();
    if (!why.empty()) c.set("receive", false), h_.put(c), h_.save(); // not installed: off again, and why
    else {
      driverState_ = "ready";
      if (!c["on"].yes() || !c["receive"].yes()) return;
      feed_ = driver_->feed(c["kind"].s(), false, [this, alive, id = ++feeds_](bool) { if (*alive && feed_ && id == feeds_) feed_.reset(), h_.change(); });
    }
    h_.change(), then();
  };
  driver_->check([this, alive = alive_, over](const std::string &why, const Json &r) {
    if (!*alive) return;
    if (!why.empty()) return over(why);
    if (!js::truthy(r["supported"])) return over(or_(r["message"].s(), "Not on this computer"));
    if (js::truthy(r["installed"])) return over("");
    busy_ = "Installing…", h_.change();
    driver_->install(over);
  });
}

// Played now (Home's Controller card), not only plugged in: until a while after the last press.
void PadShare::used(bool on) {
  timer(usedTimer_, pads::kUsingMs, on ? std::function<void()>([this] { used(false); }) : nullptr);
  if (on == used_) return;
  used_ = on, h_.change();
}

void PadShare::unplug() {
  timer(idle_, 0, nullptr), timer(usedTimer_, 0, nullptr);
  used_ = false;
  auto f = std::move(feed_);
  playing_.clear(), last_.clear();
  if (f) f->write(pads::bytes(Json())), f.reset();
  h_.change();
}

void PadShare::stop() {
  const Json c = cfg();
  if (sharing()) for (const Json &d : c["to"].list()) h_.send(d.s(), Json{{"t", "pad.off"}});
  unplug();
  timer(beat_, 0, nullptr);
}

Json PadShare::view() {
  Json o = cfg(), devs = Json::List{}, offers = Json::List{};
  const Json all = h_.devices();
  for (const Json &d : all.list()) {
    if (d["id"].s().empty() || d["os"].is("android") || d["os"].is("ios")) continue;
    devs.push(Json{{"id", d["id"]}, {"name", d["name"].s()}, {"os", d["os"].s()}, {"connected", js::truthy(d["connected"])}});
  }
  for (const auto &[from, x] : offers_) {
    std::string name;
    for (const Json &d : devs.list()) if (d["id"].is(from)) { name = d["name"].s(); break; }
    offers.push(Json{{"from", from}, {"device", name}, {"name", x.name}});
  }
  o.set("devices", devs), o.set("offers", offers), o.set("canReceive", bool(h_.load)), o.set("driver", driverState_), o.set("busy", busy_), o.set("message", message_);
  o.set("playing", feed_ ? playing_ : ""), o.set("used", feed_ && used_);
  return o;
}

} // namespace td
