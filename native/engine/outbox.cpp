// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "outbox.h"
#include "places.h"
#include <algorithm>
#include <cmath>
#include <functional>

namespace td {

namespace {
constexpr size_t kEntries = 200, kFiles = 10000;
constexpr int64_t kPausedMs = 7 * 86400000LL;

std::string nameOf(const std::vector<std::string> &paths) {
  if (paths.size() != 1) return "";
  return paths[0].substr(paths[0].find_last_of("/\\") + 1);
}
std::vector<std::string> pathsOf(const std::vector<Outbox::Item> &l) {
  std::vector<std::string> o;
  for (const auto &x : l) o.push_back(x.path);
  return o;
}
Json itemsOf(const std::vector<Outbox::Item> &l) {
  Json::List o;
  o.reserve(l.size());
  for (const auto &x : l) o.push_back(Json{{"path", x.path}, {"rel", x.rel}, {"size", x.size}});
  return o;
}
Json toJson(const Outbox::Entry &e) {
  Json o{{"id", e.id}, {"state", e.state}, {"name", e.name}, {"peer", e.peer}, {"peerName", e.peerName}, {"at", double(e.at)}, {"order", e.order}};
  if (e.planned) o.set("list", itemsOf(e.list));
  else {
    Json::List l;
    for (const auto &p : e.paths) l.push_back(p);
    o.set("paths", l);
  }
  if (!e.cont.empty()) o.set("cont", e.cont);
  if (!e.error.empty()) o.set("error", e.error);
  if (!e.batch.empty()) o.set("batch", e.batch);
  if (e.counted) o.set("files", e.files), o.set("bytes", e.bytes), o.set("doneFiles", e.doneFiles), o.set("doneBytes", e.doneBytes);
  return o;
}
bool fromJson(const Json &j, Outbox::Entry &e) {
  if (j["id"].kind() != Json::String || (j["paths"].kind() != Json::Array && j["list"].kind() != Json::Array)) return false;
  e.id = j["id"].s(), e.state = j["state"].s(), e.name = j["name"].s(), e.cont = j["cont"].s(), e.peer = j["peer"].s(), e.peerName = j["peerName"].s(), e.error = j["error"].s(), e.batch = j["batch"].s();
  e.planned = j["list"].kind() == Json::Array;
  for (const Json &f : j["list"].list())
    if (f["path"].kind() == Json::String && f["rel"].kind() == Json::String) e.list.push_back({f["path"].s(), f["rel"].s(), f["size"].num()});
  for (const Json &p : j["paths"].list()) if (p.kind() == Json::String) e.paths.push_back(p.s());
  e.counted = j.has("files"), e.files = j["files"].num(), e.bytes = j["bytes"].num(), e.doneFiles = j["doneFiles"].num(), e.doneBytes = j["doneBytes"].num();
  e.order = j["order"].num(NAN), e.at = int64_t(j["at"].num());
  return true;
}
} // namespace

Outbox::Outbox(Clock &clock, Disk *disk, std::string file, Hooks hooks) : clock_(clock), disk_(disk), file_(std::move(file)), arrivals_(file_.empty() ? "" : file_ + ".arrived"), on_(std::move(hooks)) { load(); }

Outbox::~Outbox() {
  *alive_ = false;
  clock_.cancel(timer_);
  if (file_.empty()) return;
  if (writing_ || again_) save();
  if (!lines_.empty()) append();
}

int64_t Outbox::keepMs() const {
  const double h = on_.hours ? on_.hours() : 24;
  return int64_t((std::isfinite(h) && h >= 0 ? h : 24) * 3600 * 1000);
}

void Outbox::load() {
  Json j;
  if (file_.empty() || !Json::parse(places::read(file_), j)) return;
  for (const Json &x : j["entries"].list()) {
    Entry e;
    if (entries_.size() < kEntries && fromJson(x, e)) entries_.push_back(std::move(e));
  }
  std::map<std::string, std::set<std::string>> there;
  const std::string got = places::read(arrivals_);
  any_ = !got.empty();
  for (size_t at = 0, end; (end = got.find('\n', at)) != std::string::npos; at = end + 1) {
    Json l;
    if (Json::parse(std::string_view(got).substr(at, end - at), l)) there[l.at(0).s()].insert(l.at(1).s());
  }
  // Sent when the app ended: what hadn't arrived goes when that device is back.
  for (const Json &x : j["going"].list()) {
    Entry e;
    if (!fromJson(x, e) || e.batch.empty() || !e.planned) continue;
    const auto &has = there[e.batch];
    std::vector<Item> rest, done;
    for (Item &f : e.list) (has.count(f.rel) ? done : rest).push_back(std::move(f));
    if (rest.empty()) continue;
    count(e, done);
    e.list = std::move(rest);
    if (e.cont.empty()) e.cont = e.batch;
    e.batch.clear();
    e.state = keepMs() > 0 ? "waiting" : "failed";
    if (keepMs() <= 0) e.error = "TwinDesk was closed";
    entries_.push_back(std::move(e));
  }
  for (Entry &e : entries_) {
    if (!std::isfinite(e.order)) e.order = order_ + 1; // an older version's
    order_ = std::max(order_, e.order);
  }
  sort();
  if (j["last"]["id"].kind() == Json::String) last_ = Who{j["last"]["id"].s(), j["last"]["name"].s()};
  if (!j["going"].list().empty()) save(), clearArrivals();
  prune();
}

void Outbox::count(Entry &e, const std::vector<Item> &list) {
  e.counted = true, e.doneFiles += double(list.size());
  for (const Item &f : list) e.doneBytes += f.size;
}
void Outbox::sort() { std::stable_sort(entries_.begin(), entries_.end(), [](const Entry &a, const Entry &b) { return a.order < b.order; }); }

std::string Outbox::text() const {
  if (entries_.empty() && going_.empty() && !last_) return "";
  Json::List l, g;
  for (const Entry &e : entries_) l.push_back(toJson(e));
  for (const Entry &e : going_) g.push_back(toJson(e));
  Json o{{"entries", l}, {"last", last_ ? Json{{"id", last_->id}, {"name", last_->name}} : Json()}};
  if (!g.empty()) o.set("going", g);
  return o.text();
}
void Outbox::save() {
  if (file_.empty()) return;
  again_ = false;
  const std::string s = text(), e = s.empty() ? places::remove(file_) : places::write(file_, s);
  if (!s.empty() && !e.empty()) fprintf(stderr, "[outbox] %s\n", e.c_str());
}
void Outbox::write() {
  if (file_.empty()) return;
  if (!disk_) return save();
  if (writing_) return void(again_ = true);
  writing_ = true;
  disk_->run([this, alive = alive_, s = text(), file = file_]() -> std::function<void()> {
    const std::string e = s.empty() ? places::remove(file) : places::write(file, s);
    if (!s.empty() && !e.empty()) fprintf(stderr, "[outbox] %s\n", e.c_str());
    return [this, alive] {
      if (!*alive) return;
      writing_ = false;
      if (again_) again_ = false, write();
    };
  });
}
void Outbox::changed() {
  write();
  if (on_.changed) on_.changed();
}

bool Outbox::prune() {
  const int64_t keep = keepMs(), now = on_.now();
  const size_t before = entries_.size();
  // Paused ones wait for the person (even with Keep files to send off), but not forever either.
  entries_.erase(std::remove_if(entries_.begin(), entries_.end(), [&](const Entry &e) { return now - e.at >= (e.state != "waiting" ? std::max(keep, kPausedMs) : keep); }), entries_.end());
  return before != entries_.size();
}

void Outbox::connected() {
  if (const auto p = on_.peer(); p && !p->id.empty()) {
    const bool known = last_ && last_->id == p->id && last_->name == p->name;
    last_ = p;
    if (!known) write();
  }
  flush();
}

bool Outbox::wait(const std::vector<std::string> &paths) {
  auto to = on_.peer();
  if (!to || to->id.empty()) to = last_ ? last_ : on_.paired ? on_.paired() : std::nullopt;
  if (!to || to->id.empty() || keepMs() <= 0 || paths.empty()) return false;
  Entry e;
  e.id = on_.id(), e.state = "waiting", e.paths = paths;
  if (e.paths.size() > kFiles) e.paths.resize(kFiles);
  e.name = nameOf(e.paths), e.peer = to->id, e.peerName = to->name, e.at = on_.now();
  push(std::move(e));
  return true;
}

void Outbox::push(Entry e) {
  if (!e.order) e.order = ++order_;
  entries_.push_back(std::move(e));
  while (entries_.size() > kEntries) {
    const auto i = std::find_if(entries_.begin(), entries_.end(), [](const Entry &x) { return x.state == "failed"; });
    entries_.erase(i == entries_.end() ? entries_.begin() : i);
  }
  changed();
}

void Outbox::flush() {
  if (prune()) changed();
  const auto p = on_.peer();
  if (!p || p->id.empty()) return;
  std::vector<std::string> ids;
  for (const Entry &e : entries_) if (e.state == "waiting" && e.peer == p->id && !e.asked) ids.push_back(e.id);
  for (const std::string &id : ids)
    if (Entry *e = waiting(id)) e->asked = true, on_.go(Entry(*e));
}

Outbox::Entry *Outbox::waiting(const std::string &id) {
  const auto x = std::find_if(entries_.begin(), entries_.end(), [&](const Entry &e) { return e.id == id; });
  return x != entries_.end() && x->state == "waiting" ? &*x : nullptr;
}

bool Outbox::began(const std::string &batch, std::vector<Item> list, const std::string &cont, const std::string &name, const std::optional<Who> &peer, const std::string &from) {
  Entry e;
  if (!from.empty()) {
    const Entry *w = waiting(from);
    if (!w) return false;
    e = *w;
    entries_.erase(entries_.begin() + (w - entries_.data()));
  } else e.id = on_.id(), e.order = ++order_;
  auto to = peer ? peer : on_.peer();
  if (!to) to = last_;
  e.state = "active", e.batch = batch, e.cont = cont, e.planned = true, e.paths.clear(), e.error.clear(), e.asked = false;
  e.name = !name.empty() ? name : !e.name.empty() ? e.name : nameOf(pathsOf(list));
  e.peer = to ? to->id : "", e.peerName = to ? to->name : "", e.at = on_.now();
  e.counted = true, e.files = e.doneFiles + double(list.size()), e.bytes = e.doneBytes;
  for (const Item &f : list) e.bytes += f.size;
  e.list = std::move(list);
  going_.push_back(std::move(e));
  changed();
  return true;
}

const Outbox::Entry *Outbox::going(const std::string &batch) const {
  for (const Entry &e : going_) if (e.batch == batch) return &e;
  return nullptr;
}

void Outbox::ended(const std::string &batch) {
  const auto x = std::find_if(going_.begin(), going_.end(), [&](const Entry &e) { return e.batch == batch; });
  if (x == going_.end()) return;
  going_.erase(x);
  if (going_.empty()) clearArrivals();
  changed();
}

bool Outbox::keep(const std::string &batch, const std::vector<Item> &list, std::string why, const std::string &cont, std::string error) {
  const auto x = std::find_if(going_.begin(), going_.end(), [&](const Entry &e) { return e.batch == batch; });
  if (x == going_.end()) return false; // every Send files batch is in it
  Entry e = std::move(*x);
  going_.erase(x);
  if (list.empty()) return changed(), false;
  if (why == "cut" && keepMs() <= 0) why = "failed", error = "The other device disconnected";
  std::set<std::string> rest;
  for (const Item &f : list) rest.insert(f.rel);
  std::vector<Item> there;
  for (const Item &f : e.list) if (!rest.count(f.rel)) there.push_back(f);
  count(e, there);
  e.list = list, e.cont = cont.empty() ? batch : cont, e.batch.clear(), e.state = why == "cut" ? "waiting" : why, e.at = on_.now(), e.error = why == "failed" ? error : "";
  entries_.push_back(std::move(e));
  sort(), changed();
  return true;
}

const Outbox::Entry *Outbox::get(const std::string &id) const {
  for (const auto *l : {&entries_, &going_})
    for (const Entry &e : *l) if (e.id == id) return &e;
  return nullptr;
}
std::vector<const Outbox::Entry *> Outbox::all() const {
  std::vector<const Entry *> o;
  for (const auto *l : {&entries_, &going_})
    for (const Entry &e : *l) o.push_back(&e);
  std::stable_sort(o.begin(), o.end(), [](const Entry *a, const Entry *b) { return a->order < b->order; });
  return o;
}

bool Outbox::move(const std::string &id, const std::string &how) {
  auto l = all();
  const auto x = std::find_if(l.begin(), l.end(), [&](const Entry *e) { return e->id == id; });
  if (x == l.end()) return false;
  const ptrdiff_t i = x - l.begin(), to = how == "top" ? 0 : how == "up" ? i - 1 : i + 1;
  if (to < 0 || to >= ptrdiff_t(l.size()) || to == i) return false;
  const Entry *e = *x;
  l.erase(x), l.insert(l.begin() + to, e);
  double n = 0;
  for (const Entry *y : l) const_cast<Entry *>(y)->order = ++n; // our own lists'
  order_ = n;
  sort(), changed();
  return true;
}

bool Outbox::hold(const std::string &id) {
  Entry *e = waiting(id);
  if (!e) return false;
  e->state = "paused", e->at = on_.now(), e->asked = false;
  changed();
  return true;
}
bool Outbox::resume(const std::string &id) {
  const auto e = std::find_if(entries_.begin(), entries_.end(), [&](const Entry &x) { return x.id == id; });
  if (e == entries_.end() || e->state == "waiting") return false;
  e->state = "waiting", e->error.clear(), e->at = on_.now(), e->asked = false; // its wait starts again
  changed(), flush();
  return true;
}
void Outbox::remove(const std::string &id) {
  const auto e = std::find_if(entries_.begin(), entries_.end(), [&](const Entry &x) { return x.id == id; });
  if (e != entries_.end()) entries_.erase(e), changed();
}

Json Outbox::view() {
  if (prune()) changed();
  Json::List o;
  for (const Entry &e : entries_)
    if (e.state != "failed") o.push_back(Json{{"id", e.id}, {"state", e.state}, {"name", e.name}, {"files", e.planned ? e.list.size() : e.paths.size()}, {"peerName", e.peerName}, {"at", double(e.at)}});
  return o;
}

// The files that arrived of what's going, a line each, at most once a second: what a crash loses of it is sent again.
void Outbox::arrived(const std::string &batch, const std::string &rel) {
  if (file_.empty() || !going(batch)) return;
  lines_ += Json(Json::List{batch, rel}).text() + "\n";
  if (!timer_) timer_ = clock_.after(1000, [this] { timer_ = 0, append(); });
}
void Outbox::append() { // small: a few lines
  if (lines_.empty()) return;
  if (!any_) places::create(arrivals_, "");
  any_ = true;
  places::add(arrivals_, lines_), lines_.clear();
}
void Outbox::clearArrivals() {
  clock_.cancel(timer_), timer_ = 0, lines_.clear();
  if (any_) any_ = false, places::remove(arrivals_);
}

} // namespace td
