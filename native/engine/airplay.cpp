// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "airplay.h"
#include "crypto.h"
#include "js.h"
#include "jstext.h"
#include "net.h"
#include "web.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#ifndef _WIN32
#include <unistd.h>
#endif

namespace td::airplay {
namespace {
constexpr const char *kVersion = "220.68", *kModel = "AppleTV3,2";
// UxPlay's feature bits (screen mirroring, FairPlay, RAOP audio; no AirPlay video URLs). Bit 27, "supports legacy pairing", is off as in
// UxPlay since 1.65: the sender then goes straight to /fp-setup and the FairPlay key is used unhashed. One that pairs anyway still can.
constexpr int64_t kFeatures = 0x527ffee6;
constexpr const char *kFeaturesText = "0x527FFEE6,0x0";
constexpr size_t kMaxBody = 1 << 20, kMaxPacket = 32u << 20;

std::string be(uint64_t v, int n) {
  std::string o;
  while (n--) o += char(v >> (n * 8));
  return o;
}
uint32_t u32be(std::string_view b, size_t at) { return uint32_t(uint8_t(b[at])) << 24 | uint32_t(uint8_t(b[at + 1])) << 16 | uint32_t(uint8_t(b[at + 2])) << 8 | uint8_t(b[at + 3]); }
uint32_t u32le(std::string_view b, size_t at) { return uint32_t(uint8_t(b[at + 3])) << 24 | uint32_t(uint8_t(b[at + 2])) << 16 | uint32_t(uint8_t(b[at + 1])) << 8 | uint8_t(b[at]); }
int sideOf(std::string_view b, size_t at) { // Math.round of a header's float; 0: none
  const uint32_t v = u32le(b, at);
  float f;
  memcpy(&f, &v, 4);
  return f > 0 && f < 100000 ? int(std::floor(double(f) + 0.5)) : 0;
}
// The NAL units of an AVCC frame (4-byte lengths): is one an IDR?
bool hasIdr(std::string_view b) {
  for (size_t i = 0; i + 4 < b.size();) {
    const size_t n = u32be(b, i);
    if (!n || n > b.size() - i - 4) break;
    if ((b[i + 4] & 0x1f) == 5) return true;
    i += 4 + n;
  }
  return false;
}
std::string streamId(const Plist &v) { // a plist's whole number is signed, the key wants it unsigned
  if (v.kind == Plist::Int || v.kind == Plist::Big || v.kind == Plist::Bool) return std::to_string(uint64_t(v.whole));
  const double d = std::trunc(v.num());
  return std::to_string(std::fabs(d) < 9.2e18 ? uint64_t(int64_t(d)) : 0);
}
std::string textOf(const Plist &v, const char *other) { // String(v || other)
  if (v.kind == Plist::String) return v.text.empty() ? other : v.text;
  if (v.kind == Plist::Int || v.kind == Plist::Big) return v.whole ? std::to_string(v.whole) : other;
  return v.kind == Plist::Real && v.num() != 0 ? Json::number(v.real) : other;
}
std::string peer(int fd) {
  sockaddr_in a{};
  socklen_t n = sizeof a;
  char b[INET_ADDRSTRLEN] = "";
  if (getpeername(fd, reinterpret_cast<sockaddr *>(&a), &n) == 0 && a.sin_family == AF_INET) inet_ntop(AF_INET, &a.sin_addr, b, sizeof b);
  return b;
}
bool digit(char c) { return c >= '0' && c <= '9'; }
size_t digits(std::string_view s, size_t at) {
  while (at < s.size() && digit(s[at])) at++;
  return at;
}
size_t past(std::string_view s, size_t at) { // white space
  while (at < s.size() && strchr(" \t\r\n\v\f", s[at]) && s[at]) at++;
  return at;
}

class Udp { // a port of ours, for one sender
public:
  Udp(Loop &loop, std::function<void(const std::string &ip, std::string_view)> fn) : loop_(loop), fn_(std::move(fn)) {
    fd_ = net::socket(AF_INET, SOCK_DGRAM);
    sockaddr_in a{};
    a.sin_family = AF_INET, a.sin_addr.s_addr = htonl(INADDR_ANY);
    socklen_t n = sizeof a;
    if (fd_ >= 0 && (::bind(fd_, reinterpret_cast<sockaddr *>(&a), sizeof a) != 0 || getsockname(fd_, reinterpret_cast<sockaddr *>(&a), &n) != 0)) net::close(std::exchange(fd_, -1));
    if (fd_ < 0) return;
    net::nonblock(fd_);
    port_ = ntohs(a.sin_port);
    loop_.watch(fd_, false, [this](bool, bool) { read(); });
  }
  ~Udp() { if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_); }
  Udp(const Udp &) = delete;
  Udp &operator=(const Udp &) = delete;
  int port() const { return port_; }
  void send(const std::string &ip, int port, const std::string &b) {
    sockaddr_in a{};
    a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port));
    if (fd_ >= 0 && inet_pton(AF_INET, ip.c_str(), &a.sin_addr) == 1) net::sendto(fd_, b.data(), b.size(), reinterpret_cast<sockaddr *>(&a), sizeof a);
  }

