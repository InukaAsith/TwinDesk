// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apppcapps.h"
#include "desktopapps.h"
#include "js.h"
#include "jstext.h"
#include "places.h"
#include "screens.h"
#include <cmath>
#include <fstream>

namespace td {
namespace fs = std::filesystem;
using apps::AppWindows;
using apps::KdeMoves;

namespace {
#ifdef _WIN32
constexpr auto kSystem = AppWindows::Windows;
#else
constexpr auto kSystem = AppWindows::Linux;
#endif
const Json kNothing(std::initializer_list<std::pair<std::string, Json>>{});

std::string env(const char *name) {
  const char *v = getenv(name);
  return v ? v : "";
}
double round(double v) { return std::floor(v + 0.5); }

// Its parent and its program's name.
std::pair<apps::Id, std::string> process(apps::Id pid) {
#ifdef __linux__
  const std::string at = "/proc/" + std::to_string(int64_t(pid));
  std::ifstream f(at + "/stat");
  const std::string s((std::istreambuf_iterator<char>(f)), {});
  const size_t open = s.find('('), close = s.rfind(')');
  if (open == std::string::npos || close == std::string::npos) return {0, ""};
  int parent = 0;
  if (sscanf(s.c_str() + close + 1, " %*c %d", &parent) != 1) parent = 0;
  std::error_code e;
  const fs::path exe = fs::read_symlink(at + "/exe", e);
  return {apps::Id(parent), js::lower(e ? s.substr(open + 1, close - open - 1) : exe.filename().string())};
#else
  return {pid * 0, ""};
#endif
}

#ifdef _WIN32
// Known folders in the Start menu's AppIDs of desktop apps.
std::string folder(const std::string &id) {
  const std::string windows = env("SystemRoot").empty() ? "C:\\Windows" : env("SystemRoot");
  if (id == "{6D809377-6AF0-444B-8957-A3773F02200E}") return env("ProgramW6432").empty() ? env("ProgramFiles") : env("ProgramW6432");
  if (id == "{905E63B6-C1BF-494E-B29C-65B732D3D21A}") return env("ProgramFiles");
  if (id == "{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}") return env("ProgramFiles(x86)");
  if (id == "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}") return windows + "\\System32";
  if (id == "{F38BF404-1D43-42F2-9305-67DE0B28FC23}") return env("SystemRoot");
  if (id == "{D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27}") return windows + "\\SysWOW64";
  return "";
}
#endif
} // namespace

AppPcApps::AppPcApps(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)), wayland_(kSystem == AppWindows::Linux && env("XDG_SESSION_TYPE") == "wayland"), disk_(p_.loop) {
  kde();
  if (!h_.several) {
    unit("");
    return;
  }
  apps::MeshMoves::Hooks m;
  m.selected = h_.selected, m.select = h_.select;
  moves_ = std::make_unique<apps::MeshMoves>(std::move(m));
}

AppPcApps::~AppPcApps() {
  *alive_ = false;
  shutdown();
  units_.clear(); // KDE's outlives them
}

