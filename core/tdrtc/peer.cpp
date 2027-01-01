// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "peer.h"
#include "../engine/crypto.h"
#include <chrono>
#include <cstring>
#include <openssl/bio.h>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/x509.h>
#include <stdexcept>
#ifdef _WIN32
#include <iphlpapi.h>
#undef X509_NAME // wincrypt.h's
#else
#include <ifaddrs.h>
#include <net/if.h>
#endif

namespace td::rtc {
namespace {

constexpr size_t kBody = 1150, kPairs = 128, kNone = size_t(-1), kKept = 2048;
constexpr int64_t kAgain = 250000, kConsent = 1000000, kLost = 5000000, kFailed = 30000000, kNever = 15000000; // µs

int64_t micros() { return std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count(); }
uint32_t random32() { return In{unhex(randomHex(4))}.u32(); }
uint64_t random64() { return uint64_t(random32()) << 32 | random32(); }
Bytes random(int n) { return unhex(randomHex(n)); }
uint64_t ntp() { // 32.32 since 1900
  const uint64_t us = uint64_t(std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::system_clock::now().time_since_epoch()).count());
  return (us / 1000000 + 2208988800u) << 32 | ((us % 1000000) << 32) / 1000000;
}

// One certificate for as long as we run, as a browser has.
struct Identity {
  std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)> key{EVP_EC_gen("P-256"), EVP_PKEY_free};
  std::unique_ptr<X509, decltype(&X509_free)> cert{X509_new(), X509_free};
  std::string print;
  Identity() {
    X509_set_version(cert.get(), 2);
    ASN1_INTEGER_set(X509_get_serialNumber(cert.get()), long(random32() >> 1));
    X509_gmtime_adj(X509_getm_notBefore(cert.get()), -86400), X509_gmtime_adj(X509_getm_notAfter(cert.get()), 30 * 86400);
    X509_NAME *const n = X509_get_subject_name(cert.get());
    X509_NAME_add_entry_by_txt(n, "CN", MBSTRING_ASC, reinterpret_cast<const unsigned char *>("WebRTC"), -1, -1, 0);
    X509_set_issuer_name(cert.get(), n);
    X509_set_pubkey(cert.get(), key.get());
    if (!X509_sign(cert.get(), key.get(), EVP_sha256())) throw std::runtime_error("no certificate");
    print = of(cert.get());
  }
  static std::string of(const X509 *c) {
    unsigned char h[EVP_MAX_MD_SIZE];
    unsigned n = 0;
    return X509_digest(c, EVP_sha256(), h, &n) ? toHex({reinterpret_cast<char *>(h), n}) : "";
  }
};
const Identity &identity() {
  static const Identity i;
  return i;
}

// This computer's own, and whether each is only for itself.
std::vector<std::pair<Address, bool>> addresses() {
  std::vector<std::pair<Address, bool>> l;
  const auto add = [&](const sockaddr *a, bool own) {
    if (!a || (a->sa_family != AF_INET && a->sa_family != AF_INET6)) return;
    sockaddr_storage s{};
    memcpy(&s, a, a->sa_family == AF_INET ? sizeof(sockaddr_in) : sizeof(sockaddr_in6));
    l.emplace_back(Address::of(s), own);
  };
#ifdef _WIN32
  std::vector<uint64_t> b(4096);
  const auto all = [&] { return reinterpret_cast<IP_ADAPTER_ADDRESSES *>(b.data()); };
  ULONG n = 0, e = ERROR_BUFFER_OVERFLOW;
  for (int k = 0; k < 4 && e == ERROR_BUFFER_OVERFLOW; k++) {
    n = ULONG(b.size() * 8);
    e = GetAdaptersAddresses(AF_UNSPEC, GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_DNS_SERVER | GAA_FLAG_SKIP_FRIENDLY_NAME, nullptr, all(), &n);
    if (e == ERROR_BUFFER_OVERFLOW) b.resize(n / 8 + 1024);
  }
  if (e == NO_ERROR)
    for (const auto *i = all(); i; i = i->Next)
      if (i->OperStatus == IfOperStatusUp)
        for (const auto *a = i->FirstUnicastAddress; a; a = a->Next) add(a->Address.lpSockaddr, i->IfType == IF_TYPE_SOFTWARE_LOOPBACK);
#else
  ifaddrs *all = nullptr;
  if (getifaddrs(&all) != 0) return l;
  for (const ifaddrs *a = all; a; a = a->ifa_next) if (a->ifa_flags & IFF_UP) add(a->ifa_addr, a->ifa_flags & IFF_LOOPBACK);
  freeifaddrs(all);
#endif
  return l;
}

} // namespace

// ---- making one ----

std::shared_ptr<Peer> Peer::make(Loop &loop, Limits limits) { return std::shared_ptr<Peer>(new Peer(loop, limits)); }
Peer::Peer(Loop &loop, Limits l) : loop_(loop), ufrag_(randomHex(4)), pwd_(randomHex(16)), cname_(randomHex(8)), id_(random64() >> 2), tie_(random64()), me_(random32() | 1), bwe_(l.start, l.least, l.most) {}
Peer::~Peer() {
  for (const int t : {check_, beat_, pump_, dtlsTimer_}) loop_.cancel(t);
  for (const auto &r : relays_) r->close();
  for (const Sock &s : socks_) if (!s.relay) loop_.unwatch(s.fd), net::close(s.fd);
}

