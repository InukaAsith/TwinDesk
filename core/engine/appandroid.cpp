// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appandroid.h"
#include "callaudio.h"
#include "child.h"
#include "cliprules.h"
#include "js.h"
#include "macapps.h"
#include "phoneapps.h"
#include "phonetake.h"
#include "places.h"
#include "png.h"
#include <cmath>
#include <cstring>
#ifdef _WIN32
#include <windows.h>
#else
#include <unistd.h>
#endif

namespace td {
namespace fs = std::filesystem;
namespace {
#ifdef _WIN32
constexpr bool kWin = true;
constexpr auto kSys = adb::Windows;
constexpr auto kOs = PhoneKvm::Windows;
constexpr auto kViews = PhoneViews::Windows;
#elif defined __APPLE__
constexpr bool kWin = false;
constexpr auto kSys = adb::Mac;
constexpr auto kOs = PhoneKvm::Mac;
constexpr auto kViews = PhoneViews::Mac;
#else
constexpr bool kWin = false;
constexpr auto kSys = adb::Linux;
constexpr auto kOs = PhoneKvm::Linux;
constexpr auto kViews = PhoneViews::Linux;
#endif

std::string env(const char *n) {
  const char *s = std::getenv(n);
  return s ? s : "";
}
bool there(const std::string &p) {
  std::error_code e;
  return fs::is_regular_file(fs::u8path(p), e);
}
bool runs(const std::string &p) {
#ifdef _WIN32
  return there(p);
#else
  return there(p) && !access(p.c_str(), X_OK);
#endif
}
#ifdef _WIN32
// What a program says, waited for. _wpopen would do, but without a console of ours it opens one on the screen.
std::string said(std::wstring line) {
  std::string out;
  SECURITY_ATTRIBUTES mine{sizeof mine, nullptr, TRUE};
  HANDLE from = nullptr, to = nullptr;
  if (!CreatePipe(&from, &to, &mine, 0)) return out;
  SetHandleInformation(from, HANDLE_FLAG_INHERIT, 0);
  SIZE_T size = 0;
  InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
  std::vector<char> room(size);
  STARTUPINFOEXW si{};
  si.StartupInfo.cb = sizeof si, si.StartupInfo.dwFlags = STARTF_USESTDHANDLES, si.StartupInfo.hStdOutput = to;
  si.lpAttributeList = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(room.data());
  PROCESS_INFORMATION p{};
  bool ok = InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &size);
  if (ok) {
    ok = UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, &to, sizeof to, nullptr, nullptr) &&
      CreateProcessW(nullptr, line.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT, nullptr, nullptr, &si.StartupInfo, &p);
    DeleteProcThreadAttributeList(si.lpAttributeList);
  }
  CloseHandle(to);
  if (ok) {
    char b[512];
    for (DWORD n = 0; ReadFile(from, b, sizeof b, &n, nullptr) && n;) out.append(b, n);
    WaitForSingleObject(p.hProcess, INFINITE);
    CloseHandle(p.hThread), CloseHandle(p.hProcess);
  }
  CloseHandle(from);
  return out;
}
#endif
adb::Places places_(const fs::path &app) {
  adb::Places p;
  p.sys = kSys, p.env = env, p.home = env(kWin ? "USERPROFILE" : "HOME"), p.app = fs::weakly_canonical(app).u8string(), p.there = runs;
  p.version = [](const std::string &bin) -> std::string { // it waits, on a thread of its own
#ifdef _WIN32
    return said(L"\"" + fs::u8path(bin).wstring() + L"\" version");
#else
    return void(bin), "";
#endif
  };
  return p;
}
std::vector<std::string> relays(const Adb &adb, const fs::path &app) {
  std::vector<std::string> l;
  if (!adb.server().empty()) l.push_back((fs::u8path(adb.server()).parent_path() / "twindesk-relay.jar").u8string());
  l.push_back((app / "vendor" / "twindesk-relay.jar").u8string()), l.push_back((app / ".." / "mac" / "vendor" / "twindesk-relay.jar").u8string());
  return l;
}
Json bytes(const std::string &b) { return Json{{"$b", js::base64(b)}}; }
std::string put(std::string text, const Json &vars) {
  for (const auto &[k, v] : vars.map()) {
    const std::string at = "{" + k + "}";
    if (const size_t i = text.find(at); i != std::string::npos) text.replace(i, at.size(), js::str(v));
  }
  return text;
}
bool color(const std::string &s) { return s.size() == 7 && s[0] == '#' && s.find_first_not_of("0123456789abcdefABCDEF", 1) == std::string::npos; }
bool starts(const std::string &s, const char *with) { return s.rfind(with, 0) == 0; }
bool picture(const std::string &s) { return (starts(s, "data:image/jpeg;base64,") || starts(s, "data:image/png;base64,") || starts(s, "data:image/webp;base64,")) && s.size() < 400000; }
bool package(const std::string &s) {
  return !s.empty() && s.size() <= 200 && std::all_of(s.begin(), s.end(), [](unsigned char c) { return (c < 128 && isalnum(c)) || c == '.' || c == '_'; });
}
} // namespace

// ---- on input's thread ----

struct AppAndroid::Hand : std::enable_shared_from_this<AppAndroid::Hand> {
  struct Session {
    std::unique_ptr<Scrcpy> s;
    bool told = false, over = false, quiet = false; // told: started was; over: the phone isn't used by it any more; quiet: ended from here
  };
  Loop &loop, &main;
  AppAndroid *const app; // only on the main thread, while `there`
  const std::weak_ptr<bool> there;
  const fs::path folder;
  const Back back;
  std::unique_ptr<Adb> adb;
  std::unique_ptr<PhoneKvm> kvm;
  std::map<int, std::shared_ptr<Session>> all;
  std::string from;
  int used = 0;
  bool was = false, could = false;

  Hand(Loop &l, AppAndroid &a, Back b) : loop(l), main(a.p_.loop), app(&a), there(a.alive_), folder(a.p_.app), back(std::move(b)) {}
  ~Hand() { kvm.reset(); } // before the sessions it presses on

  void up(std::function<void(AppAndroid &)> fn) {
    main.post([there = there, app = app, fn = std::move(fn)] { if (!there.expired()) fn(*app); });
  }
  void start() {
    PhoneKvm::Hooks h;
    h.kvm = [this](const Json &m) { back(m, from); };
    h.send = [this](const Json &m) { up([m](AppAndroid &a) { a.p_.tell(m); }); };
    h.popup = [this](const Json &m) { up([m](AppAndroid &a) { a.popup("home", m); }); };
    h.kick = [this] { up([](AppAndroid &a) { a.bridge_->kick(); }); };
    h.change = [this] { look(); };
    h.soon = [this](std::function<void()> fn) { loop.post(std::move(fn)); };
    h.shell = [this](const std::string &serial, const std::string &line, int ms, std::function<void(bool, const std::string &)> done) {
      up([w = weak_from_this(), serial, line, ms, done = std::move(done)](AppAndroid &a) {
        a.bridge_->shell(serial, line, ms, [in = a.h_.input, w, done](const Adb::Result &r) {
          in([w, done, ok = !r.code, out = r.out] { if (const auto me = w.lock()) done(ok, out), me->look(); });
        });
      });
    };
    h.finger = [this](std::function<void(bool)> done) {
      up([w = weak_from_this(), done = std::move(done)](AppAndroid &a) {
        const auto said = [in = a.h_.input, w, done](bool ok, const std::string &) { in([w, done, ok] { if (const auto me = w.lock()) done(ok), me->look(); }); };
        a.finger_ ? a.finger_->open(true, said) : said(false, "");
      });
    };
    h.log = [this](const std::string &s) { up([s](AppAndroid &a) { a.p_.log(s); }); };
    kvm = std::make_unique<PhoneKvm>(loop, kOs, false, h);
  }
  void look() {
    if (kvm && kvm->canBeDriven() != could) could = !could, up([on = could](AppAndroid &a) { a.drivable_ = on, a.h_.drivable(); });
    if (kvm && kvm->driving() != was) was = !was, up([on = was](AppAndroid &a) { a.bridge_->driving(on), a.p_.push(); });
  }
  void message(const Json &m, const std::string &id) { from = id, kvm->handle(m), look(); }

