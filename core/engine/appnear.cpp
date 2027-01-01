// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appnear.h"
#include "bleinput.h"
#include "js.h"
#include "lantype.h"
#include "routes.h"
#include <algorithm>

namespace td {

namespace {
#ifdef _WIN32
constexpr bool kWin = true;
const char *const kOs = "win";
#elif defined __APPLE__
constexpr bool kWin = false;
const char *const kOs = "mac";
#else
constexpr bool kWin = false;
const char *const kOs = "linux";
#endif
#ifdef __APPLE__
constexpr bool kMac = true;
#else
constexpr bool kMac = false;
#endif
constexpr int kTick = kMac ? 3000 : 2000, kLook = 5000, kBurst = 2000, kIosAgain = 20000;

bool isPhone(const std::string &os) { return os == "android" || os == "ios"; }
bool anyIos(const Json &l) {
  return std::any_of(l.list().begin(), l.list().end(), [](const Json &d) { return d["os"].is("ios"); });
}
bool up(const SockPtr &s) { return s && s->ws->open(); }
Discovery::Extra extra(std::function<Json()> list) {
  Discovery::Extra x;
  x.list = [list = std::move(list)] { return list().list(); };
  return x;
}
} // namespace

AppNear::AppNear(AppPart part, Ends ends, Hooks h) : p_(std::move(part)), ends_(std::move(ends)), h_(std::move(h)) {
  const std::string name = js::cut(h_.name, 40);
  const auto log = [this](const std::string &s) { p_.log(s); };
  const ble::At at{ends_.port, ends_.blePorts};
  const auto info = [this, name] { return Json{{"id", h_.id}, {"name", name}, {"os", kOs}, {"port", ends_.port()}, {"fp", h_.fp}}; };

  BleHost::Options o;
  o.at = at, o.info = info, o.log = log;
  o.enabled = [this] { return hosting(); };
  o.accept = [this](const std::string &, const std::string &, const std::string &os) { return isPhone(os) ? on("ble") : on("blePc"); }; // General's two switches
  // Quiet on Wi-Fi with an iPhone or iPad in the session or linked: its link stays, and we're seen until it has one.
  o.hold = [this] { return on("ble") && (iosNow() || anyIos(host_->list())); };
  o.holdAds = [this] {
    if (!iosNow()) return false;
    if (kMac) { // until each of them has linked
      const auto ids = iosAt();
      const Json l = host_->list();
      return std::any_of(ids.begin(), ids.end(), [&](const std::string &id) { return std::none_of(l.list().begin(), l.list().end(), [&](const Json &g) { return g["id"].is(id.c_str()); }); });
    }
    const std::string id = p_.peer()->deviceId;
    const Json l = host_->list();
    for (const Json &g : l.list()) if (g["id"].is(id)) return false;
    return true;
  };
  if (kWin) o.keepTrying = [this] { // "PC hosts" was picked for an iPhone: it never gives up being seen
    if (off_) return false;
    const Json &n = p_.settings()["net"];
    bool pc = n["bleRole"].is("pc");
    for (const auto &[k, v] : n["bleRoleBy"].map()) pc |= v.is("pc");
    return pc;
  };
  host_ = std::make_unique<BleHost>(p_.loop, p_.loop, p_.helper, std::move(o));
  host_->onChange.push_back([this] { p_.push(); });
  if (kWin) host_->onState.push_back([this](const std::string &) { tellIos(); });

#ifdef __APPLE__
  const auto self = [this, name] { return Json{{"id", h_.id}, {"name", name}, {"os", kOs}}; };
  looking_ = std::make_unique<BleLook>(p_.loop, p_.helper, self);
  looking_->onChange.push_back([this] { p_.push(); });
  tablets_ = std::make_unique<mac::Tablets>(p_.loop, p_.loop, p_.helper, self, [this] { p_.push(); });
  ports_ = mac::ports();
#else
  guest_ = std::make_shared<BleGuest>(p_.loop, p_.loop, p_.helper, [this, name] { return Json{{"id", h_.id}, {"name", name}, {"os", kOs}}; });
  guest_->onChange.push_back([this] { p_.push(); });
  guest_->onInvite.push_back([this](const std::string &) { p_.push(), p_.open("connection"); });
  auto to = std::make_shared<Link::Ble>();
  to->nigh = [g = guest_](const std::string &id) { return bool(g->get(id)); };
  to->open = [g = guest_](const std::string &id, std::function<void(int, const std::string &)> done) { g->open(id, [done](const std::string &error, int port) { done(port, error); }); };
  to->lastDown = [g = guest_] { return g->lastDown; };
  ends_.useBle(to);

  BlePhones::Options f;
  f.at = at, f.hello = info, f.log = log;
  phones_ = std::make_unique<BlePhones>(p_.loop, p_.loop, p_.helper, std::move(f));
  phones_->onChange.push_back([this] { if (phones) phones(); p_.push(); });
#endif

#ifdef __APPLE__
#elif defined _WIN32
  WifiWin::Hooks w;
  w.netsh = [this](const std::vector<std::string> &args, std::function<void(bool, const std::string &)> fn) {
    std::vector<std::string> c{"netsh", "wlan"};
    c.insert(c.end(), args.begin(), args.end());
    Program::Options q;
    q.ms = 15000;
    const int n = ++runs_;
    netsh_[n] = std::make_unique<Program>(p_.loop, c, q, [this, n, fn = std::move(fn)](const Program::Result &r) {
      p_.loop.post([this, n, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock()) netsh_.erase(n); });
      fn(r.code == 0, r.out.empty() ? r.err : r.out);
    });
  };
  w.helper = [this](const char *cmd, Json args, int ms, Helper::Reply fn) { p_.helper.request(cmd, std::move(args), std::move(fn), ms); };
  w.addresses = WifiWin::here;
  w.location = [this] {
    if (!locationShown_) p_.window.send("open", Json{{"url", "ms-settings:privacy-location"}});
    locationShown_ = true;
  };
  wifi_ = std::make_unique<WifiWin>(p_.loop, w);
#else
  Wifi::Options w;
  const char *source = getenv("TWINDESK_WIFIAP_SRC");
  w.tool = Wifi::defaultTool(), w.toolSource = source && *source ? source : (p_.app / ".." / "linux-helper" / "bin" / "twindesk-wifiap").lexically_normal().u8string();
  keepWifi_ = on("keepWifi");
  w.keepWifi = [this] { return keepWifi_.load(); };
  w.onChange = [this] { p_.push(); };
  w.log = log;
  wifi_ = std::make_unique<Wifi>(p_.loop, w);
#endif

