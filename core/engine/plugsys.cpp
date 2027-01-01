// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugsys.h"
#include "crypto.h"
#include "disk.h"
#include "fetch.h"
#include "http.h"
#include "js.h"
#include "net.h"
#include "plugfiles.h"
#include "plugrun.h"
#include "plugwatch.h"
#include "program.h"
#include <atomic>
#include <map>
#include <openssl/err.h>
#include <openssl/evp.h>
#include <openssl/pem.h>
#include <set>
#ifdef _WIN32
#include "windows/text.h"
#include <afunix.h>
#else
#include <csignal>
#include <sys/un.h>
#endif

namespace td::plug {

namespace {
constexpr size_t kFull = 256 * 1024; // a socket with more than this to write says "drain" when it's below again
}

// Everything here is on the script's own loop. What a script opened has a number; what happens to it goes to its function: fn(what, …).
struct Sys::State {
  struct Thing { // one that's open
    JSValue fn = JS_UNDEFINED;
    bool ref = true, full = false;
    std::unique_ptr<Program> program;
    std::shared_ptr<Wire> wire;
    int fd = -1; // a server's or a UDP one's
    bool udp = false;
    SslCtx tls;
    std::unique_ptr<Fetch> fetch;
    std::unique_ptr<Watcher> watcher;
    std::shared_ptr<Worker> worker;
    std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> hash{nullptr, EVP_MD_CTX_free};
    std::string file; // a server's own, on Windows
  };
  Loop &loop;
  JSContext *c;
  Call call;
  Disk disk{loop};
  std::map<int, std::shared_ptr<Thing>> things;
  std::map<int, JSValue> jobs; // waits for the disk
  int next = 0;
  std::shared_ptr<bool> alive = std::make_shared<bool>(true);

  State(Loop &l, JSContext *x, Call f) : loop(l), c(x), call(std::move(f)) {}
  ~State() {
    *alive = false;
    for (auto &x : jobs) JS_FreeValue(c, x.second);
    while (!things.empty()) drop(things.begin()->first);
  }

  // ---- values ----
  JSValue str(std::string_view s) const { return JS_NewStringLen(c, s.data(), s.size()); }
  JSValue bytes(std::string b) const {
    auto *keep = new std::string(std::move(b));
    return JS_NewUint8Array(c, reinterpret_cast<uint8_t *>(keep->data()), keep->size(), [](JSRuntime *, void *o, void *, size_t n) -> void * {
      if (!n) delete static_cast<std::string *>(o); // it never grows
      return nullptr;
    }, keep, false);
  }
  JSValue json(const Json &v) const {
    if (v.kind() == Json::String) return str(js::utf8(v.s()));
    if (v.kind() == Json::Number) return JS_NewFloat64(c, v.num());
    if (v.kind() == Json::Bool) return JS_NewBool(c, bool(v));
    const std::string t = v.text();
    return JS_ParseJSON(c, t.c_str(), t.size(), "it");
  }
  JSValue error(const Out &o) const {
    const JSValue e = JS_NewError(c);
    const auto set = [&](const char *k, const std::string &v) { if (!v.empty()) JS_DefinePropertyValueStr(c, e, k, str(js::utf8(v)), JS_PROP_C_W_E); };
    JS_DefinePropertyValueStr(c, e, "message", str(js::utf8(o.b)), JS_PROP_CONFIGURABLE | JS_PROP_WRITABLE);
    set("code", o.code), set("syscall", o.call), set("path", o.path), set("dest", o.dest);
    return e;
  }
  JSValue out(Out &o) const {
    if (o.kind == Out::Bytes) return bytes(std::move(o.b));
    return o.kind == Out::Value ? json(o.v) : JS_UNDEFINED;
  }
  static bool isBytes(JSValueConst v) { return JS_GetTypedArrayType(v) == JS_TYPED_ARRAY_UINT8; }
  std::string text(JSValueConst v) const { // text or bytes
    size_t n = 0;
    if (isBytes(v)) {
      const uint8_t *p = JS_GetUint8Array(c, &n, v);
      return p ? std::string(reinterpret_cast<const char *>(p), n) : "";
    }
    const char *s = JS_ToCStringLen(c, &n, v);
    std::string o = s ? js::utf8(std::string_view(s, n)) : "";
    if (s) JS_FreeCString(c, s);
    else JS_FreeValue(c, JS_GetException(c));
    return o;
  }
  double num(JSValueConst v, double other = 0) const {
    double d = other;
    if (!JS_IsNumber(v) && !JS_IsBool(v)) return other;
    JS_ToFloat64(c, &d, v);
    return std::isfinite(d) ? d : other;
  }
  In in(JSValueConst v) const {
    In a;
    if (JS_IsUndefined(v) || JS_IsNull(v)) return a;
    a.there = true;
    if (JS_IsNumber(v) || JS_IsBool(v)) a.n = num(v);
    else a.s = text(v);
    return a;
  }
  Json get(JSValueConst v) const { // options, given as JSON
    Json j;
    Json::parse(text(v), j);
    return j;
  }
  JSValue fail(const std::string &code, const std::string &why) const {
    Out o;
    o.kind = Out::Error, o.code = code, o.b = why;
    return JS_Throw(c, error(o));
  }

