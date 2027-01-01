// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonenet.h"
#include "jstext.h"
#include "program.h"
#include "routes.h"
#include "weburl.h"
#include <filesystem>
#include <fstream>
#include <sstream>

namespace td {

namespace {
constexpr int kPorts[] = {31480, 31481, 31482, 0}; // the same one each time when it's free: a crash leaves it set
constexpr int kConnectMs = 12000, kLingerMs = 30000;
constexpr size_t kHeadMost = 65536, kHigh = 256 * 1024; // kHigh: waiting for a slow side, the other one stops
// Local addresses stay direct: Windows' settings take wildcards, GNOME's ranges.
std::string bypass() {
  std::string s = "localhost;127.0.0.1;::1;*.local;10.*;192.168.*;";
  for (int i = 16; i < 32; i++) s += "172." + std::to_string(i) + ".*;";
  return s + "169.254.*;<local>";
}
constexpr const char *kBypassGnome = "['localhost', '127.0.0.0/8', '::1', '*.local', '10.0.0.0/8', '192.168.0.0/16', '172.16.0.0/12', '169.254.0.0/16']";
constexpr const char *kKeys[][2] = {{"org.gnome.system.proxy", "mode"}, {"org.gnome.system.proxy", "ignore-hosts"},
  {"org.gnome.system.proxy.http", "host"}, {"org.gnome.system.proxy.http", "port"}, {"org.gnome.system.proxy.https", "host"},
  {"org.gnome.system.proxy.https", "port"}, {"org.gnome.system.proxy.socks", "host"}, {"org.gnome.system.proxy.socks", "port"}};
std::string text(const Json &v, size_t n) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
bool isHost(const std::string &s) {
  return !s.empty() && s.size() <= 253 && s.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._:-[]") == s.npos;
}
std::string bytes(std::initializer_list<int> l) {
  std::string s;
  for (const int c : l) s += char(c);
  return s;
}
bool starts(const std::string &line, const char *name) { // one of these headers, in any letters
  size_t k = 0;
  for (; name[k]; k++) if (k >= line.size() || std::tolower(uint8_t(line[k])) != name[k]) return false;
  return true;
}
} // namespace

// ---- the proxy: a program's connection ----

int PhoneProxy::listen(std::string &error) {
  for (const int p : kPorts) {
    if (server_) break;
    server_ = net_.listen(p, [this](std::shared_ptr<TcpSock> s) { accept(std::move(s)); }, error);
  }
  return server_ ? server_->port : 0;
}
void PhoneProxy::cut() {
  for (const L &l : std::set<L>(lines_)) drop(l);
}
void PhoneProxy::drop(const L &l) {
  if (!lines_.erase(l)) return;
  clock_.cancel(std::exchange(l->timer, 0));
  l->here->destroy();
  if (l->there) l->there->destroy();
  if (l->step == Line::Through) through_--;
  l->up = nullptr, l->down = nullptr;
  count();
}
void PhoneProxy::bye(const L &l, std::string s) {
  l->step = Line::Bye, l->in.clear();
  l->here->write(std::move(s));
  l->here->end();
  l->here->pause(false); // so its goodbye is seen
}

void PhoneProxy::accept(std::shared_ptr<TcpSock> s) {
  const L l = std::make_shared<Line>();
  l->here = std::move(s);
  lines_.insert(l);
  count();
  const std::weak_ptr<Line> me = l;
  l->here->onData = [this, me](std::string_view d) { if (const L l = me.lock()) came(l, d); };
  l->here->onClose = [this, me](const std::string &e) { if (const L l = me.lock()) closed(l, true, e.empty()); };
}

void PhoneProxy::came(const L &l, std::string_view d) {
  if (l->step == Line::Bye) return;
  if (l->step == Line::Through) {
    counts->up += d.size();
    l->there->write(std::string(d));
    if (l->there->waiting() > kHigh) l->here->pause(true);
    return;
  }
  const bool first = l->step == Line::First;
  l->in.append(d);
  if (l->step == Line::Dial) return; // the last of what was read before it stopped
  if (first) l->step = d[0] == 5 ? Line::Socks : Line::Http;
  if (l->step == Line::Http) {
    if (!first && l->in.size() > kHeadMost) return drop(l);
    http(l);
  } else socks(l);
}

// SOCKS5, no password (127.0.0.1 only): CONNECT by name, IPv4 or IPv6.
void PhoneProxy::socks(const L &l) {
  std::string &b = l->in;
  const auto at = [&](size_t k) { return size_t(uint8_t(b[k])); };
  if (l->step == Line::Socks) {
    if (b.size() < 2 || b.size() < 2 + at(1)) return;
    b.erase(0, 2 + at(1));
    l->here->write(bytes({5, 0}));
    l->step = Line::SocksAsk;
  }
  if (b.size() < 5) return;
  if (b[1] != 1) return bye(l, bytes({5, 7, 0, 1, 0, 0, 0, 0, 0, 0}));
  std::string host;
  size_t off;
  if (b[3] == 1) {
    if (b.size() < 10) return;
    host = std::to_string(at(4)) + "." + std::to_string(at(5)) + "." + std::to_string(at(6)) + "." + std::to_string(at(7)), off = 8;
  } else if (b[3] == 3) {
    if (b.size() < 5 + at(4) + 2) return;
    host = b.substr(5, at(4)), off = 5 + at(4);
  } else if (b[3] == 4) {
    if (b.size() < 22) return;
    const std::string h = toHex(b.substr(4, 16));
    for (size_t k = 0; k < 32; k += 4) host += (k ? ":" : "") + h.substr(k, 4);
    off = 20;
  } else return drop(l);
  const int port = int(at(off) << 8 | at(off + 1));
  b.erase(0, off + 2);
  const std::weak_ptr<Line> me = l;
  l->up = [this, me] {
    const L l = me.lock();
    l->here->write(bytes({5, 0, 0, 1, 0, 0, 0, 0, 0, 0}));
    if (!l->in.empty()) l->there->write(std::exchange(l->in, ""));
    through(l);
  };
  l->down = [this, me](const std::string &) { bye(me.lock(), bytes({5, 4, 0, 1, 0, 0, 0, 0, 0, 0})); };
  dial(l, host, port);
}

// CONNECT host:port, or a plain request with its whole address (passed on as one request: Connection: close, so the next comes on a new
// connection, perhaps to another host).
void PhoneProxy::http(const L &l) {
  const size_t end = l->in.find("\r\n\r\n");
  if (end == l->in.npos) return;
  l->here->pause(true);
  std::vector<std::string> lines;
  for (size_t at = 0; at <= end;) {
    const size_t e = std::min(l->in.find("\r\n", at), end);
    lines.push_back(l->in.substr(at, e - at));
    at = e + 2;
  }
  l->in.erase(0, end + 4);
  std::vector<std::string> words;
  for (size_t at = 0; at <= lines[0].size();) {
    const size_t e = std::min(lines[0].find(' ', at), lines[0].size());
    words.push_back(lines[0].substr(at, e - at));
    at = e + 1;
  }
  words.resize(std::max<size_t>(words.size(), 3));
  const std::string &target = words[1];
  const char *bad = "HTTP/1.1 400 Bad Request\r\n\r\n";
  const std::weak_ptr<Line> me = l;
  l->down = [this, me](const std::string &why) {
    bye(me.lock(), "HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nThrough the phone: " + why + "\n");
  };
  if (words[0] == "CONNECT") {
    const size_t colon = target.rfind(':');
    std::string host = target.substr(0, colon == target.npos ? 0 : colon), port = colon == target.npos ? "" : target.substr(colon + 1);
    if (host.size() > 1 && host.back() == ']') host.pop_back();
    if (host.size() > 1 && host[0] == '[') host.erase(0, 1);
    if (host.empty() || host.find(']') != host.npos || port.empty() || port.size() > 5 || port.find_first_not_of("0123456789") != port.npos) return bye(l, bad);
    l->up = [this, me] {
      const L l = me.lock();
      l->here->write("HTTP/1.1 200 Connection established\r\n\r\n");
      if (!l->in.empty()) l->there->write(std::exchange(l->in, ""));
      through(l);
    };
    return dial(l, host, std::stoi(port));
  }
  WebUrl u;
  if (!WebUrl::parse(target, u)) return bye(l, bad);
  std::string out = words[0] + " " + u.path + u.search + " " + (words[2].empty() ? "HTTP/1.1" : words[2]) + "\r\n";
  for (size_t k = 1; k < lines.size(); k++) {
    bool keep = true;
    for (const char *n : {"proxy-connection:", "connection:", "keep-alive:", "proxy-authorization:"}) keep = keep && !starts(lines[k], n);
    if (keep) out += lines[k] + "\r\n";
  }
  out += "Connection: close\r\n\r\n";
  l->up = [this, me, out] {
    const L l = me.lock();
    l->there->write(out + std::exchange(l->in, ""));
    through(l);
  };
  dial(l, u.host, u.port);
}

// ---- the phone's side ----

void PhoneProxy::dial(const L &l, const std::string &host, int port) {
  l->step = Line::Dial;
  l->here->pause(true);
  l->way = way_, l->host = host, l->port = port;
  if (way_.token.empty() || !way_.port || way_.at.empty()) return refused(l, "the phone isn’t sharing");
  if (!isHost(host) || port < 1 || port > 65535) return refused(l, "bad address");
  next(l, "");
}
void PhoneProxy::refused(const L &l, const std::string &why) {
  const auto down = std::exchange(l->down, nullptr);
  l->up = nullptr;
  down(why);
}
void PhoneProxy::next(const L &l, const std::string &why) {
  clock_.cancel(std::exchange(l->timer, 0));
  if (l->there) l->there->destroy();
  l->there.reset(), l->answer.clear();
  if (l->tried == l->way.at.size()) return refused(l, why);
  const std::weak_ptr<Line> me = l;
  l->timer = clock_.after(kConnectMs, [this, me] { if (const L l = me.lock()) l->timer = 0, next(l, "timed out"); });
  const auto s = l->there = net_.tcp(l->way.at[l->tried++], l->way.port);
  s->onOpen = [this, me] {
    const L l = me.lock();
    if (!l) return;
    const std::string nonce = secret_(16), to = l->host + " " + std::to_string(l->port);
    l->there->write("TDN1 " + nonce + " " + to + " " + hmacHex(l->way.token, "c" + nonce + " " + to) + "\n");
  };
  s->onData = [this, me](std::string_view d) { if (const L l = me.lock()) phone(l, d); };
  s->onClose = [this, me](const std::string &e) {
    const L l = me.lock();
    if (!l) return;
    if (l->step == Line::Dial) return next(l, e.empty() ? "closed" : e);
    closed(l, false, e.empty());
  };
}
void PhoneProxy::phone(const L &l, std::string_view d) {
  if (l->step == Line::Through) {
    counts->down += d.size();
    l->here->write(std::string(d));
    if (l->here->waiting() > kHigh) l->there->pause(true);
    return;
  }
  if (l->step != Line::Dial) return;
  l->answer.append(d);
  const size_t n = l->answer.find('\n');
  if (n == l->answer.npos) return l->answer.size() > 200 ? next(l, "bad answer") : void();
  std::string line;
  for (const char c : l->answer.substr(0, n)) js::add(line, uint8_t(c));
  line = js::trim(line);
  if (line != "OK") {
    clock_.cancel(std::exchange(l->timer, 0));
    l->there->destroy();
    const std::string why = line.compare(0, 3, "ERR") ? js::cut(line, 80) : line.size() > 4 ? line.substr(4) : "";
    return refused(l, why.empty() ? "refused" : why);
  }
  clock_.cancel(std::exchange(l->timer, 0));
  const std::string rest = l->answer.substr(n + 1);
  l->answer.clear();
  const auto up = std::exchange(l->up, nullptr);
  l->down = nullptr;
  up();
  if (!rest.empty()) phone(l, rest);
}

void PhoneProxy::through(const L &l) {
  l->step = Line::Through, through_++;
  count();
  const std::weak_ptr<Line> me = l;
  l->here->onDrain = [me] { if (const L l = me.lock()) l->there->pause(false); };
  l->there->onDrain = [me] { if (const L l = me.lock()) l->here->pause(false); };
  l->here->onEnd = [me] { if (const L l = me.lock()) l->there->end(); };
  l->there->onEnd = [me] { if (const L l = me.lock()) l->here->end(); };
  l->here->pause(false);
}
void PhoneProxy::closed(const L &l, bool ours, bool clean) {
  if (l->step != Line::Through) return drop(l);
  TcpSock &other = ours ? *l->there : *l->here;
  if (!clean || !other.waiting()) return drop(l);
  l->step = Line::Bye, through_--; // what it still has to get, then it's over
  count();
  other.end(), other.pause(false);
  const std::weak_ptr<Line> me = l;
  l->timer = clock_.after(kLingerMs, [this, me] { if (const L l = me.lock()) l->timer = 0, drop(l); });
}

// ---- this computer's proxy setting ----

namespace {
class WindowsProxy final : public SysProxy {
public:
  explicit WindowsProxy(Request r) : request_(std::move(r)) {}
  void set(int port, Set done) override {
    request_("sysProxyGet", Json(), [request = request_, port, done](const std::string &e, const Json &m) {
      if (!e.empty()) return done(e, Json());
      const Json prev = m["proxy"];
      if (!js::truthy(prev)) return done("This TwinDesk helper can’t set the proxy (update TwinDesk)", Json());
      request("sysProxySet", Json{{"enable", true}, {"server", "127.0.0.1:" + std::to_string(port)}, {"bypass", bypass()}, {"pac", ""}},
        [prev, done](const std::string &e, const Json &) { done(e, e.empty() ? Json{{"win", prev}} : Json()); });
    });
  }
  void restore(const Json &saved, Done done) override {
    const Json &p = saved["win"];
    if (!js::truthy(p)) return done("");
    request_("sysProxySet", Json{{"enable", js::truthy(p["enable"])}, {"server", text(p["server"], 2000)}, {"bypass", text(p["bypass"], 4000)}, {"pac", text(p["pac"], 2000)}},
      [done](const std::string &e, const Json &) { done(e); });
  }
  bool finish(bool) override { return false; }

private:
  const Request request_;
};

class GnomeProxy final : public SysProxy {
public:
  GnomeProxy(Loop *loop, Run run) : run_(std::move(run)), work_(std::make_unique<InOrder>(loop)) {}
  void set(int port, Set done) override {
    work_->run([this, port, done]() -> std::function<void()> {
      Json prev;
      for (const auto &k : kKeys) {
        std::string out;
        if (run_({"gsettings", "get", k[0], k[1]}, out) != 0) return [done] { done("gsettings isn’t there", Json()); };
        prev.set(std::string(k[0]) + " " + k[1], js::trim(js::utf8(out)));
      }
      const Json saved{{"gs", prev}};
      {
        std::lock_guard<std::mutex> g(lock_);
        last_ = saved;
      }
      for (const char *s : {"org.gnome.system.proxy.http", "org.gnome.system.proxy.https"}) put(s, "host", "'127.0.0.1'"), put(s, "port", std::to_string(port));
      put("org.gnome.system.proxy.socks", "host", "''"); // HTTP is enough; a SOCKS line here makes some apps skip HTTPS's
      put("org.gnome.system.proxy", "ignore-hosts", kBypassGnome);
      put("org.gnome.system.proxy", "mode", "'manual'");
      return [done, saved] { done("", saved); };
    });
  }
  void restore(const Json &saved, Done done) override {
    work_->run([this, saved, done]() -> std::function<void()> {
      back(saved);
      return [done] { done(""); };
    });
  }
  bool finish(bool undo) override {
    work_->run([this, undo]() -> std::function<void()> {
      if (undo) back(last_);
      return nullptr;
    });
    work_.reset();
    return true;
  }

private:
  void put(const char *schema, const char *key, const std::string &v) {
    std::string out;
    run_({"gsettings", "set", schema, key, v}, out);
  }
  void back(const Json &saved) {
    const Json &p = saved["gs"];
    if (!js::truthy(p)) return;
    for (const auto &k : kKeys) {
      const Json &v = p[std::string(k[0]) + " " + k[1]];
      if (v.kind() == Json::String && js::length(v.s()) < 4000) put(k[0], k[1], v.s());
    }
  }
  const Run run_;
  std::mutex lock_;
  Json last_; // what the last set found
  std::unique_ptr<InOrder> work_;
};

int runHere(const std::vector<std::string> &command, std::string &out) { // on a thread that may wait
  Loop loop;
  int code = -1;
  Program::Options o;
  o.ms = 3000;
  Program p(loop, command, o, [&](const Program::Result &r) { code = r.code, out = r.out, loop.stop(); });
  loop.run();
  return code;
}
} // namespace

std::unique_ptr<SysProxy> SysProxy::windows(Request r) { return std::make_unique<WindowsProxy>(std::move(r)); }
std::unique_ptr<SysProxy> SysProxy::gnome(Loop *loop, const std::string &desktop, Run run) {
  const std::string d = js::lower(desktop);
  if (d.empty() || d.find("kde") != d.npos || d.find("lxqt") != d.npos) return nullptr;
  return std::make_unique<GnomeProxy>(loop, run ? std::move(run) : runHere);
}

// ---- between the two threads ----

struct PhoneNet::Side : std::enable_shared_from_this<Side> { // as Tether's
  std::unique_ptr<LoopSockets> sockets;
  std::unique_ptr<PhoneProxy> proxy; // only touched there; its counts anywhere
  std::shared_ptr<NetCounts> counts = std::make_shared<NetCounts>();
  Loop *home = nullptr;
  std::unique_ptr<Net> net; // null: tests

