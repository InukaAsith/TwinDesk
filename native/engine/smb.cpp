// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "smb.h"
#include "crypto.h"
#include "jstext.h"
#include "net.h"
#include "places.h"
#include "uri.h"
#include <regex>
#ifndef _WIN32
#include <netdb.h>
#include <sys/stat.h>
#endif

namespace td {

namespace {

constexpr const char *kShare = "MacShare", *kUser = "macshare", *kConf = "/etc/samba/twindesk.conf";
constexpr const char *kGroup = "@FirewallAPI.dll,-28502"; // "File and Printer Sharing", in no language
constexpr const char *kOff = "Turned off on the other computer";

std::string swap(std::string s, const std::string &a, const std::string &b) {
  for (size_t at = 0; (at = s.find(a, at)) != s.npos; at += b.size()) s.replace(at, a.size(), b);
  return s;
}
std::string quoted(const std::string &s) { return "'" + swap(s, "'", "'\\''") + "'"; } // for sh
std::vector<std::string> lines(const std::string &s) {
  std::vector<std::string> o;
  for (size_t at = 0; at <= s.size();) {
    const size_t e = std::min(s.find('\n', at), s.size());
    if (const std::string l = js::trim(s.substr(at, e - at)); !l.empty()) o.push_back(l);
    at = e + 1;
  }
  return o;
}
bool has(const std::string &s, const std::string &what) { return js::lower(s).find(what) != s.npos; }
// What a program said went wrong: the last two lines, or the first two.
std::string why(const Program::Result &r, bool last) {
  auto l = lines(!r.err.empty() ? r.err : r.out);
  if (l.empty()) return r.started ? "it ended with " + std::to_string(r.code) : "it couldn’t be started";
  if (l.size() > 2) last ? void(l.erase(l.begin(), l.end() - 2)) : l.resize(2);
  return l.size() > 1 ? l[0] + " " + l[1] : l[0];
}
bool shareName(const std::string &s) { // /^[\w.$ -]+$/
  return !s.empty() && std::all_of(s.begin(), s.end(), [](char c) { return isalnum(uint8_t(c)) || strchr("_.$ -", c); });
}
bool personName(std::string s) { // /^[a-z_][a-z0-9_.-]*\$?$/i
  if (!s.empty() && s.back() == '$') s.pop_back();
  return !s.empty() && (isalpha(uint8_t(s[0])) || s[0] == '_') && std::all_of(s.begin(), s.end(), [](char c) { return isalnum(uint8_t(c)) || c == '_' || c == '.' || c == '-'; });
}
// An existing smbfs mount of //…@host/share in what `mount` printed: host and share whole, as it writes spaces as %20.
std::string existing(const std::string &host, const std::string &share, const std::string &out) {
  static const std::regex line(R"(^//[^/]*@([^/@]+)/(.+?) on (.+?) \(smbfs)");
  const auto bare = [](std::string h) {
    if (h.size() > 1 && h[0] == '[' && h.back() == ']') h = h.substr(1, h.size() - 2);
    return js::lower(h);
  };
  for (const auto &l : lines(out)) {
    std::smatch m;
    if (!std::regex_search(l, m, line) || bare(m.str(1)) != bare(host)) continue;
    if (js::lower(uri::decode(m.str(2))) == js::lower(share)) return m.str(3);
  }
  return "";
}
// One argument on a Windows command line: Start-Process hands the elevated powershell.exe a single string.
std::string argument(const std::string &a) {
  if (!a.empty() && a.find_first_of(" \t\r\n\"") == a.npos) return a;
  std::string s = "\"";
  size_t slashes = 0;
  for (const char c : a) {
    if (c == '\\') { slashes++; continue; }
    s += std::string(c == '"' ? slashes * 2 + 1 : slashes, '\\') + c, slashes = 0;
  }
  return s + std::string(slashes * 2, '\\') + "\"";
}
std::string privately(const std::string &p, const std::string &text) { // for us alone: a password
  places::remove(p);
  const std::string bad = places::create(p, "");
  if (!bad.empty()) return bad;
#ifndef _WIN32
  ::chmod(p.c_str(), 0600);
#endif
  return places::add(p, text);
}

constexpr const char *kSetUp = R"SH(
set -e
PW=$(cat @PWFILE@); rm -f @PWFILE@
if ! command -v smbd >/dev/null 2>&1; then
  if [ -e /etc/NIXOS ]; then echo "On NixOS, enable services.samba.enable = true; in configuration.nix" >&2; exit 3;
  elif command -v apt-get >/dev/null 2>&1; then DEBIAN_FRONTEND=noninteractive apt-get install -y -q samba >/dev/null
  elif command -v dnf >/dev/null 2>&1; then dnf install -y -q samba >/dev/null
  elif command -v zypper >/dev/null 2>&1; then zypper --non-interactive -q install samba >/dev/null
  elif command -v pacman >/dev/null 2>&1; then pacman -S --noconfirm --needed samba >/dev/null
  else echo "Install Samba first (no package manager found)" >&2; exit 3; fi
fi
id @USER@ >/dev/null 2>&1 || useradd -r -M -d /nonexistent -s "$(command -v nologin || echo /bin/false)" -c 'TwinDesk file sharing (network only)' @USER@
printf '%s\n%s\n' "$PW" "$PW" | smbpasswd -s -a @USER@ >/dev/null
smbpasswd -e @USER@ >/dev/null
mkdir -p /etc/samba
[ -f /etc/samba/smb.conf ] || printf '[global]\n   workgroup = WORKGROUP\n' > /etc/samba/smb.conf
printf '# TwinDesk: the folder shared with the other computer (managed by TwinDesk)\n[@SHARE@]\n   comment = TwinDesk\n   path = %s\n   valid users = @USER@\n   force user = %s\n   read only = no\n   browseable = no\n   create mask = 0644\n   directory mask = 0755\n' @FOLDER@ @ME@ > @CONF@
grep -qxF 'include = @CONF@' /etc/samba/smb.conf || printf '\ninclude = @CONF@\n' >> /etc/samba/smb.conf
if command -v selinuxenabled >/dev/null 2>&1 && selinuxenabled; then chcon -R -t samba_share_t @FOLDER@ || true; setsebool -P samba_enable_home_dirs on || true; fi
if systemctl is-active -q ufw 2>/dev/null; then ufw allow samba >/dev/null 2>&1 || ufw allow 445/tcp >/dev/null; fi
if firewall-cmd --state >/dev/null 2>&1; then firewall-cmd --permanent --add-service=samba >/dev/null && firewall-cmd --reload >/dev/null; fi
for s in smbd smb; do if systemctl cat $s >/dev/null 2>&1; then systemctl enable $s >/dev/null 2>&1 || true; systemctl restart $s; fi; done
)SH";
constexpr const char *kUndo = R"SH(
rm -f @CONF@
[ -f /etc/samba/smb.conf ] && sed -i '\#^include = @CONF@$#d' /etc/samba/smb.conf
smbpasswd -x @USER@ >/dev/null 2>&1 || true
userdel @USER@ 2>/dev/null || true
smbcontrol all reload-config 2>/dev/null || true
)SH";
// All of them in one go: a folder's name may hold what looks like another.
std::string filled(const std::string &s, const std::vector<std::pair<std::string, std::string>> &with) {
  std::string o;
  for (size_t at = 0; at < s.size();) {
    const auto x = std::find_if(with.begin(), with.end(), [&](const auto &w) { return s.compare(at, w.first.size(), w.first) == 0; });
    if (x == with.end()) o += s[at++];
    else o += x->second, at += x->first.size();
  }
  return o;
}

