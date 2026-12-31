// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugrun.h"
#include "loop.h"
#include "places.h"
#include "plugctx.h"
#include "plugmodel.h"
#include <cstdlib>
#include <chrono>
#include <filesystem>
#include <thread>
#if defined(__GNUC__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-parameter"
#pragma GCC diagnostic ignored "-Wsign-conversion"
#elif defined(_MSC_VER)
#pragma warning(push, 0)
#endif
#include "quickjs/quickjs.h"
#if defined(__GNUC__)
#pragma GCC diagnostic pop
#elif defined(_MSC_VER)
#pragma warning(pop)
#endif
#ifdef _WIN32
#include "net.h"
#else
#include <poll.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace td::plug {

namespace {

namespace fs = std::filesystem;
constexpr size_t kMemory = 512 * 1024 * 1024, kStack = 512 * 1024 /* the main thread has 1 MB on Windows */, kFile = 32 * 1024 * 1024;
constexpr const char *kStop = "{\"t\":\"stop\"}"; // the host's last line
constexpr int kEndMs = 3000; // the script itself takes two at most

void say(std::string line) { // the host always reads: this may wait
  line += '\n';
#ifdef _WIN32
  for (size_t at = 0; at < line.size();) {
    DWORD n = 0;
    if (!WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), line.data() + at, DWORD(line.size() - at), &n, nullptr)) return;
    at += n;
  }
#else
  for (size_t at = 0; at < line.size();) {
    const ssize_t n = ::write(1, line.data() + at, line.size() - at);
    if (n > 0) at += size_t(n);
    else if (errno == EAGAIN) {
      pollfd p{1, POLLOUT, 0};
      poll(&p, 1, -1);
    } else if (errno != EINTR) return;
  }
#endif
}
void tellLog(const std::string &text) { say(Json{{"t", "log"}, {"text", js::utf8(js::cut(text, 8000))}}.text()); }

class Script {
public:
  explicit Script(Loop &loop) : loop_(loop) {
    rt_ = JS_NewRuntime();
    JS_SetMemoryLimit(rt_, kMemory), JS_SetMaxStackSize(rt_, kStack);
    JS_SetHostPromiseRejectionTracker(rt_, unhandled, this);
    c_ = JS_NewContext(rt_);
    JS_SetContextOpaque(c_, this);
  }
  ~Script() {
    for (auto &t : timers_) loop_.cancel(t.second.first), JS_FreeValue(c_, t.second.second);
    for (auto &x : lost_) JS_FreeValue(c_, x.first), JS_FreeValue(c_, x.second);
    JS_FreeValue(c_, hear_);
    JS_FreeContext(c_);
    JS_FreeRuntime(rt_);
  }
  Script(const Script &) = delete;
  Script &operator=(const Script &) = delete;