void Peer::later(std::function<void()> fn) {
  loop_.post([me = weak_from_this(), fn = std::move(fn)] {
    const auto p = me.lock();
    if (p && p->state_ != Closed) fn();
  });
}
void Peer::say(State s) {
  if (state_ == s || state_ == Closed) return;
  state_ = s;
  later([this, s] { if (onState && state_ == s) onState(s); });
}

int Peer::add(bool video, bool sends, std::vector<Codec> codecs) {
  Track t;
  t.video = video, t.sends = sends, t.want = std::move(codecs);
  t.ssrc = random32(), t.seq = uint16_t(random32() & 0x7fff), t.start = random32();
  tracks_.push_back(std::move(t));
  return int(tracks_.size()) - 1;
}
Codec Peer::codec(int track) const { return track >= 0 && size_t(track) < tracks_.size() ? tracks_[size_t(track)].codec : Codec::None; }

Description Peer::describe() const {
  Description d;
  d.ufrag = ufrag_, d.pwd = pwd_, d.fingerprint = identity().print;
  d.setup = controlling_ ? "actpass" : client_ ? "active" : "passive";
  d.media = lines_;
  return d;
}

std::string Peer::offer() {
  controlling_ = true;
  int pt = 96, mid = 0;
  for (Track &t : tracks_) {
    Media m;
    m.mid = t.mid = std::to_string(mid), t.index = mid++;
    m.video = t.video, m.sends = t.sends, m.receives = !t.sends, m.ssrc = t.ssrc;
    for (const Codec c : t.want) {
      const auto format = [&](const char *fmtp) { m.formats.push_back({pt++, c, fmtp, t.video, t.video, true}); };
      if (c == Codec::H265) format("level-id=180;profile-id=1;tier-flag=0;tx-mode=SRST");
      else if (c == Codec::Opus) format("minptime=10;stereo=1;sprop-stereo=1;useinbandfec=1");
      else for (const char *p : {"640034", "4d0034", "42e034"}) format((std::string("level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=") + p).c_str());
    }
    m.ext[kFeedbackExt] = 4;
    if (t.video && showAtOnce) m.ext[kDelayExt] = 5;
    lines_.push_back(std::move(m));
  }
  gather();
  return describe().text(id_, cname_);
}

// The offer's lines, each with the next track of its kind that isn't taken.
std::string Peer::answer(const std::string &text) {
  Description d;
  if (!d.parse(text)) return "";
  for (Media m : d.media) {
    const bool theySend = m.sends;
    Track *t = nullptr;
    for (Track &x : tracks_) if (!t && x.index < 0 && x.video == m.video && (x.sends ? m.receives : theySend)) t = &x;
    const Format *use = nullptr;
    if (t && !m.off) for (const Codec c : t->want) for (const Format &f : m.formats) if (!use && f.codec == c) use = &f;
    if (!use) {
      m.off = true;
      lines_.push_back(m);
      continue;
    }
    const Format f = *use;
    t->index = int(lines_.size()), t->mid = m.mid, t->codec = f.codec, t->pt = f.pt, t->nack = f.nack;
    if (m.ssrc && !t->sends) t->from = m.ssrc;
    m.formats = {f};
    std::map<std::string, int> ext;
    for (const char *e : {kFeedbackExt, kDelayExt}) if (m.ext.count(e) && (e == kFeedbackExt || (m.video && showAtOnce))) ext[e] = m.ext[e];
    m.ext = ext;
    if (ext.count(kFeedbackExt)) t->feedbackId = ext[kFeedbackExt];
    if (ext.count(kDelayExt)) t->delayId = ext[kDelayExt];
    m.sends = t->sends, m.receives = !t->sends, m.ssrc = t->ssrc;
    if (!t->sends) t->in = std::make_unique<Assembler>(t->codec);
    lines_.push_back(m);
  }
  if (std::all_of(lines_.begin(), lines_.end(), [](const Media &m) { return m.off; })) return "";
  client_ = d.setup != "active";
  if (!remote(d)) return "";
  gather();
  return describe().text(id_, cname_);
}

bool Peer::accept(const std::string &text) {
  Description d;
  if (!controlling_ || described_ || !d.parse(text) || d.media.size() > lines_.size()) return false;
  bool any = false;
  for (size_t k = 0; k < d.media.size(); k++) {
    const Media &m = d.media[k];
    Track &t = tracks_[k];
    if (m.off || m.formats.empty() || !(t.sends ? m.receives : m.sends)) continue;
    const Format &f = m.formats[0];
    if (std::none_of(lines_[k].formats.begin(), lines_[k].formats.end(), [&](const Format &x) { return x.pt == f.pt && x.codec == f.codec; })) continue;
    t.codec = f.codec, t.pt = f.pt, t.nack = f.nack, any = true;
    for (const auto &e : m.ext) if (lines_[k].ext.count(e.first)) (e.first == kFeedbackExt ? t.feedbackId : t.delayId) = e.second;
    if (!t.sends) t.from = m.ssrc, t.in = std::make_unique<Assembler>(t.codec);
  }
  client_ = d.setup == "passive";
  return any && remote(d);
}