private:
  void read() {
    static thread_local const net::Room b;
    const std::weak_ptr<bool> here = here_;
    for (int k = 0; k < 64 && !here.expired(); k++) {
      sockaddr_in a{};
      socklen_t len = sizeof a;
      const ssize_t n = net::recvfrom(fd_, b, b.size, reinterpret_cast<sockaddr *>(&a), &len);
      if (n < 0) return;
      char ip[INET_ADDRSTRLEN] = "";
      if (fn_ && inet_ntop(AF_INET, &a.sin_addr, ip, sizeof ip)) fn_(ip, {b.at.get(), size_t(n)});
    }
  }
  Loop &loop_;
  const std::function<void(const std::string &, std::string_view)> fn_;
  int fd_ = -1, port_ = 0;
  const std::shared_ptr<bool> here_ = std::make_shared<bool>(true);
};
} // namespace

Meta dmapMeta(std::string_view all) { // DMAP items, 4-byte tag and length; mlit holds minm (title), asar (artist), asal (album)
  Meta out;
  const std::function<void(std::string_view, int)> walk = [&](std::string_view b, int depth) {
    for (size_t i = 0; i + 8 <= b.size();) {
      const std::string_view tag = b.substr(i, 4);
      const size_t n = u32be(b, i + 4);
      const std::string_view v = b.substr(i + 8, n);
      if (tag == "mlit" && depth < 4) walk(v, depth + 1);
      else if (tag == "minm") out.title = js::cut(js::utf8(v), 200);
      else if (tag == "asar") out.artist = js::cut(js::utf8(v), 200);
      else if (tag == "asal") out.album = js::cut(js::utf8(v), 200);
      i += 8 + n;
    }
  };
  walk(all, 0);
  return out;
}

// ---- one sender ----

class Receiver::Session : public std::enable_shared_from_this<Session> {
public:
  Session(Receiver &rx, std::shared_ptr<Wire> w, std::string ip) : rx_(rx), wire_(std::move(w)), ip_(std::move(ip)), id_(randomHex(6)), pairing_(rx.me_) {}
  ~Session() { halt(); }

  void begin() {
    wire_->onData = [this, me = weak_from_this()](std::string_view b) { if (const auto s = me.lock()) data(b); };
    wire_->onClose = [this, me = weak_from_this()](const std::string &) { if (const auto s = me.lock()) close(); };
    wire_->start();
  }
  void close() {
    if (std::exchange(closed_, true)) return;
    const auto keep = shared_from_this();
    halt();
    // end(): a reply just written (TEARDOWN's) still reaches the sender.
    wire_->end();
    rx_.loop_.after(1000, [w = wire_] { w->destroy(); });
    rx_.release(*this);
    rx_.conns_.erase(keep);
  }
  void gone() { // the receiver itself goes
    closed_ = true, halt();
    wire_->onData = nullptr, wire_->onClose = nullptr;
    wire_->end();
    rx_.loop_.after(1000, [w = wire_] { w->destroy(); });
  }
  std::optional<Info> info;

private:
  struct Request {
    std::string method, uri, proto, body;
    std::map<std::string, std::string> headers;
    std::string head(const char *k) const {
      const auto x = headers.find(k);
      return x == headers.end() ? "" : x->second;
    }
  };
  struct Mirror {
    std::unique_ptr<HttpServer> server;
    std::shared_ptr<Wire> wire;
    std::unique_ptr<Ctr> ctr;
    std::string key, iv, in;
  };
  struct Audio {
    std::unique_ptr<Udp> data, control;
  };

