// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacdock.h"
#include "js.h"
#include "jstext.h"
#include "uri.h"
#include <chrono>
#include <fstream>
#include <openssl/evp.h>
#ifndef _WIN32
#include <fcntl.h>
#include <spawn.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>
extern char **environ;
#endif

namespace td::mac {
namespace fs = std::filesystem;
namespace {

constexpr const char *kKept = "macshare-kept"; // in Contents: made by Add to Dock
std::string sha1(const std::string &s) {
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  EVP_Digest(s.data(), s.size(), h, &n, EVP_sha1(), nullptr);
  return toHex({reinterpret_cast<char *>(h), n});
}
std::string xml(const std::string &s) {
  std::string o;
  for (const char c : s) o += c == '&' ? "&amp;" : c == '<' ? "&lt;" : c == '>' ? "&gt;" : std::string(1, c);
  return o;
}
std::string read(const fs::path &p) {
  std::ifstream f(p, std::ios::binary);
  return {std::istreambuf_iterator<char>(f), {}};
}
void write(const fs::path &p, const std::string &s) {
  std::ofstream f(p, std::ios::binary | std::ios::trunc);
  f << s;
  f.close();
  if (!f) throw std::runtime_error("couldn't write " + p.u8string());
}
bool there(const fs::path &p) {
  std::error_code e;
  return fs::exists(p, e);
}
bool tool([[maybe_unused]] const std::vector<std::string> &command, [[maybe_unused]] std::string *out) {
#ifndef _WIN32
  int p[2];
  if (pipe(p)) return false;
  for (const int f : p) fcntl(f, F_SETFD, FD_CLOEXEC);
  std::vector<char *> a;
  for (const std::string &s : command) a.push_back(const_cast<char *>(s.c_str()));
  a.push_back(nullptr);
  posix_spawn_file_actions_t f;
  posix_spawn_file_actions_init(&f);
  posix_spawn_file_actions_addopen(&f, 0, "/dev/null", O_RDONLY, 0);
  posix_spawn_file_actions_adddup2(&f, p[1], 1);
  posix_spawn_file_actions_addopen(&f, 2, "/dev/null", O_WRONLY, 0);
  pid_t pid = -1;
  posix_spawnattr_t how;
  posix_spawnattr_init(&how);
#ifdef __APPLE__
  posix_spawnattr_setflags(&how, POSIX_SPAWN_CLOEXEC_DEFAULT); // as in program.cpp
#endif
  const int no = posix_spawn(&pid, a[0], &f, &how, a.data(), environ);
  posix_spawn_file_actions_destroy(&f), posix_spawnattr_destroy(&how);
  close(p[1]);
  char b[4096];
  for (ssize_t n; !no && ((n = ::read(p[0], b, sizeof b)) > 0 || (n < 0 && errno == EINTR));) if (out && n > 0) out->append(b, size_t(n));
  close(p[0]);
  int how = 0;
  if (no) return false;
  while (waitpid(pid, &how, 0) < 0) if (errno != EINTR) return false;
  return WIFEXITED(how) && !WEXITSTATUS(how);
#else
  return false;
#endif
}
// The bundle of app `id` in `base` (two apps with one name: the second gets a short suffix).
fs::path place(const fs::path &base, const std::string &id, const std::string &safe, const std::string &hash) {
  const fs::path dir = base / fs::u8path(safe + ".app"), plist = dir / "Contents" / "Info.plist";
  if (there(plist) && read(plist).find("<string>" + xml(id) + "</string>") == std::string::npos) return base / fs::u8path(safe + " " + hash.substr(0, 4) + ".app");
  return dir;
}
std::string dirOf(const std::string &exe) { return fs::u8path(exe).parent_path().parent_path().parent_path().u8string(); }
std::string query(const std::string &q, const char *name, std::vector<std::string> *all = nullptr) { // URLSearchParams
  std::string first;
  for (size_t at = 0; at < q.size();) {
    const size_t end = std::min(q.find('&', at), q.size()), eq = std::min(q.find('=', at), end);
    std::string v = eq < end ? q.substr(eq + 1, end - eq - 1) : "";
    for (char &c : v) if (c == '+') c = ' ';
    if (q.compare(at, eq - at, name) == 0) {
      v = uri::decode(v);
      if (first.empty()) first = v;
      if (all) all->push_back(v);
    }
    at = end + 1;
  }
  return first;
}

} // namespace

Opened link(const std::string &url) {
  Opened l;
  const std::string scheme = "macshare:";
  if (js::lower(url.substr(0, scheme.size())) != scheme) return l;
  std::string rest = url.substr(scheme.size());
  rest = rest.substr(0, rest.find('#'));
  const size_t ask = rest.find('?');
  const std::string q = ask == rest.npos ? "" : rest.substr(ask + 1);
  std::string name = rest.substr(0, ask);
  name.erase(0, std::min(name.find_first_not_of('/'), name.size()));
  const size_t slash = name.find('/');
  const std::string of = slash == name.npos ? "" : name.substr(slash + 1);
  name = name.substr(0, slash);
  if (name == "qr-share" || name == "send-files" || name == "share-folder") {
    l.what = name == "qr-share" ? "qr" : name == "send-files" ? "send" : "share";
    const std::string h = js::lower(query(q, "h"));
    if (h.empty() || h.size() > 2000 || h.size() % 2 || !isHex(h, h.size())) return l;
    const fs::path p = fs::u8path(unhex(h));
    std::error_code e;
    if (p.is_absolute() && js::length(p.u8string()) <= 1000 && (l.what == "share" ? fs::is_directory(p, e) : fs::exists(p, e))) {
      l.value = p.lexically_normal().u8string();
      if (l.value.size() > 1 && l.value.back() == '/') l.value.pop_back();
    }
  } else if (name == "send") {
    l.what = "files";
    std::vector<std::string> all;
    query(q, "p", &all);
    for (const std::string &p : all) if (!p.empty() && p[0] == '/' && l.paths.size() < 1000) l.paths.push_back(p);
  } else if (name == "pc-app" && !of.empty()) {
    l.value = js::cut(uri::decode(of), 1024);
    if (!l.value.empty()) l.what = "app";
  }
  return l;
}

// ---- the files ----

std::string Dock::url(const std::string &dir) { // each part on its own: a # or ? in a name stays in the path
  std::string o = "file://";
  for (size_t at = 0;;) {
    const size_t end = dir.find('/', at);
    o += uri::encode(dir.substr(at, end == dir.npos ? end : end - at));
    if (end == dir.npos) return o + "/";
    o += '/', at = end + 1;
  }
}
// It prints them escaped twice over: the URL's percents, and its own backslashes.
std::set<std::string> Dock::paths(const std::string &s) {
  std::set<std::string> l;
  const std::string key = "_CFURLString";
  for (size_t at = 0; (at = s.find(key, at)) != s.npos;) {
    at += key.size();
    size_t k = at;
    if (k < s.size() && s[k] == '"') k++;
    while (k < s.size() && isspace(uint8_t(s[k]))) k++;
    if (k >= s.size() || s[k] != '=') continue;
    for (k++; k < s.size() && isspace(uint8_t(s[k]));) k++;
    if (k >= s.size() || s[k] != '"') continue;
    std::string u;
    for (k++; k < s.size() && s[k] != '"'; k++) {
      if (s[k] == '\\' && ++k >= s.size()) break;
      u += s[k];
    }
    if (k >= s.size()) break;
    at = k;
    if (u.rfind("file://", 0) == 0) u.erase(0, 7), u.rfind("localhost", 0) == 0 ? void(u.erase(0, 9)) : void();
    const std::string plain = uri::decode(u);
    if (!plain.empty()) u = plain;
    if (!u.empty() && u.back() == '/') u.pop_back();
    l.insert(u);
  }
  return l;
}

Dock::Files::Files(Options options) : o(std::move(options)), kept(o.home / "Applications" / "MacShare Apps"), temporary(o.home / "Library" / "Application Support" / "TwinDesk" / "Dock Apps.noindex") {
  if (!o.tool) o.tool = tool;
  if (!o.log) o.log = [](const std::string &) {};
}
std::set<std::string> Dock::Files::docked() const {
  std::string out;
  return o.tool({"/usr/bin/defaults", "read", "com.apple.dock", "persistent-apps"}, &out) ? paths(out) : std::set<std::string>();
}
std::string Dock::Files::bundle(const App &a, bool keep) const {
  if (!there(o.stub)) return "";
  const std::string hash = sha1(a.id).substr(0, 10);
  std::string safe = a.name.empty() ? "PC app" : a.name;
  for (char &c : safe) if (c == '/' || c == ':' || c == '\\') c = '-';
  safe = js::cut(safe, 60);
  const fs::path own = place(kept, a.id, safe, hash);
  const bool mine = keep || (there(own / "Contents" / "Info.plist") && there(own / "Contents" / kKept));
  const fs::path dir = mine ? own : place(temporary, a.id, safe, hash), in = dir / "Contents", exe = in / "MacOS" / "dockstub", res = in / "Resources";
  const auto made = fs::last_write_time(o.stub).time_since_epoch();
  const std::string stamp = sha1(a.id + "|" + a.name + "|" + a.icon + "|" + std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(made).count()) + "|n1");
  if (read(in / "macshare-stamp") == stamp) return exe.u8string();
  fs::remove_all(in); // the .app folder stays: the Dock points at it
  fs::create_directories(exe.parent_path()), fs::create_directories(res);
  fs::copy_file(o.stub, exe);
  fs::permissions(exe, fs::perms(0755));
  std::string icon;
  const std::string png = "data:image/png;base64,";
  if (a.icon.size() > png.size() && a.icon.rfind(png, 0) == 0) {
    write(res / "icon.png", js::unbase64(a.icon.substr(png.size())));
    if (o.tool({"/usr/bin/sips", "-s", "format", "icns", (res / "icon.png").u8string(), "--out", (res / "icon.icns").u8string()}, nullptr)) icon = "<key>CFBundleIconFile</key><string>icon</string>";
  }
  write(in / "Info.plist", R"(<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>dockstub</string>
<key>CFBundleIdentifier</key><string>org.macshare.pcapp.)" + hash + R"(</string>
<key>CFBundleName</key><string>)" + xml(safe) + R"(</string>
<key>CFBundleDisplayName</key><string>)" + xml(safe) + R"(</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>MacSharePcAppId</key><string>)" + xml(a.id) + R"(</string>
<key>NSHighResolutionCapable</key><true/>
)" + icon + "\n</dict></plist>\n");
  if (mine) write(in / kKept, "");
  o.tool({"/usr/bin/codesign", "--force", "--sign", "-", dir.u8string()}, nullptr);
  write(in / "macshare-stamp", stamp);
  return exe.u8string();
}
bool Dock::Files::dock(const App &a) const {
  const std::string exe = bundle(a, true);
  if (exe.empty()) return false;
  const std::string tile = "<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>" + xml(url(dirOf(exe))) + "</string><key>_CFURLStringType</key><integer>15</integer></dict></dict></dict>";
  if (!o.tool({"/usr/bin/defaults", "write", "com.apple.dock", "persistent-apps", "-array-add", tile}, nullptr)) return false;
  o.tool({"/usr/bin/killall", "Dock"}, nullptr);
  return true;
}
void Dock::Files::drop(const std::string &dir) const { // a temporary one the Dock doesn't keep
  if (dir.rfind(temporary.u8string() + "/", 0) != 0 || docked().count(dir)) return;
  std::error_code e;
  fs::remove_all(fs::u8path(dir), e);
}
// Temporary ones the Dock doesn't keep, and those older versions left in ~/Applications for every app ever shown.
int Dock::Files::sweep(const std::set<std::string> &live) const {
  const auto docked = this->docked();
  int n = 0, left = 0;
  std::error_code e;
  for (const bool mine : {false, true}) {
    std::vector<fs::path> all;
    for (fs::directory_iterator i(mine ? kept : temporary, e), end; !e && i != end; i.increment(e)) all.push_back(i->path());
    for (const fs::path &dir : all) {
      if (dir.extension() != ".app") continue;
      left += mine;
      if (live.count(dir.u8string()) || (mine && there(dir / "Contents" / kKept))) continue;
      if (docked.count(dir.u8string())) { // kept there by hand: from now on it's the app's kept one
        if (mine) try { write(dir / "Contents" / kKept, ""); } catch (...) {}
        continue;
      }
      fs::remove_all(dir, e), n++, left -= mine;
    }
  }
  if (!left) fs::remove_all(kept, e);
  if (n) o.log("[dockstub] removed " + std::to_string(n) + " unused Dock app bundle(s)");
  return n;
}