bool Peer::remote(const Description &d) {
  theirUfrag_ = d.ufrag, theirPwd_ = d.pwd, theirPrint_ = d.fingerprint;
  described_ = true;
  for (size_t k = 0; k < tracks_.size(); k++) if (Assembler *const a = tracks_[k].in.get()) {
    a->onFrame = [this, k](Assembler::Frame &&f) {
      auto x = std::make_shared<Assembler::Frame>(std::move(f));
      later([this, k, x] { if (onFrame) onFrame(int(k), std::move(*x)); });
    };
    a->atOnce = soundAtOnce;
    a->onLost = [this, k] { wantKey(tracks_[k]); };
  }
  auto l = d.candidates;
  l.insert(l.end(), early_.begin(), early_.end());
  early_.clear();
  theirs_ = l;
  if (theirs_.size() > 64) theirs_.resize(64);
  for (const Candidate &c : l) for (size_t s = 0; s < socks_.size(); s++) pair(s, Address::parse(c.ip, c.port), c.priority);
  if (socks_.empty()) early_ = l; // answer(): the sockets come next
  began_ = micros();
  say(Connecting);
  if (!check_) checks();
  return true;
}

void Peer::candidate(const std::string &c) {
  Candidate x;
  if (!x.parse(c)) return;
  if (!described_) {
    if (early_.size() < 64) early_.push_back(x);
    return;
  }
  if (theirs_.size() < 64) theirs_.push_back(x);
  for (size_t s = 0; s < socks_.size(); s++) pair(s, Address::parse(x.ip, x.port), x.priority);
}

// ---- ICE ----

void Peer::gather() {
  if (gathered_) return;
  gathered_ = true;
  for (const Ice::Server &s : ice.relays) {
    const auto r = Relay::make(loop_, s);
    r->onReady = [me = weak_from_this(), w = std::weak_ptr<Relay>(r)](const Address &at) {
      const auto p = me.lock();
      if (p) if (const auto r = w.lock()) p->relayed(r, at);
    };
    if (r->start()) relays_.push_back(r);
  }
  if (ice.only) return;
  std::vector<std::pair<Address, uint32_t>> l;
  uint32_t pref = 65535;
  const auto here = addresses();
  for (int round = 0; round < 2 && (round == 0 || l.empty() || loopback); round++) // 127.0.0.1 only when there's nothing else
    for (const auto &[x, own] : here) {
      if (own != (round == 1) || (x.v6() && (uint8_t(x.ip[0]) == 0xfe || round))) continue; // fe80: this link only
      if (l.size() < 16) l.emplace_back(x, pref -= x.v6() ? 1000 : 1);
    }
  for (const auto &[a, pref] : l) {
    const int fd = net::socket(a.v6() ? AF_INET6 : AF_INET, SOCK_DGRAM);
    sockaddr_storage s;
    if (fd < 0) continue;
    if (a.v6()) net::set(fd, IPPROTO_IPV6, IPV6_V6ONLY);
    net::set(fd, SOL_SOCKET, SO_RCVBUF, 2 << 20), net::set(fd, SOL_SOCKET, SO_SNDBUF, 2 << 20);
    net::nonblock(fd);
    socklen_t n = a.to(s);
    if (bind(fd, reinterpret_cast<sockaddr *>(&s), n) != 0) {
      net::close(fd);
      continue;
    }
    n = sizeof s;
    getsockname(fd, reinterpret_cast<sockaddr *>(&s), &n);
    const uint32_t priority = 126u << 24 | pref << 8 | 255;
    const size_t k = socks_.size();
    socks_.push_back({fd, Address::of(s), priority, nullptr});
    loop_.watch(fd, false, [me = weak_from_this(), k](bool, bool) { if (const auto p = me.lock()) p->incoming(k); });
    told(k, "host", {});
  }
  for (const Candidate &c : early_) if (described_) for (size_t s = 0; s < socks_.size(); s++) pair(s, Address::parse(c.ip, c.port), c.priority);
  if (described_) early_.clear();
}

void Peer::told(size_t k, const char *type, const Address &base) {
  const Address &a = socks_[k].at;
  std::string c = "candidate:" + std::to_string(stun::crc32(a.ip + type[0])) + " 1 udp " + std::to_string(socks_[k].priority) + " " + a.text() + " " + std::to_string(a.port) + " typ " + type;
  if (!base.ip.empty()) c += " raddr " + base.text() + " rport " + std::to_string(base.port);
  c += " generation 0 ufrag " + ufrag_;
  for (size_t m = 0; m < lines_.size(); m++) if (!lines_[m].off) {
    later([this, c, mid = lines_[m].mid, m] { if (onCandidate) onCandidate(c, mid, int(m)); });
    break; // one line carries all
  }
}

// A relay has a place for us: one more way, the last to be taken.
void Peer::relayed(const std::shared_ptr<Relay> &r, const Address &at) {
  if (state_ == Closed) return;
  const size_t k = socks_.size();
  socks_.push_back({-1, at, uint32_t(65535 - k) << 8 | 255, r});
  r->onPacket = [me = weak_from_this(), k](const Address &from, View b) {
    const auto p = me.lock();
    if (p && p->state_ != Closed) p->packet(k, from, b);
  };
  told(k, "relay", Address{Bytes(4, 0), 9});
  if (described_) for (const Candidate &c : theirs_) pair(k, Address::parse(c.ip, c.port), c.priority);
}

size_t Peer::pair(size_t s, const Address &a, uint32_t priority) {
  if (a.ip.empty() || a.v6() != socks_[s].at.v6()) return kNone;
  for (size_t k = 0; k < pairs_.size(); k++) if (pairs_[k].sock == s && pairs_[k].remote == a) return k;
  if (pairs_.size() >= kPairs) return kNone;
  const uint64_t g = controlling_ ? socks_[s].priority : priority, d = controlling_ ? priority : socks_[s].priority;
  Pair p;
  p.sock = s, p.remote = a, p.priority = (std::min(g, d) << 32) + 2 * std::max(g, d) + (g > d);
  pairs_.push_back(p);
  return pairs_.size() - 1;
}

