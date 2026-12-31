// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "foldershare.h"
#include "jstext.h"
#include "places.h"
#include "uri.h"
#include <cmath>
#include <filesystem>

namespace td {
namespace {

std::string plain(const std::string &address) { return address.rfind("::ffff:", 0) == 0 ? address.substr(7) : address; }
bool loopback(const std::string &a) { return a == "127.0.0.1" || a == "::1" || a == "localhost"; }
std::string text(const Json &v, size_t most) { return v.kind() == Json::String ? js::cut(v.s(), most) : ""; }
std::string volume(const std::string &name) { // one every file manager can show
  std::string s = name;
  for (char &c : s) if (c && strchr("/:\\\"<>|?*%#", c)) c = ' ';
  s = js::cut(js::flat(s), 60);
  return s.empty() ? "Phone" : s;
}
std::string line(const std::string &s) { return s.substr(0, s.find('\n')); }
std::string bytes(const std::string &b64) { // of base64; as much as there is
  std::string o;
  uint32_t v = 0;
  int n = 0;
  for (const char c : b64) {
    const int x = c >= 'A' && c <= 'Z' ? c - 'A' : c >= 'a' && c <= 'z' ? c - 'a' + 26 : c >= '0' && c <= '9' ? c - '0' + 52 : c == '+' ? 62 : c == '/' ? 63 : -1;
    if (x < 0) break;
    v = v << 6 | uint32_t(x);
    if (++n % 4 != 1) o += char(v >> (8 - n % 4 * 2) % 8 & 255);
  }
  return o;
}

// The servers on their thread, the disk's work on others.
class LoopShare final : public ShareNet {
public:
  LoopShare(Loop &home, std::string token, std::function<ShareState(const std::string &)> state, std::function<std::pair<std::string, std::string>()> tls, std::function<void(const std::string &)> log)
      : home_(home), state_(std::move(state)), tls_(std::move(tls)), log_(std::move(log)) {
    there([this, token] {
      disk_ = std::make_unique<Disk>(*net_.loop());
      server_ = std::make_unique<ShareServer>(
          *net_.loop(), *disk_, token,
          [this](const std::string &address, std::function<void(const ShareState &)> then) {
            back([this, address, then = std::move(then)] { there([now = state_(address), then] { then(now); }); });
          },
          [this](const std::string &s) { back([this, s] { log_(s); }); });
    });
  }
  ~LoopShare() override {
    alive_.reset();
    finish(net_, [this] {
      proxy_.reset();
      const auto half = server_->close();
      disk_.reset(); // waits for what's being read or written
      server_.reset();
      std::error_code e;
      for (const auto &p : half) std::filesystem::remove(std::filesystem::u8path(p), e);
    });
  }
  void serve(std::vector<std::string> folders, std::function<void(int, const std::string &)> done) override {
    there([this, folders = std::move(folders), tls = tls_(), done = std::move(done), gen = gen_] {
      disk_->run([this, folders, tls, done, gen]() -> std::function<void()> {
        std::string error;
        for (const auto &f : folders) if (error.empty()) error = places::folder(f);
        return [this, error, tls, done, gen] {
          std::string e = error;
          if (gen != closed_) return; // it went off meanwhile
          if (e.empty() && !server_->on()) {
            const SslCtx ctx = tls.first.empty() ? nullptr : tlsServer(tls.first, tls.second);
            e = ctx ? server_->listen(ctx) : "no certificate yet";
          }
          back([port = server_->port(), e, done] { done(port, e); });
        };
      });
    });
  }
  void close() override {
    gen_++;
    there([this] { closed_++, server_->close(); });
  }
  void cut() override {
    ShareState now = state_("");
    there([this, now] { server_->cut(now); });
  }
  void proxy(ShareProxy::To to, std::function<void(int, const std::string &)> done) override {
    there([this, to = std::move(to), done = std::move(done)] {
      proxy_.reset();
      proxy_ = std::make_unique<ShareProxy>(*net_.loop(), to, [this](const std::string &s) { back([this, s] { log_(s); }); });
      back([done, port = proxy_->port(), e = proxy_->error()] { done(port, e); });
    });
  }
  void unproxy() override {
    there([this] { proxy_.reset(); });
  }

private:
  void there(std::function<void()> fn) { net_.loop()->post(std::move(fn)); }
  void back(std::function<void()> fn) {
    home_.post([alive = std::weak_ptr<bool>(alive_), fn = std::move(fn)] { if (!alive.expired()) fn(); });
  }
  Loop &home_;
  const std::function<ShareState(const std::string &)> state_; // "": the phone's own address
  const std::function<std::pair<std::string, std::string>()> tls_;
  const std::function<void(const std::string &)> log_;
  int gen_ = 0;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
  // There only:
  int closed_ = 0;
  std::unique_ptr<Disk> disk_;
  std::unique_ptr<ShareServer> server_;
  std::unique_ptr<ShareProxy> proxy_;
  Net net_;
};

} // namespace

FolderShare::FolderShare(Clock &clock, Loop *loop, std::unique_ptr<Mounter> mounter, Hooks h) : clock_(clock), h_(std::move(h)), mounter_(std::move(mounter)), net_(std::move(h_.net)) {
  if (!net_) net_ = std::make_unique<LoopShare>(*loop, h_.token, [this](const std::string &a) { return state(a); }, h_.tls, h_.log);
  timer_ = clock_.after(5000, [this] { watch(); });
}
FolderShare::~FolderShare() {
  clock_.cancel(timer_);
  alive_.reset();
  if (!mountPath_.empty()) mounter_->unmountNow(mountPath_);
  net_->close();
  net_->unproxy();
}

std::string FolderShare::folder() const {
  const Json &f = hub()["shareFolder"];
  return f.s().empty() ? h_.fallback : f.s();
}

std::vector<ShareRoot> FolderShare::forDevice(const Json &folders, const std::string &id, const std::string &home) {
  std::vector<ShareRoot> o;
  std::set<std::string> seen;
  for (const Json &f : folders.list()) {
    const Json &d = f["devices"];
    if (d.kind() == Json::Array && std::none_of(d.list().begin(), d.list().end(), [&](const Json &x) { return x.is(id); })) continue;
    const std::string name = f["name"].s(), path = f["path"].s();
    std::string n = name;
    for (int i = 2; !seen.insert(js::lower(n)).second; i++) n = name + " " + std::to_string(i);
    o.push_back({n, path.empty() ? places::join(places::join(home, "TwinDesk Folders"), name) : path});
  }
  return o;
}
std::vector<ShareRoot> FolderShare::extra() const { // the shared folders this phone gets
  const auto p = h_.peer();
  if (!p || p->id.empty()) return {};
  return forDevice(h_.settings()["drive"]["folders"], p->id, h_.home);
}
bool FolderShare::serving() const { return js::truthy(hub()["shareServe"]) || !extra().empty(); }

ShareState FolderShare::state(const std::string &address) const {
  ShareState s;
  const std::string at = h_.address ? plain(h_.address()) : "";
  s.allowed = here() && (address.empty() || (!at.empty() && plain(address) == at));
  s.serving = serving(), s.folder = folder(), s.roots = extra(), s.top = !s.roots.empty();
  if (!s.top || !js::truthy(hub()["shareServe"])) return s;
  std::string name = places::base(s.folder);
  if (name.empty()) name = "Folder";
  const auto shared = std::move(s.roots);
  s.roots = {{name, s.folder}};
  for (const ShareRoot &f : shared) {
    std::string n = f.name;
    for (int i = 2; std::any_of(s.roots.begin(), s.roots.end(), [&](const ShareRoot &x) { return js::lower(x.name) == js::lower(n); }); i++) n = f.name + " " + std::to_string(i);
    s.roots.push_back({n, f.path});
  }
  return s;
}

// ---- the session ----

// A phone's session started, or moved (Bluetooth <-> Wi-Fi): the offers again.
void FolderShare::started() { session_++, host(); }

void FolderShare::stopped() {
  offer_.reset(), offerBle_.clear(), wantMount_ = false;
  unmount("", [this, session = session_] {
    if (session == session_) net_->unproxy(), offline(); // else it's back already: what it's served stays
    h_.change();
  });
}

void FolderShare::offer(const Json &m) {
  const std::string cert = text(m["cert"], 8000), secret = js::truthy(m["secret"]) ? js::str(m["secret"]) : "";
  const auto all = [](const std::string &s, const char *of) { return s.find_first_not_of(of) == std::string::npos; };
  const double port = m["port"].kind() == Json::Number ? m["port"].num() : 0;
  const bool on = js::truthy(m["on"]);
  const bool ok = on && port > 0 && port < 65536 && port == std::floor(port) && secret.size() >= 16 && secret.size() <= 64 && all(secret, "abcdef0123456789") && cert.size() >= 100 &&
                  all(cert, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=");
  const auto was = std::move(offer_);
  offerBle_ = !on && js::truthy(m["wifi"]) ? volume(text(m["name"], 80)) : "";
  offer_.reset();
  if (ok) offer_ = Offer{int(port), secret, volume(text(m["name"], 80)), cert};
  const bool same = was && offer_ && was->port == offer_->port && was->secret == offer_->secret && was->cert == offer_->cert;
  const bool ends = !same && !mountPath_.empty();
  if (ends) unmount("", [this] { byItself(); });
  else if (same) byItself();
  h_.change();
  host();
  if (!ends && !same) byItself();
}

// Open waiting for Wi-Fi Direct opens the folder once it's mounted; a phone that shares one is mounted quietly, at every connect:
// no window of the file manager each time, nor Windows' "Location is not available" while the phone's server isn't answering yet.
void FolderShare::byItself() {
  if (!offer_ || !mountPath_.empty() || !busy_.empty() || !here()) return;
  if (wantMount_) mount(false);
  else if (js::truthy(hub()["shareMount"])) mount(true);
}

void FolderShare::watch() { // a volume ejected in the file manager
  timer_ = clock_.after(5000, [this] { watch(); });
  if (mountPath_.empty() || !busy_.empty()) return;
  mounter_->mountedAt(mountPort_, safe([this](const std::string &at) {
    if (!at.empty()) return;
    mountPath_.clear(), message_.clear();
    wifiOff();
    h_.change();
  }));
}

// ---- the phone's folder here ----

void FolderShare::say(const std::string &busy, const std::string &message) {
  busy_ = busy, message_ = message;
  h_.change();
}
void FolderShare::wifiOff() {
  if (h_.wifi) h_.wifi(false, [](bool) {});
}
void FolderShare::reveal() {
  if (!mountPath_.empty()) mounter_->reveal(mountPath_);
}
void FolderShare::failed(const std::string &why) {
  say("", "Couldn’t open it: " + line(why));
  wifiOff();
}

void FolderShare::mount(bool quiet) {
  if (!busy_.empty()) return;
  if (!mountPath_.empty()) return quiet ? void() : reveal();
  const auto p = h_.peer();
  if (p && h_.ble() && !offerBle_.empty() && h_.wifi) { // Wi-Fi Direct first: the phone offers it again there, and it's mounted then
    wantMount_ = true;
    say("wifi", "");
    return h_.wifi(true, safe([this](bool ok) {
      say("", ok ? "" : "Wi-Fi Direct with the phone didn’t come up");
      if (!ok) wantMount_ = false;
      byItself();
    }));
  }
  if (!offer_ || !here()) return;
  wantMount_ = false;
  say("mounting", "");
  const std::string host = h_.address ? h_.address() : "";
  if (!loopback(host)) return proxy(host, offer_->port, quiet);
  const std::string serial = h_.cable ? h_.cable(p->id) : "";
  if (serial.empty() || !h_.adb) return failed("the phone is on the cable, but adb can’t reach it");
  h_.adb({"-s", serial, "forward", "tcp:0", "tcp:" + std::to_string(offer_->port)}, 5000, safe([this, quiet](const Adb::Result &r) {
    const std::string out = js::trim(r.out);
    const int port = !out.empty() && out.size() < 6 && out.find_first_not_of("0123456789") == std::string::npos ? atoi(out.c_str()) : 0;
    if (!port) return failed("adb forward: " + js::trim(r.err.empty() ? r.out : r.err));
    if (!offer_) return failed("the phone doesn’t share it any more");
    proxy("127.0.0.1", port, quiet);
  }));
}

void FolderShare::proxy(const std::string &host, int port, bool quiet) {
  net_->proxy({host, port, sha256Hex(bytes(offer_->cert))}, safe([this, quiet, o = *offer_](int local, const std::string &error) {
    if (!local) return failed(error);
    mountPort_ = local;
    mounter_->mount({"http://127.0.0.1:" + std::to_string(local) + "/" + o.secret + "/" + uri::encode(o.name), "twindesk", o.secret, o.name, local}, safe([this, quiet](const std::string &at, const std::string &why) {
      if (at.empty()) return failed(why);
      mountPath_ = at;
      say("", "");
      if (!quiet) reveal();
    }));
  }));
}

void FolderShare::unmount(const std::string &message, std::function<void()> then) {
  if (mountPath_.empty()) return then ? then() : void();
  say("unmounting", "");
  mounter_->unmount(mountPath_, safe([this, message, then = std::move(then)] {
    mountPath_.clear();
    net_->unproxy();
    wifiOff();
    say("", message);
    if (then) then();
  }));
}

// ---- this computer's folder on the phone ----

void FolderShare::offline() { gen_++, port_ = 0, net_->close(); }

// Tells the phone (again): on with where, or off.
void FolderShare::host(std::function<void()> then) {
  net_->cut();
  const auto p = h_.peer();
  if (!serving() || !here()) {
    if (p) h_.send(Json{{"t", "share.host"}, {"on", false}, {"serve", js::truthy(hub()["shareServe"])}});
    offline();
    return then ? then() : void();
  }
  const ShareState s = state("");
  std::vector<std::string> folders;
  if (js::truthy(hub()["shareServe"])) folders.push_back(s.folder);
  if (s.top) for (const ShareRoot &r : s.roots) folders.push_back(r.path);
  const auto told = [this, top = s.top, then = std::move(then)](const std::string &error) {
    serveError_ = line(error);
    Json m{{"t", "share.host"}, {"on", error.empty()}, {"serve", true}};
    if (error.empty()) {
      const std::string &c = h_.computer, at = c.size() > 6 && !c.compare(c.size() - 6, 6, ".local") ? c.substr(0, c.size() - 6) : c;
      m.set("port", port_), m.set("token", h_.token), m.set("name", js::cut((top ? "TwinDesk" : places::base(folder())) + " on " + at, 80));
    }
    h_.send(m);
    h_.change();
    if (then) then();
  };
  net_->serve(folders, safe([this, told, id = p->id, cable = loopback(h_.address ? h_.address() : ""), gen = gen_](int port, const std::string &error) {
    if (gen != gen_) return; // it went off meanwhile
    if (port) port_ = port; // it may have been on before a folder couldn't be made
    if (!error.empty()) return told(error);
    if (!cable) return told("");
    const std::string serial = h_.cable ? h_.cable(id) : "", no = "adb reverse didn’t work through the cable"; // the phone's 127.0.0.1:<port> is ours
    if (serial.empty() || !h_.adb) return told(no);
    h_.adb({"-s", serial, "reverse", "tcp:" + std::to_string(port), "tcp:" + std::to_string(port)}, 5000, safe([this, told, no, gen](const Adb::Result &r) {
      if (gen != gen_) return;
      told(r.err.empty() ? "" : no);
    }));
  }));
}

// ---- from the window ----

void FolderShare::act(const std::string &a, const Json &r) {
  const auto change = [this] { h_.change(); };
  if (a == "mount" || a == "open") return mount(false);
  if (a == "unmount") return unmount("");
  if (a == "auto") {
    h_.set(Json{{"shareMount", js::truthy(r["on"])}});
    if (!js::truthy(r["on"])) return unmount("", change);
    byItself();
  } else if (a == "serve") {
    h_.set(Json{{"shareServe", js::truthy(r["on"])}});
    return host(change);
  } else if (a == "choose" && h_.choose) {
    return h_.choose(safe([this, change](const std::string &f) {
      if (f.empty()) return;
      h_.set(Json{{"shareFolder", f}});
      host(change);
    }));
  } else if (a == "folder" && !r["path"].s().empty()) { // from the file manager's menu: this folder, shared
    h_.set(Json{{"shareFolder", js::cut(r["path"].s(), 1000)}, {"shareServe", true}});
    return host(change);
  } else if (a == "default") {
    h_.set(Json{{"shareFolder", ""}});
    return host(change);
  }
  change();
}

Json FolderShare::view() const {
  Json o;
  o.set("phone", Json{{"offered", offer_ || !offerBle_.empty()}, {"name", offer_ ? offer_->name : offerBle_}, {"wifi", !offer_ && !offerBle_.empty() && h_.wifi}, {"mounted", mountPath_}, {"busy", busy_}, {"message", message_}, {"auto", js::truthy(hub()["shareMount"])}});
  o.set("mine", Json{{"on", js::truthy(hub()["shareServe"])}, {"folder", folder()}, {"error", serveError_}, {"serving", port_ && here()}});
  return o;
}

} // namespace td