  void halt() {
    stopMirror(), stopAudio();
    if (timer_) rx_.loop_.cancel(std::exchange(timer_, 0));
    later(std::move(timing_));
  }
  // Not from inside a call to it.
  template <class T> void later(T x) {
    if (x) rx_.loop_.post([p = std::make_shared<T>(std::move(x))] {});
  }

  void data(std::string_view d) {
    in_ += d;
    size_t at = 0;
    while (!closed_) {
      if (need_ && in_.size() - at < need_) break; // the rest of a body whose head was read
      const size_t end = in_.find("\r\n\r\n", at);
      if (end == in_.npos) {
        if (in_.size() - at > 16384) return wire_->destroy(), close();
        break;
      }
      Request q;
      const std::string head = in_.substr(at, end - at);
      size_t line = head.find("\r\n");
      std::string first = head.substr(0, line);
      for (std::string *part : {&q.method, &q.uri, &q.proto}) {
        const size_t s = first.find(' ');
        *part = first.substr(0, s);
        first = s == first.npos ? "" : first.substr(s + 1);
      }
      while (line != head.npos) {
        const size_t from = line + 2;
        line = head.find("\r\n", from);
        const std::string l = head.substr(from, line == head.npos ? line : line - from);
        if (const size_t c = l.find(':'); c != l.npos && c > 0) q.headers[js::lower(js::trim(l.substr(0, c)))] = js::trim(l.substr(c + 1));
      }
      const std::string len = q.head("content-length");
      if (len.size() > 7 || digits(len, 0) != len.size() || size_t(atoi(len.c_str())) > kMaxBody) return wire_->destroy(), close();
      const size_t body = size_t(atoi(len.c_str())), all = end + 4 - at + body;
      if (in_.size() - at < all) { need_ = all; break; }
      need_ = 0, q.body = in_.substr(end + 4, body), at += all;
      if (q.method != "POST" || q.uri.find("feedback") == q.uri.npos) rx_.trace(ip_ + " " + q.method + " " + q.uri + " (" + std::to_string(body) + " bytes)");
      try {
        request(q);
      } catch (const std::exception &e) {
        rx_.log("[airplay] " + q.method + " " + q.uri + " " + e.what());
        reply(q, 500);
      }
    }
    in_.erase(0, at);
  }

  void reply(const Request &q, int status = 200, const std::string &body = {}, const char *type = "", const std::string &extra = {}) {
    if (closed_) return;
    const char *text = "Error";
    for (const auto &[n, t] : {std::pair(200, "OK"), std::pair(400, "Bad Request"), std::pair(404, "Not Found"), std::pair(453, "Not Enough Bandwidth"), std::pair(470, "Connection Authorization Required"), std::pair(500, "Internal Server Error")}) if (n == status) text = t;
    std::string o = (q.proto.rfind("HTTP", 0) == 0 ? q.proto : "RTSP/1.0") + " " + std::to_string(status) + " " + text + "\r\nServer: AirTunes/" + kVersion;
    if (const std::string c = q.head("cseq"); !c.empty()) o += "\r\nCSeq: " + c;
    o += extra;
    if (*type) o += std::string("\r\nContent-Type: ") + type;
    wire_->write(o + "\r\nContent-Length: " + std::to_string(body.size()) + "\r\n\r\n" + body);
  }
  void plist(const Request &q, const Plist &p) { reply(q, 200, buildPlist(p), "application/x-apple-binary-plist"); }

