// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Which of a computer's addresses to try, and when: windows/discovery.js orderRoutes, shared/tailnet.js.
#pragma once
#include "json.h"
#include <functional>

namespace td {

inline bool isIPv4(std::string_view s) { // four numbers under 256
  int parts = 0, n = -1, digits = 0;
  for (size_t k = 0; k <= s.size(); k++) {
    if (k < s.size() && s[k] >= '0' && s[k] <= '9') {
      n = std::max(n, 0) * 10 + (s[k] - '0');
      if (++digits > 3) return false;
    } else if ((k == s.size() || s[k] == '.') && n >= 0 && n < 256) parts++, n = -1, digits = 0;
    else return false;
  }
  return parts == 4;
}

namespace routes {

inline bool has(std::string_view s, std::initializer_list<const char *> l) { // small letters in l
  std::string x(s);
  for (char &c : x) c = c >= 'A' && c <= 'Z' ? char(c + 32) : c;
  return std::any_of(l.begin(), l.end(), [&](const char *w) { return x.find(w) != std::string::npos; });
}
inline bool starts(std::string_view s, std::initializer_list<const char *> l) {
  std::string x(s);
  for (char &c : x) c = c >= 'A' && c <= 'Z' ? char(c + 32) : c;
  return std::any_of(l.begin(), l.end(), [&](const char *w) { return x.rfind(w, 0) == 0; });
}
// Lower is better: one of our networks: a cable, Wi-Fi, others, then VPN and VM adapters; last through a router.
inline int rank(const Json &r) {
  const std::string &via = r["via"].s();
  if (via.empty()) return 5;
  if (has(via, {"vethernet", "hyper-v", "wsl", "virtualbox", "vmware", "loopback", "tun", "tap", "vpn", "wireguard", "tailscale", "zerotier", "openvpn", "npcap", "bluetooth"})) return 4;
  return starts(via, {"ethernet", "以太网"}) ? 1 : starts(via, {"wi-fi", "wifi", "wlan", "无线"}) ? 2 : 3;
}
inline Json::List order(Json::List l, const std::string &prefer) {
  std::stable_sort(l.begin(), l.end(), [](const Json &a, const Json &b) { return rank(a) != rank(b) ? rank(a) < rank(b) : a["address"].s() < b["address"].s(); });
  const auto x = prefer.empty() ? l.end() : std::find_if(l.begin(), l.end(), [&](const Json &r) { return r["address"].is(prefer); });
  if (x != l.end()) std::rotate(l.begin(), x, x + 1);
  return l;
}

} // namespace routes

// Tailscale (#161): a paired computer away from its network. The why is told in shared/tailnet.js.
namespace tailnet {

inline bool is(const std::string &a) {
  if (routes::starts(a, {"fd7a:115c:a1e0:"})) return true;
  const int second = a.rfind("100.", 0) == 0 && isIPv4(a) ? atoi(a.c_str() + 4) : 0;
  return second >= 64 && second <= 127;
}
inline Json::List clean(const Json &l) {
  Json::List o;
  for (const Json &a : l.list()) if (o.size() < 2 && a.kind() == Json::String && is(a.s()) && std::none_of(o.begin(), o.end(), [&](const Json &x) { return x.is(a.s()); })) o.push_back(a);
  return o;
}
// The address for this attempt: every other one through Tailscale while discovery doesn't see it and we're on it too.
inline std::string pick(const std::string &address, bool seen, const Json &tail, int attempt, const std::function<bool()> &here) {
  const auto t = clean(tail);
  if (seen || t.empty() || attempt % 2 == 0) return address;
  std::string to = t[0].s();
  for (const Json &a : t) if (a.s().find(':') == std::string::npos) { to = a.s(); break; }
  return to == address || !here || !here() ? address : to;
}

} // namespace tailnet
} // namespace td