  void over(int n, Session &s) {
    if (!std::exchange(s.over, true)) up([n](AppAndroid &a) { a.sessionOver(n); });
  }
  void session(int n, const std::string &serial) {
    if (!adb) {
      Adb::Options o;
      o.where = places_(folder), o.exists = there_, o.log = [this](const std::string &s) { up([s](AppAndroid &a) { a.p_.log(s); }); };
      adb = std::make_unique<Adb>(loop, std::move(o));
    }
    const auto x = std::make_shared<Session>();
    Scrcpy::Hooks h;
    h.clipboard = [this, n](const std::string &t) { up([n, t](AppAndroid &a) { a.bridge_->copied(n, t); }); };
    h.log = [this](const std::string &s) { up([s](AppAndroid &a) { a.p_.log(s); }); };
    h.relays = relays(*adb, folder);
    h.closed = [this, n, w = std::weak_ptr<Session>(x)](const Scrcpy::Why &why) {
      const auto s = w.lock();
      if (!s) return;
      over(n, *s);
      if (used == n) used = 0, kvm->lost(), look();
      if (s->told && !s->quiet) up([n, t = why.text](AppAndroid &a) { a.bridge_->ended(n, t); });
      if (s->told) gone(n);
    };
    x->s = std::make_unique<Scrcpy>(loop, *adb, serial, Scrcpy::options(Json{{"video", false}, {"audio", false}, {"control", true}, {"clipboardAutosync", true}, {"powerOn", false}}), h);
    all[n] = x;
    x->s->start([this, n, w = std::weak_ptr<Session>(x)](const Scrcpy::Why *e) {
      const auto s = w.lock();
      if (!s) return;
      s->told = true;
      if (e) over(n, *s), gone(n);
      up([n, bad = bool(e), t = e ? e->text : ""](AppAndroid &a) { a.bridge_->started(n, bad ? &t : nullptr); });
    });
  }
  static bool there_(const std::string &p) { return td::there(p); }
  void gone(int n) { // once what it's in has returned
    const auto x = all.find(n);
    if (x == all.end()) return;
    loop.post([s = x->second] {}), all.erase(x);
  }
  void use(int n, bool again) {
    const auto x = all.find(n);
    if (x != all.end() && !x->second->s->closed()) used = n, kvm->up(x->second->s.get(), again), look();
  }
  void stop(int n, bool lost) {
    const auto x = all.find(n);
    if (x == all.end()) return;
    const auto s = x->second;
    s->quiet = true;
    if (used == n) used = 0, lost ? kvm->lost() : kvm->drop(), look();
    s->s->stop(), over(n, *s), gone(n);
  }
};

AppAndroid::Back AppAndroid::hand(Loop &loop, Back back) {
  hand_ = std::make_shared<Hand>(loop, *this, std::move(back));
  hand_->start(), hand_->kvm->know(state_);
  return [h = hand_](const Json &m, const std::string &id) { h->message(m, id); };
}
void AppAndroid::letGo() {
  if (hand_) h_.input([h = std::move(hand_)]() mutable { h = nullptr; });
  hand_ = nullptr;
}
void AppAndroid::sessionOver(int n) {
  if (const auto x = using_.find(n); x != using_.end()) use_->end(x->second), using_.erase(x);
}

// ---- a window ----

struct AppAndroid::Window final : PhoneWindow {
  AppAndroid &app;
  const int id;
  std::unique_ptr<Pages::Page> page;
  Box at{0, 0, 0, 0}, in{0, 0, 0, 0}; // in: how much its frame takes, on each side
  bool min = false, seen = false, foc = false, max = false, fil = false, pin = false, loaded = false, known = false;
  std::map<int, std::string> worlds; // of plugins' layers: what each is spoken to by
  struct Stream { // its picture and sound, on the thread for them
    std::function<void(const char *, const Json &)> tell; // none: its page isn't there yet
    std::vector<std::pair<const char *, Json>> early;
    std::atomic<bool> tds{false}; // its picture comes over TdStream
    std::unique_ptr<PhonePicture> iphone; // … and an iPhone's on its way there
    void operator()(const char *what, Json m) { tell ? tell(what, m) : void(early.size() < 2000 ? early.emplace_back(what, std::move(m)) : early.back()); }
  };
  const std::shared_ptr<Stream> stream = std::make_shared<Stream>();
  std::shared_ptr<bool> alive = std::make_shared<bool>(true), turned; // turned: an iPhone's; whether it's made H.264 now

  Window(AppAndroid &a, int n) : app(a), id(n) {}
  ~Window() override {
    app.windows_.erase(id);
    if (turned) app.shared_->shows->post([s = stream] { s->iphone.reset(); }); // it's that thread's
  }

  void happened(const char *what) {
    app.p_.loop.post([a = &app, w = std::weak_ptr<bool>(alive), id = id, what] { if (!w.expired()) a->views_->window(id, what); });
  }
  void event(const std::string &what, const Json &m) {
    if (what == "load" && m["at"].is("done") && !loaded) {
      loaded = true;
      app.shared_->shows->post([s = stream, tell = page->teller()] {
        s->tell = tell;
        for (const auto &[c, x] : std::exchange(s->early, {})) tell(c, x);
      });
      happened("shown"), happened("loaded");
      if (app.h_.plugins) app.h_.plugins("loaded", id, Json());
    } else if (what == "log" && m.at(1).num() >= 2) app.p_.log("[phone] window: " + js::cut(m.at(2).s(), 300));
    else if (what == "state") state(m);
    else if (what == "resized") happened("resized");
    else if (what == "closed") over();
    else if (what == "min") page->set("min", true);
    else if (what == "zoom") page->set("max", !max);
  }
  void state(const Json &m) {
    const Json &b = m["bounds"], &i = m["inset"];
    const Box to{b["x"].i(), b["y"].i(), b["width"].i(), b["height"].i()};
    const bool wasMin = min, wasFocus = foc, had = known, moved = to.x != at.x || to.y != at.y, sized = to.w != at.w || to.h != at.h;
    known = true, min = m["min"].yes(), foc = m["focused"].yes(), max = m["max"].yes(), fil = m["full"].yes();
    if (!min) at = to, in = {i["x"].i(), i["y"].i(), i["width"].i(), i["height"].i()};
    if (foc != wasFocus) happened(foc ? "focus" : "blur");
    if (min != wasMin) happened(min ? "minimize" : "restore");
    if (had && !min && moved) happened("moved");
    if (had && !min && sized) happened("resize");
  }
  void over() { // it's gone: PhoneViews lets go of this in it
    happened("closed");
  }
  bool minimized() const override { return min; }
  bool visible() const override { return seen; }
  bool focused() const override { return foc && seen; }
  bool maximized() const override { return max; }
  bool full() const override { return fil; }
  bool top() const override { return pin; }
  Box box(bool inside) const override { return inside ? Box{at.x + in.x, at.y + in.y, at.w - in.w, at.h - in.h} : at; }
  void place(const Box &b, bool inside) override {
    at = inside ? Box{b.x - in.x, b.y - in.y, b.w + in.w, b.h + in.h} : b;
    page->place({at.x, at.y, at.w, at.h});
  }
  void ratio(double r, int bar) override { page->set("aspect", kOs == PhoneKvm::Mac ? Json{{"r", r}, {"width", 0}, {"height", bar}} : Json(r)); }
  void show() override {
    page->show(true);
    if (!std::exchange(seen, true)) happened("show");
  }
  void hide() override { seen = false, page->hide(); }
  void focus() override { page->focus(); }
  void restore() override { min = false, page->set("min", false); }
  void close() override {
    app.p_.loop.post([a = &app, w = std::weak_ptr<bool>(alive), id = id] {
      if (!w.expired() && a->views_->window(id, "close") && !w.expired()) a->views_->window(id, "closed");
    });
  }
  void full(bool on) override { fil = on, page->set("full", on); }
  void top(bool on) override { pin = on, page->set("top", Json{{"on", on}, {"level", "floating"}}); }
  void send(const std::string &what, const Json &m) override { page->tell(("phoneview:" + what).c_str(), m); }
};

// ---- all of it ----

IosUsb &AppAndroid::Shared::iphones() {
  if (!usb) usb = cables();
  return *usb;
}
AppAndroid::Shared::Shared(Loop &loop, const fs::path &app, std::function<void(const std::string &)> log) {
  Adb::Options a;
  const auto a_log = log;
  cables = [&loop, app, log] { return std::make_unique<IosUsb>(loop, IosPlaces::here((app / "..").u8string()), IosRun::real(loop), [log](const std::string &s) { log("[ios] " + s); }); };
  a.where = places_(app), a.exists = there, a.log = std::move(log);
  a.found = [this] {
    const auto l = found;
    for (const auto &[alive, fn] : l) if (!alive.expired()) fn();
  };
  adb = std::make_unique<Adb>(loop, std::move(a));
  use = std::make_unique<AdbUse>(loop, [this](const std::string &x, int port, Adb::Answer done) { adb->connect(x, port, std::move(done)); },
                                 [this](const std::string &serial, Adb::Done done) { adb->disconnect(serial, std::move(done)); });
  adb->watch([this](const adb::Args &x, Adb::Done done, std::function<void(Adb::Done)> go) { use->around(x, std::move(done), std::move(go)); });
  // The pictures' and sound's thread has one too, whose commands count here as this one's do.
  shows = std::make_unique<ShowThread>(loop, [this, &loop, app, log = a_log](Loop &its) {
    Adb::Options o;
    o.where = places_(app), o.exists = there;
    o.log = [&loop, log, w = std::weak_ptr<bool>(alive)](const std::string &s) { loop.post([log, w, s] { if (!w.expired()) log(s); }); };
    auto a = std::make_unique<Adb>(its, std::move(o));
    a->watch([this, &loop, &its, w = std::weak_ptr<bool>(alive)](const adb::Args &x, Adb::Done done, std::function<void(Adb::Done)> go) {
      loop.post([this, &loop, &its, w, x, done = std::move(done), go = std::move(go)] {
        if (w.expired()) return;
        use->around(x, [&its, w, done](const Adb::Result &r) { if (!w.expired() && done) its.post([done, r] { done(r); }); },
                    [&its, &loop, w, go](Adb::Done back) {
                      its.post([&loop, w, go, back = std::move(back)] { go([&loop, w, back](const Adb::Result &r) { loop.post([w, back, r] { if (!w.expired()) back(r); }); }); });
                    });
      });
    });
    return a;
  });
}
AppAndroid::Shared::~Shared() {
  shows.reset();
  if (!adb->bin().empty()) adb->killServer(); // ours only
}