bool reached(const std::string &host, int port, int ms) {
  addrinfo want{}, *l = nullptr;
  want.ai_socktype = SOCK_STREAM;
  if (getaddrinfo(host.c_str(), std::to_string(port).c_str(), &want, &l) || !l) return false;
  bool ok = false;
  if (const int s = int(::socket(l->ai_family, SOCK_STREAM, 0)); s >= 0) {
    net::nonblock(s);
    ::connect(s, l->ai_addr, socklen_t(l->ai_addrlen));
    pollfd p{decltype(pollfd::fd)(s), POLLOUT, 0};
    int e = 0;
    socklen_t n = sizeof e;
#ifdef _WIN32
    ok = WSAPoll(&p, 1, ms) == 1 && !getsockopt(SOCKET(s), SOL_SOCKET, SO_ERROR, reinterpret_cast<char *>(&e), &n) && !e;
#else
    ok = ::poll(&p, 1, ms) == 1 && !getsockopt(s, SOL_SOCKET, SO_ERROR, &e, &n) && !e;
#endif
    net::close(s);
  }
  freeaddrinfo(l);
  return ok;
}

} // namespace

void Smb::system(Loop &loop, Disk &disk, Hooks &h) {
  const auto live = std::make_shared<std::map<int, std::unique_ptr<Program>>>();
  const auto next = std::make_shared<int>(0);
  h.run = [&loop, live, next](const std::vector<std::string> &command, int ms, std::optional<std::string> input, Done done) {
#ifdef _WIN32
    _putenv_s("PSModulePath", ""); // from a PowerShell 7 terminal, Windows' own would load the wrong modules
#endif
    const int id = ++*next;
    Program::Options o;
    o.ms = ms, o.input = std::move(input);
    (*live)[id] = std::make_unique<Program>(loop, command, std::move(o), [&loop, live, id, done](const Program::Result &r) {
      loop.post([live, id] { live->erase(id); });
      done(r);
    });
  };
  h.reach = [&disk](const std::string &host, int port, std::function<void(bool)> done) {
    disk.run([=]() -> std::function<void()> { return [done, ok = reached(host, port, 3000)] { done(ok); }; });
  };
}

