// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "camdriver.h"
#include "crypto.h"
#include "js.h"
#include "jspath.h"
#include "places.h"
#include <algorithm>
#include <cstdlib>
#ifdef _WIN32
#include "windows/text.h"
#endif

namespace td {
namespace {

namespace fs = std::filesystem;
const char *const kName = "TwinDesk Camera", *const kObs = "OBS Virtual Camera";
const char *const kClosed = "The password prompt was closed";

std::string trim(const std::string &s) {
  const size_t a = s.find_first_not_of(" \t\r\n\v\f"), b = s.find_last_not_of(" \t\r\n\v\f");
  return a == s.npos ? "" : s.substr(a, b - a + 1);
}
std::vector<std::string> lines(const std::string &s) {
  std::vector<std::string> l;
  for (size_t at = 0;;) {
    const size_t n = s.find('\n', at);
    l.push_back(s.substr(at, n == s.npos ? n : n - at));
    if (n == s.npos) return l;
    at = n + 1;
  }
}
std::string env(const char *n, const char *other = "") {
  const char *v = std::getenv(n);
  return v && *v ? v : other;
}
template <class V> std::string failed(const V &command, const Program::Result &r) { // Node's own words for it
  std::string s = "Command failed:";
  for (const auto &a : command) s += " " + std::string(a);
  return s + "\n" + r.err;
}

class Base : public CamDriver {
public:
  Base(Clock &clock, Loop *loop, CamPlaces p, CamRun run, std::function<void(const std::string &)> log) : clock_(clock), at_(std::move(p)), run_(std::move(run)), log_(std::move(log)), disk_(loop) {}
  ~Base() override { alive_.reset(); }

protected:
  template <class F> auto safe(F f) {
    return [alive = std::weak_ptr<bool>(alive_), f = std::move(f)](auto &&...a) { if (!alive.expired()) f(std::forward<decltype(a)>(a)...); };
  }
  void run(std::vector<std::string> command, int ms, CamRun::Done done, std::function<void(const std::string &)> out = {}) { run_.run(std::move(command), ms, std::move(out), safe(std::move(done))); }
  template <class T> void look(std::function<T()> job, std::function<void(T)> then) { // on the disk's thread
    disk_.run([this, job = std::move(job), then = std::move(then)]() -> std::function<void()> { return safe([then, x = job()] { then(x); }); });
  }
  void after(int ms, std::function<void()> fn) { clock_.after(ms, safe(std::move(fn))); }
  std::unique_ptr<Feed> start(std::vector<std::string> command, Of of) {
    return run_.feed(std::move(command), std::move(of), safe([this](const std::string &s) { log_("[vcam] " + trim(s)); }));
  }

