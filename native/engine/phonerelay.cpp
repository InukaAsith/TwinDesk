// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonerelay.h"
#include "js.h"

namespace td {
namespace {
constexpr int kStart = 15000, kTries = 10;
constexpr size_t kBehind = 4 * 1024 * 1024; // waiting for a viewer: frames between keyframes are dropped, a keyframe asked for
constexpr const char *kGone = "The phone isn’t on this computer any more", *kFar = "This computer can’t be reached from there";

bool panel(double t) { return t == Scrcpy::ExpandNotifications || t == Scrcpy::ExpandSettings || t == Scrcpy::CollapsePanels || t == Scrcpy::Rotate; }
bool pressed(int a) { return a == android::Down || a == android::Up || a == android::Move; }
double share(double v, double of) { return std::max(0.0, std::min(1.0, v / std::max(1.0, of))); }
std::string word(const Json &v) { return js::truthy(v) ? js::str(v) : ""; }
bool hex32(const std::string &s) { return s.size() == 32 && s.find_first_not_of("0123456789abcdef") == std::string::npos; }
std::string chunk(const std::string &b) { // of a body whose length nobody knows
  char n[20];
  std::snprintf(n, sizeof n, "%zx\r\n", b.size());
  return n + b + "\r\n";
}
} // namespace

bool RelayMesh::computer(const std::string &id) const {
  const auto s = session(id);
  return s && s->connected && s->os != "android" && s->os != "ios";
}

RelayNet RelayNet::real(std::shared_ptr<HttpClient> http) {
  struct Held { // cut off when nobody has it any more
    HttpClient::CallPtr call;
    ~Held() { if (call) call->destroy(); }
  };
  struct Posted final : Out {
    HttpClient::CallPtr call;
    bool ready = false, over = false;
    std::string early;
    ~Posted() override { if (call) call->destroy(); }
    void write(std::string b) override {
      if (b.empty() || over) return;
      ready ? call->write(chunk(b)) : void(early += chunk(b));
    }
    size_t waiting() const override { return early.size() + call->waiting(); }
    void finish() override {
      over = true;
      if (ready) call->write("0\r\n\r\n"), call->finish();
      else call->destroy();
    }
  };
  RelayNet n;
  n.get = [http](const RelayMesh::Way &w, const std::string &key, Got g) -> std::shared_ptr<void> {
    const auto h = std::make_shared<Held>();
    h->call = http->request(w.address, w.port, w.fp, "GET", ScreenHost::kPull, {{NativeScreens::kHeader, key}});
    HttpClient::Call &c = *h->call;
    const auto got = std::make_shared<Got>(std::move(g));
    c.onReady = [c = &c] { c->finish(); };
    c.onAnswer = [got](int s) { got->answered(s); };
    c.onData = [got](std::string_view b) { got->data(b); };
    c.onEnd = [got] { got->ended(); };
    c.onClosed = [got, c = std::weak_ptr<HttpClient::Call>(h->call)](const std::string &why) {
      const auto call = c.lock();
      call && call->answered() ? got->ended() : got->never(why);
    };
    return h;
  };
  n.post = [http](const RelayMesh::Way &w, const std::string &key, std::function<void(bool)> over) -> std::shared_ptr<Out> {
    const auto o = std::make_shared<Posted>();
    o->call = http->request(w.address, w.port, w.fp, "POST", NativeScreens::kPath, {{NativeScreens::kHeader, key}, {"Content-Type", "application/octet-stream"}, {"Transfer-Encoding", "chunked"}});
    const std::weak_ptr<Posted> weak = o;
    o->call->onReady = [weak] {
      const auto o = weak.lock();
      if (!o) return;
      o->ready = true, o->call->write(std::exchange(o->early, {}));
    };
    o->call->onEnd = [over] { over(false); };
    o->call->onClosed = [over, c = std::weak_ptr<HttpClient::Call>(o->call)](const std::string &) {
      const auto call = c.lock();
      over(!call || !call->answered());
    };
    return o;
  };
  return n;
}

// ---- the viewer's side ----

RelayScreen::RelayScreen(Clock &clock, NativeScreens &all, const RelayMesh &mesh, const RelayNet &net, std::string host, std::string id, bool android, PhoneViews::ShowHooks h, ShowTo to, std::string secret)
    : Mirrored(all, std::move(secret)), clock_(clock), mesh_(mesh), net_(net), host_(std::move(host)), id_(std::move(id)), android_(android), h_(std::move(h)), to_(std::move(to)) {}
RelayScreen::~RelayScreen() {
  over(), get_.reset();
  for (const int t : {timer_, retry_}) if (t) clock_.cancel(t);
}

void RelayScreen::start(std::function<void(const Scrcpy::Why *)> done) {
  const auto refuse = [&](const char *key) {
    clock_.after(0, [done, key] {
      const Scrcpy::Why w{key, key, Json()};
      done(&w);
    });
  };
  const auto s = mesh_.session(host_);
  if (!s || !s->connected) return refuse(android_ ? "The computer the phone is on isn’t connected" : "The Mac it’s on isn’t connected");
  if (s->ble) return refuse("Screens need Wi-Fi: the phone is connected through Bluetooth");
  const bool pulled = s->way && !s->way->host;
  mesh_.log("[relay] screen of " + id_ + " through " + host_ + ": " + (pulled ? "we fetch it" : "it sends it"));
  live(); // a host that's our guest sends it here
  done_ = std::move(done);
  send(Json{{"t", "ios.screen.want"}, {"on", true}, {"id", id_}, {"key", secret_}, {"pull", pulled}});
  if (pulled) pull(*s->way, 0);
  timer_ = clock_.after(kStart, [this] { timer_ = 0, fail(android_ ? "The phone didn’t answer" : "The iPhone didn’t answer"); });
}

void RelayScreen::pull(const RelayMesh::Way &way, int tries) {
  if (closed_) return;
  const auto n = std::make_shared<int>(0);
  const auto safe = [alive = std::weak_ptr<bool>(alive_)](auto fn) {
    return [alive, fn](auto &&...a) { if (!alive.expired()) fn(a...); };
  };
  RelayNet::Got g;
  g.answered = safe([this, n, way, tries](int status) {
    if (closed_) return;
    if (status == 200) {
      mesh_.log("[relay] screen of " + id_ + ": coming from " + host_);
      *n = stream([this] { clock_.after(0, [got = std::exchange(get_, nullptr)] {}); }); // this may be inside it
      return;
    }
    mesh_.log("[relay] screen of " + id_ + ": " + std::to_string(status) + " from " + host_ + (tries < kTries ? ", again" : ""));
    retry(way, tries, 300); // it takes the request once it has its viewer: asked a moment before it knew of us
  });
  g.data = safe([this, n](std::string_view b) {
    if (!*n || feed(*n, b) || closed_) return;
    clock_.after(0, [got = std::exchange(get_, nullptr)] {});
  });
  g.ended = safe([this, n] { if (*n) end(*n); });
  g.never = safe([this, way, tries](const std::string &why) {
    mesh_.log("[relay] screen of " + id_ + ": " + host_ + " not reached (" + why + ")");
    retry(way, tries, 500);
  });
  get_ = net_.get(way, secret_, std::move(g));
}
void RelayScreen::retry(const RelayMesh::Way &way, int tries, int ms) {
  if (tries < kTries && !closed_) retry_ = clock_.after(ms, [this, way, tries] { retry_ = 0, pull(way, tries + 1); });
}

void RelayScreen::state(const Json &m) {
  if (closed_) return;
  const bool on = js::truthy(m["on"]);
  const std::string &error = m["error"].s();
  mesh_.log("[relay] screen of " + id_ + ": " + (on ? "on" : "off") + (error.empty() ? "" : " (" + js::cut(error, 200) + ")"));
  if (!error.empty() && !on) return fail(js::cut(error, 200));
  if (!on) return shut({"stopped", "", Json()});
  if (timer_) clock_.cancel(std::exchange(timer_, 0));
  if (const auto done = std::exchange(done_, nullptr)) done(nullptr);
}

void RelayScreen::fail(const std::string &key) {
  const Scrcpy::Why w{key, key, Json()};
  const auto done = std::exchange(done_, nullptr);
  const std::weak_ptr<bool> alive = alive_;
  shut(w);
  if (done && !alive.expired()) done(&w);
}
void RelayScreen::shut(const Scrcpy::Why &w) {
  if (std::exchange(closed_, true)) return;
  for (int *t : {&timer_, &retry_}) if (*t) clock_.cancel(std::exchange(*t, 0));
  over();
  if (get_) clock_.after(0, [got = std::exchange(get_, nullptr)] {});
  if (h_.closed) h_.closed(w);
}
void RelayScreen::stop() {
  if (!closed_) send(Json{{"t", "ios.screen.want"}, {"on", false}, {"key", secret_}});
  shut({"stopped", "", Json()});
  if (done_) clock_.after(0, [done = std::exchange(done_, nullptr)] {}); // never answered then; it may be all that keeps this
}

void RelayScreen::input(const char *op, Json more) {
  if (closed_) return;
  Json m{{"t", "ios.input"}, {"id", id_}, {"key", secret_}, {"op", op}};
  for (const auto &[k, v] : more.map()) m.set(k, v);
  send(m);
}
void RelayScreen::touch(int action, int64_t pointer, double x, double y, double w, double h, double, int, int) {
  if (pointer < -2 || (finger_ && *finger_ != pointer && action != android::Down)) return;
  if (!pressed(action) || (action == android::Move && !finger_)) return; // hovering is nothing
  if (action == android::Up) finger_.reset();
  else finger_ = pointer;
  input("touch", Json{{"a", action}, {"x", share(x, w)}, {"y", share(y, h)}});
}
void RelayScreen::scroll(double x, double y, double w, double h, double hs, double vs, int) { input("scroll", Json{{"x", share(x, w)}, {"y", share(y, h)}, {"hs", hs}, {"vs", vs}}); }
void RelayScreen::keyCode(const std::string &code, bool down) { input("key", Json{{"code", js::cut(code, 32)}, {"down", down}}); }
void RelayScreen::button(int keycode) { input("button", Json{{"b", keycode}}); }
void RelayScreen::backOrScreenOn(int action) { if (android_) input("back", Json{{"a", action == android::Up ? 1 : 0}}); }
void RelayScreen::setDisplayPower(bool on) { if (android_) input("power", Json{{"on", on}}); }
void RelayScreen::simple(int what) {
  if (what == Scrcpy::ResetVideo) send(Json{{"t", "ios.screen.want"}, {"on", true}, {"key", secret_}, {"sync", true}});
  else if (android_ && panel(what)) input("simple", Json{{"type", what}});
}

// ---- the host's side ----

ScreenHost::~ScreenHost() {
  for (const V &v : viewers_) if (v->show) v->show->away(v->look);
}
ScreenHost::V ScreenHost::find(const std::string &key) const {
  for (const V &v : viewers_) if (v->key == key) return v;
  return nullptr;
}

bool ScreenHost::message(const Json &m, const std::string &from) {
  const std::string &t = m["t"].s();
  if (t == "ios.screen.want") want(m, from);
  else if (t == "ios.input") input(m, from);
  else if (t == "ios.screen.state") { // for a screen shown here
    if (const auto s = dynamic_cast<RelayScreen *>(all_.find(word(m["key"])))) s->state(m);
  } else return false;
  return true;
}
void ScreenHost::removed(const std::string &peer) {
  for (const V &v : std::vector<V>(viewers_)) if (v->from == peer) end(v);
}

void ScreenHost::state(const Viewer &v, bool on, const std::string &error) const {
  Json m{{"t", "ios.screen.state"}, {"key", v.key}, {"on", on}};
  if (!error.empty()) m.set("error", error);
  mesh_.send(v.from, m);
}

void ScreenHost::want(const Json &m, const std::string &from) {
  const std::string key = word(m["key"]), id = word(m["id"]);
  if (!hex32(key)) return;
  const V was = find(key);
  if (m["on"].is(false)) return void(was && was->from == from ? end(was) : void());
  if (js::truthy(m["sync"])) return void(was && was->from == from && was->show ? was->show->simple(Scrcpy::ResetVideo) : void());
  if (was) return;
  const auto v = std::make_shared<Viewer>();
  v->from = from, v->key = key, v->id = m["id"];
  for (const auto &s : sources_) if (std::string dev = s->find(id); !dev.empty()) {
    v->src = s, v->dev = std::move(dev);
    break;
  }
  if (!v->src) return state(*v, false, kGone);
  viewers_.push_back(v);
  attach(v);
  if (js::truthy(m["pull"]) || !here(v)) return; // they ask for it, see request(); or it ended at once
  const auto s = mesh_.session(from);
  if (!s || !s->way || s->way->host) return end(v, kFar);
  sink(v, net_.post(*s->way, key, [this, alive = std::weak_ptr<bool>(alive_), w = std::weak_ptr<Viewer>(v)](bool never) {
    if (alive.expired()) return;
    if (const V v = w.lock()) end(v, never ? kFar : "");
  }));
}

// The device's session, ours or its window's here: its picture to this viewer. When it ends (the window opened and ours gave way), the one there
// is now, a few times.
void ScreenHost::attach(const V &v) {
  if (v->show) v->show->away(v->look);
  const auto s = v->show ? v->src->current(v->dev) : v->src->use(v->dev);
  if (!s) return end(v, kGone);
  v->show = s;
  SharedShow::Eyes e;
  const std::weak_ptr<Viewer> its = v;
  e.size = [its](uint32_t x, uint32_t y) {
    const V v = its.lock();
    if (!v) return;
    v->size = {x, y};
    if (v->sink) v->sink->write(Packets::size(x, y));
  };
  e.video = [this, its](const Scrcpy::Frame &f) {
    const V v = its.lock();
    if (!v) return;
    if (f.config) v->config = f.data;
    frame(*v, f);
  };
  e.closed = [this, its](const Scrcpy::Why &why) { if (const V v = its.lock()) closed(v, why); };
  v->look = s->look(std::move(e));
}
void ScreenHost::closed(const V &v, const Scrcpy::Why &w) {
  if (!here(v)) return;
  if (++v->lost > 3) return end(v, !w.text.empty() && w.text != "stopped" ? js::cut(w.text, 200) : "The connection to the phone ended");
  clock_.after(500, [this, alive = std::weak_ptr<bool>(alive_), v] {
    if (alive.expired() || !here(v)) return;
    attach(v);
    if (here(v)) v->waitKey = true, v->show->simple(Scrcpy::ResetVideo);
  });
}

int ScreenHost::asked(const std::string &method, const std::string &key) const {
  const V v = find(key);
  return method == "GET" && v && !v->sink ? 200 : 403;
}
void ScreenHost::open(const std::string &key, std::shared_ptr<RelayNet::Out> out) {
  if (const V v = find(key); v && !v->sink) sink(v, std::move(out));
}
void ScreenHost::over(const std::string &key) {
  if (const V v = find(key)) end(v);
}
bool ScreenHost::request(const HttpServer::AskedPtr &a) {
  struct Sent final : RelayNet::Out {
    std::weak_ptr<HttpServer::Asked> a;
    ~Sent() override { if (const auto x = a.lock(); x && !done) x->destroy(); }
    void write(std::string b) override { if (const auto x = a.lock(); x && !b.empty()) x->write(chunk(b)); }
    size_t waiting() const override {
      const auto x = a.lock();
      return x ? x->waiting() : 0;
    }
    void finish() override {
      done = true;
      if (const auto x = a.lock()) x->write("0\r\n\r\n"), x->finish();
    }
    bool done = false;
  };
  if (a->request.path.compare(0, std::strlen(kPull), kPull)) return false;
  const std::string *h = a->request.header(NativeScreens::kHeader), key = h ? *h : "";
  if (asked(a->request.method, key) != 200) return a->answer(403), true;
  const auto out = std::make_shared<Sent>();
  out->a = a;
  a->idle(0); // a screen nothing moves on says nothing
  a->start(200, "Content-Type: application/octet-stream\r\nTransfer-Encoding: chunked\r\n"), a->write("");
  a->onClosed = [this, key, alive = std::weak_ptr<bool>(alive_)](const std::string &) { if (!alive.expired()) over(key); };
  open(key, out);
  return true;
}

// The picture's way is there: what it is so far, then a keyframe.
void ScreenHost::sink(const V &v, std::shared_ptr<RelayNet::Out> out) {
  if (!here(v)) return;
  v->sink = std::move(out);
  if (const Size z = sizeOf(*v)) v->sink->write(Packets::size(z->first, z->second));
  // An iPhone says them once, at its stream's start: one that ran already says them no more.
  const std::string &config = v->config.empty() ? v->show->config() : v->config;
  if (!config.empty()) {
    Scrcpy::Frame f;
    f.config = true, f.data = config;
    v->sink->write(Packets::packet(f));
  }
  v->show->simple(Scrcpy::ResetVideo);
  v->waitKey = true;
  state(*v, true);
}
void ScreenHost::frame(Viewer &v, const Scrcpy::Frame &f) {
  if (!v.sink) return;
  if (f.config) return v.sink->write(Packets::packet(f));
  if (v.sink->waiting() > kBehind && !f.key) { // a slow way: what's between waits for the next keyframe, it doesn't queue up
    if (!std::exchange(v.behind, true)) v.show->simple(Scrcpy::ResetVideo);
    return;
  }
  if (v.waitKey && !f.key) return;
  v.waitKey = v.behind = false;
  v.sink->write(Packets::packet(f));
}

void ScreenHost::end(const V &its, const std::string &error) {
  const V v = its;
  if (!here(v)) return;
  viewers_.erase(std::find(viewers_.begin(), viewers_.end(), v));
  if (v->show) v->show->away(v->look);
  if (const auto out = std::exchange(v->sink, nullptr)) out->finish(), clock_.after(0, [out] {}); // this may be inside it
  state(*v, false, error);
  if (std::none_of(viewers_.begin(), viewers_.end(), [&](const V &x) { return x->src == v->src && x->dev == v->dev; })) v->src->done(v->dev);
}

void ScreenHost::input(const Json &m, const std::string &from) {
  const V v = find(word(m["key"]));
  if (!v || v->from != from || !v->show) return;
  SharedShow &s = *v->show;
  const auto at = [](const Json &x) { return x.kind() == Json::Number && std::isfinite(x.num()) ? std::max(0.0, std::min(1.0, x.num())) : 0; };
  const auto number = [](const Json &x) { return std::isfinite(x.num()) ? x.num() : 0; };
  Json o = m;
  o.set("x", at(m["x"])), o.set("y", at(m["y"]));
  if (v->src->input) return v->src->input(s, v->dev, o, sizeOf(*v));
  const std::string &op = m["op"].s();
  const double x = o["x"].num(), y = o["y"].num();
  if (op == "touch") {
    const Json &a = m["a"];
    if (a.is(0) || a.is(1) || a.is(2)) s.touch(a.i(), -1, x, y, 1, 1);
  } else if (op == "scroll") s.scroll(x, y, 1, 1, number(m["hs"]), number(m["vs"]));
  else if (op == "key") {
    if (m["code"].kind() == Json::String && js::length(m["code"].s()) <= 32) s.keyCode(m["code"].s(), js::truthy(m["down"]));
  } else if (op == "button") s.button(int(std::trunc(std::max(-2e9, std::min(2e9, number(m["b"]))))));
}

} // namespace td
