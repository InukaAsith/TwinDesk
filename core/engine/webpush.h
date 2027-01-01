// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Web Push to a web device's browser, with no server of our own: shared/web/webpush.js. The browser's push service (Apple's, Google's,
// Mozilla's) takes the message and wakes the page, even a closed one. It's encrypted for that browser alone (RFC 8291); this computer signs
// who it is with a key of its own (RFC 8292), in <dir>/vapid.pem.
#pragma once
#include "json.h"
#include "loop.h"
#include <filesystem>

namespace td {

class WebPush {
public:
  struct Sent {
    bool ok = false, gone = false; // gone: the browser dropped the subscription, forget it
    int status = 0;
    std::string error;
  };
  WebPush(Loop &loop, const std::filesystem::path &dir); // throws when there's no key to be had
  const std::string &publicKey() const { return public_; } // base64url, for PushManager.subscribe
  // sub: {endpoint, keys: {p256dh, auth}}. done: once, later or inside the call.
  void send(const Json &sub, const Json &message, int ttl, const std::string &urgency, const std::string &topic, std::function<void(const Sent &)> done);

  static std::string encrypt(const std::string &plain, const std::string &p256dh, const std::string &auth); // "": those aren't keys
  std::string jwt(const std::string &audience);

private:
  Loop &loop_;
  std::string key_, public_;
  std::map<std::string, std::pair<std::string, int64_t>> jwts_; // audience -> it, and until when
};

} // namespace td