  void request(const Request &q) {
    std::string p = q.uri;
    if (p.rfind("rtsp://", 0) == 0) p.erase(0, std::min(p.find('/', 7), p.size()));
    p = p.substr(0, p.find('?'));
    const bool post = q.method == "POST";
    const std::string &m = q.method, &b = q.body;
    if (m == "GET" && p == "/info") return about(q);
    if (post && p == "/pair-setup") return reply(q, 200, pairing_.setup(), "application/octet-stream");
    if (post && p == "/pair-verify") {
      const auto r = pairing_.verify(b);
      if (!r) rx_.log("[airplay] pair-verify refused from " + ip_);
      return r ? reply(q, 200, *r, "application/octet-stream") : reply(q, 470);
    }
    if (post && p == "/fp-setup") {
      const auto r = fp_.setup(b);
      if (!r) rx_.log("[airplay] fp-setup refused from " + ip_ + " (" + std::to_string(b.size()) + " bytes)");
      return r ? reply(q, 200, *r, "application/octet-stream") : reply(q, 400);
    }
    if (m == "OPTIONS") return reply(q, 200, "", "", "\r\nPublic: SETUP, RECORD, PAUSE, FLUSH, TEARDOWN, OPTIONS, GET_PARAMETER, SET_PARAMETER, ANNOUNCE");
    if (m == "SETUP") return setup(q);
    if (m == "RECORD") return reply(q, 200, "", "", "\r\nAudio-Latency: 11025\r\nAudio-Jack-Status: connected; type=analog");
    if (m == "GET_PARAMETER") return reply(q, 200, b.find("volume") != b.npos ? "volume: 0.000000\r\n" : "", "text/parameters");
    // Music from an app: who to send Play/Pause to, on every request.
    if (const std::string id = q.head("dacp-id"), remote = q.head("active-remote"); !id.empty() && !remote.empty() && (id != dacp_.id || remote != dacp_.remote)) {
      dacp_ = {ip_, id, remote};
      if (rx_.active_ == this && rx_.h_.remote) rx_.h_.remote(dacp_);
    }
    if (m == "SET_PARAMETER") return parameter(q), reply(q);
    if (m == "FLUSH") {
      if (rx_.h_.flush) rx_.h_.flush();
      return reply(q);
    }
    if (m == "ANNOUNCE") return reply(q);
    if (m == "TEARDOWN") return teardown(q);
    if (post && (p == "/feedback" || p == "/command" || p == "/audioMode")) return reply(q);
    rx_.log("[airplay] not handled: " + m + " " + q.uri);
    reply(q, 404);
  }

  void parameter(const Request &q) {
    const Hooks &h = rx_.h_;
    const std::string type = js::lower(q.head("content-type"));
    if (type.rfind("image/", 0) == 0) return void(h.art ? h.art(q.body, type) : void());
    if (type.find("dmap") != type.npos) return void(h.meta ? h.meta(dmapMeta(q.body)) : void());
    const std::string_view s = q.body;
    for (size_t at = 0; h.volume && (at = s.find("volume:", at)) != s.npos;) {
      size_t from = past(s, at += 7), to = from;
      if (to < s.size() && s[to] == '-') to++;
      const size_t n = to;
      while (to < s.size() && (digit(s[to]) || s[to] == '.')) to++;
      if (to == n) continue;
      const std::string v(s.substr(from, to - from));
      const bool plain = std::count(v.begin(), v.end(), '.') <= 1 && std::any_of(v.begin(), v.end(), digit);
      h.volume(plain ? js::number(Json(v)) : NAN);
      break;
    }
    for (size_t at = 0; h.progress && (at = s.find("progress:", at)) != s.npos;) { // start/now/end, in samples (44.1 kHz) of the RTP clock
      size_t from = past(s, at += 9);
      double v[3];
      int k = 0;
      for (; k < 3; k++) {
        const size_t to = digits(s, from);
        if (to == from || (k < 2 && (to >= s.size() || s[to] != '/'))) break;
        v[k] = std::fmod(js::number(Json(std::string(s.substr(from, to - from)))), 4294967296.0), from = to + 1;
      }
      if (k < 3) continue;
      const auto d = [&](double x) { return double(uint32_t(int64_t(x - v[0]))) / 44100; };
      h.progress(d(v[1]), d(v[2]));
      break;
    }
  }

