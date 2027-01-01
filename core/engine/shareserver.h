// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The two servers of the folders shared with a phone (shared/foldershare.js; the rest of it is foldershare.h). Both live on a thread of
// their own, and what they do on the disk on others: nothing of a file goes over the engine's.
//   ShareServer: this computer's folder for the phone, over HTTPS with the session's certificate: /<token>/<op>?p=<path>[&name=]
//   ShareProxy:  the file manager's plain HTTP on 127.0.0.1, to the phone's WebDAV over TLS, its certificate pinned
#pragma once
#include "disk.h"
#include "http.h"
#include "json.h"
#include <fstream>

namespace td {

struct ShareRoot {
  std::string name, path;
};
struct ShareState { // how it is when a request comes
  bool allowed = false; // whose address it is: the phone's in the session
  bool serving = false;
  std::string folder;
  bool top = false; // there are shared folders too: the phone sees them by name, and `folder` isn't used
  std::vector<ShareRoot> roots;
};

namespace share {
struct Place {
  bool ok = false, top = false;
  std::string p, root; // root: the real folder it's in
};
Place place(const ShareState &s, const std::string &rel, bool entry); // looks at the disk. entry: the name itself, not what a link points to
} // namespace share

class ShareServer {
public:
  // How it is now, asked for each request; then: on this server's thread.
  using Ask = std::function<void(const std::string &address, std::function<void(const ShareState &)> then)>;
  using Log = std::function<void(const std::string &)>;
  ShareServer(Loop &loop, Disk &disk, std::string token, Ask ask, Log log) : loop_(loop), disk_(disk), token_(std::move(token)), ask_(std::move(ask)), log_(std::move(log)) {}
  ~ShareServer();
  ShareServer(const ShareServer &) = delete;
  ShareServer &operator=(const ShareServer &) = delete;

  std::string listen(SslCtx ctx); // "" or what's wrong
  int port() const { return server_ ? server_->port() : 0; }
  bool on() const { return bool(server_); }
  void cut(const ShareState &now); // what streams from a folder the phone may no longer reach ends
  std::vector<std::string> close(); // and what streams. Half-written files that are still to be deleted, if the disk's threads end now

private:
  using A = HttpServer::AskedPtr;
  struct Live;
  using L = std::shared_ptr<Live>;
  struct Todo;
  void take(const A &a);
  void answer(const A &a, const ShareState &s);
  void done(const A &a, int code, const std::string &body = "");
  void read(const L &l);
  void write(const L &l);
  void landed(const L &l);
  void ends(const L &l);
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }

  Loop &loop_;
  Disk &disk_;
  const std::string token_;
  const Ask ask_;
  const Log log_;
  SslCtx ctx_;
  std::unique_ptr<HttpServer> server_;
  std::set<L> live_; // files on their way
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class ShareProxy {
public:
  struct To {
    std::string host;
    int port = 0;
    std::string fp; // the certificate's sha256
  };
  ShareProxy(Loop &loop, To to, std::function<void(const std::string &)> log);
  ShareProxy(const ShareProxy &) = delete;
  ShareProxy &operator=(const ShareProxy &) = delete;
  int port() const { return server_.port(); }
  const std::string &error() const { return server_.error(); }

private:
  void take(const HttpServer::AskedPtr &a);
  const To to_;
  const std::function<void(const std::string &)> log_;
  HttpClient client_;
  HttpServer server_;
};

} // namespace td
