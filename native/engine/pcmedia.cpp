// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "pcmedia.h"
#include "jstext.h"
#include "program.h"

namespace td {

using S = std::string;

namespace {
constexpr int kPoll = 3000, kFirst = 2000, kLinger = 1500; // ms: the stream's first line for one question, and how long it stays after it
const char *const kPerl = "require DynaLoader; DynaLoader::dl_load_file($ARGV[0], 0) or die DynaLoader::dl_error(); sleep 1 while 1";
const char *const kScript = R"(
function run() {
  const se = Application('System Events');
  const out = [];
  for (const [name, id] of [['Music', 'com.apple.Music'], ['Spotify', 'com.spotify.client']]) {
    if (!se.processes.whose({ bundleIdentifier: id }).length) continue;
    try {
      const a = Application(id);
      const st = String(a.playerState());
      if (st === 'stopped') continue;
      const t = a.currentTrack;
      out.push({ app: name, title: String(t.name() || ''), artist: String(t.artist() || ''), album: String(t.album() || ''), playing: st === 'playing' });
    } catch (e) {}
  }
  out.sort((x, y) => Number(y.playing) - Number(x.playing));
  return JSON.stringify(out[0] || {});
})";
Json nothing() {
  Json o;
  Json::parse("{}", o);
  return o;
}
S text(const Json &v, size_t n = 300) { return v.kind() == Json::String ? js::cut(v.s(), n) : ""; }
const char *keyOf(const S &cmd) {
  return cmd == "toggle" || cmd == "play" || cmd == "pause" ? "MediaPlayPause" : cmd == "next" ? "MediaTrackNext" : cmd == "previous" ? "MediaTrackPrevious" : nullptr;
}

struct RealStream final : PcMedia::Stream {
  std::unique_ptr<Program> p;
  S buf;
  void write(const S &t) override { p->write(t); }
};
} // namespace

PcMedia::Hooks PcMedia::real(Loop &loop, S os, S dylib) {
  Hooks h;
  h.os = std::move(os), h.dylib = std::move(dylib);
  struct Runs { std::map<int, std::unique_ptr<Program>> all; int n = 0; };
  h.run = [&loop, runs = std::make_shared<Runs>()](const Mpris::Args &command, int ms, Mpris::Said done) {
    const int n = ++runs->n;
    Program::Options o;
    o.ms = ms;
    runs->all[n] = std::make_unique<Program>(loop, command, o, [&loop, w = std::weak_ptr<Runs>(runs), n, done](const Program::Result &r) {
      const bool ok = r.code == 0;
      const S out = r.out;
      loop.post([w, n] { if (const auto x = w.lock()) x->all.erase(n); }); // not inside its own call
      done(ok ? &out : nullptr);
    });
  };
  h.stream = [&loop](const std::vector<S> &command, std::function<void(const S &)> line, std::function<void()> gone) {
    auto s = std::make_unique<RealStream>();
    Program::Options o;
    o.hold = true;
    o.out = [r = s.get(), line](const S &d) {
      r->buf += d;
      std::vector<S> l;
      for (size_t i; (i = r->buf.find('\n')) != S::npos;) l.push_back(r->buf.substr(0, i)), r->buf.erase(0, i + 1);
      if (r->buf.size() > 1000000) r->buf.clear();
      for (const S &x : l) line(x);
    };
    s->p = std::make_unique<Program>(loop, command, o, [&loop, gone](const Program::Result &) { loop.post(gone); });
    return std::unique_ptr<Stream>(std::move(s));
  };
  return h;
}

PcMedia::PcMedia(Clock &clock, Hooks h) : clock_(clock), on_(std::move(h)), now_(nothing()) {
  if (on_.os == "linux") mpris_ = std::make_unique<Mpris>(on_.run, [&clock] { return clock.now(); });
  streamOk_ = on_.os == "mac" && !on_.dylib.empty() && on_.stream;
}
PcMedia::~PcMedia() {
  *alive_ = false;
  clock_.cancel(timer_), clock_.cancel(asking_);
}