  void tell(int id, const char *what, std::vector<JSValue> more = {}) { // takes them
    const auto x = things.find(id);
    std::vector<JSValue> a{str(what)};
    a.insert(a.end(), more.begin(), more.end());
    if (x != things.end() && !JS_IsUndefined(x->second->fn)) call(x->second->fn, int(a.size()), a.data());
    for (const JSValue &v : a) JS_FreeValue(c, v);
  }
  std::shared_ptr<Thing> thing(JSValueConst id) const {
    const auto x = things.find(int(num(id)));
    return x == things.end() ? nullptr : x->second;
  }
  int add(std::shared_ptr<Thing> t, JSValueConst fn) {
    t->fn = JS_DupValue(c, fn);
    things.emplace(++next, std::move(t));
    return next;
  }
  void drop(int id) {
    const auto x = things.find(id);
    if (x == things.end()) return;
    const auto t = x->second;
    things.erase(x);
    if (t->fd >= 0) loop.unwatch(t->fd), net::close(t->fd), t->fd = -1;
    if (t->wire) t->wire->onOpen = nullptr, t->wire->onDrain = nullptr, t->wire->onData = nullptr, t->wire->onClose = nullptr, t->wire->destroy();
#ifdef _WIN32
    if (!t->file.empty()) DeleteFileW(wide(t->file).c_str());
#endif
    if (t->worker) t->worker->end();
    JS_FreeValue(c, t->fn), t->fn = JS_UNDEFINED;
    loop.post([t] {}); // it may be one of its own calls we're in
  }

  // ---- questions ----
  JSValue job(int n, JSValueConst *a) { // what, [arguments], fn(error, value)?
    const std::string what = text(a[0]);
    std::vector<In> args;
    const JSValue l = JS_GetPropertyStr(c, a[1], "length");
    const int many = int(num(l));
    JS_FreeValue(c, l);
    for (int k = 0; k < many; k++) {
      const JSValue v = JS_GetPropertyUint32(c, a[1], uint32_t(k));
      args.push_back(in(v));
      JS_FreeValue(c, v);
    }
    if (n < 3 || !JS_IsFunction(c, a[2])) {
      Out o = ask(what, std::move(args));
      return o.kind == Out::Error ? JS_Throw(c, error(o)) : out(o);
    }
    const int id = ++next;
    jobs.emplace(id, JS_DupValue(c, a[2]));
    disk.run([this, id, what, args = std::move(args)]() mutable -> std::function<void()> {
      auto o = std::make_shared<Out>(ask(what, std::move(args)));
      return [this, id, o, ok = alive] {
        if (!*ok) return;
        const auto x = jobs.find(id);
        const JSValue fn = x->second;
        jobs.erase(x);
        JSValue v[2] = {o->kind == Out::Error ? error(*o) : JS_NULL, out(*o)};
        call(fn, 2, v);
        JS_FreeValue(c, v[0]), JS_FreeValue(c, v[1]), JS_FreeValue(c, fn);
      };
    });
    return JS_UNDEFINED;
  }