  NetLink::Options n;
  n.os = kOs, n.send = h_.send, n.log = log;
  n.current = [this] { return session(); };
#ifdef __APPLE__ // it only joins: it can't make a network others join while it stays on its own
  n.join.can = [] { return true; };
  n.join.start = [this](const std::string &ssid, const std::string &pass, NetLink::Done done) {
    p_.helper.request("wifiLocation", Json(), [this, ssid, pass, done = std::move(done), alive = std::weak_ptr<bool>(alive_)](const std::string &, const Json &) { // macOS shows networks only to apps with Location
      if (alive.lock()) p_.helper.request("wifiJoin", Json{{"ssid", ssid}, {"password", pass}}, [done](const std::string &why, const Json &) { done(why); }, 90000);
    });
  };
  n.join.stop = [this] {
    if (net_ && net_->onGroup()) h_.wifiDown();
    p_.helper.request("wifiLeave", Json(), [](const std::string &, const Json &) {}, 30000);
  };
  // A phone's screen goes through adb: on the phone's hotspot the Mac keeps the internet. Fallback: the phone's own group is enough.
  n.hotspot = [](const std::string &why, const std::string &os) { return os == "android" && why != "files" && why != "user" && why != "fallback"; };
#else
#ifdef _WIN32
  n.host.can = [this] { return wifi_->canHost(); };
#else
  n.host.can = [this] { const auto c = p_.peer(); return wifi_->canHost(c ? c->os : ""); };
  n.band5 = [this] { return wifi_->band5(); };
#endif
  n.host.start = [this](const std::string &ssid, const std::string &pass, NetLink::Done done) { wifi_->host(ssid, pass, std::move(done)); };
  n.host.stop = [this] { h_.wifiDown(), wifi_->unhost(); };
  n.join.can = [this] { return wifi_->can(); };
  n.join.start = [this](const std::string &ssid, const std::string &pass, NetLink::Done done) { wifi_->join(ssid, pass, std::move(done)); };
  n.join.stop = [this] { h_.wifiDown(), wifi_->leave(); };
  // Connect with hotspot: the phone switches its own on, and this computer joins it (its name and password are asked for once).
  n.hotspot = [](const std::string &why, const std::string &os) { return os == "android" && why == "hotspot"; };
#endif
  n.fallback = [this] { return !(kMac && h_.several) && on("fallback"); };
  n.cable = h_.cable;
  n.ifaces = [] {
    std::vector<NetLink::Iface> l;
    for (const Iface &i : Ifaces::list()) l.push_back({i.name, i.address});
    return l;
  };
  net_ = std::make_unique<NetLink>(p_.loop, p_.loop, std::move(n));
  net_->onChange.push_back([this] {
    if (kMac && net_->state() == "hotspot") p_.open(""); // it asks there
    p_.push();
  });
  FastLink::Options f2;
  f2.send = h_.send, f2.log = log, f2.change = [this] { p_.push(); };
  f2.on = [this] { return on("filesDirect"); };
#ifdef __APPLE__ // a Mac can't make the network
  f2.able = [] { return false; };
  f2.host = [](const std::string &, const std::string &, NetLink::Done) {};
  f2.unhost = [] {};
#else
  f2.able = [this] {
    const auto c = p_.peer();
    return c && c->android() && !c->ble && !c->address.empty() && c->address.rfind("127.", 0) != 0 && !NetLink::groupAddress(c->address) && wifi_->canHost(
#ifndef _WIN32
      c->os
#endif
      ) && (net_->state() == "idle" || net_->state() == "failed");
  };
  f2.host = [this](const std::string &ssid, const std::string &pass, NetLink::Done done) { wifi_->host(ssid, pass, std::move(done)); };
  f2.unhost = [this] { wifi_->unhost(); };
#endif
  fast_ = std::make_unique<FastLink>(p_.loop, std::move(f2));
  net_->onDropped.push_back([this] { if (h_.sharing()) h_.stopSharing(); }); // Back to Bluetooth over there: it can't carry the screen

