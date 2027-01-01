// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacble.h"
#include "js.h"
#include "jstext.h"
#include "net.h"
#ifndef _WIN32
#include <netdb.h>
#endif

namespace td::mac {

namespace {
constexpr int kStaleMs = 15000, kLinkMs = 20000, kOpenMs = 15000, kPruneMs = 5000, kDialMs = 16000;
const char *const kAway = "That tablet isn’t near over Bluetooth.";
std::string str(const Json &v, size_t n) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }

// A connection on its way to a phone, until it says ok or no.
struct Dial : std::enable_shared_from_this<Dial> {
  Dial(Loop &l, Dialled d) : loop(l), done(std::move(d)) {}
  Loop &loop;
  Dialled done;
  int fd = -1, timer = 0;
  bool up = false;
  std::string hello, got;
  void end(const std::string &error) {
    loop.cancel(timer);
    if (fd >= 0) loop.unwatch(fd);
    if (!error.empty() && fd >= 0) net::close(fd);
    if (const auto fn = std::exchange(done, nullptr)) fn(error, error.empty() ? std::exchange(fd, -1) : -1);
  }
  void failed(int e) { end(e == ECONNREFUSED ? "Nothing answers there. Is “Let computers connect” on?" : strerror(e)); }
  void ready(bool read, bool write) {
    // A refused dial can yield only POLLERR/POLLHUP on macOS. Loop reports those as readable.
    if (!up && (read || write)) {
      int e = 0;
      socklen_t n = sizeof e;
      if (getsockopt(fd, SOL_SOCKET, SO_ERROR, reinterpret_cast<char *>(&e), &n) < 0) return failed(net::error());
      if (e) return failed(e);
      up = true;
      if (net::send(fd, hello.data(), hello.size()) != ssize_t(hello.size())) return failed(net::error() ? net::error() : EPIPE); // a new connection has room for a line
      return loop.want(fd, true, false);
    }
    if (!read || !up) return;
    // Only up to the end of its line: what comes after it is the session's.
    char b[65];
    const ssize_t n = net::recv(fd, b, sizeof b, MSG_PEEK);
    if (n < 0) return net::again(net::error()) ? void() : failed(net::error());
    if (n == 0) return end("The phone closed the connection");
    const auto *nl = static_cast<const char *>(memchr(b, '\n', size_t(n)));
    const ssize_t take = nl ? nl - b + 1 : n;
    if (net::recv(fd, b, size_t(take)) != take) return end("The phone closed the connection");
    got.append(b, size_t(take));
    if (!nl) return got.size() > 64 ? end("Not a TwinDesk phone") : void();
    const std::string line = js::trim(got);
    end(line == "ok" ? "" : line == "no" ? "The phone isn’t accepting a computer now" : "Not a TwinDesk phone");
  }
};
} // namespace

std::optional<Target> target(const std::string &typed, int port) {
  const std::string v = js::trim(typed);
  std::string rest;
  Target t;
  const auto in = [](const std::string &s, const char *more) { return !s.empty() && std::all_of(s.begin(), s.end(), [more](char c) { return isalnum(uint8_t(c)) || strchr(more, c); }); };
  if (!v.empty() && v[0] == '[') {
    const size_t e = v.find(']');
    if (e == v.npos) return {};
    t.address = v.substr(1, e - 1), rest = v.substr(e + 1);
    if (t.address.empty() || t.address.find_first_not_of("0123456789abcdefABCDEF:.") != t.address.npos) return {};
  } else {
    const size_t e = v.find(':');
    t.address = v.substr(0, e), rest = e == v.npos ? "" : v.substr(e);
    if (!in(t.address, ".-") || t.address.size() > 253) return {};
  }
  t.port = port;
  if (!rest.empty()) {
    if (rest[0] != ':' || rest.size() < 2 || rest.size() > 6 || rest.find_first_not_of("0123456789", 1) != rest.npos) return {};
    t.port = std::stoi(rest.substr(1));
  }
  return t.port > 0 && t.port < 65536 ? std::optional<Target>(t) : std::nullopt;
}