void Peer::ask(size_t k, bool use) {
  Pair &p = pairs_[k];
  stun::Message m;
  m.type = stun::Request, m.id = random(12), m.username = theirUfrag_ + ":" + ufrag_;
  m.priority = (110u << 24) | (socks_[p.sock].priority & 0xffffff);
  m.useCandidate = use && controlling_;
  (controlling_ ? m.controlling : m.controlled) = tie_;
  const int64_t now = micros();
  p.asked = now;
  while (asked_.size() > 512) asked_.erase(asked_.begin());
  asked_[m.id] = {k, now, m.useCandidate};
  const Bytes b = stun::build(m, theirPwd_);
  out(p.sock, p.remote, b);
}

// Every 20 ms the next pair is tried, until one works; then only that one is, once a second.
void Peer::checks() {
  const int64_t now = micros();
  check_ = 0;
  if (state_ == Closed || state_ == Failed || !described_) return;
  for (auto x = asked_.begin(); x != asked_.end();) x = now - x->second.at > 10 * 1000000 ? asked_.erase(x) : std::next(x);
  const bool good = chosen_ != kNone && now - heard_ < kLost;
  if (chosen_ == kNone ? now - began_ > kNever : now - heard_ > kFailed) return say(Failed);
  if (good && now - pairs_[chosen_].asked >= kConsent) ask(chosen_, controlling_);
  if (!good || now - began_ < 2000000) { // a better one may still show up in the first seconds
    if (state_ == Connected && !good) say(Disconnected);
    size_t next = kNone;
    for (size_t k = 0; k < pairs_.size(); k++) if (now - pairs_[k].asked >= kAgain && !(good && pairs_[k].priority <= pairs_[chosen_].priority) && (next == kNone || pairs_[k].asked < pairs_[next].asked || (pairs_[k].asked == pairs_[next].asked && pairs_[k].priority > pairs_[next].priority))) next = k;
    if (next != kNone) ask(next, false);
  }
  check_ = loop_.after(good && now - began_ > 2000000 ? 250 : 20, [me = weak_from_this()] { if (const auto p = me.lock()) p->checks(); });
}

void Peer::choose(size_t k) {
  heard_ = micros();
  if (chosen_ == k) {
    if (state_ == Disconnected) say(Connected);
    return;
  }
  chosen_ = k;
  if (!ssl_) startDtls();
  else if (!shook_) handshake();
  else say(Connected);
}

void Peer::onStun(size_t s, const Address &from, View b) {
  stun::Message m;
  const int type = uint8_t(b[0]) << 8 | uint8_t(b[1]);
  if (type == stun::Request) {
    if (!stun::parse(b, pwd_, m) || m.username.compare(0, ufrag_.size() + 1, ufrag_ + ":") != 0) return;
    stun::Message r;
    r.type = stun::Success, r.id = m.id, r.mapped = from;
    const auto &same = controlling_ ? m.controlling : m.controlled;
    if (same && described_) { // both think they lead: the larger number does
      if (controlling_ == (tie_ >= *same)) r.type = stun::Error, r.error = 487, r.mapped.reset();
      else controlling_ = !controlling_;
    }
    const Bytes o = stun::build(r, pwd_);
    out(s, from, o);
    if (r.error) return;
    const size_t k = pair(s, from, m.priority);
    if (k == kNone || !described_) return;
    if (k == chosen_) heard_ = micros();
    if (m.useCandidate && !controlling_) {
      pairs_[k].nominated = true;
      if (pairs_[k].answered && (chosen_ == kNone || chosen_ == k || pairs_[k].priority >= pairs_[chosen_].priority || micros() - heard_ > 1000000)) choose(k);
    }
    if (!pairs_[k].answered && micros() - pairs_[k].asked > 20000) ask(k, false);
    return;
  }
  if (!stun::parse(b, theirPwd_, m)) return;
  const auto x = asked_.find(m.id);
  if (x == asked_.end()) return;
  const Asked a = x->second;
  asked_.erase(x);
  if (m.type == stun::Error) {
    if (m.error == 487) controlling_ = !controlling_, pairs_[a.pair].asked = 0;
    return;
  }
  if (m.type != stun::Success || !(pairs_[a.pair].remote == from)) return;
  Pair &p = pairs_[a.pair];
  p.answered = micros(), p.rtt = int((p.answered - a.at) / 1000);
  if (a.pair == chosen_) stats_.rttMs = stats_.rttMs ? (stats_.rttMs * 3 + p.rtt + 2) / 4 : p.rtt, heard_ = p.answered;
  if (controlling_) {
    if (chosen_ == kNone || chosen_ == a.pair || p.priority > pairs_[chosen_].priority || p.answered - heard_ > kLost) {
      const bool fresh = chosen_ != a.pair;
      choose(a.pair);
      if (fresh) ask(a.pair, true);
    }
  } else if (p.nominated && (chosen_ == kNone || p.priority >= pairs_[chosen_].priority || p.answered - heard_ > kLost)) choose(a.pair);
}

