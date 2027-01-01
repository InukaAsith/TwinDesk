// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "adb.h"
#include "js.h"
#include "netif.h"
#include <algorithm>
#include <cstdlib>
#include <openssl/rand.h>
#include <regex>
#include <thread>

namespace td {

namespace adb {
namespace {

bool space(char c) { return c == ' ' || (c >= '\t' && c <= '\r'); }
std::string trim(std::string_view s) {
  while (!s.empty() && space(s.front())) s.remove_prefix(1);
  while (!s.empty() && space(s.back())) s.remove_suffix(1);
  return std::string(s);
}
std::vector<std::string_view> lines(std::string_view s) {
  std::vector<std::string_view> l;
  for (size_t e; (e = s.find('\n')) != std::string_view::npos; s.remove_prefix(e + 1)) l.push_back(s.substr(0, e));
  l.push_back(s);
  return l;
}
bool has(const std::string &s, const char *what) { // /what/i
  std::string t = s;
  for (char &c : t) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return t.find(what) != std::string::npos;
}

// path.join, for paths that go no folder up.
std::string join(Sys sys, std::string dir, std::initializer_list<const char *> more) {
  const char by = sys == Windows ? '\\' : '/';
  for (const char *m : more) dir += by, dir += m;
  std::string o;
  for (char c : dir) {
    if (sys == Windows && c == '/') c = by;
    if (c == by && !o.empty() && o.back() == by && !(sys == Windows && o.size() == 1)) continue;
    o += c;
  }
  return o;
}
// Its folder is Android's platform-tools.
bool sdk(Sys sys, const std::string &p) {
  const char *by = sys == Windows ? "\\/" : "/";
  const size_t e = p.find_last_of(by);
  if (e == std::string::npos || !e) return false;
  std::string d = p.substr(0, e);
  d = d.substr(d.find_last_of(by) + 1);
  if (sys == Windows) for (char &c : d) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return d == "platform-tools";
}
// One before 37 can't pair with newer phones, and doesn't say why.
bool fresh(const std::string &said) {
  for (size_t at = 0; (at = said.find("Version ", at)) != std::string::npos; at += 8) {
    const char *s = said.c_str() + at + 8;
    char *e;
    double v[3];
    int k = 0;
    for (; k < 3 && *s >= '0' && *s <= '9'; k++, s = e + 1) {
      const char *q = s;
      while (*q >= '0' && *q <= '9') q++;
      v[k] = std::strtod(std::string(s, q).c_str(), nullptr), e = const_cast<char *>(q);
      if (k < 2 && *e != '.') { k = -1; break; }
    }
    if (k == 3) return v[0] >= 37;
  }
  return false;
}

} // namespace

std::vector<Device> devices(std::string_view text) {
  std::vector<Device> l;
  for (const auto line : lines(text)) {
    const size_t tab = line.find('\t');
    if (tab == std::string_view::npos) continue;
    std::string serial = trim(line.substr(0, tab)), state = trim(line.substr(tab + 1, line.find('\t', tab + 1) - tab - 1));
    if (serial.empty()) continue;
    l.push_back({std::move(serial), state.substr(0, size_t(std::find_if(state.begin(), state.end(), space) - state.begin()))});
  }
  return l;
}

std::vector<Service> listed(const std::string &text, Sys sys) {
  std::vector<Service> l;
  for (const auto raw : lines(text)) {
    const std::string s = trim(raw);
    for (size_t name = 1; name < s.size(); name++) {
      if (!space(s[name])) continue;
      size_t at = name;
      while (at < s.size() && space(s[at])) at++;
      const auto take = [&](const char *w) { return s.compare(at, strlen(w), w) == 0 && (at += strlen(w), true); };
      const auto run = [&](const char *of) {
        const size_t from = at;
        at = std::min(s.find_first_not_of(of, at), s.size());
        return s.substr(from, at - from);
      };
      Service x;
      if (take("_adb-tls-") && ((x.pairing = take("pairing")) || take("connect")) && take("._tcp")) {
        take(".");
        const size_t from = at;
        while (at < s.size() && space(s[at])) at++;
        x.name = s.substr(0, name);
        if (at > from && !(x.address = run("0123456789.")).empty() && take(":")) {
          const std::string port = run("0123456789");
          if (!port.empty() && port.size() < 9 && (x.port = std::atoi(port.c_str())) < 65536) l.push_back(x);
          break;
        }
      }
      if (sys != Windows) break; // a name with a space in it only counts there
    }
  }
  return l;
}

std::string find(const Places &p) {
  const Sys sys = p.sys;
  const char *const exe = sys == Windows ? "adb.exe" : "adb";
  const auto env = [&](const char *n) { return p.env ? p.env(n) : std::string(); };
  const auto tools = [&](const std::string &dir) { return dir.empty() ? "" : join(sys, dir, {"platform-tools", exe}); };
  std::vector<std::string> onPath;
  const std::string path = env("PATH");
  for (size_t at = 0; at <= path.size();) {
    const size_t e = std::min(path.find(sys == Windows ? ';' : ':', at), path.size());
    if (e > at) onPath.push_back(join(sys, path.substr(at, e - at), {exe}));
    at = e + 1;
  }
  std::vector<std::string> l;
  const auto from = [&](bool tool) { for (const auto &x : onPath) if (sdk(sys, x) == tool) l.push_back(x); };
  const auto first = [&]() -> std::string {
    for (const auto &x : l) if (!x.empty() && p.there(x)) return x;
    return "";
  };
  const std::string own = join(sys, p.app, {"vendor", "adb", exe});
  if (sys == Windows) {
    if (const std::string set = env("ADB"); !set.empty() && p.there(set)) return set;
    const std::string local = env("LOCALAPPDATA");
    l = {tools(env("ANDROID_HOME")), tools(env("ANDROID_SDK_ROOT")), local.empty() ? "" : join(sys, local, {"Android", "Sdk", "platform-tools", exe})};
    from(true);
    l.erase(std::remove_if(l.begin(), l.end(), [&](const std::string &x) { return x.empty() || !p.there(x); }), l.end());
    for (const auto &x : l) if (p.version && fresh(p.version(x))) return x;
    if (p.there(own)) return own;
    if (!l.empty()) return l[0];
    from(false);
    return first();
  }
  l = {env("ADB"), tools(env("ANDROID_HOME")), tools(env("ANDROID_SDK_ROOT"))};
  if (sys == Mac) {
    l.insert(l.end(), {join(sys, p.home, {"Library", "Android", "sdk", "platform-tools", exe}), "/opt/homebrew/bin/adb", "/usr/local/bin/adb", p.resources.empty() ? "" : join(sys, p.resources, {"adb", exe}), own});
    return first();
  }
  l.push_back(join(sys, p.home, {"Android", "Sdk", "platform-tools", exe}));
  from(true), l.push_back(own), from(false);
  l.insert(l.end(), {"/usr/bin/adb", "/usr/lib/android-sdk/platform-tools/adb"});
  return first();
}

std::string server(const Places &p, const std::function<bool(const std::string &)> &exists) {
  std::vector<std::string> l;
  if (p.sys == Mac && !p.resources.empty()) l.push_back(join(p.sys, p.resources, {"scrcpy-server"}));
  l.push_back(join(p.sys, p.app, {"vendor", "scrcpy-server"}));
  if (p.sys != Mac) { // a run from the source: the Mac's, beside our folder
    const size_t e = p.app.find_last_of(p.sys == Windows ? "\\/" : "/");
    if (e != std::string::npos) l.push_back(join(p.sys, p.app.substr(0, e), {"mac", "vendor", "scrcpy-server"}));
  }
  for (const auto &x : l) if (exists(x)) return x;
  return "";
}

} // namespace adb

using namespace adb;

// ---- the server's feed ----

namespace {
int adbPort() {
  const char *s = std::getenv("ANDROID_ADB_SERVER_PORT");
  const int n = s ? std::atoi(s) : 0;
  return n > 0 && n < 65536 ? n : 5037;
}
constexpr const char *kTrack = "0012host:track-devices";
} // namespace

AdbTrack::AdbTrack(Loop &loop, int port) : loop_(loop), port_(port ? port : adbPort()) {}

void AdbTrack::ensure() {
  if (fd_ >= 0 || (tried_ && loop_.now() - tried_ < 5000)) return;
  tried_ = loop_.now();
  up_ = okay_ = false, got_.clear();
  fd_ = net::socket(AF_INET, SOCK_STREAM);
  if (fd_ < 0) return;
  net::nonblock(fd_), net::set(fd_, IPPROTO_TCP, TCP_NODELAY);
#ifdef SO_NOSIGPIPE
  net::set(fd_, SOL_SOCKET, SO_NOSIGPIPE);
#endif
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port_)), a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  if (net::connect(fd_, reinterpret_cast<sockaddr *>(&a), sizeof a) != 0 && !net::pending(net::error())) return net::close(fd_), void(fd_ = -1);
  loop_.watch(fd_, true, [this](bool r, bool w) { ready(r, w); });
}

