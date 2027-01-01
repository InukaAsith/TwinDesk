// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "web.h"
#include "crypto.h"
#include "net.h"
#include "ownnet.h"
#include <algorithm>
#include <cstring>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <openssl/x509.h>
#include <stdexcept>
#include <tuple>

namespace td {
namespace {

constexpr size_t kHead = 16 * 1024; // Node's limit for an HTTP head
constexpr int kHeadMs = 60000, kCloseMs = 30000;
constexpr int kFirstMs = 15000; // on one port for everything: a connection that says nothing
constexpr size_t kPieces = 128 * 1024; // ws's maxFragments
constexpr size_t kTurn = 1 << 20; // bytes from one connection before the others get their turn
const char *const kGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

std::string lower(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
std::string base64(std::string_view b) {
  std::string o(4 * ((b.size() + 2) / 3) + 1, 0);
  o.resize(size_t(EVP_EncodeBlock(reinterpret_cast<unsigned char *>(o.data()), reinterpret_cast<const unsigned char *>(b.data()), int(b.size()))));
  return o;
}
std::string accepts(const std::string &key) {
  const std::string s = key + kGuid;
  unsigned char h[20];
  SHA1(reinterpret_cast<const unsigned char *>(s.data()), s.size(), h);
  return base64({reinterpret_cast<char *>(h), sizeof h});
}
bool wsKey(const std::string &k) { // /^[+/0-9A-Za-z]{22}==$/
  return k.size() == 24 && k.compare(22, 2, "==") == 0 && std::all_of(k.begin(), k.begin() + 22, [](char c) { return isalnum(uint8_t(c)) || c == '+' || c == '/'; });
}
bool utf8(std::string_view s) {
  for (size_t k = 0; k < s.size();) {
    const uint8_t c = uint8_t(s[k]);
    if (c < 0x80) { k++; continue; }
    const size_t n = c >= 0xc2 && c <= 0xdf ? 1 : (c & 0xf0) == 0xe0 ? 2 : c >= 0xf0 && c <= 0xf4 ? 3 : 0;
    if (!n || k + n >= s.size()) return false;
    for (size_t j = 1; j <= n; j++) if ((uint8_t(s[k + j]) & 0xc0) != 0x80) return false;
    const uint8_t d = uint8_t(s[k + 1]);
    if ((c == 0xe0 && d < 0xa0) || (c == 0xed && d > 0x9f) || (c == 0xf0 && d < 0x90) || (c == 0xf4 && d > 0x8f)) return false;
    k += n + 1;
  }
  return true;
}
bool closeCode(int c) { return (c >= 1000 && c <= 1014 && c != 1004 && c != 1005 && c != 1006) || (c >= 3000 && c <= 4999); }

void nonblocking(int fd) {
  net::nonblock(fd);
  net::set(fd, IPPROTO_TCP, TCP_NODELAY);
}
std::pair<std::string, int> name(const sockaddr_storage &a) {
  char b[INET6_ADDRSTRLEN] = "";
  if (a.ss_family == AF_INET6) {
    const auto &x = reinterpret_cast<const sockaddr_in6 &>(a);
    inet_ntop(AF_INET6, &x.sin6_addr, b, sizeof b);
    const std::string s = b;
    return {s.rfind("::ffff:", 0) == 0 ? s.substr(7) : s, ntohs(x.sin6_port)};
  }
  const auto &x = reinterpret_cast<const sockaddr_in &>(a);
  inet_ntop(AF_INET, &x.sin_addr, b, sizeof b);
  return {b, ntohs(x.sin_port)};
}
const char *code(int e) { // the ones worth telling apart in the log
  switch (e) {
  case ECONNRESET: return "ECONNRESET";
  case ETIMEDOUT: return "ETIMEDOUT";
  case EPIPE: return "EPIPE";
  case ECONNREFUSED: return "ECONNREFUSED";
  case EHOSTUNREACH: return "EHOSTUNREACH";
  case ENETUNREACH: return "ENETUNREACH";
  case EADDRINUSE: return "EADDRINUSE";
  case EACCES: return "EACCES";
  default: return strerror(e);
  }
}

} // namespace

void nonblock(int fd) { nonblocking(fd); }
std::string netError(int e) { return code(e); }

const std::string *Request::header(std::string_view name) const {
  for (const auto &h : headers) if (h.first == name) return &h.second;
  return nullptr;
}

// ---- frames ----

std::string Frames::frame(int opcode, std::string_view data, bool mask) {
  std::string o;
  o.reserve(data.size() + 14);
  o += char(0x80 | opcode);
  const char m = mask ? char(0x80) : 0;
  if (data.size() < 126) o += char(m | char(data.size()));
  else if (data.size() < 65536) o += char(m | 126), o += char(data.size() >> 8), o += char(data.size());
  else {
    o += char(m | 127);
    for (int k = 56; k >= 0; k -= 8) o += char(uint64_t(data.size()) >> k);
  }
  if (!mask) return o.append(data);
  char key[4];
  if (RAND_bytes(reinterpret_cast<unsigned char *>(key), 4) != 1) throw std::runtime_error("no random numbers");
  o.append(key, 4);
  for (size_t k = 0; k < data.size(); k++) o += char(data[k] ^ key[k & 3]);
  return o;
}

bool Frames::fail(int code, const char *why) {
  ended_ = true;
  in_.clear(), message_.clear();
  out_.bad(code, why);
  return false;
}

void Frames::feed(std::string_view b) {
  if (ended_) return;
  in_.append(b);
  while (!ended_ && one()) {}
  if (ended_ || at_ == in_.size()) in_.clear(), at_ = 0;
  else if (at_ > 65536 || at_ > in_.size() / 2) in_.erase(0, at_), at_ = 0;
}

bool Frames::one() {
  const size_t have = in_.size() - at_;
  if (have < 2) return false;
  const uint8_t *p = reinterpret_cast<const uint8_t *>(in_.data()) + at_;
  const bool fin = p[0] & 0x80, masked = p[1] & 0x80;
  const int op = p[0] & 15;
  if (p[0] & 0x30) return fail(1002, "RSV2 and RSV3 must be clear");
  if (p[0] & 0x40) return fail(1002, "RSV1 must be clear");
  if (op == 0 && !opcode_) return fail(1002, "invalid opcode 0");
  if ((op == 1 || op == 2) && opcode_) return fail(1002, "invalid opcode");
  if ((op > 2 && op < 8) || op > 10) return fail(1002, "invalid opcode");
  uint64_t size = p[1] & 127;
  if (op >= 8) {
    if (!fin) return fail(1002, "FIN must be set");
    if (size > 125 || (op == 8 && size == 1)) return fail(1002, "invalid payload length");
  }
  if (masked != server_) return fail(1002, server_ ? "MASK must be set" : "MASK must be clear");
  size_t head = 2;
  if (size >= 126) {
    const size_t n = size == 126 ? 2 : 8;
    if (have < head + n) return false;
    size = 0;
    for (size_t k = 0; k < n; k++) size = size << 8 | p[head + k];
    head += n;
  }
  if (op < 8 && (size > max_ || size > max_ - message_.size())) return fail(1009, "Max payload size exceeded");
  if (masked) head += 4;
  if (have < head || have - head < size) return false;
  std::string data(in_, at_ + head, size_t(size));
  if (masked) for (size_t k = 0; k < data.size(); k++) data[k] = char(data[k] ^ char(p[head - 4 + (k & 3)]));
  at_ += head + size_t(size);

  if (op == 9) return out_.ping(std::move(data)), true;
  if (op == 10) return out_.pong(std::move(data)), true;
  if (op == 8) {
    int code = 1005;
    std::string why;
    if (!data.empty()) {
      code = uint8_t(data[0]) << 8 | uint8_t(data[1]);
      if (!closeCode(code)) return fail(1002, "invalid status code");
      why = data.substr(2);
      if (!utf8(why)) return fail(1007, "invalid UTF-8 sequence");
    }
    ended_ = true;
    out_.close(code, std::move(why));
    return false;
  }
  if (op) opcode_ = op;
  if (++pieces_ > kPieces) return fail(1008, "Too many message fragments");
  if (message_.empty()) message_ = std::move(data);
  else message_ += data;
  if (!fin) return true;
  const bool binary = opcode_ == 2;
  if (!binary && !utf8(message_)) return fail(1007, "invalid UTF-8 sequence");
  std::string whole = std::move(message_);
  message_.clear(), opcode_ = 0, pieces_ = 0;
  out_.message(std::move(whole), binary);
  return true;
}

// ---- a connection ----

WebSocket::WebSocket(Loop &loop, SslCtx ctx, int fd, bool server, size_t max)
    : loop_(loop), ctx_(std::move(ctx)), fd_(fd), server_(server), frames_(server, max, {
        [this](std::string &&m, bool binary) { if (onMessage && !dead_) onMessage(std::move(m), binary); },
        [this](std::string &&m) { if (state_ == Open) write(Frames::frame(10, m, !server_)); },
        [](std::string &&) {},
        [this](int code, std::string &&reason) {
          closeSeen_ = true, closeCode_ = code, closeReason_ = reason;
          if (code == 1005) close();
          else close(code, reason);
        },
        [this](int code, const std::string &) {
          close(code);
          if (closeSent_) finish(); // not listened to any more
        }}) {
  ssl_.reset(SSL_new(ctx_.get()));
  if (!ssl_) return;
  SSL_set_fd(ssl_.get(), fd_);
  if (server_) SSL_set_accept_state(ssl_.get());
  else SSL_set_connect_state(ssl_.get());
}
WebSocket::~WebSocket() {
  loop_.cancel(timer_);
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
}

void WebSocket::start() {
  const auto me = weak_from_this(); // the loop doesn't keep it: who dialled does, or the server
  loop_.watch(fd_, connecting_, [me](bool r, bool w) { if (const auto s = me.lock()) s->ready(r, w); });
  wants();
}

std::shared_ptr<WebSocket> WebSocket::dial(Loop &loop, const std::string &address, int port, size_t max, int handshakeMs) {
  static const SslCtx ctx = [] {
    SslCtx c(SSL_CTX_new(TLS_client_method()), SslFree());
    SSL_CTX_set_min_proto_version(c.get(), TLS1_2_VERSION);
    SSL_CTX_set_verify(c.get(), SSL_VERIFY_NONE, nullptr); // self-signed; the fingerprint is what's checked
    SSL_CTX_set_mode(c.get(), SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER);
    return c;
  }();
  sockaddr_storage a{};
  socklen_t n = 0;
  if (auto *x = reinterpret_cast<sockaddr_in *>(&a); inet_pton(AF_INET, address.c_str(), &x->sin_addr) == 1) x->sin_family = AF_INET, x->sin_port = htons(uint16_t(port)), n = sizeof *x;
  else if (auto *y = reinterpret_cast<sockaddr_in6 *>(&a); inet_pton(AF_INET6, address.c_str(), &y->sin6_addr) == 1) y->sin6_family = AF_INET6, y->sin6_port = htons(uint16_t(port)), n = sizeof *y;
  const int fd = n ? net::socket(a.ss_family, SOCK_STREAM) : -1;
  auto s = std::make_shared<WebSocket>(loop, ctx, fd, false, max);
  s->address = address, s->remotePort = port;
  if (fd < 0) return s->error = n ? code(net::error()) : "EINVAL", s->gone(s->error), s;
  nonblocking(fd);
  if (const uint32_t from = net::ways().to(address).from; from && net::startFrom(fd, from)) s->from = from;
  if (net::connect(fd, reinterpret_cast<sockaddr *>(&a), n) != 0 && !net::pending(net::error())) return s->missed(net::error()), s->gone(code(net::error())), s;
  s->connecting_ = true;
  s->timer_ = loop.after(handshakeMs, [me = s->weak_from_this()] { if (const auto s = me.lock()) s->missed(ETIMEDOUT), s->gone("Opening handshake has timed out"); });
  s->start();
  return s;
}

std::string WebSocket::fingerprint() const {
  if (!ssl_) return "";
  std::unique_ptr<X509, decltype(&X509_free)> c(SSL_get1_peer_certificate(ssl_.get()), X509_free);
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  return c && X509_digest(c.get(), EVP_sha256(), h, &n) ? toHex({reinterpret_cast<char *>(h), n}) : "";
}

void WebSocket::wants() {
  if (fd_ >= 0) loop_.want(fd_, !connecting_, connecting_ || wantWrite_ || (shook_ && buffered()));
}

void WebSocket::ready(bool read, bool write) {
  const auto keep = shared_from_this();
  if (dead_) return;
  if (connecting_) {
    if (const int e = net::failed(fd_)) return missed(e), gone(code(e));
    connecting_ = false;
  }
  (void)read, (void)write; // TLS may need either for either
  if (!shook_ && !handshake()) return dead_ ? void() : wants();
  wantWrite_ = false;
  readSome();
  if (!dead_) flush();
}

bool WebSocket::handshake() {
  if (!ssl_) return gone("no TLS"), false;
  ERR_clear_error();
  const int r = SSL_do_handshake(ssl_.get());
  if (r != 1) {
    const int e = SSL_get_error(ssl_.get(), r);
    wantWrite_ = e == SSL_ERROR_WANT_WRITE;
    if (e != SSL_ERROR_WANT_READ && e != SSL_ERROR_WANT_WRITE) missed(0), gone(e == SSL_ERROR_SYSCALL && net::error() ? code(net::error()) : "TLS handshake failed");
    return false;
  }
  shook_ = true;
  sockaddr_storage a{};
  socklen_t n = sizeof a;
  if (getsockname(fd_, reinterpret_cast<sockaddr *>(&a), &n) == 0) std::tie(localAddress, localPort) = name(a);
  if (server_) {
    if (web_ && web_->onSecure) web_->onSecure();
    return !dead_;
  }
  net::ways().opened(address, localAddress);
  key_ = base64(unhex(randomHex(16)));
  const std::string host = address.find(':') == std::string::npos ? address : "[" + address + "]";
  write("GET / HTTP/1.1\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: " + key_ + "\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nHost: " + host + ":" + std::to_string(remotePort) + "\r\n\r\n");
  return !dead_;
}

void WebSocket::readSome() {
  char b[16384];
  for (size_t total = 0; !dead_;) {
    if (total >= kTurn) { // more may be waiting inside TLS, where poll doesn't see it
      loop_.post([me = weak_from_this()] { if (const auto s = me.lock()) s->ready(true, true); });
      return;
    }
    ERR_clear_error();
    net::clear();
    const int n = SSL_read(ssl_.get(), b, sizeof b);
    if (n <= 0) {
      const int e = SSL_get_error(ssl_.get(), n);
      if (e == SSL_ERROR_WANT_READ) return;
      if (e == SSL_ERROR_WANT_WRITE) return void(wantWrite_ = true);
      return gone(e == SSL_ERROR_SYSCALL && net::error() ? code(net::error()) : "");
    }
    total += size_t(n);
    if (upgraded_) {
      if (onData) onData();
      if (!dead_) frames_.feed({b, size_t(n)});
    } else if (!ending_) {
      head_.append(b, size_t(n));
      head();
    }
  }
}

void WebSocket::write(std::string_view b) {
  if (dead_ || ending_ || fd_ < 0) return;
  out_.append(b);
  if (shook_) flush();
}

void WebSocket::flush() {
  while (sent_ < out_.size()) {
    ERR_clear_error();
    net::clear();
    const int n = SSL_write(ssl_.get(), out_.data() + sent_, int(std::min<size_t>(out_.size() - sent_, 1 << 20)));
    if (n <= 0) {
      const int e = SSL_get_error(ssl_.get(), n);
      if (e == SSL_ERROR_WANT_READ || e == SSL_ERROR_WANT_WRITE) {
        if (sent_ > (1 << 20)) out_.erase(0, sent_), sent_ = 0;
        return wants();
      }
      return gone(e == SSL_ERROR_SYSCALL && net::error() ? code(net::error()) : "EPIPE");
    }
    sent_ += size_t(n);
  }
  out_.clear(), sent_ = 0;
  if (out_.capacity() > (1 << 16)) out_.shrink_to_fit(); // one big message doesn't keep its room
  if (ending_ && !ended_) {
    ended_ = true;
    ERR_clear_error();
    SSL_shutdown(ssl_.get());
    net::half(fd_);
  }
  wants();
}

void WebSocket::missed(int error) { // it never opened: the next dial there goes another way, if there is one
  if (!server_ && !shook_) net::ways().failed(address, from, error == ECONNREFUSED);
}

void WebSocket::gone(const std::string &why) {
  if (dead_) return;
  dead_ = true;
  if (error.empty() && !(closeSent_ && closeSeen_)) error = why;
  state_ = closeSent_ || closeSeen_ ? Closing : state_;
  loop_.cancel(timer_);
  timer_ = 0;
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
  fd_ = -1;
  out_.clear(), sent_ = 0, head_.clear();
  // Never inside the caller; and kept until it's said.
  loop_.post([s = shared_from_this()] {
    s->state_ = Closed;
    if (s->web_) {
      WebServer *const w = s->web_;
      s->web_ = nullptr;
      w->waiting_.erase(s);
    }
    const auto fn = std::move(s->onClose);
    s->onClose = nullptr, s->onOpen = nullptr, s->onMessage = nullptr, s->onData = nullptr;
    if (fn) fn(s->closeCode_, s->closeReason_);
  });
}
void WebSocket::terminate() {
  if (state_ == Open) state_ = Closing;
  gone("");
}

// ---- HTTP, up to the WebSocket ----

void WebSocket::head() {
  const size_t end = head_.find("\r\n\r\n");
  if (end == std::string::npos ? head_.size() > kHead : end > kHead) return server_ ? answer(431, "Request Header Fields Too Large") : gone("bad answer");
  if (end == std::string::npos) return;
  Request r;
  size_t at = 0;
  const auto line = [&] {
    const size_t e = head_.find("\r\n", at);
    const std::string l = head_.substr(at, e - at);
    at = e + 2;
    return l;
  };
  const std::string first = line();
  bool bad = false;
  while (at < end + 2) {
    const std::string l = line();
    const size_t c = l.find(':');
    if (c == std::string::npos || c == 0 || l.find_first_of(" \t") < c || l.find_first_of(std::string_view("\0\r\n", 3)) != std::string::npos) { bad = true; break; }
    std::string v = l.substr(c + 1);
    v.erase(0, std::min(v.find_first_not_of(" \t"), v.size()));
    v.erase(v.find_last_not_of(" \t") + 1);
    r.headers.emplace_back(lower(l.substr(0, c)), v);
  }
  const std::string rest = head_.substr(end + 4);
  if (!server_) {
    const std::string *a = r.header("sec-websocket-accept"), *u = r.header("upgrade");
    if (bad || first.compare(0, 13, "HTTP/1.1 101 ") != 0 || !a || *a != accepts(key_) || !u || lower(*u) != "websocket" || r.header("sec-websocket-extensions")) return gone("Unexpected server response");
    return opened(rest);
  }
  const size_t a = first.find(' '), b = first.rfind(' ');
  if (bad || a == std::string::npos || b == a || a == 0 || first.compare(b, 8, " HTTP/1.") != 0) return answer(400, "Bad Request");
  r.method = first.substr(0, a), r.path = first.substr(a + 1, b - a - 1);
  const std::string *c = r.header("connection");
  if (!r.header("upgrade") || !c || lower(*c).find("upgrade") == std::string::npos) return web_ && web_->onHttp ? hand() : answer(404, "Not Found");
  upgrade(r);
  if (state_ == Open) opened(rest);
}

// Not ours to talk on any more: the connection goes on as plain HTTPS.
void WebSocket::hand() {
  WebServer *const w = web_;
  dead_ = true, state_ = Closed, web_ = nullptr;
  loop_.cancel(timer_);
  timer_ = 0;
  loop_.unwatch(fd_);
  Handed h{std::move(ssl_), fd_, std::move(head_)};
  fd_ = -1;
  w->waiting_.erase(shared_from_this());
  w->onHttp(std::move(h));
}

void WebSocket::upgrade(const Request &r) {
  const std::string *key = r.header("sec-websocket-key"), *v = r.header("sec-websocket-version");
  if (r.method != "GET") return answer(405, "Method Not Allowed", "Invalid HTTP method", "Allow: GET\r\n");
  if (lower(*r.header("upgrade")) != "websocket") return answer(400, "Bad Request", "Invalid Upgrade header");
  if (!key || !wsKey(*key)) return answer(400, "Bad Request", "Missing or invalid Sec-WebSocket-Key header");
  if (!v || (*v != "13" && *v != "8")) return answer(400, "Bad Request", "Missing or invalid Sec-WebSocket-Version header", "Sec-WebSocket-Version: 13, 8\r\n");
  write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accepts(*key) + "\r\n\r\n");
  if (!dead_) state_ = Open;
}

void WebSocket::opened(std::string rest) {
  loop_.cancel(timer_);
  timer_ = 0;
  state_ = Open, upgraded_ = true;
  std::string().swap(head_);
  if (web_) {
    WebServer *const w = web_;
    web_ = nullptr;
    w->waiting_.erase(shared_from_this());
    if (w->onSocket) w->onSocket(shared_from_this());
  } else if (onOpen) onOpen();
  if (!rest.empty() && !dead_) {
    if (onData) onData();
    frames_.feed(rest);
  }
}

void WebSocket::answer(int status, const char *text, const std::string &body, const char *extra) {
  std::string o = "HTTP/1.1 " + std::to_string(status) + " " + text + "\r\nConnection: close\r\n";
  if (!body.empty()) o += "Content-Type: text/html\r\n";
  write(o + "Content-Length: " + std::to_string(body.size()) + "\r\n" + extra + "\r\n" + body);
  finish();
}

// ---- goodbye ----

void WebSocket::send(std::string_view text) {
  if (state_ == Open) write(Frames::frame(1, text, !server_));
}
void WebSocket::ping() {
  if (state_ == Open) write(Frames::frame(9, {}, !server_));
}

void WebSocket::close(int code, std::string_view reason) {
  if (state_ == Closed || dead_) return;
  if (state_ == Connecting) return gone("WebSocket was closed before the connection was established");
  if (state_ == Closing) return closeSent_ && closeSeen_ ? finish() : void();
  state_ = Closing;
  std::string b;
  if (code != 1005) b += char(code >> 8), b += char(code), b.append(reason.substr(0, 123));
  write(Frames::frame(8, b, !server_));
  closeSent_ = true;
  if (dead_) return;
  loop_.cancel(timer_);
  timer_ = loop_.after(kCloseMs, [me = weak_from_this()] { if (const auto s = me.lock()) s->gone(""); });
  if (closeSeen_) finish();
}
void WebSocket::finish() {
  if (ending_ || dead_) return;
  ending_ = true;
  if (!timer_) timer_ = loop_.after(kCloseMs, [me = weak_from_this()] { if (const auto s = me.lock()) s->gone(""); });
  flush();
}

// ---- the server ----

WebServer::WebServer(Loop &loop, const std::string &keyPem, const std::string &certPem, size_t max) : loop_(loop), max_(max), ctx_(SSL_CTX_new(TLS_server_method()), SslFree()) {
  const std::unique_ptr<BIO, decltype(&BIO_free)> k(BIO_new_mem_buf(keyPem.data(), int(keyPem.size())), BIO_free), c(BIO_new_mem_buf(certPem.data(), int(certPem.size())), BIO_free);
  const std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)> key(PEM_read_bio_PrivateKey(k.get(), nullptr, nullptr, nullptr), EVP_PKEY_free);
  const std::unique_ptr<X509, decltype(&X509_free)> cert(PEM_read_bio_X509(c.get(), nullptr, nullptr, nullptr), X509_free);
  if (!ctx_ || !key || !cert || SSL_CTX_use_certificate(ctx_.get(), cert.get()) != 1 || SSL_CTX_use_PrivateKey(ctx_.get(), key.get()) != 1) throw std::runtime_error("the certificate can't be used");
  SSL_CTX_set_min_proto_version(ctx_.get(), TLS1_2_VERSION);
  SSL_CTX_set_options(ctx_.get(), SSL_OP_NO_RENEGOTIATION | SSL_OP_CIPHER_SERVER_PREFERENCE);
  SSL_CTX_set_mode(ctx_.get(), SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER | SSL_MODE_RELEASE_BUFFERS);
  static const unsigned char id[] = "twindesk";
  SSL_CTX_set_session_id_context(ctx_.get(), id, sizeof id - 1);
}
WebServer::~WebServer() {
  close();
  onSocket = nullptr, onSecure = nullptr;
  for (const auto &[fd, timer] : silent_) loop_.cancel(timer), loop_.unwatch(fd), net::close(fd);
  const auto l = std::move(waiting_);
  waiting_.clear();
  for (const auto &s : l) s->web_ = nullptr, s->terminate();
}

