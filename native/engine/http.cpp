// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "http.h"
#include "crypto.h"
#include "net.h"
#include "ownnet.h"
#include <algorithm>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/x509.h>

namespace td {
namespace {

constexpr size_t kHead = 16 * 1024, kTurn = 1 << 20;
constexpr int kHeadMs = 60000, kIdleMs = 30000, kEndMs = 5000;
const char *const kStopped = "the transfer stopped";

std::string lower(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
bool number(const std::string &s, uint64_t &v) { // a length: digits, and no more than a double holds
  if (s.empty() || s.size() > 16 || s.find_first_not_of("0123456789") != std::string::npos) return false;
  v = std::stoull(s);
  return v <= (uint64_t(1) << 53);
}
bool says(const Request &r, std::string_view name, const char *word) { // one of the words of a header
  const std::string *h = r.header(name);
  if (!h) return false;
  const std::string l = lower(*h);
  for (size_t at = 0; at <= l.size();) {
    const size_t e = std::min(l.find(',', at), l.size());
    const size_t a = l.find_first_not_of(" \t", at);
    std::string w = a < e ? l.substr(a, e - a) : "";
    w.erase(w.find_last_not_of(" \t") + 1);
    if (w == word) return true;
    at = e + 1;
  }
  return false;
}

enum Found { Bad, Short, Head };
// The head at the start of b, and b after it. A header twice becomes one, with a comma.
Found head(std::string_view &b, std::string &first, Request &r) {
  while (b.substr(0, 2) == "\r\n") b.remove_prefix(2);
  const size_t end = b.substr(0, kHead + 4).find("\r\n\r\n");
  if (end == std::string_view::npos) return b.size() > kHead ? Bad : Short;
  size_t at = 0;
  const auto line = [&] {
    const size_t e = b.find("\r\n", at);
    const std::string l(b.substr(at, e - at));
    at = e + 2;
    return l;
  };
  first = line();
  if (first.find_first_of(std::string_view("\0\r\n", 3)) != std::string::npos) return Bad;
  while (at < end + 2) {
    const std::string l = line();
    const size_t c = l.find(':');
    if (c == std::string::npos || c == 0 || l.find_first_of(" \t") < c || l.find_first_of(std::string_view("\0\r\n", 3)) != std::string::npos) return Bad;
    std::string v = l.substr(c + 1);
    v.erase(0, std::min(v.find_first_not_of(" \t"), v.size()));
    v.erase(v.find_last_not_of(" \t") + 1);
    const std::string name = lower(l.substr(0, c));
    const auto x = std::find_if(r.headers.begin(), r.headers.end(), [&](const auto &h) { return h.first == name; });
    if (x == r.headers.end()) r.headers.emplace_back(name, v);
    else x->second += ", " + v;
  }
  b.remove_prefix(end + 4);
  return Head;
}

const char *text(int status) {
  switch (status) {
  case 200: return "OK";
  case 201: return "Created";
  case 202: return "Accepted";
  case 204: return "No Content";
  case 206: return "Partial Content";
  case 207: return "Multi-Status";
  case 301: return "Moved Permanently";
  case 302: return "Found";
  case 303: return "See Other";
  case 304: return "Not Modified";
  case 400: return "Bad Request";
  case 401: return "Unauthorized";
  case 403: return "Forbidden";
  case 404: return "Not Found";
  case 405: return "Method Not Allowed";
  case 409: return "Conflict";
  case 410: return "Gone";
  case 411: return "Length Required";
  case 412: return "Precondition Failed";
  case 413: return "Payload Too Large";
  case 415: return "Unsupported Media Type";
  case 416: return "Range Not Satisfiable";
  case 421: return "Misdirected Request";
  case 423: return "Locked";
  case 429: return "Too Many Requests";
  case 431: return "Request Header Fields Too Large";
  case 500: return "Internal Server Error";
  case 501: return "Not Implemented";
  case 502: return "Bad Gateway";
  case 503: return "Service Unavailable";
  case 507: return "Insufficient Storage";
  default: return "Status";
  }
}

const SslCtx &client() {
  static const SslCtx ctx = [] {
    SslCtx c(SSL_CTX_new(TLS_client_method()), SslFree());
    SSL_CTX_set_min_proto_version(c.get(), TLS1_2_VERSION);
    SSL_CTX_set_verify(c.get(), SSL_VERIFY_NONE, nullptr); // self-signed; the fingerprint is what's checked
    SSL_CTX_set_session_cache_mode(c.get(), SSL_SESS_CACHE_OFF); // a resumed one has no certificate to look at
    SSL_CTX_set_mode(c.get(), SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER | SSL_MODE_RELEASE_BUFFERS);
    return c;
  }();
  return ctx;
}

} // namespace

SslCtx tlsServer(const std::string &keyPem, const std::string &certPem) { // as WebServer's
  const std::unique_ptr<BIO, decltype(&BIO_free)> k(BIO_new_mem_buf(keyPem.data(), int(keyPem.size())), BIO_free), c(BIO_new_mem_buf(certPem.data(), int(certPem.size())), BIO_free);
  const std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)> key(PEM_read_bio_PrivateKey(k.get(), nullptr, nullptr, nullptr), EVP_PKEY_free);
  const std::unique_ptr<X509, decltype(&X509_free)> cert(PEM_read_bio_X509(c.get(), nullptr, nullptr, nullptr), X509_free);
  const SslCtx ctx(SSL_CTX_new(TLS_server_method()), SslFree());
  if (!ctx || !key || !cert || SSL_CTX_use_certificate(ctx.get(), cert.get()) != 1 || SSL_CTX_use_PrivateKey(ctx.get(), key.get()) != 1) return nullptr;
  SSL_CTX_set_min_proto_version(ctx.get(), TLS1_2_VERSION);
  SSL_CTX_set_options(ctx.get(), SSL_OP_NO_RENEGOTIATION | SSL_OP_CIPHER_SERVER_PREFERENCE);
  SSL_CTX_set_mode(ctx.get(), SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER | SSL_MODE_RELEASE_BUFFERS);
  static const unsigned char id[] = "twindesk";
  SSL_CTX_set_session_id_context(ctx.get(), id, sizeof id - 1);
  return ctx;
}
std::string addressOf(int fd) {
  sockaddr_storage a{};
  socklen_t n = sizeof a;
  char b[INET6_ADDRSTRLEN] = "";
  if (getpeername(fd, reinterpret_cast<sockaddr *>(&a), &n) != 0) return "";
  if (a.ss_family == AF_INET) inet_ntop(AF_INET, &reinterpret_cast<sockaddr_in *>(&a)->sin_addr, b, sizeof b);
  else if (a.ss_family == AF_INET6) inet_ntop(AF_INET6, &reinterpret_cast<sockaddr_in6 *>(&a)->sin6_addr, b, sizeof b);
  return b;
}

// ---- a connection's bytes ----

Wire::Wire(Loop &loop, std::unique_ptr<SSL, SslFree> ssl, int fd, bool open) : loop_(loop), ssl_(std::move(ssl)), fd_(fd), open_(open) {}
Wire::~Wire() {
  loop_.cancel(timer_);
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
}

std::shared_ptr<Wire> Wire::dial(Loop &loop, Net *net, const std::string &address, int port, bool tls) {
  sockaddr_storage a{};
  socklen_t n = 0;
  if (auto *x = reinterpret_cast<sockaddr_in *>(&a); inet_pton(AF_INET, address.c_str(), &x->sin_addr) == 1) x->sin_family = AF_INET, x->sin_port = htons(uint16_t(port)), n = sizeof *x;
  else if (auto *y = reinterpret_cast<sockaddr_in6 *>(&a); inet_pton(AF_INET6, address.c_str(), &y->sin6_addr) == 1) y->sin6_family = AF_INET6, y->sin6_port = htons(uint16_t(port)), n = sizeof *y;
  const int fd = n && port > 0 && port < 65536 ? net::socket(a.ss_family, SOCK_STREAM) : -1;
  const int e = net::error();
  std::unique_ptr<SSL, SslFree> ssl;
  if (fd >= 0) {
    nonblock(fd);
    if (tls && (ssl.reset(SSL_new(client().get())), ssl)) SSL_set_fd(ssl.get(), fd), SSL_set_connect_state(ssl.get());
  }
  auto w = std::make_shared<Wire>(net ? *net->loop() : loop, std::move(ssl), fd, false);
  w->connecting_ = true;
  if (fd < 0) w->error = n && port > 0 && port < 65536 ? netError(e) : "EINVAL";
  else if (tls && !w->ssl_) w->error = "no TLS";
  else {
    if (const uint32_t from = net::ways().session(address)) net::startFrom(fd, from); // as its session went
    if (net::connect(fd, reinterpret_cast<sockaddr *>(&a), n) != 0 && !net::pending(net::error())) w->error = netError(net::error());
  }
  return apart(loop, net, std::move(w));
}

void Wire::start() {
  const auto me = weak_from_this();
  loop_.watch(fd_, connecting_, [me](bool, bool) { if (const auto s = me.lock()) s->ready(); });
  wants();
  if (open_) soon(); // TLS may hold some that poll doesn't see
}

void Wire::soon() {
  if (soon_ || dead_) return;
  soon_ = true;
  loop_.post([me = weak_from_this()] {
    if (const auto s = me.lock()) s->soon_ = false, s->ready();
  });
}

void Wire::wants() {
  if (dead_ || fd_ < 0) return;
  loop_.want(fd_, !connecting_ && !theirs_ && (!open_ || !paused_ || readForWrite_), connecting_ || writeForRead_ || (open_ && waiting_ && !readForWrite_));
}

void Wire::ready() {
  const auto keep = shared_from_this();
  if (dead_) return;
  if (connecting_) {
    if (const int e = net::failed(fd_)) return gone(netError(e));
    connecting_ = false;
  }
  if (!open_) {
    if (ssl_) {
      ERR_clear_error();
      net::clear();
      const int r = SSL_do_handshake(ssl_.get());
      if (r != 1) {
        const int e = SSL_get_error(ssl_.get(), r);
        writeForRead_ = e == SSL_ERROR_WANT_WRITE;
        if (e == SSL_ERROR_WANT_READ || e == SSL_ERROR_WANT_WRITE) return wants();
        return gone(e == SSL_ERROR_SYSCALL && net::error() ? netError(net::error()) : "TLS handshake failed");
      }
    }
    open_ = true, writeForRead_ = false, still_ = 0;
    if (onOpen) onOpen();
    if (dead_) return;
  }
  readForWrite_ = writeForRead_ = false;
  readSome();
  if (dead_) return;
  const size_t was = waiting_;
  flush();
  if (!dead_ && was && waiting_ < was && onDrain) onDrain();
}

void Wire::readSome() {
  char b[16384];
  for (size_t total = 0; !dead_ && !paused_ && !theirs_;) {
    if (total >= kTurn) return soon();
    int n;
    net::clear();
    if (ssl_) {
      ERR_clear_error();
      n = SSL_read(ssl_.get(), b, sizeof b);
      if (n <= 0) {
        const int e = SSL_get_error(ssl_.get(), n);
        if (e == SSL_ERROR_WANT_READ) return wants();
        if (e == SSL_ERROR_WANT_WRITE) return writeForRead_ = true, wants();
        if (e == SSL_ERROR_ZERO_RETURN && half()) return;
        return gone(e == SSL_ERROR_ZERO_RETURN ? "" : e == SSL_ERROR_SYSCALL && net::error() ? netError(net::error()) : "socket hang up");
      }
    } else {
      n = int(net::recv(fd_, b, sizeof b));
      if (n < 0 && net::error() == EINTR) continue;
      if (n < 0 && net::again(net::error())) return wants();
      if (!n && half()) return;
      if (n <= 0) return gone(n ? netError(net::error()) : "");
    }
    total += size_t(n), still_ = 0;
    if ((!ending_ || onHalf) && onData) onData({b, size_t(n)});
  }
}
bool Wire::half() {
  if (!onHalf) return false;
  theirs_ = true;
  if (!ending_) onHalf();
  if (!dead_) ending_ && out_.empty() ? gone("") : wants();
  return true;
}

void Wire::write(std::string b) {
  if (dead_ || ending_ || b.empty()) return;
  waiting_ += b.size();
  out_.push_back(std::move(b));
  if (open_) flush();
}

void Wire::flush() {
  while (!out_.empty()) {
    const std::string &b = out_.front();
    const size_t left = std::min<size_t>(b.size() - at_, 1 << 20);
    int n;
    net::clear();
    if (ssl_) {
      ERR_clear_error();
      n = SSL_write(ssl_.get(), b.data() + at_, int(left));
      if (n <= 0) {
        const int e = SSL_get_error(ssl_.get(), n);
        if (e == SSL_ERROR_WANT_READ || e == SSL_ERROR_WANT_WRITE) return readForWrite_ = e == SSL_ERROR_WANT_READ, wants();
        return gone(e == SSL_ERROR_SYSCALL && net::error() ? netError(net::error()) : "EPIPE");
      }
    } else {
      n = int(net::send(fd_, b.data() + at_, left));
      if (n < 0 && net::error() == EINTR) continue;
      if (n < 0 && net::full(net::error())) return wants();
      if (n <= 0) return gone(netError(net::error()));
    }
    at_ += size_t(n), waiting_ -= size_t(n), still_ = 0;
    if (at_ == b.size()) out_.pop_front(), at_ = 0;
  }
  if (ending_ && open_) {
    ERR_clear_error();
    if (ssl_) SSL_shutdown(ssl_.get());
    net::half(fd_);
    if (theirs_) return gone("");
  }
  wants();
}

void Wire::pause(bool on) {
  if (paused_ == on || dead_) return;
  paused_ = on;
  if (!on) soon();
  wants();
}

void Wire::end() {
  if (ending_ || dead_) return;
  ending_ = true;
  if (!onHalf) paused_ = false, idle(kEndMs);
  if (open_) flush();
  soon();
}

void Wire::idle(int ms) {
  if (dead_) return;
  loop_.cancel(timer_);
  timer_ = 0, still_ = 0, idle_ = ms;
  if (ms) tick();
}
void Wire::tick() {
  timer_ = loop_.after(std::max(idle_ / 4, 1), [me = weak_from_this()] {
    const auto s = me.lock();
    if (!s) return;
    s->timer_ = 0;
    if (++s->still_ >= 4) s->gone("stalled");
    else s->tick();
  });
}

void Wire::gone(const std::string &why) {
  if (dead_) return;
  destroy();
  loop_.post([s = shared_from_this(), why] {
    if (s->onClose) s->onClose(why);
  });
}
void Wire::destroy() {
  if (dead_) return;
  dead_ = true;
  loop_.cancel(timer_);
  timer_ = 0;
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
  fd_ = -1;
  out_.clear(), waiting_ = at_ = 0;
}

std::string Wire::fingerprint() const {
  if (!ssl_) return "";
  std::unique_ptr<X509, decltype(&X509_free)> c(SSL_get1_peer_certificate(ssl_.get()), X509_free);
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  return c && X509_digest(c.get(), EVP_sha256(), h, &n) ? toHex({reinterpret_cast<char *>(h), n}) : "";
}

std::string Wire::certificate() const {
  if (!ssl_) return "";
  std::unique_ptr<X509, decltype(&X509_free)> c(SSL_get1_peer_certificate(ssl_.get()), X509_free);
  unsigned char *b = nullptr;
  const int n = c ? i2d_X509(c.get(), &b) : 0;
  std::string o(n > 0 ? reinterpret_cast<char *>(b) : "", n > 0 ? size_t(n) : 0);
  OPENSSL_free(b);
  return o;
}

// ---- one that's on another thread ----

// The near end. What the far one says is gathered in a box and told here in one go, in the order it was: open, written
// bytes gone, bytes, closed. It reads on only while less than kBox of what it read waits here, so a main thread that's
// busy costs no memory.
class Wire::Far final : public Wire {
public:
  Far(Loop &loop, Net &net, std::shared_ptr<Wire> wire) : Wire(loop, nullptr, -1, wire->open_), home_(loop), net_(net.loop()), line_(std::make_shared<Line>()) {
    error = wire->error;
    line_->home = &loop, line_->wire = std::move(wire);
  }
  ~Far() override {
    home_.cancel(late_);
    Loop &l = *net_;
    l.post([line = std::move(line_)] { line->wire->destroy(); }); // the last of it goes there too
  }

