// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "selfupdate.h"
#include "js.h"
#include <chrono>
#include <filesystem>
#include <fstream>
#include <openssl/evp.h>
#include <thread>
#ifdef _WIN32
#include "windows/text.h"
#include <objbase.h>
#include <process.h>
#include <shellapi.h>
#else
#include <unistd.h>
#endif

namespace td {
namespace fs = std::filesystem;
namespace {

fs::path at(const std::string &p) { return fs::u8path(p); }
std::string text(const fs::path &p) { return p.u8string(); }

bool exists(const std::string &p) {
  std::error_code e;
  return fs::exists(at(p), e);
}
bool writable(const std::string &p) {
#ifdef _WIN32
  return exists(p);
#else
  return access(p.c_str(), W_OK) == 0;
#endif
}
void remove(const std::string &p) {
  std::error_code e;
  fs::remove_all(at(p), e);
}
std::string trim(const std::string &s) {
  const char *space = " \t\r\n";
  const size_t a = s.find_first_not_of(space);
  return a == std::string::npos ? "" : s.substr(a, s.find_last_not_of(space) - a + 1);
}

Program::Result runNow(const std::vector<std::string> &command, int ms) { // on a thread that may wait
  Loop loop;
  Program::Result o;
  Program::Options options;
  options.ms = ms, options.most = 4 * 1024 * 1024;
  Program p(loop, command, options, [&](const Program::Result &r) { o = r, loop.stop(); });
  loop.run();
  return o;
}

// shared/pkexec.js: an app that was started so that nothing it starts may gain rights has the user's systemd ask instead.
std::vector<std::string> mayAsk(std::vector<std::string> command) {
#ifdef __linux__
  if (at(command[0]).filename() != "pkexec") return command;
  std::ifstream f("/proc/self/status");
  bool held = false;
  for (std::string l; std::getline(f, l);) if (l.rfind("NoNewPrivs:", 0) == 0) held = trim(l.substr(11)) == "1";
  if (held) for (const char *by : {"/usr/bin/systemd-run", "/bin/systemd-run", "/run/current-system/sw/bin/systemd-run"}) if (exists(by)) {
    std::vector<std::string> o{by, "--user", "--wait", "--pipe", "--collect", "--quiet", "--"};
    o.insert(o.end(), command.begin(), command.end());
    return o;
  }
#endif
  return command;
}

std::string hashOf(const std::string &file) {
  std::ifstream f(at(file), std::ios::binary);
  const std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> h(EVP_MD_CTX_new(), EVP_MD_CTX_free);
  EVP_DigestInit_ex(h.get(), EVP_sha256(), nullptr);
  std::vector<char> b(1 << 20);
  while (f.read(b.data(), std::streamsize(b.size())), f.gcount() > 0) EVP_DigestUpdate(h.get(), b.data(), size_t(f.gcount()));
  if (f.bad() || !f.eof()) return "";
  unsigned char d[32];
  EVP_DigestFinal_ex(h.get(), d, nullptr);
  std::string o;
  for (const unsigned char c : d) o += "0123456789abcdef"[c >> 4], o += "0123456789abcdef"[c & 15];
  return o;
}
std::string digestOf(const Json &d) { // "sha256:…", as GitHub gives it; "": none
  std::string s = d["digest"].s();
  for (char &c : s) c = char(tolower(uint8_t(c)));
  if (s.size() != 71 || s.rfind("sha256:", 0) != 0 || s.find_first_not_of("0123456789abcdef", 7) != std::string::npos) return "";
  return s.substr(7);
}
bool asItShouldBe(const std::string &file, const Json &d) {
  std::error_code e;
  if (!fs::is_regular_file(at(file), e)) return false;
  const std::string want = digestOf(d);
  if (!want.empty()) return hashOf(file) == want;
  const auto size = fs::file_size(at(file), e);
  return !e && d["size"] && double(size) == d["size"].num();
}
std::string safeName(const std::string &name) { // its last part, letters, digits and _.@+- ; the rest is _
  size_t from = name.find_last_of('/');
#ifdef _WIN32
  from = name.find_last_of("/\\:");
#endif
  std::string o;
  for (const char c : from == std::string::npos ? name : name.substr(from + 1)) {
    if (isalnum(uint8_t(c)) && uint8_t(c) < 128) o += c;
    else if (c && strchr("_.@+-", c)) o += c;
    else if ((uint8_t(c) & 0xc0) != 0x80) o += uint8_t(c) >= 0xf0 ? "__" : "_";
  }
  return o;
}

} // namespace

SelfUpdate::SelfUpdate(Loop &loop, Clock &clock, System s) : clock_(clock), s_(std::move(s)), away_(new Away{{}, &loop}) {
  if (!s_.run) s_.run = runNow;
  if (!s_.alone) s_.alone = Program::alone;
  if (!s_.there) s_.there = exists;
  if (!s_.installed) return;
  if (s_.platform == "mac") {
    const fs::path app = at(s_.exe).parent_path().parent_path().parent_path(); // …/TwinDesk.app/Contents/MacOS/TwinDesk
    if (app.extension() == ".app" && writable(text(app.parent_path())) && writable(text(app))) kind_ = "mac";
  } else if (s_.platform == "win") kind_ = "win";
  else if (s_.platform == "linux") {
    if (!s_.appimage.empty() && s_.there(s_.appimage)) kind_ = writable(text(at(s_.appimage).parent_path())) ? "appimage" : "";
    else if (s_.there("/usr/bin/pkexec") && s_.there("/usr/bin/dpkg-query")) kind_ = "deb?"; // dpkg-query says, in check()
  }
}
SelfUpdate::~SelfUpdate() {
  for (int t : {quitting_, forced_}) if (t) clock_.cancel(t);
  std::lock_guard<std::mutex> l(away_->lock);
  away_->loop = nullptr;
}

template <class T> void SelfUpdate::apart(std::function<T()> job, std::function<void(T)> then) {
  std::thread([away = away_, job = std::move(job), then = std::move(then)] {
    T r = job();
    std::lock_guard<std::mutex> l(away->lock);
    if (away->loop) away->loop->post([away, then, r = std::move(r)] {
      if (away->loop) then(r); // only the loop's own thread takes it away
    });
  }).detach();
}

void SelfUpdate::markStarted() {
  const fs::path home = at(s_.dir).parent_path(), note = home / ".update-failed";
  std::ofstream(home / ".update-started", std::ios::binary) << clock_.now();
  {
    std::ifstream f(note, std::ios::binary);
    if (!f) return;
    std::string v((std::istreambuf_iterator<char>(f)), {});
    failed_ = trim(v).empty() ? "?" : trim(v);
  }
  remove(text(note));
  s_.log("the update to " + failed_ + " didn’t start within " + std::to_string(kStartedMs / 1000) + " s: this version was put back");
}

void SelfUpdate::check(std::function<void()> done) {
  const bool ask = kind_ == "deb?"; // a .deb's program belongs to a package
  apart<bool>([ask, s = s_] { return ask && s.run({"/usr/bin/dpkg-query", "-S", s.exe}, 5000).code == 0; }, [this, ask, done](bool deb) {
    if (ask) kind_ = deb ? "deb" : "";
    done();
  });
}

bool SelfUpdate::fits(const Json &d) const {
  const std::string end = kind_ == "mac" ? ".dmg" : kind_ == "win" ? ".exe" : kind_ == "appimage" ? ".appimage" : kind_ == "deb" ? ".deb" : "";
  std::string n = js::str(d["name"]);
  for (char &c : n) if (c >= 'A' && c <= 'Z') c = char(c | 32);
  return !end.empty() && js::truthy(d["name"]) && n.size() >= end.size() && n.compare(n.size() - end.size(), end.size(), end) == 0;
}

void SelfUpdate::download(const Json &d, std::function<void(double)> progress, std::function<void(const std::string &, const std::string &)> done) {
  const std::string file = text(at(s_.dir) / at(safeName(js::str(d["name"]))));
  struct Ready { bool have; std::string error; };
  apart<Ready>([d, file, dir = s_.dir] {
    std::error_code e;
    fs::create_directories(at(dir), e);
    if (e) return Ready{false, e.message()};
    if (asItShouldBe(file, d)) return Ready{true, ""};
    std::vector<std::string> old; // one update's file at a time
    for (const auto &x : fs::directory_iterator(at(dir), e)) old.push_back(text(x.path()));
    for (const auto &x : old) remove(x);
    return Ready{false, ""};
  }, [this, d, file, progress, done](Ready r) {
    if (r.have || !r.error.empty()) return done(r.have ? file : "", r.error);
    Fetch::Ask ask;
    ask.url = js::str(d["url"]), ask.headers = {{"User-Agent", "TwinDesk"}}, ask.file = file + ".part", ask.plain = s_.plain;
    const auto size = d["size"].num() > 0 ? uint64_t(d["size"].num()) : 0;
    fetch_ = std::make_unique<Fetch>(*away_->loop, ask, [progress](uint64_t got, uint64_t all) { progress(std::min(1.0, double(got) / double(all))); }, [this, d, file, size, progress, done](const Fetch::Answer &a) {
      const std::string want = digestOf(d);
      std::string error = a.error;
      if (a.status && (a.status < 200 || a.status > 299)) error = "The download failed (" + std::to_string(a.status) + ")";
      else if (error.empty() && (want.empty() ? size && a.got != size : a.sha256 != want)) error = "The download didn’t match the release’s file";
      std::error_code e;
      if (error.empty()) fs::rename(at(file + ".part"), at(file), e);
      if (e) error = e.message();
      if (!error.empty()) fs::remove(at(file + ".part"), e);
      else progress(1);
      done(error.empty() ? file : "", error);
    }, size);
  });
}

void SelfUpdate::install(const std::string &file, const std::string &version, Done done) {
  apart<Ran>([s = s_, kind = kind_, file, version] {
    return kind == "mac" ? mac(s, file, version) : kind == "win" ? win(s, file) : kind == "appimage" ? appimage(s, file) : kind == "deb" ? deb(s, file) : Ran{"This copy of TwinDesk can’t update itself", "", "", false};
  }, [this, done](Ran r) {
    if (!r.log.empty()) s_.log(r.log);
    if (!r.relaunch.empty()) s_.relaunch(r.relaunch);
    if (r.quit) quit();
    done(r.error);
  });
}

// Something can hold the app open (a window that won't close, a system dialog in front): the Mac's swap went ahead after two
// minutes, the new version couldn't start beside this one, and was put back. So it exits if it's still there a while after.
void SelfUpdate::quit() {
  quitting_ = clock_.after(s_.quitMs, [this] { quitting_ = 0, s_.quit(); });
  forced_ = clock_.after(s_.quitMs + kForceQuitMs, [this] {
    forced_ = 0;
    s_.log("still running " + Json::number((s_.quitMs + kForceQuitMs) / 1000.0) + " s after quitting for the update: exiting");
    s_.exit();
  });
}

// After this app has quit: the old bundle aside, the new one in its place (a rename on the same volume), then the new one
// opened. Back as it was if the rename fails. The old one goes only once the new one wrote its marker; if it doesn't in time, the
// new one is stopped and put aside, the old one back and opened, and a note says so (markStarted).
std::string SelfUpdate::swapScript() {
  return "pid=\"$1\"; app=\"$2\"; new=\"$3\"; marker=\"$4\"; note=\"$5\"; ver=\"$6\"; old=\"$app.old-$$\"\n"
         "i=0; while kill -0 \"$pid\" 2>/dev/null && [ $i -lt 600 ]; do sleep 0.2; i=$((i+1)); done\n"
         "if ! mv \"$app\" \"$old\"; then rm -rf \"$new\"; open \"$app\"; exit 0; fi\n"
         "if ! mv \"$new\" \"$app\"; then mv \"$old\" \"$app\"; rm -rf \"$new\"; open \"$app\"; exit 0; fi\n"
         "rm -f \"$marker\"\n"
         "open \"$app\"\n"
         "i=0; while [ ! -f \"$marker\" ] && [ $i -lt " + std::to_string(kStartedMs / 200) + " ]; do sleep 0.2; i=$((i+1)); done\n"
         "if [ -f \"$marker\" ]; then rm -rf \"$old\"; exit 0; fi\n"
         "pkill -f \"$app/Contents/MacOS/\" 2>/dev/null; sleep 2\n"
         "rm -rf \"$app.failed\"; mv \"$app\" \"$app.failed\" && mv \"$old\" \"$app\" && rm -rf \"$app.failed\"\n"
         "echo \"$ver\" > \"$note\"\n"
         "open \"$app\"";
}

SelfUpdate::Ran SelfUpdate::mac(const System &s, const std::string &dmg, const std::string &version) {
#ifdef _WIN32
  return (void)s, (void)dmg, (void)version, Ran{};
#else
  constexpr int kMs = 10 * 60 * 1000;
  const fs::path bundle = at(s.exe).parent_path().parent_path().parent_path(), home = at(s.dir).parent_path();
  const std::string app = text(bundle), staged = text(bundle.parent_path() / (".TwinDesk-update-" + std::to_string(getpid()) + ".app"));
  std::error_code e;
  std::string mount = text(fs::temp_directory_path(e) / "twindesk-update-XXXXXX");
  if (!mkdtemp(mount.data())) return {"The disk image didn’t open", "", "", false};
  remove(staged);
  if (s.run({"/usr/bin/hdiutil", "attach", dmg, "-nobrowse", "-readonly", "-noautoopen", "-mountpoint", mount}, kMs).code != 0) return rmdir(mount.c_str()), Ran{"The disk image didn’t open", "", "", false};
  std::string inside, error;
  for (const auto &x : fs::directory_iterator(at(mount), e)) {
    std::string end = text(x.path().extension());
    for (char &c : end) c = char(tolower(uint8_t(c)));
    if (end == ".app" && (inside.empty() || text(x.path()) < inside)) inside = text(x.path());
  }
  if (inside.empty()) error = "The disk image has no app in it";
  else if (s.run({"/usr/bin/ditto", inside, staged}, kMs).code != 0) error = "Copying the new version didn’t work";
  s.run({"/usr/bin/hdiutil", "detach", mount, "-force"}, kMs);
  rmdir(mount.c_str()); // only when it's empty: never what's in a disk image that stayed
  if (error.empty()) error = macCheck(s, app, staged, version);
  if (!error.empty()) return remove(staged), Ran{error, "", "", false};
  s.run({"/usr/bin/xattr", "-dr", "com.apple.quarantine", staged}, kMs); // copied by us, never quarantined; in case the image carried it
  if (!s.alone({"/bin/sh", "-c", swapScript(), "twindesk-update", std::to_string(getpid()), app, staged, text(home / ".update-started"), text(home / ".update-failed"), version}))
    return remove(staged), Ran{"The update didn’t install", "", "", false};
  return {"", "swapping in " + version + " at " + app + " after quitting", "", true};
#endif
}

// The new app has to be signed by the same certificate as this one (its designated requirement), so that macOS takes it for the
// same app and keeps its permissions.
std::string SelfUpdate::macCheck(const System &s, const std::string &app, const std::string &staged, const std::string &version) {
  constexpr int kMs = 10 * 60 * 1000;
  if (s.run({"/usr/bin/codesign", "--verify", "--deep", "--strict", staged}, kMs).code != 0) return "The new version’s signature isn’t valid";
  const auto d = s.run({"/usr/bin/codesign", "-d", "-r-", app}, kMs);
  const std::string said = d.out + d.err, mark = "designated => ";
  const size_t from = said.find(mark);
  const std::string must = from == std::string::npos ? "" : trim(said.substr(from + mark.size(), said.find('\n', from) - from - mark.size()));
  // Ad hoc (cdhash): another one with every build, and the permissions would be asked for again.
  if (must.empty() || must.find("cdhash") != std::string::npos) return "This TwinDesk is signed ad hoc: macOS would ask for its permissions again, so update it from the disk image";
  if (s.run({"/usr/bin/codesign", "--verify", "--test-requirement", "=" + must, staged}, kMs).code != 0) return "The new version is signed differently: macOS would ask for its permissions again, so update it from the disk image";
  const auto plist = [&](const char *key, const std::string &of) { return trim(s.run({"/usr/bin/plutil", "-extract", key, "raw", of + "/Contents/Info.plist"}, kMs).out); };
  const std::string id = plist("CFBundleIdentifier", staged), mine = plist("CFBundleIdentifier", app);
  if (id.empty() || id != mine) return "The disk image holds another app";
  const std::string is = plist("CFBundleShortVersionString", staged);
  if (!version.empty() && !is.empty() && is != version) return "The disk image holds version " + is + ", not " + version;
  return "";
}

SelfUpdate::Ran SelfUpdate::win(const System &s, const std::string &setup) {
  const std::vector<std::string> command{setup, "/S", "--updated", "--force-run"};
  Ran o{"", "running " + text(at(setup).filename()) + " silently", "", false}; // it closes TwinDesk itself; declined, this one goes on
#ifdef _WIN32
  if (!exists(setup)) return {"The update didn’t install", "", "", false};
  // Windows asks, as the installer says it needs an administrator (its manifest).
  const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
  const std::wstring file = wide(setup);
  std::wstring args;
  for (size_t k = 1; k < command.size(); k++) quote(args, wide(command[k]));
  SHELLEXECUTEINFOW x{};
  x.cbSize = sizeof x, x.fMask = SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI, x.lpFile = file.c_str(), x.lpParameters = args.c_str(), x.nShow = SW_SHOWNORMAL;
  if (!ShellExecuteExW(&x)) o.log += GetLastError() == ERROR_CANCELLED ? ": declined" : ": it didn’t start (" + std::to_string(GetLastError()) + ")";
  if (SUCCEEDED(com)) CoUninitialize();
#else
  s.alone(command);
#endif
  return (void)s, o;
}

SelfUpdate::Ran SelfUpdate::appimage(const System &s, const std::string &file) {
  const fs::path target = at(s.appimage), fresh = target.parent_path() / at("." + text(target.filename()) + ".update");
  std::error_code e;
  fs::copy_file(at(file), fresh, fs::copy_options::overwrite_existing, e);
  if (!e) fs::permissions(fresh, fs::perms(0755), e);
  if (!e) fs::rename(fresh, target, e); // the one that runs keeps its own
  if (e) {
    const std::string why = e.message();
    remove(text(fresh));
    return {why, "", "", false};
  }
  return {"", "replaced " + s.appimage, s.appimage, true};
}

SelfUpdate::Ran SelfUpdate::deb(const System &s, const std::string &file) {
  std::error_code e;
  fs::permissions(at(file), fs::perms(0644), e);
  if (e) return {e.message(), "", "", false};
  const auto r = s.run(mayAsk(s.there("/usr/bin/apt-get") ? std::vector<std::string>{"/usr/bin/pkexec", "/usr/bin/apt-get", "install", "-y", "--allow-downgrades", file} : std::vector<std::string>{"/usr/bin/pkexec", "/usr/bin/dpkg", "-i", file}), 15 * 60 * 1000);
  if (r.code == 126 || r.code == 127) return {"The password prompt was closed", "", "", false};
  if (r.code != 0) {
    const std::string said = trim(r.err.empty() ? r.out : r.err), last = said.substr(said.rfind('\n') + 1);
    return {"The package didn’t install: " + (last.empty() ? std::to_string(r.code) : last), "", "", false};
  }
  return {"", "installed the .deb", s.exe, true};
}

} // namespace td
