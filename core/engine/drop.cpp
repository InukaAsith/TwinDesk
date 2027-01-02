// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "drop.h"
#include "crypto.h"
#include "fx2.h"
#include "js.h"
#include "places.h"
#include "posix.h"
#include <cmath>
#include <openssl/evp.h>

namespace td {

namespace {

constexpr double kMaxBytes = 17592186044416; // P.FILE_MAX_BYTES
constexpr size_t kChunk = 64 * 1024, kMostFiles = 10000, kMostSent = 20;
constexpr int kShowMs = 250; // progress is shown at most this often
constexpr int kAnswerMs = 15000; // offer → accept or refuse
constexpr int kAnswerSlowMs = 90000; // through Bluetooth the offer waits for Wi-Fi first
constexpr int kDoneMs = 120000; // end → done: the other side hashes and moves the file
constexpr int kTries = 4; // a file that can go on, cut off with the session still up: sent again this often without getting further
constexpr int kOffersAtOnce = 100;

Json with(Json o, const Json &more) {
  for (const auto &[k, v] : more.map()) o.set(k, v);
  return o;
}
int64_t segBytes(int64_t size, int64_t i) { return std::min(fx2::segSize(size), size - i * fx2::segSize(size)); }
Json::List segments(const std::vector<int64_t> &l) {
  Json::List o;
  for (const int64_t i : l) o.push_back(i);
  return o;
}
double held(const std::vector<int64_t> &have, double size) {
  double n = 0;
  for (const int64_t i : have) n += double(segBytes(int64_t(size), i));
  return n;
}
std::vector<std::string> sorted(const std::string &dir) {
  auto l = places::names(dir);
  std::sort(l.begin(), l.end(), js::before);
  return l;
}
std::string first(const std::string &rel) { return rel.substr(0, rel.find('/')); }
Json itemsJson(const std::vector<FileSender::Plan::Item> &l) {
  Json::List o;
  for (const auto &x : l) o.push_back(Json{{"name", x.name}, {"dir", x.dir}, {"size", x.size}});
  return o;
}
Json dragStart(const std::string &drag, const FileSender::Plan &p) {
  Json::List dirs, list;
  for (const auto &d : p.dirs) dirs.push_back(d);
  for (const auto &f : p.list) list.push_back(Json{{"rel", f.rel}, {"size", f.size}});
  return Json{{"t", "drag.start"}, {"drag", drag}, {"items", itemsJson(p.items)}, {"dirs", std::move(dirs)}, {"list", std::move(list)}, {"files", p.list.size()}, {"bytes", p.bytes}};
}
bool resumable(const FileSender::Fast *f) { return f && f->resumable && f->resumable(); }

} // namespace

// ---- both ----

FileSender::Fast FileSender::fast(Files &f) {
  return {[&f] { return f.usable(); }, [&f] { return f.resumable(); }, [&f](int64_t size) { return f.parallelFor(size); },
      [&f](const std::string &id, const std::string &path, int64_t size, Files::Bytes bytes, Files::Done done, const Json &rs) { f.send(id, path, size, std::move(bytes), std::move(done), rs); },
      [&f](const std::string &id) { f.cancel(id); }, [&f](const std::string &id) { return f.endFields(id); }};
}
FileSender::BatchPtr FileSender::find(const std::string &batch) const {
  for (const auto &b : batches_) if (b->id == batch) return b;
  return nullptr;
}
FileSender::BatchPtr FileSender::take(const std::string &batch) {
  const auto b = find(batch);
  if (b) batches_.erase(std::find(batches_.begin(), batches_.end(), b));
  return b;
}
FileSender::Progress FileSender::progress(const Batch &b, bool done, bool ok) const { return {b.id, b.name, b.kind, b.error, b.items, b.files, b.bytes, b.sent, b.flick, done, ok}; }
void FileSender::fileCancel(const std::string &id, const Batch *b, const Json &how) {
  Json m{{"t", "file.cancel"}, {"id", id}};
  if (b) m.set("batch", b->id), m.set("root", b->root());
  on_.send(with(std::move(m), how));
}
void FileSender::abandon(const std::string &root) {
  if (on_.connected()) on_.send(Json{{"t", "file.cancel"}, {"id", randomHex(8)}, {"batch", root}, {"root", root}, {"end", true}});
}

void FileSender::plan(std::vector<std::string> paths, std::function<void(const Plan &)> then) {
  // Not this->plan() on the thread: we may be gone by then.
  const bool pc = dynamic_cast<FileDrop *>(this) != nullptr;
  disk_.run([alive = std::weak_ptr<bool>(alive_), pc, paths = std::move(paths), then = std::move(then)]() -> std::function<void()> {
    auto p = std::make_shared<Plan>(pc ? FileDrop::planOf(paths) : FileSend::planOf(paths));
    return [alive, p, then] { if (!alive.expired()) then(*p); };
  });
}
void FileSender::sendBatch(std::vector<std::string> paths, const std::string &kind, std::string batch, std::function<void(const Sent &)> then) {
  if (batch.empty()) batch = Outbox::uuid();
  if (!on_.connected() || has(batch) || !planning_.insert(batch).second) return then ? then({}) : void();
  plan(std::move(paths), [this, kind, batch, then = std::move(then), session = session_](const Plan &p) {
    planning_.erase(batch);
    Sent s;
    if (session == session_ && on_.connected() && !has(batch) && !p.list.empty()) {
      s = queue(std::make_shared<std::vector<Outbox::File>>(p.list), kind, batch, p.name(), int(p.items.size()), "", "");
      s.items = p.items;
    }
    if (then) then(s);
  });
}
void FileSender::hand(const Outbox::Entry &e, std::function<bool()> wanted, std::function<void(Outbox::Went)> done) {
  if (!on_.connected()) return done(Outbox::Went::No);
  const auto go = [this, e, wanted = std::move(wanted), done = std::move(done), session = session_](Outbox::Files l, bool gone, const std::string &name, int items) {
    if (!wanted()) return done(Outbox::Went::Changed);
    if (gone) return done(Outbox::Went::Gone);
    if (session != session_ || !on_.connected() || l->empty()) return done(Outbox::Went::No);
    queue(l, "send", Outbox::uuid(), name, items, e.cont, e.id);
    done(Outbox::Went::Yes);
  };
  if (!e.list) {
    return plan(*e.paths, [go](const Plan &p) { go(std::make_shared<std::vector<Outbox::File>>(p.list), !p.there, p.name(), int(p.items.size())); });
  }
  disk_.run([alive = std::weak_ptr<bool>(alive_), list = e.list, name = e.name, go, most = most()]() -> std::function<void()> {
    auto l = std::make_shared<std::vector<Outbox::File>>();
    bool any = false;
    std::set<std::string> tops;
    for (const auto &f : *list) {
      const auto s = places::look(f.path);
      any = any || s.there;
      if (!s.file || double(s.size) > most) continue;
      l->push_back({f.path, f.rel, double(s.size), s.mtime});
      tops.insert(first(f.rel));
    }
    const std::string n = !name.empty() ? name : tops.size() == 1 ? *tops.begin() : std::to_string(tops.size()) + " items";
    return [alive, go, l, any, n, items = int(tops.size())] { if (!alive.expired()) go(l, !any, n, items); };
  });
}
FileSender::Sent FileSender::queue(Outbox::Files list, const std::string &kind, const std::string &batch, const std::string &name, int items, const std::string &cont, const std::string &from) {
  const auto b = std::make_shared<Batch>();
  b->id = batch, b->kind = kind, b->name = name, b->items = items, b->cont = cont, b->files = double(list->size()), b->list = list, b->at = loop_.now();
  b->flick = !batch.compare(0, 6, "flick-");
  for (const auto &f : *list) b->bytes += f.size;
  batches_.push_back(b);
  const Outbox::Peer to = peer();
  Transfers::Live t;
  t.key = batch, t.dir = "out", t.kind = kind, t.peer = to.id, t.peerName = to.name, t.name = name, t.root = b->root(), t.files = b->files, t.bytes = b->bytes;
  if (kind == "send") {
    const auto &e = outbox_.began(batch, list, cont, name, to, from);
    t.files = e.files, t.bytes = e.bytes, t.filesDone = e.doneFiles, t.bytesDone = e.doneBytes;
  }
  if (kind != "backup") tx_.start(std::move(t));
  const Sent s{batch, name, b->files, b->bytes, {}};
  queued(b);
  return s;
}

// What of a batch hadn't arrived, into the outbox.
bool FileSender::keepRest(const Batch &b, const std::string &why, const std::string &error) {
  std::vector<Outbox::File> rest;
  for (const auto &f : *b.list) if (!b.arrived.count(f.rel)) rest.push_back(f);
  return !outbox_.keep(std::move(rest), why, b.root(), b.name, peer(), b.id, error).empty();
}
bool FileSender::pause(const std::string &batch, const std::string &why) {
  const auto b = find(batch);
  if (!b || b->kind != "send") return false;
  keepRest(*b, why);
  endBatch(b, why == "stopped" ? Json{{"pause", true}, {"stop", true}} : Json{{"pause", true}});
  tx_.stop(batch);
  if (on_.changed) on_.changed();
  return true;
}
void FileSender::over(const std::string &batch, const std::string &state, const std::string &error) {
  outbox_.ended(batch);
  if (state == "cancelled") tx_.stop(batch);
  else tx_.finish(batch, state, error);
}
// The other side's buttons on what we send it.
void FileSender::ctl(const Json &m) {
  if (m["root"].kind() != Json::String) return;
  const std::string root = m["root"].s(), op = m["op"].s();
  for (const auto &b : batches_) {
    if (b->kind != "send" || b->root() != root) continue;
    const std::string id = b->id;
    if (op == "pause") pause(id);
    if (op == "stop") pause(id, "stopped");
    if (op == "cancel") cancelBatch(id);
    return;
  }
  const std::string me = peer().id;
  for (const auto *e : outbox_.all()) {
    if (e->cont != root || (!me.empty() && e->peer != me)) continue;
    const std::string id = e->id;
    if (op == "resume") outbox_.resume(id);
    if (op == "cancel") outbox_.remove(id);
    return;
  }
}

void FileSender::look(const std::string &path, std::function<void(const Outbox::File &)> then) {
  disk_.run([alive = std::weak_ptr<bool>(alive_), path, then = std::move(then)]() -> std::function<void()> {
    const auto s = places::look(path);
    const Outbox::File f{path, "", s.file ? double(s.size) : -1, s.file ? s.mtime : -1};
    return [alive, f, then] { if (!alive.expired()) then(f); };
  });
}

struct FileSender::Chunks {
  std::string id;
  int waitMs = 0;
  bool strict = false;
  std::function<bool()> go;
  std::function<void(double)> sent;
  std::function<void(const std::string *, const std::string &)> done;
  std::deque<std::pair<double, std::string>> ready; // bytes, their base64
  std::string error, sha;
  int64_t seq = 0;
  bool end = false;

