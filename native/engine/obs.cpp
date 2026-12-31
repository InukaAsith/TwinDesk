// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "obs.h"
#include "crypto.h"
#include "js.h"
#include <openssl/sha.h>

namespace td {
namespace {
const std::string kOff = "OBS isn’t running, or its WebSocket server is off (OBS › Tools › WebSocket Server Settings)",
                  kAuth = "OBS asked for a password: set it on this computer’s Deck page, under OBS Studio", kName = "No scene or source set for this tile";
constexpr size_t kMost = 16 * 1024 * 1024, kHead = 16 * 1024;

std::string sha1(const std::string &s) {
  std::string o(SHA_DIGEST_LENGTH, 0);
  SHA1(reinterpret_cast<const unsigned char *>(s.data()), s.size(), reinterpret_cast<unsigned char *>(o.data()));
  return o;
}
std::string name(const Json &v) { return js::cut(v.s(), 120); }
Json names(const Json &l, const char *k) {
  Json::List o;
  for (const Json &x : l.list()) if (x[k].kind() == Json::String && o.size() < 100) o.push_back(name(x[k]));
  return o;
}
} // namespace

struct Obs::Line {
  std::shared_ptr<Wire> wire;
  std::unique_ptr<Frames> frames;
  std::string head, pass, key;
  bool open = false, ready = false, over = false;
  int timer = 0, code = 1006;
  std::vector<Reply> waiting; // for it to be ready
};

Obs::~Obs() {
  loop_.cancel(idle_);
  for (auto &[k, a] : asked_) loop_.cancel(a.timer);
  if (line_) line_->over = true, loop_.cancel(line_->timer), line_->wire->destroy();
}

std::string Obs::auth(const std::string &pass, const std::string &salt, const std::string &challenge) {
  return js::base64(sha256(js::base64(sha256(pass + salt)) + challenge));
}

void Obs::connect(Reply ready) {
  if (line_) return line_->ready ? ready("", Json()) : line_->waiting.push_back(std::move(ready));
  const Config c = config_();
  const auto l = std::make_shared<Line>();
  l->pass = c.pass, l->key = js::base64(unhex(randomHex(16)));
  l->waiting.push_back(std::move(ready));
  const int port = c.port > 0 && c.port < 65536 ? c.port : 4455;
  l->wire = Wire::dial(loop_, nullptr, "127.0.0.1", port, false);
  line_ = l;
  const std::weak_ptr<Line> me = l;
  l->timer = loop_.after(l->wire->error.empty() ? timeoutMs_ : 0, [this, me] {
    if (const auto s = me.lock()) s->timer = 0, failed(s, kOff);
  });
  if (!l->wire->error.empty()) return;
  Frames::Out out;
  out.message = [this, me](std::string &&m, bool) { if (const auto s = me.lock(); s && !s->over) message(s, m); };
  out.ping = [me](std::string &&m) { if (const auto s = me.lock()) s->wire->write(Frames::frame(10, m, true)); };
  out.pong = [](std::string &&) {};
  out.close = [me](int code, std::string &&) {
    const auto s = me.lock();
    if (!s) return;
    s->code = code;
    s->wire->write(Frames::frame(8, code == 1005 ? std::string() : std::string{char(code >> 8), char(code)}, true)), s->wire->end();
  };
  out.bad = [me](int, const std::string &) { if (const auto s = me.lock()) s->wire->end(); };
  l->frames = std::make_unique<Frames>(false, kMost, std::move(out));
  l->wire->onOpen = [me, port] {
    if (const auto s = me.lock()) s->wire->write("GET / HTTP/1.1\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: " + s->key + "\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Protocol: obswebsocket.json\r\nHost: 127.0.0.1:" + std::to_string(port) + "\r\n\r\n");
  };
  l->wire->onData = [me](std::string_view b) {
    const auto s = me.lock();
    if (!s || s->over) return;
    if (s->open) return s->frames->feed(b);
    s->head += b;
    const size_t end = s->head.find("\r\n\r\n");
    if (end == std::string::npos) return s->head.size() > kHead ? s->wire->end() : void();
    const std::string rest = s->head.substr(end + 4), top = s->head.substr(0, end + 2);
    // Only another program that speaks this would say it: its answer to our key, and the kind of messages asked for.
    if (top.compare(0, 12, "HTTP/1.1 101") || top.find(js::base64(sha1(s->key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))) == std::string::npos || top.find("obswebsocket.json") == std::string::npos) return s->wire->end();
    s->open = true, s->head.clear();
    s->frames->feed(rest);
  };
  l->wire->onClose = [this, me](const std::string &) { if (const auto s = me.lock(); s && !s->over) gone(s, s->code); };
  l->wire->start();
}

void Obs::message(const std::shared_ptr<Line> &l, const std::string &text) {
  Json m;
  if (!Json::parse(text, m)) return;
  const Json &d = m["d"];
  const auto say = [&](Json v) { l->wire->write(Frames::frame(1, v.text(), true)); };
  if (m["op"].kind() != Json::Number) return;
  if (m["op"].num() == 0) {
    const Json &auth = d["authentication"];
    if (js::truthy(auth) && l->pass.empty()) return failed(l, kAuth);
    Json o{{"rpcVersion", 1}, {"eventSubscriptions", 0}};
    if (js::truthy(auth)) o.set("authentication", Obs::auth(l->pass, js::str(auth["salt"]), js::str(auth["challenge"])));
    say(Json{{"op", 1}, {"d", o}});
  } else if (m["op"].num() == 2) {
    if (std::exchange(l->ready, true)) return;
    loop_.cancel(std::exchange(l->timer, 0));
    for (const Reply &r : std::exchange(l->waiting, {})) r("", Json());
  } else if (m["op"].num() == 7 && js::truthy(d)) {
    const auto a = asked_.find(d["requestId"].s());
    if (a == asked_.end()) return;
    const Reply done = std::move(a->second.done);
    loop_.cancel(a->second.timer), asked_.erase(a);
    const Json &st = d["requestStatus"];
    if (js::truthy(st["result"])) return done("", js::truthy(d["responseData"]) ? d["responseData"] : Json(std::initializer_list<std::pair<std::string, Json>>{}));
    done(js::truthy(st["comment"]) ? js::str(st["comment"]) : "OBS said no (" + (st.has("code") ? js::str(st["code"]) : "undefined") + ")", Json());
  }
}

void Obs::failed(const std::shared_ptr<Line> &l, const std::string &why) {
  if (line_ == l) close();
  for (const Reply &r : std::exchange(l->waiting, {})) r(why, Json());
}
void Obs::gone(const std::shared_ptr<Line> &l, int code) {
  if (std::exchange(l->over, true)) return;
  const auto keep = l;
  loop_.cancel(std::exchange(l->timer, 0));
  const bool ours = line_ == l;
  if (ours) line_ = nullptr;
  const auto waiting = std::exchange(l->waiting, {});
  const auto asked = ours ? std::exchange(asked_, {}) : std::map<std::string, Asked>();
  for (auto &[k, a] : asked) loop_.cancel(a.timer);
  for (const Reply &r : waiting) r(code == 4009 ? kAuth : kOff, Json());
  for (auto &[k, a] : asked) a.done(kOff, Json());
}

void Obs::request(const char *type, Json data, Reply done) {
  connect([this, type, data = std::move(data), done = std::move(done)](const std::string &why, const Json &) {
    if (!why.empty()) return done(why, Json());
    send(type, data, done);
  });
}
void Obs::send(const char *type, Json data, Reply done) {
  if (!line_ || !line_->ready) return done(kOff, Json());
  loop_.cancel(idle_);
  idle_ = loop_.after(idleMs_, [this] { idle_ = 0, close(); });
  const std::string id = std::to_string(++seq_);
  asked_[id] = {std::move(done), loop_.after(timeoutMs_, [this, id] {
                  const auto a = asked_.find(id);
                  if (a == asked_.end()) return;
                  const Reply r = std::move(a->second.done);
                  asked_.erase(a), r(kOff, Json());
                })};
  Json d{{"requestType", type}, {"requestId", id}};
  if (js::truthy(data)) d.set("requestData", std::move(data));
  line_->wire->write(Frames::frame(1, Json{{"op", 6}, {"d", d}}.text(), true));
}

void Obs::run(const std::string &what, const std::string &to, Reply done) {
  static const std::map<std::string, const char *> req = {{"record", "ToggleRecord"}, {"pause", "ToggleRecordPause"}, {"stream", "ToggleStream"}, {"replay", "SaveReplayBuffer"}, {"vcam", "ToggleVirtualCam"}, {"scene", "SetCurrentProgramScene"}, {"mute", "ToggleInputMute"}};
  const auto r = req.find(what);
  if (r == req.end()) return done("Not an OBS action", Json());
  const bool scene = what == "scene", named = scene || what == "mute";
  if (named && to.empty()) return done(kName, Json());
  request(r->second, named ? Json{{scene ? "sceneName" : "inputName", to}} : Json(), std::move(done));
}

void Obs::state(Reply done) {
  struct All {
    size_t left = 5;
    Json got[5];
  };
  static const char *const ask[] = {"GetRecordStatus", "GetStreamStatus", "GetSceneList", "GetInputList", "GetVirtualCamStatus"};
  const auto all = std::make_shared<All>();
  for (size_t k = 0; k < 5; k++) request(ask[k], Json(), [all, k, done](const std::string &why, const Json &v) {
    if (!all->left) return;
    if (!why.empty() && k != 4) return all->left = 0, done("", Json{{"on", false}, {"why", why}}); // an OBS without the virtual camera has no answer to that
    all->got[k] = v;
    if (--all->left) return;
    const Json &rec = all->got[0], &str = all->got[1], &scenes = all->got[2], &inputs = all->got[3], &vcam = all->got[4];
    Json l = names(scenes["scenes"], "sceneName");
    Json::List up(l.list().rbegin(), l.list().rend()); // OBS lists them bottom first
    done("", Json{{"on", true}, {"record", js::truthy(rec["outputActive"])}, {"paused", js::truthy(rec["outputPaused"])}, {"stream", js::truthy(str["outputActive"])}, {"vcam", js::truthy(vcam["outputActive"])},
                 {"scene", name(scenes["currentProgramSceneName"])}, {"scenes", std::move(up)}, {"inputs", names(inputs["inputs"], "inputName")}});
  });
}

// Its goodbye goes out; what was still asked hears it's off, soon.
void Obs::close() {
  loop_.cancel(std::exchange(idle_, 0));
  const auto l = std::exchange(line_, nullptr);
  if (!l) return;
  loop_.cancel(std::exchange(l->timer, 0));
  if (l->open) l->wire->write(Frames::frame(8, {}, true));
  l->over = true;
  l->wire->error.empty() ? l->wire->end() : l->wire->destroy();
  loop_.after(2000, [l] { l->wire->destroy(); }); // kept until its goodbye is out
  const auto asked = std::make_shared<std::map<std::string, Asked>>(std::exchange(asked_, {}));
  for (auto &[k, a] : *asked) loop_.cancel(a.timer);
  if (!asked->empty()) loop_.after(0, [asked] { for (auto &[k, a] : *asked) a.done(kOff, Json()); });
}

} // namespace td