// Only in the Full KVM edition, where KDE's own capture was built with it.
void AppPcApps::kde() {
#ifdef __linux__
  const fs::path here = p_.app / "kde", capture = here / "kde-capture";
  std::error_code e;
  const Json &off = p_.settings()["modules"]["off"];
  if (std::any_of(off.list().begin(), off.list().end(), [](const Json &x) { return x.is("fullkvm"); }) || env("TWINDESK_NO_FULLKVM") == "1" ||
      !fs::exists(p_.app / ".." / "shared" / "fullkvm" / "svc-link.js", e) || !fs::exists(capture, e) || !KdeMoves::eligible(env("XDG_SESSION_TYPE"), env("XDG_CURRENT_DESKTOP"))) return;
  KdeMoves::Hooks k;
  const std::string folder = fs::weakly_canonical(here, e).u8string(), binary = fs::weakly_canonical(capture, e).u8string();
  k.settings = p_.settings;
  k.kvm = [this] {
    const KvmInput::Seen &s = h_.input->seen();
    KdeMoves::Kvm x;
    x.mode = s.mode == MeshKvm::Home ? "home" : s.mode == MeshKvm::Driving ? "driving" : "driven";
    x.partner = h_.several ? s.partner : "", x.locked = s.locked, x.keyboardOnly = s.keyboardOnly;
    x.keyboard = js::truthy(p_.settings()["kvm"]["keyboard"]);
    return x;
  };
  k.cross = [this](const std::string &side, double offset, std::function<void(std::optional<apps::Crossing>)> done) { h_.input->windowTo(side, offset, std::move(done)); };
  k.go = [this](const std::string &side, double offset, std::function<void(bool)> done) { h_.input->windowGo(side, offset, std::move(done)); };
  k.helper = [this] { return p_.helper.error().empty(); };
  k.apps = [this](const std::string &id) -> AppWindows * {
    Unit *const u = there(h_.several ? id : "");
    return u ? u->apps.get() : nullptr;
  };
  k.ours = [this](double pid) { return h_.ours && h_.ours(int(pid)); };
  k.returnFocused = [this](const std::string &id) { return h_.returnFocused && h_.returnFocused(id); };
  k.bridge = [this, folder](KdeMoves::Line said, KdeMoves::Line closed) { return apps::kde::bridge(p_.loop, folder, std::move(said), std::move(closed)); };
  k.check = [this](const std::string &b, std::function<void(const std::string &, const std::string &)> done) { apps::kde::check(p_.loop, b, std::move(done)); };
  k.component = [this, folder](const std::string &action, std::function<void(const std::string &, const Json &)> done) { apps::kde::component(p_.loop, folder, action, std::move(done)); };
  k.changed = p_.push, k.log = p_.log;
  kde_ = std::make_unique<KdeMoves>(p_.loop, binary, std::move(k));
  if (js::truthy(p_.settings()["pcApps"]["moveWindows"])) p_.loop.after(0, [this, alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) kde_->act("check"); }); // off: the pages ask when they show it
#endif
}

AppPcApps::Unit *AppPcApps::there(const std::string &id) const {
  const auto x = units_.find(id);
  return x == units_.end() ? nullptr : x->second.get();
}
AppPcApps::Unit *AppPcApps::selected() const { return there(h_.several ? h_.selected() : ""); }
AppPcApps::Unit &AppPcApps::unit(const std::string &id) {
  if (Unit *const u = there(id)) return *u;
  auto u = std::make_unique<Unit>();
  u->id = id;
  RemoteInput::Hooks r;
  r.allowed = [this] { return js::truthy(p_.settings()["pcScreen"]["input"]) && home(); };
  r.swap = [this, id] {
    const auto c = h_.peer(id);
    return c && c->os == "mac" && js::truthy(p_.settings()["keys"]["swapCtrlCmd"]);
  };
  r.helper = [this](const std::string &cmd, const Json &a) { h_.input->helper(cmd, a); };
  u->input = std::make_unique<RemoteInput>(std::move(r));
  Unit &x = *(units_[id] = std::move(u));
  x.apps = std::make_unique<AppWindows>(p_.loop, kSystem, wayland_, hooks(id));
  x.apps->helperReady(); // it may have been for long
  return x;
}