void dialPhone(Loop &loop, Disk &disk, const Target &to, const std::string &id, Dialled done) {
  if (id.empty() || id.size() > 64 || !std::all_of(id.begin(), id.end(), [](char c) { return isalnum(uint8_t(c)) || c == '_' || c == '-'; })) return done("This computer has no id yet", -1);
  const auto d = std::make_shared<Dial>(loop, std::move(done));
  d->hello = "TDD1 " + id + "\n";
  d->timer = loop.after(kDialMs, [d] { d->end("The phone didn’t answer"); });
  disk.run([d, to]() -> std::function<void()> { // a name may take a while
    addrinfo hints{}, *l = nullptr;
    hints.ai_socktype = SOCK_STREAM;
    const int e = getaddrinfo(to.address.c_str(), std::to_string(to.port).c_str(), &hints, &l);
    sockaddr_storage a{};
    socklen_t n = 0;
    const std::string why = e ? gai_strerror(e) : "";
    if (!e && l) memcpy(&a, l->ai_addr, n = socklen_t(l->ai_addrlen));
    if (l) freeaddrinfo(l);
    return [d, a, n, why] {
      if (!d->done) return; // too late
      if (!n) return d->end(why.empty() ? "No such address" : why);
      d->fd = net::socket(a.ss_family, SOCK_STREAM);
      if (d->fd < 0) return d->failed(net::error());
      net::nonblock(d->fd);
      if (net::connect(d->fd, reinterpret_cast<const sockaddr *>(&a), n) != 0 && !net::pending(net::error())) return d->failed(net::error());
      d->loop.watch(d->fd, true, [d](bool r, bool w) { d->ready(r, w); });
    };
  });
}

// ---- tablets near over Bluetooth ----

Tablets::Tablets(Loop &loop, Clock &clock, Helper &helper, std::function<Json()> self, std::function<void()> change)
    : loop_(loop), clock_(clock), helper_(helper), self_(std::move(self)), change_(std::move(change)) {
  helper_.onEvent.push_back([this, alive = std::weak_ptr<bool>(alive_)](const std::string &name, const Json &m) { if (alive.lock()) event(name, m); });
  helper_.onReady.push_back([this, alive = std::weak_ptr<bool>(alive_)] {
    if (!alive.lock()) return;
    links_.list.clear();
    if (radio_) helper_.send("blpScan", Json{{"on", true}});
  });
  prune_ = clock_.after(kPruneMs, [this] { prune(); });
}
Tablets::~Tablets() {
  alive_.reset();
  clock_.cancel(burst_), clock_.cancel(prune_);
  for (const auto &x : waits_) for (const Wait &w : x.second) clock_.cancel(w.timer);
  if (std::exchange(radio_, false)) helper_.send("blpScan", Json{{"on", false}});
  while (!ways_.empty()) closePipe(std::string(ways_.begin()->first));
  for (const auto &x : links_.list) helper_.send("blpDrop", Json{{"dev", x.first}});
}

void Tablets::scan(int ms) {
  clock_.cancel(burst_);
  burst_ = clock_.after(ms, [this] { burst_ = 0, radio(); });
  radio();
}
void Tablets::stopScan() { clock_.cancel(burst_), burst_ = 0, radio(); }
void Tablets::radio() {
  const bool on = burst_ != 0;
  if (on == radio_) return;
  radio_ = on;
  helper_.send("blpScan", Json{{"on", on}});
  change_();
}
Json Tablets::view() const {
  Json l = Json::List{};
  for (const auto &x : found_.list) l.push(Json{{"id", x.second.id}, {"name", x.second.name}});
  return Json{{"scanning", burst_ != 0}, {"tablets", l}};
}

void Tablets::open(const std::string &id, Opened done) {
  const Found *f = found_.find(id);
  if (!f) return done(kAway, 0);
  const std::string dev = f->dev;
  closePipe(dev);
  const bool *up = links_.find(dev);
  if (up && *up) return pipe(dev, std::move(done));
  link(dev, [this, dev, done = std::move(done)](const std::string &e) { e.empty() ? pipe(dev, done) : done(e, 0); });
}
void Tablets::link(const std::string &dev, std::function<void(const std::string &)> done) {
  wait("blp.linked", dev, kLinkMs, [this, dev, done = std::move(done)](const std::string &e) {
    if (!e.empty()) links_.erase(dev), helper_.send("blpDrop", Json{{"dev", dev}});
    done(e);
  });
  links_.set(dev, false);
  Json hello = self_();
  hello.set("as", "client");
  helper_.send("blpLink", Json{{"dev", dev}, {"hello", hello.text()}});
}
// Its end is a port here that takes one connection: the session's.
void Tablets::pipe(const std::string &dev, Opened done) {
  const int fd = net::socket(AF_INET, SOCK_STREAM);
  sockaddr_in a{};
  a.sin_family = AF_INET, a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
  socklen_t len = sizeof a;
  if (fd < 0 || bind(fd, reinterpret_cast<sockaddr *>(&a), len) != 0 || listen(fd, 1) != 0 || getsockname(fd, reinterpret_cast<sockaddr *>(&a), &len) != 0) {
    const std::string why = strerror(net::error());
    if (fd >= 0) net::close(fd);
    return done(why, 0);
  }
  net::nonblock(fd);
  closePipe(dev);
  const int n = ++next_;
  Way &w = ways_[dev];
  w.listen = fd, w.n = n;
  loop_.watch(fd, false, [this, dev, fd](bool, bool) {
    const int s = net::accept(fd);
    if (s < 0) return;
    loop_.unwatch(fd), net::close(fd); // one session a pipe
    Way &w = ways_[dev];
    w.listen = -1;
    w.pipe = ble::Pipe::of(loop_, helper_, dev, "blpSend", s, [this](ble::Pipe &p) {
      const std::string dev = p.dev;
      const auto x = ways_.find(dev);
      if (x == ways_.end() || x->second.pipe.get() != &p) return;
      const Way gone = std::move(x->second); // until this has returned
      ways_.erase(x);
      helper_.send("blpEnd", Json{{"dev", dev}});
    });
  });
  wait("blp.opened", dev, kOpenMs, [this, dev, n, port = int(ntohs(a.sin_port)), done = std::move(done)](const std::string &e) {
    const auto x = ways_.find(dev);
    if (!e.empty() && x != ways_.end() && x->second.n == n) closePipe(dev);
    done(e, e.empty() ? port : 0);
  });
  helper_.send("blpOpen", Json{{"dev", dev}, {"as", "client"}});
}
void Tablets::closePipe(const std::string &dev) {
  const auto x = ways_.find(dev);
  if (x == ways_.end()) return;
  const Way w = std::move(x->second);
  ways_.erase(x);
  if (w.listen >= 0) loop_.unwatch(w.listen), net::close(w.listen);
  if (w.pipe) w.pipe->close();
}