  struct Source { // only a Disk thread touches it
    explicit Source(std::string p) : path(std::move(p)), hash(EVP_MD_CTX_new(), EVP_MD_CTX_free) { EVP_DigestInit_ex(hash.get(), EVP_sha256(), nullptr); }
    ~Source() { if (fd >= 0) file::close(fd); }
    Source(const Source &) = delete;
    Source &operator=(const Source &) = delete;
    const std::string path;
    int fd = -1;
    std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> hash;
  };
  std::shared_ptr<Source> source;
};
void FileSender::chunks(const std::string &id, const std::string &path, int waitMs, bool strict, std::function<bool()> go, std::function<void(double)> sent, std::function<void(const std::string *, const std::string &)> done) {
  const auto c = std::make_shared<Chunks>();
  c->id = id, c->waitMs = waitMs, c->strict = strict, c->go = std::move(go), c->sent = std::move(sent), c->done = std::move(done), c->source = std::make_shared<Chunks::Source>(path);
  chunks(c);
}
void FileSender::chunks(const std::shared_ptr<Chunks> &c) {
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), c, src = c->source]() -> std::function<void()> {
    struct Got {
      std::deque<std::pair<double, std::string>> l;
      std::string error, sha;
    };
    const auto g = std::make_shared<Got>();
    if (src->fd < 0) {
      src->fd = file::open(src->path.c_str(), file::kRead);
      if (src->fd < 0) g->error = fileError(errno, "open", src->path);
      else if (const auto i = file::info(src->fd); !i.plain) g->error = i.folder ? fileError(EISDIR, "read") : "not a file, '" + src->path + "'";
    }
    std::string b(kChunk, 0);
    for (int k = 0; k < 4 && g->error.empty() && g->sha.empty(); k++) {
      size_t have = 0;
      while (have < kChunk) {
        const auto n = file::read(src->fd, b.data() + have, kChunk - have);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) g->error = fileError(errno, "read");
        if (n <= 0) break;
        have += size_t(n);
      }
      if (!g->error.empty()) break;
      EVP_DigestUpdate(src->hash.get(), b.data(), have);
      if (have) g->l.emplace_back(double(have), js::base64(std::string_view(b).substr(0, have)));
      if (have == kChunk) continue;
      unsigned char h[EVP_MAX_MD_SIZE];
      unsigned n = 0;
      EVP_DigestFinal_ex(src->hash.get(), h, &n);
      g->sha = toHex({reinterpret_cast<char *>(h), n});
    }
    return [this, alive, c, g] {
      if (alive.expired()) return;
      c->ready = std::move(g->l), c->error = g->error, c->sha = g->sha;
      feed(c);
    };
  });
}
// Waits while the socket is backed up, so the mouse and the keys never wait behind a big file.
void FileSender::feed(const std::shared_ptr<Chunks> &c) {
  while (!c->ready.empty()) {
    if (!c->go()) return;
    if (on_.behind && on_.behind()) return void(loop_.after(c->waitMs, [this, alive = std::weak_ptr<bool>(alive_), c] { if (!alive.expired()) feed(c); }));
    const double n = c->ready.front().first;
    const bool went = on_.send(Json{{"t", "file.chunk"}, {"id", c->id}, {"seq", c->seq++}, {"data", std::move(c->ready.front().second)}});
    c->ready.pop_front();
    if (!went && c->strict) return c->error = "{Name} disconnected", c->done(&c->error, "");
    if (on_.awake) on_.awake();
    c->sent(n);
  }
  if (!c->error.empty()) return c->done(&c->error, "");
  if (!c->sha.empty()) return c->done(nullptr, c->sha);
  if (c->go()) chunks(c);
}

// ---- Windows and Linux ----

FileDrop::~FileDrop() {
  for (const auto &[id, w] : waiters_) loop_.cancel(w.timer);
}
double FileDrop::most() const { return kMaxBytes; }

FileSender::Plan FileDrop::planOf(const std::vector<std::string> &paths) {
  Plan p;
  const std::function<void(const std::string &, const std::string &)> walk = [&](const std::string &abs, const std::string &rel) {
    const auto s = places::look(abs);
    if (s.folder) {
      p.dirs.push_back(rel);
      for (const auto &n : sorted(abs)) {
        if (p.list.size() >= kMostFiles) return;
        walk(places::join(abs, n), rel + "/" + n);
      }
    } else if (s.file && double(s.size) <= kMaxBytes && p.list.size() < kMostFiles) {
      p.list.push_back({abs, rel, double(s.size), s.mtime});
      p.bytes += double(s.size);
    }
  };
  for (const auto &path : paths) {
    const auto s = places::look(path);
    if (!s.there) continue;
    p.there = true;
    const double before = p.bytes;
    const std::string name = places::base(path);
    walk(path, name);
    p.items.push_back({name, s.folder, p.bytes - before});
  }
  return p;
}

void FileDrop::message(const Json &m) {
  const std::string &t = m["t"].s();
  if (t == "file.accept" || t == "file.refuse" || t == "file.done" || t == "file.cancel") answer(m);
  else if (t == "drag.end") dragEnd(m);
  else if (t == "files.done") batchDone(m["batch"].s(), js::truthy(m["ok"]), m["where"]);
  else if (t == "files.ctl") ctl(m);
}
void FileDrop::closed() {
  session_++;
  // Send files cut off: what hadn't arrived goes again when the device is back.
  for (const auto &b : std::vector<BatchPtr>(batches_)) if (b->kind == "send" && keepRest(*b, "cut")) take(b->id), tx_.stop(b->id);
  queue_.clear();
  for (const auto &f : active_) if (const Fast *x = fast()) x->cancel(f->id);
  active_.clear(), current_ = nullptr;
  std::map<uint64_t, std::string> ids;
  for (const auto &[id, w] : waiters_) ids[w.n] = id;
  for (const auto &[n, id] : ids) reject(id, local("{Name} disconnected"));
  for (const auto &b : std::vector<BatchPtr>(batches_)) batchDone(b->id, false, {});
}

