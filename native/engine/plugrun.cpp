// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugrun.h"
#include "js.h"
#include "loop.h"
#include "places.h"
#include "plugctx.h"
#include "plugjs.h"
#include "plugmodel.h"
#include "plugnode.h"
#include "plugsys.h"
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <csignal>
#include <cstdlib>
#include <cstring>
#include <map>
#include <mutex>
#include <thread>
#ifdef _WIN32
#include "net.h"
#include "windows/text.h"
#include <io.h>
#include <psapi.h>
#else
#include <fcntl.h>
#include <poll.h>
#include <sys/stat.h>
#include <unistd.h>
#ifdef __APPLE__
#include <sys/resource.h>
#endif
#endif

namespace td::plug {

namespace {

constexpr size_t kMemory = 512 * 1024 * 1024, kStack = 512 * 1024 /* the main thread has 1 MB on Windows */, kSmallStack = 256 * 1024 /* others 512 KB on a Mac */;
constexpr const char *kStop = "{\"t\":\"stop\"}"; // the host has nothing more to ask
constexpr int kEndMs = 3000; // the script itself takes two at most

enum class Kind { Plugin, File, Worker };
bool logs = false; // a plugin's program: what it would print goes to the host's log, for stdout is how they speak

void put(int fd, std::string_view b) { // whoever reads always does: this may wait
  static std::mutex one; // a worker's lines come whole too
  std::lock_guard<std::mutex> l(one);
#ifdef _WIN32
  const HANDLE h = GetStdHandle(fd == 2 ? STD_ERROR_HANDLE : STD_OUTPUT_HANDLE);
  if (DWORD mode; GetConsoleMode(h, &mode)) {
    const std::wstring w = wide(js::utf8(b));
    for (size_t at = 0; at < w.size();) {
      DWORD n = 0;
      if (!WriteConsoleW(h, w.data() + at, DWORD(std::min<size_t>(w.size() - at, 8000)), &n, nullptr) || !n) return;
      at += n;
    }
    return;
  }
  for (size_t at = 0; at < b.size();) {
    DWORD n = 0;
    if (!WriteFile(h, b.data() + at, DWORD(std::min<size_t>(b.size() - at, 1 << 20)), &n, nullptr)) return;
    at += n;
  }
#else
  for (size_t at = 0; at < b.size();) {
    const ssize_t n = ::write(fd, b.data() + at, b.size() - at);
    if (n > 0) at += size_t(n);
    else if (errno == EAGAIN) {
      pollfd p{fd, POLLOUT, 0};
      poll(&p, 1, -1);
    } else if (errno != EINTR) return;
  }
#endif
}
void say(const std::string &line) { put(1, line + '\n'); }
// The host's answer to what the script asks and waits for (one at a time): it comes on the thread that reads.
constexpr const char *kNow = "{\"t\":\"now\"";
struct Now {
  std::mutex lock;
  std::condition_variable came;
  std::string line;
  bool over = false; // the host is gone
};
Now answered;
std::string askNow(const std::string &line) {
  {
    std::lock_guard<std::mutex> l(answered.lock);
    answered.line.clear();
  }
  say(line);
  std::unique_lock<std::mutex> l(answered.lock);
  answered.came.wait(l, [] { return answered.over || !answered.line.empty(); });
  return answered.line.empty() ? "{\"e\":\"TwinDesk is gone\"}" : std::move(answered.line);
}
void answer(std::string line, bool over = false) {
  std::lock_guard<std::mutex> l(answered.lock);
  answered.line = std::move(line), answered.over = answered.over || over;
  answered.came.notify_one();
}
void tellLog(const std::string &text) {
  if (logs) say(Json{{"t", "log"}, {"text", js::utf8(js::cut(text, 8000))}}.text());
  else put(2, text + '\n');
}
double memory() {
#ifdef _WIN32
  PROCESS_MEMORY_COUNTERS m{};
  return K32GetProcessMemoryInfo(GetCurrentProcess(), &m, sizeof m) ? double(m.WorkingSetSize) : 0;
#elif defined(__APPLE__)
  rusage u{};
  return getrusage(RUSAGE_SELF, &u) ? 0 : double(u.ru_maxrss);
#else
  long all = 0, here = 0;
  if (FILE *f = std::fopen("/proc/self/statm", "re")) {
    if (std::fscanf(f, "%ld %ld", &all, &here) != 2) here = 0;
    std::fclose(f);
  }
  return double(here) * double(sysconf(_SC_PAGESIZE));
#endif
}
bool terminal(int fd) {
#ifdef _WIN32
  return fd >= 0 && fd < 3 && _isatty(fd);
#else
  return fd >= 0 && ::isatty(fd);
#endif
}
size_t some(char *b, size_t n) { // of stdin; 0: over
#ifdef _WIN32
  DWORD got = 0;
  return ReadFile(GetStdHandle(STD_INPUT_HANDLE), b, DWORD(n), &got, nullptr) ? got : 0;
#else
  for (;;) {
    const ssize_t got = ::read(0, b, n);
    if (got >= 0) return size_t(got);
    if (errno == EAGAIN) {
      pollfd p{0, POLLIN, 0};
      poll(&p, 1, -1);
    } else if (errno != EINTR) return 0;
  }
#endif
}
// Ctrl+C and the like, for a script that listens for them.
std::atomic<Loop *> signalled{nullptr};
std::function<void(int)> onSignal;
#ifdef _WIN32
BOOL WINAPI control(DWORD what) {
  Loop *l = signalled;
  if (!l) return FALSE;
  l->post([n = what == CTRL_C_EVENT ? 2 : what == CTRL_BREAK_EVENT ? 21 : 1] { onSignal(n); });
  if (what != CTRL_C_EVENT && what != CTRL_BREAK_EVENT) Sleep(3000); // it's ended when this returns
  return TRUE;
}
void hearSignals(Loop &loop) {
  if (!signalled.exchange(&loop)) SetConsoleCtrlHandler(control, TRUE);
}
#else
int pipes[2] = {-1, -1};
void hearSignals(Loop &loop) {
  if (signalled.exchange(&loop) || ::pipe(pipes)) return;
  for (const int f : pipes) fcntl(f, F_SETFL, O_NONBLOCK), fcntl(f, F_SETFD, FD_CLOEXEC);
  loop.watch(pipes[0], false, [](bool, bool) {
    for (char n; ::read(pipes[0], &n, 1) == 1;) onSignal(n);
  });
  struct sigaction a {};
  a.sa_handler = [](int n) {
    const int e = errno;
    const char b = char(n);
    if (::write(pipes[1], &b, 1) < 0) errno = e;
    errno = e;
  };
  a.sa_flags = SA_RESTART;
  for (const int n : {SIGINT, SIGTERM, SIGHUP}) sigaction(n, &a, nullptr);
}
#endif

class Script {
public:
  std::function<void(const char *, std::string)> post; // a worker's, to who started it
  std::atomic<bool> *over = nullptr;                   // a worker's: end, wherever it is