  p_.helper.onReady.push_back([this, alive = std::weak_ptr<bool>(alive_)] { if (alive.lock()) settings(), recheck(); });
  timers_ = {0, 0};
  const auto again = [this](size_t k, int first, int ms, std::function<void()> fn) {
    const auto run = std::make_shared<std::function<void()>>();
    *run = [this, k, ms, fn = std::move(fn), run = std::weak_ptr<std::function<void()>>(run)] {
      if (const auto r = run.lock()) timers_[k] = p_.loop.after(ms, [r] { (*r)(); });
      fn();
    };
    timers_[k] = p_.loop.after(first, [run] { (*run)(); });
  };
  again(0, kTick, kTick, [this] { tick(); });
#if !defined _WIN32 && !defined __APPLE__
  // Links that survive a phone or a Mac busy with Wi-Fi; now and then again: an adapter that resets gets the kernel's own back.
  again(1, 3000, 60000, [this] { wifi_->bleTimeout(); });
#endif
  settings();
}
AppNear::~AppNear() {
  for (const int t : timers_) p_.loop.cancel(t);
#ifdef __APPLE__
  alive_.reset(), fast_.reset(), net_.reset();
#else
  ends_.useBle(nullptr);
  alive_.reset(), fast_.reset(), net_.reset(), wifi_.reset();
#endif
}

