// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "fullkvm.h"
#include "crypto.h"
#include "js.h"
#include "jstext.h"
#include "places.h"
#include "program.h"
#include "updates.h"
#include <cstring>
#include <filesystem>
#ifdef __linux__
#include "kdemoves.h"
#endif
#ifndef _WIN32
#include <unistd.h>
#endif

namespace td {
namespace {

const char *const kUnit = "/etc/systemd/system/twindesk-fullkvm.service", *const kConf = "/etc/twindesk/fullkvm.json", *const kRuntime = "/usr/local/lib/twindesk/runtime";
constexpr int kApprove = 180000;
// What System-wide copies for the machine node: this computer as the others know it.
const char *const kFiles[] = {"device.json", "paired.json", "paired-mesh.json", "pairing.json", "pairings.json", "multi.json", "settings.json"};

bool known(const std::string &mode) { return mode == "off" || mode == "simple" || mode == "system"; }
std::vector<std::string> split(const std::string &s) {
  std::vector<std::string> o{""};
  for (const char c : s) {
    if (c == '\n') o.emplace_back();
    else o.back() += c;
  }
  return o;
}
std::string lastLines(const std::string &s, size_t n) {
  const auto l = split(s);
  std::string o;
  for (size_t k = l.size() > n ? l.size() - n : 0; k < l.size(); k++) o += (o.empty() ? "" : " ") + l[k];
  return o;
}
std::string quoted(const std::string &a) {
  std::string o = "'";
  for (const char c : a) c == '\'' ? o += "'\\''" : o += c;
  return o + "'";
}
std::string text(const Json &v) { return v.kind() == Json::String ? v.s() : v.text(); }

} // namespace

FullKvm::FullKvm(Clock &clock, Options o, Hooks h, UnlockHost::Hooks unlock) : o_(std::move(o)), h_(std::move(h)), unlock_(clock, filled(std::move(unlock))) {}
// Called before the rest is made: it only keeps this.
UnlockHost::Hooks FullKvm::filled(UnlockHost::Hooks h) {
  linked_ = h.connected;
  h.asks = [this] { return may("unlockAsk"); };
  h.phones = [this] { return js::truthy(h_.settings()["unlockPhones"]); };       // Allow phones (off: turned on after a warning)
  h.computers = [this] { return js::truthy(h_.settings()["unlockComputers"]); }; // Allow computers (off)
  h.on = [this] { return js::truthy(h_.settings()["unlock"]); };
  h.wrap = o_.windows;
  h.enroll = [this](const Json &k, UnlockHost::Done done) { enroll(k, std::move(done)); };
  h.remove = [this](const std::string &k, UnlockHost::Done done) { remove(k, std::move(done)); };
  return h;
}
std::string FullKvm::under(const std::vector<std::string> &parts) const {
  std::string p = o_.app;
  for (const auto &x : parts) p = places::join(p, x);
  return p;
}

Json FullKvm::conf() const {
  Json c;
  const auto t = h_.read(kConf);
  return t && Json::parse(*t, c) ? c : Json();
}
std::string FullKvm::mode() const {
  if (!there(kUnit)) return "off";
  return conf()["mode"].is("system") ? "system" : "simple";
}

// Older AppImages never announced a version. The extracted copy is only looked at when the installed unit uses it (a native install may leave an old
// tree): this app's runs the service in it, the one before ran the whole TwinDesk.
std::string FullKvm::installed() const {
  if (const std::string live = h_.version(); version::parse(live)) return live;
  const auto unit = h_.read(kUnit);
  if (!unit) return "";
  bool ours = false;
  for (const std::string &l : split(*unit)) ours = ours || l.rfind(std::string("ExecStart=") + kRuntime + "/", 0) == 0;
  if (!ours) return "";
  const auto p = h_.read(std::string(kRuntime) + "/resources/app/package.json");
  if (!p) return "";
  Json m;
  if (!Json::parse(*p, m)) return h_.log("[fullkvm] cannot read installed version"), "";
  return m["version"].kind() == Json::String && version::parse(m["version"].s()) ? m["version"].s() : "";
}
Json FullKvm::update(const std::string &mode) const {
  if (mode == "off" || nixos()) return Json();
  const std::string was = installed();
  return Json{{"installed", was}, {"current", o_.version}, {"canUpdate", version::compare(o_.version, was) >= 0}};
}

void FullKvm::state(std::function<void(const Json &)> done) {
  if (o_.windows) {
    const auto say = [this, done](const Json &s) {
      const std::string &m = s["mode"].s();
      done(Json{{"os", "win32"}, {"mode", known(m) ? m : "off"}, {"active", js::truthy(s["active"])}, {"connected", linked_()}, {"error", error_}});
    };
    if (!there(exe())) {
      if (error_.empty()) error_ = "twindesk-fullkvm.exe is missing";
      return say(Json());
    }
    return h_.run({exe(), "--state"}, 10000, [say, alive = alive_](const Ran &r) {
      Json s;
      if (*alive) say(Json::parse(r.out, s) ? s : Json());
    });
  }
  const std::string m = mode();
  const auto say = [this, done, m](bool active) {
    Json s{{"os", "linux"}, {"mode", m}, {"active", active}, {"update", update(m)}, {"connected", linked_()}, {"error", error_}};
    if (declarative()) s.set("declarative", true);
    done(s);
  };
  if (m == "off") return say(false);
  h_.run({"systemctl", "is-active", "twindesk-fullkvm.service"}, 10000, [say, alive = alive_](const Ran &r) { if (*alive) say(js::trim(r.out) == "active"); });
}

// install.sh as root: its text through `pkexec sh -c` (inside an AppImage root can't read our mount).
void FullKvm::asRoot(std::vector<std::string> args, UnlockHost::Done done) {
  const auto script = h_.read(o_.script);
  if (!script) return done("This build has no install.sh");
  const bool update = args[0] == "update";
  std::vector<std::string> c{"pkexec", "sh", "-c", *script, "install.sh"};
  c.insert(c.end(), args.begin(), args.end());
  h_.run(c, kApprove, [done = std::move(done), update, alive = alive_](const Ran &r) {
    if (!*alive) return;
    if (r.code == 0) return done("");
    if (r.code == 126 || r.code == 127) return done("The administrator’s approval was not given");
    const std::string why = lastLines(r.err, update ? 2 : 1);
    done(why.empty() ? "Full KVM could not be changed" : why);
  });
}
void FullKvm::ended(std::string why, const Answer &done) {
  changing_ = false, error_ = std::move(why);
  state([done](const Json &s) { done("", s); });
}
void FullKvm::change(const std::string &to, bool update, Answer done) {
  if (!known(to)) return done("bad mode", Json());
  if (o_.windows) return changeWindows(to, std::move(done));
  if (changing_) return done("Full KVM change already in progress", Json());
  const std::string now = mode();
  error_.clear();
  if (!update && to == now) return ended("", done);
  if (nixos())
    return ended(declarative() ? "Full KVM is set in the NixOS configuration (programs.twindesk.fullKvm and fullKvmMode); change it there and rebuild"
                               : "On NixOS, turn Full KVM on in the configuration (programs.twindesk.fullKvm = true) and rebuild", done);
  if (update && !js::truthy(this->update(now)["canUpdate"])) return ended("Full KVM service update unavailable", done);
  std::vector<std::string> args;
  if (update || now == "off") {
    const bool image = !o_.appImage.empty();
    args = update ? std::vector<std::string>{"update"} : std::vector<std::string>{"install", to};
    args.push_back(image ? o_.appImage : o_.program), args.push_back(image ? "@APPDIR" : o_.app);
    if (update) { // the file at APPIMAGE can be replaced while the mounted copy still runs
      const auto manifest = h_.read(under({"linux", "package.json"}));
      if (!manifest) return ended("Full KVM service update unavailable", done);
      args.push_back(sha256Hex(*manifest));
    } else args.push_back(o_.data); // System-wide: our certificate, device id and pairings for the machine node
  } else if (to == "off") args = {"remove"};
  else args = {"mode", to, o_.data};
  changing_ = true;
  asRoot(std::move(args), [this, done = std::move(done)](const std::string &why) { ended(why, done); });
}

// System-wide: what the machine node needs, in a folder only ours. The certificate's passphrase goes unsealed: its seal is this person's, which the
// service's account couldn't open; the machine folder is the service's and the administrators' only.
std::string FullKvm::stage() const {
  const std::string dir = h_.folder("twindesk-fullkvm-");
  if (dir.empty()) return "";
  for (const char *f : kFiles) if (const auto t = h_.read(places::join(o_.data, f))) places::create(places::join(dir, f), *t);
  const std::string id = places::join(o_.data, "identity"), to = places::join(dir, "identity");
  if (const auto pfx = h_.read(places::join(id, "identity.pfx"))) {
    places::folder(to);
    places::create(places::join(to, "identity.pfx"), *pfx), places::create(places::join(to, "identity.pass"), h_.passphrase());
  }
  places::create(places::join(dir, "fullkvm-displays.json"), h_.displays().text());
  return dir;
}
void FullKvm::changeWindows(const std::string &to, Answer done) {
  error_.clear();
  state([this, to, done](const Json &s) {
    if (s["mode"].is(to)) return ended(error_, done);
    const std::string dir = to == "system" ? stage() : "";
    if (to == "system" && dir.empty()) return ended("Full KVM could not be changed (no temporary folder)", done);
    // The client the service lets in: this program.
    h_.run({exe(), "--setup", to, o_.program, dir.empty() ? o_.data : dir, o_.machine}, kApprove, [this, done, dir, wipe = h_.wipe, alive = alive_](const Ran &r) {
      if (!dir.empty()) wipe(dir);
      if (!*alive) return;
      if (r.code == 5) return ended("The administrator’s approval was not given", done);
      const std::string why = lastLines(r.err, 1);
      ended(r.code == 0 ? error_ : why.empty() ? "Full KVM could not be changed (" + std::to_string(r.code) + ")" : why, done);
    });
  });
}

void FullKvm::enroll(const Json &k, UnlockHost::Done done) {
  if (o_.windows)
    return state([this, k, done](const Json &s) {
      if (s["mode"].is("off")) return done("Turn on Full KVM first");
      if (!there(under({"windows", "fullkvm", "bin", "TwinDeskUnlock.dll"}))) return done("This build has no TwinDeskUnlock.dll");
      if (!js::truthy(k["secret"])) return done("Type your Windows password: Windows needs it to sign you in");
      const std::string dir = h_.folder("twindesk-unlock-"), file = places::join(dir, "add.json");
      Json m{{"user", k["user"]}, {"domain", o_.domain}, {"password", k["secret"]}};
      for (const char *f : {"key", "pub", "kind", "name", "k", "wrapped"}) if (k.has(f)) m.set(f, k[f]);
      const auto over = [dir, file, wipe = h_.wipe] {
        places::write(file, std::string(1024, '0')); // the password isn't left on the disk
        wipe(dir);
      };
      if (dir.empty() || !places::create(file, m.text()).empty()) {
        if (!dir.empty()) over();
        return done("The phone could not be added (no temporary folder)");
      }
      h_.run({exe(), "--setup", "unlock-add", file}, kApprove, [over, done, alive = alive_](const Ran &r) {
        over();
        if (!*alive) return;
        const std::string why = lastLines(r.err, 1);
        done(r.code == 0 ? "" : r.code == 5 ? "The administrator’s approval was not given" : r.code == 4 ? "Windows didn’t accept that password" : why.empty() ? "The phone could not be added (" + std::to_string(r.code) + ")" : why);
      });
    });
  if (mode() == "off") return done("Turn on Full KVM first");
  if (nixos()) return done("On NixOS, Biometric unlock isn’t available yet");
  // pam_twindesk.so for the login screen is copied out first (root can't read inside our AppImage), to a file only we can write.
  const auto so = h_.read(under({"linux", "fullkvm", "bin", "pam_twindesk.so"}));
  if (!so) return done("This build has no pam_twindesk.so");
  const std::string dir = h_.folder("twindesk-unlock-"), file = places::join(dir, "pam_twindesk.so");
  if (dir.empty() || !places::create(file, *so).empty()) {
    if (!dir.empty()) h_.wipe(dir);
    return done("The phone could not be added (no temporary folder)");
  }
  std::string name;
  for (const char c : js::truthy(k["name"]) ? text(k["name"]) : "Phone") if (isalnum(uint8_t(c)) || strchr(" ._()-", c)) name += c;
  name = name.substr(0, 64);
  asRoot({"unlock-add", k["key"].s(), k["kind"].s(), k["pub"].s(), file, name.empty() ? "Phone" : name}, [done, dir, wipe = h_.wipe](const std::string &why) { wipe(dir), done(why); });
}
void FullKvm::remove(const std::string &key, UnlockHost::Done done) {
  if (!o_.windows) return asRoot({"unlock-remove", key}, std::move(done));
  h_.run({exe(), "--setup", "unlock-remove", key}, kApprove, [done = std::move(done), alive = alive_](const Ran &r) {
    if (!*alive) return;
    const std::string why = lastLines(r.err, 1);
    done(r.code == 0 ? "" : r.code == 5 ? "The administrator’s approval was not given" : why.empty() ? "The phone could not be removed" : why);
  });
}

void FullKvm::op(const std::string &op, const Json &arg, const Json &arg2, Answer done) {
  const auto told = [this, done] { done("", unlock_.state()); };
  if (op == "set") return set(text(arg), std::move(done));
  if (op == "update" && !o_.windows) return change(mode(), true, std::move(done));
  if (op == "unlock") return unlock_.refresh(told);
  if (op == "unlockAdd") return unlock_.add(text(arg), o_.windows ? arg2.s() : "", std::move(done));
  if (op == "unlockDrop") return unlock_.drop(text(arg), [done](const Json &s) { done("", s); });
  const char *key = op == "unlockOn" ? "unlock" : op == "unlockAsk" || op == "unlockPhones" || op == "unlockComputers" ? op.c_str() : nullptr;
  if (!key) return state([done](const Json &s) { done("", s); });
  Json s = h_.settings();
  if (s.kind() != Json::Object) s = Json{std::initializer_list<std::pair<std::string, Json>>{}};
  s.set(key, arg.is(true));
  h_.save(std::move(s));
  unlock_.changed(told);
}

std::string FullKvm::guard(int pid, unsigned uid, const std::string &from, const std::vector<std::string> &again) {
  std::string start = "cd " + quoted(from) + " && exec";
  for (const auto &a : again) start += " " + quoted(a);
  return "pid=" + std::to_string(pid) + "; uid=" + std::to_string(uid) + R"sh(
ours() { s=$(loginctl show-seat seat0 -p ActiveSession --value 2>/dev/null); [ -z "$s" ] && return 0; [ "$(loginctl show-session "$s" -p User --value 2>/dev/null)" = "$uid" ]; }
system() { grep -q '"system"' )sh" + kConf + " 2>/dev/null && [ -e " + kUnit + R"sh( ]; }
away=0
while kill -0 $pid 2>/dev/null; do
  sleep 1
  if system && ! ours; then away=$((away + 1)); else away=0; fi
  if [ $away -ge 3 ]; then
    kill -TERM $pid 2>/dev/null; sleep 2; kill -KILL $pid 2>/dev/null
    break
  fi
done
[ $away -ge 3 ] || exit 0
until ours; do sleep 2; done
sleep 1
)sh" + start;
}
// Its own unit, so it outlives whatever started TwinDesk (a launcher's scope is torn down with the app). It has the user manager's environment, not
// ours: what starting TwinDesk again needs goes along.
std::vector<std::string> FullKvm::guardUnit(const std::string &run, int pid, const std::function<std::optional<std::string>(const std::string &)> &env, const std::string &script) {
  std::vector<std::string> c{run, "--user", "--collect", "--quiet", "--unit", "twindesk-fullkvm-guard-" + std::to_string(pid)};
  for (const char *k : {"DISPLAY", "WAYLAND_DISPLAY", "XAUTHORITY", "XDG_SESSION_TYPE", "XDG_CURRENT_DESKTOP", "DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR", "APPIMAGE", "HOME", "PATH", "LANG"})
    if (const auto v = env(k); v && !v->empty()) c.push_back(std::string("--setenv=") + k + "=" + *v);
  for (const std::string &x : {std::string("/bin/sh"), std::string("-c"), script}) c.push_back(x);
  return c;
}
#ifndef _WIN32
void FullKvm::watch(Loop &loop, const std::vector<std::string> &again) {
  std::error_code e;
  const std::string sh = guard(int(getpid()), unsigned(getuid()), std::filesystem::current_path(e).string(), again);
  for (const char *run : {"/usr/bin/systemd-run", "/bin/systemd-run"}) {
    if (!places::taken(run)) continue;
    const auto env = [](const std::string &k) -> std::optional<std::string> {
      const char *v = getenv(k.c_str());
      return v ? std::optional<std::string>(v) : std::nullopt;
    };
    const auto p = std::make_shared<std::unique_ptr<Program>>();
    *p = std::make_unique<Program>(loop, guardUnit(run, int(getpid()), env, sh), Program::Options{}, [p, sh, &loop](const Program::Result &r) {
      if (r.code != 0) Program::alone({"/bin/sh", "-c", sh}); // no user manager
      loop.post([p] { p->reset(); });
    });
    return;
  }
  Program::alone({"/bin/sh", "-c", sh});
}
#endif