  void about(const Request &q) {
    // UxPlay raop_handler_info: a request with a plist body asks for one TXT record, and gets only that.
    if (js::lower(q.head("content-type")).find("x-apple-binary-plist") != std::string::npos) {
      std::string want;
      try {
        const PlistPtr p = parsePlist(q.body);
        const Plist &l = (*p)["qualifier"];
        if (!l.list.empty() && l.list[0]->kind == Plist::String) want = l.list[0]->text;
      } catch (const std::exception &) {}
      if (want == "txtAirPlay") return plist(q, Plist::dict({{want, Plist::data(txtData(rx_.airplayTxt()))}}));
      if (want == "txtRAOP") return plist(q, Plist::dict({{want, Plist::data(txtData(rx_.raopTxt()))}}));
      return plist(q, Plist::dict({}));
    }
    const int w = rx_.o_.width, h = rx_.o_.height, fps = rx_.o_.fps;
    const auto fmt = [](int type) { return Plist::dict({{"type", type}, {"audioInputFormats", 0x3fffffc}, {"audioOutputFormats", 0x3fffffc}}); };
    const auto lat = [](int type) { return Plist::dict({{"type", type}, {"audioType", "default"}, {"inputLatencyMicros", 0}, {"outputLatencyMicros", 0}}); };
    plist(q, Plist::dict({{"deviceID", rx_.me_.id}, {"macAddress", rx_.me_.id}, {"features", kFeatures}, {"name", rx_.o_.name}, {"model", kModel}, {"pi", rx_.me_.pi}, {"pk", Plist::data(rx_.me_.pk)},
      {"sourceVersion", kVersion}, {"statusFlags", 68}, {"vv", 2}, {"initialVolume", 0.0}, {"keepAliveLowPower", true}, {"keepAliveSendStatsAsBody", true},
      {"audioFormats", Plist::array({fmt(100), fmt(101)})}, {"audioLatencies", Plist::array({lat(100), lat(101)})},
      {"displays", Plist::array({Plist::dict({{"uuid", "e0ff8a27-6738-3d56-8a16-cc53aacee925"}, {"widthPhysical", 0}, {"heightPhysical", 0}, {"width", w}, {"height", h}, {"widthPixels", w}, {"heightPixels", h},
        {"rotation", false}, {"refreshRate", 1.0 / fps}, {"maxFPS", fps}})})}})); // refreshRate: the period, as UxPlay and an Apple TV give it
  }