  // ---- text and bytes ----
  JSValue enc(JSValueConst v, const std::string &how) const {
    if (how == "utf8") return bytes(text(v));
    if (how == "base64") return bytes(js::unbase64(text(v)));
    size_t n = 0;
    const uint16_t *s = JS_ToCStringLenUTF16(c, &n, v);
    if (!s) return JS_EXCEPTION;
    std::string o;
    if (how == "utf16") for (size_t k = 0; k < n; k++) o += char(s[k] & 255), o += char(s[k] >> 8);
    else if (how == "hex") {
      const auto digit = [](uint16_t x) { return x >= '0' && x <= '9' ? x - '0' : (x | 32) >= 'a' && (x | 32) <= 'f' ? (x | 32) - 'a' + 10 : -1; };
      for (size_t k = 0; k + 1 < n; k += 2) {
        const int h = digit(s[k]), l = digit(s[k + 1]);
        if (h < 0 || l < 0) break;
        o += char(h << 4 | l);
      }
    } else for (size_t k = 0; k < n; k++) o += char(s[k] & 255);
    JS_FreeCStringUTF16(c, s);
    return bytes(std::move(o));
  }
  JSValue dec(JSValueConst v, const std::string &how, double from, double to) const {
    size_t n = 0;
    const uint8_t *p = JS_GetUint8Array(c, &n, v);
    if (!p) return JS_EXCEPTION;
    const size_t b = size_t(std::clamp<double>(from, 0, double(n))), e = size_t(std::clamp<double>(to, double(b), double(n)));
    const std::string_view s(reinterpret_cast<const char *>(p) + b, e - b);
    if (how == "utf8") return str(js::utf8(s));
    if (how == "base64") return str(js::base64(s));
    if (how == "hex") return str(toHex(s));
    std::vector<uint16_t> o;
    if (how == "utf16") for (size_t k = 0; k + 1 < s.size(); k += 2) o.push_back(uint16_t(uint8_t(s[k]) | uint8_t(s[k + 1]) << 8));
    else for (const char x : s) o.push_back(uint16_t(uint8_t(x) & (how == "ascii" ? 127 : 255)));
    return JS_NewStringUTF16(c, o.data(), o.size());
  }
  JSValue broken(JSValueConst v) const { // not whole utf8
    const std::string s = text(v);
    return JS_NewBool(c, js::utf8(s).size() != s.size() || js::utf8(s) != s);
  }

  JSValue hashOf(int n, JSValueConst *a) { // hash(name) → its number; hash(number, bytes); hash(number) → the digest
    if (JS_IsString(a[0])) {
      const EVP_MD *m = EVP_get_digestbyname(text(a[0]).c_str());
      if (!m) return fail("ERR_CRYPTO_INVALID_DIGEST", "Digest method not supported");
      auto t = std::make_shared<Thing>();
      t->ref = false, t->hash.reset(EVP_MD_CTX_new());
      EVP_DigestInit_ex(t->hash.get(), m, nullptr);
      return JS_NewInt32(c, add(t, JS_UNDEFINED));
    }
    const auto t = thing(a[0]);
    if (!t || !t->hash) return fail("ERR_CRYPTO_HASH_FINALIZED", "Digest already called");
    if (n > 1 && isBytes(a[1])) {
      size_t k = 0;
      const uint8_t *p = JS_GetUint8Array(c, &k, a[1]);
      if (p) EVP_DigestUpdate(t->hash.get(), p, k);
      return JS_UNDEFINED;
    }
    unsigned char h[EVP_MAX_MD_SIZE];
    unsigned k = 0;
    EVP_DigestFinal_ex(t->hash.get(), h, &k);
    drop(int(num(a[0])));
    return bytes(std::string(reinterpret_cast<char *>(h), k));
  }

  // ---- programs ----
  JSValue spawn(JSValueConst *a) { // {command, cwd, env, hold, alone}, fn('up' pid | 'out' b | 'err' b | 'end' code signal started why)
    const Json q = get(a[0]);
    std::vector<std::string> command;
    for (const auto &x : q["command"].list()) command.push_back(x.s());
    std::optional<std::vector<std::string>> env;
    if (q["env"].kind() == Json::Array) {
      env.emplace();
      for (const auto &x : q["env"].list()) env->push_back(x.s());
    }
    if (q["alone"]) return JS_NewInt32(c, Program::aloneIn(command, q["cwd"].s(), env) ? 0 : -1);
    auto t = std::make_shared<Thing>();
    const int id = add(t, a[1]);
    Program::Options o;
    o.cwd = q["cwd"].s(), o.env = std::move(env), o.hold = bool(q["hold"]);
    if (!o.hold) o.input = "";
    for (int k = 0; k < 3; k++) o.ours[k] = q["ours"].at(size_t(k)).yes();
    o.up = [this, id](int64_t pid) { tell(id, "up", {JS_NewInt64(c, pid)}); };
    o.out = [this, id](const std::string &b) { tell(id, "out", {bytes(b)}); };
    o.err = [this, id](const std::string &b) { tell(id, "err", {bytes(b)}); };
    t->program = std::make_unique<Program>(loop, command, std::move(o), [this, id](const Program::Result &r) {
      tell(id, "end", {JS_NewInt32(c, r.code), JS_NewInt32(c, r.signal), JS_NewBool(c, r.started), str(r.err)});
      drop(id);
    });
    return JS_NewInt32(c, id);
  }