Smb::Smb(Loop &loop, Disk &disk, Hooks h) : loop_(loop), disk_(disk), h_(std::move(h)) {
  if (!mac()) known([] {});
  if (h_.kind == Kind::Linux) checkShare();
  for (const auto &id : h_.connected()) up(id);
}
std::string Smb::randomName() const {
  std::string o;
  for (const char c : h_.random(6)) o += "0123456789abcdef"[uint8_t(c) >> 4], o += "0123456789abcdef"[c & 15];
  return o;
}
Smb::~Smb() { alive_.reset(); }

void Smb::run(std::vector<std::string> command, int ms, Done done, std::optional<std::string> input) {
  h_.run(command, ms, std::move(input), [alive = std::weak_ptr<bool>(alive_), done = std::move(done)](const Program::Result &r) { if (alive.lock()) done(r); });
}
std::string Smb::at(const std::string &name) const { return places::join(h_.data, name); }
void Smb::set(std::initializer_list<std::pair<const char *, Json>> l) {
  Json c = cfg();
  for (const auto &[k, v] : l) c.set(k, v);
  h_.save(c);
}
bool Smb::on() const { return js::truthy(cfg()[mac() ? "sharing" : "shareOn"]); }
bool Smb::allowed(const std::string &id) const { // Show shared folders from
  const Json c = cfg(), &from = c[mac() ? "from" : "mountFrom"];
  return from.kind() != Json::Array || std::any_of(from.list().begin(), from.list().end(), [&](const Json &x) { return x.is(id); });
}
bool Smb::wanted(const std::string &id) const { return js::truthy(cfg()[mac() ? "connectPc" : "mountMac"]) && allowed(id); }
Smb::F Smb::find(const std::string &id) const {
  for (const auto &f : folders_) if (f->id == id) return f;
  return nullptr;
}
std::string Smb::folder() const {
  const std::string f = cfg()[mac() ? "folder" : "shareFolder"].s();
  return f.empty() ? places::join(h_.home, "MacShare") : f;
}

// ---- the devices ----

void Smb::up(const std::string &id) { // phones too: their Files app opens ours
  if (id.empty()) return;
  if (!find(id)) folders_.push_back(std::make_shared<Folder>()), folders_.back()->id = id;
  offer(id);
}
void Smb::moved(const std::string &id) { // onto Wi-Fi: its folder now, selected or not
  const F f = find(id);
  if (f && f->offered && (mac() || (!h_.ble(id) && wanted(id) && !f->there()))) mount(f);
}
void Smb::message(const std::string &from, const Json &m) {
  const F f = find(from);
  if (!f) return;
  if (m["t"].is("smb.state")) {
    if (!mac() && !m["share"].is(kShare)) return;
    f->peer = Json{{"mounted", js::truthy(m["mounted"])}, {"error", !m["error"].s().empty() ? m["error"] : mac() ? Json() : Json("")}};
    h_.change();
  } else if (m["t"].is("smb.revoke")) {
    if (mac()) f->offered = false;
    unmount(f, m["share"].s());
  } else if (m["t"].is("smb.offer")) {
    if (!mac() && (m["share"].kind() != Json::String || m["user"].kind() != Json::String || m["password"].kind() != Json::String)) return;
    f->offered = true, f->share = m["share"].s(), f->user = m["user"].s(), f->password = m["password"].s(), f->host = h_.address(from);
    f->port = m["port"].i() > 0 && m["port"].i() < 65536 ? m["port"].i() : 445;
    if (!mac() && !js::truthy(cfg()["mountMac"])) return state(f, f->share, false, kOff);
    mount(f);
  }
}
void Smb::toAll(const Json &m) { for (const auto &id : h_.connected()) h_.send(id, m); }
void Smb::state(const F &f, const std::string &share, bool mounted, const std::string &error) {
  Json m{{"t", "smb.state"}, {"share", share}, {"mounted", mounted}};
  if (!error.empty()) m.set("error", error);
  h_.send(f->id, m);
  h_.change();
}

// ---- their folder here ----

