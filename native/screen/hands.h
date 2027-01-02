// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The mouse and keys over a shown screen: windows/monitor-input.js. Positions are 0 to 1 in the picture, which has black
// bars where its shape isn't the window's. The window's thread says what happens; on() may be called from another.
#pragma once
#include <algorithm>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <deque>
#include <functional>
#include <mutex>
#include <set>
#include <string>
#include <thread>
#include <vector>

namespace td {

struct PenInk { // a pen's state, as shared/protocol.js penOf takes it
  double p = 0; // pressure, 0 to 1
  int tx = 0, ty = 0, tw = 0; // degrees
  bool c = false, er = false, bar = false, out = false; // touches, the eraser, its side button, gone
};
struct PenSample { // what its system says of it
  double ms = 0; // when, on any clock
  double x = 0, y = 0; // in the window
  double p = 0, tx = 0, ty = 0, tw = 0;
  int buttons = 0; // as a page has them: 1 the tip, 2 the side button, 32 the eraser
};

struct Hand {
  enum What { Move, Down, Up, Wheel, KeyDown, KeyUp, Focus, Blur } what;
  double x = 0, y = 0; // Wheel: how far, in a page's pixels, down and right positive
  int button = 0; // 0 left, 1 right, 2 middle, 3 back, 4 forward
  std::string code; // as KeyboardEvent.code
  bool pen = false; // Move, Down, Up: a pen did it
  PenInk ink{};
  int mods = -1; // KeyDown, where the system says: the modifiers really down, 1 Shift, 2 Control, 4 Option, 8 Command
};

class Hands {
public:
  struct Box { // the window's inside, and the picture
    double w = 0, h = 0, pw = 0, ph = 0;
    double cx = 0, cy = 0, cw = 0, ch = 0; // or only this part of the picture (0 to 1), pw × ph large: outside it the rest goes on
    double top = 0; // the title bar above it, not in h
  };
  std::function<void(const Hand &)> say; // set before the first
  Hands() = default;
  Hands(const Hands &) = delete;
  Hands &operator=(const Hands &) = delete;
  ~Hands() {
    {
      std::lock_guard<std::mutex> l(m_);
      over_ = true;
    }
    wake_.notify_all();
    if (pacer_.joinable()) pacer_.join();
  }

  bool on() const {
    std::lock_guard<std::mutex> l(m_);
    return on_;
  }
  void on(bool yes) { // off: whoever said so releases what's held
    std::lock_guard<std::mutex> l(m_);
    if (on_ != yes) on_ = yes, forget(), penForget();
  }
  // The newest place wins; flush() sends it.
  void move(double px, double py, const Box &b) {
    std::lock_guard<std::mutex> l(m_);
    double x, y;
    if (on_ && place(px, py, b, !buttons_.empty(), x, y)) nx_ = x, ny_ = y, moved_ = true;
  }
  void flush() {
    std::lock_guard<std::mutex> l(m_);
    flushed();
  }
  bool waiting() const {
    std::lock_guard<std::mutex> l(m_);
    return moved_;
  }
  bool holds() const {
    std::lock_guard<std::mutex> l(m_);
    return !buttons_.empty();
  }
  bool over(double px, double py, const Box &b) const { // our own pointer isn't shown there: the picture has one
    std::lock_guard<std::mutex> l(m_);
    double x, y;
    return on_ && place(px, py, b, false, x, y);
  }
  void button(int which, bool down, double px, double py, const Box &b) {
    std::lock_guard<std::mutex> l(m_);
    double x = x_, y = y_;
    if (!on_ || (down ? !place(px, py, b, false, x, y) : !buttons_.count(which))) return;
    if (!down) place(px, py, b, true, x, y);
    flushed();
    down ? (void)buttons_.insert(which) : (void)buttons_.erase(which);
    x_ = x, y_ = y;
    tell({down ? Hand::Down : Hand::Up, x, y, which, ""});
  }
  void wheel(double dx, double dy, double px, double py, const Box &b) {
    std::lock_guard<std::mutex> l(m_);
    double x, y;
    if (!on_ || (dx == 0 && dy == 0) || !place(px, py, b, false, x, y)) return;
    flushed();
    tell({Hand::Wheel, dx, dy, 0, ""});
  }
  bool key(const std::string &code, bool down, int mods = -1) { // false: not ours, the window may use it
    std::lock_guard<std::mutex> l(m_);
    if (!on_) return false;
    if (code.empty()) return true;
    if (down) keys_.insert(code);
    else if (!keys_.erase(code) && code != "PrintScreen") return true; // pressed before the window had the keys (Windows tells of PrintScreen only when it's let go)
    tell({down ? Hand::KeyDown : Hand::KeyUp, 0, 0, 0, code, false, {}, down ? mods : -1});
    return true;
  }
  static bool spot(double px, double py, const Box &b, double &x, double &y) { return place(px, py, b, false, x, y); } // where in the picture
  void focus(bool in) {
    std::lock_guard<std::mutex> l(m_);
    if (!in && on_) { // nothing stays held over there
      moved_ = false;
      for (const auto &k : keys_) tell({Hand::KeyUp, 0, 0, 0, k});
      for (const int b : buttons_) tell({Hand::Up, x_, y_, b, ""});
      forget();
    }
    if (!in) gone();
    tell({in ? Hand::Focus : Hand::Blur, 0, 0, 0, ""});
  }

