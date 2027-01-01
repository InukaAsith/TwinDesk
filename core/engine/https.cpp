// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "net.h"
#include "https.h"
#include "http.h"
#include "places.h"
#include <chrono>
#include <openssl/err.h>
#include <openssl/x509v3.h>
#ifdef _WIN32
#include <wincrypt.h>
#undef X509_NAME
#elif defined(__APPLE__)
#include <Security/Security.h>
#include <netdb.h>
#else
#include <netdb.h>
#endif

namespace td::https {
std::string roots;
namespace {

using Clock = std::chrono::steady_clock;
constexpr int kHops = 20; // as fetch()
constexpr size_t kHead = 64 * 1024;

SslCtx context() {
  SslCtx c(SSL_CTX_new(TLS_client_method()), SslFree());
  if (!c) return c;
  SSL_CTX_set_min_proto_version(c.get(), TLS1_2_VERSION);
  SSL_CTX_set_verify(c.get(), SSL_VERIFY_PEER, nullptr);
  if (!roots.empty()) return SSL_CTX_load_verify_locations(c.get(), roots.c_str(), nullptr), c;
  X509_STORE *const store = SSL_CTX_get_cert_store(c.get());
  const auto add = [&](const unsigned char *p, long n) {
    if (X509 *x = d2i_X509(nullptr, &p, n)) X509_STORE_add_cert(store, x), X509_free(x);
  };
#ifdef _WIN32
  if (const HCERTSTORE s = CertOpenSystemStoreW(0, L"ROOT")) {
    for (PCCERT_CONTEXT x = nullptr; (x = CertEnumCertificatesInStore(s, x));) add(x->pbCertEncoded, long(x->cbCertEncoded));
    CertCloseStore(s, 0);
  }
#elif defined(__APPLE__)
  CFArrayRef l = nullptr;
  if (SecTrustCopyAnchorCertificates(&l) == errSecSuccess && l) {
    for (CFIndex k = 0; k < CFArrayGetCount(l); k++) if (const CFDataRef d = SecCertificateCopyData(SecCertificateRef(const_cast<void *>(CFArrayGetValueAtIndex(l, k))))) add(CFDataGetBytePtr(d), CFDataGetLength(d)), CFRelease(d);
    CFRelease(l);
  }
#else
  (void)add, (void)store;
  SSL_CTX_set_default_verify_paths(c.get());
  // Where the distributions keep them, for an OpenSSL that came with us.
  for (const char *f : {"/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/ca-bundle.pem", "/etc/ssl/cert.pem"})
    if (places::look(f).there && SSL_CTX_load_verify_locations(c.get(), f, nullptr) == 1) break;
#endif
  ERR_clear_error();
  return c;
}

struct Url {
  std::string host, path;
  int port = 443;
};
bool parse(const std::string &s, Url &u) { // https://name[:port]/path?query, of what GitHub and we write
  static const std::string scheme = "https://";
  if (places::lower(s.substr(0, scheme.size())) != scheme) return false;
  const size_t at = scheme.size(), slash = std::min(s.find_first_of("/?#", at), s.size());
  std::string host = s.substr(at, slash - at), path = s.substr(slash, s.find('#', slash) - slash);
  if (const size_t c = host.find(':'); c != std::string::npos) {
    const std::string p = host.substr(c + 1);
    if (p.empty() || p.size() > 5 || p.find_first_not_of("0123456789") != std::string::npos) return false;
    u.port = atoi(p.c_str()), host.resize(c);
  }
  if (host.empty() || host.size() > 253 || u.port < 1 || u.port > 65535) return false;
  for (const char ch : host) if (!isalnum(static_cast<unsigned char>(ch)) && ch != '-' && ch != '.') return false;
  for (const char ch : path) if (uint8_t(ch) <= ' ' || uint8_t(ch) >= 0x7f) return false; // nothing that could be a header
  u.host = places::lower(host), u.path = path.empty() || path[0] != '/' ? "/" + path : path;
  return true;
}

// One connection, on its own thread.
struct Line {
  int fd = -1;
  std::unique_ptr<SSL, SslFree> ssl;
  Clock::time_point until;
  std::string why;
  ~Line() {
    ssl.reset();
    if (fd >= 0) net::close(fd);
  }
  bool wait(bool write) {
    for (;;) {
      const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(until - Clock::now()).count();
      if (left <= 0) return why = "timeout", false;
#ifdef _WIN32
      WSAPOLLFD p{SOCKET(fd), short(write ? POLLOUT : POLLIN), 0};
      const int r = WSAPoll(&p, 1, int(left));
#else
      pollfd p{fd, short(write ? POLLOUT : POLLIN), 0};
      const int r = ::poll(&p, 1, int(left));
#endif
      if (r > 0) return true;
      if (r < 0 && net::error() != EINTR) return why = netError(net::error()), false;
    }
  }
  bool dial(const Url &u, SSL_CTX *ctx) {
    net::start();
    addrinfo hint{}, *l = nullptr;
    hint.ai_socktype = SOCK_STREAM;
    if (getaddrinfo(u.host.c_str(), std::to_string(u.port).c_str(), &hint, &l) || !l) return why = "ENOTFOUND", false;
    const std::unique_ptr<addrinfo, void (*)(addrinfo *)> free(l, [](addrinfo *x) { freeaddrinfo(x); });
    const auto all = until;
    for (const addrinfo *a = l; a; a = a->ai_next) { // the next address when one doesn't answer
      if (a->ai_next) until = std::min(all, Clock::now() + std::chrono::milliseconds(2500));
      else until = all;
      if (fd >= 0) net::close(fd);
      fd = net::socket(a->ai_family, SOCK_STREAM);
      if (fd < 0) continue;
      net::nonblock(fd);
      if (net::connect(fd, a->ai_addr, socklen_t(a->ai_addrlen)) != 0 && !net::pending(net::error())) {
        why = netError(net::error());
        continue;
      }
      if (!wait(true)) continue;
      if (const int e = net::failed(fd)) {
        why = netError(e);
        continue;
      }
      until = all;
      ssl.reset(SSL_new(ctx));
      if (!ssl) return why = "no TLS", false;
      SSL_set_tlsext_host_name(ssl.get(), u.host.c_str());
      SSL_set1_host(ssl.get(), u.host.c_str());
      SSL_set_fd(ssl.get(), fd);
      return turn([&] { return SSL_connect(ssl.get()); }) > 0;
    }
    until = all;
    return false;
  }
  template <class F> int turn(F f) { // > 0: that many; 0: they ended it; < 0: why
    for (;;) {
      ERR_clear_error(), net::clear();
      const int n = f();
      if (n > 0) return n;
      switch (SSL_get_error(ssl.get(), n)) {
      case SSL_ERROR_WANT_READ: if (!wait(false)) return -1; break;
      case SSL_ERROR_WANT_WRITE: if (!wait(true)) return -1; break;
      case SSL_ERROR_ZERO_RETURN: return 0;
      default:
        why = SSL_get_verify_result(ssl.get()) != X509_V_OK ? X509_verify_cert_error_string(SSL_get_verify_result(ssl.get())) : net::error() ? netError(net::error()) : "TLS failed";
        return -1;
      }
    }
  }
};

// Its first line and headers; false: not HTTP.
bool top(const std::string &head, int &status, Request &r) {
  if (head.compare(0, 7, "HTTP/1.") || head.size() < 12 || head[8] != ' ') return false;
  for (int k = 9; k < 12; k++) if (!isdigit(static_cast<unsigned char>(head[size_t(k)]))) return false;
  status = atoi(head.substr(9, 3).c_str());
  for (size_t at = head.find("\r\n") + 2; at < head.size();) {
    const size_t e = head.find("\r\n", at);
    if (e == std::string::npos || e == at) break;
    const std::string l = head.substr(at, e - at);
    at = e + 2;
    const size_t c = l.find(':');
    if (c == std::string::npos || !c) return false;
    std::string v = l.substr(c + 1);
    v.erase(0, std::min(v.find_first_not_of(" \t"), v.size())), v.erase(v.find_last_not_of(" \t") + 1);
    r.headers.emplace_back(places::lower(l.substr(0, c)), v);
  }
  return true;
}

Answer fetch(std::string url, Headers headers, const std::string *send, Clock::time_point until, size_t most) {
  const SslCtx ctx = context();
  Answer a;
  if (!ctx) return a.why = "no TLS", a;
  for (int hop = 0; hop <= kHops; hop++) {
    Url u;
    if (!parse(url, u)) return a.why = "not an address", a;
    Line l;
    l.until = until;
    if (!l.dial(u, ctx.get())) return a.why = l.why, a;
    std::string ask = (send ? "POST " : "GET ") + u.path + " HTTP/1.1\r\nHost: " + u.host + (u.port == 443 ? "" : ":" + std::to_string(u.port)) + "\r\nConnection: close\r\n";
    for (const auto &[k, v] : headers) ask += k + ": " + v + "\r\n";
    if (send) ask += "Content-Length: " + std::to_string(send->size()) + "\r\n";
    ask += "\r\n";
    if (send) ask += *send;
    for (size_t at = 0; at < ask.size();) {
      const int n = l.turn([&] { return SSL_write(l.ssl.get(), ask.data() + at, int(ask.size() - at)); });
      if (n <= 0) return a.why = l.why, a;
      at += size_t(n);
    }
    std::string in;
    Request r;
    Body body;
    int status = 0;
    bool headed = false, over = false;
    a.body.clear();
    const auto sink = [&](std::string_view b) { return a.body.size() + b.size() > most ? over = true, false : (a.body += b, true); };
    for (;;) {
      if (!headed) {
        const size_t end = in.find("\r\n\r\n");
        if (end == std::string::npos && in.size() > kHead) return a.why = "not HTTP", a;
        if (end != std::string::npos) {
          r.headers.clear();
          if (!top(in.substr(0, end + 4), status, r)) return a.why = "not HTTP", a;
          in.erase(0, end + 4);
          if (status < 200) continue; // 103 and the like: the answer comes after it
          if (!body.from(r, true, status)) return a.why = "not HTTP", a;
          headed = true;
        }
      }
      if (headed) {
        std::string_view b = in;
        if (!body.feed(b, sink)) return a.why = "not HTTP", a;
        if (over) return a.why = "too long", a;
        in.clear();
        if (body.done() && body.how() != Body::Rest) break;
      }
      char b[16384];
      const int n = l.turn([&] { return SSL_read(l.ssl.get(), b, sizeof b); });
      if (n == 0 && headed && body.how() == Body::Rest) break;
      if (n <= 0) return a.why = n ? l.why : "socket hang up", a;
      in.append(b, size_t(n));
    }
    const std::string *to = r.header("location");
    if (send || !to || !(status == 301 || status == 302 || status == 303 || status == 307 || status == 308)) return a.status = status, a;
    const std::string next = to->compare(0, 1, "/") ? *to : to->compare(0, 2, "//") ? "https://" + u.host + (u.port == 443 ? "" : ":" + std::to_string(u.port)) + *to : "https:" + *to;
    Url n;
    if (!parse(next, n)) return a.why = "not an address", a;
    if (n.host != u.host || n.port != u.port) for (size_t k = headers.size(); k--;) if (places::lower(headers[k].first) == "authorization") headers.erase(headers.begin() + ptrdiff_t(k)); // a token isn't for another server
    url = next;
  }
  return a.why = "redirect count exceeded", a;
}

struct State {
  std::mutex lock;
  Loop *loop; // null: answered already
  std::function<void(const Answer &)> done;
  int timer = 0;
};

} // namespace

namespace {
void ask(Loop &loop, const std::string &url, Headers headers, std::shared_ptr<const std::string> body, int ms, size_t most, std::function<void(const Answer &)> done) {
  const auto s = std::make_shared<State>();
  s->loop = &loop, s->done = std::move(done);
  const auto end = [s](const Answer &a) { // on the loop
    if (!s->done) return;
    s->loop->cancel(s->timer);
    {
      const std::lock_guard<std::mutex> l(s->lock);
      s->loop = nullptr;
    }
    std::exchange(s->done, nullptr)(a);
  };
  s->timer = loop.after(ms, [end] { end({0, "", "timeout"}); }); // also when it's the name that takes long
  std::thread([s, end, url, headers = std::move(headers), body = std::move(body), until = Clock::now() + std::chrono::milliseconds(ms), most] {
    Answer a = fetch(url, headers, body.get(), until, most);
    if (!a.status) a.body.clear();
    const std::lock_guard<std::mutex> l(s->lock);
    if (s->loop) s->loop->post([end, a = std::move(a)] { end(a); });
  }).detach();
}
} // namespace

void get(Loop &loop, const std::string &url, Headers headers, int ms, size_t most, std::function<void(const Answer &)> done) { ask(loop, url, std::move(headers), nullptr, ms, most, std::move(done)); }
void post(Loop &loop, const std::string &url, Headers headers, std::string body, int ms, size_t most, std::function<void(const Answer &)> done) {
  ask(loop, url, std::move(headers), std::make_shared<const std::string>(std::move(body)), ms, most, std::move(done));
}

} // namespace td::https
