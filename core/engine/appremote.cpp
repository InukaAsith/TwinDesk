// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appremote.h"
#include "firewall.h"
#include "js.h"
#include "paddriver.h"
#include "pads.h"
#include "phoneremote.h"

namespace td {

namespace {
#ifdef __APPLE__
constexpr bool kPad = false;
#else
constexpr bool kPad = true;
#endif
bool phoneOs(const std::string &os) { return os == "android" || os == "ios"; }
Json none() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
} // namespace

struct AppRemote::Out : std::enable_shared_from_this<Out> {
  explicit Out(Loop &l) : loop(l) {}
  void tell(std::function<void()> fn) { // from any thread
    {
      std::lock_guard<std::mutex> l(m);
      left.push_back(std::move(fn));
      if (left.size() > 1) return; // on its way already
    }
    loop.post([me = shared_from_this()] { me->go(); });
  }
  void go() {
    std::vector<std::function<void()>> l;
    {
      std::lock_guard<std::mutex> g(m);
      l.swap(left);
    }
    if (!over) for (auto &fn : l) fn();
  }
  Loop &loop;
  std::mutex m;
  std::vector<std::function<void()>> left;
  bool over = false; // the main thread's
};

// On its own thread, from the first line to the last.
struct AppRemote::Core {
  struct Dev {
    std::string id, os;
  };
  AppRemote &a;
  const std::shared_ptr<Out> out;
  Loop &loop;
  // What the main thread knows.
  std::vector<Dev> peers;
  std::map<std::string, uint32_t> lanes;
  Json devices = Json::List{};
  std::string active;
  bool home = true;
  // remote and pads are ours; from kvm only keyboard.
  Json settings;
  std::shared_ptr<pads::Driver> driver;
  std::string shown;
  std::unique_ptr<PadShare> pads;
  std::unique_ptr<PhoneRemotes> phones;
  std::unique_ptr<PhoneRemote> web;
  Json webSettings, webShown;
  bool webHere = false;

  Core(AppRemote &r, Loop &l, Json s) : a(r), out(r.out_), loop(l), settings(std::move(s)) {
    PadShare::Hooks h;
    h.send = [this](const std::string &to, const Json &m) { send(to, m); };
    h.connected = [this](const std::string &id) { return of(id); };
    h.devices = [this] { return devices; };
    h.pads = [this] { return settings["pads"]; };
    h.put = [this](const Json &v) { put("pads", v); };
    h.save = [] {}; // put's is saved
    h.change = [this] { change(); };
    h.lane = [this](const std::string &to, uint32_t n, const std::string &b) { if (const auto x = lanes.find(to); x != lanes.end()) Lane::pad(x->second, n, b); };
#ifndef __APPLE__ // no virtual controller there: it only sends
    h.load = [this] { return load(); };
#endif
    pads = std::make_unique<PadShare>(loop, std::move(h));

    PhoneRemotes::Hooks p;
    p.make = [this](const std::string &u) { return make(u); };
    p.wanted = [this] { return js::truthy(settings["remote"]["allow"]) || js::truthy(settings["kvm"]["keyboard"]); }; // Keyboard: voice typing
    p.phones = [this] {
      std::vector<std::string> l;
      if (!a.h_.several) return l = {"phone"};
      for (const Dev &c : peers) if (phoneOs(c.os)) l.push_back(c.id);
      return l;
    };
    p.active = [this] { return a.h_.several ? active : "phone"; };
    p.tell = [this](const std::string &u, const Json &m) { if (const Dev *c = phone(u)) send(c->id, m); };
    phones = std::make_unique<PhoneRemotes>(std::move(p));
    phones->load();
  }

  // The same driver for both, loaded when one of them is turned on.
  std::shared_ptr<pads::Driver> load() {
    if (driver) return driver;
#ifdef _WIN32
    pads::Windows w;
    w.program = a.h_.pad, w.scripts = std::filesystem::weakly_canonical(a.p_.app / "scripts").u8string(), w.data = a.p_.data.u8string(), w.ps = ps::real(loop);
    return driver = pads::vigem(loop, std::move(w));
#else
    return driver = pads::uinput(loop, a.h_.pad, runner(loop));
#endif
  }

