// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Internet over USB, the relay: shared/tetherrelay.js, where it's written why each thing is as it is. The phone's VPN hands every IPv4
// packet its apps send to one stream, and this answers them as if it were the internet: each TCP connection becomes a socket of this
// computer's, each UDP flow a datagram one.
#pragma once
#include "sockets.h"
#include <atomic>
#include <deque>
#include <map>
#include <tuple>

namespace td {

struct RelayCounts { // from any thread
  std::atomic<uint64_t> up{0}, down{0};
  std::atomic<int> flows{0};
};

class Relay {
public:
  static constexpr const char *kDns = "10.215.173.2"; // the VPN's DNS server, as the phone sees it (Tether.kt)
  static constexpr size_t kMtu = 16384; // the VPN's
  struct Hooks {
    std::function<void(std::string packet)> write; // for the phone
    std::function<std::string()> dns; // this computer's own server
    std::function<uint32_t()> random;
    int dnsPort = 53;
  };
  Relay(Clock &clock, Sockets &net, Hooks h);
  ~Relay();
  Relay(const Relay &) = delete;
  Relay &operator=(const Relay &) = delete;

  void feed(std::string_view packet); // one from the phone; what isn't IPv4 is dropped
  const std::shared_ptr<RelayCounts> counts = std::make_shared<RelayCounts>();

private:
  struct Key {
    uint32_t src = 0, dst = 0;
    uint16_t sport = 0, dport = 0;
    bool operator<(const Key &o) const { return std::tie(src, dst, sport, dport) < std::tie(o.src, o.dst, o.sport, o.dport); }
  };
  struct Flow {
    std::shared_ptr<Datagrams> sock;
    int64_t last = 0;
    uint64_t n = 0; // as they came
  };
  struct Conn {
    Key key;
    uint64_t n = 0;
    enum { Connecting, Acked, Open } state = Connecting; // Acked: our SYN-ACK went
    uint32_t iss = 0, una = 0, next = 0, theirs = 0; // our first number, what the phone has, what's next; what we have of the phone's
    int64_t window = 0; // the phone's
    size_t mss = 536, waiting = 0;
    std::deque<std::string> pending; // from the socket, for the phone
    size_t at = 0; // gone of the first
    std::shared_ptr<TcpSock> sock;
    bool sockEnded = false, farEnded = false, finSent = false, finAcked = false, finIn = false, paused = false, live = true;
    int64_t last = 0;
    int lastWindow = 0, timer = 0;
  };
  using C = std::shared_ptr<Conn>;
  void udp(std::string_view p, size_t off, size_t end, const Key &k);
  void tcp(std::string_view p, size_t off, size_t end, const Key &k);
  void open(const Key &k, uint32_t seq, int window, size_t mss);
  void dropOldest();
  void out(std::string packet);
  int window(const Conn &c) const;
  void send(Conn &c, int flags, uint32_t seq, uint32_t ack, std::string_view opts = {}, std::string_view data = {});
  void ack(Conn &c, bool onlyIfOpened = false);
  void pump(Conn &c);
  void end(const C &c, bool reset);
  void forget(const C &c);
  void sweep();
  void count() { counts->flows = int(tcp_.size() + udp_.size()); }

  Clock &clock_;
  Sockets &net_;
  const Hooks h_;
  std::map<Key, C> tcp_;
  std::map<Key, Flow> udp_;
  uint64_t n_ = 0;
  int timer_ = 0;
};

class IpPackets { // IPv4 packets out of a stream, each by its own length
public:
  explicit IpPackets(std::function<void(std::string_view)> fn) : fn_(std::move(fn)) {}
  bool push(std::string_view b); // false: the stream is broken

private:
  const std::function<void(std::string_view)> fn_;
  std::string buf_;
};

std::string systemDns(); // the first of this computer's own; 1.1.1.1 when it names none

} // namespace td