// ---- the icons ----

struct Dock::Stub {
  Said said;
  std::vector<std::string> titles;
  std::string got, dir;
  std::unique_ptr<Program> run;
  bool gone = false;
  std::string menu() const {
    Json l = Json::List{};
    for (const std::string &t : titles) l.push(t);
    return "menu " + l.text() + "\n";
  }
  void stop() {
    gone = true;
    if (run) run->write("exit\n"), run->letGo();
  }
};

Dock::Dock(Loop &loop, Options o) : loop_(loop), disk_(loop) {
  if (const auto log = o.log) o.log = [&loop, log, alive = std::weak_ptr<bool>(alive_)](const std::string &s) { loop.post([log, s, alive] { if (!alive.expired()) log(s); }); };
  files_ = std::make_shared<Files>(std::move(o));
}
Dock::~Dock() {
  alive_.reset();
  for (auto &g : stubs_) for (auto &s : g.second) s.second->stop();
}

void Dock::show(const std::string &group, std::map<std::string, Icon> icons) {
  auto &all = stubs_[group];
  for (auto s = all.begin(); s != all.end();) {
    if (icons.count(s->first)) { ++s; continue; }
    s->second->stop();
    loop_.post([s = s->second] {}); // it may be what's asking
    s = all.erase(s);
  }
  for (auto &[key, i] : icons) {
    if (const auto had = all.find(key); had != all.end()) {
      had->second->said = i.said;
      if (had->second->titles == i.titles) continue;
      had->second->titles = i.titles;
      if (had->second->run) had->second->run->write(had->second->menu());
      continue;
    }
    const auto s = all[key] = std::make_shared<Stub>();
    s->said = i.said, s->titles = i.titles;
    disk_.run([this, s, app = i.app, f = files_, alive = std::weak_ptr<bool>(alive_)]() -> std::function<void()> {
      std::string exe, why;
      try { exe = f->bundle(app, false); } catch (const std::exception &e) { why = e.what(); }
      return [this, s, exe, why, alive] {
        if (alive.expired()) return;
        if (!why.empty()) files_->o.log("[dockstub] " + why);
        if (exe.empty()) return;
        s->dir = dirOf(exe);
        s->gone ? left(s->dir) : start(s, exe);
      };
    });
  }
}
void Dock::start(const std::shared_ptr<Stub> &s, const std::string &exe) {
  live_[s->dir]++;
  Program::Options o;
  o.hold = true, o.input = s->menu();
  o.err = [](const std::string &) {};
  o.out = [w = std::weak_ptr<Stub>(s)](const std::string &b) {
    const auto s = w.lock();
    if (!s) return;
    s->got += b;
    for (size_t at; (at = s->got.find('\n')) != s->got.npos;) {
      const std::string line = js::trim(s->got.substr(0, at));
      s->got.erase(0, at + 1);
      const Said said = s->said;
      if (s->gone || !said) continue;
      if (line == "activate" || line == "quit") said(line, 0);
      else if (line.rfind("focus ", 0) == 0) said("focus", atoi(line.c_str() + 6));
    }
  };
  // The Program holds on to the Stub till its end, also when its icon isn't wanted any more.
  const auto hold = std::make_shared<std::shared_ptr<Stub>>(s);
  s->run = std::make_unique<Program>(loop_, std::vector<std::string>{"/usr/bin/env", "MACSHARE_DOCKSTUB=1", exe}, std::move(o), [this, hold, dir = s->dir, alive = std::weak_ptr<bool>(alive_)](const Program::Result &) {
    const auto s = std::exchange(*hold, nullptr);
    if (alive.expired()) return;
    loop_.post([s] { s->run.reset(); });
    if (--live_[dir] <= 0) live_.erase(dir), left(dir);
  });
}
void Dock::left(const std::string &dir) {
  if (live_.count(dir)) return;
  disk_.run([dir, f = files_]() -> std::function<void()> { f->drop(dir); return [] {}; });
}
void Dock::add(App app, std::function<void(bool)> done) {
  disk_.run([app = std::move(app), f = files_, done = std::move(done)]() -> std::function<void()> {
    bool ok = false;
    try { ok = f->dock(app); } catch (const std::exception &e) { f->o.log("[dockstub] " + std::string(e.what())); }
    return [done, ok] { done(ok); };
  });
}
void Dock::sweep() {
  std::set<std::string> live;
  for (const auto &l : live_) live.insert(l.first);
  disk_.run([live, f = files_]() -> std::function<void()> { f->sweep(live); return [] {}; });
}

