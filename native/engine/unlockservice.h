// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock in the Full KVM service on Linux, linux/fullkvm/service.js's Unlock: a phone's or computer's signature unlocks seat0's lock screen
// and, through pam_twindesk.so, the login screen. The client only relays; the signature is checked here, as root.
#pragma once
#include "unlockkeys.h"

namespace td {

class UnlockService {
public:
  struct Owner { // who seat0 belongs to now
    enum Kind { None, User, Greeter } kind = None; // User: signed in, the lock screen too
    unsigned uid = 0;
    std::string session;
    const char *word() const { return kind == User ? "user" : kind == Greeter ? "greeter" : "none"; }
  };
  using Account = std::vector<std::string>; // passwd's fields; empty: no such account
  struct Hooks {
    std::function<Owner()> owner;
    std::function<bool(const Json &)> client; // an event for the client; false: there's none
    std::function<void(const std::string &key, std::function<void(const Account &)>)> passwd; // by name or uid
    std::function<void(const std::string &session, std::function<void(bool)>)> locked;
    std::function<void(const std::string &session, std::function<void()>)> unlock;
    std::function<bool()> pam; // its socket is there
    std::function<std::string(const std::string &name)> read; // a file of the keys' folder
    std::function<std::vector<std::string>()> files;
    unlock::Challenges::Random random = unlock::randomBytes;
    std::function<void(const std::string &)> log;
  };
  // One pam_twindesk.so asking: {"user","service"} → {"wait":"<phone>"} … {"ok":true|false}
  struct Pam {
    std::function<void(const Json &)> reply;
    std::function<void()> end;
  };
  UnlockService(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)), challenges_(clock, h_.random), limit_(clock) {}
  ~UnlockService();
  UnlockService(const UnlockService &) = delete;
  UnlockService &operator=(const UnlockService &) = delete;

  static bool command(const std::string &cmd);
  void took(const Json &m, std::function<void(const Json &)> done); // done: null: nothing to answer
  void clientGone();
  std::shared_ptr<Pam> asked(const std::string &line, Pam pam);
  void left(const std::shared_ptr<Pam> &p); // its connection has closed

private:
  struct Known {
    unsigned uid;
    unlock::Key key;
  };
  struct Wait {
    std::string user;
    unsigned uid;
    std::shared_ptr<Pam> pam;
    int timer;
  };
  std::vector<unlock::Key> keysOf(unsigned uid);
  std::vector<Known> visible();
  void ask(const std::shared_ptr<Pam> &p, const std::string &user, const std::string &service, const Account &a);
  void done(const std::string &nonce, bool ok);
  void sign(const Json &m, std::function<void(const Json &)> reply);
  void challenge(const Json &m, std::function<void(const Json &)> reply);
  Clock &clock_;
  const Hooks h_;
  unlock::Challenges challenges_;
  unlock::Limiter limit_; // 5 failures in 15 min: no unlocking for 15 min
  std::set<std::string> reach_; // the enrolled keys the client can reach now
  bool ask_ = true;             // the login screen asks the phone by itself
  std::vector<std::pair<std::string, Wait>> waits_; // by nonce, the oldest first
  std::map<std::string, int64_t> approved_; // user → until: the phone said yes before the login screen asked (one use)
  std::map<std::string, int64_t> cool_;     // user → until: declined or not answered: the password, without waiting
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