void Peer::incoming(size_t s) {
  const auto keep = shared_from_this();
  char b[2048];
  for (int k = 0; k < 512 && state_ != Closed; k++) {
    sockaddr_storage a{};
    socklen_t n = sizeof a;
    const ssize_t got = net::recvfrom(socks_[s].fd, b, sizeof b, reinterpret_cast<sockaddr *>(&a), &n);
    if (got < 0) {
      if (const int e = net::error(); e == EINTR || e == ECONNREFUSED || e == ECONNRESET) continue; // an earlier one bounced
      return;
    }
    if (got < 2) continue;
    packet(s, Address::of(a), View(b, size_t(got)));
  }
}

void Peer::packet(size_t s, const Address &from, View v) {
  if (v.size() < 2) return;
  const uint8_t first = uint8_t(v[0]);
  if (stun::is(v)) return onStun(s, from, v);
  if (chosen_ == kNone || pairs_[chosen_].sock != s || !(pairs_[chosen_].remote == from)) { // it may already use another pair we know works
    if (std::none_of(pairs_.begin(), pairs_.end(), [&](const Pair &p) { return p.sock == s && p.answered && p.remote == from; })) return;
  }
  if (first >= 20 && first < 64) dtls(v);
  else if (first >= 128 && first < 192 && in_) {
    const int type = uint8_t(v[1]);
    if (type >= 192 && type < 224) onRtcp(Bytes(v));
    else onRtp(Bytes(v));
  }
}

void Peer::raw(View b) {
  if (chosen_ == kNone) return;
  const Pair &p = pairs_[chosen_];
  out(p.sock, p.remote, b);
}

void Peer::out(size_t k, const Address &to, View b) {
  if (socks_[k].relay) return socks_[k].relay->send(to, b);
  sockaddr_storage s;
  const socklen_t n = to.to(s);
  net::sendto(socks_[k].fd, b.data(), b.size(), reinterpret_cast<sockaddr *>(&s), n);
}

// ---- DTLS ----

// Each write is one datagram, each read takes one: what OpenSSL's memory BIO doesn't do.
BIO_METHOD *Peer::bio() {
  static BIO_METHOD *const m = [] {
    BIO_METHOD *const x = BIO_meth_new(BIO_get_new_index() | BIO_TYPE_SOURCE_SINK, "tdrtc");
    BIO_meth_set_create(x, [](BIO *b) { return BIO_set_init(b, 1), 1; });
    BIO_meth_set_write(x, [](BIO *b, const char *d, int n) { return static_cast<Peer *>(BIO_get_data(b))->raw({d, size_t(n)}), n; });
    BIO_meth_set_read(x, [](BIO *b, char *d, int n) {
      auto &q = static_cast<Peer *>(BIO_get_data(b))->dtlsIn_;
      BIO_clear_retry_flags(b);
      if (q.empty()) return BIO_set_retry_read(b), -1;
      const int k = std::min(n, int(q.front().size()));
      memcpy(d, q.front().data(), size_t(k));
      q.pop_front();
      return k;
    });
    BIO_meth_set_ctrl(x, [](BIO *, int cmd, long, void *) -> long { return cmd == BIO_CTRL_FLUSH || cmd == BIO_CTRL_DGRAM_SET_NEXT_TIMEOUT; });
    return x;
  }();
  return m;
}

void Peer::startDtls() {
  ctx_.reset(SSL_CTX_new(DTLS_method()));
  SSL_CTX *const c = ctx_.get();
  SSL_CTX_set_min_proto_version(c, DTLS1_2_VERSION);
  SSL_CTX_use_certificate(c, identity().cert.get()), SSL_CTX_use_PrivateKey(c, identity().key.get());
  SSL_CTX_set_verify(c, SSL_VERIFY_PEER | SSL_VERIFY_FAIL_IF_NO_PEER_CERT, [](int, X509_STORE_CTX *) { return 1; }); // self-signed: its fingerprint is checked below
  SSL_CTX_set_tlsext_use_srtp(c, "SRTP_AEAD_AES_128_GCM:SRTP_AES128_CM_SHA1_80");
  SSL_CTX_set_options(c, SSL_OP_NO_QUERY_MTU | SSL_OP_NO_TICKET | SSL_OP_NO_RENEGOTIATION);
  ssl_.reset(SSL_new(c));
  DTLS_set_link_mtu(ssl_.get(), 1200);
  BIO *const b = BIO_new(bio());
  BIO_set_data(b, this);
  SSL_set_bio(ssl_.get(), b, b);
  if (client_) SSL_set_connect_state(ssl_.get());
  else SSL_set_accept_state(ssl_.get());
  handshake();
}

void Peer::dtls(View b) {
  if (dtlsIn_.size() < 64) dtlsIn_.emplace_back(b);
  if (!ssl_) return; // theirs came before we had a route: used once it starts
  if (!shook_) return handshake();
  char x[256];
  ERR_clear_error();
  const int n = SSL_read(ssl_.get(), x, sizeof x);
  if (n <= 0 && SSL_get_error(ssl_.get(), n) == SSL_ERROR_ZERO_RETURN) say(Failed); // it hung up
  dtlsIn_.clear();
}