AppWindows::Hooks AppPcApps::hooks(const std::string &id) {
  AppWindows::Hooks w;
  // Asking for windows and icons never waits in the crossing's helper, nor it for them. What moves a window or presses in it goes
  // the crossing's way, in the order it came.
  w.request = [this](const std::string &cmd, Json a, std::function<void(const std::string &, const Json &)> done) { p_.helper.request(cmd, std::move(a), std::move(done)); };
  w.helper = [this](const char *cmd, Json a) { h_.input->helper(cmd, std::move(a)); };
  w.send = [this, id](const Json &m) { h_.send(id, m); };
  w.connected = [this, id] { return !over_ && h_.peer(id).has_value(); };
  w.bluetooth = [this, id] {
    const auto c = h_.peer(id);
    return c && c->ble;
  };
  w.allowed = [this, id] { return may(id); };
  w.inputAllowed = [this] { return home(); };
  w.settings = p_.settings;
  w.list = [this](apps::Done done) { list(std::move(done)); };
#ifdef __linux__
  w.icon = [this](const Json &app, std::function<void(const std::string &)> done) {
    disk_.run([app, done = std::move(done)]() -> std::function<void()> { return [done, icon = desktopapps::icon(app, 128)] { done(icon); }; });
  };
  w.launch = [this](const Json &app, apps::Done done) {
    disk_.run([app, done = std::move(done)]() -> std::function<void()> {
      Json started;
      const std::string why = desktopapps::launch(app, &started);
      return [done, why, started] { done(why, started); };
    });
  };
#elif defined(_WIN32)
  w.launch = [this](const Json &app, apps::Done done) {
    const std::string windows = env("SystemRoot").empty() ? "C:\\Windows" : env("SystemRoot");
    disk_.run([command = std::vector<std::string>{windows + "\\explorer.exe", "shell:AppsFolder\\" + app["id"].s()}, done = std::move(done)]() -> std::function<void()> {
      const bool ok = Program::alone(command);
      return [done, ok] { done(ok ? "" : "Explorer couldn’t be started", kNothing); };
    });
  };
#endif
  w.process = process;
  w.area = [this](const Json &x) { return area(x); };
  w.cursor = [this] { return cursor_; };
  w.fps = [this, id] {
    ScreenDisplay first;
    for (const ScreenDisplay &d : h_.screens(id).displays()) if (d.primary || first.id.empty()) first = d;
    return double(PcScreen::fps(first, p_.settings()["pcScreen"]["fps"].i()));
  };
  w.start = [this, id](const Json &o) { return h_.screens(id).window(o); };
  w.stop = [this, id](int session) { h_.screens(id).windowStop(session); };
  w.inset = [this, id](int session, const Json &i) { h_.screens(id).windowInset(session, i); };
  w.geometry = [this, id](int session, const Json &i) { h_.screens(id).windowGeometry(session, i); };
  w.input = [this, id](const Json &m, std::function<void(double, double)> move, std::function<void()> raise, bool force) {
    RemoteInput::Where at;
    at.move = std::move(move), at.before = std::move(raise);
    if (Unit *const u = there(id)) u->input->handle(m, at, force);
  };
  w.release = [this, id] { if (Unit *const u = there(id)) u->input->release(); };
  w.changed = [this] { if (!over_) p_.push(); };
  w.kde = kde_.get();
  w.device = [id] { return id; };
  return w;
}

// "Let {name} open my apps": its own pair with several devices, else the setting.
bool AppPcApps::may(const std::string &id) const { return h_.several ? p_.may && p_.may(id, "apps", true) : js::truthy(p_.settings()["pcApps"]["allow"]); }

void AppPcApps::list(std::function<void(const std::string &, const Json &)> done) {
#ifdef __linux__
  disk_.run([done = std::move(done)]() -> std::function<void()> { return [done, l = desktopapps::list()] { done("", l); }; });
#elif defined(_WIN32)
  listing_.push_back(std::move(done));
  if (lister_) return;
  const std::string windows = env("SystemRoot").empty() ? "C:\\Windows" : env("SystemRoot");
  std::error_code e;
  Program::Options o;
  o.ms = 60000, o.most = 4 * 1024 * 1024;
  lister_ = std::make_unique<Program>(p_.loop, std::vector<std::string>{windows + "\\System32\\WindowsPowerShell\\v1.0\\powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
    fs::weakly_canonical(p_.app / ".." / "windows" / "scripts" / "pcapps-list.ps1", e).u8string()}, std::move(o), [this](const Program::Result &r) {
    const auto all = std::exchange(listing_, {});
    const std::string text = js::trim(r.out);
    Json raw = Json::List{};
    const bool ok = r.code == 0 && (text.empty() || Json::parse(text, raw));
    const Json l = ok ? apps::startApps(raw, folder) : Json();
    std::string why = ok ? "" : js::trim(r.err);
    why = why.substr(0, why.find('\n'));
    if (!ok && why.empty()) why = "it didn’t answer";
    for (const auto &f : all) f(why, l);
    p_.loop.post([this, alive = std::weak_ptr<bool>(alive_)] { // not inside its own call
      if (alive.expired()) return;
      lister_.reset();
      if (listing_.empty()) return;
      auto next = std::move(listing_.back());
      listing_.pop_back();
      list(std::move(next));
    });
  });
#else
  done("", Json::List{});
#endif
}

