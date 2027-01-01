// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "phonebridge.h"
#include "js.h"
#include <algorithm>
#include <cmath>

namespace td {

namespace {
constexpr int kPoll = 3000, kTcp = 5555; // adb's older TCP mode: it needs no Wi-Fi network, and stays on until the phone restarts
constexpr const char *kBlocked = "Xiaomi blocks touch and keys: on the phone, Developer options › USB debugging (Security settings)";
constexpr const char *kLan = "macOS is blocking TwinDesk from the local network: System Settings › Privacy & Security › Local Network › TwinDesk on, then Try Again.";

bool no(const Json &v) { return v.kind() == Json::Bool && v.num() == 0; } // === false
std::string lower(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
bool has(const std::string &s, const char *what) { return lower(s).find(what) != std::string::npos; }
bool starts(const std::string &s, const std::string &with) { return s.compare(0, with.size(), with) == 0; }
std::string v4(const std::string &a) { return starts(a, "::ffff:") ? a.substr(7) : a; }
std::string trimmed(const std::string &s) {
  const size_t a = s.find_first_not_of(" \t\r\n\v\f"), b = s.find_last_not_of(" \t\r\n\v\f");
  return a == std::string::npos ? "" : s.substr(a, b - a + 1);
}
std::string lastLine(const std::string &s) {
  const size_t at = s.rfind('\n');
  return at == std::string::npos ? s : s.substr(at + 1);
}
bool noRoute(const std::string &s) { return has(s, "no route to host"); }
// "1.2.3.4:5678", as adb connect names them
bool tcpSerial(const std::string &s, std::string *address = nullptr, int *port = nullptr) {
  const size_t colon = s.find(':');
  if (colon == std::string::npos || colon + 1 == s.size()) return false;
  int parts = 1, digits = 0;
  for (size_t k = 0; k < colon; k++) {
    if (s[k] == '.') {
      if (!digits) return false;
      parts++, digits = 0;
    } else if (s[k] < '0' || s[k] > '9' || ++digits > 3) return false;
  }
  if (parts != 4 || !digits) return false;
  for (size_t k = colon + 1; k < s.size(); k++) if (s[k] < '0' || s[k] > '9') return false;
  if (address) *address = s.substr(0, colon);
  if (port) *port = std::atoi(s.c_str() + colon + 1);
  return true;
}
// The address as a whole in a serial: 192.168.8.17 isn't 192.168.8.175, another phone.
bool names(const std::string &serial, const std::string &address) {
  const std::string s = lower(serial), a = lower(address);
  const auto of = [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || c == '.'; };
  for (size_t at = s.find(a); at != std::string::npos; at = s.find(a, at + 1))
    if ((!at || !of(s[at - 1])) && (at + a.size() == s.size() || !of(s[at + a.size()]))) return true;
  return false;
}
bool in(const std::vector<std::string> &l, const std::string &s) { return std::find(l.begin(), l.end(), s) != l.end(); }
} // namespace

// ---- adb's use ----

void AdbUse::around(const adb::Args &args, Adb::Done done, std::function<void(Adb::Done)> go) {
  if (args.size() < 2 || args[0] != "-s") return go(std::move(done));
  const std::string serial = args[1];
  by_[serial].busy++;
  auto start = [this, alive = std::weak_ptr<bool>(alive_), args, serial, done = std::move(done), go = std::move(go)] {
    go([this, alive, args, serial, done](const Adb::Result &r) {
      if (alive.expired()) return;
      Phone &p = by_[serial];
      if (args.size() > 3 && args[2] == "forward" && !r.code) {
        if (args[3] == "--remove") p.forwards = std::max(0, p.forwards - 1);
        else if (!starts(args[3], "--")) p.forwards++;
      }
      p.busy--, p.last = clock_.now();
      if (done) done(r);
    });
  };
  back(serial, std::move(start), true);
}

void AdbUse::back(const std::string &serial, std::function<void()> then, bool command) {
  Phone &p = by_[serial];
  if (!p.out) return then();
  (command ? p.commands : p.waiting).push_back(std::move(then));
  if (std::exchange(p.coming, true)) return;
  std::string address;
  int port = 0;
  tcpSerial(serial, &address, &port);
  connect_(address, port, [this, alive = std::weak_ptr<bool>(alive_), serial](bool, const std::string &) {
    if (alive.expired()) return;
    Phone &p = by_[serial];
    p.out = p.coming = false, p.last = clock_.now();
    auto all = std::exchange(p.commands, {});
    for (auto &fn : std::exchange(p.waiting, {})) all.push_back(std::move(fn));
    for (const auto &fn : all) fn();
  });
}

bool AdbUse::idle(const std::string &serial, int64_t ms) {
  const Phone &p = by_[serial];
  return !p.busy && !p.forwards && !p.coming && clock_.now() - p.last >= ms;
}

void AdbUse::rest(const std::string &serial, std::function<void()> then) {
  Phone &p = by_[serial];
  if (p.out || !tcpSerial(serial) || p.busy || p.forwards) return then();
  p.out = true; // before it goes: a command from now on connects again
  disconnect_(serial, [then](const Adb::Result &) { then(); });
}

PhoneBridge::Calls PhoneBridge::of(Adb &adb) {
  Calls c;
  c.available = [&adb] { return adb.available(); };
  c.exists = [&adb] { return !adb.bin().empty(); };
  c.looking = [&adb] { return adb.looking(); };
  c.wake = [&adb] { adb.wake(); };
  c.run = [&adb](const adb::Args &args, int ms, Adb::Done done) { adb.run(args, std::move(done), ms); };
  c.devices = [&adb](std::function<void(std::vector<adb::Device>)> done) { adb.devices(std::move(done)); };
  c.mdns = [&adb](std::function<void(std::vector<adb::Service>)> done) { adb.mdns(std::move(done)); };
  c.pair = [&adb](const std::string &a, int port, const std::string &code, Adb::Answer done) { adb.pair(a, port, code, std::move(done)); };
  c.connect = [&adb](const std::string &a, int port, Adb::Answer done) { adb.connect(a, port, std::move(done)); };
  return c;
}

// ---- how it is ----

PhoneBridge::PhoneBridge(Clock &clock, Calls adb, AdbUse &use, Options o, Hooks h, Hand hand)
    : clock_(clock), adb_(std::move(adb)), use_(use), o_(std::move(o)), h_(std::move(h)), hand_(std::move(hand)), s_(o_.settings), usedAt_(clock.now()) {
  for (const Json &id : o_.known.list()) if (id.kind() == Json::String && !isKnown(id.s())) known_.push_back(id.s());
  struct Every {
    static void next(PhoneBridge *b) {
      b->poll_ = b->clock_.after(kPoll, b->safe([b] { next(b), b->poll(); }));
    }
  };
  Every::next(this);
  tell();
}
PhoneBridge::~PhoneBridge() {
  for (const int t : {kick_, poll_, unboundTimer_, clipTimer_}) if (t) clock_.cancel(t);
}

bool PhoneBridge::tvAdb() const {
  return o_.os == PhoneKvm::Windows && o_.several && phone_()["tvAdb"].yes() && phonemodes::inputPicked(phone_()) == phonemodes::ByAdb && phonemodes::caps(info_).count("tv");
}
// ReZume on, taking the phone's apps into windows here.
bool PhoneBridge::rezumeApps() const {
  const Json &rz = s_["rezume"];
  return js::truthy(rz["on"]) && !no(rz["receive"]) && !no(rz["apps"]) && !no(rz["mirror"]);
}
phonemodes::Mode PhoneBridge::mirrorVia() const {
  if (now_ && now_->os == "ios") return phonemodes::Native; // the iPhone's Share Screen: its only way
  return phonemodes::resolve(phonemodes::picked(phone_(), "mirror"), ready(), phonemodes::caps(info_).count("mirror.native"));
}
// Wireless debugging is wanted now: switched on, looked for, asked for.
bool PhoneBridge::need() const {
  if (!here()) return false;
  const Views v = seen();
  const bool only = v.app || v.cam || js::truthy(s_["audio"]["micReceive"]) || (o_.several && relayHeld_ > 0) || install_["state"].is("installing") ||
                    (mirrorVia() == phonemodes::ByAdb && v.screen);
  return phonemodes::need(phone_(), knows(), setup_, only);
}
std::string PhoneBridge::via() const {
  return serial_.empty() ? "" : serial_.find(':') != std::string::npos || serial_.find("._adb-tls") != std::string::npos ? "wifi" : "usb";
}

// The session's own address while it's on a network (on a direct Wi-Fi link the address the phone reports is on another one, or it
// has none), else that one (the session on the cable or Bluetooth, 127.0.0.1).
std::string PhoneBridge::address() const {
  const std::string a = now_ ? now_->address : "", said = adbState_["address"].s();
  if (!a.empty() && a != "127.0.0.1" && a != "::1" && now_->transport != "ble") return v4(a);
  return said.empty() ? a : said;
}

Json PhoneBridge::view() {
  const auto mode = [](phonemodes::Mode m) { return phonemodes::name(m); };
  const Views v = seen();
  const std::string input = inputMode();
  Json r{{"iosMic", Json{{"asked", iosMic_.asked}, {"on", iosMic_.on}, {"error", iosMic_.error}}}, {"state", state_}, {"message", message_},
         {"serial", serial_.empty() ? Json() : Json(serial_)}, {"available", adb_.available()}, {"canPair", canPair_}, {"inputBlocked", blocked_},
         {"via", serial_.empty() ? Json() : Json(via())}, {"input", input == "auto" ? (ready() ? "adb" : "phone") : input}, {"inputMode", input},
         {"mirror", mode(mirrorVia())}, {"mirrorMode", mode(phonemodes::picked(phone_(), "mirror"))}, {"nativeMirror", phonemodes::caps(info_).count("mirror.native") > 0},
         {"soundVia", mode(soundVia())}, {"soundMode", mode(phonemodes::picked(phone_(), "soundVia"))}, {"need", need()}};
  if (o_.os != PhoneKvm::Linux) r.set("finger", h_.finger ? h_.finger().second : Json());
  r.set("control", control_ > 0), r.set("driving", driving_);
  r.set("install", install_), r.set("fullApk", true), r.set("appInstall", appInstall_), r.set("windows", v.list);
  r.set("sound", Json{{"net", net_.asked}, {"on", net_.on}, {"waiting", net_.waiting}, {"error", net_.error}});
  return r;
}

void PhoneBridge::set(const std::string &state, const std::string &message) {
  if (state == state_ && message == message_) return;
  log(state + (message.empty() ? "" : ": " + message));
  state_ = state, message_ = message;
  if (state != "connecting") canPair_ = false;
  tellPhone();
  changed();
}

void PhoneBridge::changed() {
  h_.change();
  unbound();
  if (serial_.empty() || waiting_.empty()) return;
  for (const auto &w : std::exchange(waiting_, {})) clock_.cancel(w.id), w.done(serial_);
}

// A window started while its phone is between serials (from the cable to Wi-Fi) waits for the next one.
void PhoneBridge::waitSerial(int ms, std::function<void(const std::string &)> done) {
  if (!serial_.empty()) return done(serial_);
  const auto id = std::make_shared<int>(0);
  *id = clock_.after(ms, safe([this, id] {
    const auto at = std::find_if(waiting_.begin(), waiting_.end(), [&](const Waiting &w) { return w.id == *id; });
    if (at == waiting_.end()) return;
    const auto done = std::move(at->done);
    waiting_.erase(at), done("");
  }));
  waiting_.push_back({*id, std::move(done)});
}

void PhoneBridge::tell() {
  const Views v = seen();
  PhoneKvm::State k;
  k.state = state_, k.serial = serial_, k.name = now_ ? now_->name : "", k.display = info_["display"], k.phone = phone_(), k.kvm = s_["kvm"];
  k.swap = mac() && !no(s_["keys"]["swapCtrlCmd"]);
  k.phoneInput = phoneInput_, k.typesThere = typesThere_, k.blocked = blocked_, k.resting = resting_, k.tv = phonemodes::caps(info_).count("tv");
  k.a11y = v.a11y, k.app = v.active, k.finger = h_.finger && h_.finger().first;
  std::string now = Json(Json::List{k.state, k.serial, k.name, k.display, k.phone, k.kvm, k.swap, k.phoneInput, k.typesThere, k.blocked, k.resting, k.tv, k.a11y, k.app, k.finger}).text();
  if (now == told_) return;
  told_ = std::move(now);
  hand_.know(k);
}

// The phone hears how its wireless debugging is going, whether its input is refused (Xiaomi), and whether a window shows its screen.
void PhoneBridge::tellPhone() {
  if (!here()) return;
  if (tvAdb()) tellVia();
  const Views v = seen();
  h_.send(Json{{"t", "adb.bridge"}, {"state", state_}, {"message", message_}, {"canPair", canPair_}, {"inputBlocked", blocked_}, {"viewed", v.any}, {"camera", v.camera}, {"need", need()}});
}
void PhoneBridge::tellVia() { // the choice changed here: its toggle shows the same
  if (!here()) return;
  if (tvAdb()) return h_.send(Json{{"t", "phone.input.via"}, {"via", control_ ? inputMode() : "phone"}, {"tv", true}});
  h_.send(Json{{"t", "phone.input.via"}, {"via", inputMode()}});
}

// ---- what happens around it ----

void PhoneBridge::client(const Peer &p) {
  now_ = p, visits_++;
  if (here()) {
    if (!o_.several) {
      // The same phone again: the adb session is the phone's, not the socket's, so it stays. Another one takes over.
      if (!bound_.empty() && !p.id.empty() && p.id != bound_) switchPhone(p.id);
      if (!p.id.empty()) bound_ = p.id;
    }
    setup_ = false;
    if (need()) adb_.wake();
    tellPhone();
    kick();
  } else stopAll();
  iosMic_.asked = iosMic_.on = false, iosMic_.error.clear();
  soundReset(), sound();
  tell();
}

void PhoneBridge::closed(const std::optional<Peer> &now) {
  now_ = now, visits_++;
  if (!alone() || !here()) phoneInput_ = false; // the Mac's stays with a phone that just took over
  if (!here()) {
    setup_ = false;
    if (!o_.several) h_.closeScreens();
    stopAll();
    soundReset();
  }
  sound();
  tell();
}
void PhoneBridge::transport(const Peer &p) { now_ = p, sound(), tell(); }
void PhoneBridge::info(const Json &i) {
  info_ = i;
  if (i) kick(), unbound();
  tell();
}
void PhoneBridge::adbState(const Json &a) {
  adbState_ = a;
  if (a) kick();
}
void PhoneBridge::settings(Json s) { s_ = std::move(s), tell(); }
void PhoneBridge::views() { tellPhone(), sound(), tell(); }
void PhoneBridge::driving(bool on) { driving_ = on; }

void PhoneBridge::message(const Json &m, const Peer &from) {
  const std::string &t = m["t"].s();
  const auto error = [&] { return js::cut(m["error"].s(), 200); };
  if (t == "phone.mirror.state") {
    if (from.os == "ios" || current(from)) h_.screenState(m);
  } else if (t == "clip") clipped(m["text"].s());
  else if (from.os == "ios") {
    if (t == "phone.mic" && h_.views) h_.netMicAudio(m);
    if (t == "phone.mic.state") iosMic_.on = m["on"].yes(), iosMic_.error = error(), changed();
  } else if (!current(from)) return;
  else if (t == "phone.input") {
    phoneInput_ = m["on"].yes();
    if (alone()) typesThere_ = phoneInput_ && m["kbHide"].yes(); // Hide the on-screen keyboard: typing goes through Accessibility
    const Json &via = m["via"], &ph = phone_();
    // The phone's choice (changed there, or on connecting): the same setting here. "auto" there: as it is here.
    if (!tvAdb() && (via.is("adb") || via.is("phone")) && js::truthy(ph) && (ph["input"].text() != via.text() || !js::truthy(ph["inputPicked"]))) {
      Json &p = s_.ref("phone");
      p.set("input", via), p.set("inputPicked", true);
      h_.save(p);
      tellPhone(); // whether wireless debugging is still needed
    }
    changed();
  } else if (t == "adb.pair") { // the code typed on the phone, with its pairing port
    const double port = m["port"].kind() == Json::String ? std::atof(m["port"].c()) : m["port"].num();
    const std::string where = port >= 1 && port < 65536 ? address() + ":" + std::to_string(int(port)) : "";
    pair(js::truthy(m["code"]) ? js::str(m["code"]) : "", where);
  } else if (t == "phone.sound.state") net_.on = m["on"].yes(), net_.waiting = m["waiting"].yes(), net_.error = error(), changed();
  else if (t == "phone.sound" && net_.asked && h_.views) h_.netAudio(m);
  else if (t == "phone.sound.lane" && net_.asked && h_.netLane) lane_ = m, sound();
  tell();
}

void PhoneBridge::switchPhone(const std::string &id) {
  if (!alone()) {
    epoch_++; // a look still running for the old phone is done again
    h_.closeScreens();
    stopAll();
    blocked_ = canPair_ = false, pairing_.reset(), misses_ = 0;
    info_ = adbState_ = Json(); // these were the phone's that left
    return h_.forget();
  }
  epoch_++;
  hand_.leave();
  phoneInput_ = false;
  dropControl();
  h_.closeScreens();
  if (h_.views) h_.closeViews();
  serial_.clear();
  blocked_ = canPair_ = false, pairing_.reset(), misses_ = 0;
  install_ = Json();
  bound_ = id;
  if (info_ || adbState_) info_ = adbState_ = Json(), h_.forget();
  set("off");
}

void PhoneBridge::stopAll() {
  restStop();
  if (alone()) {
    epoch_++;
    hand_.leave();
    phoneInput_ = false;
    bound_.clear();
    dropControl();
  } else {
    hand_.leave();
    if (mac() && h_.views) h_.releasePanel();
    dropControl();
  }
  if (h_.views) h_.closeViews();
  serial_.clear();
  if (alone()) {
    blocked_ = canPair_ = false, pairing_.reset(), misses_ = 0;
    install_ = Json();
    if (info_ || adbState_) info_ = adbState_ = Json(), h_.forget();
  }
  set("off");
}

void PhoneBridge::dropControl() {
  if (alone() && h_.views) h_.releasePanel();
  if (const int n = std::exchange(control_, 0)) {
    hand_.stop(n, !alone());
    if (!alone()) sessionEnded("stopped");
  }
}

void PhoneBridge::kick() {
  asked_ = true;
  if (kick_) clock_.cancel(kick_);
  kick_ = clock_.after(50, safe([this] { kick_ = 0, poll(); }));
}
void PhoneBridge::soon(int ms, int epoch) {
  clock_.after(ms, safe([this, epoch] { if (live(epoch)) kick(); }));
}

void PhoneBridge::setKnown(bool on) {
  if (!now_ || now_->id.empty() || isKnown(now_->id) == on) return;
  if (on) known_.push_back(now_->id);
  else known_.erase(std::find(known_.begin(), known_.end(), now_->id));
  Json l = Json::List{};
  for (const auto &id : known_) l.push(id);
  h_.saveKnown(l);
}

// The phone's sound goes through adb, or without it straight from its app; an iPhone's microphone always does.
void PhoneBridge::sound() {
  if (!h_.views) return;
  const Views v = seen();
  const Json &audio = s_["audio"];
  const bool ble = now_ && now_->transport == "ble", adb = ready(), want = here() && js::truthy(audio["receive"]) && !v.screenSound;
  const auto mode = phonemodes::picked(phone_(), "soundVia");
  const bool native = mode == phonemodes::Native || (mode == phonemodes::Auto && (!adb || net_.on));
  const bool net = here() && !ble && ((want && native) || v.nativeSound);
  const std::string out = js::truthy(audio["micOut"]) ? js::str(audio["micOut"]) : "";
  h_.sound(want && adb && !net);
  h_.mic(here() && adb && js::truthy(audio["micReceive"]), out);
  const bool ios = now_ && now_->os == "ios", mic = ios && !ble && js::truthy(audio["micReceive"]);
  h_.netMic(mic, out);
  if (mic != iosMic_.asked) {
    iosMic_.asked = mic;
    if (!mic) iosMic_.on = false, iosMic_.error.clear();
    if (ios) h_.send(Json{{"t", "phone.mic.want"}, {"on", mic}});
    changed();
  }
  if (net != net_.asked) {
    net_.asked = net;
    if (!net) net_.on = net_.waiting = false, net_.error.clear();
    if (here()) h_.send(Json{{"t", "phone.sound.want"}, {"on", net}});
    changed();
  }
  if (!net) lane_ = Json();
  if (h_.netLane) h_.netLane(net && want ? lane_ : Json()); // a window that shows its screen plays what comes over the session
  h_.netSound(net && want);
}

// Xiaomi, Redmi and POCO refuse touches and keys from adb until “USB debugging (Security settings)” is on.
void PhoneBridge::checkInput(const std::string &serial, int epoch, std::function<void()> then) {
  shell(serial, "getprop ro.product.manufacturer; getprop persist.security.adbinput", 4000, safe([=](const Adb::Result &r) {
    if (!live(epoch) || (alone() && serial != serial_)) return then();
    const std::string out = trimmed(r.out);
    const size_t e = std::min(out.find_first_of(" \t\r\n\v\f"), out.size()), b = std::min(out.find_first_not_of(" \t\r\n\v\f", e), out.size());
    const std::string maker = out.substr(0, e), on = out.substr(b, out.find_first_of(" \t\r\n\v\f", b) - b);
    const bool blocked = (has(maker, "xiaomi") || has(maker, "redmi") || has(maker, "poco")) && on == "0";
    if (blocked != blocked_) {
      blocked_ = blocked;
      if (blocked) h_.popup("home", Json{{"key", kBlocked}});
      tellPhone(), changed();
    }
    then();
  }));
}

// ---- looking for it ----

void PhoneBridge::poll() {
  sound();
  if (polling_ || !here() || (adb_.looking && adb_.looking())) return;
  const int epoch = epoch_;
  if (ready() && (resting_ || control_)) return rest([this, epoch](bool rests) { if (!rests) polled(epoch); });
  polled(epoch);
}

void PhoneBridge::polled(int epoch) {
  if (polling_ || !here()) return;
  const std::string usb = cable();
  if (ready() && control_) {
    if (usb.empty() || usb == serial_) {
      if (blocked_ && !serial_.empty() && ++blockedTurn_ % 5 == 0) checkInput(serial_, epoch, [] {});
      return;
    }
    log("moving onto the USB cable (" + usb + ")");
    dropControl();
  }
  if (!live(epoch) || (slow() && usb.empty())) return;
  polling_ = true;
  const auto s = std::make_shared<Step>();
  s->epoch = epoch, s->visit = visits_;
  s->fin = [this, epoch](const std::string *error) {
    if (error && live(epoch)) log(*error), set("error", *error);
    polling_ = false;
    if (alone()) {
      if (!live(epoch) && here()) kick();
    } else if (!same(epoch) && here()) { // the phone changed meanwhile: what was found was the old one's
      if (control_) stopAll();
      else serial_.clear();
      kick();
    }
  };
  step(s);
}

void PhoneBridge::step(StepPtr s) {
  const auto end = [&](const char *state, const std::string &message) { set(state, message), s->fin(nullptr); };
  if (!adb_.available()) {
    return end("missing", o_.os != PhoneKvm::Linux ? "adb or the scrcpy server is missing from this build." : adb_.exists() ? "The scrcpy server is missing from this build."
                          : "adb is missing: install it (sudo apt install adb, or android-tools), then Try Again.");
  }
  if (tvAdb()) return tv(s);
  s->adb = adbState_;
  if (!s->adb) return end("connecting", "Waiting for the phone…");
  if (!need() && !(js::truthy(s->adb["wifi"]) && (knows() || rezumeApps()))) {
    misses_ = 0;
    return end("idle", "Not in use: the mouse and keyboard, the screen and the sound are set to Limited.");
  }
  adb_.wake();
  s->address = address();
  find(s->address, [=](const std::string &serial) {
    if (!live(s->epoch)) return s->fin(nullptr);
    if (!serial.empty()) return found(s, serial);
    if (!o_.several) return tcp(s);
    // Said once for each change why it wasn't found.
    adb_.devices(safe([=](const std::vector<adb::Device> &list) {
      const std::string usb = cable();
      std::string sees, how = "not listed";
      for (const auto &d : list) {
        sees += (sees.empty() ? "" : ", ") + d.serial + "=" + d.state;
        if (d.serial == usb && how == "not listed") how = d.state;
      }
      const std::string text = "no adb device for " + (now_ ? now_->name : "") + " (address " + (s->address.empty() ? "unknown" : s->address) + "): adb sees [" + (sees.empty() ? "nothing" : sees) +
                               "], on the cable: " + (usb.empty() ? "not known" : usb) + ", wireless debugging " + (s->adb["wifi"].yes() ? "on" : "off");
      if (std::exchange(logged_["find"], text) != text) log(text);
      if (usb.empty()) return tcp(s);
      // It's on the cable: never asked for Wi-Fi.
      set("connecting", how == "unauthorized" ? "Allow USB debugging for this computer on the phone (tap Allow on its prompt)." : "Waiting for adb on the cable (" + how + ")…");
      s->fin(nullptr);
    }));
  });
}

// A television, whose address is all there is to go by: no pairing, no setup.
void PhoneBridge::tv(StepPtr s) {
  s->address = address();
  find(s->address, [=](const std::string &serial) {
    if (!serial.empty() || s->address.empty() || !(visits_ == s->visit) || !tvAdb()) return found(s, serial);
    adb_.mdns(safe([=](const std::vector<adb::Service> &services) {
      const auto add = [&](int p) { if (p > 0 && p < 65536 && s->ports.size() < 3 && std::find(s->ports.begin(), s->ports.end(), p) == s->ports.end()) s->ports.push_back(p); };
      if (const auto last = lastPort_.find(s->address); last != lastPort_.end()) add(last->second);
      for (const auto &x : services) if (!x.pairing && x.address == s->address) add(x.port);
      tvPort(s, 0);
    }));
  });
}
void PhoneBridge::tvPort(StepPtr s, size_t k) {
  if (k == s->ports.size()) return found(s, "");
  if (!(visits_ == s->visit) || !tvAdb()) return s->fin(nullptr);
  adb_.connect(s->address, s->ports[k], safe([=](bool ok, const std::string &) {
    if (!ok) return tvPort(s, k + 1);
    find(s->address, [=](const std::string &serial) {
      if (serial.empty()) return tvPort(s, k + 1);
      lastPort_[s->address] = s->ports[k];
      found(s, serial);
    });
  }));
}

void PhoneBridge::found(StepPtr s, const std::string &serial) {
  if (o_.os == PhoneKvm::Windows && o_.several && !s->adb) { // the television's
    if (!(visits_ == s->visit) || !tvAdb()) return s->fin(nullptr);
    if (serial.empty()) return set("connecting", "Waiting for an authorized ADB connection to the TV…"), s->fin(nullptr);
    serial_ = serial;
    return control(s->fin);
  }
  setKnown(true);
  serial_ = serial;
  if (!waiting_.empty()) for (const auto &w : std::exchange(waiting_, {})) clock_.cancel(w.id), w.done(serial_);
  setUp(serial, s->epoch, [=] {
    if (!live(s->epoch)) return s->fin(nullptr);
    tcpip(serial, s->epoch, [=](bool restarts) {
      if (restarts || !live(s->epoch)) return s->fin(nullptr);
      checkInput(serial, s->epoch, [=] { live(s->epoch) ? control(s->fin) : s->fin(nullptr); });
    });
  });
}

// TCP mode, on since the phone was set up over a cable or Wi-Fi.
void PhoneBridge::tcp(StepPtr s) {
  s->peer = now_, s->seen = visits_;
  const std::string at = now_ && now_->transport != "ble" && now_->address != "127.0.0.1" && now_->address != "::1" && now_->address != "::ffff:127.0.0.1" ? v4(now_->address) : "";
  if (at.empty() || at != s->address) return wireless(s);
  const std::string serial = at + ":" + std::to_string(kTcp);
  adb_.connect(at, kTcp, safe([=](bool ok, const std::string &) {
    if (!live(s->epoch)) return s->fin(nullptr);
    const auto not_ = [=] {
      adb_.devices(safe([=](const std::vector<adb::Device> &list) {
        if (!live(s->epoch)) return s->fin(nullptr);
        for (const auto &d : list) if (d.serial == serial && d.state == "unauthorized") return set("waitingWifi", "Tap Allow on the phone (“Allow USB debugging?”)."), s->fin(nullptr);
        if (!ok) return wireless(s);
        adb_.run({"disconnect", serial}, 5000, safe([=](const Adb::Result &) { live(s->epoch) ? wireless(s) : s->fin(nullptr); }));
      }));
    };
    if (!ok) return not_();
    find(at, [=](const std::string &there) {
      if (!live(s->epoch)) return s->fin(nullptr);
      if (there.empty()) return not_();
      if (o_.os == PhoneKvm::Windows) lastPort_[at] = kTcp, misses_ = 0;
      kick(), s->fin(nullptr);
    });
  }));
}

void PhoneBridge::wireless(StepPtr s) {
  const Json &a = s->adb;
  const std::optional<Peer> c = visits_ == s->seen ? now_ : s->peer;
  const bool wifi = js::truthy(a["wifi"]), can = js::truthy(a["canEnable"]), win = o_.os == PhoneKvm::Windows;
  const bool link = starts(s->address, "192.168.49.") || starts(s->address, "192.168.137.") || (win && starts(s->address, "192.168.43."));
  const bool direct = no(a["net"]) || (win && js::truthy(a["hotspot"])) || (!wifi && link);
  if (!wifi || direct) {
    if (can) h_.send(Json{{"t", "adb.enable"}, {"on", true}});
    if (can && !direct) set("connecting", "Turning on wireless debugging…");
    else if (direct) {
      const std::string where = win ? "On a direct Wi-Fi link or hotspot" : !mac() && c && c->transport == "ble" ? "Off a Wi-Fi network" : "On a direct Wi-Fi link";
      set("waitingWifi", where + " the phone can’t turn wireless debugging on (it needs a Wi-Fi network). Connect it once by USB cable or on the same Wi-Fi, and it works here too until the phone restarts. Meanwhile the mouse and keyboard work through Accessibility.");
    } else set("waitingWifi", js::truthy(a["devOptions"]) ? "Turn on USB debugging and Wireless debugging on the phone (both)." : "Turn on Developer options, then USB debugging and Wireless debugging on the phone (both).");
    return s->fin(nullptr);
  }
  // Old connections to this phone's earlier ports linger as "offline" and get in the way.
  adb_.devices(safe([=](std::vector<adb::Device> list) {
    list.erase(std::remove_if(list.begin(), list.end(), [&](const adb::Device &d) { return d.state == "device" || !starts(d.serial, s->address + ":"); }), list.end());
    const auto drop = std::make_shared<std::function<void(size_t)>>();
    *drop = [=, weak = std::weak_ptr<std::function<void(size_t)>>(drop)](size_t k) {
      if (!live(s->epoch)) return s->fin(nullptr);
      if (k < list.size()) return adb_.run({"disconnect", list[k].serial}, 5000, safe([=, self = weak.lock()](const Adb::Result &) { (*self)(k + 1); }));
      adb_.mdns(safe([=](const std::vector<adb::Service> &services) {
        if (!live(s->epoch)) return s->fin(nullptr);
        s->services = services;
        const auto add = [&](double p) { if (p > 0 && p < 65536 && std::find(s->ports.begin(), s->ports.end(), int(p)) == s->ports.end()) s->ports.push_back(int(p)); };
        add(s->adb["port"].num());
        for (const auto &x : services) if (!x.pairing && x.address == s->address) add(x.port);
        if (const auto last = lastPort_.find(s->address); last != lastPort_.end()) add(last->second);
        port(s, 0);
      }));
    };
    (*drop)(0);
  }));
}

void PhoneBridge::port(StepPtr s, size_t k) {
  if (k == s->ports.size()) return missed(s);
  adb_.connect(s->address, s->ports[k], safe([=](bool ok, const std::string &text) {
    if (!live(s->epoch)) return s->fin(nullptr);
    const auto next = [=] {
      if (mac() && noRoute(text)) return set("error", kLan), s->fin(nullptr);
      if (has(text, "authenticat") || has(text, "unauthorized")) s->unpaired = true;
      port(s, k + 1);
    };
    if (!ok) return next();
    find(s->address, [=](const std::string &serial) {
      if (!live(s->epoch)) return s->fin(nullptr);
      if (serial.empty()) return next();
      lastPort_[s->address] = s->ports[k], misses_ = 0;
      kick(), s->fin(nullptr);
    });
  }));
}

void PhoneBridge::missed(StepPtr s) {
  // Just paired: the pairing screen can linger in mDNS caches for a while; it's connecting now.
  pairing_.reset();
  if (clock_.now() - pairedAt_ >= 60000) for (const auto &x : s->services) if (x.pairing && x.address == s->address && !pairing_) pairing_ = x;
  misses_++;
  if (s->unpaired) setKnown(false);
  // Paired before: keeps looking, with the code field there in case its pairing really was removed.
  if (!s->unpaired && !pairing_ && (knows() || lastPort_.count(s->address) || misses_ < 5)) {
    canPair_ = misses_ >= 5;
    set("connecting", canPair_ ? "Can’t reach the phone’s wireless debugging. Check it’s on (same Wi-Fi), or pair again if it was reset." : "Looking for the phone’s wireless debugging…");
  } else {
    const std::string us = mac() ? "this Mac" : o_.os == PhoneKvm::Windows ? "this PC" : "this computer";
    set("needsPair", s->unpaired ? "Pair " + us + " with the phone once: on the phone, Wireless debugging › Pair device with pairing code."
                     : pairing_ ? "Type the code the phone shows."
                                : "On the phone: Settings › Developer options › Wireless debugging › Pair device with pairing code.");
  }
  s->fin(nullptr);
}

void PhoneBridge::find(const std::string &address, std::function<void(const std::string &)> then) {
  adb_.devices(safe([=](std::vector<adb::Device> list) {
    const auto first = [&](const std::function<bool(const std::string &)> &is) {
      for (const auto &d : list) if (d.state == "device" && is(d.serial)) return d.serial;
      return std::string();
    };
    const std::string usb = cable(), own = v4(adbState_["address"].s());
    std::string got;
    if (!usb.empty()) got = first([&](const std::string &s) { return s == usb; }); // on the cable: that one, Wi-Fi or not
    if (got.empty() && !address.empty()) got = first([&](const std::string &s) { return starts(s, address + ":"); });
    if (got.empty() && !address.empty()) got = first([&](const std::string &s) { return names(s, address); });
    // Reached through another address (a relay, another computer's tethering): its wireless debugging is still at its own Wi-Fi one.
    if (got.empty() && o_.os == PhoneKvm::Linux && !own.empty() && own != address) got = first([&](const std::string &s) { return starts(s, own + ":"); });
    if (got.empty() && !o_.serial.empty()) got = first([&](const std::string &s) { return s == o_.serial; });
    if (!got.empty()) return then(got);
    // Plugged in with a cable: the same phone if its Wi-Fi address is the one on the link.
    list.erase(std::remove_if(list.begin(), list.end(), [](const adb::Device &d) { return d.state != "device" || d.serial.find(':') != std::string::npos || starts(d.serial, "emulator-"); }), list.end());
    const auto next = std::make_shared<std::function<void(size_t)>>();
    *next = [=, weak = std::weak_ptr<std::function<void(size_t)>>(next)](size_t k) {
      if (k == list.size()) return then("");
      shell(list[k].serial, "ip -4 addr show wlan0", 4000, safe([=, self = weak.lock()](const Adb::Result &r) {
        if (!address.empty() && r.out.find("inet " + address + "/") != std::string::npos) return then(list[k].serial);
        (*self)(k + 1);
      }));
    };
    (*next)(0);
  }));
}

void PhoneBridge::setUp(const std::string &serial, int epoch, std::function<void()> then) {
  if (in(setupDone_, serial)) return then();
  set("connecting", "Setting up the phone…");
  const std::string app = o_.app, listener = "cmd notification allow_listener " + app + "/com.twindesk.android.NotifListener";
  std::vector<std::string> l{"pm grant " + app + " android.permission.WRITE_SECURE_SETTINGS",
      "settings put global adb_allowed_connection_time 0", // Android forgets a computer after 7 days without a connection; 0 keeps it
      "pm grant " + app + " android.permission.POST_NOTIFICATIONS", "appops set " + app + " SYSTEM_ALERT_WINDOW allow", listener,
      "dumpsys deviceidle whitelist +" + app, "appops set " + app + " RUN_ANY_IN_BACKGROUND allow",
      "appops set " + app + " GET_USAGE_STATS allow", "appops set " + app + " WRITE_SETTINGS allow", "cmd notification allow_dnd " + app, // the most used apps, auto-rotate, Do not disturb
      "appops set " + app + " MANAGE_ONGOING_CALLS allow"};
  // Android 15 hides a one-time code's text from listeners it doesn't trust. The listener again, so that Android reads the new trust.
  if (!o_.several) l.push_back("appops set " + app + " RECEIVE_SENSITIVE_NOTIFICATIONS allow"), l.push_back(listener);
  if (js::truthy(phone_()) && !no(phone_()["wallpaper"])) l.push_back("appops set " + app + " MANAGE_EXTERNAL_STORAGE allow");
  const auto next = std::make_shared<std::function<void(size_t)>>();
  *next = [=, weak = std::weak_ptr<std::function<void(size_t)>>(next)](size_t k) {
    if (k == l.size()) {
      setupDone_.push_back(serial);
      clock_.after(500, safe([=] { if (live(epoch)) h_.send(Json{{"t", "phone.apps.list"}}); }));
      return then();
    }
    shell(serial, l[k], 8000, safe([=, self = weak.lock()](const Adb::Result &) {
      if (alone() && (!live(epoch) || serial_ != serial)) return then();
      (*self)(k + 1);
    }));
  };
  (*next)(0);
}

// TCP mode on, once for each restart of the phone, for a direct Wi-Fi link later. true: its adb restarts now.
void PhoneBridge::tcpip(const std::string &serial, int epoch, std::function<void(bool)> then) {
  if (in(tcpipDone_, serial) || serial.find(':') == std::string::npos) return then(false);
  tcpipDone_.push_back(serial);
  const auto other = [=] { return alone() && (!live(epoch) || serial_ != serial); };
  shell(serial, "getprop service.adb.tcp.port", 4000, safe([=](const Adb::Result &r) {
    if (other() || trimmed(r.out) == std::to_string(kTcp)) return then(false);
    set("connecting", "Setting up the phone for Wi-Fi Direct…");
    adb_.run({"-s", serial, "tcpip", std::to_string(kTcp)}, 8000, safe([=](const Adb::Result &) {
      if (other()) return then(false);
      soon(2000, epoch);
      then(true);
    }));
  }));
}

// ---- the control session ----

void PhoneBridge::control(Fin fin) {
  if (control_) return set("ready"), fin(nullptr);
  if (serial_.empty()) {
    if (!alone()) soon(2000, epoch_);
    return fin(nullptr);
  }
  set("connecting", "Connecting to the phone’s screen…");
  starting_ = ++sessions_, startingOn_ = serial_, startEpoch_ = epoch_, startFin_ = std::move(fin);
  hand_.session(starting_, serial_);
}

void PhoneBridge::started(int n, const std::string *error) {
  if (n != starting_) return;
  starting_ = 0;
  const Fin fin = std::move(startFin_);
  if (error) {
    fin(error);
    return tell();
  }
  const int epoch = startEpoch_;
  if (!live(epoch) || !same(epoch) || serial_ != startingOn_) { // the phone went, or another came, while it was opening
    hand_.stop(n, false);
    if (!alone() && same(epoch)) soon(2000, epoch);
    fin(nullptr);
    return tell();
  }
  control_ = n;
  clipWatch_ = true;
  hand_.use(n, std::exchange(back_, false));
  set("ready");
  fin(nullptr);
  tell();
}

void PhoneBridge::ended(int n, const std::string &why) {
  if (n != control_ || !n) return;
  control_ = 0;
  sessionEnded(why);
  tell();
}
void PhoneBridge::sessionEnded(const std::string &why) {
  set("error", "The phone connection stopped (" + why + ").");
  soon(2000, epoch_);
}

// scrcpy sees the phone's copies even with TwinDesk in the background.
void PhoneBridge::copied(int n, const std::string &text) {
  if ((alone() && n != control_) || text.empty() || text == lastClip_) return;
  lastClip_ = text;
  h_.clip(text);
}

// The app's copy came and scrcpy's didn't: Android doesn't tell it on this phone, so it's asked now and then.
void PhoneBridge::clipped(const std::string &text) {
  if (!clipWatch_ || text.empty() || text == lastClip_ || clipTimer_ || !control_) return;
  clock_.after(1500, safe([this, text, n = control_] {
    if (clipTimer_ || lastClip_ == text || control_ != n) return;
    lastClip_ = text;
    log("the phone’s copies don’t reach TwinDesk in the background: asking for them every 1.5 s");
    clipPoll();
  }));
}
void PhoneBridge::clipPoll() {
  clipTimer_ = clock_.after(1500, safe([this] {
    clipPoll();
    if (control_) hand_.clipboard(control_);
  }));
}

// ---- letting go of adb ----

bool PhoneBridge::wanted() {
  return !no(phone_()["adbHold"]) || clock_.now() - nudged_ < o_.restMs || via() == "usb" || driving_ || relayHeld_ > 0 || install_["state"].is("installing") || seen().adb;
}

// With the phone ready. true: it rests, nothing more to do.
void PhoneBridge::rest(std::function<void(bool)> then) {
  if (wanted()) {
    usedAt_ = clock_.now();
    if (waking_) return then(true); // another look is at it
    if (!resting_) return then(false);
    waking_ = true;
    log("ADB in use again");
    const auto up = safe([this, then] {
      waking_ = false;
      if (!resting_) return then(true); // the phone went meanwhile
      resting_ = false, back_ = true;
      then(false);
    });
    return serial_.empty() ? std::function<void()>(up)() : use_.back(serial_, up);
  }
  if (serial_.empty() || (!resting_ && !control_)) return then(false);
  if (!resting_) {
    if (clock_.now() - usedAt_ < o_.restMs) return then(false);
    log("ADB not in use: disconnecting until something needs it");
    resting_ = true;
    hand_.stop(std::exchange(control_, 0), false); // its end is ours, not a lost connection
  }
  if (use_.idle(serial_, std::min(o_.restMs, 10000)) && !use_.out(serial_)) return use_.rest(serial_, safe([then] { then(true); }));
  then(true);
}

// A phone that hasn't been found for a minute: every fourth look is enough. Anything that happens looks at once.
bool PhoneBridge::slow() {
  if (asked_ || misses_ <= 20 || state_ != "connecting") return asked_ = false;
  return ++turn_ % 4 != 0;
}
void PhoneBridge::nudge() {
  nudged_ = clock_.now();
  if (resting_) kick();
}

// ---- what's asked for ----

void PhoneBridge::retry() { setup_ = true, tellPhone(), kick(); }
void PhoneBridge::modesChanged() { tellPhone(), sound(), kick(), changed(), tell(); }
void PhoneBridge::relayHold(bool on) {
  if (o_.several) relayHeld_ = std::max(0, relayHeld_ + (on ? 1 : -1));
  kick();
}

void PhoneBridge::paired() {
  setup_ = true;
  pairedAt_ = clock_.now(), misses_ = 0;
  setKnown(true);
  set("connecting", "Paired. Connecting…");
  soon(1000, epoch_);
  tell();
}

// The code from “Pair device with pairing code” (and its address:port when mDNS can't see it).
void PhoneBridge::pair(const std::string &typed, const std::string &typedWhere) {
  setup_ = true;
  std::string code;
  for (const char c : typed) if (c >= '0' && c <= '9') code += c;
  const int epoch = epoch_;
  const auto needs = [this](const std::string &text) { set("needsPair", text), tell(); };
  if (code.size() != 6) return needs("The pairing code has six digits.");
  const auto go = [=](const std::string &address, int port) {
    if (!live(epoch)) return;
    set("connecting", "Pairing…");
    adb_.pair(address, port, code, safe([=](bool ok, const std::string &text) {
      if (!live(epoch)) return;
      if (!ok && mac() && noRoute(text)) return needs(kLan);
      if (!ok) return needs("Pairing didn’t work (" + (lastLine(text).empty() ? "no answer" : lastLine(text)) + "). Try a new code.");
      pairedAt_ = clock_.now(), misses_ = 0;
      setKnown(true);
      set("connecting", "Paired. Connecting…");
      soon(1000, epoch);
    }));
  };
  const std::string where = trimmed(typedWhere);
  const size_t colon = where.find(':');
  if (colon != std::string::npos && colon && where.find_first_not_of("0123456789.") == colon && colon + 1 < where.size() && where.find_first_not_of("0123456789", colon + 1) == std::string::npos)
    go(where.substr(0, colon), int(std::min(1e9, std::atof(where.c_str() + colon + 1))));
  else {
    const std::string own = adbState_["address"].s();
    adb_.mdns(safe([=](const std::vector<adb::Service> &services) {
      if (!live(epoch)) return;
      auto p = pairing_;
      for (const auto &x : services) if (x.pairing && ((!own.empty() && x.address == own) || x.address == address())) { p = x; break; }
      if (!p) return needs("Can’t see the phone’s pairing code screen. Keep it open, or type its address and port.");
      go(address().empty() ? p->address : address(), p->port);
    }));
  }
  tell();
}

// ---- the full app ----

void PhoneBridge::installed(const char *state, const std::string &message, Json words) {
  install_ = Json{{"state", state}, {"message", message}};
  changed();
  if (strcmp(state, "installing")) h_.popup(strcmp(state, "done") ? "home" : "driven", words ? words : Json(message));
}

// Over the phone's TwinDesk: settings and pairing stay (the same app, the same signature). It restarts, so it's given notification
// access, opened and asked back.
void PhoneBridge::install() {
  const char *first = "Set up wireless debugging first.";
  if (serial_.empty() || !here()) return installed("failed", first, Json{{"key", first}});
  const Peer c = *now_;
  const std::string serial = serial_;
  const int epoch = epoch_; // from before the download: another phone may come meanwhile
  installed("installing", "Downloading the Android app…");
  h_.apk(safe([this](double part) {
           install_ = Json{{"state", "installing"}, {"message", "Downloading the Android app… " + std::to_string(int(std::floor(part * 100 + 0.5))) + "%"}};
           changed();
         }),
      safe([=](const std::string &path, const std::string &error) {
        if (!error.empty()) {
          log("full APK: " + error);
          return installed("failed", "Couldn’t install (" + error + ")", Json{{"key", "Couldn’t install ({error})"}, {"vars", Json{{"error", error}}}});
        }
        if (serial_ != serial) return installed("failed", first, Json{{"key", first}}); // the phone went meanwhile
        installing(epoch, serial, c, path);
      }));
}

void PhoneBridge::installing(int epoch, const std::string &serial, const Peer &c, const std::string &apk) {
  const auto other = [=] { return alone() && (!live(epoch) || serial_ != serial); };
  installed("installing", "Installing on " + c.name + "…");
  adb_.run({"-s", serial, "install", "-r", apk}, 180000, safe([=](const Adb::Result &r) {
    if (other()) return;
    const std::string text = trimmed(r.out + r.err);
    if (text.find("Success") == std::string::npos) {
      const bool refused = text.find("INSTALL_FAILED_USER_RESTRICTED") != std::string::npos, none = lastLine(text).empty();
      const std::string why = refused ? "The phone refused: allow “Install via USB” in Developer options (Xiaomi), then try again." : none ? "no answer" : lastLine(text);
      return installed("failed", "Couldn’t install (" + why + ")", Json{{"key", "Couldn’t install ({error})"}, {"vars", Json{{"error", refused || none ? Json{{"key", why}} : Json(why)}}}});
    }
    const std::string part = o_.app + "/com.twindesk.android.";
    shell(serial, "cmd notification allow_listener " + part + "NotifListener", 8000, safe([=](const Adb::Result &) {
      if (other()) return;
      shell(serial, "am start -n " + part + "HomeActivity 2>&1 | grep -q Error && am start -n " + part + "MainActivity", 8000, safe([=](const Adb::Result &) {
        if (other()) return;
        const char *done = "Installed. The phone’s notifications can show here now.";
        installed("done", done, Json{{"key", done}});
        clock_.after(3000, safe([=] { if (live(epoch)) h_.connect(c.id); }));
      }));
    }));
  }));
}

// Its notification access is on, but Android doesn't run TwinDesk's listener (HyperOS after each restart): given again, as switching it
// off and on in Settings does. Not one the person turned off.
void PhoneBridge::unbound() {
  if (unboundTimer_ || !js::truthy(info_["unbound"])) return;
  unboundTimer_ = clock_.after(20000, safe([this] {
    unboundTimer_ = 0;
    if (!js::truthy(info_["unbound"]) || serial_.empty() || !ready()) return; // looked at again when that changes
    const auto was = givenAgain_.find(serial_);
    if (was != givenAgain_.end() && clock_.now() - was->second < 600000) return;
    givenAgain_[serial_] = clock_.now();
    log("notification access is on but not running: giving it again");
    const std::string part = o_.app + "/com.twindesk.android.NotifListener";
    // One command on the phone: never left off by a connection that drops in between.
    shell(serial_, "cmd notification disallow_listener " + part + "; cmd notification allow_listener " + part, 8000, [](const Adb::Result &) {});
  }));
}

} // namespace td
