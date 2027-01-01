// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An Android phone unlocked with this computer's Windows Hello (docs/phone-unlock.md): shared/phonekey.js. Off until it's turned on here
// (settings.phone.fingerUnlock) and on the phone. The phone keeps its PIN encrypted under a key made here, and that key wrapped so that only this
// computer opens it. Every message that matters is signed over what it's about, and the phone's ask counts only within a minute of our own want.
#pragma once
#include "loop.h"
#include "unlockclient.h"
#include <optional>

namespace td {

class PhoneKey {
public:
  struct Phone {
    std::string id, name, address;
    bool ble = false, android = true;
  };
  struct Hooks {
    std::function<std::optional<Phone>()> phone; // the device that's here; one that's no Android phone is only named
    std::function<void(const Json &)> send;
    std::function<const Json &()> settings;
    std::function<void(const Json &)> keep; // settings.phoneKeys
    std::function<void()> push, prompt;     // prompt: a question comes up, which may want a PIN or a click here
    std::string self;                       // this computer's id
    std::function<std::string(size_t)> random = unlock::randomBytes;
  };
  using Done = std::function<void(bool ok, const std::string &why)>;
  PhoneKey(Clock &clock, UnlockClient::Signer signer, Hooks h);
  ~PhoneKey();
  PhoneKey(const PhoneKey &) = delete;
  PhoneKey &operator=(const PhoneKey &) = delete;

  void look(); // whether it can, now
  void client(); // a device came
  void closed();
  void changed(); // the switch here
  bool message(const Json &m); // from that phone; true: one of these
  bool ready() const;
  const std::string &kind() const { return signer_.kind; }
  Json state() const;             // null: no phone
  void open(bool automatic, Done done); // automatic: the cursor arrived, nobody pressed Unlock

private:
  struct Want {
    Done done;
    std::string key;
    int64_t until = 0;
    int timer = 0;
    bool asked = false;
  };
  struct Staged { std::string phone, rid, key, pub, code; };
  struct Ephemeral;
  std::string phoneId() const;
  std::string name() const;
  Json kept() const;
  bool on() const { return h_.settings()["phone"]["fingerUnlock"].yes(); }
  bool local() const;
  void send(const char *what, Json m);
  void push() { if (h_.push) h_.push(); }
  void reset();
  void drop();
  void hi();
  void enroll(const Json &m);
  void saved(const Json &m);
  void asked(const Json &m);
  void end(bool ok, const std::string &why);
  void removes(const std::string &key) { signer_.remove(key, [] {}); }
  template <class F> auto safe(F fn) {
    return [fn = std::move(fn), still = std::weak_ptr<bool>(alive_)](auto &&...a) { if (!still.expired()) fn(std::forward<decltype(a)>(a)...); };
  }
  Clock &clock_;
  const UnlockClient::Signer signer_;
  const Hooks h_;
  bool can_ = false, busy_ = false;
  Json phone_; // what it said of itself
  std::shared_ptr<Want> want_;
  std::optional<Staged> staged_;
  int64_t quietUntil_ = 0, enrollQuiet_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
