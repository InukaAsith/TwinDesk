// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "tether.h"
#include "jstext.h"
#include "uri.h"

namespace td {

namespace {
constexpr int kPhonePorts[] = {31417, 31427, 31437}; // the phone's side of adb reverse, the next one when one is taken there
constexpr int kWatchMs = 3000, kHelloMs = 5000, kAdbMs = 5000;
constexpr int64_t kRetryMs = 10000;
std::string megabytes(uint64_t n) { return std::to_string((n + 500000) / 1000000) + " MB"; }
} // namespace

// ---- on the server's thread ----

TetherServer::~TetherServer() {
  for (const L &l : std::set<L>(lines_)) clock_.cancel(l->timer), l->relay.reset(), l->sock->destroy();
}
int TetherServer::listen(std::string &error) {
  if (!server_) server_ = net_.listen(0, [this](std::shared_ptr<TcpSock> s) { accept(std::move(s)); }, error);
  return server_ ? server_->port : 0;
}
void TetherServer::close() {
  token_.clear();
  if (const L l = std::exchange(stream_, nullptr)) drop(l), h_.stream(nullptr);
  server_.reset();
}
void TetherServer::drop(const L &l) {
  clock_.cancel(std::exchange(l->timer, 0));
  l->relay.reset();
  l->sock->destroy();
  lines_.erase(l);
}

void TetherServer::accept(std::shared_ptr<TcpSock> s) {
  const L l = std::make_shared<Line>();
  l->sock = std::move(s);
  lines_.insert(l);
  const std::weak_ptr<Line> me = l;
  l->timer = clock_.after(kHelloMs, [this, me] { if (const L l = me.lock()) l->timer = 0, refuse(l, "no hello"); });
  l->sock->onData = [this, me](std::string_view d) {
    const L l = me.lock();
    if (l && lines_.count(l)) l->step == 2 ? feed(l, d) : hello(l, d);
  };
  l->sock->onClose = [this, me](const std::string &) { if (const L l = me.lock()) ended(l); };
}
void TetherServer::refuse(const L &l, const char *why) {
  h_.log(std::string("a stream was refused: ") + why);
  drop(l);
}

void TetherServer::hello(const L &l, std::string_view d) {
  l->buf.append(d);
  while (l->step < 2) {
    const size_t at = l->buf.find('\n');
    if (at == l->buf.npos ? l->buf.size() > 512 : at > 512) return refuse(l, "hello too long");
    if (at == l->buf.npos) return;
    const std::string line = js::trim(l->buf.substr(0, at));
    l->buf.erase(0, at + 1);
    if (token_.empty()) return refuse(l, "not offered");
    if (!l->step) {
      const std::string nonce = line.compare(0, 5, "TDT1 ") ? "" : line.substr(5);
      if (nonce.size() < 32 || nonce.size() > 64 || !isHex(nonce, nonce.size())) return refuse(l, "bad hello");
      l->ours = h_.secret(16);
      l->sock->write(hmacHex(token_, "r" + nonce) + " " + l->ours + "\n");
      l->step = 1;
    } else {
      if (!uri::same(line, hmacHex(token_, "p" + l->ours))) return refuse(l, "wrong proof");
      l->step = 2;
    }
  }
  clock_.cancel(std::exchange(l->timer, 0));
  if (stream_) drop(L(stream_)); // the phone started again: this one replaces it
  stream_ = l;
  Relay::Hooks h;
  h.write = [s = l->sock.get()](std::string p) { s->write(std::move(p)); };
  h.dns = h_.dns, h.random = h_.random;
  l->relay = std::make_unique<Relay>(clock_, net_, std::move(h));
  l->packets = std::make_unique<IpPackets>([r = l->relay.get()](std::string_view p) { r->feed(p); });
  h_.log("the phone is on this computer’s internet");
  h_.stream(l->relay->counts);
  const std::string rest = std::exchange(l->buf, "");
  if (!rest.empty()) feed(l, rest);
}

void TetherServer::feed(const L &l, std::string_view d) {
  if (l->packets->push(d)) return;
  h_.log("the stream broke");
  l->sock->destroy();
  ended(l);
}

void TetherServer::ended(const L &l) {
  if (!lines_.count(l)) return;
  const auto counts = l->relay ? l->relay->counts : nullptr;
  drop(l);
  if (stream_ != l) return;
  stream_.reset();
  h_.log("the phone's stream ended (" + megabytes(counts->down) + " down, " + megabytes(counts->up) + " up)");
  h_.stream(nullptr);
}

// ---- between the two ----

// The server's thread, made with the first phone that takes it. In tests it's all on the caller's.
struct Tether::Side : std::enable_shared_from_this<Side> {
  std::unique_ptr<LoopSockets> sockets;
  std::unique_ptr<TetherServer> server; // only touched there
  Loop *home = nullptr;
  std::unique_ptr<Net> net; // null: tests

