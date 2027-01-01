// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Past a VPN that takes the local network's route (Windows, #1008). Such a VPN adds its own route for the network this PC is on, and
// every new connection to a computer there goes into its tunnel. One that starts from our own address on that network stays on it.
// Only when that has happened: Windows is asked which address it would use, and while that is one of ours on the other one's
// network, nothing is chosen for it. A way that fails gives way to the next; the last is always Windows' own.
// engine/test/ownnet.cpp tests it.
#pragma once
#include "netif.h"
#include <chrono>
#include <map>
#include <mutex>
#include <vector>

namespace td::net {

// Our addresses to dial peer from, in the order they're tried; 0: as Windows chooses. chosen: what that would be, 0: it can't say.
template <class Chosen> std::vector<uint32_t> sources(const std::vector<Address> &own, uint32_t peer, Chosen &&chosen) {
  std::vector<uint32_t> l;
  uint32_t narrowest = 0;
  for (const Address &a : own) {
    if (a.ip == peer) return {0}; // this PC itself
    if (!a.ip || !a.mask || ((a.ip ^ peer) & a.mask) || a.mask < narrowest) continue;
    if (a.mask > narrowest) l.clear();
    narrowest = a.mask;
    if (std::find(l.begin(), l.end(), a.ip) == l.end()) l.push_back(a.ip);
  }
  const uint32_t would = l.empty() ? 0 : chosen();
  if (!would || std::find(l.begin(), l.end(), would) != l.end()) return {0};
  l.push_back(0);
  return l;
}

class Ways { // from any thread
public:
  struct Hooks {
    std::function<std::vector<Address>()> own; // none: nothing is ever chosen (the other systems)
    std::function<uint32_t(uint32_t peer)> chosen;
    std::function<int64_t()> now; // ms
  };
  struct Way {
    uint32_t from = 0;
    size_t of = 1; // how many there are
  };
  explicit Ways(Hooks h) : h_(std::move(h)) {}

  Way to(const std::string &address) {
    const uint32_t p = h_.own ? parse(address) : 0;
    if (!p) return {};
    const std::lock_guard<std::mutex> g(lock_);
    const Peer &x = look(p);
    return {x.list[x.at % x.list.size()], x.list.size()};
  }
  // That one didn't answer. Refused is most likely the other one's TwinDesk starting again: the same way a few times.
  void failed(const std::string &address, uint32_t from, bool refused) {
    const uint32_t p = h_.own ? parse(address) : 0;
    if (!p) return;
    const std::lock_guard<std::mutex> g(lock_);
    Peer &x = look(p);
    if (x.list.size() < 2 || x.list[x.at % x.list.size()] != from) return; // another dial has gone on already
    if (refused && from && ++x.refused < 3) return;
    x.refused = 0, x.at++;
  }
  void opened(const std::string &address, const std::string &local) {
    const uint32_t p = h_.own ? parse(address) : 0, l = p ? parse(local) : 0;
    if (!l) return;
    const std::lock_guard<std::mutex> g(lock_);
    Peer &x = look(p);
    x.session = l, x.refused = 0;
  }
  // For a session's other connections (files, Drive, a phone's screen): its own address, when the route is taken, also by a VPN that
  // came after it.
  uint32_t session(const std::string &address) {
    const uint32_t p = h_.own ? parse(address) : 0;
    if (!p) return 0;
    const std::lock_guard<std::mutex> g(lock_);
    const auto i = peers_.find(p);
    return i != peers_.end() && i->second.session && look(p).list.size() > 1 ? i->second.session : 0;
  }

private:
  struct Peer {
    std::vector<uint32_t> list;
    int64_t asked = 0;
    size_t at = 0;
    int refused = 0;
    uint32_t session = 0;
  };
  static uint32_t parse(const std::string &a) {
    in_addr x{};
    return inet_pton(AF_INET, a.c_str(), &x) == 1 ? ntohl(x.s_addr) : 0;
  }
  Peer &look(uint32_t p) {
    if (peers_.size() > 200 && !peers_.count(p)) peers_.clear();
    Peer &x = peers_[p];
    const int64_t now = h_.now();
    if (x.list.empty() || now - x.asked >= 1000) x.asked = now, x.list = sources(h_.own(), p, [&] { return h_.chosen(p); });
    return x;
  }
  const Hooks h_;
  std::mutex lock_;
  std::map<uint32_t, Peer> peers_;
};

inline Ways &ways() {
#ifdef _WIN32
  static Ways w({[] {
                   std::vector<Address> l;
                   addresses([&](const Address &a) { l.push_back(a); });
                   return l;
                 },
    [](uint32_t peer) -> uint32_t { // a UDP socket's connect() sends nothing
      const int fd = socket(AF_INET, SOCK_DGRAM);
      if (fd < 0) return 0;
      sockaddr_in a{};
      a.sin_family = AF_INET, a.sin_port = htons(9), a.sin_addr.s_addr = htonl(peer);
      socklen_t n = sizeof a;
      const bool ok = connect(fd, reinterpret_cast<sockaddr *>(&a), sizeof a) == 0 && getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n) == 0;
      close(fd);
      return ok ? ntohl(a.sin_addr.s_addr) : 0;
    },
    [] { return int64_t(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now().time_since_epoch()).count()); }});
#else
  static Ways w({});
#endif
  return w;
}

inline bool startFrom(int fd, uint32_t from) { // before connect()
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_addr.s_addr = htonl(from);
  return ::bind(fd, reinterpret_cast<sockaddr *>(&a), sizeof a) == 0;
}

} // namespace td::net