  bool of(const std::string &id) const { return std::any_of(peers.begin(), peers.end(), [&](const Dev &c) { return c.id == id; }); }
  std::string unit(const std::string &id) const { return a.h_.several ? id : "phone"; } // one at a time: whichever is here
  const Dev *phone(const std::string &u) const {
    for (const Dev &c : peers) if ((!a.h_.several || c.id == u) && phoneOs(c.os)) return &c;
    return nullptr;
  }
  void send(const std::string &id, const Json &m) {
    out->tell([r = &a, id, m] {
      if (r->h_.several) r->p_.to(id, m);
      else if (const auto c = r->p_.peer(); c && c->deviceId == id) r->p_.tell(m);
    });
  }
  void put(const char *section, const Json &v) {
    Json &x = settings.ref(section);
    for (const auto &[k, y] : v.map()) x.set(k, y);
    out->tell([r = &a, section, v] { r->p_.keep(section, v); });
  }
  void change() { // the page hears it, when it's anything new
    if (!pads || !phones) return;
    const Json v = phones->view(); // null: Remote isn't loaded
    Json o{{"pads", pads->view()}, {"remote", js::truthy(v) ? v : Json{{"allow", false}, {"why", ""}, {"opened", false}, {"using", false},
      {"pad", Json{{"on", false}, {"supported", kPad}, {"live", false}, {"busy", ""}, {"message", ""}, {"name", ""}}}}}};
    std::string t = o.text();
    if (t == shown) return;
    shown = std::move(t);
    out->tell([r = &a, o = std::move(o)] { r->view_ = o, r->p_.push(); });
  }

  // What phones and web devices have in common.
  PhoneRemote::Hooks hand() {
    PhoneRemote::Hooks h;
    h.helper = [this](const char *what, const Json &m) { a.h_.input(what, m ? m : none()); };
    h.layout = [this](std::function<void(const Json &)> done) {
      out->tell([r = &a, done = std::move(done)] {
        r->h_.ask("keyLayout", none(), [r, done](const Json &m) { r->on([done, m](Core &) { done(m); }); });
      });
    };
    h.save = [] {};
    h.home = [this] { return home; };
    h.laser = [this](bool on) { out->tell([r = &a, on] { r->laser_.set(on); }); };
#ifdef __APPLE__
    h.note = "Real gamepad isn’t on the Mac. To use {name} as a gamepad, turn on Remote › As a Bluetooth gamepad on {name}, then pair it with this Mac in System Settings › Bluetooth";
#else
    h.load = [this] { return load(); };
#endif
    return h;
  }
  std::unique_ptr<PhoneRemote> make(const std::string &u) {
    PhoneRemote::Hooks h = hand();
    h.phone = [this, u] { return bool(phone(u)); };
    h.tell = [this, u](const Json &m) { if (const Dev *c = phone(u)) send(c->id, m); };
    h.settings = [this]() -> const Json & { return settings; };
    h.put = [this](const Json &v) { put("remote", v); };
    h.change = [this] { change(); };
    return std::make_unique<PhoneRemote>(loop, std::move(h));
  }
  void makeWeb() {
    PhoneRemote::Hooks h = hand();
    h.phone = [this] { return webHere; };
    h.tell = [this](const Json &m) { out->tell([r = &a, m] { if (r->webTell_) r->webTell_(m); }); };
    h.settings = [this]() -> const Json & { return webSettings; };
    h.put = [this](const Json &v) {
      webSettings.ref("remote") = v;
      out->tell([r = &a, v] { r->p_.keep("web", Json{{"control", !v["allow"].is(false)}, {"pad", v["pad"].is(true)}}); });
    };
    h.change = [this] { webChange(); };
#ifdef __APPLE__
    h.note = "Real gamepad isn’t on the Mac: the gamepad’s buttons work as keys";
#endif
    web = std::make_unique<PhoneRemote>(loop, std::move(h));
    webChange();
  }
  void webChange() {
    if (!web) return;
    Json v = web->view();
    if (v.text() == webShown.text()) return;
    webShown = v;
    out->tell([r = &a, v = std::move(v)] { r->webView_ = v, r->p_.push(); });
  }