void Tablets::wait(const std::string &event, const std::string &dev, int ms, std::function<void(const std::string &)> done) {
  const std::string key = event + ":" + dev;
  const int n = ++next_;
  waits_[key].push_back({n, clock_.after(ms, [this, key, n] {
    auto &l = waits_[key];
    const auto x = std::find_if(l.begin(), l.end(), [n](const Wait &w) { return w.n == n; });
    const auto fn = std::move(x->done);
    l.erase(x);
    if (l.empty()) waits_.erase(key);
    fn("The tablet didn’t answer over Bluetooth.");
  }), std::move(done)});
}
void Tablets::settle(const std::string &event, const std::string &dev, const std::string &error) {
  const auto x = waits_.find(event + ":" + dev);
  if (x == waits_.end()) return;
  const auto l = std::move(x->second);
  waits_.erase(x);
  for (const Wait &w : l) clock_.cancel(w.timer);
  for (const Wait &w : l) w.done(error);
}
void Tablets::failAll(const std::string &dev, const std::string &why) { settle("blp.linked", dev, why), settle("blp.opened", dev, why); }

void Tablets::event(const std::string &name, const Json &m) {
  if (name.rfind("blp.", 0) != 0) return;
  const std::string dev = str(m["dev"], 64);
  const auto way = ways_.find(dev);
  const ble::Pipe::Ptr p = way == ways_.end() ? nullptr : way->second.pipe;
  if (name == "blp.found") {
    Json i;
    if (m["info"].kind() != Json::String || !Json::parse(m["info"].s(), i) || i["id"].kind() != Json::String || i["id"].s().empty() || i["os"].is("ios")) return;
    const Found *old = found_.find(i["id"].s());
    const bool other = !old || old->dev != dev || i["name"].kind() != Json::String || old->name != i["name"].s();
    std::string n = str(i["name"], 64);
    found_.set(i["id"].s(), {dev, js::cut(i["id"].s(), 64), n.empty() ? "Android" : n, clock_.now()});
    if (other) change_();
  } else if (name == "blp.linked") links_.set(dev, true), settle(name, dev, "");
  else if (name == "blp.opened") settle(name, dev, "");
  else if (name == "blp.data") { if (p) p->data(m["data"].s()); }
  else if (name == "blp.sent") { if (p) p->sent(m["bytes"].num()); }
  else if (name == "blp.close") { // the pipe (the link stays), or a link that didn't come up
    closePipe(dev);
    if (const bool *l = links_.find(dev); l && !*l) links_.erase(dev);
    const std::string why = str(m["error"], 200);
    failAll(dev, why.empty() ? "The tablet closed the Bluetooth connection." : why);
  } else if (name == "blp.gone") closePipe(dev), links_.erase(dev), failAll(dev, "The tablet went out of range.");
}
void Tablets::prune() {
  prune_ = clock_.after(kPruneMs, [this] { prune(); });
  bool changed = false;
  for (const auto &id : found_.names()) {
    const Found *f = found_.find(id);
    const bool *up = links_.find(f->dev);
    if (clock_.now() - f->seen > kStaleMs && !ways_.count(f->dev) && !(up && *up)) changed = found_.erase(id) || changed;
  }
  if (changed) change_();
}

} // namespace td::mac