  void start() override {
    line_->mine = std::static_pointer_cast<Far>(shared_from_this());
    there([](const std::shared_ptr<Line> &line) {
      Wire &w = *line->wire;
      const std::weak_ptr<Line> me = line;
      w.onOpen = [me] {
        const auto l = me.lock();
        if (!l) return;
        std::string fp = l->wire->fingerprint();
        l->say([&](Box &b) { b.open = true, b.fp = std::move(fp); });
      };
      w.onDrain = [me] { if (const auto l = me.lock()) l->drained(); };
      w.onData = [me](std::string_view d) {
        const auto l = me.lock();
        if (!l) return;
        l->unread += d.size();
        if (l->unread >= kBox) l->pause();
        l->say([&](Box &b) { b.data.append(d); });
      };
      w.onClose = [me](const std::string &why) {
        if (const auto l = me.lock()) l->say([&](Box &b) { b.closed = true, b.why = why; });
      };
      w.start();
    });
  }
  void write(std::string b) override {
    if (over_ || ending_ || b.empty()) return;
    waiting_ += b.size();
    there([b = std::move(b)](const std::shared_ptr<Line> &l) mutable {
      l->written += b.size();
      l->wire->write(std::move(b));
      l->drained();
    });
  }
  size_t waiting() const override { return waiting_; }
  void pause(bool on) override {
    if (paused_ == on || over_) return;
    paused_ = on;
    there([on](const std::shared_ptr<Line> &l) { l->held = on, l->pause(); });
    if (!on) home_.post([me = weak_from_this()] { if (const auto s = me.lock()) static_cast<Far &>(*s).told(); });
  }
  void idle(int ms) override {
    if (over_) return;
    idle_ = ms;
    there([ms](const std::shared_ptr<Line> &l) { l->wire->idle(ms); });
  }
  void end() override {
    if (ending_ || over_) return;
    ending_ = true, paused_ = false;
    there([](const std::shared_ptr<Line> &l) { l->held = false, l->wire->end(); });
  }
  void destroy() override {
    if (over_) return;
    over_ = true, waiting_ = 0;
    home_.cancel(late_);
    late_ = 0;
    in_.clear();
    there([](const std::shared_ptr<Line> &l) { l->wire->destroy(); });
  }
  std::string fingerprint() const override { return fp_; }

private:
  static constexpr size_t kBox = 1 << 20, kPiece = 64 * 1024;
  struct Box { // from there to here, under the lock
    bool open = false, closed = false, posted = false;
    std::string fp, data, why;
    size_t gone = 0;
  };
  struct Line { // the far end; but for the box, only on its thread
    Loop *home = nullptr;
    std::weak_ptr<Far> mine;
    std::shared_ptr<Wire> wire;
    size_t written = 0, unread = 0; // written: not told yet that it's gone
    bool held = false;
    std::mutex lock;
    Box box;