  Script(Loop &loop, Kind kind) : loop_(loop), kind_(kind) {
    rt_ = JS_NewRuntime();
    JS_SetMemoryLimit(rt_, kMemory), JS_SetMaxStackSize(rt_, kind == Kind::Worker ? kSmallStack : kStack);
    JS_SetHostPromiseRejectionTracker(rt_, unhandled, this);
    if (kind == Kind::Worker) JS_SetInterruptHandler(rt_, [](JSContext *, void *me) { return int(static_cast<Script *>(me)->over->load()); }, this);
    c_ = JS_NewContext(rt_);
    JS_SetContextOpaque(c_, this);
    sys_ = std::make_unique<Sys>(loop, c_, [this](JSValue fn, int n, JSValue *a) { call(fn, n, a); });
  }
  ~Script() {
    sys_.reset();
    for (auto &t : timers_) loop_.cancel(t.second.first), JS_FreeValue(c_, t.second.second);
    for (auto &x : lost_) JS_FreeValue(c_, x.first), JS_FreeValue(c_, x.second);
    for (auto &x : ticks_) JS_FreeValue(c_, x);
    for (auto *v : {&hear_, &node_, &failed_, &stdin_, &signal_}) JS_FreeValue(c_, *v);
    for (auto *x : realms_) JS_FreeContext(x);
    JS_FreeContext(c_);
    JS_FreeRuntime(rt_);
  }
  Script(const Script &) = delete;
  Script &operator=(const Script &) = delete;

