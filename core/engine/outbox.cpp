// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "outbox.h"
#include "crypto.h"
#include "places.h"
#include <cmath>

namespace td {

constexpr size_t kMostEntries = 200, kMostFiles = 10000;
constexpr double kDefaultHours = 24, kPausedMs = 7 * 86400000.0;

// What's written, one after the other, on a Disk thread; or here, when the app ends.
struct Outbox::Writer {
  std::mutex order, lock;
  std::deque<std::function<void()>> jobs;
  uint64_t saves = 0; // under lock
  void run() {
    const std::lock_guard<std::mutex> one(order);
    for (;;) {
      std::function<void()> job;
      {
        const std::lock_guard<std::mutex> g(lock);
        if (jobs.empty()) return;
        job = std::move(jobs.front()), jobs.pop_front();
      }
      job();
    }
  }
  static void add(const std::shared_ptr<Writer> &w, Disk &disk, std::function<void()> job) {
    {
      const std::lock_guard<std::mutex> g(w->lock);
      w->jobs.push_back(std::move(job));
    }
    disk.run([w] { return w->run(), [] {}; });
  }
};

namespace {

Json json(const Outbox::Entry &e) {
  Json o{{"id", e.id}, {"state", e.state}, {"name", e.name}, {"peer", e.peer}, {"peerName", e.peerName}, {"at", e.at}, {"order", e.order}, {"doneFiles", e.doneFiles}, {"doneBytes", e.doneBytes}};
  if (e.files) o.set("files", e.files), o.set("bytes", e.bytes);
  if (!e.cont.empty()) o.set("cont", e.cont);
  if (!e.error.empty()) o.set("error", e.error);
  if (!e.batch.empty()) o.set("batch", e.batch);
  Json::List l;
  if (e.list) for (const auto &f : *e.list) l.push_back(Json{{"path", f.path}, {"rel", f.rel}, {"size", f.size}});
  else if (e.paths) for (const auto &p : *e.paths) l.push_back(p);
  o.set(e.list ? "list" : "paths", std::move(l));
  return o;
}

std::optional<Outbox::Entry> entry(const Json &j) {
  if (j["id"].kind() != Json::String || (j["list"].kind() != Json::Array && j["paths"].kind() != Json::Array)) return {};
  Outbox::Entry e;
  e.id = j["id"].s(), e.state = j["state"].s(), e.name = j["name"].s(), e.cont = j["cont"].s(), e.peer = j["peer"].s(), e.peerName = j["peerName"].s(), e.error = j["error"].s(), e.batch = j["batch"].s();
  if (j["list"].kind() == Json::Array) {
    auto l = std::make_shared<std::vector<Outbox::File>>();
    for (const auto &f : j["list"].list()) if (f["path"].kind() == Json::String && f["rel"].kind() == Json::String) l->push_back({f["path"].s(), f["rel"].s(), f["size"].num()});
    e.list = l;
  } else {
    auto l = std::make_shared<std::vector<std::string>>();
    for (const auto &p : j["paths"].list()) if (p.kind() == Json::String) l->push_back(p.s());
    e.paths = l;
  }
  e.doneFiles = j["doneFiles"].num(), e.doneBytes = j["doneBytes"].num(), e.files = j["files"].num(), e.bytes = j["bytes"].num();
  e.order = j["order"].num(NAN), e.at = j["at"].num(NAN); // no time: too old
  return e;
}

std::string named(const std::vector<Outbox::File> &l) { return l.size() == 1 ? Outbox::nameOf({l[0].path}) : ""; }

} // namespace

std::string Outbox::uuid() {
  std::string h = randomHex(16);
  h[12] = '4', h[16] = "89ab"[h[16] % 4];
  return h.substr(0, 8) + "-" + h.substr(8, 4) + "-" + h.substr(12, 4) + "-" + h.substr(16, 4) + "-" + h.substr(20);
}

std::string Outbox::nameOf(const std::vector<std::string> &paths) {
  if (paths.size() != 1) return "";
  const size_t at = paths[0].find_last_of("/\\");
  return at == std::string::npos ? paths[0] : paths[0].substr(at + 1);
}

Outbox::Outbox(Loop &loop, Disk &disk, std::string file, Hooks hooks) : loop_(loop), disk_(disk), file_(std::move(file)), on_(std::move(hooks)), writer_(std::make_shared<Writer>()) { load(); }
Outbox::~Outbox() { flushArrivals(); }
void Outbox::flushArrivals() {
  loop_.cancel(timer_), timer_ = 0;
  write();
  writer_->run();
}

double Outbox::keepMs() const {
  const double h = on_.hours ? on_.hours() : NAN;
  return (std::isfinite(h) && h >= 0 ? h : kDefaultHours) * 3600 * 1000;
}
void Outbox::load() {
  if (file_.empty()) return;
  Json j;
  if (Json::parse(places::read(file_), j)) {
    for (const auto &x : j["entries"].list()) if (auto e = entry(x); e && entries_.size() < kMostEntries) entries_.push_back(std::move(*e));
    std::map<std::string, std::set<std::string>> got;
    const std::string s = places::read(file_ + ".arrived");
    for (size_t at = 0, end; (end = s.find('\n', at)) != std::string::npos; at = end + 1) { // a line cut short doesn't count
      Json l;
      if (Json::parse(std::string_view(s).substr(at, end - at), l) && l.at(0).kind() == Json::String) got[l.at(0).s()].insert(l.at(1).s());
    }
    any_ = !s.empty();
    const bool going = !j["going"].list().empty();
    for (const auto &x : j["going"].list()) if (auto e = entry(x); e && e->list && !e->batch.empty()) cutShort(std::move(*e), got);
    for (auto &e : entries_) {
      if (!std::isfinite(e.order)) e.order = order_ + 1; // an older version's
      order_ = std::max(order_, e.order);
    }
    sort();
    if (j["last"]["id"].kind() == Json::String) last_ = {j["last"]["id"].s(), j["last"]["name"].s()};
    if (going) save(), clear();
  }
  prune();
}
// Sent when the app ended: what hadn't arrived goes when that device is back.
void Outbox::cutShort(Entry e, const std::map<std::string, std::set<std::string>> &got) {
  const auto g = got.find(e.batch);
  auto rest = std::make_shared<std::vector<File>>();
  for (const auto &f : *e.list) {
    if (g != got.end() && g->second.count(f.rel)) count(e, 1, f.size);
    else rest->push_back(f);
  }
  if (rest->empty()) return;
  if (e.cont.empty()) e.cont = e.batch;
  e.batch.clear(), e.list = rest;
  e.state = keepMs() > 0 ? "waiting" : "failed";
  if (keepMs() <= 0) e.error = "TwinDesk was closed";
  entries_.push_back(std::move(e));
}
void Outbox::sort() {
  entries_.sort([](const Entry &a, const Entry &b) { return a.order < b.order; });
}
void Outbox::save() {
  if (file_.empty()) return;
  uint64_t n;
  {
    const std::lock_guard<std::mutex> g(writer_->lock);
    n = ++writer_->saves;
  }
  Writer::add(writer_, disk_, [w = writer_.get(), n, file = file_, entries = entries_, going = going_, last = last_] {
    {
      const std::lock_guard<std::mutex> g(w->lock);
      if (n != w->saves) return; // a newer one follows
    }
    if (entries.empty() && going.empty() && last.id.empty()) return void(places::remove(file));
    Json::List l, now;
    for (const auto &e : entries) l.push_back(json(e));
    for (const auto &e : going) now.push_back(json(e));
    Json o{{"entries", std::move(l)}, {"last", last.id.empty() ? Json() : Json{{"id", last.id}, {"name", last.name}}}};
    if (!now.empty()) o.set("going", std::move(now));
    const std::string e = places::write(file, o.text());
    if (!e.empty()) fprintf(stderr, "[outbox] %s\n", e.c_str());
  });
}
bool Outbox::prune() {
  const double keep = keepMs(), t = now();
  const size_t before = entries_.size();
  // Paused ones wait for the user (even with Keep files to send off), but not forever either.
  entries_.remove_if([&](const Entry &e) { return !(t - e.at < (e.state != "waiting" ? std::max(keep, kPausedMs) : keep)); });
  return before != entries_.size();
}
void Outbox::changed() {
  save();
  if (on_.changed) on_.changed();
}
Outbox::Peer Outbox::paired() const { return on_.paired ? on_.paired() : Peer(); }

void Outbox::connected(const std::string &device) {
  const Peer p = on_.peer(device);
  if (!p.id.empty()) {
    const bool known = last_.id == p.id && last_.name == p.name;
    last_ = p;
    if (!known) save();
  }
  flush(device);
}
void Outbox::add(std::vector<std::string> paths, const std::string &device, std::function<void(const std::string &)> then) {
  if (paths.size() > kMostFiles) paths.resize(kMostFiles);
  Entry e;
  e.paths = std::make_shared<std::vector<std::string>>(std::move(paths));
  auto kept = [this, alive = std::weak_ptr<bool>(alive_), device, e, then = std::move(then)](Went went) mutable {
    if (alive.expired()) return;
    const auto say = [&](const char *s) { if (then) then(s); };
    if (went == Went::Yes) return say("sent");
    Peer to = on_.peer(device);
    if (to.id.empty() && on_.away && !device.empty()) to = on_.away(device);
    if (to.id.empty()) to = !last_.id.empty() ? last_ : paired();
    if (to.id.empty() || keepMs() <= 0 || e.paths->empty()) return say("");
    e.id = uuid(), e.state = "waiting", e.name = nameOf(*e.paths), e.peer = to.id, e.peerName = to.name, e.at = now();
    push(std::move(e));
    say("queued");
  };
  if (on_.peer(device).id.empty()) return kept(Went::No);
  on_.send(device, e, [] { return true; }, std::move(kept));
}
std::string Outbox::keep(std::vector<File> list, const std::string &why, const std::string &cont, const std::string &name, const Peer &peer, const std::string &batch, const std::string &error) {
  if (const auto was = std::find_if(going_.begin(), going_.end(), [&](const Entry &e) { return e.batch == batch; }); !batch.empty() && was != going_.end()) {
    Entry e = std::move(*was);
    going_.erase(was);
    return stopped(std::move(e), list, why, cont, error);
  }
  if (list.size() > kMostFiles) list.resize(kMostFiles);
  Peer to = peer.id.empty() ? on_.peer("") : peer;
  if (to.id.empty()) to = !last_.id.empty() ? last_ : paired();
  if (list.empty() || to.id.empty() || (why != "paused" && keepMs() <= 0)) return "";
  Entry e;
  e.id = uuid(), e.state = why == "paused" ? "paused" : "waiting", e.name = name.empty() ? named(list) : name, e.cont = cont, e.peer = to.id, e.peerName = to.name, e.at = now();
  e.list = std::make_shared<std::vector<File>>(std::move(list));
  const std::string id = e.id;
  push(std::move(e));
  return id;
}
std::string Outbox::stopped(Entry e, const std::vector<File> &list, std::string why, const std::string &cont, std::string error) {
  if (list.empty()) return changed(), "";
  if (why == "cut" && keepMs() <= 0) why = "failed", error = "The other device disconnected";
  std::set<std::string> rest;
  for (const auto &f : list) rest.insert(f.rel);
  for (const auto &f : *e.list) if (!rest.count(f.rel)) count(e, 1, f.size);
  e.cont = cont.empty() ? e.batch : cont;
  e.batch.clear(), e.list = std::make_shared<std::vector<File>>(list);
  e.state = why == "cut" ? "waiting" : why, e.at = now(), e.error = why == "failed" ? error : "";
  const std::string id = e.id;
  entries_.push_back(std::move(e));
  sort();
  changed();
  return id;
}
const Outbox::Entry &Outbox::began(const std::string &batch, Files list, const std::string &cont, const std::string &name, const Peer &peer, const std::string &from) {
  Entry e;
  const auto was = std::find_if(entries_.begin(), entries_.end(), [&](const Entry &x) { return x.id == from; });
  if (was != entries_.end()) e = std::move(*was), entries_.erase(was);
  else e.id = uuid(), e.order = ++order_;
  Peer to = peer.id.empty() ? on_.peer("") : peer;
  if (to.id.empty()) to = last_;
  e.state = "active", e.batch = batch, e.list = std::move(list), e.paths = nullptr, e.cont = cont, e.error.clear(), e.peer = to.id, e.peerName = to.name, e.at = now();
  if (!name.empty()) e.name = name;
  else if (e.name.empty()) e.name = named(*e.list);
  e.files = e.doneFiles + double(e.list->size()), e.bytes = e.doneBytes;
  for (const auto &f : *e.list) e.bytes += f.size;
  going_.push_back(std::move(e));
  changed();
  return going_.back();
}

// The files that arrived of the batches going, a line each: at most once a second (what a crash loses of it is sent again).
void Outbox::arrived(const std::string &batch, const std::string &rel) {
  if (file_.empty() || std::none_of(going_.begin(), going_.end(), [&](const Entry &e) { return e.batch == batch; })) return;
  lines_ += Json(Json::List{batch, rel}).text() + "\n";
  if (!timer_) timer_ = loop_.after(1000, [this] { timer_ = 0, write(); });
}
void Outbox::write() {
  if (lines_.empty()) return;
  any_ = true;
  Writer::add(writer_, disk_, [file = file_ + ".arrived", s = std::exchange(lines_, {})] {
    if (!places::look(file).there) places::create(file, s);
    else places::add(file, s);
  });
}
void Outbox::clear() {
  loop_.cancel(timer_), timer_ = 0;
  lines_.clear();
  if (any_) Writer::add(writer_, disk_, [file = file_ + ".arrived"] { places::remove(file); });
  any_ = false;
}
void Outbox::ended(const std::string &batch) {
  const auto x = std::find_if(going_.begin(), going_.end(), [&](const Entry &e) { return e.batch == batch; });
  if (x == going_.end()) return;
  going_.erase(x);
  if (going_.empty()) clear();
  changed();
}

const Outbox::Entry *Outbox::get(const std::string &id) const {
  for (const auto *l : {&entries_, &going_}) for (const auto &e : *l) if (e.id == id) return &e;
  return nullptr;
}
Outbox::Entry *Outbox::find(const std::string &id) {
  for (auto &e : entries_) if (e.id == id) return &e;
  return nullptr;
}
std::vector<const Outbox::Entry *> Outbox::all() const {
  std::vector<const Entry *> l;
  for (const auto *x : {&entries_, &going_}) for (const auto &e : *x) l.push_back(&e);
  std::stable_sort(l.begin(), l.end(), [](const Entry *a, const Entry *b) { return a->order < b->order; });
  return l;
}
double Outbox::rank(const std::string &batch) const { // what isn't in the queue, a paste, goes first
  for (const auto &e : going_) if (e.batch == batch) return e.order;
  return 0;
}
bool Outbox::move(const std::string &id, const std::string &how) {
  auto l = all();
  const auto x = std::find_if(l.begin(), l.end(), [&](const Entry *e) { return e->id == id; });
  if (x == l.end()) return false;
  const auto i = x - l.begin(), to = how == "top" ? 0 : how == "up" ? i - 1 : i + 1;
  if (to < 0 || to >= std::ptrdiff_t(l.size()) || to == i) return false;
  const Entry *e = *x;
  l.erase(x);
  l.insert(l.begin() + to, e);
  double n = 0;
  for (const Entry *o : l) const_cast<Entry *>(o)->order = ++n;
  order_ = n;
  sort();
  changed();
  return true;
}
bool Outbox::hold(const std::string &id) {
  Entry *e = find(id);
  if (!e || e->state != "waiting") return false;
  e->state = "paused", e->at = now();
  changed();
  return true;
}
void Outbox::push(Entry e) {
  if (!e.order) e.order = ++order_;
  entries_.push_back(std::move(e));
  while (entries_.size() > kMostEntries) {
    const auto x = std::find_if(entries_.begin(), entries_.end(), [](const Entry &o) { return o.state == "failed"; });
    entries_.erase(x == entries_.end() ? entries_.begin() : x);
  }
  changed();
}
bool Outbox::resume(const std::string &id) {
  Entry *e = find(id);
  if (!e || e->state == "waiting") return false;
  e->state = "waiting", e->error.clear(), e->at = now(); // its wait starts again
  changed();
  for (const auto &d : on_.devices ? on_.devices() : std::vector<std::string>{""}) flush(d);
  return true;
}
void Outbox::remove(const std::string &id) {
  const size_t n = entries_.size();
  entries_.remove_if([&](const Entry &e) { return e.id == id; });
  if (n != entries_.size()) changed();
}

// Everything waiting for that device goes, one after the other: each is looked at on a Disk thread first.
void Outbox::flush(const std::string &device) {
  if (prune()) changed();
  const std::string to = on_.peer(device).id;
  if (to.empty()) return;
  if (const auto f = flushing_.find(to); f != flushing_.end()) return void(f->second = true);
  flushing_[to] = false;
  step(device, to, -INFINITY);
}
void Outbox::step(const std::string &device, const std::string &peer, double after) {
  const auto over = [&] {
    const bool again = flushing_[peer];
    flushing_.erase(peer);
    if (again) flush(device);
  };
  if (on_.peer(device).id != peer) return over();
  const auto x = std::find_if(entries_.begin(), entries_.end(), [&](const Entry &e) { return e.order > after && e.state == "waiting" && e.peer == peer; });
  if (x == entries_.end()) return over();
  const Entry e = *x;
  const std::weak_ptr<bool> alive = alive_;
  on_.send(device, e, [this, alive, id = e.id] {
    if (alive.expired()) return false;
    const Entry *o = find(id);
    return o && o->state == "waiting";
  }, [this, alive, device, peer, id = e.id, order = e.order](Went went) {
    if (alive.expired()) return;
    if (went == Went::Gone) remove(id);
    if (went != Went::No) return step(device, peer, order);
    const bool again = flushing_[peer]; // next time
    flushing_.erase(peer);
    if (again) flush(device);
  });
}
Json Outbox::view() {
  if (prune()) changed();
  Json::List l;
  for (const auto &e : entries_) if (e.state != "failed") l.push_back(Json{{"id", e.id}, {"state", e.state}, {"name", e.name}, {"files", e.count()}, {"peerName", e.peerName}, {"at", e.at}});
  return l;
}

// ---- the Files page's list ----

namespace {
std::string inId(const std::string &from, const std::string &root) { return "i:" + Json(Json::List{from, root}).text(); }
void add(Json &o, const Json &more) { for (const auto &[k, v] : more.map()) o.set(k, v); }
const Json &still() {
  static const Json o{{"speed", 0}, {"left", Json()}, {"now", Json::List()}};
  return o;
}
} // namespace

Json TransferQueue::view() const {
  Json::List out;
  std::set<std::string> known;
  const auto all = outbox_.all();
  for (size_t i = 0; i < all.size(); i++) {
    const auto &e = *all[i];
    Json o{{"id", "o:" + e.id}, {"dir", "out"}, {"name", e.name}, {"peerName", e.peerName}, {"state", e.state}, {"error", e.error}, {"at", e.at}, {"files", e.files ? e.files : e.doneFiles + double(e.count())}, {"bytes", e.bytes}, {"moved", e.doneBytes}, {"filesDone", e.doneFiles}};
    add(o, still());
    if (!e.batch.empty()) known.insert(e.batch), add(o, tx_.progress(e.batch));
    Json::List can{"cancel"};
    if (e.state == "active") can.push_back("pause"), can.push_back("stop");
    else can.push_back(e.state == "waiting" ? "pause" : "resume");
    if (i > 0) can.push_back("up"), can.push_back("top");
    if (i + 1 < all.size()) can.push_back("down");
    o.set("can", std::move(can));
    out.push_back(std::move(o));
  }
  for (const auto &t : tx_.live()) { // a paste, and what comes in
    if (known.count(t.key) || t.kind == "backup") continue;
    const bool in = t.dir == "in";
    Json o{{"id", in ? inId(t.peer, t.root) : "b:" + t.key}, {"dir", t.dir}, {"name", t.name}, {"peerName", t.peerName}, {"state", "active"}, {"error", ""}, {"at", t.at}, {"files", t.files}, {"bytes", t.bytes}};
    add(o, tx_.progress(t.key));
    o.set("can", in && t.ctl ? Json::List{"pause", "stop", "cancel"} : Json::List{"cancel"});
    out.push_back(std::move(o));
  }
  if (partials_) for (const auto &b : partials_->batches()) {
    if (b->live || b->name.empty()) continue;
    Json o{{"id", inId(b->from, b->root)}, {"dir", "in"}, {"name", b->name}, {"peerName", b->peerName}, {"state", b->state.empty() ? "waiting" : b->state}, {"error", b->error}, {"at", b->at}, {"files", b->files}, {"bytes", b->bytes}, {"moved", b->moved}, {"filesDone", b->filesDone}};
    add(o, still());
    o.set("can", b->ctl && on_.connected(b->from) ? Json::List{"cancel", "resume"} : Json::List{"cancel"});
    out.push_back(std::move(o));
  }
  for (const auto &f : tx_.finished) {
    Json o{{"id", f.id}, {"dir", f.dir}, {"peer", f.peer}, {"peerName", f.peerName}, {"name", f.name}, {"files", f.files}, {"bytes", f.bytes}, {"moved", f.moved}, {"filesDone", f.filesDone}, {"state", f.state}, {"at", f.at}, {"error", f.error}};
    add(o, still());
    o.set("can", f.path.empty() ? Json::List{"remove"} : Json::List{"remove", "open", "show"});
    out.push_back(std::move(o));
  }
  return out;
}

void TransferQueue::act(const std::string &op, const std::string &id) {
  if (op == "pauseAll") return each("pause");
  if (op == "resumeAll") return each("resume");
  if (op == "cancelAll") return each("cancel");
  if (op == "clear") return tx_.finished.clear(), tx_.changed();
  const std::string kind = id.substr(0, 2), rest = id.size() > 2 ? id.substr(2) : "";
  if (kind == "o:") {
    const Outbox::Entry *e = outbox_.get(rest);
    if (!e) return;
    const std::string batch = e->batch, cont = e->cont, peer = e->peer;
    const bool active = e->state == "active";
    if (op == "up" || op == "down" || op == "top") {
      if (outbox_.move(rest, op)) on_.reorder();
    } else if (op == "pause" || op == "stop") {
      if (active) on_.pause(batch, op == "pause" ? "paused" : "stopped");
      else outbox_.hold(rest);
    } else if (op == "resume") outbox_.resume(rest);
    else if (op == "cancel") {
      if (active) return on_.cancel(batch);
      outbox_.remove(rest);
      if (!cont.empty()) on_.abandon(peer, cont); // what's there of it goes over there too
    }
  } else if (kind == "b:") {
    if (op == "cancel") on_.cancel(rest);
  } else if (kind == "i:") {
    Json x;
    if (!Json::parse(rest, x)) return;
    const std::string from = x.at(0).s(), root = x.at(1).s();
    if (op == "cancel") {
      on_.cancelIn(from, root);
      if (partials_) partials_->forget(from, root);
      tx_.changed();
    } else if (op == "pause" || op == "resume" || op == "stop") on_.ctl(from, root, op);
  } else {
    const auto f = std::find_if(tx_.finished.begin(), tx_.finished.end(), [&](const auto &x) { return x.id == id; });
    if (f == tx_.finished.end()) return;
    if (op == "remove") tx_.finished.erase(f), tx_.changed();
    else if (op == "show" && !f->path.empty()) on_.show(f->path);
    else if (op == "open" && !f->path.empty()) on_.open(f->path);
  }
}
void TransferQueue::each(const std::string &op) {
  const Json v = view();
  for (const auto &x : v.list()) for (const auto &c : x["can"].list()) if (c.is(op)) act(op, x["id"].s());
}

} // namespace td
