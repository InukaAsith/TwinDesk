// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#ifdef __linux__
#include "inputaccess_linux.h"
#include "crypto.h"
#include "js.h"
#include "jstext.h"
#include "places.h"
#include <algorithm>
#include <cstdlib>
#include <fcntl.h>
#include <pwd.h>
#include <sys/stat.h>
#include <unistd.h>

namespace td {
namespace {

const char *const kHelpers[] = {"macshare-linuxhelper", "macshare-linuxhelper-multi"};
const char *const kNix[] = {"twindesk-linuxhelper", "twindesk-linuxhelper-multi"}; // the NixOS module's (flake.nix security.wrappers)
const char *const kScoped = "/usr/local/libexec/twindesk"; // an older Fix's setgid copies, any account could run them
const char *const kRule = "KERNEL==\"uinput\", SUBSYSTEM==\"misc\", GROUP=\"input\", MODE=\"0660\", OPTIONS+=\"static_node=uinput\"";

std::string env(const char *n) {
  const char *v = getenv(n);
  return v ? v : "";
}
std::vector<std::string> split(const std::string &s, const char *by) {
  std::vector<std::string> o;
  for (size_t at = 0; at <= s.size();) {
    const size_t e = std::min(s.find(by, at), s.size());
    o.push_back(s.substr(at, e - at)), at = e + strlen(by);
  }
  return o;
}
bool numbered(const std::string &s, const char *before) { // /^event\d+$/
  const size_t n = strlen(before);
  return s.size() > n && !s.compare(0, n, before) && std::all_of(s.begin() + ptrdiff_t(n), s.end(), [](char c) { return c >= '0' && c <= '9'; });
}
std::string user(std::string &why) {
  const passwd *p = getpwuid(getuid());
  const std::string u = p && p->pw_name ? p->pw_name : "";
  const auto letter = [](char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'; };
  bool ok = !u.empty() && letter(u[0]);
  for (size_t k = 1; k < u.size(); k++) ok = ok && (letter(u[k]) || (u[k] >= '0' && u[k] <= '9') || u[k] == '.' || u[k] == '-' || (u[k] == '$' && k + 1 == u.size()));
  if (!ok) why = "unexpected user name";
  return u;
}
std::string join(const std::vector<std::string> &l, const char *by) {
  std::string o;
  for (const auto &x : l) o += (&x == &l[0] ? "" : by) + x;
  return o;
}

} // namespace

InputAccess::Session InputAccess::session() const {
  const std::string t = js::lower(env("XDG_SESSION_TYPE"));
  return {t == "x11" || t == "wayland" ? t : !env("WAYLAND_DISPLAY").empty() ? "wayland" : !env("DISPLAY").empty() ? "x11" : "unknown",
          js::lower(places::read(root_ + "/proc/version")).find("microsoft") != std::string::npos, env("XDG_CURRENT_DESKTOP")};
}

bool InputAccess::nixos() const { return places::taken(root_ + "/etc/NIXOS"); }
std::string InputAccess::mine() const { return std::string(kScoped) + "/" + std::to_string(getuid()); }

int64_t InputAccess::gid() const {
  for (const auto &l : split(places::read(root_ + "/etc/group"), "\n")) {
    if (l.compare(0, 6, "input:")) continue;
    const auto f = split(l, ":");
    if (f.size() < 3) return -1;
    return !f[2].empty() && std::all_of(f[2].begin(), f[2].end(), [](char c) { return c >= '0' && c <= '9'; }) && f[2].size() < 11 ? atoll(f[2].c_str()) : f[2].empty() ? 0 : -1;
  }
  return -1;
}

// Root's (the NixOS wrapper) or this user's (Fix's copy), setgid, group input: a helper with the input group of its own.
bool InputAccess::setgid(const std::string &p) const {
  struct stat st;
  return ::stat((root_ + p).c_str(), &st) == 0 && S_ISREG(st.st_mode) && (st.st_uid == 0 || st.st_uid == getuid()) && (st.st_mode & 02000) && int64_t(st.st_gid) == gid();
}

const std::string &InputAccess::digest(const std::string &p) {
  struct stat st {};
  ::stat(p.c_str(), &st);
  const std::string key = std::to_string(st.st_mtim.tv_sec) + "." + std::to_string(st.st_mtim.tv_nsec) + ":" + std::to_string(st.st_size);
  auto &d = digests_[p];
  if (d.first != key) d = {key, sha256Hex(places::read(p))};
  return d.second;
}

// On Wayland its setgid copy when there is one of this very version (an update makes Fix ask once more), else the bundled one.
std::string InputAccess::helper(const std::string &bundled) {
  if (session().type != "wayland") return bundled;
  const std::string name = places::base(bundled, false);
  if (nixos()) {
    std::string as = name;
    for (size_t k = 0; k < 2; k++) if (name == kHelpers[k]) as = kNix[k];
    const std::string w = "/run/wrappers/bin/" + as;
    return setgid(w) ? root_ + w : bundled;
  }
  const std::string copy = mine() + "/" + name;
  return setgid(copy) && places::taken(bundled) && digest(root_ + copy) == digest(bundled) ? root_ + copy : bundled;
}

// The event devices that are keyboards (the kbd handler and key repeat, so not a power button) and pointers (a mouse handler).
InputAccess::Kinds InputAccess::kinds(const std::string &text) {
  Kinds o;
  std::vector<std::string> handlers;
  bool had = false, bits = false;
  unsigned long long ev = 0;
  const auto over = [&] {
    if (had) {
      const auto e = std::find_if(handlers.begin(), handlers.end(), [](const auto &h) { return numbered(h, "event"); });
      if (e != handlers.end()) {
        if (std::find(handlers.begin(), handlers.end(), "kbd") != handlers.end() && (ev & 0x100000)) o.keyboards.push_back("/dev/input/" + *e);
        if (std::any_of(handlers.begin(), handlers.end(), [](const auto &h) { return numbered(h, "mouse"); })) o.pointers.push_back("/dev/input/" + *e);
      }
    }
    handlers.clear(), had = bits = false, ev = 0;
  };
  for (const auto &l : split(text, "\n")) {
    if (js::trim(l).empty()) over();
    else if (!had && !l.compare(0, 12, "H: Handlers=")) had = true, handlers = split(js::flat(l.substr(12)), " ");
    else if (!bits && !js::lower(l.substr(0, 6)).compare("b: ev=")) {
      const std::string hex = js::trim(l.substr(6));
      if (!hex.empty() && l[6] != ' ' && hex.find_first_not_of("0123456789abcdefABCDEF") == hex.npos) bits = true, ev = strtoull(hex.c_str(), nullptr, 16);
    }
  }
  return over(), o;
}

InputAccess::State InputAccess::state() {
  State s;
  const int64_t input = gid();
  const auto can = [&](const std::string &p, int mode) { return access((root_ + p).c_str(), mode) == 0; };
  const auto byGroup = [&](const std::string &p, mode_t bit) {
    struct stat st;
    return input >= 0 && ::stat((root_ + p).c_str(), &st) == 0 && int64_t(st.st_gid) == input && (st.st_mode & bit);
  };
  std::vector<std::string> events;
  for (const auto &n : places::names(root_ + "/dev/input")) if (!n.compare(0, 5, "event")) events.push_back("/dev/input/" + n);
  const std::string bundled = bin_ + "/" + kHelpers[0];
  s.scoped = helper(bundled) != bundled;
  s.uinput = can("/dev/uinput", W_OK) || (s.scoped && byGroup("/dev/uinput", 020));
  const auto readable = [&](const std::string &p) { return can(p, R_OK) || (s.scoped && byGroup(p, 040)); };
  // Every keyboard and pointer there is: a mouse readable through an ACL with the keyboards not crosses over but types here (#508). Not known (no
  // /proc): any device.
  const Kinds k = kinds(places::read(root_ + "/proc/bus/input/devices"));
  std::vector<std::string> these;
  for (const auto *l : {&k.keyboards, &k.pointers}) for (const auto &p : *l) if (std::find(events.begin(), events.end(), p) != events.end()) these.push_back(p);
  s.read = these.empty() ? std::any_of(events.begin(), events.end(), readable) : std::all_of(these.begin(), these.end(), readable);
  // Another version's copy, or an older Fix's that any account could run (Fix takes it away).
  s.stale = !s.scoped && !nixos() && (places::taken(root_ + mine() + "/" + kHelpers[0]) || places::taken(root_ + kScoped + "/" + kHelpers[0]));
  std::vector<gid_t> groups(size_t(std::max(0, getgroups(0, nullptr))));
  if (!groups.empty()) groups.resize(size_t(std::max(0, getgroups(int(groups.size()), groups.data()))));
  s.group = input >= 0 && (getegid() == gid_t(input) || std::find(groups.begin(), groups.end(), gid_t(input)) != groups.end());
  return s;
}

std::string InputAccess::blocker() {
  const std::string t = session().type;
  if (t == "x11") return env("DISPLAY").empty() ? "No X11 display" : "";
  if (t != "wayland") return "No desktop session";
  return state().uinput ? "" : "Needs input access (Setup)";
}

std::string InputAccess::note() {
  if (session().type != "wayland" || !state().stale) return "";
  return "input access: Fix is from another TwinDesk version, so the helper can’t read the mouse and keyboard. Setup › Input access › Fix once more";
}

void InputAccess::asRoot(const std::string &script, const std::vector<std::string> &args, Done done) {
  std::vector<std::string> c{"pkexec", "sh", "-c", script, "sh"};
  c.insert(c.end(), args.begin(), args.end());
  run_(c, 120000, [alive = alive_, done = std::move(done)](const Firewall::Ran &r) {
    if (*alive) done(r.code == 0 ? "" : r.code == 126 ? "the password prompt was closed" : r.err.empty() ? "pkexec failed" : r.err);
  });
}

// Once, as root: uinput at boot and in the input group, and the helpers' setgid input copies, which only this user can run. The user stays out of
// the group.
void InputAccess::fix(Done done) {
  if (nixos()) return done("On NixOS, set programs.twindesk.enable = true; in configuration.nix (docs/nixos.md): it gives the helper alone the input group.");
  std::vector<std::string> found;
  for (const char *h : kHelpers) if (places::taken(bin_ + "/" + h)) found.push_back(bin_ + "/" + h);
  if (found.empty()) return done("the helper isn’t built");
  std::string why;
  const std::string u = user(why);
  if (!why.empty()) return done(why);
  // An AppImage's files are on its FUSE mount, which root can't read (#432): copied out as this user first, and root installs those copies. They go in
  // before anything else changes, so a Fix that fails there leaves no rules or empty folder behind.
  std::string tmp = (env("TMPDIR").empty() ? "/tmp" : env("TMPDIR")) + "/twindesk-fix-XXXXXX";
  if (!mkdtemp(tmp.data())) return done(std::string("no temporary folder: ") + strerror(errno));
  chmod(tmp.c_str(), 0755);
  const auto clear = [tmp] {
    for (const char *h : kHelpers) places::remove(tmp + "/" + h);
    rmdir(tmp.c_str());
  };
  std::vector<std::string> args{u};
  for (const auto &f : found) {
    const std::string to = tmp + "/" + places::base(f, false);
    why = places::write(to, places::read(f));
    if (!why.empty()) return clear(), done(why);
    chmod(to.c_str(), 0755), args.push_back(to);
  }
  const std::string dir = mine(), all = kScoped;
  asRoot(join({"set -e", "getent group input >/dev/null || groupadd -r input", "u=\"$1\"; shift", "install -d -m 0755 -o root -g root " + all + " " + dir,
    "for f in \"$@\"; do install -m 2510 -o \"$u\" -g input \"$f\" \"" + dir + "/$(basename \"$f\")\" || { rmdir " + dir + " 2>/dev/null; exit 1; }; done",
    "rm -f " + all + "/" + kHelpers[0] + " " + all + "/" + kHelpers[1], // an older Fix's, any account could run them
    "modprobe uinput || true", "echo uinput > /etc/modules-load.d/twindesk-uinput.conf", std::string("echo '") + kRule + "' > /etc/udev/rules.d/70-twindesk-uinput.rules",
    "udevadm control --reload-rules || true", "udevadm trigger --action=change --sysname-match=uinput || true", "udevadm settle --timeout=5 || true"}, "\n"), args,
    [this, clear, done = std::move(done)](const std::string &why) {
      clear();
      if (why.empty()) digests_.clear();
      done(why);
    });
}

void InputAccess::leave(Done done) {
  std::string why;
  const std::string u = user(why);
  if (!why.empty()) return done(why);
  asRoot("gpasswd -d \"$1\" input >/dev/null 2>&1 || true", {u}, std::move(done));
}

// Undoes everything: the setgid copies, the uinput rules (Remote › Real gamepad's too: it asks again), loading uinput at boot, and this user in the
// input group.
void InputAccess::remove(Done done) {
  if (nixos()) return done("On NixOS, remove programs.twindesk from configuration.nix and rebuild (docs/nixos.md).");
  std::string why, gone;
  const std::string u = user(why), dir = mine(), all = kScoped;
  if (!why.empty()) return done(why);
  for (const char *h : kHelpers) gone += " " + dir + "/" + h + " " + all + "/" + h;
  asRoot(join({"rm -f" + gone, "rmdir " + dir + " 2>/dev/null || true", "rmdir " + all + " 2>/dev/null || true",
    "rm -f /etc/udev/rules.d/70-twindesk-uinput.rules /etc/udev/rules.d/60-twindesk-uinput.rules /etc/modules-load.d/twindesk-uinput.conf",
    "udevadm control --reload-rules || true", "udevadm trigger --action=change --sysname-match=uinput || true",
    "[ -e /dev/uinput ] && chown root:root /dev/uinput && chmod 0600 /dev/uinput || true", // udev leaves the old owner till a reboot
    "gpasswd -d \"$1\" input >/dev/null 2>&1 || true"}, "\n"), {u}, [this, done = std::move(done)](const std::string &why) {
      if (why.empty()) digests_.clear();
      done(why);
    });
}

} // namespace td
#endif