  // conf: what plugnode/boot.inc takes; data: a worker's.
  bool begin(const Json &conf, const std::string &data = {}) {
    const JSValue native = JS_NewObject(c_), sys = JS_NewObject(c_);
    const auto fn = [&](const char *name, JSCFunction *f, int args) { JS_SetPropertyStr(c_, native, name, JS_NewCFunction(c_, f, name, args)); };
    fn("say", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return say(text(c, a[0])), JS_UNDEFINED; }, 1);
    fn("now", [](JSContext *c, JSValueConst, int, JSValueConst *a) {
      const std::string l = of(c).kind_ == Kind::Plugin ? askNow(text(c, a[0])) : "{}";
      return JS_NewStringLen(c, l.data(), l.size());
    }, 1);
    fn("log", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return tellLog(text(c, a[0])), JS_UNDEFINED; }, 1);
    fn("bytes", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return JS_NewFloat64(c, double(text(c, a[0]).size())); }, 1);
    fn("after", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).after(a[0], a[1]); }, 2);
    fn("cancel", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).cancel(a[0]); }, 1);
    fn("save", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).save(text(c, a[0]), text(c, a[1])); }, 2);
    fn("folder", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).folder(text(c, a[0])); }, 1);
    fn("exit", [](JSContext *c, JSValueConst, int, JSValueConst *) { return of(c).loop_.stop(), JS_UNDEFINED; }, 0);
    // for plugnode/
    fn("module", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).module(text(c, a[0])); }, 1);
    fn("app", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).app(text(c, a[0])); }, 1);
    fn("compile", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return function(c, "exports, require, module, __filename, __dirname", text(c, a[0]), text(c, a[1])); }, 2);
    fn("run", [](JSContext *c, JSValueConst, int, JSValueConst *a) {
      const std::string t = text(c, a[0]), file = text(c, a[1]);
      auto &r = of(c).realms_;
      const int n = number(c, a[2]);
      return JS_Eval(n >= 0 && n < int(r.size()) ? r[size_t(n)] : c, t.c_str(), t.size(), file.c_str(), JS_EVAL_TYPE_GLOBAL);
    }, 3);
    fn("realm", [](JSContext *c, JSValueConst, int, JSValueConst *) { return of(c).realm(); }, 0);
    fn("hold", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).holds_ += number(c, a[0]), JS_UNDEFINED; }, 1);
    fn("next", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).ticks_.push_back(JS_DupValue(c, a[0])), JS_UNDEFINED; }, 1);
    fn("tty", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return JS_NewBool(c, !logs && terminal(number(c, a[0]))); }, 1);
    fn("memory", [](JSContext *c, JSValueConst, int, JSValueConst *) { return JS_NewFloat64(c, memory()); }, 0);
    fn("out", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).out(number(c, a[0]), a[1]), JS_UNDEFINED; }, 2);
    fn("quit", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).quit(number(c, a[0])), JS_UNDEFINED; }, 1);
    fn("post", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).toStarter(text(c, a[0]), a[1]); }, 2);
    fn("hear", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).listens_ = JS_ToBool(c, a[0]) > 0, JS_UNDEFINED; }, 1);
    fn("stdin", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).input(a[0]), JS_UNDEFINED; }, 1);
    fn("stdinRef", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).reads_ = JS_ToBool(c, a[0]) > 0, JS_UNDEFINED; }, 1);
    fn("signals", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).signals(a[0]), JS_UNDEFINED; }, 1);
    sys_->give(sys);
    JS_SetPropertyStr(c_, native, "sys", sys);
    const std::string t = conf.text();
    JSValue make = JS_Eval(c_, kBoot, strlen(kBoot), "twindesk", JS_EVAL_TYPE_GLOBAL), given[] = {native, JS_ParseJSON(c_, t.c_str(), t.size(), "conf")};
    if (!data.empty()) JS_SetPropertyStr(c_, given[1], "data", sys_->unpack(data));
    if (!JS_IsException(make)) node_ = JS_Call(c_, make, JS_UNDEFINED, 2, given);
    bool ok = !JS_IsException(make) && !JS_IsException(node_);
    JS_FreeValue(c_, make), JS_FreeValue(c_, given[1]);
    if (ok) {
      failed_ = JS_GetPropertyStr(c_, node_, "failed");
      if (kind_ == Kind::Plugin) {
        make = JS_Eval(c_, kCtx, strlen(kCtx), "twindesk", JS_EVAL_TYPE_GLOBAL), given[1] = node_;
        if (!JS_IsException(make)) hear_ = JS_Call(c_, make, JS_UNDEFINED, 2, given);
        ok = !JS_IsException(make) && !JS_IsException(hear_);
        JS_FreeValue(c_, make);
      } else hear_ = JS_GetPropertyStr(c_, node_, "heard");
    }
    if (!ok) error();
    JS_FreeValue(c_, native);
    return ok;
  }
  void hear(const std::string &line) { // the host's
    if (m_.kind() == Json::Null) if (Json q; Json::parse(line, q) && q["t"].is("start")) m_ = q["m"];
    JSValue l = JS_NewStringLen(c_, line.data(), line.size());
    call(hear_, 1, &l);
    JS_FreeValue(c_, l);
  }
  void heard(const std::string &message) { // from who started this worker
    JSValue v = sys_->unpack(message);
    call(hear_, 1, &v);
    JS_FreeValue(c_, v);
  }
  int go() { // a file's or a worker's: until nothing more can happen
    loop_.post([this] { callNode("start"); });
    loop_.run();
    return code_;
  }

