// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "phonedrive.h"
#include "js.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace td {

namespace {
double number(const Json &v) { // Number(v) || 0
  if (v.kind() != Json::String) return std::isfinite(v.num()) ? v.num() : 0;
  char *end = nullptr;
  const double d = std::strtod(v.c(), &end);
  return end == v.c() || *end || !std::isfinite(d) ? 0 : d;
}
double rounded(double v) { return std::floor(v + 0.5); }
double within(double v, double low, double high) { return std::max(low, std::min(high, v)); }
bool no(const Json &v) { return v.kind() == Json::Bool && v.num() == 0; }  // === false
bool yes(const Json &v) { return v.kind() == Json::Bool && v.num() != 0; } // === true
bool isEnter(const std::string &code) { return code == "Enter" || code == "NumpadEnter"; }
std::string swapped(const std::string &code) { // P.mapKeyFromOtherPlatform
  return code == "ControlLeft" ? "MetaLeft" : code == "ControlRight" ? "MetaRight" : code == "MetaLeft" ? "ControlLeft" : code == "MetaRight" ? "ControlRight" : code;
}
constexpr const char *kBlocked = "Xiaomi blocks touch and keys: on the phone, Developer options › USB debugging (Security settings)";
} // namespace

// ---- a pinch ----

Pinch::~Pinch() {
  if (timer_) clock_.cancel(timer_);
  if (stroke_) clock_.cancel(stroke_);
}

// Where the two fingers go on this screen. They start at least 1.2 inches apart: Android's detector ignores two fingers closer
// than about 27 mm.
Pinch::Room Pinch::room(const At &at, const Screen &d) {
  const double shorter = std::min(d.w, d.h), dpi = d.dpi > 50 && d.dpi < 2000 ? d.dpi : shorter / 2.7;
  const double margin = std::max(8.0, rounded(dpi * 0.3)); // off the edges, where the system's gestures are
  const bool vertical = d.h > d.w;
  const double length = vertical ? d.h : d.w, cross = vertical ? d.w : d.h;
  double max = std::min({(length - 2 * margin) / 2 - 1, length * 0.3, dpi * 1.6}), min = std::min(dpi * 0.6, max * 0.6);
  max = std::max(max, 9.0), min = std::max(4.0, std::min(min, max - 4));
  const double a = vertical ? at.y : at.x, c = vertical ? at.x : at.y;
  const double along = std::max(margin + max, std::min(length - 1 - margin - max, a)), across = std::max(margin, std::min(cross - 1 - margin, c));
  return {vertical ? across : along, vertical ? along : across, vertical, min, max};
}

void Pinch::feed(PhoneControl *control, PhoneInput *input, const Json &m, const At *at, const Screen *d) {
  if (m["phase"].is("end")) return end();
  // A button held is a drag, not a pinch; nothing to put the fingers on: let go.
  if ((!control && !input) || !at || at->buttons || !d || !(d->w > 0) || !(d->h > 0)) return end();
  if (m["phase"].is("begin")) end();
  if (active() && (control_ != control || input_ != input || !(d_ == *d))) end(); // another session or a turn
  const double v = number(m["v"]);
  if (v != 0) {
    const double k = within(1 + v, 0.5, 2); // the fingers' gap changes as the magnification does
    if (control) {
      control_ = control, input_ = nullptr;
      if (!on_) down(*at, *d, v);
      double r = r_ * k;
      // At the edge of the room and still going: lift, and come down again where there's room.
      if ((v > 0 && r > g_.max && r_ >= g_.max - 0.5) || (v < 0 && r < g_.min && r_ <= g_.min + 0.5)) {
        up();
        control_ = control;
        down(*at, *d, v);
        r = r_ * k;
      }
      r_ = within(r, g_.min, g_.max);
      this->at(android::Move);
    } else {
      const int dir = v > 0 ? 1 : -1;
      if (batch_ && dir != dir_) flush(); // the other way: a stroke of its own
      if (!batch_) {
        g_ = room(*at, *d), d_ = *d, control_ = nullptr, input_ = input;
        from_ = to_ = v > 0 ? g_.min : g_.max, dir_ = dir, batch_ = true;
        stroke_ = clock_.after(150, [this] { stroke_ = 0, flush(); });
      }
      to_ = within(to_ * k, g_.min, g_.max);
    }
  }
  if (on_) { // no `end` comes when the link drops it: the fingers lift by themselves
    if (timer_) clock_.cancel(timer_);
    timer_ = clock_.after(600, [this] { timer_ = 0, end(); });
  }
}