void PcMedia::active(bool on) {
  wanted_ = on;
  if (streamOk_) {
    if (on && !proc_) begin();
    if (!on) end();
    if (proc_ || !on) return;
  }
  if (on == (timer_ != 0)) return;
  if (!on) return clock_.cancel(std::exchange(timer_, 0));
  struct Again {
    static void in(PcMedia *m) {
      m->timer_ = m->clock_.after(kPoll, m->safe([m] { in(m), m->poll(); }));
    }
  };
  Again::in(this);
  poll();
}

void PcMedia::end() {
  if (!proc_ || wanted_ || held_) return;
  const auto p = std::exchange(proc_, nullptr);
  clock_.after(0, [s = std::shared_ptr<Stream>(std::move(p->stream))] {}); // it may be the one that's speaking
  answer(p, false);
}

void PcMedia::answer(const std::shared_ptr<Proc> &p, bool ok) {
  for (const auto &f : std::exchange(p->first, {})) f(ok);
}

// The stream, running and past its first line, for one question; then it stops, unless it's wanted.
void PcMedia::withStream(std::function<void(bool)> done) {
  if (!streamOk_) return done(false);
  if (!proc_) begin();
  const auto p = proc_;
  if (!p) return done(false);
  held_++;
  struct Asked { bool over = false; int timer = 0; };
  const auto a = std::make_shared<Asked>();
  const auto over = safe([this, a, done](bool ok) {
    if (std::exchange(a->over, true)) return;
    clock_.cancel(a->timer);
    const auto let = safe([this] { held_--, end(); });
    silent_ = !ok;
    if (ok) clock_.after(kLinger, let);
    else let();
    done(ok);
  });
  if (!p->waiting) return void(clock_.after(0, [over] { over(true); }));
  a->timer = clock_.after(kFirst, [over] { over(false); });
  p->first.push_back(over);
}

void PcMedia::begin() {
  auto p = std::make_shared<Proc>();
  const std::weak_ptr<Proc> w = p;
  got_ = false;
  p->stream = on_.stream({"/usr/bin/perl", "-e", kPerl, on_.dylib}, safe([this, w](const S &l) { if (const auto x = w.lock(); x && x == proc_) line(l); }),
    safe([this, w] { if (const auto x = w.lock(); x && x == proc_) gone(); }));
  if (!p->stream) return void(streamOk_ = false);
  proc_ = p;
}

void PcMedia::line(const S &l) {
  Json m;
  if (!Json::parse(l, m) || js::truthy(m["error"])) return;
  if (m.has("position") && !js::truthy(m["title"])) { // position()'s answer
    if (asked_) std::exchange(asked_, nullptr)(m);
    return;
  }
  got_ = true;
  const S art = m["art"].kind() == Json::String ? m["art"].s() : "";
  const auto p = proc_;
  set(m, art.rfind("data:image/", 0) == 0 && art.size() < 400000 ? art : "");
  p->waiting = false, silent_ = false;
  answer(p, true);
}

void PcMedia::gone() {
  const auto p = std::exchange(proc_, nullptr);
  if (!got_) streamOk_ = false; // it never worked here: AppleScript from now on
  clock_.after(got_ ? 2000 : 0, safe([this] { if (wanted_) active(true); }));
  answer(p, false);
}

void PcMedia::set(const Json &m, const S &art) {
  Json next = nothing();
  if (js::truthy(m["title"]))
    next = Json{{"title", text(m["title"])}, {"artist", text(m["artist"])}, {"album", text(m["album"])}, {"app", text(m["app"], 100)}, {"playing", !m["playing"].is(false) && !m["playing"].is(0)}};
  const S k = next.text();
  if (k == last_ && art == art_) return;
  last_ = k, now_ = next, art_ = js::truthy(next["title"]) ? art : "";
  if (on_.change) on_.change();
}