    void pause() { wire->pause(held || unread >= kBox); }
    void drained() {
      const size_t left = wire->waiting();
      if (left >= written) return;
      say([n = written - left](Box &b) { b.gone += n; });
      written = left;
    }
    template <class F> void say(F &&fill) {
      {
        std::lock_guard<std::mutex> g(lock);
        fill(box);
        if (box.posted) return;
        box.posted = true;
      }
      home->post([n = mine] { if (const auto s = n.lock()) s->look(); });
    }
  };

  template <class F> void there(F &&fn) {
    net_->post([line = line_, fn = std::make_shared<std::decay_t<F>>(std::forward<F>(fn))] { (*fn)(line); });
  }

  void look() {
    Box b;
    {
      std::lock_guard<std::mutex> g(line_->lock);
      std::swap(b, line_->box);
    }
    if (over_) return;
    const auto keep = shared_from_this();
    if (b.open) {
      fp_ = std::move(b.fp);
      if (onOpen) onOpen();
      if (over_) return;
    }
    if (b.gone) {
      waiting_ -= std::min(waiting_, b.gone);
      if (onDrain) onDrain();
      if (over_) return;
    }
    if (in_.empty()) in_ = std::move(b.data);
    else in_ += b.data;
    if (b.closed) closed_ = true, why_ = std::move(b.why);
    told();
  }
  // What's read, in pieces, while they take it; then that it's closed. Who is behind hears that once it has the rest,
  // as it would if we read no further; one that never goes on hears it after its time.
  void told() {
    const auto keep = shared_from_this();
    if (over_ || telling_) return;
    telling_ = true;
    const std::string all = std::move(in_); // theirs to look at, whatever they do to us
    in_.clear();
    size_t at = 0;
    while (at < all.size() && !over_ && (ending_ || !paused_)) {
      const size_t n = ending_ ? all.size() - at : std::min(kPiece, all.size() - at);
      at += n;
      if (!ending_ && onData) onData(std::string_view(all).substr(at - n, n));
    }
    telling_ = false;
    if (over_) return;
    in_ = all.substr(at);
    if (at) {
      there([at](const std::shared_ptr<Line> &l) { l->unread -= at, l->pause(); });
    }
    if (!closed_) return;
    if (!in_.empty() && why_ != "stalled") {
      if (idle_ && !late_) late_ = home_.after(idle_, [this] { late_ = 0, in_.clear(), told(); });
      return;
    }
    over_ = true, waiting_ = 0;
    home_.cancel(late_);
    late_ = 0;
    if (onClose) onClose(why_);
  }