std::vector<std::string> AppNear::iosAt() const {
  std::vector<std::string> l;
  if (kMac && p_.peers) for (const AppPeer &x : p_.peers()) if (x.os == "ios") l.push_back(x.deviceId);
  if (const auto c = kMac && l.empty() ? p_.peer() : std::nullopt; c && c->os == "ios") l.push_back(c->deviceId);
  return l;
}

void AppNear::found(Discovery &d) {
#ifdef __APPLE__
  Discovery::Extra x = extra([this] {
    Json o = host_->list();
    const Json l = looking_->list();
    for (const Json &d : l.list()) if (!d["os"].is("mac") && std::none_of(o.list().begin(), o.list().end(), [&](const Json &h) { return h["id"].is(d["id"].s().c_str()); })) o.push(d); // a Mac can't come through Bluetooth to a Mac
    return o;
  });
  x.invite = [this](const std::string &id, bool person) { if (!host_->invite(id, person)) looking_->invite(id); };
  d.extras = {x};
#else
  Discovery::Extra host = extra([this] { return host_->list(); }), guest = extra([this] { return guest_->list(); }), phone = extra([this] { return phones_->list(); });
  host.invite = [this](const std::string &id, bool person) { host_->invite(id, person); };
  guest.clearInvite = [this](const std::string &id) { guest_->clearInvite(id); };
  phone.invite = [this](const std::string &id, bool) { phones_->invite(id); };
  d.extras = {host, guest, phone};
#endif
}

// ---- the session ----

const NetLink::Session *AppNear::session() {
  const auto c = p_.peer();
  if (!c) return nullptr;
  session_ = {c->deviceId, c->os, c->address, c->host, c->ble};
  return &session_;
}
void AppNear::welcome() {
  watching_ = sharing_ = waits_ = false;
  net_->started(), fast_->started(), recheck(), tellIos(), apply(), screens();
}
void AppNear::closed() {
  if (std::exchange(input_, false)) h_.inputOver(false);
  ended_ = p_.loop.now(); // Bluetooth looks a while, window or not: the session comes back by itself
  fast_->ended(), net_->ended(), apply();
}
void AppNear::transport() {
  fast_->moved(); // first: one network is hosted at a time
  net_->transport(); // Network fallback: a link when the network dropped
  apply(), p_.push(), watching_ = false, screens();
}
bool AppNear::hold(const Json &m) {
  return net_->holdOut(m, h_.send);
}
void AppNear::screens() {
  const bool watching = h_.watching(), sharing = h_.sharing(), more = (watching && !watching_) || (sharing && !sharing_), watch = watching && !watching_;
  watching_ = watching, sharing_ = sharing;
  if (!more || !ble() || waits_) return;
  waits_ = true;
  const auto over = [this] { waits_ = false; };
  if (watch) wifi("screen", [this, over] { over(), h_.policy(); }, over);
  if (sharing) wifi("share", over, [this, over] { over(); if (h_.sharing()) h_.stopSharing(); });
}
void AppNear::wifi(const std::string &why, std::function<void()> then, std::function<void()> failed) {
  if (!ble() && !net_->linked()) return then();
  if (!ble()) return net_->need(why, 0, [then](bool) { then(); }); // on a link made for something else: kept up for this too
  const std::string name = p_.peer()->name;
  h_.popup(Json{{"key", "Moving to Wi-Fi with {name}…"}, {"vars", Json{{"name", name}}}});
  net_->need(why, 0, [this, name, then = std::move(then), failed = std::move(failed)](bool ok) {
    if (ok) return then();
    const Json e = net_->view()["error"];
    h_.popup(js::truthy(e) ? e : Json{{"key", "Wi-Fi with {name} didn’t come up"}, {"vars", Json{{"name", name}}}});
    if (failed) failed();
  });
}

