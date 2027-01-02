// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appsystem.h"
#include "js.h"
#include "png.h"
#ifdef _WIN32
#include "windows/text.h"
#endif

namespace td {

namespace {
#ifdef _WIN32
constexpr bool kWin = true, kMac = false;
std::string program() { // which one listens: the firewall's rules are for it
  std::wstring b(32768, 0);
  b.resize(GetModuleFileNameW(nullptr, b.data(), DWORD(b.size())));
  return narrow(b);
}
// The taskbar follows "Windows mode", not the apps' light/dark.
bool lightBar() {
  DWORD v = 0, n = sizeof v;
  return RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"SystemUsesLightTheme", RRF_RT_REG_DWORD, nullptr, &v, &n) == ERROR_SUCCESS && v == 1;
}
#elif defined(__APPLE__)
constexpr bool kWin = false, kMac = true;
// mac/login.js: the app itself, in the menu bar only; its own LaunchAgent beside a TwinDesk that's installed.
std::string entry(const std::string &name) {
  std::string f = startlogin::Mac::file(), n;
  for (const char c : name) n += c == ' ' ? '-' : char(tolower(uint8_t(c)));
  return f.substr(0, f.rfind('/') + 1) + "org.macshare.mac." + n + ".plist";
}
startlogin::Command starts(const std::string &self, const Json &args) {
  startlogin::Command c{self};
  for (const Json &a : args.list()) c.push_back(a.s());
  return c.push_back("--hidden"), c;
}
#else
constexpr bool kWin = false, kMac = false;
// Beside a TwinDesk that's installed: its entry stays its own.
std::string entry(const std::string &name) {
  std::string f = startlogin::Linux::file(), n;
  for (const char c : name) n += c == ' ' ? '-' : char(tolower(uint8_t(c)));
  return f.substr(0, f.rfind('/') + 1) + n + ".desktop";
}
startlogin::Command starts(const std::string &self, const Json &args) {
  startlogin::Command c = startlogin::command(self);
  if (c[0] == self) for (const Json &a : args.list()) c.insert(c.end() - 1, a.s());
  return c;
}
#endif
} // namespace

AppSystem::AppSystem(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)),
  words_((p_.app / ".." / "shared" / "lang").u8string(), Words::pick(p_.settings()["ui"]["language"].s(), p_.system()["locale"].s()))
#ifndef _WIN32
  , login_(entry(h_.name), starts(h_.self, h_.args))
#endif
{
  Firewall::Hooks f;
  f.tcp = h_.tcp, f.udp = h_.udp;
  f.change = [this] { p_.push(); };
#ifdef _WIN32
  f.ps = ps::real(p_.loop), f.exe = program();
  f.scripts = std::filesystem::weakly_canonical(p_.app / "scripts").u8string();
#elif defined(__linux__)
  f.run = runner(p_.loop);
  f.kept = [this] { return h_.read("firewall.json"); };
  f.keep = [this](const Json &v) { h_.write("firewall.json", v); };
  std::error_code e;
  f.nixos = std::filesystem::exists("/etc/NIXOS", e);
  input_ = std::make_unique<InputAccess>(runner(p_.loop), h_.bin);
#endif
  firewall_ = std::make_unique<Firewall>(p_.loop, std::move(f));
}

std::function<std::vector<std::string>()> AppSystem::command(const std::string &helper) {
#ifdef __linux__
  return [helper, a = std::make_shared<InputAccess>(nullptr, helper.substr(0, helper.rfind('/')))] { return std::vector<std::string>{a->helper(helper)}; };
#else
  return [helper] { return std::vector<std::string>{helper}; };
#endif
}
std::function<std::string()> AppSystem::canRun([[maybe_unused]] const std::string &helper) {
#ifdef __linux__
  return [a = std::make_shared<InputAccess>(nullptr, helper.substr(0, helper.rfind('/')))] { return a->blocker(); };
#else
  return nullptr;
#endif
}

void AppSystem::start() {
#ifdef __linux__
  login_.refresh(), startup_ = login_.on();
  if (const std::string n = input_->note(); !n.empty()) p_.log("[helper] " + n);
#elif defined(_WIN32)
  light_ = lightBar();
#else
  startup_ = login_.on();
  if (const bool on = p_.settings()["app"]["openAtLogin"].yes(); on != startup_ && !h_.self.empty()) login(on); // a copy that moved: set again
#ifdef __APPLE__
  else if (on) oldLogin(); // the login item of a TwinDesk before the LaunchAgent
#endif
#endif
  connected_ = false, icon();
  for (const char *c : {"", "-connected"}) if (kWin) image(tray::icon(p_.settings()["ui"]["tray"].s(), light_, *c)); // asked for while starting, kept after
  tray_ = p_.number();
  if (!p_.window.ask("tray.new", trayIcon())) tray_ = 0, p_.log("No tray here");
#ifndef __APPLE__ // the Mac's asks by itself
  firewall_->check();
#endif
}