  Loop &home_;
  const std::shared_ptr<Loop> net_;
  std::shared_ptr<Line> line_;
  std::string in_, fp_, why_; // in_: read, not told yet
  size_t waiting_ = 0;
  int idle_ = 0, late_ = 0;
  bool over_ = false, paused_ = false, ending_ = false, closed_ = false, telling_ = false;
};

std::shared_ptr<Wire> Wire::apart(Loop &loop, Net *net, std::shared_ptr<Wire> w) {
  if (!net) return w;
  return std::make_shared<Far>(loop, *net, std::move(w));
}
std::shared_ptr<Wire> Wire::take(Loop &loop, Net *net, std::unique_ptr<SSL, SslFree> ssl, int fd) {
  return apart(loop, net, std::make_shared<Wire>(net ? *net->loop() : loop, std::move(ssl), fd, true));
}

// ---- bodies ----

bool Body::from(const Request &r, bool answer, int status) {
  how_ = None, left_ = 0, part_ = 0, trailer_ = 0, done_ = true;
  line_.clear();
  const std::string *te = r.header("transfer-encoding"), *cl = r.header("content-length");
  uint64_t n = 0;
  if ((cl && !number(*cl, n)) || (te && (cl || lower(*te) != "chunked"))) return false; // both, or two lengths: someone's trick
  if (answer && (status == 204 || status == 304)) return true;
  if (te) how_ = Chunked, done_ = false;
  else if (cl) how_ = Length, left_ = n, done_ = !n;
  else if (answer) how_ = Rest, done_ = false;
  return true;
}

bool Body::feed(std::string_view &b, const std::function<bool(std::string_view)> &sink) {
  while (!done_ && !b.empty()) {
    if (how_ == Rest || how_ == Length || part_ == 1) {
      const std::string_view d = b.substr(0, how_ == Rest ? b.size() : size_t(std::min<uint64_t>(left_, b.size())));
      b.remove_prefix(d.size());
      if (how_ != Rest) left_ -= d.size();
      if (how_ == Length) done_ = !left_;
      if (how_ == Chunked && !left_) part_ = 2;
      if (!sink(d)) return true;
      continue;
    }
    const size_t e = b.find('\n');
    line_.append(b.substr(0, e));
    b.remove_prefix(e == std::string_view::npos ? b.size() : e + 1);
    if (line_.size() > kHead || (trailer_ += part_ == 3 ? 1 : 0) > kHead) return false;
    if (e == std::string_view::npos) return true;
    if (line_.empty() || line_.back() != '\r') return false;
    line_.pop_back();
    const std::string l = std::move(line_);
    line_.clear();
    if (part_ == 0) {
      const std::string size = l.substr(0, l.find_first_of("; \t"));
      if (size.empty() || size.size() > 13 || size.find_first_not_of("0123456789abcdefABCDEF") != std::string::npos) return false;
      left_ = std::stoull(size, nullptr, 16);
      part_ = left_ ? 1 : 3;
    } else if (part_ == 2) {
      if (!l.empty()) return false;
      part_ = 0;
    } else if (l.empty()) done_ = true;
  }
  return true;
}

// ---- a request and its answer ----

void Exchange::write(std::string b) {
  if (over_ || finished_ || !wire_) return;
  if (!head_.empty()) head_ += b, b = std::move(head_), head_.clear();
  begun_ = true;
  wire_->write(std::move(b));
}
void Exchange::finish() {
  if (over_ || finished_ || !wire_) return;
  write("");
  finished_ = true;
  finished();
}
void Exchange::pause(bool on) {
  if (over_ || paused_ == on) return;
  paused_ = on;
  if (on) wire_ ? wire_->pause(true) : void();
  else resumed();
}
void Exchange::idle(int ms) {
  idleMs_ = ms;
  if (wire_) wire_->idle(ms);
}
void Exchange::destroy() {
  if (over_) return;
  const auto keep = shared_from_this();
  over_ = true;
  dropped();
  wire_ = nullptr;
}

// ---- the server ----

void HttpServer::Asked::head(int status, uint64_t length, const std::string &lines) {
  head_ = "HTTP/1.1 " + std::to_string(status) + " " + text(status) + "\r\n" + (!lines.empty() ? lines : length ? "Content-Type: application/octet-stream\r\n" : "") + "Content-Length: " + std::to_string(length) + "\r\n";
  const auto c = conn_.lock();
  if (!keep_ || !c || !c->home) head_ += "Connection: close\r\n\r\n";
  else head_ += "Connection: keep-alive\r\nKeep-Alive: timeout=" + std::to_string(c->home->keepMs_ / 1000) + "\r\n\r\n";
}
void HttpServer::Asked::answer(int status) { head(status, 0), finish(); }
void HttpServer::Asked::start(int status, const std::string &lines) {
  head(status, 0, "X: x\r\n");
  const size_t from = head_.find("X: x\r\n"), to = head_.find("Connection: ", from);
  head_.replace(from, to - from, lines);
}
std::shared_ptr<Wire> HttpServer::Asked::leave() {
  const auto c = conn_.lock();
  if (over_ || !c || !c->home) return nullptr;
  HttpServer &s = *c->home;
  s.loop_.cancel(c->timer);
  c->home = nullptr, c->now = nullptr, over_ = true;
  s.conns_.erase(c);
  auto w = std::move(wire_);
  wire_ = nullptr;
  w->idle(0); // what it calls stays until its new owner sets it: we may be inside of one
  return w;
}
void HttpServer::Asked::dropped() {
  if (const auto c = conn_.lock(); c && c->home) c->home->drop(c, "");
}
void HttpServer::Asked::resumed() {
  if (const auto c = conn_.lock(); c && c->home) c->home->again(c);
}
void HttpServer::Asked::finished() {
  if (const auto c = conn_.lock(); c && c->home) c->home->loop_.post([w = std::weak_ptr<Conn>(c)] {
    if (const auto c = w.lock(); c && c->home) c->home->sent(c);
  });
}

HttpServer::~HttpServer() {
  closed_ = true;
  loop_.cancel(pause_);
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
  const auto l = std::move(conns_);
  conns_.clear();
  for (const auto &c : l) {
    c->home = nullptr;
    loop_.cancel(c->timer);
    c->wire->destroy();
    if (c->now) c->now->over_ = true, c->now->wire_ = nullptr;
  }
}

void HttpServer::adopt(std::shared_ptr<Wire> wire, std::string bytes, std::string from) {
  const auto c = std::make_shared<Conn>();
  c->home = this, c->wire = std::move(wire), c->from = std::move(from);
  conns_.insert(c);
  const std::weak_ptr<Conn> me = c;
  c->wire->onData = [me](std::string_view b) { if (const auto c = me.lock(); c && c->home) c->home->feed(c, b); };
  c->wire->onDrain = [me] {
    const auto c = me.lock();
    if (!c || !c->home || !c->now) return;
    const auto now = c->now;
    if (!now->finished_ && now->onDrain) now->onDrain();
    if (c->home) c->home->sent(c);
  };
  c->wire->onClose = [me](const std::string &why) { if (const auto c = me.lock(); c && c->home) c->home->drop(c, why); };
  wait(c, kHeadMs);
  c->wire->start();
  if (!bytes.empty()) c->in = std::move(bytes), again(c);
}

bool HttpServer::listen(int port, bool here) {
  const int fd = net::socket(AF_INET, SOCK_STREAM);
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_port = htons(uint16_t(port)), a.sin_addr.s_addr = htonl(here ? INADDR_LOOPBACK : INADDR_ANY);
  if (fd >= 0) net::rebind(fd);
  if (fd < 0 || fd_ >= 0 || bind(fd, reinterpret_cast<sockaddr *>(&a), sizeof a) != 0 || ::listen(fd, 511) != 0) {
    error_ = netError(net::error());
    if (fd >= 0) net::close(fd);
    return false;
  }
  socklen_t n = sizeof a;
  getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n);
  nonblock(fd);
  fd_ = fd, port_ = ntohs(a.sin_port), closed_ = false;
  loop_.watch(fd, false, [this](bool, bool) { accept(); });
  return true;
}
void HttpServer::accept() {
  for (int k = 0; k < 64; k++) {
    const int fd = net::accept(fd_);
    if (fd < 0) {
      if (const int e = net::error(); e == EMFILE || e == ENFILE || e == ENOBUFS || e == ENOMEM) { // no room now: not asked again at once
        loop_.want(fd_, false, false);
        pause_ = loop_.after(200, [this] { pause_ = 0, loop_.want(fd_, true, false); });
      }
      return;
    }
    nonblock(fd);
    if (onAccept) onAccept(fd);
    else adopt(Wire::take(loop_, net_, nullptr, fd), "", "");
  }
}
void HttpServer::close() {
  closed_ = true;
  loop_.cancel(pause_);
  pause_ = 0;
  if (fd_ >= 0) loop_.unwatch(fd_), net::close(fd_);
  fd_ = -1, port_ = 0;
  const auto l = conns_;
  for (const auto &c : l) {
    if (c->now) c->now->keep_ = false;
    else drop(c, "");
  }
}

