// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk Web's doors to the network: the servers part of shared/web/webhub.js, on http.h. Plain HTTP and TLS, each connection on the Net's
// thread; a request for a WebSocket becomes a WebSock, as the `ws` module has them.
#pragma once
#include "http.h"

namespace td {

class WebSock : public std::enable_shared_from_this<WebSock> {
public:
  WebSock(Loop &loop, std::shared_ptr<Wire> wire, size_t max);
  ~WebSock() { loop_.cancel(timer_); }
  WebSock(const WebSock &) = delete;
  WebSock &operator=(const WebSock &) = delete;

  bool open() const { return state_ == 1; }
  void send(std::string_view text);
  void ping();
  void close(int code, std::string_view reason = {});
  void terminate(); // now, without a goodbye; onClose comes

  std::string ip, local; // the device's address, and ours it came to
  bool secure = false;
  // None is called from inside a call to this object. onClose is the last one.
  std::function<void(std::string &&)> onMessage; // texts
  std::function<void()> onPong, onClose;

private:
  friend class WebSite;
  void start(const std::string &first);
  void over();
  Loop &loop_;
  std::shared_ptr<Wire> wire_;
  int state_ = 1, timer_ = 0; // 1 open, 2 closing, 3 closed
  bool said_ = false; // our goodbye went
  Frames frames_;
};

class WebSite {
public:
  using Asked = HttpServer::AskedPtr;
  struct Peer {
    std::string ip, local; // theirs, ours
    bool secure = false;
  };
  struct Hooks {
    std::function<void(const Asked &, const Peer &)> ask;
    std::function<bool(const Request &)> welcome; // someone who wants a WebSocket; false: the connection ends
    std::function<void(const std::shared_ptr<WebSock> &)> socket;
  };
  WebSite(Loop &loop, Net *net, Hooks h) : loop_(loop), net_(net), on_(std::move(h)) {}
  ~WebSite();
  WebSite(const WebSite &) = delete;
  WebSite &operator=(const WebSite &) = delete;

  bool certificate(const std::string &keyPem, const std::string &certPem, const std::string &caPem); // for new connections from now on
  std::string listen(int port, bool secure); // "": it does; or why not (EADDRINUSE, …)
  void close(); // no new ones; what's being sent goes on

private:
  bool take(const Asked &a, bool secure);
  Loop &loop_;
  Net *const net_;
  const Hooks on_;
  SslCtx ctx_;
  std::vector<std::unique_ptr<HttpServer>> doors_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