void AdbTrack::ready(bool r, bool) {
  if (!up_) {
    if (net::failed(fd_)) return gone();
    up_ = true;
    if (net::send(fd_, kTrack, strlen(kTrack)) != ssize_t(strlen(kTrack))) return gone();
    return loop_.want(fd_, true, false);
  }
  if (!r) return;
  char b[16384];
  const ssize_t n = net::recv(fd_, b, sizeof b);
  if (n < 0 && net::again(net::error())) return;
  if (n <= 0) return gone();
  got_.append(b, size_t(n));
  took();
}

void AdbTrack::took() {
  if (!okay_) {
    if (got_.size() < 4) return;
    if (got_.compare(0, 4, "OKAY") != 0) return gone();
    okay_ = true, got_.erase(0, 4);
  }
  const int fd = fd_;
  while (got_.size() >= 4) {
    size_t n = 0;
    for (int k = 0; k < 4; k++) {
      const char c = got_[size_t(k)];
      const int v = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
      if (v < 0) return gone();
      n = n * 16 + size_t(v);
    }
    if (got_.size() < 4 + n) return;
    auto l = adb::devices(js::utf8(std::string_view(got_).substr(4, n)));
    got_.erase(0, 4 + n);
    if (list_ && *list_ == l) continue;
    list_ = std::move(l);
    if (onChange) onChange();
    if (fd_ != fd) return; // stopped in it
  }
}