void FileDrop::drop(std::vector<std::string> paths, const Json &at, bool release) {
  if (on_.allowed && !on_.allowed()) return report("", false, "Dropping files onto Monitor 2 is off (Files tab)", "Dropping files onto Monitor 2 is off (Files tab)");
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), paths = std::move(paths), at, release, n = drops_]() -> std::function<void()> {
    auto l = std::make_shared<std::vector<Outbox::File>>();
    for (const auto &p : paths) if (const auto s = places::look(p); s.file) l->push_back({p, "", double(s.size), s.mtime});
    return [this, alive, l, at, release, n] {
      if (alive.expired() || (release && n != drops_)) return;
      if (l->empty()) return report("", false, "Only files can be sent (not folders)", "Only files can be sent (not folders)");
      for (size_t k = 0; k < l->size(); k++) {
        const auto j = std::make_shared<Job>();
        j->path = (*l)[k].path, j->size = (*l)[k].size, j->at = at, j->release = release, j->index = int(k), j->count = int(l->size());
        queue_.push_back(j);
      }
      next();
    };
  });
}
void FileDrop::prepareDrag(std::vector<std::string> paths, std::function<void(Drag)> then) {
  if ((on_.allowed && !on_.allowed()) || !on_.connected()) return then({});
  plan(std::move(paths), [then = std::move(then)](const Plan &p) { then(p.items.empty() ? Drag() : Drag{randomHex(8), p}); });
}
void FileDrop::begin(const Drag &d) {
  cancelRelease(); // one drag at a time
  drag_ = d.id, dragName_ = d.plan.name(), dragItems_ = int(d.plan.items.size());
  on_.send(dragStart(d.id, d.plan));
  for (size_t k = 0; k < d.plan.list.size(); k++) {
    const auto &f = d.plan.list[k];
    const auto j = std::make_shared<Job>();
    j->path = f.path, j->rel = f.rel, j->size = f.size, j->drag = d.id, j->index = int(k), j->count = int(d.plan.list.size());
    queue_.push_back(j);
  }
  next();
}
void FileDrop::cancelRelease() {
  drops_++;
  drain([](const Job &j) { return j.release; });
  cancelWhere([](const File &f) { return f.release; });
  if (!drag_.empty()) stopDrag(std::exchange(drag_, ""), true);
}
void FileDrop::stopDrag(const std::string &drag, bool tell) {
  if (tell) on_.send(Json{{"t", "drag.cancel"}, {"drag", drag}});
  drain([&](const Job &j) { return j.drag == drag; });
  cancelWhere([&](const File &f) { return f.drag == drag; });
}
// The other side says how the drag ended: dropped (where), or not: nothing more is sent.
void FileDrop::dragEnd(const Json &m) {
  if (drag_.empty() || !m["drag"].is(drag_)) return;
  const std::string drag = std::exchange(drag_, ""), where = m["where"].s();
  fprintf(stderr, "[drag] out, %s (%s)\n", m["result"].c(), dragName_.c_str());
  if (m["result"].is("dropped")) {
    return report(dragName_, true, "Dropped on {name}" + (where.empty() ? "" : " in " + where), where.empty() ? "Dropped on {name}" : "Dropped on {name} in {folder}", where.empty() ? Json() : Json{{"folder", where}}, dragItems_);
  }
  stopDrag(drag, false);
  const char *const why = m["result"].is("failed") ? "{Name} couldn’t take the drag" : "Drag cancelled";
  report(dragName_, false, why, why, {}, dragItems_);
}

// ---- the queue

void FileDrop::queued(const BatchPtr &b) {
  for (size_t k = 0; k < b->list->size(); k++) {
    const auto &f = (*b->list)[k];
    const auto j = std::make_shared<Job>();
    j->path = f.path, j->rel = f.rel, j->size = f.size, j->batch = b->id, j->kind = b->kind, j->index = int(k), j->count = int(b->list->size());
    queue_.push_back(j);
  }
  if (b->kind == "send") sortQueue();
  changed();
  next();
}
void FileDrop::sortQueue() {
  std::map<std::string, std::pair<double, size_t>> rank; // its place in the outbox's order, then which was here first
  for (const auto &j : queue_) if (!rank.count(j->batch)) rank[j->batch] = {j->batch.empty() ? 0 : outbox_.rank(j->batch), rank.size()};
  // In order already: left alone. Files of two drags with a paste between them stay as they came.
  const auto before = [&](const JobPtr &a, const JobPtr &b) {
    const double x = rank[a->batch].first, y = rank[b->batch].first;
    return x != y ? x < y : a->batch == b->batch && a->index < b->index;
  };
  if (std::adjacent_find(queue_.begin(), queue_.end(), [&](const JobPtr &a, const JobPtr &b) { return before(b, a); }) == queue_.end()) return;
  std::stable_sort(queue_.begin(), queue_.end(), [&](const JobPtr &a, const JobPtr &b) {
    const auto x = rank[a->batch], y = rank[b->batch];
    return x != y ? x < y : a->index < b->index;
  });
}
void FileDrop::drain(const std::function<bool(const Job &)> &out) {
  queue_.erase(std::remove_if(queue_.begin(), queue_.end(), [&](const JobPtr &j) { return out(*j); }), queue_.end());
}
// The queue's order changed: so does ours, and when every place is taken by files that come later now, the last of them that
// can go on later lets the first one through.
void FileDrop::reorder() {
  sortQueue();
  next();
  if (queue_.empty()) return;
  const double rank = outbox_.rank(queue_.front()->batch);
  FilePtr last;
  for (const auto &f : active_) {
    if (f->rs.kind() == Json::Null || !f->sending || f->yielded || outbox_.rank(f->batch) <= rank) continue;
    if (!last || outbox_.rank(f->batch) > outbox_.rank(last->batch)) last = f;
  }
  if (!last) return;
  last->yielded = true;
  on_.send(Json{{"t", "file.cancel"}, {"id", last->id}, {"hold", true}});
  stop(last);
  current_ = active_.empty() ? nullptr : active_.back();
}
void FileDrop::next() {
  while (!queue_.empty()) {
    const Fast *f = fast();
    if (sending_ >= (f ? f->parallelFor(int64_t(queue_.front()->size)) : 1)) return;
    const JobPtr j = queue_.front();
    queue_.pop_front();
    sending_++;
    run(j);
  }
}
void FileDrop::slot() {
  sending_--;
  if (std::exchange(nextLater_, true)) return;
  loop_.post([this, alive = std::weak_ptr<bool>(alive_)] {
    if (!alive.expired()) nextLater_ = false, next();
  });
}

// ---- one file

