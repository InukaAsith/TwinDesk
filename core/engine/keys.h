// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The keys that go from one computer to another: shared/keylayout.js (shortcuts, alphabets and input methods across
// layouts), shared/cursorlock.js (the lock key), shared/jumpkeys.js, shared/crossing.js (a key held to cross, and the way out
// in an emergency) and shared/capsync.js (Caps Lock and Num Lock follow the pointer).
#pragma once
#include "layout.h"
#include "loop.h"
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>

namespace td {

// The helper that sees and presses the keys. request's answer comes later, or never came (false).
struct HelperCalls {
  std::function<void(const std::string &cmd, Json args, std::function<void(bool, const Json &)> done)> request;
  std::function<void(const std::string &cmd, Json args)> send;
};

namespace crossing {
std::string modifier(const Json &v);  // "", Command, Control, Alt or Shift
std::string emergency(const Json &v); // always one that works
bool validBits(const Json &v);
int bits(const Json &v);
} // namespace crossing

namespace lockkey {
std::string valid(const Json &v, const std::string &other);
std::string label(const std::string &keys, const std::string &os); // "Ctrl+Alt+L"
} // namespace lockkey

class LockKey {
public:
  enum Hit { No, Used, Press };
  explicit LockKey(std::function<std::string()> keys) : keys_(std::move(keys)) {}
  Hit intercept(const Json &event);
  void reset() { held_.clear(), eaten_.clear(); }

private:
  std::function<std::string()> keys_;
  std::set<std::string> held_, eaten_;
};

namespace jumps {
Json clean(const Json &v); // the setting, checked
}
class JumpKeys {
public:
  JumpKeys(std::function<Json()> jumps, std::function<void(const std::string &)> jump) : jumps_(std::move(jumps)), jump_(std::move(jump)) {}
  bool intercept(const Json &event);
  void reset() {
    for (auto &x : keys_) x.second.second->reset();
  }

private:
  std::function<Json()> jumps_;
  std::function<void(const std::string &)> jump_;
  std::map<std::string, std::pair<std::string, std::shared_ptr<LockKey>>> keys_; // by device: its shortcut
};

class KeyLayout {
public:
  KeyLayout(Clock &clock, HelperCalls helper, std::function<bool()> always = nullptr);
  ~KeyLayout();
  KeyLayout(const KeyLayout &) = delete;
  KeyLayout &operator=(const KeyLayout &) = delete;

  void refresh();                         // asks the helper again: on every crossing
  Json tag(Json event);                   // sending: with the letter it types here
  std::string typed(const std::string &code) const;
  struct Text {
    bool swallow = false; // a dead key: its text comes with the next one
    std::string text;
  };
  Text press(const std::string &code); // while driving a phone
  // Receiving: the key to press here, or none (its letter was typed as it is).
  std::optional<std::string> code(bool down, const std::string &code, const Json &ch, const Json &tx, const Json &im);
  void reset();

private:
  void set(const Json &layout, const Json &shift, const Json &dead);
  std::string shifted(const std::string &code) const;
  std::string here(const std::string &code) const;
  bool typeable(const Json &tx) const;
  void type(const Json &tx);
  void input(const Json &im);

  Clock &clock_;
  HelperCalls helper_;
  std::function<bool()> always_;
  std::shared_ptr<int> alive_ = std::make_shared<int>();
  ById<std::string> map_, shift_; // by key: what it types alone, and with Shift
  ById<ById<std::string>> dead_;
  std::optional<std::pair<ById<std::string>, std::string>> pending_; // a dead key pressed: what follows it, itself alone
  std::map<std::string, std::string> byChar_;
  std::set<uint32_t> letters_;
  std::string im_, imHere_;
  bool foreign_ = false, canType_ = false, canSelect_ = false, ours_ = false;
  std::set<std::string> mods_, shifts_, inShift_, outMods_;
  std::map<std::string, std::optional<std::string>> held_;
  int timer_ = 0, generation_ = 0;
};

class CapsSync {
public:
  enum Os { Mac, Win, Linux };
  using Lock = std::optional<bool>; // none: this computer can't tell
  // soon: after what's running now, as a Promise answers.
  CapsSync(Clock &clock, HelperCalls helper, Os os, std::function<void(std::function<void()>)> soon, std::string leds = "/sys/class/leds");
  ~CapsSync();
  CapsSync(const CapsSync &) = delete;
  CapsSync &operator=(const CapsSync &) = delete;

  void driving();
  void forwardedKey(const std::string &code);
  void expect(int ms = 3000);
  void taken();
  void release();
  void handOver(std::function<void(Json)> send, bool home = false);
  void onPeer(const Json &m);

private:
  struct Own {
    bool known = false;
    Lock num;
    std::function<void()> then;
  };
  void get(std::function<void(Lock on, Lock num)> then);
  void set(Lock on, Lock num);
  Lock led(const std::string &name) const;

  Clock &clock_;
  HelperCalls helper_;
  Os os_;
  std::function<void(std::function<void()>)> soon_;
  std::string leds_;
  std::shared_ptr<int> alive_ = std::make_shared<int>();
  int64_t until_ = 0;
  std::shared_ptr<Own> own_; // driven: our Num Lock as it was before
  std::optional<std::set<std::string>> forwarded_;
};

} // namespace td
