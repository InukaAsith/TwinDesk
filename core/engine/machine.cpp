// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Full KVM, System-wide (docs/full-kvm.md): the machine node, shared/fullkvm/headless.js with electron-stub.js, Linux and Windows alike. The service
// starts it while nobody is signed in (Linux: kvmservice.h, as the unprivileged `twindesk` account; Windows: TwinDeskFullKvmNode, as LOCAL SERVICE)
// and stops it when someone signs in: their app takes the port and the mesh back. It is this computer as the others know it: System-wide copied the
// person's certificate, device id, pairings and layout to the machine folder. Discovery, the links, our server, the shared layout and the mouse and
// keyboard through the service's helper, which is ours while we run. Nobody can compare a code here: new pairings are refused. No clipboard, files,
// screens or sound: only the mouse and keyboard, and Biometric unlock's messages.
//   TWINDESK_MACHINE_DIR=/var/lib/twindesk TWINDESK_KVM_SOCK=/run/twindesk/kvm.sock twindesk-machine
#include "appseveral.h"
#include "crypto.h"
#include "identity.h"
#include "kvminput.h"
#include "pairsync.h"
#include "places.h"
#include "settings.h"
#include "svclink.h"
#include "unlockhost.h"
#include <csignal>
#include <iostream>
#ifdef _WIN32
#include "windows/text.h"
#else
#include <sys/signalfd.h>
#include <unistd.h>
#endif