  void remote(const Json &o) { // setRemote
    if (o.has("allow") && !phones->loaded()) { if (o["allow"].is(true)) put("remote", Json{{"allow", true}}), phones->load(); }
    else if (o.has("allow")) phones->allow(o["allow"].is(true));
    if (o.has("pad")) phones->pad(o["pad"].is(true)); // Real gamepad
    if (o.has("padKind")) phones->padKind(o["padKind"].is("ds4") ? "ds4" : "xbox");
  }
};

AppRemote::AppRemote(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)), laser_(p_), out_(std::make_shared<Out>(p_.loop)), thread_(std::make_unique<Input>(p_.loop)) {
  const Json &s = p_.settings();
  Json mine{{"pads", s["pads"]}, {"remote", s["remote"]}, {"kvm", Json{{"keyboard", s["kvm"]["keyboard"]}}}};
  thread_->ask([&] { core_ = std::make_unique<Core>(*this, thread_->loop(), std::move(mine)); });
  on([](Core &c) { c.change(); });
  // The window's program says a controller's state; it's taken on the thread that reads it there.
  p_.window.first("pads", [this](const Json &m) {
    static const std::string kHead = "[\"send\",\"padState\",";
    if (!m["e"].is("page") || m["m"].s().compare(0, kHead.size(), kHead)) return false;
    Json a;
    if (Json::parse(m["m"].s(), a)) on([st = a.at(2).at(0)](Core &c) { c.pads->window(st); });
    return true;
  });
}
AppRemote::~AppRemote() { stop(); }

void AppRemote::on(std::function<void(Core &)> fn) { // from any thread, while there's one
  thread_->post([this, fn = std::move(fn)] { if (core_) fn(*core_); });
}

void AppRemote::stop() {
  if (out_->over) return;
  p_.window.first("pads", nullptr);
  for (const auto &[id, l] : lanes_) Lane::pads(l, nullptr);
  phoneLanes_.clear();
  thread_->ask([this] { core_->pads->stop(), core_->web = nullptr, core_->phones = nullptr, core_->pads = nullptr, core_ = nullptr; });
  out_->go(); // the others hear that it's over
  out_->over = true;
  laser_.set(false);
}

// Who's here, as the main thread has it now.
void AppRemote::know() {
  std::vector<Core::Dev> l;
  std::string s;
  const auto add = [&](const AppPeer &c) { l.push_back({c.deviceId, c.os}), s += c.deviceId + " " + c.os + "\n"; };
  if (h_.several) for (const AppPeer &c : p_.peers()) add(c);
  else if (const auto c = p_.peer()) add(*c);
  const Json devices = h_.devices();
  const std::string active = h_.several ? h_.active() : "";
  const bool home = h_.home();
  s += devices.text() + active + (home ? "1" : "0");
  for (const auto &[id, n] : lanes_) s += " " + id + ":" + std::to_string(n);
  if (s == known_) return;
  known_ = s;
  on([=, lanes = lanes_](Core &c) { c.peers = l, c.devices = devices, c.active = active, c.home = home, c.lanes = lanes, c.change(); });
}