  void run(std::function<void(PhoneProxy &)> fn) {
    if (!net) return fn(*proxy);
    net->loop()->post([me = shared_from_this(), fn = std::move(fn)] { fn(*me->proxy); });
  }
  void back(std::function<void()> fn) {
    if (!net) return fn();
    home->post(std::move(fn));
  }
};

PhoneNet::PhoneNet(Clock &clock, Loop *loop, std::unique_ptr<SysProxy> proxy, Hooks h) : clock_(clock), h_(std::move(h)), side_(std::make_shared<Side>()), proxy_(std::move(proxy)) {
  side_->home = loop;
  if (loop) side_->net = std::make_unique<Net>();
  if (h_.file.empty() || !proxy_) return;
  std::ifstream f(std::filesystem::u8path(h_.file), std::ios::binary);
  std::stringstream s;
  s << f.rdbuf();
  const bool there = f.is_open();
  f.close(); // Windows can't remove an open one
  Json saved;
  if (!there || !Json::parse(s.str(), saved)) return;
  h_.log("putting back the system proxy as it was before the last run");
  queue({false, saved, true, nullptr});
}

PhoneNet::~PhoneNet() {
  stop("closing");
  alive_.reset();
  if (proxy_ && !ops_.empty()) { // changes that haven't been said to be done
    const bool undo = ops_.front().set;
    bool file = !undo && ops_.front().file;
    ops_.pop_front();
    if (undo) file = proxy_->finish(true) && false;
    else {
      for (const Op &o : ops_) if (!o.set) proxy_->restore(o.saved, [](const std::string &) {}), file = file || o.file;
      if (!proxy_->finish(false)) file = false; // the next start does it again
    }
    std::error_code e;
    if (file && !h_.file.empty()) std::filesystem::remove(std::filesystem::u8path(h_.file), e);
  }
  proxy_.reset();
  if (!side_->net) return;
  finish(*side_->net, [side = side_.get()] { side->proxy.reset(), side->sockets.reset(); });
  side_->net.reset();
}

// ---- the session ----

void PhoneNet::started() {
  can_ = sent_ = false;
  phone_ = {};
  error_.clear();
  h_.change();
}
void PhoneNet::stopped() {
  can_ = false;
  stop("session ended");
  h_.change();
}

void PhoneNet::message(const Json &m) {
  const bool was = can_;
  can_ = m["can"].kind() == Json::Bool && m["can"].yes();
  phone_ = {};
  if (m["state"].is("on") || m["state"].is("error")) phone_.state = m["state"].s();
  phone_.why = text(m["why"], 200);
  const double port = m["port"].kind() == Json::Number ? m["port"].num() : 0;
  if (port > 0 && port < 65536 && port == std::floor(port)) phone_.port = int(port);
  if (m["addrs"].kind() == Json::Array)
    for (const Json &a : m["addrs"].list()) if (a.kind() == Json::String && isIPv4(a.s()) && phone_.at.size() < 8) phone_.at.push_back(a.s());
  phone_.vpn = m["vpn"].kind() == Json::Bool && m["vpn"].yes();
  if (can_ && !was) h_.log("the phone can share its internet");
  sync();
  way();
  h_.change();
}

void PhoneNet::act(const std::string &a, const Json &r) {
  if (a != "set") return;
  h_.set(js::truthy(r["on"]));
  error_.clear();
  sync();
  h_.change();
}

// Still wanted, as sync() last asked: on, the phone here and sharing, and asked to.
bool PhoneNet::wanted() const { return h_.on() && h_.peer() && can_ && sent_ && phone_.state == "on" && phone_.port; }

void PhoneNet::sync() {
  const auto p = h_.peer();
  if (!h_.on() || !p || !can_) {
    if (sent_ || listening_ || proxied_) stop(h_.on() ? "the phone went" : "switched off");
    return;
  }
  if (h_.ble()) return say("The phone is connected through Bluetooth: its internet needs the same Wi-Fi or its hotspot");
  if (!sent_) {
    token_ = h_.secret(32), sent_ = true;
    h_.send(Json{{"t", "phonenet"}, {"on", true}, {"token", token_}});
    h_.log("asked " + (p->name.empty() ? "the phone" : p->name) + " to share its internet");
  }
  if (phone_.state != "on" || !phone_.port || busy_ || (listening_ && proxied_)) return;
  busy_ = true;
  start();
}

void PhoneNet::say(const std::string &e) {
  if (error_ == e) return;
  error_ = e;
  if (!e.empty()) h_.log(e);
  h_.change();
}

// Where the phone is: the session's own address first (unless it's the cable's 127.0.0.1), then the ones it gave.
void PhoneNet::way() {
  if (!side_->proxy) return;
  PhoneProxy::Way w;
  w.token = token_, w.port = phone_.port;
  std::string a = h_.address();
  if (a.compare(0, 7, "::ffff:") == 0) a.erase(0, 7);
  if (isIPv4(a) && a.compare(0, 4, "127.")) w.at.push_back(a);
  for (const auto &x : phone_.at) if (std::find(w.at.begin(), w.at.end(), x) == w.at.end()) w.at.push_back(x);
  side_->run([w](PhoneProxy &p) { p.way(w); });
}

void PhoneNet::start() {
  if (!side_->proxy) {
    Side *s = side_.get();
    if (s->net) s->sockets = std::make_unique<LoopSockets>(*s->net->loop()), s->proxy = std::make_unique<PhoneProxy>(*s->net->loop(), *s->sockets, h_.secret);
    else s->proxy = std::make_unique<PhoneProxy>(clock_, *h_.net, h_.secret);
    s->counts = s->proxy->counts;
  }
  way();
  begin();
}
void PhoneNet::begin() {
  if (listening_) return begun("");
  const auto listened = safe([this, gen = gen_](int port, const std::string &error) {
    if (!port) return done(error);
    if (gen != gen_) return wanted() ? begin() : done(""); // it was closed meanwhile
    port_ = port, listening_ = true;
    begun("");
  });
  side_->run([side = side_.get(), listened](PhoneProxy &p) {
    std::string error;
    const int port = p.listen(error);
    side->back([listened, port, error] { listened(port, error); });
  });
}
void PhoneNet::begun(const std::string &) {
  if (!wanted()) return unlisten(), done(""); // switched off, or the phone went, while that was opening: nothing stays listening
  if (!proxy_ || proxied_) return error_.clear(), done("");
  queue({true, Json(), false, nullptr});
}
void PhoneNet::landed(const std::string &error, const Json &saved) {
  if (!error.empty()) return done(error);
  if (!wanted()) // … or while it was being set: put back at once, instead of leaving every app pointing at a proxy that has stopped
    return queue({false, saved, false, [this] { unlisten(), done(""); }});
  if (!h_.file.empty()) {
    std::error_code e;
    const auto path = std::filesystem::u8path(h_.file);
    std::filesystem::create_directories(path.parent_path(), e);
    std::ofstream(path, std::ios::binary | std::ios::trunc) << saved.text();
  }
  saved_ = saved, proxied_ = true;
  h_.log("this computer's proxy is 127.0.0.1:" + std::to_string(port_) + " now");
  error_.clear();
  done("");
}
void PhoneNet::done(const std::string &error) {
  if (!error.empty()) say(error);
  busy_ = false;
  h_.change();
  const bool left = wanted() ? !listening_ || (proxy_ && !proxied_) : listening_ || proxied_;
  if (error_.empty() && left) sync(); // asked again while it was starting (off, then on)
}

// ---- the system's proxy, one change at a time ----

void PhoneNet::queue(Op op) {
  ops_.push_back(std::move(op));
  nextOp();
}
void PhoneNet::nextOp() {
  if (op_ || ops_.empty()) return;
  op_ = true;
  if (ops_.front().set)
    return proxy_->set(port_, safe([this](const std::string &e, const Json &saved) {
      op_ = false, ops_.pop_front();
      landed(e, saved);
      nextOp();
    }));
  proxy_->restore(ops_.front().saved, safe([this](const std::string &e) {
    const Op op = std::move(ops_.front());
    op_ = false, ops_.pop_front();
    if (!e.empty()) h_.log("couldn’t put back the proxy: " + e);
    std::error_code x;
    if (e.empty() && op.file && !h_.file.empty()) std::filesystem::remove(std::filesystem::u8path(h_.file), x);
    if (op.then) op.then();
    nextOp();
  }));
}

// ---- off ----

void PhoneNet::unlisten() {
  if (!listening_) return;
  listening_ = false, port_ = 0;
  side_->run([](PhoneProxy &p) { p.unlisten(); });
}
void PhoneNet::stop(const std::string &why) {
  const auto mb = [](uint64_t n) { return std::to_string((n + 500000) / 1000000) + " MB"; };
  if (sent_ && h_.peer()) h_.send(Json{{"t", "phonenet"}, {"on", false}});
  if (sent_ || listening_ || proxied_) h_.log("stopped: " + why + " (" + mb(side_->counts->down) + " down, " + mb(side_->counts->up) + " up)");
  sent_ = false, token_.clear();
  const bool back = std::exchange(proxied_, false);
  if (back) h_.log("the system proxy is as it was");
  gen_++;
  listening_ = false, port_ = 0;
  way();
  if (side_->proxy) side_->run([](PhoneProxy &p) { p.close(); });
  if (back) queue({false, std::exchange(saved_, Json()), true, nullptr});
}

Json PhoneNet::view() const {
  const bool on = h_.on(), err = phone_.state == "error";
  // off | starting | on | error
  const char *s = !on || !can_ ? "off" : !error_.empty() || err ? "error" : listening_ && phone_.state == "on" ? "on" : "starting";
  return Json{{"can", can_}, {"on", on}, {"state", s}, {"why", err ? phone_.why : error_}, {"vpn", phone_.vpn}, {"port", port_}, {"manual", !proxy_},
    {"down", double(side_->counts->down)}, {"up", double(side_->counts->up)}, {"open", int(side_->counts->open)}};
}

} // namespace td