  void run(std::function<void(TetherServer &)> fn) {
    if (!net) return fn(*server);
    net->loop()->post([me = shared_from_this(), fn = std::move(fn)] { fn(*me->server); });
  }
  void back(std::function<void()> fn) {
    if (!net) return fn();
    home->post(std::move(fn));
  }
};

Tether::Tether(Clock &clock, Loop *loop, Hooks h) : clock_(clock), h_(std::move(h)), side_(std::make_shared<Side>()) {
  side_->home = loop;
  if (loop) side_->net = std::make_unique<Net>();
}
Tether::~Tether() {
  clock_.cancel(timer_);
  timer_ = 0;
  stop("closing");
  alive_.reset();
  if (!side_->net) return;
  finish(*side_->net, [side = side_.get()] { side->server.reset(), side->sockets.reset(); });
  side_->net.reset();
}

// ---- the session ----

void Tether::started() {
  can_ = sent_ = false, state_ = "off", error_.clear();
  h_.change();
}
void Tether::stopped() {
  can_ = sent_ = false;
  stop("session ended");
  h_.change();
}

void Tether::message(const Json &m) {
  if (m["t"].is("tether.set")) return act("set", Json{{"on", js::truthy(m["on"])}}); // Stop in the phone's notification
  const bool was = can_;
  can_ = m["can"].kind() == Json::Bool && m["can"].yes();
  const Json &s = m["state"];
  state_ = s.is("ask") || s.is("starting") || s.is("on") || s.is("error") ? s.s() : "off";
  why_ = js::cut(m["why"].s(), 200);
  if (can_ && !was) h_.log("the phone can take Internet over USB");
  if (state_ == "off" && sent_ && h_.on()) tried_ = 0; // its stream ended (unplugged): again once it's back
  sync();
  h_.change();
}

// ---- on or off ----

void Tether::act(const std::string &a, const Json &r) {
  if (a != "set") return;
  h_.set(js::truthy(r["on"]));
  tried_ = 0, error_.clear();
  sync();
  h_.change();
}

void Tether::watch() {
  timer_ = clock_.after(kWatchMs, [this] { watch(), sync(); });
}

// Running when switched on, the phone can and it's on the cable; else not.
void Tether::sync() {
  const auto p = h_.peer();
  const bool want = h_.on() && p && can_;
  if (want && !timer_) watch();
  if (!want) {
    clock_.cancel(std::exchange(timer_, 0));
    if (sent_ || listening_) stop("switched off");
    return;
  }
  const std::string serial = h_.cable(p->id);
  if (serial.empty()) {
    if (!serial_.empty()) stop("unplugged");
    return say("Plug the phone into this computer with USB debugging on");
  }
  if (busy_) return;
  const bool live = stream_ || state_ == "ask" || state_ == "starting" || state_ == "on";
  if ((sent_ && serial_ == serial && live) || clock_.now() - tried_ < kRetryMs) return;
  tried_ = clock_.now(), busy_ = true;
  start(serial);
}

void Tether::say(const std::string &e) {
  if (error_ == e) return;
  error_ = e;
  if (!e.empty()) h_.log(e);
  h_.change();
}
void Tether::failed(const std::string &why) {
  say(why);
  busy_ = false;
}

void Tether::start(const std::string &serial) {
  if (listening_) return reverse(serial, 0, "");
  if (!side_->server) {
    TetherServer::Hooks h;
    std::weak_ptr<Side> side = side_;
    const auto here = [side](std::function<void()> fn) { if (const auto s = side.lock()) s->back(std::move(fn)); };
    h.stream = [here, fn = safe([this](std::shared_ptr<RelayCounts> c) {
      const bool was = bool(stream_);
      stream_ = std::move(c);
      if (!stream_ && !was) return; // it was stopped here
      if (!stream_) tried_ = 0; // plugged in again: offered again
      h_.change();
    })](std::shared_ptr<RelayCounts> c) { here([fn, c] { fn(c); }); };
    h.log = [here, fn = safe([this](const std::string &s) { h_.log(s); })](const std::string &s) { here([fn, s] { fn(s); }); };
    h.secret = h_.secret, h.dns = h_.dns;
    h.random = h_.random ? h_.random : [] { return uint32_t(std::stoul(randomHex(4), nullptr, 16)); };
    Side *s = side_.get();
    if (s->net) s->sockets = std::make_unique<LoopSockets>(*s->net->loop()), s->server = std::make_unique<TetherServer>(*s->net->loop(), *s->sockets, std::move(h));
    else s->server = std::make_unique<TetherServer>(clock_, *h_.net, std::move(h));
  }
  const int gen = gen_;
  const auto listened = safe([this, serial, gen](int port, const std::string &error) {
    if (!port) return failed(error);
    if (gen == gen_) port_ = port, listening_ = true;
    reverse(serial, 0, "");
  });
  side_->run([side = side_.get(), listened](TetherServer &s) {
    std::string error;
    const int port = s.listen(error);
    side->back([listened, port, error] { listened(port, error); });
  });
}

void Tether::reverse(const std::string &serial, size_t at, const std::string &last) {
  if (at == std::size(kPhonePorts)) return failed("adb reverse didn’t work through the cable" + (last.empty() ? "" : " (" + last + ")"));
  const int port = kPhonePorts[at];
  h_.adb({"-s", serial, "reverse", "tcp:" + std::to_string(port), "tcp:" + std::to_string(port_)}, kAdbMs, safe([this, serial, at, port](const Adb::Result &r) {
    if (r.code != 0) return reverse(serial, at + 1, r.err.substr(0, r.err.find('\n')));
    offered(serial, port);
    busy_ = false;
  }));
}

void Tether::offered(const std::string &serial, int port) {
  const auto p = h_.peer();
  if (!p || !h_.on() || !listening_) { // … or switched off and on again meanwhile: what adb leads to is gone
    if (p && h_.on()) tried_ = 0;
    return unreverse(serial, port);
  }
  serial_ = serial, phonePort_ = port, sent_ = true, error_.clear();
  const std::string token = h_.secret(32);
  side_->run([token](TetherServer &s) { s.token(token); });
  h_.send(Json{{"t", "tether"}, {"on", true}, {"port", port}, {"token", token}});
  h_.log("offered to " + p->name + " on its 127.0.0.1:" + std::to_string(port) + " (" + serial + ")");
  h_.change();
}

void Tether::stop(const char *why) {
  if (sent_ && h_.peer()) h_.send(Json{{"t", "tether"}, {"on", false}});
  if (sent_ || stream_) h_.log(std::string("stopped: ") + why);
  sent_ = false, stream_.reset();
  if (!serial_.empty() && phonePort_) unreverse(serial_, phonePort_);
  serial_.clear(), phonePort_ = 0;
  gen_++, listening_ = false, port_ = 0;
  if (side_->server) side_->run([](TetherServer &s) { s.close(); });
}
void Tether::unreverse(const std::string &serial, int port) {
  h_.adb({"-s", serial, "reverse", "--remove", "tcp:" + std::to_string(port)}, kAdbMs, [](const Adb::Result &) {});
}

Json Tether::view() const {
  // off | cable (waiting for it) | ask (the phone's VPN permission) | starting | on | error
  const bool on = h_.on();
  const char *s = !on || !can_ ? "off" : stream_ ? "on" : !error_.empty() && !sent_ ? "cable" : state_ == "error" ? "error" : state_ == "ask" ? "ask" : sent_ ? "starting" : "cable";
  return Json{{"can", can_}, {"on", on}, {"state", s}, {"why", state_ == "error" ? why_ : error_}, {"down", stream_ ? double(stream_->down) : 0.0}, {"up", stream_ ? double(stream_->up) : 0.0}, {"flows", stream_ ? int(stream_->flows) : 0}};
}

} // namespace td
