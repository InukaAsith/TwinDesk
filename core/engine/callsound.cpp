// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// callaudio.h's CallSound and CallBridge.
#include "callaudio.h"
#include "crypto.h"
#include "http.h"
#include "jstext.h"

namespace td {

namespace {
const char *const kJar = "twindesk-callsound.jar";
const std::string kRemote = std::string("/data/local/tmp/") + kJar;

// What the helper answers (its codes), as said here.
std::string why(const std::string &code) {
  static const std::map<std::string, std::string> all{
    {"old", "Needs Android 13 or later"},
    {"phone", "This phone keeps the sound of its calls to itself"},
    {"nocall", "The phone has no call now"},
    {"nochat", "The app isn’t in a call now"},
    {"sound", "The phone stopped giving the call’s sound"},
    {"mic", "The phone stopped taking this computer’s microphone"},
    {"adb", "Needs wireless debugging or a USB cable (Connection)"},
    {"micOff", "Allow TwinDesk to use the microphone"},
    {"noMic", "This computer’s microphone couldn’t be used"},
  };
  const auto at = all.find(code);
  return at == all.end() ? "The call’s sound couldn’t be brought here" : at->second;
}

bool package(const std::string &s) { // only one goes to the phone's shell
  bool dot = false, start = true;
  for (size_t k = 0; k < s.size(); k++) {
    const char c = s[k];
    const bool alpha = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
    if (c == '.') {
      if (start) return false;
      dot = start = true;
      continue;
    }
    if (!alpha && (k == 0 || !((c >= '0' && c <= '9') || c == '_'))) return false;
    start = false;
  }
  return dot && !start;
}

struct Said { // a line of the helper's: "KIND code the rest"
  std::string kind, code, rest;
  explicit Said(const std::string &l) {
    const size_t a = l.find(' '), b = a == l.npos ? a : l.find(' ', a + 1);
    kind = l.substr(0, a);
    if (a != l.npos) code = l.substr(a + 1, b == l.npos ? l.npos : b - a - 1);
    if (b != l.npos) rest = l.substr(b + 1);
  }
};
std::vector<std::string> lines(std::string &rest, const std::string &piece) {
  std::vector<std::string> o;
  rest += piece;
  for (size_t e; (e = rest.find('\n')) != std::string::npos; rest.erase(0, e + 1)) if (const std::string l = js::trim(rest.substr(0, e)); !l.empty()) o.push_back(l);
  if (rest.size() > 2000) rest.erase(0, rest.size() - 2000);
  return o;
}
} // namespace

std::string CallSound::jar(const std::string &server, const std::vector<std::string> &folders, const std::function<bool(const std::string &)> &exists) {
  std::vector<std::string> all;
  if (!server.empty()) all.push_back(server.substr(0, server.find_last_of("/\\") + 1) + kJar);
  for (const auto &f : folders) all.push_back(f + "/" + kJar);
  for (const auto &p : all) if (exists(p)) return p;
  return "";
}

void CallSound::phone(Hooks &h, Loop &loop, Adb &adb, std::function<void(const std::string &)> begin, std::function<void(const std::string &)> end) {
  struct Shell final : Job {
    std::unique_ptr<Program> p;
    void letGo() override { p->letGo(); }
    std::function<void()> off;
    ~Shell() override { if (off) off(); }
  };
  struct Tcp final : Line {
    std::shared_ptr<Wire> w;
    ~Tcp() override { w->onOpen = nullptr, w->onData = nullptr, w->onClose = nullptr, w->destroy(); }
    void write(const std::string &b) override { w->write(b); }
    size_t waiting() const override { return w->waiting(); }
  };
  h.push = [&adb](const std::string &serial, const std::string &local, const std::string &remote, Adb::Done done) { adb.push(serial, local, remote, std::move(done)); };
  h.forward = [&adb](const std::string &serial, const std::string &name, auto done) { adb.forward(serial, name, std::move(done)); };
  h.unforward = [&adb](const std::string &serial, int port) { adb.unforward(serial, port); };
  h.shell = [&adb, begin, end](const std::string &serial, const std::string &command, const std::string &input, auto out, auto err, std::function<void()> gone) {
    auto j = std::make_unique<Shell>();
    Program::Options o;
    o.input = input, o.hold = true, o.out = std::move(out), o.err = std::move(err);
    begin(serial);
    j->off = [end, serial] { end(serial); };
    j->p = adb.spawn({"-s", serial, "shell", command}, std::move(o), [gone = std::move(gone)](const Program::Result &) { gone(); });
    return std::unique_ptr<Job>(std::move(j));
  };
  h.dial = [&loop](int port, std::function<void()> up, std::function<void(std::string_view)> data) {
    auto t = std::make_unique<Tcp>();
    t->w = Wire::dial(loop, nullptr, "127.0.0.1", port, false);
    t->w->onOpen = std::move(up), t->w->onData = std::move(data);
    if (t->w->error.empty()) t->w->start(); // one that breaks: the helper says so
    return std::unique_ptr<Line>(std::move(t));
  };
  h.random = [](size_t n) { return unhex(randomHex(int(n))); };
}

struct CallSound::Run {
  std::string app, serial, out, err;
  std::unique_ptr<Window> win;
  std::unique_ptr<Job> job;
  std::unique_ptr<Line> line;
  std::string name, key;
  int port = 0, timer = 0;
  bool window = false, on = false, listens = false; // window: it's open and has the microphone
};

CallSound::~CallSound() {
  if (run_) clock_.cancel(run_->timer);
  for (const auto &[n, l] : left_) clock_.cancel(l.timer);
}

void CallSound::set(const char *state, const std::string &app, std::string error) {
  state_ = state, app_ = app, error_ = std::move(error);
  change_();
}

// The call's sound here (app: an app's package, "" the phone line's).
void CallSound::start(const std::string &app) {
  if (!app.empty() && !package(app)) return;
  if (run_ && app_ == app && (state_ == "starting" || state_ == "on")) return;
  drop();
  const auto run = run_ = std::make_shared<Run>();
  const Mine m = run;
  run->app = app;
  set("starting", app);
  if (run != run_) return;
  run->serial = can();
  if (run->serial.empty()) return fail(m, "adb", "no wireless debugging");
  const auto go = safe([this, m](bool may) {
    const auto r = m.lock();
    if (!r || r != run_) return;
    if (!may) return fail(m, "micOff", "");
    push(r->serial, safe([this, m](const char *code, const std::string &text) {
      const auto r = m.lock();
      if (!r || r != run_) return;
      if (*code) return fail(m, code, text);
      // The microphone first: a computer without one leaves the call where it is.
      Ear ear;
      ear.sound = [m](std::string_view pcm) { // half a second behind: dropped, not queued
        if (const auto x = m.lock(); x && x->line && x->on && x->line->waiting() < 16000) x->line->write(std::string(pcm));
      };
      ear.failed = safe([this, m](const std::string &e) { fail(m, "noMic", e); });
      ear.ready = safe([this, m] { ready(m); });
      r->win = h_.window(std::move(ear));
      if (muted_) r->win->mute(true);
    }));
  });
  h_.microphone ? h_.microphone(go) : go(true);
}

void CallSound::push(const std::string &serial, Next next) {
  const std::string local = h_.jar();
  if (local.empty()) return next("failed", std::string(kJar) + " is missing");
  if (pushed_ == serial) return next("", "");
  h_.push(serial, local, kRemote, safe([this, serial, next = std::move(next)](const Adb::Result &r) {
    if (r.code != 0) return next("adb", js::trim(r.err.empty() ? r.out : r.err));
    pushed_ = serial;
    next("", "");
  }));
}

void CallSound::ready(const Mine &m) {
  const auto r = m.lock();
  if (!r || r != run_ || std::exchange(r->window, true)) return;
  r->name = "twindesk_call_" + toHex(h_.random(6)), r->key = h_.random(32);
  r->timer = clock_.after(20000, [this, m] {
    if (const auto x = m.lock()) x->timer = 0;
    fail(m, "failed", "the phone didn’t answer");
  });
  // Its stdin is then held open: closed, the helper ends.
  r->job = h_.shell(r->serial, "CLASSPATH=" + kRemote + " app_process / com.twindesk.callsound.CallSound " + (r->app.empty() ? "call " + r->name : "app " + r->name + " " + r->app), toHex(r->key) + "\n",
    safe([this, m](const std::string &piece) {
      if (const auto x = m.lock()) for (const auto &l : lines(x->out, piece)) line(m, l);
    }),
    [m](const std::string &piece) {
      if (const auto x = m.lock()) if ((x->err += piece).size() > 400) x->err.erase(0, x->err.size() - 400);
    },
    safe([this, m] {
      const auto x = m.lock();
      const std::string e = x ? js::trim(js::utf8(x->err)) : "";
      fail(m, "failed", e.empty() ? "the helper stopped" : e);
    }));
}

void CallSound::line(const Mine &m, const std::string &l) {
  const auto r = m.lock();
  if (!r || r != run_) return;
  const Said s(l);
  if (s.kind == "LISTEN" && !std::exchange(r->listens, true)) {
    h_.forward(r->serial, r->name, safe([this, m, serial = r->serial](const std::string &error, int port) {
      const auto x = m.lock();
      if (!x || x != run_) return void(error.empty() ? h_.unforward(serial, port) : void());
      if (!error.empty()) return fail(m, "adb", error);
      x->port = port;
      x->line = h_.dial(port, [m] {
        if (const auto y = m.lock(); y && y->line) y->line->write(y->key);
      }, [m](std::string_view d) {
        if (const auto y = m.lock(); y && y->win) y->win->play(d);
      });
    }));
  } else if (s.kind == "OK") {
    h_.log((r->app.empty() ? "phone line" : r->app) + " here (" + (l.size() > 3 ? l.substr(3) : "") + ")");
    clock_.cancel(r->timer), r->timer = 0;
    if (!std::exchange(r->on, true)) set("on", r->app);
  } else if (s.kind == "ERR" || s.kind == "END") fail(m, s.code, s.rest);
  else if (s.kind == "NOTE") h_.log(l);
}

void CallSound::fail(const Mine &m, const std::string &code, const std::string &text) {
  const auto r = m.lock();
  if (!r || r != run_) return;
  h_.log((r->app.empty() ? "phone line" : r->app) + ": " + code + " " + (text.empty() ? code : text));
  const std::string app = r->app;
  drop();
  if (code == "closed" || code == "left") set("off", "");
  else set("failed", app, why(code));
}

// The sound goes back to the phone (its helper ends with the connection).
void CallSound::stop() {
  if (!run_ && state_ == "off") return;
  drop();
  muted_ = false;
  set("off", "");
}

void CallSound::mute(bool on) {
  muted_ = on;
  if (run_ && run_->win) run_->win->mute(on);
}

void CallSound::drop() {
  const auto r = std::exchange(run_, nullptr);
  if (!r) return;
  clock_.cancel(r->timer);
  r->win.reset(), r->line.reset();
  if (r->job) {
    // It gives the phone its volume back first; one that hangs is ended.
    r->job->letGo();
    const int n = ++next_;
    Left &l = left_[n];
    l.job = std::move(r->job);
    l.timer = clock_.after(4000, [this, n] { left_.erase(n); });
  }
  if (r->port) h_.unforward(r->serial, r->port);
}

// The apps in a call or voice chat on the phone now: [{pkg, name}]. Asked once, by a click.
void CallSound::chats(std::function<void(const Json &, const std::string &)> done) {
  const std::string serial = can();
  if (serial.empty()) return done(Json(), why("adb"));
  push(serial, safe([this, serial, done = std::move(done)](const char *code, const std::string &text) {
    if (*code) return done(Json(), text.empty() ? code : text);
    struct Asked {
      std::string rest;
      Json items = Json::List{};
      std::function<void(const Json &, const std::string &)> done;
    };
    const auto a = std::make_shared<Asked>();
    a->done = done;
    const int n = ++next_;
    const auto over = [this, a, n](const std::string &error) { // whoever comes first
      clock_.cancel(left_[n].timer), left_[n].timer = 0;
      if (const auto d = std::exchange(a->done, nullptr)) d(error.empty() ? a->items : Json(), error);
    };
    left_[n].timer = clock_.after(10000, [this, over, n] {
      left_[n].job.reset();
      over(why("failed"));
      left_.erase(n);
    });
    left_[n].job = h_.shell(serial, "CLASSPATH=" + kRemote + " app_process / com.twindesk.callsound.CallSound chats", "",
      safe([a, over](const std::string &piece) {
        for (const auto &l : lines(a->rest, piece)) {
          const Said s(l);
          if (s.kind == "CHAT" && package(s.code) && a->items.list().size() < 16) {
            const std::string name = js::cut(s.rest, 60);
            a->items.push(Json{{"pkg", s.code}, {"name", name.empty() ? s.code : name}});
          } else if (s.kind == "DONE") over("");
          else if (s.kind == "ERR") over(why(s.code));
        }
      }), [](const std::string &) {},
      safe([this, over, n] {
        over(why("failed"));
        left_.erase(n);
      }));
  }));
}

// ---- an iPhone's, through the devices picked ----

void CallBridge::start(const Json &want) {
  want_ = want;
  set("starting");
  if (win_) return void(ready_ ? go() : void());
  ready_ = false;
  win_ = make_([this](const Json &m) { said(m); }, [this] { win_.reset(); });
}
void CallBridge::go() {
  Json m{{"do", "start"}};
  for (const auto &[k, v] : want_.map()) m.set(k, v);
  if (win_) win_->tell(m);
}
void CallBridge::said(const Json &m) {
  if (m["state"].is("ready")) {
    ready_ = true;
    if (js::truthy(want_)) go();
  } else if (js::truthy(want_) && (m["state"].is("on") || m["state"].is("failed"))) set(m["state"].s(), js::cut(js::orNone(m["why"]), 120), m);
}
void CallBridge::set(const std::string &state, const std::string &why, const Json &m) {
  state_ = state, why_ = why;
  if (state == "on") log_("sound here: " + js::str(m["mic"]) + " and " + js::str(m["out"]));
  if (state == "failed") log_("sound here failed: " + why);
  change_();
}
void CallBridge::mute(bool on) {
  if (js::truthy(want_)) want_.set("muted", on);
  if (win_) win_->tell(Json{{"do", "mute"}, {"on", on}});
}
void CallBridge::stop() {
  want_ = Json();
  state_ = "off", why_.clear();
  win_.reset();
}

} // namespace td