void FileDrop::run(const JobPtr &j) {
  j->file = nullptr;
  if (!on_.connected()) return failed(j, local("Not connected to {name}"));
  if (j->size > kMaxBytes) return failed(j, local("Too big"));
  const auto f = std::make_shared<File>();
  f->id = randomHex(8), f->name = places::base(j->path), f->size = j->size, f->index = j->index, f->count = j->count, f->release = j->release, f->drag = j->drag, f->batch = j->batch;
  current_ = j->file = f;
  active_.push_back(f);
  changed();
  if (!j->batch.empty()) tx_.file(j->batch, f->id, f->name, j->size);
  if (j->kind != "send") return offer(j);
  // As it is now: its size may not be what it was when it was put in the queue.
  looking_.push_back(j);
  look(j->path, [this, j, f](const Outbox::File &now) {
    f->looked = true, f->mtime = now.mtime;
    if (now.size >= 0 && now.size != j->size && active(f)) {
      if (const auto b = find(j->batch)) b->bytes += now.size - j->size;
      j->size = f->size = now.size;
      tx_.file(j->batch, f->id, f->name, now.size);
    }
    while (!looking_.empty() && looking_.front()->file->looked) {
      const JobPtr k = looking_.front();
      looking_.pop_front();
      if (active(k->file)) offer(k);
      else failed(k, local("Cancelled"));
    }
  });
}
void FileDrop::offer(const JobPtr &j) {
  const FilePtr f = j->file;
  Json o{{"t", "file.offer"}, {"id", f->id}, {"name", f->name}, {"size", j->size}, {"index", j->index}, {"count", j->count}};
  if (!j->drag.empty()) o.set("drop", "drag"), o.set("drag", j->drag), o.set("rel", j->rel);
  else if (!j->batch.empty()) {
    const auto b = find(j->batch);
    o.set("drop", j->kind), o.set("batch", j->batch), o.set("rel", j->rel);
    if (b) o.set("bytes", b->bytes); // the batch's, for the receiver's progress
    if (b && !b->cont.empty()) o.set("cont", b->cont);
    if (j->kind == "send") o.set("q", 1); // we take files.ctl
    if (f->mtime >= 0 && (!Partials::big(int64_t(j->size)) || resumable(fast()))) o.set("rs", Json{{"id", Partials::fileId(b && !b->cont.empty() ? b->cont : j->batch, j->rel)}, {"m", f->mtime}});
  } else if (j->release) o.set("drop", "release");
  else {
    o.set("drop", "point");
    if (j->at["x"].kind() == Json::Number) o.set("x", j->at["x"]), o.set("y", j->at["y"]);
  }
  const Json rs = o["rs"];
  request(j, o, {"file.accept", "file.refuse", "file.cancel"}, on_.slow && on_.slow() ? kAnswerSlowMs : kAnswerMs, [this, j, rs](const Json &a) {
    if (a["t"].is("file.accept")) return accepted(j, rs, a);
    if (!a["t"].is("file.refuse")) return failed(j, local("Cancelled"));
    const std::string why = a["why"].s();
    Error e = local(why == "not_allowed" ? "{Name} doesn’t accept dropped files (its Files tab)" : why == "too_big" ? "Too big for {name}" : why == "busy" ? "{Name} is busy with another file" : why == "no_space" ? "Not enough space on {name}" : "{Name} refused it");
    e.refused = why;
    failed(j, e);
  });
}
void FileDrop::accepted(const JobPtr &j, const Json &offered, const Json &a) {
  const FilePtr f = j->file;
  if (js::truthy(offered) && js::truthy(a["rs"])) { // it can go on with this one
    if (js::truthy(a["rs"]["done"])) { // it came whole before we were cut off
      moved(j, j->size, true, true);
      arrived(j);
      return went(j);
    }
    const auto have = Partials::unpack(a["rs"]["have"], int64_t(j->size));
    f->rs = Json{{"key", offered["id"].s() + ":" + Json::number(double(f->mtime))}, {"have", segments(have)}};
    if (const double n = held(have, j->size)) moved(j, n, true, true);
  }
  f->sending = true;
  const Fast *x = fast();
  if (!x || !x->usable()) return old(j);
  x->send(f->id, j->path, int64_t(j->size), [this, alive = std::weak_ptr<bool>(alive_), j, f](int64_t n) {
    if (alive.expired() || !active(f)) return;
    const int64_t t = loop_.now();
    const bool show = t - f->shown >= kShowMs;
    if (show) f->shown = t;
    moved(j, double(n), show);
  }, [this, alive = std::weak_ptr<bool>(alive_), j, f](const FileError *e, const std::string &sha) {
    // Later: it may end inside cancel().
    loop_.post([this, alive, j, f, sha, e = e ? std::optional<FileError>(*e) : std::nullopt] {
      if (alive.expired()) return;
      if (!e) return ended(j, sha);
      if (!active(f)) return loop_.post([this, alive, j] { if (!alive.expired()) failed(j, local("Cancelled")); }); // after those that only waited for an answer
      if (!e->early) {
        if (f->rs.kind() == Json::Null) on_.send(Json{{"t", "file.cancel"}, {"id", f->id}}); // else failed() says hold
        return failed(j, {e->message});
      }
      f->rs = Json(); // from its start then
      fprintf(stderr, "[files] fast files didn’t work (%s): sending the usual way\n", e->message.c_str());
      old(j);
    });
  }, f->rs);
}
std::optional<FileSender::Error> FileDrop::check(const File &f) const {
  if (std::none_of(active_.begin(), active_.end(), [&](const FilePtr &x) { return x.get() == &f; }) || f.cancelled) return local("Cancelled");
  if (!f.error.empty()) return Error{f.error};
  if (!on_.connected()) return local("{Name} disconnected");
  return {};
}
// The usual way.
void FileDrop::old(const JobPtr &j) {
  const auto go = [this, j] {
    const auto e = check(*j->file);
    if (e) failed(j, *e);
    return !e;
  };
  if (!go()) return;
  chunks(j->file->id, j->path, 15, true, go, [this, j](double n) { moved(j, n, true); }, [this, j](const std::string *error, const std::string &sha) {
    if (error) failed(j, {*error});
    else ended(j, sha);
  });
}
// Changed while it was sent: what's over there is a mix of both, so it goes again, from its start.
void FileDrop::ended(const JobPtr &j, const std::string &sha) {
  if (j->file->rs.kind() == Json::Null) return end(j, sha);
  look(j->path, [this, j, sha](const Outbox::File &now) {
    if (now.mtime != j->file->mtime) failed(j, local("The file changed while it was sent"));
    else end(j, sha);
  });
}
void FileDrop::end(const JobPtr &j, const std::string &sha) {
  const FilePtr f = j->file;
  Json m{{"t", "file.end"}, {"id", f->id}, {"sha256", sha}};
  if (const Fast *x = fast()) m = with(m, x->endFields(f->id)); // the ranges' hashes
  if (const auto e = check(*f)) return failed(j, *e);
  if (!j->drag.empty()) { // file.done comes when the drop target has it; drag.end says how it went
    on_.send(m);
    return went(j);
  }
  // A file that went on is read there again first, when that app was started since.
  const int ms = kDoneMs + (f->rs.kind() == Json::Null ? 0 : int(j->size / 50000));
  request(j, m, {"file.done", "file.cancel"}, ms, [this, j, f](const Json &d) {
    const bool done = d["t"].is("file.done"), ok = js::truthy(d["ok"]);
    if (!done || !ok) {
      Error e = js::truthy(d["error"]) ? Error{js::str(d["error"])} : local("{Name} couldn’t save it");
      e.final = done && !js::truthy(d["again"]);
      return failed(j, e);
    }
    if (!j->batch.empty()) return arrived(j), went(j); // listed once, on files.done
    went(j); // before it's said: the view with "Saved" must not still show it going
    const std::string path = d["path"].s();
    report(f->name, true, path.empty() ? "Saved on {name}" : "Saved on {name}: " + path, path.empty() ? "Saved on {name}" : "Saved on {name}: {path}", path.empty() ? Json() : Json{{"path", path}});
  });
}
void FileDrop::arrived(const JobPtr &j) {
  if (const auto b = find(j->batch)) b->arrived.insert(j->rel);
  outbox_.arrived(j->batch, j->rel);
  tx_.fileEnd(j->batch, j->file->id, true, j->size);
}
void FileDrop::leave(const FilePtr &f) {
  if (!f->batch.empty()) tx_.fileEnd(f->batch, f->id, false, 0); // when it didn't arrive
  active_.erase(std::remove(active_.begin(), active_.end(), f), active_.end());
  if (current_ == f) current_ = active_.empty() ? nullptr : active_.back();
}
void FileDrop::went(const JobPtr &j) {
  leave(j->file);
  slot();
}
void FileDrop::failed(const JobPtr &j, const Error &e) {
  if (const FilePtr f = j->file) {
    if (active(f) && !f->cancelled && on_.connected()) fileCancel(f->id, nullptr, f->rs.kind() != Json::Null && !e.final ? Json{{"hold", true}} : Json());
    leave(f);
  }
  slot();
  if (again(j, e)) return;
  if (j->batch.empty()) return report(places::base(j->path), false, e.message, e.key);
  const auto b = find(j->batch);
  if (!b) return;
  if (e.refused != "not_allowed") return void(b->error = e.message); // files.done says how the batch went
  take(b->id); // turned off over there: the rest won't go either
  drain([&](const Job &x) { return x.batch == b->id; });
  settle(b, false, e.message);
  report(b->name, false, e.message, e.key, {}, b->items);
}
// A file that can go on didn't get there, the session is still up: it goes again, from where it was. False: it failed (told
// to the other side when it waits for it).
bool FileDrop::again(const JobPtr &j, const Error &e) {
  const FilePtr f = j->file;
  const auto b = j->batch.empty() ? nullptr : find(j->batch);
  if (!b || !f || f->rs.kind() == Json::Null || !on_.connected()) return false;
  b->sent -= f->sent;
  tx_.fileEnd(j->batch, f->id, false, 0);
  const auto back = [this, b, j] {
    if (find(j->batch) != b) return;
    queue_.push_back(j);
    sortQueue();
    next();
  };
  if (f->yielded) return back(), true;
  if (f->cancelled || e.final) return b->sent += f->sent, false;
  if (f->sent > j->best) j->tries = 0; // it got further: not the same failure again
  j->best = std::max({j->best, 0.0, f->sent});
  j->tries++;
  fprintf(stderr, "[files] %s: %s: %s\n", f->name.c_str(), e.message.c_str(), j->tries < kTries ? "going on with it" : "given up");
  if (j->tries < kTries) return loop_.after(250 << j->tries, [alive = std::weak_ptr<bool>(alive_), back] { if (!alive.expired()) back(); }), true;
  on_.send(Json{{"t", "file.cancel"}, {"id", f->id}, {"batch", j->batch}, {"skip", true}}); // it isn't coming: the batch can end
  return false;
}
// held: bytes that were there from before (no speed).
void FileDrop::moved(const JobPtr &j, double n, bool show, bool held) {
  const FilePtr f = j->file;
  f->sent += n;
  const auto b = j->batch.empty() ? nullptr : find(j->batch);
  if (b) b->sent += n;
  if (!j->batch.empty() && held) tx_.file(j->batch, f->id, f->name, j->size, n);
  else if (!j->batch.empty()) tx_.add(j->batch, f->id, n);
  const int64_t t = loop_.now();
  if (!show || t - shownAt_ < kShowMs) return;
  shownAt_ = t;
  if (b && on_.batch) on_.batch(progress(*b));
  changed();
}

