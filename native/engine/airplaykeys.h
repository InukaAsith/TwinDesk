// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The AirPlay receiver's keys and bodies: shared/airplay/{pairing,fairplay,fp-replies,bplist}.js. The protocol is UxPlay's
// (https://github.com/FDH2/UxPlay, GPL-3.0; lib/pairing.c, lib/fairplay_playfair.c), and all credit for it.
#pragma once
#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <openssl/evp.h>
#include <optional>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace td::airplay {

// ---- binary property lists ----

struct Plist;
using PlistPtr = std::shared_ptr<const Plist>; // one read once is the same wherever it's named again
struct Plist {
  enum Kind { Null, Bool, Int, Big, Real, Date, Data, String, Array, Dict }; // Big: a whole number JavaScript's has no room for
  Kind kind = Null;
  int64_t whole = 0; // Bool, Int, Big
  double real = 0; // Real; Date: seconds since 1970
  std::string text; // Data, String (UTF-8)
  std::vector<PlistPtr> list; // Array
  std::vector<std::pair<std::string, PlistPtr>> map; // Dict

  Plist() = default;
  Plist(bool b) : kind(Bool), whole(b) {}
  Plist(int v) : kind(Int), whole(v) {}
  Plist(int64_t v) : kind(Int), whole(v) {}
  Plist(double v) : kind(Real), real(v) {}
  Plist(const char *s) : kind(String), text(s) {}
  Plist(std::string s) : kind(String), text(std::move(s)) {}
  static Plist data(std::string b) { Plist p; return p.kind = Data, p.text = std::move(b), p; }
  static Plist array(std::vector<Plist> l) {
    Plist p;
    p.kind = Array;
    for (auto &x : l) p.list.push_back(std::make_shared<const Plist>(std::move(x)));
    return p;
  }
  static Plist dict(std::vector<std::pair<std::string, Plist>> m) {
    Plist p;
    p.kind = Dict;
    for (auto &[k, v] : m) p.map.emplace_back(std::move(k), std::make_shared<const Plist>(std::move(v)));
    return p;
  }
  const Plist &operator[](std::string_view k) const;
  double num() const; // Number(v) || 0
};
PlistPtr parsePlist(std::string_view b); // throws std::runtime_error: not one
std::string buildPlist(const Plist &v);

// ---- keys ----

std::string sha512(std::string_view a, std::string_view b = {});

class Ctr { // aes-128-ctr, on through everything it's given
public:
  Ctr(const std::string &key, const std::string &iv);
  std::string update(std::string_view b);

private:
  std::unique_ptr<EVP_CIPHER_CTX, void (*)(EVP_CIPHER_CTX *)> c_;
};
std::string uncbc(const std::string &key, const std::string &iv, std::string_view b); // aes-128-cbc, whole blocks

struct Identity {
  std::shared_ptr<EVP_PKEY> key; // Ed25519
  std::string pk, id, pi; // 32 bytes; "AA:BB:…", what senders remember this computer by; a UUID
};
// Made once and kept in file. log: it couldn't be kept.
Identity loadIdentity(const std::filesystem::path &file, const std::function<void(const std::string &)> &log);

class Pairing { // the legacy one
public:
  explicit Pairing(const Identity &me) : me_(me) {}
  std::string setup() const { return me_.pk; }
  std::optional<std::string> verify(const std::string &body); // nullopt: refused
  std::string secret; // X25519's, once verified

private:
  struct Pending {
    std::string theirEcdh, theirEd, ourEcdh, secret;
    Ctr ctr;
  };
  const Identity &me_;
  std::optional<Pending> pending_;
};

// playfair (playfair.cpp): the fp-setup's key message (164 bytes) and the SETUP's ekey (72) -> the 16-byte key, or "".
std::string unwrap(const std::string &keyMsg, const std::string &ekey);

class FairPlay {
public:
  std::optional<std::string> setup(const std::string &body); // each /fp-setup
  std::string decrypt(const std::string &ekey) const; // throws

private:
  std::string keyMsg_;
};

} // namespace td::airplay
