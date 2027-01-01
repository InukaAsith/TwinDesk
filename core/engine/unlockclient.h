// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Unlocking another computer from this one, shared/unlock-client.js: a Mac with Touch ID or Windows with Windows Hello speaks the phone's side of
// unlockhost.h. The question names the computer as this one knows it, never as a message says. Three times no or no answer in ten minutes, and that
// computer isn't listened to for ten.
#pragma once
#include "helper.h"
#include "unlockkeys.h"

namespace td {

class UnlockClient {
public:
  // What signs. why: "", cancelled, gone (the key isn't there any more), or something else.
  struct Signer {
    using Got = std::function<void(const std::string &why, const std::string &)>;
    std::string kind; // mac or hello
    std::function<void(std::function<void(bool)>)> can;
    std::function<void(const std::string &key, Got)> create;                                  // → its public half
    std::function<void(const std::string &key, const std::string &k, Got)> wrap;              // → k, wrapped
    std::function<void(const std::string &key, const std::string &data, const std::string &reason, const std::string &wrapped, std::function<void(const std::string &why, const Json &)>)> sign; // → {sig, k?}
    std::function<void(const std::string &key, std::function<void()>)> remove;
  };
  static Signer mac(Helper &helper);   // Touch ID (Unlock.swift)
  static Signer hello(Helper &helper); // Windows Hello (Hello.cs)

  struct Hooks {
    bool several = false;
    std::function<std::vector<std::string>()> computers; // connected now, not phones
    std::function<bool(const std::string &id, const Json &)> send;
    std::function<std::string(const std::string &id)> name; // "": this computer's
    std::function<const Json &()> settings;
    std::function<void(const Json &)> put; // settings.unlocker
    std::function<void()> save, push;
    std::function<std::string(size_t)> random = unlock::randomBytes;
  };
  UnlockClient(Clock &clock, Signer signer, Hooks h);
  ~UnlockClient();
  UnlockClient(const UnlockClient &) = delete;
  UnlockClient &operator=(const UnlockClient &) = delete;

  static bool mine(const std::string &t);
  void took(const std::string &t, const Json &m, const std::string &from);
  void welcome(const std::string &id);
  void closed(const std::string &id);
  void look(); // whether it can, now
  Json state();
  Json setOn(bool on);
  Json want(const std::string &id);
  Json wantAll(const std::vector<std::string> &ids); // one after another

private:
  Json settings(); // {on, keys}, as it should be
  void change(const std::function<void(Json &)> &fn);
  std::string key(const std::string &id);
  std::string named(const std::string &id) const;
  bool here(const std::string &id) const;
  void hi(const std::string &id);
  void refused(const std::string &id);
  void asked(const Json &m, const std::string &from);
  void enroll(const Json &m, const std::string &from);
  void next();
  void after(int ms, std::function<void()> fn);
  void push() { if (h_.push) h_.push(); }
  Clock &clock_;
  const Signer signer_;
  const Hooks h_;
  std::map<std::string, Json> targets_;
  std::map<std::string, std::vector<int64_t>> refusals_;
  std::map<std::string, int64_t> quiet_;
  std::map<std::string, std::string> staged_; // made for Add, until it's saved
  std::string busy_, note_, last_, current_;
  std::vector<std::string> queue_;
  bool can_ = false;
  int timer_ = 0;
  std::vector<int> timers_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