// ---- answers

void FileDrop::request(const JobPtr &j, const Json &m, std::vector<std::string> types, int ms, std::function<void(const Json &)> then) {
  const std::string id = m["id"].s();
  Waiter w;
  w.n = ++asked_, w.types = std::move(types), w.answer = std::move(then), w.fail = [this, j](const Error &e) { failed(j, e); };
  w.timer = loop_.after(ms, [this, id] {
    const auto x = waiters_.find(id);
    x->second.timer = 0;
    const auto fail = std::move(x->second.fail);
    waiters_.erase(x);
    fail(local("{Name} didn’t answer"));
  });
  waiters_[id] = std::move(w);
  if (!on_.send(m)) reject(id, local("{Name} disconnected"));
}
// Later: what goes on now isn't to change under it.
void FileDrop::reject(const std::string &id, const Error &e) {
  const auto x = waiters_.find(id);
  if (x == waiters_.end()) return;
  loop_.cancel(x->second.timer);
  loop_.post([alive = std::weak_ptr<bool>(alive_), fail = std::move(x->second.fail), e] { if (!alive.expired()) fail(e); });
  waiters_.erase(x);
}
void FileDrop::answer(const Json &m) {
  const std::string &t = m["t"].s(), &id = m["id"].s();
  const auto x = std::find_if(active_.begin(), active_.end(), [&](const FilePtr &f) { return f->id == id; });
  const FilePtr f = x == active_.end() ? nullptr : *x;
  const bool done = t == "file.done", again = js::truthy(m["again"]), error = js::truthy(m["error"]);
  if (f && t == "file.cancel") f->cancelled = true;
  if (f && done && !js::truthy(m["ok"])) {
    f->error = error ? js::str(m["error"]) : "{Name} couldn’t save it";
    if (const auto b = find(f->batch); b && !again && error) b->error = js::cut(js::str(m["error"]), 300); // files.done follows at once
  }
  if (f && done && again && f->rs.kind() != Json::Null) if (const Fast *y = fast()) y->cancel(id); // what's still going of it stops; it goes again
  const auto w = waiters_.find(id);
  if (w == waiters_.end() || std::find(w->second.types.begin(), w->second.types.end(), t) == w->second.types.end()) return;
  loop_.cancel(w->second.timer);
  const auto then = std::move(w->second.answer);
  waiters_.erase(w);
  then(m);
}

// ---- stopping, and ends

void FileDrop::stop(const FilePtr &f) {
  active_.erase(std::remove(active_.begin(), active_.end(), f), active_.end());
  if (const Fast *x = fast()) x->cancel(f->id);
  reject(f->id, local("Cancelled"));
}
void FileDrop::endBatch(const BatchPtr &b, const Json &how) {
  take(b->id);
  drain([&](const Job &j) { return j.batch == b->id; });
  std::vector<FilePtr> l;
  for (const auto &f : active_) if (f->batch == b->id) l.push_back(f);
  if (l.empty()) fileCancel(randomHex(8), b.get(), how);
  for (const auto &f : l) fileCancel(f->id, b.get(), how);
  for (const auto &f : l) stop(f);
  current_ = active_.empty() ? nullptr : active_.back();
  loop_.post([this, alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) next(); });
}
bool FileDrop::cancelBatch(const std::string &batch) {
  const auto b = find(batch);
  if (!b) return false;
  endBatch(b, Json{{"end", true}});
  over(batch, "cancelled");
  report(b->name, false, "Cancelled", "Cancelled", {}, b->items);
  return true;
}
void FileDrop::cancel() {
  drops_++;
  queue_.clear();
  cancelWhere([](const File &) { return true; });
}
void FileDrop::cancelWhere(const std::function<bool(const File &)> &which) {
  for (const auto &f : std::vector<FilePtr>(active_)) {
    if (!which(*f)) continue;
    const auto b = f->batch.empty() ? nullptr : find(f->batch);
    fileCancel(f->id, b.get(), b ? Json{{"end", true}} : Json()); // end: what's there of it goes too
    if (b) {
      take(b->id);
      over(b->id, "cancelled");
      drain([&](const Job &j) { return j.batch == b->id; });
      report(b->name, false, "Cancelled", "Cancelled", {}, b->items);
    }
    stop(f);
  }
  current_ = active_.empty() ? nullptr : active_.back();
  changed();
}
void FileDrop::batchDone(const std::string &batch, bool ok, const Json &where) {
  const auto b = take(batch);
  if (!b) return;
  drain([&](const Job &j) { return j.batch == batch; });
  if (on_.batch) on_.batch(progress(*b, true, ok));
  settle(b, ok, b->error.empty() ? "Not everything arrived" : b->error);
  // Its last file may not have left yet (files.done can come first): not shown going any more.
  if (current_ && current_->batch == batch) {
    current_ = nullptr;
    for (const auto &f : active_) if (f->batch != batch) current_ = f;
  }
  const std::string folder = where.kind() == Json::String ? js::cut(where.s(), 300) : "";
  if (!ok) report(b->name, false, "Not everything arrived", "Not everything arrived", folder.empty() ? Json() : Json{{"folder", folder}}, b->items);
  else report(b->name, true, folder.empty() ? "Sent" : "Sent to " + folder, folder.empty() ? "Sent" : "Sent to {folder}", folder.empty() ? Json() : Json{{"folder", folder}}, b->items);
}
// A batch ended over there: gone from the queue, or (Send files) what didn't arrive waits for Retry.
void FileDrop::settle(const BatchPtr &b, bool ok, const std::string &error) {
  if (!ok && b->kind == "send" && std::any_of(b->list->begin(), b->list->end(), [&](const auto &f) { return !b->arrived.count(f.rel); }) && keepRest(*b, "failed", error)) return void(tx_.stop(b->id));
  over(b->id, ok ? "done" : "failed", ok ? "" : error);
}

void FileDrop::report(const std::string &name, bool ok, const std::string &text, const std::string &key, const Json &vars, int items) {
  const int64_t t = loop_.now();
  last = Json{{"name", name.empty() ? Json() : Json(name)}, {"ok", ok}, {"text", text}, {"at", t}};
  if (!key.empty()) last.set("messageKey", key), last.set("messageVars", vars);
  if (items > 1) last.set("itemCount", items);
  if (!name.empty()) {
    Json s{{"name", name}, {"ok", ok}, {"at", t}};
    if (items > 1) s.set("files", items);
    sent_.push_front(std::move(s));
    if (sent_.size() > kMostSent) sent_.pop_back();
  }
  changed();
}
Json FileDrop::view() const {
  const FilePtr f = current_;
  const auto b = f && !f->batch.empty() ? find(f->batch) : nullptr;
  return Json{{"current", f ? Json{{"name", f->name}, {"size", f->size}, {"sent", f->sent}, {"index", f->index}, {"count", f->count}} : Json()},
      {"batch", b ? Json{{"id", b->id}, {"name", b->name}, {"files", b->files}, {"index", f->index}, {"bytes", b->bytes}, {"sent", b->sent}, {"kind", b->kind}} : Json()},
      {"queued", queue_.size()}, {"outbox", outbox_.view()}, {"outboxPeer", outbox_.last().name}, {"sent", Json::List(sent_.begin(), sent_.end())}, {"last", last}};
}

// ---- the Mac ----

namespace {
// A name as one part of a path of the protocol: no ':', '\' or control letters.
std::string segment(const std::string &n) {
  std::string o = n;
  for (auto &c : o) if (uint8_t(c) < 32 || c == ':' || c == '\\') c = '_';
  return o;
}
constexpr int kDeepest = 32;
} // namespace

