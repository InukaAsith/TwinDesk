// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ReZume's live documents (shared/rzlive.js, where it's written how): the file itself, opened on the other computer and saved back here. One
// file over WebDAV with TLS, the session's certificate and a secret token; there it's reached through a proxy on 127.0.0.1 with that
// certificate pinned, which the system mounts as a volume (mounter.h).
//   LiveDav:   the server, on a thread of its own: files are read and written there, never on the engine's
//   LiveShare: what ReZume asks, on the engine's
// engine/test/rzlive.js holds both against today's.
#pragma once
#include "http.h"
#include "json.h"
#include "mounter.h"
#include "shareserver.h"
#include <map>

namespace td {

class LiveDav {
public:
  explicit LiveDav(Loop &loop) : loop_(loop) {}
  LiveDav(const LiveDav &) = delete;
  LiveDav &operator=(const LiveDav &) = delete;

  std::string listen(const std::string &keyPem, const std::string &certPem); // "" or what's wrong; nothing if it does already
  Json share(const std::string &file, std::string &why); // {port, token, volume, file}
  void close(); // everything shared stops

  static std::string volumeOf(const std::string &file);

private:
  using A = HttpServer::AskedPtr;
  struct Side { // the system's own files: in memory, never beside the document
    std::string data;
    double mtime = 0;
  };
  struct Share {
    std::string dir, file, volume;
    std::vector<std::string> made; // by the app through it: its lock file, its temporary copy
    std::vector<std::pair<std::string, Side>> sides;
    int64_t at = 0;
    Side *side(const std::string &name);
    bool ours(const std::string &name);
  };
  using SharePtr = std::shared_ptr<Share>;
  struct Where {
    bool there = false, above = false;
    std::string token, name; // name: "" for the volume itself
    SharePtr s;
  };
  struct Stat {
    bool there = false, dir = false;
    double size = 0, mtime = 0;
    std::string name;
  };
  void take(const A &a);
  void done(const A &a, int code, const std::string &lines = {}, const std::string &body = {});
  void multi(const A &a, const std::string &body);
  void get(const A &a, const Where &w), put(const A &a, const Where &w), move(const A &a, const Where &w);
  Where where(const std::string &url) const;
  static Stat stat(Share &s, const std::string &name);
  static std::string href(const Where &w, const std::string &name);
  std::string entry(const std::string &href, const Stat &st) const;

  Loop &loop_;
  SslCtx ctx_;
  std::vector<std::pair<std::string, SharePtr>> shares_; // by token, the oldest first
  std::unique_ptr<HttpServer> server_;
};

class LiveShare {
public:
  using Shared = std::function<void(const Json &info, const std::string &why)>;
  using Mounted = std::function<void(const std::string &path, const std::string &why)>;
  struct Hooks {
    std::function<std::pair<std::string, std::string>()> tls; // the session's key and certificate, PEM; empty: none yet
    std::function<void(const std::string &)> log;
  };
  LiveShare(Loop &loop, std::unique_ptr<Mounter> mounter, Hooks h);
  ~LiveShare();
  LiveShare(const LiveShare &) = delete;
  LiveShare &operator=(const LiveShare &) = delete;

  void share(const std::string &file, Shared done); // info: {port, token, volume, file, cert, hosts}
  void mount(const Json &info, Mounted done);
  void stop(); // the session ended: what we shared stops, what was mounted here goes
  void shutdown(); // the app ends: unmounted before the proxies go

private:
  struct Mount {
    int id;
    std::string at;
  };
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  void there(std::function<void()> fn) { net_.loop()->post(std::move(fn)); }
  void back(std::function<void()> fn) {
    loop_.post([alive = mine_, fn = std::move(fn)] { if (!alive.expired()) fn(); });
  }
  struct Race;
  void reach(std::vector<std::string> hosts, int port, const std::string &fp, std::function<void(const std::string &)> then); // there; then: there
  void room(std::function<void()> then); // the oldest goes while there are too many
  void unmount(const Mount &m, std::function<void()> then);

  Loop &loop_;
  std::unique_ptr<Mounter> mounter_;
  const Hooks h_;
  std::vector<Mount> mounts_;
  int next_ = 0, gen_ = 0; // gen_: each time it stops
  bool over_ = false;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  const std::weak_ptr<bool> mine_ = alive_;
  // There only:
  std::unique_ptr<LiveDav> dav_;
  std::map<int, std::unique_ptr<ShareProxy>> proxies_;
  Net net_;
};

} // namespace td