  // ---- a pen: shared/viewer-pen.js ----
  // Its pressure, tilt and eraser go along, and a stroke's samples each on their own, as far apart as the pen made them (at most a frame
  // behind): a burst of moves is merged into its last one over there, which loses the points between. which: as a page has it, 0 the tip,
  // 5 the eraser, 2 the side button. now: ms, of one clock for all of these.
  void penDown(const PenSample &s, int which, const Box &b, double now) {
    std::lock_guard<std::mutex> l(m_);
    if (!on_) return;
    penAt_ = now;
    const int k = penButton(which);
    if (k >= 0) pens_.insert(k), penPut(Hand::Down, s, which, k, b);
  }
  void penMove(const std::vector<PenSample> &all, const Box &b, double now) { // the newest last
    bool more;
    {
      std::lock_guard<std::mutex> l(m_);
      if (!on_ || all.empty()) return;
      penAt_ = now;
      if (pens_.empty()) return penPut(Hand::Move, all.back(), -1, 0, b);
      for (const PenSample &s : all) {
        double x, y;
        if (!place(s.x, s.y, b, true, x, y)) continue;
        last_ = {Hand::Move, x, y, 0, "", true, ink(s, -1)}, there_ = true;
        pace(last_, s.ms, now);
      }
      more = !queue_.empty();
    }
    if (!more || still) return;
    if (!pacer_.joinable()) pacer_ = std::thread([this] { paced(); });
    wake_.notify_all();
  }
  void penUp(const PenSample &s, int which, const Box &b, double now) {
    std::lock_guard<std::mutex> l(m_);
    if (!on_) return;
    penAt_ = now;
    const int k = penButton(which);
    if (k >= 0 && pens_.erase(k)) penPut(Hand::Up, s, which, k, b);
  }
  void penAway(double now) { // it left the window, or the system took it
    std::lock_guard<std::mutex> l(m_);
    penAt_ = now, gone();
  }
  bool penThere() const { // over the window, as last heard
    std::lock_guard<std::mutex> l(m_);
    return there_;
  }
  bool penHeld() const {
    std::lock_guard<std::mutex> l(m_);
    return !pens_.empty();
  }
  bool penRecent(double now) const { // the mouse the system makes of it says nothing
    std::lock_guard<std::mutex> l(m_);
    return now - penAt_ < 500;
  }
  bool still = false; // tests: run() instead of a thread
  double run(double now) { // what's due; how long until the next, -1: none
    std::lock_guard<std::mutex> l(m_);
    while (!queue_.empty() && queue_.front().due <= now + 0.5) tell(queue_.front().h), queue_.pop_front();
    return queue_.empty() ? -1 : std::max(0.0, queue_.front().due - now);
  }
  static double clock() { return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now().time_since_epoch()).count(); }

private:
  struct Due {
    Hand h;
    double due;
  };
  static int penButton(int which) { return which == 0 || which == 5 ? 0 : which == 2 ? 1 : -1; }
  PenInk ink(const PenSample &s, int which) {
    PenInk i;
    i.c = (s.buttons & 33) != 0;
    double p = i.c ? std::min(1.0, std::max(0.0, s.p)) : 0;
    if (i.c && p == 0) p = strokeP_ > 0 ? strokeP_ : 0.2;
    strokeP_ = i.c ? p : 0;
    i.p = std::floor(p * 10000 + 0.5) / 10000;
    i.tx = int(std::floor(s.tx + 0.5)), i.ty = int(std::floor(s.ty + 0.5)), i.tw = int(std::floor(s.tw + 0.5)) % 360;
    i.er = (s.buttons & 32) != 0 || which == 5, i.bar = (s.buttons & 2) != 0;
    return i;
  }
  void penPut(Hand::What what, const PenSample &s, int which, int button, const Box &b) {
    unpaced();
    double x, y;
    if (!place(s.x, s.y, b, !pens_.empty() || what != Hand::Move, x, y)) return gone();
    last_ = {what, x, y, button, "", true, ink(s, which)}, there_ = true;
    tell(last_);
  }
  void gone() {
    unpaced();
    if (there_ && !last_.ink.out) {
      last_.ink.c = false, last_.ink.p = 0;
      for (const int k : pens_) tell({Hand::Up, last_.x, last_.y, k, "", true, last_.ink});
      pens_.clear();
      last_.ink.bar = false, last_.ink.out = true;
      tell({Hand::Move, last_.x, last_.y, 0, "", true, last_.ink});
    }
    there_ = false;
  }
  void pace(const Hand &h, double t, double now) {
    if (queue_.empty() && due_ <= now) return due_ = now, sampled_ = t, tell(h);
    due_ = std::max(now, due_ + std::min(8.0, std::max(0.0, t - sampled_)));
    if (due_ - now > 20) due_ = now;
    sampled_ = t;
    queue_.push_back({h, due_});
  }
  void unpaced() {
    for (const Due &d : queue_) tell(d.h);
    queue_.clear(), due_ = 0;
  }
  void paced() {
    std::unique_lock<std::mutex> l(m_);
    while (!over_) {
      if (queue_.empty()) { wake_.wait(l); continue; }
      const double now = clock(), left = queue_.front().due - now;
      if (left > 0.5) { wake_.wait_for(l, std::chrono::duration<double, std::milli>(left)); continue; }
      tell(queue_.front().h), queue_.pop_front();
    }
  }
  static bool place(double px, double py, const Box &b, bool outside, double &x, double &y) {
    py -= b.top;
    if (b.w <= 0 || b.h <= 0 || b.pw <= 0 || b.ph <= 0) return false;
    const double by = std::min(b.w / b.pw, b.h / b.ph), w = b.pw * by, h = b.ph * by;
    const double u = (px - (b.w - w) / 2) / w, v = (py - (b.h - h) / 2) / h;
    if (b.cw > 0) return x = std::min(1.0, std::max(0.0, b.cx + u * b.cw)), y = std::min(1.0, std::max(0.0, b.cy + v * b.ch)), true;
    if (!outside && (u < 0 || u > 1 || v < 0 || v > 1)) return false;
    x = std::min(1.0, std::max(0.0, u)), y = std::min(1.0, std::max(0.0, v));
    return true;
  }
  void flushed() {
    if (!moved_) return;
    moved_ = false, x_ = nx_, y_ = ny_;
    tell({Hand::Move, x_, y_, 0, ""});
  }
  void forget() { keys_.clear(), buttons_.clear(), moved_ = false; }
  void penForget() { pens_.clear(), queue_.clear(), there_ = false, due_ = 0; }
  void tell(const Hand &h) { if (say) say(h); }

