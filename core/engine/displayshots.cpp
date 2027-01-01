// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "displayshots.h"
#include "js.h"

namespace td {
using spaces::Who;
namespace {
const Json kNothing(std::initializer_list<std::pair<std::string, Json>>{});
bool digits(const std::string &s, size_t most) { return !s.empty() && s.size() <= most && s.find_first_not_of("0123456789") == std::string::npos; }
bool within(const Json &v, double low, double high) { return v.kind() == Json::Number && std::trunc(v.num()) == v.num() && v.num() >= low && v.num() <= high; }
bool same(const Json &a, const Json &b) { return a.kind() == b.kind() && a.num() == b.num() && a.s() == b.s(); }
std::string key(const std::string &display, const std::string &space) { return display + "\n" + space; }
std::string key(const Json &t) { return key(t["displayId"].s(), t["spaceId"].s()); }
bool permits(const Json &catalog, const std::string &id) {
  const auto &l = catalog["displays"].list();
  return std::any_of(l.begin(), l.end(), [&](const Json &d) { return d.kind() == Json::Object && d.has("id") && js::str(d["id"]) == id; });
}
bool hidden(const Json &look) { return look["overview"].is("hidden"); } // read anew: neither shown nor unknown
bool open(const Json &locked) { return locked.kind() == Json::Bool && !locked.yes(); }
} // namespace

namespace preview {
bool liveConn(const Who &c) { return c && c->authed && !c->released && c->ws && c->open; }
Who outbound(const std::shared_ptr<spaces::Session> &s) {
  if (!s || !s->connected) return nullptr;
  return s->linkUp ? s->link : s->hostUp ? s->ctx : nullptr;
}
Json askEpoch(const Json &v) { return within(v, 1, double(0xffffffffffff)) ? v : Json(); }
bool authorizeWant(const Who &bound, const Who &inbound) { return liveConn(bound) && inbound == bound; }

Json currentTargets(const Json &catalog) {
  Json o = Json::List{};
  for (const Json &d : catalog["displays"].list()) {
    const Json &id = d["id"], &n = d["current"];
    if (id.kind() != Json::String || !digits(id.s(), 10) || id.s() == "0" || !within(n, 0, 1e6)) continue;
    const Json &space = d["spaces"].at(size_t(n.num()));
    if (space.kind() != Json::String || !digits(space.s(), 20) || space.s() == "0") continue;
    if (std::any_of(o.list().begin(), o.list().end(), [&](const Json &t) { return t["displayId"].s() == id.s(); })) continue;
    o.push(Json{{"displayId", id}, {"spaceId", space}});
    if (o.list().size() >= 8) break;
  }
  return o;
}

std::string currentSpaceId(const Json &look, const std::string &display) {
  std::string found;
  bool seen = false;
  for (const Json &d : look["displays"].list()) {
    if (d["cgId"].kind() == Json::Null || js::str(d["cgId"]) != display) continue;
    if (std::exchange(seen, true)) return "";
    const std::string current = d["current"].kind() == Json::Null ? "" : js::str(d["current"]);
    const auto &l = d["spaces"].list();
    if (!digits(current, 20) || current == "0" || std::none_of(l.begin(), l.end(), [&](const Json &x) { return js::str(x) == current; })) return "";
    found = current;
  }
  return found;
}

static const Shot *of(const std::vector<Shot> &l, const Json &t) {
  const auto x = std::find_if(l.begin(), l.end(), [k = key(t)](const Shot &s) { return s.key == k; });
  return x == l.end() ? nullptr : &*x;
}
Json choose(const Json &targets, const std::vector<Shot> &shots, int64_t now, bool gapOk) {
  if (!gapOk) return {};
  for (const Json &t : targets.list()) if (!of(shots, t)) return t;
  Json best;
  int64_t at = 0;
  for (const Json &t : targets.list()) if (const Shot *s = of(shots, t); now - s->at >= kRefresh && (best.kind() == Json::Null || s->at < at)) best = t, at = s->at;
  return best;
}
std::optional<int64_t> dueIn(const Json &targets, const std::vector<Shot> &shots, int64_t now) {
  std::optional<int64_t> o;
  for (const Json &t : targets.list()) {
    const Shot *s = of(shots, t);
    const int64_t left = s ? std::max<int64_t>(0, kRefresh - (now - s->at)) : 0;
    o = o ? std::min(*o, left) : left;
  }
  return o;
}

std::string decodeJpeg(const Json &v) {
  const std::string &s = v.s();
  if (s.empty() || s.size() > kMaxBytes * 2) return "";
  const size_t end = s.find_first_not_of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/");
  if (end == 0 || (end != std::string::npos && (s.size() - end > 2 || s.find_first_not_of('=', end) != std::string::npos))) return "";
  const std::string b = js::unbase64(s);
  return b.size() < 4 || b.size() > kMaxBytes ? "" : b;
}
bool acceptJpeg(const std::string &b, const Json &w, const Json &h) {
  return b.size() >= 4 && b.size() <= kMaxBytes && !b.compare(0, 2, "\xff\xd8") && !b.compare(b.size() - 2, 2, "\xff\xd9") && within(w, 1, kMaxEdge) && within(h, 1, kMaxEdge);
}
} // namespace preview

using namespace preview;

struct DisplayShots::Pass {
  int64_t epoch = 0, ticket = 0;
  Sample s;
  B bag;
  Json targets, want;
};

DisplayShots::~DisplayShots() { clock_.cancel(timer_), clock_.cancel(wait_); }

// Another socket is another viewer: what the last one had isn't passed on. The same with a new number is the sheet opened
// again: what's on its way is dropped, what was kept stays.
void DisplayShots::watch(const Who &conn, const Json &epoch) {
  const Json n = askEpoch(epoch);
  if (n.kind() == Json::Null) return;
  if (!liveConn(conn)) return cancel(true);
  const Watch w{conn, conn->ws, n.num()};
  const auto one = [&](const std::optional<Watch> &x) { return x && x->conn == conn && x->ws == w.ws; };
  if (one(watched_) && watched_->epoch == w.epoch) return kick();
  if (one(last_) && w.epoch <= last_->epoch) return;
  if (watched_) cancel(!one(watched_));
  ask_ = n, watched_ = last_ = w;
  kick();
}

void DisplayShots::cancel(bool session) {
  if (!watched_ && !session) return;
  if (!watched_ && !stored()) return void(ask_ = Json());
  const Json n = ask_;
  fence();
  watched_.reset();
  if (!session) return; // its number stays: a clearing later still names that sheet
  for (const auto &[c, b] : std::vector(bags_)) clear(c, c ? c->ws : nullptr, b, n);
  ask_ = Json();
}

void DisplayShots::kick() {
  if (running_) return void(again_ = true);
  running_ = true, again_ = false;
  pass();
}
void DisplayShots::over(const P &) {
  if (std::exchange(again_, false)) return pass();
  running_ = false;
}

std::optional<DisplayShots::Sample> DisplayShots::sample() const {
  auto s = on_.sample();
  if (s) s->ws = s->conn ? s->conn->ws : nullptr;
  return s;
}
DisplayShots::B DisplayShots::bag(const Who &c) {
  for (const auto &x : bags_) if (x.first == c) return x.second;
  const B b = std::make_shared<Bag>();
  bags_.emplace_back(c, b);
  if (bags_.size() > kMaxBags) bags_.erase(bags_.begin());
  return b;
}
bool DisplayShots::watching(const Sample &s) const { return watched_ && s.conn && s.conn == watched_->conn && s.ws == watched_->ws && s.conn->ws == watched_->ws && liveConn(s.conn); }
bool DisplayShots::same(const Sample &a, const std::optional<Sample> &b) const {
  return b && watching(*b) && b->conn == a.conn && b->ws == a.ws && b->conn->ws == a.ws && td::same(b->capture, a.capture) && td::same(b->viewGen, a.viewGen) && b->sharing && b->input;
}
bool DisplayShots::stored() const { return std::any_of(bags_.begin(), bags_.end(), [](const auto &x) { return x.second->sent || !x.second->shots.empty(); }); }
void DisplayShots::fence() {
  ticket_++, epoch_++;
  clock_.cancel(std::exchange(timer_, 0));
  if (on_.cancelShot) on_.cancelShot();
}
void DisplayShots::endSession(const Sample &s, const B &b) {
  if (!watched_ && !b->sent && b->shots.empty()) return;
  const Json n = ask_;
  fence();
  watched_.reset();
  clear(s.conn, s.ws, b, n);
  ask_ = Json();
}
void DisplayShots::clear(const Who &conn, const void *ws, const B &b, const Json &ask) {
  if (!b->sent && b->shots.empty()) return;
  b->shots.clear(), b->bytes = 0, b->sent = false;
  if (askEpoch(ask).kind() != Json::Null && liveConn(conn) && conn->ws == ws) on_.send(conn, Json{{"t", "screen.preview"}, {"epoch", ask}, {"clear", true}});
}

void DisplayShots::arm(int64_t ms) {
  if (timer_ || !watched_) return;
  timer_ = clock_.after(int(std::max<int64_t>(250, std::min<int64_t>(ms, kRefresh))), [this, epoch = epoch_] {
    timer_ = 0;
    if (epoch == epoch_ && watched_) kick();
  });
}
void DisplayShots::next(const Json &targets, const B &b) {
  if (!watched_) return;
  const auto due = dueIn(targets, b->shots, clock_.now());
  if (!due) return;
  const int64_t gap = std::max<int64_t>(0, kMinGap - (clock_.now() - lastAt_));
  arm(*due == 0 ? std::max<int64_t>(gap, 250) : std::max(*due, gap));
}

bool DisplayShots::current(const P &p) const { return p->epoch == epoch_ && p->ticket == ticket_; }
void DisplayShots::ask(const P &p, const std::function<void(spaces::Done)> &what, std::function<void(const Json &)> then) {
  what([this, p, then = std::move(then), a = std::weak_ptr<char>(alive_)](const std::string &why, const Json &v) {
    if (a.expired()) return;
    why.empty() && current(p) ? then(v) : over(p);
  });
}

void DisplayShots::pass() {
  const P p = std::make_shared<Pass>();
  bags_.erase(std::remove_if(bags_.begin(), bags_.end(), [](const auto &x) { return !liveConn(x.first); }), bags_.end());
  if (!watched_ && !stored()) return over(p);
  p->epoch = epoch_, p->ticket = ticket_;
  const auto s = sample();
  if (!s || !s->conn) {
    if (watched_) cancel(true);
    return over(p);
  }
  p->s = *s, p->bag = bag(s->conn);
  if (!s->sharing || !s->input || !liveConn(s->conn)) return endSession(*s, p->bag), over(p);
  ask(p, on_.locked, [this, p](const Json &locked) {
    if (!open(locked)) return endSession(p->s, p->bag), over(p);
    if (!same(p->s, sample()) || !js::truthy(p->s.catalog)) return over(p);
    unlocked(p);
  });
}

void DisplayShots::unlocked(const P &p) {
  const Json &cat = p->s.catalog;
  Bag &b = *p->bag;
  // Of every desktop still in the list, also one that isn't on now; of a display that left it, none.
  b.shots.erase(std::remove_if(b.shots.begin(), b.shots.end(), [&](const Shot &x) {
    for (const Json &d : cat["displays"].list()) if (d["id"].kind() == Json::String) for (const Json &id : d["spaces"].list()) if (id.kind() == Json::String && key(d["id"].s(), id.s()) == x.key) return false;
    return b.bytes -= x.jpeg.size(), true;
  }), b.shots.end());
  if (b.notice == "os") return over(p);
  if (b.notice == "permission" && clock_.now() - b.noticeAt < kRefresh) return arm(kRefresh - (clock_.now() - b.noticeAt)), over(p);
  p->targets = currentTargets(cat);
  p->want = choose(p->targets, b.shots, clock_.now(), clock_.now() - lastAt_ >= kMinGap);
  if (p->want.kind() == Json::Null) return next(p->targets, p->bag), over(p);
  if (strtod(p->want["displayId"].c(), nullptr) > 0xffffffff || !strtod(p->want["displayId"].c(), nullptr) || !within(p->s.capture, 1, 0xffffffff) || !within(p->s.viewGen, 0, 0xffffffff)) return over(p);
  ask(p, on_.look, [this, p](const Json &look) {
    if (!same(p->s, sample())) return over(p);
    ask(p, on_.locked, [this, p, look](const Json &locked) {
      if (!same(p->s, sample())) return over(p);
      if (!open(locked)) return endSession(p->s, p->bag), over(p);
      if (!hidden(look)) return arm(kRefresh), over(p); // later, without a picture
      if (currentSpaceId(look, p->want["displayId"].s()) != p->want["spaceId"].s() || !permits(p->s.catalog, p->want["displayId"].s())) return over(p);
      take(p);
    });
  });
}

void DisplayShots::take(const P &p) {
  p->ticket = ++ticket_, lastAt_ = clock_.now();
  const auto open = std::make_shared<bool>(true); // the first of the two
  const std::weak_ptr<char> a = alive_;
  wait_ = clock_.after(kTimeout, [this, p, open] {
    wait_ = 0;
    if (!std::exchange(*open, false)) return;
    if (!current(p)) return over(p);
    ticket_++;
    if (on_.cancelShot) on_.cancelShot();
    next(p->targets, p->bag), over(p);
  });
  on_.request("displayShot", Json{{"displayId", strtod(p->want["displayId"].c(), nullptr)}}, [this, p, open, a](const std::string &why, const Json &body) {
    if (a.expired() || !std::exchange(*open, false)) return;
    clock_.cancel(std::exchange(wait_, 0));
    taken(p, why, body);
  });
}

void DisplayShots::taken(const P &p, const std::string &why, const Json &body) {
  if (!current(p)) return over(p);
  const auto after = sample();
  if (!same(p->s, after) || !why.empty() || !js::truthy(body)) return over(p);
  if (const Json &u = body["unavailable"]; js::truthy(u)) {
    if (u.is("os") || u.is("permission")) {
      clear(after->conn, after->ws, p->bag, ask_);
      p->bag->notice = u.s(), p->bag->noticeAt = clock_.now();
      if (askEpoch(ask_).kind() != Json::Null && watching(*after)) on_.send(after->conn, Json{{"t", "screen.preview"}, {"epoch", ask_}, {"unavailable", u}});
      if (u.is("permission")) arm(kRefresh);
    }
    return over(p);
  }
  on_.locked([this, p, body, a = std::weak_ptr<char>(alive_)](const std::string &why, const Json &locked) {
    if (a.expired()) return;
    if (!why.empty()) return over(p);
    ask(p, on_.look, [this, p, body, locked](const Json &look) {
      const auto now = sample();
      if (!same(p->s, now)) return over(p);
      if (!open(locked)) return endSession(*now, p->bag), over(p);
      if (!hidden(look)) return arm(kRefresh), over(p);
      keep(p, body, look);
      over(p);
    });
  });
}

void DisplayShots::keep(const P &p, const Json &body, const Json &look) {
  const auto now = sample();
  const std::string &display = p->want["displayId"].s(), &space = p->want["spaceId"].s();
  if (!now || currentSpaceId(look, display) != space || !permits(now->catalog, display) || js::str(body["displayId"]) != display) return;
  const std::string jpeg = decodeJpeg(body["jpeg"]);
  if (!acceptJpeg(jpeg, body["width"], body["height"])) return;
  Bag &b = *p->bag;
  const std::string k = key(display, space);
  const auto had = std::find_if(b.shots.begin(), b.shots.end(), [&](const Shot &s) { return s.key == k; });
  if (had != b.shots.end()) b.bytes -= had->jpeg.size(), *had = {k, jpeg, clock_.now()};
  else b.shots.push_back({k, jpeg, clock_.now()});
  b.bytes += jpeg.size();
  while (b.shots.size() > kMaxShots || b.bytes > kMaxShots * kMaxBytes) {
    const auto old = std::min_element(b.shots.begin(), b.shots.end(), [](const Shot &x, const Shot &y) { return x.at < y.at; });
    b.bytes -= old->jpeg.size(), b.shots.erase(old);
  }
  if (askEpoch(ask_).kind() == Json::Null) return;
  on_.send(now->conn, Json{{"t", "screen.preview"}, {"epoch", ask_}, {"displayId", display}, {"spaceId", space}, {"capture", p->s.capture}, {"viewGen", p->s.viewGen}, {"width", body["width"]}, {"height", body["height"]}, {"jpeg", js::base64(jpeg)}});
  b.sent = true, b.notice.clear();
  next(currentTargets(now->catalog), p->bag);
}

} // namespace td
