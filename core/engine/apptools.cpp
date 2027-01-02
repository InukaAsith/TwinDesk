// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apptools.h"
#include "crypto.h"
#include "places.h"
#include <cstdlib>

namespace fs = std::filesystem;
namespace td {

AppTools::AppTools(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)), smbDisk_(p_.loop), disk_(p_.loop) {
  const auto ids = [this] {
    std::vector<std::string> l;
    for (const AppPeer &p : h_.peers()) l.push_back(p.deviceId);
    return l;
  };
  TermSystem s;
#ifdef _WIN32
  s.os = "win32";
#elif defined(__APPLE__)
  s.os = "darwin";
#else
  s.os = "linux";
#endif
  TermSystem::who(s);
  os_ = s.os, user_ = s.user;
  s.data = p_.data.u8string(), s.scripts = (p_.app / "scripts").u8string();
  s.away = [this](std::function<std::function<void()>()> job) { disk_.run(std::move(job)); };
  s.run = runner(p_.loop), s.alone = [](const std::vector<std::string> &c) { return Program::alone(c); };
  s.ps = ps::real(p_.loop);
  s.portable = [] { return ps::Portable{std::getenv("PORTABLE_EXECUTABLE_DIR") != nullptr, ps::admin()}; };

  Smb::Hooks b;
#ifdef _WIN32
  b.kind = Smb::Kind::Windows;
#elif defined(__APPLE__)
  b.kind = Smb::Kind::Mac;
#endif
  std::error_code e;
  b.home = s.home, b.user = s.user, b.data = s.data, b.scripts = s.scripts, b.tmp = fs::temp_directory_path(e).u8string();
  const char *const section = b.kind == Smb::Kind::Mac ? "smb" : "files";
  b.settings = [this, section] { return p_.settings()[section]; };
  b.save = [this, section](const Json &v) { p_.keep(section, v); };
  b.change = p_.push;
  const auto safe = [this]() -> Safe & { // under safeLock_
    if (!safe_) safe_ = std::make_unique<Safe>(Safe::here("TwinDesk", p_.data));
    return *safe_;
  };
  b.seal = [this, safe](const std::string &x) { 
    const std::lock_guard<std::mutex> l(safeLock_);
    return safe().seal(x);
  };
  b.open = [this, safe](const std::string &x) { 
    const std::lock_guard<std::mutex> l(safeLock_);
    return safe().open(x);
  };
  b.random = [](size_t n) { return randomBytes(int(n)); };
  Smb::system(p_.loop, smbDisk_, b);
  b.helper = [this](const std::string &op, const Json &a, int ms, std::function<void(const Json &, const std::string &)> done) {
    p_.helper.request(op.c_str(), a, [done = std::move(done)](const std::string &why, const Json &v) { done(v, why); }, ms);
  };
  b.refuse = [portable = s.portable](const std::string &script) { return ps::refuse(portable(), script); };
  b.show = [this](const std::string &to) { p_.window.send("open", Json{{to.find("://") != std::string::npos ? "url" : "path", to}}); };
  b.wifi = [this](bool on, std::function<void(bool)> done) {
    if (!on) return h_.noWifi("smb"), done(true);
    h_.wifi("smb", [done] { done(true); }, [done] { done(false); });
  };
  b.send = h_.send, b.connected = ids, b.selected = h_.selected;
  b.name = [this](const std::string &id) { const auto p = h_.peer(id); return p ? p->name : ""; };
  b.address = [this](const std::string &id) { const auto p = h_.peer(id); return p ? p->address : ""; };
  b.ble = [this](const std::string &id) { const auto p = h_.peer(id); return p && p->ble; };
  smb_ = std::make_unique<Smb>(p_.loop, smbDisk_, std::move(b));

  Terminals::Hooks t;
  t.id = h_.id, t.name = h_.name, t.several = h_.several, t.settings = p_.settings, t.keep = p_.keep, t.push = p_.push, t.send = h_.send, t.selected = h_.selected;
  t.log = [this](const std::string &x) { p_.log("[ssh] " + x); };
  t.peer = [this](const std::string &id) -> std::optional<Terminals::Peer> {
    const auto p = h_.peer(id);
    return p ? std::make_optional(Terminals::Peer{p->name, p->os, p->address, p->ble, p->host}) : std::nullopt;
  };
  t.connected = ids, t.asks = h_.asks, t.answer = h_.answer, t.peers = h_.known, t.pool = h_.pool;
  t.may = [this](const std::string &id, bool out) { return !p_.may || p_.may(id, "terminal", out); };
  terms_ = std::make_unique<Terminals>(p_.loop, std::move(s), std::move(t));
  terms_->apply();

  PhoneTerm::Hooks y;
  y.name = h_.name, y.open = [this](int cols, int rows, Pty::Hooks k, std::string &why) { return Pty::open(p_.loop, cols, rows, std::move(k), why); };
  y.peer = [this](const std::string &id) -> std::optional<PhoneTerm::Peer> {
    const auto p = id.empty() ? std::nullopt : h_.peer(id);
    return p ? std::make_optional(PhoneTerm::Peer{p->name, p->os == "android" || p->os == "ios"}) : std::nullopt;
  };
  y.on = [this] {
    for (const Json &m : p_.settings()["modules"]["off"].list()) if (m.is("terminal")) return false;
    return true;
  };
  y.allowed = [this] {
    std::vector<std::string> l;
    for (const Json &x : p_.settings()["terminal"]["phones"].list()) if (!x.s().empty()) l.push_back(x.s());
    return l;
  };
  y.allow = [this](const std::vector<std::string> &l) {
    Json o = Json::List{};
    for (const std::string &x : l) o.push(x);
    p_.keep("terminal", Json{{"phones", o}});
  };
  y.ask = [this](const std::string &name, std::function<void(bool)> done) {
    const Json v{{"name", name}};
    p_.window.call("message", Json{{"type", "question"}, {"title", "TwinDesk"}, {"buttons", Json::List{h_.t("Don’t Allow", Json()), h_.t("Allow", Json())}}, {"def", 0}, {"cancel", 0}, {"message", h_.t("{name} wants to open a terminal on this computer", v)},
                     {"detail", h_.t("It can run commands as you from now on, whenever it’s connected. Change it any time on the Terminal page.", v)}, {"win", h_.window()}},
                   [done = std::move(done), alive = std::weak_ptr<bool>(alive_)](const Json &r) { if (!alive.expired()) done(r["button"].is(1)); });
  };
  y.send = [this](const std::string &id, const Json &m) { h_.send(id, m); };
  y.ssh = [this] { return sshd_ ? Json{{"user", user_}, {"port", 22}} : Json(); };
  y.changed = p_.push, y.log = [this](const std::string &x) { p_.log("[terminal] " + x); };
  shells_ = std::make_unique<PhoneTerm>(p_.loop, std::move(y));

  for (const Json &m : p_.settings()["modules"]["off"].list()) if (m.is("iossign")) return;
  IosSignHost::Hooks i;
  i.current = [this] {
    const auto p = held_.empty() ? std::nullopt : h_.peer(held_);
    return p ? Json{{"id", p->deviceId}, {"name", p->name}, {"os", p->os}} : Json();
  };
  i.send = [this](const Json &m) { if (!held_.empty()) h_.send(held_, m); };
  i.nearby = h_.phones, i.invite = h_.invite, i.usbSerials = h_.cabled, i.changed = p_.push, i.t = h_.t;
  i.log = [this](const std::string &x) { p_.log("[iossign] " + x); };
  i.notify = [this](const std::string &title, const std::string &text) {
    const int n = p_.number();
    notes_.insert(n);
    p_.window.send("note", Json{{"id", n}, {"title", title}, {"body", text}, {"silent", false}});
  };
  i.warn = [this](const std::string &message, const std::string &detail, const std::string &button, std::function<void(bool)> done) {
    p_.window.call("message", Json{{"type", "warning"}, {"title", "TwinDesk"}, {"buttons", Json::List{"Cancel", button}}, {"def", 0}, {"cancel", 0}, {"message", message}, {"detail", detail}, {"win", h_.window()}},
                   [done = std::move(done), alive = std::weak_ptr<bool>(alive_)](const Json &r) { if (!alive.expired()) done(r["button"].is(1)); });
  };
  i.pick = [this](std::function<void(const std::string &)> then) {
    p_.window.call("dialog", Json{{"kind", "open"}, {"win", h_.window()}, {"title", "Choose an IPA…"}, {"at", ""}, {"button", ""}, {"props", Json::List{"openFile"}}, {"filters", Json::List{Json{{"name", "IPA"}, {"extensions", Json::List{"ipa"}}}}}},
                   [then = std::move(then), alive = std::weak_ptr<bool>(alive_)](const Json &l) { if (!alive.expired()) then(l.at(0).s()); });
  };
  sign_ = std::make_unique<IosSignHost>(p_.loop, p_.data, p_.app / ".." / "ios-signer", [data = p_.data] { return Safe(Safe::here("TwinDesk", data)); }, std::move(i));
}
AppTools::~AppTools() {
  alive_.reset();
  sign_.reset(), shells_.reset(), terms_.reset(), smb_.reset();
}