  mutable std::mutex m_;
  bool on_ = false, moved_ = false;
  double x_ = 0.5, y_ = 0.5, nx_ = 0, ny_ = 0;
  std::set<std::string> keys_;
  std::set<int> buttons_;
  std::set<int> pens_; // a pen's buttons
  Hand last_; // where it was, when there_
  bool there_ = false, over_ = false;
  double strokeP_ = 0, penAt_ = -1e9, due_ = 0, sampled_ = 0;
  std::deque<Due> queue_;
  std::condition_variable wake_;
  std::thread pacer_;
};

// KeyboardEvent.code of a key's USB number (shared/uhidkbd.js), which SDL's scancodes are too. "": none.
inline std::string keyOfUsage(int u) {
  if (u >= 0x04 && u <= 0x1d) return std::string("Key") + char('A' + u - 4);
  if (u >= 0x1e && u <= 0x26) return "Digit" + std::to_string(u - 0x1d);
  if (u >= 0x3a && u <= 0x45) return "F" + std::to_string(u - 0x39);
  if (u >= 0x59 && u <= 0x61) return "Numpad" + std::to_string(u - 0x58);
  if (u >= 0x68 && u <= 0x73) return "F" + std::to_string(u - 0x5b);
  static const struct { int u; const char *code; } k[] = {{0x27, "Digit0"}, {0x28, "Enter"}, {0x29, "Escape"}, {0x2a, "Backspace"}, {0x2b, "Tab"}, {0x2c, "Space"}, {0x2d, "Minus"}, {0x2e, "Equal"},
    {0x2f, "BracketLeft"}, {0x30, "BracketRight"}, {0x31, "Backslash"}, {0x32, "Backslash"}, {0x33, "Semicolon"}, {0x34, "Quote"}, {0x35, "Backquote"}, {0x36, "Comma"}, {0x37, "Period"}, {0x38, "Slash"},
    {0x39, "CapsLock"}, {0x46, "PrintScreen"}, {0x47, "ScrollLock"}, {0x48, "Pause"}, {0x49, "Insert"}, {0x4a, "Home"}, {0x4b, "PageUp"}, {0x4c, "Delete"}, {0x4d, "End"}, {0x4e, "PageDown"},
    {0x4f, "ArrowRight"}, {0x50, "ArrowLeft"}, {0x51, "ArrowDown"}, {0x52, "ArrowUp"}, {0x53, "NumLock"}, {0x54, "NumpadDivide"}, {0x55, "NumpadMultiply"}, {0x56, "NumpadSubtract"}, {0x57, "NumpadAdd"},
    {0x58, "NumpadEnter"}, {0x62, "Numpad0"}, {0x63, "NumpadDecimal"}, {0x64, "IntlBackslash"}, {0x65, "ContextMenu"}, {0x67, "NumpadEqual"}, {0x7f, "AudioVolumeMute"}, {0x80, "AudioVolumeUp"},
    {0x81, "AudioVolumeDown"}, {0x85, "NumpadComma"}, {0x87, "IntlRo"}, {0x88, "KanaMode"}, {0x89, "IntlYen"}, {0x8a, "Convert"}, {0x8b, "NonConvert"}, {0x90, "Lang1"}, {0x91, "Lang2"},
    {0xe0, "ControlLeft"}, {0xe1, "ShiftLeft"}, {0xe2, "AltLeft"}, {0xe3, "MetaLeft"}, {0xe4, "ControlRight"}, {0xe5, "ShiftRight"}, {0xe6, "AltRight"}, {0xe7, "MetaRight"}};
  for (const auto &x : k) if (x.u == u) return x.code;
  return "";
}