bool WebServer::listen(int port) {
  close();
  const int fd = net::socket(AF_INET, SOCK_STREAM);
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port)), a.sin_addr.s_addr = htonl(INADDR_ANY);
  if (fd >= 0) net::rebind(fd);
  if (fd < 0 || bind(fd, reinterpret_cast<sockaddr *>(&a), sizeof a) != 0 || ::listen(fd, 511) != 0) {
    error_ = code(net::error());
    if (fd >= 0) net::close(fd);
    return false;
  }
  socklen_t n = sizeof a;
  getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n);
  net::nonblock(fd);
  fd_ = fd, port_ = ntohs(a.sin_port), error_.clear();
  loop_.watch(fd, false, [this](bool, bool) { accept(); });
  return true;
}
void WebServer::close() {
  loop_.cancel(pause_);
  pause_ = 0;
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
  fd_ = -1;
}

void WebServer::accept() {
  for (int k = 0; k < 64; k++) {
    const int fd = net::accept(fd_);
    if (fd < 0) {
      if (const int e = net::error(); e == EMFILE || e == ENFILE || e == ENOBUFS || e == ENOMEM) { // no room now: not asked again at once
        loop_.want(fd_, false, false);
        pause_ = loop_.after(200, [this] { pause_ = 0, loop_.want(fd_, true, false); });
      }
      return;
    }
    take(fd);
  }
}
void WebServer::take(int fd) {
  nonblocking(fd);
  if (!onRelay) return secure(fd);
  silent_[fd] = loop_.after(kFirstMs, [this, fd] { silent_.erase(fd), loop_.unwatch(fd), net::close(fd); });
  loop_.watch(fd, false, [this, fd](bool, bool) { first(fd); });
}
void WebServer::first(int fd) {
  uint8_t b = 0;
  const ssize_t n = net::recv(fd, &b, 1, MSG_PEEK);
  if (n < 0 && net::again(net::error())) return;
  loop_.cancel(silent_[fd]);
  silent_.erase(fd), loop_.unwatch(fd);
  if (n <= 0 || (b < 2 && !onRelay)) net::close(fd);
  else if (b < 2) onRelay(fd);
  else secure(fd);
}
void WebServer::secure(int fd) {
  const auto s = std::make_shared<WebSocket>(loop_, ctx_, fd, true, max_);
  sockaddr_storage a{};
  socklen_t n = sizeof a;
  if (getpeername(fd, reinterpret_cast<sockaddr *>(&a), &n) == 0) std::tie(s->address, s->remotePort) = name(a);
  s->web_ = this;
  waiting_.insert(s);
  s->timer_ = loop_.after(kHeadMs, [me = s->weak_from_this()] { if (const auto s = me.lock()) s->gone("ETIMEDOUT"); });
  s->start();
}

} // namespace td
