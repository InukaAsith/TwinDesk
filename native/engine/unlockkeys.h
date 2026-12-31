// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Biometric unlock (docs/full-kvm.md): what a phone or a computer signs and how it's checked, shared/fullkvm/unlock.js with pubkey.js and
// local-net.js. The one who unlocks keeps a key that signs only after a fingerprint or a face; the computer's service keeps its public half and
// makes a one-time nonce. Signed is "twindesk-unlock-v1\n" + user + "\n" + nonce, SHA-256 with P-256 (DER) or, for Windows Hello, RSA (PKCS#1 v1.5).
#pragma once
#include "json.h"
#include "loop.h"
#include <set>

namespace td::unlock {

constexpr int kChallengeMs = 60 * 1000, kFailMax = 5, kFailMs = 15 * 60 * 1000;
constexpr size_t kMaxKeys = 10; // for one person

struct Key {
  std::string id, name, kind, pub;
  double added = 0;
};

bool keyId(std::string_view s); // 8 to 64 of A-Z a-z 0-9 _ -
bool account(std::string_view s); // a user's name, Linux's or Windows' (DOMAIN\name)
bool known(const Json &kind);
const char *classOf(const Json &kind); // phone or computer

std::string message(const std::string &user, const std::string &nonce);
std::string normalKey(const std::string &b64); // SPKI DER in base64; "": not P-256 (also as its bare point) or RSA of 2048 to 4096 bits
bool verify(const std::string &pub, const std::string &user, const std::string &nonce, const std::string &sig);
std::string fingerprint(const std::string &pub); // what both screens show to compare: 16 hex digits in fours

std::vector<Key> clean(std::vector<Key> keys);
std::vector<Key> parse(const std::string &text); // Linux's file: "<id> <kind> <added> <pub> <name…>" a line

// This network or the USB cable: never a tailnet, the internet or the relay (whose addresses `relay` knows; may be missing).
bool local(const std::string &address, const std::function<bool(const std::string &)> &relay = {});

std::string randomBytes(size_t n); // throws where there are none: never one that can be guessed
std::string base64url(std::string_view b);

class Limiter { // five failures in 15 minutes: nothing for 15 minutes
public:
  explicit Limiter(Clock &clock) : clock_(clock) {}
  bool locked(const std::string &who) const;
  void fail(const std::string &who);
  void ok(const std::string &who) { fails_.erase(who); }

private:
  Clock &clock_;
  std::map<std::string, std::vector<int64_t>> fails_;
  std::map<std::string, int64_t> until_;
};

class Challenges { // one-time nonces, each for one user
public:
  using Random = std::function<std::string(size_t)>;
  explicit Challenges(Clock &clock, Random random = randomBytes) : clock_(clock), random_(std::move(random)) {}
  std::string make(const std::string &user);
  const std::string *peek(const std::string &nonce); // whose; null: not one, or too old
  void drop(const std::string &nonce) { open_.erase(nonce); }

private:
  struct One {
    std::string user;
    int64_t until;
  };
  Clock &clock_;
  const Random random_;
  std::map<std::string, One> open_;
};

} // namespace td::unlock