  // ---- the network ----
  static Json where(int fd, bool theirs) {
    sockaddr_storage a{};
    socklen_t n = sizeof a;
    if (fd < 0 || (theirs ? getpeername(fd, reinterpret_cast<sockaddr *>(&a), &n) : getsockname(fd, reinterpret_cast<sockaddr *>(&a), &n)) != 0) return Json();
    char t[64] = "";
    if (a.ss_family == AF_INET) {
      const auto *x = reinterpret_cast<const sockaddr_in *>(&a);
      inet_ntop(AF_INET, &x->sin_addr, t, sizeof t);
      return Json{{"address", t}, {"port", int(ntohs(x->sin_port))}, {"family", "IPv4"}};
    }
    if (a.ss_family != AF_INET6) return Json();
    const auto *x = reinterpret_cast<const sockaddr_in6 *>(&a);
    inet_ntop(AF_INET6, &x->sin6_addr, t, sizeof t);
    return Json{{"address", t}, {"port", int(ntohs(x->sin6_port))}, {"family", "IPv6"}};
  }
  static socklen_t address(const std::string &ip, int port, sockaddr_storage &a) { // 0: it's none
    a = {};
    if (auto *x = reinterpret_cast<sockaddr_in *>(&a); inet_pton(AF_INET, ip.c_str(), &x->sin_addr) == 1) return x->sin_family = AF_INET, x->sin_port = htons(uint16_t(port)), socklen_t(sizeof *x);
    a = {};
    if (auto *y = reinterpret_cast<sockaddr_in6 *>(&a); inet_pton(AF_INET6, ip.c_str(), &y->sin6_addr) == 1) return y->sin6_family = AF_INET6, y->sin6_port = htons(uint16_t(port)), socklen_t(sizeof *y);
    return 0;
  }
  // One of this computer's own, by a file's name. Windows' \\.\pipe\name is one in the person's temporary folder: both ends are ours.
  static bool local(std::string p, sockaddr_un &a) {
#ifdef _WIN32
    for (const std::string pipe : {"\\\\.\\pipe\\", "\\\\?\\pipe\\"}) if (p.rfind(pipe, 0) == 0) {
      wchar_t t[MAX_PATH + 1];
      const DWORD n = GetTempPathW(MAX_PATH + 1, t);
      p = narrow({t, n}) + p.substr(pipe.size()) + ".sock";
    }
#endif
    a = {};
    a.sun_family = AF_UNIX;
    if (p.empty() || p.size() >= sizeof a.sun_path) return false;
    memcpy(a.sun_path, p.data(), p.size());
    return true;
  }
  void wired(int id, const std::shared_ptr<Thing> &t) {
    Wire &w = *t->wire;
    w.onOpen = [this, id] { tell(id, "open"); };
    w.onData = [this, id](std::string_view b) { tell(id, "data", {bytes(std::string(b))}); };
    w.onDrain = [this, id, x = std::weak_ptr<Thing>(t)] {
      const auto t = x.lock();
      if (t && t->full && t->wire->waiting() < kFull / 2) t->full = false, tell(id, "drain");
    };
    w.onHalf = [this, id] { tell(id, "half"); };
    w.onClose = [this, id](const std::string &why) { tell(id, "close", {str(why)}), drop(id); };
  }
  JSValue dial(JSValueConst *a) { // {host (an address), port, tls, path}, fn('open' | 'data' b | 'drain' | 'close' why)
    const Json q = get(a[0]);
    auto t = std::make_shared<Thing>();
    if (!q["path"].s().empty()) {
      sockaddr_un u;
      if (!local(q["path"].s(), u)) return fail("EINVAL", "connect EINVAL " + q["path"].s());
      net::start();
      const int fd = net::socket(AF_UNIX, SOCK_STREAM);
      if (fd < 0 || net::connect(fd, reinterpret_cast<sockaddr *>(&u), sizeof u) != 0) {
        const std::string e = netError(net::error());
        if (fd >= 0) net::close(fd);
        return fail(e, "connect " + e + " " + q["path"].s());
      }
      net::nonblock(fd);
      t->wire = Wire::take(loop, nullptr, nullptr, fd);
      const int id = add(t, a[1]);
      wired(id, t);
      loop.post([this, id, ok = alive] {
        if (!*ok) return;
        tell(id, "open");
        if (const auto x = things.find(id); x != things.end()) x->second->wire->start();
      });
      return JS_NewInt32(c, id);
    }
    t->wire = Wire::dial(loop, nullptr, q["host"].s(), q["port"].i(), bool(q["tls"]));
    if (!t->wire->error.empty()) return fail(t->wire->error, "connect " + t->wire->error + " " + q["host"].s() + ":" + std::to_string(q["port"].i()));
    const int id = add(t, a[1]);
    wired(id, t);
    t->wire->start();
    return JS_NewInt32(c, id);
  }
  JSValue listen(JSValueConst *a) { // {host, port, path, key, cert}, fn('conn' id)
    const Json q = get(a[0]);
    net::start();
    auto t = std::make_shared<Thing>();
    sockaddr_storage in{};
    sockaddr_un u{};
    const std::string path = q["path"].s(), host = q["host"].s(), named = path.empty() ? host + ":" + std::to_string(q["port"].i()) : path;
    const auto no = [&](const std::string &e) { return fail(e, "listen " + e + (e == "EADDRINUSE" ? ": address already in use " : " ") + named); };
    if (!q["key"].s().empty()) {
      t->tls = SslCtx(SSL_CTX_new(TLS_server_method()), SslFree());
      const std::string key = q["key"].s(), cert = q["cert"].s();
      std::unique_ptr<BIO, decltype(&BIO_free)> k(BIO_new_mem_buf(key.data(), int(key.size())), BIO_free), x(BIO_new_mem_buf(cert.data(), int(cert.size())), BIO_free);
      std::unique_ptr<EVP_PKEY, decltype(&EVP_PKEY_free)> pk(PEM_read_bio_PrivateKey(k.get(), nullptr, nullptr, nullptr), EVP_PKEY_free);
      std::unique_ptr<X509, decltype(&X509_free)> cx(PEM_read_bio_X509(x.get(), nullptr, nullptr, nullptr), X509_free);
      if (!pk || !cx || SSL_CTX_use_certificate(t->tls.get(), cx.get()) != 1 || SSL_CTX_use_PrivateKey(t->tls.get(), pk.get()) != 1) return fail("ERR_OSSL", "The key and the certificate don’t fit");
      SSL_CTX_set_min_proto_version(t->tls.get(), TLS1_2_VERSION);
      SSL_CTX_set_mode(t->tls.get(), SSL_MODE_ENABLE_PARTIAL_WRITE | SSL_MODE_ACCEPT_MOVING_WRITE_BUFFER);
      SSL_CTX_set_options(t->tls.get(), SSL_OP_IGNORE_UNEXPECTED_EOF);
    }
    sockaddr *to = reinterpret_cast<sockaddr *>(&in);
    socklen_t n = sizeof u;
    if (!path.empty()) {
      if (!local(path, u)) return no("EINVAL");
      to = reinterpret_cast<sockaddr *>(&u);
#ifdef _WIN32
      if (t->file = u.sun_path; path.rfind("\\\\", 0) != 0) t->file.clear();
#endif
    } else if (!(n = address(host, q["port"].i(), in))) return no("EINVAL");
    const int fd = net::socket(to->sa_family, SOCK_STREAM);
    if (fd < 0) return no(netError(net::error()));
    if (path.empty()) net::rebind(fd);
    if (to->sa_family == AF_INET6) net::set(fd, IPPROTO_IPV6, IPV6_V6ONLY, host == "::" ? 0 : 1);
    if (::bind(fd, to, n) != 0 || ::listen(fd, 511) != 0) {
      const std::string e = netError(net::error());
      net::close(fd);
      return no(e);
    }
    net::nonblock(fd);
    t->fd = fd;
    const int id = add(t, a[1]);
    loop.watch(fd, false, [this, id, me = std::weak_ptr<Thing>(t)](bool, bool) {
      for (int k = 0; k < 64; k++) {
        const auto t = me.lock();
        if (!t || t->fd < 0) return;
        const int s = net::accept(t->fd);
        if (s < 0) return;
        net::nonblock(s);
        const Json who = where(s, true);
        if (who.kind() == Json::Object) net::set(s, IPPROTO_TCP, TCP_NODELAY);
        std::unique_ptr<SSL, SslFree> ssl;
        if (t->tls) ssl.reset(SSL_new(t->tls.get())), SSL_set_fd(ssl.get(), s), SSL_set_accept_state(ssl.get());
        auto one = std::make_shared<Thing>();
        one->wire = Wire::take(loop, nullptr, std::move(ssl), s);
        const int got = add(one, JS_UNDEFINED);
        wired(got, one);
        tell(id, "conn", {JS_NewInt32(c, got)});
        if (JS_IsUndefined(one->fn)) drop(got); // nobody wants it
      }
    });
    return JS_NewInt32(c, id);
  }
  JSValue udp(JSValueConst *a) { // {v6, host, port, reuse}, fn('message' b address port)
    const Json q = get(a[0]);
    net::start();
    sockaddr_storage at;
    const std::string host = q["host"].s().empty() ? q["v6"] ? "::" : "0.0.0.0" : q["host"].s();
    const socklen_t n = address(host, q["port"].i(), at);
    const auto no = [&](const std::string &e) { return fail(e, "bind " + e + " " + host + ":" + std::to_string(q["port"].i())); };
    if (!n) return no("EINVAL");
    const int fd = net::socket(at.ss_family, SOCK_DGRAM);
    if (fd < 0) return no(netError(net::error()));
    if (q["reuse"]) {
      net::set(fd, SOL_SOCKET, SO_REUSEADDR);
#ifdef __APPLE__
      net::set(fd, SOL_SOCKET, SO_REUSEPORT);
#endif
    }
    if (::bind(fd, reinterpret_cast<sockaddr *>(&at), n) != 0) {
      const std::string e = netError(net::error());
      net::close(fd);
      return no(e);
    }
    net::nonblock(fd);
    auto t = std::make_shared<Thing>();
    t->fd = fd, t->udp = true;
    const int id = add(t, a[1]);
    loop.watch(fd, false, [this, id, me = std::weak_ptr<Thing>(t)](bool, bool) {
      std::string b(65536, 0);
      for (int k = 0; k < 64; k++) {
        const auto t = me.lock();
        if (!t || t->fd < 0) return;
        sockaddr_storage from{};
        socklen_t len = sizeof from;
        const ssize_t got = net::recvfrom(t->fd, b.data(), b.size(), reinterpret_cast<sockaddr *>(&from), &len);
        if (got < 0) return;
        char ip[64] = "";
        int port = 0;
        if (from.ss_family == AF_INET) inet_ntop(AF_INET, &reinterpret_cast<sockaddr_in *>(&from)->sin_addr, ip, sizeof ip), port = ntohs(reinterpret_cast<sockaddr_in *>(&from)->sin_port);
        else inet_ntop(AF_INET6, &reinterpret_cast<sockaddr_in6 *>(&from)->sin6_addr, ip, sizeof ip), port = ntohs(reinterpret_cast<sockaddr_in6 *>(&from)->sin6_port);
        tell(id, "message", {bytes(b.substr(0, size_t(got))), str(ip), JS_NewInt32(c, port)});
      }
    });
    return JS_NewInt32(c, id);
  }
  JSValue udpDo(int fd, const std::string &what, int n, JSValueConst *a) {
    const auto said = [&](int r, const char *call) { return r == 0 ? JS_UNDEFINED : fail(netError(net::error()), std::string(call) + " " + netError(net::error())); };
    if (what == "send") { // bytes, port, address
      sockaddr_storage to;
      const std::string b = text(a[0]), host = n > 2 ? text(a[2]) : "";
      const socklen_t len = address(host, int(num(a[1])), to);
      if (!len) return fail("EINVAL", "send EINVAL " + host);
      if (net::sendto(fd, b.data(), b.size(), reinterpret_cast<sockaddr *>(&to), len) >= 0) return JS_UNDEFINED;
      const std::string e = netError(net::error());
      return fail(e, "send " + e + " " + host + ":" + std::to_string(int(num(a[1]))));
    }
    if (what == "join" || what == "leave") {
      ip_mreq m{};
      if (inet_pton(AF_INET, text(a[0]).c_str(), &m.imr_multiaddr) != 1) return fail("EINVAL", "addMembership EINVAL");
      if (n > 1 && JS_IsString(a[1])) inet_pton(AF_INET, text(a[1]).c_str(), &m.imr_interface);
      return said(::setsockopt(fd, IPPROTO_IP, what == "join" ? IP_ADD_MEMBERSHIP : IP_DROP_MEMBERSHIP, reinterpret_cast<const char *>(&m), sizeof m), what == "join" ? "addMembership" : "dropMembership");
    }
    if (what == "from") {
      in_addr i{};
      if (inet_pton(AF_INET, text(a[0]).c_str(), &i) != 1) return fail("EINVAL", "setMulticastInterface EINVAL");
      return said(::setsockopt(fd, IPPROTO_IP, IP_MULTICAST_IF, reinterpret_cast<const char *>(&i), sizeof i), "setMulticastInterface");
    }
#ifdef _WIN32
    using Small = DWORD;
#else
    using Small = unsigned char;
#endif
    const Small v = Small(num(a[0]));
    if (what == "ttl") return said(::setsockopt(fd, IPPROTO_IP, IP_MULTICAST_TTL, reinterpret_cast<const char *>(&v), sizeof v), "setMulticastTTL");
    if (what == "loop") return said(::setsockopt(fd, IPPROTO_IP, IP_MULTICAST_LOOP, reinterpret_cast<const char *>(&v), sizeof v), "setMulticastLoopback");
    if (what == "broadcast") return net::set(fd, SOL_SOCKET, SO_BROADCAST, int(num(a[0]))), JS_UNDEFINED;
    return fail("EINVAL", "no " + what);
  }