// ---- the tray ----

Json AppSystem::trayIcon() {
  Json m{{"id", tray_}, {"icon", image(icon_)}};
  if (kMac) m.set("icon2", image(icon_.substr(0, icon_.size() - 4) + "@2x.png")), m.set("template", icon_ == "trayTemplate.png");
  return m;
}

void AppSystem::icon() {
  const std::string &style = p_.settings()["ui"]["tray"].s(), file = kWin ? tray::icon(style, light_, connected_) : kMac ? (style == "colour" ? "tray.png" : "trayTemplate.png") : style == "plain" ? "tray-plain.png" : "tray.png"; // the Mac's is plain unless it was picked
  if (file == icon_) return;
  icon_ = file;
  if (tray_) p_.window.send("tray.icon", trayIcon());
}

void AppSystem::themed() {
#ifdef _WIN32
  light_ = lightBar();
#endif
  icon(), mediaMenu_.clear();
}

void AppSystem::show(const Json &s) {
  playing(s["phoneMedia"]);
  if (!tray_) return;
  connected_ = tray::connected(s), icon();
  if (const std::string tip = "TwinDesk: " + tray::status(s, words_); tip != tip_) tip_ = tip, p_.window.send("tray.tip", Json{{"id", tray_}, {"text", tip}});
  const Json model = tray::model(h_.facts(Json{{"s", s}, {"settings", p_.settings()}, {"off", p_.settings()["modules"]["off"]}}), words_, kWin ? "win" : kMac ? "mac" : "linux", h_.several), menu = tray::menu(model, words_);
  if (kMac) bar(tray::menuBar(model, words_));
  const std::string t = menu.text(); // only when it changed: a new one closes an open one on some of Linux' desktops
  if (t == menu_) return;
  menu_ = t, p_.window.send("tray.menu", Json{{"id", tray_}, {"items", shown_.wire(menu)}});
}

// The Mac's menu bar, also what makes ⌘C, ⌘V, ⌘W and ⌘Q work in our windows.
void AppSystem::bar(const Json &menu) {
  if (const std::string t = menu.text(); t != bar_) bar_ = t, p_.window.send("app.menu", Json{{"items", barShown_.wire(tray::roled(menu), true)}});
}

// Audio › Media icon in the tray: there while something plays, or was paused a moment ago.
void AppSystem::playing(const Json &view) {
  const Json &a = p_.settings()["audio"];
  const Json m = a["mediaTray"].yes() && !a["phoneMedia"].is(false) ? tray::media(view) : Json();
  if (!js::truthy(m)) {
    if (media_) p_.window.send("tray.gone", Json{{"id", std::exchange(media_, 0)}});
    return mediaMenu_.clear();
  }
  const std::string t = m.text();
  if (media_ && t == mediaMenu_) return;
  mediaMenu_ = t;
  const Json &sys = p_.system();
  const bool light = !sys.has("dark") || sys["dark"].yes();
  const auto glyph = [&](int scale) {
    const unsigned n = 16 * scale;
    return js::base64(png::write({n, n, tray::glyph(m["playing"].yes(), scale, light)}));
  };
  const std::string img = glyph(kMac ? 1 : sys["displays"].at(0)["scaleFactor"].num(1) > 1 ? 2 : 1);
  const char *op = media_ ? "tray.icon" : "tray.new";
  Json args{{"id", media_ ? media_ : (media_ = p_.number())}, {"icon", img}};
  if (kMac) args.set("icon2", glyph(2));
  p_.window.send(op, std::move(args));
  p_.window.send("tray.tip", Json{{"id", media_}, {"text", m["tip"].s().empty() ? words_("Phone media") : m["tip"].s()}});
  p_.window.send("tray.menu", Json{{"id", media_}, {"items", mediaShown_.wire(tray::mediaMenu(m, words_))}});
}

bool AppSystem::event(const Json &m) {
  if (m["e"].is("menu")) {
    if (const Json what = barShown_.clicked(m["item"].i())) h_.act(what);
    return true;
  }
  const int id = m["id"].i(), item = m["item"].i();
  if (media_ && id == media_) {
    if (item) { if (const Json what = mediaShown_.clicked(item)) h_.media(what.at(1).s()); }
    else if (m["what"].is("click")) h_.media("toggle");
    return true;
  }
  if (!tray_ || id != tray_) return false;
  if (item) { if (const Json what = shown_.clicked(item)) h_.act(what); }
  else if (m["what"].is("click")) h_.act(Json::List{"open"});
  return true;
}