void HttpServer::wait(const ConnPtr &c, int ms) {
  loop_.cancel(c->timer);
  c->timer = !ms ? 0 : loop_.after(ms, [w = std::weak_ptr<Conn>(c)] {
    if (const auto c = w.lock(); c && c->home) c->timer = 0, c->home->drop(c, "");
  });
}

void HttpServer::drop(const ConnPtr &c, const std::string &why) {
  const auto keep = c;
  c->home = nullptr;
  loop_.cancel(c->timer);
  c->wire->destroy();
  conns_.erase(keep);
  const auto now = std::move(c->now);
  c->now = nullptr;
  if (!now || now->over_) return;
  now->over_ = true, now->wire_ = nullptr;
  if (now->onClosed) now->onClosed(why.empty() ? kStopped : why);
}

void HttpServer::again(const ConnPtr &c) {
  loop_.post([w = std::weak_ptr<Conn>(c)] {
    const auto c = w.lock();
    if (!c || !c->home || c->busy) return;
    const std::string b = std::move(c->in);
    c->in.clear();
    c->home->work(c, b);
  });
}
void HttpServer::feed(const ConnPtr &c, std::string_view b) {
  if (c->in.empty()) return work(c, b);
  std::string all = std::move(c->in);
  c->in.clear();
  all += b;
  work(c, all);
}

