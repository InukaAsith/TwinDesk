// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's internet on this computer: shared/phonenet.js, where it's written what it's for. This computer's system proxy points at a
// small one here (HTTP and SOCKS5 on one port), and each connection is one the phone opens, looking the name up there.
//   computer -> phone: phonenet {on: true, token} | {on: false}
//   phone -> computer: phonenet.state {can, state: off | on | error, why?, port, addrs: [IPv4], vpn}
//   to the phone's relay: TDN1 <nonce> <host> <port> <HMAC>, answered by OK or ERR …
// The switch is on the main thread; the proxy and what goes through it are on one of their own; the system's proxy is changed on another.
#pragma once
#include "crypto.h"
#include "http.h"
#include "inorder.h"
#include "phonehub.h"
#include "sockets.h"
#include <atomic>

namespace td {

struct NetCounts { // from any thread
  std::atomic<uint64_t> down{0}, up{0};
  std::atomic<int> open{0};
};

class PhoneProxy { // on its thread
public:
  struct Way { // to the phone
    std::string token;
    int port = 0;
    std::vector<std::string> at; // its addresses, the likely one first
  };
  PhoneProxy(Clock &clock, Sockets &net, std::function<std::string(int)> secret) : clock_(clock), net_(net), secret_(std::move(secret)) {}
  ~PhoneProxy() { close(); }
  PhoneProxy(const PhoneProxy &) = delete;
  PhoneProxy &operator=(const PhoneProxy &) = delete;
  int listen(std::string &error); // the port; 0: it can't
  void way(Way w) { way_ = std::move(w); }
  void cut(); // every connection
  void unlisten() { server_.reset(); }
  void close() { cut(), unlisten(); }
  const std::shared_ptr<NetCounts> counts = std::make_shared<NetCounts>();

private:
  struct Line { // a program's connection and the phone's
    std::shared_ptr<TcpSock> here, there;
    std::string in, answer; // answer: the phone's, so far
    enum { First, Http, Socks, SocksAsk, Dial, Through, Bye } step = First;
    std::string host, nonce;
    int port = 0, timer = 0;
    size_t tried = 0;
    Way way;
    std::function<void()> up; // the phone's OK came
    std::function<void(const std::string &why)> down;
  };
  using L = std::shared_ptr<Line>;
  void accept(std::shared_ptr<TcpSock> s);
  void came(const L &l, std::string_view d);
  void http(const L &l);
  void socks(const L &l);
  void dial(const L &l, const std::string &host, int port);
  void next(const L &l, const std::string &why);
  void phone(const L &l, std::string_view d);
  void refused(const L &l, const std::string &why);
  void through(const L &l);
  void bye(const L &l, std::string text); // says it, then it's over
  void closed(const L &l, bool ours, bool clean);
  void drop(const L &l);
  void count() { counts->open = int(lines_.size() + through_); }

  Clock &clock_;
  Sockets &net_;
  const std::function<std::string(int)> secret_;
  std::unique_ptr<Sockets::Listener> server_;
  std::set<L> lines_;
  size_t through_ = 0;
  Way way_;
};

class SysProxy { // this computer's proxy setting. None: it's set by hand (the Mac, KDE)
public:
  using Set = std::function<void(const std::string &error, const Json &saved)>; // as it was
  using Done = std::function<void(const std::string &error)>;
  virtual ~SysProxy() = default;
  virtual void set(int port, Set done) = 0;
  virtual void restore(const Json &saved, Done done) = 0;
  // The engine ends: what was asked for is done, and undo: a set that hasn't said it's done yet is put back. False: it can't tell.
  virtual bool finish(bool undo) = 0;

  // The Windows helper's sysProxyGet and sysProxySet: Helper::request. It puts the proxy back itself as it ends.
  using Request = std::function<void(const std::string &cmd, Json args, std::function<void(const std::string &error, const Json &m)> done)>;
  static std::unique_ptr<SysProxy> windows(Request request);
  // gsettings: GNOME, Cinnamon, Budgie, Pantheon, Unity. desktop: XDG_CURRENT_DESKTOP; null for the others.
  using Run = std::function<int(const std::vector<std::string> &command, std::string &out)>; // waits for it; the exit code
  static std::unique_ptr<SysProxy> gnome(Loop *loop, const std::string &desktop, Run run = {});
};

class PhoneNet final : public PhoneHub::Part {
public:
  struct Hooks {
    std::function<std::optional<PhoneHub::Peer>()> peer;
    std::function<bool()> ble;
    std::function<std::string()> address; // where the phone is, in the session
    std::function<bool()> on; // settings.hub.phoneNet
    std::function<void(bool on)> set; // and kept
    std::function<void(const Json &)> send;
    std::function<void()> change;
    std::function<void(const std::string &)> log;
    std::function<std::string(int bytes)> secret = randomHex;
    std::string file; // phonenet-proxy.json: the system's proxy as it was, while it's changed
    Sockets *net = nullptr; // tests: what plays the network, all of it on the caller's thread then
  };
  PhoneNet(Clock &clock, Loop *loop, std::unique_ptr<SysProxy> proxy, Hooks h); // puts back what a crash left
  ~PhoneNet() override;

  Json view() const override;
  void act(const std::string &a, const Json &r) override; // {a: set, on}
  void started() override;
  void stopped() override;
  void message(const Json &m) override;

private:
  struct Side;
  struct Op {
    bool set; // else put back
    Json saved;
    bool file; // which is in the file
    std::function<void()> then;
  };
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  void sync();
  void say(const std::string &error);
  bool wanted() const;
  void way();
  void start();
  void begin(); // the proxy listens
  void begun(const std::string &error);
  void stop(const std::string &why);
  void unlisten();
  void done(const std::string &error);
  void landed(const std::string &error, const Json &saved); // the system's proxy points here
  void queue(Op op); // changes of the system's proxy: one at a time, in order
  void nextOp();

  Clock &clock_;
  const Hooks h_;
  std::shared_ptr<Side> side_;
  std::unique_ptr<SysProxy> proxy_;
  std::deque<Op> ops_; // the first is on its way when op_
  bool op_ = false, can_ = false, sent_ = false, listening_ = false, proxied_ = false, busy_ = false;
  std::string token_, error_;
  struct {
    std::string state = "off", why;
    int port = 0;
    std::vector<std::string> at;
    bool vpn = false;
  } phone_;
  Json saved_;
  int port_ = 0, gen_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