namespace td {
namespace {

namespace fs = std::filesystem;
#ifdef _WIN32
constexpr bool kWin = true;
#else
constexpr bool kWin = false;
#endif

std::string env(const char *name, const std::string &other) {
  const char *v = getenv(name);
  return v && *v ? v : other;
}
std::string hostName() {
#ifdef _WIN32
  wchar_t b[256];
  DWORD n = 256;
  return GetComputerNameExW(ComputerNameDnsHostname, b, &n) ? narrow({b, n}) : "PC";
#else
  char b[256] = "computer";
  gethostname(b, sizeof b - 1);
  return b;
#endif
}
void log(const std::string &s) { std::cout << ("[machine] " + s + "\n") << std::flush; } // the service's journal

// Linux: the kernel's own, connected outputs and their first (preferred) mode, side by side in name order: no display server is ours. Else the app's
// own when System-wide was turned on (fullkvm-displays.json, fullkvm.cpp).
Json monitors(const fs::path &dir) {
  Json l = Json::List{};
  const auto add = [&l](const std::string &id, const Json &x, const Json &y, const Json &w, const Json &h, const Json &scale, const std::string &name) {
    l.push(Json{{"id", id}, {"x", x}, {"y", y}, {"w", w}, {"h", h}, {"scale", scale}, {"primary", l.list().empty()}, {"name", name}});
  };
#ifndef _WIN32
  const fs::path drm = env("TWINDESK_DRM", "/sys/class/drm"); // another one only in tests
  std::vector<std::string> names;
  std::error_code e;
  for (fs::directory_iterator it(drm, e), end; !e && it != end; it.increment(e)) names.push_back(it->path().filename().string());
  std::sort(names.begin(), names.end());
  int x = 0;
  for (const std::string &n : names) {
    size_t k = 4;
    while (k < n.size() && isdigit(uint8_t(n[k]))) k++;
    if (n.rfind("card", 0) || k == 4 || k == n.size() || n[k] != '-') continue;
    std::string s = places::read(drm / n / "status");
    s.erase(s.find_last_not_of(" \t\r\n") + 1);
    int w = 0, h = 0;
    if (s != "connected" || sscanf(places::read(drm / n / "modes").c_str(), "%5dx%5d", &w, &h) != 2 || w < 0 || h < 0) continue;
    add(std::to_string(l.list().size() + 1), x, 0, w, h, 1, n), x += w;
  }
  if (!l.list().empty()) return normalizeDisplays(l);
#endif
  const Json kept = Store(dir).read("fullkvm-displays.json", Json());
  int n = 0;
  for (const Json &d : kept.list()) {
    const Json &b = d["bounds"];
    n++, add(js::truthy(d["id"]) ? js::str(d["id"]) : std::to_string(n), b["x"], b["y"], b["width"], b["height"], js::truthy(d["scaleFactor"]) ? d["scaleFactor"] : Json(1), js::truthy(d["label"]) ? js::str(d["label"]) : "screen");
  }
  if (!n) add("1", 0, 0, 1920, 1080, 1, "screen");
  return normalizeDisplays(l);
}

// The service's helper, as the crossing knows a helper.
class ServiceHelper final : public Helper {
public:
  ServiceHelper(Loop &loop, Options o, const std::string &where, const Json &screens) : Helper(loop, o), svc_(loop, SvcLink::real(loop, where, o.log)) {
    svc_.onReady = [this, screens] {
      if (!kWin) { // Linux's is told the monitors (the uinput backend can't ask); Windows' asks Windows
        std::string list;
        for (const Json &d : screens.list()) list += (list.empty() ? "" : ";") + js::str(d["x"]) + "," + js::str(d["y"]) + "," + js::str(d["w"]) + "," + js::str(d["h"]) + (list.empty() ? ",1" : ",0");
        svc_.send("screens", Json{{"list", list}});
      }
      ready();
    };
    svc_.onEvent = [this](const std::string &name, const Json &m) { event(name, m); };
    svc_.onExit = [this] {
      const auto l = onExit;
      for (const auto &fn : l) fn();
    };
  }
  void start() override { svc_.start(); }
  void stop() override { svc_.stop(); }
  bool running() const override { return svc_.connected(); }
  bool send(const std::string &cmd, Json args) override { return svc_.send(cmd, std::move(args)); }
  void request(const std::string &cmd, Json args, Reply done, int ms) override { svc_.request(cmd, std::move(args), std::move(done), ms); }

private:
  SvcLink svc_;
};

class Machine {
public:
  Machine(Loop &loop, const fs::path &dir) : loop_(loop), dir_(dir), store_(dir), quiet_(loop) {
    settings_ = settings::normalize(store_.read("settings.json", Json()), kWin);
    device_ = store_.read("device.json", Json());
    if (device_["id"].kind() != Json::String) device_ = Json{{"id", randomHex(16)}}, store_.write("device.json", device_);
    name_ = hostName();
    log(name_ + " (" + id() + ") at the login screen");
#ifdef _WIN32
    // No sealing: the machine folder is the service's own, and System-wide wrote the certificate's passphrase there unsealed.
    const auto none = [](const std::string &) -> Safe::Bytes { return std::nullopt; };
    Safe safe({Safe::Kind::Windows, {}, none, none, dir / "Local State"});
    me_ = Identity::load(dir, safe); // the person's certificate: the same computer to the others
#else
    me_ = Identity::load(dir);
#endif
    if (!me_.note.empty()) log(me_.note);
    const ports::Set at = ports::of(settings_["app"]);

    Consent::Options c;
    c.features = pairFeatures(false), c.settings = [this]() -> Json & { return settings_; };
    c.selected = [] { return std::string(); }; // each device by its own saved pair
    c.send = [](const std::string &, const Json &) {}, c.save = [] {};
    consent_ = std::make_unique<Consent>(std::move(c));
    crossing();
    mesh(at);
    unlocking();

    Discovery::Options d;
    d.id = id(), d.name = name_, d.fp = me_.fp, d.port = at.tcp, d.ports = at, d.win = kWin, d.log = log;
    discovery_ = std::make_unique<Discovery>(loop_, d);
    discovery_->start();
    if (at.one) mesh_->server().onePort();
    mesh_->start();
    known();
    kvm_->start();
  }
  ~Machine() {
    loop_.cancel(lineTimer_);
    unlock_.reset();
    discovery_.reset();
    const auto k = std::move(kvm_); // what the sessions say as they end is for nobody
    mesh_.reset();
  }
  // The pointer goes home, the others hear of it, and that's it.
  void quit() {
    if (std::exchange(quitting_, true)) return;
    log("someone signed in: handing over");
    kvm_->mesh([](MeshKvm &k, LayoutSync &) { k.home(); }); // the driver hears of it: nothing is left here for its hands
    kvm_->shutdown([] {});
    loop_.after(300, [this] { loop_.stop(); });
  }

private:
  std::string id() const { return device_["id"].s(); }

  void crossing() {
    KvmInput::Options o;
    o.os = kWin ? MeshKvm::Win : MeshKvm::Linux, o.self = id();
    o.settings = Json{{"kvm", settings_["kvm"]}, {"keys", settings_["keys"]}, {"files", settings_["files"]}};
    const Json m = store_.read("multi.json", Json());
    o.settings.ref("kvm").set("edges", m["kvm"]["edges"]), o.settings.set("layout", m["layout"]), o.settings.set("layoutDisplays", m["layoutDisplays"]);
    o.displays = monitors(dir_);
    o.helper.log = log;
    o.makeHelper = [where = SvcLink::where(), screens = o.displays](Loop &loop, Helper::Options h) -> std::unique_ptr<Helper> { return std::make_unique<ServiceHelper>(loop, std::move(h), where, screens); };
    KvmInput::Hooks h;
    h.send = [this](const std::string &to, const Json &x) { if (mesh_) mesh_->hub().send(to, x); };
    h.save = [this](const std::string &section, const Json &v) {
      if (!mesh_) return;
      if (section != "kvm") return mesh_->keep(section.c_str(), v);
      mesh_->keep("kvm", Json{{"edges", v["edges"]}});
      Json x = v;
      x.erase("edges"), settings_.set("kvm", x), store_.write("settings.json", settings_);
    };
    h.select = [this](const std::string &x) { if (mesh_) mesh_->hub().select(x); };
    h.busy = [this](const std::string &x, bool on) { if (mesh_) mesh_->hub().setBusy(x, on ? std::optional<bool>(true) : std::nullopt); };
    h.event = [this](const std::string &name, const Json &x) { if (unlock_) unlock_->service(name, x); };
    h.helper = [this](bool on, const std::string &) {
      if (quitting_) return;
      service_ = on;
      if (on) log("the mouse and keyboard are ours");
      if (unlock_) unlock_->refresh();
    };
    h.where = [](KvmInput::Mode mode, KvmInput::Mode) { log(std::string("mouse and keyboard: ") + (mode == MeshKvm::Home ? "home" : mode == MeshKvm::Driving ? "driving" : "driven")); };
    h.log = log;
    kvm_ = std::make_unique<KvmInput>(loop_, std::move(o), std::move(h));
  }

