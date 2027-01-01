// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// webhost.cpp (with webcap, webrecv, pcmedia and mpris) with everything around it made up, for webhost.js: [op, …] on stdin, what it
// does as lines on stdout. With --real tdscreen tdsound: those programs, for a browser at the server.
#include "../camring.h"
#include "../places.h"
#include "../webfile.h"
#include "../webhost.h"
#include <iostream>
using namespace td;
using S = std::string;

static void say(Json j) { std::cout << j.text() << std::endl; }

// The programs as they'd be: what they're told is said, and they answer.
struct Fake : WebProgram {
  Loop &loop;
  const S which;
  std::function<void(const Json &)> said;
  std::function<void()> gone;
  std::shared_ptr<bool> alive = std::make_shared<bool>(true);
  Json session;
  bool full = false;
  static std::map<S, Fake *> all;
  Fake(Loop &l, S w, std::function<void(const Json &)> s, std::function<void()> g) : loop(l), which(std::move(w)), said(std::move(s)), gone(std::move(g)) { all[which] = this; }
  ~Fake() override {
    *alive = false;
    if (all[which] == this) all.erase(which);
    if (which == "view") ::say(Json::List{"scr", "window gone"});
    if (which == "share") ::say(Json::List{"cap", "stop"});
    if (which == "sound" && !mic()) ::say(Json::List{"cap", "stop"});
  }
  bool mic() const { return !session || kind == "mic"; }
  S kind;
  void tell(Json m) { loop.post([a = alive, f = said, m] { if (*a) f(m); }); }
  void say(const Json &m) override {
    const Json &t = m["t"], &op = m["op"];
    if (which == "share") {
      if (t.is("start")) {
        session = m["session"];
        ::say(Json::List{"cap", "start", m["sourceId"], m["fps"], m["mbps"], m["audioLabel"]});
        tell(Json{{"status", "connecting"}, {"session", session}});
        tell(Json{{"t", "rtc2.offer"}, {"session", session}, {"sdp", "offer"}});
      } else if (t.is("rtc2.answer")) ::say(Json::List{"cap", "answer", m["sdp"]});
      else if (t.is("rtc2.ice")) ::say(Json::List{"cap", "ice", m["candidate"]});
      return;
    }
    if (which == "sound" && t.is("start-send")) {
      session = m["session"], kind = "cap";
      ::say(Json::List{"cap", "start", Json(), Json(), Json(), m["label"]});
      return tell(Json{{"t", "audio.offer"}, {"id", "web"}, {"dir", "w2m"}, {"session", session}, {"sdp", "offer"}});
    }
    if (which == "sound" && kind == "cap") {
      if (t.is("audio.answer")) ::say(Json::List{"cap", "answer", m["sdp"]});
      else if (t.is("audio.ice")) ::say(Json::List{"cap", "ice", m["candidate"]});
      return;
    }
    const S k = which == "sound" ? "mic" : which == "view" ? "scr" : "cam";
    if (t.is("audio.offer") || t.is("rtc.offer")) {
      session = m["session"], kind = k;
      if (m["sdp"].is("bad")) return tell(k == "mic" ? Json{{"id", "web"}, {"receiving", false}, {"error", "bad sdp"}} : Json{{"say", "line"}, {"session", session}, {"state", "failed"}, {"error", "bad sdp"}});
      ::say(Json::List{k, "offer", m["sdp"]});
      tell(Json{{"t", k == "mic" ? "audio.answer" : "rtc.answer"}, {"id", "web"}, {"dir", "m2w"}, {"session", session}, {"sdp", "answer to " + m["sdp"].s()}});
    } else if (t.is("audio.ice") || t.is("rtc.ice")) ::say(Json::List{k, "ice", m["candidate"]});
    else if (t.is("audio.stop") || t.is("stream.stop")) ::say(Json::List{k, "stop"});
    else if (t.is("route")) { if (!m["outs"].at(0)["id"].is("")) ::say(Json::List{"mic", "sink", m["outs"].at(0)["id"]}); }
    else if (op.is("title")) ::say(Json::List{"scr", "title", m["title"]});
    else if (op.is("front")) ::say(Json::List{"scr", "show"});
    else if (op.is("full") && m["on"].yes() == full) return;
    else if (op.is("top") || op.is("full")) full = op.is("full") ? m["on"].yes() : full, ::say(Json::List{"scr", op, m["on"]});
    else if (op.is("audio")) ::say(Json::List{"scr", "sound", m["on"]});
  }
  // The connection's state, or one of its candidates.
  void state(const S &st) {
    if (which == "sound" && kind == "mic") {
      Json outs = Json::List{};
      outs.push(Json{{"id", "a"}, {"name", "Speakers"}}), outs.push(Json{{"id", "b"}, {"name", "BlackHole 2ch"}});
      return tell(Json{{"id", "web"}, {"receiving", st == "connected"}, {"info", Json{{"outs", outs}}}});
    }
    if (which == "sound") return tell(Json{{"id", "web"}, {"sending", st == "connected"}});
    if (which == "share") return tell(Json{{"status", st == "connected" ? "live" : st}, {"session", session}});
    tell(Json{{"say", "line"}, {"session", session}, {"state", st}});
  }
  void ice(const Json &c) {
    if (which == "sound") tell(Json{{"t", "audio.ice"}, {"id", "web"}, {"dir", kind == "mic" ? "m2w" : "w2m"}, {"session", session}, {"candidate", c}});
    else tell(Json{{"t", which == "share" ? "rtc2.ice" : "rtc.ice"}, {"session", session}, {"candidate", c}});
  }
};
std::map<S, Fake *> Fake::all;

