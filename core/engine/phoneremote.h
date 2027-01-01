// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone as this computer's remote: shared/phone-remote.js, and its part of shared/perphone.js for several phones. Its Remote page (a touchpad, a
// keyboard, a gamepad) moves this computer's pointer and types, while the Remote tab's switch is on and this computer's own mouse is at home; voice
// typing goes by the Keyboard tab's switch. Real gamepad: a real controller here instead of keys. engine/test/phoneremote.js holds it against today's.
#pragma once
#include "pads.h"

namespace td {

class PhoneRemote {
public:
  struct Hooks {
    std::function<bool()> phone; // the one on the session is an Android phone or an iPhone
    std::function<void(const Json &)> tell; // it
    std::function<void(const char *what, const Json &)> helper; // inject {ev}, type {text}, releaseAll: on the mouse's lane, nothing in between
    std::function<void(std::function<void(const Json &)>)> layout; // the helper's keyLayout; null: it doesn't say
    std::function<const Json &()> settings;
    std::function<void(const Json &)> put; // settings.remote as it is now, not saved yet
    std::function<void()> save, change;
    std::function<bool()> home; // this computer's mouse is its own
    std::function<void(bool on)> laser; // the red dot on the pointer
    pads::Load load; // missing where there's no way
    std::string note; // then: why
  };
  PhoneRemote(Clock &c, Hooks h);
  ~PhoneRemote();
  bool took(const std::string &type, const Json &m); // remote.*; false: not ours
  void fast(uint32_t n, const std::string &bytes); // remote.pad's copy on its own lane (docs/protocol.md): 12 bytes, or 28 with motion
  void closed(); // the phone went
  void allow(bool on); // the Remote tab's switch
  void pad(bool on); // Real gamepad
  void padKind(const std::string &kind); // xbox or ds4
  void refresh(); // the mouse went to another device or came back
  void release();
  Json view() const;
  static Json off(); // what a phone hears where none of this is loaded

private:
  std::string why() const, voiceWhy() const, kind() const;
  bool allowed() const { return !h_.settings()["remote"]["allow"].is(false); }
  bool padOn() const { return h_.settings()["remote"]["pad"].yes(); }
  void remote(const char *key, Json v);
  void laser(bool on);
  void state();
  void ask();
  bool take(bool voice = false);
  void event(Json ev, bool voice = false);
  void feed(const Json &m);
  bool fresh(const Json &n);
  void padUsed(bool on);
  void padZero();
  void padStart();
  void padStop();
  void say(const char *busy, const std::string &message);
  void timer(int &id, int ms, std::function<void()> fn);

  Clock &clock_;
  const Hooks h_;
  std::shared_ptr<pads::Driver> pad_; // once Real gamepad was turned on
  std::unique_ptr<pads::Driver::Feed> feed_;
  int feeds_ = 0, gyroTimer_ = 0, usedTimer_ = 0, usingTimer_ = 0;
  std::string busy_, message_;
  bool supported_, held_ = false, opened_ = false, canType_ = false, refused_ = false, used_ = false, motion_ = false, laser_ = false;
  int64_t refusedAt_ = 0, last_ = 0;
  double padN_ = 0; // the newest state's number
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

// One for each phone; the page shows the active one's.
class PhoneRemotes {
public:
  struct Hooks {
    std::function<std::unique_ptr<PhoneRemote>(const std::string &phone)> make;
    std::function<bool()> wanted; // Remote or Keyboard is on
    std::function<std::vector<std::string>()> phones; // all there are
    std::function<std::string()> active;
    std::function<void(const std::string &phone, const Json &)> tell; // nothing when it isn't connected
  };
  explicit PhoneRemotes(Hooks h) : h_(std::move(h)) {}
  void unit(const std::string &phone); // a phone that's new here
  bool load(); // turned on
  bool loaded() const { return !made_.empty(); }
  bool took(const std::string &phone, const std::string &type, const Json &m);
  void fast(const std::string &phone, uint32_t n, const std::string &bytes);
  void closed(const std::string &phone);
  void allow(bool on);
  void pad(bool on);
  void padKind(const std::string &kind);
  void refresh();
  Json view() const;

private:
  PhoneRemote *of(const std::string &phone) const;
  const Hooks h_;
  std::vector<std::pair<std::string, std::unique_ptr<PhoneRemote>>> made_;
};

} // namespace td