void AppAndroid::vcam() { bridge_->views(); }

AppAndroid::AppAndroid(AppPart part, Hooks h, std::shared_ptr<Shared> shared) : p_(std::move(part)), h_(std::move(h)), shared_(std::move(shared)), adb_(shared_->adb.get()), use_(shared_->use.get()) {
  shared_->found.emplace_back(alive_, [this] { if (bridge_) bridge_->looked(), changed(); });

  PhoneViews::Hooks v;
  v.window = [this](int id, const Json &how) -> std::unique_ptr<PhoneWindow> {
    auto w = std::make_unique<Window>(*this, id);
    const Json &area = p_.system()["displays"].at(0)["workArea"];
    Pages::Want o;
    o.page = p_.app / "phoneview.html", o.preload = p_.app / "preload-phoneview.js";
    o.title = how["title"].s(), o.background = "#000000", o.autoplay = true, o.min = Json::List{220, 300}, o.frame = !kWin, o.inside = how["inside"].yes();
    if (kWin) o.bar = Json{{"color", "#1c1c1e"}, {"symbol", "#f5f5f7"}, {"height", 32}, {"min", true}, {"max", true}};
    o.at.w = how["width"].i(), o.at.h = how["height"].i();
    const int n = int(windows_.size()) % 6 * 28; // not all in one place
    o.at.x = area["x"].i() + std::max(0, (area["width"].i(1280) - o.at.w) / 2 + n), o.at.y = area["y"].i() + std::max(0, (area["height"].i(800) - o.at.h) / 2 + (n ? n - 28 : 0));
    w->at = {o.at.x, o.at.y, o.at.w, o.at.h};
    const std::string &lang = p_.settings()["ui"]["language"].s();
    o.query = {{"kind", how["kind"].s()}, {"title", how["title"].s()}, {"titleKey", how["titleKey"].s()}, {"titleName", how["titleName"].s()}, {"language", lang.empty() ? "en" : lang}};
    if (how["kind"].is("mic")) o.query.push_back({"sink", how["sink"].s()}), o.query.push_back({"virtual", kOs == PhoneKvm::Linux ? "1" : ""});
    if (kWin) o.query.push_back({"controls", how["controls"].s()});
    Pages::Heard e;
    e.said = [this, id](const std::string &c, const Json &args) {
      const Json &m = args.at(0);
      if (c == "phoneview:in") views_->said(id, m);
      else if (c == "phoneview:drop") views_->dropped(id, m);
      else if (c == "viewer-close") views_->close(id);
      else if (c == "phoneview:layer" && h_.plugins) h_.plugins("said", id, m);
    };
    e.happened = [w = w.get()](const std::string &what, const Json &m) { w->event(what, m); };
    e.closing = [this, id] { return views_->window(id, "close"); };
    w->page = p_.pages.open(o, std::move(e));
    windows_[id] = w.get();
    if (kWin && how["kind"].is("app")) details(*w, how["app"].s(), how["title"].s());
    return w;
  };
  v.show = [this](int id, PhoneWindow &, const PhoneViews::Want &w, PhoneViews::ShowHooks sh) { return show(id, w, std::move(sh)); };
  v.peer = [this]() -> std::optional<PhoneViews::Peer> {
    const auto p = p_.peer();
    if (!p) return {};
    return PhoneViews::Peer{p->deviceId, p->name, p->os, p->ble ? "ble" : "ip", session_, true};
  };
  v.bridge = [this] {
    PhoneViews::Bridge b;
    if (bridge_) b.state = bridge_->ready() ? "ready" : bridge_->setupView()["state"].s(), b.serial = bridge_->serial(), b.via = bridge_->via(), b.native = bridge_->mirrorVia() == phonemodes::Native;
    return b;
  };
  v.phone = [this] { return PhoneViews::Phone{info_, apps_, users_, profiles_}; };
  v.screen = [this] {
    const Json &d = p_.system()["displays"].at(0), &a = d["workArea"];
    return PhoneViews::Screen{a["width"].i(1280), a["height"].i(800), d["scaleFactor"].num(1)};
  };
  v.display = [this](const PhoneWindow::Box &b) {
    const auto on = [](const Json &d) { const Json &x = d["bounds"]; return PhoneWindow::Box{x["x"].i(), x["y"].i(), x["width"].i(), x["height"].i()}; };
    const Json l = p_.system()["displays"];
    const int x = b.x + b.w / 2, y = b.y + b.h / 2;
    for (const Json &d : l.list()) if (const auto s = on(d); x >= s.x && x < s.x + s.w && y >= s.y && y < s.y + s.h) return s;
    return on(l.at(0));
  };
  v.send = p_.tell;
  v.popup = [this](const std::string &where, const Json &t) { popup(where.c_str(), t.kind() == Json::String ? Json{{"key", t}} : t); };
  v.t = [](const std::string &text, const Json &vars) { return put(text, vars); };
  v.save = [this](const Json &ph) { p_.keep("phone", ph), settings(); };
  v.change = [this] {
    if (bridge_) bridge_->views(), h_.focus(), p_.push();
    if (h_.plugins) h_.plugins("windows", 0, Json());
  };
  v.sized = [this](int id) { if (h_.plugins) h_.plugins("size", id, Json()); };
  v.focus = [this] { h_.focus(); };
  v.tell = [this] { bridge_->views(); }, v.sound = [this] { bridge_->views(); };
  v.waitSerial = [this](int ms, std::function<void(const std::string &)> done) { bridge_->waitSerial(ms, std::move(done)); };
  v.shell = [this](const std::string &serial, const std::string &line, int ms, Adb::Done done) { bridge_->shell(serial, line, ms, std::move(done)); };
  v.finger = [this] {
    phonelock::Finger f;
    if (finger_ && finger_->ready()) f.kind = finger_->kind();
    f.open = [this](std::function<void(bool, const std::string &)> done) { finger_ ? finger_->open(false, std::move(done)) : done(false, ""); };
    return f;
  };
  v.tap = [](int, int) {}, v.power = [](int, bool) {}; // the Mac's
  v.rail = [this](int id, const Json &m) { return rail(id, m); };
  v.ours = [this](int id, const std::string &path) {
    const auto t = trays_.count(id) ? trays_[id].lock() : nullptr;
    return t && t->owns(path);
  };
  v.gone = [this](int id) {
    if (const auto t = trays_.find(id); t != trays_.end()) {
      if (const auto x = t->second.lock()) x->close();
      trays_.erase(t);
    }
    if (keeps_) keeps_->closed(id);
  };
  v.files = [this](const std::vector<std::string> &l) -> std::string {
    if (l.empty()) return "";
    h_.files(l);
    return l.size() == 1 ? fs::u8path(l[0]).filename().u8string() : std::to_string(l.size()) + " items";
  };
  v.wifi = h_.wifi, v.gate = h_.gate;
  if (h_.relay) v.cable = h_.cable;
  v.usbScreen = h_.usbScreen;
  if (kOs == PhoneKvm::Mac)
    v.iphones = [this](std::function<void(const Json &)> done) {
      shared_->iphones().list([done = std::move(done)](std::vector<IosDevice> l) {
        Json o = Json::List{};
        for (const IosDevice &d : l) {
          Json x{{"id", d.id}, {"name", d.name}};
          if (d.control) x.set("control", *d.control);
          o.push(std::move(x));
        }
        done(o);
      });
    };
  v.h264 = [this](int id, std::function<void(const std::string &)> ended) {
    const auto x = windows_.find(id);
    if (x == windows_.end() || !x->second->turned) return false;
    if (std::exchange(*x->second->turned, true)) return false;
    shared_->shows->post([s = std::weak_ptr<Window::Stream>(x->second->stream), on = std::weak_ptr<bool>(x->second->turned), &loop = p_.loop, ended = std::move(ended)] {
      const auto its = s.lock();
      if (!its || !its->iphone) return;
      its->iphone->h264([on, &loop, ended](const std::string &why) { // from there; the window may be gone
        loop.post([on, ended, why] { if (const auto o = on.lock()) *o = false, ended(why); });
      });
    });
    return true;
  };
  v.vcam = h_.vcam;
  v.log = p_.log;
  Json s = p_.settings();
  views_ = std::make_unique<PhoneViews>(p_.loop, kViews, s, v, !env("WAYLAND_DISPLAY").empty() || env("XDG_SESSION_TYPE") == "wayland");

  PhoneBridge::Hooks b;
  b.send = p_.tell;
  b.clip = h_.copied;
  b.popup = [this](const std::string &where, const Json &t) { popup(where.c_str(), t.kind() == Json::String ? Json{{"key", t}} : t); };
  b.change = [this] { changed(); };
  b.save = [this](const Json &ph) { p_.keep("phone", ph), views_->settings(p_.settings()); };
  b.saveKnown = [this](const Json &l) {
    const fs::path f = p_.data / "phone-adb-known.json", part = p_.data / "phone-adb-known.json.part";
    Json all = l;
    if (const auto now = p_.peer(); p_.peers && now) { // others keep theirs in it: only this phone's is ours to say
      const auto mine = [&](const Json &i) { return i.is(now->deviceId); };
      std::ifstream in(f, std::ios::binary);
      Json was;
      if (in) Json::parse(std::string{std::istreambuf_iterator<char>(in), {}}, was);
      all = Json::List{};
      for (const Json &i : was.list()) if (!mine(i)) all.push(i);
      if (std::any_of(l.list().begin(), l.list().end(), mine)) all.push(now->deviceId);
    }
    std::error_code e;
    if (std::ofstream(part, std::ios::binary) << all.text()) fs::rename(part, f, e);
  };
  b.forget = [this] { reset(); };
  b.connect = h_.connect;
  b.wired = [this](const std::string &id) { return h_.wired ? h_.wired(id) : ""; };
  b.finger = [this] { return std::make_pair(finger_ && finger_->ready(), finger_ ? finger_->state() : Json()); };
  full_ = std::make_unique<AndroidFull>(&p_.loop, AndroidFull::Where{(p_.app / "vendor" / "twindesk-android-full.apk").u8string(), (p_.app / ".." / "android" / "dist").u8string(), h_.version, (p_.data / "android").u8string()});
  b.apk = [this](std::function<void(double)> progress, std::function<void(const std::string &, const std::string &)> done) { full_->file(std::move(progress), std::move(done)); };
  b.log = p_.log;
  b.views = [this] {
    PhoneBridge::Views r;
    r.list = views_->list(), r.camera = views_->cameraState(), r.any = !r.list.list().empty(), r.adb = views_->anyAdb();
    for (const Json &w : r.list.list()) r.app |= w["kind"].is("app"), r.cam |= w["kind"].is("camera"), r.screen |= w["kind"].is("screen");
    r.screenSound = views_->screenWithSound(), r.nativeSound = views_->nativeScreenSound(), r.a11y = views_->a11y(), r.active = views_->activeApp();
    return r;
  };
  b.closeViews = [this] { views_->closeAll(); };
  b.closeScreens = [this] { natives_.closeAll(); };
  b.releasePanel = [] {};
  b.sound = [this](bool on) { views_->sound(on); };
  b.netSound = [this](bool on) { views_->netSound(on); };
  b.mic = [this](bool on, const std::string &to) { views_->mic(on, to); };
  b.netMic = [this](bool on, const std::string &to) { views_->netMic(on, to); };
  b.netLane = [this](const Json &m) { soundLane(m); };
  b.netAudio = [this](const Json &m) { views_->netAudio(m); };
  b.netMicAudio = [this](const Json &m) { views_->netMicAudio(m); };
  b.screenState = [this](const Json &m) { natives_.state(m); };
  PhoneBridge::Hand hand;
  const auto in = [this](std::function<void(Hand &)> fn) { // nothing: input's thread isn't there yet, or no more
    if (hand_) h_.input([h = std::weak_ptr<Hand>(hand_), fn = std::move(fn)] { if (const auto x = h.lock()) fn(*x); });
  };
  hand.know = [this, in](const PhoneKvm::State &x) { state_ = x, in([x](Hand &h) { h.kvm->know(x), h.look(); }); };
  hand.session = [this, in](int n, const std::string &serial) {
    use_->begin(serial), using_[n] = serial;
    in([n, serial](Hand &h) { h.session(n, serial); });
  };
  hand.use = [in](int n, bool back) { in([=](Hand &h) { h.use(n, back); }); };
  hand.stop = [in](int n, bool lost) { in([=](Hand &h) { h.stop(n, lost); }); };
  hand.leave = [in] { in([](Hand &h) { h.kvm->end(false), h.kvm->input().stop(), h.look(); }); };
  hand.clipboard = [in](int n) { in([n](Hand &h) { if (const auto x = h.all.find(n); x != h.all.end()) x->second->s->getClipboard(); }); };
  PhoneBridge::Options o;
  o.os = kOs, o.several = bool(p_.peers), o.settings = s, o.serial = env("TWINDESK_ADB_SERIAL");
  if (!env("TWINDESK_PREVIEW").empty()) o.app += ".preview"; // the preview on a computer goes with the phone's (androidapp.js)
  std::ifstream f(p_.data / "phone-adb-known.json", std::ios::binary);
  if (Json l; f && Json::parse(std::string{std::istreambuf_iterator<char>(f), {}}, l) && l.kind() == Json::Array) o.known = l;
  bridge_ = std::make_unique<PhoneBridge>(p_.loop, PhoneBridge::of(*adb_), *use_, o, b, hand);

  if (!kWin || h_.self.empty()) return;
  PhoneKey::Hooks k;
  k.phone = [this]() -> std::optional<PhoneKey::Phone> {
    const auto p = p_.peer();
    if (!p) return {};
    return PhoneKey::Phone{p->deviceId, p->name, p->address, p->ble, p->android()};
  };
  k.send = p_.tell, k.settings = p_.settings, k.self = h_.self;
  k.keep = [this](const Json &v) { p_.keep("phoneKeys", v); };
  k.push = [this] { if (bridge_) bridge_->fingerChanged(); };
  k.prompt = [this] { if (hand_) h_.input([w = std::weak_ptr<Hand>(hand_)] { if (const auto h = w.lock()) h->kvm->home(), h->look(); }); }; // it may want a PIN or a click
  finger_ = std::make_unique<PhoneKey>(p_.loop, UnlockClient::hello(p_.helper), std::move(k));
  p_.helper.onReady.push_back([this, still = std::weak_ptr<bool>(alive_)] { if (!still.expired() && finger_) finger_->look(); });
}

