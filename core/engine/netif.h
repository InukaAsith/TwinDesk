// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's IPv4 addresses, as os.networkInterfaces() gives them.
#pragma once
#include "net.h"
#include <algorithm>
#include <functional>
#include <string>
#ifdef _WIN32
#include <iphlpapi.h>
#include <vector>
#else
#include <ifaddrs.h>
#include <net/if.h>
#endif

namespace td::net {

struct Address {
  std::string name; // on Windows the one people see: "Ethernet 2"
  uint32_t ip = 0, mask = 0;
  bool running = false;
};

// Those that are up, without the loopback. false: the system didn't say.
inline bool addresses(const std::function<void(const Address &)> &fn) {
#ifdef _WIN32
  std::vector<char> room(16 * 1024);
  ULONG n = ULONG(room.size()), r = 0;
  const auto ask = [&] { return GetAdaptersAddresses(AF_INET, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER, nullptr, reinterpret_cast<IP_ADAPTER_ADDRESSES *>(room.data()), &n); };
  for (int k = 0; k < 3 && (r = ask()) == ERROR_BUFFER_OVERFLOW; k++) room.resize(n);
  if (r == ERROR_NO_DATA) return true;
  if (r != NO_ERROR) return false;
  for (const auto *a = reinterpret_cast<const IP_ADAPTER_ADDRESSES *>(room.data()); a; a = a->Next) {
    if (a->OperStatus != IfOperStatusUp || a->IfType == IF_TYPE_SOFTWARE_LOOPBACK) continue;
    Address x;
    x.running = true;
    const int size = WideCharToMultiByte(CP_UTF8, 0, a->FriendlyName, -1, nullptr, 0, nullptr, nullptr);
    if (size > 1) x.name.resize(size_t(size - 1)), WideCharToMultiByte(CP_UTF8, 0, a->FriendlyName, -1, x.name.data(), size, nullptr, nullptr);
    for (const auto *u = a->FirstUnicastAddress; u; u = u->Next) {
      if (!u->Address.lpSockaddr || u->Address.lpSockaddr->sa_family != AF_INET) continue;
      sockaddr_in s;
      memcpy(&s, u->Address.lpSockaddr, sizeof s);
      x.ip = ntohl(s.sin_addr.s_addr);
      x.mask = u->OnLinkPrefixLength ? ~uint32_t(0) << (32 - std::min<int>(u->OnLinkPrefixLength, 32)) : 0;
      fn(x);
    }
  }
#else
  ifaddrs *all = nullptr;
  if (getifaddrs(&all) != 0) return false;
  for (const ifaddrs *i = all; i; i = i->ifa_next) {
    if (!i->ifa_addr || i->ifa_addr->sa_family != AF_INET || !i->ifa_netmask || (i->ifa_flags & IFF_LOOPBACK) || !(i->ifa_flags & IFF_UP)) continue;
    sockaddr_in a, m;
    memcpy(&a, i->ifa_addr, sizeof a), memcpy(&m, i->ifa_netmask, sizeof m);
    fn({i->ifa_name, ntohl(a.sin_addr.s_addr), ntohl(m.sin_addr.s_addr), (i->ifa_flags & IFF_RUNNING) != 0});
  }
  freeifaddrs(all);
#endif
  return true;
}

} // namespace td::net