void Smb::mount(const F &f, bool now, std::function<void()> then) {
  if (mac()) return mountMac(f, std::move(then));
  if (!now && !allowed(f->id)) return; // Open connects it all the same
  if (!now && h_.ble(f->id)) { // it waits for Wi-Fi; Open connects it over Wi-Fi Direct
    f->error.clear();
    return h_.change();
  }
  if (!f->offered || h_.address(f->id).empty() || f->busy) return;
  if (!shareName(f->share)) return state(f, f->share, false, "Bad share name");
  f->busy = true, h_.change();
  windows() ? mountWindows(f, std::move(then)) : mountLinux(f, std::move(then));
}
void Smb::mounted(const F &f, const std::string &bad, std::function<void()> then) {
  f->busy = false;
  if (!bad.empty()) f->path.clear(), f->uri.clear();
  f->error = bad.empty() || mac() ? bad : "Couldn’t connect {name}’s folder: " + bad;
  if (f->offered) state(f, f->share, bad.empty(), bad);
  h_.change();
  if (then) then();
}

// The folder GVFS shows a mounted smb:// at; "": it isn't mounted.
void Smb::localPath(const std::string &uri, std::function<void(const std::string &)> then) {
  run({"gio", "info", "-a", "standard::name", uri}, 8000, [then](const Program::Result &r) {
    if (!r.code) for (const auto &l : lines(r.out)) if (l.rfind("local path:", 0) == 0) {
      const std::string p = js::trim(l.substr(11));
      return then(places::taken(p) ? p : "");
    }
    then("");
  });
}
void Smb::mountLinux(const F &f, std::function<void()> then) {
  std::string host = h_.address(f->id);
  if (host.rfind("::ffff:", 0) == 0) host = host.substr(7);
  if (host.find(':') != host.npos) host = "[" + host + "]";
  const std::string uri = "smb://WORKGROUP;" + uri::encode(f->user) + "@" + host + "/" + uri::encode(f->share);
  localPath(uri, [=](const std::string &local) {
    if (!local.empty()) return f->uri = uri, f->path = local, mounted(f, "", then);
    run({"gio", "mount", uri}, 30000, [=](const Program::Result &r) {
      const std::string said = r.out + r.err;
      if (r.code && !has(said, "already mounted")) {
        std::string bad;
        for (std::string l : lines(said)) {
          static const std::regex asked("^(Password|User|Domain)[^:]*:\\s*", std::regex::icase);
          l = js::trim(std::regex_replace(l, asked, ""));
          if (!l.empty()) bad = l;
        }
        if (!r.started) bad = "connecting network folders needs GVFS (the gio command)";
        else if (r.code < 0) bad = "it took too long";
        return mounted(f, bad.empty() ? "gio mount failed (" + std::to_string(r.code) + ")" : bad, then);
      }
      localPath(uri, [=](const std::string &local) { f->uri = uri, f->path = local, mounted(f, "", then); });
    }, f->password + "\n");
  });
}
void Smb::mountWindows(const F &f, std::function<void()> then) {
  const std::string address = h_.address(f->id), unc = "\\\\" + address + "\\" + f->share;
  run({"net.exe", "use"}, 45000, [=](const Program::Result &r) {
    static const std::regex drive(R"(\b([A-Z]:)\s+(\\\\\S+))", std::regex::icase);
    if (!r.code) for (const auto &l : lines(r.out)) {
      std::smatch m;
      if (!std::regex_search(l, m, drive) || js::lower(m.str(2)) != js::lower(unc)) continue;
      f->path = m.str(1), f->path[0] = char(toupper(f->path[0]));
      return mounted(f, "", then);
    }
    run({"cmdkey.exe", "/add:" + address, "/user:" + f->user, "/pass:" + f->password}, 45000, [=](const Program::Result &r) {
      if (r.code) return mounted(f, why(r, false), then);
      std::string letter;
      for (const char *c = "ZYXWVUTSRQPONMLKJIHG"; *c && letter.empty(); c++) if (!places::taken(std::string(1, *c) + ":\\")) letter = std::string(1, *c) + ":";
      if (letter.empty()) return mounted(f, "No free drive letter", then);
      run({"net.exe", "use", letter, unc, "/persistent:no"}, 45000, [=](const Program::Result &r) {
        if (r.code) return mounted(f, why(r, false), then);
        f->path = letter;
        // Its name in This PC, instead of the share's path.
        const std::string name = h_.name(f->id);
        run({"reg.exe", "add", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\MountPoints2\\##" + address + "#" + f->share, "/v", "_LabelFromReg", "/t", "REG_SZ", "/d",
          "TwinDesk on " + (name.empty() ? "the other computer" : name), "/f"}, 45000, [](const Program::Result &) {});
        mounted(f, "", then);
      });
    });
  });
}
void Smb::mountMac(const F &f, std::function<void()> then) {
  const auto no = [&] { h_.change(), then ? then() : void(); };
  if (!f->offered || !wanted(f->id) || f->busy) return no();
  if (!f->path.empty() && places::taken(f->path)) return state(f, f->share, true), no();
  if (h_.ble(f->id)) return no();
  if (const std::string now = h_.address(f->id); !now.empty()) f->host = now; // where the session is now
  f->path.clear(), f->error.clear(), f->busy = true;
  h_.change();
  h_.reach(f->host, f->port, safe<bool>([=](bool ok) {
    const auto done = [=](const std::string &bad) {
      mounted(f, bad, then);
      if (bad.empty() && !std::exchange(f->shown, true)) h_.show(f->path); // seen right away; it's in Finder's sidebar too
    };
    if (!ok) return done("can’t reach " + f->host + ". Check its firewall.");
    const std::string url = "smb://" + f->host + (f->port == 445 ? "" : ":" + std::to_string(f->port)) + "/" + uri::encode(f->share);
    h_.helper("smbMount", Json{{"url", url}, {"user", f->user}, {"password", f->password}}, 60000, [this, f, done, alive = std::weak_ptr<bool>(alive_)](const Json &r, const std::string &bad) {
      if (!alive.lock()) return;
      if (bad.empty()) return f->path = r["path"].s(), done("");
      run({"/sbin/mount"}, 10000, [=](const Program::Result &m) { // from the last run, still there
        f->path = existing(f->host, f->share, m.out);
        done(f->path.empty() ? bad : "");
      });
    });
  }));
}
void Smb::unmount(const F &f, const std::string &share, std::function<void()> then) {
  const auto done = [=] {
    if (!mac() && !share.empty()) f->offered = false, f->password.clear(), state(f, share, false);
    h_.change();
    if (then) then();
  };
  const std::string path = std::exchange(f->path, ""), uri = std::exchange(f->uri, "");
  if (mac()) {
    f->busy = false, f->error.clear();
    if (h_.wifi) h_.wifi(false, [](bool) {});
    if (path.empty()) return done();
    return h_.helper("smbUnmount", Json{{"path", path}}, 10000, [alive = std::weak_ptr<bool>(alive_), done](const Json &, const std::string &) { if (alive.lock()) done(); });
  }
  if (!windows()) return uri.empty() ? done() : run({"gio", "mount", "-u", uri}, 45000, [done](const Program::Result &) { done(); });
  const auto forget = [=] {
    const std::string address = h_.address(f->id);
    address.empty() ? done() : run({"cmdkey.exe", "/delete:" + address}, 45000, [done](const Program::Result &) { done(); });
  };
  path.empty() ? forget() : run({"net.exe", "use", path, "/delete", "/y"}, 45000, [forget](const Program::Result &) { forget(); });
}