AppAndroid::~AppAndroid() {
  lane_.reset();
  for (const auto &[id, t] : trays_) if (const auto x = t.lock()) x->close();
  views_->quit();
  code_.reset(), natives_.closeAll();
  *alive_ = false, alive_.reset();
  finger_.reset();
  full_.reset(), keeps_.reset(); // what it recorded so far is kept
  const auto b = std::move(bridge_);
  views_.reset();
}

// ---- its sound by the sound lane ----

// docs/protocol.md "The sound lane": a program plays it. Where it isn't used the phone sends over the session, as before.
void AppAndroid::soundLane(const Json &m) {
  const auto p = p_.peer();
  const bool can = m && p && !p_.tdsound.empty() && !p->ble && !p->address.empty() && p->address.rfind("127.", 0) && p->address != "::1";
  const std::string now = can ? p->address + m.text() : "";
  if (now == laneNow_) return;
  laneNow_ = now, lane_.reset();
  if (!can) return;
  lane_ = std::make_unique<Child>(p_.loop, std::vector<std::string>{p_.tdsound}, [this](const Json &x) {
    if (x["t"].is("audio.ice") && x["lane"]["port"].i() > 0) p_.tell(Json{{"t", "phone.sound.lane"}, {"port", x["lane"]["port"]}});
  }, [this] { lane_.reset(); });
  lane_->say(Json{{"t", "open"}, {"id", ""}});
  lane_->say(Json{{"t", "audio.offer"}, {"id", ""}, {"dir", "m2w"}, {"session", 1}, {"at", p->address}, {"lane", Json{{"port", m["port"]}, {"key", m["key"]}, {"ms", m["ms"]}}}});
}

// ---- a call's sound over the connection ----

std::string AppAndroid::ready() const { return bridge_->ready() ? bridge_->serial() : ""; }
// ---- plugins' layers ----

bool AppAndroid::loading(int win) const {
  const auto w = windows_.find(win);
  return w != windows_.end() && !w->second->loaded;
}
void AppAndroid::layer(int win, const Json &m) {
  if (const auto w = windows_.find(win); w != windows_.end()) w->second->page->tell("phoneview:layer", m);
}
void AppAndroid::css(int win, const std::string &key, const Json &css) {
  if (const auto w = windows_.find(win); w != windows_.end()) w->second->page->css(key, css);
}
// Electron has a world for the preload and one for each layer. Here the preload is hidden in the page's own (shell/page/bridge.js): what runs
// for it runs there. A layer's world is given its end of the line between them, and nothing that reaches the network.
void AppAndroid::run(int win, int world, const std::string &code, std::function<void(bool, const Json &)> then) {
  const auto w = windows_.find(win);
  if (w == windows_.end()) return then(false, "the window is closed");
  Pages::Page &page = *w->second->page;
  constexpr int kPreload = 999;
  const auto done = [then = std::move(then)](const Json &v) { v ? then(true, Json()) : then(false, "it failed"); };
  if (world == kPreload) { // twindeskLayers(key, world, name)
    const size_t at = code.find(", ");
    const int of = at == std::string::npos ? 0 : atoi(code.c_str() + at + 2);
    page.layer(of, w->second->worlds[of] = "td-" + randomHex(16));
    return page.eval("(" + code + ", 1)", "", done);
  }
  const std::string name = Json(w->second->worlds[world]).text();
  page.eval("((() => { if (globalThis.twindeskLayer) return;"
            " for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport', 'RTCPeerConnection', 'Worker', 'SharedWorker']) Object.defineProperty(globalThis, k, { value: undefined });"
            " const at = " + name + "; globalThis.twindeskLayer = { send: (m) => { document.dispatchEvent(new MessageEvent(at + '>', { data: JSON.stringify(m) })); },"
            " on: (fn) => { document.addEventListener(at + '<', (e) => fn(JSON.parse(e.data))); } }; })(), " + code + "\n, 1)", "plugin-" + std::to_string(world), done);
}