  // of(id, what, …): to one that's open
  JSValue of(int n, JSValueConst *a) {
    const auto t = thing(a[0]);
    const std::string what = text(a[1]);
    if (!t) return JS_UNDEFINED;
    if (what == "drop") return drop(int(num(a[0]))), JS_UNDEFINED;
    if (what == "ref") return t->ref = JS_ToBool(c, a[2]) > 0, JS_UNDEFINED;
    if (what == "fn") return JS_FreeValue(c, t->fn), t->fn = JS_DupValue(c, a[2]), JS_UNDEFINED;
    if (t->udp && what != "here") return udpDo(t->fd, what, n - 2, a + 2);
    if (what == "here" || what == "there") return json(where(t->wire ? t->wire->fd() : t->fd, what == "there"));
    if (t->wire) {
      if (what == "start") t->wire->start();
      else if (what == "write") { // whether more would only wait
        t->wire->write(text(a[2]));
        return JS_NewBool(c, t->full = t->wire->waiting() >= kFull);
      } else if (what == "waiting") return JS_NewFloat64(c, double(t->wire->waiting()));
      else if (what == "pause") t->wire->pause(JS_ToBool(c, a[2]) > 0);
      else if (what == "end") t->wire->end();
      else if (what == "linger") { // nobody listens any more, but what's written still goes
        if (!t->wire->waiting()) return drop(int(num(a[0]))), JS_UNDEFINED;
        t->wire->onHalf = nullptr, t->wire->onData = nullptr, t->ref = false;
        JS_FreeValue(c, t->fn), t->fn = JS_UNDEFINED;
        t->wire->pause(false), t->wire->idle(10000), t->wire->end();
      }
      else if (what == "certificate") return bytes(t->wire->certificate());
    }
    if (t->program) {
      if (what == "write") t->program->write(text(a[2]));
      else if (what == "end") t->program->letGo();
      else if (what == "kill") JS_ToBool(c, a[2]) > 0 ? t->program->kill() : t->program->end();
    }
    if (t->worker) {
      if (what == "say") return t->worker->say(pack(a[2])), JS_UNDEFINED;
    }
    return JS_UNDEFINED;
  }