void Dock::finder() {
  disk_.run([home = files_->o.home]() -> std::function<void()> { return services(home), [] {}; });
}

// ---- Finder's Quick Actions (mac/finder.js) ----

namespace {
const char *const kHead = "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\">\n";
const char *const kInfo = R"~(<dict>
	<key>NSServices</key>
	<array>
		<dict>
			<key>NSBackgroundColorName</key><string>background</string>
			<key>NSIconName</key><string>NSActionTemplate</string>
			<key>NSMenuItem</key><dict><key>default</key><string>@NAME@</string></dict>
			<key>NSMessage</key><string>runWorkflowAsService</string>
			<key>NSRequiredContext</key><dict><key>NSApplicationIdentifier</key><string>com.apple.finder</string></dict>
			<key>NSSendFileTypes</key><array>@TYPES@</array>
		</dict>
	</array>
</dict>
</plist>
)~";
const char *const kFlow = R"~(<dict>
	<key>AMApplicationBuild</key><string>523</string>
	<key>AMApplicationVersion</key><string>2.10</string>
	<key>AMDocumentVersion</key><string>2</string>
	<key>actions</key>
	<array>
		<dict>
			<key>action</key>
			<dict>
				<key>AMAccepts</key>
				<dict><key>Container</key><string>List</string><key>Optional</key><true/><key>Types</key><array><string>com.apple.cocoa.string</string></array></dict>
				<key>AMActionVersion</key><string>2.0.3</string>
				<key>AMApplication</key><array><string>Automator</string></array>
				<key>AMParameterProperties</key>
				<dict><key>COMMAND_STRING</key><dict/><key>CheckedForUserDefaultShell</key><dict/><key>inputMethod</key><dict/><key>shell</key><dict/><key>source</key><dict/></dict>
				<key>AMProvides</key>
				<dict><key>Container</key><string>List</string><key>Types</key><array><string>com.apple.cocoa.string</string></array></dict>
				<key>ActionBundlePath</key><string>/System/Library/Automator/Run Shell Script.action</string>
				<key>ActionName</key><string>Run Shell Script</string>
				<key>ActionParameters</key>
				<dict>
					<key>COMMAND_STRING</key><string>@SCRIPT@</string>
					<key>CheckedForUserDefaultShell</key><true/>
					<key>inputMethod</key><integer>1</integer>
					<key>shell</key><string>/bin/sh</string>
					<key>source</key><string></string>
				</dict>
				<key>BundleIdentifier</key><string>com.apple.RunShellScript</string>
				<key>CFBundleVersion</key><string>2.0.3</string>
				<key>CanShowSelectedItemsWhenRun</key><false/>
				<key>CanShowWhenRun</key><true/>
				<key>Category</key><array><string>AMCategoryUtilities</string></array>
				<key>Class Name</key><string>RunShellScriptAction</string>
				<key>InputUUID</key><string>8C1F0B9E-2D4A-4F3B-9A61-3E5D7C2B1A02</string>
				<key>OutputUUID</key><string>8C1F0B9E-2D4A-4F3B-9A61-3E5D7C2B1A03</string>
				<key>UUID</key><string>8C1F0B9E-2D4A-4F3B-9A61-3E5D7C2B1A01</string>
				<key>UnlocalizedApplications</key><array><string>Automator</string></array>
				<key>isViewVisible</key><integer>1</integer>
			</dict>
			<key>isViewVisible</key><integer>1</integer>
		</dict>
	</array>
	<key>connectors</key><dict/>
	<key>workflowMetaData</key>
	<dict>
		<key>applicationBundleIDsByPath</key><dict/>
		<key>applicationPaths</key><array/>
		<key>inputTypeIdentifier</key><string>@IN@</string>
		<key>outputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
		<key>presentationMode</key><integer>15</integer>
		<key>processesInput</key><false/>
		<key>serviceApplicationBundleID</key><string>com.apple.finder</string>
		<key>serviceApplicationPath</key><string>/System/Library/CoreServices/Finder.app</string>
		<key>serviceInputTypeIdentifier</key><string>@IN@</string>
		<key>serviceOutputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
		<key>serviceProcessesInput</key><false/>
		<key>systemImageName</key><string>NSActionTemplate</string>
		<key>useAutomaticInputType</key><false/>
		<key>workflowTypeIdentifier</key><string>com.apple.Automator.servicesMenu</string>
	</dict>
