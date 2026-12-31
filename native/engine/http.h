// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// HTTP requests with bodies too big for memory, as Node's https and http have them: connections kept for the next
// request, a body that waits while its reader is behind, over TLS (the session's port, the fingerprint pinned before
// a byte goes) or plain. What comes in is from the network: every length and every line is checked before it's used.
#pragma once
#include "web.h"
#include <deque>
#include <future>
#include <optional>
#include <thread>

namespace td {

// A thread for connections with a lot on them: reading, writing and encryption are there, not on the engine's main one,
// so that a big file never holds up the pointer (docs/native-progress.md, "The mouse never waits").
class Net {
public:
  Net() : thread_([l = loop_] { l->run(); }) {}
  ~Net() { loop_->stop(), thread_.join(); }
  Net(const Net &) = delete;
  Net &operator=(const Net &) = delete;
  const std::shared_ptr<Loop> &loop() const { return loop_; }

private:
  const std::shared_ptr<Loop> loop_ = std::make_shared<Loop>(); // a connection that's left over keeps it
  std::thread thread_;
};
// Runs fn on that thread, after all that was asked of it, and waits for it: what lives there ends there.
inline void finish(Net &net, std::function<void()> fn) {
  std::promise<void> done;
  net.loop()->post([&] { fn(), done.set_value(); });
  done.get_future().wait();
}

SslCtx tlsServer(const std::string &keyPem, const std::string &certPem); // for a server of its own; null: they can't be used
std::string addressOf(int fd); // who is at the other end

// One connection's bytes. Who holds it keeps it; the loop doesn't.
class Wire : public std::enable_shared_from_this<Wire> {
public:
  // With a net, what's here is only its near end: the connection itself is on that thread. The same calls, all on `loop`.
  static std::shared_ptr<Wire> dial(Loop &loop, Net *net, const std::string &address, int port, bool tls); // check error first
  static std::shared_ptr<Wire> take(Loop &loop, Net *net, std::unique_ptr<SSL, SslFree> ssl, int fd); // one that's open
  Wire(Loop &loop, std::unique_ptr<SSL, SslFree> ssl, int fd, bool open);
  virtual ~Wire();
  Wire(const Wire &) = delete;
  Wire &operator=(const Wire &) = delete;

  virtual void start();
  virtual void write(std::string b);
  virtual size_t waiting() const { return waiting_; } // written, not with the system yet
  virtual void pause(bool on);
  virtual void idle(int ms); // nothing either way this long: it's over ("stalled"); 0: never
  virtual void end(); // once everything written is out
  virtual void destroy(); // now; says nothing more
  virtual std::string fingerprint() const;
  std::string certificate() const; // theirs, whole (DER); "": none, or it's on another thread
  int fd() const { return fd_; }
  std::string error; // dial: why it can't

  // None is called from inside a call to this object. onClose is the last one; why: "" when they ended it.
  std::function<void()> onOpen, onDrain; // onDrain: some of what waited is out
  std::function<void(std::string_view)> onData;
  std::function<void(const std::string &why)> onClose;
  std::function<void()> onHalf; // set (not with a net): each direction ends by itself. They're through and ours still goes; onClose comes when both are

private:
  class Far;
  static std::shared_ptr<Wire> apart(Loop &loop, Net *net, std::shared_ptr<Wire> wire);
  void ready();
  void readSome();
  void flush();
  void wants();
  void soon();
  void gone(const std::string &why);
  bool half(); // they ended it
  void tick();
  Loop &loop_;
  std::unique_ptr<SSL, SslFree> ssl_;
  int fd_;
  bool connecting_ = false, open_, dead_ = false, paused_ = false, ending_ = false, soon_ = false, theirs_ = false; // theirs_: they're through, with onHalf
  bool readForWrite_ = false, writeForRead_ = false; // TLS may need one for the other
  std::deque<std::string> out_;
  size_t at_ = 0, waiting_ = 0; // at_: gone of the first
  int idle_ = 0, timer_ = 0, still_ = 0; // still_: quarters of idle_ without a byte (no clock: that can jump)
};

// How long a body is, and its bytes out of the connection's.
class Body {
public:
  enum How { None, Length, Chunked, Rest }; // Rest: until the connection ends
  bool from(const Request &head, bool answer, int status); // false: it can't be
  // Takes what it can from b. sink returns false to stop there for now.
  bool feed(std::string_view &b, const std::function<bool(std::string_view)> &sink); // false: broken
  bool done() const { return done_; }
  How how() const { return how_; }

private:
  How how_ = None;
  uint64_t left_ = 0;
  int part_ = 0; // Chunked: 0 its size, 1 its bytes, 2 the line after them, 3 the lines at the end
  size_t trailer_ = 0;
  std::string line_;
  bool done_ = true;
};

// One request with its answer, seen from either end: the other end's body comes in, ours goes out.
class Exchange : public std::enable_shared_from_this<Exchange> {
public:
  virtual ~Exchange() = default;
  void write(std::string b);
  void finish(); // that was all of ours
  size_t waiting() const { return wire_ ? wire_->waiting() : 0; }
  void pause(bool on);
  void idle(int ms);
  void destroy(); // the connection goes too; none of these is called any more
  bool gone() const { return over_; }