// ---- what the page sees and asks ----

void AppSystem::state(Json &o) const {
  o.set("startup", startup_), o.set("firewall", firewall_->view());
  const Json &fw = firewall_->view(), &set = p_.settings()["setup"];
  const std::string helper = o["kvmState"]["helper"].s();
  const bool checking = js::truthy(fw["checking"]);
  Json miss = Json::List{};
#ifdef __linux__
  const auto at = input_->session();
  const bool wayland = at.type == "wayland";
  const auto access = wayland ? input_->state() : InputAccess::State();
  if (at.type != "x11" && !wayland) miss.push("session");
  if (wayland && access.missing()) miss.push("input");
  if (fw["ok"].is(false) && !checking) miss.push("firewall");
  if (at.type == "x11" && !helper.empty() && helper != "starting") miss.push("helper");
  Json s = o["session"].kind() == Json::Object ? o["session"] : Json{{"type", at.type}, {"desktop", at.desktop}};
  s.set("type", at.type), s.set("wsl", at.wsl), s.set("desktop", at.desktop);
  s.set("input", !helper.empty() ? "" : wayland ? "uinput" : "x11"), s.set("access", wayland ? access.view() : Json()), s.set("inputNote", inputNote_), s.set("helperError", helper);
  o.set("session", s);
#else
  if (fw["ok"].is(false) && !checking && !js::truthy(fw["error"])) miss.push("firewall");
  if (!helper.empty() && helper != "starting") miss.push("helper");
  const Json &driver = o["pcScreen"]["vdd"]; // Extend's: optional
  if (driver["checked"].yes() && !driver["installed"].yes()) miss.push("driver");
#endif
  const auto has = [](const Json &l, const char *x) { return std::any_of(l.list().begin(), l.list().end(), [&](const Json &v) { return v.is(x); }); };
  if (!set["done"].yes() && !checking && miss.list().empty()) p_.keep("setup", Json{{"done", true}});
  bool show = false; // once: until everything is ready or it's skipped (no desktop session: always)
  if (!set["done"].yes() && !checking) for (const Json &x : miss.list()) show |= !has(set["skipped"], x.s().c_str());
#ifdef __linux__
  show |= has(miss, "session") || (has(miss, "input") && !has(set["skipped"], "input") && access.stale);
#endif
  Json v = p_.settings()["setup"];
  if (v.kind() != Json::Object) v = Json{{"done", false}};
  v.set("missing", miss), v.set("show", show), o.set("setup", v);
}

void AppSystem::looked() {
#ifdef _WIN32
  if (!h_.self.empty()) p_.window.call("app.logins", Json{{"path", h_.self}, {"args", Json::List{"--hidden"}}}, mine([this](const Json &v) {
    if (const bool on = v["openAtLogin"].yes(); on != startup_) startup_ = on, p_.push();
  }));
#else
  startup_ = login_.on();
#endif
}
#ifdef __APPLE__
void AppSystem::oldLogin() { // it opened the window: off (login.js dropLoginItem)
  p_.window.call("app.logins", Json{{"path", h_.self}}, mine([this](const Json &v) { if (v["openAtLogin"].yes()) p_.window.send("app.login", Json{{"on", false}}); }));
}
#endif
void AppSystem::login(bool on) {
  if (h_.self.empty()) return;
#ifdef __APPLE__
  oldLogin();
#endif
#ifdef _WIN32
  p_.window.send("app.login", Json{{"path", h_.self}, {"args", Json::List{"--hidden"}}, {"on", on}});
#else
  if (const std::string why = login_.set(on); !why.empty()) p_.log("Starting at login: " + why);
#endif
  looked(), p_.push();
}
void AppSystem::note(std::string text, bool again) {
  inputNote_ = std::move(text);
  if (again) h_.helpers();
  p_.push();
}

bool AppSystem::call(const std::string &name, const Json &a) {
  if (name == "setStartup") login(a.yes());
  else if (name == "checkFirewall") firewall_->check();
  else if (name == "fixFirewall") firewall_->fix();
#ifdef __linux__
  else if (name == "fixInput") input_->fix(mine([this](const std::string &why) { note(why.empty() ? "Done. Only the TwinDesk helper can read and control the mouse and keyboard." : "Not fixed: " + why, true); }));
  else if (name == "leaveInputGroup") input_->leave(mine([this](const std::string &why) { note(why.empty() ? "Done. Log out and back in once to finish." : "Not changed: " + why, false); }));
  else if (name == "removeInput")
    input_->remove(mine([this](const std::string &why) { note(why.empty() ? "Removed. Log out and back in once to finish. Sharing the mouse and keyboard on Wayland needs Fix again." : "Not removed: " + why, true); }));
#endif
  else return false;
  return true;
}

} // namespace td
