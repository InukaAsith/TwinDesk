// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock on the computer that's unlocked, shared/fullkvm/unlock-host.js: it passes messages between the phones (or a Mac with Touch ID,
// Windows with Windows Hello) and the Full KVM service, which makes the nonce and checks the signature itself. Only for devices connected directly, on
// this network, the USB cable or Bluetooth. The messages, unlock.*, are described in today's file. One device at a time and several alike.
#pragma once
#include "unlockkeys.h"

namespace td {

class UnlockHost {
public:
  struct Peer { // a device connected now
    std::string id, name, os, address;
    bool phone = false, ble = false;
  };
  using Done = std::function<void(const std::string &why)>; // "": it worked
  struct Hooks {
    std::function<std::vector<Peer>()> peers;
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::string()> name; // this computer's
    std::function<bool()> on, asks, phones, computers; // Full KVM's settings: unlock, unlockAsk, unlockPhones, unlockComputers
    std::function<bool(const std::string &id, const char *cls)> may; // with several devices: accepted here for unlocking (a mesh manager). May be missing
    bool several = false, wrap = false; // wrap: Windows, whose password is kept under a key only the unlocker has
    // The service (SvcLink):
    std::function<bool()> connected;
    std::function<void(const std::string &cmd, Json)> tell;
    std::function<void(const std::string &cmd, Json, int ms, std::function<void(const std::string &why, const Json &)>)> ask;
    std::function<void(const Json &key, Done)> enroll; // {user, key, pub, kind, name, secret, k?, wrapped?}; the administrator is asked. May be missing
    std::function<void(const std::string &key, Done)> remove; // may be missing
    std::function<std::string()> user; // who's signed in
    std::function<bool(const std::string &address)> relay; // one the relay brought in; may be missing
    std::function<std::string(size_t)> random = unlock::randomBytes;
    std::function<void()> push;
    std::function<void(const std::string &)> log;
  };
  UnlockHost(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)) {}
  ~UnlockHost();
  UnlockHost(const UnlockHost &) = delete;
  UnlockHost &operator=(const UnlockHost &) = delete;

  static bool mine(const std::string &t) { return t == "unlock.hi" || t == "unlock.want" || t == "unlock.sign" || t == "unlock.no" || t == "unlock.key"; }
  void took(const std::string &t, const Json &m, const std::string &from);
  void welcome(const std::string &id);
  void closed(const std::string &id);
  void service(const std::string &event, const Json &m); // unlockAsk, unlockEnd; the rest isn't for it
  void refresh(std::function<void()> then = {}); // also when the service came or went
  void changed(std::function<void()> then = {}); // a switch, or who may

  Json state() const; // for the Full KVM tab
  void add(const std::string &phone, const std::string &secret, std::function<void(const std::string &why, const Json &state)> done);
  void drop(const std::string &key, std::function<void(const Json &state)> done);

private:
  struct Adding {
    std::string rid, phone, nonce, user, made, k, secret;
    int timer = 0;
    std::function<void(const std::string &why, const Json &state)> done;
  };
  bool svc() const { return h_.on() && h_.connected(); }
  bool allows(const Peer &p) const { return p.phone ? h_.phones() : h_.computers(); }
  bool lets(const Peer &p) const;
  bool isNear(const std::string &id) const;
  bool allowed(const std::string &id) const;
  bool fits(const std::string &id, const std::string &key) const;
  const Json *keyOf(const std::string &id) const;
  const std::string *held(const std::string &id) const;
  void hold(const std::string &id, const std::string &key);
  void tell(const std::string &id);
  void refused(const std::string &id, const Json &nonce, const std::string &why);
  void settle(bool on, std::function<void()> then); // on: the service was there when it was asked
  void made(const std::string &why, const Json &got);
  void push() { if (h_.push) h_.push(); }
  Clock &clock_;
  const Hooks h_;
  std::vector<std::pair<std::string, std::string>> held_; // device → the key it has for us ("": none)
  Json keys_ = Json::List{};
  bool locked_ = false;
  std::string seat_ = "none", busy_, error_, last_;
  std::unique_ptr<Adding> adding_;
  int timer_ = 0;
  std::vector<int> later_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