// Cursor › Mouse and keyboard over Bluetooth: with both sockets open, the pointer and the keys take that one and the lane steps aside.
template <class S, class Open> S AppNear::over(const S &a, const S &b, const Json &m, Open open) {
  if (!on("bleInput")) return a;
  const bool both = bool(bleOf(a, b, open));
  if (both != input_) input_ = both, h_.inputOver(both);
  return bleRoute(a, b, m, open);
}
SockPtr AppNear::route(const SockPtr &a, const SockPtr &b, const Json &m) {
  return over(a, b, m, up);
}

MeshSockPtr AppNear::route(const MeshSockPtr &a, const MeshSockPtr &b, const Json &m) {
  return over(a, b, m, [](const MeshSockPtr &s) { return s && s->ws->open(); });
}

// ---- when Bluetooth runs ----

bool AppNear::iosNear() const { return iosNow() || anyIos(host_->list()) || (phones_ && anyIos(phones_->list())); }
bool AppNear::hosting() const {
  if (off_ || !(on("ble") || on("blePc"))) return false;
  // Linux: linked to a phone ourselves, not while no computer needs it. Seeing us, the phone would connect over that same link to read
  // who we are, and closing its side again made Android drop the whole link, ours too.
  return kWin || !phones_ || !phones_->linking() || host_->computer();
}
ble::Policy AppNear::policy() const {
  const auto c = p_.peer();
  return ble::policy(p_.loop.now(), on("ble") || on("blePc"), h_.shown(), bool(c), c && c->ble, ended_);
}
std::string AppNear::iphone() const {
  if (!phones_) return "";
  const Json l = phones_->list();
  for (const Json &d : l.list()) if (d["os"].is("ios") && phones_->linked(d["id"].s())) return d["address"].s().substr(4); // ble:
  return "";
}
void AppNear::invite(const std::string &id) { host_->invite(id); }
Json AppNear::iphones() const {
  Json o = Json::List{};
  if (!phones_) return o;
  const Json l = phones_->list();
  for (const Json &d : l.list()) if (d["os"].is("ios")) o.push(Json{{"id", d["id"]}, {"name", d["name"].s().empty() ? "iPhone" : d["name"].s()}, {"linked", phones_->linked(d["id"].s())}});
  return o;
}
void AppNear::quieter() {
  const auto c = p_.peer();
  quiet(wifiQuiet_.check(p_.loop.now(), (kMac || !iosNear()) && on("bleWifiOff") && !on("bleInput"), c ? c->address : "", c && c->ble, net_->onGroup()));
}
// The session is on the same Wi-Fi for a while: not seen, not looking and no links, its Bluetooth fallback closed too, until it ends.
void AppNear::quiet(bool off) {
  const bool other = off != off_;
  if (other) {
    off_ = off;
    if (off && !kMac) h_.bluetoothOff();
    p_.log(off ? "[ble] off: the session is on the same Wi-Fi" : "[ble] on again");
    p_.push();
  }
  if (kWin || (kMac && (off || other))) host_->apply(); // the Mac, still off: an iPhone linked or gone meanwhile is held or let go
  if (kMac) return;
  if (off) guest_->drop(), phones_->stop();
}
void AppNear::apply() {
  const auto fn = on("bleInput") ? decltype(Link::Options::route)([this](const LinkSockPtr &a, const LinkSockPtr &b, const Json &m) { return over(a, b, m, [](const LinkSockPtr &s) { return s && s->open(); }); }) : nullptr;
  if (routed_ != bool(fn)) {
    routed_ = bool(fn), ends_.useRoute(fn);
    if (fn && !ends_.hosting()) ends_.bleAgain();
    if (!fn && std::exchange(input_, false)) h_.inputOver(false);
  }
  quieter();
#ifdef __APPLE__
  return looking_->look(on("blePc") && !p_.peer());
#endif
  if (kWin) {
    const bool alone = !p_.peer() && !off_, ads = host_->state() == "on";
    guest_->scan(alone && on("blePc"));
    // Also while an iPhone is here and this PC can't be seen: linked to it now, the session has Bluetooth when its Wi-Fi goes.
    phones_->scan((alone || (iosNear() && !ads && !off_)) && on("ble"));
    return;
  }
  const ble::Policy p = policy();
  host_->apply();
  if (off_) return;
  guest_->scan(p.look && on("blePc"));
  if (!on("ble")) return phones_->stop(), host_->apply(); // no links to phones now: we may be seen again
  phones_->autoLink = p.look; // in a session those found are only listed
  phones_->scan(p.look);
  if (!p.look && !p.hold) phones_->trim();
  host_->apply();
}
void AppNear::settings() {
#ifdef __APPLE__
  if (bleOn_ && !on("ble")) h_.bluetoothOff();
  bleOn_ = on("ble");
  host_->apply();
  if (!on("blePc")) looking_->look(false); // now, not at the next turn
  return p_.push();
#else
#ifndef _WIN32
  keepWifi_ = on("keepWifi");
#endif
  if (!on("bleWifiOff") || on("bleInput")) quiet(false);
  host_->apply(), tellIos();
  if (!on("blePc")) guest_->scan(false);
  if (!on("ble")) phones_->stop();
  apply();
  fast_->changed();
  if (phones) phones();
  p_.push();
#endif
}
void AppNear::tick() {
  if (!h_.watching()) net_->release("screen");
  if (!h_.sharing()) net_->release("share");
  if (!h_.folders()) net_->release("smb");
  if (h_.apps && !h_.apps() && !h_.watching()) net_->release("apps");
#ifdef _WIN32
  if (const std::string a = apple ? apple() : ""; !a.empty() && on("ble") && (iosNow() || p_.settings()["ancs"]["mode"].is("hybrid")) && !anyIos(host_->list())) phones_->look(a, on("bleSteady"));
#endif
  apply(), inviteIos();
  if (!kWin && !kMac && p_.loop.now() - looked_ >= kLook) look();
}
// Phones can be seen while they're open and not connected: with our window open we look now and then, in a session too. Not while a
// phone's session runs through Bluetooth: found again under a new address, its link was dropped for the new one.
void AppNear::look() {
  looked_ = p_.loop.now();
  if (!on("ble") || off_ || !h_.shown()) return;
  const auto c = p_.peer();
  if (!(c && isPhone(c->os) && c->ble)) phones_->burst(kBurst);
}
void AppNear::refresh() {
  if (!kWin && !kMac) look();
}
void AppNear::recheck() { // an adapter plugged in, its Wi-Fi on a network or not: the other side hears when it changes
#ifndef __APPLE__
  wifi_->refresh([this](bool changed) { if (changed) net_->caps(), fast_->moved(); });
#endif
}