void Smb::apply() {
  for (const F &f : folders_) {
    if (mac()) wanted(f->id) ? mount(f) : unmount(f, "");
    else if (!allowed(f->id)) f->there() ? unmount(f, "") : void();
    else if (js::truthy(cfg()["mountMac"])) f->offered ? mount(f) : void();
    else if (f->there()) unmount(f, "", [=] { if (f->offered) state(f, f->share, false, kOff); });
  }
}
void Smb::open(const std::string &id) {
  F f = id.empty() ? current() : find(id);
  if (mac() && id.empty() && (!f || (f->path.empty() && !f->offered))) for (const F &x : folders_) if (!x->path.empty()) { f = x; break; }
  if (!f) return;
  if (f->there()) {
    if (windows()) return h_.show(f->path + "\\");
    if (!f->path.empty()) return h_.show(f->path);
    return h_.show("smb://" + f->uri.substr(f->uri.find('@') + 1));
  }
  if (!id.empty() || !f->offered || !h_.wifi || !h_.ble(f->id) || f->busy || waiting_) return;
  waiting_ = true;
  if (mac()) f->path.clear(), f->error.clear(), f->busy = true, h_.change();
  h_.wifi(true, safe<bool>([this, f](bool ok) {
    waiting_ = false;
    if (mac()) {
      f->busy = false;
      if (!ok) return f->error = "Wi-Fi Direct didn’t come up", h_.change();
      f->shown = false; // shown once it's there
      return mountMac(f, [this, f] { if (f->path.empty()) h_.wifi(false, [](bool) {}); });
    }
    if (ok) mount(f, true, [this, f] { f->there() ? open(f->id) : void(); });
  }));
}

// ---- ours ----