void Pinch::cancel() {
  if (stroke_) clock_.cancel(std::exchange(stroke_, 0));
  batch_ = false;
  up();
}
void Pinch::down(const At &at, const Screen &d, double v) {
  g_ = room(at, d), d_ = d;
  r_ = v > 0 ? g_.min : g_.max; // spreading starts near, pinching in starts far
  on_ = true;
  this->at(android::Down);
}
void Pinch::at(int action) {
  if (!control_) return;
  for (const int s : {-1, 1}) control_->touch(action, s < 0 ? 1001 : 1002, g_.vertical ? g_.x : g_.x + s * r_, g_.vertical ? g_.y + s * r_ : g_.y, d_.w, d_.h);
}
void Pinch::up() {
  if (timer_) clock_.cancel(std::exchange(timer_, 0));
  if (std::exchange(on_, false)) at(android::Up);
}
void Pinch::flush() {
  if (!std::exchange(batch_, false)) return;
  if (stroke_) clock_.cancel(std::exchange(stroke_, 0));
  if (std::fabs(to_ - from_) >= 2) input_->pinch(g_.x, g_.y, from_, to_, g_.vertical);
}

// ---- the sessions ----

PhoneDrive::PhoneDrive(Clock &clock, Os os, bool several, Hooks h)
    : clock_(clock), os_(os), several_(several), h_(std::move(h)), input_(clock, [this](const Json &m) { h_.send(m); }), pinch_(clock) {}
PhoneDrive::~PhoneDrive() {
  if (pointerTimer_) clock_.cancel(pointerTimer_);
  if (padTimer_) clock_.cancel(padTimer_);
}

PhoneHand *PhoneDrive::hand() { return byControl() ? static_cast<PhoneHand *>(control_) : s_.phoneInput ? &input_ : nullptr; }
std::optional<Pinch::Screen> PhoneDrive::display() const {
  if (s_.display.kind() != Json::Object) return {};
  return Pinch::Screen{number(s_.display["w"]), number(s_.display["h"]), number(s_.display["dpi"])};
}

void PhoneDrive::set(PhoneControl *c) {
  pinch_.gone();
  uhid_ = {};
  control_ = c, controls_++;
}

void PhoneDrive::up(PhoneControl *c, bool back) {
  if (tvAdb()) {
    input_.stop();
    if (k_) k_->buttons = 0;
  }
  set(c);
  // A session that ended without its hover exit left Android a mouse hovering over the status bar or the gesture area: edges and
  // gesture navigation stop answering until the phone restarts. Any hover exit from here clears it.
  if (const auto d = display()) c->mouse(android::HoverExit, 0, 0, d->w, d->h, 0, 0);
  if (back && k_) wake(), hover();
  if (several_ && os_ != Mac && k_) hover(); // taken while the connection was down: the pointer goes where it should be
}

// Goes home after ms if it's still this crossing without a way to the phone.
void PhoneDrive::later(int crossing, int ms, std::function<bool()> still) {
  clock_.after(ms, safe([this, crossing, still = std::move(still)] { if (k_ && k_->n == crossing && still()) goHome(); }));
}

void PhoneDrive::lost() {
  set(nullptr);
  if (!several_ || os_ == Mac) return end(true);
  const bool there = tvAdb() && s_.phoneInput;
  if (there && k_) k_->buttons = 0;
  if (k_) { // driving goes on through a short gap: the connection is tried again in 2 s
    const Json route = k_->route;
    clock_.after(8000, safe([this, route] { if (k_ && k_->route.text() == route.text() && (!control_ || control_->closed()) && !(tvAdb() && s_.phoneInput)) goHome(); }));
  }
  if (there && k_) hover();
}

// ---- the crossing's ----

