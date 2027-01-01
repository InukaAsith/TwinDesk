// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ownnet.h: which of our addresses a computer on the local network is dialled from while a VPN has its route.
#include "../ownnet.h"
#include <cstdio>
#include <cstdlib>

using namespace td::net;

static void is(bool ok, const char *what) {
  if (!ok) fprintf(stderr, "ownnet: %s\n", what), exit(1);
}
static uint32_t ip(const char *s) {
  in_addr a;
  inet_pton(AF_INET, s, &a);
  return ntohl(a.s_addr);
}

int main() {
  const uint32_t me = ip("192.168.1.5"), cable = ip("192.168.1.9"), vpn = ip("10.8.0.2"), c24 = ip("255.255.255.0"), c16 = ip("255.255.0.0");
  uint32_t chosen = me;
  std::vector<Address> own{{"Wi-Fi", me, c24, true}, {"VPN", vpn, c24, true}};
  const auto of = [&](const char *peer) { return sources(own, ip(peer), [&] { return chosen; }); };
  using L = std::vector<uint32_t>;
  is(of("192.168.1.20") == L{0}, "no VPN, or one that leaves the network alone");
  chosen = vpn;
  is(of("192.168.1.20") == (L{me, 0}), "its route is taken");
  is(of("8.8.8.8") == L{0}, "not on a network of ours");
  is(of("192.168.1.5") == L{0}, "this PC itself");
  own.push_back({"Ethernet", cable, c24, true}), own.push_back({"Wide", ip("192.168.7.7"), c16, true});
  is(of("192.168.1.20") == (L{me, cable, 0}), "two on that network, the wider one left out");
  chosen = 0;
  is(of("192.168.1.20") == L{0}, "Windows can't say");

  chosen = vpn;
  own.resize(2);
  int64_t now = 0;
  Ways w({[&] { return own; }, [&](uint32_t) { return chosen; }, [&] { return now; }});
  const std::string p = "192.168.1.20";
  is(w.to(p).from == me && w.to(p).of == 2, "from our own address first");
  is(!w.session(p), "no session there yet");
  w.failed(p, me, true), w.failed(p, me, true);
  is(w.to(p).from == me, "refused twice: the same way");
  w.failed(p, me, true);
  is(w.to(p).from == 0, "refused three times: the next");
  w.failed(p, me, false);
  is(w.to(p).from == 0, "a late one from before changes nothing");
  w.failed(p, 0, false);
  is(w.to(p).from == me, "and round again");
  w.opened(p, "192.168.1.5");
  is(w.session(p) == me, "its files go the same way");
  chosen = me, now += 2000;
  is(w.to(p).of == 1 && !w.to(p).from && !w.session(p), "the VPN is off: nothing is chosen");
  chosen = vpn, now += 2000;
  is(w.session(p) == me, "and on again in the session");
  is(!w.to("::1").from && !w.to("x").from, "no such address");
  Ways none({});
  is(!none.to(p).from && none.to(p).of == 1 && !none.session(p), "the other systems");
  none.failed(p, 0, false), none.opened(p, "1.2.3.4");
  puts("ownnet: ok");
}