void Smb::known(std::function<void()> then) {
  if (known_) return then();
  waits_.push_back(std::move(then));
  if (std::exchange(opening_, true)) return;
  const std::string file = mac() ? "" : at("smb-share.bin"), secret = mac() ? cfg()["secret"].s() : "";
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), file, secret, open = h_.open, mac = mac()]() -> std::function<void()> {
    std::optional<Creds> c;
    if (mac) {
      if (const auto pw = secret.empty() ? std::nullopt : open(js::unbase64(secret)); pw && !pw->empty()) c = Creds{kUser, *pw};
    } else if (const std::string raw = places::read(file); !raw.empty()) {
      const auto text = raw[0] == '{' ? std::optional<std::string>(raw) : open(raw); // '{': no keyring when it was saved
      Json j;
      if (text && Json::parse(*text, j) && j.kind() == Json::Object) c = Creds{j["user"].s(), j["password"].s()};
    }
    return [=] {
      if (!alive.lock()) return;
      if (!known_) creds_ = c, known_ = true;
      for (const auto &f : std::exchange(waits_, {})) f();
      h_.change();
    };
  });
}
void Smb::offer(const std::string &id) {
  if (!on()) return;
  known([this, id] { if (on() && creds_) h_.send(id, Json{{"t", "smb.offer"}, {"share", kShare}, {"user", creds_->user}, {"password", creds_->password}, {"port", 445}}); });
}
void Smb::offerAll() { for (const auto &id : h_.connected()) offer(id); }
std::string Smb::password() {
  if (!mac() || !on()) return "";
  if (!known_) known([] {});
  return creds_ ? creds_->password : "";
}

void Smb::checkShare(std::function<void()> then) {
  if (mac()) return then ? then() : void();
  if (windows()) return script("smb-path", {{"Share", kShare}}, false, [=](const std::string &out, const std::string &bad) {
    sharePath_ = bad.empty() ? js::trim(out) : "";
    h_.change();
    if (then) then();
  });
  sharePath_.clear();
  for (const auto &l : lines(places::read(h_.conf))) if (l.rfind("path", 0) == 0) {
    const size_t e = l.find('=');
    if (e == l.npos || !js::trim(l.substr(4, e - 4)).empty()) continue;
    sharePath_ = js::trim(l.substr(e + 1));
    break;
  }
  h_.change();
  if (then) then();
}

// On: the folder is shared (~/MacShare unless another was chosen); the system asks only the first time or after it changed. Off: the others let go
// of it, and the share and its account go, so no password is left that opens the folder.
void Smb::setShareOn(bool on) {
  if (!busy_.empty()) return;
  if (mac()) return on ? share(folder()) : unshare();
  known([=] {
    if (!busy_.empty()) return;
    if (!on) {
      if (creds_ || !sharePath_.empty()) return unshare();
      set({{"shareOn", false}});
      toAll(Json{{"t", "smb.revoke"}, {"share", kShare}});
      for (const F &f : folders_) f->peer = Json();
      return h_.change();
    }
    const std::string dir = folder(), bad = places::folder(dir);
    if (!bad.empty()) return say("Can’t create " + dir + ": " + bad);
    checkShare([=] {
      if (!creds_ || (windows() ? js::lower(sharePath_) != js::lower(dir) : sharePath_ != dir)) return share(dir);
      set({{"shareOn", true}, {"shareFolder", dir}});
      message_.clear();
      offerAll(), h_.change();
    });
  });
}
void Smb::chooseFolder(const std::string &path) {
  if (path.empty()) return;
  if (mac()) { // the old one goes first
    const auto then = [=] { set({{"folder", path}}), share(path); };
    if (!on()) return then();
    unshare();
    if (busy_.empty()) return;
    next_ = then; // unshared() runs it
    return;
  }
  if (on()) return share(path);
  set({{"shareFolder", path}}), h_.change();
}
void Smb::share(const std::string &dir) {
  if (!busy_.empty()) return;
  if (mac()) return shareMac(dir);
  if (!places::isFolder(dir)) return say("Pick a folder first");
  if (!windows() && dir.find_first_of("\r\n") != dir.npos) return say("That folder’s name can’t be shared");
  if (!windows() && !personName(h_.user)) return say("Unexpected user name");
  std::string password = js::base64(h_.random(18));
  for (char &c : password) if (c == '+' || c == '/' || c == '=') c = 'x';
  password = "Ms-" + password + "!7a"; // Windows wants all kinds of letters
  busy("setup");
  disk_.run([=, alive = std::weak_ptr<bool>(alive_), seal = h_.seal]() -> std::function<void()> {
    const std::string text = Json{{"user", kUser}, {"password", password}}.text();
    const auto sealed = seal(text);
    return [=] {
      if (!alive.lock()) return;
      if (windows() && !sealed) return message_ = "Windows can’t protect the password here (DPAPI unavailable)", busy("");
      const std::string bad = privately(at("smb-pw.tmp"), password);
      if (!bad.empty()) return message_ = "Sharing failed: " + bad, busy("");
      windows() ? shareWindows(dir, password, *sealed) : shareLinux(dir, password, sealed ? *sealed : text);
    };
  });
}
void Smb::shared(const std::string &dir, const std::string &password, const std::string &sealed) {
  creds_ = Creds{kUser, password}, known_ = true;
  privately(at("smb-share.bin"), sealed);
  set({{"shareOn", true}, {"shareFolder", dir}});
  message_.clear();
  offerAll();
}
void Smb::shareLinux(const std::string &dir, const std::string &password, const std::string &sealed) {
  const std::string script = filled(kSetUp, {{"@PWFILE@", quoted(at("smb-pw.tmp"))}, {"@USER@", kUser}, {"@SHARE@", kShare}, {"@CONF@", kConf}, {"@FOLDER@", quoted(dir)}, {"@ME@", quoted(h_.user)}});
  run({"pkexec", "sh", "-c", script}, 600000, [=](const Program::Result &r) {
    places::remove(at("smb-pw.tmp"));
    if (r.code) return message_ = r.code == 126 ? "The password prompt was closed" : "Sharing failed: " + why(r, true), busy("");
    checkShare();
    shared(dir, password, sealed);
    busy("");
  });
}
void Smb::shareWindows(const std::string &dir, const std::string &password, const std::string &sealed) {
  const std::string result = at("smb-result.txt");
  places::remove(result);
  script("smb-share", {{"PwFile", at("smb-pw.tmp")}, {"User", kUser}, {"Share", kShare}, {"Folder", dir}, {"Group", kGroup}, {"Result", result}}, true, [=](const std::string &, std::string bad) {
    if (bad.empty()) {
      std::string r = js::trim(places::read(result));
      if (r.empty()) r = "error: the setup didn’t finish";
      if (r != "ok") bad = r.rfind("error: ", 0) == 0 ? r.substr(7) : r;
    }
    places::remove(at("smb-pw.tmp")), places::remove(result);
    if (bad.empty()) shared(dir, password, sealed);
    else message_ = has(bad, "cancel") ? "The administrator prompt was declined" : "Sharing failed: " + bad;
    busy("");
  });
}
void Smb::shareMac(const std::string &dir) {
  message_.clear();
  if (const std::string bad = places::folder(dir); !bad.empty()) return say(bad);
  std::string pw = js::base64(h_.random(18));
  for (char &c : pw) c = c == '+' ? '-' : c == '/' ? '_' : c;
  const std::string file = places::join(h_.tmp, "macshare-" + randomName());
  if (const std::string bad = privately(file, pw); !bad.empty()) return say(bad);
  busy("setup");
  asAdmin("smb-share.sh", {dir, file}, "TwinDesk wants to share a folder with the other computer.", [=](const std::string &bad) {
    places::remove(file);
    if (!bad.empty()) return message_ = bad == "cancelled" ? "" : bad, busy("");
    disk_.run([=, alive = std::weak_ptr<bool>(alive_), seal = h_.seal]() -> std::function<void()> { // asked for here, with the person at the Mac
      const auto sealed = seal(pw);
      return [=] {
        if (!alive.lock()) return;
        creds_ = Creds{kUser, pw}, known_ = true;
        set({{"sharing", true}, {"folder", dir}, {"secret", sealed ? js::base64(*sealed) : ""}});
        offerAll();
        busy("");
      };
    });
  });
}