// The first iPhone that connects is held until it leaves; the others aren't heard meanwhile; then the next one that's there.
void AppTools::hold() {
  if (!sign_ || !held_.empty()) return;
  for (const AppPeer &p : h_.peers()) if (p.os == "ios") return held_ = p.deviceId, sign_->sign().welcome();
}
void AppTools::welcome(const std::string &id) {
  smb_->up(id), terms_->welcome(id);
  if (const auto p = h_.peer(id); p && (p->os == "android" || p->os == "ios")) {
    disk_.run([this, id, alive = std::weak_ptr<bool>(alive_)]() -> std::function<void()> { // for another terminal app there
      const bool up = ssh::answers(22, 600);
      return [this, id, up, alive] { if (!alive.expired()) sshd_ = up, shells_->welcome(id); };
    });
  }
  if (const auto p = h_.peer(id); p && p->os == "ios" && held_ == id) sign_->sign().welcome();
  else hold();
}
void AppTools::closed(const std::string &id) {
  terms_->closed(id), shells_->closed(id);
  if (held_.empty() || held_ != id) return;
  held_.clear(), sign_->sign().closed();
  hold();
}
void AppTools::transport(const std::string &id) { smb_->moved(id), terms_->transport(id); }
void AppTools::selected(const std::string &id) { terms_->selected(id); }
void AppTools::forgot(const std::string &id) { terms_->forget(id), id.empty() ? void() : shells_->forget(id); }
bool AppTools::message(const Json &m, const std::string &from) {
  if (m["t"].s().rfind("smb.", 0) == 0) return smb_->message(from, m), true;
  if (shells_->message(m, from) || terms_->message(m, from)) return true;
  if (m["t"].s().rfind("sign.", 0)) return false;
  return (sign_ && from == held_ && sign_->sign().message(m)) || true;
}
bool AppTools::noted(const Json &m) {
  if (!notes_.erase(m["id"].i())) return false;
  if (m["what"].is("click")) p_.open("iossign");
  return true;
}
void AppTools::files() { smb_->apply(); }
void AppTools::terminal(bool there) { terms_->apply(there), shells_->apply(); }
Json AppTools::terminals() const {
  Json o = terms_->view();
  Json known = h_.several ? h_.known() : Json(Json::List{});
  if (!h_.several) for (const AppPeer &p : h_.peers()) known.push(Json{{"id", p.deviceId}, {"name", p.name}, {"os", p.os}});
  return o.set("shells", shells_->view(known)), o;
}
void AppTools::adbShell(const std::string &adb, const std::string &serial, const std::string &name, std::function<void(const Json &)> done) {
  disk_.run([os = os_, adb, serial, name, done = std::move(done)]() -> std::function<void()> {
    for (const auto &c : terminalWays(os, name, {adb, "-s", serial, "shell"})) if (Program::alone(c)) return [done] { done(Json{{"ok", true}}); };
    return [done] { done(Json{{"ok", false}, {"error", "No terminal app found."}}); };
  });
}

