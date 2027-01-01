// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appfullkvm.h"
#include "js.h"
#include <cstring>
#ifdef _WIN32
#include <windows.h>
#include <lmcons.h>
#else
#include <pwd.h>
#include <unistd.h>
#endif

namespace td {
namespace {

namespace fs = std::filesystem;
#ifdef _WIN32
constexpr bool kWin = true;
constexpr const char *kExe = ".exe";
#else
constexpr bool kWin = false;
constexpr const char *kExe = "";
#endif

bool phoneOs(const std::string &os) { return os == "android" || os == "ios"; }
std::string var(const char *name) {
#ifdef _WIN32
  const fs::path n = fs::u8path(name);
  const wchar_t *v = _wgetenv(n.c_str());
  return v ? fs::path(v).u8string() : "";
#else
  const char *v = getenv(name);
  return v ? v : "";
#endif
}
fs::path program() { // this one
#ifdef _WIN32
  wchar_t b[32768];
  const DWORD n = GetModuleFileNameW(nullptr, b, DWORD(std::size(b)));
  return fs::path(std::wstring(b, n));
#else
  std::error_code e;
  return fs::read_symlink("/proc/self/exe", e);
#endif
}
std::string person() {
#ifdef _WIN32
  wchar_t b[UNLEN + 1];
  DWORD n = DWORD(std::size(b));
  return GetUserNameW(b, &n) ? fs::path(b).u8string() : "";
#else
  const passwd *const p = getpwuid(getuid());
  return p && p->pw_name ? p->pw_name : "";
#endif
}
// In a package with the rest of Full KVM's own; in a checkout beside us.
fs::path part(const fs::path &root, const char *name) {
  std::error_code e;
  const fs::path in = root / (kWin ? "windows" : "linux") / "fullkvm" / "bin" / name;
  return fs::exists(in, e) ? in : program().parent_path() / name;
}
const std::vector<std::pair<std::string, std::string>> kLogs = kWin ? std::vector<std::pair<std::string, std::string>>{{"service", "fullkvm"}, {"service-node", "node"}}
                                                                    : std::vector<std::pair<std::string, std::string>>{{"service", "fullkvm"}};

} // namespace

AppFullKvm::AppFullKvm(AppPart made, Hooks h) : p_(std::move(made)), h_(std::move(h)) {
  const fs::path root = fs::weakly_canonical(p_.app / "..");
  FullKvm::Options o;
  o.windows = kWin, o.app = root.u8string(), o.data = p_.data.u8string(), o.version = h_.version;
  if (kWin) o.program = program().u8string(), o.machine = part(root, (std::string("twindesk-machine") + kExe).c_str()).u8string(), o.domain = var("USERDOMAIN");
  else {
    std::error_code e;
    o.program = part(root, "twindesk-fullkvmd").u8string(), o.appImage = var("APPIMAGE");
    const fs::path in = root / "linux" / "fullkvm" / "bin" / "fullkvm-install.sh";
    o.script = (fs::exists(in, e) ? in : root / "native" / "engine" / "fullkvm-install.sh").u8string();
  }
  FullKvm::Hooks f = FullKvm::real(p_.loop);
  f.version = [this] { return on_ ? version_ : ""; };
  f.settings = [this] { return p_.settings()["fullkvm"]; };
  f.save = [this](Json v) { p_.keep("fullkvm", v); };
  f.passphrase = h_.passphrase;
  f.displays = [this] {
    Json l = Json::List{};
    for (const Json &d : p_.system()["displays"].list()) l.push(Json{{"id", int(l.list().size()) + 1}, {"label", d["label"].s().empty() ? Json("screen") : d["label"]}, {"bounds", d["bounds"]}, {"scaleFactor", d["scaleFactor"]}});
    return l;
  };
  f.log = p_.log;

  UnlockHost::Hooks u;
  u.peers = [this] {
    std::vector<UnlockHost::Peer> l;
    for (const AppPeer &p : h_.peers()) l.push_back({p.deviceId, p.name, p.os, p.address, phoneOs(p.os), p.ble});
    return l;
  };
  u.send = h_.send, u.name = h_.name, u.several = h_.several;
  if (h_.several) u.may = [this](const std::string &id, const char *cls) { return !strcmp(cls, "phone") || h_.may(id); }; // phones: only directly connected
  u.connected = [this] { return on_; };
  u.tell = [this](const std::string &cmd, Json a) { h_.kvm().helper(cmd, std::move(a)); };
  u.ask = [this](const std::string &cmd, Json a, int ms, auto done) { ask(cmd, std::move(a), ms, std::move(done)); };
  u.user = person, u.relay = h_.relay, u.log = p_.log;
  tab_ = std::make_unique<FullKvm>(p_.loop, std::move(o), std::move(f), std::move(u));
#ifndef _WIN32
  FullKvm::watch(p_.loop, h_.again);
#endif
}

std::function<std::unique_ptr<Helper>(Loop &, Helper::Options)> AppFullKvm::helper() {
  return [this, alive = std::weak_ptr<bool>(alive_), &main = p_.loop](Loop &loop, Helper::Options o) -> std::unique_ptr<Helper> {
    const std::string where = SvcLink::where();
    auto svc = std::make_unique<SvcLink>(loop, SvcLink::real(loop, where, o.log));
    auto x = std::make_unique<FullKvmHelper>(loop, std::move(o), std::move(svc), kWin, where);
    x->onService = [this, alive, &main](bool on, const std::string &version) {
      main.post([this, alive, on, version] { if (!alive.expired()) came(on, version); });
    };
    return x;
  };
}
void AppFullKvm::came(bool on, const std::string &version) {
  version_ = version;
  if (on == std::exchange(on_, on)) return;
  tab_->unlock().refresh();
}

bool AppFullKvm::message(const Json &m, const std::string &from) {
  const std::string &t = m["t"].s();
  if (!UnlockHost::mine(t)) return false;
  tab_->unlock().took(t, m, from);
  return true;
}

void AppFullKvm::ask(const std::string &cmd, Json args, int ms, std::function<void(const std::string &, const Json &)> done) {
  if (!on_) return p_.loop.post([done = std::move(done)] { done("Full KVM service not connected", Json()); });
  h_.kvm().request(cmd, std::move(args), std::move(done), ms);
}

void AppFullKvm::logs(std::function<void(std::vector<DebugFile>)> done) {
  const auto l = std::make_shared<std::vector<DebugFile>>();
  const auto left = std::make_shared<size_t>(kLogs.size());
  for (const auto &[name, file] : kLogs)
    ask("serviceLog", Json{{"file", file}, {"from", 0}, {"len", 0}}, 5000, [l, left, done, n = name](const std::string &why, const Json &r) {
      if (why.empty()) l->push_back({n, r["size"].num()});
      if (!--*left) done(*l);
    });
}
void AppFullKvm::log(const std::string &name, double from, double len, DebugDone done) {
  std::string file = "fullkvm";
  for (const auto &[n, f] : kLogs) if (n == name) file = f;
  piece(file, from, len, std::make_shared<std::string>(), std::move(done));
}
void AppFullKvm::piece(const std::string &file, double pos, double len, std::shared_ptr<std::string> got, DebugDone done) {
  if (double(got->size()) >= len) return done({Json(), *got, ""});
  ask("serviceLog", Json{{"file", file}, {"from", pos}, {"len", std::min(128.0 * 1024, len - double(got->size()))}}, 5000, [this, file, len, got, done, alive = std::weak_ptr<bool>(alive_)](const std::string &why, const Json &r) {
    if (alive.expired()) return;
    if (!why.empty()) return done({Json(), "", why});
    const std::string b = js::unbase64(r["data"].s());
    if (b.empty()) return done({Json(), *got, ""});
    *got += b, piece(file, r["from"].num() + double(b.size()), len, got, done);
  });
}

} // namespace td