void AdbTrack::gone() {
  loop_.unwatch(fd_), net::close(fd_), fd_ = -1;
  if (!list_) return;
  list_.reset();
  if (onChange) onChange();
}

void AdbTrack::stop() {
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
  fd_ = -1;
  list_.reset();
}

// ---- mDNS ----

namespace {
const char *const kServices[] = {"_adb-tls-connect._tcp.local", "_adb-tls-pairing._tcp.local"};
using Packet = std::string_view;
unsigned byte(Packet b, size_t at) { return at < b.size() ? uint8_t(b[at]) : 0; }
unsigned u16(Packet b, size_t at) { return byte(b, at) << 8 | byte(b, at + 1); }

// A (possibly compressed) name; at: after it.
std::string readName(Packet b, size_t &at) {
  std::string name;
  size_t off = at, next = 0;
  bool jumped = false, first = true;
  for (int guard = 0; guard < 64 && off < b.size(); guard++) {
    const unsigned len = byte(b, off);
    if (!len) { off++; break; }
    if (len & 0xc0) {
      if ((len & 0xc0) != 0xc0) break; // a label is at most 63 bytes; the other two forms aren't used
      if (!jumped) next = off + 2, jumped = true;
      off = (len & 0x3f) << 8 | byte(b, off + 1);
      continue;
    }
    if (!std::exchange(first, false)) name += '.';
    name += js::utf8(b.substr(off + 1 < b.size() ? off + 1 : b.size(), len));
    off += 1 + len;
  }
  at = jumped ? next : off;
  return name;
}

struct Told {
  std::string key;
  Service service;
};
std::vector<Told> services(Packet b, const std::string &from) {
  std::vector<Told> found;
  if (b.size() < 12) return found;
  struct Srv { std::string name, host; int port; double ttl; };
  std::vector<Srv> srv;
  std::vector<std::pair<std::string, std::string>> ptr, addr;
  const unsigned asked = u16(b, 4), total = u16(b, 6) + u16(b, 8) + u16(b, 10);
  size_t off = 12;
  for (unsigned k = 0; k < asked && off < b.size(); k++) readName(b, off), off += 4;
  for (unsigned k = 0; k < total && off + 10 <= b.size(); k++) {
    size_t at = off;
    const std::string name = readName(b, at);
    if (at + 10 > b.size()) break;
    const unsigned type = u16(b, at), len = u16(b, at + 8);
    const double ttl = double(uint64_t(u16(b, at + 4)) << 16 | u16(b, at + 6));
    at += 10;
    if (at + len > b.size()) break; // cut short: nothing after it can be read either
    if (type == 12 && len >= 1) {
      size_t x = at;
      ptr.emplace_back(name, readName(b, x));
    } else if (type == 33 && len >= 7) {
      size_t x = at + 6;
      Srv s{name, readName(b, x), int(u16(b, at + 4)), ttl};
      const auto was = std::find_if(srv.begin(), srv.end(), [&](const Srv &o) { return o.name == name; });
      if (was != srv.end()) *was = s;
      else srv.push_back(s);
    } else if (type == 1 && len == 4) {
      addr.emplace_back(name, std::to_string(byte(b, at)) + "." + std::to_string(byte(b, at + 1)) + "." + std::to_string(byte(b, at + 2)) + "." + std::to_string(byte(b, at + 3)));
    }
    off = at + len;
  }
  for (const Srv &s : srv) {
    const auto p = std::find_if(ptr.begin(), ptr.end(), [&](const auto &x) { return x.second == s.name; });
    const size_t dot = s.name.find('.');
    std::string service = p != ptr.end() ? p->first : "";
    if (service.empty() && dot != std::string::npos) service = s.name.substr(dot + 1);
    const bool pairing = service == kServices[1];
    if ((!pairing && service != kServices[0]) || (!s.port && s.ttl != 0)) continue;
    std::string address;
    for (const auto &x : addr) if (x.first == s.host && (address.empty() || x.second == from)) address = x.second;
    found.push_back({(pairing ? "pairing " : "connect ") + s.name, {s.name.substr(0, dot), pairing, address.empty() ? from : address, s.port, s.ttl}});
  }
  return found;
}
} // namespace