Json AppAndroid::told() const {
  const Json b = bridge_->view();
  return Json{{"info", info_}, {"bridge", Json{{"state", b["state"]}, {"message", b["message"]}}}};
}
std::unique_ptr<Program> AppAndroid::screenshot(Program::Options o, Adb::Done done) {
  bridge_->nudge();
  return adb_->spawn({"-s", bridge_->serial(), "exec-out", "screencap", "-p"}, std::move(o), std::move(done));
}
void AppAndroid::shell(const std::string &line, int ms, Adb::Done done) {
  const std::string to = ready();
  to.empty() ? done(Adb::Result{}) : adb_->shell(to, line, std::move(done), ms);
}

std::unique_ptr<PhoneHub::Sound> AppAndroid::sound(std::function<void()> change, std::function<std::string()> serial) {
  CallSound::Hooks h;
  CallSound::phone(h, p_.loop, *adb_, [this](const std::string &s) { use_->begin(s); }, [this](const std::string &s) { use_->end(s); });
  h.adb = [this] { return !adb_->bin().empty(); };
  h.serial = std::move(serial);
  h.jar = [this] {
    return CallSound::jar(adb_->server(), {(p_.app / "vendor").u8string(), (p_.app / ".." / "mac" / "vendor").u8string()}, [](const std::string &f) { std::error_code e; return fs::exists(fs::u8path(f), e); });
  };
  h.log = [log = p_.log](const std::string &s) { log("[callsound] " + s); };
#ifdef __APPLE__
  h.microphone = [this](std::function<void(bool)> done) { microphoneAllowed(p_.window, std::move(done)); };
#endif
  h.window = [this](CallSound::Ear ear) -> std::unique_ptr<CallSound::Window> {
#ifndef _WIN32
    struct Native final : CallSound::Window { // the web view has neither the microphone nor an echo canceller
      std::unique_ptr<Child> program;
      void mute(bool on) override { program->say(Json{{"call", Json{{"mute", on}}}}); }
      void play(std::string_view pcm) override { program->say(Json{{"call", Json{{"pcm", js::base64(pcm)}}}}); }
    };
    auto n = std::make_unique<Native>();
    n->program = std::make_unique<Child>(p_.loop, std::vector<std::string>{p_.tdsound}, [ear](const Json &x) {
      const Json &m = x["call"];
      if (m["mic"].kind() == Json::String) ear.sound(js::unbase64(m["mic"].s()));
      else if (js::truthy(m["error"])) ear.failed(js::cut(m["error"].s(), 200));
      else if (m["on"].yes()) ear.ready();
    }, [ear] { ear.failed("its program went"); });
    n->program->say(Json{{"call", Json{{"mute", false}}}});
    return n;
#else
    struct Speaker final : CallSound::Window {
      std::unique_ptr<Pages::Page> page;
      void mute(bool on) override { page->tell("callsound", Json{{"mute", on}}); }
      void play(std::string_view pcm) override { page->tell("callsound", Json{{"pcm", bytes(std::string(pcm))}}); }
    };
    Pages::Want o; // hidden: it only carries sound
    o.page = p_.app / ".." / "shared" / "callsound.html", o.preload = p_.app / ".." / "shared" / "preload-callsound.js";
    o.at = {0, 0, 200, 100}, o.taskbar = false, o.autoplay = true;
    Pages::Heard x;
    x.said = [ear](const std::string &channel, const Json &v) {
      const Json &m = v.at(0);
      if (channel == "callsound:mic") {
        if (const std::string b = js::unbase64(m["$b"].s()); !b.empty() && b.size() <= 8192) ear.sound(b);
      } else if (channel == "callsound:state" && m.kind() == Json::Object) js::truthy(m["error"]) ? ear.failed(js::cut(js::str(m["error"]), 200)) : ear.ready();
    };
    x.happened = [ear](const std::string &what, const Json &) { if (what == "closed") ear.failed("its window went"); };
    auto w = std::make_unique<Speaker>();
    w->page = p_.pages.open(o, std::move(x));
    return w;
#endif
  };
  return std::make_unique<CallSound>(p_.loop, std::move(h), std::move(change));
}

std::shared_ptr<PhoneShow> AppAndroid::show(int id, const PhoneViews::Want &w, PhoneViews::ShowHooks h) {
  // What's below with `to` runs on the pictures' thread.
  const auto x = windows_.find(id);
  const auto to = [its = std::weak_ptr<Window::Stream>(x == windows_.end() ? nullptr : x->second->stream)](const char *what, Json m) {
    if (const auto s = its.lock()) (*s)(what, std::move(m));
  };
  const auto by = [to, its = std::weak_ptr<Window::Stream>(x == windows_.end() ? nullptr : x->second->stream)] { // its picture comes over TdStream
    if (const auto s = its.lock()) s->tds = true;
    to("phoneview:status", Json{{"tds", true}});
  };
  const auto picture = [to](Scrcpy::Frame &&f) { to("phoneview:video", Json{{"config", f.config}, {"key", f.key}, {"pts", double(f.pts)}, {"data", bytes(f.data)}}); };
  if (w.kind == "native") {
    ShowTo t;
    t.log = p_.log;
    t.video = [picture, &on = *shared_->shows](Scrcpy::Frame &&f) { on.post([picture, f = std::make_shared<Scrcpy::Frame>(std::move(f))] { picture(std::move(*f)); }); };
    OwnScreen::Hooks n;
    n.peer = [this]() -> std::optional<OwnScreen::Peer> {
      const auto p = p_.peer();
      return p ? std::make_optional(OwnScreen::Peer{p->os, p->ble}) : std::nullopt;
    };
    n.send = p_.tell;
    // On the cable the phone is at 127.0.0.1, which carries no UDP.
    if (const auto p = p_.peer(); p && !h_.tdscreen.empty() && !p->address.empty() && p->address.rfind("127.", 0) && p->address != "::1")
      n.take = [by, &on = *shared_->shows, &loop = p_.loop, program = h_.tdscreen, ip = p->address](int port, const std::string &key, std::function<void(std::string_view)> bytes, std::function<void()> gone) {
        on.post(by);
        return std::make_shared<PhoneTake>(loop, program, ip, port, key, std::move(bytes), std::move(gone));
      };
    return std::make_shared<NativeShow>(p_.loop, natives_, w, std::move(h), std::move(t), std::move(n));
  }
  if (w.kind == "usb" || w.kind == "relay") { // it comes on the main one, and is made what the page takes on theirs
    ShowTo t;
    t.log = p_.log;
    const auto its = x == windows_.end() ? nullptr : x->second->stream;
    if (its) {
      if (!x->second->turned) x->second->turned = std::make_shared<bool>(false);
      const bool iphone = w.kind == "usb" || !w.relay["os"].is("android");
      shared_->shows->post([its, picture, iphone, on = shared_->shows.get(), &loop = p_.loop, log = p_.log, w = std::weak_ptr<bool>(alive_)] {
        if (its->iphone) return; // started again: what's converted goes on
        its->iphone = std::make_unique<PhonePicture>(PhonePicture::real(on->loop(), [&loop, log, w](const std::string &s) { loop.post([log, w, s] { if (!w.expired()) log(s); }); }), picture, iphone);
      });
    }
    t.video = [its = std::weak_ptr<Window::Stream>(its), &on = *shared_->shows](Scrcpy::Frame &&f) {
      on.post([its, f = std::make_shared<Scrcpy::Frame>(std::move(f))] { if (const auto s = its.lock()) s->iphone->frame(std::move(*f)); });
    };
    if (w.kind == "usb") return std::make_shared<IosUsbScreen>(shared_->iphones(), IosUsbScreen::options(w), std::move(h), std::move(t));
    return h_.relay(w.relay, std::move(h), std::move(t));
  }
  const auto peer = p_.peer();
  const std::string host = peer && peer->address.rfind("127.", 0) && peer->address != "::1" ? peer->address : "";
  const auto make = [to, by, picture, &loop = p_.loop, log = p_.log, w = std::weak_ptr<bool>(alive_), host, program = h_.tdscreen, on = shared_->shows.get(), hears = w.options["audioSource"].is("mic") ? "" : p_.tdsound](std::function<bool()> opus) {
    ShowTo t;
    t.host = host;
    if (!program.empty()) t.take = [program, on, by](const std::string &ip, int port, const std::string &key, std::function<void(std::string_view)> bytes, std::function<void()> gone) {
      by();
      return std::make_shared<PhoneTake>(on->loop(), program, ip, port, key, std::move(bytes), std::move(gone));
    };
    if (!hears.empty()) t.sound = [hears, on, to](const std::string &ip, int port, int ms, const std::string &key) {
      return std::make_shared<PhoneHear>(on->loop(), hears, ip, port, ms, key, [to](bool heard) { to("phoneview:netaudio", Json{{"line", heard}, {"p", Json::List{}}}); }); // the page is silent then
    };
    t.log = [&loop, log, w](const std::string &s) { loop.post([log, w, s] { if (!w.expired()) log(s); }); };
    t.video = picture;
    t.audio = [to, opus = std::move(opus)](Scrcpy::Frame &&f) {
      if (f.config) return;
      opus() ? to("phoneview:netaudio", Json{{"codec", "opus"}, {"p", Json::List{js::base64(f.data)}}}) : to("phoneview:audio", bytes(f.data));
    };
    return t;
  };
  return std::make_shared<AwayShow>(*shared_->shows, w, std::move(h), make, relays(*adb_, p_.app));
}

