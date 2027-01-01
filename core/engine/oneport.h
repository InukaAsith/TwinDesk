// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/oneport.js, the computer the others connect to: everything through its one TCP port (Settings › General ›
// Advanced; off, none of this is there). A connection's first byte says what it is: TLS starts with 22, the relay's
// STUN with 0 or 1. The one that connected knows the rest from welcome (Link::oneIce).
#pragma once
#include "turn.h"
#include "web.h"

namespace td {

class OnePort {
public:
  explicit OnePort(WebServer &web) : web_(web) {
    web_.onRelay = [this](int fd) { turn_.take(fd); };
  }
  ~OnePort() { web_.onRelay = nullptr; }
  Json welcome() const { return Json{{"u", TurnThread::kUser}, {"p", turn_.password()}}; } // for a paired device only
  // An offer to a device that connected over the network: with the relay, at the address it reached us at.
  Json offer(Json m, const WebSocket &ws, bool ble, bool ice) const {
    const Json &t = m["t"];
    if (ble || ice || m["ice"] || !(t.is("rtc.offer") || t.is("rtc2.offer") || t.is("audio.offer") || t.is("mic.offer") || t.is("cam.offer"))) return m;
    const std::string &at = ws.localAddress;
    if (at.empty() || at == "::1" || at.rfind("127.", 0) == 0) return m;
    m.set("ice", TurnThread::ice(at, ws.localPort, turn_.password()));
    return m;
  }

private:
  WebServer &web_;
  TurnThread turn_{true};
};

} // namespace td
