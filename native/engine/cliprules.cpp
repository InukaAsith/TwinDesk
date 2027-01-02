// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "cliprules.h"
#include "crypto.h"
#include "js.h"

namespace td {
namespace clip {

namespace {
constexpr size_t kMaxId = 128;
constexpr double kArrival = 5000; // how far behind our clock a copy made after one without a time may be
constexpr int64_t kHighWater = 512 * 1024, kStale = 60000;
constexpr double kPixels = 80e6;

uint32_t be32(std::string_view b, size_t at) {
  return uint32_t(uint8_t(b[at])) << 24 | uint32_t(uint8_t(b[at + 1])) << 16 | uint32_t(uint8_t(b[at + 2])) << 8 | uint8_t(b[at + 3]);
}
double dim(const Json &v) { // max(0, min(65535, v | 0))
  double d = v.num();
  if (!std::isfinite(d)) return 0;
  d = std::fmod(std::trunc(d), 4294967296.0);
  if (d < 0) d += 4294967296.0;
  if (d >= 2147483648.0) d -= 4294967296.0;
  return std::max(0.0, std::min(65535.0, d));
}
bool stamped(const Json &m) {
  const Json &ts = m["ts"], &o = m["o"];
  return ts.kind() == Json::Number && std::isfinite(ts.num()) && ts.num() > 0 && ts.num() < 9007199254740992.0 && o.kind() == Json::String && !o.s().empty() && js::length(o.s()) <= kMaxId;
}
int compare(const Stamp &a, const Stamp &b) { return a.ts != b.ts ? (a.ts < b.ts ? -1 : 1) : a.o == b.o ? 0 : a.o < b.o ? -1 : 1; }
Json plain(const Json &m) {
  Json o = Json(std::initializer_list<std::pair<std::string, Json>>{});
  for (const auto &[k, v] : m.map()) if (k != "o" && k != "s" && k != "d" && k != "h") o.set(k, v);
  return o;
}
} // namespace

bool anyPicture(const std::vector<std::string> &formats) {
  return std::any_of(formats.begin(), formats.end(), [](const std::string &f) { return f.rfind("image/", 0) == 0; });
}
std::string joined(const std::vector<std::string> &l, const char *by) {
  std::string o;
  for (size_t k = 0; k < l.size(); k++) o += (k ? by : "") + l[k];
  return o;
}
bool isPng(std::string_view b) { return b.size() > 8 && be32(b, 0) == 0x89504e47 && be32(b, 4) == 0x0d0a1a0a; }
std::optional<Size> pngSize(std::string_view b) {
  if (b.size() < 24 || !isPng(b) || b.substr(12, 4) != "IHDR") return {};
  return Size{double(be32(b, 16)), double(be32(b, 20))};
}
bool fits(std::string_view png) {
  const auto s = pngSize(png);
  return s && s->w > 0 && s->h > 0 && s->w * s->h <= kPixels;
}

// ---- Latest ----

double Latest::tick() { return last_ = std::max(double(clock_.now()), last_ + 1); }
Stamp Latest::copied() {
  cur_ = Stamp{tick(), self_}, arrival_ = false;
  return *cur_;
}
bool Latest::accept(const Json &m) {
  Stamp s;
  const bool arrival = !stamped(m);
  if (arrival) {
    const double ts = tick();
    s = {ts, m["from"].kind() == Json::String ? m["from"].s() : "~peer"};
  } else {
    const double most = double(clock_.now()) + kSkew;
    s = {std::min(m["ts"].num(), most), m["o"].s()};
    last_ = std::max(last_, s.ts);
  }
  if (s.o == self_) return false; // our own coming back
  const bool after = cur_ && arrival_ && !arrival && s.ts >= cur_->ts - kArrival;
  if (cur_ && compare(s, *cur_) <= 0 && !after) return false;
  cur_ = std::move(s), arrival_ = arrival;
  return true;
}

// ---- Pool ----

std::vector<std::string> Pool::publish(const Json &m) {
  seq_++;
  const auto peers = peers_();
  Json d = Json::List{}, out = plain(m);
  const Json bare = out;
  for (const PoolPeer &p : peers) d.push(p.id);
  out.set("o", self_), out.set("s", seq_), out.set("d", std::move(d)), out.set("h", 0);
  std::vector<std::string> sent;
  for (const PoolPeer &p : peers) if (p.send(p.mesh ? out : bare)) sent.push_back(p.id);
  return sent;
}

std::optional<Json> Pool::receive(const std::string &from, const Json &msg) {
  Json m = msg;
  if (!m.has("o")) { // an old app: the item starts with it
    const auto l = legacy_.emplace(from, start_).first;
    m.set("o", from), m.set("s", ++l->second), m.set("d", Json::List{from}), m.set("h", 0);
  }
  const Json &o = m["o"], &s = m["s"], &d = m["d"], &h = m["h"];
  if (o.kind() != Json::String || o.s().empty() || js::length(o.s()) > kMaxId || s.kind() != Json::Number || (m.has("d") && d.kind() != Json::Array) || (m.has("h") && h.kind() != Json::Number)) return {};
  if (o.s() == self_ || !fresh(o.s(), s.num())) return {};
  const double hops = h.num() + 1;
  if (hops <= kHops) {
    Json out = m;
    out.set("h", hops);
    const Json bare = plain(m);
    for (const PoolPeer &p : peers_()) {
      if (p.id == from || p.id == o.s() || p.id == self_) continue;
      if (std::any_of(d.list().begin(), d.list().end(), [&](const Json &x) { return x.is(p.id); })) continue;
      p.send(p.mesh ? out : bare);
    }
  }
  return m;
}

bool Pool::fresh(const std::string &origin, double seq) {
  Seen &s = seen_[origin];
  s.used = ++use_;
  if (!s.all.insert(seq).second) return false;
  s.order.push_back(seq);
  if (s.order.size() > kSeen) s.all.erase(s.order.front()), s.order.erase(s.order.begin());
  if (seen_.size() > kOrigins) seen_.erase(std::min_element(seen_.begin(), seen_.end(), [](const auto &a, const auto &b) { return a.second.used < b.second.used; }));
  return true;
}

// ---- Queue ----

bool Queue::add(const std::string &text, double maxKB) {
  if (text.empty() || text.size() > kMaxText || double(text.size()) > maxKB * 1024) return false;
  if (!items_.empty() && items_.back().text == text) return false;
  items_.erase(std::remove_if(items_.begin(), items_.end(), [&](const Item &x) { return x.text == text; }), items_.end()); // copied again: to the end
  items_.push_back({text, double(clock_->now())});
  size_t bytes = 0;
  for (const Item &x : items_) bytes += x.text.size();
  while (items_.size() > kMax || (items_.size() > 1 && bytes > kBytes)) bytes -= items_.front().text.size(), items_.erase(items_.begin());
  return true;
}
Json Queue::message(const std::vector<Item> &l) {
  Json items = Json::List{};
  for (const Item &x : l) items.push(Json{{"text", x.text}, {"at", x.at}});
  return Json{{"t", "clip.queue"}, {"items", std::move(items)}};
}
std::vector<Queue::Item> Queue::of(const Json &m, int64_t now) {
  std::vector<Item> o;
  const auto &l = m["items"].list();
  size_t total = 0;
  for (size_t k = l.size() > kMax ? l.size() - kMax : 0; k < l.size(); k++) {
    const Json &text = l[k]["text"], &at = l[k]["at"];
    if (!allowed(text) || text.s().empty()) continue;
    if ((total += text.s().size()) > kBytes) break;
    const double t = at.kind() == Json::Number ? at.num() : 0;
    o.push_back({text.s(), std::isfinite(t) && t > 0 && t <= double(now) + 60000 ? t : double(now)});
  }
  return o;
}

// ---- Recent ----

void Recent::add(Item i, const Json &cfg) {
  const double max = cfg["historySize"].num();
  if (!(max > 0 || max < 0) || cfg["historyPaused"]) return;
  if (!i.picture) {
    const auto same = [&](const Item &h) { return !h.picture && h.text == i.text && h.dir == i.dir; };
    const auto old = std::find_if(items_.begin(), items_.end(), same);
    const Json &top = cfg["historyToTop"];
    if (old != items_.end() && (old->pinned || (top.kind() == Json::Bool && !top))) return; // stays where it is
    items_.erase(std::remove_if(items_.begin(), items_.end(), same), items_.end());
    i.size = i.text.size();
  }
  items_.insert(items_.begin(), std::move(i));
  trim(max);
  int n = 0;
  for (Item &h : items_) if (h.png && ++n > kPictures) h.png.reset();
}
void Recent::trim(double max) {
  double n = 0;
  items_.erase(std::remove_if(items_.begin(), items_.end(), [&](const Item &h) { return !h.pinned && !(++n <= max); }), items_.end());
}
bool Recent::pin(size_t k, bool on) {
  if (k >= items_.size() || items_[k].pinned == on) return false;
  if (on && std::count_if(items_.begin(), items_.end(), [](const Item &x) { return x.pinned; }) >= kPins) return false;
  items_[k].pinned = on;
  return true;
}
std::optional<Item> Recent::take(size_t k, double at) {
  if (k >= items_.size() || double(items_[k].at) != at) // something came since the page was drawn
    k = size_t(std::find_if(items_.begin(), items_.end(), [&](const Item &x) { return double(x.at) == at; }) - items_.begin());
  if (k >= items_.size()) return {};
  Item o = std::move(items_[k]);
  return items_.erase(items_.begin() + ptrdiff_t(k)), o;
}
Json Recent::view(const Item &h) {
  Json o{{"dir", h.dir}, {"at", h.at}, {"size", h.size}, {"text", h.picture ? std::string() : js::cut(h.text, 300)}};
  if (h.picture) o.set("image", Json{{"w", h.w}, {"h", h.h}, {"thumb", h.thumb}, {"shot", h.shot}, {"copy", bool(h.png)}});
  if (h.pinned) o.set("pinned", true);
  return o;
}

// ---- pictures in pieces ----

PictureOut::~PictureOut() {
  for (const auto &t : timers_) clock_.cancel(t.second);
}
void PictureOut::send(std::shared_ptr<const std::string> png, const Head &h, std::function<void(bool)> done) {
  if (!png || !isPng(*png) || png->size() > kMaxPicture) return done(false);
  const auto g = std::make_shared<Going>(Going{png, randomHex(8), ++next_, 0, std::move(done)});
  current_ = g->n;
  Json head{{"t", "clip.image"}, {"id", g->id}, {"w", dim(h.w)}, {"h", dim(h.h)}, {"bytes", png->size()}, {"parts", (png->size() + kPart - 1) / kPart}};
  if (h.stamp) head.set("ts", h.stamp->ts), head.set("o", h.stamp->o);
  if (!open_() || !send_(head)) return over(g, false);
  step(g);
}
void PictureOut::step(const std::shared_ptr<Going> &g) {
  const auto live = [&] { return current_ == g->n && open_(); };
  for (; g->at < g->png->size(); g->at += kPart) {
    if (backlog_() > kHighWater) {
      if (!live()) return over(g, false);
      timers_[g->n] = clock_.after(15, [this, g] { timers_.erase(g->n), step(g); });
      return;
    }
    if (!live() || !send_(Json{{"t", "clip.image.part"}, {"id", g->id}, {"i", g->at / kPart}, {"data", js::base64(std::string_view(*g->png).substr(g->at, kPart))}})) return over(g, false);
  }
  over(g, true);
}
void PictureOut::over(const std::shared_ptr<Going> &g, bool ok) {
  if (current_ == g->n) current_ = 0;
  const auto done = std::move(g->done);
  done(ok); // the last thing: it may end us
}

std::optional<Received> PictureIn::header(const Json &m) {
  cur_.reset();
  const Json &id = m["id"], &png = m["png"], &bytes = m["bytes"], &parts = m["parts"];
  if (id.kind() != Json::String || id.s().empty() || js::length(id.s()) > kMaxId) return {};
  Received r;
  r.id = id.s(), r.w = dim(m["w"]), r.h = dim(m["h"]), r.shot = m["shot"].yes();
  if (m["ts"].kind() == Json::Number && m["o"].kind() == Json::String) r.stamp = Stamp{m["ts"].num(), m["o"].s()};
  if (png.kind() == Json::String) {
    if (png.s().empty() || png.s().size() > (kMaxPicture * 4 + 2) / 3 + 8) return {};
    r.png = js::unbase64(png.s());
    return r.png.size() <= kMaxPicture && isPng(r.png) ? std::optional<Received>(std::move(r)) : std::nullopt;
  }
  const double n = bytes.kind() == Json::Number ? bytes.num() : 0;
  if (n != std::floor(n) || n < 9 || n > double(kMaxPicture) || parts.kind() != Json::Number || parts.num() != std::ceil(n / double(kPart))) return {};
  cur_ = Cur{std::move(r), size_t(n), {0, size_t(parts.num())}, clock_.now()};
  return {};
}
std::optional<Received> PictureIn::part(const Json &m) {
  if (!cur_ || !m["id"].is(cur_->r.id)) return {};
  Cur &c = *cur_;
  const Json &i = m["i"], &data = m["data"];
  if (i.kind() != Json::Number || i.num() != double(c.n.got) || data.kind() != Json::String || data.s().size() > (kPart * 4 + 2) / 3 + 8 || clock_.now() - c.at > kStale) return lost_ = c.n, drop(), std::nullopt;
  const std::string b = js::unbase64(data.s());
  if (c.r.png.size() + b.size() > c.bytes || (c.n.got + 1 < c.n.parts && b.size() != kPart)) return lost_ = c.n, drop(), std::nullopt;
  c.r.png += b; // it grows with what came, not with what was announced
  if (++c.n.got < c.n.parts) return {};
  lost_ = c.n;
  Cur whole = std::move(c);
  drop();
  if (whole.r.png.size() != whole.bytes || !isPng(whole.r.png)) return {};
  if (whole.r.stamp && whole.r.stamp->o.empty()) whole.r.stamp.reset();
  return std::move(whole.r);
}

} // namespace clip
} // namespace td
