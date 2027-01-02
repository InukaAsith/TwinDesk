// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "webhub.h"
#include "webfile.h"
#include "jstext.h"
#include "net.h"
#include "places.h"
#include "routes.h"
#include "uri.h"
#include <openssl/hmac.h>

namespace td {
namespace fs = std::filesystem;
namespace {

using S = std::string;
const char *const kAlias = "twindesk.local"; // the short name to type
constexpr size_t kChatKeep = 300, kNotifKeep = 100;
constexpr int kClipPoll = 700, kTries = 5;
constexpr int64_t kLock = 60000, kLockMost = 3600000, kCode = 600000;

S str(const Json &v, size_t n = 200) { return v.kind() == Json::String ? js::cut(v.s(), n) : S(); }
S word(const Json &v, size_t n) { return js::trim(str(v, n)); }
bool starts(const S &s, const char *head) { return s.rfind(head, 0) == 0; }
bool tail(const S &s, std::string_view end) { return s.size() >= end.size() && s.compare(s.size() - end.size(), end.size(), end) == 0; }
bool no(const Json &v) { return v.is(false); } // === false
S hmac(const S &key, const S &text) {
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  if (!HMAC(EVP_sha256(), key.data(), int(key.size()), reinterpret_cast<const unsigned char *>(text.data()), text.size(), h, &n)) throw std::runtime_error("no HMAC");
  return toHex({reinterpret_cast<char *>(h), n});
}
S random64(int bytes) { // base64url
  S o = js::base64(unhex(randomHex(bytes)));
  o.resize(std::min(o.find('='), o.size()));
  for (char &c : o) c = c == '+' ? '-' : c == '/' ? '_' : c;
  return o;
}
S uuid() {
  S h = randomHex(16);
  h[12] = '4', h[16] = "89ab"[(h[16] <= '9' ? h[16] - '0' : h[16] - 'a' + 10) & 3];
  return h.substr(0, 8) + "-" + h.substr(8, 4) + "-" + h.substr(12, 4) + "-" + h.substr(16, 4) + "-" + h.substr(20);
}
S code6() {
  uint32_t v;
  do if (RAND_bytes(reinterpret_cast<unsigned char *>(&v), sizeof v) != 1) throw std::runtime_error("no random numbers"); while (v >= 4294000000u); // each as likely
  const S s = std::to_string(v % 1000000);
  return S(6 - s.size(), '0') + s;
}
S idOnly(const S &id) { // what's in a file's name of it
  S o;
  for (const char c : id) if (isxdigit(uint8_t(c)) || c == '-') o += c;
  return o;
}
bool among(const S &s, std::initializer_list<const char *> l) { return std::any_of(l.begin(), l.end(), [&](const char *x) { return s == x; }); }
double choice(const Json &v, std::initializer_list<int> l) {
  const double d = js::number(v);
  return std::any_of(l.begin(), l.end(), [&](int x) { return x == d; }) ? d : 0;
}
const Json &standard() { // what a new device may do
  static const Json a{{"screen", true}, {"sound", true}, {"control", true}, {"apps", true}, {"extend", true}, {"clipOut", true}, {"clipIn", true}, {"notifs", true}, {"files", true}, {"folder", ""}, {"camera", true}, {"mic", true},
    {"share", true}, {"maxH", 0}, {"fps", 0}, {"mbps", 0}, {"display", ""}, {"scrFull", false}, {"scrTop", false}, {"scrSound", true}, {"scrMaxH", 0}, {"scrFps", 0}};
  return a;
}
const Json &alertsStandard() {
  static const Json a{{"clip", true}, {"drop", true}, {"files", true}, {"notifs", false}, {"plugin", true}, {"preview", true}, {"badge", true}};
  return a;
}
Json over(Json o, const Json &with) {
  for (const auto &[k, v] : with.map()) o.set(k, v);
  return o;
}
S joined(const std::vector<Iface> &l) {
  S o;
  for (const Iface &i : l) o += (o.empty() ? "" : ",") + i.address;
  return o;
}
Json ipList(const std::vector<Iface> &l) {
  Json o = Json::List{};
  for (const Iface &i : l) o.push(i.address);
  return o;
}
Json readJson(const fs::path &file, Json other) {
  Json v;
  return Json::parse(webcert::read(file), v) ? v : other;
}

} // namespace

// The small files, whole or not at all, in the order they're asked for; what's newer takes the place of what still waits.
struct WebHub::Saver {
  explicit Saver(Disk &d) : disk(d) {}
  ~Saver() { all->flush(); }
  struct All {
    std::mutex lock, writing;
    std::map<fs::path, std::optional<S>> want; // none: the file goes
    void flush() {
      const std::lock_guard<std::mutex> w(writing);
      std::map<fs::path, std::optional<S>> l;
      {
        const std::lock_guard<std::mutex> g(lock);
        l.swap(want);
      }
      std::error_code e;
      for (const auto &[file, text] : l) {
        if (text) places::write(file.u8string(), *text);
        else fs::remove(file, e);
      }
    }
  };
  void keep(const fs::path &file, std::optional<S> text) {
    {
      const std::lock_guard<std::mutex> g(all->lock);
      all->want[file] = std::move(text);
    }
    disk.run([a = all]() -> std::function<void()> { return a->flush(), [] {}; });
  }
  Disk &disk;
  const std::shared_ptr<All> all = std::make_shared<All>();
};

WebHub::WebHub(Loop &loop, Disk &disk, Net *net, Places places, Hooks h, std::optional<Capture> capture, std::optional<Receiver> receiver)
    : loop_(loop), disk_(disk), net_(net), at_(std::move(places)), on_(std::move(h)), capture_(std::move(capture)), receiver_(std::move(receiver)), saver_(std::make_unique<Saver>(disk)), taken_(std::make_shared<Taken>()),
      clip_{{"text", ""}, {"at", 0}, {"history", Json::List{}}}, screen_{{"status", "off"}, {"video", false}, {"audio", false}} {
  std::error_code e;
  fs::create_directories(at_.dir / "chats", e);
  const Json l = readJson(at_.dir / "devices.json", Json::List{});
  for (const Json &d : l.list()) if (js::truthy(d["id"]) && js::truthy(d["keyHash"])) devices_.push_back(d);
  secret_ = js::trim(webcert::read(at_.dir / "secret"));
  if (secret_.size() < 32) secret_ = randomHex(32), webcert::keep(at_.dir / "secret", secret_, true);
  code_ = code6(), qk_ = randomHex(16), codeAt_ = loop_.now();
  try {
    push_ = std::make_unique<WebPush>(loop_, at_.dir);
  } catch (const std::exception &x) {
    log(S("push: ") + x.what());
  }
}
WebHub::~WebHub() {
  alive_.reset();
  for (const int t : {addrTimer_, clipTimer_, relinkTimer_}) loop_.cancel(t);
  for (const auto &[k, t] : alertTimers_) loop_.cancel(t);
}

Json *WebHub::dev(const S &id) {
  const auto x = std::find_if(devices_.begin(), devices_.end(), [&](const Json &d) { return d["id"].is(id); });
  return x == devices_.end() ? nullptr : &*x;
}
int WebHub::port() const {
  const double p = js::number(on_.cfg()["port"]);
  return p >= 1024 && p < 65000 ? int(p) : kPort;
}
S WebHub::host() const {
  S id;
  for (const char c : self("id")) if (isxdigit(uint8_t(c)) && id.size() < 6) id += char(tolower(c));
  return "twindesk-" + (id.empty() ? "pc" : id) + ".local";
}
void WebHub::saveDevices() {
  Json l = Json::List{};
  for (const Json &d : devices_) l.push(d);
  saver_->keep(at_.dir / "devices.json", l.text());
}

// What a page uses for its file links and uploads: tied to the device, ends when it's forgotten.
S WebHub::token(const Json &d) const { return hmac(secret_, d["id"].s() + ":" + d["keyHash"].s()).substr(0, 40); }
Json *WebHub::byToken(const Request &r) {
  const S *h = r.header("x-twindesk-token");
  const S t = h && !h->empty() ? *h : web::param(r.path, "t");
  if (t.size() != 40) return nullptr;
  for (Json &d : devices_) if (uri::same(token(d), t)) return &d;
  return nullptr;
}

// A Host header (or an Origin's host) that names this computer. A page on another site whose name points here (DNS rebinding) has its
// own name there, and is refused. anyIp: any address (a Host header can't be rebound); an Origin must be one of this computer's own.
bool WebHub::ownHost(S h, bool anyIp) const {
  h = places::lower(h);
  if (starts(h, "[")) h = h.substr(1, std::max<size_t>(h.find(']'), 1) - 1);
  else if (const size_t c = h.rfind(':'); c != S::npos && c + 1 < h.size() && h.find_first_not_of("0123456789", c + 1) == S::npos) h.resize(c);
  if (h == host() || h == kAlias || h == "localhost") return true;
  in6_addr six;
  if (!isIPv4(h) && inet_pton(AF_INET6, h.c_str(), &six) != 1) return false;
  if (anyIp || h == "127.0.0.1" || h == "::1") return true;
  const auto l = tailnet::is(h) ? Ifaces::list(true) : webnet::ipv4s(); // a browser that came over Tailscale
  return std::any_of(l.begin(), l.end(), [&](const Iface &i) { return i.address == h; });
}
bool WebHub::foreign(const Request &r) const { // from a browser's page that isn't one of ours
  const S *o = r.header("origin");
  if (!o) return false;
  const size_t at = o->find("://");
  if (at == S::npos) return true;
  S h = o->substr(at + 3, o->find_first_of("/?#", at + 3) - at - 3);
  return !ownHost(h.substr(h.rfind('@') + 1), false);
}
S WebHub::cors(const Request &r) const {
  const S *o = r.header("origin");
  return (o && !o->empty() && !foreign(r) ? "Access-Control-Allow-Origin: " + *o + "\r\n" : "") + "Vary: Origin\r\n";
}

// ---- the servers ----

S WebHub::certificates() {
  try {
    std::vector<S> ips;
    for (const Iface &i : webnet::ipv4s()) ips.push_back(i.address);
    webcert::Certs c = webcert::load(at_.dir, host(), {kAlias}, ips);
    if (running_ && !c.fresh) return "";
    certs_ = std::move(c);
    for (WebSite *s : {site_.get(), short_.get()}) if (s && !s->certificate(certs_.leaf.keyPem, certs_.leaf.certPem, certs_.ca.certPem)) return "it can’t be used";
    return "";
  } catch (const std::exception &e) {
    return e.what();
  }
}
void WebHub::every(int &timer, int ms, std::function<void()> fn) {
  timer = after(ms, [this, &timer, ms, fn] {
    every(timer, ms, fn);
    fn();
  });
}

void WebHub::start() {
  if (running_) return;
  error_.clear();
  site_ = std::make_unique<WebSite>(loop_, net_, WebSite::Hooks{
    [this](const A &a, const WebSite::Peer &p) { http(a, p); },
    [this](const Request &r) { // not for another site's page
      const S *h = r.header("host");
      return starts(r.path, "/ws") && !(h && !h->empty() && !ownHost(*h, true)) && !foreign(r);
    },
    [this](const std::shared_ptr<WebSock> &s) { socket(s); }});
  short_ = std::make_unique<WebSite>(loop_, net_, WebSite::Hooks{[this](const A &a, const WebSite::Peer &p) { forward(a, p); }, {}, {}});
  if (const S why = certificates(); !why.empty()) {
    error_ = "Couldn’t make the certificate: " + why;
    site_.reset(), short_.reset();
    return change();
  }
  running_ = true;
  mdns_ = std::make_unique<MdnsHost>(loop_, host(), kAlias);
  mdns_->onAlias = [this] { change(); };
  mdns_->txt = [this] { return Json{{"id", js::cut(self("id"), 40)}, {"name", js::cut(self("name"), 80)}, {"os", self("os")}, {"port", port()}, {"short", mdns_ && mdns_->aliasHeld() ? 1 : 0}}; };
  mdns_->start();
  for (const bool secure : {true, false}) {
    const int p = port() + (secure ? 0 : 1);
    if (const S why = site_->listen(p, secure); !why.empty()) error_ = why == "EADDRINUSE" ? "Port " + std::to_string(p) + " is in use by another app" : "listen " + why, log("server: " + why);
  }
  // The short address: only where the ports are free (not as root on Linux: they aren't then).
  shortHttp_ = short_->listen(80, false).empty();
  short_->listen(443, true);
  addresses_ = joined(webnet::ipv4s());
  every(addrTimer_, 3000, [this] { // often enough that a phone moves onto a cable within seconds
    addresses();
    if (loop_.now() - codeAt_ > kCode) rotate();
  });
  every(clipTimer_, kClipPoll, [this] { pollClip(); });
  change();
}

void WebHub::stop() {
  if (!running_) return;
  running_ = false;
  loop_.cancel(addrTimer_), loop_.cancel(clipTimer_);
  addrTimer_ = clipTimer_ = 0;
  for (const P &p : pages_) p->s->close(1001);
  socks_.clear(), pending_.clear();
  screenStop();
  if (receiver_) receiver_->stopAll();
  remoteGone("");
  site_->close(), short_->close(); // what's on its way goes on
  shortHttp_ = false;
  mdns_->stop();
  if (on_.wantNotifs) on_.wantNotifs(false);
  change();
}

void WebHub::addresses() {
  const S now = joined(webnet::ipv4s());
  if (now == addresses_) return;
  addresses_ = now;
  // A cable just came in, or went: every page hears of it, so a phone can move to it now.
  if (on_.refreshPorts) on_.refreshPorts();
  after(1500, [this] { all(Json{{"t", "pc.links"}, {"ips", ipList(webnet::ipv4s())}, {"cable", cableIps()}}); });
  if (const S why = certificates(); !why.empty()) log("certificate: " + why);
  change();
}

// ---- a page's socket ----

void WebHub::socket(const std::shared_ptr<WebSock> &s) {
  if (!running_) return s->close(1001);
  const P p = std::make_shared<Page>();
  p->s = s;
  p->link = linkOf(s->local);
  p->nonce = randomHex(16); // hello answers it
  pages_.insert(p), pending_.insert(p);
  const std::weak_ptr<Page> me = p;
  s->onPong = [me] { if (const P p = me.lock()) p->alive = true; };
  s->onMessage = safe([this, me](S &&text) {
    const P p = me.lock();
    Json m;
    if (p && Json::parse(text, m) && m["t"].kind() == Json::String) message(p, m);
  });
  s->onClose = safe([this, me] { if (const P p = me.lock()) left(p); });
  to(p, Json{{"t", "nonce"}, {"n", p->nonce}});
  after(15000, [me] { if (const P p = me.lock(); p && p->dev.empty()) p->s->close(4000, "hello"); });
  beat(p);
}
void WebHub::beat(const P &page) { // a phone that went away without closing: gone in ~40 s
  after(20000, [this, me = std::weak_ptr<Page>(page)] {
    const P p = me.lock();
    if (!p || !p->s->open()) return;
    if (!p->alive) return p->s->terminate();
    p->alive = false;
    p->s->ping();
    beat(p);
  });
}
void WebHub::left(const P &p) {
  pages_.erase(p), pending_.erase(p);
  if (p->dev.empty()) return;
  if (const auto x = socks_.find(p->dev); x != socks_.end()) {
    x->second.erase(std::remove(x->second.begin(), x->second.end(), p), x->second.end());
    if (x->second.empty()) socks_.erase(x);
  }
  if (!socks_.count(p->dev)) devGone(p->dev);
  change();
}

Json WebHub::info() {
  const Json s = on_.self();
  Json o;
  for (const char *k : {"id", "name", "os"}) if (s.has(k)) o.set(k, s[k]);
  return over(o, Json{{"version", js::orNone(s["version"])}, {"host", host()}, {"port", port()}, {"ips", ipList(webnet::ipv4s())}, {"cable", cableIps()}, {"control", !no(on_.cfg()["control"])}, {"vapid", push_ ? push_->publicKey() : ""},
    {"media", bool(on_.media)}, {"mount", bool(on_.smb)}, {"devices", bool(on_.devState)}, {"extend", on_.extendable && on_.extendable()}, {"flick", on_.flickOn && on_.flickOn()}, {"deck", bool(deck_.message)}, {"apps", bool(apps_.make)}});
}

void WebHub::welcome(const P &p, const S &id, const Json &m, const S &key) {
  pending_.erase(p);
  p->dev = id;
  const P before = primary(id);
  socks_[id].push_back(p);
  // It moved to the cable (or back) while watching: the stream starts again on the new link once its old socket has closed.
  if (before && before->link != p->link && screenDev_ == id) {
    loop_.cancel(relinkTimer_);
    relinkTimer_ = after(600, [this, id, p] {
      relinkTimer_ = 0;
      if (const Json *d = dev(id); d && screenDev_ == id) screenStart(Json(*d), Json(screenReq_), p);
    });
  }
  {
    Json &d = *dev(id); // what it says about itself now: an iPhone's name can change, the address does all the time
    if (const S n = word(m["name"], 60); !n.empty()) d.set("name", n);
    if (among(str(m["os"]), {"ios", "ipados", "android", "mac", "win", "linux", "other"})) d.set("os", m["os"]);
    if (js::truthy(m["model"])) d.set("model", str(m["model"], 60));
    d.set("lastSeen", loop_.now()), d.set("lastIp", p->s->ip);
  }
  const Json d = *dev(id), may = allow(&d);
  saveDevices();
  Json hi{{"t", m["t"].is("pair") ? "paired" : "welcome"}, {"id", id}};
  if (!key.empty()) hi.set("key", key);
  to(p, over(hi, Json{{"token", token(d)}, {"pc", info()}, {"device", Json{{"id", id}, {"name", d["name"]}}}, {"link", p->link}}));
  to(p, Json{{"t", "policy"}, {"allow", may}});
  if (js::truthy(may["clipOut"])) to(p, Json{{"t", "clip"}, {"text", clip_["text"]}, {"at", clip_["at"]}, {"history", clip_["history"]}});
  Json items = Json::List{};
  for (const Json &x : chat(id).list()) items.push(shownItem(x));
  to(p, Json{{"t", "chat.all"}, {"items", items}});
  if (js::truthy(d["notifs"])) to(p, Json{{"t", "notifs.all"}, {"items", Json(notifs_)}}), wantNotifs();
  to(p, Json{{"t", "screen.state"}, {"status", screenDev_ == id ? screen_["status"] : Json("off")}, {"touch", on_.touch}});
  to(p, alertsMsg(d));
  devState([p](Json x) { to(p, x); });
  if (on_.smb) to(p, mount());
  if (on_.media) to(p, media());
  told_ = false; // plugins' pages: also when there are none
  if (plugins_.up) plugins_.up(id);
  if (!told_) send(id, Json{{"t", "plugin.ph"}, {"k", "pages"}, {"pages", Json::List{}}});
  change();
}

void WebHub::devState(std::function<void(Json)> fn) {
  if (!on_.devState) return;
  const Json can = on_.devCan ? on_.devCan() : Json();
  on_.devState(safe([can, fn](Json state) { fn(Json{{"t", "dev.state"}, {"can", can.kind() == Json::Object ? can : web::object()}, {"state", state.kind() == Json::Object ? state : web::object()}}); }));
}
void WebHub::devStateTo(const S &id) { devState([this, id](Json x) { send(id, x); }); }
Json WebHub::mount() const {
  const Json i = on_.smb();
  return over(Json{{"t", "mount"}}, i.kind() == Json::Object ? i : Json{{"on", false}});
}
Json WebHub::media() const { return over(Json{{"t", "media.state"}}, on_.media()); }
void WebHub::mediaChanged() { if (on_.media) all(media()); }

void WebHub::pair(const P &p, const Json &m) {
  if (!js::truthy(on_.cfg()["on"])) return to(p, Json{{"t", "bad-code"}, {"why", "off"}});
  const int64_t now = loop_.now();
  const bool qr = m["qk"].kind() == Json::String && uri::same(m["qk"].s(), qk_); // the QR code's: typing's lockout doesn't hold it up
  if (!qr && now < tries_.until) return to(p, Json{{"t", "bad-code"}, {"wait", (tries_.until - now + 999) / 1000}});
  if (!uri::same(js::digits(js::orNone(m["code"])), code_)) {
    if (now - tries_.last > kLockMost) tries_.locks = 0; // a quiet hour: from the start
    tries_.last = now;
    if (++tries_.n >= kTries) { // longer each time: a code is 1 in a million, and this keeps guessing to a few hundred a day
      tries_.n = 0, tries_.locks++;
      tries_.until = now + std::min(kLock << std::min(tries_.locks - 1, 10), kLockMost);
      rotate(); // a code someone is guessing at isn't the code any more
    }
    return to(p, Json{{"t", "bad-code"}, {"wait", 0}});
  }
  tries_ = {};
  const S key = random64(24), id = uuid();
  S name = word(m["name"], 60);
  if (name.empty()) name = "Web device";
  devices_.push_back(Json{{"id", id}, {"keyHash", sha256Hex(key)}, {"name", name}, {"os", among(str(m["os"]), {"ios", "ipados", "android", "mac", "win", "linux", "other"}) ? m["os"] : Json("other")}, {"model", str(m["model"], 60)}, {"pairedAt", now},
    {"lastSeen", now}, {"lastIp", p->s->ip}, {"notifs", true}, {"allow", allow(nullptr)}}); // what settings.web says for new devices, kept for this one from now on
  rotate(); // each code (and its QR code) pairs one device
  saveDevices();
  on_.say(name + " is paired", "It can open TwinDesk on this computer from now on.");
  welcome(p, id, m, key);
}

void WebHub::bus(Bus &b, const Json &d, const char *os, const Json &m) {
  const S &id = d["id"].s();
  if (b.dev != id) {
    if (!b.dev.empty()) {
      b.current = Json();
      if (b.closed) b.closed();
    }
    b.dev = id;
    b.current = Json{{"id", id}, {"name", d["name"]}, {"os", os}};
  }
  if (b.message) b.message(m);
}
void WebHub::deck(std::function<void(const Json &)> message, std::function<void()> closed) {
  if (bool(deck_.message) != bool(message)) after(0, [this] { all(Json{{"t", "pc.has"}, {"deck", bool(deck_.message)}}); }); // the pages show or hide it
  deck_.message = std::move(message), deck_.closed = std::move(closed);
}

void WebHub::message(const P &p, const Json &m) {
  const S t = m["t"].s();
  if (p->dev.empty()) {
    if (t == "pair") return pair(p, m);
    if (t != "hello") return;
    // The page proves it has the key rather than send it: on the plain page anyone on the network could read it. {key}: an older page.
    const Json *d = m["id"].kind() == Json::String ? dev(m["id"].s()) : nullptr;
    const S nonce = std::exchange(p->nonce, ""); // one answer per socket
    const bool ok = d && (m["proof"].kind() == Json::String ? !nonce.empty() && uri::same(m["proof"].s(), hmac((*d)["keyHash"].s(), nonce)) : m["key"].kind() == Json::String && uri::same(sha256Hex(m["key"].s()), (*d)["keyHash"].s()));
    if (!ok) return to(p, Json{{"t", "unknown"}});
    return welcome(p, m["id"].s(), m, js::orNone(m["key"]));
  }
  Json *const live = dev(p->dev);
  if (!live) return p->s->close(4001, "forgotten");
  live->set("lastSeen", loop_.now());
  const Json d = *live; // as it was when this came
  const S id = p->dev, name = d["name"].s();
  const auto may = [&, a = allow(&d)](const char *k) { return js::truthy(a[k]); };

  if (t == "ping") { // its round trip, as the device measured it
    const double r = m["rtt"].kind() == Json::Number ? m["rtt"].num() : 0;
    const int rtt = r > 0 ? int(std::min(9999.0, std::floor(r + 0.5))) : -1;
    if (rtt != p->rtt && (p->rtt = rtt, p == primary(id))) change();
    return to(p, m.has("at") ? Json{{"t", "pong"}, {"at", m["at"]}} : Json{{"t", "pong"}});
  }
  if (t == "vis" || t == "seen") {
    if (t == "vis") p->hidden = js::truthy(m["hidden"]);
    if (t == "seen" || (!p->hidden && js::truthy(d["unread"]))) live->set("unread", 0), saveDevices();
    return;
  }
  if (t == "push.sub") {
    const Json &sub = m["sub"], &k = sub["keys"];
    if (!starts(sub["endpoint"].s(), "https://") || k["p256dh"].kind() != Json::String || k["auth"].kind() != Json::String) return;
    live->set("push", Json{{"endpoint", str(sub["endpoint"], 2000)}, {"keys", Json{{"p256dh", str(k["p256dh"], 200)}, {"auth", str(k["auth"], 100)}}}});
    if (js::truthy(m["alerts"])) live->set("alerts", cleanAlerts(m["alerts"]));
  } else if (t == "push.off") live->erase("push");
  else if (t == "alerts") live->set("alerts", cleanAlerts(m["alerts"]));
  if (t == "push.sub" || t == "push.off" || t == "alerts") {
    saveDevices();
    send(id, alertsMsg(*live));
    return t == "alerts" ? wantNotifs() : change();
  }
  if (t == "push.test") return alert(id, "test", self("name"), "Notifications from TwinDesk work on this device.", "", p);
  if (t == "dev.get") return devState([p](Json x) { to(p, x); });
  if (t == "dev.do") {
    const S what = str(m["do"], 20);
    if (!on_.devDo || !among(what, {"ring", "ringStop", "lock", "sleep", "bluetooth", "dnd", "volume", "mute"})) return;
    Json ask{{"do", what}, {"on", js::truthy(m["on"])}};
    if (m["level"].kind() == Json::Number) ask.set("level", m["level"]);
    return on_.devDo(ask, safe([this, p, id, what](const S &why) {
      if (!why.empty()) to(p, Json{{"t", "dev.error"}, {"do", what}, {"why", why}});
      after(400, [this, id] { devStateTo(id); });
    }));
  }
  if (t == "mount.get") return on_.smb ? to(p, mount()) : void();
  if (t == "media.do") {
    const S cmd = str(m["cmd"], 20);
    return on_.mediaDo && among(cmd, {"play", "pause", "toggle", "next", "previous"}) ? on_.mediaDo(cmd) : void();
  }
  if (t == "forget") return to(p, Json{{"t", "forgotten"}}), forget(id, false);
  if (t == "clip.set") {
    const S text = str(m["text"], 1 << 20);
    if (text.empty() || !may("clipIn")) return;
    on_.writeClip(text);
    return clipChanged(text, name, true);
  }
  if (t == "chat") {
    if (const S text = word(m["text"], 20000); !text.empty()) chatAdd(id, Json{{"from", "phone"}, {"text", text}});
    return;
  }
  if (t == "flick") return on_.flick && may("files") && on_.flickOn() ? on_.flick(&m, id) : void();
  if (t == "chat.del") return deleteItem(id, str(m["id"], 64));
  if (t == "notifs") {
    const bool on = js::truthy(m["on"]);
    live->set("notifs", on);
    saveDevices();
    if (on) to(p, Json{{"t", "notifs.all"}, {"items", Json(notifs_)}});
    wantNotifs();
    return change();
  }
  if (t == "screen.start") return screenStart(d, m, p);
  if (t == "screen.stop") return screenDev_ == id ? screenStop() : void();
  const S kind = t.substr(0, 3), what = t.size() > 4 && t[3] == '.' && among(kind, {"cam", "mic", "scr"}) ? t.substr(4) : "";
  if ((t == "rtc.ice" || t == "rtc2.ice" || what == "ice") && !onLink(id, m["candidate"], true)) return;
  if (t == "rtc.answer" || t == "rtc.ice") return screenDev_ == id && capture_ ? capture_->remote(m) : void();
  if (among(what, {"offer", "ice", "stop"})) {
    if (what == "offer" && !may(kind == "cam" ? "camera" : kind == "mic" ? "mic" : "share"))
      return to(p, Json{{"t", kind + ".state"}, {"status", S("error: ") + (kind == "scr" ? "Screen sharing" : kind == "cam" ? "Camera" : "Microphone") + " from this device is off on " + self("name")}});
    return receiver_ ? receiver_->from(d, m, allow(&d)) : void();
  }
  if (t == "plugin.ph") return plugins_.message ? plugins_.message(m, id) : void();
  if (appsFrom(d, m, p->s->ip)) return;
  if (starts(t, "in.")) return screenDev_ == id && screen_["video"].yes() && may("control") && input.message ? input.message(m) : void();
  if (t == "rename") return rename(id, m["name"]);
  const S off = "Control from " + name + " is off on " + self("name");
  if (starts(t, "deck.")) {
    const bool hello = t == "deck.hello";
    if (!deck_.message) return hello ? to(p, Json{{"t", "deck.layout"}, {"off", true}}) : void();
    if (!may("control")) return hello ? to(p, Json{{"t", "deck.layout"}, {"off", true}, {"why", off}}) : void(); // it types and opens apps
    if (deck_.dev != id && !hello) return; // another device's Deck holds it: this one says hello first
    return bus(deck_, d, "web", m);
  }
  if (starts(t, "remote.")) {
    if (!may("control")) return t == "remote.hello" ? to(p, Json{{"t", "remote.state"}, {"allowed", false}, {"off", true}, {"why", off}}) : void();
    bus(remote, d, "android", m); // a phone's input
  }
}

void WebHub::devGone(const S &id) {
  if (on_.flick && on_.flickOn()) on_.flick(nullptr, id);
  if (screenDev_ == id) screenStop();
  if (receiver_) receiver_->stopDevice(id);
  remoteGone(id);
  if (deck_.dev == id) {
    deck_.dev.clear(), deck_.current = Json();
    if (deck_.closed) deck_.closed();
  }
  appsLeave(id);
  if (plugins_.down) plugins_.down(id);
  wantNotifs();
}
void WebHub::remoteGone(const S &id) {
  if (remote.dev.empty() || (!id.empty() && remote.dev != id)) return;
  remote.dev.clear(), remote.current = Json();
  if (remote.closed) remote.closed();
}

bool WebHub::send(const S &id, const Json &m) {
  const auto x = socks_.find(id);
  if (x == socks_.end()) return false;
  const S text = m.text();
  for (const P &p : x->second) p->s->send(text);
  return true;
}
void WebHub::all(const Json &m, const std::function<bool(const S &)> &only) {
  const S text = m.text();
  for (const auto &[id, l] : socks_) if (!only || only(id)) for (const P &p : l) p->s->send(text);
}
WebHub::P WebHub::primary(const S &id) const {
  const auto x = socks_.find(id);
  return x == socks_.end() || x->second.empty() ? nullptr : x->second.back();
}

// USB-C: a phone or tablet on a cable reaches this computer on an address of its own. The page moves its socket there when it can, and
// while it's there the screen's WebRTC is kept on the cable (only candidates on that link).
S WebHub::linkOf(const S &local) const {
  const S n = lantype::ifaceFor(local, Ifaces::list(true));
  const lantype::Ports ports = on_.ports ? on_.ports() : lantype::Ports();
  return n.empty() ? "" : lantype::usbLink(n, local, at_.os, ports) ? "USB-C" : lantype::kindOf(n, at_.os, ports);
}
Json WebHub::cableIps() const {
  const lantype::Ports ports = on_.ports ? on_.ports() : lantype::Ports();
  Json o = Json::List{};
  for (const Iface &i : webnet::ipv4s()) if (lantype::usbLink(i.name, i.address, at_.os, ports)) o.push(i.address);
  return o;
}
bool WebHub::onLink(const S &id, const Json &c, bool fromPhone) const { return !js::truthy(c) || onLink(id, c.kind() == Json::Object ? js::orNone(js::truthy(c["candidate"]) ? c["candidate"] : c) : js::str(c), fromPhone); }
bool WebHub::onLink(const S &id, const S &candidate, bool fromPhone) const {
  const P p = primary(id);
  if (!p || p->link != "USB-C") return true;
  std::vector<S> f;
  for (size_t at = 0; at <= candidate.size();) {
    const size_t e = std::min(candidate.find(' ', at), candidate.size());
    f.push_back(candidate.substr(at, e - at)), at = e + 1;
  }
  const S a = f.size() > 5 ? f[4] : "";
  if (a.empty()) return true; // names and what can't be read are kept
  if (!fromPhone) return a == p->s->local;
  if (!isIPv4(a)) return a.find(':') == S::npos; // IPv6 would go around the cable
  for (const Iface &i : webnet::ipv4s()) if (i.address == p->s->local) return ((Ifaces::number(a) ^ Ifaces::number(i.address)) & Ifaces::number(i.netmask)) == 0;
  return true;
}
bool WebHub::sendRtc(const S &id, Json m) {
  const S t = m["t"].s();
  if (tail(t, ".offer") && on_.tailIce) if (const P p = primary(id); p && tailnet::is(p->s->ip)) { // through its relay (tailturn.h)
    const Json *d = dev(id);
    if (const Json ice = on_.tailIce(p->s->ip, d ? (*d)["name"].s() : ""); ice.kind() != Json::Null) m.set("ice", ice);
  }
  if (tail(t, ".ice") && !onLink(id, m["candidate"], false)) return true;
  if (const P p = primary(id); p && p->link == "USB-C" && m["sdp"].kind() == Json::String && (tail(t, ".offer") || tail(t, ".answer"))) {
    const S sdp = m["sdp"].s();
    S o;
    bool first = true;
    for (size_t at = 0; at <= sdp.size();) {
      const size_t e = std::min(sdp.find("\r\n", at), sdp.size());
      const S line = sdp.substr(at, e - at);
      if (!starts(line, "a=candidate:") || onLink(id, line.substr(2), false)) o += (first ? "" : "\r\n") + line, first = false;
      at = e + 2;
      if (e == sdp.size()) break;
    }
    m.set("sdp", o);
  }
  return send(id, m);
}

// ---- screen and sound to one phone ----

void WebHub::captureStatus(const S &status) {
  screen_.set("status", status);
  if (!screenDev_.empty()) send(screenDev_, Json{{"t", "screen.state"}, {"status", status}, {"on", status != "off"}, {"video", screen_["video"]}, {"audio", screen_["audio"]}, {"touch", on_.touch}});
  change();
}
void WebHub::screenStart(const Json &d, const Json &m, const P &p) {
  const auto refuse = [&](const S &why) { to(p, Json{{"t", "screen.state"}, {"status", "error: " + why}}); };
  if (!capture_) return refuse("not on this computer");
  const Json al = allow(&d);
  const S id = d["id"].s(), name = d["name"].s();
  const bool video = !no(m["video"]), sound = js::truthy(al["sound"]), audio = js::truthy(m["audio"]) && sound;
  if (!js::truthy(al["screen"]) && video) return refuse("Viewing this screen is off for " + name + " on " + self("name"));
  if (!sound && !video) return refuse("Sound is off for " + name + " on " + self("name"));
  if (!screenDev_.empty() && screenDev_ != id) send(screenDev_, Json{{"t", "screen.state"}, {"status", "off"}, {"why", name + " is watching now"}});
  screenDev_ = id, screenReq_ = m;
  const char *mode = m["mode"].is("extend") && js::truthy(al["extend"]) && on_.extendable && on_.extendable() ? "extend" : "mirror";
  screen_ = Json{{"status", "starting"}, {"video", video}, {"audio", audio}, {"mode", mode}};
  send(id, Json{{"t", "stream.info"}, {"audio", audio}});
  if (video) input.current = Json{{"id", id}, {"name", name}, {"os", d["os"]}};
  const auto pick = [&](const char *k, double low, double high, double other) {
    const double v = js::number(m[k]);
    return std::max(low, std::min(high, v != 0 ? v : other));
  };
  const auto set = [&](const char *k) { return js::number(al[k]); };
  capture_->start(Json{{"video", video}, {"audio", audio}, {"mode", mode}, {"dev", Json{{"id", id}, {"name", name}, {"w", js::number(m["w"])}, {"h", js::number(m["h"])}}},
    {"maxH", pick("maxH", 360, set("maxH") != 0 ? set("maxH") : 2160, 1080)}, {"fps", set("fps") != 0 ? set("fps") : pick("fps", 15, 60, 60)}, {"mbps", set("mbps") != 0 ? set("mbps") : pick("mbps", 2, 40, 12)}});
  change();
}
void WebHub::screenStop() {
  const S was = std::exchange(screenDev_, "");
  screenReq_ = Json();
  loop_.cancel(relinkTimer_), relinkTimer_ = 0;
  screen_ = Json{{"status", "off"}, {"video", false}, {"audio", false}};
  if (capture_) capture_->stop();
  if (input.current.kind() != Json::Null) {
    input.current = Json();
    if (input.closed) input.closed();
  }
  if (!was.empty()) send(was, Json{{"t", "stream.stop"}}), send(was, Json{{"t", "screen.state"}, {"status", "off"}, {"on", false}});
  change();
}
void WebHub::stopScreen(const S &id) {
  if (id.empty() || screenDev_ == id) screenStop();
}

// ---- the clipboard ----

void WebHub::pollClip() { // while a page is open, or a device wants to hear about it with its page closed
  if (polling_ || (socks_.empty() && std::none_of(devices_.begin(), devices_.end(), [&](const Json &d) { return js::truthy(d["push"]) && js::truthy(alertsOf(d)["clip"]); }))) return;
  polling_ = true;
  on_.readClip(safe([this](const S *text) {
    polling_ = false;
    if (text && !text->empty() && !clip_["text"].is(*text)) clipChanged(*text, self("name"), false);
  }));
}
void WebHub::clipChanged(const S &text, const S &from, bool fromDev) {
  const int64_t at = loop_.now();
  Json history = Json::List{};
  history.push(Json{{"text", js::cut(text, 20000)}, {"at", at}, {"from", from}});
  for (const Json &h : clip_["history"].list()) if (!h["text"].is(text) && history.list().size() < 20) history.push(h);
  clip_ = Json{{"text", text}, {"at", at}, {"history", history}};
  all(Json{{"t", "clip"}, {"text", text}, {"at", at}, {"from", from}, {"history", history}}, [this](const S &id) { const Json *d = dev(id); return d && js::truthy(allow(d)["clipOut"]); });
  // Copied here: the web devices whose pages aren't in front hear of it. Tapping it copies the text there.
  if (!fromDev) for (const Json &d : std::vector<Json>(devices_)) if (js::truthy(allow(&d)["clipOut"])) alert(d["id"].s(), "clip", "Copied on " + self("name"), js::cut(js::flat(text), 240), "copy");
  change();
}

// ---- alerts ----

Json WebHub::alertsOf(const Json &d) const { return over(alertsStandard(), d["alerts"]); }
Json WebHub::alertsMsg(const Json &d) const { return Json{{"t", "alerts"}, {"alerts", alertsOf(d)}, {"push", js::truthy(d["push"])}, {"unread", js::truthy(d["unread"]) ? d["unread"] : Json(0)}}; }
Json WebHub::cleanAlerts(const Json &a) {
  Json o = alertsStandard();
  for (const auto &[k, v] : alertsStandard().map()) if (a[k].kind() == Json::Bool) o.set(k, a[k]);
  return o;
}
// A device hears about it when its page isn't in front: as a push when it subscribed (that works with the page closed too), else on its socket.
void WebHub::alert(const S &id, const S &kind, const S &title, const S &body, const S &go, const P &test) {
  const Json *d = dev(id);
  if (!d || (kind != "test" && !js::truthy(alertsOf(*d)[kind]))) return;
  const auto x = socks_.find(id);
  const std::vector<P> socks = x == socks_.end() ? std::vector<P>() : x->second;
  if (kind != "test" && std::any_of(socks.begin(), socks.end(), [](const P &p) { return !p->hidden; })) return;
  if (kind != "clip") return alertNow(id, kind, title, body, go, socks, test);
  int &timer = alertTimers_[id]; // a burst of copies: one alert, the last
  loop_.cancel(timer);
  timer = after(1200, [=] { alertTimers_.erase(id), alertNow(id, kind, title, body, go, socks, test); });
}
void WebHub::alertNow(const S &id, const S &kind, const S &title, const S &body, const S &go, const std::vector<P> &socks, const P &test) {
  Json *d = dev(id);
  if (!d) return;
  const bool push = js::truthy((*d)["push"]) && push_;
  if (kind != "test") d->set("unread", (*d)["unread"].num() + 1);
  if (!push && socks.empty()) return;
  const Json a = alertsOf(*d);
  const Json msg{{"kind", kind}, {"tag", kind == "clip" || kind == "test" ? kind : kind + "-" + std::to_string(loop_.now())}, {"title", js::cut(title, 120)},
    {"body", js::truthy(a["preview"]) || kind == "test" ? js::cut(body, 400) : kind == "clip" ? S("Open TwinDesk to copy it") : S("Open TwinDesk to see it")}, {"go", go}, {"badge", js::truthy(a["badge"]) ? (*d)["unread"].num() : 0}, {"pc", self("name")}};
  const auto onSockets = [socks, msg] { for (const P &p : socks) to(p, over(Json{{"t", "alert"}}, msg)); };
  if (push) push_->send((*d)["push"], msg, kind == "clip" ? 600 : 6 * 3600, kind == "notifs" ? "normal" : "high", kind == "clip" ? "clip" : "", safe([this, id, onSockets, test](const WebPush::Sent &r) {
    if (Json *d = r.gone ? dev(id) : nullptr) {
      d->erase("push");
      saveDevices();
      send(id, alertsMsg(*d));
      change();
    }
    if (!r.ok && !r.gone) onSockets(); // no internet here, say: the page still gets it, when it's connected
    if (test) to(test, Json{{"t", "push.result"}, {"ok", r.ok}, {"status", r.status}, {"why", r.error}});
  }));
  else {
    onSockets();
    if (test) to(test, Json{{"t", "push.result"}, {"ok", true}, {"local", true}});
  }
  saveDevices();
}

// ---- the Drop: messages and files, per device ----

fs::path WebHub::chatFile(const S &id) const { return at_.dir / "chats" / (idOnly(id) + ".json"); }
fs::path WebHub::dropDir(const S &id) const { return at_.dir / "drop" / idOnly(id); }
void WebHub::dropKept(const S &id, const Json &x) { // a file the Drop kept (not one in the user's own folders) goes with its message
  const S f = x["file"]["path"].s(), dir = dropDir(id).u8string();
  if (f.size() <= dir.size() || f.compare(0, dir.size(), dir) != 0 || (f[dir.size()] != '/' && f[dir.size()] != '\\')) return;
  saver_->keep(fs::u8path(f), {});
}
Json &WebHub::chat(const S &id) {
  const auto x = chats_.find(id);
  if (x != chats_.end()) return x->second;
  const Json l = readJson(chatFile(id), Json::List{});
  return chats_[id] = l.kind() == Json::Array ? l : Json(Json::List{});
}
void WebHub::saveChat(const S &id) { saver_->keep(chatFile(id), chat(id).text()); }
Json *WebHub::chatItem(const S &id, const S &key, const S &want) {
  for (Json &x : chat(id).items()) if (key == "id" ? x["id"].is(want) : x["file"]["fid"].is(want)) return &x;
  return nullptr;
}
Json WebHub::shownItem(const Json &x) {
  Json o{{"id", x["id"]}, {"from", x["from"]}, {"kind", x["kind"].is("files") ? "files" : "drop"}};
  if (x.has("text")) o.set("text", x["text"]);
  o.set("at", x["at"]);
  const Json &f = x["file"];
  if (js::truthy(f)) o.set("file", Json{{"fid", f["fid"]}, {"name", f["name"]}, {"size", f["size"]}, {"got", js::truthy(f["got"]) ? f["got"] : Json(0)}, {"saved", js::truthy(f["saved"]) ? f["saved"] : Json(0)}});
  return o;
}
Json WebHub::chatAdd(const S &id, const Json &item) {
  Json full = over(Json{{"id", uuid()}, {"at", loop_.now()}}, item);
  if (js::truthy(full["file"])) full.ref("file").set("fid", random64(9));
  Json::List &l = chat(id).items();
  l.push_back(full);
  if (l.size() > kChatKeep) l.erase(l.begin(), l.end() - kChatKeep);
  saveChat(id);
  send(id, Json{{"t", "chat.add"}, {"item", shownItem(full)}});
  if (full["from"].is("pc")) {
    if (js::truthy(full["file"])) alert(id, "files", self("name") + " sent a file", full["file"]["name"].s(), full["kind"].is("files") ? "files" : "drop");
    else alert(id, "drop", self("name"), full["text"].s(), "drop");
  }
  change();
  return full;
}
void WebHub::deleteItem(const S &id, const S &item) {
  const Json *x = chatItem(id, "id", item);
  if (!x) return;
  dropKept(id, *x);
  Json::List &l = chat(id).items();
  l.erase(l.begin() + (x - l.data()));
  saveChat(id);
  send(id, Json{{"t", "chat.gone"}, {"id", item}});
  change();
}
Json WebHub::item(const S &id, const S &item) {
  const Json *x = dev(id) ? chatItem(id, "id", item) : nullptr;
  return x ? *x : Json();
}
void WebHub::sendText(const S &id, const S &text) {
  const S t = js::trim(js::cut(text, 20000));
  if (t.empty() || !dev(id)) return;
  batches_.push_back(std::make_shared<Batch>(Batch{id, {Json{{"from", "pc"}, {"text", t}}}, true}));
  sendNext();
}
void WebHub::sendFiles(const S &id, const std::vector<S> &paths, bool drop) { // to its Files page, or into the conversation. No folders: a phone saves files
  if (!dev(id)) return;
  const auto b = std::make_shared<Batch>();
  b->dev = id;
  batches_.push_back(b);
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), b, drop, l = std::vector<S>(paths.begin(), paths.begin() + ptrdiff_t(std::min<size_t>(paths.size(), 200)))]() -> std::function<void()> {
    std::vector<Json> o;
    std::error_code e;
    for (const S &p : l) if (fs::is_regular_file(fs::u8path(p), e))
      o.push_back(Json{{"from", "pc"}, {"kind", drop ? "drop" : "files"}, {"file", Json{{"name", places::base(p)}, {"size", uint64_t(fs::file_size(fs::u8path(p), e))}, {"path", p}}}});
    return [this, alive, b, o] {
      if (alive.expired()) return;
      b->items = o, b->ready = true;
      sendNext();
    };
  });
}
void WebHub::sendNext() {
  while (!batches_.empty() && batches_.front()->ready) {
    const auto b = batches_.front();
    batches_.pop_front();
    if (dev(b->dev)) for (const Json &x : b->items) chatAdd(b->dev, x);
  }
}
void WebHub::clearChat(const S &id) { // its messages and files; a Files page's transfers stay
  Json keep = Json::List{}, items = Json::List{};
  for (const Json &x : chat(id).list()) {
    if (x["kind"].is("files")) keep.push(x), items.push(shownItem(x));
    else dropKept(id, x);
  }
  chats_[id] = keep;
  saveChat(id);
  send(id, Json{{"t", "chat.all"}, {"items", items}});
  change();
}