private:
  static Script &of(JSContext *c) { return *static_cast<Script *>(JS_GetContextOpaque(c)); }
  static std::string text(JSContext *c, JSValueConst v) {
    size_t n = 0;
    const char *s = JS_ToCStringLen(c, &n, v);
    std::string o = s ? js::utf8(std::string_view(s, n)) : "";
    if (s) JS_FreeCString(c, s);
    else JS_FreeValue(c, JS_GetException(c));
    return o;
  }
  static int number(JSContext *c, JSValueConst v) {
    int32_t n = 0;
    if (JS_ToInt32(c, &n, v)) JS_FreeValue(c, JS_GetException(c));
    return n;
  }
  static JSValue function(JSContext *c, const char *takes, const std::string &t, const std::string &file) { // its first line stays the first
    const std::string all = "(function(" + std::string(takes) + ") {" + t + "\n})";
    return JS_Eval(c, all.c_str(), all.size(), file.c_str(), JS_EVAL_TYPE_GLOBAL);
  }
  JSValue module(const std::string &name) {
    for (const auto &m : kModules) if (name == m.name) return function(c_, "exports, require, module, sys, process", m.text, "node:" + name);
    return fail("Cannot find module '" + name + "'");
  }
  JSValue app(const std::string &name) { // TwinDesk's own, by its name in shared/
    std::string t;
    if (name == "host") t = kHost;
    else for (const auto &m : kApp) if (name == m.name) t += m.text;
    if (t.empty()) return fail("Cannot find module '" + name + "'");
    return function(c_, "exports, require, module, __filename, __dirname", t, "twindesk:" + name);
  }
  JSValue realm() { // another world of names, for scripts tried without a page
    JSContext *x = JS_NewContext(rt_);
    if (!x) return fail("no memory");
    JS_SetContextOpaque(x, this), realms_.push_back(x);
    const JSValue l = JS_NewArray(c_);
    JS_SetPropertyUint32(c_, l, 0, JS_NewInt32(c_, int(realms_.size()) - 1)), JS_SetPropertyUint32(c_, l, 1, JS_GetGlobalObject(x));
    return l;
  }

  void error() {
    JSValue a[] = {JS_GetException(c_), JS_UNDEFINED};
    failed(a);
    JS_FreeValue(c_, a[0]);
  }
  void failed(JSValue *a) { // error, promise
    if (over && *over) return;
    if (!JS_IsUndefined(failed_)) {
      const JSValue r = JS_Call(c_, failed_, JS_UNDEFINED, 2, a);
      if (!JS_IsException(r)) return JS_FreeValue(c_, r);
      JS_FreeValue(c_, JS_GetException(c_));
    }
    tellLog(why(a[0]));
  }
  std::string why(JSValueConst e) {
    const JSValue stack = JS_GetPropertyStr(c_, e, "stack");
    std::string o = text(c_, e);
    if (JS_IsString(stack)) o += "\n" + text(c_, stack);
    JS_FreeValue(c_, stack);
    return o;
  }
  void call(JSValue fn, int n = 0, JSValue *a = nullptr) {
    const JSValue keep = JS_DupValue(c_, fn), r = JS_Call(c_, keep, JS_UNDEFINED, n, a);
    if (JS_IsException(r)) error();
    JS_FreeValue(c_, r), JS_FreeValue(c_, keep);
    settle();
    if (kind_ == Kind::Plugin || checks_) return;
    checks_ = true, loop_.post([this] {
      checks_ = false;
      if (busy()) return;
      callNode("idle");
      if (busy()) return;
      const JSValue end = JS_GetPropertyStr(c_, node_, "end"), code = JS_Call(c_, end, JS_UNDEFINED, 0, nullptr);
      JS_IsException(code) ? error() : void(code_ = number(c_, code));
      JS_FreeValue(c_, end), JS_FreeValue(c_, code), loop_.stop();
    });
  }
  void callNode(const char *name) {
    const JSValue f = JS_GetPropertyStr(c_, node_, name);
    call(f), JS_FreeValue(c_, f);
  }
  void settle() { // what comes after each call: nextTick's, then the promises'
    while (!(over && *over)) {
      if (!ticks_.empty()) {
        for (size_t k = 0; k < ticks_.size(); k++) { // they may add more
          const JSValue f = std::exchange(ticks_[k], JS_UNDEFINED), r = JS_Call(c_, f, JS_UNDEFINED, 0, nullptr);
          if (JS_IsException(r)) error();
          JS_FreeValue(c_, r), JS_FreeValue(c_, f);
        }
        ticks_.clear();
      }
      JSContext *c;
      for (int k; (k = JS_ExecutePendingJob(rt_, &c));) if (k < 0) { // a promise takes every error but this: its memory is full
        error();
        if (kind_ != Kind::Worker) std::_Exit(1); // the host says that it stopped
        quit(1);
        return;
      }
      if (!ticks_.empty()) continue;
      if (lost_.empty()) return;
      for (const auto &x : std::exchange(lost_, {})) {
        JSValue a[] = {x.second, x.first};
        failed(a), JS_FreeValue(c_, x.first), JS_FreeValue(c_, x.second);
      }
    }
  }
  bool busy() const { return holds_ > 0 || listens_ || reads_ || !ticks_.empty() || sys_->busy() > 0; }
  // A promise that failed and nobody took it by the end of the turn.
  static void unhandled(JSContext *c, JSValueConst promise, JSValueConst reason, bool handled, void *me) {
    auto &l = static_cast<Script *>(me)->lost_;
    if (!handled) return l.emplace_back(JS_DupValue(c, promise), JS_DupValue(c, reason)), void();
    for (auto x = l.begin(); x != l.end(); ++x) if (JS_VALUE_GET_PTR(x->first) == JS_VALUE_GET_PTR(promise)) {
      JS_FreeValue(c, x->first), JS_FreeValue(c, x->second), l.erase(x);
      return;
    }
  }

  JSValue after(JSValueConst fn, JSValueConst ms) {
    double d = 0;
    JS_ToFloat64(c_, &d, ms);
    const int id = ++next_;
    const int t = loop_.after(int(std::isfinite(d) ? std::min(2147483647.0, std::max(0.0, d)) : 0), [this, id] {
      const auto x = timers_.find(id);
      if (x == timers_.end()) return;
      const JSValue f = x->second.second;
      timers_.erase(x);
      call(f), JS_FreeValue(c_, f);
    });
    timers_.emplace(id, std::make_pair(t, JS_DupValue(c_, fn)));
    return JS_NewInt32(c_, id);
  }
  JSValue cancel(JSValueConst v) {
    const int id = number(c_, v);
    if (const auto x = timers_.find(id); x != timers_.end()) {
      const JSValue f = x->second.second;
      loop_.cancel(x->second.first), timers_.erase(x), JS_FreeValue(c_, f);
    }
    return JS_UNDEFINED;
  }
  void out(int fd, JSValueConst v) {
    size_t n = 0;
    std::string t;
    if (JS_IsString(v)) t = text(c_, v);
    else if (const uint8_t *b = JS_GetUint8Array(c_, &n, v)) t.assign(reinterpret_cast<const char *>(b), n);
    else JS_FreeValue(c_, JS_GetException(c_));
    if (!logs) return put(fd == 2 ? 2 : 1, t);
    if (!t.empty() && t.back() == '\n') t.pop_back();
    tellLog(js::utf8(t));
  }
  void quit(int code) {
    if (kind_ != Kind::Worker) std::_Exit(code);
    code_ = code, *over = true, loop_.stop();
  }
  JSValue toStarter(const std::string &what, JSValueConst v) {
    if (!post) return JS_UNDEFINED;
    if (what != "message") return post("error", text(c_, v)), JS_UNDEFINED;
    std::string b = sys_->pack(v);
    if (b.empty()) return JS_ThrowPlainError(c_, "It could not be cloned.");
    return post("message", std::move(b)), JS_UNDEFINED;
  }
  void input(JSValueConst fn) {
    if (!JS_IsUndefined(stdin_)) return;
    stdin_ = JS_DupValue(c_, fn), reads_ = true;
    std::thread([this] { // it may still read at the end: the program ends without it
      std::string b(65536, '\0');
      for (size_t n = 1; n;) {
        n = some(b.data(), b.size());
        loop_.post([this, t = b.substr(0, n)] {
          if (t.empty()) reads_ = false;
          JSValue v = t.empty() ? JS_NULL : JS_NewUint8ArrayCopy(c_, reinterpret_cast<const uint8_t *>(t.data()), t.size());
          call(stdin_, 1, &v), JS_FreeValue(c_, v);
        });
      }
    }).detach();
  }
  void signals(JSValueConst fn) {
    JS_FreeValue(c_, signal_), signal_ = JS_DupValue(c_, fn);
    onSignal = [this](int n) {
      JSValue v = JS_NewInt32(c_, n);
      call(signal_, 1, &v);
    };
    hearSignals(loop_);
  }
  JSValue fail(const std::string &e) { return JS_ThrowPlainError(c_, "%s", e.c_str()); }
  JSValue save(const std::string &partial, const std::string &had) {
    Json p, h;
    Json::parse(partial, p), Json::parse(had, h);
    const std::string t = changed(m_, h, p).text();
    return JS_NewStringLen(c_, t.data(), t.size());
  }
  JSValue folder(const std::string &p) {
    const std::string e = places::folder(p);
#ifndef _WIN32
    if (e.empty()) chmod(p.c_str(), 0700);
#endif
    return e.empty() ? JS_UNDEFINED : fail(e);
  }

  Loop &loop_;
  const Kind kind_;
  JSRuntime *rt_;
  JSContext *c_;
  std::unique_ptr<Sys> sys_;
  JSValue hear_ = JS_UNDEFINED, node_ = JS_UNDEFINED, failed_ = JS_UNDEFINED, stdin_ = JS_UNDEFINED, signal_ = JS_UNDEFINED;
  std::map<int, std::pair<int, JSValue>> timers_;
  std::vector<std::pair<JSValue, JSValue>> lost_;
  std::vector<JSValue> ticks_;
  std::vector<JSContext *> realms_;
  int next_ = 0, holds_ = 0, code_ = 0;
  bool listens_ = false, reads_ = false, checks_ = false;
  Json m_; // its manifest
};

} // namespace