  bool begin() {
    const JSValue native = JS_NewObject(c_);
    const auto fn = [&](const char *name, JSCFunction *f, int args) { JS_SetPropertyStr(c_, native, name, JS_NewCFunction(c_, f, name, args)); };
    fn("say", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return say(text(c, a[0])), JS_UNDEFINED; }, 1);
    fn("log", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return tellLog(text(c, a[0])), JS_UNDEFINED; }, 1);
    fn("bytes", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return JS_NewFloat64(c, double(text(c, a[0]).size())); }, 1);
    fn("after", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).after(a[0], a[1]); }, 2);
    fn("cancel", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).cancel(a[0]); }, 1);
    fn("load", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).load(text(c, a[0]), JS_ToBool(c, a[1]) > 0); }, 2);
    fn("save", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).save(text(c, a[0]), text(c, a[1])); }, 2);
    fn("folder", [](JSContext *c, JSValueConst, int, JSValueConst *a) { return of(c).folder(text(c, a[0])); }, 1);
    fn("exit", [](JSContext *c, JSValueConst, int, JSValueConst *) { return of(c).loop_.stop(), JS_UNDEFINED; }, 0);
    const JSValue make = JS_Eval(c_, kCtx, strlen(kCtx), "twindesk", JS_EVAL_TYPE_GLOBAL);
    if (!JS_IsException(make)) hear_ = JS_Call(c_, make, JS_UNDEFINED, 1, const_cast<JSValue *>(&native));
    const bool ok = !JS_IsException(make) && !JS_IsException(hear_);
    if (!ok) error();
    JS_FreeValue(c_, make), JS_FreeValue(c_, native);
    return ok;
  }
  void hear(const std::string &line) {
    if (m_.kind() == Json::Null) if (Json q; Json::parse(line, q) && q["t"].is("start")) m_ = q["m"], dir_ = q["dir"].s();
    JSValue l = JS_NewStringLen(c_, line.data(), line.size());
    call(hear_, 1, &l);
    JS_FreeValue(c_, l);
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
  void error() {
    const JSValue e = JS_GetException(c_);
    tellLog(why(e));
    JS_FreeValue(c_, e);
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
    JSContext *c;
    for (int k; (k = JS_ExecutePendingJob(rt_, &c));) if (k < 0) { // a promise takes every error but this: its memory is full
      error();
      std::_Exit(1); // the host says that it stopped
    }
    for (const auto &x : std::exchange(lost_, {})) tellLog(why(x.second)), JS_FreeValue(c_, x.first), JS_FreeValue(c_, x.second);
  }
  // A promise that failed and nobody took it by the end of the turn: into the log.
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
    int32_t id = 0;
    JS_ToInt32(c_, &id, v);
    if (const auto x = timers_.find(id); x != timers_.end()) loop_.cancel(x->second.first), JS_FreeValue(c_, x->second.second), timers_.erase(x);
    return JS_UNDEFINED;
  }
  JSValue fail(const std::string &e) { return JS_ThrowPlainError(c_, "%s", e.c_str()); }
  JSValue load(const std::string &file, bool code) { // of its folder, and nowhere else
#ifdef _WIN32
    const fs::path root = fs::u8path(dir_), at = root / fs::u8path(file);
#else
    const fs::path root = dir_, at = root / file;
#endif
    std::error_code e;
    const fs::path real = fs::canonical(at, e), top = fs::canonical(root, e), rel = real.lexically_relative(top);
    if (e || rel.empty() || *rel.begin() == ".." || !fs::is_regular_file(real, e) || fs::file_size(real, e) > kFile) return fail("no " + file + " in the plugin");
    const std::string t = js::utf8(places::read(places::join(dir_, file)));
    if (!code) return JS_NewStringLen(c_, t.data(), t.size());
    const std::string all = "(function(exports, require, module) {" + t + "\n})"; // its first line stays the first
    return JS_Eval(c_, all.c_str(), all.size(), file.c_str(), JS_EVAL_TYPE_GLOBAL);
  }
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
  JSRuntime *rt_;
  JSContext *c_;
  JSValue hear_ = JS_UNDEFINED;
  std::map<int, std::pair<int, JSValue>> timers_;
  std::vector<std::pair<JSValue, JSValue>> lost_;
  int next_ = 0;
  Json m_; // its manifest
  std::string dir_;
};

} // namespace

int runScript() {
  Loop loop;
  const auto script = std::make_unique<Script>(loop);
  if (!script->begin()) return 1;
  // Read beside the script: one that hangs is ended too, when it's told to stop or TwinDesk is gone.
  std::thread([&loop, to = script.get()] {
    std::string in, b(65536, '\0');
    for (bool over = false; !over;) {
#ifdef _WIN32
      DWORD n = 0;
      if (!ReadFile(GetStdHandle(STD_INPUT_HANDLE), b.data(), DWORD(b.size()), &n, nullptr)) n = 0;
#else
      const ssize_t n = ::read(0, b.data(), b.size());
      if (n < 0 && errno == EINTR) continue;
#endif
      if (n > 0) in.append(b, 0, size_t(n));
      else over = true, in += std::string(kStop) + "\n";
      size_t from = 0;
      for (size_t e; (e = in.find('\n', from)) != std::string::npos; from = e + 1) {
        std::string line = in.substr(from, e - from);
        over = over || line == kStop;
        loop.post([to, line = std::move(line)] { to->hear(line); });
      }
      in.erase(0, from);
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(kEndMs));
    std::_Exit(0);
  }).detach();
  loop.run();
  std::_Exit(0); // that thread may still read
}

} // namespace td::plug
