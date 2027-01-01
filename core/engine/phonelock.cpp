// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonelock.h"

namespace td::phonelock {
namespace {
// ^\s*key=(true|false), the first line that has it
std::optional<bool> flag(const std::string &out, const std::string &key) {
  for (size_t at = 0; at <= out.size();) {
    const size_t end = std::min(out.find_first_of("\r\n", at), out.size());
    const size_t k = std::min(out.find_first_not_of(" \t\v\f", at), end);
    if (!out.compare(k, key.size() + 1, key + "=")) {
      const size_t v = k + key.size() + 1;
      if (!out.compare(v, 4, "true")) return true;
      if (!out.compare(v, 5, "false")) return false;
    }
    at = end + 1;
  }
  return std::nullopt;
}

// As one quoted word for `input text` on the phone's shell. "": only printable ASCII can be typed that way (a "%s" would become a
// space), and it's refused whole: a PIN with something left out would count as a wrong try.
std::string word(const std::string &pin) {
  if (pin.size() > 64 || pin.find("%s") != std::string::npos) return "";
  std::string o = "'";
  for (const char c : pin) {
    if (c < 32 || c > 126) return "";
    o += c == ' ' ? "%s" : c == '\'' ? "'\\''" : std::string(1, c);
  }
  return o + "'";
}
constexpr const char *kClosePad = "input -d 0 keyevent 4"; // Back

struct Job : std::enable_shared_from_this<Job> {
  Shell sh;
  std::string word, on;
  std::function<void(const std::string &)> done;
  int tries = 0;

  void run(const std::string &line, std::function<void(bool)> then) {
    sh.run(line, 8000, [me = shared_from_this(), then](const Adb::Result &r) { then(!r.code); });
  }
  void look(std::function<void(std::optional<State>)> then) {
    state(sh, [me = shared_from_this(), then](std::optional<State> s) { then(s); });
  }
  void begin() {
    run("input keyevent 224", [this](bool ok) { // awake; the screen has to be on first
      if (!ok) return done("adb");
      sh.wait(300, [this, me = shared_from_this()] { look([this](auto was) { was && !was->locked ? done("") : pad(); }); });
    });
  }
  // Has Android bring its PIN pad up (a swipe-only lock screen just goes). An open app window has a display of its own, which from
  // Android 12 on can keep the keyboard while the phone is locked: the phone's own screen (-d 0) is touched in its corner first, taken
  // back before it's a tap.
  void pad() {
    sh.run("getprop ro.build.version.sdk", 8000, [this, me = shared_from_this()](const Adb::Result &r) {
      on = std::atoi(r.out.c_str()) >= 31 ? "-d 0 " : "";
      const auto ask = [this, me] {
        run("wm dismiss-keyguard", [this, me](bool ok) {
          if (ok) return type();
          run("input keyevent 82", [this, me](bool) { type(); }); // Android 7 and earlier
        });
      };
      if (on.empty()) return ask();
      run("input -d 0 motionevent DOWN 1 1; input -d 0 motionevent CANCEL 1 1", [ask](bool) { ask(); });
    });
  }
  void type() {
    sh.wait(700, [this, me = shared_from_this()] { // the PIN pad slides in
      if (word.empty()) return check();
      run("input " + on + "text " + word, [this, me](bool) {
        sh.wait(150, [this, me] { run("input " + on + "keyevent 66", [this, me](bool) { check(); }); });
      });
    });
  }
  void check() {
    sh.wait(400, [this, me = shared_from_this()] {
      look([this, me](std::optional<State> now) {
        if (!now || !now->locked) return done("");
        if (++tries < 6) return check();
        const auto say = [this, me](bool) { done(word.empty() ? "pin" : "wrong"); };
        // Android 14's PIN pad takes no more typing after a wrong try until it's opened again.
        on.empty() ? say(true) : run(kClosePad, say);
      });
    });
  }
};
} // namespace

void state(const Shell &sh, std::function<void(std::optional<State>)> done) {
  sh.run("dumpsys window policy | grep -E \"^ *(showing|secure|mIsShowing)=\"", 6000, [done = std::move(done)](const Adb::Result &r) {
    auto locked = flag(r.out, "showing");
    if (!locked) locked = flag(r.out, "mIsShowing");
    done(locked ? std::optional<State>({*locked, flag(r.out, "secure").value_or(true)}) : std::nullopt);
  });
}

void unlock(const Shell &sh, const std::string &pin, std::function<void(const std::string &)> done) {
  const auto j = std::make_shared<Job>();
  j->sh = sh, j->word = pin.empty() ? "" : word(pin), j->done = std::move(done);
  if (!pin.empty() && j->word.empty()) return sh.wait(0, [j] { j->done("chars"); });
  j->begin();
}

bool window(const Shell &sh, const Finger &finger, const Json &m, std::function<void(const Json &)> send) {
  const bool ask = m["t"].is("lockcheck");
  if (!ask && !(m["t"].is("nav") && m["key"].is("unlock"))) return false;
  const std::string by = finger.kind;
  const auto say = [send](const std::string &why, const Json &by = Json()) {
    Json l{{"locked", !why.empty()}, {"secure", true}, {"done", true}, {"why", why}};
    if (by.kind() == Json::String) l.set("by", by);
    send(Json{{"lock", l}});
  };
  if (!ask && m["finger"].yes()) {
    const auto said = [say, by](bool ok, const std::string &why) { say(ok ? "" : why == "wrong" ? "wrong" : "pin", ok ? by : ""); };
    if (by.empty()) said(false, "");
    else finger.open(said);
    return true;
  }
  if (!sh.run) {
    if (!ask) say("adb");
  } else if (ask) {
    state(sh, [send, by](std::optional<State> s) {
      if (!s) return;
      Json l{{"locked", s->locked}, {"secure", s->secure}};
      if (!by.empty()) l.set("by", by);
      send(Json{{"lock", l}});
    });
  } else unlock(sh, m["pin"].s(), [say](const std::string &why) { say(why); });
  return true;
}

} // namespace td::phonelock