std::shared_ptr<PhoneShow> AppAndroid::relayed(PhoneViews::ShowHooks h, ShowTo to) {
  PhoneViews::Want w;
  w.kind = "adb", w.serial = ready(), w.options = views_->options("screen", Json{{"audio", false}});
  const auto make = [&loop = p_.loop, to = std::make_shared<ShowTo>(std::move(to))](std::function<bool()>) {
    ShowTo t;
    t.log = [&loop, to](const std::string &s) { loop.post([to, s] { if (to->log) to->log(s); }); };
    t.video = [&loop, to](Scrcpy::Frame &&f) { loop.post([to, f = std::make_shared<Scrcpy::Frame>(std::move(f))] { to->video(std::move(*f)); }); };
    return t;
  };
  return std::make_shared<AwayShow>(*shared_->shows, w, std::move(h), make, relays(*adb_, p_.app));
}

bool AppAndroid::tdStream() const {
  return std::any_of(windows_.begin(), windows_.end(), [](const auto &x) { return x.second && x.second->stream->tds; });
}

void AppAndroid::changed() {
  if (!bridge_) return;
  views_->bridged(), p_.push();
}
std::set<std::string> AppAndroid::blocked() const {
  std::set<std::string> l;
  for (const char *s : {"left", "right", "top", "bottom"}) if (views_->blocksEdge(s)) l.insert(s);
  return l;
}

// ---- the phone ----

void AppAndroid::reset() {
  if (info_ || state0_ || !apps_.list().empty()) assets_++;
  info_ = state0_ = Json(), apps_ = profiles_ = users_ = Json::List{}, wallpaper_.clear();
}
void AppAndroid::welcome(const AppPeer &p) {
  session_++;
  const bool phone = p.os == "android" || p.os == "ios";
  if (!phone || of_ != p.deviceId) reset(); // another's wallpaper and apps aren't this one's
  of_ = phone ? p.deviceId : "";
  if (p.android()) p_.tell(Json{{"t", "phone.apps.list"}});
  bridge_->client(peer(p));
  if (finger_) finger_->client();
}
void AppAndroid::closed() {
  reset(), bridge_->info(Json()), bridge_->adbState(Json());
  if (finger_) finger_->closed();
  bridge_->closed(std::nullopt), views_->closed(), h_.focus();
}
void AppAndroid::transport() {
  if (const auto p = p_.peer()) bridge_->transport(peer(*p));
}
void AppAndroid::settings() { bridge_->settings(p_.settings()), views_->settings(p_.settings()); }

void AppAndroid::chose(const Json &p, bool shown) {
  settings();
  if (p.has("fingerUnlock") && finger_) finger_->changed(), bridge_->fingerChanged();
  if (p.has("input") && shown) bridge_->tellVia();
  if (p.has("input") || p.has("mirror") || p.has("soundVia") || p.has("adbHold")) bridge_->modesChanged();
  if (!shown) return;
  if (p.has("enterSends") || p.has("arrowSwipe") || p.has("autoRotate")) views_->applyOpts();
  if (kWin && p.has("controls")) views_->applyControls();
}

void AppAndroid::info(const Json &m) {
  Json colors = Json::List{}, caps = Json::List{}, screen;
  for (const Json &c : m["colors"].list()) if (color(c.s()) && colors.list().size() < 3) colors.push(c);
  for (const Json &c : m["caps"].list()) if (c.kind() == Json::String && caps.list().size() < 50) caps.push(js::cut(c.s(), 40));
  if (picture(m["wallpaper"].s()) && m["wallpaper"].s() != wallpaper_) wallpaper_ = m["wallpaper"].s(), assets_++;
  const Json &d = m["display"];
  const auto whole = [](const Json &n) { return n.kind() == Json::Number && n.num() == std::floor(n.num()) && n.num() >= 1 && n.num() <= 20000; };
  if (whole(d["w"]) && whole(d["h"])) screen = Json{{"w", d["w"]}, {"h", d["h"]}, {"rot", d["rot"].i()}, {"dpi", d["dpi"].i()}};
  const auto word = [&](const char *k, size_t n) { return Json(js::cut(m[k].s(), n)); };
  info_ = Json{{"model", word("model", 80)}, {"maker", word("maker", 40)}, {"release", word("release", 20)}, {"sdk", m["sdk"].i()},
               {"battery", m["battery"].kind() == Json::Number ? Json(int(std::clamp(std::round(m["battery"].num()), 0.0, 100.0))) : Json()}, {"charging", m["charging"].yes()}, {"colors", colors},
               {"wallpaper", !wallpaper_.empty()}, {"display", screen}, {"platform", word("platform", 10)}, {"dnd", m["dnd"].kind() == Json::Bool ? m["dnd"] : Json()},
               {"unbound", m["listener"].is("unbound")}, {"app", word("app", 40)}, {"caps", caps}};
}

bool AppAndroid::message(const Json &m) {
  const std::string &t = m["t"].s();
  const auto p = p_.peer();
  if (!p || (p->os != "android" && p->os != "ios")) return false;
  if (finger_ && finger_->message(m)) return true;
  if (t == "phone.info") {
    info(m), bridge_->info(info_);
  } else if (t == "adb.state") {
    state0_ = Json{{"devOptions", m["devOptions"].yes()}, {"wifi", m["wifi"].yes()}, {"canEnable", m["canEnable"].yes()}, {"address", js::cut(m["address"].s(), 64)},
                   {"full", !m["full"].is(false)}, {"port", m["port"].i()}, {"net", !m["net"].is(false)}};
    bridge_->adbState(state0_);
  } else if (t == "phone.apps") {
    if (m["profiles"].kind() == Json::Array) {
      profiles_ = phoneapps::cleanProfiles(m["profiles"]);
      const auto l = std::move(profiled_);
      profiled_.clear();
      for (const auto &fn : l) fn();
    }
    if (m["apps"].kind() == Json::Array) {
      std::vector<Json> l;
      for (const Json &a : m["apps"].list()) {
        if (l.size() == 2000) break;
        const std::string &id = a["id"].s(), &icon = a["icon"].s(), name = js::cut(a["name"].s(), 100);
        if (package(id)) l.push_back(Json{{"id", id}, {"name", name.empty() ? id : name}, {"icon", starts(icon, "data:image/png;base64,") && icon.size() < 60000 ? icon : ""}});
      }
      const auto low = [](std::string s) { for (char &c : s) c = char(tolower(uint8_t(c))); return s; };
      std::stable_sort(l.begin(), l.end(), [&](const Json &a, const Json &b) { return low(a["name"].s()) < low(b["name"].s()); });
      apps_ = Json::List{};
      for (Json &a : l) apps_.push(std::move(a));
      assets_++;
    }
  } else if (t == "phone.activeApp" || t == "phone.awake" || t == "phone.camera" || t == "phone.mirror") {
    views_->message(m);
    if (t == "phone.activeApp") bridge_->views();
  } else if (t == "phone.input" || t == "adb.pair" || t == "phone.sound" || t == "phone.sound.lane" || t == "phone.sound.state" || t == "phone.mic" || t == "phone.mic.state" || t == "phone.mirror.state") {
    bridge_->message(m, peer(*p));
    if (t == "phone.sound" || t == "phone.sound.lane" || t == "phone.mic") return true; // many a second: nothing for the page
  } else {
    if (t == "clip") bridge_->message(m, peer(*p)); // the clipboard's own, too
    return false;
  }
  return p_.push(), true;
}

void AppAndroid::notified(const Json &m) {
  if (const auto p = p_.peer(); p && p->android() && package(m["app"].s())) views_->openNotified(m["app"].s(), js::cut(m["appName"].s(), 100));
}

bool AppAndroid::asked(const HttpServer::AskedPtr &a) const {
  const std::string *key = a->request.header(OwnScreens::kHeader);
  return a->request.path == OwnScreens::kPath && key && natives_.find(*key);
}
// The phone's own capture: a POST that goes on as long as its picture does.
bool AppAndroid::request(const HttpServer::AskedPtr &a) { return pictures(natives_, a, alive_); }
bool AppAndroid::pictures(OwnScreens &all, const HttpServer::AskedPtr &a, const std::shared_ptr<bool> &alive) {
  if (a->request.path != OwnScreens::kPath) return false;
  const std::string *key = a->request.header(OwnScreens::kHeader);
  Mirrored *const s = a->request.method == "POST" && key ? all.find(*key) : nullptr;
  if (!s) return a->answer(403), true;
  a->idle(60000);
  const std::weak_ptr<HttpServer::Asked> weak = a;
  const int n = s->stream([weak] { if (const auto x = weak.lock()) x->destroy(); });
  // Looked for again each time: its window may have closed.
  a->onData = [&all, here = std::weak_ptr<bool>(alive), weak, n, k = *key](std::string_view b) {
    Mirrored *const s = here.expired() ? nullptr : all.find(k);
    if (s && s->feed(n, b)) return;
    if (const auto x = weak.lock()) x->destroy();
  };
  const auto end = [&all, here = std::weak_ptr<bool>(alive), n, k = *key] { if (Mirrored *const s = here.expired() ? nullptr : all.find(k)) s->end(n); };
  a->onEnd = [weak, end] {
    end();
    if (const auto x = weak.lock()) x->answer(200);
  };
  a->onClosed = [end](const std::string &) { end(); };
  return true;
}