// ---- iPhones ----

std::string AppNear::roleFor(const std::string &device) const { // Connection › iPhone Bluetooth link
  const Json &n = p_.settings()["net"], &own = n["bleRoleBy"][device];
  return js::truthy(own) ? own.s() : n["bleRole"].s();
}
void AppNear::tellIos() { // how this computer's Bluetooth is; steady: Bluetooth stability over battery
  if (kMac || !iosNow()) return; // a Mac can always be seen
  const bool ads = !kWin || (roleFor(p_.peer()->deviceId) != "phone" && host_->state() == "on");
  h_.send(Json{{"t", "ble.host"}, {"ads", ads}, {"ble", on("ble")}, {"steady", on("bleSteady")}});
}
void AppNear::inviteIos() { // linked and no session: invited now and then, which wakes TwinDesk there
  if (kMac) { // those without a session
    const auto in = iosAt();
    if (off_ || (!h_.several && p_.peer()) || p_.loop.now() - invited_ < kIosAgain) return;
    const Json l = host_->list();
    for (const Json &g : l.list()) if (g["os"].is("ios") && std::find(in.begin(), in.end(), g["id"].s()) == in.end()) invited_ = p_.loop.now(), host_->invite(g["id"].s());
    return;
  }
  const Json &a = p_.settings()["ancs"];
  if ((a["mode"].is("ancs") && js::truthy(a["dev"])) || off_ || p_.peer() || p_.loop.now() - invited_ < kIosAgain) return;
  const Json l = host_->list();
  for (const Json &g : l.list()) if (g["os"].is("ios")) invited_ = p_.loop.now(), host_->invite(g["id"].s());
}