  void mesh(const ports::Set &at) {
    AppSeveral::Options o;
    o.id = id(), o.name = name_, o.key = me_.keyPem, o.cert = me_.certPem, o.fp = me_.fp, o.port = at.tcp, o.win = kWin, o.bare = true;
    AppSeveral::Hooks h;
    h.change = [this] { changed(); };
    h.request = [this] {
      loop_.post([this] {
        if (!mesh_ || quitting_) return;
        log("a pairing request at the login screen: refused");
        mesh_->pairing().respond(false);
      });
    };
    h.requestDone = [] {};
    h.qr = [](const Json &) { return false; };
    h.log = log;
    h.listenError = [](const std::string &e) { log("the port: " + e + " - again in 2 s"); }; // the person's TwinDesk may hold it for a moment
    h.listening = [this, port = at.tcp] { log("listening on " + std::to_string(port)); };
    h.resolve = [this](const std::string &x) { return discovery_ ? discovery_->get(x) : Json(); };
    h.addresses = [] {
      std::vector<std::string> l;
      for (const Iface &i : Ifaces::list()) l.push_back(i.address);
      return l;
    };
    h.fx2 = [] { return false; };
    h.fx2Port = [] { return 0; };
    h.lane = [this](Json &field) { return kvm_->lane(field); };
    h.offer = [this](const Json &il, const std::string &ip, Json &field) { return kvm_->offer(il, ip, field); };
    h.accept = [this](const LanePtr &l, const Json &il, const std::string &ip) { return kvm_->accept(l, il, ip); };
    h.up = [this](const AppPeer &c, bool speaks, LanePtr lane) {
      speaks_[c.deviceId] = speaks;
      known(), lines();
      MeshKvm::Peer p;
      p.id = c.deviceId, p.name = c.name, p.os = c.os, p.ble = c.ble, p.mesh = speaks, p.dialled = c.host, p.lane = std::move(lane);
      kvm_->up(std::move(p));
      unlock_->welcome(c.deviceId);
    };
    h.down = [this](const std::string &x, const std::string &) {
      if (!kvm_) return; // we're ending
      kvm_->down(x), known(), lines();
      unlock_->closed(x);
    };
    h.selected = [this](const std::string &x) { if (kvm_) kvm_->mesh([&](MeshKvm &k, LayoutSync &) { k.selected(x); }); };
    h.transport = [this](const std::string &x) {
      const auto c = mesh_->peer(x);
      if (c && kvm_) kvm_->mesh([&](MeshKvm &k, LayoutSync &) { k.transport(x, c->ble); });
    };
    h.message = [this](const std::string &from, const Json &m, const void *) {
      if (!kvm_) return;
      line(from);
      const std::string t = m["t"].s();
      if (t.rfind("kvm.", 0) == 0 || t.rfind("k.", 0) == 0 || t == "drag.policy" || t == "layout" || t == "layout.displays") kvm_->message(m, from);
      else if (UnlockHost::mine(t)) unlock_->took(t, m, from);
    };
    mesh_ = std::make_unique<AppSeveral>(loop_, quiet_, store_, std::move(o), std::move(h));
  }