FileSender::Plan FileSend::planOf(const std::vector<std::string> &paths) {
  Plan p;
  // How big, or -1: not taken.
  const std::function<double(const std::string &, const std::string &, int)> walk = [&](const std::string &abs, const std::string &rel, int depth) -> double {
    const auto s = places::look(abs);
    if (s.file) {
      if (p.list.size() >= kMostFiles) return -1;
      p.list.push_back({abs, rel, double(s.size), s.mtime});
      p.bytes += double(s.size);
      return double(s.size);
    }
    if (!s.folder || depth > kDeepest) return -1;
    p.dirs.push_back(rel);
    double total = 0;
    for (const auto &n : sorted(abs)) if (n != ".DS_Store") total += std::max(0.0, walk(places::join(abs, n), rel + "/" + segment(n), depth + 1));
    return total;
  };
  std::set<std::string> seen;
  for (const auto &path : paths) {
    const std::string name = segment(places::base(path));
    if (name.empty() || name == "." || name == ".." || seen.count(name)) continue;
    const auto s = places::look(path);
    if (!s.there) continue;
    p.there = true;
    const double size = walk(path, name, 1);
    if (size < 0) continue;
    seen.insert(name);
    p.items.push_back({name, s.folder, size});
  }
  return p;
}

FileSend::FileSend(Loop &loop, Disk &disk, Transfers &tx, Outbox &outbox, std::string device, Hooks hooks, Recent recent) : FileSender(loop, disk, tx, outbox, std::move(device), std::move(hooks)), recent_(recent ? std::move(recent) : std::make_shared<std::deque<Json>>()) {}
FileSend::~FileSend() { loop_.cancel(changeTimer_); }

FileSend::FilePtr FileSend::find(const std::string &id) const {
  const auto x = byId_.find(id);
  return x == byId_.end() ? nullptr : files_.at(x->second);
}
std::vector<FileSend::FilePtr> FileSend::all() const {
  std::vector<FilePtr> l;
  for (const auto &[n, f] : files_) l.push_back(f);
  return l;
}
void FileSend::drop(const FilePtr &f) {
  byId_.erase(f->id);
  files_.erase(f->n);
}
std::string FileSend::other() const {
  const std::string n = on_.connected() ? peer().name : "";
  return n.empty() ? "the other computer" : n;
}

void FileSend::opened() {
  peerDrag_ = true;
  sendPolicy();
  if (on_.policy) on_.policy();
}
void FileSend::sendPolicy() { on_.send(Json{{"t", "drag.policy"}, {"accept", !on_.allowed || on_.allowed()}}); }
void FileSend::message(const Json &m) {
  const std::string &t = m["t"].s();
  const auto f = find(m["id"].s());
  const auto b = f && !f->batch.empty() ? FileSender::find(f->batch) : nullptr;
  if (t == "file.accept") {
    if (f && f->state == State::Offered) f->state = State::Accepted, accepted(f, m);
    next();
  } else if (t == "file.refuse") {
    const std::string why = "refused (" + (js::truthy(m["why"]) ? js::str(m["why"]) : "no reason") + ")";
    if (b) b->error = m["why"].is("no_space") ? "Not enough space there" : why;
    if (f) finish(f, false, why);
  } else if (t == "file.done" && f) {
    const bool ok = js::truthy(m["ok"]);
    if (b && ok) arrived(f, b);
    else if (b && js::truthy(m["again"]) && f->rs.kind() != Json::Null) { // what's still going of it stops; it goes again
      if (const Fast *x = fast()) x->cancel(f->id);
      return again(f, js::truthy(m["error"]) ? js::str(m["error"]) : "the transfer stopped", false);
    } else if (b && js::truthy(m["error"])) b->error = js::cut(js::str(m["error"]), 300);
    finish(f, ok, ok ? m["path"].s() : m["error"].s());
  } else if (t == "file.cancel") {
    if (f) finish(f, false, "cancelled on " + other());
  } else if (t == "files.done") batchDone(m["batch"].s(), js::truthy(m["ok"]), js::truthy(m["cancelled"]), m["where"]);
  else if (t == "files.ctl") ctl(m);
  else if (t == "drag.end") dragEnd(m["drag"].s(), m["result"].s(), m["where"]);
  else if (t == "drag.policy") {
    peerDrag_ = m["accept"].kind() != Json::Bool || m["accept"].yes();
    if (on_.policy) on_.policy();
    changed();
  }
}
void FileSend::closed() {
  session_++;
  // Send files cut off: what hadn't arrived goes again when the device is back.
  for (const auto &b : std::vector<BatchPtr>(batches_)) if (b->kind == "send" && keepRest(*b, "cut")) forget(b->id), tx_.stop(b->id);
  for (const auto &f : all()) finish(f, false, "the other computer disconnected");
  for (const auto &d : std::vector<Drag>(drags_)) dragEnd(d.id, "failed", {});
  for (const auto &b : std::vector<BatchPtr>(batches_)) batchDone(b->id, false, false, {});
}

std::string FileSend::startDrag(const Plan &p, std::string drag) {
  if (drag.empty()) drag = Outbox::uuid();
  drags_.push_back({drag, p.name(), p.bytes});
  on_.send(dragStart(drag, p));
  for (size_t k = 0; k < p.list.size(); k++) {
    const auto &x = p.list[k];
    const auto f = std::make_shared<File>();
    f->name = x.rel.substr(x.rel.rfind('/') + 1), f->size = x.size, f->path = x.path, f->rel = x.rel, f->drag = drag, f->index = int(k), f->count = int(p.list.size());
    add(f);
  }
  offers();
  changed();
  return drag;
}
void FileSend::queued(const BatchPtr &b) {
  for (size_t k = 0; k < b->list->size(); k++) {
    const auto &x = (*b->list)[k];
    const auto f = std::make_shared<File>();
    f->name = x.rel.substr(x.rel.rfind('/') + 1), f->size = x.size, f->path = x.path, f->rel = x.rel, f->batch = b->id, f->index = int(k), f->count = int(b->list->size()), f->mtime = x.mtime;
    add(f);
  }
  offers();
  changed();
}
void FileSend::add(const FilePtr &f) {
  f->id = Outbox::uuid(), f->sent = 0, f->state = State::New, f->rs = Json(), f->sending = false, f->n = ++n_;
  files_[f->n] = f, byId_[f->id] = f->n;
  toOffer_.push_back(f);
}
// A few at a time: ten thousand at once would hold up everything else for a moment.
void FileSend::offers() {
  if (offering_) return;
  for (int k = 0; k < kOffersAtOnce && !toOffer_.empty();) {
    const FilePtr f = toOffer_.front();
    toOffer_.pop_front();
    if (here(f, f->id) && f->state == State::New) offer(f), k++;
  }
  if (toOffer_.empty()) return;
  offering_ = true;
  loop_.post([this, alive = std::weak_ptr<bool>(alive_)] {
    if (!alive.expired()) offering_ = false, offers();
  });
}
void FileSend::offer(const FilePtr &f) {
  f->state = State::Offered;
  Json o{{"t", "file.offer"}, {"id", f->id}, {"name", f->name}, {"size", f->size}, {"rel", f->rel}, {"index", f->index}, {"count", f->count}};
  if (!f->drag.empty()) return o.set("drop", "drag"), o.set("drag", f->drag), void(on_.send(o));
  const auto b = FileSender::find(f->batch);
  o.set("drop", b->kind), o.set("batch", b->id), o.set("count", b->files), o.set("bytes", b->bytes); // the batch's, for the receiver's progress
  if (!b->cont.empty()) o.set("cont", b->cont);
  f->tid.clear();
  if (b->kind == "send") {
    o.set("q", 1); // we take files.ctl
    if (f->mtime >= 0 && (!Partials::big(int64_t(f->size)) || resumable(fast()))) { // a small one: only to hear that it came
      f->tid = Partials::fileId(b->root(), f->rel);
      o.set("rs", Json{{"id", f->tid}, {"m", f->mtime}});
    }
  }
  on_.send(o);
}
// The other side takes it; with rs it says what it has of it already.
void FileSend::accepted(const FilePtr &f, const Json &m) {
  const auto b = f->batch.empty() ? nullptr : FileSender::find(f->batch);
  if (b && !f->tid.empty() && js::truthy(m["rs"])) {
    tx_.file(f->batch, f->id, f->name, f->size);
    if (js::truthy(m["rs"]["done"])) return arrived(f, b), finish(f, true, ""); // it came whole before we were cut off
    const auto have = Partials::unpack(m["rs"]["have"], int64_t(f->size));
    f->rs = Json{{"key", f->tid + ":" + Json::number(double(f->mtime))}, {"have", segments(have)}};
    f->sent = held(have, f->size);
    if (f->sent) tx_.file(f->batch, f->id, f->name, f->size, f->sent);
  }
  const FilePtr last = ready_.empty() ? nullptr : ready_.back();
  ready_.push_back(f);
  if (last && here(last, last->id) && last->batch != f->batch) sortReady();
}
void FileSend::arrived(const FilePtr &f, const BatchPtr &b) {
  b->arrived.insert(f->rel);
  outbox_.arrived(f->batch, f->rel);
  tx_.fileEnd(f->batch, f->id, true, f->size);
}
// Batches in the queue's order; each keeps its own.
void FileSend::sortReady() {
  std::map<std::string, double> ranks;
  for (const auto &f : ready_) if (!ranks.count(f->batch)) ranks[f->batch] = rank(f);
  const auto of = [&](const FilePtr &f) { return here(f, f->id) ? ranks[f->batch] : 0; }; // one that's gone goes first: next() skips it
  std::stable_sort(ready_.begin(), ready_.end(), [&](const FilePtr &a, const FilePtr &b) { return of(a) < of(b); });
}
void FileSend::reorder() {
  sortReady();
  next();
  if (ready_.empty() || !here(ready_.front(), ready_.front()->id)) return;
  const double r = rank(ready_.front());
  FilePtr last;
  for (const auto &[n, f] : files_) if (f->rs.kind() != Json::Null && f->sending && rank(f) > r && (!last || rank(f) > rank(last))) last = f;
  if (!last) return;
  if (const Fast *x = fast()) x->cancel(last->id);
  on_.send(Json{{"t", "file.cancel"}, {"id", last->id}, {"hold", true}});
  drop(last);
  tx_.fileEnd(last->batch, last->id, false, 0);
  add(last);
  offers();
}
// A file that can go on didn't get there, the session is still up: it's offered again. tell: the other side keeps what it
// has (it said so itself when it asked).
void FileSend::again(const FilePtr &f, const std::string &why, bool tell) {
  if (!here(f, f->id)) return;
  drop(f);
  tx_.fileEnd(f->batch, f->id, false, 0);
  if (tell) on_.send(Json{{"t", "file.cancel"}, {"id", f->id}, {"hold", true}});
  if (f->sent > f->best) f->tries = 0; // it got further: not the same failure again
  f->best = std::max({f->best, 0.0, f->sent});
  f->tries++;
  fprintf(stderr, "[files] %s: %s: %s\n", f->name.c_str(), why.c_str(), f->tries < kTries ? "going on with it" : "given up");
  const auto b = FileSender::find(f->batch);
  if (!b) return;
  if (f->tries >= kTries) {
    b->error = why;
    on_.send(Json{{"t", "file.cancel"}, {"id", f->id}, {"batch", f->batch}, {"skip", true}}); // it isn't coming: the batch can end
    return;
  }
  loop_.after(250 << f->tries, [this, alive = std::weak_ptr<bool>(alive_), f, b] {
    if (alive.expired() || FileSender::find(f->batch) != b) return;
    look(f->path, [this, f, b](const Outbox::File &now) {
      if (FileSender::find(f->batch) != b) return;
      if (now.size >= 0) b->bytes += now.size - f->size, f->size = now.size; // gone: sending it says so
      f->mtime = now.mtime;
      add(f);
      offers();
    });
  });
}