  std::function<void(std::string_view)> onData;
  std::function<void()> onEnd; // all of theirs is in
  std::function<void()> onDrain;
  std::function<void(const std::string &why)> onClosed; // the connection went before both were through

protected:
  friend class HttpServer;
  friend class HttpClient;
  virtual void dropped() = 0; // destroy(): whose connection it was closes it
  virtual void resumed() = 0; // pause(false)
  virtual void finished() {}
  std::shared_ptr<Wire> wire_; // while it's on it
  std::string head_; // goes with the first bytes of ours
  bool over_ = false, begun_ = false, finished_ = false, paused_ = false; // begun_: some of ours went
  int idleMs_ = 0;
};

class HttpServer {
  struct Conn;

public:
  class Asked final : public Exchange { // what someone asks us
  public:
    Request request;
    std::string from; // the address, where Handed had it
    void head(int status, uint64_t length, const std::string &lines = {}); // goes with the first bytes, or finish(). lines: headers in Content-Type's place, each with its \r\n
    void answer(int status); // with nothing in it
    void start(int status, const std::string &lines); // as another server gave it: lines says how long it is, and what's written is as it has to be
    std::shared_ptr<Wire> leave(); // the connection itself, no more the server's: for a WebSocket. Inside take(), of a request without a body
    std::function<void()> onSent; // all of ours is with the system

  private:
    friend class HttpServer;
    void dropped() override;
    void resumed() override;
    void finished() override;
    std::weak_ptr<Conn> conn_;
    bool keep_ = true, sent_ = false;
  };
  using AskedPtr = std::shared_ptr<Asked>;

  // take: false: not one of ours (404). net: the thread its connections are on; without, the loop.
  HttpServer(Loop &loop, int keepMs, std::function<bool(const AskedPtr &)> take, Net *net = nullptr) : loop_(loop), net_(net), keepMs_(keepMs), take_(std::move(take)) {}
  ~HttpServer();
  HttpServer(const HttpServer &) = delete;
  HttpServer &operator=(const HttpServer &) = delete;

  void adopt(Handed &&h) { adopt(Wire::take(loop_, net_, std::move(h.ssl), h.fd), std::move(h.bytes), std::move(h.from)); }
  bool listen(int port, bool here = false); // plain HTTP on every address, here: on 127.0.0.1 alone; false: error()
  std::function<void(int fd)> onAccept; // takes each new connection, and hands it to adopt() or closes it
  int port() const { return port_; }
  const std::string &error() const { return error_; }
  void close(); // no new connections, and the ones nothing goes on over end
  size_t connections() const { return conns_.size(); }

private:
  struct Conn {
    HttpServer *home; // while it's one of its connections
    std::shared_ptr<Wire> wire;
    std::string in; // came, not read yet
    std::string from;
    AskedPtr now;
    Body body;
    int timer = 0;
    bool ended = false, busy = false, begun = false, last = false; // ended: now's body is in; begun: some of the next head is; last: no next one
  };
  using ConnPtr = std::shared_ptr<Conn>;
  void adopt(std::shared_ptr<Wire> wire, std::string bytes, std::string from); // a connection, and what came on it already
  void accept();
  void feed(const ConnPtr &c, std::string_view b);
  void work(const ConnPtr &c, std::string_view b);
  void again(const ConnPtr &c); // soon, with what's left in `in`
  bool next(const ConnPtr &c, std::string_view &b);
  void sent(const ConnPtr &c); // maybe all of ours is out
  void through(const ConnPtr &c); // now may be done
  void refuse(const ConnPtr &c, int status);
  void wait(const ConnPtr &c, int ms);
  void drop(const ConnPtr &c, const std::string &why);

  Loop &loop_;
  Net *const net_;
  const int keepMs_;
  const std::function<bool(const AskedPtr &)> take_;
  std::set<ConnPtr> conns_;
  int fd_ = -1, port_ = 0, pause_ = 0;
  bool closed_ = false;
  std::string error_;
};

class HttpClient {
  struct Conn;

public:
  class Call final : public Exchange { // what we ask
  public:
    std::function<void()> onReady; // on a connection, and it's theirs: write() or finish() now
    std::function<void(int status)> onAnswer;
    bool answered() const { return answered_; }
    Request answer; // its headers, once it's there

  private:
    friend class HttpClient;
    void dropped() override;
    void resumed() override;
    std::weak_ptr<Conn> conn_;
    std::string key_, address_, fp_;
    int port_ = 0;
    bool answered_ = false, bare_ = false; // bare_: asked with HEAD, so no body comes
  };
  using CallPtr = std::shared_ptr<Call>;

  HttpClient(Loop &loop, bool tls, size_t most, Net *net = nullptr) : loop_(loop), net_(net), tls_(tls), most_(most) {} // net: as HttpServer's
  ~HttpClient();
  HttpClient(const HttpClient &) = delete;
  HttpClient &operator=(const HttpClient &) = delete;

  // fp: the certificate it has to be (TLS); nothing goes to anyone else.
  CallPtr request(const std::string &address, int port, const std::string &fp, const std::string &method, const std::string &path, const std::vector<std::pair<std::string, std::string>> &headers);
  void destroy(); // every connection; what was on them is told, later
  size_t connections() const { return conns_.size(); }

private:
  struct Conn {
    HttpClient *home;
    std::shared_ptr<Wire> wire;
    std::string key, in;
    std::shared_ptr<Call> now;
    Body body;
    int timer = 0, keepMs = 0; // keepMs: how long they keep it, as they said; 0: they didn't
    bool open = false, keep = true;
  };
  using ConnPtr = std::shared_ptr<Conn>;
  void give(const ConnPtr &c, const CallPtr &call);
  void go(const ConnPtr &c);
  void more(); // the ones that wait for a connection
  void feed(const ConnPtr &c, std::string_view b);
  void done(const ConnPtr &c);
  void drop(const ConnPtr &c, const std::string &why);

  Loop &loop_;
  Net *const net_;
  const bool tls_;
  const size_t most_;
  std::vector<ConnPtr> conns_;
  std::deque<CallPtr> queue_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