// ---- notifications ----

void WebHub::wantNotifs() { // open pages that show them, or devices that hear about them with their page closed
  if (on_.wantNotifs) on_.wantNotifs(std::any_of(devices_.begin(), devices_.end(), [&](const Json &d) {
    return js::truthy(d["notifs"]) && js::truthy(allow(&d)["notifs"]) && (socks_.count(d["id"].s()) || (js::truthy(d["push"]) && js::truthy(alertsOf(d)["notifs"])));
  }));
}
void WebHub::notif(const Json &n) {
  Json item{{"id", str(n["id"], 64)}, {"app", str(n["app"])}, {"appName", str(n["appName"], 100)}, {"title", str(n["title"], 300)}, {"subtitle", str(n["subtitle"], 300)}, {"body", str(n["body"], 2000)}, {"at", js::number(n["at"])}};
  if (item["id"].s().empty()) item.set("id", uuid());
  if (item["at"].num() == 0) item.set("at", loop_.now());
  if (starts(n["icon"].s(), "data:image/") && n["icon"].s().size() < 60000) item.set("icon", n["icon"]);
  notifs_.erase(std::remove_if(notifs_.begin(), notifs_.end(), [&](const Json &x) { return x["id"].is(item["id"].s()); }), notifs_.end());
  notifs_.insert(notifs_.begin(), item);
  if (notifs_.size() > kNotifKeep) notifs_.resize(kNotifKeep);
  const auto wants = [&](const Json *d) {
    if (!d || !js::truthy((*d)["notifs"])) return false;
    const Json a = allow(d);
    const auto &muted = a["muted"].list();
    return js::truthy(a["notifs"]) && std::none_of(muted.begin(), muted.end(), [&](const Json &x) { return x.is(item["app"].s()); });
  };
  all(Json{{"t", "notif"}, {"item", item}}, [&](const S &id) { return wants(dev(id)); });
  const auto both = [](const S &a, const S &b, const char *between) { return a.empty() || b.empty() ? a + b : a + between + b; };
  const S title = both(item["appName"].s(), item["title"].s(), " · "), body = both(item["subtitle"].s(), item["body"].s(), "\n");
  for (const Json &d : std::vector<Json>(devices_)) if (wants(&d)) alert(d["id"].s(), "notifs", title.empty() ? self("name") : title, body, "notifications");
}