// In the order they were offered: one at a time, or a few at once with fast files.
void FileSend::next() {
  for (;;) {
    while (!ready_.empty() && (!here(ready_.front(), ready_.front()->id) || ready_.front()->state != State::Accepted)) ready_.pop_front(); // gone
    if (ready_.empty()) return;
    const FilePtr f = ready_.front();
    const Fast *x = fast();
    if (pumping_ >= (x ? x->parallelFor(int64_t(f->size)) : 1)) return;
    ready_.pop_front();
    pumping_++;
    pump(f);
  }
}
void FileSend::slot() {
  pumping_--;
  if (std::exchange(nextLater_, true)) return;
  loop_.post([this, alive = std::weak_ptr<bool>(alive_)] {
    if (!alive.expired()) nextLater_ = false, next();
  });
}
void FileSend::pump(const FilePtr &f) {
  f->state = State::Sending;
  if (!f->batch.empty() && f->rs.kind() == Json::Null) tx_.file(f->batch, f->id, f->name, f->size);
  const Fast *x = fast();
  if (!x || !x->usable()) return old(f);
  if (f->rs.kind() == Json::Null) return quick(f);
  look(f->path, [this, f, id = f->id](const Outbox::File &now) {
    if (!here(f, id)) return slot();
    if (now.mtime != f->mtime) return again(f, "the file changed", true), slot();
    quick(f);
  });
}
void FileSend::quick(const FilePtr &f) {
  const Fast *x = fast();
  if (!x || !x->usable()) return f->rs = Json(), old(f);
  f->sending = true, f->shown = f->sent;
  const std::string id = f->id;
  x->send(id, f->path, int64_t(f->size), [this, alive = std::weak_ptr<bool>(alive_), f, id](int64_t n) {
    if (alive.expired() || !here(f, id)) return;
    f->sent += double(n);
    if (!f->batch.empty()) tx_.add(f->batch, id, double(n));
    if (f->sent - f->shown >= 4 * 1024 * 1024) f->shown = f->sent, changed();
  }, [this, alive = std::weak_ptr<bool>(alive_), f, id](const FileError *e, const std::string &sha) {
    // Later: it may end inside cancel().
    loop_.post([this, alive, f, id, sha, e = e ? std::optional<FileError>(*e) : std::nullopt] {
      if (alive.expired()) return;
      if (!here(f, id)) return slot(); // cancelled
      if (!e && f->rs.kind() == Json::Null) return sentAll(f, sha, true), slot();
      if (!e) {
        return look(f->path, [this, f, id, sha](const Outbox::File &now) {
          // Changed while it was sent: what's over there is a mix of both, so it goes again, from its start.
          if (here(f, id) && now.mtime != f->mtime) again(f, "the file changed while it was sent", true);
          else if (here(f, id)) sentAll(f, sha, true);
          slot();
        });
      }
      if (e->early) {
        fprintf(stderr, "[files] fast files didn’t work (%s): sending the usual way\n", e->message.c_str());
        f->rs = Json(); // from its start then
        return old(f);
      }
      if (f->rs.kind() != Json::Null) again(f, e->message, true);
      else on_.send(Json{{"t", "file.cancel"}, {"id", id}}), finish(f, false, e->message);
      slot();
    });
  }, f->rs);
}
void FileSend::sentAll(const FilePtr &f, const std::string &sha, bool fields) {
  Json m{{"t", "file.end"}, {"id", f->id}, {"sha256", sha}};
  if (const Fast *x = fields ? fast() : nullptr) m = with(m, x->endFields(f->id)); // the ranges' hashes
  on_.send(m);
}
void FileSend::old(const FilePtr &f) {
  const std::string id = f->id;
  chunks(id, f->path, 10, false, [this, f, id] {
    const bool on = here(f, id) && on_.connected();
    if (!on) slot();
    return on;
  }, [this, f, id, n = 0](double bytes) mutable {
    f->sent += bytes;
    if (!f->batch.empty()) tx_.add(f->batch, id, bytes);
    if (++n % 64 == 0) changed();
  }, [this, f, id](const std::string *error, const std::string &sha) {
    if (error) {
      on_.send(Json{{"t", "file.cancel"}, {"id", id}});
      if (here(f, id)) finish(f, false, *error);
    } else if (here(f, id)) sentAll(f, sha, false);
    slot();
  });
}