std::string AdbMdns::packet() {
  std::string p(12, 0);
  p[5] = 2;
  for (const char *s : kServices) {
    for (std::string_view n = s; !n.empty();) {
      const size_t e = std::min(n.find('.'), n.size());
      p += char(e), p += n.substr(0, e);
      n.remove_prefix(std::min(e + 1, n.size()));
    }
    p += std::string("\0\0\x0c\0\x01", 5); // PTR, IN
  }
  return p;
}

AdbMdns::~AdbMdns() {
  for (const int t : timers_) loop_.cancel(t);
  while (!socks_.empty()) close(*socks_.begin());
}
void AdbMdns::close(int fd) {
  loop_.unwatch(fd), net::close(fd);
  socks_.erase(fd);
}

int AdbMdns::open(uint32_t ip, int port) {
  const int fd = net::socket(AF_INET, SOCK_DGRAM);
  if (fd < 0) return -1;
  net::nonblock(fd);
#if defined(__APPLE__)
  net::set(fd, SOL_SOCKET, SO_REUSEPORT); // the system's own mDNS has the port too
#else
  net::set(fd, SOL_SOCKET, SO_REUSEADDR);
#endif
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port)), a.sin_addr.s_addr = htonl(ip);
  if (::bind(fd, reinterpret_cast<sockaddr *>(&a), sizeof a) != 0) return net::close(fd), -1;
  socks_.insert(fd);
  loop_.watch(fd, false, [this, fd](bool, bool) {
    char b[65536];
    for (int k = 0; k < 32; k++) {
      sockaddr_in a{};
      socklen_t len = sizeof a;
      const ssize_t n = net::recvfrom(fd, b, sizeof b, reinterpret_cast<sockaddr *>(&a), &len);
      if (n < 0) return;
      const uint32_t ip = ntohl(a.sin_addr.s_addr);
      message({b, size_t(n)}, std::to_string(ip >> 24) + "." + std::to_string(ip >> 16 & 255) + "." + std::to_string(ip >> 8 & 255) + "." + std::to_string(ip & 255));
    }
  });
  return fd;
}