// ---- what a page asks ----

bool AppNear::call(const std::string &name, const Json &a) {
  if (name == "netCancel") net_->cancel();
  else if (name == "netWifi") {
    if (js::truthy(a)) return net_->need(a.is("hotspot") ? "hotspot" : "user"), true;
    net_->drop();
    if (h_.sharing()) h_.stopSharing();
  } else if (name == "netJoinHotspot") hotspot(a);
  else if (name == "openBluetoothSettings") bluetoothSettings();
#if !defined _WIN32 && !defined __APPLE__
  else if (name == "wifiSetup") wifi_->setup();
#endif
  else return false;
  return true;
}
void AppNear::hotspot(const Json &a) { // the phone's is on: join it, remembered for that phone; no password: the one that's kept
  const auto c = p_.peer();
  const auto trimmed = [](std::string s) {
    while (!s.empty() && uint8_t(s.back()) <= ' ') s.pop_back();
    return s.erase(0, std::min(s.size(), s.find_first_not_of(" \t\r\n")));
  };
  const std::string ssid = js::cut(trimmed(a["ssid"].s()), 32);
  std::string pass = js::cut(a["pass"].s(), 63);
  if (ssid.empty() || !c) return;
  Json all = p_.settings()["net"]["hotspots"];
  const Json saved = all[c->deviceId];
  if (pass.empty() && saved["ssid"].is(ssid) && !saved["pass"].s().empty()) pass = h_.unseal("enc:" + saved["pass"].s());
  const std::string sealed = pass.empty() ? "" : h_.seal(pass);
  all.set(c->deviceId, Json{{"ssid", ssid}, {"pass", sealed.rfind("enc:", 0) == 0 ? sealed.substr(4) : ""}});
  p_.keep("net", Json{{"hotspots", all}});
  net_->joinHotspot(ssid, pass, [](bool) {});
}
void AppNear::bluetoothSettings() {
  if (kWin) return p_.window.send("open", Json{{"url", "ms-settings:bluetooth"}});
  if (kMac) return p_.window.send("open", Json{{"url", "x-apple.systempreferences:com.apple.BluetoothSettings"}});
  for (const std::vector<std::string> &c : {std::vector<std::string>{"gnome-control-center", "bluetooth"}, {"cinnamon-settings", "bluetooth"}, {"blueman-manager"}, {"systemsettings", "kcm_bluetooth"}, {"blueberry"}, {"xfce4-settings-manager"}})
    if (Program::alone(c)) return;
}
Json AppNear::view() const {
  Json o = net_->view();
  const auto c = p_.peer();
  const Json spot = c ? p_.settings()["net"]["hotspots"][c->deviceId] : Json();
  o.set("hotspotSsid", spot["ssid"].s()), o.set("hotspotSaved", !spot["pass"].s().empty());
#ifdef __APPLE__
  o.set("radio", host_->state());
#elif defined _WIN32
  o.set("location", wifi_->refusedLocation()), o.set("radio", host_->state());
#else
  o.set("side", wifi_->side()), o.set("location", false), o.set("radio", host_->radio());
#endif
#ifdef _WIN32
  if (wifi_->canHost()) o.set("fast", fast_->view()); // its switch shows
#endif
  o.set("bleOff", off_), o.set("transport", !c ? "" : c->ble ? "ble" : "ip");
  const auto l = Ifaces::list(true);
#ifdef __APPLE__
  const auto &ports = ports_;
#else
  const auto ports = [] { return lantype::here(); };
#endif
  o.set("lan", c ? lantype::kindOf(lantype::ifaceFor(c->address, l), kOs, ports()) : "");
  Json mine = Json::List{};
  for (const Iface &i : l) if (tailnet::is(i.address)) mine.push(i.address);
  o.set("tailnet", mine);
  if (!kWin && !kMac) o.set("ifaces", Ifaces::choices(l));
  return o;
}

} // namespace td
