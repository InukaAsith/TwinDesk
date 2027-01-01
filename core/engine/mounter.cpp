// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "mounter.h"
#include "jspath.h"
#include "jstext.h"
#include "places.h"
#include "program.h"
#include "uri.h"
#include "weburl.h"
#include <list>
#ifndef _WIN32
#include <unistd.h>
#endif

namespace td {
namespace {

std::string last(const std::string &err, const std::string &out) { // the last line that says something
  const std::string s = err + "\n" + out;
  std::string o;
  for (size_t at = 0; at <= s.size();) {
    const size_t e = std::min(s.find('\n', at), s.size());
    if (const std::string l = js::trim(std::string_view(s).substr(at, e - at)); !l.empty()) o = l;
    at = e + 1;
  }
  return o;
}
std::string env(const char *name) {
  const char *v = getenv(name);
  return v ? v : "";
}

// Programs run one after another or at once; what they said comes on the loop. All end with it.
class Programs {
public:
  explicit Programs(Loop &loop) : loop_(loop) {}
  using Done = std::function<void(const Program::Result &)>;
  std::weak_ptr<Program> run(const std::vector<std::string> &command, int ms, Done done) {
    Program::Options o;
    o.ms = ms;
    const auto at = list_.insert(list_.end(), nullptr);
    *at = std::make_shared<Program>(loop_, command, o, [this, at, done = std::move(done)](const Program::Result &r) {
      const auto keep = std::move(*at);
      list_.erase(at);
      done(r);
    });
    return *at;
  }
  void after(int ms, std::function<void()> fn) {
    loop_.after(ms, [alive = std::weak_ptr<bool>(alive_), fn = std::move(fn)] { if (!alive.expired()) fn(); });
  }
  static void now(const std::vector<std::string> &command) { // waits
    Loop loop;
    Program::Options o;
    o.ms = 5000;
    Program p(loop, command, o, [&](const Program::Result &) { loop.stop(); });
    loop.run();
  }

private:
  Loop &loop_;
  std::list<std::shared_ptr<Program>> list_;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

class GioMounter final : public Mounter {
public:
  explicit GioMounter(Loop &loop) : run_(loop) {}
  void mount(const To &to, std::function<void(const std::string &, const std::string &)> done) override {
    const std::string dav = to.url.rfind("http:", 0) == 0 ? "dav:" + to.url.substr(5) : to.url;
    run_.run({"gio", "mount", dav}, 60000, [this, port = to.port, done = std::move(done)](const Program::Result &r) {
      if (r.code == 127 || r.err.find("ENOENT") != std::string::npos) return done("", "GVFS’s gio is missing (install gvfs and gvfs-backends)");
      there(port, 20, r, done);
    });
  }
  void mountedAt(int port, std::function<void(const std::string &)> done) override { done(at(port)); }
  void unmount(const std::string &at, std::function<void()> done) override {
    run_.run({"gio", "mount", "-u", at}, 15000, [done = std::move(done)](const Program::Result &) { done(); });
  }
  void unmountNow(const std::string &at) override { Programs::now({"gio", "mount", "-u", at}); }
  void reveal(const std::string &at) override { Program::alone({"xdg-open", at}); }

private:
  static std::string at(int port) {
    std::string dir = env("XDG_RUNTIME_DIR");
#ifndef _WIN32
    if (dir.empty()) dir = "/run/user/" + std::to_string(getuid());
#endif
    dir += "/gvfs";
    const std::string n = port ? mounted::gvfs(places::names(dir), port) : "";
    return n.empty() ? "" : dir + "/" + n;
  }
  void there(int port, int more, const Program::Result &r, std::function<void(const std::string &, const std::string &)> done) { // the folder can show up a moment after gio is done
    if (const std::string p = at(port); !p.empty()) return done(p, "");
    if (!more) return done("", mounted::gioError(r.err, r.out, r.code != 0));
    run_.after(250, [this, port, more, r, done = std::move(done)] { there(port, more - 1, r, done); });
  }
  Programs run_;
};

class NetUseMounter final : public Mounter {
public:
  explicit NetUseMounter(Loop &loop) : run_(loop) {
    const std::string root = env("SystemRoot").empty() ? "C:\\Windows" : env("SystemRoot");
    net_ = root + "\\System32\\net.exe", reg_ = root + "\\System32\\reg.exe", explorer_ = root + "\\explorer.exe";
  }
  void mount(const To &to, std::function<void(const std::string &, const std::string &)> done) override {
    run_.run({reg_, "add", mounted::labelKey(to.url), "/v", "_LabelFromReg", "/t", "REG_SZ", "/d", to.volume, "/f"}, 5000, [this, to, done = std::move(done)](const Program::Result &) {
      run_.run({net_, "use", "*", to.url, "/persistent:no"}, 60000, [this, to, done](const Program::Result &r) {
        mountedAt(to.port, [r, done](const std::string &at) { done(at, at.empty() ? mounted::netError(r.err, r.out) : ""); });
      });
    });
  }
  void mountedAt(int port, std::function<void(const std::string &)> done) override {
    if (!port) return done("");
    run_.run({net_, "use"}, 10000, [port, done = std::move(done)](const Program::Result &r) { done(mounted::netUse(r.out, port)); });
  }
  void unmount(const std::string &at, std::function<void()> done) override {
    run_.run({net_, "use", at, "/delete", "/y"}, 15000, [done = std::move(done)](const Program::Result &) { done(); });
  }
  void forget(const std::string &url) override { run_.run({reg_, "delete", mounted::labelKey(url), "/f"}, 5000, [](const Program::Result &) {}); }
  void unmountNow(const std::string &at) override { Programs::now({net_, "use", at, "/delete", "/y"}); }
  void reveal(const std::string &at) override { Program::alone({explorer_, at + "\\"}); }

private:
  std::string net_, reg_, explorer_;
  Programs run_;
};

// Finder's "Connect to Server" by AppleScript. osascript often doesn't come back after a mount that worked: the table of mounts says when it's there.
class FinderMounter final : public Mounter {
public:
  explicit FinderMounter(Loop &loop) : loop_(loop), run_(loop) {}
  void mount(const To &to, std::function<void(const std::string &, const std::string &)> done) override {
    const auto one = std::make_shared<One>();
    one->port = to.port, one->since = loop_.now(), one->done = std::move(done);
    one->script = run_.run({"/usr/bin/osascript", "-e", "mount volume \"" + to.url + "\" as user name \"" + to.user + "\" with password \"" + to.password + "\""}, 0, [one](const Program::Result &r) {
      if (r.code != 0 && !one->over) one->error = js::trim(r.err).empty() ? "osascript failed" : js::trim(r.err);
    });
    run_.after(500, [this, one] { look(one); });
  }
  void mountedAt(int port, std::function<void(const std::string &)> done) override {
    if (!port) return done("");
    run_.run({"/sbin/mount"}, 5000, [port, done = std::move(done)](const Program::Result &r) { done(mounted::table(r.out, port)); });
  }
  void unmount(const std::string &at, std::function<void()> done) override {
    run_.run({"/usr/sbin/diskutil", "unmount", "force", at}, 15000, [done = std::move(done)](const Program::Result &) { done(); });
  }
  void unmountNow(const std::string &at) override { Programs::now({"/usr/sbin/diskutil", "unmount", "force", at}); }
  void reveal(const std::string &at) override { Program::alone({"/usr/bin/open", at}); }

private:
  struct One {
    int port = 0;
    int64_t since = 0;
    std::function<void(const std::string &, const std::string &)> done;
    std::weak_ptr<Program> script;
    std::string error;
    bool over = false;
  };
  void look(const std::shared_ptr<One> &one) {
    mountedAt(one->port, [this, one](const std::string &at) {
      if (at.empty() && one->error.empty() && loop_.now() - one->since <= 30000) return run_.after(500, [this, one] { look(one); });
      one->over = true;
      if (const auto p = one->script.lock()) p->end();
      one->done(at, !at.empty() ? "" : one->error.empty() ? "Finder didn’t mount it" : one->error);
    });
  }
  Loop &loop_;
  Programs run_;
};

} // namespace

std::string mounted::gvfs(const std::vector<std::string> &names, int port) { // dav:host=127.0.0.1,port=<port>,ssl=false,prefix=…
  for (const std::string &n : names)
    if (n.rfind("dav:", 0) == 0 && n.find("host=127.0.0.1,") != n.npos && n.find("port=" + std::to_string(port) + ",") != n.npos) return n;
  return "";
}
std::string mounted::netUse(const std::string &out, int port) { // its words are in the system's language; the drive and the \\127.0.0.1@port\ path aren't
  const std::string share = "\\\\127.0.0.1@" + std::to_string(port) + "\\";
  for (size_t at = out.find(share); at != out.npos; at = out.find(share, at + 1)) {
    size_t e = at;
    while (e && strchr(" \t\r\n", out[e - 1])) e--;
    if (e == at || e < 2 || out[e - 1] != ':') continue;
    const char c = out[e - 2] >= 'a' && out[e - 2] <= 'z' ? char(out[e - 2] - 32) : out[e - 2];
    if (c >= 'A' && c <= 'Z') return std::string(1, c) + ":";
  }
  return "";
}
std::string mounted::table(const std::string &out, int port) {
  const std::string share = "127.0.0.1:" + std::to_string(port) + "/";
  for (size_t at = 0; at < out.size();) {
    const size_t e = std::min(out.find('\n', at), out.size());
    const std::string l = out.substr(at, e - at);
    at = e + 1;
    if (l.find(share) == l.npos) continue;
    const size_t on = l.find(" on "), to = on == l.npos ? on : l.find(" (", on + 5);
    return to == l.npos ? "" : l.substr(on + 4, to - on - 4);
  }
  return "";
}
std::string mounted::gioError(const std::string &err, const std::string &out, bool failed) {
  const std::string why = last(err, out), l = js::lower(why);
  // gio comes with GLib, GVFS's WebDAV backend doesn't (Arch: gvfs and gvfs-dnssd; Debian: gvfs-backends)
  bool no = false;
  for (const char *w : {"not supported", "not mountable", "no such method", "no such backend"}) no = no || l.find(w) != l.npos;
  for (size_t at = l.find("isn"); at != l.npos; at = l.find("isn", at + 1)) { // isn't, isn’t
    size_t k = at + 3;
    if (k < l.size()) js::letter(l, k), no = no || l.compare(k, 11, "t supported") == 0;
  }
  if (no) return "GVFS’s WebDAV backend is missing (install gvfs with gvfs-dnssd, or gvfs-backends)";
  return !why.empty() ? why : failed ? "GVFS didn’t mount it" : "GVFS mounted it, but its folder isn’t there (gvfs-fuse missing?)";
}
std::string mounted::netError(const std::string &err, const std::string &out) {
  const std::string s = " " + err + "\n" + out + " ", why = last(err, out);
  const auto word = [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_'; };
  for (size_t at = s.find("67"); at != s.npos; at = s.find("67", at + 1)) // the network name can't be found, which is what a stopped or disabled WebClient gives
    if (!word(s[at - 1]) && !word(s[at + 2])) return "Windows’ WebClient service isn’t running (Services › WebClient: Manual or Automatic, then Start)";
  return why.empty() ? "Windows didn’t map the drive" : why;
}
std::string mounted::labelKey(const std::string &url) { // \\127.0.0.1@port\a\b is ##127.0.0.1@port#a#b
  WebUrl u;
  if (!WebUrl::parse(url, u)) return "";
  std::string p = uri::decode(u.path);
  for (char &c : p) if (c == '/') c = '#';
  return "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\MountPoints2\\##" + u.host + "@" + std::to_string(u.port) + p;
}

std::unique_ptr<Mounter> systemMounter(Loop &loop) {
#ifdef _WIN32
  return std::make_unique<NetUseMounter>(loop);
#elif defined(__APPLE__)
  return std::make_unique<FinderMounter>(loop);
#else
  return std::make_unique<GioMounter>(loop);
#endif
}

} // namespace td