</dict>
</plist>
)~";
std::string filled(std::string s, const std::string &what, const std::string &with) {
  for (size_t at = 0; (at = s.find(what, at)) != s.npos; at += with.size()) s.replace(at, what.size(), with);
  return s;
}
} // namespace

bool services(const std::filesystem::path &home) {
  const fs::path all = home / "Library" / "Services";
  std::error_code e;
  fs::remove_all(all / "Share with phone (TwinDesk).workflow", e); // its name before shared folders
  bool wrote = false;
  for (const auto &[name, link] : {std::pair{"Send with TwinDesk", "send-files"}, {"Share by QR code (TwinDesk)", "qr-share"}, {"Share folder (TwinDesk)", "share-folder"}}) {
    const bool folder = std::string(link) == "share-folder";
    const std::string script = std::string("for f in \"$@\"; do\n  ") + (folder ? "[ -d" : "[ -e") + " \"$f\" ] || continue\n  /usr/bin/open -g \"macshare://" + link +
      "?h=$(/usr/bin/printf %s \"$f\" | /usr/bin/xxd -p | /usr/bin/tr -d '\\n')\"\ndone\n";
    const std::string info = filled(filled(kInfo, "@NAME@", name), "@TYPES@", folder ? "<string>public.folder</string>" : "<string>public.item</string><string>public.folder</string>"),
      flow = filled(filled(kFlow, "@SCRIPT@", script), "@IN@", folder ? "com.apple.Automator.fileSystemObject.folder" : "com.apple.Automator.fileSystemObject");
    const fs::path dir = all / (std::string(name) + ".workflow") / "Contents";
    fs::create_directories(dir, e);
    for (const auto &[file, text] : {std::pair{"Info.plist", &info}, {"document.wflow", &flow}}) {
      const std::string whole = kHead + *text;
      std::ifstream old(dir / file, std::ios::binary);
      if (old && std::string(std::istreambuf_iterator<char>(old), {}) == whole) continue;
      std::ofstream(dir / file, std::ios::binary) << whole;
      wrote = true;
    }
  }
  return wrote;
}

} // namespace td::mac