void PhoneDrive::handle(const Json &m) {
  const std::string &t = m["t"].s();
  if (pinch_.active()) { // its fingers are down: the pointer and the wheel wait; a click or a key lifts them first
    if (t == "k.mm" || t == "k.wh") return;
    if (t == "k.md" || t == "k.kd" || t == "kvm.take" || t == "kvm.release") pinch_.cancel();
  }
  if (t == "k.mm") move(m);
  else if (t == "k.md" || t == "k.mu") button(m);
  else if (t == "k.wh") wheel(m);
  else if (t == "k.kd" || t == "k.ku") key(m);
  else if (t == "k.ge") gesture(m);
  else if (t == "kvm.take") take(m);
  else if (t == "kvm.release") end(false);
  else if (t == "kvm.lock" && k_) k_->locked = yes(m["on"]); // the way back isn't taken
}

void PhoneDrive::take(const Json &m) {
  const auto d = display();
  const Json route = m["route"];
  const bool waits = several_ && os_ != Mac, pending = !hand(); // waits: taken anyway while the connection comes back, its pointer shows at once
  if (!d || (waits ? pending && s_.state != "connecting" && s_.state != "error" && s_.state != "ready" : pending && !s_.resting)) {
    if (h_.log) h_.log("[phone] take refused (state " + s_.state + ", input " + (pending ? "down" : "up") + ", display " + (d ? "known" : "unknown") + ")");
    h_.soon(safe([this, route] {
      Json r{{"t", "kvm.refuse"}};
      if (route.kind() != Json::Null) r.set("route", route);
      r.set("why", "not_allowed"), h_.kvm(r);
    }));
    if (d && (tvAdb() || viaPhone() || (s_.state != "ready" && strcmp(inputMode(), "adb")))) { // the phone does it itself, once allowed
      h_.send(Json{{"t", "phone.input.ask"}});
      popup("On the phone, allow TwinDesk to control it (the notification there)");
    } else popup(s_.state == "ready" ? "The phone isn’t ready yet" : "Set up wireless debugging on the Phone page first");
    return;
  }
  const double part = number(m["offset"]), off = within(part != 0 ? part : 0.5, 0, 1);
  const std::string side = m["side"] ? js::str(m["side"]) : "left";
  k_ = Drive{++crossings_, route, side == "left" ? 0 : side == "right" ? d->w - 1 : off * (d->w - 1), side == "top" ? 0 : side == "bottom" ? d->h - 1 : off * (d->h - 1), side};
  k_->mouse = !no(m["mouse"]);
  keys_.clear();
  if (waits && pending) {
    if (h_.log) h_.log("[phone] take while the connection is down (" + s_.state + "): waiting for it");
    h_.kick();
    clock_.after(8000, safe([this, route] { if (k_ && k_->route.text() == route.text() && (!control_ || control_->closed()) && !(tvAdb() && s_.phoneInput)) goHome(); }));
  }
  if (s_.blocked) popup(kBlocked);
  h_.soon(safe([this, route] { // after the crossing's own take returned
    Json r{{"t", "kvm.accept"}};
    if (route.kind() != Json::Null) r.set("route", route);
    h_.kvm(r);
  }));
  wake();
  hover();
  if (s_.resting) { // its session is coming back; home again if it doesn't
    h_.kick();
    if (!hand()) later(k_->n, 8000, [this] { return !hand(); });
  }
  h_.change();
}

// The pointer is where we say; the app draws it there.
void PhoneDrive::pointer(bool on) {
  const int64_t now = clock_.now();
  const int gap = s_.phoneInput && !byControl() ? 40 : os_ == Mac && !several_ ? 16 : 8; // through the session (maybe Bluetooth): fewer
  if (on && now - pointerAt_ < gap) {
    if (pointerTimer_) clock_.cancel(pointerTimer_);
    pointerTimer_ = clock_.after(gap, [this] { pointerTimer_ = 0, pointer(true); });
    return;
  }
  pointerAt_ = now;
  h_.send(on && k_ ? Json{{"t", "phone.pointer"}, {"on", true}, {"x", rounded(k_->x)}, {"y", rounded(k_->y)}} : Json{{"t", "phone.pointer"}, {"on", false}});
}

