// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "apphand.h"
#include "callaudio.h"
#include "jstext.h"
#include "places.h"
#include "program.h"
#include <algorithm>
#include <filesystem>

namespace td {
namespace {
constexpr int64_t kImport = 10 * 60000, kCapture = 20 * 60000, kPending = 30000, kApp = 2 * 60000;
int64_t clockNow() { return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count(); }
constexpr int kKeep = 60 * 60000, kQrPort = 47802; // protocol.js QR_SHARE_PORT
filemenu::Command command(const Json &l) {
  filemenu::Command o;
  for (const Json &x : l.list()) if (x.kind() == Json::String) o.push_back(x.s());
  return o;
}
std::string relayRoot() {
  std::error_code e;
  return places::join(std::filesystem::temp_directory_path(e).u8string(), "TwinDesk relay");
}
void wipe(const std::string &dir) {
  std::error_code e;
  std::filesystem::remove_all(std::filesystem::u8path(dir), e);
}
Json text(const char *key, Json vars = Json()) { return vars ? Json{{"key", key}, {"vars", std::move(vars)}} : Json{{"key", key}}; }
} // namespace

struct AppHand::Qr {
  std::unique_ptr<QrShare> q; // on its thread
  std::mutex lock;
  std::string dir; // where files go now
  void at(const std::string &d) {
    const std::lock_guard<std::mutex> g(lock);
    dir = d;
  }
};

AppHand::AppHand(AppPart part, Hooks h) : p_(std::move(part)), h_(std::move(h)), disk_(p_.loop) {
  if (h_.several) disk_.run([] { // left from an earlier run
    for (const auto &d : places::names(relayRoot())) wipe(places::join(relayRoot(), d));
    return [] {};
  });
#ifdef __linux__
  files_ = std::make_unique<filemenu::Linux>(h_.launcher, filemenu::Linux::places());
#elif defined _WIN32
  const auto env = [](const wchar_t *n) { const wchar_t *v = _wgetenv(n); return v ? std::filesystem::path(v).u8string() : std::string(); };
  const std::string root = std::filesystem::weakly_canonical(p_.app / "..").u8string(), bin = root + "\\windows-helper\\bin";
#if defined _M_ARM64 || defined __aarch64__
  const char *const arch = "arm64";
#else
  const char *const arch = "x64";
#endif
  const std::string msix = bin + "\\twindesk-shell-" + arch + ".msix", dll = bin + "\\twindesk-shell-" + arch + ".dll";
  const auto run = std::make_shared<std::function<void(std::vector<std::string>, std::function<void(bool, const std::string &)>)>>([this](std::vector<std::string> c, std::function<void(bool, const std::string &)> done) {
    c.insert(c.begin(), "reg.exe");
    programs_.erase(std::remove(programs_.begin(), programs_.end(), nullptr), programs_.end());
    const auto at = std::make_shared<Program *>(nullptr);
    programs_.push_back(std::make_unique<Program>(p_.loop, c, Program::Options{}, [this, at, done](const Program::Result &r) {
      const std::string why = js::trim(r.err);
      for (auto &x : programs_) if (x.get() == *at) p_.loop.post([gone = std::shared_ptr<Program>(std::move(x))] {}); // not from inside itself
      done(r.code == 0, why.empty() ? "reg.exe: " + std::to_string(r.code) : why);
    }));
    *at = programs_.back().get();
  });
  filemenu::Windows::Hooks w;
  w.t = h_.t;
  w.items = [this]() -> const Json & { return p_.settings()["app"]["menu"]; };
  w.run = *run;
  w.link = [this](const Json &m, std::function<void(const Json &)> done) { p_.window.call("link", m, std::move(done)); };
  w.classicMenu = [run](std::function<void(bool)> done) { (*run)({"query", "HKCU\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32"}, [done](bool ok, const std::string &) { done(ok); }); };
  w.log = p_.log;
  w.exe = h_.launcher.at(0), w.icon = Program::self(), w.args.assign(h_.launcher.begin() + 1, h_.launcher.end());
  if (const std::string shell = env(L"TWINDESK_SHELL"); !shell.empty()) w.icon = shell;
  w.sendTo = env(L"APPDATA") + "\\Microsoft\\Windows\\SendTo", w.temp = std::filesystem::temp_directory_path().u8string(), w.mark = (p_.data / "shellmenu.json").u8string();
  w.root = root, w.arch = arch, w.preview = !env(L"TWINDESK_PREVIEW").empty();
  if (env(L"PORTABLE_EXECUTABLE_FILE").empty() && places::taken(msix) && places::taken(dll) && h_.build >= 22000) w.msix = msix;
  w.package = [f = CallAudioWindows::packages(p_.loop, (p_.app / "scripts").u8string(), "TwinDesk.Shell", "1.0.0.0", msix, root)](Json a, std::function<void(const Json &)> done) { f(a["Force"].yes(), a["Remove"].yes(), std::move(done)); };
  files_ = std::make_unique<filemenu::Windows>(std::move(w));
  if (!env(L"TWINDESK_PREVIEW").empty()) return;
  files_->start();
#endif
}

AppHand::~AppHand() {
  for (const int t : {appTimer_, queueTimer_}) if (t) p_.loop.cancel(t);
  for (const int t : timers_) p_.loop.cancel(t);
  window_.reset();
  if (net_) finish(*net_, [this] { qr_->q.reset(); });
}

// ---- how TwinDesk was started ----

bool AppHand::started(const Json &argv) { return take(argv, true); }
void AppHand::second(const Json &argv) {
#ifdef _WIN32
  for (const Json &a : argv.list()) if (a.is("--hidden")) return; // Windows' startup apps, after the Full KVM service started us at sign-in
#endif
  if (!take(argv, false)) h_.open("");
}

bool AppHand::take(const Json &list, [[maybe_unused]] bool first) {
  const filemenu::Command argv = command(list);
  const auto td = filemenu::td(argv);
#ifdef _WIN32
  if (td && td->what != "share") {
    if (!td->folder.empty()) td->what == "import" ? import(td->folder) : capture(td->folder);
    return true;
  }
  if (h_.link(list)) return true; // from one of Windows' notifications, or a page of ours
#else
  if (const Json l = filemenu::phoneLink(argv)) return phoneLink(l), true;
  if (!first && h_.command && h_.command(list)) return true;
#endif
  filemenu::Command self = h_.launcher;
  self.push_back(p_.app.u8string()), self.push_back(Program::self());
  if (const filemenu::Sent s = filemenu::sent(argv, self); s.ours) {
    if (s.paths.empty()) return true;
    if (s.to == "qr") return queue(s.paths), true;
    const std::string to = h_.several ? s.to : "";
    if (h_.connected(to)) return send(s.paths, to), true;
    if (!files_) return true;
#ifndef _WIN32
    late_.clear(); // the last one; Windows keeps them all
#endif
    late_.push_back({s.paths, to, clockNow() + kPending});
    h_.popup("away", text("Not connected yet"), text("Sending once {name} is connected", Json{{"name", name(to)}}));
    return true;
  }
  if (td) { // Share folder
    if (!td->folder.empty()) h_.share(td->folder);
    return true;
  }
  const auto has = [&](const char *name) { return std::any_of(argv.begin(), argv.end(), [&](const std::string &a) { return a.rfind(std::string("--") + name + "=", 0) == 0; }); };
  if (has("mac-app")) {
    if (const std::string id = js::cut(filemenu::value(argv, "mac-app"), 1024); !id.empty()) h_.macApp(id);
    return true;
  }
#if defined _WIN32 || defined __APPLE__ // the Mac's by macshare://pc-app/phone:…
  if (has("phone-app")) return openApp(filemenu::value(argv, "phone-app")), true;
#endif
  return false;
}

// Messages with a new message to the number, or Calls with it ready. Nothing goes until the person sends.
void AppHand::phoneLink(const Json &l) {
  h_.open(l["kind"].is("tel") ? "calls" : "messages");
  h_.page("phone-link", l);
}

Json AppHand::name(const std::string &to) const {
  std::string n = h_.name(to);
  if (n.empty() && !to.empty()) n = h_.name("");
  return n.empty() ? text("the other computer") : Json(n);
}

void AppHand::send(const std::vector<std::string> &paths, const std::string &to) {
  h_.sending(to).sendBatch(paths, "send", "", [this, paths, to, live = std::weak_ptr<bool>(alive_)](const FileSender::Sent &s) {
    if (live.expired()) return;
    if (s.batch.empty()) return h_.popup("away", text("Nothing to send"), text(paths.size() == 1 ? "Couldn’t read {file}" : "Couldn’t read those items", Json{{"file", places::base(paths[0])}}));
    const size_t n = s.items.size();
    h_.popup("away", text("Sending {item} to {name}", Json{{"item", n == 1 ? Json(s.name) : text("{count} items", Json{{"count", int(n)}})}, {"name", name(to)}}), Json());
  });
}

void AppHand::welcome(const std::string &id) {
  std::vector<Late> now;
  for (auto l = late_.begin(); l != late_.end();) {
    if (!l->to.empty() && l->to != id) ++l; // another device's waits for its own
    else now.push_back(std::move(*l)), l = late_.erase(l);
  }
  for (const Late &l : now) if (clockNow() < l.until) send(l.paths, l.to);
}

// ---- Explorer's Import and Capture from phone ----

void AppHand::import(const std::string &dir) {
  into_ = dir, why_ = "import", until_ = clockNow() + kImport, h_.redirect(dir, until_);
  h_.open("pfiles");
  if (!h_.phoneOn()) h_.popup("phoneOff", "Connect your phone", "Then choose files in Phone Files");
  p_.push();
}
void AppHand::capture(const std::string &dir) {
  if (!h_.phoneOn()) return h_.open("connection"), h_.popup("phoneOff", "Connect your phone", "Capture from phone needs it");
  into_ = dir, why_ = "capture", until_ = clockNow() + kCapture, h_.redirect(dir, until_);
  h_.phone(Json{{"t", "cam.capture"}, {"on", true}});
  h_.popup("camera", "Take photos on your phone", "They come into " + places::base(dir));
  p_.push();
}
void AppHand::phoneSaid(const Json &m) {
  if (!m["on"].is(false) || into_.empty() || clockNow() >= until_ || why_ != "capture") return;
  into_.clear(), h_.redirect("", 0), p_.push();
}
bool AppHand::call(const std::string &name) {
  if (name != "importCancel") return false;
#ifdef _WIN32
  if (!into_.empty() && clockNow() < until_ && why_ == "capture" && h_.phoneOn()) h_.phone(Json{{"t", "cam.capture"}, {"on", false}});
  into_.clear(), h_.redirect("", 0), p_.push();
#endif
  return true;
}
Json AppHand::importTo() const {
  if (into_.empty() || clockNow() >= until_) return Json();
  const std::string n = places::base(into_);
  return Json{{"dir", into_}, {"name", n.empty() ? into_ : n}, {"why", why_}, {"until", double(until_)}};
}

// A pinned phone app: once the phone is ready, for two minutes. Every 2 s, for the phone may not be up (TwinDesk just started) or near yet.
void AppHand::openApp(const std::string &pkg) {
  const size_t at = std::min(pkg.find('@'), pkg.size());
  const auto word = [](char c) { return isalnum(uint8_t(c)) || c == '_' || c == '.'; };
  if (!at || at > 200 || !std::all_of(pkg.begin(), pkg.begin() + long(at), word) || (at < pkg.size() && (pkg.size() - at < 2 || pkg.size() - at > 6 || pkg.find_first_not_of("0123456789", at + 1) != pkg.npos))) return;
  if (h_.phoneApp(pkg)) return void(app_.clear());
  if (app_.empty()) appUntil_ = clockNow() + kApp, h_.popup("home", text("Opening it when the phone is ready…"), Json());
  app_ = pkg;
  if (appTimer_) p_.loop.cancel(std::exchange(appTimer_, 0));
  if (clockNow() > appUntil_) return void(app_.clear());
  h_.nearPhone();
  appTimer_ = p_.loop.after(2000, [this] { appTimer_ = 0; if (!app_.empty()) openApp(std::string(app_)); });
}

// ---- the file managers' menus ----

void AppHand::state([[maybe_unused]] const filemenu::Peers &computers, [[maybe_unused]] const filemenu::Peers &all) {
  if (qr_) qr_->at(h_.received());
#ifdef __linux__
  if (files_->want(computers)) disk_.run([this, f = files_.get()] {
    const std::string why = f->work();
    return [this, why] { if (!why.empty()) p_.log("The file managers' menus: " + why); };
  });
#else
  if (files_) files_->devices(computers, all);
#endif
}
void AppHand::menu() {
#ifndef __linux__
  if (files_) files_->apply();
#endif
}
void AppHand::language() {
#ifndef __linux__
  if (files_) files_->labels();
#endif
}

// ---- Share by QR code ----

void AppHand::onQr(std::function<Json(QrShare &)> what, std::function<void(const Json &)> then) {
  if (!net_) {
    net_ = std::make_unique<Net>(), qr_ = std::make_unique<Qr>();
    const auto here = [this, live = std::weak_ptr<bool>(alive_)](std::function<void()> fn) { p_.loop.post([live, fn = std::move(fn)] { if (!live.expired()) fn(); }); };
    net_->loop()->post([this, q = qr_.get(), loop = net_->loop().get(), here] {
      QrShare::Hooks h;
      h.saveDir = [q] {
        const std::lock_guard<std::mutex> g(q->lock);
        return q->dir;
      };
      h.change = [this, q, here] { here([this, v = q->q->view()] { if (window_) window_->tell("qrShare-view", v); }); };
      h.received = [](const std::string &) {};
      q->q = std::make_unique<QrShare>(*loop, kQrPort, std::move(h));
    });
  }
  qr_->at(h_.received());
  net_->loop()->post([this, q = qr_.get(), what = std::move(what), then = std::move(then), live = std::weak_ptr<bool>(alive_)] {
    p_.loop.post([then, live, v = what(*q->q)] { if (then && !live.expired()) then(v); });
  });
}
void AppHand::share(Json o, std::function<void(const Json &)> then) {
  o.set("addresses", h_.addresses()), o.set("from", h_.me());
  onQr([o](QrShare &q) { return q.start(o); }, std::move(then));
}

// The files, or one folder as a ZIP (a folder with files beside it: its files go one by one).
void AppHand::qrOpen(std::vector<std::string> paths, std::function<void(const Json &)> then) {
  paths.erase(std::remove_if(paths.begin(), paths.end(), [](const std::string &p) { return !places::absolute(p); }), paths.end());
  const auto shown = [this, then](const Json &) {
    qrWindow();
    onQr([](QrShare &q) { return q.view(); }, [this, then](const Json &v) {
      if (window_) window_->tell("qrShare-view", v);
      if (then) then(v);
    });
  };
  if (paths.empty()) return shown(Json());
  disk_.run([this, paths = std::move(paths), shown]() -> std::function<void()> {
    Json files = Json::List{};
    std::string folder;
    for (const auto &p : paths) {
      std::error_code e;
      if (std::filesystem::symlink_status(std::filesystem::u8path(p), e).type() != std::filesystem::file_type::directory) files.push(p);
      else if (folder.empty()) folder = p;
    }
    return [this, files, folder, shown] { share(Json{{"files", files}, {"folder", folder}}, shown); };
  });
}
// One call per item, from some menus: those that come together are shared together.
void AppHand::queue(const std::vector<std::string> &paths) {
  for (const auto &p : paths) if (queued_.size() < 1000) queued_.push_back(p);
  if (queueTimer_) p_.loop.cancel(queueTimer_);
  queueTimer_ = p_.loop.after(400, [this] { queueTimer_ = 0, qrOpen(std::exchange(queued_, {}), {}); });
}

void AppHand::qrWindow() {
  if (window_) return window_->set("min", false), window_->show(true), window_->focus();
  Pages::Want o;
  o.page = p_.app / ".." / "shared" / "qrshare.html", o.preload = p_.app / ".." / "shared" / "preload-qrshare.js";
  o.title = "Share by QR code", o.frame = true, o.maximizable = false, o.min = Json::List{340, 460};
  const Json &area = p_.system()["displays"].at(0)["workArea"];
  o.at.w = 380, o.at.h = 560;
  o.at.x = area["x"].i() + std::max(0, (area["width"].i(1280) - o.at.w) / 2), o.at.y = area["y"].i() + std::max(0, (area["height"].i(800) - o.at.h) / 2);
  Pages::Heard e;
  e.said = [](const std::string &, const Json &) {};
  e.asked = [this](const std::string &c, const Json &args, std::function<void(const Json &)> answer) { c == "qrShare" ? ask(args.at(0), answer) : answer(Json()); };
  e.happened = [this](const std::string &what, const Json &m) {
    if (what == "load" && m["at"].is("commit") && window_) window_->show(true);
    else if (what == "closed") window_.reset();
  };
  window_ = p_.pages.open(o, std::move(e));
}

void AppHand::ask(const Json &r, const std::function<void(const Json &)> &answer) {
  const std::string &op = r["op"].s();
  const auto view = [this, answer] { onQr([](QrShare &q) { return q.view(); }, answer); };
  if (op == "window") {
    std::vector<std::string> l;
    for (const Json &p : r["files"].list()) if (p.kind() == Json::String) l.push_back(p.s());
    qrOpen(std::move(l), answer);
  } else if (op == "pickFiles" || op == "pickFolder") {
    const bool dir = op == "pickFolder";
    p_.window.call("dialog", Json{{"kind", "open"}, {"win", window_ ? window_->id : h_.window()}, {"title", ""}, {"at", ""}, {"button", ""}, {"props", dir ? Json::List{"openDirectory"} : Json::List{"openFile", "multiSelections"}}, {"filters", Json::List{}}},
      [answer, dir](const Json &l) { answer(dir ? Json{{"folder", l.at(0).s()}} : Json{{"files", l.kind() == Json::Array ? l : Json(Json::List{})}}); });
  } else if (op == "start") {
    Json files = Json::List{};
    for (const Json &p : r["files"].list()) if (p.kind() == Json::String && places::absolute(p.s())) files.push(p);
    share(Json{{"files", files}, {"folder", r["folder"].s()}, {"text", r["text"].s()}, {"upload", js::truthy(r["upload"])}}, answer);
  } else if (op == "stop") onQr([](QrShare &q) { q.stop(); return q.view(); }, answer);
  else {
    if (op == "openReceived") if (const std::string d = h_.received(); !d.empty()) p_.window.send("open", Json{{"path", d}});
    view();
  }
}
bool AppHand::waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer) { return name == "qrShare" ? ask(a, answer), true : false; }