  void setup(const Request &q) {
    const PlistPtr p = parsePlist(q.body);
    const Plist &s = *p;
    std::vector<std::pair<std::string, Plist>> out;
    if (s.kind == Plist::Null) throw std::runtime_error("nothing in it");
    if (const Plist &ekey = s["ekey"], &eiv = s["eiv"]; ekey.kind == Plist::Data && eiv.kind == Plist::Data) {
      const Plist &is = s["isScreenMirroringSession"];
      const bool mirroring = is.kind == Plist::Bool && is.whole;
      // Music from an app (AirPlay to a speaker): only when allowed (AirPlay settings › Music).
      if (!mirroring && !rx_.allowMusic) return rx_.log("[airplay] music from " + ip_ + " refused (turned off)"), reply(q, 453);
      std::string key = fp_.decrypt(ekey.text);
      if (!pairing_.secret.empty()) key = sha512(key, pairing_.secret).substr(0, 16);
      rx_.log("[airplay] " + js::cut(textOf(s["name"], "a device"), 80) + " (" + js::cut(textOf(s["model"], "?"), 40) + ", " + ip_ + ") starts mirroring" + (pairing_.secret.empty() ? "" : " (paired)"));
      key_ = key, iv_ = eiv.text.substr(0, 16);
      info = Info{id_, js::cut(textOf(s["name"], "iPhone"), 80), js::cut(textOf(s["model"], ""), 40), ip_, rx_.loop_.now(), mirroring};
      rx_.claim(*this);
      if (!dacp_.id.empty() && rx_.h_.remote) rx_.h_.remote(dacp_);
      out.emplace_back("eventPort", 0);
      out.emplace_back("timingPort", timing(s["timingPort"].num()));
    }
    if (const Plist &l = s["streams"]; l.kind == Plist::Array) {
      if (key_.empty()) return reply(q, 400);
      std::vector<Plist> streams;
      for (const auto &st : l.list) {
        if (st->kind == Plist::Null) throw std::runtime_error("no stream");
        const Plist &type = (*st)["type"];
        const double t = type.kind == Plist::Int || type.kind == Plist::Real ? type.num() : 0;
        if (streams.size() >= 8) break;
        if (t == 110) streams.push_back(Plist::dict({{"type", 110}, {"dataPort", mirror(streamId((*st)["streamConnectionID"]))}}));
        else if (t == 96) {
          const auto [data, control] = audio((*st)["ct"].num(), (*st)["spf"].num());
          streams.push_back(Plist::dict({{"type", 96}, {"dataPort", data}, {"controlPort", control}}));
        }
      }
      out.emplace_back("streams", Plist::array(std::move(streams)));
    }
    plist(q, Plist::dict(std::move(out)));
  }

  // Our side of the sender's clock: a request every 3 seconds; its answers aren't needed to show frames.
  int timing(double theirs) {
    later(std::move(timing_)), timing_ = std::make_unique<Udp>(rx_.loop_, nullptr);
    if (timer_) rx_.loop_.cancel(std::exchange(timer_, 0));
    if (theirs >= 1 && theirs < 65536) theirs_ = int(theirs), ask();
    return timing_->port();
  }
  void ask() {
    const int64_t ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
    timing_->send(ip_, theirs_, std::string("\x80\xd2\0\7", 4) + std::string(20, 0) + be(uint64_t(ms / 1000 + 2208988800LL), 4) + be((uint64_t(ms % 1000) << 32) / 1000, 4));
    timer_ = rx_.loop_.after(3000, [this] { ask(); });
  }

  int mirror(const std::string &id) {
    stopMirror();
    mirror_ = std::make_unique<Mirror>();
    Mirror &m = *mirror_;
    m.key = sha512("AirPlayStreamKey" + id, key_).substr(0, 16), m.iv = sha512("AirPlayStreamIV" + id, key_).substr(0, 16);
    m.ctr = std::make_unique<Ctr>(m.key, m.iv);
    m.server = std::make_unique<HttpServer>(rx_.loop_, 5000, nullptr);
    m.server->onAccept = [this, &m](int fd) {
      if (peer(fd) != ip_) return net::close(fd);
      net::set(fd, IPPROTO_TCP, TCP_NODELAY);
      if (m.wire) quiet(m.wire);
      // Different on purpose: a second connection starts with the counter as the stream does. Today's goes on where the first was cut.
      if (std::exchange(used_, true)) m.ctr = std::make_unique<Ctr>(m.key, m.iv);
      m.in.clear(), m.wire = Wire::take(rx_.loop_, nullptr, nullptr, fd);
      m.wire->onData = [this, &m, w = m.wire.get(), me = weak_from_this()](std::string_view b) {
        const auto s = me.lock();
        if (s && mirror_.get() == &m && m.wire.get() == w) picture(b);
      };
      m.wire->start();
    };
    used_ = false;
    return m.server->listen(0) ? m.server->port() : 0;
  }
  void picture(std::string_view b) {
    Mirror *const m = mirror_.get();
    m->in += b;
    size_t at = 0;
    while (m->in.size() - at >= 128) {
      const std::string_view head = std::string_view(m->in).substr(at, 128);
      const size_t size = u32le(head, 0);
      if (size > kMaxPacket) return quiet(m->wire);
      if (m->in.size() - at < 128 + size) break;
      packet(head, std::string_view(m->in).substr(at + 128, size), *m->ctr);
      if (mirror_.get() != m) return;
      at += 128 + size;
    }
    m->in.erase(0, at);
  }
  void packet(std::string_view head, std::string_view b, Ctr &ctr) {
    const Hooks &h = rx_.h_;
    if (head[4] == 0) {
      std::string data = ctr.update(b);
      const bool key = hasIdr(data);
      if (h.frame) h.frame(std::move(data), key);
    } else if (head[4] == 1) { // avcC: version, profile, compatibility, level, …, SPS, PPS. Sizes: header floats.
      if (b.size() < 8 || b[0] != 1) return;
      const int w = sideOf(head, 56), t = sideOf(head, 60);
      if (h.config) h.config(std::string(b), "avc1." + toHex(b.substr(1, 3)), w ? w : sideOf(head, 40), t ? t : sideOf(head, 44));
    }
    // 2: heartbeat; 5: the sender's stream report (a plist): nothing to do.
  }
  void quiet(std::shared_ptr<Wire> &w) { // from now on
    rx_.loop_.post([w] { w->destroy(); });
    w.reset();
  }