FullKvm::Hooks FullKvm::real(Loop &loop) {
  Hooks h;
  h.run = [&loop](const std::vector<std::string> &command, int ms, std::function<void(const Ran &)> done) {
    std::vector<std::string> c = command;
#ifdef __linux__
    c = apps::kde::mayAsk(c); // pkexec where the app may not gain rights
#endif
    Program::Options o;
    o.ms = ms, o.most = 1 << 20;
    const auto p = std::make_shared<std::unique_ptr<Program>>();
    *p = std::make_unique<Program>(loop, c, o, [p, &loop, done = std::move(done)](const Program::Result &r) {
      done({r.code, r.out, js::trim(r.err)});
      loop.post([p] { p->reset(); });
    });
  };
  h.read = [](const std::string &p) { return places::taken(p) ? std::optional<std::string>(places::read(p)) : std::nullopt; };
  h.folder = [](const std::string &prefix) {
    std::error_code e;
    const std::filesystem::path p = std::filesystem::temp_directory_path(e) / std::filesystem::u8path(prefix + randomHex(8));
    if (e || !std::filesystem::create_directory(p, e)) return std::string();
#ifndef _WIN32
    std::filesystem::permissions(p, std::filesystem::perms::owner_all, e); // the temporary files of Windows are the person's already
    if (e) return std::string();
#endif
    return p.u8string();
  };
  h.wipe = [](const std::string &p) {
    std::error_code e;
    std::filesystem::remove_all(std::filesystem::u8path(p), e);
  };
  return h;
}

} // namespace td
