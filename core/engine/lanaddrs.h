// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What this computer tells a device that dials it about its own addresses: welcome's lan (shared/lanaddrs.js, the why is told there) and tail
// (shared/tailnet.js).
#pragma once
#include "discovery.h"
#include "lantype.h"
#include "netif.h"
#include "routes.h"

namespace td::lanaddrs {

inline bool isPrivate(uint32_t a) { return a >> 24 == 10 || a >> 20 == 0xac1 || a >> 16 == 0xc0a8; }
inline bool isLinkLocal(uint32_t a) { return a >> 16 == 0xa9fe && (a >> 8 & 255) >= 1 && (a >> 8 & 255) <= 254; } // without the reserved ones
inline bool isVirtual(const std::string &name) {
  return routes::has(name, {"docker", "vethernet", "virbr", "vmnet", "virtualbox", "vbox", "tailscale", "wsl", "hyper-v"}) || routes::starts(name, {"br-", "veth", "zt", "utun", "tun", "tap"});
}
// The private ones first, then the usable link-local ones. direct, a computer that dials a Mac: Thunderbolt before both.
inline Json mine(const std::vector<Iface> &l, bool direct = false, const std::string &os = "", const lantype::Ports &ports = {}) {
  std::vector<std::string> first, priv, ll, all;
  for (const Iface &i : l) {
    const uint32_t a = Ifaces::number(i.address);
    if (isVirtual(i.name) || (!isPrivate(a) && !isLinkLocal(a)) || std::find(all.begin(), all.end(), i.address) != all.end()) continue;
    all.push_back(i.address);
    (direct && std::string_view(lantype::kindOf(i.name, os, ports)) == "Thunderbolt" ? first : isPrivate(a) ? priv : ll).push_back(i.address);
  }
  Json o = Json::List{};
  for (const auto *x : {&first, &priv, &ll}) for (const std::string &a : *x) if (o.list().size() < 3) o.push(a);
  return o;
}
// Tailscale's: IPv4 first, at most two.
inline Json tail(const std::vector<std::string> &l) {
  Json o = Json::List{};
  for (const bool six : {false, true}) for (const std::string &a : l) {
    if (o.list().size() < 2 && (a.find(':') != std::string::npos) == six && tailnet::is(a) && std::none_of(o.list().begin(), o.list().end(), [&](const Json &x) { return x.is(a); })) o.push(a);
  }
  return o;
}

inline std::vector<std::string> sixes() { // this computer's IPv6 addresses
  std::vector<std::string> o;
  const auto add = [&](const sockaddr *a) {
    char s[INET6_ADDRSTRLEN] = "";
    if (a && a->sa_family == AF_INET6 && inet_ntop(AF_INET6, &reinterpret_cast<const sockaddr_in6 *>(a)->sin6_addr, s, sizeof s)) o.push_back(s);
  };
#ifdef _WIN32
  std::vector<char> room(16 * 1024);
  ULONG n = ULONG(room.size()), r = ERROR_BUFFER_OVERFLOW;
  for (int k = 0; k < 3 && r == ERROR_BUFFER_OVERFLOW; k++) {
    room.resize(n);
    r = GetAdaptersAddresses(AF_INET6, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER, nullptr, reinterpret_cast<IP_ADAPTER_ADDRESSES *>(room.data()), &n);
  }
  if (r != NO_ERROR) return o;
  for (const auto *a = reinterpret_cast<const IP_ADAPTER_ADDRESSES *>(room.data()); a; a = a->Next) {
    if (a->OperStatus == IfOperStatusUp) for (const auto *u = a->FirstUnicastAddress; u; u = u->Next) add(u->Address.lpSockaddr);
  }
#else
  ifaddrs *all = nullptr;
  if (getifaddrs(&all) != 0) return o;
  for (const ifaddrs *i = all; i; i = i->ifa_next) if ((i->ifa_flags & IFF_UP) && (i->ifa_flags & IFF_RUNNING)) add(i->ifa_addr);
  freeifaddrs(all);
#endif
  return o;
}

inline void welcome(Json &w, int port, bool direct = false, const std::string &os = "", const lantype::Ports &ports = {}) {
  const auto l = Ifaces::list(true);
  std::vector<std::string> all;
  for (const Iface &i : l) all.push_back(i.address);
  for (std::string &a : sixes()) all.push_back(std::move(a));
  w.set("tail", tail(all)), w.set("lan", mine(l, direct, os, ports)), w.set("lanPort", port);
}

} // namespace td::lanaddrs