void PhoneDrive::hover() {
  const auto d = display();
  PhoneHand *const c = hand();
  if (!k_ || !d || !c) return;
  if (k_->buttons) c->mouse(android::Move, k_->x, k_->y, d->w, d->h, 0, k_->buttons);
  else if (!no(s_.phone["hover"])) c->mouse(android::HoverMove, k_->x, k_->y, d->w, d->h, 0, 0); // Phone › Hover
  pointer(true);
}

void PhoneDrive::move(const Json &m) {
  const auto d = display();
  if (!k_ || !d || !k_->mouse) return;
  const double speed = number(s_.kvm["speed"]), dpi = d->dpi != 0 ? d->dpi : 420, scale = within(dpi / 160, 1, 3.5) * (speed != 0 ? speed : 1);
  const double dx = number(m["dx"]) * scale, dy = number(m["dy"]) * scale;
  Drive &k = *k_;
  // Back over the edge toward this computer (after a little push, the resistance).
  const bool left = k.side == "left", right = k.side == "right", top = k.side == "top", bottom = k.side == "bottom";
  const double back = left || right ? dx : dy;
  const bool at = left ? k.x <= 0 : right ? k.x >= d->w - 1 : top ? k.y <= 0 : bottom && k.y >= d->h - 1;
  if (at && (left || top ? back < 0 : back > 0)) {
    k.push += std::fabs(back);
    const Json &resistance = s_.kvm["resistancePx"];
    if (k.push > std::max(8.0, (resistance.kind() == Json::Null ? 120 : number(resistance)) / 3) && !k.locked) return goHome();
  } else k.push = 0;
  k.x = std::max(0.0, std::min(d->w - 1, k.x + dx));
  k.y = std::max(0.0, std::min(d->h - 1, k.y + dy));
  hover();
}

void PhoneDrive::goHome() {
  const auto d = display();
  if (!k_) return;
  const double w = d ? d->w : 0, h = d ? d->h : 0;
  const double offset = k_->side == "left" || k_->side == "right" ? k_->y / std::max(1.0, h - 1) : k_->x / std::max(1.0, w - 1);
  const Json route = k_->route;
  end(false);
  Json r{{"t", "kvm.home"}};
  if (route.kind() != Json::Null) r.set("route", route);
  r.set("offset", offset);
  h_.kvm(r);
}

void PhoneDrive::end(bool tell) {
  pinch_.cancel();
  if (!k_) return;
  const auto d = display();
  if (PhoneHand *const c = hand(); c && d) {
    if (k_->buttons) c->mouse(android::Up, k_->x, k_->y, d->w, d->h, k_->buttons, 0);
    // Without a hover exit Android keeps a mouse hovering where it was.
    c->mouse(android::HoverExit, k_->x, k_->y, d->w, d->h, 0, 0);
  }
  for (const auto &code : std::vector<std::string>(keys_.held())) key(Json{{"t", "k.ku"}, {"code", code}});
  const Json route = k_->route;
  k_.reset();
  if (pointerTimer_) clock_.cancel(std::exchange(pointerTimer_, 0));
  pointer(false);
  if (tell) {
    Json r{{"t", "kvm.home"}};
    if (route.kind() != Json::Null) r.set("route", route);
    h_.kvm(r);
  }
  h_.change();
}

void PhoneDrive::button(const Json &m) {
  const auto d = display();
  PhoneHand *const c = hand();
  if (!k_ || !d || !c) return;
  const bool down = m["t"].is("k.md");
  const int b = int(within(number(m["b"]), -1e6, 1e6));
  // Like scrcpy: right = Back, middle = Home; left (and the side buttons) are the mouse's.
  if (b == 1) return c->backOrScreenOn(down ? android::Down : android::Up);
  if (b == 2 || b == 3) return down ? c->tap(b == 2 ? android::Home : android::Back) : void();
  const int bit = b == 4 ? 16 : 1;
  if (down) k_->buttons |= bit;
  else k_->buttons &= ~bit;
  c->mouse(down ? android::Down : android::Up, k_->x, k_->y, d->w, d->h, bit, k_->buttons);
}