void Smb::unshare() {
  if (!busy_.empty()) return;
  if (mac() && !on()) {
    for (const F &f : folders_) f->peer = Json();
    return h_.change();
  }
  if (!mac()) toAll(Json{{"t", "smb.revoke"}, {"share", kShare}});
  message_.clear(); // of last time
  busy("remove");
  if (mac()) return asAdmin("smb-unshare.sh", {cfg()["folder"].s()}, "TwinDesk wants to stop sharing the folder.", [=](const std::string &bad) { unshared(bad, bad == "cancelled"); });
  if (windows()) return script("smb-unshare", {{"Share", kShare}, {"User", kUser}}, true, [=](const std::string &, const std::string &bad) { unshared(bad, has(bad, "cancel")); });
  run({"pkexec", "sh", "-c", filled(kUndo, {{"@CONF@", kConf}, {"@USER@", kUser}})}, 120000, [=](const Program::Result &r) { unshared(r.code ? why(r, true) : "", r.code == 126); });
}
void Smb::unshared(const std::string &bad, bool cancelled) {
  if (bad.empty()) { // declined: it's still shared, so its password stays known and Remove can try again
    creds_.reset(), known_ = true;
    if (!mac()) places::remove(at("smb-share.bin"));
  }
  if (mac()) {
    message_ = cancelled ? "" : bad;
    if (bad.empty()) toAll(Json{{"t", "smb.revoke"}, {"share", kShare}}), set({{"sharing", false}, {"secret", ""}});
  } else {
    message_ = cancelled ? "Cancelled. The folder is still shared." : bad;
    set({{"shareOn", false}});
  }
  if (!on()) for (const F &f : folders_) f->peer = Json();
  const auto then = [=] {
    busy("");
    if (const auto next = std::exchange(next_, nullptr)) next(); // another folder was chosen (Mac)
  };
  h_.kind == Kind::Linux ? checkShare(then) : then();
}