void HttpServer::work(const ConnPtr &conn, std::string_view b) {
  const ConnPtr c = conn;
  c->busy = true;
  while (c->home) {
    if (!c->now) {
      if (!next(c, b)) break;
      continue;
    }
    if (c->ended) break; // the next one after our answer
    const AskedPtr now = c->now;
    if (now->paused_) break;
    if (!c->body.feed(b, [&](std::string_view d) {
          if (now->onData) now->onData(d);
          return c->home && !now->paused_;
        })) {
      b = {};
      if (now->finished_ || now->begun_) drop(c, "bad body");
      else { // nothing of ours went: they hear why
        now->over_ = true, now->wire_ = nullptr, c->now = nullptr;
        refuse(c, 400);
        if (now->onClosed) now->onClosed("bad body");
      }
      break;
    }
    if (!c->home || !c->body.done() || now->paused_) break;
    c->ended = true;
    if (now->onEnd) now->onEnd();
    if (c->home) through(c);
  }
  c->busy = false;
  if (!c->home) return;
  c->in.assign(b);
  c->wire->pause(c->now && (c->now->paused_ || !c->in.empty()));
}

// The next request's head. false: not all of it is here, or it was no good.
bool HttpServer::next(const ConnPtr &c, std::string_view &b) {
  if (c->last) return b = {}, false;
  Request r;
  std::string first;
  const Found f = head(b, first, r);
  if (f == Short) {
    if (!b.empty() && !c->begun) c->begun = true, wait(c, kHeadMs);
    return false;
  }
  const size_t m = first.find(' '), u = m == std::string::npos ? m : first.find(' ', m + 1);
  const std::string version = u == std::string::npos ? "" : first.substr(u + 1);
  if (f == Bad || !m || (version != "HTTP/1.1" && version != "HTTP/1.0") || u == m + 1) return b = {}, refuse(c, f == Bad && first.empty() ? 431 : 400), false;
  r.method = first.substr(0, m), r.path = first.substr(m + 1, u - m - 1);
  if (std::any_of(first.begin(), first.end(), [](char x) { return uint8_t(x) < 32 || uint8_t(x) > 126; }) || !c->body.from(r, false, 0)) return b = {}, refuse(c, 400), false;
  wait(c, 0);
  c->begun = false, c->ended = false;
  const auto a = std::make_shared<Asked>();
  a->keep_ = !closed_ && (version == "HTTP/1.1" ? !says(r, "connection", "close") : says(r, "connection", "keep-alive"));
  a->wire_ = c->wire, a->conn_ = c, a->from = c->from;
  a->request = std::move(r);
  c->now = a;
  c->wire->idle(kIdleMs);
  if (says(a->request, "expect", "100-continue")) c->wire->write("HTTP/1.1 100 Continue\r\n\r\n");
  if (!take_(a) && !a->over_) a->answer(404);
  return true;
}
void HttpServer::refuse(const ConnPtr &c, int status) {
  c->last = true;
  c->wire->write("HTTP/1.1 " + std::to_string(status) + " " + text(status) + "\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
  c->wire->end();
}

void HttpServer::sent(const ConnPtr &c) {
  const AskedPtr now = c->now;
  if (!now || !now->finished_ || now->sent_ || c->wire->waiting()) return;
  now->sent_ = true;
  if (now->onSent) now->onSent();
  if (!c->home || c->now != now) return;
  through(c);
  if (c->home && !c->now && !c->busy) again(c);
}
void HttpServer::through(const ConnPtr &c) {
  const AskedPtr now = c->now;
  if (!now || !c->ended || !now->sent_) return;
  now->over_ = true, now->wire_ = nullptr;
  c->now = nullptr;
  c->wire->idle(0);
  if (now->keep_ && !closed_) wait(c, keepMs_);
  else c->last = true, c->wire->end();
}

// ---- the client ----

void HttpClient::Call::dropped() {
  if (const auto c = conn_.lock(); c && c->home) c->home->drop(c, "");
}
void HttpClient::Call::resumed() {
  const auto c = conn_.lock();
  if (!c || !c->home) return;
  c->home->loop_.post([w = std::weak_ptr<Conn>(c)] {
    const auto c = w.lock();
    if (!c || !c->home || !c->now || c->now->paused_) return;
    c->wire->pause(false);
    c->home->feed(c, "");
  });
}

HttpClient::CallPtr HttpClient::request(const std::string &address, int port, const std::string &fp, const std::string &method, const std::string &path, const std::vector<std::pair<std::string, std::string>> &headers) {
  const auto call = std::make_shared<Call>();
  const std::string host = (address.find(':') == std::string::npos ? address : "[" + address + "]") + ":" + std::to_string(port);
  call->bare_ = method == "HEAD";
  call->address_ = address, call->port_ = port, call->fp_ = fp, call->key_ = host + " " + fp;
  call->head_ = method + " " + path + " HTTP/1.1\r\n";
  for (const auto &[k, v] : headers) call->head_ += k + ": " + v + "\r\n";
  call->head_ += "Host: " + host + "\r\nConnection: keep-alive\r\n\r\n";
  queue_.push_back(call);
  loop_.post([this, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock()) more(); });
  return call;
}