void PhoneDrive::wheel(const Json &m) {
  const auto d = display();
  PhoneHand *const c = hand();
  if (!k_ || !d || !c) return;
  const double by = (m["mode"].is("line") ? 1 : 40) * (s_.kvm["reverseScroll"] ? -1 : 1);
  const double hs = -number(m["dx"]) / by, vs = -number(m["dy"]) / by;
  if (hs != 0 || vs != 0) c->scroll(k_->x, k_->y, d->w, d->h, hs, vs, k_->buttons);
}

// ---- keys ----

void PhoneDrive::key(const Json &m) {
  if (!k_ || !hand() || m["code"].kind() != Json::String) return;
  std::string code = s_.swap ? swapped(m["code"].s()) : m["code"].s();
  const bool down = m["t"].is("k.kd"), mac = os_ == Mac && !several_;
  if (mac) {
    // A dead key types nothing by itself: the next key's text carries it (KeyLayout::press). Text that goes as it is (é, ç) is typed
    // whole where keys can't make it, and its release goes with it.
    const std::string &was = m["code"].s(), &text = m["tc"].s();
    if (m["dead"]) return void(swallowed_.insert(was));
    if (!down && swallowed_.erase(was)) return;
    if (down && byControl() && !s_.typesThere && std::any_of(text.begin(), text.end(), [](char c) { return uint8_t(c) > 0x7f; })) {
      swallowed_.insert(was);
      return control_->text(text);
    }
  }
  const bool pad = padKey(code, down); // its PIN pad is up: Enter only confirms
  if (!pad && isEnter(code)) {
    if (!down && std::exchange(enterEaten_, false)) return;
    if (down && enter(code)) return void(enterEaten_ = true);
  }
  const bool hid = yes(s_.phone["uhid"]); // Phone › Type as a hardware keyboard
  // Else letters by what they type here (an AZERTY Ctrl+A is Ctrl+A there).
  if (!hid && !several_) code = typed(code, down, m["ch"]);
  const auto e = keys_.event(code, down);
  PhoneHand *to = hand();
  // With the phone's on-screen keyboard hidden, Android would hand a hardware keyboard's keys to that keyboard (and show it): the text
  // goes through the phone's Accessibility instead.
  if (mac && s_.typesThere && !hid) to = &input_;
  if (to == hand() && uhid(hid, code, down)) return;
  if (e.keycode) to->key(down ? android::Down : android::Up, e.keycode, e.meta, mac && !hid && to == &input_ && !isEnter(code) ? m["tc"].s() : "");
}

// Enter in a chat app sends (shared/phonechat.js). True: that's done.
bool PhoneDrive::enter(const std::string &) {
  if (no(s_.phone["enterSends"])) return false;
  static const std::map<std::string, bool> chats{{"com.whatsapp", false}, {"com.whatsapp.w4b", false}, {"com.instagram.android", true}, {"com.instagram.lite", true},
      {"org.telegram.messenger", false}, {"org.telegram.messenger.web", false}, {"org.telegram.plus", false}, {"com.facebook.orca", false}, {"com.facebook.mlite", false}}; // true: Instagram
  std::string app = s_.app;
  for (char &c : app) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  const auto chat = chats.find(app);
  // Every other app: only with the phone's Accessibility, which finds the field and its button.
  if (chat == chats.end() && (!yes(s_.phone["enterAll"]) || !s_.a11y || app.empty())) return false;
  if (keys_.shift()) {
    if (!byControl()) return false; // a key there, which makes the new line itself
    control_->text("\n");
    return true;
  }
  if (chat == chats.end()) return h_.send(Json{{"t", "phone.send"}, {"all", true}}), true;
  if (s_.a11y) return h_.send(Json{{"t", "phone.send"}}), true;
  if (!chat->second) return false;
  hand()->tap(61); // Tab, then Enter on the button
  const PhoneHand *was = hand();
  clock_.after(40, safe([this, was, n = controls_] { if (hand() == was && (was == &input_ || n == controls_)) hand()->tap(66); }));
  return true;
}