// Our own scripts as they were shipped, never one written to temp nor an inline command: that is what antivirus programs look for.
void Smb::script(const std::string &name, const std::vector<std::pair<std::string, std::string>> &args, bool elevated, std::function<void(const std::string &, const std::string &)> done) {
  if (const std::string no = elevated ? h_.refuse(name) : ""; !no.empty()) return done("", no);
  const auto file = [&](const std::string &n) { return places::join(h_.scripts, n + ".ps1"); };
  const char *const windows = getenv("SystemRoot");
  const std::vector<std::string> base{"-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"};
  std::vector<std::string> line = base, command{places::join(places::join(places::join(places::join(windows ? windows : "C:\\Windows", "System32"), "WindowsPowerShell"), "v1.0"), "powershell.exe")};
  line.push_back(file(name));
  for (const auto &[k, v] : args) if (!v.empty()) line.push_back("-" + k), line.push_back(v);
  if (elevated) {
    std::string one;
    for (const auto &a : line) one += (one.empty() ? "" : " ") + argument(a);
    line = base, line.push_back(file("elevate")), line.push_back("-ArgLine"), line.push_back(one);
  }
  command.insert(command.end(), line.begin(), line.end());
  run(command, elevated ? 120000 : 60000, [=](const Program::Result &r) {
    if (!r.code) return done(r.out, "");
    const std::string said = js::trim(js::trim(r.err).substr(0, js::trim(r.err).find('\n')));
    if (r.code < 0 && r.started) return done("", std::string("Timed out") + (elevated ? " waiting for the administrator prompt (it may be behind other windows)" : ""));
    done("", !said.empty() ? said : "PowerShell exited with " + std::to_string(r.code));
  });
}
// One of mac/scripts as root, through macOS' own prompt: a copy in a private folder, as root may not read a privacy-protected one.
void Smb::asAdmin(const std::string &name, const std::vector<std::string> &args, const std::string &prompt, std::function<void(const std::string &)> done) {
  const std::string dir = places::join(h_.tmp, "macshare-" + randomName()), copy = places::join(dir, name), text = places::read(places::join(h_.scripts, name));
  std::string bad = places::taken(dir) ? "a folder of that name is there" : places::folder(dir);
#ifndef _WIN32
  if (bad.empty()) ::chmod(dir.c_str(), 0700);
#endif
  if (bad.empty()) bad = text.empty() ? name + " is missing" : places::create(copy, text);
#ifndef _WIN32
  if (bad.empty()) ::chmod(copy.c_str(), 0700);
#endif
  const auto gone = [=] { places::remove(copy), places::removeFolder(dir); };
  if (!bad.empty()) return gone(), done(bad);
  std::string command = "/bin/sh " + quoted(copy);
  for (const auto &a : args) command += " " + quoted(a);
  run({"/usr/bin/osascript", "-e", "do shell script " + Json(command).text() + " with prompt " + Json(prompt).text() + " with administrator privileges"}, 120000, [=](const Program::Result &r) {
    gone();
    if (!r.code) return done("");
    const std::string said = js::trim(r.err);
    done(said.find("User canceled") != said.npos || said.find("-128") != said.npos ? "cancelled" : said.empty() ? "it took too long" : said);
  });
}

// ---- the pages ----

Json Smb::view() const {
  const F f = current();
  Json drives = Json::List{};
  for (const F &x : folders_) if (x->there()) drives.push(Json{{"id", x->id}, {"name", h_.name(x->id)}, {mac() ? "path" : "drive", x->path.empty() ? x->uri : x->path}, {"selected", x == f}});
  const auto text = [](const std::string &s) { return s.empty() ? Json() : Json(s); };
  if (mac()) return Json{
    {"pcOffered", f && f->offered}, {"pcShare", f && f->offered ? Json("\\\\" + f->host + "\\" + f->share) : Json()}, {"defaultFolder", places::join(h_.home, "MacShare")},
    {"mounted", text(f ? f->path : "")}, {"mountError", text(f ? f->error : "")}, {"mounting", f && f->busy},
    {"wifi", f && f->offered && wanted(f->id) && f->path.empty() && h_.ble(f->id) && h_.wifi}, {"shareBusy", !busy_.empty()}, {"shareError", text(message_)},
    {"peer", f ? f->peer : Json()}, {"drives", drives}};
  return Json{
    {"busy", busy_}, {"message", message_}, {"sharing", on() && creds_}, {"peer", f ? f->peer : Json()}, {"macShare", f && f->offered ? f->share : ""},
    {"drive", f ? (f->path.empty() ? f->uri : f->path) : ""}, {"mountMessage", f ? f->error : ""}, {"wifi", f && !f->there() && f->offered && h_.ble(f->id)},
    {"folder", folder()}, {"drives", drives}};
}

} // namespace td