// ---- a phone's files for another device ----

std::string AppHand::relayDir(const std::string &from, const std::string &to, const std::string &batch, bool phone) {
  if (to.empty() || to.size() > 64 || to == from || !std::all_of(to.begin(), to.end(), [](char c) { return isalnum(uint8_t(c)) || c == '.' || c == '_' || c == '-'; })) return "";
  if (!phone || !h_.connected(to)) return "";
  std::string b;
  for (const char c : batch) if (isalnum(uint8_t(c)) || c == '-') b += c;
  const std::string dir = places::join(relayRoot(), b.empty() ? std::to_string(clockNow()) : b.substr(0, 40));
  try { places::folder(dir); } catch (const std::exception &) { return ""; }
  return dir;
}
bool AppHand::relayed(const Receive::Ended &e) {
  if (e.to.empty()) return false;
  const bool ok = !e.placed.empty() && h_.connected(e.to);
  if (ok) h_.sending(e.to).send(e.placed);
  const std::string n = h_.name(e.to);
  h_.popup("driven", text(!ok ? "Couldn’t pass files to {name}" : e.files == 1 ? "Passing {count} file to {name}" : "Passing {count} files to {name}", Json{{"count", e.files}, {"name", n.empty() ? e.to : n}}), Json());
  if (const std::string dir = e.placed.empty() ? "" : places::dir(e.placed[0]); dir.rfind(relayRoot(), 0) == 0) timers_.push_back(p_.loop.after(kKeep, [this, dir] { disk_.run([dir] { wipe(dir); return [] {}; }); }));
  return true;
}

} // namespace td