std::string PhoneDrive::typed(const std::string &code, bool down, const Json &ch) {
  const auto was = pressed_.find(code);
  if (!down) {
    const std::string as = was == pressed_.end() ? code : was->second;
    if (was != pressed_.end()) pressed_.erase(was);
    return as;
  }
  if (was != pressed_.end()) return was->second; // a repeat: the key it pressed
  const std::string &c = ch.s();
  const char up = c.size() == 1 ? char(c[0] & ~32) : 0;
  return pressed_[code] = up >= 'A' && up <= 'Z' && ((c[0] >= 'A' && c[0] <= 'Z') || (c[0] >= 'a' && c[0] <= 'z')) ? std::string("Key") + up : code;
}

std::string PhoneDrive::report() const {
  std::string r(8, 0);
  r[0] = char(uhid_.mods);
  const size_t n = uhid_.keys.size(), from = n > 6 ? n - 6 : 0;
  for (size_t k = from; k < n; k++) r[2 + k - from] = char(uhid_.keys[k]);
  return r;
}

// True: it went as a hardware keyboard's.
bool PhoneDrive::uhid(bool on, const std::string &code, bool down) {
  static const std::map<std::string, int> usages = [] {
    std::map<std::string, int> m{
        {"Enter", 0x28}, {"Escape", 0x29}, {"Backspace", 0x2a}, {"Tab", 0x2b}, {"Space", 0x2c}, {"Minus", 0x2d}, {"Equal", 0x2e},
        {"BracketLeft", 0x2f}, {"BracketRight", 0x30}, {"Backslash", 0x31}, {"Semicolon", 0x33}, {"Quote", 0x34}, {"Backquote", 0x35},
        {"Comma", 0x36}, {"Period", 0x37}, {"Slash", 0x38}, {"CapsLock", 0x39}, {"PrintScreen", 0x46}, {"ScrollLock", 0x47}, {"Pause", 0x48},
        {"Insert", 0x49}, {"Home", 0x4a}, {"PageUp", 0x4b}, {"Delete", 0x4c}, {"End", 0x4d}, {"PageDown", 0x4e},
        {"ArrowRight", 0x4f}, {"ArrowLeft", 0x50}, {"ArrowDown", 0x51}, {"ArrowUp", 0x52}, {"NumLock", 0x53},
        {"NumpadDivide", 0x54}, {"NumpadMultiply", 0x55}, {"NumpadSubtract", 0x56}, {"NumpadAdd", 0x57}, {"NumpadEnter", 0x58},
        {"NumpadDecimal", 0x63}, {"IntlBackslash", 0x64}, {"ContextMenu", 0x65}, {"NumpadEqual", 0x67},
        {"AudioVolumeMute", 0x7f}, {"AudioVolumeUp", 0x80}, {"AudioVolumeDown", 0x81}, {"NumpadComma", 0x85},
        {"IntlRo", 0x87}, {"KanaMode", 0x88}, {"IntlYen", 0x89}, {"Convert", 0x8a}, {"NonConvert", 0x8b}, {"Lang1", 0x90}, {"Lang2", 0x91},
        {"Digit0", 0x27}, {"Numpad0", 0x62}};
    for (int i = 0; i < 26; i++) m[std::string("Key") + char('A' + i)] = 0x04 + i;
    for (int i = 1; i <= 9; i++) m["Digit" + std::to_string(i)] = 0x1e + i - 1, m["Numpad" + std::to_string(i)] = 0x59 + i - 1;
    for (int i = 1; i <= 24; i++) m["F" + std::to_string(i)] = i <= 12 ? 0x3a + i - 1 : 0x68 + i - 13;
    return m;
  }();
  static const std::map<std::string, int> mods{{"ControlLeft", 1}, {"ShiftLeft", 2}, {"AltLeft", 4}, {"MetaLeft", 8}, {"ControlRight", 16}, {"ShiftRight", 32}, {"AltRight", 64}, {"MetaRight", 128}};
  static const std::string descriptor("\x05\x01\x09\x06\xa1\x01"                                                                         // Generic Desktop, Keyboard, Application
                                      "\x05\x07\x19\xe0\x29\xe7\x15\x00\x25\x01\x75\x01\x95\x08\x81\x02"                                  // 8 modifier bits
                                      "\x75\x08\x95\x01\x81\x01"                                                                          // a byte that means nothing
                                      "\x05\x08\x19\x01\x29\x05\x75\x01\x95\x05\x91\x02\x75\x03\x95\x01\x91\x01"                          // 5 lights
                                      "\x05\x07\x15\x00\x26\xff\x00\x19\x00\x2a\xff\x00\x75\x08\x95\x06\x81\x00\xc0", 65); // 6 keys
  if (!byControl()) return false;
  if (!on) {
    if (uhid_.made && (uhid_.mods || !uhid_.keys.empty())) uhid_.mods = 0, uhid_.keys.clear(), control_->uhidInput(1, report()); // the setting went off
    return false;
  }
  const auto mod = mods.find(code);
  const auto usage = usages.find(code);
  if (mod == mods.end() && usage == usages.end()) return false; // a key such a keyboard doesn't have
  if (!std::exchange(uhid_.made, true)) control_->uhidCreate(1, 0, 0, "TwinDesk keyboard", descriptor);
  const std::string before = report();
  if (mod != mods.end()) uhid_.mods = down ? uhid_.mods | mod->second : uhid_.mods & ~mod->second;
  else {
    const auto at = std::find(uhid_.keys.begin(), uhid_.keys.end(), usage->second);
    if (down && at == uhid_.keys.end()) uhid_.keys.push_back(usage->second);
    if (!down && at != uhid_.keys.end()) uhid_.keys.erase(at);
  }
  if (report() != before) control_->uhidInput(1, report()); // a repeat: Android repeats it itself
  return true;
}

