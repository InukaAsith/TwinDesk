// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "androidrelay.h"
#include "js.h"

namespace td {
namespace {
constexpr int kIdle = 15000; // unwatched this long: closed. A window opened again soon takes it
constexpr int kAdb = 30000, kPoll = 500;

bool named(const std::string &id) {
  return id.size() >= 8 && id.size() <= 128 && std::all_of(id.begin(), id.end(), [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c == '-'; });
}
std::string names(const Json &l) {
  std::string o;
  for (const Json &p : l.list()) o += (o.empty() ? "" : ", ") + (p["name"] ? p["name"].s() : p["id"].s());
  return o.empty() ? "none" : o;
}
template <class T> auto at(T &l, const std::string &id) {
  return std::find_if(l.begin(), l.end(), [&](const auto &x) { return x.first == id; });
}
} // namespace

// Its screen as soon as adb is up for it.
class AndroidRelay::Screen final : public SharedShow {
public:
  Screen(Clock &clock, Phone p, std::function<void(const std::string &)> log) : SharedShow({}, {}), clock_(clock), p_(std::move(p)), log_(std::move(log)), since_(clock.now()) {
    p_.hold(true);
    wait();
  }
  ~Screen() override { stop(); }
  void start(std::function<void(const Scrcpy::Why *)>) override {}
  void stop() override { over({"stopped", "", Json()}); }