// ---- what each device may do ----

Json WebHub::allow(const Json *d) const {
  Json o = standard();
  const Json c = on_.cfg();
  for (const char *k : {"screen", "control", "camera", "mic"}) if (no(c[k])) o.set(k, false); // for new devices
  return d ? over(o, (*d)["allow"]) : o;
}
void WebHub::setAllow(const S &id, const Json &partial) {
  Json *d = dev(id);
  if (!d || !js::truthy(partial)) return;
  Json a = allow(d);
  for (const auto &[k, v] : partial.map()) {
    if (k == "muted") {
      Json l = Json::List{};
      for (const Json &x : v.list()) if (x.kind() == Json::String && l.list().size() < 300) l.push(x);
      a.set(k, l);
    } else if (!standard().has(k)) continue;
    else if (k == "folder") a.set(k, str(v, 1000));
    else if (k == "maxH" || k == "scrMaxH") a.set(k, choice(v, {720, 1080, 1440, 2160}));
    else if (k == "fps") a.set(k, choice(v, {30, 60}));
    else if (k == "scrFps") a.set(k, choice(v, {15, 30, 60}));
    else if (k == "mbps") a.set(k, choice(v, {4, 8, 12, 20, 30}));
    else if (k == "display") a.set(k, v.kind() == Json::String || v.kind() == Json::Number ? js::cut(js::str(v), 40) : S());
    else a.set(k, js::truthy(v));
  }
  d->set("allow", a);
  saveDevices();
  const auto may = [&](const char *k) { return js::truthy(a[k]); };
  if (screenDev_ == id && !may(screen_["video"].yes() ? "screen" : "sound")) screenStop();
  if (receiver_) for (const auto &[kind, key] : {std::pair<const char *, const char *>{"cam", "camera"}, {"mic", "mic"}, {"scr", "share"}}) if (!may(key) && receiver_->holder(kind) == id) receiver_->stop(kind);
  if (!may("control")) remoteGone(id);
  if (!may("control") || !may("apps")) appsEnd(id);
  if (receiver_ && receiver_->options && receiver_->holder("scr") == id) receiver_->options(a);
  send(id, Json{{"t", "policy"}, {"allow", a}});
  wantNotifs();
  change();
}