  // Biometric unlock: a phone connected here signs in its person (pam_twindesk, the credential provider). Who may: the login screen has no mesh
  // manager list to check, so a computer unlocks here only when the person allowed computers.
  void unlocking() {
    UnlockHost::Hooks h;
    h.peers = [this] {
      std::vector<UnlockHost::Peer> l;
      for (const std::string &x : mesh_->ids()) if (const auto c = mesh_->peer(x)) l.push_back({c->deviceId, c->name, c->os, c->address, c->os == "android" || c->os == "ios", c->ble});
      return l;
    };
    h.send = [this](const std::string &to, const Json &m) { return mesh_->hub().send(to, m); };
    h.name = [this] { return name_; };
    const auto on = [this](const char *k) { return [this, k] { return settings_["fullkvm"][k].yes(); }; };
    h.on = on("unlock"), h.asks = on("unlockAsk"), h.phones = on("unlockPhones"), h.computers = on("unlockComputers");
    h.several = true, h.wrap = kWin;
    h.connected = [this] { return service_; };
    h.tell = [this](const std::string &cmd, Json a) { kvm_->helper(cmd, std::move(a)); };
    h.ask = [this](const std::string &cmd, Json a, int ms, std::function<void(const std::string &, const Json &)> done) { kvm_->request(cmd, std::move(a), std::move(done), ms); };
    h.user = [] { return std::string(); };
    h.push = [] {};
    h.log = log;
    unlock_ = std::make_unique<UnlockHost>(loop_, std::move(h));
  }

  void changed() {
    if (!mesh_ || !kvm_) return;
    known();
    std::string on;
    const Json peers = mesh_->hub().peers();
    for (const Json &p : peers.list()) if (p["connected"].yes()) on += (on.empty() ? "" : ", ") + (p["name"].s().empty() ? p["id"].s() : p["name"].s());
    if (told_ && on == *told_) return;
    told_ = on, log("connected: " + (on.empty() ? "nobody" : on));
  }
  // What the crossing knows of each device: told again when it's not as it was.
  void known() {
    KvmInput::State s;
    std::string sum;
    const Json peers = mesh_->hub().peers(true);
    for (const Json &p : peers.list()) {
      const std::string x = p["id"].s(), os = p["os"].s();
      KvmInput::Device &d = s.devices[x];
      const auto m = speaks_.find(x);
      d.connected = p["connected"].yes(), d.online = d.connected || p["state"].is("via"), d.endsChain = os == "android" || os == "ios";
      d.mesh = m == speaks_.end() || m->second;
      d.out = consent_->get(x, "cursor", "out"), d.in = consent_->get(x, "cursor", "in");
      sum += x;
      for (const bool b : {d.connected, d.online, d.endsChain, d.mesh, d.out, d.in}) sum += b ? '1' : '0';
      sum += '\n';
    }
    if (sum != sum_) sum_ = sum, kvm_->know(std::move(s));
  }
  void line(const std::string &x) {
    auto &l = lines_[x];
    if (!l) l = kvm_->line(x);
    l->heard = double(mesh_->lastRx(x)), l->queued = double(mesh_->buffered(x));
  }
  void lines() {
    loop_.cancel(lineTimer_), lineTimer_ = 0;
    const auto l = mesh_->ids();
    for (const std::string &x : l) line(x);
    if (!l.empty()) lineTimer_ = loop_.after(200, [this] { lineTimer_ = 0, lines(); });
  }

  Loop &loop_;
  const fs::path dir_;
  const Store store_;
  Quiet quiet_;
  Json settings_, device_;
  std::string name_, sum_;
  Identity me_;
  bool service_ = false, quitting_ = false;
  std::optional<std::string> told_;
  int lineTimer_ = 0;
  std::map<std::string, bool> speaks_;
  std::map<std::string, std::shared_ptr<KvmInput::Line>> lines_;
  std::unique_ptr<Consent> consent_;
  std::unique_ptr<Discovery> discovery_;
  std::unique_ptr<KvmInput> kvm_;
  std::unique_ptr<AppSeveral> mesh_;
  std::unique_ptr<UnlockHost> unlock_;
};

} // namespace
} // namespace td

int main() try {
#ifdef _WIN32
  const auto dir = td::fs::u8path(td::env("TWINDESK_MACHINE_DIR", td::env("ProgramData", "C:\\ProgramData") + "\\TwinDesk\\machine"));
  td::Loop loop;
  td::Machine machine(loop, dir);
  loop.run(); // the service ends it
#else
  const auto dir = td::fs::u8path(td::env("TWINDESK_MACHINE_DIR", "/var/lib/twindesk"));
  sigset_t told;
  sigemptyset(&told), sigaddset(&told, SIGTERM), sigaddset(&told, SIGINT);
  sigprocmask(SIG_BLOCK, &told, nullptr); // before the loop: every thread keeps it
  signal(SIGPIPE, SIG_IGN);
  const int fd = signalfd(-1, &told, SFD_CLOEXEC | SFD_NONBLOCK);
  td::Loop loop;
  {
    td::Machine machine(loop, dir);
    loop.watch(fd, false, [&](bool, bool) {
      signalfd_siginfo s;
      while (read(fd, &s, sizeof s) == ssize_t(sizeof s)) machine.quit();
    });
    loop.run();
  }
  loop.unwatch(fd);
#endif
  return 0;
} catch (const std::exception &e) {
  std::cerr << "[machine] " << e.what() << std::endl;
  return 1;
}