  // ---- what's on the internet ----
  JSValue fetch(JSValueConst *a) { // {url, method, headers: [[k, v]], hops}, body | undefined, fn(error, status, headers, body, url)
    const Json q = get(a[0]);
    Fetch::Ask k;
    k.url = q["url"].s(), k.method = q["method"].s().empty() ? "GET" : q["method"].s(), k.hops = q["hops"].i(20), k.plain = k.url.rfind("http://", 0) == 0, k.most = 256 * 1024 * 1024;
    for (const auto &h : q["headers"].list()) k.headers.emplace_back(h.at(0).s(), h.at(1).s());
    if (!JS_IsUndefined(a[1])) k.sends = true, k.body = text(a[1]);
    auto t = std::make_shared<Thing>();
    const int id = add(t, a[2]);
    t->fetch = std::make_unique<Fetch>(loop, std::move(k), nullptr, [this, id](const Fetch::Answer &r) {
      Json l = Json::List{};
      for (const auto &h : r.headers) l.push(Json::List{h.first, js::utf8(h.second)});
      tell(id, r.error.c_str(), {JS_NewInt32(c, r.status), json(l), bytes(r.body), str(r.url)});
      drop(id);
    });
    return JS_NewInt32(c, id);
  }
  JSValue watch(JSValueConst *a) { // folder, those in it too, fn('change' | 'rename', name) or fn('error', why)
    auto t = std::make_shared<Thing>();
    const int id = add(t, a[2]);
    t->watcher = std::make_unique<Watcher>(loop, text(a[0]), JS_ToBool(c, a[1]) > 0, [this, id](const char *what, const std::string &name) { tell(id, what, {str(js::utf8(name))}); });
    if (const int e = t->watcher->error()) {
      drop(id);
      Out o;
      o.kind = Out::Error, o.b = fileError(e, "watch", text(a[0])), o.code = o.b.substr(0, o.b.find(':')), o.call = "watch", o.path = text(a[0]);
      return JS_Throw(c, error(o));
    }
    return JS_NewInt32(c, id);
  }

