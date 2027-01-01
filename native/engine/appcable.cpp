// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "appcable.h"
#include "fetch.h"
#include "crypto.h"
#include "places.h"
#include <cstdlib>

namespace td {

AppCable::AppCable(Loop &loop, Net *net, std::shared_ptr<AppAndroid::Shared> shared, Hooks h)
    : loop_(loop), shared_(std::move(shared)), h_(std::move(h)), usb_(loop), hop_(loop, &loop, h_.folder) {
  const auto log = [this](const std::string &s) { h_.log("[wired] " + s); };
  usb_.log = log;
  Adb *const adb = shared_->adb.get();
  Wired::Hooks w;
  w.id = h_.id, w.name = h_.name, w.phones = h_.phones, w.paired = h_.paired, w.give = h_.give, w.change = h_.change, w.log = log, w.secret = randomHex;
  w.port = [this] { return h_.ports().session; };
  w.adbThere = [adb] { return adb->available(); };
  w.devices = [adb](std::function<void(std::vector<adb::Device>)> done) { adb->devices(std::move(done)); };
  w.adb = [adb](adb::Args a, int ms, Adb::Done done) { adb->run(std::move(a), std::move(done), ms); };
  w.present = [this](std::function<void(bool)> done) { usb_.present(std::move(done)); };
  w.relay = [this](std::function<void(bool)> done) {
    if (!turn_) turn_ = std::make_unique<TurnThread>(false);
    const bool ok = turn_->listen(Wired::kRelay);
    if (!ok) h_.log("[wired] " + turn_->error()), turn_.reset();
    loop_.after(0, [done = std::move(done), ok, alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) done(ok); });
  };
  w.ice = [this] { return turn_ ? turn_->ice() : Json(); };
  const char *const emulator = getenv("TWINDESK_EMULATOR"); // development: this computer's Android emulator counts as a phone on a cable
  w.emulator = !h_.send && emulator && std::string(emulator) == "1";
  if (const char *const preview = getenv("TWINDESK_PREVIEW"); preview && *preview) w.app += ".preview";
  wired_ = std::make_unique<Wired>(loop, std::move(w), &hop_);
  usb_.onChange = [this](bool) { wired_->poll(); };
  if (h_.watch) watched_ = h_.watch(usb_);
  adb->track().onChange = [this] { wired_->poll(); };

  name_ = h_.name();
  net_ = std::make_unique<IosNetThread>(loop, h_.id, name_, [this] {
    if (!iphones().empty()) wired_->relay();
    if (ios_) ios_->apps();
    h_.change();
  });
  if (!h_.send) {
    look();
    return;
  }