// ---- workers ----
struct Worker::State {
  Loop &parent;
  Said said; // the parent's thread only
  Loop loop;
  std::atomic<bool> over{false};
  bool ended = false; // the parent's thread only
  std::mutex lock;
  Script *script = nullptr; // under lock: while it runs
  std::vector<std::string> early;
  std::thread thread;
  explicit State(Loop &l) : parent(l) {}
};
std::shared_ptr<Worker> Worker::start(Loop &loop, const std::string &file, const std::string &data, Said said) {
  const std::shared_ptr<Worker> w(new Worker);
  const auto s = w->s_ = std::make_shared<State>(loop);
  s->said = std::move(said);
  s->thread = std::thread([s = s.get(), weak = std::weak_ptr<State>(s), file, data] {
    const auto tell = [s, weak](const char *what, std::string b) {
      s->parent.post([weak, what, b = std::move(b)] {
        const auto x = weak.lock();
        if (!x || x->ended) return;
        const auto f = x->said;
        f(what, b);
      });
    };
    int code = 1;
    {
      Script script(s->loop, Kind::Worker);
      script.post = tell, script.over = &s->over;
      if (script.begin(Json{{"kind", "worker"}, {"argv", Json::List{file}}, {"file", file}}, data)) {
        {
          std::lock_guard<std::mutex> l(s->lock);
          s->script = &script;
          for (auto &m : s->early) s->loop.post([&script, m = std::move(m)] { script.heard(m); });
        }
        if (!s->over) code = script.go();
        std::lock_guard<std::mutex> l(s->lock);
        s->script = nullptr;
      }
    }
    tell("exit", std::to_string(code));
  });
  return w;
}
void Worker::say(std::string message) {
  std::lock_guard<std::mutex> l(s_->lock);
  if (auto *x = s_->script) s_->loop.post([x, m = std::move(message)] { x->heard(m); });
  else s_->early.push_back(std::move(message));
}
void Worker::end() {
  if (s_->ended) return;
  s_->ended = s_->over = true;
  s_->loop.stop();
  if (s_->thread.joinable()) s_->thread.join();
}
Worker::~Worker() { end(); }