void Peer::handshake() {
  loop_.cancel(dtlsTimer_);
  dtlsTimer_ = 0;
  ERR_clear_error();
  const int r = SSL_do_handshake(ssl_.get());
  if (r != 1) {
    if (SSL_get_error(ssl_.get(), r) != SSL_ERROR_WANT_READ) return say(Failed);
    timeval t{};
    if (DTLSv1_get_timeout(ssl_.get(), &t)) dtlsTimer_ = loop_.after(int(t.tv_sec * 1000 + t.tv_usec / 1000) + 1, [me = weak_from_this()] {
      const auto p = me.lock();
      if (!p || p->state_ == Closed) return;
      p->dtlsTimer_ = 0;
      if (DTLSv1_handle_timeout(p->ssl_.get()) < 0) return p->say(Failed);
      p->handshake();
    });
    return;
  }
  const std::unique_ptr<X509, decltype(&X509_free)> cert(SSL_get1_peer_certificate(ssl_.get()), X509_free);
  const SRTP_PROTECTION_PROFILE *const p = SSL_get_selected_srtp_profile(ssl_.get());
  if (!cert || Identity::of(cert.get()) != theirPrint_ || !p) return say(Failed); // someone else than who was described
  const auto kind = p->id == SRTP_AEAD_AES_128_GCM ? Srtp::Gcm : Srtp::CmSha1;
  const size_t k = Srtp::keySize(), s = Srtp::saltSize(kind);
  Bytes m(2 * (k + s), 0);
  const char label[] = "EXTRACTOR-dtls_srtp";
  if (SSL_export_keying_material(ssl_.get(), reinterpret_cast<unsigned char *>(m.data()), m.size(), label, sizeof label - 1, nullptr, 0, 0) != 1) return say(Failed);
  auto a = std::make_unique<Srtp>(kind, m.substr(0, k), m.substr(2 * k, s)), b = std::make_unique<Srtp>(kind, m.substr(k, k), m.substr(2 * k + s, s));
  OPENSSL_cleanse(m.data(), m.size());
  shook_ = true;
  out_ = std::move(client_ ? a : b), in_ = std::move(client_ ? b : a);
  heard_ = pumped_ = micros();
  say(Connected);
  later([this] {
    if (onRate) onRate(told_ = bwe_.target());
    for (size_t t = 0; t < tracks_.size(); t++) if (tracks_[t].sends && tracks_[t].video && tracks_[t].codec != Codec::None && onKey) onKey(int(t));
  });
  beat();
}

void Peer::close() {
  if (state_ == Closed) return;
  if (out_) {
    RtcpOut o;
    o.receiver(me_, {});
    for (const Track &t : tracks_) if (t.sends && t.packets) o.bye(t.ssrc);
    rtcp(o.b);
  }
  if (ssl_ && shook_) SSL_shutdown(ssl_.get());
  state_ = Closed;
  for (int *t : {&check_, &beat_, &pump_, &dtlsTimer_}) loop_.cancel(*t), *t = 0;
  for (const auto &r : relays_) r->close();
  for (const Sock &s : socks_) if (!s.relay) loop_.unwatch(s.fd), net::close(s.fd);
  relays_.clear(), socks_.clear(), queue_.clear(), queued_ = 0;
  onCandidate = nullptr, onState = nullptr, onFrame = nullptr, onKey = nullptr, onRate = nullptr;
}

// ---- sending ----

bool Peer::send(int track, View frame, int64_t at) {
  if (state_ != Connected || !out_ || track < 0 || size_t(track) >= tracks_.size()) return false;
  Track &t = tracks_[size_t(track)];
  if (!t.sends || t.codec == Codec::None) return false;
  if (t.needsKey && !isKey(t.codec, frame)) return false;
  if (t.video && isKey(t.codec, frame)) { // nothing before it is needed any more: not sent again either
    t.sent.clear();
    for (auto x = queue_.begin(); x != queue_.end();) x = x->again && x->track == track ? (queued_ -= x->packet.size(), queue_.erase(x)) : std::next(x);
  }
  t.needsKey = false;
  const uint32_t time = t.start + uint32_t(uint64_t(at) * (t.video ? 9 : 48) / (t.video ? 100 : 1000));
  t.lastTime = time, t.lastMicros = micros();
  const auto bodies = packetize(t.codec, frame, kBody);
  for (size_t k = 0; k < bodies.size(); k++) {
    Bytes b, ext;
    if (t.feedbackId) put8(ext, unsigned(t.feedbackId << 4 | 1)), put16(ext, 0); // filled in as it leaves
    if (t.delayId && k == 0) put8(ext, unsigned(t.delayId << 4 | 2)), put24(ext, 0);
    while (ext.size() % 4) ext += '\0';
    put8(b, ext.empty() ? 0x80 : 0x90), put8(b, unsigned((k + 1 == bodies.size() && t.video ? 0x80 : 0) | t.pt));
    put16(b, t.seq++), put32(b, time), put32(b, t.ssrc);
    if (!ext.empty()) put16(b, 0xbede), put16(b, unsigned(ext.size() / 4)), b += ext;
    b += bodies[k];
    queued_ += b.size();
    if (t.video) queue_.push_back({std::move(b), track, false, k == 0});
    else queued_ -= b.size(), put({std::move(b), track, false, false}); // sound doesn't wait behind pictures
  }
  pump();
  if (waiting() > 500) drop();
  return !bodies.empty();
}

double Peer::pace() const { return std::max(2.5 * bwe_.target(), 4e6) / 8e6; }
int Peer::waiting() const { return int(double(queued_) / pace() / 1000); }