void AppRemote::welcome(const AppPeer &p, uint32_t lane) {
  if (out_->over) return;
  const std::string id = p.deviceId;
  phoneLanes_.erase(id); // the last session's
  if (const auto was = lanes_.find(id); was != lanes_.end() && was->second != lane) Lane::pads(was->second, nullptr);
  if (lane && !phoneOs(p.os)) {
    lanes_[id] = lane;
    Lane::pads(lane, [this, id](uint32_t n, std::string b) { on([id, n, b = std::move(b)](Core &c) { c.pads->fast(id, n, b); }); });
  } else lanes_.erase(id);
  know();
  on([id, phone = phoneOs(p.os)](Core &c) {
    c.pads->hello(id);
    if (phone) c.phones->unit(c.unit(id));
  });
}
void AppRemote::closed(const std::string &id) {
  if (out_->over) return;
  phoneLanes_.erase(id);
  if (const auto x = lanes_.find(id); x != lanes_.end()) Lane::pads(x->second, nullptr), lanes_.erase(x);
  know();
  on([id](Core &c) { c.phones->closed(c.unit(id)); });
}
bool AppRemote::message(const Json &m, const AppPeer &from) {
  const std::string &t = m["t"].s();
  const bool pad = t.rfind("pad.", 0) == 0;
  if (out_->over || (!pad && (t.rfind("remote.", 0) || !phoneOs(from.os)))) return false;
  if (t == "remote.lane") return phoneLane(m, from), true;
  if (t == "remote.release") phoneLanes_.erase(from.deviceId); // its page closed
  on([m, pad, id = from.deviceId](Core &c) { pad ? c.pads->took(m["t"].s(), m, id) : c.phones->took(c.unit(id), m["t"].s(), m); });
  return true;
}
// A phone's gamepad on a lane of its own, while its page is open as a real controller here (docs/protocol.md): apart from `il`, which the
// crossing would drive the phone on. Its states come on the session too.
void AppRemote::phoneLane(const Json &m, const AppPeer &from) {
  const std::string id = from.deviceId;
  phoneLanes_.erase(id);
  if (from.ble || m["off"].yes() || from.address.empty() || from.address == "127.0.0.1" || from.address == "::1") return; // a cable or Bluetooth carries no UDP
  const auto l = std::make_shared<Lane>(p_.loop);
  Lane::pads(l->id(), [this, id](uint32_t n, std::string b) { on([id, n, b = std::move(b)](Core &c) { c.phones->fast(c.unit(id), n, b); }); });
  Json o = l->offer(m, from.address);
  if (!o) return;
  phoneLanes_[id] = l;
  o.set("t", "remote.lane");
  h_.several ? void(p_.to(id, o)) : void(p_.tell(o));
}
void AppRemote::home() {
  if (out_->over) return;
  know();
  on([](Core &c) {
    c.phones->refresh();
    if (c.web) c.web->refresh();
  });
}

void AppRemote::web(std::function<void(const Json &)> tell) {
  webTell_ = std::move(tell);
  webSettings();
  on([](Core &c) { if (!c.web) c.makeWeb(); });
}
void AppRemote::webSettings() {
  const Json &w = p_.settings()["web"];
  on([v = Json{{"allow", !w["control"].is(false)}, {"pad", w["pad"].is(true)}}](Core &c) {
    c.webSettings.ref("remote") = v;
    if (c.web) c.web->refresh(), c.webChange();
  });
}
void AppRemote::webMessage(const Json &m) {
  on([m](Core &c) { if (c.web) c.webHere = true, c.web->took(m["t"].s(), m); });
}
void AppRemote::webClosed() {
  on([](Core &c) { if (c.web) c.webHere = false, c.web->closed(); });
}
void AppRemote::webPad(bool on_) {
  on([on_](Core &c) { if (c.web) c.web->pad(on_), c.webChange(); });
}
void AppRemote::keyboard() {
  on([v = p_.settings()["kvm"]["keyboard"]](Core &c) {
    c.settings.ref("kvm").set("keyboard", v);
    if (c.phones->loaded()) c.phones->refresh();
    else c.phones->load();
    c.change();
  });
}
void AppRemote::allowed() {
  on([v = p_.settings()["remote"]["allow"]](Core &c) {
    c.settings.ref("remote").set("allow", v);
    if (c.phones->loaded()) c.phones->allow(js::truthy(v));
    else c.phones->load();
    c.change();
  });
}

void AppRemote::state(Json &o) {
  if (!out_->over) know();
  if (view_) o.set("pads", view_["pads"]), o.set("remote", view_["remote"]);
}

bool AppRemote::call(const std::string &name, const Json &a) {
  if (name != "setPads" && name != "setRemote") return false;
  if (a.kind() == Json::Object && !out_->over) on([a, pads = name == "setPads"](Core &c) { pads ? c.pads->set(a) : c.remote(a), c.change(); });
  return true;
}

} // namespace td