// The work area of the monitor a window is on, in its pixels: its copy over there never grows past it.
Json AppPcApps::area(const Json &w) const {
  const Json &all = p_.system()["displays"];
  const Json *best = nullptr;
  double most = 0;
  for (const Json &d : all.list()) {
    const Json &n = d["native"];
    const double x = std::min(w["x"].num() + std::max(1.0, w["w"].num()), n["x"].num() + n["width"].num()) - std::max(w["x"].num(), n["x"].num()),
                 y = std::min(w["y"].num() + std::max(1.0, w["h"].num()), n["y"].num() + n["height"].num()) - std::max(w["y"].num(), n["y"].num());
    if (x > 0 && y > 0 && x * y > most) most = x * y, best = &d;
  }
  if (!best) for (const Json &d : all.list()) if (!best || d["primary"].yes()) best = &d;
  if (!best) return Json();
  const double k = (*best)["scaleFactor"].num(1);
  return Json{{"maxW", round((*best)["workArea"]["width"].num() * k)}, {"maxH", round((*best)["workArea"]["height"].num() * k)}};
}
std::pair<double, double> AppPcApps::pixels(double x, double y) const {
  const Json *at = nullptr;
  for (const Json &d : p_.system()["displays"].list()) {
    const Json &b = d["bounds"];
    if (x >= b["x"].num() && y >= b["y"].num() && x < b["x"].num() + b["width"].num() && y < b["y"].num() + b["height"].num()) at = &d;
  }
  if (!at) return {x, y};
  const double k = (*at)["scaleFactor"].num(1);
  return {round((*at)["native"]["x"].num() + (x - (*at)["bounds"]["x"].num()) * k), round((*at)["native"]["y"].num() + (y - (*at)["bounds"]["y"].num()) * k)};
}

void AppPcApps::welcome(const std::string &id) { unit(id).apps->welcome(); }
void AppPcApps::closed(const std::string &id) {
  if (moves_) moves_->closed(id);
  if (Unit *const u = there(id)) u->apps->closed();
}
bool AppPcApps::message(const Json &m, const std::string &id) {
  const std::string &t = m["t"].s();
  if (t.compare(0, 4, "papp") != 0 && t.compare(0, 3, "in.") != 0) return false;
  if (moves_ && t == "papp.policy") moves_->policy(id, m);
  if (t != "papp.return") return unit(id).apps->message(m);
  // Dragged back: it goes where the pointer is, which the window's program knows.
  p_.window.call("cursor", kNothing, [this, m, id, alive = std::weak_ptr<bool>(alive_)](const Json &c) {
    if (alive.expired() || over_) return;
    cursor_ = pixels(c["x"].num(), c["y"].num());
    if (Unit *const u = there(id)) u->apps->message(m);
  });
  return true;
}
void AppPcApps::helperSaid(const std::string &name) {
  if (name == "winShown") for (const auto &[id, u] : units_) u->apps->shown();
}
void AppPcApps::helperReady() {
  for (const auto &[id, u] : units_) u->apps->helperReady();
}
void AppPcApps::windowState(const std::string &id, int session, const std::string &status, const std::string &error) {
  if (status == "failed" || status == "ended") p_.log("[apps] a window's picture " + status + (error.empty() ? "" : ": " + error));
  if (Unit *const u = there(id)) u->apps->state(session, status, error);
}