// ---- pairing, from here ----

void WebHub::rotate() {
  code_ = code6(), qk_ = randomHex(16), codeAt_ = loop_.now();
  change();
}
void WebHub::newCode() {
  tries_ = {};
  rotate();
}
void WebHub::disconnect(const S &id) { // its pages stay off until Connect is pressed there. Still paired
  const auto x = socks_.find(id);
  if (x == socks_.end()) return;
  send(id, Json{{"t", "disconnected"}, {"by", self("name")}});
  after(200, [l = x->second] { for (const P &p : l) p->s->close(4002, "disconnected"); });
}
void WebHub::forget(const S &id, bool tell) {
  if (!dev(id)) return;
  if (tell) send(id, Json{{"t", "forgotten"}});
  devices_.erase(std::remove_if(devices_.begin(), devices_.end(), [&](const Json &d) { return d["id"].is(id); }), devices_.end());
  saveDevices();
  chats_.erase(id);
  saver_->keep(chatFile(id), {});
  if (!idOnly(id).empty()) disk_.run([dir = dropDir(id)]() -> std::function<void()> {
    std::error_code e;
    fs::remove_all(dir, e);
    return [] {};
  });
  if (const auto x = socks_.find(id); x != socks_.end()) {
    after(300, [l = x->second] { for (const P &p : l) p->s->close(4001, "forgotten"); });
    socks_.erase(x);
  }
  devGone(id);
  change();
}
void WebHub::rename(const S &id, const Json &name) {
  Json *d = dev(id);
  const S n = word(name, 60);
  if (!d || n.empty()) return;
  d->set("name", n);
  saveDevices();
  change();
}