  // The sound: RTP on a UDP data port (and a control port for sync and resends, unused here).
  std::pair<int, int> audio(double ct, double spf) {
    stopAudio();
    const auto small = [](double d) { return d > -1e6 && d < 1e6 ? int(d) : 0; };
    audio_ = std::make_unique<Audio>();
    audio_->control = std::make_unique<Udp>(rx_.loop_, nullptr);
    audio_->data = std::make_unique<Udp>(rx_.loop_, [this, ct = small(ct), spf = small(spf)](const std::string &ip, std::string_view m) {
      if (ip != ip_ || m.size() <= 12 || (m[1] & 0x7f) != 0x60 || iv_.size() != 16 || !rx_.h_.audio) return;
      const std::string_view enc = m.substr(12);
      const size_t whole = enc.size() & ~size_t(15);
      rx_.h_.audio(ct, spf, uncbc(key_, iv_, enc.substr(0, whole)) += enc.substr(whole), uint8_t(m[2]) << 8 | uint8_t(m[3]));
    });
    return {audio_->data->port(), audio_->control->port()};
  }

  void teardown(const Request &q) {
    std::vector<double> types;
    bool some = false;
    try {
      const PlistPtr p = parsePlist(q.body);
      const Plist &l = (*p)["streams"];
      some = !l.list.empty();
      for (const auto &st : l.list) if (const Plist &t = (*st)["type"]; t.kind == Plist::Int || t.kind == Plist::Real) types.push_back(t.num());
    } catch (const std::exception &) {}
    reply(q);
    if (!some) return close();
    for (const double t : types) t == 110 ? stopMirror() : t == 96 ? stopAudio() : void();
    if (!mirror_ && !audio_) rx_.release(*this);
  }
  void stopMirror() {
    if (!mirror_) return;
    if (mirror_->wire) quiet(mirror_->wire);
    mirror_->server->close();
    later(std::move(mirror_));
  }
  void stopAudio() { later(std::move(audio_)); }

  Receiver &rx_;
  const std::shared_ptr<Wire> wire_;
  const std::string ip_, id_;
  Pairing pairing_;
  FairPlay fp_;
  std::string key_, iv_; // the session's AES key (FairPlay's, hashed with the pairing secret)
  std::string in_;
  size_t need_ = 0;
  std::unique_ptr<Mirror> mirror_;
  std::unique_ptr<Audio> audio_;
  std::unique_ptr<Udp> timing_;
  int timer_ = 0, theirs_ = 0;
  Remote dacp_;
  bool closed_ = false, used_ = false;
};

// ---- all of them ----