void AppPcApps::moveWindow(const Json &m, const std::string &to) {
  const double wid = kvmpart::number(m["moving"]);
  if (!wid || (h_.returnWindow && h_.returnWindow(wid)) || !js::truthy(p_.settings()["pcApps"]["moveWindows"])) return;
  // Several devices: to the one the pointer went to, selected first, with what that one said about taking windows.
  Unit *const u = there(h_.several ? to : "");
  if (!u || (moves_ && !moves_->ready(to, [u](bool v) { u->apps->accept(v); }))) return;
  std::optional<std::pair<double, double>> from;
  if (m.has("fromX")) from = std::pair(kvmpart::number(m["fromX"]), kvmpart::number(m["fromY"]));
  u->apps->moveOut(wid, from, [this, alive = std::weak_ptr<bool>(alive_)](bool ok) {
    if (!ok && !alive.expired()) p_.log("[apps] window not moved: Move windows is off on the other computer, or it can’t go (Bluetooth, gone, already there)");
  });
}

void AppPcApps::power(const std::string &what) {
  if (!kde_) return;
  if (what == "lock-screen" || what == "suspend") kde_->suspend(true);
  else if (what == "unlock-screen" || what == "resume") kde_->suspend(false);
}

void AppPcApps::allowed() {
  for (const auto &[id, u] : units_) u->apps->apply();
}
void AppPcApps::changed(const std::string &section) {
  if (section == "pcApps") allowed();
  if (section == "pcApps" || (section == "pcScreen" && !js::truthy(p_.settings()["pcScreen"]["input"]))) for (const auto &[id, u] : units_) u->input->release();
}
bool AppPcApps::waits(const std::string &name, const Json &a, std::function<void(const Json &)> answer) {
  if (name == "kwinComponent") {
    if (kde_ && a.kind() == Json::String) kde_->act(a.s());
    return answer(Json()), true;
  }
  if (name != "ownApps") return false;
  Unit *u = selected(); // any of them knows this computer's
  if (!u && !units_.empty()) u = units_.begin()->second.get();
  if (!u) return answer(Json::List{}), true;
  u->apps->own([answer = std::move(answer)](const std::string &, const Json &l) { answer(l.kind() == Json::Array ? l : Json(Json::List{})); });
  return true;
}
void AppPcApps::bringBack() {
  for (const auto &[id, u] : units_) u->apps->bringBack();
}
bool AppPcApps::adopt(const std::string &app) {
  Unit *const u = selected();
  return u && u->apps->adopt(app);
}
void AppPcApps::unadopt(const std::string &app) {
  for (const auto &[id, u] : units_) u->apps->unadopt(app);
}
size_t AppPcApps::moved() const {
  size_t n = 0;
  for (const auto &[id, u] : units_) n += u->apps->moved();
  return n;
}
Json AppPcApps::view() const {
  Json o(std::initializer_list<std::pair<std::string, Json>>{});
  if (const Unit *const u = selected()) o = u->apps->view();
  else {
    const Json &s = p_.settings()["pcApps"];
    if (kSystem == AppWindows::Linux) o.set("wayland", wayland_);
    for (const char *k : {"allow", "macAccepts"}) o.set(k, false);
    for (const char *k : {"open", "streaming", "moved"}) o.set(k, 0);
    o.set("moveWindows", s["moveWindows"]), o.set("moveKey", s["moveKey"]), o.set("hidden", s["hidden"].kind() == Json::Array ? s["hidden"] : Json(Json::List{})), o.set("message", "");
  }
  if (h_.several) {
    int streaming = 0;
    for (const auto &[id, u] : units_) streaming += u->apps->view()["streaming"].i();
    o.set("moved", int(moved())), o.set("streaming", streaming);
  }
  if (kSystem == AppWindows::Linux) {
    o.set("kdeMoves", kde_ && kde_->ready());
    if (kde_) o.set("kwin", kde_->view());
    o.set("kdeError", kde_ ? kde_->error() : "");
  }
  return o;
}

void AppPcApps::shutdown() {
  if (std::exchange(over_, true)) return;
  for (const auto &[id, u] : units_) u->apps->shutdown();
  if (kde_) kde_->quit();
}

} // namespace td
