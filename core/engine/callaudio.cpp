// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "callaudio.h"
#include "child.h"
#include "jstext.h"
#include <filesystem>

namespace td {

namespace {
constexpr int kRetry[] = {5000, 15000, 30000, 60000, 120000};
constexpr int kTimes = int(std::size(kRetry));
const char *const kGateway = "0000111f-0000-1000-8000-00805f9b34fb"; // Hands-Free Audio Gateway: what a phone offers
const char *const kStreams[] = {"sink-input ", "source-output ", "sink ", "source "};
const char *const kNoHandsFree = "this computer’s sound server doesn’t take calls over Bluetooth (PipeWire with its hfp_hf role)";
const char *const kSystemOnly = "Windows keeps calls over Bluetooth for Phone Link on this PC. Calls still ring, answer and dial here; their sound stays on the phone";

std::string plain(std::string s) { // the letters a-z only
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
std::string upper(std::string s) {
  for (char &c : s) if (c >= 'a' && c <= 'z') c = char(c - 32);
  return s;
}
bool has(const std::string &low, std::initializer_list<const char *> l) {
  return std::any_of(l.begin(), l.end(), [&](const char *w) { return low.find(w) != std::string::npos; });
}
std::string first(const std::string &s) { return s.substr(0, s.find('\n')); }
std::string folded(const std::string &s) { return js::lower(js::trim(s)); }
const Json &val(const Json &v) { return v.kind() == Json::Object && v.has("data") ? v["data"] : v; } // busctl --json: {type, data}
std::string either(const Json &a, const Json &b, const std::string &c = "") { return js::truthy(a) ? js::str(a) : js::truthy(b) ? js::str(b) : c; }

std::string brief(const std::string &s) {
  std::string l = first(s);
  if (plain(l).rfind("call failed:", 0) == 0) l = l.substr(12), l = l.substr(l.size() - js::trim(l + "x").size() + 1);
  return js::cut(l, 120);
}
std::string bare(std::string s) { // without " (Bluetooth)" or " (0d8c:0014)" at its end
  const size_t at = s.rfind(" (");
  if (at != std::string::npos && s.back() == ')') {
    const std::string in = plain(s.substr(at + 2, s.size() - at - 3));
    const auto hex = [&](size_t k) { return in.find_first_not_of("0123456789abcdef", k) >= k + 4; };
    if (in == "bluetooth" || (in.size() == 9 && in[4] == ':' && hex(0) && hex(5))) s.resize(at);
  }
  return js::trim(s);
}
// The windows and helpers say whole lines; a program's come in pieces.
void lines(std::string &rest, const std::string &piece, const std::function<bool(const std::string &)> &each) { // each: false, no more
  rest += piece;
  for (size_t e; (e = rest.find('\n')) != std::string::npos;) {
    std::string l = rest.substr(0, e);
    rest.erase(0, e + 1);
    if (!l.empty() && l.back() == '\r') l.pop_back();
    if (!each(l)) return;
  }
}
} // namespace

// ---- what all three share ----

CallAudio::~CallAudio() { clock_.cancel(timer_); }

const Json *CallAudio::device() const {
  for (const Json &d : devices_.list()) if (d["id"].is(id_)) return &d;
  return nullptr;
}

bool CallAudio::pick() {
  if (!power_) return error_.clear(), set("unavailable"), false;
  const std::string saved = h_.device(), name = folded(phone_);
  const auto &l = devices_.list();
  auto d = std::find_if(l.begin(), l.end(), [&](const Json &x) { return x["id"].is(saved); });
  if (d == l.end() && !name.empty()) d = std::find_if(l.begin(), l.end(), [&](const Json &x) { return folded(x["name"].s()) == name; });
  // Not found: the user picks it, never just the first one, which was another phone paired before.
  if (d == l.end()) return id_.clear(), set(l.empty() ? "needs-pair" : "choose"), false;
  id_ = (*d)["id"].s();
  if (id_ != saved) h_.save(id_);
  return true;
}

void CallAudio::address(const std::string &a) {
  if (a.empty() || a == address_) return;
  address_ = a;
  h_.address(a);
}

void CallAudio::again(std::function<void()> then) {
  if (stopped_) return;
  const int n = tries_++;
  set("failed");
  clock_.cancel(timer_), timer_ = 0;
  if (n < kTimes) timer_ = clock_.after(kRetry[n], [this, gen = gen_, then = std::move(then)] {
    timer_ = 0;
    if (!stopped_ && gen == gen_) then();
  });
}

std::string CallAudio::named(const char *other) const {
  const Json *d = device();
  return d && js::truthy((*d)["name"]) ? js::str((*d)["name"]) : phone_.empty() ? other : phone_;
}
std::string CallAudio::soon() const { return tries_ > kTimes ? "Click Connect to try again" : "Trying again soon"; }
void CallAudio::set(const char *state) { state_ = state, h_.change(); }

// ---- Linux ----

namespace {
struct Follow final : CallAudioLinux::Job {
  std::unique_ptr<Program> p;
  std::string rest;
};
} // namespace

CallAudioLinux::Hooks CallAudioLinux::programs(Loop &loop) {
  Hooks h;
  struct All {
    std::map<int, std::unique_ptr<Program>> l;
    int next = 0;
  };
  const auto all = std::make_shared<All>();
  h.run = [&loop, all](const std::vector<std::string> &command, int ms, Then then) {
    Program::Options o;
    o.ms = ms, o.most = 4 * 1024 * 1024;
    const int n = ++all->next;
    all->l[n] = std::make_unique<Program>(loop, command, std::move(o), [w = std::weak_ptr<All>(all), n, then = std::move(then), &loop, at = loop.now(), ms, name = command[0]](const Program::Result &r) {
      Result x;
      x.ok = r.code == 0, x.missing = r.code < 0 && r.err == "spawn " + name + " ENOENT", x.late = r.code < 0 && !x.missing && loop.now() - at >= ms;
      x.out = r.out, x.why = r.err;
      if (!x.ok && r.err.rfind("Command failed: ", 0) != 0 && !x.missing) x.err = js::trim(r.err);
      if (x.ok) x.err = js::trim(r.err);
      if (const auto a = w.lock()) a->l.erase(n);
      then(x);
    });
  };
  h.watch = [&loop](const std::vector<std::string> &command, std::function<void(const std::string &)> line, std::function<void(bool)> gone) {
    auto j = std::make_unique<Follow>();
    Program::Options o;
    o.out = [f = j.get(), line = std::move(line)](const std::string &piece) { // whole lines first: the job may be deleted by one
      std::vector<std::string> l;
      lines(f->rest, piece, [&](const std::string &x) { return l.push_back(x), true; });
      if (f->rest.size() > 65536) f->rest.clear();
      const auto say = line;
      for (const auto &x : l) say(x);
    };
    j->p = std::make_unique<Program>(loop, command, std::move(o), [gone = std::move(gone), name = command[0]](const Program::Result &r) { gone(r.code < 0 && r.err == "spawn " + name + " ENOENT"); });
    return std::unique_ptr<Job>(std::move(j));
  };
  h.adapter = [] {
    std::error_code e;
    const std::filesystem::directory_iterator d("/sys/class/bluetooth", e);
    return !e && d != std::filesystem::directory_iterator();
  };
  return h;
}

CallAudioLinux::~CallAudioLinux() { clock_.cancel(routeTimer_), clock_.cancel(poll_); }

// Never starts BlueZ: with no adapter, starting it only times out (25 s).
void CallAudioLinux::busctl(std::vector<std::string> args, Then then, int ms) {
  args.insert(args.begin(), {"busctl", "--system", "--auto-start=no"});
  s_.run(args, ms, safe(std::move(then)));
}
void CallAudioLinux::profile(const std::string &path, const char *what, Then then, int ms) {
  std::vector<std::string> a{"call", "org.bluez", path, "org.bluez.Device1", what, "s", kGateway};
  if (ms != 10000) a.insert(a.begin(), "--timeout=40");
  busctl(std::move(a), std::move(then), ms);
}

void CallAudioLinux::start(const std::string &phone) {
  stopped_ = false;
  if (!phone.empty()) phone_ = phone;
  tries_ = 0;
  clock_.cancel(timer_), timer_ = 0;
  info(++gen_);
}

void CallAudioLinux::phone(const std::string &name) {
  const bool renamed = !name.empty() && name != phone_; // its Bluetooth name came: picked again by it
  if (!name.empty()) phone_ = name;
  if (!stopped_ && (open() || (renamed && state_ != "ready"))) info(gen_);
}

// Forgotten over classic Bluetooth and LE both, so neither keeps keys the phone dropped: the device picked for it, and every other paired
// one with its name.
void CallAudioLinux::unpair() {
  const Json *d = CallAudio::device();
  const std::string was = d ? (*d)["id"].s() : "", name = folded(d && !(*d)["name"].s().empty() ? (*d)["name"].s() : phone_);
  if (!d && name.empty()) return;
  const int gen = ++gen_;
  clock_.cancel(timer_), timer_ = 0;
  unfollow();
  h_.save("");
  id_.clear();
  here_ = parked_ = false, forgetting_ = true;
  set("needs-pair");
  busctl({"--json=short", "call", "org.bluez", "/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects"}, [this, had = d != nullptr, was, name, gen](const Result &r) {
    Json all;
    Json::parse(r.out, all);
    auto gone = std::make_shared<std::vector<std::pair<std::string, std::string>>>(); // adapter, path
    for (const auto &[path, o] : all["data"].at(0).map()) {
      const Json &x = o["org.bluez.Device1"];
      if (!js::truthy(x) || !js::truthy(val(x["Paired"]))) continue;
      if ((had && upper(js::orNone(val(x["Address"]))) == was) || (!name.empty() && folded(either(val(x["Alias"]), val(x["Name"]))) == name)) gone->push_back({js::str(val(x["Adapter"])), path});
    }
    // One after the other.
    auto next = std::make_shared<std::function<void(size_t)>>();
    *next = [this, gone, gen, w = std::weak_ptr<std::function<void(size_t)>>(next)](size_t k) {
      if (k < gone->size()) return busctl({"call", "org.bluez", (*gone)[k].first, "org.bluez.Adapter1", "RemoveDevice", "o", (*gone)[k].second}, [f = w.lock(), k](const Result &) { (*f)(k + 1); });
      forgetting_ = false;
      if (gen == gen_ && !stopped_) info(gen);
    };
    (*next)(0);
  });
}

void CallAudioLinux::check() {
  if (!stopped_ && !forgetting_ && (open() || (state_ == "unavailable" && !power_))) info(gen_);
}

// Here: the hands-free connected again. Phone: let go of it, as when a headset goes away; the call stays there. Its end brings it back.
void CallAudioLinux::transfer(bool here) {
  const Json *d = CallAudio::device();
  if (!d || stopped_) return;
  const std::string path = (*d)["path"].s();
  if (here) return parked_ = false, connect(path, gen_);
  parked_ = true, here_ = false;
  profile(path, "DisconnectProfile", [](const Result &) {});
  h_.change();
}

// Over Bluetooth the call hears this computer's microphone: muted here, put back as it was.
void CallAudioLinux::mute(bool on) {
  if (!on) {
    if (!micWas_) return;
    return microphone(*std::exchange(micWas_, std::nullopt));
  }
  if (micWas_) return microphone(true);
  const std::string want = js::orNone(s_.picks()["mic"]);
  const auto then = [this](const std::string &name) {
    micIs_ = name.empty() ? "@DEFAULT_SOURCE@" : name;
    s_.run({"pactl", "get-source-mute", micIs_}, 10000, safe([this](const Result &r) {
      const std::string l = plain(r.out);
      micWas_ = r.ok && has(l, {"yes", "true", "1"});
      microphone(true);
    }));
  };
  if (want.empty()) return then("");
  list("sources", [want, then](const Json &l) { then(device(l, want)); });
}
void CallAudioLinux::microphone(bool on) {
  s_.run({"pactl", "set-source-mute", micIs_, on ? "1" : "0"}, 10000, safe([this, on](const Result &r) {
    if (r.missing) s_.run({"wpctl", "set-mute", "@DEFAULT_AUDIO_SOURCE@", on ? "1" : "0"}, 10000, [](const Result &) {});
  }));
}

void CallAudioLinux::idle() {
  mute(false);
  if (parked_) transfer(true);
}

void CallAudioLinux::stop() {
  stopped_ = true, gen_++;
  clock_.cancel(timer_), timer_ = 0;
  unfollow();
  mute(false);
  const Json *d = CallAudio::device();
  if (d && (state_ == "ready" || state_ == "connecting")) profile((*d)["path"].s(), "DisconnectProfile", [](const Result &) {});
  here_ = parked_ = false;
  set("off");
}

// This computer's adapter and the phones paired with it, from BlueZ.
void CallAudioLinux::info(int gen) {
  busctl({"--json=short", "call", "org.bluez", "/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects"}, [this, gen](const Result &r) {
    if (gen != gen_ || stopped_) return;
    if (!r.ok) {
      const std::string l = plain(r.err);
      error_ = r.missing ? "busctl (systemd) is missing" : !s_.adapter() ? "no Bluetooth adapter"
             : has(l, {"serviceunknown", "not provided", "activat"}) ? "Bluetooth (BlueZ) isn’t running"
             : r.late ? "Bluetooth (BlueZ) didn’t answer" : brief(r.err.empty() ? r.why : r.err);
      return set("unavailable");
    }
    Json all;
    Json::parse(r.out, all);
    const auto &objects = all["data"].at(0).map();
    const std::pair<std::string, Json> *on = nullptr, *any = nullptr;
    for (const auto &o : objects) {
      const Json &a = o.second["org.bluez.Adapter1"];
      if (!js::truthy(a)) continue;
      if (!any) any = &o;
      if (!on && js::truthy(val(a["Powered"]))) on = &o;
    }
    if (!on) on = any;
    if (!on) return error_ = "no Bluetooth adapter", set("unavailable");
    const Json &a = on->second["org.bluez.Adapter1"];
    power_ = js::truthy(val(a["Powered"]));
    address(upper(js::orNone(val(a["Address"]))));
    devices_ = Json::List{};
    for (const auto &[path, o] : objects) {
      const Json &d = o["org.bluez.Device1"];
      if (devices_.list().size() == 20) break;
      if (!js::truthy(d) || !js::truthy(val(d["Paired"])) || !val(d["Adapter"]).is(on->first)) continue;
      const auto &u = val(d["UUIDs"]).list();
      const bool talks = std::any_of(u.begin(), u.end(), [](const Json &x) { return plain(js::str(x)) == kGateway; });
      const double kind = js::number(val(d["Class"]));
      if (!talks && !(kind >= 0 && kind < 4294967296.0 && ((uint32_t(kind) >> 8) & 0x1f) == 2)) continue; // a phone
      const std::string id = upper(js::orNone(val(d["Address"])));
      devices_.push(Json{{"id", id}, {"name", either(val(d["Alias"]), val(d["Name"]), id)}, {"path", path}});
    }
    if (pick() && !parked_) connect((*CallAudio::device())["path"].s(), gen);
  });
}

void CallAudioLinux::connect(const std::string &path, int gen) {
  set("connecting");
  profile(path, "ConnectProfile", [this, path, gen](const Result &r) {
    if (gen != gen_ || stopped_ || parked_) return;
    const std::string l = plain(r.err);
    if (!r.ok && !has(l, {"alreadyconnected", "already connected"})) {
      if (r.missing) return error_ = "busctl (systemd) is missing", set("unavailable");
      // No hands-free on this side to connect: BlueZ knows no profile for the phone's gateway.
      if (has(l, {"invalidarguments", "invalid arguments", "notsupported", "profileunavailable"})) return error_ = kNoHandsFree, set("unavailable");
      error_ = brief(r.err.empty() ? r.why : r.err);
      return retry();
    }
    tries_ = 0, error_.clear(), here_ = true;
    follow(path, gen);
    set("ready");
  }, 45000);
}

// While connected: told when the phone goes (out of range, Bluetooth off), and then again.
void CallAudioLinux::follow(const std::string &path, int gen) {
  unfollow();
  follow_ = s_.watch({"gdbus", "monitor", "--system", "--dest", "org.bluez", "--object-path", path}, safe([this, path, gen](const std::string &l) {
    if (l.find("Connected") != std::string::npos) look(path, gen);
  }), safe([this, path, gen](bool missing) {
    if (!missing || !follow_) return;
    follow_.reset();
    const auto tick = std::make_shared<std::function<void()>>();
    *tick = [this, path, gen, w = std::weak_ptr<std::function<void()>>(tick)] {
      poll_ = clock_.after(20000, [f = w.lock()] { (*f)(); });
      look(path, gen);
    };
    poll_ = clock_.after(20000, [tick] { (*tick)(); });
  }));
}
void CallAudioLinux::look(const std::string &path, int gen) {
  busctl({"--json=short", "get-property", "org.bluez", path, "org.bluez.Device1", "Connected"}, [this, gen](const Result &r) {
    if (gen != gen_ || stopped_ || parked_ || state_ != "ready") return;
    Json m;
    const bool on = Json::parse(r.out, m) && m.kind() != Json::Null ? js::truthy(m["data"]) : r.ok;
    if (!on) here_ = false, unfollow(), retry();
  });
}
void CallAudioLinux::unfollow() {
  follow_.reset();
  clock_.cancel(poll_), poll_ = 0;
}
void CallAudioLinux::retry() {
  again([this] { info(gen_); });
}

void CallAudioLinux::set(const char *state) {
  state_ = state;
  routes();
  h_.change();
}

// The picked microphone and speaker: the call's streams there now, and each that comes.
void CallAudioLinux::routes() {
  const Json p = s_.picks();
  const bool ready = !stopped_ && state_ == "ready", on = ready && (js::truthy(p["mic"]) || js::truthy(p["out"]));
  if (!on) routes_.reset();
  clock_.cancel(routeTimer_), routeTimer_ = 0;
  if (!ready) return;
  if (on || moved_) route();
  if (!on || routes_) return;
  routes_ = s_.watch({"env", "LC_ALL=C", "pactl", "subscribe"}, safe([this](const std::string &l) {
    const size_t at = l.find("'new' on ");
    if (!routes_ || at == std::string::npos) return;
    const std::string what = l.substr(at + 9);
    if (std::none_of(std::begin(kStreams), std::end(kStreams), [&](const char *w) { return what.rfind(w, 0) == 0; })) return;
    clock_.cancel(routeTimer_);
    routeTimer_ = clock_.after(150, [this] { routeTimer_ = 0, route(); });
  }), safe([this](bool) { routes_.reset(); }));
}

void CallAudioLinux::list(const char *what, std::function<void(const Json &)> then) {
  s_.run({"pactl", "-f", "json", "list", what}, 10000, safe([then = std::move(then)](const Result &r) {
    Json l;
    then(Json::parse(r.out, l) && l.kind() == Json::Array ? l : Json(Json::List{}));
  }));
}

void CallAudioLinux::route() {
  const Json p = s_.picks();
  move(js::orNone(p["out"]), "sinks", "sink-inputs", "move-sink-input", "@DEFAULT_SINK@", [this, p](bool a) {
    move(js::orNone(p["mic"]), "sources", "source-outputs", "move-source-output", "@DEFAULT_SOURCE@", [this, p, a](bool b) {
      moved_ = a || b || (moved_ && (js::truthy(p["mic"]) || js::truthy(p["out"])));
    });
  });
}
void CallAudioLinux::move(const std::string &want, const char *devices, const char *what, const char *how, const char *other, std::function<void(bool)> then) {
  if (want.empty() && !moved_) return then(false);
  list(what, [this, want, devices, how, other, then](const Json &l) {
    const auto ids = std::make_shared<std::vector<int64_t>>(streams(l, id_));
    if (ids->empty()) return then(false);
    const auto to = [this, ids, how, other, then](const std::string &name) {
      auto next = std::make_shared<std::function<void(size_t)>>();
      *next = [this, ids, how, name, other, then, w = std::weak_ptr<std::function<void(size_t)>>(next)](size_t k) {
        if (k == ids->size()) return then(!name.empty());
        s_.run({"pactl", how, std::to_string((*ids)[k]), name.empty() ? other : name}, 10000, safe([f = w.lock(), k](const Result &) { (*f)(k + 1); })); // unplugged: the default one
      };
      (*next)(0);
    };
    if (want.empty()) return to("");
    list(devices, [want, to](const Json &d) { to(device(d, want)); });
  });
}

std::vector<int64_t> CallAudioLinux::streams(const Json &list, const std::string &address) {
  std::vector<int64_t> o;
  const std::string a = plain(address);
  if (a.empty()) return o;
  std::string b = a;
  std::replace(b.begin(), b.end(), ':', '_');
  for (const Json &x : list.list()) {
    const std::string p = plain(x["properties"].text());
    const Json &i = x["index"];
    if ((p.find(a) != std::string::npos || p.find(b) != std::string::npos) && p.find("a2dp") == std::string::npos && i.kind() == Json::Number && std::abs(i.num()) < 9e15 && i.num() == std::floor(i.num())) o.push_back(int64_t(i.num()));
  }
  return o;
}
std::string CallAudioLinux::device(const Json &list, const std::string &want) {
  if (want.empty()) return "";
  for (const Json &x : list.list()) if (js::truthy(x) && bare(js::orNone(x["description"])) == bare(want)) return js::str(x["name"]);
  return "";
}

Json CallAudioLinux::view() const {
  const std::string name = named();
  Json devices = Json::List{};
  for (const Json &d : devices_.list()) devices.push(Json{{"id", d["id"]}, {"name", d["name"]}});
  const std::string message = state_ == "starting" ? "Starting…"
    : state_ == "unavailable" ? (error_.empty() ? "Bluetooth is off on this computer" : "Not available: " + error_)
    : state_ == "needs-pair" ? "Not paired with " + phoneOr() + " over classic Bluetooth: pair them in Bluetooth settings, as below"
    : state_ == "choose" ? "Which one is " + phoneOr() + "? Pick it, or pair it below if it isn’t there"
    : state_ == "connecting" ? "Connecting to " + name + "…"
    : state_ == "ready" ? (parked_ ? "This call plays on " + name : "Connected to " + name + " over Bluetooth: calls play on this computer")
    : state_ == "failed" ? "Couldn’t reach " + name + " over Bluetooth" + (error_.empty() ? "" : " (" + error_ + ")") + ". " + soon() : "Off";
  return Json{{"state", state_}, {"message", message}, {"device", id_}, {"canUnpair", true}, {"devices", devices}, {"here", here_}, {"address", address_},
              {"pairHow", "In Settings › Bluetooth, pick " + phoneOr() + " from the devices found and confirm"}};
}

// ---- Windows and the Mac: our own helper ----

CallLines callProgram(Loop &loop, const std::string &program) {
  struct Line final : CallLine {
    std::unique_ptr<Child> c;
    void say(const Json &m) override { c->say(m); }
  };
  return [&loop, program](std::function<void(const Json &)> said, std::function<void()> gone) {
    auto l = std::make_unique<Line>();
    l->c = std::make_unique<Child>(loop, std::vector<std::string>{program}, std::move(said), std::move(gone));
    return std::unique_ptr<CallLine>(std::move(l));
  };
}

const char *const CallAudioWindows::kLimit = "Through this PC’s wired or built-in speakers and microphone only. Windows keeps calls on the phone while a Bluetooth headset is connected to this PC, so no app can bring them to the headset";

std::function<void(bool, std::function<void(const Json &)>)> CallAudioWindows::registers(Loop &loop, const std::string &scripts, const std::string &msix, const std::string &root) {
  return [f = packages(loop, scripts, "TwinDesk.Calls", "1.0.1.0", msix, root)](bool force, std::function<void(const Json &)> done) { f(force, false, std::move(done)); }; // the version as in windows-helper/calls/AppxManifest.xml
}
CallAudioWindows::Packages CallAudioWindows::packages(Loop &loop, const std::string &scripts, const std::string &name, const std::string &version, const std::string &msix, const std::string &root) {
  const auto going = std::make_shared<std::unique_ptr<Program>>(); // one at a time: a newer one ends the last
  return [&loop, scripts, name, version, msix, root, going](bool force, bool remove, std::function<void(const Json &)> done) {
    const char *const windows = std::getenv("SystemRoot");
    std::vector<std::string> c{std::string(windows ? windows : "C:\\Windows") + "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
      "-File", scripts + "\\calls-register.ps1", "-Name", name, "-Version", version, "-Msix", msix, "-Root", root};
    if (force) c.push_back("-Force");
    if (remove) c.push_back("-Remove");
#ifdef _WIN32
    _putenv_s("PSModulePath", ""); // from a PowerShell 7 terminal, Windows' own would load the wrong modules
#endif
    Program::Options o;
    o.ms = 90000, o.most = 4 * 1024 * 1024;
    *going = std::make_unique<Program>(loop, c, std::move(o), [done = std::move(done)](const Program::Result &r) {
      Json m;
      if (r.code == 0) {
        const std::string all = js::trim(r.out);
        const size_t last = all.rfind('\n');
        if (!Json::parse(last == all.npos ? all : all.substr(last + 1), m) || m.kind() != Json::Object) m = Json{{"ok", false}};
        return done(m);
      }
      const bool silent = r.err.rfind("Command failed: ", 0) == 0;
      done(Json{{"error", !silent ? first(js::trim(r.err)) : r.code < 0 ? "Timed out" : "PowerShell exited with " + std::to_string(r.code)}});
    });
  };
}

CallAudioWindows::CallAudioWindows(Clock &c, PhoneHub::AudioHooks h, Hooks sys, std::string &no) : CallAudio(c, std::move(h)), s_(std::move(sys)), no_(no) {
  if (!no_.empty()) state_ = "unavailable", error_ = no_;
}

void CallAudioWindows::start(const std::string &phone) {
  stopped_ = false;
  if (!phone.empty()) phone_ = phone;
  if (!no_.empty()) return error_ = no_, set("unavailable");
  tries_ = 0;
  clock_.cancel(timer_), timer_ = 0;
  if (line_) return say(Json{{"cmd", "info"}});
  launch(++gen_, false);
}

void CallAudioWindows::phone(const std::string &name) {
  const bool renamed = !name.empty() && name != phone_;
  if (!name.empty()) phone_ = name;
  if (open() || (renamed && state_ != "ready")) say(Json{{"cmd", "info"}});
}

void CallAudioWindows::unpair() {
  const std::string name = named("");
  if (name.empty() || !line_) return;
  h_.save("");
  id_.clear();
  say(Json{{"cmd", "unpair"}, {"name", name}});
  set("needs-pair");
}

void CallAudioWindows::check() {
  if (open() || (state_ == "unavailable" && !power_)) say(Json{{"cmd", "info"}});
}

void CallAudioWindows::idle() { transfer(true), mute(false); }

void CallAudioWindows::stop() {
  stopped_ = true, gen_++;
  clock_.cancel(timer_), timer_ = 0;
  line_.reset();
  set("off");
}

void CallAudioWindows::launch(int gen, bool force) {
  if (!s_.there()) return error_ = "macshare-calls is missing (npm run build:helper)", set("unavailable");
  set("starting");
  s_.package(force, safe([this, gen](const Json &r) {
    if (gen != gen_ || stopped_) return;
    if (!js::truthy(r["ok"])) {
      const std::string e = js::orNone(r["error"]), l = plain(e);
      s_.log("package: " + (e.empty() ? "failed" : e));
      error_ = has(l, {"0x800b0109", "0x800b010a", "trust", "certificate"}) ? "Windows doesn’t trust TwinDesk’s calls package. Reinstall TwinDesk, or (a dev build) as administrator: certutil -addstore TrustedPeople \"" + s_.certificate + "\""
             : has(l, {"0x80073cff", "sideload", "developer"}) ? "Windows won’t add TwinDesk’s calls package: allow apps from any source in Settings › System › For developers"
             : "TwinDesk’s calls package: " + js::cut(e, 140);
      return set("unavailable");
    }
    line_ = s_.line(safe([this](const Json &m) { said(m); }), safe([this] {
      line_.reset();
      if (!stopped_) error_ = "stopped", retry();
    }));
    say(Json{{"cmd", "info"}});
  }));
}

void CallAudioWindows::said(const Json &m) {
  if (m["ev"].is("info")) return info(m);
  if (m["ev"].is("routing")) return local_ = !(m["local"].kind() == Json::Bool && !m["local"]), h_.change();
  if (m["ev"].is("state")) return state(m);
  if (!m["ev"].is("call")) return;
  status_ = js::orNone(m["status"]); // incoming, dialing, talking, held, ended, lost
  who_ = Json{{"name", js::cut(js::orNone(m["name"]), 100)}, {"number", js::cut(js::orNone(m["number"]), 40)}, {"out", js::truthy(m["out"])}};
  const bool here = js::truthy(m["here"]) && status_ != "ended" && status_ != "lost";
  if (here != here_) s_.log("call " + js::str(m["status"]) + ": sound " + (here ? "here" : "on the phone"));
  here_ = here;
  h_.change();
}

void CallAudioWindows::info(const Json &m) {
  const auto no = [&](const char *k) { return m[k].kind() == Json::Bool && !m[k]; };
  // Started without the package's identity (registered for TwinDesk somewhere else, say a dev copy): registered again here, once.
  if (no("identity")) {
    line_.reset();
    if (forced_) return error_ = "Windows didn’t give macshare-calls TwinDesk’s package identity", set("unavailable");
    forced_ = true;
    return launch(gen_, true);
  }
  // Windows 10 has no way for an app to move a call's sound here (PhoneCall came with Windows 11): said, not tried.
  if (no("calls")) return line_.reset(), error_ = "Calls on this PC need Windows 11", set("unavailable");
  power_ = !no("power");
  devices_ = Json::List{};
  for (const Json &d : m["devices"].list())
    if (d["id"].kind() == Json::String && d["id"] && devices_.list().size() < 20) devices_.push(Json{{"id", d["id"]}, {"name", either(d["name"], Json("Phone"))}});
  if (m["address"].kind() == Json::String) address(m["address"].s());
  if (!pick()) return;
  Json c{{"cmd", "connect"}, {"id", id_}};
  if (s_.guard) {
    c.set("guard", true);
    const Json p = s_.picks();
    for (const auto &[k, v] : p.map()) c.set(k, v);
  }
  say(c);
}

void CallAudioWindows::denied(const char *how, std::string text) {
  denied_ = true, denial_ = how, error_ = std::move(text), tries_ = kTimes + 1;
  set("failed");
}

void CallAudioWindows::state(const Json &m) {
  const auto note = [&](const char *k, const char *before) { return js::truthy(m[k]) ? std::string(" (") + before + js::str(m[k]) + ")" : ""; };
  s_.log("hands-free " + js::str(m["state"]) + note("why", "") + note("access", "access ") + note("error", ""));
  denied_ = false, denial_.clear();
  const Json &st = m["state"], &access = m["access"];
  if (!st.is("connected")) here_ = false, status_.clear();
  if (st.is("connected")) return tries_ = 0, error_.clear(), set("ready");
  if (st.is("connecting")) return set("connecting");
  if (st.is("released")) return set("off");
  if (st.is("waiting")) return why_ = js::orNone(m["why"]), tries_ = 0, error_.clear(), set("waiting");
  if (access.is("DeniedByUser")) return denied("privacy", "Windows’ privacy settings keep calls from TwinDesk: allow it in Settings › Privacy & security › Phone calls, then Connect");
  // Windows gave this phone's line to another app (one registered for it before, Phone Link say): it's TwinDesk's once the phone is paired again.
  if (m["error"].is("unregistered")) return denied("unregistered", "Windows keeps " + phoneOr() + "’s calls for another app: Forget it below and pair it again");
  // DeniedBySystem: Windows keeps the phone line for its own (Phone Link). Asked again only once the app restarts.
  if (js::truthy(access) && !access.is("Allowed")) return no_ = error_ = kSystemOnly, line_.reset(), set("unavailable");
  error_ = js::cut(js::orNone(m["error"]), 120);
  retry();
}

void CallAudioWindows::retry() {
  again([this] { line_ ? say(Json{{"cmd", "info"}}) : launch(gen_, false); });
}

Json CallAudioWindows::view() const {
  const std::string name = named();
  const std::string message = state_ == "starting" ? "Starting…"
    : state_ == "unavailable" ? (error_.empty() ? "Bluetooth is off on this PC" : error_)
    : state_ == "needs-pair" ? "Not paired with " + phoneOr() + " over classic Bluetooth: pair them in Bluetooth settings, as below"
    : state_ == "choose" ? "Which one is " + phoneOr() + "? Pick it, or pair it below if it isn’t there"
    : state_ == "connecting" ? "Connecting to " + name + "…"
    : state_ == "ready" ? (local_ ? "Connected to " + name + " over Bluetooth: calls play on this PC"
        : "Connected to " + name + ", but calls stay on the phone while a Bluetooth headset is connected to this PC: Windows plays calls only through wired or built-in speakers and a microphone, with no Bluetooth headset connected")
    : state_ == "failed" ? (denied_ ? error_ : "Couldn’t reach " + name + " over Bluetooth" + (error_.empty() || error_ == "stopped" ? "" : " (" + error_ + ")") + ". " + soon())
    : state_ == "waiting" ? "Needs a microphone and speakers here that aren’t Bluetooth" : "Off";
  return Json{{"state", state_}, {"message", message}, {"device", id_},
              {"ui", Json{{"targetName", named("")}, {"phoneName", phone_}, {"local", local_}, {"denied", denied_}, {"denial", denial_}, {"error", error_},
                          {"why", state_ == "waiting" ? why_ : ""}, {"retrying", tries_ <= kTimes}}},
              {"devices", devices_}, {"here", here_}, {"address", address_}, {"canMute", here_}, {"canMove", local_}, {"canUnpair", true},
              {"pairHow", "In Settings › Bluetooth & devices: Add device › Bluetooth, then pick " + phoneOr() + " (the one with a phone icon)"}};
}

// ---- the Mac ----

void CallAudioMac::start(const std::string &phone) {
  stopped_ = false;
  if (!phone.empty()) phone_ = phone;
  if (!line_ && !launch()) return;
  tries_ = 0;
  say(Json{{"cmd", "info"}});
}

void CallAudioMac::phone(const std::string &name) {
  if (!name.empty()) phone_ = name;
  if (open()) say(Json{{"cmd", "info"}});
}

void CallAudioMac::stop() {
  stopped_ = true;
  clock_.cancel(timer_), timer_ = 0;
  line_.reset();
  set("off");
}

bool CallAudioMac::launch() {
  if (!s_.there()) return error_ = "macshare-calls is missing (npm run build:helper)", set("unavailable"), false;
  line_ = s_.line(safe([this](const Json &m) { said(m); }), safe([this] {
    line_.reset();
    if (!stopped_) error_ = "stopped", set("failed");
  }));
  return true;
}

void CallAudioMac::said(const Json &m) {
  if (m["ev"].is("sco")) return here_ = js::truthy(m["open"]), h_.change();
  if (m["ev"].is("state")) {
    if (m["state"].is("connected")) return tries_ = 0, error_.clear(), set("ready");
    if (m["state"].is("connecting")) return set("connecting");
    here_ = false, error_ = js::orNone(m["error"]);
    return again([this] { say(Json{{"cmd", "info"}}); });
  }
  if (!m["ev"].is("info")) return;
  power_ = !(m["power"].kind() == Json::Bool && !m["power"]);
  devices_ = Json::List{};
  for (const Json &d : m["devices"].list()) if (d["id"].kind() == Json::String && d["id"] && devices_.list().size() < 20) devices_.push(d);
  address(js::orNone(m["address"]));
  if (pick()) say(Json{{"cmd", "connect"}, {"id", id_}});
}

Json CallAudioMac::view() const {
  const std::string name = named();
  const std::string message = state_ == "starting" ? "Starting…"
    : state_ == "unavailable" ? (error_.empty() ? "Bluetooth is off on this Mac" : "Not available: " + error_)
    : state_ == "needs-pair" ? "Not paired with " + phoneOr() + " over classic Bluetooth: pair them in Bluetooth settings, as below"
    : state_ == "choose" ? "Choose the phone below"
    : state_ == "connecting" ? "Connecting to " + name + "…"
    : state_ == "ready" ? "Connected to " + name + " over Bluetooth: calls play on this Mac"
    : state_ == "failed" ? "Couldn’t reach " + name + " over Bluetooth" + (error_.empty() || error_ == "stopped" ? "" : " (" + error_ + ")") + ". " + soon() : "Off";
  return Json{{"state", state_}, {"message", message}, {"device", id_}, {"devices", devices_}, {"here", here_}, {"address", address_}};
}

} // namespace td