void PhoneDrive::gesture(const Json &m) {
  std::string g = m["g"].s();
  PhoneHand *const c = hand();
  if (g == "zoom") {
    const auto d = display();
    const Pinch::At at = k_ ? Pinch::At{k_->x, k_->y, k_->buttons} : Pinch::At{};
    return pinch_.feed(byControl() ? control_ : nullptr, c == &input_ ? &input_ : nullptr, m, k_ ? &at : nullptr, d ? &*d : nullptr);
  }
  const bool mac = os_ == Mac && !several_;
  if (mac && g == "dock") { // 3 and 4 fingers say what they meant when they end
    if (!m["phase"].is("end") || m["mean"].kind() != Json::String) return;
    g = m["mean"].s();
  } else if (m["phase"].is("begin") || m["phase"].is("change")) return;
  if (!c) return;
  if (mac && c == &input_) {
    const char *name = g == "back" ? "back" : g == "overview" ? "recents" : g == "appWindows" ? "notifications" : g == "spaceLeft" || g == "spaceRight" ? "prevApp" : g == "desktop" || g == "launcher" ? "home" : nullptr;
    if (name) return input_.system(name);
  }
  const int key = g == "back" ? android::Back : g == "overview" || g == "appWindows" ? android::AppSwitch : g == "desktop" ? android::Home : g == "launcher" ? android::AllApps : 0;
  if (key) c->tap(key);
}

// ---- the screen on, and its lock ----

void PhoneDrive::wake() {
  pad_ = 0;
  if (padTimer_) clock_.cancel(std::exchange(padTimer_, 0));
  if (no(s_.phone["hopWake"])) return;
  if (!s_.finger) return wakeNow();
  // Its lock is saved for this computer's Touch ID or Windows Hello: that first. Cancelled or not possible, it's as without.
  h_.finger(safe([this, n = k_ ? k_->n : 0](bool ok) { if (!ok && k_ && k_->n == n) wakeNow(); }));
}

void PhoneDrive::wakeNow() {
  if (!byControl()) {
    if (hand()) h_.send(Json{{"t", "phone.wake"}});
    return;
  }
  control_->tap(android::Wakeup); // nothing when it's on already
  if (clock_.now() - openAt_ <= 5000) return; // open a moment ago
  const int n = k_ ? k_->n : 0;
  clock_.after(300, safe([this, n, serial = s_.serial] { // the screen has to be on first
    lock(serial, [this, n, serial](std::optional<Lock> s) {
      if (s && !s->locked) openAt_ = clock_.now();
      if (!s || !s->locked || !k_ || k_->n != n) return;
      if (s->secure) pad_ = n;
      openPad(serial, false, [this, n, secure = s->secure] { if (secure && k_ && k_->n == n) say("{phone} is locked. Type its PIN or password and press {key}."); });
    });
  }));
}