void HttpClient::more() {
  for (auto x = queue_.begin(); x != queue_.end();) {
    const CallPtr call = *x;
    if (call->over_) {
      x = queue_.erase(x);
      continue;
    }
    ConnPtr free;
    size_t count = 0;
    for (const auto &c : conns_) if (c->key == call->key_) {
      count++;
      if (c->open && !c->now) free = c; // the last one let go
    }
    if (!free && count >= most_) {
      ++x;
      continue;
    }
    x = queue_.erase(x);
    if (free) {
      loop_.cancel(free->timer);
      free->timer = 0;
      give(free, call);
      go(free); // may ask for more, or destroy: start over
      return queue_.empty() ? void() : more();
    }
    const auto c = std::make_shared<Conn>();
    c->home = this, c->key = call->key_, c->wire = Wire::dial(loop_, net_, call->address_, call->port_, tls_);
    conns_.push_back(c);
    give(c, call);
    if (!c->wire->error.empty()) {
      drop(c, c->wire->error);
      return queue_.empty() ? void() : more();
    }
    const std::weak_ptr<Conn> me = c;
    c->wire->onOpen = [me] { if (const auto c = me.lock(); c && c->home) c->open = true, c->home->go(c); };
    c->wire->onData = [me](std::string_view b) { if (const auto c = me.lock(); c && c->home) c->home->feed(c, b); };
    c->wire->onDrain = [me] {
      if (const auto c = me.lock(); c && c->home && c->now) {
        const auto now = c->now;
        if (!now->finished_ && now->onDrain) now->onDrain();
      }
    };
    c->wire->onClose = [me](const std::string &why) {
      const auto c = me.lock();
      if (!c || !c->home) return;
      if (why.empty() && c->now && c->now->answered_ && c->body.how() == Body::Rest) return c->keep = false, c->home->done(c);
      const bool never = !c->open && !why.empty() && why[0] == 'E' && why != "ECONNRESET"; // as Node says it
      c->home->drop(c, why.empty() ? "socket hang up" : never ? "connect " + why + " " + c->key.substr(0, c->key.find(' ')) : why);
    };
    c->wire->start();
  }
}