void PcMedia::read(std::function<void(const S &)> done) {
  if (on_.os == "mac") return on_.run({"/usr/bin/osascript", "-l", "JavaScript", "-e", kScript}, 4000, [done](const S *out) { done(out ? *out : "{}"); });
  if (on_.os == "win") {
    if (!on_.helper) return void(clock_.after(0, [done] { done("{}"); }));
    return on_.helper([done](bool ok, const Json &r) {
      const Json &p = r["playing"];
      if (!ok) return done(""); // not told, which isn't "nothing" (#915)
      if (!js::truthy(p["title"])) return done("{}");
      const auto or0 = [&](const char *k) { return js::truthy(p[k]) ? p[k] : Json(""); };
      done(Json{{"app", or0("app")}, {"title", p["title"]}, {"artist", or0("artist")}, {"album", or0("album")}, {"playing", p["state"].is("playing")}}.text());
    });
  }
  mpris_->now([this, done](const Mpris::Playing &p) {
    if (p.asked) {
      Json m = nothing();
      if (p.player) for (const char *k : {"app", "title", "artist", "album", "playing"}) m.set(k, p.player[k]);
      return done(m.text());
    }
    on_.run({"playerctl", "metadata", "--format", "{{status}}\t{{playerName}}\t{{xesam:title}}\t{{xesam:artist}}\t{{xesam:album}}"}, 3000, [done](const S *out) {
      if (!out) return done("{}");
      std::vector<S> v(1);
      for (const char c : js::trim(*out)) if (c == '\t') v.emplace_back(); else v.back().push_back(c);
      Json m{{"app", ""}, {"playing", v[0] == "Playing"}};
      const char *names[] = {"app", "title", "artist", "album"};
      for (size_t k = 1; k < v.size() && k <= 4; k++) m.set(names[k - 1], v[k]);
      done(!js::truthy(m["title"]) || v[0] == "Stopped" ? "{}" : m.text());
    });
  });
}

void PcMedia::poll(std::function<void()> done) {
  const auto look = [this, done] {
    if (busy_) {
      if (done) done();
      return;
    }
    busy_ = true;
    read(safe([this, done](const S &out) {
      Json m;
      if (!Json::parse(js::trim(out), m) || m.kind() != Json::Object) m = Json();
      busy_ = false;
      if (!out.empty()) set(m, ""); // no answer: as it was
      if (done) done();
    }));
  };
  if (!streamOk_) return look();
  withStream([look, done](bool ok) {
    if (!ok) return look();
    if (done) done(); // the stream keeps the state
  });
}

void PcMedia::position(std::function<void(const Json &)> done) {
  if (!proc_ || asked_) return void(clock_.after(0, [done] { done(Json()); }));
  asking_ = clock_.after(700, safe([this, done] { asked_ = nullptr, done(Json()); }));
  asked_ = [this, done](const Json &m) { clock_.cancel(asking_), done(m["position"].kind() == Json::Number ? m : Json()); };
  proc_->stream->write("position\n");
}
void PcMedia::seek(double sec) {
  if (proc_) proc_->stream->write("seek " + Json(std::isfinite(sec) ? sec : 0).text() + "\n");
}

void PcMedia::act(const S &cmd) {
  // The stream is off or only just started: Play and Pause ask it what plays first, so both reach Now Playing.
  const bool kept = wanted_ && proc_ && !proc_->waiting;
  if (streamOk_ && !silent_ && !kept && (cmd == "play" || cmd == "pause"))
    return withStream([this, cmd](bool ok) { if (!ok || js::truthy(now_["title"])) send(cmd); }); // nothing there: nothing is started
  send(cmd);
}

void PcMedia::send(const S &cmd) {
  // Play while playing (or Pause while paused) would toggle it the wrong way: nothing to do.
  if ((cmd == "play" && now_["playing"].is(true)) || (cmd == "pause" && now_["playing"].is(false))) return;
  if (proc_ && !(silent_ && proc_->waiting)) return proc_->stream->write(cmd + "\n"); // one known to give no answer gets the key instead
  // Its re-read waits for the stream first: note now what the key did, or a short call's Play is dropped.
  if (silent_ && js::truthy(now_["title"]) && (cmd == "play" || cmd == "pause")) {
    Json n = now_;
    n.set("playing", cmd == "play"), set(n, art_);
  }
  const char *k = keyOf(cmd);
  if (on_.os == "linux")
    mpris_->act(cmd, [this, cmd, k](bool ok) {
      if (ok) return;
      on_.run({"playerctl", cmd == "toggle" ? "play-pause" : cmd}, 3000, safe([this, k](const S *out) { if (!out && k) on_.key(k); }));
    });
  else if (k) on_.key(k);
  clock_.after(600, safe([this] { poll(); }));
}

} // namespace td