  // ---- a script of its own beside this one ----
  std::string pack(JSValueConst v) const { // as a copy the other can have
    size_t n = 0;
    uint8_t *p = JS_WriteObject(c, &n, v, JS_WRITE_OBJ_REFERENCE);
    if (!p) return JS_FreeValue(c, JS_GetException(c)), "";
    std::string o(reinterpret_cast<char *>(p), n);
    js_free(c, p);
    return o;
  }
  JSValue unpack(const std::string &b) const {
    const JSValue v = JS_ReadObject(c, reinterpret_cast<const uint8_t *>(b.data()), b.size(), JS_READ_OBJ_REFERENCE);
    if (JS_IsException(v)) return JS_FreeValue(c, JS_GetException(c)), JS_UNDEFINED;
    return v;
  }
  JSValue worker(JSValueConst *a) { // file, data, fn('message' v | 'error' why | 'exit' code)
    const std::string given = pack(a[1]);
    if (given.empty()) return fail("DATA_CLONE_ERR", "It could not be cloned.");
    auto t = std::make_shared<Thing>();
    const int id = add(t, a[2]);
    t->worker = Worker::start(loop, text(a[0]), given, [this, id](const char *what, const std::string &b) {
      const std::string w = what;
      tell(id, what, {w == "message" ? unpack(b) : w == "exit" ? JS_NewInt32(c, atoi(b.c_str())) : str(b)});
      if (w == "exit") drop(id);
    });
    return JS_NewInt32(c, id);
  }
};

Sys::Sys(Loop &loop, JSContext *c, Call call) : s_(std::make_unique<State>(loop, c, std::move(call))) { JS_SetRuntimeOpaque(JS_GetRuntime(c), s_.get()); }
Sys::~Sys() = default;

std::string Sys::pack(JSValueConst v) const { return s_->pack(v); }
JSValue Sys::unpack(const std::string &b) const { return s_->unpack(b); }
int Sys::busy() const {
  int n = int(s_->jobs.size());
  for (const auto &x : s_->things) n += x.second->ref;
  return n;
}

void Sys::give(JSValueConst to) {
  JSContext *c = s_->c;
  const auto fn = [&](const char *name, JSCFunction *f, int args) { JS_SetPropertyStr(c, to, name, JS_NewCFunction(c, f, name, args)); };
#define TD_ME static_cast<State *>(JS_GetRuntimeOpaque(JS_GetRuntime(c)))
  fn("job", [](JSContext *c, JSValueConst, int n, JSValueConst *a) { return TD_ME->job(n, a); }, 2);
  fn("enc", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->enc(a[0], TD_ME->text(a[1])); }, 2);
  fn("dec", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->dec(a[0], TD_ME->text(a[1]), TD_ME->num(a[2]), TD_ME->num(a[3], 1e15)); }, 4);
  fn("broken", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->broken(a[0]); }, 1);
  fn("hash", [](JSContext *c, JSValueConst, int n, JSValueConst *a) { return TD_ME->hashOf(n, a); }, 2);
  fn("spawn", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->spawn(a); }, 2);
  fn("dial", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->dial(a); }, 2);
  fn("listen", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->listen(a); }, 2);
  fn("udp", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->udp(a); }, 2);
  fn("of", [](JSContext *c, JSValueConst, int n, JSValueConst *a) { return TD_ME->of(n, a); }, 5);
  fn("fetch", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->fetch(a); }, 3);
  fn("watch", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->watch(a); }, 3);
  fn("worker", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return TD_ME->worker(a); }, 3);
  fn("clone", [](JSContext *c, JSValueConst, int, JSValueConst *a) {
    const std::string b = TD_ME->pack(a[0]);
    return b.empty() ? TD_ME->fail("DATA_CLONE_ERR", "It could not be cloned.") : TD_ME->unpack(b);
  }, 1);
#undef TD_ME
}

} // namespace td::plug