void AdbMdns::start() {
  if (std::exchange(started_, true)) return;
  net::addresses([this](const net::Address &a) { ifaces_.push_back(a.ip); });
  const int fd = open(INADDR_ANY, 5353);
  if (fd >= 0) for (const uint32_t ip : ifaces_) {
    ip_mreq m{};
    m.imr_multiaddr.s_addr = htonl(0xe00000fb), m.imr_interface.s_addr = htonl(ip);
    ::setsockopt(fd, IPPROTO_IP, IP_ADD_MEMBERSHIP, reinterpret_cast<const char *>(&m), sizeof m);
  }
}

void AdbMdns::message(std::string_view b, const std::string &from) {
  if (b.find("_adb-tls") == std::string_view::npos) return;
  for (auto &t : services(b, from)) {
    const auto was = std::find_if(seen_.begin(), seen_.end(), [&](const Seen &s) { return s.key == t.key; });
    if (t.service.ttl == 0) {
      if (was != seen_.end()) seen_.erase(was);
      continue;
    }
    const int64_t until = loop_.now() + int64_t(std::min(t.service.ttl, 600.0)) * 1000;
    if (was != seen_.end()) was->service = std::move(t.service), was->until = until;
    else if (seen_.size() < kMost) seen_.push_back({std::move(t.key), std::move(t.service), until});
  }
}

std::vector<Service> AdbMdns::known() {
  const int64_t now = loop_.now();
  seen_.erase(std::remove_if(seen_.begin(), seen_.end(), [&](const Seen &s) { return s.until < now; }), seen_.end());
  std::vector<Service> l;
  for (const Seen &s : seen_) l.push_back(s.service);
  return l;
}

// Asks on each network, waits a little, and says what's known.
void AdbMdns::query(std::function<void(const std::vector<Service> &)> done, int ms) {
  start();
  std::vector<int> extra;
  const std::string ask = packet();
  for (const uint32_t ip : ifaces_.empty() ? std::vector<uint32_t>{INADDR_ANY} : ifaces_) {
    const int fd = open(ip, 0);
    if (fd < 0) continue;
    extra.push_back(fd);
    if (ip != INADDR_ANY) {
      in_addr a{};
      a.s_addr = htonl(ip);
      ::setsockopt(fd, IPPROTO_IP, IP_MULTICAST_IF, reinterpret_cast<const char *>(&a), sizeof a);
    }
    sockaddr_in to{};
    to.sin_family = AF_INET, to.sin_port = htons(5353), to.sin_addr.s_addr = htonl(0xe00000fb);
    net::sendto(fd, ask.data(), ask.size(), reinterpret_cast<sockaddr *>(&to), sizeof to);
  }
  const auto id = std::make_shared<int>(0);
  *id = loop_.after(ms, [this, id, extra, done] {
    timers_.erase(*id);
    for (const int fd : extra) close(fd);
    done(known());
  });
  timers_.insert(*id);
}

// ---- adb ----

