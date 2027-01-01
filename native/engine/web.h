// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// HTTPS and WebSockets, as Node's https and the `ws` module have them: the same answers to a bad request or a bad
// frame, the same close codes, the same order of events. No compression (we never had it on).
// Whatever comes in here is from the network: every length is checked before it's used.
#pragma once
#include "loop.h"
#include <memory>
#include <openssl/ssl.h>
#include <set>
#include <string>
#include <string_view>

namespace td {

struct SslFree {
  void operator()(SSL *s) const { SSL_free(s); }
  void operator()(SSL_CTX *c) const { SSL_CTX_free(c); }
};
using SslCtx = std::shared_ptr<SSL_CTX>;

void nonblock(int fd); // … and not for programs we start, and small packets at once
std::string netError(int e); // ECONNRESET, …

struct Request {
  std::string method, path;
  std::vector<std::pair<std::string, std::string>> headers; // names in small letters
  const std::string *header(std::string_view name) const;
};

// A connection whose first request isn't for a WebSocket: all of it, for http.h.
struct Handed {
  std::unique_ptr<SSL, SslFree> ssl;
  int fd;
  std::string bytes; // what came on it
  std::string from = {}; // whose address
};

// Frames, both ways round. Fed bytes, it says messages; anything against the protocol ends it with a close code.
class Frames {
public:
  struct Out {
    std::function<void(std::string &&, bool binary)> message;
    std::function<void(std::string &&)> ping, pong;
    std::function<void(int code, std::string &&reason)> close; // 1005: it gave none
    std::function<void(int code, const std::string &why)> bad;
  };
  Frames(bool server, size_t max, Out out) : server_(server), max_(max), out_(std::move(out)) {}
  void feed(std::string_view b);
  bool ended() const { return ended_; }
  // One whole frame; mask: from a client.
  static std::string frame(int opcode, std::string_view data, bool mask);

private:
  bool one(); // reads a frame if all of it is here
  bool fail(int code, const char *why);
  const bool server_;
  const size_t max_;
  const Out out_;
  std::string in_, message_;
  size_t at_ = 0; // read so far of in_
  int opcode_ = 0; // of the message in pieces
  size_t pieces_ = 0;
  bool ended_ = false;
};

class WebSocket : public std::enable_shared_from_this<WebSocket> {
public:
  enum State { Connecting, Open, Closing, Closed };

  // Client: dials wss://address:port/ and trusts nobody: look at fingerprint() on open.
  static std::shared_ptr<WebSocket> dial(Loop &loop, const std::string &address, int port, size_t max, int handshakeMs);

  WebSocket(Loop &loop, SslCtx ctx, int fd, bool server, size_t max);
  ~WebSocket();
  WebSocket(const WebSocket &) = delete;
  WebSocket &operator=(const WebSocket &) = delete;

  State state() const { return state_; }
  bool open() const { return state_ == Open; }
  void send(std::string_view text);
  void ping();
  void close(int code = 1005, std::string_view reason = {});
  void terminate(); // now, without a goodbye
  size_t buffered() const { return out_.size() - sent_; }

  std::string address, localAddress, error; // error: what the system said went wrong
  int remotePort = 0, localPort = 0;
  uint32_t from = 0; // the address of ours it was made to start from (ownnet.h); 0: as the system chose
  std::string fingerprint() const; // the other end's certificate: sha256, plain hex; "": none

  // Never called from inside a call to this object. onClose is the last one.
  std::function<void()> onOpen;
  std::function<void(std::string &&, bool binary)> onMessage;
  std::function<void()> onData; // bytes came, of whatever
  std::function<void(int code, const std::string &reason)> onClose;

private:
  friend class WebServer;
  void start();
  void ready(bool read, bool write);
  bool handshake();
  void readSome();
  void flush();
  void wants();
  void missed(int error);
  void gone(const std::string &why); // the connection went
  void head(); // looks for the end of the HTTP head in head_
  void hand();
  void upgrade(const Request &r);
  void answer(int status, const char *text, const std::string &body = {}, const char *extra = "");
  void opened(std::string rest);
  void finish(); // both said goodbye: end our half, wait for theirs
  void write(std::string_view b);

  Loop &loop_;
  const SslCtx ctx_;
  std::unique_ptr<SSL, SslFree> ssl_;
  int fd_;
  const bool server_;
  State state_ = Connecting;
  bool shook_ = false, upgraded_ = false, wantWrite_ = false, ending_ = false, ended_ = false, dead_ = false, connecting_ = false;
  bool closeSent_ = false, closeSeen_ = false;
  int closeCode_ = 1006;
  std::string closeReason_, head_, out_, key_;
  size_t sent_ = 0;
  int timer_ = 0;
  Frames frames_;
  class WebServer *web_ = nullptr; // while it's a server's and not open yet
};

class WebServer {
public:
  WebServer(Loop &loop, const std::string &keyPem, const std::string &certPem, size_t max); // throws when they aren't a pair
  ~WebServer();
  WebServer(const WebServer &) = delete;
  WebServer &operator=(const WebServer &) = delete;

  bool listen(int port); // false: error() says why (EADDRINUSE, …)
  const std::string &error() const { return error_; }
  int port() const { return port_; }
  bool listening() const { return fd_ >= 0; }
  void close(); // no new ones; the open ones stay
  void take(int fd); // one that came another way (relay.h), as if it had come here

  std::function<void(std::shared_ptr<WebSocket>)> onSocket;
  std::function<void()> onSecure; // someone's TLS is up
  std::function<void(Handed &&)> onHttp; // what isn't a WebSocket; without: 404
  std::function<void(int fd)> onRelay; // a connection that starts with 0 or 1 is its owner's (oneport.h); without: none is looked at

private:
  friend class WebSocket;
  void accept();
  void first(int fd); // what it says first is here
  void secure(int fd);
  Loop &loop_;
  const size_t max_;
  SslCtx ctx_;
  int fd_ = -1, port_ = 0, pause_ = 0;
  std::string error_;
  std::set<std::shared_ptr<WebSocket>> waiting_; // not open yet
  std::map<int, int> silent_; // said nothing yet: its timer
};

} // namespace td