// … and of a PC keyboard's scan code, as Windows gives it with a key (extended: the E0 ones).
inline std::string keyOfScan(int scan, bool extended) {
  static const unsigned char plain[0x80] = {
    0, 0x29, 0x1e, 0x1f, 0x20, 0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x2d, 0x2e, 0x2a, 0x2b, // Escape … Tab
    0x14, 0x1a, 0x08, 0x15, 0x17, 0x1c, 0x18, 0x0c, 0x12, 0x13, 0x2f, 0x30, 0x28, 0xe0, 0x04, 0x16, // Q … S
    0x07, 0x09, 0x0a, 0x0b, 0x0d, 0x0e, 0x0f, 0x33, 0x34, 0x35, 0xe1, 0x31, 0x1d, 0x1b, 0x06, 0x19, // D … V
    0x05, 0x11, 0x10, 0x36, 0x37, 0x38, 0xe5, 0x55, 0xe2, 0x2c, 0x39, 0x3a, 0x3b, 0x3c, 0x3d, 0x3e, // B … F5
    0x3f, 0x40, 0x41, 0x42, 0x43, 0x48, 0x47, 0x5f, 0x60, 0x61, 0x56, 0x5c, 0x5d, 0x5e, 0x57, 0x59, // F6 … Numpad1; Pause has NumLock's
    0x5a, 0x5b, 0x62, 0x63, 0x46, 0, 0x64, 0x44, 0x45, 0x67, 0, 0, 0, 0, 0, 0, // Numpad2 … F12
    0, 0, 0, 0, 0x68, 0x69, 0x6a, 0x6b, 0x6c, 0x6d, 0x6e, 0x6f, 0x70, 0x71, 0x72, 0, // F13 … F23
    0x88, 0x91, 0x90, 0x87, 0, 0, 0x73, 0, 0, 0x8a, 0, 0x8b, 0, 0x89, 0x85, 0}; // KanaMode … NumpadComma
  if (scan <= 0 || scan > 0x7f) return "";
  if (!extended) return keyOfUsage(plain[scan]);
  static const struct { int scan, usage; } e0[] = {{0x1c, 0x58}, {0x1d, 0xe4}, {0x20, 0x7f}, {0x2e, 0x81}, {0x30, 0x80}, {0x35, 0x54}, {0x36, 0xe5}, {0x37, 0x46}, {0x38, 0xe6}, {0x45, 0x53}, {0x46, 0x48},
    {0x47, 0x4a}, {0x48, 0x52}, {0x49, 0x4b}, {0x4b, 0x50}, {0x4d, 0x4f}, {0x4f, 0x4d}, {0x50, 0x51}, {0x51, 0x4e}, {0x52, 0x49}, {0x53, 0x4c}, {0x5b, 0xe3}, {0x5c, 0xe7}, {0x5d, 0x65}};
  for (const auto &x : e0) if (x.scan == scan) return keyOfUsage(x.usage);
  return "";
}

} // namespace td
