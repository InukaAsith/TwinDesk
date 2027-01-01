// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux: libcurl, which nearly every system has. Its own names and numbers, which never change, so nothing is needed to build.
#include "fetch.h"
#include "program.h"
#include <cstdlib>
#include <cstring>
#include <dlfcn.h>
#include <fstream>

namespace td {
namespace {

struct Curl {
  void *(*init)();
  int (*set)(void *, int, ...);
  int (*perform)(void *);
  int (*info)(void *, int, ...);
  void (*cleanup)(void *);
  const char *(*error)(int);
  struct List;
  List *(*append)(List *, const char *);
  void (*freeAll)(List *);
  bool ok = false;

  static const Curl &get() {
    static const Curl c = [] {
      Curl c;
      void *lib = nullptr;
      for (const char *n : {"libcurl.so.4", "libcurl-gnutls.so.4", "libcurl-nss.so.4"}) if (!lib) lib = dlopen(n, RTLD_NOW | RTLD_LOCAL);
      if (!lib) return c;
      int (*global)(long) = nullptr;
      const auto name = [&](auto &fn, const char *n) { return (fn = reinterpret_cast<std::decay_t<decltype(fn)>>(dlsym(lib, n))) != nullptr; };
      c.ok = name(global, "curl_global_init") && name(c.init, "curl_easy_init") && name(c.set, "curl_easy_setopt") && name(c.perform, "curl_easy_perform") &&
          name(c.info, "curl_easy_getinfo") && name(c.cleanup, "curl_easy_cleanup") && name(c.error, "curl_easy_strerror") && name(c.append, "curl_slist_append") &&
          name(c.freeAll, "curl_slist_free_all") && global(3) == 0; // everything
      return c;
    }();
    return c;
  }
};
enum : int { // curl/curl.h
  WriteData = 10001, Url = 10002, Proxy = 10004, ErrorBuffer = 10010, Headers = 10023, ProgressData = 10057, NoProxy = 10177, WriteFunction = 20011, ProgressFunction = 20219,
  LowSpeedLimit = 19, LowSpeedTime = 20, NoProgress = 43, FollowLocation = 52, MaxRedirs = 68, ConnectTimeout = 78, NoSignal = 99, TimeoutMs = 155, Protocols = 181, RedirProtocols = 182,
  WriteHeader = 10029, CustomRequest = 10036, HeaderFunction = 20079, NoBody = 44, PostSize = 60, CopyPost = 10165, From = 0x100001,
  Status = 0x200002, Length = 0x60000f,
};

std::string asked(const std::vector<std::string> &command) {
  Loop loop;
  std::string out;
  Program::Options o;
  o.ms = 3000, o.input = "";
  Program p(loop, command, o, [&](const Program::Result &r) {
    if (r.code == 0) out = r.out;
    loop.stop();
  });
  loop.run();
  const auto good = [](char c) { return !strchr(" \t\r\n'", c); };
  while (!out.empty() && !good(out.back())) out.pop_back();
  size_t k = 0;
  while (k < out.size() && !good(out[k])) k++;
  return out.substr(k);
}
// The desktop's proxy, where Chromium looks: the environment is curl's own matter, then GNOME's settings, or KDE's file.
struct Way { std::string proxy, but; };
Way desktop() {
  for (const char *n : {"https_proxy", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"}) if (const char *v = getenv(n); v && *v) return {};
  const auto env = [](const char *n) { const char *v = getenv(n); return std::string(v ? v : ""); };
  Way w;
  if (env("XDG_CURRENT_DESKTOP").find("KDE") != std::string::npos) {
    const std::string home = env("XDG_CONFIG_HOME").empty() ? env("HOME") + "/.config" : env("XDG_CONFIG_HOME");
    std::ifstream f(home + "/kioslaverc");
    bool in = false, on = false;
    for (std::string l; std::getline(f, l);) {
      if (l[0] == '[') in = l == "[Proxy Settings]";
      else if (in && l == "ProxyType=1") on = true;
      else if (in && l.rfind("httpsProxy=", 0) == 0) w.proxy = l.substr(11);
      else if (in && l.rfind("NoProxyFor=", 0) == 0) w.but = l.substr(11);
    }
    if (const size_t at = w.proxy.rfind(' '); at != std::string::npos) w.proxy[at] = ':'; // "http://host 3128"
    return on ? w : Way{};
  }
  const auto setting = [](const char *schema, const char *key) { return asked({"gsettings", "get", schema, key}); };
  if (setting("org.gnome.system.proxy", "mode") != "manual") return {};
  const std::string host = setting("org.gnome.system.proxy.https", "host"), port = setting("org.gnome.system.proxy.https", "port");
  if (host.empty()) return {};
  w.proxy = "http://" + host + ":" + port;
  for (const char c : setting("org.gnome.system.proxy", "ignore-hosts")) if (!strchr("[]' ", c)) w.but += c;
  return w;
}

struct Go {
  const Curl &c;
  void *h;
  Fetch::Into &into;
  bool head = false, stop = false;
  bool answer() {
    if (head) return !stop;
    long status = 0;
    int64_t length = 0;
    c.info(h, Status, &status), c.info(h, Length, &length);
    head = true;
    return !(stop = !into.head(int(status), length > 0 ? uint64_t(length) : 0));
  }
};
size_t wrote(char *b, size_t, size_t n, void *p) {
  auto &g = *static_cast<Go *>(p);
  return g.answer() && g.into.data(b, n) ? n : 0;
}
size_t headed(char *b, size_t, size_t n, void *p) {
  static_cast<Go *>(p)->into.header(std::string(b, n));
  return n;
}
int still(void *p, int64_t, int64_t, int64_t, int64_t) { return static_cast<Go *>(p)->into.ended(); }

} // namespace

std::string fetchNow(const Fetch::Ask &ask, Fetch::Into &into) {
  const Curl &c = Curl::get();
  void *h = c.ok ? c.init() : nullptr;
  if (!h) return "libcurl isn’t installed";
  char why[256] = "";
  Go g{c, h, into};
  Curl::List *headers = nullptr;
  for (const auto &[k, v] : ask.headers) headers = c.append(headers, (k + ": " + v).c_str());
  c.set(h, Url, ask.url.c_str()), c.set(h, Headers, headers), c.set(h, ErrorBuffer, why), c.set(h, NoSignal, 1L);
  c.set(h, FollowLocation, ask.hops > 0 ? 1L : 0L), c.set(h, MaxRedirs, long(ask.hops)), c.set(h, Protocols, ask.plain ? 3L : 2L), c.set(h, RedirProtocols, ask.url.rfind("https:", 0) == 0 ? 2L : 3L); // 1: http, 2: https
  c.set(h, ConnectTimeout, 30L), c.set(h, LowSpeedLimit, 1L), c.set(h, LowSpeedTime, 60L);
  if (ask.ms) c.set(h, TimeoutMs, long(ask.ms));
  if (ask.sends) c.set(h, PostSize, long(ask.body.size())), c.set(h, CopyPost, ask.body.data());
  if (ask.method == "HEAD") c.set(h, NoBody, 1L);
  else if (ask.method != (ask.sends ? "POST" : "GET")) c.set(h, CustomRequest, ask.method.c_str());
  c.set(h, HeaderFunction, headed), c.set(h, WriteHeader, &g);
  c.set(h, WriteFunction, wrote), c.set(h, WriteData, &g), c.set(h, ProgressFunction, still), c.set(h, ProgressData, &g), c.set(h, NoProgress, 0L);
  const Way w = ask.plain ? Way{} : desktop();
  if (!w.proxy.empty()) c.set(h, Proxy, w.proxy.c_str());
  if (!w.but.empty()) c.set(h, NoProxy, w.but.c_str());
  const int r = c.perform(h);
  if (r == 0) g.answer(); // one with nothing in it
  const char *from = nullptr;
  if (c.info(h, From, &from) == 0 && from) into.from(from);
  const std::string error = r == 0 || g.stop ? "" : r == 28 && ask.ms ? "GitHub didn’t answer in time" : *why ? why : c.error(r);
  c.cleanup(h), c.freeAll(headers);
  return error;
}

} // namespace td