// ---- this computer's apps on a web device (appsbus.js): one device at a time, the one that asked last ----

bool WebHub::mayApps(const S &id) const {
  const Json *d = dev(id);
  const Json a = allow(d);
  return d && js::truthy(a["apps"]) && js::truthy(a["control"]);
}
bool WebHub::appsFrom(const Json &d, const Json &m, const S &address) {
  const S t = m["t"].s(), id = d["id"].s();
  const bool in = starts(t, "in.") && m["wid"].kind() != Json::Null;
  if (!in && !starts(t, "papp.") && !starts(t, "papps.") && !starts(t, "rtc2.")) return false;
  if (t == "papp.leave") return appsLeave(id), true;
  if (!in && !among(t, {"papps.list", "papp.policy", "papp.launch", "papp.focus", "papp.close", "papp.size", "rtc2.answer", "rtc2.ice"})) return true;
  if (!apps_.make || !mayApps(id)) {
    if (t == "papps.list") sendRtc(id, Json{{"t", "papps.result"}, {"apps", Json::List{}}, {"why", "off"}});
    return true;
  }
  if (appsDev_ != id) {
    if (t != "papps.list" && t != "papp.launch") return true; // another device has them: this one asks first
    if (!appsDev_.empty()) sendRtc(appsDev_, Json{{"t", "papp.windows"}, {"windows", Json::List{}}, {"taken", true}}), appsLeave(appsDev_);
    if (!appsMade_) appsMade_ = true, apps_.make();
    appsDev_ = id;
    if (apps_.client) apps_.client(Json{{"id", id}, {"name", d["name"]}, {"os", "web"}, {"address", address}});
  }
  if (apps_.message) apps_.message(m);
  return true;
}
void WebHub::appsEnd(const S &id) { // switched off for it here: its windows close there too
  if (appsDev_.empty() || appsDev_ != id) return;
  sendRtc(id, Json{{"t", "papp.windows"}, {"windows", Json::List{}}});
  appsLeave(id);
}
void WebHub::appsLeave(const S &id) { // nothing is followed or sent any more; the apps stay open
  if (appsDev_.empty() || (!id.empty() && appsDev_ != id)) return;
  appsDev_.clear();
  if (apps_.closed) apps_.closed();
}
void WebHub::appsShutdown() {
  appsLeave("");
  if (std::exchange(appsMade_, false) && apps_.shutdown) apps_.shutdown();
}