void FileSend::finish(const FilePtr &f, bool ok, const std::string &info) {
  drop(f);
  if (!f->batch.empty() && !ok) tx_.fileEnd(f->batch, f->id, false, 0);
  if (f->batch.empty() && f->drag.empty()) remember(Json{{"name", f->name}, {"size", f->size}, {"at", loop_.now()}, {"ok", ok}, {ok ? "where" : "error", info}}); // the others once, on files.done or drag.end
  changed();
}
void FileSend::remember(Json r) {
  recent_->push_front(std::move(r));
  if (recent_->size() > kMostSent) recent_->pop_back();
}
void FileSend::clearRecent() {
  recent_->clear();
  changed();
}
void FileSend::endBatch(const BatchPtr &b, const Json &how) {
  bool told = false;
  for (const auto &f : all()) {
    if (f->batch != b->id || f->state == State::New) continue;
    if (const Fast *x = fast()) x->cancel(f->id);
    fileCancel(f->id, b.get(), how);
    told = true;
  }
  if (!told) fileCancel(Outbox::uuid(), b.get(), how);
  forget(b->id);
}
void FileSend::forget(const std::string &batch) {
  take(batch);
  for (const auto &f : all()) if (f->batch == batch) drop(f);
  changed();
}
bool FileSend::cancelBatch(const std::string &batch) {
  const auto b = FileSender::find(batch);
  if (!b) return false;
  endBatch(b, Json{{"end", true}});
  batches_.push_back(b); // for its line in Recent
  batchDone(batch, false, true, {});
  return b->files > 0;
}
void FileSend::cancel() {
  for (const auto &b : std::vector<BatchPtr>(batches_)) cancelBatch(b->id);
}
void FileSend::batchDone(const std::string &batch, bool ok, bool cancelled, const Json &where) {
  const auto b = FileSender::find(batch);
  if (!b) return;
  // In the queue: over, or (Send files) what didn't arrive waits for Retry.
  const std::string error = b->error.empty() ? "Not everything arrived" : b->error;
  if (!ok && !cancelled && b->kind == "send" && std::any_of(b->list->begin(), b->list->end(), [&](const auto &f) { return !b->arrived.count(f.rel); }) && keepRest(*b, "failed", error)) tx_.stop(batch);
  else over(batch, cancelled ? "cancelled" : ok ? "done" : "failed", ok ? "" : error);
  take(batch);
  for (const auto &f : all()) if (f->batch == batch) drop(f);
  Json r{{"name", b->name}, {"size", b->bytes}, {"at", loop_.now()}, {"ok", ok}};
  if (ok) r.set("where", where.kind() == Json::String ? js::cut(where.s(), 300) : "");
  else r.set("error", cancelled ? "cancelled" : "not everything arrived");
  remember(std::move(r));
  if (on_.batch) on_.batch(progress(*b, true, ok));
  changed();
}

bool FileSend::hasDrag(const std::string &drag) const {
  return std::any_of(drags_.begin(), drags_.end(), [&](const Drag &d) { return d.id == drag; }) || std::any_of(files_.begin(), files_.end(), [&](const auto &x) { return x.second->drag == drag; });
}
void FileSend::cancelDrag(const std::string &drag, bool tell) {
  if (tell && std::any_of(drags_.begin(), drags_.end(), [&](const Drag &d) { return d.id == drag; })) on_.send(Json{{"t", "drag.cancel"}, {"drag", drag}});
  for (const auto &f : all()) {
    if (f->drag != drag || drag.empty()) continue;
    if (const Fast *x = fast()) x->cancel(f->id);
    if (f->state != State::New) on_.send(Json{{"t", "file.cancel"}, {"id", f->id}});
    finish(f, false, "cancelled");
  }
  if (tell) dragEnd(drag, "cancelled", {});
}
void FileSend::forgetDrag(const std::string &drag) {
  cancelDrag(drag, false);
  drags_.erase(std::remove_if(drags_.begin(), drags_.end(), [&](const Drag &d) { return d.id == drag; }), drags_.end());
  changed();
}
void FileSend::dragEnd(const std::string &drag, const std::string &result, const Json &where) {
  const auto x = std::find_if(drags_.begin(), drags_.end(), [&](const Drag &d) { return d.id == drag; });
  if (x == drags_.end()) return;
  const Drag d = *x;
  drags_.erase(x);
  fprintf(stderr, "[drag] out %s: %s\n", drag.c_str(), result.c_str());
  const bool ok = result == "dropped";
  if (!ok) cancelDrag(drag, false);
  Json r{{"name", d.name}, {"size", d.bytes}, {"at", loop_.now()}, {"ok", ok}};
  if (ok) r.set("where", where.kind() == Json::String ? js::cut(where.s(), 300) : "");
  else r.set("error", result == "failed" ? other() + " couldn’t take it" : "cancelled");
  remember(std::move(r));
  if (on_.dragEnded) on_.dragEnded(drag);
  changed();
}

// The last one always goes: ten thousand small files would redraw the window for each.
void FileSend::changed() {
  if (changeTimer_) return void(changeLater_ = true);
  if (on_.changed) on_.changed();
  changeTimer_ = loop_.after(250, [this] {
    changeTimer_ = 0;
    if (std::exchange(changeLater_, false)) changed();
  });
}
Json FileSend::view() const {
  std::map<std::string, std::pair<double, double>> left; // files, bytes still to go
  Json::List sending, out;
  int more = 0;
  for (const auto &[n, f] : files_) {
    if (!f->batch.empty()) left[f->batch].first++, left[f->batch].second += f->size - f->sent;
    else if (sending.size() < 5) sending.push_back(Json{{"name", f->name}, {"size", f->size}, {"sent", f->sent}});
    else more++;
  }
  for (const auto &b : batches_) out.push_back(Json{{"id", b->id}, {"kind", b->kind}, {"name", b->name}, {"items", b->items}, {"files", b->files}, {"left", left[b->id].first}, {"bytes", b->bytes}, {"sent", b->bytes - left[b->id].second}, {"at", b->at}, {"flick", b->flick}});
  return Json{{"peerDrag", peerDrag_}, {"sending", std::move(sending)}, {"sendingMore", more}, {"outBatches", std::move(out)}, {"outbox", outbox_.view()}, {"outboxPeer", outbox_.last().name}, {"sent", Json::List(recent_->begin(), recent_->end())}};
}

// ---- several devices ----

FileSender &FileSenders::add(const std::string &device, std::unique_ptr<FileSender> s) {
  all_.emplace_back(device, std::move(s));
  return *all_.back().second;
}
FileSender *FileSenders::find(const std::string &device) const {
  for (const auto &[id, s] : all_) if (id == device) return s.get();
  return nullptr;
}
FileSender *FileSenders::partner() const {
  auto *s = find(on_.partner ? on_.partner() : "");
  return s ? s : selected();
}
std::vector<FileSender *> FileSenders::all() const {
  std::vector<FileSender *> l;
  for (const auto &[id, s] : all_) l.push_back(s.get());
  return l;
}
void FileSenders::hand(const std::string &device, const Outbox::Entry &e, std::function<bool()> wanted, std::function<void(Outbox::Went)> done) {
  auto *s = device.empty() ? selected() : find(device);
  if (s) s->hand(e, std::move(wanted), std::move(done));
  else done(Outbox::Went::No);
}
bool FileSenders::pause(const std::string &batch, const std::string &why) {
  for (auto *s : all()) if (s->has(batch)) return s->pause(batch, why);
  return false;
}
bool FileSenders::cancelBatch(const std::string &batch) {
  for (auto *s : all()) if (s->has(batch)) return s->cancelBatch(batch);
  return false;
}
Json FileSenders::macView(Outbox &outbox, const std::vector<FileSend *> &l, const FileSend *s) {
  const Json wait = outbox.view();
  const std::deque<Json> empty;
  Json::List sending, out;
  double more = 0;
  for (auto *s : l) {
    const Json v = s->view();
    more += v["sendingMore"].num();
    for (const auto &x : v["sending"].list()) sending.size() < 5 ? sending.push_back(x) : void(more++);
    for (const auto &x : v["outBatches"].list()) out.push_back(x);
  }
  const auto &r = l.empty() ? empty : *l[0]->recent(); // one list for every device
  return Json{{"peerDrag", !s || s->peerDrag()}, {"sending", std::move(sending)}, {"sendingMore", more}, {"outBatches", std::move(out)}, {"outbox", wait}, {"outboxPeer", outbox.last().name}, {"sent", Json::List(r.begin(), r.end())}};
}

Json FileSenders::view(Outbox &outbox) const {
  if (const auto l = each<FileSend>(); !l.empty()) return macView(outbox, l, dynamic_cast<FileSend *>(selected()));
  const Json wait = outbox.view();
  // What the selected device's sends, else any that sends; the newest result.
  Json at, last;
  double queued = 0;
  for (auto *s : each<FileDrop>()) {
    const Json v = s->view();
    queued += v["queued"].num();
    const bool busy = js::truthy(v["current"]) || js::truthy(v["batch"]);
    if (busy && (at.kind() == Json::Null || s == selected())) at = v;
    if (js::truthy(s->last) && (!js::truthy(last) || s->last["at"].num() > last["at"].num())) last = s->last;
  }
  return Json{{"current", at["current"]}, {"batch", at["batch"]}, {"queued", queued}, {"outbox", wait}, {"outboxPeer", outbox.last().name}, {"last", last}};
}

} // namespace td