// The line became too slow for what's waiting: it would only be old when it came. The picture that has begun still goes whole.
void Peer::drop() {
  auto x = std::find_if(queue_.begin(), queue_.end(), [](const Queued &q) { return q.first; });
  std::vector<bool> hit(tracks_.size());
  std::deque<Queued> keep(std::make_move_iterator(queue_.begin()), std::make_move_iterator(x));
  for (; x != queue_.end(); ++x) {
    if (x->again) { keep.push_back(std::move(*x)); continue; }
    queued_ -= x->packet.size(), hit[size_t(x->track)] = true;
    tracks_[size_t(x->track)].seq--; // never sent: the numbers are used again
  }
  queue_ = std::move(keep);
  for (size_t k = 0; k < hit.size(); k++) if (hit[k]) tracks_[k].needsKey = true, later([this, k] { if (onKey) onKey(int(k)); });
}

// Out at two and a half times what the line is thought to take: a picture leaves soon without flooding a small queue.
void Peer::pump() {
  const int64_t now = micros();
  const double rate = pace();
  credit_ = std::min(credit_ + double(now - pumped_) * rate, std::max(rate * 4000, 12000.0));
  pumped_ = now;
  while (!queue_.empty() && credit_ > 0) {
    credit_ -= double(queue_.front().packet.size());
    Queued q = std::move(queue_.front());
    queue_.pop_front();
    queued_ -= q.packet.size();
    put(std::move(q));
  }
  if (!queue_.empty() && !pump_) pump_ = loop_.after(1, [me = weak_from_this()] {
    const auto p = me.lock();
    if (p) p->pump_ = 0, p->pump();
  });
}

void Peer::put(Queued &&q) {
  Track &t = tracks_[size_t(q.track)];
  Bytes &b = q.packet;
  const size_t size = b.size();
  if (!q.again) {
    const uint16_t seq = uint16_t(uint8_t(b[2]) << 8 | uint8_t(b[3]));
    if (t.feedbackId) {
      const uint16_t w = wide_++;
      set16(b, 17, w); // the first extension's value
      wideSent_[w] = {micros(), -1, int(size)};
      if (wideSent_.size() > 8192) wideSent_.erase(wideSent_.begin());
    }
    if (!out_->protect(b)) return;
    if (t.nack) {
      t.sent.erase(uint16_t(seq - kKept));
      t.sent[seq] = {b, micros()};
    }
    t.packets++, t.bytes += uint32_t(size);
    stats_.sentPackets++;
  } else stats_.resent++;
  stats_.sentBytes += size;
  raw(b);
}

void Peer::rtcp(Bytes b) {
  if (out_ && out_->protectRtcp(b)) raw(b);
}

void Peer::onFeedback(const Feedback &f) {
  std::vector<Ack> l;
  for (size_t k = 0; k < f.at.size(); k++) {
    const auto x = wideSent_.find(uint16_t(f.base + k));
    if (x == wideSent_.end()) continue;
    Ack a = x->second;
    a.arrived = f.at[k] < 0 ? -1 : f.at[k] * 250;
    if (a.arrived >= 0) wideSent_.erase(x); // one that didn't may still be told in the next
    l.push_back(a);
  }
  bwe_.feedback(l, micros(), stats_.rttMs);
  const int r = bwe_.target();
  if (std::abs(r - told_) * 20 > told_) told_ = r, later([this, r] { if (onRate) onRate(r); });
}

// ---- receiving ----

void Peer::onRtp(Bytes &&b) {
  const size_t size = b.size();
  if (!in_->unprotect(b)) return;
  Rtp p;
  if (!p.parse(b)) return;
  const int64_t now = micros();
  heard_ = now;
  stats_.gotPackets++, stats_.gotBytes += size;
  Track *t = nullptr;
  for (Track &x : tracks_) if (x.in && x.pt == p.pt && (!t || x.from == p.ssrc)) t = &x;
  if (!t) return;
  if (const auto x = p.ext.find(t->feedbackId); t->feedbackId && x != p.ext.end() && x->second.size() == 2) {
    const uint16_t w = In{x->second}.u16();
    wideFrom_ = p.ssrc;
    if (wideTop_ < 0) wideTop_ = wideNext_ = w + 65536;
    const int64_t n = wideTop_ + int16_t(uint16_t(w - uint16_t(wideTop_)));
    wideTop_ = std::max(wideTop_, n);
    wideGot_.emplace(n, now / 250);
    if (wideGot_.size() > 8192) wideGot_.erase(wideGot_.begin());
  }
  if (p.ssrc != t->from) { // it started again under another number
    t->from = p.ssrc, t->top = t->first = -1, t->got = t->expectedWas = t->gotWas = 0;
  }
  if (t->top < 0) t->top = t->first = p.seq + 65536;
  const int64_t n = t->top + int16_t(uint16_t(p.seq - uint16_t(t->top)));
  t->top = std::max(t->top, n), t->got++;
  const int64_t transit = now * (t->video ? 9 : 48) / (t->video ? 100 : 1000) - p.time;
  if (t->got > 1) t->jitter += (std::fabs(double(int32_t(uint32_t(transit - t->transit)))) - t->jitter) / 16;
  t->transit = transit;
  t->in->add(p, now / 1000);
}