Adb::Adb(Loop &loop, Options o) : loop_(loop), o_(std::move(o)), track_(loop, o_.port), mdns_(loop) {
  way_->loop = &loop_;
  server_ = adb::server(o_.where, o_.exists);
  look();
}
Adb::~Adb() {
  *alive_ = false;
  std::lock_guard<std::mutex> l(way_->lock);
  way_->loop = nullptr;
}

// On a thread: Windows' asks programs for their version. What's asked for meanwhile waits.
void Adb::look() {
  if (std::exchange(looking_, true)) return;
  looked_ = loop_.now();
  const auto fin = [this, alive = alive_](const std::string &bin) {
    if (!*alive) return;
    looking_ = false, bin_ = bin;
    if (o_.found) o_.found();
    if (!*alive) return;
    for (const auto &fn : std::exchange(waiting_, {})) {
      fn();
      if (!*alive) return;
    }
  };
  if (o_.where.sys != Windows) return loop_.post([this, fin, alive = alive_] { if (*alive) fin(adb::find(o_.where)); });
  std::thread([way = way_, fin, where = o_.where] {
    const std::string bin = adb::find(where);
    std::lock_guard<std::mutex> l(way->lock);
    if (way->loop) way->loop->post([fin, bin] { fin(bin); });
  }).detach();
}

bool Adb::available() {
  if (o_.where.sys == Linux && bin_.empty() && !looking_ && std::abs(loop_.now() - looked_) > 1000) look(); // installed since
  return !bin_.empty() && !server_.empty();
}

void Adb::program(Args command, Program::Options o, Done done) {
  const int id = ++next_;
  running_[id] = std::make_unique<Program>(loop_, command, std::move(o), [this, id, done = std::move(done)](const Result &r) {
    const auto its = std::move(running_[id]);
    running_.erase(id);
    if (done) done(r);
  });
}

void Adb::run(Args args, Done done, int ms, std::optional<std::string> input) {
  if (looking_) return waiting_.push_back([this, args = std::move(args), done = std::move(done), ms, input = std::move(input)] { run(args, done, ms, input); });
  if (bin_.empty()) return loop_.post([alive = alive_, done = std::move(done)] { if (*alive && done) done({-1, "", "adb is missing"}); });
  if (!watch_) return go(std::move(args), std::move(done), ms, std::move(input));
  const Args with = args;
  watch_(with, std::move(done), [this, args = std::move(args), ms, input = std::move(input)](Done d) { go(args, std::move(d), ms, input); });
}

void Adb::go(Args args, Done done, int ms, std::optional<std::string> input) {
  args.insert(args.begin(), bin_);
  Program::Options o;
  o.ms = ms, o.input = std::move(input);
  program(std::move(args), std::move(o), std::move(done));
}

std::unique_ptr<Program> Adb::spawn(Args args, Program::Options o, Done done) {
  args.insert(args.begin(), bin_);
  return std::make_unique<Program>(loop_, args, std::move(o), std::move(done));
}

void Adb::devices(std::function<void(std::vector<Device>)> done) {
  if (track_.list()) return loop_.post([alive = alive_, done = std::move(done), l = *track_.list()] { if (*alive) done(l); });
  run({"devices"}, [this, done = std::move(done)](const Result &r) {
    track_.ensure();
    const size_t e = r.out.find('\n'); // after "List of devices attached"
    done(e == std::string::npos ? std::vector<Device>() : adb::devices(std::string_view(r.out).substr(e + 1)));
  });
}