// ---- plugins' pages there (pluginnet.js) ----

std::vector<S> WebHub::pluginIds() const {
  std::vector<S> o;
  for (const auto &[id, l] : socks_) o.push_back(id);
  return o;
}
S WebHub::nameOf(const S &id) const {
  const Json *d = dev(id);
  return d ? (*d)["name"].s() : "";
}
S WebHub::pluginKey(const S &id, const S &plugin) {
  for (const auto &[k, v] : keys_) if (v.first == id && v.second == plugin) return k;
  const S k = random64(18);
  keys_[k] = {id, plugin};
  return k;
}
bool WebHub::pluginSend(const S &id, Json m) {
  if (!socks_.count(id)) return false;
  if (m["k"].is("pages")) {
    told_ = true;
    m.erase("scenes"); // a flicked file's animation is the apps' own
    for (Json &p : m.ref("pages").items()) {
      const S html = p["html"].s();
      S to = "/pp/" + pluginKey(id, p["p"].s());
      for (size_t at = 0; at <= html.size();) {
        const size_t e = std::min(html.find('/', at), html.size());
        to += "/" + uri::encode(html.substr(at, e - at)), at = e + 1;
      }
      p.erase("files"), p.set("url", to);
    }
  }
  if (m["k"].is("ask") || m["k"].is("notify")) alert(id, "plugin", m["title"].s(), m["text"].s(), "plugins"); // with the page out of sight
  return send(id, m);
}