Receiver::Receiver(Loop &loop, Options o, Hooks h) : loop_(loop), o_(std::move(o)), h_(std::move(h)) {
  if (o_.name.empty()) {
    char b[256] = "";
    net::start();
    gethostname(b, sizeof b - 1);
    o_.name = b;
  }
  if (const size_t n = o_.name.size(); n >= 6 && js::lower(o_.name.substr(n - 6)) == ".local") o_.name.resize(n - 6);
  o_.name = js::cut(o_.name, 60);
  if (o_.name.empty()) o_.name = "TwinDesk";
}
Receiver::~Receiver() {
  active_ = nullptr;
  for (const auto &c : conns_) c->gone();
  conns_.clear();
}

Txt Receiver::airplayTxt() const {
  return {{"deviceid", me_.id}, {"features", kFeaturesText}, {"pw", "false"}, {"flags", "0x4"}, {"model", kModel}, {"pk", toHex(me_.pk)}, {"pi", me_.pi}, {"srcvers", kVersion}, {"vv", "2"}};
}
Txt Receiver::raopTxt() const {
  return {{"ch", "2"}, {"cn", "0,1,2,3"}, {"da", "true"}, {"et", "0,3,5"}, {"vv", "2"}, {"ft", kFeaturesText}, {"am", kModel}, {"md", "0,1,2"}, {"rhd", "5.6.0.0"}, {"pw", "false"}, {"sr", "44100"}, {"ss", "16"},
    {"sv", "false"}, {"tp", "UDP"}, {"txtvers", "1"}, {"sf", "0x4"}, {"vs", kVersion}, {"vn", "65537"}, {"pk", toHex(me_.pk)}};
}

void Receiver::start() {
  if (server_) return;
  try {
    me_ = loadIdentity(o_.dir / "airplay-identity.json", [this](const std::string &s) { log(s); });
  } catch (const std::exception &e) {
    error_ = e.what();
    if (h_.change) h_.change();
    return;
  }
  auto s = std::make_unique<HttpServer>(loop_, 5000, nullptr);
  s->onAccept = [this](int fd) {
    if (conns_.size() >= 64) return net::close(fd); // different on purpose: no end of connections nobody uses
    net::set(fd, IPPROTO_TCP, TCP_NODELAY);
    const std::string ip = peer(fd);
    const auto c = std::make_shared<Session>(*this, Wire::take(loop_, nullptr, nullptr, fd), ip);
    conns_.insert(c), c->begin();
  };
  if (!s->listen(o_.port) && !(o_.port && s->error().rfind("EADDRINUSE", 0) == 0 && s->listen(0))) { // 7000 taken: any port (the records say which)
    error_ = s->error();
    if (h_.change) h_.change();
    return;
  }
  server_ = std::move(s), port_ = server_->port(), error_.clear();
  std::string bare = me_.id;
  bare.erase(std::remove(bare.begin(), bare.end(), ':'), bare.end());
  if (o_.advertise) adv_ = std::make_unique<Advertiser>(loop_, Records{o_.name, "twindesk-ap-" + js::lower(bare.substr(6)), bare + "@" + o_.name, port_, airplayTxt(), raopTxt()}, [this](const std::string &m) { log(m); });
  if (h_.change) h_.change();
}
void Receiver::stop() {
  adv_.reset();
  const auto l = conns_;
  for (const auto &c : l) c->close();
  if (server_) server_->close();
  server_.reset(), port_ = 0;
  if (h_.change) h_.change();
}
void Receiver::end() { if (active_) active_->close(); }

void Receiver::claim(Session &s) {
  if (active_ == &s) return;
  if (active_) active_->close(); // a new sender takes the screen over
  active_ = &s;
  if (h_.session) h_.session(*s.info);
  if (h_.change) h_.change();
}
void Receiver::release(Session &s) {
  if (active_ != &s) return;
  active_ = nullptr;
  if (h_.end) h_.end();
  if (h_.change) h_.change();
}
// Each request, into the log, for the first few of a connection: enough to see where a sender stops.
void Receiver::trace(const std::string &line) { if (traced_ < 400) traced_++, log("[airplay] " + line); }

Json Receiver::view() const {
  return Json{{"on", server_ != nullptr}, {"error", error_}, {"port", port_}, {"name", o_.name}, {"session", active_ && active_->info ? active_->info->json() : Json()}};
}

} // namespace td::airplay
