// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/tailturn.js: a phone's web view seldom gets WebRTC through over Tailscale by itself, so a paired phone that comes from there is given
// a relay (turn.h) at this computer's Tailscale address, never at another. Made with the first of them.
#pragma once
#include "routes.h"
#include "turn.h"
#include <functional>

namespace td {

class TailTurn {
public:
  static constexpr int kPort = 47803;
  struct Hooks {
    std::function<bool()> enabled;              // General › Connection › Tailscale
    std::function<std::vector<std::string>()> mine; // this computer's IPv4 addresses
    std::function<void(const std::string &)> log;
  };
  explicit TailTurn(Hooks h, int port = kPort) : h_(std::move(h)), port_(port) {}

  Json iceFor(const std::string &os, bool ble, const std::string &address, const std::string &name) {
    std::string peer = address;
    if (peer.rfind("::ffff:", 0) == 0) peer.erase(0, 7);
    if (!h_.enabled() || (os != "ios" && os != "android") || ble || !tailnet::is(peer)) return Json();
    std::string host;
    for (const std::string &a : h_.mine()) if (host.empty() && a.find(':') == std::string::npos && tailnet::is(a)) host = a;
    if (host.empty()) return Json();
    if (!turn_ || host_ != host) {
      turn_.reset(), host_ = host, turn_ = std::make_unique<TurnThread>(false, host);
      if (!turn_->listen(port_)) return h_.log("[tailturn] relay on " + host + ":" + std::to_string(port_) + " failed: " + turn_->error()), turn_.reset(), Json();
      h_.log("[tailturn] relay listening on " + host + ":" + std::to_string(port_) + " (Tailscale only)");
    }
    h_.log("[tailturn] offering relay " + host + ":" + std::to_string(port_) + " to " + name + " (" + peer + ")");
    return turn_->ice();
  }

private:
  const Hooks h_;
  const int port_;
  std::string host_;
  std::unique_ptr<TurnThread> turn_;
};

} // namespace td