// ---- for the window ----

Json WebHub::links() {
  const auto l = webnet::ipv4s();
  S ip = l.empty() ? "127.0.0.1" : l[0].address;
  for (const Iface &i : l) if (const uint32_t n = Ifaces::number(i.address); n >> 16 == 0xc0a8 || n >> 24 == 10 || n >> 20 == 0xac1) { ip = i.address; break; }
  const S h = host(), p = std::to_string(port()), plain = "http://" + ip + ":" + std::to_string(port() + 1) + "/";
  // The QR code: plain http on the address (works before the certificate is trusted and where .local names don't resolve); the page moves
  // itself to the secure name when it can. short: the address to type, when this computer has the name and the port.
  Json o{{"qr", plain + "#pair=" + code_ + "&qk=" + qk_ + "&h=" + uri::encode(h) + "&p=" + p}, {"secure", "https://" + h + ":" + p + "/"}, {"plain", plain}, {"ip", ip}, {"host", h}, {"port", port()}, {"all", ipList(l)},
    {"short", mdns_ && mdns_->aliasHeld() && shortHttp_ ? kAlias : ""}};
  // The same over Tailscale, without the name: nothing answers to it there.
  for (const Iface &i : Ifaces::list(true)) {
    if (!tailnet::is(i.address) || !isIPv4(i.address)) continue;
    const S at = "http://" + i.address + ":" + std::to_string(port() + 1) + "/";
    o.set("tail", Json{{"ip", i.address}, {"plain", at}, {"qr", at + "#pair=" + code_ + "&qk=" + qk_ + "&p=" + p}});
    break;
  }
  return o;
}
// Each computer once, this one first. The address is the one on the asker's network when there is one.
Json WebHub::peers(const S &asker) {
  const auto nigh = [&](const std::vector<S> &ips) {
    if (isIPv4(asker)) for (const S &ip : ips) if (isIPv4(ip) && (Ifaces::number(ip) ^ Ifaces::number(asker)) >> 8 == 0) return ip;
    return ips.empty() ? S() : ips[0];
  };
  std::vector<S> mine;
  for (const Iface &i : webnet::ipv4s()) mine.push_back(i.address);
  const Json me = on_.self();
  Json o = Json::List{};
  o.push(Json{{"id", me["id"]}, {"name", me["name"]}, {"os", me["os"]}, {"host", host()}, {"port", port()}, {"ip", nigh(mine)}, {"self", true}, {"short", mdns_ && mdns_->aliasHeld()}});
  if (mdns_) for (const auto &x : mdns_->others()) {
    const Json::List &l = o.list();
    if (!x.port || std::any_of(l.begin(), l.end(), [&](const Json &y) { return y["host"].is(x.host) || (!x.id.empty() && y["id"].is(x.id)); })) continue;
    o.push(Json{{"id", x.id}, {"name", x.name.empty() ? x.host : x.name}, {"os", x.os}, {"host", x.host}, {"port", x.port}, {"ip", nigh(x.ips)}, {"self", false}, {"short", x.shorter}});
  }
  return o;
}
Json WebHub::view() {
  Json others = Json::List{}, devs = Json::List{};
  const Json c = on_.cfg(), all = running_ ? peers("") : Json();
  for (const Json &x : all.list()) if (!x["self"].yes()) others.push(x);
  std::vector<const Json *> order;
  for (const Json &d : devices_) order.push_back(&d);
  const auto online = [&](const Json &d) { return socks_.count(d["id"].s()) != 0; };
  std::stable_sort(order.begin(), order.end(), [&](const Json *a, const Json *b) { return online(*a) != online(*b) ? online(*a) : (*a)["lastSeen"].num() > (*b)["lastSeen"].num(); });
  for (const Json *x : order) {
    const Json &d = *x;
    const S id = d["id"].s();
    const P p = primary(id);
    Json items = Json::List{};
    const Json::List &l = chat(id).list();
    for (size_t k = l.size() > 80 ? l.size() - 80 : 0; k < l.size(); k++) {
      Json i = shownItem(l[k]);
      if (l[k]["file"].has("path")) i.set("path", l[k]["file"]["path"]);
      items.push(i);
    }
    const bool hidden = p && [&] { for (const P &y : socks_[id]) if (!y->hidden) return false; return true; }();
    Json v{{"id", id}, {"name", d["name"]}, {"os", d["os"]}, {"model", js::orNone(d["model"])}, {"pairedAt", d["pairedAt"]}, {"lastSeen", d["lastSeen"]}, {"ip", p ? p->s->ip : js::orNone(d["lastIp"])}, {"online", bool(p)},
      {"rtt", p && p->rtt >= 0 ? Json(p->rtt) : Json()}, {"secure", p ? Json(p->s->secure) : Json()}, {"link", p ? p->link : ""}, {"notifs", js::truthy(d["notifs"])}, {"remote", remote.dev == id}, {"push", js::truthy(d["push"])}, {"alerts", alertsOf(d)},
      {"allow", allow(&d)}, {"background", hidden}, {"watching", screenDev_ == id ? screen_ : Json()}, {"chat", items}};
    devs.push(v);
  }
  return Json{{"on", js::truthy(c["on"])}, {"running", running_}, {"me", Json{{"name", self("name")}, {"os", self("os")}}}, {"error", !error_.empty() ? error_ : mdns_ && !mdns_->error().empty() ? "Network name: " + mdns_->error() : ""},
    {"code", running_ ? code_ : ""}, {"links", running_ ? links() : Json()}, {"peers", others}, {"screenAllowed", !no(c["screen"])}, {"screen", over(screen_, Json{{"dev", screenDev_.empty() ? Json() : Json(screenDev_)}})},
    {"cam", receiver_ && receiver_->view ? receiver_->view() : Json()}, {"clip", Json{{"text", js::cut(clip_["text"].s(), 2000)}, {"at", clip_["at"]}}}, {"devices", devs}};
}

} // namespace td