  mesh_.self = h_.id, mesh_.send = h_.send, mesh_.log = h_.log;
  mesh_.connected = [this] {
    std::vector<std::string> l;
    for (const AppPeer &p : h_.peers()) l.push_back(p.deviceId);
    return l;
  };
  mesh_.session = [this](const std::string &id) -> std::optional<RelayMesh::Session> {
    const auto p = h_.peer(id);
    if (!p) return {};
    RelayMesh::Session s;
    s.connected = true, s.ble = p->ble, s.os = p->os;
    if (!p->ble && !p->fx.empty()) s.way = RelayMesh::Way{p->host, p->address, p->fp, p->port};
    return s;
  };
  ways_ = RelayNet::real(std::make_shared<HttpClient>(loop, true, 100, net));
  host_ = std::make_unique<ScreenHost>(loop, screens_, mesh_, ways_);
  disk_ = std::make_unique<InOrder>(&loop);
  IosMesh::Hooks m;
  m.apps = [this] { return iphones(); };
  m.ask = [this](const std::string &udid, IosLinks::Linked done) { net_->askLink(udid, std::move(done)); };
  m.links = h_.links, m.save = h_.save, m.borrow = h_.borrow, m.change = h_.change;
  m.ddi = places::join(h_.folder, "ios-ddi");
  m.image.macs = [this] {
    std::vector<std::string> l;
    for (const AppPeer &p : h_.peers()) if (p.os == "mac" && !p.ble) l.push_back(p.deviceId);
    return l;
  };
  m.image.fetch = [this](const std::string &url, const std::string &file, std::function<void(const std::string &)> done) {
    Fetch::Ask a;
    a.url = url, a.file = file;
    const int n = ++fetched_;
    fetches_[n] = std::make_unique<Fetch>(loop_, std::move(a), nullptr, [this, n, done = std::move(done)](const Fetch::Answer &x) {
      const auto keep = std::move(fetches_[n]);
      fetches_.erase(n);
      done(x.ok() ? "" : !x.error.empty() ? x.error : "HTTP " + std::to_string(x.status));
    });
  };
  m.image.disk = [this](std::function<std::function<void()>()> job) { disk_->run(std::move(job)); };
  m.image.randomHex = randomHex;
  ios_ = std::make_unique<IosMesh>(shared_->iphones(), mesh_, *host_, std::move(m));
  android_ = std::make_unique<AndroidRelay>(loop, mesh_, *host_, h_.androids, h_.change);
  look();
}
AppCable::~AppCable() {
  alive_.reset();
  shared_->adb->track().onChange = nullptr;
  host_.reset(), android_.reset(), ios_.reset(), disk_.reset(), fetches_.clear();
  net_.reset(), wired_.reset(), turn_.reset();
}

void AppCable::look() {
  if (const std::string n = h_.name(); n != name_) net_->name(name_ = n);
  if (const IosNet::Ports p = h_.ports(); p.session != ports_.session || p.files != ports_.files) net_->ports(ports_ = p);
  if (android_) android_->refresh();
}
std::vector<std::string> AppCable::iphones() const {
  std::vector<std::string> l;
  if (net_) for (const auto &d : net_->view()) if (d.app) l.push_back(d.serial);
  return l;
}

void AppCable::welcome(const std::string &id) {
  if (ios_) ios_->welcome(id), android_->welcome(id);
}
void AppCable::closed(const std::string &id) {
  if (ios_) ios_->closed(id), android_->closed(id);
}
void AppCable::removed(const std::string &id) { if (host_) host_->removed(id); }
bool AppCable::message(const Json &m, const AppPeer &from) {
  if (m["t"].is("phone.wired")) return wired_->said(from.deviceId, from.name, m["nonce"]), true;
  return host_ && (host_->message(m, from.deviceId) || ios_->message(m, from.deviceId) || android_->message(m, from.deviceId));
}
bool AppCable::request(const HttpServer::AskedPtr &a) {
  if (!host_) return false;
  const std::string *key = a->request.header(NativeScreens::kHeader);
  if (a->request.path == NativeScreens::kPath && key && screens_.find(*key)) return AppAndroid::pictures(screens_, a, alive_);
  return host_->request(a);
}

Json AppCable::cableFor(const std::string &phone) const {
  if (!ios_) return {};
  const Json c = ios_->cableFor(phone);
  return c ? c : android_->cableFor(phone);
}
void AppCable::usbScreen(const std::string &udid) { if (ios_) ios_->usbScreen(udid); }
std::shared_ptr<PhoneShow> AppCable::relay(const Json &r, PhoneViews::ShowHooks h, ShowTo to) {
  return std::make_shared<RelayScreen>(loop_, screens_, mesh_, ways_, r["host"].s(), r["id"].s(), r["os"].is("android"), std::move(h), std::move(to), randomHex(16));
}
Json AppCable::screens() const {
  Json l = Json::List{};
  if (!ios_) return l;
  const Json ids = ios_->screens(), phones = android_->screens();
  for (const Json &id : ids.list()) {
    const std::string n = h_.nameOf(id.s());
    l.push(Json{{"id", id}, {"name", n.empty() ? "iPhone" : n}, {"os", "ios"}});
  }
  for (const Json &p : phones.list()) l.push(p);
  return l;
}

} // namespace td
