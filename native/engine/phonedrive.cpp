// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonedrive.h"
#include "js.h"
#include <algorithm>
#include <cmath>

namespace td {

using namespace android;

namespace {
constexpr int kIdle = 600;       // no `end` came: the fingers lift by themselves
constexpr int kStroke = 150;     // one stroke for this much pinching
constexpr int kPush = 120;       // P.RESISTANCE_PX
double number(const Json &v) { // Number(v) || 0
  const double n = v.kind() == Json::Number ? v.num() : v.kind() == Json::String ? atof(v.s().c_str()) : v.kind() == Json::Bool ? v.yes() : 0;
  return std::isfinite(n) ? n : 0;
}
double within(double v, double low, double high) { return std::max(low, std::min(high, v)); }
double rounded(double v) { return std::floor(v + 0.5); }
} // namespace

// ---- the pinch ----

// Where the two fingers go for one at `at`: along the long side, off the edges, where the system's gestures are.
Pinch::Room Pinch::room(const At &at, const Display &d) {
  const double shorter = std::min(d.w, d.h);
  const double dpi = d.dpi > 50 && d.dpi < 2000 ? d.dpi : shorter / 2.7; // an old app says none: a phone's short side in inches
  const double margin = std::max(8.0, rounded(dpi * 0.3));
  Room o{};
  o.vertical = d.h > d.w;
  const double length = o.vertical ? d.h : d.w, cross = o.vertical ? d.w : d.h;
  o.max = std::min({(length - 2 * margin) / 2 - 1, length * 0.3, dpi * 1.6});
  o.min = std::min(dpi * 0.6, o.max * 0.6); // Android takes two fingers nearer than 27 mm for none
  o.max = std::max(o.max, 9.0), o.min = std::max(4.0, std::min(o.min, o.max - 4));
  const double along = std::max(margin + o.max, std::min(length - 1 - margin - o.max, o.vertical ? at.y : at.x));
  const double across = std::max(margin, std::min(cross - 1 - margin, o.vertical ? at.x : at.y));
  o.x = o.vertical ? across : along, o.y = o.vertical ? along : across;
  return o;
}
void Pinch::feed(PhoneHand *hand, const Json &m, const At *at, const Display &d) {
  if (m["phase"].is("end")) return end();
  if (!hand || !at || at->buttons || !(d.w > 0) || !(d.h > 0)) return end(); // a button held is a drag
  if (m["phase"].is("begin")) end();
  if (active() && (hand_ != hand || d_.w != d.w || d_.h != d.h)) end();
  const double v = number(m["v"]);
  if (v != 0) {
    const double k = within(1 + v, 0.5, 2); // the fingers' gap changes as the magnification does
    hand->fingers() ? touch(hand, *at, d, v, k) : stroke(hand, *at, d, v, k);
  }
  if (!down_) return;
  clock_.cancel(timer_);
  timer_ = clock_.after(kIdle, [this] { timer_ = 0, end(); });
}
void Pinch::cancel() {
  if (stroke_) clock_.cancel(stroke_->timer), stroke_.reset();
  up();
}
void Pinch::touch(PhoneHand *hand, const At &at, const Display &d, double v, double k) {
  if (!down_) down(hand, at, d, v);
  double r = r_ * k;
  // At the edge of the room and still going: lift, and come down again where there's room.
  if ((v > 0 && r > room_.max && r_ >= room_.max - 0.5) || (v < 0 && r < room_.min && r_ <= room_.min + 0.5)) {
    up(), down(hand, at, d, v);
    r = r_ * k;
  }
  r_ = within(r, room_.min, room_.max);
  both(Move);
}
void Pinch::down(PhoneHand *hand, const At &at, const Display &d, double v) {
  room_ = room(at, d), r_ = v > 0 ? room_.min : room_.max; // spreading starts near, pinching in starts far
  hand_ = hand, d_ = d, down_ = true;
  both(Down);
}
void Pinch::both(int action) {
  for (const int k : {0, 1}) {
    const double r = k ? r_ : -r_;
    hand_->finger(action, 1001 + k, room_.vertical ? room_.x : room_.x + r, room_.vertical ? room_.y + r : room_.y, d_.w, d_.h);
  }
}
void Pinch::up() {
  if (timer_) clock_.cancel(timer_), timer_ = 0;
  if (std::exchange(down_, false)) both(Up);
}
void Pinch::stroke(PhoneHand *hand, const At &at, const Display &d, double v, double k) {
  const int way = v > 0 ? 1 : -1;
  if (stroke_ && stroke_->way != way) flush();
  if (!stroke_) {
    const Room g = room(at, d);
    const double from = v > 0 ? g.min : g.max;
    stroke_ = Stroke{g, way, from, from, clock_.after(kStroke, [this] { flush(); })};
    hand_ = hand, d_ = d;
  }
  stroke_->to = within(stroke_->to * k, stroke_->room.min, stroke_->room.max);
}
void Pinch::flush() {
  if (!stroke_) return;
  const Stroke b = *stroke_;
  clock_.cancel(b.timer), stroke_.reset();
  if (std::abs(b.to - b.from) >= 2) hand_->pinch(b.room.x, b.room.y, b.from, b.to, b.room.vertical);
}

// ---- the phone ----

PhoneDrive::PhoneDrive(Clock &clock, Json settings, Hooks h) : clock_(clock), s_(std::move(settings)), h_(std::move(h)), input_(clock, [this](const Json &m) { h_.send(m); }), pinch_(clock) {}
PhoneDrive::~PhoneDrive() {
  if (pointer_) clock_.cancel(pointer_);
}

void PhoneDrive::phone(Phone p) {
  if (p.id != p_.id) stop(false), pressed_.clear(), enterEaten_ = false;
  p_ = std::move(p);
}
void PhoneDrive::control(PhoneHand *hand) {
  if (hand == control_) return;
  if (control_) pinch_.cancel();
  control_ = hand;
  if (!hand) stop(true);
}
PhoneHand *PhoneDrive::hand() {
  if (control_ && !byPhone()) return control_;
  return p_.input ? &input_ : nullptr;
}
void PhoneDrive::message(const Json &m) {
  const std::string &t = m["t"].s();
  // Fingers are down: the pointer and the wheel wait; a click or a key lifts them first.
  if (pinch_.active()) {
    if (t == "k.mm" || t == "k.wh") return;
    if (t == "k.md" || t == "k.kd" || t == "kvm.take" || t == "kvm.release") pinch_.cancel();
  }
  if (t == "kvm.take") take(m);
  else if (t == "kvm.release") stop(false);
  else if (t == "k.mm") move(m);
  else if (t == "k.md" || t == "k.mu") button(m);
  else if (t == "k.wh") wheel(m);
  else if (t == "k.kd" || t == "k.ku") key(m);
  else if (t == "k.ge") gesture(m);
  else if (t == "kvm.lock" && at_) at_->locked = m["on"].yes(); // the way back isn't taken
}

void PhoneDrive::take(const Json &m) {
  const Pinch::Display &d = p_.display;
  if (!hand() || !(d.w > 0)) {
    h_.answer(Json{{"t", "kvm.refuse"}, {"route", m["route"]}, {"why", "not_allowed"}});
    if (d.w > 0 && (byPhone() || (!control_ && phonemodes::inputPicked(s_["phone"]) != phonemodes::ByAdb))) { // the phone does it itself, once allowed
      h_.send(Json{{"t", "phone.input.ask"}});
      h_.popup(Json{{"key", "On the phone, allow TwinDesk to control it (the notification there)"}});
    } else h_.popup(Json{{"key", control_ ? "The phone isn’t ready yet" : "Set up wireless debugging on the Phone page first"}});
    return;
  }
  double off = number(m["offset"]);
  off = off == 0 ? 0.5 : within(off, 0, 1);
  At a;
  a.route = m["route"], a.side = js::truthy(m["side"]) ? m["side"].s() : "left", a.mouse = !(m["mouse"].kind() == Json::Bool && !m["mouse"].yes());
  a.x = a.side == "left" ? 0 : a.side == "right" ? d.w - 1 : off * (d.w - 1);
  a.y = a.side == "top" ? 0 : a.side == "bottom" ? d.h - 1 : off * (d.h - 1);
  at_ = a, keys_.clear(), held_.clear();
  h_.answer(Json{{"t", "kvm.accept"}, {"route", m["route"]}});
  if (!(s_["phone"]["hopWake"].kind() == Json::Bool && !s_["phone"]["hopWake"].yes())) // the screen on for the pointer
    hand() == &input_ ? h_.send(Json{{"t", "phone.wake"}}) : hand()->tap(Wakeup);
  hover();
  h_.driving(true);
}

// The pointer is where we say; the app draws it there.
void PhoneDrive::pointer(bool on) {
  const int64_t now = clock_.now();
  const int gap = p_.ble ? 40 : 8; // Bluetooth: fewer
  if (on && now - pointed_ < gap) {
    if (pointer_) clock_.cancel(pointer_);
    pointer_ = clock_.after(gap, [this] { pointer_ = 0, pointer(true); });
    return;
  }
  pointed_ = now;
  h_.send(on && at_ ? Json{{"t", "phone.pointer"}, {"on", true}, {"x", rounded(at_->x)}, {"y", rounded(at_->y)}} : Json{{"t", "phone.pointer"}, {"on", false}});
}
void PhoneDrive::hover() {
  const Pinch::Display &d = p_.display;
  PhoneHand *const to = hand();
  if (!at_ || !(d.w > 0) || !to) return;
  if (at_->buttons) to->mouse(Move, at_->x, at_->y, d.w, d.h, 0, at_->buttons);
  else if (!(s_["phone"]["hover"].kind() == Json::Bool && !s_["phone"]["hover"].yes())) to->mouse(HoverMove, at_->x, at_->y, d.w, d.h, 0, 0);
  pointer(true);
}

void PhoneDrive::move(const Json &m) {
  const Pinch::Display &d = p_.display;
  if (!at_ || !(d.w > 0) || !at_->mouse) return;
  const Json &k = s_["kvm"];
  const double speed = number(k["speed"]), scale = within((d.dpi > 0 ? d.dpi : 420) / 160, 1, 3.5) * (speed != 0 ? speed : 1);
  const double dx = number(m["dx"]) * scale, dy = number(m["dy"]) * scale;
  // Back over the edge toward this computer, after a little push.
  const std::string &s = at_->side;
  const bool across = s == "left" || s == "right";
  const double by = across ? dx : dy;
  const bool edge = s == "left" ? at_->x <= 0 : s == "right" ? at_->x >= d.w - 1 : s == "top" ? at_->y <= 0 : at_->y >= d.h - 1;
  if (edge && (s == "left" || s == "top" ? by < 0 : by > 0)) {
    at_->push += std::abs(by);
    if (at_->push > std::max(8.0, (k["resistancePx"].kind() == Json::Number ? k["resistancePx"].num() : kPush) / 3) && !at_->locked) return home();
  } else at_->push = 0;
  at_->x = within(at_->x + dx, 0, d.w - 1), at_->y = within(at_->y + dy, 0, d.h - 1);
  hover();
}
void PhoneDrive::home() {
  const Pinch::Display &d = p_.display;
  const bool across = at_->side == "left" || at_->side == "right";
  const double offset = across ? at_->y / std::max(1.0, d.h - 1) : at_->x / std::max(1.0, d.w - 1);
  const Json route = at_->route;
  stop(false);
  h_.answer(Json{{"t", "kvm.home"}, {"route", route}, {"offset", offset}});
}
void PhoneDrive::stop(bool tell) {
  pinch_.cancel();
  if (!at_) return;
  const Pinch::Display &d = p_.display;
  PhoneHand *const to = d.w > 0 ? hand() : nullptr;
  if (to && at_->buttons) to->mouse(Up, at_->x, at_->y, d.w, d.h, at_->buttons, 0);
  if (to) to->mouse(HoverExit, at_->x, at_->y, d.w, d.h, 0, 0); // without it Android keeps a mouse hovering where it was
  for (const std::string &code : std::vector<std::string>(held_)) key(Json{{"t", "k.ku"}, {"code", code}});
  const Json route = at_->route;
  at_.reset();
  if (pointer_) clock_.cancel(pointer_), pointer_ = 0;
  pointer(false);
  if (tell) h_.answer(Json{{"t", "kvm.home"}, {"route", route}});
  h_.driving(false);
}

void PhoneDrive::button(const Json &m) {
  const Pinch::Display &d = p_.display;
  PhoneHand *const to = hand();
  if (!at_ || !(d.w > 0) || !to) return;
  const bool down = m["t"].is("k.md");
  const int b = m["b"].i();
  // Right is Back, the middle one Home; the left one is the mouse's.
  if (b == 1) return to->backOrScreenOn(down ? Down : Up);
  if (b == 2 || b == 3) return down ? to->tap(b == 2 ? Home : Back) : void();
  const int bit = b == 4 ? 16 : 1;
  at_->buttons = down ? at_->buttons | bit : at_->buttons & ~bit;
  to->mouse(down ? Down : Up, at_->x, at_->y, d.w, d.h, bit, at_->buttons);
}
void PhoneDrive::wheel(const Json &m) {
  const Pinch::Display &d = p_.display;
  PhoneHand *const to = hand();
  if (!at_ || !(d.w > 0) || !to) return;
  const double by = (m["mode"].is("line") ? 1 : 40) * (s_["kvm"]["reverseScroll"].yes() ? 1 : -1);
  const double hs = number(m["dx"]) / by, vs = number(m["dy"]) / by;
  if (hs != 0 || vs != 0) to->scroll(at_->x, at_->y, d.w, d.h, hs, vs, at_->buttons);
}

void PhoneDrive::key(const Json &m) {
  PhoneHand *const to = hand();
  if (!at_ || !to || m["code"].kind() != Json::String) return;
  std::string code = m["code"].s();
  const bool down = m["t"].is("k.kd");
  const Json &ph = s_["phone"];
  if (code == "Enter" || code == "NumpadEnter") { // sends, in a chat app; its release goes with it (shared/phonechat.js)
    if (!down && std::exchange(enterEaten_, false)) return;
    static const std::set<std::string> chats{"com.whatsapp", "com.whatsapp.w4b", "com.instagram.android", "com.instagram.lite", "org.telegram.messenger", "org.telegram.messenger.web", "org.telegram.plus", "com.facebook.orca", "com.facebook.mlite"};
    const bool chat = chats.count(p_.app), on = !(ph["enterSends"].kind() == Json::Bool && !ph["enterSends"].yes());
    if (down && on && !p_.app.empty() && (chat || ph["enterAll"].yes()) && !(keys_.meta() & 1)) {
      h_.send(chat ? Json{{"t", "phone.send"}} : Json{{"t", "phone.send"}, {"all", true}});
      enterEaten_ = true;
      return;
    }
  }
  // A letter goes by what it types here: an AZERTY Ctrl+A is Ctrl+A there (shared/phonetype.js).
  const auto was = pressed_.find(code);
  const std::string own = code;
  if (was != pressed_.end()) code = was->second;
  else if (down) {
    const std::string &ch = m["ch"].s();
    if (ch.size() == 1 && isalpha(uint8_t(ch[0]))) code = std::string("Key") + char(toupper(ch[0]));
    pressed_[own] = code;
  }
  if (!down) pressed_.erase(own);
  if (android::meta(code)) {
    const auto h = std::find(held_.begin(), held_.end(), code);
    if (down && h == held_.end()) held_.push_back(code);
    else if (!down && h != held_.end()) held_.erase(h);
  }
  const KeyState::Event e = keys_.event(code, down);
  if (e.keycode) to->key(down ? Down : Up, e.keycode, e.meta);
}
void PhoneDrive::gesture(const Json &m) {
  PhoneHand *const to = hand();
  if (m["g"].is("zoom")) {
    const Pinch::At a = at_ ? Pinch::At{at_->x, at_->y, at_->buttons} : Pinch::At{};
    return pinch_.feed(to, m, at_ ? &a : nullptr, p_.display);
  }
  if (!to || m["phase"].is("begin") || m["phase"].is("change")) return;
  static const std::map<std::string, int> all{{"back", Back}, {"overview", AppSwitch}, {"appWindows", AppSwitch}, {"desktop", Home}, {"launcher", AllApps}};
  const auto k = all.find(m["g"].s());
  if (k != all.end()) to->tap(k->second);
}

} // namespace td