  void touch(int a, int64_t p, double x, double y, double w, double h, double pr = 1, int ab = 0, int bs = 0) override { if (on()) s_->touch(a, p, x, y, w, h, pr, ab, bs); }
  void mouse(int a, double x, double y, double w, double h, int ab, int bs) override { if (on()) s_->mouse(a, x, y, w, h, ab, bs); }
  void scroll(double x, double y, double w, double h, double hs, double vs, int bs = 0) override { if (on()) s_->scroll(x, y, w, h, hs, vs, bs); }
  void key(int a, double k, double m = 0, const std::string &t = "") override { if (on()) s_->key(a, k, m, t); }
  void press(int a, int k, int m, int r) override { if (on()) s_->press(a, k, m, r); }
  void button(int k) override { if (on()) s_->button(k); }
  void backOrScreenOn(int a) override { if (on()) s_->backOrScreenOn(a); }
  void setDisplayPower(bool x) override { if (on()) s_->setDisplayPower(x); }
  void simple(int what) override { if (on()) s_->simple(what); }
  void text(const std::string &t) override { if (on()) s_->text(t); }
  void uhidCreate(int, int, int, const std::string &, const std::string &) override {}
  void uhidInput(int, const std::string &) override {}

private:
  bool on() const { return s_ && !s_->closed(); }
  void wait() {
    if (closed()) return;
    if (p_.ready()) return begin();
    if (clock_.now() - since_ > kAdb) {
      const std::string why = p_.why();
      return over({why.empty() ? "Wireless debugging on the phone isn’t ready" : why, "", Json()});
    }
    timer_ = clock_.after(kPoll, [this] { timer_ = 0, wait(); });
  }
  void begin() {
    PhoneViews::ShowHooks h;
    h.size = safe([this](uint32_t w, uint32_t t) { sized(w, t); });
    h.closed = safe([this](const Scrcpy::Why &w) { over(w); });
    ShowTo to;
    to.video = safe([this](Scrcpy::Frame &&f) { framed(std::move(f)); });
    to.log = log_;
    s_ = p_.open(std::move(h), std::move(to));
    s_->start(safe([this](const Scrcpy::Why *e) {
      if (!e) return log_("[relay] " + p_.name + ": its screen goes to the mesh");
      log_("[relay] " + p_.name + ": " + e->text);
      over({e->text, "", Json()});
    }));
  }
  void over(const Scrcpy::Why &w) {
    if (std::exchange(over_, true)) return;
    if (timer_) clock_.cancel(std::exchange(timer_, 0));
    p_.hold(false);
    if (const auto s = std::exchange(s_, nullptr)) {
      if (!s->closed()) s->stop();
      clock_.after(0, [s] {}); // this may be inside it
    }
    log_("[relay] " + p_.name + ": its screen for the mesh ended (" + w.text + ")");
    shut(w);
  }
  Clock &clock_;
  const Phone p_;
  const std::function<void(const std::string &)> log_;
  const int64_t since_;
  std::shared_ptr<PhoneShow> s_;
  int timer_ = 0;
  bool over_ = false;
};

AndroidRelay::AndroidRelay(Clock &clock, const RelayMesh &mesh, ScreenHost &host, std::function<std::vector<Phone>()> phones, std::function<void()> change)
    : clock_(clock), mesh_(mesh), phones_(std::move(phones)), change_(std::move(change)) {
  ScreenHost::Source s; // the host goes before this does
  s.find = [this](const std::string &id) {
    const auto l = ours();
    return std::any_of(l.begin(), l.end(), [&](const Phone &p) { return p.id == id; }) ? id : "";
  };
  s.use = [this](const std::string &id) -> std::shared_ptr<SharedShow> {
    const auto show = session(id);
    const auto o = at(own_, id);
    if (o == own_.end()) return nullptr;
    o->second->watched++;
    clock_.cancel(std::exchange(o->second->idle, 0));
    return show;
  };
  s.current = [this](const std::string &id) { return session(id); };
  s.done = [this](const std::string &id) { done(id); };
  s.input = [this](SharedShow &show, const std::string &id, const Json &m, const ScreenHost::Size &z) { input(show, id, m, z); };
  host.add(std::move(s));
}
AndroidRelay::~AndroidRelay() {
  for (const auto &o : own_) clock_.cancel(o.second->idle);
}

std::vector<AndroidRelay::Phone> AndroidRelay::ours() const {
  std::vector<Phone> l;
  for (Phone &p : phones_()) if (named(p.id)) l.push_back(std::move(p));
  return l;
}

void AndroidRelay::refresh() {
  Json l = Json::List{};
  for (const Phone &p : ours()) l.push(Json{{"id", p.id}, {"name", js::cut(p.name, 80)}});
  if (l.text() == mine_.text()) return;
  mine_ = l;
  mesh_.log("[relay] our Android screens for the mesh: " + names(l));
  for (const auto &id : mesh_.connected()) welcome(id);
  for (const auto &o : std::vector<std::pair<std::string, std::shared_ptr<Own>>>(own_)) // one that's no longer here: its session goes
    if (std::none_of(l.list().begin(), l.list().end(), [&](const Json &p) { return p["id"].is(o.first); })) drop(o.first);
}
void AndroidRelay::welcome(const std::string &id) {
  if (mesh_.computer(id)) mesh_.send(id, Json{{"t", "phone.screens"}, {"phones", mine_}});
}
void AndroidRelay::closed(const std::string &id) {
  const auto x = at(theirs_, id);
  if (x != theirs_.end()) theirs_.erase(x), change_();
}
bool AndroidRelay::message(const Json &m, const std::string &from) {
  if (!m["t"].is("phone.screens")) return false;
  Json l = Json::List{};
  size_t n = 0;
  for (const Json &p : m["phones"].list()) {
    if (++n > 20) break;
    if (p["id"].kind() == Json::String && named(p["id"].s())) l.push(Json{{"id", p["id"]}, {"name", js::cut(js::truthy(p["name"]) ? js::str(p["name"]) : "", 80)}});
  }
  const auto x = at(theirs_, from);
  if (l.text() == (x == theirs_.end() ? "[]" : x->second.text())) return true;
  x == theirs_.end() ? void(theirs_.emplace_back(from, l)) : void(x->second = l);
  mesh_.log("[relay] Android screens of " + from + ": " + names(l));
  return change_(), true;
}

// ---- ours, for the others ----

std::shared_ptr<SharedShow> AndroidRelay::session(const std::string &id) {
  auto o = at(own_, id);
  if (o != own_.end() && o->second->show && !o->second->show->closed()) return o->second->show;
  const auto l = ours();
  const auto p = std::find_if(l.begin(), l.end(), [&](const Phone &p) { return p.id == id; });
  if (p == l.end()) return nullptr;
  if (o == own_.end()) o = own_.insert(own_.end(), {id, std::make_shared<Own>()});
  const auto own = o->second;
  Phone x = *p;
  if (x.name.empty()) x.name = id;
  if (own->show) clock_.after(0, [old = own->show] {}); // this may be inside it
  own->show = std::make_shared<Screen>(clock_, std::move(x), mesh_.log);
  return own->show;
}
void AndroidRelay::drop(const std::string &id) {
  const auto x = at(own_, id);
  if (x == own_.end()) return;
  const auto o = x->second;
  own_.erase(x), clock_.cancel(o->idle);
  if (o->show) o->show->stop(), clock_.after(0, [o] {});
}
void AndroidRelay::done(const std::string &id) {
  const auto x = at(own_, id);
  if (x == own_.end() || --x->second->watched > 0) return;
  Own &o = *x->second;
  o.watched = 0, o.keys.clear();
  clock_.cancel(o.idle);
  o.idle = clock_.after(kIdle, [this, id] { drop(id); });
}

// 0…1 of the picture is its pixels: scrcpy takes a touch only on the size it sends. Keys go by their place.
void AndroidRelay::input(SharedShow &s, const std::string &id, const Json &m, const ScreenHost::Size &z) {
  const std::string &op = m["op"].s();
  const Json &a = m["a"];
  const auto number = [](const Json &x) { return std::isfinite(x.num()) ? x.num() : 0; };
  const double w = z ? z->first : 0, h = z ? z->second : 0, x = std::floor(m["x"].num() * w + 0.5), y = std::floor(m["y"].num() * h + 0.5);
  if (op == "touch") {
    if (z && (a.is(0) || a.is(1) || a.is(2))) s.touch(a.i(), -2, x, y, w, h, a.is(1) ? 0 : 1);
  } else if (op == "scroll") {
    if (z) s.scroll(x, y, w, h, number(m["hs"]), number(m["vs"]));
  } else if (op == "key") {
    const auto o = at(own_, id);
    if (m["code"].kind() != Json::String || js::length(m["code"].s()) > 32 || o == own_.end()) return;
    const auto e = o->second->keys.event(m["code"].s(), js::truthy(m["down"]));
    if (e.keycode) s.key(js::truthy(m["down"]) ? android::Down : android::Up, e.keycode, e.meta);
  } else if (op == "button") s.button(int(std::trunc(std::max(-2e9, std::min(2e9, number(m["b"]))))));
  else if (op == "back") s.backOrScreenOn(a.is(1) ? android::Up : android::Down);
  else if (op == "power") s.setDisplayPower(js::truthy(m["on"]));
  else if (op == "simple") {
    for (const int t : {Scrcpy::ExpandNotifications, Scrcpy::ExpandSettings, Scrcpy::CollapsePanels, Scrcpy::Rotate}) if (m["type"].is(t)) s.simple(t);
  }
}

// ---- theirs, for us ----

Json AndroidRelay::cableFor(const std::string &phone) const {
  for (const auto &[at, l] : theirs_)
    if (at != mesh_.self && mesh_.computer(at) && std::any_of(l.list().begin(), l.list().end(), [&](const Json &p) { return p["id"].is(phone); }))
      return Json{{"relay", Json{{"host", at}, {"id", phone}, {"os", "android"}}}};
  return Json();
}
Json AndroidRelay::screens() const {
  Json o = Json::List{};
  for (const auto &[at, l] : theirs_) {
    if (!mesh_.computer(at)) continue;
    for (const Json &p : l.list())
      if (std::none_of(o.list().begin(), o.list().end(), [&](const Json &x) { return x["id"].is(p["id"].s()); })) o.push(Json{{"id", p["id"]}, {"name", p["name"]}, {"os", "android"}});
  }
  return o;
}

} // namespace td
