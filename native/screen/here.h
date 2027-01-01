// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This device's own addresses, for tds_here: on the home network, Tailscale's and others.
#pragma once
#include <cstdint>
#include <string>
#ifdef _WIN32
#include <winsock2.h>
#include <ws2tcpip.h>
#include <iphlpapi.h>
#include <vector>
#else
#include <arpa/inet.h>
#include <ifaddrs.h>
#include <net/if.h>
#include <netinet/in.h>
#include <sys/socket.h>
#endif

namespace td {

inline std::string here() {
  std::string out;
  const auto add = [&](const sockaddr *a) {
    char s[INET6_ADDRSTRLEN] = "";
    if (a && a->sa_family == AF_INET) inet_ntop(AF_INET, &reinterpret_cast<const sockaddr_in *>(a)->sin_addr, s, sizeof s);
    else if (a && a->sa_family == AF_INET6) inet_ntop(AF_INET6, &reinterpret_cast<const sockaddr_in6 *>(a)->sin6_addr, s, sizeof s);
    if (*s) out += (out.empty() ? "" : ",") + std::string(s);
  };
#ifdef _WIN32
  std::vector<uint64_t> b(4096);
  ULONG n = 0, e = ERROR_BUFFER_OVERFLOW;
  const auto all = [&] { return reinterpret_cast<IP_ADAPTER_ADDRESSES *>(b.data()); };
  for (int k = 0; k < 4 && e == ERROR_BUFFER_OVERFLOW; k++) {
    n = ULONG(b.size() * 8);
    e = GetAdaptersAddresses(AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER | GAA_FLAG_SKIP_FRIENDLY_NAME, nullptr, all(), &n);
    if (e == ERROR_BUFFER_OVERFLOW) b.resize(n / 8 + 1024);
  }
  if (e == NO_ERROR)
    for (const auto *i = all(); i; i = i->Next)
      if (i->OperStatus == IfOperStatusUp && i->IfType != IF_TYPE_SOFTWARE_LOOPBACK)
        for (const auto *a = i->FirstUnicastAddress; a; a = a->Next) add(a->Address.lpSockaddr);
#else
  ifaddrs *all = nullptr;
  if (getifaddrs(&all) != 0) return out;
  for (const ifaddrs *a = all; a; a = a->ifa_next) if ((a->ifa_flags & IFF_UP) && !(a->ifa_flags & IFF_LOOPBACK)) add(a->ifa_addr);
  freeifaddrs(all);
#endif
  return out;
}

} // namespace td
