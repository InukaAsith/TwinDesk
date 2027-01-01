// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appplays.h"
#include "discovery.h"
#include "firewall.h"
#include "jstext.h"
#include "places.h"
#include "uri.h"
#include <cmath>
#include <regex>
#include <set>

namespace td {
using S = std::string;
namespace {
namespace fs = std::filesystem;
#ifdef _WIN32
constexpr const char *kOs = "win";
#elif defined __APPLE__
constexpr const char *kOs = "mac";
#else
constexpr const char *kOs = "linux";
#endif
constexpr bool kSleeps = std::string_view(kOs) != "win"; // Windows' sessions just end
constexpr int kAwake = 2, kCover = 300; // kAwake: the window's number for it; 1 is the files'
const Json kNone{std::initializer_list<std::pair<S, Json>>{}};

struct MacStream final : OwnMedia::Mac {
  MacStream(Clock &c, PcMedia::Hooks h) : change(std::make_shared<std::function<void()>>()) {
    h.change = [f = change] { if (const auto g = std::exchange(*f, nullptr)) g(); };
    media = std::make_unique<PcMedia>(c, std::move(h));
  }
  void begin(std::function<void()> then) override { *change = std::move(then), media->active(true); }
  Json state() override { return media->state(); }
  void position(OwnMedia::Done done) override { media->position(std::move(done)); }
  S art() override { return media->art(); }
  bool streams() override { return true; }
  void act(const S &cmd) override { media->act(cmd); }
  void seek(double s) override { media->seek(s); }
  std::shared_ptr<std::function<void()>> change;
  std::unique_ptr<PcMedia> media;
};
} // namespace

PcMedia::Hooks AppPlays::media(const AppPart &p) {
  S dylib;
#ifdef __APPLE__
  if (const fs::path f = p.app / ".." / "mac-helper" / ".build" / "release" / "libtwindesk-nowplaying.dylib"; fs::exists(f)) dylib = fs::weakly_canonical(f).u8string();
#endif
  auto h = PcMedia::real(p.loop, kOs, dylib);
#ifdef _WIN32
  h.helper = [&helper = p.helper](std::function<void(bool, const Json &)> done) { helper.request("deckMedia", kNone, [done = std::move(done)](const S &e, const Json &m) { done(e.empty(), m); }); };
#endif
  h.key = [&helper = p.helper](const S &code) { for (const char *t : {"k.kd", "k.ku"}) helper.send("inject", Json{{"ev", Json{{"t", t}, {"code", code}}}}); };
  return h;
}

AppPlays::AppPlays(const AppPart &p, Hooks h) : p_(p), h_(std::move(h)) {}
AppPlays::~AppPlays() { *alive_ = false; }

std::optional<AppPeer> AppPlays::who(const S &id) const {
  if (!h_.several) return p_.peer();
  for (const AppPeer &c : p_.peers()) if (c.deviceId == id) return c;
  return {};
}
void AppPlays::send(const S &id, const Json &m) const { h_.several ? void(p_.to(id, m)) : p_.tell(m); }

AppPlays::One &AppPlays::of(const S &id) {
  One &x = all_[id];
  if (x.pc) return x;
  x.id = id;
  auto m = media(p_);
  m.change = [&x] { x.pc->changed(); };
  x.media = std::make_unique<PcMedia>(p_.loop, std::move(m));
  PcNow::Hooks n;
  PcMedia *const pm = x.media.get();
  n.media = {[pm](bool on) { pm->active(on); }, [pm] { return pm->state(); }, [pm] { return pm->art(); }, [pm](const S &a) { pm->act(a); }};
  n.phone = [this, id](bool &ble) {
    const auto c = who(id);
    ble = c && c->ble;
    return c && (c->android() || c->os == "ios");
  };
  n.send = [this, id](const Json &o) { send(id, o); };
  x.pc = std::make_unique<PcNow>(std::move(n));
  return x;
}

// ---- the phone's ----

void AppPlays::welcome(const AppPeer &c) {
  if (!c.android()) return;
  const S id = h_.several ? c.deviceId : "";
  One &x = of(id);
  const auto on = [this] { return !p_.settings()["audio"]["phoneMedia"].is(false); };
  if (!x.phone) {
    if (!on()) return; // made when it's turned on
    x.phone = std::make_unique<NowPlaying>(NowPlaying::Hooks{[this] { return p_.loop.now(); }, on, [this, id] { const auto c = who(id); return c && c->android(); }, [this, id](const Json &m) { send(id, m); }, p_.push});
  }
  x.phone->apply();
}
void AppPlays::closed(const S &id) {
  const auto x = all_.find(h_.several ? id : "");
  if (x == all_.end()) return;
  x->second.pc->closed();
  if (x->second.phone) x->second.phone->closed();
}
void AppPlays::apply() {
  if (h_.several) {
    for (const AppPeer &c : p_.peers()) welcome(c);
  } else if (const auto c = p_.peer()) welcome(*c);
  p_.push();
}
bool AppPlays::message(const Json &m, const AppPeer &from) {
  const S &t = m["t"].s(), id = h_.several ? from.deviceId : "";
  if (t == "phone.media") {
    const auto x = all_.find(id);
    return from.android() && x != all_.end() && x->second.phone ? x->second.phone->message(m) : true;
  }
  return t.rfind("pc.media.", 0) == 0 && of(id).pc->message(m);
}
void AppPlays::control(const Json &m) {
  const auto x = all_.find(h_.several ? h_.active() : "");
  if (x != all_.end() && x->second.phone) x->second.phone->control(js::orNone(m["a"]), m["pos"]);
}
Json AppPlays::view() const {
  const auto x = all_.find(h_.several ? h_.active() : "");
  return x != all_.end() && x->second.phone ? x->second.phone->view() : Json();
}

// ---- this computer's ----

// A player's cover on Linux: a file here only (nothing is fetched from the network).
void AppPlays::cover(const S &url, std::function<void(const S &)> done) {
  std::error_code e;
  const S file = url.rfind("file:///", 0) == 0 ? uri::decode(url.substr(7, url.find_first_of("?#", 7) - 7)) : "";
  const auto size = file.empty() ? 0 : fs::file_size(fs::u8path(file), e);
  if (e || !size || size > 12 * 1024 * 1024) return done("");
  p_.window.call("image", Json{{"path", file}, {"ops", Json::List{}}, {"out", "size"}}, [this, file, done, alive = alive_](const Json &s) {
    const double w = s["w"].num(), h = s["h"].num();
    if (!*alive || w < 1 || h < 1) return done("");
    Json ops = Json::List{};
    if (std::max(w, h) > kCover) {
      const double by = kCover / std::max(w, h);
      ops.push(Json{{"resize", Json::List{std::max(1, int(std::lround(w * by))), std::max(1, int(std::lround(h * by)))}}});
    }
    p_.window.call("image", Json{{"path", file}, {"ops", ops}, {"out", "jpeg"}, {"quality", 82}}, [done](const Json &b) { done(b.s().empty() ? "" : "data:image/jpeg;base64," + b.s()); });
  });
}

bool AppPlays::waits(const S &name, const Json &a, const std::function<void(const Json &)> &answer) {
  if (name != "pcMedia") return false;
  if (!own_) { // only while the card asks
    OwnMedia::Hooks h;
    h.os = kOs;
    h.helper = [this](const S &cmd, Json a, std::function<void(bool, const Json &)> done) { p_.helper.request(cmd, std::move(a), [done = std::move(done)](const S &e, const Json &m) { done(e.empty(), m); }); };
    if (S(kOs) == "linux") {
      mpris_ = std::make_unique<Mpris>(PcMedia::real(p_.loop, kOs, "").run, [this] { return p_.loop.now(); });
      h.now = [this](std::function<void(const Json &)> done) { mpris_->now([done = std::move(done)](const Mpris::Playing &p) { done(p.player); }); };
      h.act = [this](const S &c) { mpris_->act(c, [](bool) {}); }, h.seek = [this](double s) { mpris_->seek(s, [](bool) {}); };
    }
    h.cover = [this](const S &url, std::function<void(const S &)> done) { cover(url, std::move(done)); };
    h.mac = [this] { return std::make_unique<MacStream>(p_.loop, media(p_)); };
    own_ = std::make_unique<OwnMedia>(p_.loop, std::move(h));
  }
  own_->ask(a, answer);
  return true;
}

void AppPlays::call(const Json &c) {
  if (!pause_) {
    if (!js::truthy(c)) return;
    auto m = media(p_);
    m.change = [] {};
    here_ = std::make_unique<PcMedia>(p_.loop, std::move(m));
    PcMedia *const pm = here_.get();
    pause_ = std::make_unique<CallPause>(p_.loop, CallPause::Hooks{[pm](std::function<void()> done) { pm->poll(std::move(done)); }, [pm] { return pm->state()["playing"].is(true); }, [pm](const S &a) { pm->act(a); },
      [this] { return p_.settings()["hub"]["callPause"].is(true) && !h_.quiet(); }});
  }
  pause_->call(c);
}

// ---- sleep and waking ----

Wake::Hooks AppWake::wakes() {
  Wake::Hooks h;
  h.peers = [this] { return p_.settings()["wake"]["peers"]; };
  h.save = [this](const Json &l) { p_.keep("wake", Json{{"peers", l}}); };
  h.change = p_.push, h.macs = Wake::ownMacs, h.address = h_.address, h.log = p_.log;
  h.broadcasts = [] {
    std::vector<S> l;
    for (const Iface &i : Ifaces::list()) l.push_back(i.broadcast);
    return l;
  };
  h.cast = [this](const std::vector<S> &packets, const std::vector<S> &hosts) {
    const auto s = net_.udp();
    if (!s) return p_.log("[wake] no socket");
    for (const S &b : packets) for (const S &host : hosts) for (const int port : {9, 7}) s->send(host, port, b);
    p_.loop.after(2000, [s] {});
  };
#ifdef _WIN32
  const S scripts = fs::weakly_canonical(p_.app / "scripts").u8string();
  const auto run = std::make_shared<ps::Run>(ps::real(p_.loop));
  h.look = [run, scripts](std::function<void(const S &, const Json &)> done) {
    (*run)(ps::script(scripts, "wake-check", {}), 30000, [done = std::move(done)](const S &why, const S &out) {
      Json l = Json::List{}, m;
      const S t = js::trim(out);
      if (why.empty() && !t.empty() && !Json::parse(t, m)) return done("Unexpected answer from PowerShell", l);
      if (m.kind() == Json::Array) l = m;
      else if (m) l.push(m);
      done(why, l);
    });
  };
  h.turn = [run, scripts](bool on, std::function<void(const S &)> done) {
    if (const S no = ps::refuse({std::getenv("PORTABLE_EXECUTABLE_DIR") != nullptr, ps::admin()}, "wake-set"); !no.empty()) return done(no);
    (*run)(ps::elevated(scripts, "wake-set", {{"On", on}}), 120000, [done = std::move(done)](const S &why, const S &) { done(why); });
  };
  h.declined = "Windows didn’t allow it";
#elif defined __linux__
  h.look = [](std::function<void(const S &, const Json &)> done) { done("", Wake::adapters()); };
  h.turn = [run = std::make_shared<Firewall::Run>(runner(p_.loop))](bool on, std::function<void(const S &)> done) {
    const S script = Wake::script(Wake::adapters(), on);
    if (script.empty()) return done("No wired network adapter is connected");
    (*run)({"pkexec", "sh", "-c", script}, 120000, [done = std::move(done)](const Firewall::Ran &r) { done(!r.code ? "" : r.code == 126 || r.code == 127 ? "cancelled" : r.err.empty() ? "pkexec failed" : js::trim(r.err)); });
  };
  h.declined = "The administrator prompt was declined";
#else // "Wake for network access" (wake.js checkWomp, setWomp); macOS asks for an administrator's password
  const auto run = std::make_shared<Firewall::Run>(runner(p_.loop));
  h.look = [run](std::function<void(const S &, const Json &)> done) {
    (*run)({"/usr/bin/pmset", "-g"}, 10000, [done = std::move(done)](const Firewall::Ran &r) {
      std::smatch m;
      Json l = Json::List{};
      if (!r.code && std::regex_search(r.out, m, std::regex("\\bwomp\\s+(\\d)"))) l.push(Json{{"name", "womp"}, {"armed", m[1] == "1"}});
      done("", l);
    });
  };
  h.turn = [run](bool on, std::function<void(const S &)> done) {
    (*run)({"/usr/bin/osascript", "-e", S("do shell script \"/usr/bin/pmset -a womp ") + (on ? "1" : "0") + "\" with administrator privileges"}, 120000, [done = std::move(done)](const Firewall::Ran &) { done(""); });
  };
#endif
  return h;
}

AppWake::AppWake(const AppPart &p, Hooks h) : p_(p), h_(std::move(h)), net_(p_.loop), wake_(p_.loop, wakes()),
  sleep_(p_.loop, SleepWake::Hooks{h_.sleep, h_.back, h_.seen, [this](const S &a) { h_.invite(a, false); }, p_.log, h_.several}),
  auto_(p_.loop, AutoPhone::Hooks{[this] { return p_.settings()["net"]["autoPhone"].is(true); }, h_.nearby, h_.idle, [this](const S &a) { h_.invite(a, true); }, p_.log}),
  // General › Keep the display awake while a computer is connected, or always.
  keep_(p_.loop, [this] {
    const Json &a = p_.settings()["app"];
    return !a["keepAwake"].is(false) && (a["keepAwakeAlways"].is(true) || h_.connected());
  }, [this](bool on) { p_.window.send("awake", on ? Json{{"id", kAwake}, {"type", "prevent-display-sleep"}} : Json{{"id", kAwake}, {"off", true}}); }) {
  wake_.check();
}

void AppWake::welcome(const AppPeer &c) {
  h_.several ? void(p_.to(c.deviceId, wake_.info())) : p_.tell(wake_.info());
}
bool AppWake::call(const S &name, const Json &a) {
  if (name == "wakePeer") { if (a.kind() == Json::String) wake_.wake(a.s()); }
  else if (name == "setWake") wake_.set(a.is(true));
  else if (name == "checkWake") wake_.check();
  else return false;
  return true;
}
void AppWake::power(const S &what) {
  if (what == "suspend" && kSleeps) sleep_.suspend();
  if (what != "resume") return;
  if (kSleeps) sleep_.resume();
  auto_.awake();
}

} // namespace td
