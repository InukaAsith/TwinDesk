// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk without Node.js: the engine behind the window. The window (core/shell) starts this in Node's place and shows
// today's pages; they get the same state (main.js buildState) and call the same names (ipc.js). What a page asks for that
// isn't here yet is written to the log once, and shown as it is when it's off (page-state.json).
//   twindesk-engine <app folder> [--user-data-dir=<folder>] [--hidden]
#include "appmac.h"
#include "deckhost.h"
#include "appmacpage.h"
#include "appmacspaces.h"
#ifdef __APPLE__
#include "appmacfileswire.h"
#include "appmachelper.h"
#include "appmacsystem.h"
#include "appmacendpoints.h"
#endif
#include "appmacdock.h"
#include "appmaclink.h"
#include "appmacown.h"
#include "appplays.h"
#include "appseveral.h"
#include "appshelf.h"
#include "appsystem.h"
#include "apptools.h"
#include "devlocal.h"
#include "perf.h"
#include "appflick.h"
#include "apphud.h"
#include "btaudio.h"
#include "clipact.h"
#include "modules.h"
#include "ownsound.h"
#include "appfullkvm.h"
#include "appprogress.h"
#include "appandroid.h"
#include "appguard.h"
#include "apppcapps.h"
#include "apprezume.h"
#include "appmeshmgr.h"
#include "appmacapps.h"
#include "apppeerapps.h"
#include "appsysapps.h"
#include "appcable.h"
#include "appmic.h"
#include "tailturn.h"
#include "textfield.h"
#include "plugwatch.h"
#include "appcam.h"
#include "phonemount.h"
#include "phonephoto.h"
#include "appapi.h"
#include "appdebug.h"
#include "applog.h"
#include "appiphone.h"
#include "appnear.h"
#include "appnotifs.h"
#include "apppairs.h"
#include "appremote.h"
#include "apphand.h"
#include "appweb.h"
#include "appplug.h"
#include "startlogin.h"
#include "pluglook.h"
#include "plugrun.h"
#include "appphone.h"
#include "chats.h"
#include "history.h"
#include "board.h"
#include "clip.h"
#include "clipone.h"
#include "crypto.h"
#include "deckhere.h"
#include "discovery.h"
#include "lanaddrs.h"
#include "drivehost.h"
#include "enginesview.h"
#include "fclip.h"
#include "fetch.h"
#include "helper.h"
#include "identity.h"
#include "filebox.h"
#include "fm.h"
#include "js.h"
#include "kvminput.h"
#include "layoutsync.h"
#include "link.h"
#include "loopback.h"
#include "pastefiles.h"
#include "relay.h"
#include "remoteinput.h"
#include "role.h"
#include "screens.h"
#include "screenset.h"
#include "vdd_linux.h"
#include "vddwin.h"
#include "server.h"
#include "settings.h"
#include "sound.h"
#include "soundmesh.h"
#include "soundlocal.h"
#include "selfupdate.h"
#include "updates.h"
#include "uri.h"
#include "watchdog.h"
#include "window.h"
#ifdef __linux__
#include <malloc.h>
#elif defined(__APPLE__)
#include <malloc/malloc.h>
#endif
#include <ctime>
#include <fstream>
#include <iostream>
#include <sstream>
#ifdef _WIN32
#include "windows/console.h"
#include "windows/text.h"
#endif

using namespace td;
namespace fs = std::filesystem;

namespace {

#ifdef _WIN32
constexpr bool kWin = true, kMac = false;
const char *const kExe = ".exe", *const kOs = "win", *const kWord = "PC";
#elif defined(__APPLE__) || defined(TD_TEST_MAC_FILES)
constexpr bool kWin = false, kMac = true;
const char *const kExe = "", *const kOs = "mac", *const kWord = "Mac";
#else
constexpr bool kWin = false, kMac = false;
const char *const kExe = "", *const kOs = "linux", *const kWord = "computer";
#endif
#if defined(__aarch64__) || defined(_M_ARM64)
const char *const kArch = "arm64", *const kArchName = kMac ? "Apple silicon (arm64)" : "64-bit ARM (arm64)";
#else
const char *const kArch = "x64", *const kArchName = "64-bit Intel/AMD (x64)";
#endif
// A release is TwinDesk itself: its name, ports and settings folder, in place of the one before. A build that isn't packed as
// one (no "release" beside its package.json) has its own, beside a TwinDesk that's installed.
bool gRelease = false;
const char *name() { return gRelease ? "TwinDesk" : "TwinDesk 4 Test"; }

std::string slurp(const fs::path &p) {
  std::ifstream f(p, std::ios::binary);
  if (!f) throw std::runtime_error("missing: " + p.u8string());
  return {std::istreambuf_iterator<char>(f), {}};
}
std::string lower(std::string s) {
  std::transform(s.begin(), s.end(), s.begin(), [](uint8_t c) { return char(tolower(c)); });
  return s;
}
std::string hostName() {
#ifdef _WIN32
  wchar_t b[256];
  DWORD n = 256;
  return GetComputerNameExW(ComputerNameDnsHostname, b, &n) ? narrow({b, n}) : "PC";
#elif defined(__APPLE__)
  return mac::hostName();
#else
  char b[256] = "computer";
  gethostname(b, sizeof b - 1);
  return b;
#endif
}
fs::path dataFolder() {
  const char *const kFolder = gRelease ? "MacShare" : name(); // its name before TwinDesk, where everything is kept
#ifdef _WIN32
  wchar_t b[32768];
  return fs::path(std::wstring(b, GetEnvironmentVariableW(L"APPDATA", b, 32768))) / kFolder;
#elif defined(__APPLE__)
  return mac::dataFolder(kFolder);
#else
  const char *x = getenv("XDG_CONFIG_HOME"), *h = getenv("HOME");
  return x && *x ? fs::path(x) / kFolder : fs::path(h ? h : ".") / ".config" / kFolder;
#endif
}
#ifdef _WIN32
int windowsBuild() {
  using Get = LONG(WINAPI *)(OSVERSIONINFOW *);
  OSVERSIONINFOW v{};
  v.dwOSVersionInfoSize = sizeof v;
  if (const auto get = reinterpret_cast<Get>(reinterpret_cast<void *>(GetProcAddress(GetModuleHandleW(L"ntdll.dll"), "RtlGetVersion")))) get(&v);
  return int(v.dwBuildNumber);
}
#endif
std::string systemName() {
#ifdef _WIN32
  return std::string(windowsBuild() >= 22000 ? "Windows 11" : "Windows 10") + " (" + std::to_string(windowsBuild()) + ")";
#elif defined(__APPLE__)
  return mac::systemName();
#else
  return "Linux";
#endif
}

class App {
public:
  App(Loop &loop, fs::path app, fs::path data, bool hidden, Json args) : loop_(loop), app_(std::move(app)), data_(std::move(data)), store_(data_), several_(AppSeveral::on(store_)), hidden_(hidden), args_(std::move(args)) {
    fs::create_directories(data_ / "logs");
    AppLog::Options o;
    o.terminal = [](const std::string &l) { std::cout << l << std::endl; };
    log_ = std::make_unique<AppLog>(data_ / "logs", std::move(o));
    version_ = parsed(app_ / "package.json")["version"].s();
    base_ = parsed(app_ / ".." / "core" / "engine" / "page-state.json");
    const Json first = gRelease ? Json() : Json{{"app", Json{{"tcpPort", 47820}, {"udpPort", 47821}}}};
#ifdef __APPLE__
    settings_ = macSettings_.open(store_.read("settings.json", first));
    if (macSettings_.file()["macId"].s().empty()) macSettings_.file().set("macId", mac::newId()), store_.write("settings.json", macSettings_.file());
    device_ = Json{{"id", macSettings_.file()["macId"]}};
#else
    settings_ = settings::normalize(store_.read("settings.json", first), kWin);
    offAtStart_ = modules::clean(settings_["modules"])["off"];
    hwAtStart_ = !store_.read("encoder.json", Json())["hw"].is(false);
#ifdef _WIN32
    if (!hwAtStart_) _putenv_s("TWINDESK_SOFTWARE_ENCODER", "1"); // tdscreen's
#endif
    device_ = store_.read("device.json", Json());
    if (device_["id"].s().empty()) device_ = Json{{"id", randomHex(16)}}, store_.write("device.json", device_);
#endif
    device_.set("name", hostName());
  }

  void crashed(const std::string &why) { log_->crash("uncaughtException", why); }
  int run(const std::string &from) {
    window_ = std::make_unique<WindowPipe>(loop_, [this](const Json &m) { said(m); }, [this] { loop_.stop(); });
#ifdef _WIN32
    const int pid = int(GetCurrentProcessId());
#else
    const int pid = int(getpid());
#endif
    sys_ = window_->ask("hello", Json{{"name", name()}, {"pid", pid}});
    window_->send("data", Json{{"dir", data_.u8string()}});
    if (!window_->ask("lock", Json{{"name", data_.u8string()}, {"argv", args_}, {"cwd", ""}, {"data", Json()}})) return log_->handover({}), bye(0);
    const Here here(data_);
    window_->send("theme", Json{{"v", settings_["ui"]["theme"].s()}});
#ifdef __APPLE__ // mac/drop.js: os.homedir() and these names
    const std::string home = getenv("HOME") ? getenv("HOME") : "/";
    downloads_ = places::join(home, "Downloads"), desktop_ = places::join(home, "Desktop");
#else
    downloads_ = window_->ask("folder", Json{{"name", "downloads"}}).s();
    desktop_ = window_->ask("folder", Json{{"name", "desktop"}}).s();
#endif
    window_->listen();
    log_->started(version_);
    if (!from.empty()) log(from);
    Watchdog::Options w;
    w.command = {self()};
    for (const Json &a : selfArgs()) w.command.push_back(a.s());
    watchdog_ = std::make_unique<Watchdog>(loop_, *log_, std::move(w));
    log("TwinDesk " + version_ + " without Node.js, " + systemName() + ". Its things: " + data_.u8string());
    {
      words_ = Words((app_ / ".." / "shared" / "lang").u8string(), Words::pick(settings_["ui"]["language"].s(), sys_["locale"].s())); // before any part: some name things as they're made
      const Quit end{*this}; // whatever happens, and while the window still listens: its parts have their own there
      start();
      system();
      if (!hidden_) open();
      hand_->started(args_);
      loop_.run();
    }
    return bye(0);
  }

private:
  struct Quit {
    App &a;
    ~Quit() { a.stop(); }
  };

  // What TwinDesk 3 leaves in its folder while it runs, as Chromium does: the twindesk command (a plugin) goes by it to
  // leave the settings alone. Windows: a file held open, gone with us however we end. Else: a link named after us.
  struct Here {
#ifdef _WIN32
    explicit Here(const fs::path &dir) : file(CreateFileW((dir / L"lockfile").c_str(), GENERIC_WRITE, FILE_SHARE_READ, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_DELETE_ON_CLOSE, nullptr)) {}
    ~Here() { if (file != INVALID_HANDLE_VALUE) CloseHandle(file); }
    HANDLE file;
#else
    explicit Here(const fs::path &dir) : file(dir / "SingletonLock"), name("twindesk-" + std::to_string(getpid())) {
      std::error_code e;
      fs::remove(file, e), fs::create_symlink(name, file, e);
    }
    ~Here() {
      std::error_code e;
      if (fs::read_symlink(file, e) == name) fs::remove(file, e);
    }
    fs::path file, name;
#endif
    Here(const Here &) = delete;
  };

  static Json parsed(const fs::path &p) {
    Json v;
    if (!Json::parse(slurp(p), v)) throw std::runtime_error("broken: " + p.u8string());
    return v;
  }
  void log(const std::string &s) { log_->say(s); }
  int bye(int code) {
    window_->send("bye", Json{{"code", code}, {"again", !next_.empty() ? Json{{"exe", next_}, {"args", Json::List{}}} : again_ ? Json{{"exe", self()}, {"args", selfArgs()}} : Json()}});
    window_.reset(); // it's out
    return code;
  }
  static std::string self() {
    const char *e = getenv("TWINDESK_SHELL");
    return e ? e : "";
  }

  static Json::List selfArgs() {
    Json::List l;
    if (const char *e = getenv("TWINDESK_SHELL_APP")) l.push_back(std::string("--app=") + e);
    if (const char *e = getenv("TWINDESK_SHELL_ENGINE")) l.push_back(std::string("--engine=") + e);
    return l;
  }

  // ---- the engine: this computer is the one others come to ----

  using Peer = AppPeer;
  SessionPtr guest() const { return server_ && server_->current && server_->current->authed ? std::static_pointer_cast<Session>(server_->current) : nullptr; }
  // The helper that watches several sides, with several devices; where it isn't built, the other watches the first of them.
  fs::path helperAt(const fs::path &dir, const std::string &name, const char *ext) const {
    std::error_code e;
    const fs::path multi = dir / (name + "-multi" + ext);
    return several_ && fs::exists(multi, e) ? multi : dir / (name + ext);
  }
  // One device at a time, or several (several_: mesh_ has them all): then this is the one that's selected, whose pages show.
  std::optional<Peer> now() const {
    if (several_) return mesh_ ? mesh_->peer(mesh_->hub().selectedId()) : std::nullopt;
    if (const SessionPtr c = guest()) return Peer{c->deviceId, c->name, c->os.empty() ? "win" : c->os, c->address, c->fx, "", true, c->ble, c->tds, c->rtt, c->fx2, 0};
    if (!link_ || !link_->authed()) return {};
    Peer p = there_;
    const Json &k = link_->pairing();
    p.deviceId = k["macId"].s(), p.name = k["macName"].s(), p.os = k["os"].s().empty() ? "mac" : k["os"].s(), p.fp = k["fp"].s();
    p.ble = link_->ble(), p.rtt = link_->status().rtt;
    if (const auto w = link_->socket()) p.address = w->address, p.port = w->port;
    return p;
  }
  std::optional<Peer> who(const std::string &id) const { return !several_ ? now() : mesh_ ? mesh_->peer(id) : std::nullopt; }
  std::vector<std::string> ids() const { // the connected ones, the selected one first
    if (several_) return mesh_ ? mesh_->ids() : std::vector<std::string>{};
    const auto c = now();
    return c ? std::vector<std::string>{c->deviceId} : std::vector<std::string>{};
  }
  std::vector<Peer> all() const {
    std::vector<Peer> l;
    for (const std::string &id : ids()) if (auto c = who(id)) l.push_back(std::move(*c));
    return l;
  }
  void outside() {
    AppHand::Hooks h;
    h.command = [this](const Json &argv) { return plug_ && plug_->argv(argv); };
    h.t = [this](const std::string &key, const Json &vars) { return words_(key, vars); };
    h.popup = [this](const char *kind, const Json &text, const Json &sub) { hud_->show(kind, text, sub); };
    h.me = [this] { return device_["name"].s(); };
    h.received = [this] { return box_->folder(); };
    h.redirect = [this](const std::string &dir, int64_t until) { box_->redirect(dir, until); };
    h.sending = [this](const std::string &id) -> FileSender & { return box_->sending(id); };
    h.name = [this](const std::string &id) {
      if (several_ && !id.empty()) return known(id)["name"].s();
      const auto c = now();
      return c ? c->name : thePeer(link_ ? link_->snapshot()["paired"] : Json(), guests())["name"].s();
    };
    h.connected = [this](const std::string &id) { return id.empty() ? bool(now()) : bool(who(id)); };
    h.addresses = [this] { return addresses(); };
    h.open = [this](const std::string &tab) { open(tab); };
    h.page = [this](const char *channel, const Json &v) { loaded_ ? page(channel, v) : void(phoneLink_ = v); };
    h.window = [this] { return win_; };
    h.share = [this](const std::string &dir) { if (drive_) drive_->ask(dir); };
    h.link = [this](const Json &argv) { return notifs_ && notifs_->link(argv); };
    h.macApp = [this](const std::string &id) { openMacApp(id); };
    h.phoneApp = [this](const std::string &pkg) {
      const auto c = phoneNow();
      if (!c || !c->android() || (droid().ready().empty() && !c->ble)) return false;
      const Json l = droid().assets()["apps"];
      std::string name;
      for (const Json &x : l.list()) if (x["id"].is(pkg)) name = x["name"].s();
      droid().call("phoneOpenApp", Json(Json::List{Json{{"id", pkg}, {"name", name}}}));
      return true;
    };
    h.nearPhone = [this] {
      const auto c = phoneNow();
      if ((c && phoneOs(c->os)) || connecting_ || !discovery_) return;
      const Json l = guests();
      for (const Json &p : l.list()) if (phoneOs(p["os"].s()) && ((cable_ && throughCable(p["id"].s())) || discovery_->get(p["id"].s()))) return connectPhone(p["id"].s());
    };
    h.phone = [this](const Json &m) { if (const auto c = phoneNow()) to(c->deviceId, m); };
    h.phoneOn = [this] { const auto c = phoneNow(); return c && c->android(); };
    h.several = several_;
#ifdef _WIN32
    h.launcher = {self()};
    if (const char *exe = getenv("PORTABLE_EXECUTABLE_FILE"); exe && *exe) h.launcher = {exe}; // not the copy it unpacked this run
    h.build = windowsBuild();
#else
    h.launcher = startlogin::command(self());
    h.launcher.pop_back(); // --hidden
#endif
    if (h.launcher[0] == self()) for (const Json &a : selfArgs()) h.launcher.push_back(a.s());
    hand_ = std::make_unique<AppHand>(part(), std::move(h));
  }
  static bool phoneOs(const std::string &os) { return os == "android" || os == "ios"; }
  std::optional<Peer> phoneNow() const { return several_ ? who(active()) : now(); } // the active phone; one at a time: whoever is here
  bool to(const std::string &id, const Json &m) {
    if (!several_) return now() ? tell(m), true : false;
    if (!mesh_ || !mesh_->hub().connected(id)) return false;
    if (id == mesh_->hub().selectedId()) return tell(m), true;
    return mesh_->hub().send(id, m);
  }
  int port() const { return several_ ? mesh_ ? mesh_->server().port() : 0 : server_ ? server_->port() : 0; }
  Json guests() const { return several_ ? mesh_ ? mesh_->pairing().list() : Json(Json::List{}) : pairing_ ? pairing_->list() : Json(Json::List{}); }
  size_t waiting(const std::string &id = "") const { // bytes for it that aren't out yet
    if (several_) return mesh_ ? mesh_->buffered(id) : 0;
    const SessionPtr c = guest();
    return c ? c->ws->ws->buffered() : link_ ? link_->buffered() : 0;
  }

  void start() {
#ifdef _WIN32
    const Identity me = Identity::load(data_, safe());
    const fs::path program = app_ / ".." / "core" / "screen" / "out" / "tdscreen.exe", helper = helperAt(app_ / ".." / "windows-helper" / "bin", "macshare-winhelper", ".exe");
#elif defined(__APPLE__)
    const Identity me = Identity::load(data_);
    const fs::path program = app_ / ".." / "core" / "screen" / "out" / "tdscreen", helper = helperAt(app_ / ".." / "mac-helper" / ".build" / "release", "macshare-helper", "");
#else
    const Identity me = Identity::load(data_);
    const fs::path program = app_ / ".." / "core" / "screen" / "out" / "tdscreen", helper = helperAt(app_ / ".." / "linux-helper" / "bin", "macshare-linuxhelper", "");
#endif
    const ports::Set at = ports::of(settings_["app"]);
    udp_ = at.udp, one_ = at.one;
    Lane::tcpOnly(one_ || settings_["app"]["inputProtocol"].is("tcp")); // read once, before any lane is there
    quiet_ = std::make_unique<Quiet>(loop_);
    quiet_->keepPinging = [this] { return settings_["app"]["keepPinging"].yes(); };
    quiet_->verbose = [this](const char *tag, const std::string &x) { log_->more(tag, x); };
    Lane::tcpOnly(settings_["app"]["inputProtocol"].is("tcp")); // General › Advanced, from the next start
    Lane::verbose = [l = log_.get()](const std::string &x) { l->more("lane", x); };

    Helper::Options ho;
    helperFile_ = fs::weakly_canonical(helper).u8string();
    ho.command = AppSystem::command(helperFile_), ho.canRun = AppSystem::canRun(helperFile_);
    ho.log = [this](const std::string &s) { log(s); };
    helper_ = std::make_unique<Helper>(loop_, ho);
    helper_->onReady.push_back([this] {
      log("Mouse and keys: ready"), push();
      tellScreens();
      if (quickWifi_) helper_->send("wifiLowLatency", Json{{"on", true}}); // one that started again forgot it
    });
    helper_->onExit.push_back([this] { push(); });
    helper_->onEvent.push_back([this](const std::string &name, const Json &m) {
      if (pcApps_) pcApps_->helperSaid(name);
      if (name == "a2dp.state" && bt_) bt_->said(m["state"].s());
    });
    input_ = std::make_unique<RemoteInput>(RemoteInput::Hooks{[this] { return !settings_["pcScreen"].has("input") || settings_["pcScreen"]["input"].yes(); },
      [this] { const auto c = who(inputFrom_); return c && c->os == "mac" && settings_["keys"]["swapCtrlCmd"].yes(); }, [this](const std::string &c, const Json &a) { kvm_->helper(c, a); }, multitouch()});
#ifdef __APPLE__
    macInput_ = std::make_unique<mac::ViewerInput>([this](const std::string &c, const Json &a) { kvm_->helper(c, a); });
    mac::VirtualDisplay::Hooks vh;
    vh.request = [this](const char *c, Json a, std::function<void(const std::string &, const Json &)> fn) { helper_->request(c, std::move(a), std::move(fn)); };
    vh.look = [this](std::function<void()> then) { screens().findMonitors(std::move(then)); };
    vh.list = [this]() -> const std::vector<ScreenDisplay> & { return screens().displays(); };
    vh.wanted = [this] { return macSettings_.file()["virtual"]; };
    vh.later = [this](int ms, std::function<void()> fn) { loop_.after(ms, std::move(fn)); };
    vh.change = [this] { push(); };
    vh.log = [this](const std::string &x) { log(x); };
    helper_->onExit.push_back([this] { macVirtual_->gone(), macExtras_->gone(); });
    mac::ExtraDisplays::Hooks eh; // Multi-device's added ones
    eh.request = vh.request, eh.log = vh.log;
    macVirtual_ = std::make_unique<mac::VirtualDisplay>(std::move(vh));
    eh.wanted = [this] { return std::pair(several_ && !screens_.empty() && sharing().mode() != "off", macSettings_.file()["virtuals"]); };
    eh.hz = [this] { return macSettings_.file()["virtual"]["hz"].i(60); };
    eh.change = [this] { eachScreens([](Screens &x) { x.findMonitors(); }), push(); };
    eh.moved = [this](const std::string &was, const std::string &now) { retarget(was, Json{{"mode", "mirror"}, {"displayId", now}}); };
    macExtras_ = std::make_unique<mac::ExtraDisplays>(std::move(eh));
    desktops();
    helper_->onEvent.push_back([this](const std::string &name, const Json &m) { if (name == "displayTerminated") m["slot"].num() > 0 ? macExtras_->gone(m["slot"].i()) : macVirtual_->gone(); });
    helper_->onReady.push_back([this] { permissions(); });
    macCross_ = std::make_unique<mac::CrossAnim>([this](const std::string &c, Json a) { kvm_->helper(c, std::move(a)); }, [this](const std::string &c, Json a) { helper_->send(c, std::move(a)); });
    helper_->onReady.push_back([this] { macCross_->previewsReady(), tellPlugins("helperReady"); }); // what plugins watch is asked of this one
    helper_->onEvent.push_back([this](const std::string &name, const Json &m) { tellPlugins("helper", Json::List{name, m}); });
    still();
    mac::Dock::Options dock;
    dock.stub = helper.parent_path() / "macshare-dockstub", dock.home = fs::u8path(getenv("HOME") ? getenv("HOME") : "/");
    dock.log = [this](const std::string &t) { log(t); };
    macDock_ = std::make_unique<mac::Dock>(loop_, std::move(dock));
    loop_.after(20000, [this] { if (macDock_) macDock_->sweep(); });
    if (!bundle().empty()) macDock_->finder();
#endif
    pages_ = std::make_unique<Pages>(*window_, app_, [this] { return ++ids_; });
    known_.flickOff = off("edgeflick");
    hideShares(); // before the first window
    if (kWin) window_->send("app.id", Json{{"id", installed() ? std::string("org.macshare.windows") : self()}}); // whose the notifications are
    soundProgram_ = (program.parent_path() / (std::string("tdsound") + kExe)).u8string();
    addPhone();
    if (fullKvm()) lockScreen();
    crossing(ho);

    screenProgram_ = fs::weakly_canonical(program).u8string();
    sounds();

    hud_ = std::make_unique<AppHud>(part(), [this] { return device_["name"].s(); });
    remotes();
#ifndef __APPLE__
    virtualMonitor();
#endif
    // The clipboard with the one device. Another program may be slow with it: Board has a thread of its own.
    board_ = systemBoard(loop_, [this](const Clip::Copy &c) { if (!(kWin && c.initial)) clips([&](auto &x) { x.copied(c); }); }, [this](std::string x) { log(x); });
    const auto common = [this](auto &b) { // the hooks both kinds have
      b.settings = [this]() -> const Json & { return settings_["clipboard"]; };
      b.front = [this](std::function<void(std::string)> fn) {
        helper_->request("frontActivity", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [fn](const std::string &e, const Json &m) {
          const std::string &x = m["exe"].s();
          fn(e.empty() ? x.substr(x.find_last_of("\\/") + 1) : "");
        }, 1500);
      };
      b.change = [this] { push(); };
      b.quiet = [this](const std::string &t) { return notifs_ && notifs_->quiet(t); };
      b.popup = [this](const Json &m) { hud_->show("driven", m); };
      b.log = [this](const std::string &x) { log(x); };
      b.remembered = [this](const clip::Item &i) { if (history_) history_->remembered(i); };
      b.cleared = [this] { if (history_) history_->cleared(HistoryKeeper::Clip); };
      b.removed = [this](const clip::Item &i) { if (history_) history_->removed(i); };
    };
    if (several_) {
      Clip::Hooks b;
      common(b);
      b.peers = [this] {
        std::vector<Clip::Peer> l;
        for (const auto &x : mesh_ ? mesh_->hub().pool() : std::vector<clip::PoolPeer>{}) if (const auto c = who(x.id)) l.push_back({x.id, c->name, x.mesh});
        return l;
      };
      b.send = [this](const std::string &id, const Json &m) { return to(id, m); };
      b.selected = [this] { return mesh_ ? mesh_->hub().selectedId() : ""; };
      b.backlog = [this](const std::string &id) { return int64_t(waiting(id)); };
      b.ble = [this](const std::string &id) { const auto c = who(id); return c && c->ble; };
      b.consent = [this](const std::string &id, bool out) { return may(id, "clipboard", out); };
      b.socket = [this](const std::string &id) -> const void * {
        const auto x = mesh_ ? mesh_->hub().connected(id) : nullptr;
        return x ? x->socket() : nullptr;
      };
      b.paired = [this](const std::string &id, const std::string &) {
        return bool(known(id));
      };
      clipAll_ = std::make_unique<Clip>(loop_, *board_, kWin ? Clip::Windows : kMac ? Clip::Mac : Clip::Linux, device_["id"].s(), b);
    } else {
      ClipOne::Hooks b;
      common(b);
      b.files = [this]() -> const Json & { return settings_["files"]; };
      b.connected = [this] { return bool(now()); };
      b.send = [this](const Json &m) { return to("", m); };
      b.backlog = [this] { return int64_t(waiting()); };
      b.ble = [this] { return now() && now()->ble; };
      b.name = [this] { return now() ? now()->name : ""; };
      clip_ = std::make_unique<ClipOne>(loop_, *board_, kWin ? ClipOne::Windows : kMac ? ClipOne::Mac : ClipOne::Linux, b);
    }
    flicks();
    clips([this](auto &x) {
      if (kWin) board_->watch(true), x.watching(true);
      x.apply();
    });

    FileBox::Hooks f;
#ifdef TD_TEST_MAC_FILES
    // The mixed-engine test runs both processes on Linux, with Mac's transfer stack here.
    f.system = Receive::Os::Mac;
    f.selected = [this] { return mesh_ ? mesh_->hub().selectedId() : ""; };
#endif
    f.arrived = [this] { if (hub_) hub_->arrived(); };
    f.device = [this](const std::string &id) {
      FileBox::Device d;
#ifdef __APPLE__
      d.socket = [this, id]() -> std::shared_ptr<const void> {
        if (several_) {
          const auto s = mesh_ ? mesh_->hub().connected(id) : nullptr;
          if (!s || !s->socket()) return {};
          if (s->guest()) return s->link()->socket();
          return s->ctx()->ws;
        }
        if (const auto c = guest()) return !c->released && c->ws && c->ws->ws && c->ws->ws->open() ? c->ws : nullptr;
        const auto w = link_ && link_->authed() ? link_->socket() : nullptr;
        return w && w->open() ? w : nullptr;
      };
#endif
      d.session = [this, id] { return fileSession(id); };
      d.send = [this, id](const Json &m) { return to(id, m); };
      d.peer = [this, id] { const auto c = who(id); return c ? Receive::Peer{c->deviceId, c->name} : Receive::Peer{}; };
      d.ble = [this, id] { const auto c = who(id); return c && c->ble; };
      d.backlog = [this, id] { return int64_t(waiting(id)); };
      return d;
    };
    if (several_) f.devices = [this] { return ids(); }, f.driver = [this] { return kvm_ && kvm_->seen().mode == MeshKvm::Driven ? kvm_->seen().partner : ""; }, f.allowed = [this](const std::string &id, bool out) { return (kMac && out) || may(id, "files", out); };
    if (several_) f.away = [this](const std::string &id) {
      const Json p = known(id);
      return p ? Receive::Peer{id, p["name"].s()} : Receive::Peer{};
    };
    f.settings = [this]() -> const Json & { return settings_["files"]; };
    f.change = [this] {
      tellPlugins("transfers"), push();
      if (box_) for (auto &[key, x] : screens_) if (x && x->there()) x->dropped(box_->sending(key.substr(0, key.find('#'))).view());
    };
    f.busy = [this](bool on) {
      quiet_->hold("files", on);
      window_->send("awake", on ? Json{{"id", kFilesAwake}, {"type", "prevent-app-suspension"}} : Json{{"id", kFilesAwake}, {"off", true}});
    };
    f.active = [this] { if (near_) near_->active(); };
    f.reveal = [this](const std::string &p) { window_->send("reveal", Json{{"path", p}}); };
    f.open = [this](const std::string &p) { window_->send("open", Json{{"path", p}}); };
    f.helper = [this](const char *cmd, Json a, std::function<void(const Json &)> then) {
      helper_->request(cmd, a ? std::move(a) : Json{std::initializer_list<std::pair<std::string, Json>>{}}, [then](const std::string &e, const Json &m) { if (then) then(e.empty() ? m : Json()); });
    };
    f.log = [this](const std::string &x) { log(x); };
    f.came = [this](const std::string &id, const Receive::Ended &e) {
      if (plug_ && plug_->watched("batch")) {
        Json l = Json::List{};
        for (const auto &p : e.placed) l.push(p);
        const auto from = several_ ? who(id) : now();
        tellPlugins("batch", Json::List{Json{{"id", e.batch}, {"from", from ? from->deviceId : id}, {"kind", e.kind}, {"to", e.to}, {"files", e.files}, {"count", e.count}, {"ok", e.ok}, {"flick", e.flick}, {"placed", l}}});
      }
      if (hand_ && hand_->relayed(e)) return; // a phone's batch for another device: passed on
      moving_->came(id, e);
      if (e.kind == "send" && photo_ && photo_->arrived(e.placed)) return; // a photo is copied; a scan's PDF stays in the received files
      if (e.kind == "rezume" && rezume_ && rezume_->received(Json{{"kind", e.kind}, {"batch", e.batch}, {"ok", e.ok}, {"placed", [&] { Json l = Json::List{}; for (const auto &p : e.placed) l.push(p); return l; }()}})) return; // a document taken here: it opens
      if (e.kind == "paste") return fclip_->landed({e.batch, e.ok, double(e.files), double(e.count), e.placed});
      const auto c = who(id);
      if (e.files && hud_) hud_->show("driven", Json{{"key", e.files == 1 ? "Received {count} file from {name}" : "Received {count} files from {name}"}, {"vars", Json{{"count", e.files}, {"name", c ? c->name : "the other computer"}}}});
    };
    if (several_) f.relayDir = [this](const std::string &id, const std::string &to, const std::string &batch) {
      const auto c = who(id);
      return to == device_["id"].s() || !hand_ ? std::string() : hand_->relayDir(id, to, batch, c && phoneOs(c->os));
    };
    f.coming = [this](const std::string &id, const Receive::Progress &b) { moving_->coming(id, b); };
    f.going = [this](const std::string &id, const FileSender::Progress &b) { moving_->going(id, b); };
    f.flickOff = off("edgeflick");
    dragging(f);
    if (downloads_.empty()) downloads_ = data_.u8string();
    box_ = std::make_unique<FileBox>(loop_, data_.u8string(), downloads_, me.keyPem, me.certPem, f);
    copied();
    shelf();
    outside();

    several_ ? severally(me, at.tcp) : single(me, at.tcp);
    screensOf("");
    decks();
    looksForNew();
    notifs_ = std::make_unique<AppNotifs>(part(), *board_, [this](const Json &m) { AppAndroid *const a = several_ && !m["originId"].s().empty() ? droidOf(m["originId"].s()) : &droid(); if (a) a->notified(m); }, [this](const Json &l) { if (history_) history_->fresh(l); },
      [this] { if (history_) history_->cleared(HistoryKeeper::Notifs); }, [this](const Json &l) { if (history_) history_->removed(l); });
    notifs_->pill = [this](bool on) { tellPlugins("pill", Json::List{on}); };
    kept();
    nearby(me.fp);
    iphone(me);
    cables();
    controls();
    guard();
    pcApps();
    peerApps();
    rezume(me);
    managers();
    plays();
    tools();
    mounts();
    webPages();
    plugs();
    drives();
    cameras();
    switches();
    measure();
    helper_->start(), kvm_->start();
    if (mesh_) return mesh_->start();
    relay_->apply(settings_["net"]["relay"]);
    server_->listen();
    link_->start();
  }
  // Phones on a USB cable, and with several devices their screens on any of the computers.
  template <class S> static Wired::Phone onCable(const S &c) {
    Wired::Phone p;
    p.id = c.deviceId, p.name = c.name, p.os = c.os, p.address = c.address, p.ble = c.ble, p.ice = c.ice.kind() != Json::Null, p.session = &c;
    return p;
  }
  bool throughCable(const std::string &id) const { // its session is
    if (const auto c = guest()) return c->deviceId == id && c->ice.kind() != Json::Null;
    if (mesh_) for (const auto &c : mesh_->server().clients()) if (c->deviceId == id) return c->ice.kind() != Json::Null;
    return false;
  }
  void cables() {
    AppCable::Hooks h;
    h.id = device_["id"].s(), h.name = [this] { return device_["name"].s(); }, h.folder = data_.u8string();
    h.ports = [this] { return IosNet::Ports{port(), several_ ? 0 : box_->fx2Port()}; };
    h.phones = [this] {
      std::vector<Wired::Phone> l;
      if (const auto c = guest(); c && phoneOs(c->os)) l.push_back(onCable(*c));
      if (mesh_) for (const auto &c : mesh_->server().clients()) if (phoneOs(c->os)) l.push_back(onCable(*c));
      return l;
    };
    h.give = [this](const void *session, const Json &ice) {
      if (const auto c = guest(); c && c.get() == session) c->ice = ice;
      if (mesh_) for (const auto &c : mesh_->server().clients()) if (c.get() == session) c->ice = ice;
    };
    h.change = [this] { push(); };
    h.log = [this](const std::string &x) { log(x); };
    if (several_) {
      h.paired = [this] {
        const Json l = guests();
        return std::any_of(l.list().begin(), l.list().end(), phone);
      };
      h.send = [this](const std::string &id, const Json &m) { return to(id, m); };
      h.peers = [this] { return all(); };
      h.peer = [this](const std::string &id) { return who(id); };
      h.nameOf = [this](const std::string &id) {
        const Json l = mesh_->hub().peers(true);
        for (const Json &p : l.list()) if (p["id"].is(id)) return p["name"].s();
        return std::string();
      };
      h.androids = [this] {
        std::vector<AndroidRelay::Phone> l;
        for (const auto &x : phones_) {
          const auto c = x->id.empty() ? std::nullopt : who(x->id);
          if (!c || !c->android()) continue;
          AndroidRelay::Phone p;
          p.id = x->id, p.name = c->name;
          p.hold = [this, id = x->id](bool on) { if (AppAndroid *const a = droidOf(id)) a->hold(on); };
          p.ready = [this, id = x->id] { AppAndroid *const a = droidOf(id); return a && !a->ready().empty(); };
          p.why = [this, id = x->id] { AppAndroid *const a = droidOf(id); return a ? a->why() : ""; };
          p.open = [this, id = x->id](PhoneViews::ShowHooks sh, ShowTo t) { return droidOf(id)->relayed(std::move(sh), std::move(t)); };
          l.push_back(std::move(p));
        }
        return l;
      };
      h.borrow = [this](const std::string &udid) -> std::shared_ptr<SharedShow> {
        for (const auto &x : phones_) if (auto s = x->android->usbSession(udid)) return s;
        return nullptr;
      };
      h.links = settings_["iosLinks"];
      h.save = [this](const Json &l) { settings_.set("iosLinks", l), save(); };
    }
#ifdef __APPLE__
    h.watch = [this](UsbAdb &u) { return mac::usbWatch(*helper_, u); };
#endif
    cable_ = std::make_unique<AppCable>(loop_, &box_->net, adb_, std::move(h));
  }
  // Who's there and who went: the lock, near and away, and the alerts.
  template <class S> static AppGuard::Seat seat(const S &c) {
    return {c->deviceId, c->name, c->os, c->address, c->ble, c->authed, c->expectedClose || c->released, c};
  }
  template <class F> void sessions(F fn) const { // those at our server
    if (mesh_) for (const auto &c : mesh_->server().clients()) fn(c);
    else if (const SessionPtr c = server_ ? guest() : nullptr) fn(c);
  }
  void guard() {
    AppGuard::Hooks h;
    h.name = device_["name"].s(), h.several = several_, h.unlocks = !several_ || fullKvm(); // several: only a mesh manager unlocks, so only the Full KVM edition
    h.seats = [this] {
      std::vector<AppGuard::Seat> l;
      sessions([&](const auto &c) { l.push_back(seat(c)); });
      return l;
    };
    h.peers = [this] { return all(); };
    h.paired = [this](const std::string &id, const std::string &os) {
      const Json l = several_ ? mesh_->pairing().list() : pairing_->list();
      return std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x["id"].is(id) && x["os"].is(os); });
    };
    h.arriving = [this](const std::string &id) { return several_ ? mesh_->server().arriving(id) : server_->arriving(id); };
    h.released = [this](const std::shared_ptr<const void> &x) {
      return several_ ? std::static_pointer_cast<const MeshSession>(x)->released : std::static_pointer_cast<const Session>(x)->released;
    };
    h.live = [this](const std::string &id, const void *socket) {
      bool is = false;
      sessions([&](const auto &c) {
        if (c->deviceId != id || !c->authed || c->released) return;
        for (const auto &s : {c->ws, c->alt}) is |= s && s.get() == socket && s->ws->open();
      });
      return is;
    };
    h.occupied = [this](bool ble) {
      if (!several_ && link_ && link_->authed()) return true;
      const std::string net = near_ ? near_->net().state() : "";
      return net == "asking" || net == "joining" || net == "hotspot" || (ble && near_ && (near_->resting() || near_->net().linked()));
    };
    h.send = [this](const std::string &id, const Json &m) { return to(id, m); };
    h.info = [this](const std::string &id) { const auto x = infos_.find(id); return x == infos_.end() ? Json() : x->second; };
    h.known = [this](const std::string &id) {
      const auto c = who(id);
      return c ? c->name : known(id)["name"].s();
    };
    h.words = [this] { return words_; };
    h.dark = [this] { return sys_["dark"].yes(); };
    h.popup = [this](const char *kind, const Json &text) { if (hud_) hud_->show(kind, text); };
    h.closeViews = [this](const std::string &id) { if (AppAndroid *const a = droidOf(id)) a->closeAway(); };
    guard_ = std::make_unique<AppGuard>(part(), *ours_, std::move(h));
  }
  // This computer's apps on the others, and Move windows.
  void pcApps() {
    PcApps::Hooks h;
    h.several = several_, h.input = kvm_.get();
    h.screens = [this](const std::string &id) -> Screens & { return screensOf(id); };
    h.selected = [this] { return mesh_->hub().selectedId(); };
    h.select = [this](const std::string &id) { return mesh_->hub().select(id); };
    h.send = [this](const std::string &id, const Json &m) { to(id, m); };
    h.peer = [this](const std::string &id) { return who(id); };
#ifdef __linux__
    h.ours = [](int pid) { return ours().count(pid) > 0; };
#endif
    h.returnWindow = [this](double w) { return peerApps_ && peerApps_->returnWindow(w); };
    h.returnFocused = [this](const std::string &id) { return peerApps_ && peerApps_->returnFocused(id); };
#ifdef __APPLE__
    h.hold = [this](const char *reason, bool on, std::function<void()> then) {
      macVirtual_->hold(reason, on, [this, then = std::move(then)] { then(), sharing().apply(); });
    };
    h.virtualId = [this] { return macVirtual_->id(); };
    h.file = [this] { return macSettings_.file(); };
    h.sharing = [this] { return sharing().mode() != "off"; };
    h.share = [this](bool on) { sharing().setMode(on ? macSettings_.file()["virtual"]["enabled"].yes() && !macSettings_.file()["sharing"]["displayId"] ? "extend" : "mirror" : "off"), push(); };
    h.stream = [this] { return screens_.empty() ? Json() : screens().view()["share"]; };
#endif
    pcApps_ = std::make_unique<PcApps>(part(), std::move(h));
  }
  Disk &linkDisk() { // for the icons and links of a Mac's and a phone's apps
    if (!macDisk_) macDisk_ = std::make_unique<Disk>(loop_);
    return *macDisk_;
  }
#ifdef _WIN32
  std::string startMenu() const { // Start › TwinDesk Apps
    const std::string programs = places::join(places::join(places::join(places::join(data_.parent_path().u8string(), "Microsoft"), "Windows"), "Start Menu"), "Programs");
    return places::join(programs, "TwinDesk Apps");
  }
  std::vector<std::string> launcher() const { // what a shortcut starts
    if (const char *exe = getenv("PORTABLE_EXECUTABLE_FILE"); exe && *exe) return {exe}; // not the copy it unpacked this run
    std::vector<std::string> l{self()};
    for (const Json &a : selfArgs()) l.push_back(a.s());
    return l;
  }
#endif
  // A Mac's apps here, cut out of its screen.
  AppMacApps *macAppsOf(const std::string &id) {
    const auto c = several_ ? who(id) : now();
    if (kOs == std::string("mac") || !c || c->os != "mac") return nullptr;
    const std::string key = several_ ? c->deviceId : "";
    auto &x = macApps_[key];
    if (x) return x.get();
    std::vector<std::string> start{self()};
    std::string menu;
#ifdef _WIN32
    menu = startMenu(), start = launcher();
#else
    const char *data = getenv("XDG_DATA_HOME"), *home = getenv("HOME");
    menu = (data && *data ? std::string(data) : std::string(home ? home : "") + "/.local/share") + "/applications";
    start = startlogin::command(self());
    start.pop_back(); // --hidden
    if (start[0] == self()) for (const Json &a : selfArgs()) start.push_back(a.s());
#endif
    AppMacApps::Hooks h{linkDisk(), kWin, menu, start, {}, {}, {}, {}, {}, {}, {}, {}};
    h.peerName = [this, key] { const auto p = several_ ? who(key) : now(); return p ? p->name : known(key)["name"].s(); };
    h.allowed = [this, key] { return several_ ? may(key, "apps", false) : settings_["macApps"]["on"].yes(); };
    h.send = [this, key](const Json &m) {
      if (several_ ? !who(key) : !now()) return false;
      return several_ ? to(key, m) : (tell(m), true);
    };
    h.monitor = [this, key](const Json &list) {
      Json l = Json::List{};
      for (Json w : list.list()) {
        if (w["title"].s().empty()) w.set("title", words_("Mac app", Json()));
        l.push(w);
      }
      screensOf(key).cuts(l);
    };
    h.popup = [this](const Json &text) { if (hud_) hud_->show("away", text); };
    h.text = [this](const std::string &k, const Json &vars) { return words_(k, vars); };
    h.watch = [this, key] { screensOf(key).appsChanged(); };
    h.ensureHidden = [this, key] { screensOf(key).ensureHidden(); };
    return (x = std::make_unique<AppMacApps>(part(), std::move(h))).get();
  }
  // From a Mac app's launcher: open it now, or when a Mac comes within two minutes.
  void openMacApp(const std::string &id) {
    if (AppMacApps *const a = macAppsOf(several_ ? mesh_->hub().selectedId() : "")) return void(a->call("launchApp", Json(Json::List{id}), [](const Json &) {}));
    pendingMacApp_ = {id, loop_.now() + 2 * 60 * 1000};
    const auto c = now();
    if (hud_) hud_->show("home", Json{{"key", "Opening it when {name} connects…"}, {"vars", Json{{"name", c ? c->name : thePeer(link_ ? link_->snapshot()["paired"] : Json(), guests())["name"].s()}}}});
  }
  void macCame(const std::string &id) {
    AppMacApps *const a = pendingMacApp_.first.empty() ? nullptr : macAppsOf(id);
    if (!a && several_) return;
    const auto [app, until] = std::exchange(pendingMacApp_, {});
    if (a && loop_.now() < until) a->call("launchApp", Json(Json::List{app}), [](const Json &) {});
  }
  // What's in use goes on on the other device, and theirs here.
  void rezume(const Identity &me) {
    AppReZume::Hooks h;
    h.several = several_, h.self = self();
    const Json here = desktop();
    h.x11 = !kWin && !kMac && !here["type"].is("wayland");
    h.start = '"' + self() + '"';
    for (const Json &a : selfArgs()) h.start += " \"" + a.s() + '"';
    h.peer = [this] {
      if (several_) return rezume_->partnerName();
      return now() ? now()->name : std::string("the other device");
    };
    h.session = [this](const std::string &id) { const auto c = who(id); return c ? Json{{"name", c->name}, {"os", c->os}} : known(id); };
    h.select = [this](const std::string &id) { return mesh_->hub().selectedId() == id || mesh_->hub().select(id); };
    h.phone = [this](const std::string &id) { return several_ ? id.empty() ? nullptr : droidOf(id) : now() && now()->android() ? &droid() : nullptr; };
    h.sendFile = [this](const std::string &id, const std::string &path, const std::string &batch) {
      if (several_ ? !who(id) : !now()) return false;
      return box_->sending(id).sendBatch({path}, "rezume", batch, nullptr), true;
    };
    h.expectFile = [this](const std::string &id, const std::string &batch, const std::string &dir) {
      Receive::Expect e;
      e.dir = dir.empty() ? box_->folder() : dir, e.quiet = kWin;
      box_->receive(id).expect(batch, e);
    };
    h.tls = [key = me.keyPem, cert = me.certPem] { return std::pair(key, cert); };
    h.wifi = [this](const std::string &why, std::function<void()> then, std::function<void()> failed) { near_->wifi(why, std::move(then), std::move(failed)); };
    h.canAdopt = [this] { return pcApps_ && pcApps_->canAdopt(); };
    h.adopt = [this](const std::string &app) { return pcApps_ && pcApps_->adopt(app); };
    h.unadopt = [this](const std::string &app) { if (pcApps_) pcApps_->unadopt(app); };
    h.accept = [this](bool on) { if (peerApps_) peerApps_->acceptReZume(on); };
    h.hold = [this](const std::string &a, std::function<void()> fn) { return holdKey(a, std::move(fn), [this] { if (rezume_) rezume_->apply(); }); };
    h.release = [this](const std::string &a) { letKey(a); };
    h.popup = [this](const char *kind, const Json &x) { if (hud_) hud_->show(kind, x); };
    h.language = [this] { return words_.language(); };
    h.dark = [this] { return dark(); };
    h.offer = [this](const Json &o) { tellPlugins("rezume", Json::List{o}); };
    rezume_ = std::make_unique<AppReZume>(part(), std::move(h));
    rezume_->load();
  }
  // The other ones' apps here, and an Android phone's own apps (Connection).
  void peerApps() {
    AppPeerApps::Hooks h;
    h.os = kOs, h.program = screenProgram_;
    h.front = [this] { held(); };
    h.selected = [this] { return several_ ? mesh_->hub().selectedId() : ""; };
    h.name = [this](const std::string &id) { const auto c = who(id); return c ? c->name : ""; };
    h.address = [this](const std::string &id) { const auto c = who(id); return c ? c->address : ""; };
    h.popup = [this](const std::string &kind, const Json &text) { if (hud_) hud_->show(kind.c_str(), text); };
    h.text = [this](const std::string &key, const Json &vars) { return words_(key, vars); };
    h.pointer = [this](std::function<void(const Json &)> fn) { window_->call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, std::move(fn)); };
    h.ownApps = [](AppPeerApps::Done done) { done(Json::List{}); }; // pcApps_ has them
#ifdef __APPLE__
    h.dock = [this](const std::string &, const Json &id) { // Add to Dock
      const Json v = peerApps_->view();
      for (const Json &a : v["apps"].list()) if (a["id"].is(id.s())) return keepInDock({a["id"].s(), a["name"].s(), a["icon"].s()});
    };
#else
    h.dock = [](const std::string &, const Json &) {};
#endif
    peerApps_ = std::make_unique<AppPeerApps>(part(), std::move(h));
    sysApps_ = std::make_unique<AppSysApps>(part(), AppSysApps::Hooks{[this] { return droid().bridge(); }, [this] { return droid().adb(); },
      [this] { const auto c = several_ ? who(mesh_->hub().selectedId()) : now(); return c ? c->name : std::string(); },
      [this](const std::string &adb, const std::string &serial, const std::string &name, SysApps::Done done) { tools_ ? tools_->adbShell(adb, serial, name, std::move(done)) : done(Json{{"ok", false}}); }});
  }
  // The Full KVM edition: its code is there, and it isn't switched off.
  bool fullKvm() const {
#ifdef __APPLE__
    return false; // The Full KVM service and preload are Windows and Linux only.
#endif
    std::error_code e;
    const Json &off = offAtStart_;
    const char *no = getenv("TWINDESK_NO_FULLKVM");
    return !(no && std::string(no) == "1") && std::none_of(off.list().begin(), off.list().end(), [](const Json &x) { return x.is("fullkvm"); }) && fs::exists(app_ / ".." / "shared" / "fullkvm" / "svc-link.js", e);
  }
  // Its tab and its service (docs/full-kvm.md), and who may unlock this computer.
  void lockScreen() {
    AppFullKvm::Hooks h;
    h.several = several_, h.version = version_, h.again = {self()};
    for (const Json &a : selfArgs()) h.again.push_back(a.s());
    for (const Json &a : args_.list()) h.again.push_back(a.s());
    h.name = [this] { return device_["name"].s(); };
    h.peers = [this] { return all(); };
    h.send = [this](const std::string &id, const Json &m) { return to(id, m); };
    h.may = [this](const std::string &id) { return managers_ && managers_->mayUnlock(id); };
#ifdef _WIN32
    h.passphrase = [this] { return Identity::passphrase(data_, safe()); };
#endif
    h.kvm = [this]() -> KvmInput & { return *kvm_; };
    h.relay = [this](const std::string &address) { return relay_ && relay_->brought(address); };
    fullKvm_ = std::make_unique<AppFullKvm>(part(), std::move(h));
  }
  // Multi-device › Mesh managers. Theirs is in multi.json, not in the settings.
  // What plays here and on the phones; and Wake on LAN, sleep, the display kept on and a phone that comes near.
  void plays() {
    plays_ = std::make_unique<AppPlays>(part(), AppPlays::Hooks{several_, [this] { return active(); }, [this] { return hub_ && hub_->quiet(); }});
    AppWake::Hooks h;
    h.several = several_;
    h.address = [this] { return addresses().at(0).s(); };
    h.sleep = [this](bool on) {
      if (several_) return mesh_->server().sleep(on);
      const std::string id = server_->sleep(on);
      return id.empty() ? std::vector<std::string>{} : std::vector<std::string>{id};
    };
    h.back = [this](const std::string &id) { return several_ ? bool(mesh_->server().find(id)) : bool(guest()); };
    h.seen = [this](const std::string &id) { return discovery_ ? discovery_->get(id)["address"].s() : std::string(); };
    h.invite = [this](const std::string &address, bool byItself) { if (discovery_) discovery_->invite(address, byItself); };
    h.nearby = [this] { return phoneView()["nearby"]; };
    h.idle = [this] { return several_ || !(server_->current || server_->phoneHolds() || link_->authed() || link_->status().state == "connected" || link_->status().state == "pairing"); };
    h.connected = [this] {
      if (several_) return !ids().empty();
      const auto c = now();
      return c && !phoneOs(c->os);
    };
    wake_ = std::make_unique<AppWake>(part(), std::move(h));
  }
  // Both ways of a session's start: what the other is told of us.
  void came(const Peer &c) {
#ifdef __APPLE__
    if (spaces_) spaces_->came(c.deviceId);
    sayInput(c.deviceId);
#endif
    if (c.android() && btPhone().empty()) btFrom_ = c.deviceId;
    if (bt_ && c.android() && btPhone() == c.deviceId) bt_->apply();
    if (plays_) plays_->welcome(c);
    if (wake_) wake_->welcome(c), wake_->nearby(), wake_->changed();
    if (phoneOs(c.os)) to(c.deviceId, Json{{"t", "phone.mac"}, {"hotkey", hotkey(settings_["keys"]["hotkey"].s())}}); // its Keyboard page names it
  }
#ifdef __APPLE__
  void sayInput(const std::string &id) { to(id, Json{{"t", "stream.input"}, {"on", settings_["pcScreen"]["input"].yes()}}); }
#endif
  void left(const std::string &id) {
#ifdef __APPLE__
    if (spaces_) spaces_->gone(id);
    if (const auto c = now(); macVirtual_ && (!c || !phoneOs(c->os)) && macVirtual_->full(Json()) && sharing().mode() == "extend") sharing().sizeExtend();
#endif
    if (id == btFrom_) btFrom_.clear(), bt_ ? bt_->closed() : void();
    if (plays_) plays_->closed(id);
    if (wake_) wake_->nearby(), wake_->changed();
  }
  static std::string hotkey(const std::string &code) { // "Right Alt", "Ctrl (either side)" (protocol.js hotkeyName)
    for (const auto &[k, key] : {std::pair<const char *, const char *>{"Alt", kMac ? "Option" : "Alt"}, {"Control", kMac ? "Control" : "Ctrl"}, {"Shift", "Shift"}, {"Meta", kWin ? "Windows key" : kMac ? "Command" : "Super"}})
      for (const char *side : {"Left", "Right", ""}) if (code == std::string(k) + side) return *side ? std::string(side) + " " + key : std::string(key) + " (either side)";
    return kMac ? "Right Option" : "Right Alt";
  }
  void managers() {
    if (!several_) return;
    settings_.set("mgr", mesh_->own("mgr"));
    AppPart p = part();
    p.keep = [this](const char *key, const Json &v) { settings_.set(key, v), mesh_->keep(key, v), push(); };
    managers_ = std::make_unique<AppMeshMgr>(std::move(p), AppMeshMgr::Hooks{device_["id"].s(), kOs, fullKvm(), *ours_, [this] { return device_["name"].s(); },
      [this] { return mesh_->hub().peers(true); },
      [this] {
        std::vector<std::string> l;
        for (const std::string &id : mesh_->hub().connectedIds()) if (meshes_[id]) l.push_back(id);
        return l;
      },
      [this](const std::string &id) { return wake_ && wake_->wake(id); }, [this] { if (fullKvm_) fullKvm_->changed(); }});
  }
  // The network folders, the terminals and TwinDesk iPhone's signing.
  void tools() {
    AppTools::Hooks h;
    h.id = device_["id"].s(), h.name = device_["name"].s(), h.several = several_;
    h.window = [this] { return win_; };
    h.peers = [this]() -> std::vector<AppPeer> {
      if (several_) return all();
      const auto c = now();
      return c ? std::vector<AppPeer>{*c} : std::vector<AppPeer>{};
    };
    h.peer = [this](const std::string &id) -> std::optional<AppPeer> {
      if (several_) return who(id);
      const auto c = now();
      return c && (id.empty() || c->deviceId == id) ? std::optional<AppPeer>(*c) : std::nullopt;
    };
    h.selected = [this] { return several_ ? mesh_->hub().selectedId() : now() ? now()->deviceId : ""; };
    h.send = [this](const std::string &id, const Json &m) { return to(id, m); };
    h.wifi = [this](const std::string &why, std::function<void()> then, std::function<void()> failed) { near_->wifi(why, std::move(then), std::move(failed)); };
    h.noWifi = [this](const std::string &why) { if (near_) near_->letGo(why); };
    h.t = [this](const std::string &key, const Json &vars) { return words_(key, vars); };
    h.phones = [this] { return near_ ? near_->linkedPhones() : Json(Json::List{}); };
    h.invite = [this](const std::string &id) { if (near_) near_->invite(id); };
    h.cabled = [this] { return cable_ ? cable_->iphones() : std::vector<std::string>{}; };
    h.known = [this] { return mesh_ ? mesh_->hub().peers(true) : Json(Json::List{}); };
    h.asks = [this] { return pairs_ ? pairs_->asks() : Json(); };
    h.answer = [this](const std::string &id, bool yes) { if (pairs_) pairs_->answer(id, "terminal", yes); };
    h.pool = [this] { return mesh_ ? mesh_->hub().pool() : std::vector<clip::PoolPeer>{}; };
    tools_ = std::make_unique<AppTools>(part(), std::move(h));
  }
  // The two-way switches, Debug and the Local API: what they reach is all there by now.
  void switches() {
    AppPairs::Hooks p;
    p.settings = [this]() -> Json & { return settings_; };
    p.save = [this] { save(); }, p.push = [this] { push(); };
    p.set = [this](const std::string &section, const Json &x) { turn(section, x); };
    p.send = [this](const std::string &id, const Json &m) { return to(id, m); };
    p.there = [this](const std::string &id) { return bool(who(id)); };
    p.host = [this](const std::string &id) { const auto c = who(id); return c && c->host; };
    p.os = [this](const std::string &id) -> std::string {
      if (const auto c = who(id)) return c->os;
      if (several_) return known(id)["os"].s();
      const std::string &went = link_->pairing()["os"].s();
      return went.empty() ? "mac" : went;
    };
    p.id = device_["id"].s(), p.name = device_["name"].s(), p.system = kOs;
    if (several_) {
      p.selected = [this] { return mesh_->hub().selectedId(); };
      p.peers = [this] { return mesh_->hub().peers(true); };
      p.connected = [this] { return mesh_->hub().connectedIds(); };
      p.pool = [this] { return mesh_->hub().pool(); };
      p.changed = [this](const std::string &id) { paired(id); };
    }
    pairs_ = std::make_unique<AppPairs>(loop_, several_, std::move(p));

    if (several_) {
      AppDebug::Hooks d{*log_, *quiet_, *mesh_, box_->disk(), device_["id"].s(), version_, self(), {}, {}, {}, {}, {}, {}, {}, fullKvm_.get()};
      d.updater = [this] { return putIn_; };
      d.name = [this] { return device_["name"].s(); };
      d.kvm = [this] {
        const KvmInput::Seen &s = kvm_->seen();
        const auto with = who(s.partner);
        return Json{{"mode", s.view["mode"].s().empty() ? "home" : s.view["mode"].s()}, {"partner", s.partner.empty() ? Json() : Json(with ? with->name : s.partner.substr(0, 8))}, {"paused", s.paused}, {"onBle", with && with->ble}, {"view", s.view}};
      };
      d.lane = [this](const std::string &id) {
        Json o;
        kvm_->mesh([&](MeshKvm &k, LayoutSync &) { if (const LanePtr l = k.laneOf(id)) o = Json{{"started", l->started()}, {"up", l->up()}, {"rtt", l->rtt() < 0 ? Json() : Json(std::round(l->rtt() * 10) / 10)}}; });
        return o;
      };
      d.phone = [this](const std::string &id) { const auto c = who(id); return c && c->android() ? droidOf(id) : nullptr; };
      d.relaunch = [this] { again_ = true, loop_.stop(); };
      d.reveal = [this](const std::string &x) { window_->send("reveal", Json{{"path", x}}); };
      debug_ = std::make_unique<AppDebug>(part(), std::move(d));
    }

    AppApi::Hooks a{*pairs_, *kvm_, {}, {}, {}, {}, {}, {}, device_["id"].s(), debug_.get()};
    a.peers = [this] { return mesh_->hub().peers(true); };
    a.selected = [this] { return mesh_->hub().selectedId(); };
    a.set = [this](const std::string &section, const Json &x) { turn(section, x); };
    a.sound = [this] { soundAll_->apply(); };
    a.send = [this](const std::vector<std::string> &l, std::function<void(const std::string &)> then) { box_->outbox().add(l, "", std::move(then)); };
    a.tasks = [this](const std::string &what, const Json &body) { return guard_ ? guard_->tasks(what, body) : Json(); };
    a.clipboard = [this](const std::string &t) { board_->putText(t, [](bool) {}); };
    api_ = std::make_unique<AppApi>(part(), std::move(a));
    api_->apply();
  }
  bool may(const std::string &id, const char *feature, bool out) const { return pairs_ && pairs_->may(id, feature, out); }
  // A device's own switches changed: what serves it goes by the new ones.
  void paired(const std::string &id) {
    if (!pairs_) return;
    clipAll_->apply(), notifs_->all().applySettings(), known();
    if (pcApps_) pcApps_->allowed();
    if (peerApps_) peerApps_->apply();
    const int now = may(id, "audio", true) + 2 * may(id, "audio", false);
    if (const auto was = heard_.find(id); was == heard_.end() || was->second != now) {
      const bool first = was == heard_.end();
      heard_[id] = now;
      if (!first) soundAll_->apply();
    }
    if (tools_) tools_->terminal();
    push();
  }
  // The one device: it comes to us, or we go to it (out()).
  void single(const Identity &me, int tcp) {
    Server::Hooks h;
    h.net = &box_->net;
    h.fxOn = [] { return true; };
    h.request = [this](const HttpServer::AskedPtr &a) { return (cable_ && cable_->request(a)) || phoneAsked(a) || (drive_ && drive_->request(a)) || box_->request(a); };
    h.fx2Port = [this] { return box_->fx2Port(); };
    h.fx2Wait = [this](int ms, std::function<void()> done) { return box_->fx2Wait(ms, std::move(done)); };
    h.preauth = [this](const SessionPtr &c, const Json &m) { pairing_->message(c, m); };
    h.iceFor = [this](const SessionPtr &c) { return cable_ ? cable_->iceFor(onCable(*c)) : Json(); };
    h.tailIceFor = [this](const SessionPtr &c) { return tail_.iceFor(c->os, c->ble, c->address, c->name); };
    h.client = [this](const SessionPtr &c) {
      pairing_->rememberReturn(c), in_ = out_ = {}, in_.name = out_.name = c->name;
      if (laneOf_ != c->deviceId) lane_ = nullptr;
      welcome(*now());
      if (guard_ && now()) guard_->came(seat(c));
    };
    h.closed = [this](const SessionPtr &c, bool unexpected) {
      pairing_->closed(c);
      if (c->authed) closed(c->deviceId, c->name);
      if (guard_) guard_->left(seat(c), unexpected);
      push();
    };
    h.message = [this](const Json &m, const SessionPtr &, const SockPtr &sock) {
      for (const Json &x : in_(m)) message(x, sock.get());
    };
    h.transport = [this](const SessionPtr &) { if (guard_) guard_->moved(); moved(); };
    h.forget = [this](const std::string &id) { if (guard_) guard_->forgot(id); };
    h.heard = [this] { heard(); };
    h.ilOffer = [this](const SessionPtr &c) {
      Json field;
      lane_ = kvm_->offer(c->ilWanted, c->address, field), laneOf_ = c->deviceId;
      return field;
    };
    h.route = [this](const SockPtr &a, const SockPtr &b, const Json &m) { return near_ ? near_->route(a, b, m) : a; };
    h.phoneFree = [this] { link_->poke(), push(); };
    h.rtt = [this](const SessionPtr &) { push(); };
    h.welcome = [](const SessionPtr &c, Json &w) { if (c->tds) w.set("tds", 1); };
    h.noreclaim = [this](const std::string &id) { pairing_->clearReturn(id); if (guard_) guard_->noReturn(id); };
    h.listenError = [this](const std::string &e) { hostError_ = e, log("Can't listen: " + e), push(); };
    h.listening = [this, fp = me.fp] { listening(fp); };
    h.randomHex = randomHex;
    server_ = std::make_unique<Server>(loop_, *quiet_, me.keyPem, me.certPem, tcp, kWord, h);
    relay_ = std::make_unique<HomeRelay>(loop_, me.fp, [this](int fd) { server_->take(fd); }, [this] { push(); }, RelayHost::Times());

    Pairing::Hooks p;
    p.change = [this] { push(); };
    p.request = [this] { open("connection"), push(); };
    p.busy = [this] { return link_ && link_->authed(); };
    p.keep = [this] { return settings_["net"]["keepDevice"].yes(); };
    p.yieldTo = [this] { link_->yieldSession(); };
    p.isQr = [this](const Json &n) { return !qr_.empty() && n.is(qr_) && loop_.now() < qrUntil_; };
    p.isWired = [this, qr = p.isQr](const Json &n) { return (cable_ && cable_->knows(n)) || qr(n); };
    p.consumeQr = [this] { qr_.clear(); };
    p.randomHex = randomHex;
    p.welcome = [this](Json &w) { lanaddrs::welcome(w, server_->port()), w.set("relay", relay_->welcome()); };
    p.onePort = [this] { return one_; };
    if (one_) server_->onePort();
    pairing_ = std::make_unique<Pairing>(*server_, loop_, store_, Pairing::Host{device_["id"].s(), device_["name"].s(), me.fp, kOs, kWord}, p);
    out();
  }
  // The screens of one device, both ways. Made when it's first there and kept; "": what the pages show while nobody is.
  // ch: another stream of the same device (shared/screen-ch.js).
  static std::string stream(const std::string &id, int ch) { return ch ? id + "#" + std::to_string(ch) : id; }
  Screens &screensOf(const std::string &id, int ch = 0) {
    const std::string key = stream(several_ ? id : "", ch);
    auto &x = screens_[key];
    if (x) return *x;
    Screens::Hooks s;
    s.connected = [this, id] { return bool(who(id)); };
    s.tds = [this, id] { const auto c = who(id); return c && c->tds; };
    s.address = [this, id] { const auto c = who(id); return c ? c->address : ""; };
    s.transport = [this, id]() -> std::string { const auto c = who(id); return c && c->ble ? "ble" : "ip"; };
    s.peerOs = [this, id] { const auto c = who(id); return c ? c->os : ""; };
    s.peerName = [this, id] { const auto c = who(id); return c ? c->name : ""; };
    s.send = [this, id](const Json &m) { to(id, m); };
    s.ice = [this] { return !several_ && !guest() && link_ ? link_->oneIce() : Json(); };
    s.inputAllowed = [this] { return settings_["pcScreen"]["input"].yes(); };
#ifdef __APPLE__
    s.input = [this, id, key](const Json &m, const ScreenRect &r) { // its bounds in points: input.js
      if (!settings_["pcScreen"]["input"].yes() || !pointerHome()) return;
      inputFrom_ = id;
      const auto x = screens_.find(key);
      if (x != screens_.end()) for (const ScreenDisplay &d : x->second->displays()) if (const ScreenRect px = PcScreen::screenRect(d, false); px.x == r.x && px.y == r.y && px.w == r.w)
        return macInput_->handle(m, {d.x, d.y, d.w, d.h}, id, who(id) && who(id)->os != "mac" && settings_["keys"]["swapCtrlCmd"].yes());
    };
    if (!ch) s.state = [this, id](Json &m) { if (spaces_ && who(id)) spaces_->state(who(id)->deviceId, m); };
    if (!ch) s.extend = [this, id](PcScreen::Hooks &h) {
      macVirtual_->join(h);
      if (several_) h.extendFree = [this, id] { return extendFree(id); };
    };
#else
    s.input = [this, id](const Json &m, const ScreenRect &r) { inputFrom_ = id, input_->handle(m, input_->screen(r.x, r.y, r.w, r.h)); };
#endif
    s.mayTouch = [this] {
#ifdef __APPLE__
      if (macSettings_.file()["receive"]["input"].is(false)) return false; // Receive screen › Control it
#endif
      const Json m = kvm_ ? kvm_->seen().view["mode"] : Json();
      return !m || m.is("home");
    };
    s.front = [this] { held(); };
    s.focus = [this](bool in) { clips([&](auto &c) { in ? c.sendIfChanged("focus") : c.request(); }); };
    s.inputRelease = [this] { letGo(); };
    s.config = [this] { return screenConfig(); };
    s.viaRtc = [this] { return settings_["monitor"]["webrtc"].yes(); };
    s.field = [this](std::function<void(bool)> fn) { (field_ ? field_ : field_ = TextField::make(loop_))->ask(std::move(fn)); };
    s.log = [this](const std::string &x) { log(x); };
    s.change = [this] {
      if (near_) near_->screens();
      push();
    };
    s.windowState = [this, id](int session, const std::string &status, const std::string &error) { if (pcApps_) pcApps_->windowState(id, session, status, error); };
    s.kdeCapture = [this] { return pcApps_ ? pcApps_->kdeCapture() : ""; };
    s.apps = [this, id] { const auto x = macApps_.find(several_ ? id : ""); return x != macApps_.end() && x->second && x->second->any(); };
    s.cut = [this, id](const Json &m) {
      const auto x = macApps_.find(several_ ? id : "");
      if (m["what"].is("closed")) return void(to(id, Json{{"t", "app.close"}, {"wid", m["wid"]}}));
      if (x != macApps_.end() && x->second && m["what"].is("made")) screensOf(id).dress(x->second->dress(m, screensOf(id).screen().view()));
    };
    if (ch) s.apps = nullptr, s.cut = nullptr; // a Mac's come out of its main one
    s.monitor = [this](const Json &at) { return monitorAt(at); };
    s.bounds = [this] { return monitorBounds(); };
    s.closing = [this](const Json &at) { keepMonitor(at); };
    s.place = [this, key](const std::string &there) { placed(key, there); };
    if (several_) s.follows = [this, id, ch] { return !ch && firstMonitor() == id; };
    s.playing = [this] { return Json{{"on", !settings_["monitor"]["mute"].yes()}, {"volume", settings_["monitor"]["volume"]}}; };
    s.t = [this](const std::string &key, const Json &vars) { return words_(key, vars); };
#ifdef __APPLE__
    s.full = [this] { return macSettings_.file()["receive"]["fullScreen"].yes(); };
#endif
    s.looks = [this] { return Json{{"bar", settings_["monitor"]["bar"]}, {"framegen", settings_["monitor"]["framegen"]}, {"pacing", settings_["monitor"]["pacing"]}}; };
    s.framegen = [this](bool on) { change("monitor", Json{{"framegen", on}}); };
    s.drop = [this, id](const std::vector<std::string> &paths, const Json &at) { if (!box_) return;
#ifdef __APPLE__
      (void)at;
      box_->sending(id).send(paths);
#else
      box_->drop(id).drop(paths, at, false);
#endif
    };
    s.sound = playsToo_, s.soundOff = playsNoMore_;
#ifdef __linux__
    s.popup = [this, id](const std::string &text) {
      const auto c = who(id);
      hud_->show("away", c ? Json{{"key", text}, {"vars", Json{{"name", c->name}, {"Name", c->name}}}} : Json{{"key", text}});
    };
#endif
#ifndef __APPLE__
    if (!ch) s.extend = [this, id](PcScreen::Hooks &h) {
      vdd_->join(h);
      h.needDriver = [this] { open("pc-mac"); }; // the Share screen tab, where Install is
      if (several_) h.extendFree = [this, id] { return extendFree(id); };
    };
#endif
    x = std::make_unique<Screens>(loop_, screenProgram_, s, several_ ? Screens::Which{ch, device_["id"].s()} : Screens::Which{-1, ""});
    return *x;
  }
  Screens *streamOf(const std::string &id, int ch) { // if it's there
    const auto x = screens_.find(stream(id, ch));
    return x == screens_.end() ? nullptr : x->second.get();
  }
  template <class F> void streams(const std::string &id, F fn) { // a device's, the main one first
    fn(screensOf(id));
    if (several_) for (int ch = 1; ch <= ScreenSet::kMore; ch++) if (Screens *x = streamOf(id, ch)) fn(*x);
  }
#ifdef __APPLE__
  bool pointerHome() const {
    const Json m = kvm_ ? kvm_->seen().view["mode"] : Json();
    return !m || m.is("home");
  }
  // No screen on this Mac (a Mac mini by itself): somebody who watches it gets the virtual one (displays.js _fallback). Three tries.
  void headless() {
    bool watched = false;
    eachScreens([&](Screens &x) { watched |= x.pcScreen().mode() != "off" && x.pcScreen().watched(); });
    const bool looked = !screens_.empty() && screens().looked(), held = macVirtual_->held("headless");
    bool real = false;
    const Json more = macExtras_->view();
    if (looked) for (const ScreenDisplay &d : screens().displays()) {
      bool made = d.id == macVirtual_->id();
      for (const Json &e : more.list()) made |= bool(e["displayId"]) && js::str(e["displayId"]) == d.id;
      real |= !made;
    }
    if (!watched || real) headlessTries_ = 0;
    const bool want = watched && looked && !real && permissions_["screen"].is("granted"), failed = held && macVirtual_->id().empty() && !macVirtual_->error().empty();
    if (want == held && !(want && failed)) return;
    if (want && headlessTries_++ >= 3) return;
    if (want) log("No screen on this Mac: the virtual one is shared");
    macVirtual_->hold("headless", want, [this] { eachScreens([](Screens &x) { x.findMonitors(); }); });
  }
  // The desktops and displays of this Mac, for who watches it.
  void desktops() {
    mac::Spaces::Hooks h;
    h.request = [this](const char *c, Json a, int ms, spaces::Done fn) { ms ? helper_->request(c, std::move(a), std::move(fn), ms) : helper_->request(c, std::move(a), std::move(fn)); };
    h.ids = [this] { return ids(); };
    h.line = [this](const std::string &id) -> std::optional<mac::Spaces::Line> {
      mac::Spaces::Line l;
      const auto came = [&l](const auto &c) {
        if (!c) return;
        l.ctx = {c, c->ws.get(), c->alt.get(), c->authed, c->released, c->ws && c->ws->ws->open()};
      };
      const auto went = [&l](const auto &k, std::shared_ptr<const void> of) { // what it's on stands for it
        if (const auto s = k.socket()) l.link = {of ? std::move(of) : s, s.get(), nullptr, k.authed(), false, s->open()};
      };
      if (several_) {
        const auto s = mesh_ ? mesh_->hub().find(id) : nullptr;
        if (!s) return {};
        if (s->link()) went(*s->link(), s->link());
        return came(s->ctx()), l.linkUp = s->guest(), l.hostUp = s->hosting(), l;
      }
      const SessionPtr c = guest();
      if (c && c->deviceId == id) return came(c), l.hostUp = true, l;
      if (c || !link_ || !link_->authed() || !now() || now()->deviceId != id) return {};
      return went(*link_, nullptr), l.linkUp = true, l;
    };
    h.screen = [this](const std::string &id) {
      const auto x = screens_.find(several_ ? id : "");
      if (x == screens_.end()) return Json();
      Json s = x->second->pcScreen().seen();
      if (s["mode"].is("extend")) s.set("want", macVirtual_->id().empty() ? Json() : Json(macVirtual_->id()));
      return s;
    };
    h.displays = [this] {
      Json l = Json::List{};
      const Json more = macExtras_->view();
      if (!screens_.empty()) for (const ScreenDisplay &d : screens().displays()) {
        bool made = d.id == macVirtual_->id();
        for (const Json &e : more.list()) made |= bool(e["displayId"]) && js::str(e["displayId"]) == d.id;
        l.push(Json{{"id", strtod(d.id.c_str(), nullptr)}, {"label", !d.label.empty() ? d.label : d.internal ? std::string("Built-in display") : "Display " + d.id}, {"primary", d.primary}, {"virtual", made}, {"w", std::round(d.w * d.scale)}, {"h", std::round(d.h * d.scale)}});
      }
      return l;
    };
    h.held = [this] { return macVirtual_->held("apps-open"); };
    h.remote = [this] { return settings_["pcScreen"]["remote"].yes(); };
    h.input = [this] { return settings_["pcScreen"]["input"].yes(); };
    h.home = [this] { return pointerHome(); };
    h.sharing = [this] { return sharing().mode() != "off"; };
    h.send = [this](const std::string &id, const Json &m) { to(id, m); };
    h.locked = mac::consoleLocked;
    h.change = [this] { push(); };
    h.again = [this](const std::string &id) { screensOf(id).pcScreen().tellAgain(); };
    h.mirror = [this](const Json &display, bool start) { // as Mirror does, without the main display
      Json part = macSettings_.file()["sharing"];
      part.set("displayId", display), macSettings_.file().set("sharing", part);
      Json v = macSettings_.file()["virtual"];
      v.set("enabled", false), macSettings_.file().set("virtual", v), settings_.set("virtual", v);
      if (settings_["sharing"].kind() == Json::Object) settings_.ref("sharing").set("displayId", display);
      settings_.ref("pcScreen").set("monitor", js::str(display));
      save();
      if (start || sharing().mode() == "extend") sharing().setMode("mirror");
      else sharing().apply();
      push();
    };
    spaces_ = std::make_unique<mac::Spaces>(loop_, std::move(h), several_);
  }
#endif
  // More screens of one computer, each a window of its own: made when the first one starts and kept for the next time.
  void screenSaid(const std::string &id, const Json &m, const void *ws) {
    const bool state = m["t"].is("screen.state"), on = m["on"].yes();
    if (!several_ || !js::truthy(m["ch"])) {
      screensOf(id).message(m, ws);
      return several_ && state && on ? follow(id, m) : void();
    }
    const int ch = m["ch"].i();
    if (!m["ch"].is(ch) || ch < 1 || ch > ScreenSet::kMore) return;
    Screens *x = streamOf(id, ch);
    if (!x && !(state && on)) return;
    if (!x) x = &screensOf(id, ch);
    x->message(m, ws);
    if (!state) return;
    if (on && !x->shown()) x->screen().open();
    else if (!on) x->hide();
  }
  // Monitor 2 per device (#256, shared/screen-viewers.js). The first one stays with its device while it's open, and is the
  // selected one's again once it's closed; "": that one has a window of its own.
  bool showing(const std::string &id) const {
    const auto x = screens_.find(id);
    return x != screens_.end() && x->second->shown();
  }
  const std::string &firstMonitor() const {
    if (first_.empty() || !showing(first_)) {
      const std::string id = mesh_ ? mesh_->hub().selectedId() : "";
      first_ = showing(id) ? "" : id;
    }
    return first_;
  }
  // The first Monitor 2 open and showing nothing goes to a device that starts sharing: a PC driving this one shared its Extend
  // screen while another device was selected, and nothing came.
  void follow(const std::string &from, const Json &m) {
    const std::string first = firstMonitor();
    if (from == first || !showing(first) || screensOf(first).screen().view()["state"].is("on") || showing(from)) return;
    if (m["by"] && !m["by"].is(device_["id"].s())) return; // another computer asked it to: it watches it, not us
    log("[screen] Monitor 2 follows " + from + ": it shares its screen");
    mesh_->hub().select(from);
    screensOf(first).hide(), first_ = from;
    screensOf(from).screen().open();
  }
  // The page's device's Monitor 2, else the first one.
  const std::string &monitorOf() const {
    static const std::string kOne;
    if (!several_ || !mesh_) return kOne;
    const std::string &id = mesh_->hub().selectedId(), &first = firstMonitor();
    return first.empty() || showing(id) ? id : first;
  }
  Screens &monitor2() { return screensOf(monitorOf()); }

  // ---- where its window is: our monitors as the pages count them, against the system's pixels ----

  Json monitorAt(const Json &at) const { // the one with most of it, or the main one
    const Json *best = nullptr;
    double most = 0;
    for (const Json &d : sys_["displays"].list()) {
      const Json &n = d["native"];
      const double w = std::min(at["x"].num() + at["w"].num(), n["x"].num() + n["width"].num()) - std::max(at["x"].num(), n["x"].num());
      const double h = std::min(at["y"].num() + at["h"].num(), n["y"].num() + n["height"].num()) - std::max(at["y"].num(), n["y"].num());
      if (w > 0 && h > 0 && w * h > most) most = w * h, best = &d;
      else if (!best && d["primary"].yes()) best = &d;
    }
    if (!best) return {};
    const Json &n = (*best)["native"], &b = (*best)["bounds"];
    return Json{{"w", b["width"]}, {"h", b["height"]}, {"width", n["width"]}, {"height", n["height"]}, {"scale", (*best)["scaleFactor"]}, {"native", n}, {"bounds", b}};
  }
  Json monitorBounds() const { // settings.windows.monitor, in points, as today's app keeps it
    const Json &b = settings_["windows"]["monitor"], main = monitorAt(Json());
    if (!main) return {};
    const double w = b["width"].num(1280), h = b["height"].num(720);
    if (b["x"].kind() == Json::Number && b["y"].kind() == Json::Number)
      for (const Json &d : sys_["displays"].list()) {
        const Json &p = d["bounds"], &n = d["native"];
        const double x = b["x"].num() + w / 2, y = b["y"].num() + h / 2, k = d["scaleFactor"].num(1);
        if (x < p["x"].num() || y < p["y"].num() || x >= p["x"].num() + p["width"].num() || y >= p["y"].num() + p["height"].num()) continue;
        return Json{{"x", std::round(n["x"].num() + (b["x"].num() - p["x"].num()) * k)}, {"y", std::round(n["y"].num() + (b["y"].num() - p["y"].num()) * k)}, {"w", std::round(w * k)}, {"h", std::round(h * k)}};
      }
    const Json &n = main["native"];
    const double k = main["scale"].num(1), pw = std::round(w * k), ph = std::round(h * k);
    return Json{{"x", std::round(n["x"].num() + (n["width"].num() - pw) / 2)}, {"y", std::round(n["y"].num() + (n["height"].num() - ph) / 2)}, {"w", pw}, {"h", ph}};
  }
  void keepMonitor(const Json &at) {
    const Json m = monitorAt(at);
    if (!m || at["w"].num() < 1) return;
    const double k = m["scale"].num(1);
    const Json &n = m["native"], &b = m["bounds"];
    settings_.ref("windows").set("monitor", Json{{"x", std::round(b["x"].num() + (at["x"].num() - n["x"].num()) / k)}, {"y", std::round(b["y"].num() + (at["y"].num() - n["y"].num()) / k)},
      {"width", std::round(at["w"].num() / k)}, {"height", std::round(at["h"].num() / k)}});
    save();
  }
  // shared/screen-place.js: a window whose device put it on one of our monitors fills it; two or more share it in a grid. One
  // whose place goes keeps where it is.
  void placed(const std::string &key, std::string there) {
    const auto x = screens_.find(key);
    if (x == screens_.end() || !x->second || !x->second->there()) there.clear();
    const auto was = std::find_if(placed_.begin(), placed_.end(), [&](const auto &p) { return p.first == key; });
    const std::string before = was == placed_.end() ? "" : was->second;
    if (before == there) return;
    if (there.empty()) placed_.erase(was);
    else if (was != placed_.end()) was->second = there;
    else placed_.push_back({key, there});
    if (!before.empty()) layOut(before);
    if (!there.empty()) layOut(there);
  }
  void layOut(const std::string &there) {
    for (const Json &d : sys_["displays"].list()) {
      if (js::str(d["id"]) != there) continue;
      std::vector<Screens *> here;
      for (const auto &[key, p] : placed_) if (p == there) here.push_back(screens_[key].get());
      const Json &n = d["native"];
      for (size_t k = 0; k < here.size(); k++) here[k]->cell(n["x"].num() + n["width"].num() / 2, n["y"].num() + n["height"].num() / 2, int(k), int(here.size()));
    }
  }

  // ---- this computer's screen to several devices (screenset.h) ----

  static bool wayland() {
#ifdef __linux__
    const char *type = getenv("XDG_SESSION_TYPE");
    return type && std::string_view(type) == "wayland";
#else
    return false;
#endif
  }

  void screenSet() {
    ScreenSet::Hooks h;
    h.connected = [this] { return ids(); };
    h.selected = [this] { return mesh_->hub().selectedId(); };
    h.device = [this](const std::string &id) { const auto c = who(id); return Json{{"name", c ? c->name : ""}, {"os", c ? c->os : ""}}; };
    h.displays = [this] { return shareable(); };
    h.unit = [this](const std::string &id, int ch) -> ScreenUnit & { return screensOf(id, ch).pcScreen(); };
    h.change = [this] { push(); };
    set_ = std::make_unique<ScreenSet>(std::move(h));
  }
  // PcScreen.displayModel: our monitors in pixels, the main one's corner at 0, by the capture's own names.
  Json shareable() const {
    const auto any = screens_.empty() ? nullptr : screens_.begin()->second.get();
    if (!any) return Json(Json::List{});
    const auto &all = any->displays();
    double ox = 0, oy = 0;
    for (const auto &d : all) if (d.primary) { const ScreenRect r = PcScreen::screenRect(d, wayland()); ox = r.x, oy = r.y; break; }
    Json l = Json::List{};
    for (const auto &d : all) {
      const ScreenRect r = PcScreen::screenRect(d, wayland());
      const Json m = monitorAt(Json{{"x", r.x}, {"y", r.y}, {"w", r.w}, {"h", r.h}});
      l.push(Json{{"id", d.id}, {"name", !d.label.empty() ? d.label : d.internal ? "Built-in screen" : "Monitor " + std::to_string(l.list().size() + 1)}, {"x", r.x - ox}, {"y", r.y - oy}, {"w", r.w}, {"h", r.h}, {"scale", m ? m["scale"] : Json(1)}, {"primary", d.primary}});
    }
    return normalizeDisplays(l);
  }
  // Whom the tray's and the page's Mode act on.
  PcScreen &sharing() { return screensOf(set_ ? set_->active() : "").pcScreen(); }
  // May this device go on Extend? One that left gives the virtual display up here; it stays on, and this one takes it over.
  bool extendFree(const std::string &id) {
    for (auto &[other, x] : screens_) {
      if (other == id || x->pcScreen().mode() != "extend") continue;
      if (x->pcScreen().busy() || who(other)) return false;
      return x->pcScreen().giveUp(), true;
    }
    return true;
  }
  // The same for a web device, in its shape, while Share screen isn't using it.
  WebHost::Extend webExtend() {
    WebHost::Extend x;
    x.can = [this] {
      const Json v = vdd_->view();
      return v["installed"].yes() && (webExtends_ || (!v["on"].yes() && std::none_of(screens_.begin(), screens_.end(), [](auto &s) { return s.second->pcScreen().mode() == "extend"; })));
    };
    x.display = [this](const Json &dev, std::function<void(WebCap::Display)> done) {
      const bool has = dev["w"].num() > 0 && dev["h"].num() > 0;
      double w = has ? dev["w"].num() / 2 : 1920, h = has ? dev["h"].num() / 2 : 1080;
      const double k = std::max(1.0, 720 / std::min(w, h));
      const int iw = int(std::round(w * k / 2)) * 2, ih = int(std::round(h * k / 2)) * 2;
      webExtends_ = true;
      vdd_->addMode(iw, ih); // (off: it's read when it starts)
      vdd_->setOn(true, [this, iw, ih, done](bool, std::optional<PcScreen::Monitor> mon) {
        if (!mon || mon->name.empty()) return webExtends_ = false, done({});
        vdd_->setMode(iw, ih, [this, done, was = *mon](std::optional<PcScreen::Monitor> n) {
          const PcScreen::Monitor now = n ? *n : was;
          screens().findMonitors([this, done, now] {
#ifdef __linux__
            const char *type = getenv("XDG_SESSION_TYPE");
            const bool wl = type && std::string_view(type) == "wayland";
            for (const ScreenDisplay &d : screens().displays()) {
              const ScreenRect r = PcScreen::screenRect(d, wl);
              if (r.x == now.x && r.y == now.y) return done(d);
            }
            if (!wl) return done({});
            ScreenDisplay d;
            d.id = now.name, d.x = now.x, d.y = now.y, d.w = now.w, d.h = now.h, d.scale = 1;
            done(d);
#else
            for (const ScreenDisplay &d : screens().displays()) {
              const ScreenRect r = PcScreen::screenRect(d, false);
              if (r.x == now.x && r.y == now.y) return done(d);
            }
            done({});
#endif
          });
        });
      });
    };
    x.release = [this] { if (std::exchange(webExtends_, false)) vdd_->setOn(false, [](bool, std::optional<PcScreen::Monitor>) {}); };
    return x;
  }
#ifdef _WIN32
  void virtualMonitor() { // the Virtual Display Driver
    VddWin::Hooks h;
    const auto ps = std::make_shared<ps::Run>(ps::real(loop_));
    const auto run = std::make_shared<Firewall::Run>(runner(loop_));
    const std::string scripts = fs::weakly_canonical(app_ / "scripts").u8string();
    h.helper = [this](const std::string &c, const Json &a, std::function<void(const std::string &, const Json &)> fn) { helper_->request(c, a, std::move(fn)); };
    h.script = [ps, scripts](const std::string &name, const ps::Args &args, bool admin, int ms, VddWin::Said fn) { (*ps)(admin ? ps::elevated(scripts, name, args) : ps::script(scripts, name, args), ms, std::move(fn)); };
    h.refuse = [](const std::string &name) { return ps::refuse({getenv("PORTABLE_EXECUTABLE_DIR") != nullptr, ps::admin()}, name); };
    h.fetch = [this](const std::string &url, const std::string &sha, const std::string &file, std::function<void(const std::string &)> fn) { ps::fetch(loop_, url, sha, file, std::move(fn)); };
    h.run = [run](const std::vector<std::string> &c, int ms, std::function<void(bool)> fn) { (*run)(c, ms, [fn = std::move(fn)](const Firewall::Ran &r) { fn(r.code == 0); }); };
    h.read = [](const std::string &p) { return places::taken(p) ? std::optional<std::string>(ps::result(p, "")) : std::nullopt; };
    h.write = [](const std::string &p, const std::string &x) { // in place: we may change what's in that folder, and it's the driver's
      std::ofstream o(fs::u8path(p), std::ios::binary | std::ios::trunc);
      return o.write(x.data(), std::streamsize(x.size())), o.close(), bool(o);
    };
    h.remove = [](const std::string &p) { places::remove(p); };
    h.change = [this] { push(); };
    const char *const root = getenv("SystemRoot");
    vdd_ = std::make_unique<VddWin>(loop_, VddWin::Here{data_.u8string(), helperFile_, std::string(root && *root ? root : "C:\\Windows") + "\\System32\\schtasks.exe"}, std::move(h));
    // Once the helper is there: one a crash left on goes, then the added ones come.
    helper_->onReady.push_back([this] {
      if (std::exchange(vddLooked_, true)) return;
      vdd_->check([this] { extras(); });
    });
  }
  void extras() { if (several_) vdd_->setExtras(settings_["pcScreen"]["virtuals"], [this] { eachScreens([](Screens &x) { x.findMonitors([] {}); }), push(); }); }
  // An added display's own id, "" while it isn't on the desktop: the driver's monitor of that slot, by its place as Extend's.
  std::string virtualDisplay(const Json &slot) const {
    const Json all = vdd_->extrasView();
    const auto m = std::find_if(all.list().begin(), all.list().end(), [&](const Json &x) { return x["slot"].num(-1) == slot.num(); });
    if (m == all.list().end() || screens_.empty()) return "";
    std::string best;
    double gap = 16;
    for (const ScreenDisplay &d : screens_.begin()->second->displays()) {
      const ScreenRect r = PcScreen::screenRect(d, false);
      const double g = std::abs(r.x - (*m)["x"].num()) + std::abs(r.y - (*m)["y"].num());
      if (g <= gap) best = d.id, gap = g;
    }
    return best;
  }
  // Share screen › Add virtual display: one more monitor of the driver, shared to a device like any screen. Up to ten.
  void addedDisplays(const std::string &name, const Json &a, const Json &b) {
    static const std::pair<int, int> kSizes[] = {{1280, 720}, {1920, 1080}, {2560, 1440}, {3840, 2160}};
    const Json &size = name == "addVirtual" ? a : b;
    const auto is = std::find_if(std::begin(kSizes), std::end(kSizes), [&](const auto &s) { return size["width"].num() == s.first && size["height"].num() == s.second; });
    const Json::List was = settings_["pcScreen"]["virtuals"].list();
    const auto at = [&](double slot) { return std::any_of(was.begin(), was.end(), [&](const Json &v) { return v["slot"].num() == slot; }); };
    Json::List next;
    if (name == "addVirtual") {
      int slot = 1;
      while (at(slot)) slot++;
      if (slot > 10 || !vdd_->view()["installed"].yes()) return;
      const auto [w, h] = is == std::end(kSizes) ? kSizes[1] : *is;
      next = was, next.push_back(Json{{"slot", slot}, {"width", w}, {"height", h}});
    } else if (a.kind() != Json::Number || !at(a.num())) return;
    else if (name == "resizeVirtual") {
      if (is == std::end(kSizes)) return;
      for (Json v : was) {
        if (v["slot"].num() == a.num()) {
          if (v["width"].num() == is->first && v["height"].num() == is->second) return;
          v.set("width", is->first), v.set("height", is->second);
        }
        next.push_back(v);
      }
    } else { // the devices it was shared to get nothing
      const std::string gone = virtualDisplay(a);
      if (!gone.empty() && set_) {
        const Json now = set_->view();
        for (const Json &t : now["targets"].list()) if (t["mode"].is("mirror") && t["monitor"].is(gone.c_str())) set_->setTarget(t["id"].s(), Json{{"mode", "off"}});
      }
      for (const Json &v : was) if (v["slot"].num() != a.num()) next.push_back(v);
    }
    settings_.ref("pcScreen").set("virtuals", Json(std::move(next)));
    save(), extras(), push();
  }
#elif defined __linux__
  void virtualMonitor() {
    Vdd::Hooks h = Vdd::real(loop_);
    h.change = [this] { push(); };
    h.log = [this](const std::string &x) { log(x); };
    h.ask = [this](const std::string &message, const std::string &detail, std::function<void(bool)> fn) {
      window_->call("message", Json{{"type", "question"}, {"title", "TwinDesk"}, {"buttons", Json::List{"Switch it off", "Leave it on"}}, {"def", 0}, {"cancel", 1}, {"message", message}, {"detail", detail}},
        [fn = std::move(fn)](const Json &r) { fn(r["button"].is(0)); });
    };
    vdd_ = std::make_unique<Vdd>(loop_, Vdd::here(data_.u8string(), installed()), std::move(h));
    vdd_->check(); // can this desktop add one? (and one a crash left on goes)
  }
#endif
  const Screens *screensNow() const {
    const auto x = screens_.find(monitorOf());
    const auto y = x == screens_.end() ? screens_.find("") : x;
    return y == screens_.end() ? nullptr : y->second.get();
  }
  Screens &screens() { return screensOf(mesh_ ? mesh_->hub().selectedId() : ""); }
  template <class F> void eachScreens(F fn) { for (auto &x : screens_) fn(*x.second); }
  // The clipboard, with one device or several.
  template <class F> void clips(F fn) {
    if (clip_) fn(*clip_);
    if (clipAll_) fn(*clipAll_);
  }
  template <class F> void sounds(F fn) {
    if (sound_) fn(*sound_);
    if (soundAll_) fn(*soundAll_);
  }
  // The crossing's own, on its thread, waited for.
  template <class F> void crossing(F fn) {
    several_ ? kvm_->mesh([&](MeshKvm &k, LayoutSync &) { fn(k); }) : kvm_->one([&](Kvm &k) { fn(k); });
  }

  AppPart part() {
    AppPart p{loop_, *window_, *pages_, *helper_, app_, data_, [this] { return ++ids_; }, [this]() -> const Json & { return settings_; }, {}, [this] { push(); }, [this](const std::string &x) { log(x); }, [this] { return now(); }, [this](const Json &m) { tell(m); },
      [this]() -> const Json & { return sys_; }, [this](const std::string &tab) { open(tab); }};
    p.keep = [this](const char *section, const Json &v) {
      Json &x = settings_.ref(section);
      for (const auto &[k, y] : v.map()) x.set(k, y);
      save(), push();
    };
    p.tdsound = soundProgram_;
    if (!several_) return p;
    p.peers = [this] { return all(); };
    p.to = [this](const std::string &id, const Json &m) { return to(id, m); };
    p.may = [this](const std::string &id, const char *feature, bool out) { return may(id, feature, out); };
    return p;
  }
  // Keep history: what was copied and the notifications, encrypted. And the chats of a phone's apps.
  void kept() {
    HistoryKeeper::Hooks h;
    h.post = [this](std::function<void()> fn) { loop_.post(std::move(fn)); };
    h.now = [] { return int64_t(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count()); };
    h.clips = [this] {
      std::vector<clip::Item> l;
      clips([&](auto &c) { l = c.recent(); });
      return l;
    };
    h.putClips = [this](std::function<std::vector<clip::Item>(std::vector<clip::Item>)> fn) { clips([&](auto &c) { c.recent(fn); }); };
    h.size = [this] { return settings_["clipboard"]["historySize"].num(); };
    h.notifs = [this] { return notifs_->all().history(); };
    h.putNotifs = [this](Json l) { notifs_->all().history(std::move(l)); };
    h.change = [this] { push(); };
    historySafe_ = std::make_unique<Safe>(Safe::here("TwinDesk", data_));
    history_ = std::make_unique<HistoryKeeper>(data_, HistKeep::wrap(*historySafe_), h);
    Chats::Hooks c;
    c.want = [this] { return settings_["ui"]["chats"].yes(); };
    c.who = [this] { return isPhone() ? active() : ""; };
    c.phone = [this](const std::string &id) { const auto p = who(id); return p && phoneOs(p->os); };
    c.send = [this](const std::string &id, const Json &m) { return to(id, m); };
    c.change = [this] { push(); };
    c.away = [this](std::function<void()> job) { box_->disk().run([job = std::move(job)]() -> std::function<void()> { return job(), [] {}; }); };
    c.log = [this](const std::string &x) { log(x); };
    chats_ = std::make_unique<Chats>(loop_, !several_, data_, c);
  }
  // Several devices: each has a session of its own, and what serves all of them hears of every one.
  void severally(const Identity &me, int tcp) {
    AppSeveral::Options o;
    o.id = device_["id"].s(), o.name = device_["name"].s(), o.key = me.keyPem, o.cert = me.certPem, o.fp = me.fp, o.port = tcp, o.win = kWin, o.mac = kMac;
    AppSeveral::Hooks h;
    h.came = [this](const MeshSessionPtr &c) { if (guard_) guard_->came(seat(c)); };
    h.left = [this](const MeshSessionPtr &c, bool unexpected) { if (guard_) guard_->left(seat(c), unexpected); };
    h.moved = [this](const MeshSessionPtr &) { if (guard_) guard_->moved(); };
    h.forget = [this](const std::string &id) { if (guard_) guard_->forgot(id); };
    h.change = [this] { push(); };
    h.request = [this] { open("connection"), push(); };
    h.requestDone = [this] { qr_.clear(); };
    h.qr = [this](const Json &n) { return !qr_.empty() && n.is(qr_) && loop_.now() < qrUntil_; };
    h.cable = [this](const Json &n) { return cable_ && cable_->knows(n); };
    h.iceFor = [this](const MeshSessionPtr &c) { return cable_ ? cable_->iceFor(onCable(*c)) : Json(); };
    h.tailIceFor = [this](const MeshSessionPtr &c) { return tail_.iceFor(c->os, c->ble, c->address, c->name); };
    h.log = [this](const std::string &x) { log(x); };
    h.listenError = [this](const std::string &e) { hostError_ = e, log("Can't listen: " + e), push(); };
    h.listening = [this, fp = me.fp] { listening(fp); };
    h.onePort = [this] { return one_; };
    h.resolve = [this](const std::string &id) { return discovery_ ? discovery_->get(id) : Json(); };
    h.addresses = [this] {
      std::vector<std::string> l;
      const Json a = addresses();
      for (const Json &x : a.list()) l.push_back(x.s());
      return l;
    };
    h.net = &box_->net;
    h.http = [this](const HttpServer::AskedPtr &a) { return (cable_ && cable_->request(a)) || phoneAsked(a) || (drive_ && drive_->request(a)) || box_->request(a); };
    h.fx2Port = [this] { return box_->fx2Port(); };
    h.fx2Wait = [this](int ms, std::function<void()> done) { return box_->fx2Wait(ms, std::move(done)); };
    h.fx2 = [this] { return box_->warm(); };
    h.lane = [this](Json &field) { return kvm_->lane(field); };
    h.offer = [this](const Json &il, const std::string &ip, Json &field) { return kvm_->offer(il, ip, field); };
    h.accept = [this](const LanePtr &l, const Json &il, const std::string &ip) { return kvm_->accept(l, il, ip); };
    h.route = [this](const MeshSockPtr &a, const MeshSockPtr &b, const Json &m) { return near_ ? near_->route(a, b, m) : a; };
    h.up = [this](const Peer &c, bool mesh, LanePtr lane) { arrived(c, mesh, std::move(lane)); };
    h.down = [this](const std::string &id, const std::string &name) { gone(id, name); };
    h.selected = [this](const std::string &id) { chosen(id); };
    h.transport = [this](const std::string &id) { moved(id); };
    h.message = [this](const std::string &id, const Json &m, const void *sock) { message(m, sock, id); };
    mesh_ = std::make_unique<AppSeveral>(loop_, *quiet_, store_, std::move(o), std::move(h));
    if (one_) mesh_->server().onePort();
    screenSet();
    layoutWatch_ = std::make_unique<plug::Watcher>(loop_, data_.u8string(), false, [this](const char *, const std::string &name) {
      if (name != "multi.json") return;
      loop_.cancel(layoutSoon_), layoutSoon_ = loop_.after(400, [this] { layoutSoon_ = 0, layoutEdited(); });
    });
  }
  // Another program wrote a newer layout into multi.json (multi-layout-watch.js). Our own is never newer than what we have.
  void layoutEdited() {
    const Json l = store_.read("multi.json", Json())["layout"];
    if (!kvm_ || l.kind() != Json::Object) return;
    bool took = false;
    kvm_->mesh([&](MeshKvm &, LayoutSync &s) { took = s.importIfNewer(l); });
    if (took) push();
  }
  void arrived(const Peer &c, bool mesh, LanePtr lane) {
    const std::string id = c.deviceId;
    log("Connected: " + c.name + (c.tds ? ", it has TdStream" : ", no TdStream there") + ", " + std::to_string(ids().size()) + " now");
    if (invited_["id"].is(id)) invited_ = Json();
#ifdef __APPLE__
    if (mesh_ && !c.host) endpoints_.connected(mesh_->hub().links().get(id));
    if (mac::settles(connect_, id)) connect_ = Json();
#endif
    meshes_[id] = mesh;
    if (phoneOs(c.os)) phoneCame(c);
    known();
    lines();
    MeshKvm::Peer p;
    p.id = id, p.name = c.name, p.os = c.os, p.ble = c.ble, p.mesh = mesh, p.dialled = c.host, p.lane = std::move(lane);
    const uint32_t padLane = p.lane ? p.lane->id() : 0;
    pulses_[id] = p.lane ? p.lane->pulse() : nullptr;
    kvm_->up(std::move(p));
    if (discovery_) discovery_->wantProbes = false;
    if (set_) set_->came(id);
    streams(id, [](Screens &x) { x.welcome(); }), clipAll_->welcome(id);
    soundAll_->added(id);
    if (Sound *x = soundAll_->of(id)) x->welcome();
    mic_->welcome(id);
    box_->connected(id), refused_.clear(), fclip_->connected(true), notifs_->welcome(id), hud_->session(true), hand_->welcome(id);
    if (deckHere_ && c.host) {
      auto &d = decks_[id];
      if (!d) d = deckFor(id);
      d->client();
    }
    ctlAll_->welcome(id), pairs_->welcome(id), remote_->welcome(c, padLane);
    if (plug_) plug_->up(id);
    if (drive_) drive_->up(id);
    if (cam_) cam_->welcome(id);
    if (cable_) cable_->welcome(id);
    if (tools_) tools_->welcome(id);
    if (guard_) guard_->welcome(c);
    if (pcApps_) pcApps_->welcome(id);
    if (peerApps_) peerApps_->welcome(id, c.os);
    macCame(id);
#ifdef __APPLE__
    universalControl();
#endif
    if (rezume_) rezume_->welcome(id);
    if (managers_) managers_->welcome(id);
    if (fullKvm_) fullKvm_->welcome(id);
    came(c);
    push();
  }
  void gone(const std::string &id, const std::string &name) {
    log("Disconnected: " + name);
    if (!kvm_) return; // we're ending: the rest is gone already
    const bool any = !ids().empty();
    kvm_->down(id), known(), lines();
    if (!who(id)) {
      phoneGone(id), remote_->closed(id);
      if (plug_) plug_->down(id);
      if (drive_) drive_->down(id);
      if (cam_) cam_->closed(id);
      if (cable_) cable_->closed(id);
      if (tools_) tools_->closed(id);
      if (guard_) guard_->closed(id);
      if (peerApps_) peerApps_->closed(id);
      if (rezume_) rezume_->closed(id);
      if (const auto a = macApps_.find(id); a != macApps_.end() && a->second) a->second->closed();
      if (flick_) flick_->flick().closed(id);
      if (moving_) moving_->closed(id, name);
      if (managers_) managers_->closed(id);
      if (fullKvm_) fullKvm_->closed(id);
      left(id);
      infos_.erase(id);
      if (photo_ && !canPhoto()) photo_->ended();
    }
    if (const auto d = decks_.find(id); d != decks_.end() && d->second) d->second->closed();
    if (inputFrom_ == id || !any) letGo();
    if (pcApps_) pcApps_->closed(id); // its windows' pictures end before what sends them
    streams(id, [](Screens &x) { x.closed(); }), clipAll_->closed(id);
    if (set_ && !who(id)) set_->gone(id);
    if (settings_["pcScreen"]["stopOnDrop"].yes()) loop_.after(0, [this, id] { stopGone(id); });
    if (Sound *x = soundAll_->of(id)) x->closed(name);
    if (mic_) mic_->closed(id);
    soundAll_->removed(), box_->closed(id), fclip_->closed(id), fclip_->connected(any);
    if (notifs_) notifs_->closed(id);
    if (ctlAll_) ctlAll_->closed(id);
    if (hud_) hud_->session(any);
    if (discovery_) discovery_->wantProbes = !any;
    push();
  }
  // Share screen › Stop sharing when a device disconnects. A new connection of its is up again by then.
  void stopGone(const std::string &id) {
    const auto x = screens_.find(id);
    if (!kvm_ || x == screens_.end() || x->second->pcScreen().mode() == "off" || who(id)) return;
    if (x->second->pcScreen().busy()) return void(loop_.after(1000, [this, id] { stopGone(id); })); // Extend still coming on: setMode does nothing until it is
    x->second->pcScreen().setMode("off");
  }
  void chosen(const std::string &id) {
    if (!kvm_) return;
    const auto c = who(id);
    log("[mesh] selected: " + (c ? c->name : "none"));
    if (kMac && c && came_.count(c->deviceId)) came_[c->deviceId] = ++coming_;
    if (pairs_) pairs_->show(id);
    if (ctlAll_) ctlAll_->look();
    kvm_->mesh([&](MeshKvm &k, LayoutSync &) { k.selected(id); });
    hubMoves();
    if (near_) near_->closed(); // Wi-Fi made when it's needed goes with the one that's selected
    if (near_ && c) near_->welcome();
    if (tools_) tools_->selected(id);
    soundAll_->changed();
    if (mic_) mic_->selected();
    push();
  }
  // Every phone has its screen, apps and wireless debugging of its own (phones.js); the pages show the active one's.
  void phoneCame(const Peer &c) {
    const std::string &id = c.deviceId;
    came_[id] = ++coming_;
    AppAndroid *a = droidOf(id);
    if (!a) {
      const auto free = std::find_if(phones_.begin(), phones_.end(), [](const auto &x) { return x->id.empty(); });
      OnePhone &x = free != phones_.end() ? **free : addPhone();
      x.id = id, a = x.android.get();
      kvm_->mesh([&](MeshKvm &, LayoutSync &) { (*hands_)[id] = a->hand(*handLoop_, handBack_); });
    }
    if (connecting_ && connecting_["id"].is(id)) connected("");
    a->welcome(c), iphone_->welcome(c), chats_->welcome(id);
    if (id == hubPhone_) hub_->welcome();
    else hubMoves();
  }
  void phoneGone(const std::string &id) {
    came_.erase(id);
    if (AppAndroid *a = droidOf(id)) a->closed();
    if (iphone_) iphone_->closed(id);
    if (chats_) chats_->closed(id);
    if (hub_ && id == hubPhone_) hubPhone_.clear(), hub_->closed();
    hubMoves();
  }
  // Calls, messages, photos and files are one phone's at a time: the active one's, and the one with a call keeps them until it's
  // over (phonehub-link.js).
  void hubMoves() {
    if (!several_ || !hub_ || (!hubPhone_.empty() && who(hubPhone_) && hub_->busy())) return;
    const std::string next = isPhone() ? active() : "", was = hubPhone_;
    if (next == was) return;
    const auto left = who(was);
    hubPhone_ = next;
    if (!was.empty()) {
      const auto c = phoneNow();
      log("[phone] Calls, Messages and Photos leave " + (left ? left->name : was) + " for " + (next.empty() ? "no phone" : c->name));
      to(was, Json{{"t", "hub.policy"}, {"calls", false}, {"messages", false}, {"media", false}, {"files", false}, {"bt", false}}); // it stops sending them here
      hub_->closed();
    }
    if (!next.empty()) hub_->welcome();
  }
  // A paired phone's tile: it's asked, and has a while to come.
  void connectPhone(const std::string &id) {
    if (who(id)) return;
    if (cable_ && (several_ || !isPhone()) && cable_->connect(id)) {
      std::string name = "The phone";
      const Json l = guests();
      for (const Json &p : l.list()) if (p["id"].is(id) && !p["name"].s().empty()) name = p["name"].s();
      loop_.cancel(connectTimer_);
      connecting_ = Json{{"id", id}, {"name", name}}, phoneSays_.clear();
      connectTimer_ = loop_.after(8000, [this, name] { connected(name + " didn’t answer. Open TwinDesk on it."); });
      return push();
    }
    const Json d = discovery_ ? discovery_->get(id) : Json();
    if (!d || !phone(d)) return phoneSays_ = "That phone isn’t nearby any more.", push();
    loop_.cancel(connectTimer_);
    connecting_ = Json{{"id", d["id"]}, {"name", d["name"]}}, phoneSays_.clear();
    connectTimer_ = loop_.after(8000, [this, name = d["name"].s()] { connected(name + " didn’t answer. Open TwinDesk on it."); });
    discovery_->invite(d["address"].s());
    loop_.after(700, [this, id, at = d["address"].s()] { if (discovery_ && connecting_ && connecting_["id"].is(id)) discovery_->invite(at); }); // UDP may drop one
    push();
  }
  void connected(const std::string &say) {
    loop_.cancel(connectTimer_), connectTimer_ = 0, connecting_ = Json(), phoneSays_ = say, push();
  }
  Json known(const std::string &id) const { // a paired device, connected or not
    const Json l = mesh_ ? mesh_->hub().peers() : Json();
    for (const Json &x : l.list()) if (!id.empty() && x["id"].is(id)) return x;
    return {};
  }
  // What the crossing knows of each device: told again when it's not as it was.
  void known() {
    std::map<std::string, KvmInput::Device> l;
    std::string sum;
    const Json peers = mesh_->hub().peers(true);
    for (const Json &p : peers.list()) {
      KvmInput::Device &d = l[p["id"].s()];
      const bool on = p["connected"].yes();
      const auto m = meshes_.find(p["id"].s());
      d.connected = on, d.online = on || p["state"].is("via"), d.endsChain = phoneOs(p["os"].s()), d.phone = on && p["os"].is("android");
      if (const AppAndroid *a = d.phone ? droidOf(p["id"].s()) : nullptr) d.phoneReady = a->drivable();
#if defined(__APPLE__) || defined(TD_TEST_MAC_FILES)
      d.takesDrags = !box_ || box_->peerDragOf(p["id"].s());
      sum += d.takesDrags ? "+" : "-";
#endif
      d.mesh = m == meshes_.end() || m->second;
      d.out = may(p["id"].s(), "cursor", true), d.in = may(p["id"].s(), "cursor", false);
      sum += p["id"].s() + (on ? "c" : "") + (d.online ? "o" : "") + (d.endsChain ? "e" : "") + (d.phone ? d.phoneReady ? "P" : "p" : "") + (d.mesh ? "m" : "") + (d.out ? ">" : "") + (d.in ? "<" : "") + "\n";
    }
    if (sum == knownSum_) return;
    knownSum_ = sum, known_.devices = std::move(l), kvm_->know(known_);
  }
  // When each last said something, and what waits for it: looked at now and then, and with every word of it.
  void line(const std::string &id) {
    auto &l = lines_[id];
    if (!l) l = kvm_->line(id);
    l->heard = double(mesh_->lastRx(id)), l->queued = double(mesh_->buffered(id));
  }
  void lines() {
    loop_.cancel(lineTimer_), lineTimer_ = 0;
    const auto l = ids();
    for (const std::string &id : l) line(id);
    if (bleLine_) bleLine_->queued = double(ble::Pipe::backlog());
    if (!l.empty()) lineTimer_ = loop_.after(200, [this] { lineTimer_ = 0, lines(); });
  }
  // Bluetooth, for a device that isn't on this network, and Wi-Fi made for it when it's needed.
  void nearby(const std::string &fp) {
    AppNear::Hooks n;
    n.several = several_, n.id = device_["id"].s(), n.name = device_["name"].s(), n.fp = fp;
    n.shown = [this] { return win_ && shown_ && !minimized_; };
    n.send = [this](const Json &m) { put(m); };
    n.popup = [this](const Json &m) { hud_->show("home", m); };
    n.bluetoothOff = [this] { if (guard_) guard_->bluetoothOff(); };
    n.wifiDown = [this] { if (guard_) guard_->wifiDown(); };
    n.apps = [this] { return peerApps_ && peerApps_->open() > 0; };
    n.watching = [this] { return monitor2().screen().watching(); };
    n.folders = [this] { return tools_ && tools_->foldersHold(); };
    n.sharing = [this] { return sharing().mode() != "off"; };
    n.policy = [this] { monitor2().screen().policy(); };
    n.stopSharing = [this] { sharing().setMode("off"); };
    n.inputOver = [this](bool ble) { if (!several_) kvm_->one([ble](Kvm &k) { k.inputOver(ble); }); };
    n.seal = [this](const std::string &x) { return safe().keep(x); };
    n.unseal = [this](const std::string &x) { return safe().unkeep(x); };
    AppNear::Ends e;
    e.port = [this] { return port(); };
    e.blePorts = several_ ? &mesh_->server().blePorts : &server_->blePorts;
    e.hosting = [this] { return several_ ? now() && now()->host : bool(server_->current); };
    e.useBle = [this](std::shared_ptr<Link::Ble> b) { several_ ? mesh_->hub().links().useBle(std::move(b)) : link_->useBle(std::move(b)); };
    e.useRoute = [this](decltype(Link::Options::route) fn) { several_ ? mesh_->hub().links().setBleInput(std::move(fn)) : link_->useRoute(std::move(fn)); };
    e.bleAgain = [this] {
      if (several_) mesh_->hub().links().bleAgain();
      else link_->bleAgain();
    };
    n.cable = [this] {
      const auto c = now();
      return c && c->android() && cable_ && cable_->toCable(c->deviceId);
    };
    near_ = std::make_unique<AppNear>(part(), e, n);
    if (discovery_) near_->found(*discovery_);
    bleLine_ = kvm_->line("");
  }
  // An iPhone with no app on it: Apple's own link over Bluetooth.
  void iphone(const Identity &me) {
    AppIphone::Hooks i;
    i.name = device_["name"].s();
    i.notif = [this](const Json &m, const std::string &from) { notifs_->all().phone(m, from); };
    i.address = [this] { return near_->iphone(); };
    i.nigh = [this] { return near_->iphones(); };
    i.paired = [this] {
      std::vector<AncsApp::Paired> l;
      const Json all = guests();
      for (const Json &d : all.list()) l.push_back({d["id"].s(), d["os"].s(), d["name"].s()});
      return l;
    };
    i.openUrl = [this](const std::string &url) { window_->send("open", Json{{"url", url}}); };
    callwin_ = std::make_unique<AppCallWin>(part());
    iphone_ = std::make_unique<AppIphone>(part(), *callwin_, noCalls_, i);
    AppPhone::Hooks h; // … and one with our app
    h.page = [this](const Json &m) { page("hub", m); };
    h.window = [this] { return win_; };
    h.asked = [this] { box_->grantAsked(hubPhone_); };
#ifdef __APPLE__
    h.unasked = [this] { if (box_) box_->clearAsked(); };
#endif
    h.files = [this](const std::vector<std::string> &l, const std::string &batch, std::function<void(bool)> then) {
      box_->sending(hubPhone_).sendBatch(l, "send", batch, [then = std::move(then)](const FileSender::Sent &x) { then(!x.batch.empty()); });
    };
    h.bluetooth = [this] { near_->call("openBluetoothSettings", Json()); };
    h.taken = [this] { return iphone_->ringing(); };
    h.call = [this](const Json &c) { if (plays_) plays_->call(c); };
    h.called = [this] { loop_.post([this] { hubMoves(); }); }; // over: they may go to the active phone
    h.adb = [this] { return bool(hubDroid()); };
    h.shell = [this](const std::string &line, int ms, Adb::Done done) {
      AppAndroid *const a = hubDroid();
      a ? a->shell(line, ms, std::move(done)) : done(Adb::Result{});
    };
    h.sound = [this](std::function<void()> change) {
      return phones_.front()->android->sound(std::move(change), [this] { AppAndroid *const a = hubDroid(); return a ? a->ready() : ""; });
    };
    h.run = [this](adb::Args args, int ms, Adb::Done done) { adb_->adb->run(std::move(args), std::move(done), ms); };
    h.serial = [this](const std::string &id) { return cable_ ? cable_->serialOf(id) : ""; };
    h.cable = [this](const std::string &id) { return cable_ ? cable_->cableSerial(id) : ""; };
    h.wifi = [this](bool on, std::function<void(bool)> done) {
      if (on) return near_->need("folder", std::move(done));
      near_->letGo("folder"), done(true);
    };
    h.key = me.keyPem, h.cert = me.certPem, h.computer = hostName();
    h.expect = [this](const std::string &batch, const Receive::Expect &e) { box_->expect(batch, e); };
    h.progress = [this](const std::string &batch) { return box_->progress(batch); };
    h.stopBatch = [this](const std::string &batch) { box_->stopBatch(batch); };
    h.busy = [this] { return box_->busy(); };
    h.recent = [this](const std::string &id) { return box_->recentOf(id); };
    AppPart p = part();
    if (several_) p.peer = [this] { return who(hubPhone_); }, p.tell = [this](const Json &m) { to(hubPhone_, m); };
    hub_ = std::make_unique<AppPhone>(p, *board_, *callwin_, noCalls_, h);
    near_->phones = [this] { iphone_->nigh(); };
    near_->apple = [this] { return iphone_->linked(); };
  }
  // What a session is to the rest of it, whichever side opened it.
  void welcome(const Peer &c) {
    invited_ = Json();
#ifdef __APPLE__
    if (mac::settles(connect_, c.deviceId)) connect_ = Json();
#endif
    linkUp(c), droid().welcome(c);
    log("Connected: " + c.name + (c.tds ? ", it has TdStream" : ", no TdStream there"));
    if (discovery_) discovery_->wantProbes = false;
    screens().welcome(), clip_->welcome(), sound_->welcome(), mic_->welcome(c.deviceId), box_->connected(), refused_.clear(), fclip_->connected(true), notifs_->welcome(c.deviceId), hud_->session(true), hand_->welcome(c.deviceId), near_->welcome(), iphone_->welcome(c), hub_->welcome(), chats_->welcome(c.deviceId), ctl_->welcome(), pairs_->welcome(c.deviceId), push();
    remote_->welcome(c, padLane_);
    if (plug_) plug_->up(c.deviceId);
    if (drive_) drive_->up(c.deviceId);
    if (cam_) cam_->welcome(c.deviceId);
    if (tools_) tools_->welcome(c.deviceId);
    if (guard_) guard_->welcome(c);
    if (pcApps_) pcApps_->welcome("");
    if (peerApps_) peerApps_->welcome("", c.os);
    if (rezume_) rezume_->welcome("");
    if (fullKvm_) fullKvm_->welcome(c.deviceId);
    came(c);
    macCame("");
#ifdef __APPLE__
    universalControl();
#endif
    if (!c.host) pairing_->clearReturn(""); // a guest of another computer now: a phone doesn't come back by itself
    if (deck_ && guest()) deck_->client(); // those that come to us; a computer we go to has a Deck of its own
  }
  void closed(const std::string &id, const std::string &name) {
    log("Disconnected: " + name);
    if (!kvm_) return; // we're ending: the rest is gone already
    if (ctl_) ctl_->closed();
    if (pairs_) pairs_->closed();
    kvm_->down(id), droid().closed();
    if (discovery_) discovery_->wantProbes = true;
    if (deck_) deck_->closed();
    if (pcApps_) pcApps_->closed("");
    if (peerApps_) peerApps_->closed("");
    if (rezume_) rezume_->closed("");
    if (fullKvm_) fullKvm_->closed(id);
    left(id);
    if (const auto a = macApps_.find(""); a != macApps_.end() && a->second) a->second->closed();
    if (flick_) flick_->flick().closed("");
    if (moving_) moving_->closed(id, name);
    letGo(), screens().closed(), clip_->closed(), sound_->closed(name), mic_->closed(id), box_->closed(), fclip_->closed(id), fclip_->connected(false);
    if (notifs_) notifs_->closed(id);
    if (hud_) hud_->session(false);
    if (near_) near_->closed();
    if (iphone_) iphone_->closed(id);
    if (hub_) hub_->closed();
    if (chats_) chats_->closed(id);
    if (remote_) remote_->closed(id);
    if (plug_) plug_->down(id);
    if (drive_) drive_->down(id);
    if (cam_) cam_->closed(id);
    if (tools_) tools_->closed(id);
    if (guard_) guard_->closed(id);
    infos_.erase(id);
    if (photo_) photo_->ended();
    push();
  }
  void message(const Json &x, const void *sock, const std::string &id = "") {
    const std::string &t = x["t"].s();
    const auto from = who(id);
    if (several_ && from) line(id);
    const bool picked = !several_ || id == mesh_->hub().selectedId(), phones = from && (!several_ || phoneOs(from->os)), hubs = phones && (!several_ || id == hubPhone_);
    if (from && debug_) debug_->bus(id, x);
    if (from && ((debug_ && debug_->message(x, id)) || (pairs_ && pairs_->message(x, id)))) return;
    if (from && cable_ && cable_->message(x, *from)) return;
    if (from && tools_ && tools_->message(x, from->deviceId)) return;
    if (from && guard_ && guard_->message(x, *from, sock)) return;
    if (from && t == "papp.policy") screensOf(id).windowsTds(x["tds"].is(1));
    if (from && (t == "apps.result" || t.rfind("app.", 0) == 0))
      if (AppMacApps *const a = macAppsOf(id); a && a->message(x)) return;
    if (from && ((wake_ && wake_->message(x, *from)) || (plays_ && plays_->message(x, *from)))) return;
    if (from && rezume_ && rezume_->message(x, several_ ? id : "")) return;
    if (from && peerApps_ && peerApps_->message(x, several_ ? id : "")) return;
    if (from && pcApps_ && pcApps_->message(x, several_ ? id : "")) return;
    if (from && fullKvm_ && fullKvm_->message(x, id.empty() ? from->deviceId : id)) return;
    if (from && managers_ && (t.rfind("mgr.", 0) == 0 || t.rfind("mesh.", 0) == 0) && managers_->message(x, id)) return;
    if (t == "dev.do" || t == "dev.state" || t == "perf.ask") return ctl_ ? ctl_->message(x) : from && ctlAll_ ? ctlAll_->message(id, x) : void();
    if (from && t == "flick") return flick_ ? flick_->flick().message(x, several_ ? id : "") : void();
    if (from && plug_ && plug_->message(x, from->deviceId)) return;
    if (from && drive_ && (t.rfind("drive.", 0) == 0 || t == "phone.info")) {
      drive_->message(from->deviceId, x);
      if (t[0] == 'd') return;
    }
    if (from && t == "phone.info") infos_[from->deviceId] = x;
    if (from && t == "cam.capture") return hand_ ? hand_->phoneSaid(x) : void(), x["on"].is(false) && photo_ ? photo_->ended() : void();
    if (from && cam_ && cam_->message(from->deviceId, x)) return;
    if (from && picked) near_->message(x);
    if (AppAndroid *const a = phones ? droidOf(id) : nullptr; a && a->message(x)) return;
    if (bt_ && from && t == "hub.state" && btPhone() == from->deviceId) bt_->hubState(x);
    if (phones && iphone_->message(x, from->deviceId)) return;
    if (from && t == "kvm.take") takenAt_ = loop_.now(), takenBy_ = id;
    if (from && t == "kvm.home" && x["drag"]["count"] && kvm_->seen().mode == MeshKvm::Driving) box_->expectHome(id); // its files are next
    if (!from || box_->message(x, id, sock) || remote_->message(x, *from)) return;
#ifdef __APPLE__
    if (t == "clip.request" && (!several_ || inputFrom_ == id)) letGo(); // its viewer lost the focus
    if (t == "screen.policy" && !js::truthy(x["ch"]) && js::truthy(x["accept"]) && !phoneOs(from->os) && macVirtual_->full(mac::VirtualDisplay::exactOf(x["full"]))) { // stream.js: a computer's viewer in full screen
      screenSaid(id, x, sock);
      return sharing().mode() == "extend" ? sharing().sizeExtend() : void();
    }
    if (spaces_ && x["t"].s().rfind("screen.", 0) == 0 && !js::truthy(x["ch"]) && spaces_->message(from->deviceId, x, sock)) return;
#endif
    if (Screens::ours(x)) screenSaid(id, x, sock);
    else if (mic_ && mic_->message(id, x)) {}
    else if (t.rfind("audio.", 0) == 0) { if (Sound *s = sound_ ? sound_.get() : soundAll_->of(id)) s->message(x); }
    else if (t.rfind("kvm.", 0) == 0 || t.rfind("k.", 0) == 0 || t == "drag.policy" || (several_ && (t == "layout" || t == "layout.displays"))) kvm_->message(x, from->deviceId);
    else if (t == "clip" || t.rfind("clip.", 0) == 0) clip_ ? clip_->message(x) : clipAll_->message(id, x, sock);
    else if (t.rfind("fclip.", 0) == 0) fclip_->message(from->deviceId, x);
    else if (Deck *d = !from->host ? nullptr : several_ ? decks_[id].get() : deck_.get(); d && Deck::ours(t)) d->message(x);
    else if (AppNotifs::ours(t)) notifs_->message(from->deviceId, x);
    else if (phones && AppPhone::ours(t)) { if (hubs) hub_->message(x); }
    else if (t.rfind("chat.", 0) == 0) { if (phones) chats_->message(from->deviceId, x); }
    else if (t.rfind("net.", 0) != 0) {
      if (debug_) debug_->ignored(id, t);
      missing(t);
    }
  }
  void moved(const std::string &id = "") { // to Bluetooth, or back to the network
    const auto c = who(id);
    if (c && several_) kvm_->mesh([&](MeshKvm &k, LayoutSync &) { k.transport(id, c->ble); });
    else if (c) kvm_->one([&](Kvm &k) { k.transport(c->ble); });
    if (AppAndroid *const a = droidOf(id)) a->transport();
    streams(id, [](Screens &x) { x.transport(); });
    if (drive_ && c) drive_->moved(c->deviceId);
    if (tools_ && c) tools_->transport(c->deviceId);
    if (!several_ || id == mesh_->hub().selectedId()) near_->transport();
    push();
  }
  void heard() { if (bleLine_) bleLine_->queued = double(ble::Pipe::backlog()); if (line_) line_->heard = double(loop_.now()), line_->queued = double(waiting()); }

  // ---- this computer goes to another one (link.js) ----

  void out() {
#ifdef __APPLE__ // it keeps every computer it paired with (mac/link.js)
    MacLink::Options o;
    o.id = device_["id"].s(), o.name = device_["name"].s();
    o.load = [this] { const Json l = store_.read("hosts.json", Json(Json::List{})); return l.kind() == Json::Array ? l : Json(Json::List{}); };
    o.save = [this](const Json &l) { if (!store_.write("hosts.json", l)) log("The pairing couldn't be saved"); };
    o.resolve = [this](const std::string &id) { return discovery_ ? discovery_->get(id) : Json(); };
    o.canConnect = [this] { return !server_->current && !(pairing_ && pairing_->pendingView()) && !server_->phoneHolds(); };
    o.hello = [this](Json &m) {
#else
    Link::Options o;
    o.id = device_["id"].s(), o.name = device_["name"].s(), o.win = kWin, o.mac = kMac;
    o.load = [this] {
      const Json p = store_.read("pairing.json", Json());
      for (const char *k : {"macId", "token", "fp", "address"}) if (p[k].s().empty()) return Json();
      return p;
    };
    o.save = [this](const Json &p) { if (!store_.write("pairing.json", p)) log("The pairing couldn't be saved"); };
    o.clear = [this] {
      std::error_code e;
      fs::remove(store_.file("pairing.json"), e);
    };
    o.resolve = [this](const std::string &id) { return discovery_ ? discovery_->get(id) : Json(); };
    o.blocked = [this] { return server_->current || server_->phoneHolds(); }; // a phone keeps it while it may come back
    o.hello = [this](Json &m, bool) {
#endif
      m.set("tds", 1);
      if (box_->warm()) m.set("fx2", 1);
      Json il;
      dialled_ = kvm_->lane(il);
      if (dialled_) m.set("il", il);
    };
    link_ = std::make_unique<OneLink>(loop_, *quiet_, std::move(o));
    link_->heard = [this] { heard(); };
    link_->onState([this] { push(); });
    link_->on("welcome", [this](const Json &m) {
      there_ = {};
      there_.tds = m["tds"].is(1);
      const std::string &fx = m["fx"].s();
      if (fx.size() == 32 && fx.find_first_not_of("0123456789abcdef") == std::string::npos) there_.fx = fx;
      const double port = m["fx2"]["port"].num();
      if (port > 0 && port < 65536 && port == int(port)) there_.fx2 = int(port);
      const auto c = now();
      if (!c) return;
      lane_ = m["il"].kind() == Json::Object && !c->ble && kvm_->accept(dialled_, m["il"], c->address) ? dialled_ : nullptr, laneOf_ = c->deviceId;
      dialled_ = nullptr;
      welcome(*c);
    });
    link_->on("closed", [this](const Json &) { closed(link_->pairing()["macId"].s(), link_->pairing()["macName"].s()); });
    link_->on("transport", [this](const Json &) { moved(); });
    link_->onAny = [this](const Json &m, const LinkSockPtr &s) { message(m, s.get()); };
  }
  void connect() { // again, taking the session over
    if (several_) return mesh_->hub().connect(true);
    if (server_->current) server_->release(); // from a guest of ours to our host
    link_->connect(true);
  }
  // The mouse and keyboard going over the edge. All of it is on input's own thread, with its own copy of the helper: what's here
  // is what it's told and what it tells.
  void crossing(Helper::Options ho) {
    KvmInput::Options o;
    o.os = kWin ? MeshKvm::Win : kMac ? MeshKvm::Mac : MeshKvm::Linux, o.several = several_, o.self = device_["id"].s();
    o.settings = Json{{"kvm", settings_["kvm"]}, {"keys", settings_["keys"]}, {"files", settings_["files"]}};
    if (several_) {
      const Json m = store_.read("multi.json", Json());
      o.settings.ref("kvm").set("edges", m["kvm"]["edges"]), o.settings.set("layout", m["layout"]), o.settings.set("layoutDisplays", m["layoutDisplays"]);
    }
    o.displays = monitors();
    fileKeys_->set(settings_["files"]);
    ho.log = [this](const std::string &s) { loop_.post([this, s] { log(s); }); };
    ho.command = AppSystem::command(helperFile_), ho.canRun = AppSystem::canRun(helperFile_); // its thread has its own
    o.helper = ho;
    if (fullKvm_) o.makeHelper = fullKvm_->helper();
    o.phone = [this](Loop &loop, KvmInput::Options::Bridge back) -> KvmInput::Options::Bridge { // on its thread, waited for
      if (!several_) return droid().hand(loop, std::move(back));
      handLoop_ = &loop, handBack_ = std::move(back), hands_ = std::make_shared<std::map<std::string, KvmInput::Options::Bridge>>();
      return [l = hands_](const Json &m, const std::string &id) { if (const auto x = l->find(id); x != l->end()) x->second(m, id); };
    };
    KvmInput::Hooks h;
#ifdef __APPLE__
    const char *keys = getenv("MACSHARE_GESTURE_KEYS");
    o.gestureKeys = keys && *keys, o.dockSwipes = mac::dockSwipes(mac::darwin(), o.gestureKeys);
    h.missionControl = [](const std::string &arg) { // its own app; its program started directly is ended by macOS 27
      std::vector<std::string> c{"/usr/bin/open", "-a", "Mission Control"};
      if (!arg.empty()) c.insert(c.end(), {"--args", arg});
      Program::alone(c);
    };
    h.launcher = [this](std::function<void()> none) { // Apps (macOS 26), else Launchpad, else Spotlight
      const auto open = [this](const char *name, std::function<void()> or_) {
        opening_ = std::make_unique<Program>(loop_, std::vector<std::string>{"/usr/bin/open", "-a", name}, Program::Options{}, [this, or_ = std::move(or_)](const Program::Result &r) {
          if (r.code) loop_.post(or_);
        });
      };
      open("Apps", [open, none = std::move(none)] { open("Launchpad", none); });
    };
#endif
    h.send = [this](const std::string &id, const Json &m) { to(id, m); };
    h.save = [this](const std::string &section, const Json &v) {
      if (several_ && section != "kvm") return mesh_ ? mesh_->keep(section.c_str(), v), push() : void(); // the map
      Json x = v;
      if (several_ && mesh_) mesh_->keep("kvm", Json{{"edges", v["edges"]}});
      if (section == "kvm") x.erase("edges");
      settings_.set(section, x), save(), push();
    };
    h.select = [this](const std::string &id) { if (mesh_) mesh_->hub().select(id); };
    h.busy = [this](const std::string &id, bool on) { if (mesh_) mesh_->hub().setBusy(id, on ? std::optional<bool>(true) : std::nullopt); };
    h.releaseInput = [this] { letGo(); };
    h.moveWindow = [this](const Json &m, const std::string &to) { if (pcApps_) pcApps_->moveWindow(m, to); };
    h.numbers = [this](const std::string &list) { hud_->numbers(list); };
    h.change = [this](const KvmInput::Seen &) {
      eachScreens([](Screens &x) { x.input(); });
      if (kMac && box_ && kvm_ && kvm_->seen().mode == MeshKvm::Driven) box_->placed();
      if (pcApps_) pcApps_->modeChanged();
      push();
    };
    o.fileKeys = [this, k = fileKeys_](const Json &ev) {
      const bool down = ev["t"].is("k.kd");
      if (!down && !ev["t"].is("k.ku")) return false;
      const FileKeys::Hit hit = k->key(ev["code"].s(), down);
      if (hit == FileKeys::Copy || hit == FileKeys::Paste) loop_.post([this, hit] { if (fclip_) fclip_->sendKey(hit == FileKeys::Copy); });
      return hit != FileKeys::Pass;
    };
    o.fileKeysReset = [k = fileKeys_] { k->reset(); };
    h.event = [this](const std::string &name, const Json &m) { // Linux: the helper watches the shortcuts at home
      tellPlugins("helper", Json::List{name, m});
      if (fullKvm_) fullKvm_->service(name, m);
      if (name == "shelfShake" && shelf_) shelf_->shaken(m);
      if (name.rfind("drag", 0) == 0 && box_) box_->helperSaid(name, m);
      if (!kWin && !kMac && name == "shortcut" && fclip_ && (m["action"].is("copy") || m["action"].is("paste"))) fclip_->shortcut(m["action"].is("copy"));
    };
    // Files that go over with the pointer: looked at once it's there, and not sent when it came back before that.
#if !defined(__APPLE__) && !defined(TD_TEST_MAC_FILES)
    h.begin = [this](const MeshKvm::Drag &d, const std::vector<std::string> &paths, const std::string &to) {
      box_->drop(to).prepareDrag(paths, [this, to, id = d.id, n = ++drags_](FileDrop::Drag x) {
        if (x.id.empty()) return log("[drag] out: nothing in it can be sent");
        if (n == drags_) x.id = id, box_->drop(to).begin(x);
      });
    };
    h.unsent = [this](const std::string &id) { drags_++, box_->drop(id).cancelRelease(); };
#else
    h.begin = [this](const MeshKvm::Drag &d, const auto &paths, const auto &to) { box_->beginDrag(to, d.id, paths); };
    h.unsent = [this](const auto &id) { box_->stopDrag(id, false); };
    h.forgetDrag = [this](const auto &id) { box_->stopDrag(id, true); };
    h.dragHere = [this] { box_->armDrag(); };
#endif
    h.dragCancel = h.dragGone = [this] { box_->home(); };
    h.dragDrop = [this] { box_->release(); };
    h.clipboard = [this] { clips([](auto &c) { c.sendIfChanged("switch"); }); };
    h.flash = [this](Side side, bool leaving) { hud_->flash(side, leaving); };
    h.flick = [this](const Json &e) { if (flick_) flick_->flick().cross(e); };
    h.strip = [this](const Json &m) {
      if (!flick_) return;
      const auto find = [this](const std::string &side, double at) -> std::optional<Flick::Where> {
        std::optional<Json> r;
        if (several_) kvm_->mesh([&](MeshKvm &k, LayoutSync &) { r = k.flickTo(side, at); });
        else kvm_->one([&](Kvm &k) { r = k.flickTo(side, at); });
        if (!r) return {};
        return Flick::Where{(*r)["to"].s(), (*r)["toSide"].s(), (*r)["toAt"].num(0.5)};
      };
      flick_->flick().strip(m, find, [this](const Flick::Paths &l, const std::string &to) { box_->sending(to).sendBatch(l, "send", "flick-" + Outbox::uuid(), [this, l, to](const FileSender::Sent &x) { if (x.batch.empty() && box_) box_->sending(to).send(l); }); });
    };
    h.linked = [this](bool on, bool here, bool ble) { // the hotkey twice, the tray, the page, or the other side
      const auto c = now();
      std::string key = settings_["keys"]["hotkey"].s();
      for (const char *side : {"Left", "Right"}) if (const size_t at = key.rfind(side); at != key.npos && at) key = std::string(side) + " " + key.substr(0, at);
      const auto word = [&key](const std::string &from, const char *to) { if (const size_t at = key.find(from); at != key.npos) key.replace(at, from.size(), to); };
      if (key.empty()) key = "Right Alt";
      if (kMac) word("Alt", "Option"), word("Meta", "Command");
      else word("Control", "Ctrl"), word("Meta", kWin ? "Windows key" : "Super");
      const Json vars{{"key", Json{{"key", key}}}};
      const Json sub = !here && c ? Json{{"key", on ? "Turned on on {name}" : "Turned off on {name}"}}
                       : on ? Json{{"key", c ? "With {name}. Double-tap {key} to turn it off" : "Double-tap {key} to turn it off"}, {"vars", vars}}
                            : Json{{"key", ble ? "It comes back on Wi-Fi. Double-tap {key} to turn it on" : "Double-tap {key} to turn it on"}, {"vars", vars}};
      hud_->show(on ? "linkOn" : "linkOff", Json{{"key", on ? "Cursor sharing on" : ble ? "Cursor sharing off over Bluetooth" : "Cursor sharing off"}}, sub);
    };
    const auto with = [this](const char *key) { // {name}: the one the pointer is with
      const auto c = several_ ? who(kvm_->seen().partner) : std::nullopt;
      return c ? Json{{"key", key}, {"vars", Json{{"name", c->name}, {"Name", c->name}}}} : Json{{"key", key}};
    };
    h.where = [this, with](KvmInput::Mode mode, KvmInput::Mode was) {
      tellPlugins("where", Json::List{whereIs(mode), whereIs(was)});
      if (remote_) remote_->home(); // the phone's Remote is taken only with the mouse at home
      if (kMac && peerApps_) peerApps_->driven(mode == MeshKvm::Driven); // a moved window's copy shows this Mac's pointer then
      if (mode == MeshKvm::Driving) hud_->show("away", with(kvm_->seen().keyboardOnly ? "Typing on {name}" : "Using {name}"));
      else if (mode == MeshKvm::Driven) {
        if (loop_.now() - dropSaid_ >= 1500) hud_->show("driven", with("{name} is using {me}")); // input's thread can say it after what was dragged along did
      }
      else hud_->show("home", Json{{"key", "Back on {me}"}});
    };
    h.lock = [this](bool on, KvmInput::Mode mode) { // where the pointer is; the other computer shows its own
      if (mode != MeshKvm::Driving) hud_->show("lock", Json{{"key", on ? "Cursor locked on {name}" : "Cursor unlocked"}, {"vars", Json{{"name", device_["name"]}}}});
    };
    h.helper = [this](bool on, const std::string &why) { if (!on && box_) box_->helperGone(); if (on && pcApps_) pcApps_->helperReady(); if (on && shelf_) shelf_->ready(); if (on) helperCame(); log(on ? "The crossing: ready" : "The crossing stopped: " + why), push(); };
    h.log = [this](const std::string &x) { log(x); };
    kvm_ = std::make_unique<KvmInput>(loop_, std::move(o), std::move(h));
  }
  // The sides the mouse doesn't cross: a phone's window in front reaches them, or on a Mac the other computer's screen or app is in front.
  void held() {
    if (!kvm_) return;
    std::set<std::string> l;
    for (const auto &x : phones_) if (x->android) l.merge(x->android->blocked());
#ifdef __APPLE__
    bool in = peerApps_ && peerApps_->focused();
    eachScreens([&](Screens &x) { in = in || x.has(); });
    if (in) l = {"", "left", "right", "top", "bottom"}; // "": the one device's, and a portal
#endif
    if (kMac && !several_ && l.count(settings_["kvm"]["pcSide"].s())) l.insert(""); // the one device's side
    if (l != known_.blocked) known_.blocked = std::move(l), kvm_->know(known_);
  }
  // A module that's off, for this run.
  bool off(const char *module) const {
    const Json &l = offAtStart_;
    return std::any_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x.is(module); });
  }
  // The animation of files over an edge, and how far files are that move.
  void flicks() {
    paper_ = std::make_unique<Wallpaper>(loop_, *window_);
    AppProgress::Hooks m;
    m.popup = [this](const char *kind, const Json &x) { hud_->show(kind, x); };
    m.t = [this](const std::string &key, const Json &vars) { return words_(key, vars); };
    m.name = [this](const std::string &id) { const auto c = who(id); return c ? c->name : std::string("the other computer"); };
    m.icon = (app_ / "assets" / "icon.png").u8string();
    m.aumid = installed() ? "org.macshare.windows" : self();
#ifdef __APPLE__
    if (!several_) m.title = [this](const std::string &t) { if (appSystem_) appSystem_->title(t); };
#endif
    moving_ = std::make_unique<AppProgress>(part(), std::move(m));
    if (off("edgeflick")) return; // General › Modules: nothing is drawn, and files flicked here are refused
    AppFlick::Hooks h;
    h.dragging = [this] { return box_ && !box_->dragged().empty(); };
    h.language = [this] { return words_.language(); };
    h.accent = [] { return std::string(); };
    h.layer = helperAt(app_ / ".." / "linux-helper" / "bin", "twindesk-flick", "").u8string();
    h.several = several_, h.paper = paper_.get(), h.page = [this](const Json &s, Pages::Want &o) { return plug_ && plug_->scene(s, o); };
    flick_ = std::make_unique<AppFlick>(part(), std::move(h));
  }
  // File Shelf, once there are files, a clipboard and the crossing's helper.
  void shelf() {
    if (off("files") || off("fileshelf")) return;
    using Paths = AppShelf::Paths;
    AppShelf::Hooks h;
    h.recent = [this] { return box_->arrived(); };
#ifdef __APPLE__
    if (!several_) {
      h.canPortal = [this] {
        bool ok = false;
        kvm_->one([&](Kvm &k) { ok = k.canPortalDrag(); });
        return ok;
      };
      h.portal = [this](const Paths &paths, const std::string &) { kvm_->one([&](Kvm &k) { k.portalDrag(paths); }); };
    }
#endif
    h.send = [this](const Paths &l, const std::string &id) { box_->sending(several_ ? id : "").send(l); };
    h.copy = [this](const Paths &l) { board_->putFiles(uris(l), [](bool) {}); };
    h.copied = [this](std::function<void(Paths)> fn) {
      helper_->request(kWin || kMac ? "fileSource" : "clipFiles", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [fn = std::move(fn)](const std::string &e, const Json &m) {
        Paths l;
        if (e.empty() && !kWin && !kMac) l = fileshelf::filesIn(m["text"].s());
        if (e.empty() && (kWin || kMac)) for (const Json &x : m["files"].list()) l.push_back(x.s());
        fn(l);
      });
    };
    h.t = [this](const std::string &key, const Json &vars) { return words_(key, vars); };
    h.watch = [this](bool on) { kvm_->helper("shelfWatch", Json{{"on", on}}); };
    shelf_ = std::make_unique<AppShelf>(part(), box_->disk(), std::move(h));
  }
  // Files dragged over the edge, and what Linux's file manager shows.
  void dragging(FileBox::Hooks &f) {
    // The session says that it drives us, and what it drags, sooner than input's thread says it back.
    f.driven = [this] { return kvm_ && (kvm_->seen().mode == MeshKvm::Driven || (!kMac && loop_.now() - takenAt_ < 1500)); };
    f.dragged = [this] {
      if (!box_ || !kvm_) return; // at the end
      known_.carried = {};
      known_.carried.id = box_->dragged();
      known_.arming = box_->arming();
      kvm_->know(known_);
    };
    if (kWin || kMac) f.drags = [this](const char *cmd, const Json &m) { kvm_->helper(cmd, m); };
#ifdef __APPLE__
    f.home = getenv("HOME") ? getenv("HOME") : "";
    f.selected = [this] { return mesh_ ? mesh_->hub().selectedId() : ""; };
    f.revealReceived = [this] { return macSettings_.file()["files"]["reveal"].yes(); };
    f.toClipboard = [this](const auto &paths) { board_->putFiles(uris(paths), [](bool) {}); };
#endif
#if defined(__APPLE__) || defined(TD_TEST_MAC_FILES)
    f.dragStart = [this](const Json &m, auto done) {
      kvm_->request("dragStart", m, [done](const std::string &why, const Json &) { done(why.empty()); });
    };
    f.dragStarted = [this] {
      if (!several_ && kvm_ && !stopping_) kvm_->one([](Kvm &k) { k.dragStarted(); });
    };
    f.dragEnded = [this](const std::string &id) {
      if (kvm_ && !stopping_) crossing([&](auto &k) { k.dragDone(id); });
    };
    f.policy = [this] {
      if (!box_ || !kvm_ || stopping_) return;
      known_.dragSides = !settings_["files"]["edgeDrag"].is(false) && box_->anyPeerDrag();
      if (mesh_) known();
      kvm_->know(known_);
      kvm_->config();
      push();
    };
#endif
#ifdef __APPLE__
    mac::DropTarget::Hooks h;
    h.desktop = desktop_;
    h.folder = [this] { return box_->folder(); };
    h.target = [this] {
      if (screens_.empty()) return ScreenDisplay{};
      return mac::DropTarget::display(screens().displays(), macSettings_.file(),
          macVirtual_ ? macVirtual_->id() : "", macVirtual_ && macVirtual_->held("apps-open"));
    };
    h.cursor = [this](auto done) { window_->call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, std::move(done)); };
    f.front = [this](auto done) { mac::FrontApp::flicked(frontApp(), std::move(done)); };
    f.into = [this](const auto &paths, const Json &to) { mac::FrontApp::into(frontApp(), paths, to); };
    mac::wireDrops(f, dropsAlive_, finder_, [this]() -> Disk & { return box_->disk(); }, std::move(h));
#endif
#ifdef __linux__
    const char *type = getenv("XDG_SESSION_TYPE"), *wl = getenv("WAYLAND_DISPLAY"), *desktop = getenv("XDG_CURRENT_DESKTOP");
    FileManager::Hooks h;
    h.x11 = [x = !(wl && *wl) && !(type && std::string(type) == "wayland")] { return x; };
    h.helper = [this](const char *cmd, std::function<void(const Json &)> fn) {
      helper_->request(cmd, Json{std::initializer_list<std::pair<std::string, Json>>{}}, [fn = std::move(fn)](const std::string &e, const Json &m) { fn(e.empty() ? m : Json()); });
    };
    h.reveal = f.reveal;
    fm_ = std::make_unique<FileManager>(loop_, desktop ? desktop : "", h);
    f.popup = [this](const std::string &name) { dropSaid_ = loop_.now(), hud_->show("driven", Json{{"key", "Drop {file} on a folder or the desktop"}, {"vars", Json{{"file", name}}}}); };
    f.show = [this](const std::vector<std::string> &l) { fm_->show(l); };
    f.under = [this](std::function<void(std::string, bool)> go) { fm_->at([go = std::move(go)](const FileManager::Window &w) { go(w.folder, w.desktop); }); };
    f.toClipboard = [this](const std::vector<std::string> &l) { board_->putFiles(uris(l), [](bool) {}); };
    // Files thrown here with Flick go into the app in front, if it's still that one once they're here.
    const auto app = [](const FileManager::Window &w) { return w.manager || w.desktop || lower(w.app).find("twindesk") != std::string::npos ? "" : w.app; };
    f.front = [this, app](std::function<void(Receive::Front)> go) {
      fm_->front([app, go = std::move(go)](const FileManager::Window &w) {
        const std::string a = app(w);
        go({w.folder, w.folder.empty() && !a.empty() ? Json(a) : Json()});
      });
    };
    f.into = [this, app](const std::vector<std::string> &l, const Json &to) {
      fm_->front([this, app, l, to](const FileManager::Window &w) {
        if (to.is(app(w))) board_->putFiles(uris(l), [this](bool ok) { if (ok) pasteKeys(); });
      });
    };
#endif
  }
  static std::string uris(const std::vector<std::string> &l) { // pastefiles.js toClipboard
    std::string o;
    for (const std::string &p : l) o += "file://" + pagePercent(p, "/-_.!~*'()") + "\r\n";
    return o;
  }
#ifdef __APPLE__
  mac::FrontApp::Hooks frontApp() {
    mac::FrontApp::Hooks h;
    h.ask = [this](auto done) { helper_->request("fileSource", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [done](const std::string &e, const Json &m) { done(e.empty(), m); }); };
    h.put = [this](const auto &paths, auto done) { board_->putFiles(uris(paths), std::move(done)); };
    h.press = [this](const std::string &code, bool down) { if (helper_) helper_->send("inject", Json{{"ev", Json{{"t", down ? "k.kd" : "k.ku"}, {"code", code}}}}); };
    return mac::wireFront(dropsAlive_, finder_, loop_, [this]() -> Disk & { return box_->disk(); }, std::move(h));
  }
#endif
  void pasteKeys() { // once the shortcut's own keys are likely let go
    loop_.after(500, [this] {
      if (!helper_) return;
      for (const auto &[t, code] : {std::pair("k.kd", "ControlLeft"), {"k.kd", "KeyV"}, {"k.ku", "KeyV"}, {"k.ku", "ControlLeft"}}) helper_->send("inject", Json{{"ev", Json{{"t", t}, {"code", code}}}});
    });
  }
  // A shortcut that works everywhere. false: it's taken. Whether the system gives it comes a moment later: `again` asks once more then,
  // and hears that it's refused, until the settings or the session change.
  bool holdKey(const std::string &a, std::function<void()> fn, std::function<void()> again) {
    if (refused_.count(a) || grabbed_.count(a)) return false;
    grabbed_[a] = std::move(fn);
    window_->call("key", Json{{"a", a}}, [this, a, again = std::move(again)](const Json &ok) {
      if (ok.yes() || !grabbed_.erase(a)) return;
      refused_.insert(a), again();
    });
    return true;
  }
  // While something's connected and the pointer is here: Windows' key that locks the cursor and, with several devices, the shortcuts that take the
  // pointer to one (GlobalLockKey and GlobalJumps of cursorlock.js and jumpkeys.js). While it's away, and on Linux for the lock, the crossing hears them.
  struct HomeKeys {
    std::string want;
    std::vector<std::string> held;
    Json errors{std::initializer_list<std::pair<std::string, Json>>{}};
    int turn = 0;
  };
  void sync(HomeKeys &k, const Json &keys, const std::function<std::string(const std::string &a)> &bad, std::function<void(const std::string &id)> press) { // keys: {what: its keys}
    const std::string want = keys.text();
    if (want == k.want) return;
    k.want = want, k.turn++;
    for (const std::string &a : std::exchange(k.held, {})) letKey(a);
    k.errors = HomeKeys().errors;
    for (const auto &[id, x] : keys.map()) {
      const std::string a = x.s();
      if (a.empty()) continue;
      if (grabbed_.count(a)) {
        k.errors.set(id, bad(a));
        continue;
      }
      grabbed_[a] = [press, id = id] { press(id); }, k.held.push_back(a);
      window_->call("key", Json{{"a", a}}, [this, &k, a, id = id, turn = k.turn, bad](const Json &ok) {
        if (ok.yes() || turn != k.turn) return;
        grabbed_.erase(a), k.held.erase(std::remove(k.held.begin(), k.held.end(), a), k.held.end());
        k.errors.set(id, bad(a)), push();
      });
    }
  }
  void homeKeys(Json &o) {
    const bool there = !ids().empty();
    Json view = o["kvmState"];
    if (several_) {
      const Json &l = settings_["kvm"]["jumps"];
      sync(jumpKeys_, there && l.kind() == Json::Object ? l : HomeKeys().errors, [](const std::string &) { return std::string("Another app uses this shortcut"); }, [this](const std::string &id) { crossing([&](auto &k) { k.jumpTo(id); }); });
      view.set("jumpErrors", jumpKeys_.errors);
    }
    if (kWin) {
      sync(lockKeys_, Json{{"lock", there ? settings_["keys"]["lockKeys"] : Json("")}}, [](const std::string &a) { return "Couldn’t use " + lockkey::label(a, "win") + ". Another app may have it."; }, [this](const std::string &) { crossing([](auto &k) { k.toggleLock(); }); });
      view.set("lockError", lockKeys_.errors["lock"].s());
    }
    o.set("kvmState", view);
  }
  void letKey(const std::string &a) { if (grabbed_.erase(a)) window_->send("key.off", Json{{"a", a}}); }
  // Files copied here and pasted there, and the other way round, with two shortcuts (fclip.js).
  void copied() {
    FileClip::Hooks h;
    h.settings = [this]() -> const Json & { return settings_["files"]; };
    h.peers = [this] { return ids(); };
    h.send = [this](const std::string &id, const Json &m) { return to(id, m); };
    h.selected = [this] { return mesh_ ? mesh_->hub().selectedId() : now() ? now()->deviceId : ""; };
    h.name = [this] { return now() ? now()->name : "the other device"; };
    h.drive = [this]() -> std::optional<FileClip::Drive> {
      const KvmInput::Seen &s = kvm_->seen();
      return FileClip::Drive{s.mode == MeshKvm::Driving, s.mode == MeshKvm::Driven, isPhone() || settings_["kvm"]["keyboard"].yes(), s.partner};
    };
    h.helper = [this] { return helper_->error().empty(); };
    const auto ask = [this](const char *cmd, Json a, std::function<void(bool, const Json &)> fn) {
      helper_->request(cmd, std::move(a), [fn = std::move(fn)](const std::string &e, const Json &m) { fn(e.empty(), m); });
    };
    const Json none{std::initializer_list<std::pair<std::string, Json>>{}};
    h.front = [=](std::function<void(FileClip::Front)> fn) {
#ifdef __APPLE__
      return mac::FrontApp::front(frontApp(), fn);
#else
      if (fm_) return fm_->front([fn](const FileManager::Window &w) {
        FileClip::Front f;
        f.app = w.app, f.title = w.title, f.folder = w.folder, f.manager = w.manager, f.desktop = w.desktop, f.ours = lower(w.app).find("twindesk") != std::string::npos;
        fn(f);
      });
      ask("frontFolder", none, [this, fn](bool, const Json &m) {
        FileClip::Front f;
        f.folder = m["path"].s(), f.app = m["app"] ? "app" : "", f.title = m["title"].s(), f.window = m["hwnd"].num(), f.ours = m["pid"].is(sys_["pid"].i());
        fn(f);
      });
#endif
    };
    h.source = [ask, none](std::function<void(FileClip::Source)> fn) {
      ask(kWin || kMac ? "fileSource" : "clipFiles", none, [fn](bool, const Json &m) {
        FileClip::Source s;
        for (const Json &x : m["selection"].list()) s.selected.push_back(x.s());
        for (const Json &x : m["files"].list()) s.copied.push_back(x.s());
        if (!kWin && !kMac) s.copied = urisIn(m["text"].s());
        fn(s);
      });
    };
#ifdef __APPLE__
    h.source = [this](std::function<void(FileClip::Source)> fn) { mac::FrontApp::source(frontApp(), fn); };
#endif
    h.press = [this](const std::string &code, bool down) { helper_->send("inject", Json{{"ev", Json{{"t", down ? "k.kd" : "k.ku"}, {"code", code}}}}); };
    h.putFiles = [this](const FileClip::Paths &l, std::function<void(bool)> fn) { board_->putFiles(uris(l), std::move(fn)); };
    h.pasteFiles = [ask](const FileClip::Paths &l, double window, std::function<void(bool)> fn) {
      Json paths = Json::List{};
      for (const std::string &p : l) paths.push(p);
      ask("pasteFiles", Json{{"paths", paths}, {"hwnd", window}}, [fn](bool ok, const Json &) { fn(ok); });
    };
    // Whether Windows gives us a key comes a moment later: one it refused is tried no more until the settings or the session change.
    h.grab = [this](const std::string &a, const char *action) {
      return holdKey(a, [this, copy = std::string(action) == "copy"] { if (fclip_) fclip_->shortcut(copy); }, [this] { if (fclip_) fclip_->apply(); });
    };
    h.release = [this](const std::string &a) { letKey(a); };
    h.there = [this](const FileClip::Paths &l, std::function<void(FileClip::Paths)> fn) { pastefiles::there(box_->disk(), l, std::move(fn)); };
    h.plan = [this](const FileClip::Paths &l, std::function<void(FileClip::Plan)> fn) { pastefiles::plan(box_->disk(), l, std::move(fn)); };
    h.pasteDir = [this](std::function<void(std::string)> fn) { pastefiles::folder(box_->disk(), std::move(fn)); };
    h.copyInto = [this](const FileClip::Paths &l, const std::string &dir, std::function<void()> fn) { pastefiles::copyInto(box_->disk(), l, dir, std::move(fn)); };
    h.desktop = [this] { return desktop_; };
    h.received = [this] { return box_->folder(); };
    h.sending = [this](const std::string &id, const std::string &b) { return box_->sending(id).has(b); };
    h.sendBatch = [this](const std::string &id, const FileClip::Paths &l, const std::string &b, std::function<void(bool)> fn) { box_->sending(id).sendBatch(l, "paste", b, [fn = std::move(fn)](const FileSender::Sent &s) { fn(!s.batch.empty()); }); };
    h.expect = [this](const std::string &id, const FileClip::Batch &b) {
      Receive::Expect e;
      e.dir = b.dir, e.bytes = b.bytes, e.quiet = b.into;
      box_->receive(id).expect(b.id, e);
    };
    if (kWin) h.startPaste = [this](const std::string &id, const Json &m) { return box_->startPaste(m, id); };
    h.uuid = [] { return randomHex(16); };
    h.change = [this] { push(); };
    h.popup = [this](const char *kind, const Json &m) { hud_->show(kind, m); };
    fclip_ = std::make_unique<FileClip>(loop_, kWin ? FileClip::Windows : kMac ? FileClip::Mac : FileClip::Linux, several_, h);
  }
  // Phones as this computer's remote, and shared controllers.
  void remotes() {
    AppRemote::Hooks h;
    h.several = several_;
    h.pad = fs::weakly_canonical(kWin ? app_ / ".." / "windows-helper" / "bin" / "twindesk-pad.exe" : app_ / ".." / (kMac ? "mac-helper" : "linux-helper") / "bin" / "twindesk-pad").u8string();
    h.devices = [this] {
      if (several_) return mesh_ ? mesh_->hub().peers(true) : Json(Json::List{});
      Json l = Json::List{};
      if (const auto c = now(); c && !phoneOs(c->os)) l.push(Json{{"id", c->deviceId}, {"name", c->name}, {"os", c->os}, {"connected", true}});
      return l;
    };
    h.active = [this] { return active(); };
    h.home = [this] { return !kvm_ || kvm_->seen().mode == MeshKvm::Home; };
    h.input = [this](const std::string &cmd, Json a) { kvm_->helper(cmd, std::move(a)); };
    h.ask = [this](const char *cmd, Json a, std::function<void(const Json &)> then) { kvm_->request(cmd, std::move(a), [then = std::move(then)](const std::string &e, const Json &m) { then(e.empty() ? m : Json()); }); };
    remote_ = std::make_unique<AppRemote>(part(), std::move(h));
  }
  // Camera: the computers' cameras, the virtual one, and photos and scans from a phone.
  bool canPhoto() const {
    const auto c = who(active());
    const auto i = c ? infos_.find(c->deviceId) : infos_.end();
    return c && PhonePhoto::can(c->os, i == infos_.end() ? Json() : i->second);
  }
  void cameras() {
    AppCam::Hooks h;
    h.web = [this](const Json &m) { if (web_) web_->camera(m); };
    h.several = several_;
    h.popup = [this](const char *kind, const Json &text) { if (hud_) hud_->show(kind, text); };
    h.ice = [this] { return !guest() && link_ ? link_->oneIce() : Json(); };
    h.known = [this](const std::string &id) { return known(id); };
    h.page = [this] { return loaded_ ? win_ : 0; };
    h.teller = [this] {
      return [w = window_.get(), id = win_, token = Json(token_).text()](const std::string &channel, const std::string &args) {
        w->send("win.js", Json{{"id", id}, {"code", "window.__td&&__td(" + token + ",{\"c\":\"" + channel + "\",\"a\":" + args + "})"}});
      };
    };
    h.phones = [this] { for (const auto &x : phones_) if (x->android) x->android->vcam(); };
    h.closePhones = [this] { for (const auto &x : phones_) if (x->android) x->android->call("phoneCamera", Json::List{false}); };
    h.t = [this](const std::string &key, const Json &vars) { return words_(key, vars); };
    cam_ = std::make_unique<AppCam>(part(), std::move(h));
    PhonePhoto::Hooks p;
    p.send = [this](const Json &m) { several_ ? void(to(active(), m)) : tell(m); };
    p.phone = [this] { return canPhoto(); };
    p.popup = [this](const std::string &text, const Json &vars) { if (hud_) hud_->show("driven", Json{{"key", text}, {"vars", vars}}); };
    p.copy = [this](const std::string &file, std::function<void(const std::string &)> done) {
      box_->disk().run([this, file, done = std::move(done)]() -> std::function<void()> {
        auto b = std::make_shared<const std::string>(places::read(file));
        return [this, b, done] {
          if (!board_) return;
          board_->decode(b, [this, done](Board::Look l) {
            if (!l) return done("not a picture this computer reads");
            if (board_) board_->putPicture(std::move(l), [done](bool ok) { done(ok ? "" : "The clipboard didn’t take it"); });
          });
        };
      });
    };
    photo_ = std::make_unique<PhonePhoto>(loop_, std::move(p));
  }
  // TwinDesk Web: this computer as a page for phones and browsers without the app.
  void webPages() {
#ifdef _WIN32
    static constexpr const char *kOs = "win";
#elif defined(__APPLE__)
    static constexpr const char *kOs = "mac";
#else
    static constexpr const char *kOs = "linux";
#endif
    AppWeb::Hooks h;
    h.self = [this] { return Json{{"id", device_["id"]}, {"name", device_["name"]}, {"os", kOs}, {"version", version_}}; };
    h.folder = [this] { return box_->folder(); };
    h.readClip = [this](std::function<void(const std::string *)> fn) {
      if (!board_) return fn(nullptr);
      board_->text([fn = std::move(fn)](std::optional<std::string> t) { fn(t ? &*t : nullptr); });
    };
    h.writeClip = [this](const std::string &t) { if (board_) board_->putText(t, [](bool) {}); };
    h.picture = [this](const std::string &b) {
      if (board_) board_->decode(std::make_shared<const std::string>(b), [this](Board::Look l) { if (l && board_) board_->putPicture(std::move(l), [](bool) {}); });
    };
    h.paste = [this](const std::vector<std::string> &l) { if (fclip_) fclip_->offerLocal(l); };
    h.wantNotifs = [this](bool on) { if (notifs_) notifs_->all().want(on); };
    h.window = [this] { return win_; };
    h.decks = [this] { return deckHere_ ? &deckHere_->decks : nullptr; };
    h.local = ours_.get(), h.remote = remote_.get(), h.disk = &box_->disk(), h.net = &box_->net;
    h.t = [this](const std::string &key, const Json &vars) { return words_(key, vars); };
    h.displays = [this] {
      auto l = screens().displays();
      if (l.empty() && !std::exchange(webAsked_, true)) loop_.post([this] { screens().findMonitors([this] { push(); }); });
      return l;
    };
    h.sound = playsToo_, h.soundOff = playsNoMore_;
    h.mute = [this](bool on) {
      settings_.ref("audio").set("muteLocal", on), save();
      audio_ = settings_["audio"], sounds([](auto &x) { x.apply(); });
      push();
    };
    h.input = [this](const std::string &c, const Json &a) { kvm_->helper(c, a); };
    h.home = [this] {
      const Json m = kvm_ ? kvm_->seen().view["mode"] : Json();
      return !m || m.is("home");
    };
    h.cam = [this] { return cam_.get(); };
    h.tdscreen = screenProgram_, h.tdsound = soundProgram_;
#ifdef __APPLE__
    h.viewer = [this](const Json &m, const ScreenDisplay &d, const std::string &os) {
      if (!webInput_) webInput_ = std::make_unique<mac::ViewerInput>([this](const std::string &c, const Json &a) { kvm_->helper(c, a); });
      if (!m) return webInput_->release();
      const Json &swap = settings_["keys"]["swapCtrlCmd"];
      webInput_->handle(m, {d.x, d.y, d.w, d.h}, "web", os != "ios" && os != "ipados" && os != "mac" && !swap.is(false)); // an iPhone's keyboard has ⌘ already
    };
    WebHost::Extend x; // while this Mac's screen isn't shared with the other computer: the display is the session's then
    x.can = [this] { return std::all_of(screens_.begin(), screens_.end(), [](auto &s) { return s.second->pcScreen().mode() == "off"; }); };
    x.display = [this](const Json &dev, std::function<void(WebCap::Display)> done) {
      macVirtual_->web(dev["w"].num(), dev["h"].num(), [this, done = std::move(done)](std::optional<PcScreen::Monitor> m) {
        if (m) for (const ScreenDisplay &d : screens().displays()) if (d.id == m->name) return done(d);
        done({});
      });
    };
    x.release = [this] { macVirtual_->hold("web", false, [] {}); };
    h.extend = std::move(x);
#else
    if (vdd_) h.extend = webExtend();
#endif
    h.share = WebHost::Share{[this] { return tools_ ? tools_->share() : Json(); }, [this](bool on) { if (tools_) tools_->share(on); }, [this](const std::string &dir) { if (tools_) tools_->choose(dir); }};
    h.flick = [this]() -> Flick * { return flick_ ? &flick_->flick() : nullptr; };
    h.tailIce = [this](const std::string &ip, const std::string &name) { return tail_.iceFor("ios", false, ip, name); };
    h.smb = [this](const std::string &host) { return tools_ ? tools_->access(host) : Json(); };
    web_ = std::make_unique<AppWeb>(part(), std::move(h));
    if (notifs_) notifs_->web = [this](const Json &n) { if (web_) web_->notif(n); };
    web_->start();
  }
  // What files go by: the session's own way to the other's files engine.
  std::optional<FilesSession> fileSession(const std::string &id) const {
    const auto c = who(id);
    if (!c || c->fx.empty()) return {};
    FilesSession x;
    x.host = c->host, x.token = c->fx, x.transport = c->ble ? "ble" : "ip", x.address = c->address, x.fx2 = c->fx2 > 0;
    if (!c->host) x.port = c->port, x.fx2Port = c->fx2, x.fp = c->fp;
    return x;
  }
  // Mount: the active phone's storage as a drive here (phonedrive.js).
  void mounts() {
    PhoneMount::Hooks h;
    h.adbHere = [this] { return adb_->adb->available(); };
    h.linked = [this] { return isPhone(); };
    h.present = [this](std::function<void(bool)> done) { cable_ ? cable_->present(std::move(done)) : done(false); };
    h.adb = [this](adb::Args args, int ms, Adb::Done done) { adb_->adb->run(std::move(args), std::move(done), ms); };
    h.bin = [this] { return adb_->adb->bin(); };
    h.wifi = [this] { return droid().ready(); };
    h.name = [this] { const auto c = phoneNow(); return c && phoneOs(c->os) ? c->name : ""; };
    h.use = [this](const std::string &serial, bool on) { on ? adb_->use->begin(serial) : adb_->use->end(serial); };
    h.change = [this] { push(); };
    h.log = [this](const std::string &x) { log(x); };
#ifdef __APPLE__
    const adb::Sys sys = adb::Mac;
#else
    const adb::Sys sys = kWin ? adb::Windows : adb::Linux;
#endif
    mount_ = std::make_unique<PhoneMount>(loop_, &loop_, sys, systemMounter(loop_), std::move(h));
  }
  // File Sharing › TwinDesk Drive and Shared folders (drive-host.js, folders-host.js): each folder's work is on a thread of its own.
  void drives() {
    const auto there = [this](const std::string &id) { const auto c = who(id); return c && c->deviceId == id ? c : std::nullopt; };
    DriveHost::Hooks h;
    const char *home = getenv(kWin ? "USERPROFILE" : "HOME");
    h.me = device_["id"].s(), h.name = device_["name"].s(), h.home = home ? home : "", h.data = data_.u8string();
    h.settings = [this] { return settings_["drive"]; };
    h.save = [this](const Json &v) { part().keep("drive", v); };
    h.trash = [this](const std::string &p, std::function<void(const std::string &)> done) {
      window_->call("trash", Json{{"path", p}}, [done = std::move(done)](const Json &ok) { done(ok.yes() ? "" : "It couldn’t go to the Trash"); });
    };
    h.send = [this, there](const std::string &id, const Json &m) { return there(id) && to(id, m); };
    h.session = [this, there](const std::string &id) { return there(id) ? fileSession(id) : std::nullopt; };
    h.peerName = [there](const std::string &id) { const auto c = there(id); return c ? c->name : ""; };
    h.computer = [there](const std::string &id) { const auto c = there(id); return !c || !phoneOs(c->os); };
    h.connected = [this] { return ids(); };
    h.push = [this] { push(); };
    h.log = [this](const std::string &t) { log(t); };
    h.devices = [this] {
      std::vector<DriveHost::Device> l;
      if (several_) {
        const Json all = mesh_->hub().peers();
        for (const Json &x : all.list()) l.push_back({x["id"].s(), x["name"].s(), x["os"].s(), x["state"].is("connected")});
      } else if (const Json p = thePeer(link_ ? link_->snapshot()["paired"] : Json(), guests()); !p["id"].s().empty()) l.push_back({p["id"].s(), p["name"].s(), p["os"].s(), std::nullopt});
      return l;
    };
    h.pick = [this](std::function<void(const std::string &)> done) { pickFolder(std::move(done)); };
    h.show = [this] { open("files"); };
    h.open = [this](const std::string &p) { window_->send("open", Json{{"path", p}}); };
    drive_ = std::make_unique<DriveHost>(loop_, box_->disk(), box_->net, std::move(h));
  }
  void pickFolder(std::function<void(const std::string &)> done) {
    window_->call("dialog", Json{{"kind", "open"}, {"win", win_}, {"title", ""}, {"at", ""}, {"button", ""}, {"props", Json::List{"openDirectory", "createDirectory"}}, {"filters", Json::List{}}},
      [done = std::move(done)](const Json &l) { done(l.at(0).s()); });
  }
  // Plugins (plugins-app.js): their window, and those that are on.
  void plugs() {
    AppPlugins::Hooks h;
    h.version = version_, h.mesh = several_, h.id = device_["id"].s();
    h.here = [this] { return Json{{"name", device_["name"]}, {"me", device_["id"]}, {"language", words_.language()}, {"received", box_->folder()}}; };
    h.language = [this] { return words_.language(); };
    h.accent = [this] { return look()["color"].s(); };
    h.shelf = [this](const Json &x) {
      std::vector<std::string> add;
      for (const Json &p : x["add"].list()) add.push_back(p.s());
      if (shelf_) shelf_->show(x["view"] ? x["view"].s() : "recent", {}, add);
    };
    h.seal = [this](const std::string &x) { return safe().keep(x); };
    h.unseal = [this](const std::string &x) { return safe().unkeep(x); };
    h.window = [this] { return win_; };
    h.page = [this](const char *channel, const Json &v) { if (loaded_) page(channel, v); };
    h.go = [this](const std::string &tab) { open(tab); };
    h.skins = [this](const Json &l) { skins_ = l; };
    h.look = [this](const Json &v) { loop_.post([this, v] { v.map().empty() ? push() : void(call("setLook", Json::List{v})); }); };
    h.readClip = [this](std::function<void(const std::string &)> fn) {
      if (!board_) return fn("");
      board_->text([fn = std::move(fn)](std::optional<std::string> t) { fn(t.value_or("")); });
    };
    h.writeClip = [this](const std::string &t) { if (board_) board_->putText(t, [](bool) {}); };
    h.call = [this](const std::string &name, const Json &args, std::function<void(bool, const Json &)> done) {
      try {
        if (!waits(name, plain(args.at(0)), args, [done](const Json &v) { done(true, v); })) done(true, call(name, args));
      } catch (const std::exception &e) {
        done(false, std::string(e.what()));
      }
    };
    h.state = [this] { return state(); };
    h.relaunch = [this] { again_ = true, loop_.stop(); };
    h.disk = &box_->disk(), h.web = &web_->hub();
    h.decks = [this] { return deckHere_ ? &deckHere_->decks : nullptr; };
    if (deckHere_) h.sys = &deckHere_->sys();
    h.gives = {"phone", "phonewindow", "shortcuts", "screen", "input", "crossing", "trackpad"};
    if (flick_) h.gives.push_back("flick");
    h.answers = [this](plug::PluginApp &a) { answers(a); };
    h.flash = !kWin && !kMac; // their helpers draw
    plug_ = std::make_unique<AppPlugins>(part(), std::move(h));
  }
  // What plugins ask of the app beside what AppPlugins has itself: the names, args and answers are plugapp.h's.
  void answers(plug::PluginApp &a) {
    using plug::Reply;
    const auto did = [](const Reply &r) { r(true, Json()); };
    const auto inside = [](const Json &l, double x, double y, const char *of) { // the display that point is on, or the nearest
      Json best;
      double least = 0;
      for (const Json &d : l.list()) {
        const Json &b = d[of];
        const double dx = std::max({b["x"].num() - x, 0.0, x - b["x"].num() - b["width"].num() + 1}), dy = std::max({b["y"].num() - y, 0.0, y - b["y"].num() - b["height"].num() + 1}), n = dx * dx + dy * dy;
        if (!best || n < least) best = d, least = n;
      }
      return best;
    };
    a.on("words", [this](const Json &x) { return Json(words_(x["s"].s())); });
    a.on("api", [this](const Json &x) { return api_->get(x["p"].s()); });
    a.on("apiPost", [this](const std::string &, const Json &x, const Reply &r) {
      std::string wrong;
      const Json v = api_->post(x["p"].s(), x["v"], wrong);
      wrong.empty() ? r(true, v) : r(false, wrong);
    });
    a.on("styles", [this](const Json &) {
      Json l = Json::List{"glass", "simple"};
      for (const Json &k : skins_.list()) l.push(k["id"]);
      return l;
    });
    a.on("quiet", [this](const Json &x) { return quiet_->hold(x["k"].s(), x["on"].yes()), Json(); });
    a.on("awake", [this](const Json &) { // as awake.js touch(): for a minute after the last
      window_->send("awake", Json{{"id", kPluginsAwake}, {"type", "prevent-app-suspension"}}), quiet_->hold("files", true);
      loop_.cancel(pluginsAwake_);
      pluginsAwake_ = loop_.after(60000, [this] {
        pluginsAwake_ = 0, window_->send("awake", Json{{"id", kPluginsAwake}, {"off", true}});
        if (!box_->moving()["live"].list().size()) quiet_->hold("files", false);
      });
      return Json();
    });
    // TwinDesk's own windows: a plugin's input never goes there.
    const auto windows = [this](std::function<void(const Json &)> fn) { window_->call("windows", Json{std::initializer_list<std::pair<std::string, Json>>{}}, std::move(fn)); };
    a.on("ownFocused", [windows](const std::string &, const Json &, const Reply &r) {
      windows([r](const Json &w) { r(true, std::any_of(w["list"].list().begin(), w["list"].list().end(), [](const Json &x) { return x["shown"].yes() && x["focused"].yes(); })); });
    });
    a.on("ownPlaces", [this, windows](const std::string &, const Json &, const Reply &r) {
      windows([this, r](const Json &w) {
        Json l = Json::List{};
        for (const Json &x : w["list"].list()) if (x["shown"].yes() && x["focusable"].yes() && !x["min"].yes() && !(plug_ && plug_->its(x["id"].i()))) l.push(x["bounds"]);
        r(true, l.list().empty() || !w["blind"].yes() ? l : Json());
      });
    });

    // devices
    const auto control = [this](const std::string &id) -> DevCtl * {
      if (ctlAll_) return ctlAll_->of(id);
      const auto c = now();
      return c && c->deviceId == id ? ctl_.get() : nullptr;
    };
    a.on("remote", [control](const Json &x) { const DevCtl *c = control(x["id"].s()); return c ? Json{{"remote", c->view()}} : Json(); });
    a.on("peek", [control](const Json &x) { if (DevCtl *c = control(x["id"].s())) c->peek(); return Json(); });
    a.on("near", [this](const Json &) { return Json(discovery_ ? discovery_->list() : Json::List{}); });
    a.on("battery", [this](const std::string &, const Json &, const Reply &r) { ours_->state([r](const Json &s) { r(true, Json{{"battery", s["battery"]}, {"charging", s["charging"]}}); }); });
    a.on("link", [this](const Json &x) { return Json(several_ && mesh_->hub().links().get(x["id"].s())); });
    a.on("connect", [this](const Json &x) { if (const LinkPtr l = several_ ? mesh_->hub().links().get(x["id"].s()) : nullptr) l->connect(); return Json(); });
    a.on("sendFiles", [this](const Json &x) {
      const std::string id = several_ ? x["id"].s() : "";
      std::vector<std::string> l;
      std::error_code e;
      for (const Json &p : x["paths"].list()) if (places::absolute(p.s()) && fs::exists(fs::u8path(p.s()), e) && l.size() < 1000) l.push_back(p.s());
      if (l.empty() || (several_ && !who(id))) return Json(false);
      x["batch"] ? box_->sending(id).sendBatch(l, "send", x["batch"].s(), [](const FileSender::Sent &) {}) : box_->sending(id).send(l);
      return Json(true);
    });
    a.on("sends", [this](const Json &) { return box_->moving(); });
    a.on("kvm", [this](const Json &) {
      const KvmInput::Seen &s = kvm_->seen();
      const auto c = now();
      return Json{{"partner", several_ ? s.partner : s.mode != MeshKvm::Home && c ? c->deviceId : ""}, {"mode", whereIs(s.mode)}, {"sub", s.passing}};
    });
    a.on("kvmHome", [this](const Json &) { return crossing([](auto &k) { k.home(); }), Json(); });
    a.on("kvmTo", [this](const Json &x) { bool ok = false; return crossing([&](auto &k) { ok = k.jumpTo(x["id"].s(), x["to"]); }), Json(ok); });
    a.on("portals", [this](const Json &) { return kvm_->seen().view["portals"]; });
    a.on("displaysOf", [this](const Json &x) {
      Json l;
      if (several_) kvm_->mesh([&](MeshKvm &, LayoutSync &s) { l = s.allDisplays()[x["id"].s().c_str()]; });
      else for (const Json &p : kvm_->seen().view["portals"]["peers"].list()) if (p["id"].s() == x["id"].s()) l = p["displays"];
      return l ? l : Json(Json::List{});
    });

    // phones, and their windows
    a.on("phones", [this](const Json &) {
      Json l = Json::List{};
      for (const auto &x : all()) if (phoneOs(x.os)) l.push(x.deviceId);
      return l;
    });
    const auto phone = [this](const Json &x) { const auto c = who(x["id"].s()); return c && phoneOs(c->os) ? droidOf(x["id"].s()) : nullptr; };
    a.on("phoneInfo", [phone](const Json &x) {
      const AppAndroid *p = phone(x);
      const Json info = p ? p->told()["info"] : Json();
      return p ? Json{{"info", info ? info : Json{std::initializer_list<std::pair<std::string, Json>>{}}}, {"activeApp", p->front()}, {"views", true}} : Json();
    });
    a.on("phoneApps", [phone](const Json &x) { const AppAndroid *p = phone(x); return p ? p->assets()["apps"] : Json(Json::List{}); });
    a.on("phoneWindows", [phone](const Json &x) { const AppAndroid *p = phone(x); return p ? p->windows() : Json(Json::List{}); });
    a.on("openApp", [phone](const Json &x) { if (AppAndroid *p = phone(x)) p->openApp(x["app"].s(), x["name"].s()); return Json(); });
    a.on("openScreen", [phone](const Json &x) { if (AppAndroid *p = phone(x)) p->openScreen(); return Json(); });
    a.on("hubPhone", [this](const Json &) { const auto c = several_ ? who(hubPhone_) : phoneNow(); return hub_ && c && phoneOs(c->os) ? Json(c->deviceId) : Json(); });
    a.on("asked", [this](const Json &x) { return box_->grantAsked(several_ ? x["id"].s() : ""), Json(); });
    const auto window = [this](const Json &x) -> AppAndroid * {
      for (const auto &p : phones_) if (p->android && p->android->has(x["win"].i())) return p->android.get();
      return nullptr;
    };
    a.on("phoneInput", [window](const Json &x) { if (AppAndroid *p = window(x)) p->input(x["win"].i(), x["m"]); return Json(); });
    a.on("pageLoading", [window](const Json &x) { const AppAndroid *p = window(x); return Json(p && p->loading(x["win"].i())); });
    a.on("pageSend", [window](const Json &x) { if (AppAndroid *p = window(x)) p->layer(x["win"].i(), x["m"]); return Json(); });
    a.on("pageRun", [window](const std::string &, const Json &x, const Reply &r) {
      AppAndroid *p = window(x);
      p ? p->run(x["win"].i(), x["world"].i(), x["code"].s(), r) : r(false, "That window is closed");
    });
    a.on("pageCss", [this, window](const Json &x) {
      const std::string key = "plugin-" + std::to_string(++ids_);
      if (AppAndroid *p = window(x)) p->css(x["win"].i(), key, x["css"]);
      return Json(key);
    });
    a.on("pageCssOff", [window](const Json &x) { if (AppAndroid *p = window(x)) p->css(x["win"].i(), x["key"].s(), Json()); return Json(); });

    // notifications. Their pictures are large: each by itself.
    a.on("notifs", [this](const Json &) {
      Json l = Json::List{};
      for (Json n : notifs_->all().history().list()) {
        if (n["pic"]) n.set("pic", true);
        n.erase("avatar"), l.push(std::move(n));
      }
      return l;
    });
    a.on("notifPicture", [this](const Json &x) {
      for (const Json &n : notifs_->all().history().list()) if (n["id"].s() == x["id"].s()) return n["pic"];
      return Json();
    });
    a.on("takes", [this](const Json &x) { return Json(notifs_->all().takes(x["id"].s())); });
    a.on("notifAct", [this](const Json &x) { return Json(notifs_->all().act(x["id"].s(), x["i"])); });
    a.on("notifDismiss", [this](const Json &x) { return Json(notifs_->all().dismiss(x["id"].s())); });

    // this computer
    a.on("clipSecret", [this](const std::string &, const Json &, const Reply &r) { board_->info([r](const Board::Info &i) { r(true, i.concealed); }); });
    a.on("pointer", [this](const std::string &, const Json &, const Reply &r) { window_->call("cursor", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [r](const Json &p) { r(true, p); }); });
    a.on("idle", [this](const std::string &, const Json &, const Reply &r) {
      window_->call("idle", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [this, r](const Json &s) { r(true, Json{{"seconds", std::floor(s.num())}, {"locked", screenLocked_}}); });
    });
    a.on("dip", [this, inside](const Json &x) {
      const bool dip = x["to"].is("dip");
      const double px = x["p"]["x"].num(), py = x["p"]["y"].num();
      const Json d = inside(sys_["displays"], px, py, dip ? "native" : "bounds"), &from = d[dip ? "native" : "bounds"], &to = d[dip ? "bounds" : "native"];
      const double k = d["scaleFactor"].num(1);
      if (!d || k <= 0) return x["p"];
      const auto on = [&](const char *c, double v) { return std::round(to[c].num() + (v - from[c].num()) * (dip ? 1 / k : k)); };
      return Json{{"x", on("x", px)}, {"y", on("y", py)}};
    });
    a.on("clipPicture", [this](const Json &x) {
      board_->decode(std::make_shared<const std::string>(js::unbase64(x["b64"].s())), [this](Board::Look l) { if (l && board_) board_->putPicture(std::move(l), [](bool) {}); });
      return Json();
    });
    a.on("fileIcon", [this](const std::string &, const Json &x, const Reply &r) { window_->call("icon", Json{{"path", x["path"]}}, [r](const Json &b) { r(true, b); }); });
    a.on("pill", [this](const Json &) { return Json(notifs_ && notifs_->pills()); });
    a.on("windowPid", [](const Json &) { return Json(
#ifdef __linux__
      int(getppid())
#else
      0
#endif
    ); });
    a.on("dark", [this](const Json &) { return Json{{"app", dark()}, {"bar", sys_["bar"].kind() == Json::Bool ? sys_["bar"].yes() : sys_["dark"].yes()}}; });
    a.on("look", [this](const std::string &, const Json &, const Reply &r) {
      if (!win_ || !loaded_) return r(true, Json());
      window_->call("win.eval", Json{{"id", win_}, {"code", kPluginLook}, {"world", ""}}, [r](const Json &t) {
        Json v;
        r(true, Json::parse(t.s(), v) ? v : Json());
      });
    });
    a.on("keyTaken", [this](const Json &x) { return Json(grabbed_.count(x["a"].s()) > 0); });
    a.on("key", [this](const std::string &, const Json &x, const Reply &r) {
      const std::string k = x["a"].s();
      if (!x["on"].yes()) return letKey(k), r(true, false);
      if (grabbed_.count(k)) return r(true, false);
      grabbed_[k] = [this, k] { if (plug_) plug_->pressed(k); };
      window_->call("key", Json{{"a", k}}, [this, k, r](const Json &ok) {
        if (!ok.yes()) grabbed_.erase(k);
        r(true, ok.yes());
      });
    });
    const auto picture = [](const Json &src, const Json &ops, const char *out, int quality) {
      Json m{{"ops", ops}, {"out", out}, {"quality", quality}};
      if (src["file"]) m.set("path", src["file"]);
      else if (src["b64"]) m.set("data", src["b64"]);
      else m.set("shot", src["shot"]);
      return m;
    };
    a.on("pictureOf", [this, picture](const std::string &, const Json &x, const Reply &r) {
      window_->call("image", picture(x["src"], Json::List{}, "size", 80), [r](const Json &s) { r(true, Json::List{s["w"].i(), s["h"].i()}); });
    });
    a.on("picture", [this, picture](const std::string &, const Json &x, const Reply &r) {
      Json ops = Json::List{};
      for (const Json &s : x["steps"].list()) ops.push(s["size"] ? Json{{"resize", s["size"]}} : Json{{"crop", s["crop"]}});
      window_->call("image", picture(x["src"], ops, x["type"].is("jpeg") ? "jpeg" : x["type"].is("raw") ? "raw" : "png", x["q"].i(80)), [r](const Json &b) { r(true, b); });
    });
#ifdef __APPLE__
    a.on("screenAllowed", [this](const Json &) { return Json(permissions_["screen"].is("granted")); });
#else
    a.on("screenAllowed", [](const Json &) { return Json(true); }); // the Mac asks
#endif
    a.on("shots", [this](const std::string &, const Json &, const Reply &r) {
      window_->call("shots", Json{{"off", false}}, [this, r](const Json &l) {
        Json all = Json::List{};
        const Json &on = sys_["displays"];
        for (size_t k = 0; k < l.list().size(); k++) if (l.at(k)["w"].i() > 0) all.push(Json{{"display", js::str(on.at(k)["id"])}, {"n", int(k) + 1}, {"w", l.at(k)["w"]}, {"h", l.at(k)["h"]}});
        loop_.cancel(shotsKept_);
        shotsKept_ = loop_.after(30000, [this] { shotsKept_ = 0, window_->send("shots", Json{{"off", true}}); }); // large, and nobody says when it's done with them
        r(true, all);
      });
    });
    a.on("shotTool", [](const Json &) { const auto t = DebugLocal::screenTool(""); return Json(t.empty() ? "" : t[0]); });
    a.on("shotAll", [this](const std::string &, const Json &, const Reply &r) {
      const auto file = fs::temp_directory_path() / ("twindesk-shot-" + randomHex(8) + ".png");
      const auto t = DebugLocal::screenTool(file.u8string());
      if (t.empty() || shooting_) return r(false, t.empty() ? "wayland: no screenshot tool (spectacle, grim or gnome-screenshot)" : "One is being taken");
      Program::Options o;
      o.ms = 20000;
      shooting_ = std::make_unique<Program>(loop_, t, o, [this, file, r, name = t[0]](const Program::Result &) {
        const auto was = std::move(shooting_);
        box_->disk().run([file, r, name]() -> std::function<void()> {
          std::ifstream f(file, std::ios::binary);
          const std::string b{std::istreambuf_iterator<char>(f), {}};
          f.close();
          std::error_code e;
          fs::remove(file, e);
          return [r, name, v = js::base64(b)] { v.empty() ? r(false, name + ": no picture") : r(true, v); };
        });
      });
    });

    // the crossing, and Flick
    a.on("crossAnim", [this](const Json &x) {
#ifdef __APPLE__
      macCross_->set(x["anim"]);
#else
      crossAnim_ = x["anim"];
      kWin ? void(helper_->send("crossAnim", Json{{"anim", crossAnim_}})) : hud_->anim(crossAnim_);
#endif
      return Json();
    });
    a.on("flashWhy", [](const Json &) { return Json(AppHud::cantFlash()); });
    a.on("flashPlay", [this](const Json &x) {
      const Json &s = x["side"];
      hud_->flash(s.is("left") ? Left : s.is("right") ? Right : s.is("top") ? Top : s.is("bottom") ? Bottom : NoSide, x["leaving"].yes(), x["at"]);
      return Json();
    });
    a.on("scene", [this, did](const std::string &id, const Json &x, const Reply &r) { if (flick_) flick_->flick().scene(id, x["scene"], x["drag"].yes()); did(r); });
    a.on("flickWhy", [this](const Json &) { return Json(flick_ ? flick_->flick().cant() : "Not in this app"); });
    a.on("flickPreview", [this](const Json &x) { return Json(flick_ ? flick_->flick().preview(x["arriving"].yes(), x["drag"].yes()) : "Not in this app"); });
  }
  void helperCame() {
#ifdef __APPLE__
    macCross_->crossingReady();
#else
    if (kWin && crossAnim_) helper_->send("crossAnim", Json{{"anim", crossAnim_}});
    tellPlugins("helperReady");
#endif
  }
  static const char *whereIs(KvmInput::Mode m) { return m == MeshKvm::Driving ? "driving" : m == MeshKvm::Driven ? "driven" : "home"; }
  void tellPlugins(const char *name, Json args = Json::List{}) { if (plug_ && plug_->watched(name)) plug_->event(name, args); }
  // The Deck (deck.js startDeck): the buttons a phone shows, which run here. Off with its module, until the next start.
  void decks() {
    for (const Json &m : settings_["modules"]["off"].list()) if (m.is("deck")) return;
    DeckHere::Hooks h;
    h.get = [this](const char *key) { return settings_[key]; };
    h.set = [this](const char *key, Json v) { settings_.set(key, std::move(v)), save(); };
    h.send = [this](const char *cmd, Json a) { return helper_->error().empty() && helper_->send(cmd, std::move(a)); };
    h.request = [this](const char *cmd, Json a, int ms, DeckHere::Reply done) { helper_->request(cmd, std::move(a), std::move(done), ms); };
    h.clipboard = [this](std::function<void(const std::string &)> fn) { board_->text([fn = std::move(fn)](std::optional<std::string> t) { fn(t.value_or("")); }); };
    h.changed = [this] { push(); };
    h.displays = [this] { return areas(); };
    h.open = [this](const std::string &to, bool url, DeckHere::Reply done) {
      window_->call("open", Json{{url ? "url" : "path", to}}, [done = std::move(done)](const Json &ok) { done(ok.yes() ? "" : "It couldn’t be opened", Json()); });
    };
    h.seal = [this](const std::string &x) { return safe().keep(x); };
    h.unseal = [this](const std::string &x) { return safe().unkeep(x); };
    deckHere_ = std::make_unique<DeckHere>(loop_, std::move(h));
    if (!several_) deck_ = deckFor("");
  }
  std::unique_ptr<Deck> deckFor(const std::string &id) { // a device's
    return deckHere_->decks.add({[this, id](Json m) { to(id, m); }, [this, id] {
      const auto c = who(id);
      return c && c->host ? Json{{"os", c->os}, {"name", c->name}, {"transport", c->ble ? "ble" : "ip"}} : Json();
    }});
  }
  // Where windows can be on each monitor, without the taskbar, as the helper counts: in pixels.
  Json areas() const {
    Json l = Json::List{};
    int n = 0;
    for (const Json &d : sys_["displays"].list()) {
      const Json &w = d["workArea"], &b = d["bounds"], &px = d["native"];
      const double k = kMac ? 1 : d["scaleFactor"].num(1); // the Mac counts in points
      const auto at = [&](const char *c) { return std::round(kMac ? w[c].num() : kWin ? px[c].num() + (w[c].num() - b[c].num()) * k : w[c].num() * k); };
      const std::string &name = d["label"].s();
      n++;
      l.push(Json{{"id", js::str(d["id"])}, {"name", name.empty() ? "Display " + std::to_string(n) : name}, {"main", d["primary"].yes()}, {"x", at("x")}, {"y", at("y")}, {"w", std::round(w["width"].num() * k)}, {"h", std::round(w["height"].num() * k)}});
    }
    return l;
  }
  // Asked for when something sealed is first needed: on Linux the keyring may ask the person, and we wait, as today.
  Safe &safe() {
    if (!safe_) safe_ = std::make_unique<Safe>(Safe::here("TwinDesk", data_));
    return *safe_;
  }

  static std::string words(const std::string &key, const Json &vars) { // in English, as all that isn't the page's
    std::string o = key;
    for (const auto &[k, v] : vars.map()) {
      const std::string in = "{" + k + "}", to = js::str(v);
      for (size_t at = 0; (at = o.find(in, at)) != std::string::npos; at += to.size()) o.replace(at, in.size(), to);
    }
    return o;
  }
  // Overview's controls of the other device, and this computer's for it.
  void controls() {
    DevLocal::System s = DevLocal::here(loop_);
    s.note = [this](const Json &n) {
      if (const int was = std::exchange(ringNote_, 0)) window_->send("note.close", Json{{"id", was}});
      if (!n) return;
      ringNote_ = ++ids_;
      window_->send("note", Json{{"id", ringNote_}, {"title", n["title"]}, {"body", n["body"]}, {"silent", true}, {"urgency", "critical"}, {"stay", true}, {"actions", n["actions"]}});
    };
    ours_ = std::make_unique<DevLocal>(loop_, std::move(s));
    const auto peer = [this](const std::string &id) -> std::optional<DevCtl::Peer> {
      const auto c = who(id);
      return c ? std::optional(DevCtl::Peer{c->deviceId, c->name, c->os}) : std::nullopt;
    };
    const auto adb = [this](const std::string &id) -> DevCtl::Shell {
      AppAndroid *const a = droidOf(id);
      if (!a || a->ready().empty()) return {};
      return [this, id](const std::string &line, int ms, std::function<void(bool)> done) {
        AppAndroid *const x = droidOf(id);
        x ? x->shell(line, ms, [done = std::move(done)](const Adb::Result &r) { done(r.code == 0); }) : done(false);
      };
    };
    const auto watching = [this] { return win_ && shown_ && !minimized_; };
    const auto busy = [this](std::function<void(Json)> done) {
      if (!perf_) perf_ = std::make_unique<Perf>(loop_, Perf::here([this](std::function<std::function<void()>()> job) { box_->disk().run(std::move(job)); }, nullptr, [this] { return ours_->batteryKnown(); }));
      perf_->get(std::move(done));
    };
    const auto outdated = [this](const DevCtl::Outdated &o) { // the other one runs an older TwinDesk: said once
      const std::string name = o.name.empty() ? "The other device" : o.name;
      std::string all;
      for (const Json &k : o.missing) for (const auto &[id, text] : appinfo::features()) if (k.is(id.c_str())) all += (all.empty() ? "" : ", ") + text;
      window_->send("note", Json{{"id", ++ids_}, {"title", words(o.version.empty() ? "{name} has an older TwinDesk" : "{name} has an older TwinDesk ({version})", Json{{"name", name}, {"version", o.version}})},
        {"body", o.missing.empty() ? "Update it there: some features need the same version on both" : words("Update it there for: {features}", Json{{"features", all}})}, {"silent", false}});
    };
    if (several_) {
      DevCtlSet::Hooks h;
      h.selected = [this] { return mesh_->hub().selectedId(); };
      h.send = [this](const std::string &id, const Json &m) { to(id, m); };
      h.peer = peer, h.version = version_, h.watching = watching, h.adb = adb, h.perf = busy, h.changed = [this] { push(); }, h.outdated = outdated;
      ctlAll_ = std::make_unique<DevCtlSet>(loop_, *ours_, std::move(h));
    } else {
      DevCtl::Hooks h;
      h.send = [this](const Json &m) { to("", m); };
      h.peer = [peer] { return peer(""); };
      h.version = version_, h.watching = watching, h.adb = [adb] { return adb(""); }, h.perf = busy, h.changed = [this] { push(); }, h.outdated = outdated;
      ctl_ = std::make_unique<DevCtl>(loop_, ours_.get(), std::move(h));
    }
  }
  template <class F> void ctls(F fn) { if (ctl_) fn(*ctl_); if (ctlAll_) fn(*ctlAll_); }
  Json ctlView(bool phone) const { // the other one's, when that's what it is
    const auto c = several_ ? who(mesh_->hub().selectedId()) : now();
    if (phoneOs(c ? c->os : several_ ? known(mesh_->hub().selectedId())["os"].s() : "") != phone) return {};
    return ctlAll_ ? ctlAll_->view() : ctl_ ? ctl_->view() : Json();
  }
  // Put in by its installer or its package, or an AppImage: an update can go where it is. Not one that's run from the source or a folder.
  static bool installed() {
    if (kMac) return self().find(".app/Contents/") != std::string::npos && self().find("/core/shell/out/") == std::string::npos;
    if (kWin) {
      std::error_code e;
      return !self().empty() && fs::exists(fs::u8path(self()).parent_path() / "Uninstall TwinDesk.exe", e);
    }
    const char *image = getenv("APPIMAGE");
    return (image && *image) || self().rfind("/opt/", 0) == 0 || self().rfind("/usr/", 0) == 0;
  }
  Json pictureBy(const Screens *x) const { // a computer's screen, or the window of the phone that's here
    if (const Json e = x ? x->engine() : Json(); e) return e;
    return isPhone() && droid().tdStream() ? Json{{"codec", ""}, {"encoder", "TdStream"}} : Json();
  }
#ifdef __APPLE__
  Json engines(const Json &o) const { // General › Advanced › Engines in use, while connected
    const auto c = several_ ? who(mesh_ ? mesh_->hub().selectedId() : "") : now();
    if (!c || !box_) return Json();
    mac::Session s{c->ble, c->address, std::nullopt, Lane::off()};
    if (const auto l = pulses_.find(c->deviceId); !c->ble && l != pulses_.end() && l->second) s.lane = l->second->load();
    const Json f = box_->engines();
    const Screens *x = screensNow();
    return mac::engines(s, o["net"], o["net"]["lan"].s(), f["files"], f["engine"].s(), pictureBy(x));
  }
#endif
  // The link's line in the log every 30 s, for a developer who asks for it.
  void measure() {
    if (!LinkStats::wanted()) return;
    stats_ = std::make_unique<LinkStats>(loop_, *log_, [this]() -> std::optional<LinkStats::Sample> {
      const auto c = several_ ? who(kvm_->seen().partner) : now();
      if (!c) return std::nullopt;
      LinkStats::Sample s;
      if (c->rtt >= 0) s.rtt = c->rtt;
      if (const double l = kvm_->seen().rtt; l >= 0) s.lane = l;
      return s.queued = double(waiting(several_ ? c->deviceId : "")), s;
    }, [] { return double(KvmMoves::count); });
  }
  // New versions (updates.js). One that isn't installed only opens the download, nothing is put in by itself.
  void looksForNew() {
    Updates::Options o;
    o.current = version_, o.platform = kOs, o.arch = kArch, o.prefer = kMac ? "" : installed() ? !kWin && !getenv("APPIMAGE") ? "deb" : "" : kWin ? "portable" : "appimage";
    std::error_code e;
    o.full = !kMac && fs::exists(app_ / ".." / "shared" / "fullkvm" / "svc-link.js", e); // Pro takes only its own files, with its module off too
    Updates::Hooks h;
    h.settings = [this]() -> Json & { return settings_; };
    h.save = [this] { save(); };
    h.changed = [this] { push(); };
    h.ask = [this](const std::string &url, const std::vector<std::pair<std::string, std::string>> &headers, int ms, std::function<void(const Updates::Answer &)> done) {
      Fetch::Ask a;
      a.url = url, a.headers = headers, a.ms = ms;
      asking_ = std::make_unique<Fetch>(loop_, std::move(a), nullptr, [this, done = std::move(done)](const Fetch::Answer &x) { giveBack(), done({x.status, x.body, x.error}); }); // every release's text comes with it
    };
    h.notify = [this](const std::string &title, const std::string &body) {
      updateNote_ = ++ids_;
      window_->send("note", Json{{"id", updateNote_}, {"title", title}, {"body", body}, {"silent", false}});
    };
    h.t = words;
    h.openUrl = [this](const std::string &url) { window_->send("open", Json{{"url", url}}); };
    h.showModal = [this] { open(), loaded_ ? page("show-update", Json()) : void(showUpdate_ = true); };
    h.busy = [this] { return !ids().empty(); };
    h.idle = [this] { return window_->ask("idle").num(); };
    std::unique_ptr<SelfUpdate> me;
    if (installed()) {
      SelfUpdate::System s;
      const char *image = getenv("APPIMAGE");
      s.platform = kOs, s.dir = (data_ / "updates").u8string(), s.exe = self(), s.appimage = image ? image : "", s.installed = true;
      s.quit = [this] { loop_.stop(); }, s.exit = [] { std::_Exit(0); };
      s.relaunch = [this](const std::string &exe) { next_ = exe; };
      s.log = [this](const std::string &x) { log("[updates] " + x); };
      me = std::make_unique<SelfUpdate>(loop_, loop_, std::move(s)), putIn_ = me.get();
    }
    updates_ = std::make_unique<Updates>(loop_, std::move(o), std::move(h), std::move(me));
    updates_->start();
  }

  static std::vector<std::string> urisIn(const std::string &text) { // fclip.js filesIn
    std::vector<std::string> o;
    std::istringstream in(text);
    for (std::string l; o.size() < 1000 && std::getline(in, l);) {
      while (!l.empty() && uint8_t(l.back()) <= ' ') l.pop_back();
      if (l.rfind("file://", 0) != 0) continue;
      const size_t at = l.find('/', 7);
      if (at != std::string::npos) o.push_back(uri::decode(l.substr(at)));
    }
    return o;
  }
  void tell(const Json &m) {
    if (near_ && m["t"].is("file.offer")) near_->offered(m);
    if (!near_ || !near_->hold(m)) put(m);
  }
  void put(const Json &m) { // at once: Wi-Fi isn't waited for
    if (several_) {
      if (mesh_) mesh_->hub().send(mesh_->hub().selectedId(), m);
      return;
    }
    if (guest()) for (const Json &x : out_(m)) server_->sendToClient(x);
    else if (link_ && link_->authed()) link_->send(m);
  }
  // Linux's helper on Wayland, ours or the Full KVM service's, can't ask the compositor for the monitors: without these the pointer stays on
  // one of 1920 × 1080 (#183). On X11 it asks X and lets them go.
  void tellScreens() {
    if (kWin || kMac || !helper_) return;
    std::string l;
    for (const Json &d : sys_["displays"].list()) {
      const Json &b = d["bounds"];
      if (!l.empty()) l += ";";
      for (const char *k : {"x", "y", "width", "height"}) l += std::to_string(b[k].i()) + ",";
      l += d["primary"].yes() ? "1" : "0";
    }
    if (l.empty()) return;
    if (l != toldScreens_) log("Monitors (x,y,w,h,primary): " + l); // where the pointer may go is only what this says
    toldScreens_ = l;
    helper_->send("screens", Json{{"list", l}});
  }
  Json monitors() const {
    Json l = Json::List{};
    for (const Json &d : sys_["displays"].list()) {
      const Json &b = d["bounds"];
      l.push(Json{{"id", js::str(d["id"])}, {"x", b["x"]}, {"y", b["y"]}, {"w", b["width"]}, {"h", b["height"]}, {"scale", d["scaleFactor"]}, {"primary", d["primary"].yes()}, {"name", d["label"]}});
    }
    return normalizeDisplays(l);
  }
  void linkUp(const Peer &c) {
    KvmInput::State &s = known_;
    s.devices.clear();
    KvmInput::Device d;
    d.phone = c.os == "android", d.connected = true;
    s.devices[c.deviceId] = d;
    kvm_->know(s);
    line_ = kvm_->line(c.deviceId), line_->heard = double(loop_.now());
    MeshKvm::Peer p;
    p.id = c.deviceId, p.name = c.name, p.os = c.os, p.ble = c.ble, p.mesh = false, p.dialled = c.host;
    if (laneOf_ == c.deviceId) p.lane = std::move(lane_);
    lane_ = nullptr, padLane_ = p.lane ? p.lane->id() : 0, pulses_[c.deviceId] = p.lane ? p.lane->pulse() : nullptr;
    kvm_->up(std::move(p));
  }

  // ---- the phone or tablet that's connected (phone.js, phone-bridge.js) ----

  struct OnePhone {
    std::string id; // several: "" until the first one comes
    std::unique_ptr<AppAndroid> android;
  };
  bool isPhone() const { const auto c = phoneNow(); return c && phoneOs(c->os); }
  // The phone the pages show: the one that's selected, else the one that connected last.
  std::string active() const {
    if (!several_) { const auto c = now(); return c ? c->deviceId : ""; }
    if (const auto c = now(); !kMac && c && phoneOs(c->os)) return c->deviceId; // the Mac's: the last one picked, selected or connected
    std::string best;
    int at = 0;
    for (const auto &[id, n] : came_) if (n > at && who(id)) best = id, at = n;
    return best;
  }
  AppAndroid *droidOf(const std::string &id) const {
    for (const auto &x : phones_) if (!several_ || (!id.empty() && x->id == id)) return x->android.get();
    return nullptr;
  }
  AppAndroid &droid() const {
    AppAndroid *const a = droidOf(active());
    return a ? *a : *phones_.front()->android;
  }
  AppAndroid *hubDroid() const { // for a call's sound: the phone with the call, while it's the active one
    AppAndroid *const a = droidOf(hubPhone_);
    return a && (!several_ || hubPhone_ == active()) && !a->ready().empty() ? a : nullptr;
  }
  bool phoneAsked(const HttpServer::AskedPtr &a) const {
    for (const auto &x : phones_) if (x->android->asked(a)) return x->android->request(a);
    return !phones_.empty() && phones_.front()->android->request(a);
  }
  OnePhone &addPhone() {
    phones_.push_back(std::make_unique<OnePhone>());
    OnePhone *const me = phones_.back().get();
    AppPart p = part();
    if (several_) p.peer = [this, me] { return me->id.empty() ? std::nullopt : who(me->id); }, p.tell = [this, me](const Json &m) { to(me->id, m); };
    p.keep = [this, me, keep = p.keep](const char *section, const Json &v) {
      keep(section, v);
      for (const auto &x : phones_) if (x.get() != me) x->android->settings();
    };
    AppAndroid::Hooks h;
    h.self = device_["id"].s();
    h.tdscreen = screenProgram_;
    h.popup = [this](const char *kind, const Json &text) { if (hud_) hud_->show(kind, text); };
    h.copied = [this, me](const std::string &text) {
      const Json m{{"t", "clip"}, {"text", text}};
      if (clip_) clip_->message(m);
      if (clipAll_) clipAll_->message(me->id, m);
    };
    h.picture = [this](const std::string &png) {
      board_->decode(std::make_shared<const std::string>(png), [this](Board::Look l) { if (l && board_) board_->putPicture(std::move(l), [](bool) {}); });
    };
    h.files = [this, me](const std::vector<std::string> &l) { box_->sending(me->id).send(l); };
    h.plugins = [this, me](const char *what, int win, const Json &m) {
      if (!plug_) return;
      const auto c = now();
      const std::string id = several_ ? me->id : c ? c->deviceId : "", x = what;
      if (x == "windows") tellPlugins("phoneWindows", Json::List{id});
      else if (x == "loaded") tellPlugins("pageLoaded", Json::List{win});
      else if (x == "said") tellPlugins("pageSaid", Json::List{win, m});
      else if (plug_->watched("phoneWindowSize") && me->android) {
        const Json l = me->android->windows();
        for (const Json &w : l.list()) if (w["id"].i() == win) tellPlugins("phoneWindowSize", Json::List{id, w});
      }
    };
    h.connect = [this](const std::string &id) { if (const Json d = seen(id)) expect(id), discovery_->invite(d["address"].s()); };
    h.wifi = [this, me](std::function<void()> then) { near_ && now() && now()->ble && (!several_ || now()->deviceId == me->id) ? near_->wifi("phone", std::move(then)) : then(); };
    h.focus = [this] { held(); };
    h.drivable = [this] { if (several_ && mesh_ && kvm_) known(); };
    h.input = [this](std::function<void()> fn) { if (kvm_) kvm_->post(std::move(fn)); };
    h.vcam = [this] { return cam_ && cam_->ready(); };
    h.text = [this](const std::string &t) { return words_(t, Json()); };
    h.manages = [this](const Json &l) { change("phone", Json{{"manageApps", l}}); };
    h.disk = [this]() -> Disk & { return linkDisk(); };
#ifdef _WIN32
    h.launcher = launcher(), h.menu = startMenu();
#elif defined(__APPLE__)
    h.dock = [this, me](const std::string &key, const std::string &title) { if (me->android) keepInDock(phoneApp(*me->android, key, title)); };
#endif
    h.tray = [this](AppPhone::Tray::Window w) { return hub_ ? hub_->tray(std::move(w)) : std::weak_ptr<AppPhone::Tray>(); };
    h.wired = [this](const std::string &id) { return cable_ ? cable_->serialOf(id) : ""; };
    if (several_) {
      h.cable = [this](const std::string &id) { return cable_ ? cable_->cableFor(id) : Json(); };
      h.usbScreen = [this](const std::string &udid) { if (cable_) cable_->usbScreen(udid); };
      h.relay = [this](const Json &m, PhoneViews::ShowHooks sh, ShowTo t) { return cable_->relay(m, std::move(sh), std::move(t)); };
    }
    h.gate = [this, me] {
      const std::string id = several_ ? me->id : now() ? now()->deviceId : "";
      return !guard_ || guard_->gate(id);
    };
    h.version = version_;
    if (!adb_) adb_ = std::make_shared<AppAndroid::Shared>(loop_, app_, [this](const std::string &x) { log(x); });
    me->android = std::make_unique<AppAndroid>(std::move(p), std::move(h), adb_);
    return *me;
  }
  static bool in(const Json &tiles, const Json &id) {
    return std::any_of(tiles.list().begin(), tiles.list().end(), [&](const Json &x) { return x["id"].is(id.s()); });
  }
  // On the cable, it connected through it before: no Wi-Fi needed to show it.
  void onCables(Json &tiles, const Json &ours) const {
    for (const std::string &id : cable_ ? cable_->known() : std::vector<std::string>{})
      for (const Json &p : ours.list()) if (p["id"].is(id) && phone(p) && !in(tiles, id)) tiles.push(Json{{"id", id}, {"name", p["name"]}, {"os", p["os"]}, {"connected", false}, {"usb", true}});
  }
  // Several: every phone there is, and the ones that are near.
  bool cableHere(const Peer &p) const { return p.os == "android" && cable_ && !cable_->cableSerial(p.deviceId).empty(); } // whichever way its session goes
  Json phonesView() const {
    const auto c = isPhone() ? phoneNow() : std::nullopt;
    Json tiles = Json::List{}, all = Json::List{};
    for (const auto &x : phones_) if (const auto p = x->id.empty() ? std::nullopt : who(x->id)) {
      tiles.push(Json{{"id", x->id}, {"name", p->name}, {"os", p->os}, {"connected", true}, {"usb", throughCable(x->id)}});
      all.push(x->android->brief(Json{{"id", x->id}, {"name", p->name}, {"usb", throughCable(x->id)}, {"rttMs", p->rtt >= 0 ? Json(p->rtt) : Json()}}));
    }
    onCables(tiles, guests());
    const Json ours = guests(), found = discovery_ ? discovery_->list() : std::vector<Json>{};
    for (const Json &d : found.list()) {
      const auto g = std::find_if(ours.list().begin(), ours.list().end(), [&](const Json &x) { return x["id"].is(d["id"].s()); });
      if (!phone(d) || g == ours.list().end() || who(d["id"].s()) || in(tiles, d["id"])) continue;
      tiles.push(Json{{"id", d["id"]}, {"name", d["name"].s().empty() ? (*g)["name"] : d["name"]}, {"os", d["os"]}, {"address", d["address"]}, {"free", d["free"]}, {"connected", false}, {"tv", d["tv"].yes()}});
    }
    const Json v = ctlView(true);
    return droid().view(Json{{"nearby", tiles}, {"connected", c ? Json{{"id", c->deviceId}, {"name", c->name}, {"os", c->os}, {"rttMs", c->rtt >= 0 ? Json(c->rtt) : Json()}, {"usb", throughCable(c->deviceId)}, {"cable", cableHere(*c)}} : Json()},
      {"connecting", connecting_}, {"message", phoneSays_}, {"activeId", c ? Json(c->deviceId) : Json()}, {"phones", all}, {"settings", settings_["phone"]}, {"ctl", v}, {"qs", v["qs"]}, {"top", v["top"] ? v["top"] : Json(Json::List{})}});
  }
  Json phoneView() const {
    if (several_) return phonesView();
    const auto c = isPhone() ? phoneNow() : std::nullopt;
    const Json me = c ? Json{{"id", c->deviceId}, {"name", c->name}, {"os", c->os}, {"rttMs", c->rtt >= 0 ? Json(c->rtt) : Json()}, {"usb", throughCable(c->deviceId)}, {"cable", cableHere(*c)}} : Json();
    Json tiles = Json::List{}, back;
    if (me) tiles.push(Json{{"id", me["id"]}, {"name", me["name"]}, {"os", me["os"]}, {"connected", true}, {"usb", me["usb"]}});
    const Json ours = guests();
    onCables(tiles, ours);
    for (const Json &p : ours.list()) {
      if (!phone(p)) continue;
      if (!c && pairing_ && !pairing_->returnPhone().empty() && p["id"].is(pairing_->returnPhone())) back = Json{{"id", p["id"]}, {"name", p["name"]}};
      const Json d = in(tiles, p["id"]) || !discovery_ ? Json() : discovery_->get(p["id"].s());
      if (d) tiles.push(Json{{"id", d["id"]}, {"name", d["name"].s().empty() ? p["name"] : d["name"]}, {"os", d["os"]}, {"address", d["address"]}, {"free", d["free"]}, {"connected", false}, {"tv", d["tv"].yes()}});
    }
    const Json v = ctlView(true);
    return droid().view(Json{{"nearby", tiles}, {"returning", back}, {"connected", me}, {"connecting", Json()}, {"message", ""}, {"held", !c && server_ && server_->phoneHolds()}, {"settings", settings_["phone"]},
      {"ctl", v}, {"qs", v["qs"]}, {"top", v["top"] ? v["top"] : Json(Json::List{})}});
  }

  // Sound both ways, and this computer's with its screen. One program captures and plays it, there while it's needed.
  void sounds() {
    SoundLocal::Hooks l;
#ifndef __linux__
    l.request = [this](const char *cmd, Json a, int ms, std::function<void(bool, const Json &)> done) {
      helper_->request(cmd, std::move(a), [done](const std::string &e, const Json &m) { if (done) done(e.empty(), m); }, ms);
    };
    l.send = [this](const char *cmd, Json a) { helper_->send(cmd, std::move(a)); };
#else
    const Loopback::Hooks lh = Loopback::system(loop_, ours, [this](const std::string &x) { log(x); });
    loopback_ = std::make_unique<Loopback>(lh);
    l.pactl = lh.pactl;
#endif
    l.later = [this](std::function<void()> f) { loop_.post(std::move(f)); };
    local_ = std::make_unique<SoundLocal>(l);

#ifdef __linux__
    playsToo_ = [this](std::function<void(std::string, std::string)> fn) {
      loopback_->acquire([fn](bool ok, const std::string &x) { ok ? fn(x, "") : fn("", x); });
    };
    playsNoMore_ = [this] { loopback_->release(); };
#else
    playsToo_ = [](std::function<void(std::string, std::string)> fn) { fn("own", ""); }; // all but what we play ourselves
#endif
    audio_ = settings_["audio"];
    OwnSound::Hooks own;
    own.cfg = [this] { return settings_["audio"]; };
    own.save = [this](const Json &p) {
      for (const auto &[k, v] : p.map()) settings_.ref("audio").set(k, v);
      audio_ = settings_["audio"], save();
    };
    own.change = [this] { push(); };
    const Sound::Hooks s = soundHooks("");
    own.acquire = [acquire = s.acquire](std::function<void(bool, const std::string &)> fn) { acquire(std::move(fn)); };
    own.release = s.release;
    own.play = [this](const Json &outs, const std::string &label) {
      if (!outs) return void(loop_.post([this] { if (!ownSound_ || !ownSound_->view()["playing"].yes()) ownProgram_.reset(); }));
      ownSay(Json{{"t", "own"}, {"outs", outs}, {"label", label}});
    };
    ownSound_ = std::make_unique<OwnSound>(std::move(own), kWin ? "Needs Windows 10 build 20348 or later: TwinDesk would hear its own copies and echo"
      : kMac ? "The Mac’s sound capture isn’t running (Screen Recording for TwinDesk?), so nothing plays on more speakers"
      : "PulseAudio or PipeWire couldn’t give TwinDesk this computer’s sound without its own, so nothing plays on more speakers");
    loop_.post([this] {
      if (!ownSound_) return;
      ownSound_->apply();
      phoneSound();
      if (const Json l = kWin && several_ ? store_.read("speakers.json", Json()) : Json(); l.kind() == Json::Array && !l.list().empty() && l.list().size() <= 32) ownSpeakers(l); // known with no window open
    });
    AppMic::Hooks mic;
    mic.pactl = l.pactl;
    mic.ice = [this](const std::string &id) {
      if (!several_) return !guest() && link_ ? link_->oneIce() : Json();
      const LinkPtr k = mesh_->hub().links().get(id);
      return k ? k->oneIce() : Json();
    };
    if (several_) {
      mic.selected = [this] { return mesh_ ? mesh_->hub().selectedId() : ""; };
      mic.crossing = [this]() -> std::optional<std::pair<bool, std::string>> {
        if (!kvm_) return {};
        const KvmInput::Seen &s = kvm_->seen();
        return std::make_pair(s.mode == MeshKvm::Home, s.partner);
      };
    }
    mic_ = std::make_unique<AppMic>(part(), std::move(mic));
    if (!several_) return void(sound_ = std::make_unique<Sound>(soundHooks("")));
    SoundMesh::Hooks o;
    o.edge = [this](const std::string &id) { return soundHooks(id); };
    o.cfg = [this]() -> Json & { return audio_; };
    o.self = [this] { return SoundMesh::Device{device_["id"].s(), device_["name"].s(), kOs, true}; };
    o.devices = [this] {
      std::vector<SoundMesh::Device> l;
      const Json p = mesh_ ? mesh_->hub().peers() : Json();
      for (const Json &x : p.list()) l.push_back({x["id"].s(), x["name"].s(), x["os"].s(), x["connected"].yes()});
      return l;
    };
    o.selected = [this] { return mesh_ ? mesh_->hub().selectedId() : ""; };
    soundAll_ = std::make_unique<SoundMesh>(o);
  }
  // The program for this computer's own speakers: what plays on more of them, and which there are.
  void ownSay(const Json &m) {
    if (!ownProgram_) ownProgram_ = std::make_unique<Child>(loop_, std::vector<std::string>{soundProgram_}, [this](const Json &x) {
      if (x["t"].is("own")) return ownSound_ ? ownSound_->failed() : void();
      if (!x["t"].is("speakers")) return;
      for (const auto &fn : std::exchange(speakersAsked_, {})) fn(x["outs"]);
      if (ownSound_) ownSound_->system(x["outs"]);
      ownSpeakers(x["outs"]);
      loop_.post([this] { if (ownSound_ && !ownSound_->view()["playing"].yes() && speakersAsked_.empty()) ownProgram_.reset(); }); // it isn't kept for this
    }, [this] {
      ownProgram_.reset();
      for (const auto &fn : std::exchange(speakersAsked_, {})) fn(Json(Json::List{}));
      if (ownSound_) ownSound_->failed();
    });
    ownProgram_->say(m);
  }
  void speakers(std::function<void(const Json &)> fn = nullptr) {
    if (fn) speakersAsked_.push_back(std::move(fn));
    ownSay(Json{{"t", "speakers"}});
  }
  // Every device's mixer shows them, before any sound plays.
  void ownSpeakers(const Json &l) {
    sounds([&](auto &x) { x.setSpeakers(l); });
    if (kWin && several_ && store_.read("speakers.json", Json()).text() != l.text()) store_.write("speakers.json", l);
  }
  Sound *soundOf(const std::string &id) { return sound_ ? sound_.get() : soundAll_ ? soundAll_->of(id) : nullptr; }
  Sound::Hooks soundHooks(const std::string &id) {
    Sound::Hooks o;
#ifndef __linux__
    o.acquire = [this](Sound::Captured done) { local_->acquire(std::move(done)); };
    o.release = [this] { local_->release(); };
    o.setMute = [this](bool on) { local_->setMute(on); };
#else
    o.acquire = [this](Sound::Captured done) { loopback_->acquire(std::move(done)); };
    o.release = [this] { loopback_->release(); };
    o.setMute = [this](bool on) { loopback_->setMute(on); };
#endif
    o.connected = [this, id] { return bool(who(id)); };
    o.send = [this, id](const Json &m) { to(id, m); };
    o.current = [this, id] {
      const auto c = who(id);
      return c ? Json{{"deviceId", c->deviceId}, {"name", c->name}} : Json();
    };
    o.at = [this, id] { // as its screens have it: not over Bluetooth, the USB cable or one port
      const auto c = who(id);
      return c && c->tds && !c->ble && c->address.rfind("127.", 0) && c->address != "::1" ? c->address : "";
    };
    o.cfg = [this]() -> Json & { return audio_; };
    o.save = [this] { change("audio", Json(audio_)); };
    o.change = [this] { push(); };
    o.open = [this, id] {
      auto &x = tdsound_[id];
      x = std::make_unique<Child>(loop_, std::vector<std::string>{soundProgram_}, [this, id](const Json &m) { if (Sound *s = soundOf(id)) s->fromWin(m); }, [this, id] {
        tdsound_[id].reset();
        if (Sound *s = soundOf(id)) s->gone();
      });
      x->say(Json{{"t", "open"}, {"id", ""}});
    };
    o.close = [this, id] { tdsound_[id].reset(); };
    o.toWin = [this, id](const Json &m) {
      if (!tdsound_[id]) return;
      Json x = m;
      x.set("id", ""), tdsound_[id]->say(x);
    };
    o.soon = [this, id] {
      int &t = idle_[id];
      loop_.cancel(t), t = loop_.after(30000, [this, id] {
        idle_[id] = 0;
        if (Sound *s = soundOf(id)) s->idle();
      });
    };
    o.log = [this](const std::string &x) { log(x); };
    return o;
  }
#ifdef __linux__
  // The window's program, this one and all they started: what those play isn't the computer's sound.
  static std::set<int> ours() {
    std::set<int> l;
    std::vector<int> more{int(getppid()) > 1 ? int(getppid()) : int(getpid())};
    while (!more.empty()) {
      const int p = more.back();
      more.pop_back();
      if (!l.insert(p).second) continue;
      std::error_code e;
      for (fs::directory_iterator x("/proc/" + std::to_string(p) + "/task", e), end; !e && x != end; x.increment(e)) {
        std::ifstream f(x->path() / "children");
        for (int c; f >> c;) more.push_back(c);
      }
    }
    return l;
  }
#endif
  // Memory nobody uses any more goes back to the system, a moment later and only with no window. (Windows does so by itself.)
  void giveBack() {
#ifndef _WIN32
    if (trim_ < 0) return;
    loop_.cancel(trim_), trim_ = loop_.after(5000, [this] {
      trim_ = 0;
      if (win_) return;
#ifdef __APPLE__
      malloc_zone_pressure_relief(nullptr, 0);
#else
      malloc_trim(0);
#endif
    });
#endif
  }
  void listening(const std::string &fp) {
    hostError_.clear();
    giveBack(); // what starting took
    log("Ready, port " + std::to_string(port()));
    Discovery::Options o;
    o.id = device_["id"].s(), o.name = device_["name"].s(), o.fp = fp, o.port = port();
    o.ports.tcp = port(), o.ports.udp = udp_;
    o.win = kWin, o.mac = kMac, o.reclaim = !several_, o.log = [this](const std::string &x) { log(x); };
#ifdef _WIN32
    // On a phone's hotspot that's the phone, which may not get broadcasts its own hotspot passes on.
    o.gateways = [l = std::vector<std::string>(), at = int64_t(-1)]() mutable {
      if (const int64_t t = int64_t(GetTickCount64()); at < 0 || t - at > 30000) at = t, l = lantype::gateways();
      return l;
    };
#endif
    discovery_ = std::make_unique<Discovery>(loop_, o);
    discovery_->onChange = [this] {
      if (wake_) wake_->nearby();
      tellPlugins("near"), push();
    };
    if (near_) near_->found(*discovery_);
    discovery_->onInvite = [this](const Json &d) {
#ifdef __APPLE__
      const Json hosts = several_ ? Json(Json::List{}) : link_->hosts();
      for (const Json &h : hosts.list()) if (h["id"].text() == d["id"].text()) return hostAsks();
#endif
      if (several_ || kMac || !link_->pairing() || !d["id"].is(link_->pairing()["macId"].s())) return push(), open("connection"); // a computer wants to connect: Pair is there
      discovery_->clearInvite(d["id"].s()); // our host asks us back
      const bool busy = server_->current || server_->phoneHolds();
      if (busy) server_->release();
      loop_.after(busy ? 800 : 0, [this] { link_->connect(true); });
    };
    discovery_->start();
    push();
  }
  void stop() {
#ifdef __APPLE__
    dropsAlive_.reset();
#endif
    stopping_ = true; // the loop goes on for what follows: nothing for the page, nothing from it
    loop_.cancel(std::exchange(pushing_, 0));
    letGo();
    if (plug_) { // their scripts undo what they did, with all of the app still here
      const int late = loop_.after(2500, [this] { loop_.stop(); });
      plug_->quit([this] { loop_.stop(); });
      loop_.run(), loop_.cancel(late);
      plug_.reset();
    }
    appSystem_.reset();
    hand_.reset(), web_.reset(), drive_.reset(), photo_.reset();
    if (cam_) cam_->stop();
    if (remote_) remote_->stop();
    rezume_.reset(); // what it opened in place goes while the others are there
    macApps_.clear(), macDisk_.reset();
    wake_.reset(), plays_.reset(), peerApps_.reset(), managers_.reset(), sysApps_.reset();
    if (pcApps_) pcApps_->shutdown(); // moved windows come back while the helper's there
    eachScreens([](Screens &x) { x.keep(); });
    if (kvm_) { // the pointer comes home first, and the other device hears of it
      const int late = loop_.after(1500, [this] { loop_.stop(); });
      kvm_->shutdown([this] { loop_.stop(); });
      loop_.run(), loop_.cancel(late);
    }
    if (vdd_) { // sharing ends with the app; every virtual monitor too
      const bool on = vdd_->view()["on"].yes();
      if (on) eachScreens([](Screens &x) { x.pcScreen().shutdown(); });
      const int late = loop_.after(3000, [this] { loop_.stop(); });
#ifdef __linux__
      if (on) vdd_->setOn(false, [this](bool, std::optional<PcScreen::Monitor>) { loop_.stop(); }), loop_.run();
#else
      bool over = false;
      vdd_->shutdown([&] { over = true, loop_.stop(); });
      if (!over) loop_.run();
#endif
      loop_.cancel(late);
    }
    remote_.reset(), cam_.reset();
    if (chats_) chats_->stop();
    chats_.reset(), history_.reset(), historySafe_.reset(); // what's still to be written is
    stats_.reset(), api_.reset(), guard_.reset(), debug_.reset(), pairs_.reset();
    ctl_.reset(), ctlAll_.reset(), perf_.reset(), ours_.reset();
    shelf_.reset(), putIn_ = nullptr, updates_.reset(), asking_.reset(), notifs_.reset();
    loop_.cancel(lineTimer_), lines_.clear();
    mount_.reset(); // nothing's left on a drive whose server went
    tools_.reset(), cable_.reset(); // before the windows and the connections it uses
    decks_.clear(), deck_.reset(), deckHere_.reset();
    pcApps_.reset();
    screens_.clear();
    vdd_.reset();
    if (bt_) bt_->stop();
    bt_.reset(), btPlug_.reset();
    layoutWatch_.reset(), loop_.cancel(layoutSoon_);
    if (mic_) mic_->stop();
    if (loopback_) loopback_->shutdown(); // before its users let go: that takes longer than we have
    if (ownSound_) ownSound_->stop();
    ownSound_.reset(), ownProgram_.reset();
    mic_.reset(), sound_.reset(), soundAll_.reset(), tdsound_.clear();
    if (near_) near_->phones = nullptr, near_->apple = nullptr;
    hub_.reset(), iphone_.reset(), callwin_.reset(), near_.reset(), bleLine_ = nullptr;
    if (local_) local_->shutdown(); // through the helper
#ifdef __APPLE__
    spaces_.reset();
#endif
#ifndef _WIN32
    loop_.cancel(trim_), trim_ = -1;
#endif
    if (helper_) helper_->stop();
    fclip_.reset(), fm_.reset(), clip_.reset(), clipAll_.reset(), board_.reset(), loopback_.reset(), local_.reset(), discovery_.reset();
    lane_ = nullptr;
    for (const auto &x : phones_) x->android->letGo();
    hands_.reset(), handBack_ = nullptr;
    flick_.reset(), moving_.reset(), paper_.reset();
    kvm_.reset(), fullKvm_.reset(), phones_.clear(), adb_.reset(), hud_.reset();
    mesh_.reset();
    if (link_) link_->destroy();
    dialled_ = nullptr;
    if (server_) server_->current = nullptr;
    link_.reset(), pairing_.reset(), relay_.reset(), server_.reset(), box_.reset(), input_.reset(), helper_.reset(), quiet_.reset();
  }

  PcScreen::Config screenConfig() const {
    const Json &p = settings_["pcScreen"];
    PcScreen::Config c;
    c.monitor = p["monitor"].s(), c.extendSize = js::str(p["extendSize"]), c.mbps = p["mbps"].num(30), c.fps = p["fps"].i(), c.maxHeight = p["maxHeight"].is("extend") ? -1 : p["maxHeight"].i();
    c.sound = p["sound"].yes(), c.remote = p["remote"].yes(), c.input = p["input"].yes(), c.codec = p["codec"].s();
    c.webrtc = p["webrtc"].yes(), c.capture = p["capture"].s();
    c.colors = p["colors"].s(), c.soundKbps = p["soundKbps"].i();
    c.steady = settings_["monitor"]["pacing"].is("steady");
#ifdef __APPLE__
    const Json &pick = macSettings_.file()["sharing"]["displayId"];
    c.monitor = pick ? js::str(pick) : "";
    if (macVirtual_ && !macVirtual_->id().empty() && (!pick || macVirtual_->held("apps-open"))) c.monitor = macVirtual_->id(); // there without Extend: what's on it is shown
    c.extendSize = macVirtual_ && !(now() && phoneOs(now()->os)) ? macVirtual_->size() : "mac";
#endif
    return c;
  }

  // ---- what the pages show (main.js buildState) ----

  Json addresses() const { // the one the other device can reach comes first
    const auto c = phoneNow();
    std::string peer = c ? c->address : "";
    if (peer.rfind("::ffff:", 0) == 0) peer.erase(0, 7);
#ifdef _WIN32
    const auto a = Ifaces::rankWindows(Ifaces::list(), peer);
#else
    std::ifstream f("/proc/net/route");
    const auto a = Ifaces::rank(Ifaces::list(), peer, settings_["net"]["iface"].s(), Ifaces::defaultOne(std::string(std::istreambuf_iterator<char>(f), {}))); // #350
#endif
    Json l = Json::List{};
    for (const std::string &x : a) l.push(x);
    return l;
  }
  std::function<bool()> multitouch() { return kWin || kMac ? std::function<bool()>() : [this] { return settings_["pcScreen"]["multitouch"].yes(); }; }
  static Json over(const Json &a, const Json &b) { // {...a, ...b}
    if (a.kind() != Json::Object || b.kind() != Json::Object) return b;
    Json o = a;
    for (const auto &[k, v] : b.map()) o.set(k, v);
    return o;
  }
  static std::string osAccent(const Json &sys) {
    const std::string &a = sys["accent"].s();
    return a.size() >= 6 && a.find_first_not_of("0123456789abcdefABCDEF") == std::string::npos ? lower("#" + a.substr(0, 6)) : "";
  }
  Json look() const { // look.js view()
    const Json &ui = settings_["ui"];
    const std::string os = osAccent(sys_), a = ui["accent"].s(), &style = ui["style"].s();
    Json o = base_["look"].kind() == Json::Object ? base_["look"] : Json{};
    Json skin, skins = Json::List{};
    for (const Json &x : skins_.list()) {
      if (x["id"].is(style)) skin = x;
      Json one{std::initializer_list<std::pair<std::string, Json>>{}};
      for (const char *k : {"id", "name", "light", "dark", "colors", "base"}) if (x.has(k)) one.set(k, x[k]);
      skins.push(one);
    }
    o.set("style", style == "simple" || skin ? style : "glass"), o.set("skin", skin), o.set("skins", skins);
    for (const char *k : {"theme", "accent", "themeAccent", "backdrop", "brand", "tray", "logo"}) o.set(k, ui[k].s());
    o.set("os", os.empty() ? kBlue : os), o.set("color", !a.empty() ? a : !os.empty() ? os : kBlue);
    Json l = Json::List{};
    for (const char *c : {kBlue, "#5e5ce6", "#bf5af2", "#d6409f", "#ff375f", "#ff453a", "#ff7a59", "#ff9f0a", "#30d158", "#00c7be", "#32ade6", "#ac8e68", "#8e8e93"}) l.push(c);
    o.set("accents", l);
    return o;
  }
  bool dark() const { return settings_["ui"]["theme"].is("dark") || (!settings_["ui"]["theme"].is("light") && sys_["dark"].yes()); }

  // The other device of one at a time: connected, else the one we're paired with, else who was here last.
  Json thePeer(const Json &paired, const Json &guests) const {
    Json peer;
    if (const auto c = now()) return Json{{"os", c->os}, {"name", c->name}, {"id", c->deviceId}, {"role", c->host ? "guest" : "host"}};
    if (paired) return Json{{"os", paired["os"]}, {"name", paired["macName"]}, {"id", paired["macId"]}, {"role", "host"}};
    for (const Json &g : guests.list()) if (!peer || g["lastSeen"].num() > peer["at"].num()) peer = Json{{"os", g["os"]}, {"name", g["name"]}, {"id", g["id"]}, {"role", "guest"}, {"at", g["lastSeen"].num()}};
    if (peer) peer.erase("at");
    return peer;
  }
  Json enginesView(const Json &o) const { // General › Advanced › Engines in use, while connected
    const auto c = several_ ? who(mesh_ ? mesh_->hub().selectedId() : "") : now();
    if (!c || !box_) return Json();
    engines::Session s{c->ble, c->address, std::nullopt, Lane::off()};
    if (const auto l = pulses_.find(c->deviceId); !c->ble && l != pulses_.end() && l->second) s.lane = l->second->load();
    const Json f = box_->engines();
    return engines::view(s, o["net"], o["net"]["lan"].s(), f["files"], f["engine"].s(), pictureBy(screensNow()));
  }
  Json state() const {
    Json o = base_;
    for (const auto &[k, v] : settings_.map()) o.set(k, base_.has(k) ? over(v, base_[k]) : v); // {...settings.x, ...x.view()}
    const auto c = now();
    const Json went = link_ ? link_->snapshot() : Json(); // us as a guest
    const Json req = pairing_ ? pairing_->pendingView() : Json(), guests = this->guests();
    o.set("device", device_);
    o.set("modules", modules::view(settings_["modules"], offAtStart_));
    o.set("btAudio", bt_ ? bt_->view() : Json());
    if (ownSound_) o.ref("audio").set("own", ownSound_->view());
    o.ref("audio").set("mic", mic_ ? mic_->view() : Json());
    if (kWin) o.set("encoder", encoder());
    o.set("link", c && c->host ? Json{{"state", "connected"}, {"rtt", c->rtt >= 0 ? Json(c->rtt) : Json()}, {"message", ""}, {"busy", ""}, {"macName", c->name}, {"address", c->address}, {"transport", c->ble ? "ble" : "ip"}} : went["link"]);
    o.set("pairing", req ? Json{{"phase", "request"}, {"role", "host"}, {"macName", req["name"]}, {"os", req["os"]}, {"code", req["code"].s()}, {"allowed", req["allowed"]}, {"wired", req["wired"]}, {"qr", req["qr"]}, {"address", ""}} : Json());
    if (!req) o.set("pairing", went["pairing"]);
    o.set("inviting", invited_ && !req && loop_.now() < invitedUntil_ && !(c && invited_["id"].is(c->deviceId)) ? Json{{"id", invited_["id"]}, {"name", invited_["name"]}} : Json());
    o.set("paired", went["paired"]), o.set("guests", guests);
    o.set("session", c ? Json{{"role", c->host ? "host" : "guest"}, {"id", c->deviceId}, {"name", c->name}, {"os", c->os}} : Json());
    o.set("host", Json{{"on", hostError_.empty() && port() > 0}, {"error", hostError_}});
    o.erase("pairSync"), o.erase("pairAsk"), o.set("localApi", api_ ? api_->view() : Json());
    if (several_ && mesh_) severalState(o);
#ifdef __APPLE__
    o.set("guest", several_ && mesh_ ? mesh_->hub().links().view() : went["guest"]), o.set("connect", connect_);
#endif
    if (!kWin && !kMac) { // there the page has it as peerSession, and `session` is the desktop's
      const Json at = o["session"];
      o.set("peerSession", at), o.set("session", over(at, desktop()));
    }
    const Json peer = thePeer(o["paired"], guests);
    o.set("peer", peer);
    Json found = Json::List{};
    if (discovery_) for (const Json &d : discovery_->list()) found.push(d);
    std::stable_sort(found.items().begin(), found.items().end(), [](const Json &a, const Json &b) { return a["invited"].yes() != b["invited"].yes() ? a["invited"].yes() : lower(a["name"].s()) < lower(b["name"].s()); });
    o.set("found", found);
    o.set("discovery", discovery_ ? discovery_->status() : Json{{"on", false}, {"error", ""}});
    o.set("addresses", addresses());
    o.set("look", look()), o.set("ui", settings_["ui"]), o.set("version", version_), o.set("about", about());
    o.set("ports", Json{{"tcp", port()}, {"udp", udp_}, {"one", one_}});
    const_cast<App *>(this)->clips([&](auto &c) { o.set("clipboard", over(o["clipboard"], c.view())); });
    const_cast<App *>(this)->sounds([&](auto &x) { o.set("audio", over(o["audio"], x.view())); });
    if (box_) o.set("files", over(o["files"], box_->view()));
    if (kWin && hand_) o.ref("files").set("importTo", hand_->importTo());
    if (fclip_) o.ref("files").set("clip", fclip_->view());
    if (near_) o.set("net", over(o["net"], near_->view()));
#ifdef __APPLE__
    o.set("engines", engines(o));
    if (near_ && !several_) o.set("bleAndroid", near_->tablets().view());
#else
    o.set("engines", enginesView(o));
#endif
    if (relay_) o.ref("net").set("relay", over(settings_["net"]["relay"], relay_->view()));
    else o.ref("net").erase("relay"); // several devices have none, as today
    if (iphone_) o.set("ancs", iphone_->view()), o.set("phoneMedia", iphone_->plays(plays_ ? plays_->view() : Json()));
    if (hub_) o.set("hub", hub_->view());
    if (wake_) o.set("wake", wake_->view());
    if (mount_) o.set("mount", over(mount_->view(), Json{{"on", settings_["mount"]["on"]}}));
    if (history_) o.set("history", history_->view()), o.set("chats", chats_->view());
    if (notifs_) o.set("notifs", over(settings_["notifs"], notifs_->view()));
    o.set("deck", deckHere_ ? deckHere_->decks.view() : Json());
    if (updates_) o.set("updates", updates_->view());
    if (const Screens *screens = screensNow()) {
      const Json v = screens->view();
      const Screens *to = set_ ? const_cast<App *>(this)->streamOf(set_->active(), 0) : screens;
      const Json mine = to && to != screens ? to->view() : v; // Share screen's own: the device it acts on
      Json p = over(over(settings_["pcScreen"], base_["pcScreen"]), mine["share"]);
      if (set_) p = over(p, set_->view());
      p.set("own", true), p.set("ways", true); // ways: TdStream or WebRTC, which the pages let choose
      if (mine["out"]) p.set("stats", mine["out"]);
#ifndef __APPLE__
      p.set("vdd", vdd_->view());
#endif
#ifdef _WIN32
      if (several_) {
        Json l = Json::List{};
        for (Json v : settings_["pcScreen"]["virtuals"].list()) v.set("displayId", virtualDisplay(v["slot"])), l.push(v);
        p.set("virtuals", l), p.set("vddInstalled", vdd_->view()["installed"].yes());
      }
#endif
      o.set("pcScreen", p);
      Json w = over(base_["stream"], v["watch"]);
      w.set("watching", const_cast<Screens *>(screens)->screen().watching());
      o.set("stream", w);
    }
    o.set("phone", phoneView()), o.set("adbQr", Json()), o.set("peerCtl", ctlView(false));
    for (const auto &x : phones_) if (const Json q = x->android->qr()) o.set("adbQr", q);
    if (kvm_ && kvm_->seen().view.kind() == Json::Object) {
      o.set("kvmState", over(o["kvmState"], kvm_->seen().view)), o.set("input", kvm_->seen().view["mode"]);
      const auto with = several_ ? who(kvm_->seen().partner) : std::nullopt;
      if (several_) o.ref("kvmState").set("partnerName", with ? with->name : ""), o.set("layout", kvm_->seen().layout);
      const std::string name = with ? with->name : now() ? now()->name : "the other device"; // a word of its with the device in it
      o.ref("kvmState").set("message", pastefiles::words(Json{{"key", o["kvmState"]["message"]}, {"vars", Json{{"name", name}, {"Name", name}, {"me", device_["name"]}}}}));
      o.ref("files").set("macDrags", kvm_->seen().peerDrags);
    }
    const std::string bad = helper_ ? helper_->error() : "";
    o.ref("kvmState").set("helper", bad);
    if (appSystem_) appSystem_->state(o);
    if (remote_) remote_->state(o);
    if (web_) o.set("web", web_->view());
    if (cam_) cam_->state(o);
    if (tools_) {
      Json t = settings_["terminal"];
      t.erase("installedKey"), t.erase("installedKeys");
      o.ref("files").set("smb", tools_->smb()), o.set("terminal", over(t, tools_->terminals())), o.set("iosSign", tools_->signing());
      o.set("appTools", true); // the pages may offer what only this engine has: appsysapps.h
      if (several_) o.set("termMesh", tools_->mesh());
    }
    if (guard_) guard_->state(o);
    if (pcApps_) o.set("pcApps", pcApps_->view());
    if (const auto c = now(); peerApps_ && !(c && c->os == "mac")) o.set("apps", peerApps_->view());
    else if (const auto a = macApps_.find(several_ && c ? c->deviceId : ""); a != macApps_.end() && a->second) o.set("apps", a->second->view());
    else if (peerApps_) o.set("apps", Json{{"list", Json::List{}}, {"loading", false}, {"message", ""}, {"open", 0}});
    if (rezume_) o.set("rezume", rezume_->view());
    if (managers_) o.set("mgr", managers_->view());
    if (drive_) o.set("drive", drive_->view()), o.set("folders", drive_->foldersView());
    return o;
  }
  static Json desktop() {
    const auto env = [](const char *n) { const char *v = getenv(n); return std::string(v ? v : ""); };
    const std::string kind = lower(env("XDG_SESSION_TYPE"));
    return Json{{"type", kind == "x11" || kind == "wayland" ? kind : !env("WAYLAND_DISPLAY").empty() ? "wayland" : !env("DISPLAY").empty() ? "x11" : "unknown"}, {"desktop", env("XDG_CURRENT_DESKTOP")}};
  }
  // What several devices add, and what's told otherwise there (mesh/main.js buildState).
  void severalState(Json &o) const {
    const Json v = mesh_->hub().snapshot();
    for (const char *k : {"link", "pairing", "paired", "guests", "session", "host", "peers"}) o.set(k, v[k]);
    Json l = Json::List{};
    for (const std::string &id : mesh_->hub().connectedIds()) l.push(id);
    Json m = mesh_->mesh();
    m.set("selectedId", mesh_->hub().selectedId().empty() ? Json() : Json(mesh_->hub().selectedId())), m.set("connectedIds", l), m.set("pcBle", kWin);
    o.set("mesh", m), o.set("iosScreens", cable_ ? cable_->screens() : Json(Json::List{}));
    o.set("matrix", pairs_ ? pairs_->matrix() : Json()), o.set("debug", debug_ ? debug_->view() : Json());
    for (const char *k : {"pads", "mgr", "termMesh"}) if (!o[k]) o.set(k, Json());
  }
  Json about() const {
    return Json{{"app", Json{{"name", kWin ? "TwinDesk for Windows" : kMac ? "TwinDesk for Mac" : "TwinDesk for Linux"}, {"thanks", ""}, {"version", version_}, {"electron", ""}, {"chrome", ""}, {"node", ""}, {"arch", kArchName}}},
      {"pc", Json{{"host", device_["name"]}, {"os", systemName()}, {"kernel", ""}, {"cpu", ""}, {"cores", int(std::thread::hardware_concurrency())}, {"memory", ""}, {"arch", kArchName}}}};
  }
  void letGo() { // what a viewer held down here
    if (input_) input_->release();
#ifdef __APPLE__
    if (macInput_) macInput_->release();
#endif
  }
#ifdef __APPLE__
  // The Mac's own pages (appmacpage.h): their state, and what they ask.
  Json shown(const Json &s) const {
    Json l = Json::List{};
    if (!screens_.empty()) for (const ScreenDisplay &d : screens_.begin()->second->displays())
      l.push(Json{{"id", d.id}, {"label", d.label}, {"x", d.x}, {"y", d.y}, {"w", d.w}, {"h", d.h}, {"scale", d.scale}, {"hz", d.hz}, {"internal", d.internal}, {"primary", d.primary}});
    Json o = mac::pageState(s, macSettings_.file(), permissions_, l, macVirtual_ ? macVirtual_->id() : "", macVirtual_ ? macVirtual_->error() : "", several_ && macExtras_ ? macExtras_->view() : Json());
    return o.set("universalControl", universal_), o;
  }
  // macOS's own pointer sharing: read as another Mac connects and as the window comes to the front, only while one is there.
  void universalControl() {
    const auto l = ids();
    if (std::none_of(l.begin(), l.end(), [&](const std::string &id) { const auto c = who(id); return c && c->os == "mac"; })) return;
    mac::UniversalControl::Hooks h;
    h.there = [this](const std::string &p, std::function<void(bool)> fn) { linkDisk().run([p, fn]() -> std::function<void()> { std::error_code e; return [fn, is = fs::exists(p, e)] { fn(is); }; }); };
    h.run = [this](const std::vector<std::string> &c, int ms, std::function<void(bool, const std::string &)> fn) { finder_.run(c, ms, [fn](const std::string &why, const std::string &out) { fn(why.empty(), out); }); };
    mac::UniversalControl::read(h, [this, alive = std::weak_ptr<bool>(dropsAlive_)](const Json &on) {
      if (!alive.expired() && on.text() != universal_.text()) universal_ = on, push();
    });
  }
  void retarget(const std::string &display, const Json &choice) { // the devices shown that display
    const Json l = set_ ? set_->view()["targets"] : Json();
    for (const Json &t : l.list()) if (t["mode"].is("mirror") && js::str(t["monitor"]) == display) set_->setTarget(t["id"].s(), choice);
  }
  // With the window open: what's switched on in System Settings shows without a click on the window first, and so does a new address.
  void still() {
    loop_.after(3000, [this] {
      still();
      if (stopping_) return;
      std::string at;
      const Json l = addresses();
      for (const Json &x : l.list()) at += x.s() + ' ';
      if (std::exchange(at_, at) != at) push();
      if (shown_ && !minimized_ && (!permissions_["screen"].is("granted") || !permissions_["accessibility"].yes() || permissions_["inputMonitoring"].is(false))) permissions();
    });
  }
  void permissions() {
    window_->call("access", Json{{"k", "screen"}}, [this](const Json &v) { if (!permissions_["screen"].is("granted")) permissions_.set("screen", v), push(); });
    window_->call("trusted", Json{{"ask", false}}, [this](const Json &v) { permissions_.set("accessibility", v.yes()), push(); });
    helper_->request("permissions", Json{std::initializer_list<std::pair<std::string, Json>>{}}, [this](const std::string &e, const Json &r) {
      if (!e.empty()) return;
      permissions_.set("inputMonitoring", r["inputMonitoring"].yes());
      if (r["screen"].yes()) permissions_.set("screen", "granted"); // the helper sees a fresh grant first
      if (!settings_["setup"]["done"].yes() && permissions_["screen"].is("granted") && permissions_["accessibility"].yes() && r["inputMonitoring"].yes()) settings_.ref("setup").set("done", true), save(); // it shows once
      stalePermissions();
      push();
    });
  }
  void asked(const std::string &name, const Json &args) { // a page's ipcRenderer.send
    if (name == "wakePeer") loop_.after(8000, [this] { several_ ? mesh_->hub().links().poke() : link_->poke(); }); // once it had time to wake
    const auto l = mac::asked(name, plain(args.at(0)), shown(state()), macSettings_.file());
    if (!l) return did(name, args);
    for (const mac::Call &c : *l) {
      if (c.name == "mac:url") window_->send("open", Json{{"url", c.arg}});
      else if (c.name == "mac:access") helper_->request("requestAccess", Json{{"kind", c.arg}}, [this, c](const std::string &e, const Json &r) {
        const auto there = mac::asked("openSettings", c.arg, Json(), Json()); // kept while it's gone through
        if (there && (!e.empty() || !r["granted"].yes())) for (const mac::Call &u : *there) window_->send("open", Json{{"url", u.arg}});
        permissions();
      });
      else if (c.name == "mac:file") {
        Json part = macSettings_.file()[c.arg["part"].s()];
        macSettings_.file().set(c.arg["part"].s(), over(part, c.arg["values"]));
        if (settings_[c.arg["part"].s()].kind() == Json::Object) for (const auto &[k, v] : c.arg["values"].map()) settings_.ref(c.arg["part"].s()).set(k, v);
        save(), push();
        if (c.arg["part"].is("receive")) eachScreens([&](Screens &x) { // pcview.js applySettings
          x.input();
          if (const Json &on = c.arg["values"]["fullScreen"]; on.kind() == Json::Bool) x.full(on.yes());
        });
      } else if (c.name == "mac:virtual") { if (sharing().mode() == "extend") macVirtual_->set(true, [this](auto) { sharing().apply(); }); }
      else if (c.name == "mac:closeView") monitor2().screen().close(), push();
      else if (c.name == "mac:connect") { if (const Json d = discovery_ ? discovery_->get(js::str(c.arg)) : Json()) connectTo(d, ""); }
      else if (c.name == "mac:virtuals") {
        const std::string was = c.args.at(1).kind() == Json::Number ? macExtras_->id(c.args.at(1).i()) : "";
        settings_.set("virtuals", c.arg), macSettings_.file().set("virtuals", c.arg), save();
        if (!was.empty()) retarget(was, Json{{"mode", "none"}}); // not another screen
        macExtras_->apply(), push();
      } else if (c.name == "mac:smb") tools_->files();
      else if (c.name == "mac:phone") { if (came_.count(c.arg.s())) came_[c.arg.s()] = ++coming_, push(); }
      else if (c.name == "mac:phoneApp") phoneAppMenu(c.arg);
      else if (c.name == "mac:bundle") { if (!bundle().empty()) window_->send("reveal", Json{{"path", bundle()}}); }
      else if (c.name == "mac:address") connectAddress(c.arg);
      else if (c.name == "bleFind") { if (near_ && !several_) near_->tablets().scan(20000); }
      else if (c.name == "connectBle") connectBle(c.arg);
      else if (c.name == "mac:forgetHost") {
        if (guard_) guard_->removed(js::str(c.arg));
        several_ ? mesh_->hub().links().forget(js::str(c.arg)) : link_->forget(js::str(c.arg)), push();
      } else if (c.name == "mac:setup") {}
      else did(c.name, c.args);
      if (c.name == "setPcScreen" && c.arg.has("input")) { // who watches goes view-only
        if (!settings_["pcScreen"]["input"].yes()) letGo();
        for (const std::string &id : ids()) sayInput(id);
      }
    }
  }
  // The other computer's and the phones' apps with windows here: a Dock icon each (appmacdock.h).
  void keepInDock(mac::Dock::App a) {
    macDock_->add(a, [this, name = a.name](bool ok) { if (hud_) hud_->show(ok ? "home" : "driven", Json{{"key", ok ? "{app} is in the Dock" : "Couldn’t add {app} to the Dock"}, {"vars", Json{{"app", name}}}}); });
  }
  static mac::Dock::App phoneApp(const AppAndroid &p, const std::string &id, const std::string &title) {
    mac::Dock::App o{"phone:" + id, title.empty() ? id : title, ""};
    const Json all = p.assets()["apps"];
    const std::string pkg = id.substr(0, id.find('@'));
    for (const Json &a : all.list()) {
      if (a["id"].is(id)) o.name = a["name"].s();
      if (a["id"].is(id) || (a["id"].is(pkg) && o.icon.empty())) o.icon = a["icon"].s();
    }
    return o;
  }
  void dockIcons() {
    if (!macDock_) return;
    std::map<std::string, mac::Dock::Icon> pcs, phones;
    const Json l = peerApps_ ? peerApps_->docked() : Json();
    for (const Json &a : l.list()) {
      const std::string key = a["key"].s();
      mac::Dock::Icon &i = pcs[key];
      i.app = {a["id"].s(), a["name"].s(), a["icon"].s()};
      for (const Json &t : a["titles"].list()) i.titles.push_back(t.s());
      i.said = [this, key](const std::string &what, int n) { if (peerApps_) peerApps_->docked(key, what, n); };
    }
    for (const auto &x : phones_) {
      const Json views = x->android->opened();
      for (const Json &v : views.list()) {
        const std::string app = v["app"].s();
        if (!v["kind"].is("app") || app.empty()) continue;
        mac::Dock::Icon &i = phones[x->id + "\n" + app];
        if (i.titles.empty()) i.app = phoneApp(*x->android, app, v["title"].s());
        i.titles.push_back(v["title"].s());
        i.said = [this, id = x->id, app](const std::string &what, int) {
          for (const auto &x : phones_) if (x->id == id) {
            const Json views = x->android->opened();
            for (const Json &v : views.list()) if (v["kind"].is("app") && v["app"].is(app)) {
              if (what != "quit") return void(x->android->call("phoneOpenApp", Json(Json::List{Json{{"id", app}, {"name", v["title"]}}}))); // there already: in front
              x->android->call("phoneCloseView", Json(Json::List{v["id"]}));
            }
          }
        };
      }
    }
    macDock_->show("pc", std::move(pcs)), macDock_->show("phone", std::move(phones));
  }
  // macshare://…, from Finder's menu, a kept Dock icon, Launchpad or Spotlight. It can come before all is up.
  void opened(const std::string &url) {
    const mac::Opened l = mac::link(url);
    if (!hand_ || !peerApps_ || !window_) return links_.size() < 20 ? links_.push_back(url) : void();
    if (l.what == "qr") { if (!l.value.empty()) hand_->qr({l.value}); }
    else if (l.what == "send") {
      if (l.value.empty()) return;
      if (!several_) return sendFiles(Json::List{l.value}, Json());
      sendPick_.push(l.value), loop_.cancel(sendAsk_); // one link for each item: those that come together go together
      sendAsk_ = loop_.after(400, [this] { sendAsk_ = 0, open(), loaded_ ? askSend() : void(); });
    }
    else if (l.what == "share") { if (!l.value.empty() && drive_) drive_->ask(l.value); }
    else if (l.what == "files" && !l.paths.empty()) {
      const auto c = now();
      if (!c) return hud_ ? hud_->show("away", Json{{"key", "Not connected"}}, Json{{"key", "Open TwinDesk on the other computer first"}}) : void();
      Json paths = Json::List{};
      for (const std::string &p : l.paths) paths.push(p);
      sendFiles(paths, Json());
      if (hud_) hud_->show("away", Json{{"key", l.paths.size() == 1 ? "Sending {count} item to {name}" : "Sending {count} items to {name}"}, {"vars", Json{{"count", l.paths.size()}, {"name", c->name}}}});
    } else if (l.what == "app" && l.value.rfind("phone:", 0) == 0) hand_->second(Json::List{"--phone-app=" + l.value.substr(6)});
    else if (l.what == "app") {
      if (!settings_["macApps"]["on"].yes()) did("setMacApps", Json(Json::List{Json{{"on", true}}}));
      linkApp_ = l.value, linkUntil_ = loop_.now() + 120000, pendingLink();
      if (!linkApp_.empty() && hud_) hud_->show("driven", Json{{"key", "Opening it when the other computer connects…"}});
    }
  }
  void askSend() { // the page asks which devices (ui-feed.js)
    if (!sendPick_.list().empty()) page("sendPick", std::exchange(sendPick_, Json(Json::List{})));
  }
  void pendingLink() {
    if (!links_.empty() && hand_ && peerApps_) for (const std::string &u : std::exchange(links_, {})) opened(u);
    if (linkApp_.empty()) return;
    if (loop_.now() > linkUntil_) return linkApp_.clear();
    const auto c = now();
    if (c && !phoneOs(c->os)) peerApps_->launch(std::exchange(linkApp_, ""));
  }
  void phoneAppMenu(const Json &a) { // a right-click on a phone's app
    const std::string id = a["id"].s(), name = js::cut(a["name"].s().empty() ? id : a["name"].s(), 100);
    if (!PhoneManage::key(id)) return;
    const auto t = [this](const char *s) { return appSystem_ ? appSystem_->words()(s, Json()) : std::string(s); };
    window_->call("menu", Json{{"win", 0}, {"items", Json::List{Json{{"id", 1}, {"label", t("Open in a Window")}, {"enabled", true}}, Json{{"id", 2}, {"label", t("Add to Dock")}, {"enabled", true}}}}}, [this, id, name](const Json &v) {
      if (v.i() == 1) did("phoneOpenApp", Json(Json::List{Json{{"id", id}, {"name", name}}}));
      else if (v.i() == 2) keepInDock(phoneApp(droid(), id, name));
    });
  }
  // ipc.js connectTo: a device that was found, or an address nobody answered at.
  void connectTo(const Json &dev, const std::string &address) {
    const Json p = mac::plan(dev, address, guests(), several_ ? mesh_->hub().links().view()["hosts"] : link_->hosts());
    const std::string id = p["id"].s();
    const auto up = several_ ? who(id) : now();
    if (!id.empty() && up && up->deviceId == id) return connect_ = Json(), push();
    connect_ = p["message"] ? mac::report(p["message"].s(), false, p) : Json();
    if (p["action"].is("phone")) did("connectPhone", Json(Json::List{id}));
    else if (p["action"].is("invite")) {
      if (p["expect"].yes() && !several_) expect(id);
      discovery_->clearInvite(id), discovery_->invite(p["address"].s());
      if (p["inviting"].yes()) invited_ = Json{{"id", id}, {"name", p["name"]}}, invitedUntil_ = loop_.now() + 60000, loop_.after(61000, [this] { push(); });
    } else if (p["action"].is("dial")) {
      const auto go = [this, p, id] {
        if (!several_) return link_->connect(true, id, p["address"].s(), p["port"].i());
        const LinkPtr l = mesh_->hub().links().get(id);
        if (!l) return;
        if (!p["address"].s().empty() && !l->pairing()["address"].is(p["address"].s())) l->changePairing([&](Json &k) { k.set("address", p["address"]); if (p["port"].num() > 0) k.set("port", p["port"]); });
        l->connect(true);
      };
      // Another one connected to us goes first.
      bool in = !several_ && server_->current;
      if (in) server_->release();
      else if (several_) {
        const auto l = mesh_->server().clients();
        for (const auto &x : l) if (!in && x->deviceId == id) in = true, mesh_->server().release(x);
      }
      in ? void(loop_.after(800, go)) : go();
    } else if (p["action"].is("pair")) {
      Link::Target t;
      t.address = p["address"].s(), t.port = p["port"].num() > 0 ? p["port"].i() : int(ports::kTcp), t.macName = p["name"].s(), t.id = dev["id"].s();
      pairWith(t);
    }
    push();
  }
  void connectAddress(const Json &typed) {
    const std::string at = js::trim(js::truthy(typed) ? js::str(typed) : "");
    if (const size_t colon = at.rfind(':'); !several_ && colon != at.npos && colon + 1 < at.size() && at.find_first_not_of("0123456789", colon + 1) == at.npos) { // a phone that lets computers connect
      if (const auto t = mac::target(at)) return dialPhone(*t, t->address);
      return connect_ = mac::report("Type an address like 192.168.1.20 or 192.168.1.20:47807.", true), push();
    }
    int parts = 0, digits = 0;
    bool good = true;
    for (const char c : at + ".") {
      if (c == '.') good = good && digits > 0 && digits < 4, digits = 0, parts++;
      else good = good && c >= '0' && c <= '9', digits++;
    }
    if (!good || parts != 4) return connect_ = mac::report("Type an address like 192.168.1.20.", true), push();
    const Json mine = addresses();
    for (const Json &a : mine.list()) if (a.is(at)) return connect_ = mac::report("That’s this Mac.", true), push();
    connect_ = mac::report("Looking at " + at + "…", false, Json{{"messageKey", "Looking at {address}…"}, {"messageVars", Json{{"address", at}}}}), connect_.set("busy", true), push();
    discovery_->ask(at, [this, at](const Json &d) {
      if (!several_ && d["dialPort"].num() > 0) return dialPhone({at, d["dialPort"].i()}, d["name"].s());
      connectTo(d, at);
    });
  }
  void dialPhone(const mac::Target &to, const std::string &name) { // ipc.js dialPhoneAt: the connection is a session's from there on
    if (server_->current || server_->phoneHolds()) return connect_ = mac::report("Disconnect first: this Mac has a session.", true), push();
    connect_ = mac::report("Connecting to " + name + "…", false, Json{{"messageKey", "Connecting to {name}…"}, {"messageVars", Json{{"name", name}}}}), connect_.set("busy", true), push();
    mac::dialPhone(loop_, box_->disk(), to, macSettings_.file()["macId"].s(), [this, name](const std::string &e, int fd) {
      connect_.set("busy", false);
      if (e.empty()) server_->take(fd);
      else connect_ = mac::report(name + ": " + e, true);
      push();
    });
  }
  void connectBle(const Json &id) { // a tablet that's only near over Bluetooth: a pipe to it is dialled
    if (several_ || !near_) return;
    const std::string want = js::truthy(id) ? js::str(id) : "";
    const Json all = near_->tablets().view()["tablets"];
    const auto x = std::find_if(all.list().begin(), all.list().end(), [&](const Json &t) { return t["id"].is(want.c_str()); });
    if (x == all.list().end()) return connect_ = mac::report("That tablet isn’t near over Bluetooth. Press Find again.", true), push();
    near_->tablets().open(want, [this, name = (*x)["name"].s()](const std::string &e, int port) {
      if (!e.empty()) return connect_ = mac::report(name + ": " + e, true), push();
      near_->tablets().stopScan(), dialPhone({"127.0.0.1", port}, name);
    });
  }
  // Updated to one signed differently, macOS still lists TwinDesk as allowed, but for the old signature: once for each new one,
  // what's missing is reset, so Allow asks afresh (main.js clearStalePermissions).
  static std::string bundle() { // our .app, or "": a run from the repository
    const std::string self = Program::self();
    const size_t at = self.find(".app/Contents/");
    return at == self.npos ? "" : self.substr(0, at + 4);
  }
  void stalePermissions() {
    const std::string app = bundle();
    if (app.empty() || std::exchange(staleLooked_, true)) return;
    const auto run = std::make_shared<Firewall::Run>(runner(loop_));
    (*run)({"/usr/bin/codesign", "-dr", "-", app}, 10000, [this, run, app](const Firewall::Ran &r) {
      const std::string all = r.out + r.err, key = "designated => ";
      const size_t at = all.find(key);
      if (at == all.npos) return;
      const std::string sign = all.substr(at + key.size(), all.find('\n', at) - at - key.size());
      if (sign.empty() || macSettings_.file()["app"]["signature"].is(sign)) return;
      std::vector<std::string> services;
      if (!permissions_["screen"].is("granted")) services.push_back("ScreenCapture");
      if (!permissions_["accessibility"].yes()) services.push_back("Accessibility");
      if (permissions_["inputMonitoring"].is(false)) services.push_back("ListenEvent");
      const auto kept = [this, sign] { macSettings_.file().ref("app").set("signature", sign), save(), permissions(); };
      if (services.empty()) return kept();
      std::string l;
      for (const std::string &x : services) l += (l.empty() ? "" : ", ") + x;
      log("[permissions] new signature: resetting " + l);
      // Never another app's: only by an identity that's read from this copy.
      (*run)({"/usr/bin/plutil", "-extract", "CFBundleIdentifier", "raw", "-o", "-", app + "/Contents/Info.plist"}, 10000, [this, run, services, kept](const Firewall::Ran &r) {
        const std::string id = js::trim(r.out);
        if (r.code || id.find('.') == id.npos || id.front() == '.' || id.back() == '.' || id.find("..") != id.npos || !std::all_of(id.begin(), id.end(), [](char c) { return isalnum(uint8_t(c)) || c == '.' || c == '-'; }))
          return log("[permissions] reset skipped or failed: could not determine this app’s bundle identifier");
        const auto left = std::make_shared<std::pair<size_t, std::string>>(services.size(), "");
        for (const std::string &s : services) (*run)({"/usr/bin/tccutil", "reset", s, id}, 10000, [this, run, left, kept](const Firewall::Ran &r) {
          if (r.code && left->second.empty()) left->second = ": tccutil " + std::to_string(r.code) + " " + js::trim(r.err + r.out);
          if (--left->first) return;
          left->second.empty() ? kept() : log("[permissions] reset skipped or failed" + left->second);
        });
      });
    });
  }
  // General › Appearance › Logo, in the Dock; else the bundle's, or a run from the repository would show none.
  void dockLogo() {
    static const std::set<std::string> kinds{"own", "glass", "flat", "first", "classic"};
    std::string v = settings_["ui"]["logo"].s();
    const size_t dash = v.find('-');
    const std::string side = dash == v.npos ? "" : v.substr(dash);
    if (!kinds.count(v.substr(0, dash)) || (side.empty() ? v == "own" : side != "-dark" && side != "-light")) v.clear();
    if (side == "-dark" && !v.empty()) v.resize(dash);
    if (v.empty() && !bundle().empty() && logo_.empty()) return;
    if (v.empty()) v = "own";
    if (v == logo_) return;
    logo_ = v, window_->send("app.icon", Json{{"icon", picture("logo-" + v + ".png")}});
  }
  void hostAsks() { // a computer we're a guest of wants us back
    const bool in = bool(server_->current);
    if (in) server_->release();
    loop_.after(in ? 800 : 0, [this] { link_->connect(true); });
  }
  void did(const std::string &name, const Json &args) {
    try {
      if (!waits(name, plain(args.at(0)), args, [](const Json &) {})) call(name, args);
    } catch (const std::exception &e) { log(name + ": " + e.what()); }
  }
#else
  static const Json &shown(const Json &s) { return s; }
  void asked(const std::string &, const Json &) {}
#endif
  // Many things may change at once: one state for all of them.
  void push() {
    if (pushing_ || !window_ || stopping_) return;
    pushing_ = loop_.after(40, [this] {
      pushing_ = 0;
      if (mesh_ && kvm_) known(); // one known through another may have come or gone
      if (cable_) cable_->look();
      if (managers_) managers_->tick();
      if (shelf_) shelf_->push();
      Json now = state();
      homeKeys(now);
      if (appSystem_) appSystem_->show(now);
      if (kWin) quickWifi(now);
      if (hand_) {
        filemenu::Peers computers, all;
        const Json l = several_ ? mesh_->hub().peers() : Json(Json::List{now["peer"]});
        for (const Json &p : l.list()) {
          if (p["name"].s().empty()) continue;
          all.push_back({several_ ? p["id"].s() : "", p["name"].s()});
          if (!several_ || !phoneOs(p["os"].s())) computers.push_back(all.back());
        }
        hand_->state(computers, all);
      }
#ifdef __APPLE__
      macExtras_->apply(), headless(), held();
      dockIcons(), pendingLink(), dockLogo();
      for (const std::string &id : ids()) if (const auto x = screens_.find(several_ ? id : ""); x != screens_.end()) x->second->pcScreen().sendState();
      if (spaces_) spaces_->sent();
#endif
      if (loaded_) page("state", shown(now));
      if (pairs_) pairs_->check(); // what changed here is told
    });
  }

  // Windows: Wi-Fi without its background scans while the pointer is away or another's screen is shown (Wlan.cs).
  void quickWifi(const Json &now) {
    const Json &mode = now["kvmState"]["mode"];
    const bool on = (mode.kind() == Json::String && !mode.is("home")) || std::any_of(screens_.begin(), screens_.end(), [](auto &x) { return x.second->screen().view()["state"].is("on"); });
    if (on != quickWifi_) quickWifi_ = on, helper_->send("wifiLowLatency", Json{{"on", on}});
  }

  // ---- the window ----

  void in(const Json &m) { window_->send("win.js", Json{{"id", win_}, {"code", "window.__td&&__td(" + Json(token_).text() + "," + m.text() + ")"}}); }
  void page(const char *channel, const Json &v) { if (win_) in(Json{{"c", channel}, {"a", Json::List{v}}}); }

  void open(const std::string &tab = "") {
    if (stopping_) return;
    if (win_) {
      window_->send("win.show", Json{{"id", win_}, {"on", true}, {"focus", true}});
      if (minimized_) window_->send("win.set", Json{{"id", win_}, {"k", "min"}, {"v", false}});
      window_->send("win.focus", Json{{"id", win_}});
      if (!tab.empty()) loaded_ ? page("go", tab) : void(go_ = tab);
      return;
    }
    const fs::path folder = several_ ? app_ / "mesh" : app_, html = folder / (kMac ? "control.html" : "app.html");
    std::string bridge, preload, more;
    try {
      slurp(html); // the page must be there and readable
      bridge = slurp(app_ / ".." / "core" / "shell" / "page" / "bridge.js");
      preload = slurp(folder / (kMac ? "preload-control.js" : "preload-app.js"));
      if (!kMac && fullKvm_) more = ",function(require,process,exports,module){" + slurp(app_ / "fullkvm" / "preload.js") + "\n}"; // its tab's calls
    } catch (const std::runtime_error &e) {
      log(e.what());
      if (std::exchange(missingMainTold_, true)) return;
      const char *launcher = kWin ? getenv("PORTABLE_EXECUTABLE_FILE") : nullptr;
      return window_->call("message", Json{{"type", "error"}, {"title", "TwinDesk"}, {"buttons", Json::List{words_("OK")}},
        {"message", words_("Some of TwinDesk’s files are missing or can’t be read.")},
        {"detail", words_(launcher && *launcher ? "Quit TwinDesk, then open TwinDesk Portable again to restore its files." : "Install TwinDesk again to restore its files.")}},
        [](const Json &) {});
    }
    appSystem_->looked();
    win_ = ++ids_, loaded_ = shown_ = minimized_ = maximized_ = false, go_ = tab, token_ = randomHex(24);
    const Json &b = settings_["windows"]["main"], &area = sys_["displays"].at(0)["workArea"];
    const int w = b["width"].i(kMac ? 1060 : 900), h = b["height"].i(kMac ? 720 : 680);
    const int x = b["x"].kind() == Json::Number ? b["x"].i() : area["x"].i() + (area["width"].i(1280) - w) / 2, y = b["y"].kind() == Json::Number ? b["y"].i() : area["y"].i() + (area["height"].i(800) - h) / 2;
    bridge.erase(bridge.find_last_not_of(" \r\n\t") + 1);
    const Json env{{"platform", kWin ? "win32" : kMac ? "darwin" : "linux"}, {"arch", kArch}, {"edges", !kWin && !kMac}, {"log", true}, {"bar", Json()}};
    window_->send("win.new", Json{{"id", win_}, {"x", x}, {"y", y}, {"width", w}, {"height", h}, {"title", "TwinDesk"}, {"frame", kMac}, {"titleBarStyle", kMac ? "hiddenInset" : "hidden"}, {"vibrancy", kMac && settings_["ui"]["style"].is("simple") ? "sidebar" : ""}, {"transparent", false},
      {"background", kMac ? "#00000000" : settings_["ui"]["style"].is("simple") ? (dark() ? "#1e1e1f" : "#f2f2f5") : dark() ? "#151518" : "#f2f2f5"}, {"top", false}, {"skipTaskbar", false}, {"focusable", true}, {"resizable", true}, {"minimizable", true},
      {"maximizable", true}, {"contentSize", false}, {"min", kMac ? Json::List{760, 520} : Json::List{720, 480}}, {"max", Json::List{0, 0}}, {"type", ""}, {"shadow", true}, {"parent", 0}, {"modal", false}, {"icon", picture(kIcon)}, {"partition", ""}, {"autoplay", false},
      {"throttle", true}, {"token", token_}, {"script", bridge + "(" + Json(token_).text() + "," + env.text() + ",[function(require,process,exports,module){" + preload + "\n}" + more + "]);"}});
    const Json l = look();
    std::vector<std::pair<std::string, std::string>> q;
    const auto add = [&](const char *k, const std::string &v) { q.push_back({k, v}); };
    add("language", words_.language()), add("line", "All your computers and phones as one workspace"), add("by", "by inukaasith\nv" + version_);
    for (const char *k : {"style", "backdrop", "brand"}) add(k[0] == 's' ? "look" : k, l[k].s());
    add("accent", l["color"].s());
    std::string off;
    for (const Json &x : offAtStart_.list()) off += (off.empty() ? "" : ",") + x.s();
    add("off", off);
    if (plug_) {
      const Json more = plug_->query();
      for (const auto &[k, v] : more.map()) add(k.c_str(), v.s());
    }
    window_->send("win.load", Json{{"id", win_}, {"url", pageUrl(html, q)}});
  }
  // As a PNG, whatever it is. Waits for the window: asked for while starting, kept after.
  const std::string &picture(const std::string &name) {
    const auto x = pictures_.find(name);
    if (x != pictures_.end()) return x->second;
    return pictures_[name] = window_->ask("image", Json{{"path", fs::weakly_canonical(app_ / "assets" / name).u8string()}, {"ops", Json::List{}}, {"out", "png"}}).s();
  }
  void show() {
    if (shown_) return;
    shown_ = true;
#ifdef __APPLE__
    window_->send("app.policy", Json{{"p", "regular"}}); // in the Dock while its window is there
#endif
    window_->send("win.show", Json{{"id", win_}, {"on", true}, {"focus", true}});
  }
  void close() {
    if (!win_) return;
    save();
    window_->send("win.gone", Json{{"id", win_}});
    if (plug_) plug_->mainGone(); // their pages lie in it
    win_ = 0, loaded_ = front_ = false;
#ifdef __APPLE__
    window_->send("app.policy", Json{{"p", "accessory"}});
#endif
    if (cam_) cam_->window();
    giveBack(); // what its page was sent
  }

  void said(const Json &m) {
    const std::string &e = m["e"].s();
    if (stopping_) return void(pages_ && pages_->event(m)); // a second "quit" too: what's being waited for has its own limit
    if (e == "quit") return loop_.stop();
    if (e == "second") return hand_->second(m["argv"]);
#ifdef __APPLE__
    if (e == "openurl") return opened(m["url"].s());
#endif
#if defined(__APPLE__) || defined(TD_TEST_MAC_FILES)
    if (e == "stall" && getenv("TWINDESK_TEST_STALL")) return void(usleep(300000)); // test/app-mactwo.js: this thread stuck, as a crossing must not notice
#endif
    if (e == "activate") return open();
    if (e == "tray" || (kMac && e == "menu")) return void(appSystem_ && appSystem_->event(m));
    if (e == "devices") return tellPlugins("devices"); // Windows: some device came or went
    if (e == "theme") return sys_.set("dark", m["dark"]), sys_.set("bar", m["bar"]), sys_.set("accent", m["accent"]), appSystem_ ? appSystem_->themed() : void(), tellPlugins("theme"), push();
    if (e == "note" && ((notifs_ && notifs_->noted(m)) || (web_ && web_->noted(m)) || (plug_ && plug_->noted(m)) || (tools_ && tools_->noted(m)) || (guard_ && guard_->noted(m)))) return;
    if (e == "power") {
      if (guard_) guard_->power(m["what"].s());
      if (wake_) wake_->power(m["what"].s());
      if (m["what"].is("resume") || m["what"].is("unlock-screen")) quiet_->wake(); // every link is looked at now
#ifdef __APPLE__
      if (m["what"].is("lock-screen") && spaces_) spaces_->locked();
#endif
      if (m["what"].is("lock-screen")) screenLocked_ = true, tellPlugins("lock");
      else if (m["what"].is("unlock-screen")) screenLocked_ = false, tellPlugins("unlock");
      else if (m["what"].is("resume")) tellPlugins("resume");
      return pcApps_ ? pcApps_->power(m["what"].s()) : void();
    }
    if (rezume_ && rezume_->event(m)) return;
    if (e == "note" && ringNote_ && m["id"].i() == ringNote_) return m["what"].is("click") || m["what"].is("action") ? ours_->stopRinging() : void();
    if (e == "note") return updateNote_ && m["id"].i() == updateNote_ && m["what"].is("click") ? updates_->showModal() : void();
    if (e == "key") {
      const auto k = grabbed_.find(m["a"].s());
      if (k != grabbed_.end()) std::function<void()>(k->second)();
      return;
    }
    if (e == "displays") return sys_.set("displays", m["list"]), tellScreens(), kvm_->displays(monitors()), eachScreens([](Screens &x) { x.findMonitors(); }), plug_ ? plug_->displaysChanged() : void(), tellPlugins("displays"), push();
    for (const auto &[id, a] : macApps_) if (a && a->event(m)) return;
    if (pages_ && pages_->event(m)) return;
    if (e == "shelf") return void(shelf_ && shelf_->event(m));
    if (!win_ || m["id"].i() != win_) return;
    if (e == "page") {
      Json a;
      if (Json::parse(m["m"].s(), a)) heard(a);
    } else if (e == "load") {
      if (m["at"].is("commit")) show();
      else if (m["at"].is("fail")) log("The page didn't load: " + m["url"].s() + " " + m["why"].s());
      else if (m["at"].is("done")) {
        loaded_ = true, show(), push();
        if (cam_) cam_->window();
        if (!go_.empty()) page("go", go_), go_.clear();
        if (std::exchange(showUpdate_, false)) page("show-update", Json());
        if (phoneLink_) loop_.after(500, [this] { page("phone-link", std::exchange(phoneLink_, Json())); }); // the page sets itself up first
#ifdef __APPLE__
        loop_.after(500, [this] { if (loaded_ && !sendAsk_) askSend(); });
#endif
      }
    } else if (e == "close") close();
    else if (e == "state") {
      const bool was = maximized_;
      maximized_ = m["max"].yes(), minimized_ = m["min"].yes();
      if (!maximized_ && !minimized_ && !m["full"].yes()) bounds_ = m["bounds"];
      if (m["focused"].yes() && !std::exchange(front_, m["focused"].yes())) ctls([](auto &c) { c.look(); }); // back on screen: a fresh state of the other side
      front_ = m["focused"].yes();
#ifdef __APPLE__
      if (front_) permissions(), universalControl();
#endif
      if (!front_ && recordTimer_) stopRecord();
      if (was != maximized_) in(Json{{"w", Json{{"on", maximized_}, {"full", m["full"].yes()}}}}), page("win:maximized", maximized_);
    } else if (e == "leave" || e == "popup") window_->send("open", Json{{"url", m["url"]}});
    else if (e == "crashed") {
      log("The page crashed: " + m["why"].s());
      const bool again = shown_ && loop_.now() - crashed_ > 60000;
      crashed_ = loop_.now(), close();
      if (again) open();
    }
  }
  void set(const char *k, Json v) { window_->send("win.set", Json{{"id", win_}, {"k", k}, {"v", std::move(v)}}); }
  void heard(const Json &m) {
    const std::string &kind = m.at(0).s();
    if (kind == "invoke") {
      Json back{{"r", m.at(3)}};
      const auto later = [this, back, w = win_](const Json &v) mutable { if (win_ == w) back.set("v", v), in(back); };
      try {
        if (fullKvm_ && m.at(1).is("fullkvm"))
          return fullKvm_->call(m.at(2), [this, back, w = win_](const std::string &why, const Json &v) mutable {
            why.empty() ? back.set("v", v) : back.set("e", "Error: " + why);
            if (win_ == w) in(back);
          });
        if (waits(m.at(1).s(), plain(m.at(2).at(0)), m.at(2), later)) return;
        back.set("v", call(m.at(1).s(), m.at(2)));
      } catch (const std::exception &e) {
        log(m.at(1).s() + ": " + e.what()), back.set("e", std::string("Error: ") + e.what());
      }
      if (win_) in(back);
    } else if (kind == "send") {
      const std::string &c = m.at(1).s();
      if (c == "win:minimize") set("min", true);
      else if (c == "win:maximize") set("max", !maximized_);
      else if (c == "win:close") close();
      else if (kMac) asked(c, m.at(2));
      else missing(c);
    } else if (kind == "log") {
      if (m.at(1).num() >= 3) log("[page] " + m.at(2).s().substr(0, 600));
    } else if (kind == "zoom") set("max", !maximized_);
    else if (kind == "min") set("min", true);
    else if (kind == "close") close();
  }

  // ---- what a page asks (ipc.js) ----

  void missing(const std::string &what) { if (told_.insert(what).second) log("not without Node.js yet: " + what); }
  void save() {
    if (bounds_.kind() == Json::Object) settings_.ref("windows").set("main", bounds_);
    Json now = settings_;
    now.erase("mgr"); // multi.json's
#ifdef __APPLE__
    now = macSettings_.save(now);
#endif
    if (!store_.write("settings.json", now)) log("The settings couldn't be saved");
  }
  bool change(const char *section, const Json &partial) {
#ifdef __APPLE__
    if (!mac::Settings::apply(settings_, section, partial)) return false;
#else
    if (!settings::apply(settings_, section, partial, kWin)) return false;
#endif
    for (const auto &x : phones_) x->android->settings();
    save(), push();
    if (relay_ && section == std::string("net")) relay_->apply(settings_["net"]["relay"]);
    if (guard_) guard_->changed(section);
    if (pcApps_) pcApps_->changed(section);
    if (peerApps_ && (section == std::string("macApps") || section == std::string("pcApps"))) peerApps_->apply();
    return true;
  }
  // A setting of the crossing's: checked and kept here, and it stands on it at once.
  void input(const char *section, const Json &partial) {
    if (!change(section, partial)) return;
    if (several_ && pairs_) known(); // the selected one's pair is here
    Json p{std::initializer_list<std::pair<std::string, Json>>{}};
    for (const auto &[k, v] : partial.map()) if (settings_[section].has(k)) p.set(k, settings_[section][k]);
    kvm_->change(section, p);
#ifdef __APPLE__
    if (section == std::string("files")) box_->sendPolicy();
#endif
    if (section == std::string("files")) kvm_->post([k = fileKeys_, f = settings_["files"]] { k->set(f); }), refused_.clear(), fclip_->apply(), tools_ ? tools_->files() : void();
  }
  // A setting that's switched from somewhere else than its page, with what comes of it (ipc.js AFTER).
  void turn(const std::string &section, const Json &x) {
    if (section == "kvm" || section == "files") return input(section.c_str(), x);
    if (change(section.c_str(), x)) after(section);
  }
  void after(const std::string &section) {
    if (section == "clipboard") clips([](auto &c) { c.apply(); });
    else if (section == "monitor") eachScreens([](Screens &x) { x.applyAudio(), x.relook(), x.screen().wayChanged(), x.pcScreen().apply(); });
    else if (section == "pcScreen") eachScreens([](Screens &x) { x.pcScreen().applyInput(), x.pcScreen().apply(); });
    else if (section == "notifs") notifs_->all().applySettings();
    else if (section == "remote") remote_->allowed();
    else if (section == "terminal") tools_->terminal();
    else if (section == "rezume") rezume_ ? rezume_->apply() : void();
    else if (section == "audio") audio_ = settings_["audio"], sounds([](auto &x) { x.apply(); }), mic_->apply(), plays_ ? plays_->apply() : void(), phoneSound();
    else if (section == "app") hideShares();
  }
  // General › Privacy › Hide TwinDesk from screen shares (hideshare.js). Linux has nothing like it.
  void hideShares() {
    const bool on = settings_["app"]["hideFromShares"].yes();
    if ((kWin || kMac) && on != std::exchange(unseen_, on)) window_->send("protect", Json{{"on", on}});
  }
  // General › Advanced › Hardware encoder (encoder.js): read at startup; off: in software.
  Json encoder() const {
    const Json e = store_.read("encoder.json", Json());
    const bool hw = !e["hw"].is(false), by = e["auto"].yes() && !hw;
    return Json{{"hw", hw}, {"auto", by}, {"reason", js::cut(e["reason"].s(), 200)}, {"atStart", hwAtStart_}, {"restart", hw != hwAtStart_}};
  }
  // Audio › Play phone sound here (Bluetooth): this computer as its speaker. One phone's at a time: the first that came.
  std::string btPhone() const {
    if (!several_) return now() ? now()->deviceId : "";
    return !btFrom_.empty() && who(btFrom_) ? btFrom_ : "";
  }
  void phoneSound() {
    if (bt_ || !settings_["audio"]["phoneBt"].yes()) return bt_ ? bt_->apply() : void();
    BtAudio::Hooks h;
#ifdef _WIN32
    h.list = [this](BtAudio::Listed fn) {
      helper_->request("a2dpList", Json(), [fn](const std::string &why, const Json &m) {
        Json l = Json::List{};
        for (const Json &d : m["devices"].list()) l.push(Json{{"id", js::orNone(d["id"])}, {"name", js::orNone(d["name"])}});
        fn(why, l);
      }, 15000);
    };
    h.open = [this](const std::string &id, BtAudio::Done fn) { helper_->request("a2dpOpen", Json{{"dev", id}}, [fn](const std::string &why, const Json &) { fn(why); }, 40000); };
    h.close = [this](BtAudio::Done fn) { helper_->request("a2dpClose", Json(), [fn](const std::string &why, const Json &) { fn(why); }, 3000); };
#else
    const auto run = std::make_shared<Firewall::Run>(runner(loop_));
    btPlug_ = std::make_unique<BtPlug>([run](const std::vector<std::string> &c, int ms, std::function<void(const std::string &, const std::string &)> fn) {
      (*run)(c, ms, [fn = std::move(fn)](const Firewall::Ran &r) {
        std::string why = r.code ? js::trim(r.err) : "";
        if (r.code && why.empty()) why = "Command failed";
        fn(why.substr(why.rfind('\n') + 1), r.out);
      });
    }, [this](const std::string &s) { if (bt_) bt_->said(s); });
    h.list = [this](BtAudio::Listed fn) { btPlug_->list(std::move(fn)); };
    h.open = [this](const std::string &id, BtAudio::Done fn) { btPlug_->open(id, std::move(fn)); };
    h.close = [this](BtAudio::Done fn) { btPlug_->close(std::move(fn)); };
#endif
    h.phone = [this] {
      const auto c = who(btPhone());
      return c ? Json{{"name", c->name}, {"os", c->os}} : Json();
    };
    h.cfg = [this] { return settings_["audio"]; };
    h.keep = [this](const std::string &id) { settings_.ref("audio").set("phoneBtDevice", id), audio_ = settings_["audio"], save(); };
    h.change = [this] { push(); };
    bt_ = std::make_unique<BtAudio>(loop_, std::move(h));
    bt_->apply();
  }
  static Json plain(const Json &v) { return v["$u"].is(1) ? Json() : v; } // undefined

  // What isn't known at once. false: not one of these.
  bool waits(const std::string &name, const Json &a, const Json &args, std::function<void(const Json &)> answer) {
    if (debug_ && debug_->waits(name, args, answer)) return true;
    if (hand_ && hand_->waits(name, a, answer)) return true;
    if (plays_ && plays_->waits(name, a, answer)) return true;
    if (name == "plugins") return plug_ && a.kind() == Json::Object ? plug_->ask(a, answer) : answer(Json()), true;
    const Json none{std::initializer_list<std::pair<std::string, Json>>{}};
    const auto or_ = [&](Json other) { return [answer, other = std::move(other)](const std::string &why, const Json &v) { answer(why.empty() ? v : other); }; };
    Decks *d = deckHere_ ? &deckHere_->decks : nullptr;
    if (name == "notifReply" && a["chat"]) return answer(chats_ && chats_->reply(js::str(a["chat"]), a["text"], a["image"], a["remove"].is(true))), true;
    if ((notifs_ && notifs_->waits(name, a, answer)) || (web_ && web_->waits(name, a, answer)) || (tools_ && tools_->call(name, args, answer))) return true;
    if ((iphone_ && iphone_->waits(name, a, answer)) || (hub_ && hub_->waits(name, answer)) || droid().waits(name, a, answer)) return true;
    if (pcApps_ && pcApps_->waits(name, a, answer)) return true;
    if (managers_ && managers_->call(name, args, answer)) return true;
    if (sysApps_ && sysApps_->call(name, args, answer)) return true;
    if (AppMacApps *const m = name == "listApps" || name == "launchApp" || name == "pinApp" ? macAppsOf(several_ ? mesh_->hub().selectedId() : "") : nullptr) return m->call(name, args, answer);
    if (name == "launchApp" && peerApps_ && near_) return near_->wifi("apps", [this, a] { if (peerApps_) peerApps_->launch(a); }), answer(Json()), true;
    if (peerApps_ && peerApps_->call(name, args, answer)) return true;
    if (name == "wallpaper") return paper_ ? paper_->get([answer](const std::string &b) { answer(b.empty() ? "" : "data:image/jpeg;base64," + b); }) : answer(""), true;
    if (name == "soundVolume") local_->volume(a, answer); // the helper's to say
    else if (name == "speakers") speakers(answer); // not the page's own: the bridge's, for a web view that doesn't know them
    else if (name == "recordPresetKey") recordKey(a.is(true), std::move(answer));
    else if (name == "deckApps") d ? d->apps(or_(Json::List{})) : answer(Json::List{});
    else if (name == "deckState") d ? d->state(a.yes(), a.is("mix"), or_(none)) : answer(none);
    else if (name == "deckSetObs") d && a.kind() == Json::Object ? d->setObs(a, or_(Json{{"on", false}})) : answer(Json{{"on", false}});
    else if (name == "deckRun") {
      if (!d || a.kind() != Json::Object) return answer(Json{{"ok", false}}), true;
      d->exec(a, [answer](const std::string &why, const Json &) { answer(why.empty() ? Json{{"ok", true}} : Json{{"ok", false}, {"why", why}}); });
    } else if (name == "deckPick") { // a file, a folder or a script for a tile
      const bool script = a["kind"].is("script");
      const Json what = a["kind"].is("folder") ? Json(Json::List{"openDirectory"}) : a["kind"].is("any") ? Json(Json::List{"openFile", "openDirectory"}) : Json(Json::List{"openFile"});
      window_->call("dialog", Json{{"kind", "open"}, {"win", win_}, {"title", script ? "Choose a script" : ""}, {"at", ""}, {"button", script ? "Choose" : ""}, {"props", what}, {"filters", Json::List{}}}, [answer](const Json &l) { answer(l.at(0).s()); });
    } else return false;
    return true;
  }
  // Keyboard › Key presets: the next shortcut pressed on the computer that drives this one. Only for the settings window, until it
  // loses the keys, a minute has gone, Escape or one shortcut (preset-input.js registerRecorder).
  void recordKey(bool on, std::function<void(const Json &)> answer) {
    if (!on || !front_ || !win_) {
      if (!on) stopRecord();
      return answer("");
    }
    stopRecord();
    const int n = ++recording_;
    recordTimer_ = loop_.after(60000, [this] { stopRecord(); });
    crossing([&](auto &k) {
      k.presets().record([this, n, answer](const std::string &key, const std::vector<std::string> &physical) {
        loop_.post([this, n, answer, key, physical] {
          if (n == recording_) loop_.cancel(recordTimer_), recordTimer_ = 0;
          Json l = Json::List{};
          for (const auto &x : physical) l.push(x);
          answer(key.empty() || physical.empty() ? Json(key) : Json{{"key", key}, {"physical", l}});
        });
      });
    });
  }
  void stopRecord() {
    loop_.cancel(recordTimer_), recordTimer_ = 0;
    if (kvm_) crossing([](auto &k) { k.presets().record(nullptr); });
  }
  Json call(const std::string &name, const Json &args) {
    const Json a = plain(args.at(0));
    if (name == "getState") return shown(state());
    if (name == "win:isMaximized") return maximized_;
    if (name == "setPcScreenTarget" && set_) {
      const Json done = a.kind() == Json::String && args.at(1).kind() == Json::Object ? set_->setTarget(a.s(), args.at(1)) : Json();
      return push(), done;
    }
    if (name == "setMulti") return AppSeveral::on(store_) != a.yes() ? AppSeveral::turn(store_, a.yes()), again_ = true, loop_.stop(), Json(true) : Json(false);
    if (guard_ && before(name, a)) guard_->reset();
    if (Json r; guard_ && guard_->call(name, args, r)) return r;
    if (Json r = Json{{"$u", 1}}; several_ && severalCall(name, args, r)) return r;
    if (near_->call(name, a) || iphone_->call(name, a)) return Json{{"$u", 1}};
    if (wake_ && wake_->call(name, a)) return Json{{"$u", 1}};
    if (name == "setNet") {
      const bool was = settings_["net"]["autoPhone"].is(true);
      if (change("net", a)) near_->settings();
      if (!was && settings_["net"]["autoPhone"].is(true) && wake_) wake_->autoPhone();
    }
    else if (name == "setAncs") { if (change("ancs", Ancs::merge(settings_["ancs"], a))) iphone_->settings(); }
    else if (name == "hub") hub_->act(a);
    else if (name == "phoneMount") { if (settings_["mount"]["on"].yes()) mount_->mount(); }
    else if (name == "phoneUnmount") mount_->unmount();
    else if (name == "setMount") { // off: unmounts, and its server goes
      change("mount", a);
      if (!settings_["mount"]["on"].yes()) mount_->stop();
    }
    else if (name == "history") { if (a.kind() == Json::Object) history_->act(a); }
    else if (name == "setChats") change("ui", Json{{"chats", a.yes()}}), chats_->sync();
    else if (name == "phoneMedia") { if (a.kind() == Json::Object && !iphone_->media(plays_ ? plays_->view() : Json(), a["a"].s()) && plays_) plays_->control(a); }
    else if (name == "respondPair") pairing_->respond(a.yes());
    else if (name == "cancelPair") invited_ = Json(), pairing_->pendingView() ? pairing_->respond(false) : link_->cancelPair(), push();
    else if (name == "pair") pair(a.s(), plain(args.at(1)).s());
    else if (name == "connectAddress") reach(a.s());
    else if (name == "confirmCode") link_->confirmCode();
    else if (name == "forget") {
      link_->forget();
      if (tools_) tools_->forgot(""); // it may not log in any more
      push();
    }
    else if (name == "connectAgain") connect();
    else if (name == "setRoute") link_->setRoute(a.s());
    else if (name == "forgetGuest") pairing_->forget(a.s()), push();
    else if (name == "disconnect") disconnect();
    else if (name == "refreshFound") { if (discovery_) discovery_->refresh(), near_->refresh(); }
    else if (name == "connectGuest") {
      const Json d = seen(a.s());
      if (d && phone(d)) invite(d);
      else if (d) expect(a.s()), discovery_->invite(d["address"].s());
    } else if (name == "qrPair") return qrPair();
    else if (name == "setPcScreen") turn("pcScreen", a);
    else if (name == "setPcScreenMode") {
#ifdef __APPLE__
      if (pcApps_) pcApps_->sharingChosen();
#endif
      sharing().setMode(a.s()), push();
    }
#ifndef __APPLE__
    else if (name == "installVdd") vdd_->install();
    else if (name == "removeVdd") vdd_->remove();
#endif
#ifdef _WIN32
    else if (name == "addVirtual" || name == "resizeVirtual" || name == "removeVirtual") addedDisplays(name, a, plain(args.at(1)));
#endif
    else if (name == "openMonitor") screens().screen().open(), push();
    else if (name == "remoteScreen") {
      const Json &on = a["share"];
      monitor2().screen().control(on.kind() == Json::Bool ? std::optional<bool>(on.yes()) : std::nullopt, a["mode"].s()), push();
    }
    else if (name == "setMonitor") turn("monitor", a);
    else if (name == "setAudio") turn("audio", a);
    else if (name == "soundRoute") {
      const char *dir = a["dir"].is("in") ? "in" : "out";
      if (a["id"].s().empty() || (a["outs"].kind() != Json::Array && a["outs"])) return Json{{"$u", 1}};
      if (sound_) sound_->setRoute(dir, a["outs"]);
      else soundAll_->setRoute(a["id"].s(), dir, a["outs"]);
      push();
    }
    else if (name == "setLook") {
      Json p{std::initializer_list<std::pair<std::string, Json>>{}};
      for (const char *k : {"style", "theme", "accent", "themeAccent", "backdrop", "tray", "logo", "brand"}) if (a[k].kind() == Json::String) p.set(k, a[k]);
      if (!p.map().empty() && change("ui", p)) window_->send("theme", Json{{"v", settings_["ui"]["theme"].s()}}), appSystem_->themed(), tellPlugins("theme");
      if (kMac && p.has("style") && win_) set("vibrancy", p["style"].is("simple") ? "sidebar" : ""); // applyLook()
    } else if (name == "setLanguage") {
      if (change("ui", Json{{"language", a}})) again_ = true, loop_.stop();
    } else if (name == "relaunch") again_ = true, loop_.stop();
    else if (name == "setTab") change("ui", Json{{"tab", a}});
    else if (name == "setClipboard") turn("clipboard", a);
    else if (name == "copyHistory") clips([&](auto &c) { c.copyHistory(size_t(std::max(0, a.i()))); });
    else if (name == "clearHistory") clips([](auto &c) { c.clearHistory(); });
    else if (name == "removeHistory") clips([&](auto &c) { c.removeHistory(size_t(std::max(0, a["index"].i())), a["at"].num()); });
    else if (name == "pinHistory") clips([&](auto &c) { c.pinHistory(size_t(std::max(0, a["index"].i())), a["on"].yes()); });
    else if (name == "copyText" || name == "copyLiteral") {
      const std::string &t = a.s();
      if (!t.empty() && t.size() <= (name == "copyText" ? 1000u : 262144u)) board_->putText(t, [](bool) {});
    }
    else if (name == "transfer") box_->act(a["op"].s(), a["id"]);
    else if (name == "revealDrop") box_->reveal(a.kind() == Json::Number ? a.i() : -1);
    else if (name == "clearFiles") box_->clearRecent();
    else if (name == "sendFiles") sendFiles(a, plain(args.at(1)));
    else if (name == "chooseSendFiles")
      window_->call("dialog", Json{{"kind", "open"}, {"win", win_}, {"title", "Send files"}, {"at", ""}, {"button", "Send"}, {"props", kMac ? Json::List{"openFile", "openDirectory", "multiSelections"} : Json::List{"openFile", "multiSelections"}}, {"filters", Json::List{}}}, [this, to = a](const Json &l) { sendFiles(l, to); });
    else if (hand_ && hand_->call(name)) return {};
    else if (name == "setMenu") {
      Json m = settings_["app"]["menu"];
      for (const char *k : {"on", "send", "qr", "import", "capture", "share", "sendto"}) if (a[k].kind() == Json::Bool) m.set(k, a[k]);
      if (change("app", Json{{"menu", m}}) && hand_) hand_->menu();
    }
    else if (name == "cancelDrop") box_->cancel();
    else if (name == "pauseSend") box_->pause(a.s());
    else if (name == "resumeSend") box_->outbox().resume(a.s());
    else if (name == "forgetSend") box_->outbox().remove(a.s());
    else if (name == "openReceivedFolder") window_->send("open", Json{{"path", box_->folder()}});
    else if (name == "showFileShelf") shelf_ ? shelf_->show(a.is("shelf") ? "shelf" : "recent") : void();
    else if (name == "flickPreview") return flick_ ? flick_->flick().preview(a.is(true), plain(args.at(1)).is(true)) : std::string();
    else if (name == "resetReceivedFolder") change("files", Json{{"receivedFolder", ""}});
    else if (name == "chooseReceivedFolder")
      window_->call("dialog", Json{{"kind", "open"}, {"win", win_}, {"title", "Folder for received files"}, {"at", box_->folder()}, {"button", "Use this folder"}, {"props", Json::List{"openDirectory", "createDirectory"}}, {"filters", Json::List{}}},
        [this](const Json &l) { if (!l.at(0).s().empty()) change("files", Json{{"receivedFolder", l.at(0)}}); });
    else if (name == "phoneAssets") return droid().assets();
    else if (phoneCall(name, args)) {}
    else if (name == "connectUsb") { // the session onto the cable it's on, asked for by hand
      const auto c = isPhone() ? now() : std::nullopt;
      return Json(c && c->android() && (a.s().empty() || a.is(c->deviceId)) && cable_ && cable_->toCable(c->deviceId));
    }
    else if (name == "connectPhone") {
      if (const Json d = seen(a.s()); d && !(now() && now()->deviceId == a.s())) invite(d);
    } else if (name == "disconnectPhone") { // it doesn't come back by itself
      const std::string id = isPhone() ? now()->deviceId : pairing_->returnPhone();
      server_->releasePending(id), pairing_->clearReturn(id), server_->release(), push();
    }
    else if (name == "setKvm") {
      for (const char *k : {"linked", "shared", "locked"}) if (a[k].kind() == Json::Bool) crossing([&, on = a[k].yes()](auto &x) { *k == 'l' && k[1] == 'i' ? x.setLinked(on) : *k == 's' ? x.setShared(on) : x.setLocked(on); });
      input("kvm", a);
      if (a.has("keyboard")) remote_->keyboard();
    } else if (name == "setKeys") input("keys", a);
    else if (appSystem_->call(name, a) || remote_->call(name, a) || web_->call(name, a) || (drive_ && drive_->action(name, a)) || (cam_ && cam_->call(name, a))) {}
    else if (name == "takePhoto" || name == "scanDocument") return photo_ && (name == "takePhoto" ? photo_->take() : photo_->scan());
    else if (name == "setDrive") drive_->setOn(a.is(true)), push();
    else if (name == "pickDriveFolder") pickFolder([this](const std::string &p) { if (!p.empty() && drive_) drive_->setFolder(p), push(); });
    else if (name == "resetDriveFolder") drive_->setFolder(""), push();
    else if (name == "openDriveFolder") window_->send("open", Json{{"path", drive_->folder()}});
    else if (name == "skipSetup") change("setup", Json{{"skipped", state()["setup"]["missing"]}, {"done", true}});
    else if (name == "setFiles") input("files", a);
    else if (name == "rezumeDo") { if (rezume_) rezume_->act(a); }
    else if (name == "setTerminal") turn("terminal", a);
    else if (name == "setPhone") {
      if (change("phone", a)) for (const auto &x : phones_) x->android->chose(a, x->android.get() == &droid());
    }
    else if (name == "setLayout") kvm_->one([&](Kvm &x) { x.setLayout(a.s()); });
    else if (name == "moveKvm") kvm_->one([&](Kvm &x) { x.moveTo(a["side"].s(), a["along"]); });
    else if (name == "setPortals") crossing([&](auto &x) { x.setPortals(a["rules"], a["peer"].s()); });
    else if (name == "identifyDisplays") kvm_->one([](Kvm &x) { x.identify(); });
    else if (name == "soundSpeakers") {
      if (ownSound_ && a.kind() == Json::Array && a.list().size() <= 32) ownSound_->page(a), speakers();
    } else if (name == "soundOwn") { if (ownSound_) ownSound_->call(a); }
    else if (name == "phoneBtPick") { if (bt_ && !a.s().empty()) bt_->pick(a.s()); }
    else if (name == "openClip") { // Recent's Open, Email, Call: from the app's own copy
      clips([&](auto &c) {
        const auto l = c.recent();
        const size_t k = a.kind() == Json::Number && a.num() >= 0 ? size_t(a.num()) : l.size();
        if (k >= l.size() || l[k].picture) return;
        if (const auto x = clipact::of(l[k].text); !x.url.empty()) window_->send("open", Json{{"url", x.url}});
      });
    } else if (name == "setModules") {
      if (a.kind() != Json::Object) return Json();
      settings_.set("modules", a["restored"].kind() == Json::String ? modules::restored(settings_["modules"], a["restored"].s()) : modules::set(settings_["modules"], a["id"].s(), a["on"].is(true), a["wasOn"].is(true), a["gone"].is(true)));
      save(), push();
    } else if (name == "dragReceived") { // Files › Recent: out of the window
      Json l = Json::List{};
      for (const std::string &f : box_->out(a)) l.push(f);
      if (!l.list().empty()) window_->call("image", Json{{"from", "path"}, {"path", (app_ / "assets" / "sidebar-icon@2x.png").u8string()}, {"width", 48}, {"out", "png"}}, [this, l](const Json &png) { window_->send("win.drag", Json{{"id", win_}, {"files", l}, {"icon", png.s()}}); });
    }
    else if (kWin && name == "netLocation") window_->send("open", Json{{"url", "ms-settings:privacy-location"}}); // netsh's Wi-Fi commands need it
    else if (kWin && name == "setEncoder") store_.write("encoder.json", Json{{"hw", !a.is(false)}, {"auto", false}, {"reason", ""}}), push();
    else if (name == "openLink") link(a.s());
    else if (name.rfind("deck", 0) == 0 && deckHere_) {
      Decks &d = deckHere_->decks;
      if (name == "deckOn") d.turn(a.yes());
      else if (name == "deckSave") { if (a.kind() == Json::Object) d.save(a); }
      else if (name == "deckTry") { if (a.kind() == Json::Object) d.exec(a, [](const std::string &, const Json &) {}); }
      else if (name == "deckObs") return d.obsConfig();
      else if (name == "deckGitHub") {
        const Json &v = args.at(0); // null takes it out, nothing only asks
        return Json{{"hasToken", d.gitHub(v["$u"].is(1) || args.list().empty() || (v.kind() != Json::Null && v.kind() != Json::String) ? nullptr : &v)}};
      } else missing(name);
    }
    else if (name == "setNotifs") {
      Json p = notif::clean(a, settings_["notifs"]);
      for (const char *k : {"send", "receive", "hideText", "batteryAlerts", "disconnectAlerts"}) if (a[k].kind() == Json::Bool) p.set(k, a[k]);
      turn("notifs", p);
    }
    else if (name == "checkUpdates") updates_->check(true);
    else if (name == "openUpdate") updates_->open();
    else if (name == "skipUpdate") updates_->skip(a.s());
    else if (name == "deviceDo") { if (a.kind() == Json::Object && !a.has("$u")) ctls([&](auto &c) { c.act(a); }); }
    else if (name == "unskipUpdate") updates_->unskip();
    else if (name == "setUpdates") {
      Json p{std::initializer_list<std::pair<std::string, Json>>{}};
      for (const char *k : {"auto", "remind", "install"}) if (a[k].kind() == Json::Bool) p.set(k, a[k]);
      if (a["skipped"].kind() == Json::String) p.set("skipped", a["skipped"]);
      if (change("updates", p)) {
        if (p.has("install")) updates_->setInstall(p["install"].yes());
        updates_->start();
      }
    }
    else {
      // The switch moves and is kept; what it switches comes with its part.
      static const std::map<std::string, const char *> sections{{"setApp", "app"}, {"setPcApps", "pcApps"}, {"setMacApps", "macApps"}, {"setReZume", "rezume"}, {"setCamera", "camera"}};
      const auto x = sections.find(name);
      if (x != sections.end()) {
        Json p = a;
        if (name == "setApp" && p.kind() == Json::Object) p.erase("proximityLock"); // it has a call of its own
        change(x->second, p);
      }
      if (name == "setReZume" && rezume_) return refused_.clear(), rezume_->apply(), Json{{"$u", 1}};
      if ((name == "setPcApps" && pcApps_) || (name == "setMacApps" && peerApps_)) return Json{{"", 1}};
      if (name == "setApp") return api_->apply(), wake_ ? wake_->changed() : void(), Json{{"$u", 1}};
      missing(name);
    }
    return Json{{"$u", 1}};
  }
  void sendFiles(const Json &l, const Json &to) {
#ifdef __APPLE__
    if (several_ && l.kind() == Json::Object) {
      if (l["paths"].kind() == Json::Array) sendFiles(l["paths"], l["to"]);
      return;
    }
#endif
    std::vector<std::string> paths;
    for (const Json &p : l.list()) if (p.kind() == Json::String && places::absolute(p.s()) && paths.size() < 1000) paths.push_back(p.s());
    if (paths.empty()) return;
    int n = 0; // now, or when the device is back
#ifdef __APPLE__
    if (several_) {
      int seen = 0;
      for (const Json &id : to.list()) if (id.kind() == Json::String && ++seen <= 10 && known(id.s())) box_->sending(id.s()).send(paths), n++;
    }
#else
    if (several_) for (const Json &id : to.list()) if (n < 10 && known(id.s())) box_->outbox().add(paths, id.s()), n++;
#endif
    if (!n) box_->outbox().add(paths, several_ ? mesh_->hub().selectedId() : "");
  }
  // A call that ends what a phone came through: nothing waits to lock for it. True: whatever was seen of it doesn't count any more either.
  bool before(const std::string &name, const Json &a) {
    static const std::set<std::string> ends{"forget", "disconnect", "connectPhone", "disconnectPhone"};
    if (ends.count(name)) guard_->cancel();
    if (name == "forgetGuest" || name == "forgetPeer") guard_->removed(js::cut(a.s(), 64));
    else if (name == "forget" && several_) guard_->removed(mesh_->hub().selectedId());
    return name == "netCancel" || (name == "netWifi" && !js::truthy(a)) || (name == "setNet" && a["ble"].is(false) && !settings_["net"]["ble"].is(false));
  }
  bool phoneCall(const std::string &name, const Json &args) {
    AppAndroid &a = droid();
    if (name == "adbQr") for (const auto &x : phones_) if (x->android.get() != &a) x->android->call(name, Json(Json::List{false})); // one code at a time
    return a.call(name, args);
  }
  static bool phone(const Json &d) { return d["os"].is("android") || d["os"].is("ios"); }
  Json seen(const std::string &id) const { // on the network, else over Bluetooth
    if (!discovery_) return {};
    const Json d = discovery_->get(id);
    return d ? d : discovery_->nigh(id);
  }
  void expect(const std::string &id) { if (pairing_) pairing_->expect(id); } // it's welcome though another has the session: one device at a time
  // What the pages of several devices ask, or ask otherwise (mesh/ipc.js).
  bool severalCall(const std::string &name, const Json &args, Json &r) {
    const Json a = plain(args.at(0)), b = plain(args.at(1));
    MeshHub &hub = mesh_->hub();
    const auto map = [this](auto fn) { kvm_->mesh([&](MeshKvm &, LayoutSync &l) { fn(l); }); };
    const auto forget = [&](const std::string &id) {
      if (id.empty()) return;
      kvm_->mesh([&](MeshKvm &k, LayoutSync &) { k.forget(id); });
      hub.forget(id);
      if (cable_) cable_->removed(id);
      if (tools_) tools_->forgot(id);
    };
    const bool named = a.kind() == Json::String && !a.s().empty() && a.s().size() <= 64;
    if (name == "respondPair") hub.respond(a.yes());
    else if (name == "cancelPair") invited_ = Json(), hub.cancelPair();
    else if (name == "confirmCode") hub.links().confirmCode();
    else if (name == "forget") forget(hub.selectedId());
    else if (name == "forgetPeer") { if (named) forget(a.s()); }
    else if (name == "forgetGuest") mesh_->pairing().forget(a.s());
    else if (name == "setActivePeer") r = named && hub.select(a.s());
    else if (name == "setRoute") {
      if (const LinkPtr l = hub.links().get(hub.selectedId())) l->setRoute(a.s());
    } else if (name == "disconnectPhone") { if (isPhone()) mesh_->server().releasePhone(active()); }
    else if (name == "connectPhone") connectPhone(a.s());
    else if (name == "connectUsb") {
      const std::string id = a.s().empty() && isPhone() ? active() : a.s();
      const auto p = id.empty() ? std::nullopt : who(id);
      r = p && p->os == "android" && cable_ && cable_->toCable(id);
    }
    else if (name == "iosScreen" && named) { // a phone's screen through a cable, or the computer it's connected to
      const Json l = cable_ ? cable_->screens() : Json(Json::List{});
      std::string shown = "iPhone";
      for (const Json &p : l.list()) if (p["id"].is(a.s())) shown = p["name"].s();
      phones_.front()->android->openCable(a.s(), shown);
    }
    else if (name == "phoneRetry" && named && droidOf(a.s())) droidOf(a.s())->call(name, Json::List{});
    else if (name == "setMesh") mesh_->setMesh(a), hub.joinAgain();
    else if (name == "setConsent") { if (named && b.kind() == Json::String && args.at(3).kind() == Json::Bool) pairs_->set(a.s(), b.s(), args.at(2).s(), args.at(3).yes()); }
    else if (name == "setCell") pairs_->setCell(a, b, args.at(2), args.at(3));
    else if (debug_ && debug_->call(name, a)) {}
    else if (name == "setLinkedFor") { if (named) kvm_->mesh([&](MeshKvm &k, LayoutSync &) { k.setLinkedFor(a.s(), b.yes()); }); }
    else if (name == "setLayoutCell") map([&](LayoutSync &l) { r = named && l.place(a.s(), b.num(), args.at(2).num()); });
    else if (name == "moveOnMap") {
      const Json &y = args.at(2), &snap = args.at(3);
      r = Json();
      if (named && b.kind() == Json::Number && y.kind() == Json::Number) map([&](LayoutSync &l) {
        const auto at = l.move(a.s(), b.num(), y.num(), snap.kind() == Json::Number ? std::clamp(snap.num(), 0.0, 2000.0) : 60);
        if (at) r = Json{{"x", at->x}, {"y", at->y}};
      });
    } else if (name == "resetMap") map([&](LayoutSync &l) { r = l.resetWorld(); });
    else if (name == "setMapSkip") map([&](LayoutSync &l) { r = l.setSkip(a.yes()); });
    else if (name == "setMapWhole") map([&](LayoutSync &l) { r = named && l.setWhole(a.s(), b.yes()); });
    else if (name == "removeFromLayout") map([&](LayoutSync &l) { r = named && l.remove(a.s()); });
    else if (name == "setLayout" || name == "moveKvm" || name == "identifyDisplays") {} // the one device's
    else return false;
    return push(), true;
  }
  // Pair on a device in the list. A phone or tablet connects to us: it's asked to, and its request comes (main.js connectPhoneDev).
  // via: one of its networks, as the list shows them, else the best.
  void pair(const std::string &to, const std::string &via = "") {
    const Json d = seen(to);
#ifdef __APPLE__
    if (several_ && d) return connectTo(d, "");
#endif
    d ? pair(d, via) : dial(to);
  }
  void pair(const Json &d, const std::string &via) {
    if (phone(d)) return invite(d);
    discovery_->clearInvite(d["id"].s());
    Link::Target t;
    t.address = d["address"].s(), t.port = d["port"].i(), t.macName = d["name"].s(), t.id = d["id"].s();
    for (const Json &r : d["routes"].list()) if (!via.empty() && r["address"].is(via)) t.address = t.route = via;
    pairWith(t);
  }
  void reach(const std::string &text) { // an address: who is there is asked first
    if (text.find(':') != std::string::npos || !discovery_) return dial(text);
    std::string to = text;
    while (!to.empty() && uint8_t(to.back()) <= ' ') to.pop_back();
    to.erase(0, to.find_first_not_of(" \t"));
    if (!to.empty()) discovery_->ask(to, [this, to](const Json &d) { d ? pair(d, "") : dial(to); });
  }
  void dial(const std::string &text) { // "address" or "address:port"
    Link::Target t;
    size_t a = text.find_first_not_of(" \t"), e = text.find_last_not_of(" \t\r\n");
    if (a == std::string::npos) return;
    std::string s = text.substr(a, e - a + 1);
    const size_t c = s.find(':');
    t.port = ports::kTcp;
    if (c != std::string::npos) {
      const std::string n = s.substr(c + 1);
      if (n.empty() || n.size() > 5 || n.find_first_not_of("0123456789") != std::string::npos) return;
      t.port = std::stoi(n), s.resize(c);
    }
    if (s.empty() || s.find_first_of(" \t") != std::string::npos || t.port < 1 || t.port > 65535) return;
#ifdef __APPLE__
    // The direct address path bypasses discovery. Use the saved link for this endpoint,
    // just as Connect does for a known host. Another port can be a different computer.
    if (several_) if (const auto link = endpoints_.find(mesh_->hub().links().list(), s, t.port)) {
      const Json &host = link->pairing();
      return connectTo(Json{{"id", host["macId"]}, {"name", host["macName"]}, {"os", host["os"]}, {"address", s}, {"port", t.port}}, s);
    }
#endif
    t.address = t.macName = s;
    pairWith(t);
  }
  void pairWith(const Link::Target &t) { several_ ? void(mesh_->hub().links().startPairing(t)) : void(link_->startPairing(t)); }
  void disconnect() {
    if (several_) return mesh_->hub().disconnect(), push();
    if (server_->current) server_->release();
    else link_->disconnect();
    push();
  }
  void invite(const Json &d) {
    if (guard_) guard_->cancel();
    const std::string id = d["id"].s();
    discovery_->clearInvite(id);
    bool known = false;
    const Json guests = this->guests();
    for (const Json &g : guests.list()) known |= g["id"].is(id);
    if (known) expect(id);
    else invited_ = Json{{"id", id}, {"name", d["name"]}}, invitedUntil_ = loop_.now() + 60000, loop_.after(61000, [this] { push(); });
    log("Asked " + d["name"].s() + " to connect");
    discovery_->invite(d["address"].s());
    if (!known) loop_.after(700, [this, id, at = d["address"].s()] { if (discovery_ && invited_["id"].is(id)) discovery_->invite(at); }); // UDP may drop one
    push();
  }
  Json qrPair() {
    if (qr_.empty() || loop_.now() > qrUntil_) qr_ = randomHex(8), qrUntil_ = loop_.now() + 600000;
    const Json l = addresses();
    if (!port() || l.list().empty()) return Json{{"url", ""}, {"why", l.list().empty() ? "No network" : "Starting…"}};
    std::string at;
    for (size_t k = 0; k < l.list().size() && k < 4; k++) at += (k ? "," : "") + l.at(k).s();
    // Its Tailscale address last: a phone tries each in turn, so the same code pairs away from this network too.
    if (!settings_["net"]["tailscale"].is(false))
      for (const Iface &i : Ifaces::list(true))
        if (tailnet::is(i.address) && i.address.find(':') == std::string::npos && ("," + at + ",").find("," + i.address + ",") == std::string::npos) { at += "," + i.address; break; }
    return Json{{"url", "twindesk://pair?id=" + pagePercent(device_["id"].s(), "-_.*") + "&n=" + pagePercent(device_["name"].s(), "-_.*") + "&a=" + pagePercent(at, "-_.*") + "&p=" + std::to_string(port()) + "&k=" + qr_}, {"until", qrUntil_}};
  }
  void link(const std::string &k) { // about.js LINKS
    static const std::map<std::string, std::string> links{{"portfolio", "https://inukaasith.com"}, {"github", "https://github.com/InukaAsith/TwinDesk"}, {"releases", "https://github.com/InukaAsith/TwinDesk/releases"},
      {"licence", "https://github.com/InukaAsith/TwinDesk/blob/main/LICENSE"}, {"siteDownload", "https://twindesk.org/#download"}, {"siteIphone", "https://twindesk.org/#iphone"}, {"siteAndroid", "https://twindesk.org/#android"}, {"tailscale", "https://tailscale.com/download"}, {"phoneLink", "ms-phone:"}};
    const auto x = links.find(k);
    if (x != links.end()) window_->send("open", Json{{"url", x->second}});
    else if (k == "logs") window_->send("open", Json{{"path", (data_ / "logs").u8string()}});
  }

  // ---- its tray, its start at login, the firewall and its rights (appsystem.cpp) ----

  void system() {
    AppSystem::Hooks h;
    h.self = self(), h.name = name(), h.args = selfArgs();
    h.bin = fs::weakly_canonical(app_ / ".." / "linux-helper" / "bin").u8string();
    h.tcp = ports::of(settings_["app"]).tcp, h.udp = udp_, h.several = several_;
    h.read = [this](const char *file) { return store_.read(file, Json()); };
    h.write = [this](const char *file, const Json &v) { store_.write(file, v); };
    h.picture = [this](const std::string &name) { return picture(name); };
    h.facts = [this](Json f) {
      const KvmInput::Seen &k = kvm_->seen();
      f.set("mode", k.mode == MeshKvm::Driving ? "driving" : k.mode == MeshKvm::Driven ? "driven" : "home");
      f.set("linked", k.linked), f.set("paused", k.paused), f.set("locked", k.locked), f.set("me", device_["name"]);
      f.set("watching", screensNow() && monitor2().screen().watching()), f.set("moved", pcApps_ ? int(pcApps_->moved()) : 0), f.set("rezume", rezume_ ? rezume_->tray() : Json());
      return f;
    };
    h.act = [this](const Json &what) { clicked(what); };
    h.media = [this](const std::string &a) { call("phoneMedia", Json(Json::List{Json{{"a", a}}})); };
    h.helpers = [this] { helper_->stop(), helper_->start(), kvm_->stop(), kvm_->start(); };
    picture(kIcon);
    appSystem_ = std::make_unique<AppSystem>(part(), std::move(h));
    appSystem_->start(), push();
  }
  void clicked(const Json &what) { // in its menu: tray.h says what may come
    const std::string &w = what.at(0).s();
    const Json &a = what.at(1);
    const auto share = [&](auto fn) { fn(sharing()); };
    if (w == "open") open();
    else if (w == "quit") loop_.stop();
    else if (w == "go") open(a.s());
    else if (w == "home") crossing([](auto &x) { x.home(); });
    else if (w == "shared") crossing([&](auto &x) { x.setShared(a.yes()); });
    else if (w == "lock") crossing([&](auto &x) { x.setLocked(a.yes()); });
    else if (w == "set") turn(a.s(), Json{{what.at(2).s().c_str(), what.at(3).yes()}});
    else if (w == "share") share([&](auto &x) { x.setMode(a.yes() ? "last" : "off"); });
    else if (w == "extend") share([&](auto &x) { a.yes() ? x.extend() : x.setMode("off"); });
    else if (w == "mirror") share([&](auto &x) { x.setMode(a.yes() ? "mirror" : "off"); });
    else if (w == "receive") a.yes() ? monitor2().screen().open() : monitor2().screen().close();
    else if (w == "look") discovery_ ? discovery_->probe() : void();
    else if (w == "connect") connect();
    else if (w == "disconnect") guard_->cancel(), disconnect();
    else if (w == "select") call("setActivePeer", Json(Json::List{a}));
    else if (w == "pair") pair(a["id"].s(), ""), open();
    else if (w == "phone") call("connectPhone", Json(Json::List{a["id"]}));
    else if (w == "phone.id") call("connectPhone", Json(Json::List{a}));
    else if (w == "ring") call("deviceDo", Json(Json::List{Json{{"do", "ring"}}}));
    else if (w == "ancs") call("setAncs", Json(Json::List{a}));
    else if (w == "ancs.media") iphone_->media(Json(), a.s());
    else if (w == "rezume.take" || w == "rezume.push") { if (rezume_) rezume_->act(Json{{"a", w.substr(7)}}); }
    else if (w == "shelf") shelf_ ? shelf_->show("recent") : void();
    else if (w == "update") updates_->showModal();
    else if (w == "windows.back" && pcApps_) pcApps_->bringBack();
    else missing("tray: " + w);
    push();
  }

  static constexpr int kFilesAwake = 1, kPluginsAwake = 9;
  static constexpr const char *kIcon = kWin ? "window.ico" : kMac ? "logo-own.png" : "icon.png";
  std::map<std::string, std::string> pictures_;
  static constexpr const char *kBlue = "#0a84ff";
#ifdef __APPLE__
  mac::Settings macSettings_;
  mac::Endpoints endpoints_;
  std::shared_ptr<bool> dropsAlive_ = std::make_shared<bool>(true);
  Json permissions_{std::initializer_list<std::pair<std::string, Json>>{}};
  std::unique_ptr<mac::CrossAnim> macCross_;
  Json universal_; // true: allowed, false: turned off
  std::string at_; // this Mac's addresses, as last looked at
  std::unique_ptr<mac::ViewerInput> macInput_, webInput_; // … of web devices
  std::unique_ptr<mac::VirtualDisplay> macVirtual_;
  std::unique_ptr<mac::ExtraDisplays> macExtras_;
  std::unique_ptr<mac::Dock> macDock_;
  std::unique_ptr<mac::Spaces> spaces_;
  int headlessTries_ = 0;
  Json sendPick_ = Json::List{};       // Finder's Send with TwinDesk, several devices
  int sendAsk_ = 0;
  std::vector<std::string> links_; // macshare://…, come before all was up
  bool staleLooked_ = false;
  std::string logo_; // the Dock's
  std::string linkApp_;            // an app of the other computer, till it's connected
  int64_t linkUntil_ = 0;
#endif
  Loop &loop_;
#ifndef _WIN32
  int trim_ = 0;
#endif
#ifdef __APPLE__
  host::Tools finder_{loop_};
#endif
  const fs::path app_, data_;
  const Store store_;
  const bool several_, hidden_; // several_: Multi-device is on
  const Json args_; // what we were started with
  std::unique_ptr<AppHand> hand_;
  Json phoneLink_; // sms: or tel:, for the page once it's there
  std::unique_ptr<AppLog> log_;
  std::unique_ptr<Watchdog> watchdog_; // goes before the log
  std::string downloads_, desktop_, version_, hostError_, token_, go_, qr_, helperFile_;
  Json base_, settings_, device_, sys_, bounds_, invited_;
  std::set<std::string> told_;
  int ids_ = 0, win_ = 0, pushing_ = 0, udp_ = 0;
  bool one_ = false; // everything through one port: as it was at the start
  int64_t invitedUntil_ = 0, qrUntil_ = 0, crashed_ = 0;
  bool loaded_ = false, shown_ = false, maximized_ = false, minimized_ = false, again_ = false, stopping_ = false;
  bool missingMainTold_ = false;
  RoleSwap in_, out_;
  std::unique_ptr<WindowPipe> window_;
  std::unique_ptr<Pages> pages_;
  std::unique_ptr<AppHud> hud_;
  std::shared_ptr<TextField> field_; // made when a phone first asks
  std::unique_ptr<Wallpaper> paper_;
  std::unique_ptr<AppProgress> moving_;
  std::unique_ptr<AppFlick> flick_;
  std::unique_ptr<AppShelf> shelf_;
  Words words_;
  std::unique_ptr<AppSystem> appSystem_;
  std::unique_ptr<AppRemote> remote_;
  std::unique_ptr<AppWeb> web_;
  std::unique_ptr<AppPlugins> plug_;
  std::unique_ptr<AppCam> cam_;
  std::unique_ptr<PhonePhoto> photo_;
  std::map<std::string, Json> infos_; // each phone's phone.info
  std::unique_ptr<DriveHost> drive_; // File Sharing's Drive and shared folders
  Json skins_ = Json::List{}; // the themes plugins brought
  std::unique_ptr<Quiet> quiet_;
  std::unique_ptr<FileBox> box_; // the server's connections are on its thread
  std::unique_ptr<Helper> helper_;
  std::unique_ptr<AppFullKvm> fullKvm_; // that edition only. After the crossing, whose helper it makes
  std::unique_ptr<KvmInput> kvm_;
  KvmInput::State known_; // what it was told
  int64_t takenAt_ = 0; // when the other computer said it drives us
  uint64_t drags_ = 0;
  std::shared_ptr<KvmInput::Line> line_;
  uint32_t padLane_ = 0; // the session's lane, by its id
  std::map<std::string, Lane::Pulse> pulses_; // each session's lane
  LanePtr lane_; // offered to laneOf_, until it's connected
  std::string laneOf_;
  std::unique_ptr<RemoteInput> input_;
  std::unique_ptr<AppSeveral> mesh_; // several: in place of server_, pairing_ and link_
  std::string hubPhone_, inputFrom_, takenBy_, knownSum_; // the phone whose calls and messages these are; whose hand is on our screen
  std::map<std::string, bool> meshes_; // it speaks the mesh
  std::map<std::string, std::shared_ptr<KvmInput::Line>> lines_;
  int lineTimer_ = 0;
  std::unique_ptr<Server> server_;
  std::unique_ptr<HomeRelay> relay_; // one device at a time has it
  std::unique_ptr<Pairing> pairing_;
#ifdef __APPLE__
  using OneLink = mac::OneLink;
  Json connect_; // what Connect said last (mac/connect-plan.js)
#else
  using OneLink = Link;
#endif
  std::unique_ptr<OneLink> link_;
  Peer there_; // what its welcome said
  LanePtr dialled_; // in our hello
  std::string screenProgram_, soundProgram_;
  bool webAsked_ = false; // which monitors there are, for TwinDesk Web
  std::function<void(std::function<void(std::string, std::string)>)> playsToo_; // this computer's sound, for its screen
  std::function<void()> playsNoMore_;
  std::unique_ptr<ScreenSet> set_; // with several devices
  mutable std::string first_; // whose screen the first Monitor 2 shows
  std::vector<std::pair<std::string, std::string>> placed_; // screens_' key, and our monitor
#ifdef __linux__
  std::unique_ptr<Vdd> vdd_; // Extend's
#else
  std::unique_ptr<VddWin> vdd_; // Extend's, and the added ones
#endif
  bool webExtends_ = false; // it's a web device's
  [[maybe_unused]] bool vddLooked_ = false, quickWifi_ = false;
  std::string toldScreens_; // tellScreens()
  std::map<std::string, std::unique_ptr<Screens>> screens_; // by device; one at a time: ""
  std::unique_ptr<Board> board_;
  std::unique_ptr<ClipOne> clip_;
  std::unique_ptr<Clip> clipAll_; // several
  std::unique_ptr<FileManager> fm_; // Linux
  std::unique_ptr<FileClip> fclip_;
  std::shared_ptr<FileKeys> fileKeys_ = std::make_shared<FileKeys>(false); // input's thread's, once that runs
  int pluginsAwake_ = 0, shotsKept_ = 0;
  std::unique_ptr<Program> opening_; // a Mac's launcher, for a trackpad's gesture
  std::unique_ptr<Program> shooting_; // Wayland's tool, for a plugin
  Json crossAnim_;                    // a plugin's
  bool screenLocked_ = false;
  std::map<std::string, std::function<void()>> grabbed_; // shortcuts the system gives us, and what each does
  std::set<std::string> refused_;
  HomeKeys jumpKeys_, lockKeys_;
  Json audio_; // settings.audio, as Sound writes in it
  std::unique_ptr<Loopback> loopback_; // Linux
  std::unique_ptr<SoundLocal> local_;
  std::unique_ptr<plug::Watcher> layoutWatch_; // multi.json
  int layoutSoon_ = 0;
  std::unique_ptr<AppMic> mic_; // Audio › Microphone
  TailTurn tail_{{[this] { return !settings_["net"]["tailscale"].is(false); }, [] {
    std::vector<std::string> l;
    for (const Iface &i : Ifaces::list()) l.push_back(i.address);
    return l;
  }, [this](const std::string &x) { log(x); }}}; // a phone over Tailscale: its relay
  std::unique_ptr<OwnSound> ownSound_; // this computer's sound on more of its speakers
  std::unique_ptr<Child> ownProgram_;
  std::vector<std::function<void(const Json &)>> speakersAsked_;
  std::unique_ptr<BtPlug> btPlug_; // Linux
  std::unique_ptr<BtAudio> bt_;
  std::string btFrom_;
  Json offAtStart_ = Json::List{}; // modules
  bool hwAtStart_ = true, unseen_ = false;
  int recording_ = 0, recordTimer_ = 0;
  std::unique_ptr<Sound> sound_;
  std::unique_ptr<SoundMesh> soundAll_; // several
  std::map<std::string, std::unique_ptr<Child>> tdsound_; // a program for each Sound
  std::map<std::string, int> idle_;
  std::unique_ptr<Discovery> discovery_;
  std::unique_ptr<Safe> safe_;
  std::unique_ptr<DeckHere> deckHere_;
  std::unique_ptr<Deck> deck_; // the session's
  std::map<std::string, std::unique_ptr<Deck>> decks_; // several
  std::unique_ptr<AppNotifs> notifs_;
  std::unique_ptr<Safe> historySafe_; // its thread's: the keychain may ask
  std::unique_ptr<HistoryKeeper> history_;
  std::unique_ptr<Chats> chats_;
  std::unique_ptr<AppNear> near_;
  std::unique_ptr<AppCallWin> callwin_; // a phone's call
  std::unique_ptr<AppIphone> iphone_;
  int64_t dropSaid_ = -100000; // when "Drop {file} …" was shown
  // A phone's screen, apps and wireless debugging, and the mouse on it. One at a time: one, for whoever comes.
  std::shared_ptr<AppAndroid::Shared> adb_;
  std::unique_ptr<AppCable> cable_;
  std::unique_ptr<PhoneMount> mount_;
  std::unique_ptr<AppTools> tools_;
  std::unique_ptr<AppGuard> guard_;
#ifdef __APPLE__
  using PcApps = mac::OwnApps;
#else
  using PcApps = AppPcApps;
#endif
  std::unique_ptr<PcApps> pcApps_;
  std::unique_ptr<Disk> macDisk_;
  std::map<std::string, std::unique_ptr<AppMacApps>> macApps_; // by device; "": the one there is
  std::pair<std::string, int64_t> pendingMacApp_; // and until when
  std::unique_ptr<AppPeerApps> peerApps_;
  std::unique_ptr<AppReZume> rezume_;
  std::unique_ptr<AppPlays> plays_;
  std::unique_ptr<AppWake> wake_;
  std::unique_ptr<AppMeshMgr> managers_; // several
  std::unique_ptr<AppSysApps> sysApps_;
  std::vector<std::unique_ptr<OnePhone>> phones_;
  std::map<std::string, int> came_; // the connected phones, by when
  int coming_ = 0, connectTimer_ = 0;
  Json connecting_; // the one that was asked
  std::string phoneSays_;
  std::shared_ptr<std::map<std::string, KvmInput::Options::Bridge>> hands_; // several: by phone, on input's thread
  Loop *handLoop_ = nullptr;
  KvmInput::Options::Bridge handBack_;
  std::unique_ptr<AppPhone> hub_; // a phone's calls, messages, photos and files
  std::string noCalls_; // Windows said it: no calls here, until TwinDesk starts again
  std::shared_ptr<KvmInput::Line> bleLine_; // Bluetooth's pipe
  std::unique_ptr<DevLocal> ours_; // Overview's controls: this computer's, and the other's
  std::unique_ptr<DevCtl> ctl_;
  std::unique_ptr<DevCtlSet> ctlAll_; // several
  std::unique_ptr<Perf> perf_; // from the first ask
  int ringNote_ = 0;
  bool front_ = false;
  std::unique_ptr<AppPairs> pairs_;
  std::map<std::string, int> heard_; // several: the sound of each one's pair, as it was applied
  std::unique_ptr<AppDebug> debug_; // several
  std::unique_ptr<AppApi> api_;
  std::unique_ptr<Updates> updates_;
  SelfUpdate *putIn_ = nullptr; // updates_'s
  std::string next_; // the program an update put in: started once we've ended
  std::unique_ptr<LinkStats> stats_; // a developer's
  std::unique_ptr<Fetch> asking_; // for it: one at a time
  int updateNote_ = 0;
  bool showUpdate_ = false;
};

int start(const std::vector<std::string> &args) {
  // A plugin's script runs in this program too, started again (plugrun.h), and so do the AI bridge and the command line.
  if (const char *node = std::getenv("ELECTRON_RUN_AS_NODE"); node && std::string(node) == "1") return td::plug::runFile(args);
#ifdef _WIN32
  leaveConsole();
#endif
  if (!args.empty() && args[0] == "plugin") return td::plug::runScript();
  const std::string from = Watchdog::cameFrom(); // the stuck one before is gone
  std::string app;
  fs::path data;
  bool hidden = false;
  Json rest = Json::List{};
  for (const std::string &a : args) {
    if (a.rfind("--user-data-dir=", 0) == 0) data = fs::u8path(a.substr(16));
    else if (a == "--hidden" || a.rfind("--mac-app=", 0) == 0 || (kWin && a.rfind("--phone-app=", 0) == 0)) hidden = true, rest.push(a);
    else if (app.empty() && !a.empty() && a[0] != '-') app = a;
    else rest.push(a);
  }
  if (app.empty()) throw std::runtime_error("twindesk-engine <app folder>, started by the window");
  std::error_code e;
  gRelease = fs::exists(fs::u8path(app) / ".." / "release", e);
  if (data.empty()) data = dataFolder();
  Loop loop;
  App a(loop, fs::u8path(app), data, hidden, rest);
  try {
    return a.run(from);
  } catch (const std::exception &e) {
    a.crashed(e.what());
    throw;
  }
}

} // namespace

#ifdef _WIN32
int wmain(int argc, wchar_t **argv) try {
  std::vector<std::string> args;
  for (int k = 1; k < argc; k++) args.push_back(narrow(argv[k]));
  return start(args);
#else
int main(int argc, char **argv) try {
  return start({argv + 1, argv + argc});
#endif
} catch (const std::exception &e) {
  std::cerr << "TwinDesk can't start: " << e.what() << std::endl;
  return 1;
}