// ---- the page ----

bool AppAndroid::call(const std::string &name, const Json &args) {
  const Json a = args.at(0)["$u"].is(1) ? Json() : args.at(0);
  const auto shut = [this](const char *kind) {
    const Json l = views_->list();
    for (const Json &v : l.list()) if (v["kind"].is(kind)) views_->close(v["id"].i());
  };
  if (name == "phoneRetry") bridge_->retry();
  else if (name == "phonePair") a.kind() == Json::Object ? bridge_->pair(js::str(a["code"]), js::str(a["where"])) : void();
  else if (name == "phoneScreen") a.is(false) ? shut("screen") : views_->openScreen();
  else if (name == "phoneCamera") {
    const Json &o = args.at(1);
    a.is(false) ? shut("camera") : views_->openCamera(o.kind() == Json::Object && !o["$u"].is(1) ? o : Json{std::initializer_list<std::pair<std::string, Json>>{}});
  } else if (name == "phoneAppMenu") { // right-click on one of its apps (Windows)
    if (const std::string k = a["id"].s(); !h_.menu.empty() && PhoneManage::key(k)) {
      const std::string n = js::cut(js::truthy(a["name"]) ? js::str(a["name"]) : k, 100);
      const auto item = [](int id, const char *label) { return Json{{"id", id}, {"type", "normal"}, {"label", label}, {"enabled", true}}; };
      p_.window.call("menu", Json{{"win", 0}, {"items", Json::List{item(1, "Open in a Window"), item(2, "Pin to Start")}}}, [this, k, n, w = std::weak_ptr<bool>(alive_)](const Json &i) {
        if (w.expired()) return;
        if (i.is(1)) views_->openApp(k, n);
        else if (i.is(2)) pin(k, n);
      });
    }
  } else if (name == "phoneOpenApp") a["id"].s().empty() ? void() : views_->openApp(js::cut(a["id"].s(), 200), js::cut(a["name"].s(), 100));
  else if (name == "phoneCloseView") views_->close(a.i());
  else if (name == "phoneScreenAct") a.is("rotate") || a.is("screenPower") ? views_->screenAct(a.s()) : void();
  else if (name == "phoneInstallFull") bridge_->install();
  else if (name == "phoneInstallApps") {
    if (apks_.on) return true;
    p_.window.call("dialog", Json{{"kind", "open"}, {"win", 0}, {"title", "Install Apps on the Phone"}, {"at", ""}, {"button", "Install"}, {"props", Json::List{"openFile", "multiSelections"}},
                     {"filters", Json::List{Json{{"name", "Android apps"}, {"extensions", Json::List{"apk"}}}}}}, [this, w = std::weak_ptr<bool>(alive_)](const Json &l) { if (!w.expired()) install(l); });
  } else if (name == "adbQr") qrCode(a.yes());
  else return false;
  return true;
}
// ---- the Phone apps page; its apps on their own in Windows' taskbar and Start ----

Json AppAndroid::app(const std::string &key) const {
  return phoneapps::find(apps_, users_, profiles_, key, [this](const std::string &t) { return h_.text ? h_.text(t) : t; });
}
Json AppAndroid::start(const std::string &key) const { // "TwinDesk.exe --phone-app=<package>"
  std::string args;
  for (size_t k = 1; k <= h_.launcher.size(); k++) {
    const std::string x = k < h_.launcher.size() ? h_.launcher[k] : "--phone-app=" + key;
    args += (k > 1 ? " " : "") + (x.find_first_of(" \t\r\n") != x.npos ? "\"" + x + "\"" : x);
  }
  return Json{{"target", h_.launcher.at(0)}, {"args", args}};
}
// The app's icon as an .ico: Start's shortcuts and the taskbar's buttons take only files. then: "" without one. first: on the disk's thread.
void AppAndroid::icon(const std::string &key, std::function<void(const std::string &)> then, std::function<void()> first) {
  const Json a = app(key);
  std::string data = a["icon"].s(), name = "phone." + key + ".ico";
  for (char &c : name) if (c == '@') c = '_';
  h_.disk().run([data = data.size() > 22 ? data.substr(22) : "", dir = (p_.data / "app-icons").u8string(), name, first = std::move(first), then = std::move(then), w = std::weak_ptr<bool>(alive_)]() -> std::function<void()> {
    if (first) first();
    std::string file;
    const std::string png = js::unbase64(data);
    const auto size = clip::pngSize(png);
    const auto at = size && size->w * size->h <= 1024 * 1024 ? png::open(png) : nullptr;
    const auto little = at ? png::sized(*at, 64, 64) : nullptr;
    if (const std::string b = little ? png::write(*little) : ""; !b.empty() && places::folder(dir).empty())
      if (const std::string path = places::join(dir, name); places::write(path, png::ico(b)).empty()) file = path;
    return [then, file, w] { if (!w.expired()) then(file); };
  });
}
void AppAndroid::details(Window &w, const std::string &key, const std::string &name) {
  if (const Json a = app(key); a["icon"].s().size() > 22) w.page->set("icon", a["icon"].s().substr(22));
  icon(key, [this, id = w.id, key, name](const std::string &file) {
    const auto at = windows_.find(id);
    if (at == windows_.end()) return;
    const Json s = start(key);
    at->second->page->set("details", Json{{"id", "org.macshare.phoneapp." + MacApps::key(key)}, {"start", "\"" + s["target"].s() + "\" " + s["args"].s()}, {"name", name}, {"ico", file}});
  });
}
// A shortcut in Start › TwinDesk Apps (pin it from there).
void AppAndroid::pin(const std::string &key, const std::string &name) {
  const Json a = app(key);
  const std::string called = js::truthy(a) ? a["name"].s() : name.empty() ? key : name;
  std::string safe = called;
  for (char &c : safe) if (uint8_t(c) < 32 || std::string("<>:\"/\\|?*").find(c) != std::string::npos) c = '_';
  safe = js::cut(safe.erase(safe.find_last_not_of(". ") + 1), 100);
  const std::string path = places::join(h_.menu, (safe.empty() ? "Phone app" : safe) + ".lnk");
  const auto p = p_.peer();
  const auto there = std::make_shared<std::pair<std::string, bool>>();
  icon(key, [this, key, called, there, path, peer = p && !p->name.empty() ? p->name : "the phone"](const std::string &file) {
    const auto bad = [this, called](const std::string &why) { popup("driven", "Couldn’t add " + called + " to Start: " + why); };
    if (!there->first.empty()) return bad(there->first);
    Json o = start(key);
    o.set("description", called + " on " + peer + " (TwinDesk)"), o.set("appUserModelId", "org.macshare.phoneapp." + MacApps::key(key));
    if (!file.empty()) o.set("icon", file), o.set("iconIndex", 0);
    p_.window.call("link", Json{{"path", path}, {"op", there->second ? "replace" : "create"}, {"o", o}}, [this, called, bad, w = std::weak_ptr<bool>(alive_)](const Json &ok) {
      if (w.expired()) return;
      ok ? popup("home", called + " is in Start › TwinDesk Apps") : bad("Windows refused the shortcut");
    });
  }, [there, path, menu = h_.menu] { there->first = places::folder(menu), there->second = places::taken(path); });
}