void Adb::mdns(std::function<void(std::vector<Service>)> done) {
  struct All {
    std::vector<Service> said, ours, cached;
    int left = 3;
  };
  const auto all = std::make_shared<All>();
  const auto fin = [all, done = std::move(done)] {
    if (--all->left) return;
    auto out = std::move(all->said);
    for (const auto *l : {&all->ours, &all->cached}) for (const Service &s : *l)
      if (std::none_of(out.begin(), out.end(), [&](const Service &o) { return o.pairing == s.pairing && o.address == s.address && o.port == s.port; })) out.push_back(s);
    done(std::move(out));
  };
  run({"mdns", "services"}, [this, all, fin](const Result &r) { all->said = listed(r.out, o_.where.sys), fin(); }, 5000);
  mdns_.query([all, fin](const std::vector<Service> &l) { all->ours = l, fin(); });
  if (o_.where.sys == Mac) bonjour([all, fin](std::vector<Service> l) { all->cached = std::move(l), fin(); });
  else all->left--;
}

// macOS's Local Network privacy judges the adb server by whoever started it: one started before TwinDesk may be refused the
// network. The first time that happens we start our own and try again.
void Adb::lan(Args args, int ms, Done done) {
  run(args, [this, args, ms, done](const Result &r) {
    if (o_.where.sys != Mac || !has(r.out + r.err, "no route to host") || std::exchange(restarted_, true)) return done(r);
    if (o_.log) o_.log("[adb] no route to host: restarting the adb server from TwinDesk");
    run({"kill-server"}, [this, args, ms, done](const Result &) {
      run({"start-server"}, [this, args, ms, done](const Result &) { run(args, done, ms); }, 10000);
    }, 5000);
  }, ms);
}

void Adb::pair(const std::string &address, int port, const std::string &code, Answer done) {
  lan({"pair", address + ":" + std::to_string(port), code}, 20000, [done](const Result &r) {
    const std::string text = r.out + r.err;
    done(has(text, "successfully paired"), trim(text));
  });
}
void Adb::connect(const std::string &address, int port, Answer done) {
  lan({"connect", address + ":" + std::to_string(port)}, 10000, [done](const Result &r) {
    const std::string text = r.out + r.err;
    done((has(text, "connected to") || has(text, "already connected")) && !has(text, "failed") && !has(text, "unable") && !has(text, "cannot"), trim(text));
  });
}
void Adb::forward(const std::string &serial, const std::string &name, std::function<void(const std::string &, int)> done) {
  run({"-s", serial, "forward", "tcp:0", "localabstract:" + name}, [done](const Result &r) {
    const std::string out = trim(r.out);
    const int port = !out.empty() && out.size() < 6 && out.find_first_not_of("0123456789") == std::string::npos ? std::atoi(out.c_str()) : 0;
    if (port > 0 && port < 65536) return done("", port);
    const std::string err = trim(r.err);
    done("adb forward failed: " + (err.empty() ? out : err), 0);
  });
}

void Adb::killServer() {
  if (o_.where.sys != Mac && !bin_.empty() && !o_.where.app.empty() && bin_.compare(0, o_.where.app.size(), o_.where.app) == 0) Program::alone({bin_, "kill-server"});
}

