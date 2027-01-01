// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "webserver.h"
#include "js.h"
#include "net.h"
#include "places.h"
#include <openssl/pem.h>
#include <openssl/sha.h>

namespace td {
namespace {

constexpr size_t kMax = 4 * 1024 * 1024; // of one message
constexpr int kKeepMs = 30000, kGoodbyeMs = 30000;

std::string localOf(int fd) {
  sockaddr_in a{};
  socklen_t n = sizeof a;
  char b[INET_ADDRSTRLEN] = "";
  return getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n) == 0 && a.sin_family == AF_INET && inet_ntop(AF_INET, &a.sin_addr, b, sizeof b) ? b : "";
}
std::string text(const Request &r, const char *name) {
  const std::string *h = r.header(name);
  return h ? *h : "";
}

} // namespace

// ---- one page's socket ----

WebSock::WebSock(Loop &loop, std::shared_ptr<Wire> wire, size_t max)
    : loop_(loop), wire_(std::move(wire)), frames_(true, max, {
        [this](std::string &&m, bool binary) { if (onMessage && !binary) onMessage(std::move(m)); },
        [this](std::string &&m) { if (state_ == 1) wire_->write(Frames::frame(10, m, false)); },
        [this](std::string &&) { if (onPong) onPong(); },
        [this](int code, std::string &&) { close(code == 1005 ? 0 : code), wire_->end(); }, // both have said it
        [this](int code, const std::string &) { close(code), wire_->end(); }}) {}

void WebSock::start(const std::string &first) {
  const auto me = weak_from_this();
  wire_->onDrain = nullptr;
  wire_->onData = [me](std::string_view b) { if (const auto s = me.lock(); s && s->state_ != 3) s->frames_.feed(b); };
  wire_->onClose = [me](const std::string &) { if (const auto s = me.lock()) s->over(); };
  wire_->write(first);
}
void WebSock::send(std::string_view t) {
  if (state_ == 1) wire_->write(Frames::frame(1, t, false));
}
void WebSock::ping() {
  if (state_ == 1) wire_->write(Frames::frame(9, {}, false));
}
void WebSock::close(int code, std::string_view reason) {
  if (said_ || state_ == 3) return;
  said_ = true, state_ = 2;
  wire_->write(Frames::frame(8, code ? std::string{char(code >> 8), char(code)} + std::string(reason) : std::string(), false));
  timer_ = loop_.after(kGoodbyeMs, [me = weak_from_this()] { if (const auto s = me.lock()) s->timer_ = 0, s->terminate(); });
}
void WebSock::terminate() {
  if (state_ == 3) return;
  state_ = 2, wire_->destroy();
  loop_.post([me = shared_from_this()] { me->over(); });
}
void WebSock::over() {
  if (state_ == 3) return;
  const auto keep = shared_from_this();
  state_ = 3;
  loop_.cancel(timer_);
  timer_ = 0;
  if (onClose) onClose();
}

// ---- the doors ----

WebSite::~WebSite() = default;

bool WebSite::certificate(const std::string &keyPem, const std::string &certPem, const std::string &caPem) {
  const SslCtx c = tlsServer(keyPem, certPem);
  const std::unique_ptr<BIO, decltype(&BIO_free)> b(BIO_new_mem_buf(caPem.data(), int(caPem.size())), BIO_free);
  const std::unique_ptr<X509, decltype(&X509_free)> ca(PEM_read_bio_X509(b.get(), nullptr, nullptr, nullptr), X509_free);
  if (!c || !ca || SSL_CTX_add1_chain_cert(c.get(), ca.get()) != 1) return false;
  ctx_ = c;
  return true;
}

std::string WebSite::listen(int port, bool secure) {
  auto s = std::make_unique<HttpServer>(loop_, kKeepMs, [this, secure](const Asked &a) { return take(a, secure); }, net_);
  HttpServer *const door = s.get();
  s->onAccept = [this, door, secure](int fd) {
    std::unique_ptr<SSL, SslFree> ssl;
    if (secure) {
      ssl.reset(ctx_ ? SSL_new(ctx_.get()) : nullptr);
      if (!ssl || SSL_set_fd(ssl.get(), fd) != 1) return net::close(fd), void();
      SSL_set_accept_state(ssl.get()); // the first read does the handshake
    }
    Handed h{std::move(ssl), fd, ""};
    h.from = addressOf(fd) + " " + localOf(fd); // both ends, for take()
    door->adopt(std::move(h));
  };
  if (!s->listen(port)) return s->error();
  doors_.push_back(std::move(s));
  return "";
}
void WebSite::close() {
  for (const auto &d : doors_) d->close();
}

bool WebSite::take(const Asked &a, bool secure) {
  const size_t gap = a->from.find(' ');
  const Peer peer{a->from.substr(0, gap), gap == std::string::npos ? "" : a->from.substr(gap + 1), secure};
  const Request &r = a->request;
  if (!r.header("upgrade") || places::lower(text(r, "connection")).find("upgrade") == std::string::npos) return on_.ask(a, peer), true;
  if (!on_.welcome || !on_.welcome(r)) return a->destroy(), true;
  const std::string key = text(r, "sec-websocket-key"), version = text(r, "sec-websocket-version");
  if (r.method != "GET" || places::lower(text(r, "upgrade")) != "websocket" || key.size() != 24 || js::unbase64(key).size() != 16 || (version != "13" && version != "8")) return a->answer(400), true;
  const auto wire = a->leave();
  if (!wire) return true;
  const auto s = std::make_shared<WebSock>(loop_, wire, kMax);
  s->ip = peer.ip, s->local = peer.local, s->secure = secure;
  const std::string all = key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
  unsigned char h[SHA_DIGEST_LENGTH];
  SHA1(reinterpret_cast<const unsigned char *>(all.data()), all.size(), h);
  const std::string yes = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + js::base64({reinterpret_cast<char *>(h), sizeof h}) + "\r\n\r\n";
  loop_.post([this, alive = std::weak_ptr<bool>(alive_), s, yes] { // the server is through with it by then
    if (alive.expired()) return s->wire_->destroy();
    s->start(yes);
    on_.socket(s);
  });
  return true;
}

} // namespace td
