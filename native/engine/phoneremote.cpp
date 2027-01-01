// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phoneremote.h"
#include "js.h"
#include "jstext.h"
#include <algorithm>
#include <cmath>

namespace td {
namespace {

constexpr int kUsingMs = 3000; // input this recent: "in use now"
constexpr int kGyroMs = 120; // no word of the phone's turning for this long: it isn't turning (a stalled connection doesn't spin the view)
const char *const kOff = "Remote is off on this computer: turn it on in TwinDesk’s Remote page there";
const char *const kKeyboardOff = "Keyboard is off on this computer: turn it on in TwinDesk’s Keyboard page there";
const char *const kAway = "This computer’s mouse is on another device now (Cursor): bring it back first";

double num(const Json &v, double most) {
  const double d = js::number(v);
  return std::max(-most, std::min(most, std::isnan(d) ? 0 : d + 0.0));
}
bool button(const Json &b) { return b.kind() == Json::Number && b.num() >= 0 && b.num() <= 4 && b.num() == std::floor(b.num()); }
bool code(const Json &c) { // KeyboardEvent.code names (KeyA, ArrowLeft, MediaPlayPause…)
  const std::string &s = c.s();
  return !s.empty() && s.size() <= 32 && std::all_of(s.begin(), s.end(), [](char x) { return (x >= 'a' && x <= 'z') || (x >= 'A' && x <= 'Z') || (x >= '0' && x <= '9'); });
}

} // namespace

PhoneRemote::PhoneRemote(Clock &c, Hooks h) : clock_(c), h_(std::move(h)), supported_(bool(h_.load)) {}
PhoneRemote::~PhoneRemote() {
  *alive_ = false;
  for (const int t : {gyroTimer_, usedTimer_, usingTimer_}) if (t) clock_.cancel(t);
}

void PhoneRemote::timer(int &id, int ms, std::function<void()> fn) { // clearTimeout, setTimeout
  if (id) clock_.cancel(id);
  id = fn ? clock_.after(ms, [&id, fn = std::move(fn)] { id = 0, fn(); }) : 0;
}

bool PhoneRemote::took(const std::string &type, const Json &m) {
  if (type.compare(0, 7, "remote.") || type == "remote.state") return false;
  if (!h_.phone()) return true;
  const std::string t = type.substr(7);
  if (t == "hello") {
    opened_ = true;
    if (padOn()) padStart();
    state(), h_.change(), ask();
  // smooth: the helper eases the move out over about a frame instead of jumping (Smoother.cs).
  } else if (t == "mm") event(Json{{"t", "k.mm"}, {"dx", num(m["dx"], 4000)}, {"dy", num(m["dy"], 4000)}, {"smooth", m["smooth"].yes()}});
  else if (t == "md" || t == "mu") { if (button(m["b"])) event(Json{{"t", "k." + t}, {"b", m["b"]}}); }
  else if (t == "wh") event(Json{{"t", "k.wh"}, {"dx", num(m["dx"], 4000)}, {"dy", num(m["dy"], 4000)}, {"mode", "pixel"}});
  else if (t == "kd" || t == "ku") { if (code(m["code"])) event(Json{{"t", "k." + t}, {"code", m["code"]}}, m["voice"].yes()); }
  else if (t == "text") { // characters no key types here (Cyrillic, accents…): typed as they are. Control characters don't go
    if (!canType_ || m["text"].kind() != Json::String) return true;
    std::string text;
    int n = 0;
    for (size_t k = 0; k < m["text"].s().size() && n < 64;) {
      const size_t from = k;
      const uint32_t u = js::letter(m["text"].s(), k);
      if (u >= 0x20 && (u < 0x7f || u > 0x9f)) text += m["text"].s().substr(from, k - from), n++;
    }
    if (!text.empty() && take(m["voice"].yes())) h_.helper("type", Json{{"text", text}});
  } else if (t == "pad") {
    if (!feed_ || !fresh(m["n"]) || !take()) return true;
    feed(m);
    if (pads::touched(pads::bytes(m))) padUsed(true);
  } else if (t == "padKind") { // its PS or Xbox button on the phone: the other controller here, where there's a choice
    const std::string &k = m["kind"].s();
    if (pad_ && std::find(pad_->kinds.begin(), pad_->kinds.end(), k) != pad_->kinds.end() && k != kind() && feed_ && why().empty()) padKind(k);
  } else if (t == "laser") laser(m["on"].yes() && why().empty()); // the presentation remote's
  else if (t == "release") laser(false), release(), padUsed(false), opened_ = false, h_.change(); // the page closed
  return true;
}

// The phone went away holding a key (Wi-Fi dropped mid-press): let it go here.
void PhoneRemote::closed() { padN_ = 0, laser(false), release(), padStop(), opened_ = false, h_.change(); }

void PhoneRemote::laser(bool on) {
  if (!on && !laser_) return;
  laser_ = true;
  if (h_.laser) h_.laser(on);
}

// Why it isn't taken now, "" when it is.
std::string PhoneRemote::why() const { return !allowed() ? kOff : !h_.home() ? kAway : ""; }
std::string PhoneRemote::voiceWhy() const { return !js::truthy(h_.settings()["kvm"]["keyboard"]) ? kKeyboardOff : !h_.home() ? kAway : ""; }
std::string PhoneRemote::kind() const { return h_.settings()["remote"]["padKind"].is("ds4") ? "ds4" : "xbox"; }

void PhoneRemote::remote(const char *key, Json v) {
  Json r = h_.settings()["remote"];
  r.set(key, std::move(v)), h_.put(r);
}

void PhoneRemote::allow(bool on) {
  remote("allow", on);
  if (!on) release();
  state(), h_.change();
}

// On installs the driver the first time.
void PhoneRemote::pad(bool on) {
  remote("pad", on), h_.save();
  message_.clear();
  on ? padStart() : padStop();
  state(), h_.change();
}

void PhoneRemote::feed(const Json &m) {
  if (!motion_) return feed_->write(pads::bytes(m));
  timer(gyroTimer_, 0, nullptr);
  feed_->write(pads::motion(m));
  const auto &g = m["g"].list();
  if (std::none_of(g.begin(), g.end(), [](const Json &v) { return js::truthy(v); })) return;
  timer(gyroTimer_, kGyroMs, [this, m, id = feeds_] {
    if (!feed_ || id != feeds_) return;
    Json still = m;
    still.set("g", Json()), feed_->write(pads::motion(still));
  });
}

// Both copies of a state have its number: the first one that comes counts, and an older one never undoes a newer. A number far below the
// newest is a phone that started again; an older app sends none.
bool PhoneRemote::fresh(const Json &n) {
  if (n.kind() != Json::Number) return true;
  if (n.num() <= padN_ && padN_ - n.num() < 10000) return false;
  padN_ = n.num();
  return true;
}
void PhoneRemote::fast(uint32_t n, const std::string &b) {
  const size_t small = pads::bytes(Json()).size();
  static const std::string kStill = pads::motion(Json());
  if (!h_.phone() || !feed_ || (b.size() != small && b.size() != kStill.size()) || !fresh(double(n)) || !take()) return;
  std::string s = b;
  if (!motion_) s.resize(small), s[1] = char(s[1] & 0x3f);
  else {
    if (s.size() == small) s += kStill.substr(small); // its page doesn't know of the motion yet
    timer(gyroTimer_, 0, nullptr);
    std::string still = s;
    still.replace(small, 6, 6, '\0');
    if (still != s) timer(gyroTimer_, kGyroMs, [this, still, id = feeds_] { if (feed_ && id == feeds_) feed_->write(still); });
  }
  feed_->write(s);
  s[1] = char(s[1] & 0x3f); // as remote.pad's: its PS and touchpad don't count
  if (pads::touched(s)) padUsed(true);
}

// The controller is played now (Home's Controller card): until its page closes, or a while after the last press.
void PhoneRemote::padUsed(bool on) {
  timer(usedTimer_, pads::kUsingMs, on ? std::function<void()>([this] { padUsed(false); }) : nullptr);
  if (on == used_) return;
  used_ = on, h_.change();
}

void PhoneRemote::padZero() { timer(gyroTimer_, 0, nullptr), feed_->write(motion_ ? pads::motion(Json()) : pads::bytes(Json())); }

void PhoneRemote::padKind(const std::string &kind) {
  remote("padKind", kind == "ds4" ? "ds4" : "xbox"), h_.save();
  if (feed_) { // plugged in again as the other one
    padStop();
    clock_.after(300, [this, alive = alive_] { if (*alive) padStart(); });
  }
  h_.change();
}

void PhoneRemote::say(const char *busy, const std::string &message) { busy_ = busy, message_ = message, h_.change(); }

void PhoneRemote::padStart() {
  if (feed_ || !busy_.empty() || !h_.load || !h_.phone()) return;
  if (!pad_) pad_ = h_.load();
  say("Checking…", message_);
  const auto over = [this, alive = alive_](const std::string &why) {
    if (!*alive) return;
    if (!why.empty()) return remote("pad", false), h_.save(), say("", why), state(); // not installed (the prompt declined, the download failed): off again, and why
    say("", message_);
    if (!padOn() || feed_ || !h_.phone()) return;
    motion_ = pad_->motion && kind() == "ds4";
    feed_ = pad_->feed(kind(), motion_, [this, alive, id = ++feeds_](bool failed) {
      if (!*alive || !feed_ || id != feeds_) return;
      feed_.reset();
      if (padOn() && failed) message_ = "The controller stopped: turn Real gamepad off and on again";
      state(), h_.change();
    });
    state(), h_.change();
  };
  pad_->check([this, alive = alive_, over](const std::string &why, const Json &c) {
    if (!*alive) return;
    if (!why.empty()) return over(why);
    if (!js::truthy(c["supported"])) return supported_ = false, say("", c["message"].s().empty() ? "Not on this computer" : c["message"].s());
    if (js::truthy(c["installed"])) return over("");
    say("Installing…", message_), pad_->install(over);
  });
}

void PhoneRemote::padStop() {
  padUsed(false);
  if (feed_) padZero(), feed_.reset(); // unplugged when its stdin closes
}

void PhoneRemote::refresh() { state(), h_.change(); }

void PhoneRemote::state() {
  if (!h_.phone()) return;
  const std::string no = why(), voice = voiceWhy();
  Json m{{"t", "remote.state"}, {"allowed", no.empty()}, {"off", !allowed()}, {"why", no}, {"pad", no.empty() && feed_}};
  if (feed_) {
    Json kinds = Json::List{};
    for (const auto &k : pad_->kinds) kinds.push(k);
    m.set("padKind", kind()), m.set("padKinds", kinds), m.set("gyro", motion_);
  }
  m.set("text", canType_), m.set("voice", voice.empty()), m.set("voiceWhy", voice); // off: the page offers Turn on (pair.sync)
  h_.tell(m);
}

Json PhoneRemote::off() { return Json{{"t", "remote.state"}, {"allowed", false}, {"off", true}, {"why", kOff}, {"voice", false}, {"voiceWhy", kKeyboardOff}}; }

// Whether the helper types text (an older one doesn't; nor does Linux on Wayland): the phone sends remote.text only then.
void PhoneRemote::ask() {
  h_.layout([this, alive = alive_](const Json &r) {
    if (!*alive || r.kind() == Json::Null || r["type"].yes() == canType_) return;
    canType_ = !canType_, state();
  });
}

// Input from the phone is taken now (or the phone hears why not); it's "in use".
bool PhoneRemote::take(bool voice) {
  const int64_t now = clock_.now();
  if (!(voice ? voiceWhy() : why()).empty()) {
    refused_ = true;
    if (now - refusedAt_ > 1000) refusedAt_ = now, state(), h_.change(); // it says why on its Remote page: at most once a second
    return false;
  }
  if (std::exchange(refused_, false)) state(); // taken again: the phone hears it
  const int64_t was = std::exchange(last_, now);
  if (now - was > kUsingMs) h_.change(); // "in use now"
  timer(usingTimer_, kUsingMs + 100, [this] { h_.change(); });
  return true;
}

void PhoneRemote::event(Json ev, bool voice) {
  if (!take(voice)) return;
  if (ev["t"].is("k.md") || ev["t"].is("k.kd")) held_ = true;
  h_.helper("inject", Json{{"ev", std::move(ev)}});
}

void PhoneRemote::release() {
  if (feed_) padZero();
  if (!std::exchange(held_, false)) return;
  if (h_.home()) h_.helper("releaseAll", Json());
}

Json PhoneRemote::view() const { // the Remote tab's
  Json kinds = Json::List{};
  if (pad_) for (const auto &k : pad_->kinds) kinds.push(k);
  else if (supported_) kinds = Json::List{"xbox", "ds4"}; // a choice where the driver has one (Windows, Linux)
  return Json{{"allow", allowed()}, {"why", why()}, {"opened", opened_ && h_.phone()}, {"using", clock_.now() - last_ < kUsingMs}, {"pad", Json{
    {"on", padOn()}, {"supported", supported_}, {"live", bool(feed_)}, {"used", feed_ && used_}, {"busy", busy_}, {"message", supported_ || !message_.empty() ? message_ : h_.note},
    {"name", !pad_ ? "" : !pad_->kinds.empty() && kind() == "ds4" ? "DualShock 4" : pad_->name}, {"kind", kind()}, {"kinds", kinds}}}};
}

// ---- several phones ----

PhoneRemote *PhoneRemotes::of(const std::string &phone) const {
  for (const auto &x : made_) if (x.first == phone) return x.second.get();
  return nullptr;
}
void PhoneRemotes::unit(const std::string &phone) {
  if (phone.empty() || of(phone) || !h_.wanted()) return;
  auto r = h_.make(phone);
  r->refresh(); // its page may be open already
  made_.emplace_back(phone, std::move(r));
}
bool PhoneRemotes::load() {
  for (const auto &p : h_.phones()) unit(p);
  return loaded();
}
bool PhoneRemotes::took(const std::string &phone, const std::string &type, const Json &m) {
  if (PhoneRemote *r = of(phone)) return r->took(type, m);
  if (type == "remote.hello") h_.tell(phone, PhoneRemote::off()); // off here: its Remote page hears so
  return !type.compare(0, 7, "remote.");
}
void PhoneRemotes::fast(const std::string &phone, uint32_t n, const std::string &b) { if (PhoneRemote *r = of(phone)) r->fast(n, b); }
void PhoneRemotes::closed(const std::string &phone) { if (PhoneRemote *r = of(phone)) r->closed(); }
void PhoneRemotes::allow(bool on) { for (const auto &x : made_) x.second->allow(on); }
void PhoneRemotes::pad(bool on) { if (PhoneRemote *r = of(h_.active())) r->pad(on); }
void PhoneRemotes::padKind(const std::string &kind) { if (PhoneRemote *r = of(h_.active())) r->padKind(kind); }
void PhoneRemotes::refresh() { for (const auto &x : made_) x.second->refresh(); }
Json PhoneRemotes::view() const {
  const PhoneRemote *r = of(h_.active());
  if (!r && !made_.empty()) r = made_.front().second.get();
  return r ? r->view() : Json();
}

} // namespace td