// The Mac's Bonjour cache (dns-sd), which keeps what phones announced before we asked: the names of each service, each name's host
// and port, the host's address.
void Adb::bonjour(std::function<void(std::vector<Service>)> done) {
  struct All {
    std::vector<std::vector<Service>> found; // in the order of the names
    int left = 2;
  };
  const auto ask = [this](Args args, const char *pattern, std::function<void(const std::vector<std::vector<std::string>> &)> fn) {
    args.insert(args.begin(), "/usr/bin/dns-sd");
    Program::Options o;
    o.ms = 700, o.most = 256 * 1024;
    program(std::move(args), std::move(o), [re = std::regex(pattern), fn = std::move(fn)](const Result &r) {
      std::vector<std::vector<std::string>> l;
      auto rows = lines(r.out);
      rows.pop_back(); // not a whole line
      for (const auto row : rows) {
        std::cmatch m;
        if (row.size() > 2000 || !std::regex_search(row.data(), row.data() + row.size(), m, re)) continue;
        l.emplace_back();
        for (size_t k = 1; k < m.size(); k++) l.back().push_back(m[k].str());
      }
      fn(l);
    });
  };
  const auto all = std::make_shared<All>();
  all->found.resize(16);
  const auto fin = [all, done = std::move(done)] {
    if (--all->left) return;
    std::vector<Service> l;
    for (const auto &f : all->found) l.insert(l.end(), f.begin(), f.end());
    done(std::move(l));
  };
  for (const bool pairing : {false, true}) {
    const std::string svc = pairing ? "_adb-tls-pairing._tcp" : "_adb-tls-connect._tcp";
    ask({"-B", svc, "local."}, "\\sAdd\\s.*_adb-tls-\\w+\\._tcp\\.\\s+(.+)$", [all, fin, ask, svc, pairing](const std::vector<std::vector<std::string>> &l) {
      std::vector<std::string> names;
      for (const auto &m : l) if (const std::string n = trim(m[0]); names.size() < 8 && std::find(names.begin(), names.end(), n) == names.end()) names.push_back(n);
      all->left += int(names.size());
      for (size_t k = 0; k < names.size(); k++) {
        ask({"-L", names[k], svc, "local."}, "can be reached at (\\S+?)\\.?:(\\d+)", [all, fin, ask, pairing, name = names[k], at = k + (pairing ? 8 : 0)](const std::vector<std::vector<std::string>> &l) {
          if (l.empty() || l[0][1].size() > 5) return fin();
          ask({"-G", "v4", l[0][0]}, "\\sAdd\\s.*\\s(\\d+\\.\\d+\\.\\d+\\.\\d+)\\s", [all, fin, pairing, name, at, port = std::atoi(l[0][1].c_str())](const std::vector<std::vector<std::string>> &l) {
            if (!l.empty()) all->found[at].push_back({name, pairing, l[0][0], port, -1});
            fin();
          });
        });
      }
      fin();
    });
  }
}

// ---- the QR code ----

namespace {
std::string word(const std::string &bytes) {
  static const std::string of = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  std::string o;
  for (const char b : bytes) o += of[uint8_t(b) % of.size()];
  return o;
}
std::string random(size_t n) {
  std::string b(n, 0);
  if (RAND_bytes(reinterpret_cast<unsigned char *>(b.data()), int(n)) != 1) std::abort(); // never a password that can be guessed
  return b;
}
} // namespace

AdbQr::AdbQr(Clock &clock, Hooks h) : clock_(clock), h_(std::move(h)), started_(clock.now()) {
  const auto bytes = h_.random ? h_.random : random;
  name_ = "twindesk-" + word(bytes(8)), pass_ = word(bytes(10));
  text_ = "WIFI:T:ADB;S:" + name_ + ";P:" + pass_ + ";;";
  timer_ = clock_.after(1500, [this] { tick(); });
}
AdbQr::~AdbQr() {
  *alive_ = false;
  clock_.cancel(timer_);
}
void AdbQr::end(const std::string &why) {
  if (std::exchange(stopped_, true)) return;
  clock_.cancel(std::exchange(timer_, 0));
  if (h_.end) h_.end(why);
}
void AdbQr::tick() {
  timer_ = clock_.after(1500, [this] { tick(); });
  if (busy_) return;
  if (clock_.now() - started_ > 3 * 60000) return end("timeout");
  busy_ = true;
  h_.mdns([this, alive = alive_](const std::vector<Service> &l) {
    if (!*alive || stopped_) return; // stopped while it was asked: nothing is paired any more (PR 993)
    const auto s = std::find_if(l.begin(), l.end(), [this](const Service &x) { return x.pairing && x.name == name_; });
    if (s == l.end()) return void(busy_ = false);
    h_.pair(s->address, s->port, pass_, [this, alive, its = *s](bool ok, const std::string &text) {
      if (!*alive || stopped_) return;
      if (ok) {
        end("paired");
        if (*alive && h_.paired) h_.paired(its);
      } else {
        const std::string last = text.substr(text.rfind('\n') + 1);
        end("failed: " + (last.empty() ? "no answer" : last));
      }
      if (*alive) busy_ = false;
    });
  });
}

} // namespace td