bool AppAndroid::waits(const std::string &name, const Json &a, const std::function<void(const Json &)> &answer) {
  if (name == "phoneApps") {
    if (!manage_) {
      PhoneManage::Hooks h;
      h.phone = [this]() -> std::optional<PhoneManage::Phone> {
        const auto p = p_.peer();
        if (!p || p->deviceId.empty()) return std::nullopt;
        const Json &caps = info_["caps"];
        const bool can = !p->ble && std::any_of(caps.list().begin(), caps.list().end(), [](const Json &x) { return x.is("profiles"); });
        return PhoneManage::Phone{ready(), p->deviceId, session_, can};
      };
      h.run = [this](adb::Args l, int ms, Adb::Done done) { adb_->run(std::move(l), std::move(done), ms); };
      h.find = [this](const std::string &key) { return phoneapps::find(apps_, users_, profiles_, key, [](const std::string &t) { return t; }); };
      h.users = [this](const Json &u) { users_ = u; };
      h.profiles = [this](std::function<void()> fn) {
        const auto once = std::make_shared<std::function<void()>>(std::move(fn));
        const auto go = [once] { if (const auto f = std::exchange(*once, nullptr)) f(); };
        profiled_.push_back(go);
        p_.loop.after(4000, [go, w = std::weak_ptr<bool>(alive_)] { if (!w.expired()) go(); });
        p_.tell(Json{{"t", "phone.apps.list"}, {"profiles", true}});
      };
      if (h_.dock) h.pin = h_.dock;
      else if (!h_.menu.empty()) h.pin = [this](const std::string &key, const std::string &n) { pin(key, n); };
      h.manages = [this] { return p_.settings()["phone"]["manageApps"]; };
      h.save = h_.manages;
      h.now = [this] { return double(p_.loop.now()); };
      manage_ = std::make_unique<PhoneManage>(std::move(h));
    }
    return manage_->act(a, answer), true;
  }
  if (name != "phoneListCameras") return false;
  if (!bridge_->ready()) return answer(Json::List{}), true;
  Scrcpy::listCameras(p_.loop, *adb_, bridge_->serial(), [answer](std::vector<Scrcpy::Camera> l) {
    Json o = Json::List{};
    for (const auto &c : l) {
      Json sizes = Json::List{};
      for (const auto &s : c.sizes) sizes.push(s);
      o.push(Json{{"id", c.id}, {"facing", c.facing}, {"sizes", sizes}});
    }
    answer(o);
  });
  return true;
}
Json AppAndroid::view(Json o) const {
  o.set("info", info_), o.set("adb", state0_), o.set("apps", int(apps_.list().size())), o.set("assets", assets_), o.set("bridge", bridge_->view());
  return o;
}
Json AppAndroid::brief(Json o) const {
  const Json b = bridge_->view();
  for (const char *k : {"state", "via", "message", "canPair"}) o.set(k, b[k]);
  o.set("battery", info_["battery"]), o.set("charging", info_["charging"].yes()), o.set("colors", info_["colors"].list().empty() ? Json() : info_["colors"]);
  return o;
}

void AppAndroid::qrCode(bool on) {
  code_.reset(), qrState_ = Json();
  if (on && adb_->available()) {
    AdbQr::Hooks h;
    h.mdns = [this](std::function<void(std::vector<adb::Service>)> done) { adb_->mdns(std::move(done)); };
    h.pair = [this](const std::string &at, int port, const std::string &code, Adb::Answer done) { adb_->pair(at, port, code, std::move(done)); };
    h.paired = [this](const adb::Service &) { bridge_->paired(); };
    h.end = [this](const std::string &why) {
      if (why != "stopped") qrState_ = Json{{"done", why}}, p_.push();
    };
    code_ = std::make_unique<AdbQr>(p_.loop, h);
    qrState_ = Json{{"text", code_->text()}};
  }
  p_.push();
}

// ---- apps put on it ----

// Install Apps (shared/apkinstall.js): .apk files from here, one after another.
void AppAndroid::install(const Json &paths) {
  if (apks_.on) return;
  if (!bridge_->ready()) return popup("home", Json{{"key", "Set up wireless debugging first."}});
  apks_ = {};
  for (const Json &p : paths.list()) {
    const std::string &s = p.s();
    std::string end = s.size() > 4 ? s.substr(s.size() - 4) : "";
    for (char &c : end) c = char(tolower(uint8_t(c)));
    if (end == ".apk" && places::absolute(s) && there(s) && apks_.left.size() < 20) apks_.left.push_back(s);
  }
  if (apks_.left.empty()) return;
  apks_.on = true, apks_.total = apks_.left.size(), apks_.first = fs::u8path(apks_.left[0]).stem().u8string();
  installNext();
}
void AppAndroid::installNext() {
  const auto state = [this](const char *s, const std::string &name) { bridge_->appInstall(Json{{"state", s}, {"name", name}, {"done", int(apks_.done)}, {"total", int(apks_.total)}}); };
  if (apks_.left.empty()) {
    apks_.on = false;
    const size_t bad = apks_.failed.size();
    state(bad ? "failed" : "done", "");
    if (bad < apks_.total) p_.loop.after(1000, [this, w = std::weak_ptr<bool>(alive_)] { if (!w.expired()) p_.tell(Json{{"t", "phone.apps.list"}}); });
    if (!bad) return popup("driven", apks_.total == 1 ? Json{{"key", "Installed {app} on the phone"}, {"vars", Json{{"app", apks_.first}}}} : Json{{"key", "Installed {count} apps on the phone"}, {"vars", Json{{"count", int(apks_.total)}}}});
    return popup("home", bad == 1 ? Json{{"key", "Couldn’t install {app} ({error})"}, {"vars", Json{{"app", apks_.failed[0]}, {"error", apks_.why}}}}
                                  : Json{{"key", "Couldn’t install {count} of {total} apps"}, {"vars", Json{{"count", int(bad)}, {"total", int(apks_.total)}}}});
  }
  const std::string file = apks_.left.front(), name = fs::u8path(file).stem().u8string();
  apks_.left.erase(apks_.left.begin());
  state("installing", name);
  adb_->run({"-s", bridge_->serial(), "install", "-r", file}, [this, name, w = std::weak_ptr<bool>(alive_)](const Adb::Result &r) {
    if (w.expired()) return;
    const std::string text = r.out + r.err;
    apks_.done++;
    if (text.find("Success") == std::string::npos) {
      static const std::pair<const char *, const char *> kWhy[] = {
        {"INSTALL_FAILED_USER_RESTRICTED", "The phone refused: allow “Install via USB” in Developer options (Xiaomi), then try again."},
        {"INSTALL_FAILED_UPDATE_INCOMPATIBLE", "A different build of this app is installed. Uninstall it on the phone first."},
        {"INCONSISTENT_CERTIFICATES", "A different build of this app is installed. Uninstall it on the phone first."},
        {"INSTALL_FAILED_VERSION_DOWNGRADE", "A newer version is already installed."}, {"INSTALL_FAILED_OLDER_SDK", "This app needs a newer Android."},
        {"INSTALL_FAILED_NO_MATCHING_ABIS", "This app isn’t made for this phone’s processor."}, {"INSTALL_FAILED_INSUFFICIENT_STORAGE", "The phone is out of space."},
        {"INSTALL_PARSE_FAILED", "This file isn’t a whole Android app."}, {"INSTALL_FAILED_INVALID_APK", "This file isn’t a whole Android app."},
        {"INSTALL_FAILED_ABORTED", "Cancelled on the phone."}, {"nstall canceled by user", "Cancelled on the phone."}};
      std::string why;
      for (const auto &[k, x] : kWhy) if (why.empty() && text.find(k) != std::string::npos) why = x;
      if (const size_t i = text.find("Failure ["); why.empty() && i != std::string::npos) why = text.substr(i + 9, text.find(']', i) - i - 9);
      if (why.empty()) {
        std::string l = text.substr(0, text.find_last_not_of(" \r\n\t") + 1);
        why = l.empty() ? "no answer" : l.substr(l.rfind('\n') + 1);
      }
      apks_.failed.push_back(name), apks_.why = why;
    }
    installNext();
  }, 300000);
}

// ---- a window's picture kept (mirrorsave.h) ----

MirrorSave &AppAndroid::keeps() {
  if (!keeps_) {
    MirrorSave::Hooks h;
    const auto folder = [this](const char *name) {
      const std::string s = p_.window.ask("folder", Json{{"name", name}}).s();
      return s.empty() ? env(kWin ? "USERPROFILE" : "HOME") : s;
    };
    h.popup = [this](const std::string &text, const Json &vars) { popup("away", vars ? Json{{"key", text}, {"vars", vars}} : Json{{"key", text}}); };
    h.copy = [this](std::shared_ptr<const std::string> png) { h_.picture(*png); };
    h.reveal = [this](const std::string &file) { p_.window.send("reveal", Json{{"path", file}}); };
    h.pictures = folder("pictures"), h.videos = folder("videos");
    keeps_ = std::make_unique<MirrorSave>(&p_.loop, std::move(h));
  }
  return *keeps_;
}
// The strip of files to drag out of the window, made when it's first opened.
void AppAndroid::tray(int id, const Json &m) {
  if (!trays_.count(id)) {
    const auto x = windows_.find(id);
    if (!m["a"].is("open") || !h_.tray || x == windows_.end()) return;
    AppPhone::Tray::Window w;
    w.device = [this] { const auto p = p_.peer(); return p ? p->deviceId : std::string(); };
    w.id = [n = x->second->page->id] { return n; };
    w.show = [w = x->second](const Json &o) { w->send("tray", o); };
    w.adb = [this] { return bridge_ && bridge_->ready() && !bridge_->serial().empty(); };
    w.pull = [this](const std::string &from, const std::string &to, std::function<void(bool)> done) {
      adb_->run({"-s", bridge_->serial(), "pull", from, to}, [done = std::move(done)](const Adb::Result &r) { done(r.code == 0); }, 10 * 60000);
    };
    trays_[id] = h_.tray(std::move(w));
  }
  if (const auto t = trays_[id].lock()) t->handle(m);
}
bool AppAndroid::rail(int id, const Json &m) {
  if (m["t"].is("tray")) return tray(id, m), true;
  if (m["t"].is("shot") && m["save"].yes()) return keeps().shot64(m["png"]["$b"].s()), true;
  if (!m["t"].is("rec")) return false;
  const std::string which = js::str(m["id"]);
  if (m["begin"].yes()) return keeps().begin(id, which, m["ext"].is("webm")), true;
  if (const std::string &b = m["part"]["$b"].s(); !b.empty()) keeps().part64(id, which, b);
  if (m["end"].yes()) keeps().end(id, which);
  return true;
}

} // namespace td