  Clock &clock_;
  const CamPlaces at_;
  const CamRun run_;
  const std::function<void(const std::string &)> log_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);

private:
  InOrder disk_; // the last: it ends first
};

// ---- Linux ----

// Root, through pkexec. Its own options only when nothing else (OBS) has set v4l2loopback's: then a device of ours is added beside the others,
// for this start of the computer.
const char *const kInstall = R"sh(
set -e
if ! modinfo v4l2loopback >/dev/null 2>&1; then
  if command -v apt-get >/dev/null 2>&1; then DEBIAN_FRONTEND=noninteractive apt-get install -y -q v4l2loopback-dkms >/dev/null
  elif command -v dnf >/dev/null 2>&1; then dnf install -y -q v4l2loopback >/dev/null
  elif command -v zypper >/dev/null 2>&1; then zypper --non-interactive -q install v4l2loopback-kmp-default >/dev/null
  elif command -v pacman >/dev/null 2>&1; then pacman -S --noconfirm --needed v4l2loopback-dkms >/dev/null
  else echo "Install v4l2loopback first (no package manager found)" >&2; exit 3; fi
fi
modinfo v4l2loopback >/dev/null 2>&1 || { echo "v4l2loopback didn't build for this kernel: install its headers (linux-headers-$(uname -r))" >&2; exit 4; }
OTHERS=$(grep -ls 'options v4l2loopback' /etc/modprobe.d/*.conf 2>/dev/null | grep -v twindesk-vcam.conf || true)
if [ -z "$OTHERS" ]; then
  printf 'v4l2loopback\n' > /etc/modules-load.d/twindesk-vcam.conf
  printf 'options v4l2loopback devices=1 exclusive_caps=1 card_label="TwinDesk Camera"\n' > /etc/modprobe.d/twindesk-vcam.conf
fi
if lsmod | grep -q '^v4l2loopback '; then
  if command -v v4l2loopback-ctl >/dev/null 2>&1 && v4l2loopback-ctl add -n "TwinDesk Camera" -x 1 >/dev/null 2>&1; then :
  elif modprobe -r v4l2loopback 2>/dev/null; then modprobe v4l2loopback devices=1 exclusive_caps=1 card_label="TwinDesk Camera"
  else echo "v4l2loopback is in use by another app: close it (OBS?) and try again" >&2; exit 5; fi
else
  modprobe v4l2loopback devices=1 exclusive_caps=1 card_label="TwinDesk Camera" 2>/tmp/twindesk-vcam.err || {
    grep -qi 'key was rejected\|required key' /tmp/twindesk-vcam.err && echo "Secure Boot doesn't take the unsigned v4l2loopback module: enroll its key (mokutil) or sign it" >&2 || cat /tmp/twindesk-vcam.err >&2
    exit 6
  }
fi
)sh";

class LinuxCam final : public Base {
public:
  using Base::Base;
  bool always() const override { return true; }
  void check(const std::string &, Checked done) override {
    look<Is>([this] {
      if (!jspath::exists(tool())) return Is{false, false, "Not in this build of TwinDesk", ""};
      return Is{true, !device().empty(), "", ""};
    }, std::move(done));
  }
  void install(std::function<void(const std::string &)>, const std::string &, Done done) override {
    root(kInstall, [this, done](const std::string &e) { e.empty() ? wait(30, done) : done(e); });
  }
  void remove(const std::string &, Done done) override { // our device goes; the module only when it's ours alone
    look<std::string>([this] { return device(); }, [this, done](std::string dev) {
      root("\nrm -f /etc/modules-load.d/twindesk-vcam.conf /etc/modprobe.d/twindesk-vcam.conf\nif [ -n \"" + dev + "\" ] && command -v v4l2loopback-ctl >/dev/null 2>&1 && v4l2loopback-ctl delete " + dev + " >/dev/null 2>&1; then :\nelse modprobe -r v4l2loopback; fi\n", done);
    });
  }
  std::unique_ptr<Feed> feed(const std::string &, Of of) override { return start({tool(), device()}, std::move(of)); }

private:
  std::string tool() const { return places::join(at_.tools, "twindesk-vcam"); }
  std::string device() const { // /dev/videoN of ours, or ""
    const std::string all = at_.root + "/sys/class/video4linux";
    auto l = places::names(all);
    std::sort(l.begin(), l.end(), js::before);
    for (const std::string &d : l) if (trim(places::read(places::join(places::join(all, d), "name"))) == kName && d.rfind("video", 0) == 0 && d.find_first_not_of("0123456789", 5) == d.npos) return "/dev/" + d;
    return "";
  }
  void root(const std::string &script, Done done) {
    std::vector<std::string> c{"pkexec", "sh", "-c", script};
#ifdef __linux__ // shared/pkexec.js: started so that nothing it starts may gain rights, the user's systemd asks instead
    const std::string status = places::read("/proc/self/status");
    if (const size_t i = status.find("\nNoNewPrivs:"); i != status.npos && trim(status.substr(i + 12, status.find('\n', i + 1) - i - 12)) == "1")
      for (const char *by : {"/usr/bin/systemd-run", "/bin/systemd-run", "/run/current-system/sw/bin/systemd-run"}) if (jspath::exists(by)) {
        c.insert(c.begin(), {by, "--user", "--wait", "--pipe", "--collect", "--quiet", "--"});
        break;
      }
#endif
    run(c, 600000, [done](const Program::Result &r, bool late) {
      const std::string last = lines(trim(r.err)).back();
      done(!r.code && !late ? "" : r.code == 126 ? kClosed : !last.empty() ? last : "pkexec failed");
    });
  }
  void wait(int more, Done done) { // the device comes a moment later
    look<bool>([this] { return !device().empty(); }, [this, more, done](bool there) {
      if (there) return done("");
      if (!more) return done(std::string("v4l2loopback is loaded but has no “") + kName + "” device");
      after(100, [this, more, done] { wait(more - 1, done); });
    });
  }
};

// ---- Windows ----

class WindowsCam final : public Base {
public:
  using Base::Base;
  void check(const std::string &, Checked done) override {
    if (at_.build < 22000) return done(Is{false, false, "Needs Windows 11: Windows 10 has no virtual cameras", ""});
    look<bool>([this] { return jspath::exists(exe()) && jspath::exists(dll()); }, [this, done](bool there) {
      if (!there) return done(Is{false, false, "Not in this build of TwinDesk", ""});
      struct Both { int left = 2; bool all = true; }; // at once
      const auto one = [done, b = std::make_shared<Both>()](bool ok) {
        b->all &= ok;
        if (!--b->left) done(Is{true, b->all, "", ""});
      };
      registered(one), ask("status", [one](const Json &st) { one(st["camera"].yes()); });
    });
  }
  // One prompt when this build's DLL isn't the registered one; adding the camera needs none.
  void install(std::function<void(const std::string &)>, const std::string &, Done done) override {
    registered([this, done](bool reg) {
      if (reg) return add(done);
      look<std::string>([this] {
        std::error_code e;
        fs::remove(fs::u8path(log()), e);
        return dllName();
      }, [this, done](std::string name) {
        if (name.empty()) return done("The virtual camera’s file can’t be read");
        elevated({"-Dll", dll(), "-Name", name, "-Log", log()}, [this, done](std::string error) {
          if (!error.empty()) {
            std::string low = error;
            for (char &c : low) if (c >= 'A' && c <= 'Z') c = char(c + 32);
            return done(low.find("cancel") != low.npos ? "The administrator prompt was declined" : error);
          }
          look<std::string>([this] {
            std::error_code e;
            std::string s = jspath::exists(log()) ? places::read(log()) : "error: the setup didn’t finish";
            if (s.rfind("\xEF\xBB\xBF", 0) == 0) s.erase(0, 3);
            fs::remove(fs::u8path(log()), e);
            return trim(s);
          }, [this, done](std::string r) { r == "ok" ? add(done) : done(r.rfind("error: ", 0) == 0 ? r.substr(7) : r); });
        });
      });
    });
  }
  void remove(const std::string &, Done done) override {
    ask("remove", [done](const Json &r) { done(r["ok"].yes() ? "" : r["error"] ? r["error"].s() : "unknown"); });
  }
  std::unique_ptr<Feed> feed(const std::string &, Of of) override { return start({exe(), "feed"}, std::move(of)); }

private:
  std::string file(const std::string &dir, const std::string &name) const { return dir + (kWindows ? "\\" : "/") + name; }
  std::string exe() const { return file(at_.tools, "twindesk-vcam.exe"); }
  std::string dll() const { return file(at_.tools, "twindesk-vcam-" + at_.arch + ".dll"); }
  std::string log() const { return file(at_.data, "vcam-result.txt"); }
  std::string system(const std::string &rest) const { return at_.root + (at_.root.empty() ? env("SystemRoot", "C:\\Windows") : "") + "\\System32\\" + rest; }
  std::string dllName() const { // its own hash: an older copy may still be loaded
    const std::string b = places::read(dll());
    return b.empty() ? "" : "twindesk-vcam-" + at_.arch + "-" + sha256Hex(b).substr(0, 12) + ".dll";
  }
  void registered(std::function<void(bool)> then) { // is this build's the registered one?
    run({system("reg.exe"), "query", "HKLM\\Software\\Classes\\CLSID\\{36D4122A-6D38-4C6A-B622-E9DD756F6C5D}\\InprocServer32", "/ve"}, 20000, [this, then](const Program::Result &r, bool) {
      std::string is;
      if (const size_t i = r.out.find("REG_SZ"); i != r.out.npos && i + 6 < r.out.size() && isspace(uint8_t(r.out[i + 6]))) is = trim(lines(r.out.substr(i + 6))[0]);
      look<bool>([this, is] {
        const std::string name = dllName(), want = file(file(file(at_.root.empty() ? env("ProgramData", "C:\\ProgramData") : at_.root, "TwinDesk"), "vcam"), name);
        const auto low = [](const std::string &s) { return places::lower(s); };
        return !name.empty() && low(is) == low(want) && jspath::exists(want);
      }, then);
    });
  }
  void ask(const std::string &what, std::function<void(const Json &)> then) {
    run({exe(), what}, 20000, [this, what, then](const Program::Result &r, bool) {
      Json o;
      if (!Json::parse(trim(lines(trim(r.out)).back()), o) || o.kind() != Json::Object) o = Json{std::initializer_list<std::pair<std::string, Json>>{}};
      if (r.code && !js::truthy(o["error"])) o.set("error", failed(std::vector<std::string>{exe(), what}, r));
      then(o);
    });
  }
  void add(Done done) {
    ask("status", [this, done](const Json &st) {
      if (st["camera"].yes()) return done("");
      ask("add", [done](const Json &r) { done(r["ok"].yes() ? "" : "Windows didn’t add the camera: " + (r["error"] ? r["error"].s() : "unknown")); });
    });
  }
  static std::string quote(const std::string &a) { // Start-Process hands the elevated one a single text (ps.js)
    if (!a.empty() && a.find_first_of(" \t\r\n\"") == a.npos) return a;
    std::string s = "\"";
    size_t slashes = 0;
    for (const char c : a) {
      if (c == '\\') { slashes++; continue; }
      s.append(c == '"' ? slashes * 2 + 1 : slashes, '\\') += c;
      slashes = 0;
    }
    return s.append(slashes * 2, '\\') + "\"";
  }
  void elevated(const std::vector<std::string> &args, Done done) {
    const std::vector<std::string> base{"-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"};
    std::string line;
    auto all = base;
    all.push_back(file(at_.scripts, "vcam-install.ps1")), all.insert(all.end(), args.begin(), args.end());
    for (const auto &a : all) line += (line.empty() ? "" : " ") + quote(a);
    std::vector<std::string> c{system("WindowsPowerShell\\v1.0\\powershell.exe")};
    c.insert(c.end(), base.begin(), base.end());
    c.insert(c.end(), {file(at_.scripts, "elevate.ps1"), "-ArgLine", line});
    run(c, 120000, [done](const Program::Result &r, bool late) {
      if (!r.code && !late) return done("");
      const std::string first = trim(lines(trim(r.err))[0]);
      done(!first.empty() ? first : late ? "Timed out waiting for the administrator prompt (it may be behind other windows)" : "PowerShell exited with " + std::to_string(r.code));
    });
  }
  static constexpr bool kWindows =
#ifdef _WIN32
    true;
#else
    false;
#endif
};

// ---- the Mac ----

class MacCam final : public Base {
public:
  using Base::Base;
  std::vector<std::pair<std::string, std::string>> targets() const override { return {{"obs", kObs}, {"twindesk", kName}}; }
  std::string name(const std::string &t) const override { return t == "obs" ? kObs : kName; }
  bool removable(const std::string &t) const override { return t != "obs"; }
  void check(const std::string &t, Checked done) override {
    struct There { bool tool, extension, obs; };
    look<There>([this] {
      return There{jspath::exists(tool()), jspath::exists(at_.contents + "/Library/SystemExtensions/org.macshare.mac.camera.systemextension"),
        jspath::exists(at_.root + "/Applications/OBS.app") || jspath::exists(env("HOME") + "/Applications/OBS.app")};
    }, [this, t, done](There x) {
      if (t == "obs") {
        if (!x.tool) return done(Is{false, false, "Not in this build", ""});
        return ask({"status", "--name", kObs}, 20000, [done, x](const Json &r) {
          if (r["camera"].yes()) return done(Is{true, true, "", ""});
          done(Is{true, false, x.obs ? "Turn on OBS Virtual Camera in System Settings › General › Login Items & Extensions › Camera Extensions (or press Start Virtual Camera in OBS once), then turn this on again"
                                     : "Install OBS Studio and press Start Virtual Camera in it once, then turn this on again", ""});
        });
      }
      if (!x.tool || !x.extension) return done(Is{false, false, "Not in this build: macOS takes camera extensions only from TwinDesk signed by its developer (a release build). Choose OBS Virtual Camera instead", ""});
      if (at_.contents.rfind(at_.root + "/Applications/", 0) != 0) return done(Is{false, false, "Move TwinDesk to the Applications folder first: macOS installs camera extensions only from there", ""});
      ask({"status"}, 20000, [done](const Json &r) { done(Is{true, r["camera"].yes(), "", ""}); });
    });
  }
  void install(std::function<void(const std::string &)> say, const std::string &t, Done done) override {
    if (t == "obs") return check("obs", [done](const Is &r) { done(!r.message.empty() ? r.message : "OBS Virtual Camera isn’t here"); }); // OBS installs its own: check() said how
    ask({"activate"}, 310000, [this, done](const Json &r) {
      if (!js::truthy(r["ok"])) return done("macOS didn’t install the camera: " + (r["error"] ? r["error"].s() : "unknown"));
      if (js::truthy(r["reboot"])) return done("It’s installed after the Mac restarts");
      wait(30, done);
    }, [say](const Json &m) { if (js::truthy(m["approval"])) say("Allow it in System Settings › General › Login Items & Extensions › Camera Extensions (macOS asks once)"); });
  }
  void remove(const std::string &t, Done done) override {
    if (t == "obs") return done("");
    ask({"deactivate"}, 310000, [done](const Json &r) { done(js::truthy(r["ok"]) ? "" : r["error"] ? r["error"].s() : "unknown"); });
  }
  std::unique_ptr<Feed> feed(const std::string &t, Of of) override { return start(t == "obs" ? std::vector<std::string>{tool(), "feed", "--name", kObs} : std::vector<std::string>{tool(), "feed"}, std::move(of)); }

private:
  std::string tool() const { return at_.tools + "/twindesk-vcam"; }
  void ask(std::vector<std::string> args, int ms, std::function<void(const Json &)> then, std::function<void(const Json &)> line = {}) {
    args.insert(args.begin(), tool());
    const auto all = std::make_shared<std::string>();
    run(args, ms, [args, all, then](const Program::Result &r, bool late) {
      Json last;
      for (const std::string &l : lines(trim(*all))) if (Json x; Json::parse(trim(l), x)) last = x;
      if (last.kind() != Json::Object) last = Json{std::initializer_list<std::pair<std::string, Json>>{}};
      if ((r.code || late) && !js::truthy(last["error"]) && !last["ok"].yes()) last.set("error", late ? "it took too long" : failed(args, r));
      then(last);
    }, safe([all, line, at = std::make_shared<size_t>(0)](const std::string &d) {
      *all += d;
      for (size_t n; line && (n = all->find('\n', *at)) != all->npos; *at = n + 1) if (Json m; Json::parse(trim(all->substr(*at, n - *at)), m)) line(m);
    }));
  }
  void wait(int more, Done done) { // the new camera shows up in a moment
    ask({"status"}, 20000, [this, more, done](const Json &r) {
      if (r["camera"].yes() || more <= 1) return r["camera"].yes() ? done("") : after(200, [done] { done(""); });
      after(200, [this, more, done] { wait(more - 1, done); });
    });
  }
};

struct Fed final : CamDriver::Feed {
  std::unique_ptr<Program> p;
  void write(std::string b) override { p->write(std::move(b)); }
  void letGo() override { p->letGo(); }
};

} // namespace

CamRun CamRun::real(Loop &loop) {
  CamRun r;
  r.run = [&loop, all = std::make_shared<std::map<int, std::unique_ptr<Program>>>(), n = 0](std::vector<std::string> command, int ms, std::function<void(const std::string &)> out, Done done) mutable {
    const int id = ++n;
    const auto at = loop.now();
    Program::Options o;
    o.ms = ms, o.out = std::move(out);
    (*all)[id] = std::make_unique<Program>(loop, command, o, [&loop, id, at, ms, w = std::weak_ptr<std::map<int, std::unique_ptr<Program>>>(all), done](const Program::Result &x) {
      const auto l = w.lock();
      if (!l) return;
      const auto keep = std::move((*l)[id]);
      l->erase(id);
      done(x, x.code < 0 && loop.now() - at >= ms);
    });
  };
  r.feed = [&loop](std::vector<std::string> command, CamDriver::Of of, std::function<void(const std::string &)> said) -> std::unique_ptr<CamDriver::Feed> {
    Program::Options o;
    o.hold = true, o.out = [](const std::string &) {}, o.err = std::move(said), o.drain = of.drain;
    auto f = std::make_unique<Fed>();
    f->p = std::make_unique<Program>(loop, command, o, [exit = of.exit](const Program::Result &) { exit(); });
    return f;
  };
  return r;
}

CamPlaces CamPlaces::here(const std::string &app, const std::string &data) {
  CamPlaces p{};
  p.data = data;
  const fs::path a = fs::u8path(app);
#ifdef _WIN32
  p.system = Windows, p.tools = (a / ".." / "windows-helper" / "bin").lexically_normal().u8string(), p.scripts = (a / "scripts").u8string();
  const std::string own = env("PROCESSOR_ARCHITEW6432", env("PROCESSOR_ARCHITECTURE").c_str());
  p.arch = places::lower(own).find("arm64") != std::string::npos ? "arm64" : "x64";
  using Version = LONG(WINAPI *)(OSVERSIONINFOW *); // GetVersionEx says what the program's manifest claims
  OSVERSIONINFOW v{};
  v.dwOSVersionInfoSize = sizeof v;
  if (const HMODULE m = GetModuleHandleW(L"ntdll.dll")) if (const auto fn = reinterpret_cast<Version>(reinterpret_cast<void *>(GetProcAddress(m, "RtlGetVersion"))); fn && !fn(&v)) p.build = int(v.dwBuildNumber);
#elif defined __APPLE__
  p.system = Mac, p.contents = (a / ".." / ".." / "..").lexically_normal().u8string();
  if (p.contents.size() > 1 && p.contents.back() == '/') p.contents.pop_back();
  p.tools = p.contents + "/MacOS";
#else
  p.system = Linux, p.tools = (a / ".." / "linux-helper" / "bin").lexically_normal().u8string();
#endif
  return p;
}

std::unique_ptr<CamDriver> camDriver(Clock &clock, Loop *loop, CamPlaces places, CamRun run, std::function<void(const std::string &)> log) {
  switch (places.system) {
    case CamPlaces::Linux: return std::make_unique<LinuxCam>(clock, loop, std::move(places), std::move(run), std::move(log));
    case CamPlaces::Windows: return std::make_unique<WindowsCam>(clock, loop, std::move(places), std::move(run), std::move(log));
    default: return std::make_unique<MacCam>(clock, loop, std::move(places), std::move(run), std::move(log));
  }
}

} // namespace td
