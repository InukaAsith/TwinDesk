// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/bleinput.js: Cursor › Mouse and keyboard over Bluetooth (#158). With both of a session's sockets open, cursor
// sharing goes on the Bluetooth one and the rest on the network one. S: a socket with `ble`; open(s): it's open.
#pragma once
#include "json.h"

namespace td {

template <class S, class Open> S bleOf(const S &a, const S &b, Open open) {
  const S &ble = a && a->ble ? a : b, &ip = ble == a ? b : a;
  return ble && ip && ble->ble && !ip->ble && open(ble) && open(ip) ? ble : S();
}
template <class S, class Open> S bleRoute(const S &primary, const S &alt, const Json &m, Open open) {
  const S ble = bleOf(primary, alt, open);
  if (!ble) return primary;
  const std::string &t = m["t"].s();
  if (t.rfind("k.", 0) == 0 || t.rfind("kvm.", 0) == 0) return ble;
  return primary == ble ? alt : primary;
}

} // namespace td