// True while the PIN pad is up: the key is only typed.
bool PhoneDrive::padKey(const std::string &code, bool down) {
  if (!pad_) return false;
  if (!k_ || k_->n != pad_) return pad_ = 0, false;
  if (!down) return true;
  if (isEnter(code)) entered_ = true;
  turn_++;
  if (padTimer_) clock_.cancel(padTimer_);
  padTimer_ = clock_.after(1200, [this] { padTimer_ = 0, check(s_.serial, pad_, std::exchange(entered_, false), turn_, 0); });
  return true;
}

// Typed and quiet for a moment: open now? A phone may take a few seconds after Enter: "still locked" only when it stays so, as asking
// again closes the PIN pad it's working on.
void PhoneDrive::check(const std::string &serial, int crossing, bool entered, int turn, int tries) {
  lock(serial, [=](std::optional<Lock> s) {
    if (!crossing || pad_ != crossing || !k_ || k_->n != crossing) return;
    if (!s || !s->locked) return void((pad_ = 0, openAt_ = clock_.now()));
    if (!entered || turn_ != turn) return; // more typed meanwhile: that gets its own look
    if (tries < 5) return void(clock_.after(400, safe([=] { check(serial, crossing, entered, turn, tries + 1); })));
    openPad(serial, true, [this] { say("{phone} is still locked. Type its PIN or password again."); });
  });
}

void PhoneDrive::say(const char *key) {
  h_.popup(Json{{"key", key}, {"vars", Json{{"phone", s_.name.empty() ? "Android" : s_.name}, {"key", os_ == Mac ? "Return" : "Enter"}}}});
}

void PhoneDrive::lock(const std::string &serial, std::function<void(std::optional<Lock>)> then) {
  if (serial.empty()) return then({});
  h_.shell(serial, "dumpsys window policy | grep -E \"^ *(showing|secure|mIsShowing)=\"", 6000, safe([then = std::move(then)](bool, const std::string &out) {
    const auto flag = [&](const char *name) -> std::optional<bool> { // at the start of a line
      for (size_t at = 0; at < out.size(); at++) {
        const size_t e = std::min(out.find('\n', at), out.size()), k = std::min(out.find_first_not_of(" \t\r\v\f", at), e);
        const std::string l = out.substr(k, e - k), is = std::string(name) + "=";
        if (l.compare(0, is.size() + 4, is + "true") == 0) return true;
        if (l.compare(0, is.size() + 5, is + "false") == 0) return false;
        at = e;
      }
      return {};
    };
    auto locked = flag("showing");
    if (!locked) locked = flag("mIsShowing");
    then(locked ? std::optional<Lock>(Lock{*locked, flag("secure").value_or(true)}) : std::nullopt);
  }));
}

// Android brings its PIN pad up on a phone that's awake (a swipe-only lock screen just goes). An app window's own display can keep the
// keyboard while the phone is locked, on Android 12 and later: the phone's own screen is touched in its corner first, taken back
// before it's a tap. again: after a wrong try, closed first.
void PhoneDrive::openPad(const std::string &serial, bool again, std::function<void()> then) {
  h_.shell(serial, "getprop ro.build.version.sdk", 8000, safe([=](bool, const std::string &out) {
    const auto lines = std::make_shared<std::vector<std::string>>();
    if (std::atoi(out.c_str()) >= 31) {
      if (again) lines->push_back("input -d 0 keyevent 4");
      lines->push_back("input -d 0 motionevent DOWN 1 1; input -d 0 motionevent CANCEL 1 1");
    }
    lines->push_back("wm dismiss-keyguard");
    const auto next = std::make_shared<std::function<void(size_t)>>();
    *next = [=, weak = std::weak_ptr<std::function<void(size_t)>>(next)](size_t k) {
      h_.shell(serial, (*lines)[k], 8000, safe([=, self = weak.lock()](bool ok, const std::string &) {
        if (k + 1 < lines->size()) return (*self)(k + 1);
        if (ok) return then();
        h_.shell(serial, "input keyevent 82", 8000, safe([then](bool, const std::string &) { then(); })); // Android 7 and earlier: the menu key
      }));
    };
    (*next)(0);
  }));
}

} // namespace td
