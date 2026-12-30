// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "sending.h"
#include "crypto.h"
#include "fx2engine.h"
#include "js.h"
#include "partials.h"
#include "places.h"
#include <algorithm>
#include <cmath>
#include <filesystem>
#include <fstream>
#include <memory>
#include <openssl/evp.h>

namespace td {

namespace {
constexpr int64_t kHigh = 1024 * 1024, kMost = int64_t(16) << 40; // kMost: the largest file
constexpr size_t kChunk = 64 * 1024, kFiles = 10000;
constexpr int kShowMs = 250, kAnswerMs = 15000, kAnswerBleMs = 90000, kDoneMs = 120000, kTries = 4;
constexpr const char *kGone = "{Name} disconnected", *kCancelled = "Cancelled";

std::string refuseText(const std::string &why) {
  if (why == "not_allowed") return "{Name} doesn’t accept dropped files (its Files tab)";
  if (why == "too_big") return "Too big for {name}";
  if (why == "busy") return "{Name} is busy with another file";
  if (why == "no_space") return "Not enough space on {name}";
  return "{Name} refused it";
}
std::string uuid() {
  std::string h = randomHex(16);
  h[12] = '4', h[16] = "89ab"[h[16] & 3];
  return h.substr(0, 8) + "-" + h.substr(8, 4) + "-" + h.substr(12, 4) + "-" + h.substr(16, 4) + "-" + h.substr(20);
}
} // namespace

struct Sending::Job {
  std::string path, rel, batch, kind;
  int64_t size = 0, best = -1;
  int index = 0, count = 0, tries = 0;
};
struct Sending::Batch {
  std::string kind, name, error, cont;
  int items = 0;
  double bytes = 0, sent = 0;
  std::vector<JobPtr> jobs;
  std::set<std::string> arrived;
};
struct Sending::Cur { // a file on its way, once: another try is another one
  std::string id, name;
  JobPtr job;
  int64_t sent = 0, mtime = -1;
  Json rs; // {key, have}: it can go on with this one
  std::string rsId, error;
  bool sending = false, yielded = false, cancelled = false, over = false;
  std::vector<std::string> types; // what's waited for
  std::function<void(const Json &)> go;
  int timer = 0;
};
struct Sending::Reader {
  std::ifstream in;
  std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> hash{EVP_MD_CTX_new(), EVP_MD_CTX_free};
  int64_t seq = 0;
  struct Part {
    std::vector<std::pair<std::string, size_t>> chunks; // base64, how many bytes
    std::string sha, error;
  };
  Part read() { // on a Disk thread, one at a time
    Part p;
    std::string b(kChunk, 0);
    while (p.chunks.size() < 4) {
      in.read(b.data(), std::streamsize(kChunk));
      const size_t n = size_t(in.gcount());
      if (in.bad()) return p.error = "EIO: i/o error, read", p;
      if (n) EVP_DigestUpdate(hash.get(), b.data(), n), p.chunks.emplace_back(js::base64(std::string_view(b).substr(0, n)), n);
      if (n == kChunk) continue;
      uint8_t h[32];
      unsigned l = 0;
      EVP_DigestFinal_ex(hash.get(), h, &l);
      p.sha = toHex(std::string_view(reinterpret_cast<const char *>(h), l));
      break;
    }
    return p;
  }
};

// Folders too, each by its files' names; links are passed over, and so is what can't be read.
Sending::Plan Sending::plan(const std::vector<std::string> &paths) {
  Plan p;
  const std::function<void(const std::string &, const std::string &, int)> walk = [&](const std::string &abs, const std::string &rel, int deep) {
    const places::Stat st = places::look(abs);
    if (!st.there) return;
    if (st.folder) {
      p.dirs.push_back(rel);
      std::vector<std::string> names;
      std::error_code e;
      for (std::filesystem::directory_iterator x(std::filesystem::u8path(abs), e), end; !e && x != end; x.increment(e)) names.push_back(x->path().filename().u8string());
      std::sort(names.begin(), names.end());
      for (const std::string &n : names) {
        if (p.list.size() >= kFiles || deep > 100) return;
        walk(places::join(abs, n), rel + "/" + n, deep + 1);
      }
    } else if (st.file && st.size <= kMost && p.list.size() < kFiles) p.list.push_back({abs, rel, double(st.size)}), p.bytes += double(st.size);
  };
  for (const std::string &path : paths) {
    const std::string name = places::base(path);
    const places::Stat st = places::look(path);
    if (!st.there || name.empty()) continue;
    const double before = p.bytes;
    walk(path, name, 0);
    p.items.push_back({name, st.folder, p.bytes - before});
  }
  return p;
}

Sending::Sending(Loop &loop, Disk &disk, Files &files, Transfers &tx, Outbox &outbox, Hooks hooks)
    : loop_(loop), disk_(disk), files_(files), tx_(tx), outbox_(outbox), on_(std::move(hooks)) {}
Sending::~Sending() {
  *alive_ = false;
  for (const CurPtr &c : active_) c->over = true, c->go = nullptr, loop_.cancel(c->timer);
}

Sending::BatchPtr Sending::find(const std::string &batch) const {
  for (const auto &[id, b] : batches_) if (id == batch) return b;
  return nullptr;
}

void Sending::connected() {
  up_ = true;
  loop_.post([this, alive = alive_] { if (*alive && up_) outbox_.connected(); });
}

void Sending::closed() {
  if (!up_) return;
  up_ = false;
  // Send files cut off: what hadn't arrived goes again when the device is back.
  const auto were = batches_;
  for (const auto &[id, b] : were) if (b->kind == "send" && keepRest(id, *b, "cut")) drop(id), tx_.stop(id);
  queue_.clear();
  const auto l = active_;
  active_.clear();
  for (const CurPtr &c : l) files_.cancel(c->id), fail(c, kGone);
  const auto rest = batches_;
  for (const auto &[id, b] : rest) batchDone(Json{{"batch", id}, {"ok", false}});
  on_.changed();
}

// ---- what goes ----

void Sending::send(const std::vector<std::string> &paths) {
  if (!up_) return void(outbox_.wait(paths));
  batch(paths, "send", uuid(), [this, paths](bool went) { if (!went && !up_) outbox_.wait(paths); }); // it went away meanwhile
}

void Sending::batch(const std::vector<std::string> &paths, const std::string &kind, const std::string &id, std::function<void(bool)> then) {
  work<Plan>([paths] { return plan(paths); }, [=](Plan p) {
    const bool ok = up_ && !find(id) && !p.list.empty();
    if (ok) queue(p.list, kind, id, p.items.size() == 1 ? p.items[0].name : std::to_string(p.items.size()) + " items", int(p.items.size()), "", "");
    if (then) then(ok);
  });
}

void Sending::go(const Outbox::Entry &e) {
  work<Plan>([e] {
    if (!e.planned) return plan(e.paths);
    Plan p;
    std::set<std::string> tops;
    for (const Outbox::Item &f : e.list) { // sizes as they are now
      const places::Stat st = places::look(f.path);
      if (st.there && st.file && st.size <= kMost) p.list.push_back({f.path, f.rel, double(st.size)}), tops.insert(f.rel.substr(0, f.rel.find('/')));
    }
    for (const std::string &t : tops) p.items.push_back({t});
    return p;
  }, [this, e](Plan p) {
    if (!up_ || !on_.peer() || on_.peer()->id != e.peer) return outbox_.left(e.id);
    if (p.list.empty()) return outbox_.gone(e.id);
    const std::string name = !e.name.empty() && e.planned ? e.name : p.items.size() == 1 ? p.items[0].name : std::to_string(p.items.size()) + " items";
    queue(p.list, "send", uuid(), name, int(p.items.size()), e.cont, e.id);
  });
}

void Sending::queue(const std::vector<Outbox::Item> &list, const std::string &kind, const std::string &batch, const std::string &name, int items, const std::string &cont, const std::string &from) {
  const auto to = on_.peer();
  if (kind == "send" && !outbox_.began(batch, list, cont, name, to, from)) return; // paused or removed while it was looked at
  const auto b = std::make_shared<Batch>();
  b->kind = kind, b->name = name, b->items = items, b->cont = cont;
  for (const Outbox::Item &f : list) {
    const auto j = std::make_shared<Job>();
    j->path = f.path, j->rel = f.rel, j->size = int64_t(f.size), j->batch = batch, j->kind = kind, j->index = int(b->jobs.size()), j->count = int(list.size());
    b->bytes += f.size, b->jobs.push_back(j), queue_.push_back(j);
  }
  batches_.emplace_back(batch, b);
  if (kind != "backup") {
    const Outbox::Entry *e = outbox_.going(batch);
    Transfers::Live t;
    t.key = batch, t.dir = "out", t.kind = kind, t.peer = to ? to->id : "", t.peerName = to ? to->name : "", t.name = name, t.root = cont.empty() ? batch : cont;
    t.files = e ? e->files : double(list.size()), t.bytes = e ? e->bytes : b->bytes, t.filesDone = e ? e->doneFiles : 0, t.bytesDone = e ? e->doneBytes : 0;
    tx_.start(t);
  }
  if (kind == "send") sortQueue();
  on_.changed(), next();
}

void Sending::sortQueue() {
  std::map<std::string, double> rank;
  for (const JobPtr &j : queue_) if (!rank.count(j->batch)) rank[j->batch] = outbox_.rank(j->batch);
  std::stable_sort(queue_.begin(), queue_.end(), [&](const JobPtr &a, const JobPtr &b) {
    const double x = rank[a->batch], y = rank[b->batch];
    return x != y ? x < y : a->batch == b->batch && a->index < b->index;
  });
}

void Sending::next() {
  while (up_ && !queue_.empty() && sending_ < files_.parallelFor(queue_.front()->size)) {
    const JobPtr j = queue_.front();
    queue_.pop_front();
    sending_++;
    run(j);
  }
}

// ---- one file ----

void Sending::run(const JobPtr &job) {
  const auto c = std::make_shared<Cur>();
  c->id = randomHex(8), c->name = places::base(job->path), c->job = job;
  active_.push_back(c);
  tx_.file(job->batch, c->id, c->name, double(job->size));
  on_.changed();
  work<places::Stat>([p = job->path] { return places::look(p); }, [this, c](places::Stat st) {
    if (c->over) return;
    Job &j = *c->job;
    if (j.kind == "send" && st.there && st.file) { // its size may not be what it was when it was put in the queue
      c->mtime = st.mtime;
      if (st.size != j.size) {
        if (const BatchPtr b = find(j.batch)) b->bytes += double(st.size - j.size);
        j.size = st.size, tx_.file(j.batch, c->id, c->name, double(st.size));
      }
    }
    offer(c);
  });
}

void Sending::offer(const CurPtr &c) {
  const Job &j = *c->job;
  const BatchPtr b = find(j.batch);
  Json o{{"t", "file.offer"}, {"id", c->id}, {"name", c->name}, {"size", double(j.size)}, {"index", j.index}, {"count", j.count}, {"drop", j.kind}, {"batch", j.batch}, {"rel", j.rel}, {"bytes", b ? b->bytes : 0}};
  if (b && !b->cont.empty()) o.set("cont", b->cont);
  if (j.kind == "send") o.set("q", 1); // we take files.ctl
  if (c->mtime >= 0 && (!Partials::big(j.size) || files_.resumable()))
    c->rsId = Partials::fileId(b && !b->cont.empty() ? b->cont : j.batch, j.rel), o.set("rs", Json{{"id", c->rsId}, {"m", double(c->mtime)}});
  wait(c, {"file.accept", "file.refuse", "file.cancel"}, on_.ble() ? kAnswerBleMs : kAnswerMs, [this, c](const Json &a) { accepted(c, a); });
  if (!on_.send(o)) fail(c, kGone);
}

void Sending::wait(const CurPtr &c, std::vector<std::string> types, int ms, std::function<void(const Json &)> go) {
  loop_.cancel(c->timer);
  c->types = std::move(types), c->go = std::move(go);
  c->timer = loop_.after(ms, [this, c] { c->timer = 0, c->go = nullptr, fail(c, "{Name} didn’t answer"); });
}

void Sending::accepted(const CurPtr &c, const Json &a) {
  Job &j = *c->job;
  if (!a["t"].is("file.accept")) {
    const bool no = a["t"].is("file.refuse");
    const Fail f{no ? refuseText(a["why"].s()) : kCancelled, no ? a["why"].s() : ""};
    return settle(c, &f);
  }
  if (const Json &rs = a["rs"]; !c->rsId.empty() && rs.kind() == Json::Object) { // it can go on with this one
    if (js::truthy(rs["done"])) { // it came whole before we were cut off
      moved(c, j.size, true), arrived(c);
      return settle(c, nullptr);
    }
    Json::List have;
    int64_t held = 0;
    for (const int64_t i : Partials::unpack(rs["have"], j.size)) have.push_back(double(i)), held += std::min(fx2::segSize(j.size), j.size - i * fx2::segSize(j.size));
    c->rs = Json{{"key", c->rsId + ":" + Json::number(double(c->mtime))}, {"have", have}};
    if (held) moved(c, held, true);
  }
  c->sending = true;
  if (!files_.usable()) return chunks(c);
  files_.send(c->id, j.path, j.size, [this, c, alive = alive_](int64_t n) { if (*alive && !c->over) moved(c, n); }, [this, c, alive = alive_](const FileError *e, const std::string &sha) {
    if (!*alive || c->over) return;
    if (!e) return ending(c, sha);
    if (!active(c)) return fail(c, kCancelled);
    if (!e->early) {
      if (!c->rs) on_.send(Json{{"t", "file.cancel"}, {"id", c->id}}); // else settle says hold
      return fail(c, e->message);
    }
    c->rs = Json(); // from its start then
    on_.log("[files] fast files didn’t work (" + e->message + "): sending the usual way");
    chunks(c);
  }, c->rs);
}

// The usual way: base64 file.chunk messages on the session's socket, never far ahead of it.
void Sending::chunks(const CurPtr &c) {
  const auto r = std::make_shared<Reader>();
  work<std::string>([r, p = c->job->path]() -> std::string {
    EVP_DigestInit_ex(r->hash.get(), EVP_sha256(), nullptr);
    r->in.open(std::filesystem::u8path(p), std::ios::binary);
    return r->in.is_open() ? "" : fileError(errno ? errno : ENOENT, "open", p);
  }, [this, c, r](const std::string &e) { c->over ? void() : e.empty() ? pump(c, r) : fail(c, e); });
}
void Sending::pump(const CurPtr &c, const std::shared_ptr<Reader> &r) {
  if (c->over) return;
  if (c->cancelled || !active(c)) return fail(c, kCancelled);
  if (!c->error.empty()) return fail(c, c->error);
  if (on_.backlog() > kHigh) return void(loop_.after(15, [this, c, r, alive = alive_] { if (*alive) pump(c, r); }));
  work<Reader::Part>([r] { return r->read(); }, [this, c, r](const Reader::Part &p) {
    if (c->over) return;
    for (const auto &[data, n] : p.chunks) {
      if (!on_.send(Json{{"t", "file.chunk"}, {"id", c->id}, {"seq", double(r->seq++)}, {"data", data}})) return fail(c, kGone);
      if (c->over) return;
      files_.sentChunk(), moved(c, int64_t(n));
    }
    if (!p.error.empty()) return fail(c, p.error);
    p.sha.empty() ? pump(c, r) : ending(c, p.sha);
  });
}

void Sending::ending(const CurPtr &c, const std::string &sha) {
  const auto end = [this, c, sha] {
    const Json more = files_.endFields(c->id); // the ranges' hashes
    if (c->cancelled || !active(c)) return fail(c, kCancelled);
    if (!c->error.empty()) return fail(c, c->error);
    Json m{{"t", "file.end"}, {"id", c->id}, {"sha256", sha}};
    for (const auto &[k, v] : more.map()) m.set(k, v);
    // A file that went on is read there again first when that app was started since.
    wait(c, {"file.done", "file.cancel"}, kDoneMs + (c->rs ? int(std::min<int64_t>(c->job->size / 50000, 1000000000)) : 0), [this, c](const Json &d) {
      const bool done = d["t"].is("file.done"), ok = done && js::truthy(d["ok"]);
      if (ok) return arrived(c), settle(c, nullptr);
      const std::string &e = d["error"].s();
      const Fail f{!e.empty() ? e : "{Name} couldn’t save it", {}, done && !js::truthy(d["again"])};
      settle(c, &f);
    });
    if (!on_.send(m)) fail(c, kGone);
  };
  if (!c->rs) return end();
  // Changed while it was sent: what's over there is a mix of both, so it goes again, from its start.
  work<places::Stat>([p = c->job->path] { return places::look(p); }, [this, c, end](const places::Stat &st) {
    if (c->over) return;
    if (!st.there || st.mtime != c->mtime) return fail(c, "The file changed while it was sent");
    end();
  });
}

void Sending::moved(const CurPtr &c, int64_t n, bool held) { // held: it was there from before (no speed)
  const Job &j = *c->job;
  c->sent += n;
  if (const BatchPtr b = find(j.batch)) b->sent += double(n);
  if (held) tx_.file(j.batch, c->id, c->name, double(j.size), double(n));
  else tx_.add(j.batch, c->id, double(n));
  if (loop_.now() - shown_ < kShowMs) return;
  shown_ = loop_.now(), on_.changed();
}
void Sending::arrived(const CurPtr &c) {
  if (const BatchPtr b = find(c->job->batch)) b->arrived.insert(c->job->rel);
  outbox_.arrived(c->job->batch, c->job->rel);
  tx_.fileEnd(c->job->batch, c->id, true, double(c->job->size));
}

// The one end of every try. f: null when it's there.
void Sending::settle(const CurPtr &c, const Fail *why) {
  if (c->over) return;
  c->over = true, c->go = nullptr;
  loop_.cancel(c->timer), c->timer = 0;
  const JobPtr job = c->job;
  if (why) {
    const Fail f = *why;
    if (active(c) && !c->cancelled && up_) {
      Json m{{"t", "file.cancel"}, {"id", c->id}};
      if (c->rs && !f.final) m.set("hold", true);
      on_.send(m);
    }
    tx_.fileEnd(job->batch, c->id, false, double(job->size));
    active_.erase(std::remove(active_.begin(), active_.end(), c), active_.end());
    if (!again(job, c, f)) {
      if (const BatchPtr b = find(job->batch); b && f.refused == "not_allowed") { // turned off over there: the rest won't go either
        drop(job->batch), settleBatch(job->batch, *b, false, f.message);
        report(b->name, false, f.message, f.message, {}, b->items);
      } else if (b) b->error = f.message; // files.done says how the batch went
    }
  } else active_.erase(std::remove(active_.begin(), active_.end(), c), active_.end());
  sending_--;
  loop_.post([this, alive = alive_] { if (*alive) next(); });
  on_.changed();
}

// A file that can go on didn't get there and the session is still up: it goes again, from where it was. False: it failed.
bool Sending::again(const JobPtr &job, const CurPtr &c, const Fail &f) {
  const BatchPtr b = find(job->batch);
  if (!b || !c->rs || !up_) return false;
  b->sent -= double(c->sent);
  const auto back = [this, b, job, alive = alive_] {
    if (!*alive || find(job->batch) != b) return;
    queue_.push_back(job), sortQueue(), next();
  };
  if (c->yielded) return loop_.post(back), true;
  if (c->cancelled || f.final) return b->sent += double(c->sent), false;
  if (job->best < 0 || c->sent > job->best) job->tries = 0; // it got further: not the same failure again
  job->best = std::max(job->best, c->sent);
  job->tries++;
  on_.log("[files] a file: " + f.message + ": " + (job->tries < kTries ? "going on with it" : "given up"));
  if (job->tries < kTries) return loop_.after(250 << job->tries, back), true;
  on_.send(Json{{"t", "file.cancel"}, {"id", c->id}, {"batch", job->batch}, {"skip", true}}); // it isn't coming: the batch can end
  return false;
}

// ---- stopping ----

void Sending::stop(const CurPtr &c) {
  active_.erase(std::remove(active_.begin(), active_.end(), c), active_.end());
  files_.cancel(c->id);
  fail(c, kCancelled);
}
void Sending::drop(const std::string &batch) {
  batches_.erase(std::remove_if(batches_.begin(), batches_.end(), [&](const auto &x) { return x.first == batch; }), batches_.end());
  queue_.erase(std::remove_if(queue_.begin(), queue_.end(), [&](const JobPtr &j) { return j->batch == batch; }), queue_.end());
}
// The other side is told once for each file on its way, or once for the batch when none is.
void Sending::endBatch(const std::string &batch, Json how) {
  const BatchPtr b = find(batch);
  drop(batch);
  std::vector<CurPtr> l;
  for (const CurPtr &c : active_) if (c->job->batch == batch) l.push_back(c);
  const auto tell = [&](const std::string &id) {
    Json m{{"t", "file.cancel"}, {"id", id}, {"batch", batch}, {"root", b->cont.empty() ? batch : b->cont}};
    for (const auto &[k, v] : how.map()) m.set(k, v);
    on_.send(m);
  };
  if (l.empty()) tell(randomHex(8));
  for (const CurPtr &c : l) tell(c->id);
  for (const CurPtr &c : l) stop(c);
  loop_.post([this, alive = alive_] { if (*alive) next(); });
}
bool Sending::keepRest(const std::string &batch, const Batch &b, const std::string &why, const std::string &error) {
  std::vector<Outbox::Item> rest;
  for (const JobPtr &j : b.jobs) if (!b.arrived.count(j->rel)) rest.push_back({j->path, j->rel, double(j->size)});
  return outbox_.keep(batch, rest, why, b.cont.empty() ? batch : b.cont, error);
}

bool Sending::pause(const std::string &batch, const std::string &why) {
  const BatchPtr b = find(batch);
  if (!b || b->kind != "send") return false;
  keepRest(batch, *b, why);
  Json how{{"pause", true}};
  if (why == "stopped") how.set("stop", true);
  endBatch(batch, how), tx_.stop(batch), on_.changed();
  return true;
}
bool Sending::cancelBatch(const std::string &batch) {
  const BatchPtr b = find(batch);
  if (!b) return false;
  endBatch(batch, Json{{"end", true}}), over(batch, "cancelled");
  report(b->name, false, kCancelled, kCancelled, {}, b->items);
  return true;
}
void Sending::cancel() {
  const auto l = batches_;
  for (const auto &x : l) cancelBatch(x.first);
}
void Sending::abandon(const std::string &peer, const std::string &root) {
  if (up_ && on_.peer() && on_.peer()->id == peer) on_.send(Json{{"t", "file.cancel"}, {"id", randomHex(8)}, {"batch", root}, {"root", root}, {"end", true}});
}
void Sending::over(const std::string &batch, const std::string &state, const std::string &error) {
  outbox_.ended(batch);
  if (state == "cancelled") tx_.stop(batch);
  else tx_.finish(batch, state, error);
}

// When every place is taken by files that come later now, the last of them that can go on lets the first one through.
void Sending::reorder() {
  sortQueue(), next();
  if (queue_.empty()) return;
  const double rank = outbox_.rank(queue_.front()->batch);
  CurPtr last;
  for (const CurPtr &c : active_) {
    const double r = outbox_.rank(c->job->batch);
    if (c->rs && c->sending && !c->yielded && r > rank && (!last || r > outbox_.rank(last->job->batch))) last = c;
  }
  if (!last) return;
  last->yielded = true;
  on_.send(Json{{"t", "file.cancel"}, {"id", last->id}, {"hold", true}});
  stop(last);
}

// ---- from the other side ----

void Sending::message(const Json &m) {
  const std::string &t = m["t"].s();
  if (t == "files.done") return batchDone(m);
  if (t == "files.ctl") return ctl(m);
  const auto x = std::find_if(active_.begin(), active_.end(), [&](const CurPtr &c) { return m["id"].is(c->id); });
  if (x == active_.end()) return;
  const CurPtr c = *x;
  if (t == "file.cancel") c->cancelled = true;
  if (t == "file.done" && !js::truthy(m["ok"])) {
    c->error = !m["error"].s().empty() ? m["error"].s() : "{Name} couldn’t save it";
    const bool again = js::truthy(m["again"]);
    if (const BatchPtr b = find(c->job->batch); b && !again && !m["error"].s().empty()) b->error = m["error"].s().substr(0, 300); // files.done follows at once
    if (again && c->rs) files_.cancel(c->id); // what's still going of it stops; it goes again
  }
  if (c->over || !c->go || std::find(c->types.begin(), c->types.end(), t) == c->types.end()) return;
  loop_.cancel(c->timer), c->timer = 0;
  const auto go = std::move(c->go);
  c->go = nullptr;
  go(m);
}

void Sending::batchDone(const Json &m) {
  const std::string id = m["batch"].s();
  const BatchPtr b = find(id);
  if (!b) return;
  const bool ok = js::truthy(m["ok"]);
  drop(id);
  settleBatch(id, *b, ok, b->error.empty() ? "Not everything arrived" : b->error);
  const std::string folder = m["where"].s().substr(0, 300);
  if (!ok) report(b->name, false, "Not everything arrived", "Not everything arrived", {}, b->items);
  else if (folder.empty()) report(b->name, true, "Sent", "Sent", {}, b->items);
  else report(b->name, true, "Sent to " + folder, "Sent to {folder}", Json{{"folder", folder}}, b->items);
}
// A batch ended over there: gone from the queue, or (Send files) what didn't arrive waits for Retry.
void Sending::settleBatch(const std::string &batch, const Batch &b, bool ok, const std::string &error) {
  if (!ok && b.kind == "send" && b.arrived.size() < b.jobs.size() && keepRest(batch, b, "failed", error)) return void(tx_.stop(batch));
  over(batch, ok ? "done" : "failed", ok ? "" : error);
}

void Sending::ctl(const Json &m) {
  const std::string root = m["root"].s(), op = m["op"].s();
  if (root.empty()) return;
  for (const auto &[id, b] : batches_) {
    if (b->kind != "send" || (b->cont.empty() ? id : b->cont) != root) continue;
    const std::string batch = id;
    if (op == "pause" || op == "stop") pause(batch, op == "stop" ? "stopped" : "paused");
    else if (op == "cancel") cancelBatch(batch);
    return;
  }
  const auto me = on_.peer();
  for (const Outbox::Entry *e : outbox_.all()) {
    if (e->cont != root || (me && e->peer != me->id)) continue;
    const std::string id = e->id;
    if (op == "resume") outbox_.resume(id);
    else if (op == "cancel") outbox_.remove(id);
    return;
  }
}

// ---- the page ----

void Sending::report(const std::string &name, bool ok, const std::string &text, const std::string &key, Json vars, int items) {
  const double at = double(loop_.now());
  last_ = Json{{"name", name}, {"ok", ok}, {"text", text}, {"at", at}, {"messageKey", key}, {"messageVars", vars ? vars : Json{std::initializer_list<std::pair<std::string, Json>>{}}}};
  if (items > 1) last_.set("itemCount", items);
  Json s{{"name", name}, {"ok", ok}, {"at", at}};
  if (items > 1) s.set("files", items);
  sent_.push_front(s);
  if (sent_.size() > 20) sent_.pop_back();
  on_.changed();
}

Json Sending::view() {
  const CurPtr c = active_.empty() ? nullptr : active_.back();
  const BatchPtr b = c ? find(c->job->batch) : nullptr;
  Json o{{"current", Json()}, {"batch", Json()}, {"queued", queue_.size()}, {"outbox", outbox_.view()}, {"outboxPeer", outbox_.last() ? outbox_.last()->name : ""}, {"sent", Json::List(sent_.begin(), sent_.end())}, {"last", last_}};
  if (c) o.set("current", Json{{"name", c->name}, {"size", double(c->job->size)}, {"sent", double(c->sent)}, {"index", c->job->index}, {"count", c->job->count}});
  if (b) o.set("batch", Json{{"id", c->job->batch}, {"name", b->name}, {"files", b->jobs.size()}, {"index", c->job->index}, {"bytes", b->bytes}, {"sent", b->sent}, {"kind", b->kind}});
  return o;
}

} // namespace td