void HttpClient::give(const ConnPtr &c, const CallPtr &call) {
  c->now = call, c->keep = true, c->keepMs = 0;
  call->conn_ = c, call->wire_ = c->wire;
  c->wire->idle(call->idleMs_);
}
// Nothing was written before this: the headers (and the token in them) go only to who it has to be.
void HttpClient::go(const ConnPtr &conn) {
  const ConnPtr c = conn;
  const CallPtr call = c->now;
  if (!call) return;
  if (tls_ && (call->fp_.empty() || c->wire->fingerprint() != call->fp_)) return drop(c, "not the paired computer");
  if (call->onReady) call->onReady();
}

void HttpClient::feed(const ConnPtr &conn, std::string_view b) {
  const ConnPtr c = conn;
  std::string all;
  if (!c->in.empty()) all = std::move(c->in) + std::string(b), b = all, c->in.clear();
  const CallPtr call = c->now;
  if (!call) return b.empty() ? void() : drop(c, "");
  while (!call->answered_) {
    Request r;
    std::string first;
    const Found f = head(b, first, r);
    if (f == Short) return void(c->in.assign(b));
    int status = 0;
    if (f == Head && first.size() >= 12 && (first.compare(0, 9, "HTTP/1.1 ") == 0 || first.compare(0, 9, "HTTP/1.0 ") == 0) && (first.size() == 12 || first[12] == ' '))
      for (size_t k = 9; k < 12; k++) status = first[k] >= '0' && first[k] <= '9' && status >= 0 ? status * 10 + (first[k] - '0') : -1;
    if (status < 100 || status == 101 || !c->body.from(r, true, call->bare_ ? 204 : status)) return drop(c, "bad answer");
    if (status < 200) continue;
    c->keep = first[7] == '1' ? !says(r, "connection", "close") : says(r, "connection", "keep-alive");
    if (const std::string *k = r.header("keep-alive")) {
      const size_t at = lower(*k).find("timeout=");
      if (at != std::string::npos) c->keepMs = std::clamp(atoi(k->c_str() + at + 8), 0, 3600) * 1000 - 1000, c->keep = c->keep && c->keepMs > 0;
    }
    call->answered_ = true;
    call->answer = std::move(r);
    if (call->onAnswer) call->onAnswer(status);
    if (!c->home) return;
  }
  if (call->paused_) return void(c->in.assign(b));
  if (!c->body.feed(b, [&](std::string_view d) {
        if (call->onData) call->onData(d);
        return c->home && !call->paused_;
      })) return drop(c, "bad body");
  if (!c->home) return;
  if (!b.empty() && !c->body.done()) return void(c->in.assign(b));
  if (!c->body.done() || call->paused_) return;
  if (!b.empty()) c->keep = false; // more than they said
  done(c);
}

void HttpClient::done(const ConnPtr &c) {
  const CallPtr call = std::move(c->now);
  c->now = nullptr;
  const bool keep = c->keep && call->finished_ && !c->wire->waiting();
  call->over_ = true, call->wire_ = nullptr;
  c->wire->idle(0);
  if (!keep) drop(c, "");
  else {
    const auto x = std::find(conns_.begin(), conns_.end(), c);
    std::rotate(x, x + 1, conns_.end());
    if (c->keepMs) c->timer = loop_.after(c->keepMs, [w = std::weak_ptr<Conn>(c)] {
      if (const auto c = w.lock(); c && c->home) c->timer = 0, c->home->drop(c, "");
    });
  }
  const std::weak_ptr<bool> alive = alive_;
  if (call->onEnd) call->onEnd();
  if (alive.lock() && !queue_.empty()) more();
}

void HttpClient::drop(const ConnPtr &conn, const std::string &why) {
  const ConnPtr c = conn;
  c->home = nullptr;
  loop_.cancel(c->timer);
  c->wire->destroy();
  conns_.erase(std::remove(conns_.begin(), conns_.end(), c), conns_.end());
  const auto now = std::move(c->now);
  c->now = nullptr;
  if (!queue_.empty()) loop_.post([this, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock()) more(); });
  if (!now || now->over_) return;
  now->over_ = true, now->wire_ = nullptr;
  if (now->onClosed) now->onClosed(why);
}

void HttpClient::destroy() {
  const auto l = std::move(conns_);
  conns_.clear();
  auto q = std::move(queue_);
  queue_.clear();
  for (const auto &c : l) {
    c->home = nullptr;
    loop_.cancel(c->timer);
    c->wire->destroy();
    if (c->now) q.push_back(c->now), c->now->wire_ = nullptr;
  }
  for (const auto &call : q) {
    if (call->over_) continue;
    call->over_ = true;
    loop_.post([call, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock() && call->onClosed) call->onClosed("socket hang up"); });
  }
}
HttpClient::~HttpClient() {
  alive_.reset();
  destroy();
}

} // namespace td