// ---- programs ----
int runScript() {
  logs = true;
  Loop loop;
  const auto script = std::make_unique<Script>(loop, Kind::Plugin);
  if (!script->begin(Json{{"kind", "plugin"}, {"argv", Json::List{}}})) return 1;
  // Read beside the script: one that hangs is ended too, when it's told to stop or TwinDesk is gone.
  std::thread([&loop, to = script.get()] {
    std::string in, b(65536, '\0');
    for (bool over = false, stops = false; !over;) { // told to stop, it may still ask for what it undoes
      if (const size_t n = some(b.data(), b.size())) in.append(b, 0, n);
      else over = true, answer("", true), in += std::string(kStop) + "\n";
      size_t from = 0;
      for (size_t e; (e = in.find('\n', from)) != std::string::npos; from = e + 1) {
        std::string line = in.substr(from, e - from);
        if (!line.compare(0, strlen(kNow), kNow)) {
          answer(std::move(line));
          continue;
        }
        if (line == kStop && !std::exchange(stops, true)) std::thread([] {
          std::this_thread::sleep_for(std::chrono::milliseconds(kEndMs));
          std::_Exit(0);
        }).detach();
        loop.post([to, line = std::move(line)] { to->hear(line); });
      }
      in.erase(0, from);
    }
  }).detach();
  loop.run();
  std::_Exit(0); // that thread may still read
}

int runFile(std::vector<std::string> a) {
#ifdef _WIN32
  _setmode(0, 0x8000), _setmode(1, 0x8000), _setmode(2, 0x8000); // _O_BINARY
#endif
  Json conf{{"kind", "file"}};
  if (a.size() > 1 && a[0] == "-e") conf.set("text", a[1]), a.erase(a.begin(), a.begin() + 2);
  else if (!a.empty()) conf.set("file", a[0]);
  else return put(2, "Which file?\n"), 1;
  Json argv = Json::List{};
  for (const auto &x : a) argv.push(x);
  conf.set("argv", std::move(argv));
  Loop loop;
  Script script(loop, Kind::File);
  const int code = script.begin(conf) ? script.go() : 1;
  std::_Exit(code); // stdin's thread may still read
}

} // namespace td::plug