void Peer::onRtcp(Bytes &&b) {
  if (!in_->unprotectRtcp(b)) return;
  heard_ = micros();
  const auto mine = [&](uint32_t ssrc) {
    for (size_t k = 0; k < tracks_.size(); k++) if (tracks_[k].sends && tracks_[k].ssrc == ssrc) return int(k);
    return -1;
  };
  RtcpIn in;
  in.sender = [&](uint32_t ssrc, uint64_t n, uint32_t) {
    for (Track &t : tracks_) if (t.in && t.from == ssrc) t.sr = uint32_t(n >> 16), t.srAt = heard_;
  };
  in.nack = [&](uint32_t ssrc, uint16_t seq) {
    const int k = mine(ssrc);
    if (k < 0 || waiting() > 40 /* the rest is asked for again, or a new start comes */) return;
    const auto x = tracks_[size_t(k)].sent.find(seq);
    if (x == tracks_[size_t(k)].sent.end() || heard_ - x->second.at < stats_.rttMs * 750) return; // on its way already
    x->second.at = heard_, queued_ += x->second.packet.size();
    queue_.push_front({x->second.packet, k, true, false});
  };
  in.key = [&](uint32_t ssrc) {
    const int k = mine(ssrc);
    if (k < 0 || heard_ - tracks_[size_t(k)].resentKey < 200000) return;
    tracks_[size_t(k)].resentKey = heard_;
    later([this, k] { if (onKey) onKey(k); });
  };
  in.feedback = [&](const Feedback &f) { onFeedback(f); };
  in.read(b);
  if (!queue_.empty()) pump();
}

void Peer::needKey(int track) {
  if (track >= 0 && size_t(track) < tracks_.size() && tracks_[size_t(track)].in) wantKey(tracks_[size_t(track)]);
}
void Peer::wantKey(Track &t) {
  const int64_t now = micros();
  if (!out_ || now - t.askedKey < 200000 || !t.from) return;
  t.askedKey = now;
  RtcpOut o;
  o.receiver(me_, {}), o.pli(me_, t.from);
  stats_.plis++;
  rtcp(o.b);
}

void Peer::beat() {
  beat_ = loop_.after(10, [me = weak_from_this()] {
    if (const auto p = me.lock()) p->beat();
  });
  if (!out_) return;
  const int64_t now = micros();
  for (Track &t : tracks_) if (t.in) {
    const auto l = t.nack ? t.in->missing(now / 1000, stats_.rttMs) : std::vector<uint16_t>();
    if (!l.empty()) {
      RtcpOut o;
      o.receiver(me_, {}), o.nack(me_, t.from, l);
      if (t.video) stats_.nacks += l.size();
      rtcp(o.b);
    }
    t.in->tick(now / 1000, stats_.rttMs);
    if (t.video && t.in->waitsForKey() && now - t.askedKey > 1000000) wantKey(t);
  }
  if (!wideGot_.empty() && now - feedbackAt_ >= 50000) {
    feedbackAt_ = now;
    while (!wideGot_.empty()) { // a gap in time or a long one takes more than one
      const int64_t from = std::min(wideNext_, wideGot_.begin()->first);
      Feedback f;
      f.ssrc = wideFrom_, f.count = feedbacks_++, f.base = uint16_t(from);
      int64_t n = from, last = -1;
      for (; n <= wideTop_ && f.at.size() < 1000; n++) {
        const auto x = wideGot_.find(n);
        const int64_t t = x == wideGot_.end() ? -1 : x->second;
        if (t >= 0 && last >= 0 && std::llabs(t - last) > 32000) break;
        if (t >= 0) last = t;
        f.at.push_back(t);
      }
      wideGot_.erase(wideGot_.begin(), wideGot_.lower_bound(n));
      wideNext_ = std::max(wideNext_, n);
      if (last < 0) break;
      RtcpOut o;
      o.receiver(me_, {}), o.feedback(me_, f);
      rtcp(o.b);
    }
  }
  if (now - reportAt_ >= 1000000) reportAt_ = now, reports(now);
}

void Peer::reports(int64_t now) {
  std::vector<Report> l;
  for (Track &t : tracks_) if (t.in && t.top >= 0) {
    t.expected = t.top - t.first + 1;
    const int64_t due = t.expected - t.expectedWas, came = t.got - t.gotWas;
    Report r;
    r.ssrc = t.from, r.top = uint32_t(t.top - 65536), r.jitter = uint32_t(t.jitter), r.total = t.expected - t.got;
    r.lost = due > 0 && came < due ? int((due - came) * 256 / due) : 0;
    r.lost = std::min(r.lost, 255);
    if (t.sr) r.lsr = t.sr, r.dlsr = uint32_t((now - t.srAt) * 65536 / 1000000);
    t.expectedWas = t.expected, t.gotWas = t.got;
    l.push_back(r);
  }
  RtcpOut o;
  bool any = false;
  for (const Track &t : tracks_) if (t.sends && t.packets) {
    o.sender(t.ssrc, ntp(), t.lastTime + uint32_t((now - t.lastMicros) * (t.video ? 9 : 48) / (t.video ? 100 : 1000)), t.packets, t.bytes, any ? std::vector<Report>() : l);
    if (!any) o.name(t.ssrc, cname_);
    any = true;
  }
  if (!any) o.receiver(me_, l), o.name(me_, cname_);
  rtcp(o.b);
}

Peer::Stats Peer::stats() const {
  Stats s = stats_;
  s.target = bwe_.target(), s.received = bwe_.received(), s.loss = bwe_.averageLoss();
  for (const Track &t : tracks_) if (t.video && t.in) s.lost += std::max<int64_t>(0, t.expected - t.got);
  if (chosen_ != kNone && pairs_[chosen_].sock < socks_.size()) {
    const Address &a = socks_[pairs_[chosen_].sock].at, &b = pairs_[chosen_].remote;
    s.route = a.text() + ":" + std::to_string(a.port) + " " + b.text() + ":" + std::to_string(b.port);
  }
  return s;
}

} // namespace td::rtc