int main(int argc, char **argv) {
  if (argc < 5) return 2;
  Loop loop;
  const bool real = argc > 7 && S(argv[5]) == "--real";
  Json cfg, screens = Json::List{}, programs = web::object(), playing;
  std::vector<S> pick;
  bool canExtend = true, failSound = false;
  const auto displays = [&] {
    std::vector<ScreenDisplay> l;
    for (const Json &d : screens.list()) l.push_back({d["id"].s(), d["label"].s(), d["x"].num(), d["y"].num(), d["w"].num(), d["h"].num(), d["scale"].num(1), 60, false, d["main"].yes()});
    return l;
  };
  PcMedia::Hooks mh;
  mh.run = [&](const Mpris::Args &c, int, Mpris::Said done) {
    S k;
    for (const S &x : c) k += (k.empty() ? "" : " ") + x;
    if (c[0] == "/usr/bin/osascript") k = "osascript";
    say(Json::List{"ran", k});
    loop.post([&, k, done] {
      const Json &o = programs[k.c_str()];
      const S out = o.s();
      done(o.kind() == Json::String ? &out : nullptr);
    });
  };
  struct Stream : PcMedia::Stream {
    bool over = false;
    ~Stream() override { if (!over) say(Json::List{"stream", "killed"}); }
    void write(const S &t) override { say(Json::List{"stream", t}); }
  };
  std::function<void(const S &)> line;
  std::function<void()> streamGone;
  mh.stream = [&](const std::vector<S> &c, std::function<void(const S &)> l, std::function<void()> g) {
    say(Json::List{"stream", "begun", c[0]});
    auto s = std::make_unique<Stream>();
    line = l, streamGone = [g, p = s.get()] { p->over = true, g(); };
    return s;
  };
  mh.helper = [&](std::function<void(bool, const Json &)> done) { loop.post([&, done] { done(bool(playing), Json{{"playing", playing}}); }); };
  mh.key = [](const S &c) { say(Json::List{"key", c}); };
  {
    Net net;
    Disk disk(loop);
    WebHost::Hooks h;
    h.hub.self = [] { return Json{{"id", "ab12cd34-ef"}, {"name", "Désk"}, {"os", "linux"}, {"version", "9.9"}}; };
    h.hub.receivedDir = [&] { return S(argv[2]); };
    h.hub.readClip = [&](std::function<void(const S *)> fn) { loop.post([fn] { const S none; fn(&none); }); };
    h.hub.writeClip = [](const S &t) { say(Json::List{"write", t.size() > 100 ? S(std::to_string(t.size())) : t}); };
    h.hub.image = [](const S &p, const Json &) { say(Json::List{"image", places::base(p)}); };
    h.hub.touch = true;
    h.hub.log = [](const S &s) { std::cerr << s << std::endl; };
    h.settings = [&] { return cfg; };
    h.save = [&](const Json &c) { cfg = c, say(Json::List{"save", c}); };
    h.push = [] {};
    h.say = [](const S &a, const S &b, const S &r) { say(Json::List{"say", a, b, places::base(r)}); };
    h.reveal = [](const S &p) { say(Json::List{"reveal", places::base(p)}); };
    h.open = [](const S &p) { say(Json::List{"open", places::base(p)}); };
    h.dialog = [&](const Json &a, std::function<void(const std::vector<S> &)> fn) {
      say(Json::List{"dialog", a["kind"], a["button"], a["props"], places::base(a["at"].s())});
      loop.post([fn, p = pick] { fn(p); });
    };
    h.displays = displays;
    h.media = mh, h.media.os = "linux";
    h.pasteLater = [](const S &p, const S &from) { say(Json::List{"paste", places::base(p), from}); };
    h.helper = [](const S &c, const Json &a) { say(Json::List{"helper", c, a}); };
    h.vcam = [] { say(Json::List{"vcam"}); };
    int frames = 0, previews = 0;
    if (real) {
      h.run = webPrograms(loop, argv[6], argv[7]);
      h.camFrame = [&](S f) { loop.post([&, f = std::move(f)] { if (++frames % 10 == 1) say(Json::List{"frame", f.size(), int(uint8_t(f[1280 * 360 + 640])), int(uint8_t(f[1280 * 720 + 1280 * 180 + 640]))}); }); };
      h.camPreview = [&](const S &j) { if (++previews % 5 == 1) say(Json::List{"preview", j.size(), j.compare(0, 2, "\xff\xd8") == 0}); };
      if (argc > 8) h.sound = [&](std::function<void(S, S)> fn) { loop.post([&, fn] { fn(argv[8], ""); }); };
    } else {
      h.run = [&](const S &w, std::function<void(const Json &)> s, std::function<void()> g) { return std::make_unique<Fake>(loop, w, s, g); };
      h.camFrame = [](S) {};
      h.sound = [&](std::function<void(S, S)> fn) {
        say(Json::List{"sound", "acquire"});
        loop.post([&, fn] { failSound ? fn("", "no pactl") : fn("twindesk_sound", ""); });
      };
    }
    h.soundOff = [] { say(Json::List{"sound", "release"}); };
    S engine = "helper";
    bool mute = false;
    h.audio = [&] {
      Json l = Json::List{};
      for (const char *e : {"helper", "system"}) l.push(Json{{"id", e}, {"label", e}, {"hint", ""}, {"mute", true}});
      return Json{{"engines", l}, {"engine", engine}, {"mute", mute}, {"restart", false}};
    };
    h.audioEngine = [&](const S &e) { engine = e, say(Json::List{"engine", e}); };
    h.audioMute = [&](bool on) { mute = on, say(Json::List{"mute", on}); };
    h.remote = [] { return Json{{"pad", false}}; };
    h.remotePad = [](bool on) { say(Json::List{"pad", on}); };
    h.extend = WebHost::Extend{[&] { return canExtend; },
      [&](const Json &dev, std::function<void(WebCap::Display)> fn) {
        say(Json::List{"extend", dev["w"], dev["h"]});
        loop.post([&, fn] { canExtend ? fn(ScreenDisplay{"virtual", "", 1920, 0, 800, 600, 1, 60, false, false}) : fn({}); });
      },
      [] { say(Json::List{"extend", "release"}); }};
    h.share = WebHost::Share{[] { return Json{{"on", true}, {"folder", "/x"}}; }, [](bool on) { say(Json::List{"share", on}); }, [](const S &f) { say(Json::List{"share.folder", places::base(f)}); }};
    h.airplay = WebHost::Airplay{[] { return Json{{"on", true}, {"music", "x"}}; }, [](bool on) { say(Json::List{"air", on}); }, [] { say(Json::List{"air.end"}); }, [] { say(Json::List{"air.options"}); },
      [] { say(Json::List{"air.shutdown"}); }, [](const S &c) { return say(Json::List{"air.ctl", c}), c == "next"; }};
    const std::filesystem::path repo = std::filesystem::u8path(argv[4]);
    std::unique_ptr<WebHost> host;
    std::unique_ptr<PcMedia> media;
    const auto it = [&](const S &k) -> Fake * { // cap, cam, mic, scr
      for (const char *w : {"share", "camera", "view", "sound"}) if (const auto f = Fake::all.find(w); f != Fake::all.end()) if (k == (S(w) == "share" ? "cap" : S(w) == "camera" ? "cam" : S(w) == "view" ? "scr" : f->second->kind)) return f->second;
      return nullptr;
    };
    std::thread in([&] {
      for (S l; std::getline(std::cin, l);) loop.post([&, l] {
        Json q;
        if (!Json::parse(l, q)) return loop.stop();
        const S op = q.at(0).s();
        const Json x = q.at(1), y = q.at(2);
        if (op == "cfg") cfg = x;
        else if (op == "screens") screens = x;
        else if (op == "begin") host = std::make_unique<WebHost>(loop, disk, &net, WebHub::Places{std::filesystem::u8path(argv[1]), repo / "web", std::filesystem::u8path(argv[3]), repo / "shared", "linux"}, std::move(h)), host->begin();
        else if (op == "end") host.reset(), say(Json::List{"ended"});
        else if (op == "act") {
          if (!host->act(x.s(), y, [&](const Json &v) { say(Json::List{"did", v}); })) say(Json::List{"did", "unknown"});
        } else if (op == "view") say(Json::List{"view", host->view()});
        else if (op == "pick") { pick.clear(); for (const Json &p : x.list()) pick.push_back(p.s()); }
        else if (op == "programs") { for (const auto &[k, v] : x.map()) programs.set(k, v); }
        else if (op == "canExtend") canExtend = x.yes();
        else if (op == "failSound") failSound = x.yes();
        else if (op == "state") { if (Fake *f = it(x.s())) f->state(y.s()); }
        else if (op == "ice") { if (Fake *f = it(x.s())) f->ice(y); }
        else if (op == "capEnded") { if (Fake *f = it("cap")) f->tell(Json{{"status", "ended"}, {"session", f->session}}); }
        else if (op == "closeWindow") { if (Fake *f = it("scr")) f->tell(Json{{"say", "window"}, {"what", "closed"}}); }
        else if (op == "camera") host->receiver().camera(x);
        else if (op == "media") {
          mh.os = x.s(), mh.dylib = y.yes() ? "x.dylib" : "", mh.change = [&] { say(Json::List{"now", media->state(), media->art()}); };
          media.reset(), media = std::make_unique<PcMedia>(loop, mh), line = nullptr;
        } else if (op == "m.active") media->active(x.yes());
        else if (op == "m.act") media->act(x.s());
        else if (op == "m.poll") media->poll();
        else if (op == "m.position") media->position([](const Json &p) { say(Json::List{"position", p}); });
        else if (op == "m.seek") media->seek(js::number(x));
        else if (op == "m.line") { if (line) line(x.s()); }
        else if (op == "m.gone") { if (streamGone) std::exchange(streamGone, nullptr)(); }
        else if (op == "m.playing") playing = x;
        else if (op == "sync") say(Json::List{"sync"});
      });
      loop.post([&] { loop.stop(); });
    });
    loop.run();
    in.join();
    media.reset(), host.reset();
  }
}