void AppTools::pick(const char *title, std::function<void(const std::string &)> then) {
  p_.window.call("dialog", Json{{"kind", "open"}, {"win", h_.window()}, {"title", title}, {"at", ""}, {"button", ""}, {"props", Json::List{"openDirectory", "createDirectory"}}, {"filters", Json::List{}}},
                 [then = std::move(then), alive = std::weak_ptr<bool>(alive_)](const Json &l) { if (!alive.expired() && !l.at(0).s().empty()) then(l.at(0).s()); });
}
bool AppTools::call(const std::string &name, const Json &args, std::function<void(const Json &)> done) {
  const Json &a = args.at(0);
  if (name == "setShareOn") smb_->setShareOn(a.is(true));
  else if (name == "chooseShareFolder") pick("Folder to share with the other computer", [this](const std::string &f) { smb_->chooseFolder(f); });
  else if (name == "removeShare") smb_->unshare();
  else if (name == "openMacDrive") smb_->open();
  else if (name == "openDrive") { if (!a.s().empty()) smb_->open(a.s()); }
  else if (name == "iosSign") { if (sign_) sign_->act(a); }
  else if (name == "iosSignIpa") { if (sign_) sign_->pickIpa(); }
  else if (name == "termMesh" && a["phone"].kind() == Json::String) shells_->set(a["phone"].s(), a["on"].yes()), p_.push();
  else return terms_->act(name, args, std::move(done));
  done(Json());
  return true;
}

Json AppTools::share() const {
  const Json v = smb_->view();
  const std::string &busy = v["busy"].s();
  return Json{{"on", v["sharing"].yes()}, {"busy", busy == "setup" || busy == "remove" ? busy : ""}, {"error", v["message"].s()}, {"folder", v["folder"]}, {"name", "MacShare"}, {"user", "macshare"}};
}
Json AppTools::access(const std::string &host) {
  const auto c = smb_->access();
  if (!c) return Json{{"on", false}};
  return Json{{"on", true}, {"host", host}, {"share", "MacShare"}, {"user", c->first.empty() ? "macshare" : c->first}, {"password", c->second}, {"path", smb_->folder()}, {"url", "smb://" + host + "/MacShare"}};
}

} // namespace td
