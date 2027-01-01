// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "receive.h"
#include "crypto.h"
#include "js.h"
#include "posix.h"
#include <algorithm>
#include <cmath>
#include <openssl/evp.h>

namespace td {

namespace {

constexpr double kMaxBytes = 17592186044416; // P.FILE_MAX_BYTES
constexpr int64_t kHighWater = 8 * 1024 * 1024; // more than this waiting for the disk: the transfer waits
constexpr int kKeepMs = 10 * 60 * 1000;
constexpr int kFrontMs = 1200; // what's in front isn't waited for longer
const char *const kPart = ".macshare-part", *const kFull = "Not enough space here";

double number(const Json &m, const char *k) { // Number(m[k])
  const Json &v = m[k];
  if (!m.has(k)) return NAN;
  if (v.kind() == Json::Null) return 0;
  if (v.kind() != Json::String) return v.num(NAN);
  Json n;
  return v.s().empty() ? 0 : Json::parse(v.s(), n) && n.kind() == Json::Number ? n.num() : NAN;
}
bool whole(double d) { return std::fabs(d) <= 9007199254740991.0 && d == std::floor(d); }
bool isFlick(const Json &batch) { return batch.kind() == Json::String && !batch.s().compare(0, 6, "flick-"); }
bool longer(const std::string &s, size_t n) { return js::cut(s, n).size() != s.size(); }
std::string items(const std::vector<std::string> &placed) { return placed.size() == 1 ? places::base(placed[0]) : std::to_string(placed.size()) + " items"; }

} // namespace

// ---- AskedSends ----

bool AskedSends::grant(const From &f, int ms) {
  clear();
  if (!f.conn || f.device.empty() || !isOpen_ || !isOpen_(f.conn)) return false;
  conn_ = f.conn, device_ = f.device, until_ = clock_.now() + ms, n_++;
  timer_ = clock_.after(ms, [this] { timer_ = 0, clear(); });
  return true;
}
bool AskedSends::allow(const From &f, const Json &m) {
  if (!conn_) return false;
  if (!isOpen_(conn_)) return clear(), false;
  if (f.conn != conn_ || f.device != device_) return false;
  if (clock_.now() >= until_) return clear(), false;
  if (!m["drop"].is("send") || m["batch"].kind() != Json::String || m["batch"].s().empty()) return false;
  const std::string cont = m["cont"].s();
  if (batch_.empty()) return cont.empty();
  return m["batch"].s() == batch_ || cont == batch_;
}
void AskedSends::clear() {
  clock_.cancel(timer_);
  timer_ = 0, conn_ = 0;
  batch_.clear(), device_.clear();
}

// ---- what's going on ----

struct Receive::Out { // only a Disk thread touches it
  Out() : hash(EVP_MD_CTX_new(), EVP_MD_CTX_free) { EVP_DigestInit_ex(hash.get(), EVP_sha256(), nullptr); }
  ~Out() { close(); }
  Out(const Out &) = delete;
  Out &operator=(const Out &) = delete;
  void close() {
    if (fd >= 0) file::close(fd);
    fd = -1;
  }
  void put(const std::string &path, const std::string &b) {
    EVP_DigestUpdate(hash.get(), b.data(), b.size());
    if (error.empty() && fd < 0 && (fd = file::open(path.c_str(), file::kBoth)) < 0) error = fileError(errno, "open", path);
    for (size_t k = 0; error.empty() && k < b.size();) {
      const auto n = file::write(fd, b.data() + k, std::min<size_t>(b.size() - k, 1 << 20));
      if (n > 0) k += size_t(n);
      else if (n == 0 || errno != EINTR) error = fileError(n ? errno : ENOSPC, "write");
    }
  }
  std::string digest() {
    unsigned char h[EVP_MAX_MD_SIZE];
    unsigned n = 0;
    EVP_DigestFinal_ex(hash.get(), h, &n);
    close();
    return toHex(std::string_view(reinterpret_cast<char *>(h), n));
  }
  const std::unique_ptr<EVP_MD_CTX, void (*)(EVP_MD_CTX *)> hash;
  int fd = -1;
  std::string error;
};

struct Receive::File {
  std::string id, name, batch, tmp, final;
  int64_t size = 0, got = 0, seq = 0, shown = 0;
  uint64_t n = 0;
  std::string dir; // the Mac: dropped at a point
  bool release = false; // the Mac: waits for the button
  Json drag, rel; // the Mac's native drag
  std::unique_ptr<Partials::Part> rs; // it can go on
  Json src; // what the sender said of it, for a Send
  bool done = false, complete = false, placing = false, removed = false, dropped = false, fx2 = false, verified = false;
  // On its way to the disk.
  bool made = false, writing = false;
  std::vector<std::string> queue;
  int64_t pending = 0;
  std::string error;
  std::shared_ptr<Out> out = std::make_shared<Out>();
  std::function<void(std::string)> then;
  std::vector<std::function<void()>> waiting;
};

struct Receive::Batch {
  std::string kind, to, dir, cont, root, error, label;
  bool quiet = false, flick = false, ctl = false, cancelled = false;
  int count = 0, done = 0, ok = 0, offered = 0, had = 0;
  std::function<void(const Ended &)> on;
  std::shared_ptr<Partials::Tops> tops;
  std::shared_ptr<std::vector<std::string>> placed;
  places::Paths seen;
  double total = 0, got = 0; // got: what's here; the Mac: of files that are whole
  double wasFiles = 0, wasBytes = 0, gotBytes = 0;
  uint64_t asked = 0;
  int64_t at = 0;
};

struct Receive::Flick {
  bool waiting = true;
  std::vector<std::function<void()>> then;
  std::string dir;
  Json app;
  int late = 0;
};

Receive::Receive(Shared &shared, std::string incoming, Hooks hooks, Os os, std::string home)
    : asked(shared.loop, hooks.open), s_(shared), incoming_(std::move(incoming)), on_(std::move(hooks)), os_(os), home_(std::move(home)) { s_.all.push_back(this); }
Receive::~Receive() {
  s_.all.erase(std::remove(s_.all.begin(), s_.all.end(), this), s_.all.end());
  s_.loop.cancel(changeTimer_);
  for (const auto &[n, f] : files_) {
    if (f->rs) f->rs->keep();
    f->waiting.clear(), f->then = nullptr;
  }
}
void Receive::Shared::clean(const std::string &incoming, const std::string &received) {
  const int64_t now = loop.now();
  const auto sweep = [this](const std::string &dir, bool plain, int64_t at, std::set<std::string> keep, int64_t older) {
    if (dir.empty()) return;
    disk.run([=]() -> std::function<void()> {
      const int n = places::sweep(dir, plain, at, keep, older);
      return [n] { if (n) fprintf(stderr, "[files] removed %d half-received file%s left from before\n", n, n == 1 ? "" : "s"); };
    });
  };
  sweep(incoming, true, now, {}, 0); // those that waited for a button are of no use any more
  loop.after(30000, [this, there = std::weak_ptr<bool>(alive), sweep, received] {
    if (there.expired()) return;
    partials.prune();
    sweep(received, false, loop.now(), partials.paths(), 24 * 3600 * 1000);
  });
}

Receive::FilePtr Receive::find(const std::string &id) const {
  const auto x = byId_.find(id);
  return x == byId_.end() ? nullptr : files_.at(x->second);
}
bool Receive::here(const FilePtr &f) const { return find(f->id) == f; }
Receive::BatchPtr Receive::batch(const std::string &id) const {
  for (const auto &[k, b] : batches_) if (k == id) return b;
  return nullptr;
}
std::vector<Receive::FilePtr> Receive::of(const std::string &batch) const {
  std::vector<FilePtr> o;
  for (const auto &[n, f] : files_) if (f->batch == batch) o.push_back(f);
  return o;
}
void Receive::take(FilePtr f) {
  f->n = ++n_;
  byId_[f->id] = f->n;
  files_[f->n] = std::move(f);
}
bool Receive::leave(const FilePtr &f) {
  if (!here(f)) return false;
  byId_.erase(f->id);
  files_.erase(f->n);
  return true;
}
bool Receive::singles() const {
  return std::any_of(files_.begin(), files_.end(), [](const auto &x) { return x.second->batch.empty(); });
}
void Receive::refuse(const Json &m, const char *why) { on_.send(Json{{"t", "file.refuse"}, {"id", m["id"]}, {"why", why}}); }
void Receive::fileDone(const std::string &id, const std::string &error) { on_.send(Json{{"t", "file.done"}, {"id", id}, {"ok", false}, {"error", error}}); }
std::string Receive::tilde(const std::string &p) const { return mac() && !home_.empty() && !p.compare(0, home_.size(), home_) ? "~" + p.substr(home_.size()) : p; }
void Receive::changed() {
  if (!on_.changed) return;
  if (!mac()) return on_.changed();
  if (changeTimer_) return void(changeLater_ = true);
  on_.changed();
  changeTimer_ = s_.loop.after(250, [this] {
    changeTimer_ = 0;
    if (changeLater_) changeLater_ = false, changed();
  });
}
Receive::Peer Receive::peer() const {
  Peer p = on_.peer ? on_.peer() : Peer();
  if (p.id.empty()) p.id = "peer";
  return p;
}
std::string Receive::from() {
  const std::string id = peer().id;
  if (id != "peer") lastFrom_ = id;
  return lastFrom_.empty() ? id : lastFrom_;
}

// ---- offers ----

void Receive::offer(const Json &m, const AskedSends::From &from) {
  if (m["id"].kind() != Json::String) return;
  const std::string &id = m["id"].s();
  if (find(id) || (os_ == Os::Windows && (id.empty() || longer(id, 128)))) return;
  const Json &drop = m["drop"];
  if (!mac() && drop.is("drag")) return; // Explorer's and the file manager's own
  if (!mac() && on_.claims && on_.claims(m)) return;
  // rezume: a document taken here (shared/rezume.js); backup: Photo backup's (shared/photo-backup.js)
  if (drop.is("send") || drop.is("paste") || drop.is("rezume") || drop.is("backup")) return offerBatch(m, from);
  if (!on_.accepts()) return refuse(m, "not_allowed");
  const double size = number(m, "size");
  if (!td::whole(size) || size < 0 || size > kMaxBytes) return refuse(m, "too_big");
  if (mac() && drop.is("drag")) return offerDrag(m, int64_t(size));
  if (!mac() || drop.is("release")) return offerAt(m, int64_t(size), incoming_, true);
  if (!on_.point) return offerAt(m, int64_t(size), on_.folder(), false);
  on_.point(m, [this, alive = std::weak_ptr<bool>(alive_), m, size, session = session_](const std::string &dir) {
    if (!alive.expired() && session == session_ && !find(m["id"])) offerAt(m, int64_t(size), dir, false);
  });
}

void Receive::offerAt(const Json &m, int64_t size, const std::string &dir, bool release) {
  const auto f = std::make_shared<File>();
  const std::string said = js::truthy(m["name"]) ? js::str(m["name"]) : "";
  f->id = m["id"].s(), f->name = mac() ? places::macName(said) : places::safeName(said, places::kWindows), f->size = size;
  f->dir = dir, f->release = mac() && release;
  f->tmp = places::join(dir, mac() ? "." + f->name + "." + randomHex(4) + kPart : randomHex(16) + ".part"); // not the id: the other computer's text
  if (mac() && release) armDrag(); // the offer came before the pointer did
  if (!places::folder(dir).empty()) return refuse(m, "not_allowed");
  if (!mac() && !singles()) target_.clear(); // a new drag
  const std::string why = make(f);
  if (!why.empty() && mac()) return fprintf(stderr, "[drop] %s\n", why.c_str()), refuse(m, "not_allowed");
  take(f);
  on_.send(Json{{"t", "file.accept"}, {"id", f->id}});
  changed();
  if (!why.empty() && os_ == Os::Windows) fail(f, why);
}

// A file of a native drag on the Mac: into the drag's own folder.
void Receive::offerDrag(const Json &m, int64_t size) {
  if (on_.dragHold && on_.dragHold(m)) return;
  const std::string final = on_.dragPath ? on_.dragPath(m) : "";
  if (final.empty()) return refuse(m, "not_allowed");
  const auto f = std::make_shared<File>();
  f->id = m["id"].s(), f->name = places::macName(js::truthy(m["name"]) ? js::str(m["name"]) : ""), f->size = size;
  f->final = final, f->tmp = final + "." + randomHex(16) + kPart, f->drag = m["drag"], f->rel = m["rel"];
  std::string why = places::folder(places::dir(final));
  if (why.empty()) why = make(f);
  if (!why.empty()) {
    fprintf(stderr, "[drop] %s\n", why.c_str());
    if (on_.dragArrived) on_.dragArrived(Json{{"drag", f->drag}, {"rel", f->rel}, {"id", f->id}}, false);
    return refuse(m, "not_allowed");
  }
  take(f);
  on_.send(Json{{"t", "file.accept"}, {"id", f->id}});
  changed();
}

// One file of a Send files or paste batch.
void Receive::offerBatch(const Json &m, const AskedSends::From &from) {
  const double size = number(m, "size"), count = number(m, "count");
  const Json &drop = m["drop"];
  const bool send = drop.is("send"), strict = os_ == Os::Windows;
  if (m["batch"].kind() == Json::String && refused_.count(m["batch"].s())) return refuse(m, "cancelled"); // cancelled here: the rest of it too
  if (s_.flickOff && send && isFlick(m["batch"]) && !js::truthy(m["to"])) return refuse(m, "not_allowed");
  const std::string &id = m["batch"].s();
  if (id.empty() || (strict && (longer(id, 128) || count > 10000)) || !td::whole(count) || count < 1 || count > 2e9) return refuse(m, "bad_message");
  if (!td::whole(size) || size < 0 || size > kMaxBytes) return refuse(m, "too_big");
  const Json &rel = js::truthy(m["rel"]) ? m["rel"] : m["name"];
  auto segs = mac() ? places::macRel(m.has("rel") || m.has("name") ? js::str(rel) : "undefined") : rel.kind() == Json::String ? places::safeRel(rel.s(), places::kWindows) : std::vector<std::string>();
  if (segs.empty() && mac()) segs.push_back(places::macName(js::truthy(m["name"]) ? js::str(m["name"]) : ""));
  if (segs.empty()) return refuse(m, "bad_message");
  const auto again = [this, alive = std::weak_ptr<bool>(alive_), m, from, session = session_] {
    if (!alive.expired() && session == session_) offerBatch(m, from);
  };
  if (send && s_.partials.moving(this->from(), m["rs"], again)) return; // it came whole and is going to its place: then we know
  BatchPtr b = batch(id);
  if (!b && on_.accepts() && flickWait(m, again)) return;
  if (!b) {
    const auto x = expected_.find(id);
    const Expect *pasted = x == expected_.end() ? nullptr : &x->second.second;
    if ((drop.is("paste") || drop.is("rezume")) && !pasted) return refuse(m, "not_allowed"); // we never asked for it
    if (drop.is("backup") && !(pasted && pasted->backup)) return refuse(m, "not_allowed"); // only the file Photo backup asked for
    if (!drop.is("backup") && pasted && pasted->backup) return refuse(m, "not_allowed");
    const bool accepts = on_.accepts(), was1 = send && mac() && asked.allow(from, m);
    if (send && !accepts && !was1 && !(!mac() && s_.loop.now() < askedUntil_)) return refuse(m, "not_allowed");
    const Partials::Batch *was = send && m["cont"].kind() == Json::String ? s_.partials.batch(this->from(), m["cont"].s()) : nullptr; // the rest of an earlier one
    // A phone's batch for another device: into a folder of its own, passed on.
    const std::string to = send && !was && on_.relayDir ? js::cut(m["to"].s(), 64) : "", relay = to.empty() ? "" : on_.relayDir(to, id);
    b = std::make_shared<Batch>();
    b->kind = drop.s(), b->to = relay.empty() ? "" : to, b->count = int(count), b->flick = isFlick(m["batch"]);
    b->dir = !relay.empty() ? relay : was ? was->dir : pasted && !pasted->dir.empty() ? pasted->dir : on_.folder();
    if (pasted) b->quiet = pasted->quiet, b->on = pasted->on;
    b->tops = was ? was->tops : std::make_shared<Partials::Tops>();
    b->placed = was ? was->placed : std::make_shared<std::vector<std::string>>();
    const std::string &cont = m["cont"].s();
    b->cont = was ? cont : "", b->root = send && !cont.empty() ? js::cut(cont, 128) : id, b->ctl = m["q"].is(1);
    const double bytes = number(m, "bytes");
    b->total = bytes > 0 && std::isfinite(bytes) ? bytes : pasted && !mac() ? pasted->bytes : 0;
    b->at = s_.loop.now();
    if (!accepts && was1) b->asked = asked.grantId();
    if (was1) asked.take(id);
    batches_.emplace_back(id, b);
    if (x != expected_.end()) expected_.erase(x);
    started(id, *b, m, segs);
  }
  if (b->asked && (asked.grantId() != b->asked || !asked.allow(from, m))) return refuse(m, "not_allowed");
  if (strict && (b->count != int(count) || b->kind != drop.s() || b->offered >= b->count)) return refuse(m, "bad_message");
  b->offered++;
  const auto bytes = int64_t(size);
  if (whole(m, *b, bytes)) return;
  const auto f = std::make_shared<File>();
  f->id = m["id"].s(), f->batch = id, f->name = segs.back(), f->size = bytes, f->final = whereOf(*b, segs);
  if (send && b->to.empty()) f->src = m["rs"], f->rs = s_.partials.offer(this->from(), m["rs"], bytes, f->final, f->name, b->root);
  f->tmp = f->rs ? f->rs->tmp() : f->final + "." + randomHex(16) + kPart;
  const std::string dir = places::dir(f->tmp);
  const auto no = [&](const char *why) {
    if (f->rs) f->rs->keep();
    refuse(m, why);
    step(id, false);
  };
  std::string why = places::folder(dir);
  if (!why.empty()) return no("not_allowed");
  if (Partials::big(bytes) && !s_.partials.fits(dir, f->rs ? f->rs->need() : bytes, f->rs ? f->rs->key() : "")) return b->error = kFull, no("no_space");
  if (mac() && !f->rs && !(why = make(f)).empty()) return fprintf(stderr, "[drop] %s\n", why.c_str()), no("not_allowed"); // the others make it with its first bytes
  take(f);
  if (!f->rs || !f->rs->held()) following(*b, *f);
  Json yes{{"t", "file.accept"}, {"id", f->id}};
  if (f->rs) yes.set("rs", f->rs->accept());
  on_.send(yes);
  changed();
}

// What others write at this moment, and what every batch has a name for.
places::Paths Receive::reserved() const {
  places::Paths o;
  const bool fold = os_ != Os::Linux;
  for (const Receive *r : s_.all) {
    o.insert(r->placements_.begin(), r->placements_.end());
    for (const auto &x : r->batches_) for (const auto &p : *x.second->placed) o.insert(places::key(p, fold));
  }
  return o;
}
std::string Receive::whereOf(Batch &b, const std::vector<std::string> &segs) {
  const bool fold = os_ != Os::Linux;
  const auto named = [&] { return std::find_if(b.tops->begin(), b.tops->end(), [&](const auto &t) { return t.first == segs[0]; }); };
  auto top = named();
  // The rest of a paused or cut-off batch resends only files that never arrived, so a file of its own name here now is another
  // one (sent meanwhile): this one gets a new name, nothing is replaced.
  if (!b.cont.empty() && segs.size() == 1 && top != b.tops->end()) {
    const std::string old = places::join(b.dir, top->second);
    if (places::taken(old)) {
      b.tops->erase(top);
      const auto p = std::find(b.placed->begin(), b.placed->end(), old);
      if (p != b.placed->end()) b.placed->erase(p);
      top = b.tops->end();
    }
  }
  if (top == b.tops->end()) { // "Photos 2" when Photos is already there
    const std::string p = places::unique(b.dir, segs[0], reserved(), fold);
    b.tops->emplace_back(segs[0], places::base(p));
    b.placed->push_back(p);
    top = std::prev(b.tops->end());
  }
  std::string final = places::join(b.dir, top->second);
  for (size_t k = 1; k < segs.size(); k++) final = places::join(final, segs[k]);
  // Two names that clean up the same ("a?.txt", "a*.txt"): the later one is numbered.
  if (b.seen.count(places::key(final, fold)) || (segs.size() > 1 && places::taken(final))) final = places::unique(places::dir(final), places::base(final), b.seen, fold);
  b.seen.insert(places::key(final, fold));
  return final;
}

// ---- bytes ----

std::string Receive::make(const FilePtr &f) {
  if (f->made) return "";
  f->error = places::create(f->tmp, "");
  f->made = f->error.empty();
  return f->error;
}
void Receive::bytes(const FilePtr &f, std::string &&data) {
  f->pending += int64_t(data.size());
  f->queue.push_back(std::move(data));
  pump(f);
}
void Receive::finishOut(const FilePtr &f, std::function<void(std::string)> then) {
  f->then = std::move(then);
  pump(f);
}
void Receive::pump(const FilePtr &f) {
  if (f->writing || (f->queue.empty() && !f->then)) return;
  f->writing = true;
  const auto data = std::make_shared<std::vector<std::string>>(std::move(f->queue));
  f->queue.clear();
  const bool last = bool(f->then), good = f->error.empty();
  s_.disk.run([this, alive = std::weak_ptr<bool>(alive_), f, out = f->out, path = f->tmp, data, last, good]() -> std::function<void()> {
    int64_t n = 0;
    for (auto &b : *data) {
      if (good) out->put(path, b);
      n += int64_t(b.size());
    }
    return [this, alive, f, n, last, error = out->error, digest = last ? out->digest() : std::string()] {
      if (alive.expired()) return;
      f->writing = false, f->pending -= n;
      if (f->removed) return letGo(f);
      if (f->error.empty()) f->error = error;
      if (!error.empty() && os_ == Os::Windows) return fail(f, error); // the others say so at its end
      if (f->pending <= kHighWater / 2) wake(f);
      if (!last) return pump(f);
      const auto then = std::move(f->then);
      f->then = nullptr;
      then(digest);
    };
  });
}
void Receive::wake(const FilePtr &f) {
  for (auto &go : std::exchange(f->waiting, {})) s_.loop.post(std::move(go));
}
void Receive::letGo(const FilePtr &f) {
  f->removed = true;
  f->queue.clear(), f->then = nullptr;
  wake(f);
  if (f->writing || f->placing) return; // after it
  f->out.reset();
  if (f->made) remove(f->tmp);
  f->made = false;
}
void Receive::remove(const std::string &path) {
  s_.disk.run([path]() -> std::function<void()> { return places::remove(path), [] {}; });
}
bool Receive::pressure(const std::string &id, std::function<void()> go) {
  const FilePtr f = find(id);
  if (!f || f->pending <= kHighWater) return false;
  f->waiting.push_back(std::move(go));
  return true;
}

void Receive::chunk(const Json &m) {
  if (m["id"].kind() != Json::String) return;
  const FilePtr f = find(m["id"].s());
  if (!f) return;
  const double seq = m["seq"].kind() == Json::Number ? m["seq"].num() : -1;
  chunk(f->id, m["data"].kind() == Json::String && td::whole(seq) ? int64_t(seq) : -1, js::unbase64(m["data"].s()));
}
void Receive::chunk(const std::string &id, int64_t seq, std::string &&data) {
  const FilePtr f = find(id);
  if (!f || f->done) return;
  const auto n = int64_t(data.size());
  if (seq != f->seq) return mac() ? fail(f, "chunks out of order") : void();
  if (n > f->size - f->got) { // more than it offered: not written (it could fill the disk)
    if (os_ != Os::Linux || !f->batch.empty()) return fail(f, mac() ? "more data than offered" : "size mismatch");
    drop(f);
    return fileDone(id, "size mismatch");
  }
  if (!plain(f)) return;
  f->seq++;
  f->got += n;
  bytes(f, std::move(data));
  moved(f, n);
}
void Receive::moved(const FilePtr &f, int64_t n) {
  if (const BatchPtr b = f->batch.empty() ? nullptr : batch(f->batch)) {
    s_.tx.add(key(f->batch), f->id, double(n));
    if (!mac()) {
      b->got += double(n);
      if (on_.batchProgress) on_.batchProgress({f->batch, b->kind, b->got, b->total, b->count, b->done, b->at, b->flick});
    }
  }
  if (mac() && f->got - f->shown >= 4 * 1024 * 1024) f->shown = f->got, changed();
}

// A file with a part that can go on, whose bytes come the old way after all: a temp file of its own.
bool Receive::plain(const FilePtr &f) {
  if (f->rs) {
    f->rs->keep();
    f->rs = nullptr;
    f->tmp = f->final + "." + randomHex(16) + kPart;
  }
  if (f->made || !f->error.empty()) return true;
  const std::string why = make(f);
  if (why.empty() || os_ == Os::Linux) return true; // Linux says so at its end
  return fail(f, why), false;
}

// ---- fast files in ranges ----

FileReceiver Receive::receiver() {
  FileReceiver r;
  const auto its = [this](const std::string &id) {
    const FilePtr f = find(id);
    return f && !f->done ? f : nullptr;
  };
  r.target = [this, its](const std::string &id, int64_t size, bool rs, const std::function<void(Ranges::Target)> &reply) {
    const FilePtr f = its(id);
    if (!f || f->fx2 || f->got || f->seq || f->size != size || bool(f->rs) != rs) return reply({});
    if (rs) {
      Ranges::Target to;
      if (!f->rs->open(to.path, to.rs)) return reply({});
      f->fx2 = true;
      f->got = f->rs->held();
      if (const BatchPtr b = f->got ? batch(f->batch) : nullptr) { // what was here from before
        if (!mac()) b->got += double(f->got);
        following(*b, *f);
      }
      return reply(to);
    }
    if (!plain(f) || !f->made) return reply({});
    f->fx2 = true;
    reply({f->tmp, {}});
  };
  r.untarget = [its](const std::string &id) { if (const FilePtr f = its(id)) f->fx2 = false; };
  r.bad = [its](const std::string &id, const std::vector<int> &l) { if (const FilePtr f = its(id); f && f->rs) f->rs->bad(l); };
  r.progress = [this, its](const std::string &id, int64_t n) {
    const FilePtr f = its(id);
    if (!f || !f->fx2) return;
    n = std::max<int64_t>(0, std::min(n, f->size - f->got));
    f->got += n;
    if (n) moved(f, n);
  };
  r.adopt = [this, its](const std::string &id) {
    const FilePtr f = its(id);
    if (!f || !f->fx2) return;
    f->got = f->size, f->verified = true;
    end(Json{{"t", "file.end"}, {"id", id}, {"sha256", ""}});
  };
  r.fail = [this, its](const std::string &id, const std::string &why) {
    const FilePtr f = its(id);
    if (!f) return;
    const std::string w = why.empty() ? "transfer failed" : why;
    if (f->rs) rsFail(f, w);
    else fail(f, w);
  };
  return r;
}

// ---- the end of one ----

void Receive::end(const Json &m) {
  const FilePtr f = find(m["id"]);
  if (!f || f->done) return;
  if (f->rs && !f->verified) return rsFail(f, "the transfer stopped"); // its bytes didn't come
  f->done = true;
  if (f->rs) return save(f);
  if (!plain(f)) return; // an empty file
  finishOut(f, [this, f, m](const std::string &digest) { ended(f, m, digest); });
}
void Receive::ended(const FilePtr &f, const Json &m, const std::string &digest) {
  if (!here(f)) return;
  if (!f->error.empty()) return fail(f, f->error); // a full disk: part of it is missing
  const std::string sha = js::str(m["sha256"]);
  if (f->got != f->size || (!f->verified && (mac() ? places::lower(sha) : sha) != digest))
    return fail(f, f->got != f->size && (mac() || !f->batch.empty()) ? "size mismatch" : "checksum mismatch");
  if (!f->batch.empty()) return save(f);
  if (!mac()) {
    f->complete = true;
    if (!target_.empty()) place(f, target_); // released already: put it where the drop was
    return;
  }
  if (f->drag.kind() != Json::Null) {
    f->placing = true;
    s_.disk.run([this, alive = std::weak_ptr<bool>(alive_), f, tmp = f->tmp, final = f->final]() -> std::function<void()> {
      const std::string why = places::place(tmp, final);
      return [this, alive, f, why] {
        if (alive.expired()) return;
        f->placing = false;
        if (!here(f)) return why.empty() ? remove(f->final) : letGo(f); // the drag was cancelled meanwhile
        if (!why.empty()) return fail(f, why);
        leave(f);
        if (on_.dragArrived) on_.dragArrived(Json{{"drag", f->drag}, {"rel", f->rel}, {"id", f->id}}, true);
        changed();
      };
    });
    return;
  }
  leave(f);
  if (!f->release) return place(f, f->dir);
  if (drag_ && !drag_->dest.empty()) return place(f, drag_->dest);
  armDrag();
  drag_->waiting.push_back(f); // not dropped yet: whole, in our folder, until the button comes up
  changed();
}

// A file that's here whole and checked goes to its place.
void Receive::save(const FilePtr &f) {
  const std::string from = this->from(), k = places::key(f->final, os_ != Os::Linux);
  placements_.insert(k);
  const auto moved = s_.partials.move(from, f->src);
  f->placing = true;
  if (f->rs) f->rs->placing = true;
  if (const BatchPtr b = mac() ? batch(f->batch) : nullptr) b->got += double(f->size);
  s_.disk.run([this, alive = std::weak_ptr<bool>(alive_), shared = std::weak_ptr<bool>(s_.alive), partials = &s_.partials, f, from, k, moved, tmp = f->tmp, final = f->final]() -> std::function<void()> {
    const std::string why = places::place(tmp, final);
    return [=] {
      if (shared.expired()) return;
      f->placing = false;
      if (why.empty() && f->rs) f->rs->done(final);
      else if (why.empty()) partials->arrived(from, f->src, f->size, final);
      else if (f->rs) f->rs->placing = false;
      const bool gone = alive.expired() || !here(f);
      if (!why.empty() && f->rs && gone) f->rs->keep();
      moved();
      if (alive.expired()) return;
      placements_.erase(k);
      if (!why.empty()) return gone ? f->rs ? void() : letGo(f) : fail(f, why);
      f->made = false;
      if (gone) { // the session ended meanwhile: it's here, and the sender hears so next time; unless it was cancelled
        if (!f->rs && (!js::truthy(f->src) || f->dropped)) remove(final);
        return;
      }
      leave(f);
      f->removed = true;
      on_.send(Json{{"t", "file.done"}, {"id", f->id}, {"ok", true}, {"path", tilde(final)}});
      fileEnd(f, true);
      step(f->batch, true);
    };
  });
}

// A file that can go on stopped. The connection, or segments that didn't match: the sender offers it again in this batch
// (file.done again). This disk: it failed, and with a full one its part goes.
void Receive::rsFail(const FilePtr &f, const std::string &why) {
  if (!here(f)) return;
  const std::string how = Partials::whyFailed(why);
  if (!how.empty()) return fail(f, how == "full" ? kFull : why, true, how == "full");
  on_.send(Json{{"t", "file.done"}, {"id", f->id}, {"ok", false}, {"again", true}, {"error", why}});
  hold(f);
}
// … it isn't one of the batch's until it's offered again.
void Receive::hold(const FilePtr &f) {
  if (!f->rs) return fail(f, "cancelled", false);
  if (!leave(f)) return;
  f->removed = true;
  f->rs->keep();
  fileEnd(f, false);
  if (const BatchPtr b = batch(f->batch)) {
    if (!mac()) b->got = std::max(0.0, b->got - double(f->got));
    if (b->offered) b->offered--;
    b->seen.erase(places::key(f->final, os_ != Os::Linux));
  }
  changed();
}

void Receive::fail(const FilePtr &f, const std::string &error, bool tell, bool drop) {
  if (!f->batch.empty()) return batchFail(f, error, tell, drop);
  if (!mac()) return tell ? finish(f, false, error) : this->drop(f);
  if (!leave(f)) return;
  letGo(f);
  if (tell) fileDone(f->id, error);
  if (f->drag.kind() != Json::Null) {
    if (on_.dragArrived) on_.dragArrived(Json{{"drag", f->drag}, {"rel", f->rel}, {"id", f->id}}, false);
    return changed();
  }
  Recent r;
  r.name = f->name, r.size = double(f->size), r.error = error;
  remember(r);
}
// tell false: cancelled or disconnected. drop: a part that could go on goes too (cancelled, a full disk).
void Receive::batchFail(const FilePtr &f, const std::string &error, bool tell, bool drop) {
  if (!leave(f)) return;
  f->dropped = drop;
  if (f->rs) drop ? f->rs->discard() : f->rs->keep();
  letGo(f);
  fileEnd(f, false);
  if (tell) fileDone(f->id, error);
  const BatchPtr b = batch(f->batch);
  if (b && tell) b->error = error;
  step(f->batch, false);
}
void Receive::drop(const FilePtr &f) {
  if (!leave(f)) return;
  letGo(f);
  if (!singles()) target_.clear();
  changed();
}

// ---- dragged here ----

// The button came up here: the folder is decided once, and what's whole goes there.
void Receive::release() {
  const auto under = [this](std::function<void(std::string)> then) {
    if (!on_.under) return then("");
    on_.under([alive = std::weak_ptr<bool>(alive_), then = std::move(then)](std::string dir) { if (!alive.expired()) then(std::move(dir)); });
  };
  if (!mac()) {
    if (!singles() || !target_.empty()) return;
    const auto first = std::find_if(files_.begin(), files_.end(), [](const auto &x) { return x.second->batch.empty(); })->second;
    return under([this, first](const std::string &dir) {
      if (!here(first) || !target_.empty()) return;
      const bool shown = !dir.empty() && places::look(places::join(dir, ".")).there;
      target_ = shown ? dir : on_.folder();
      revealed_ = shown && os_ == Os::Linux; // dropped on a folder that's on screen: nothing to show
      std::vector<FilePtr> l;
      for (const auto &[n, f] : files_) if (f->batch.empty() && f->complete) l.push_back(f);
      for (const auto &f : l) place(f, target_);
    });
  }
  if (!drag_ || !drag_->dest.empty()) return;
  if (drag_->waiting.empty() && std::none_of(files_.begin(), files_.end(), [](const auto &x) { return x.second->release; })) return void(drag_ = nullptr); // nothing sent
  under([this, d = drag_](const std::string &dir) {
    if (drag_ != d || !d->dest.empty()) return;
    d->dest = dir.empty() ? on_.folder() : dir;
    for (const auto &f : std::exchange(d->waiting, {})) place(f, d->dest);
    // Later files of this drag go straight there; it's forgotten once nothing is on its way.
    s_.loop.after(30000, [this, alive = std::weak_ptr<bool>(alive_), d] {
      if (!alive.expired() && drag_ == d && std::none_of(files_.begin(), files_.end(), [](const auto &x) { return x.second->release; })) drag_ = nullptr;
    });
  });
}
void Receive::armDrag() {
  if (mac() && !drag_) drag_ = std::make_shared<Drag>();
}
void Receive::cancelDrag() {
  if (!drag_ || !drag_->dest.empty()) return;
  for (const auto &f : drag_->waiting) letGo(f);
  drag_ = nullptr;
  changed();
}
void Receive::abortDrag(const std::string &drag) {
  std::vector<FilePtr> l;
  for (const auto &[n, f] : files_) if (f->drag.is(drag)) l.push_back(f);
  for (const auto &f : l) fail(f, "cancelled", false);
}
void Receive::place(const FilePtr &f, const std::string &dir) {
  if (f->placing) return;
  f->placing = true;
  const std::string made = mac() ? places::folder(dir) : "", dest = places::unique(dir, f->name, reserved(), os_ != Os::Linux), k = places::key(dest, os_ != Os::Linux);
  placements_.insert(k);
  s_.disk.run([this, alive = std::weak_ptr<bool>(alive_), f, tmp = f->tmp, dest, k, made]() -> std::function<void()> {
    const std::string why = made.empty() ? places::place(tmp, dest) : made;
    return [=] {
      if (alive.expired()) return;
      placements_.erase(k);
      f->placing = false;
      if (why.empty()) f->made = false;
      if (!mac()) {
        if (!here(f)) return why.empty() ? remove(dest) : letGo(f); // cancelled meanwhile
        finish(f, why.empty(), why.empty() ? dest : why);
        if (why.empty() && !revealed_) {
          revealed_ = true;
          if (on_.show) on_.show({dest}, false);
        }
        return;
      }
      Recent r;
      r.name = why.empty() ? places::base(dest) : f->name, r.size = double(f->size), r.ok = why.empty(), r.error = why;
      if (!why.empty()) letGo(f), fileDone(f->id, why);
      else r.path = dest, on_.send(Json{{"t", "file.done"}, {"id", f->id}, {"ok", true}, {"path", tilde(dest)}});
      remember(r);
      if (r.ok && on_.reveal && on_.reveal() && on_.show) on_.show({dest}, false);
    };
  });
}
void Receive::finish(const FilePtr &f, bool ok, const std::string &pathOrError) {
  if (!leave(f)) return;
  if (!ok) letGo(f);
  if (ok) on_.send(Json{{"t", "file.done"}, {"id", f->id}, {"ok", true}, {"path", pathOrError}});
  else fileDone(f->id, pathOrError);
  last_ = Json{{"name", f->name}, {"ok", ok}, {"text", ok ? "Saved to " + places::dir(pathOrError) : pathOrError}, {"at", double(s_.loop.now())}};
  Recent r;
  r.name = f->name, r.path = ok ? pathOrError : "", r.ok = ok;
  remember(r);
  if (!singles()) target_.clear();
  changed();
}

// ---- cancelled, paused, gone ----

void Receive::cancel(const Json &m) {
  const FilePtr f = find(m["id"]);
  const bool pause = js::truthy(m["pause"]);
  if (!f || (!mac() && f->batch.empty())) {
    if (about(m)) return;
    return f ? drop(f) : void();
  }
  if (!f->batch.empty()) {
    if (js::truthy(m["hold"])) return hold(f); // it goes on later, in this batch
    if (pause) this->pause(f->batch, js::truthy(m["stop"])); // the sender paused it: the batch ends here quietly
    if (js::truthy(m["end"])) over(f->batch, {});
  }
  fail(f, pause ? "paused" : "cancelled", false, !pause);
}
void Receive::closed() {
  session_++;
  for (const auto &[id, b] : std::list<std::pair<std::string, BatchPtr>>(batches_)) {
    if (b->kind == "send") keep(*b);
    s_.tx.stop(key(id));
  }
  std::vector<FilePtr> l;
  for (const auto &[n, f] : files_) l.push_back(f);
  if (!mac()) std::stable_partition(l.begin(), l.end(), [](const FilePtr &f) { return f->batch.empty(); });
  for (const auto &f : l) fail(f, "disconnected", false);
  batches_.clear();
  if (!mac()) target_.clear();
  if (os_ == Os::Windows) expected_.clear();
}
// The batch ends here without a files.done, its folders kept; the files on their way are dropped by who calls this.
void Receive::pause(const std::string &id, bool stop) {
  const BatchPtr b = batch(id);
  if (!b) return;
  batches_.remove_if([&](const auto &x) { return x.first == id; });
  if (b->kind == "send") keep(*b, stop ? "stopped" : "paused");
  s_.tx.stop(key(id));
  Recent r;
  r.name = items(*b->placed), r.ok = true, r.files = int(b->placed->size());
  if (!b->placed->empty()) r.path = b->placed->front();
  if (!mac()) last_ = Json{{"name", r.name}, {"ok", true}, {"text", "Paused"}, {"at", double(s_.loop.now())}}, r.all = *b->placed;
  if (b->ok && (mac() || !r.path.empty())) remember(r);
  changed();
}

// ---- batches (shared/recv-batches.js) ----

void Receive::started(const std::string &id, Batch &b, const Json &m, const std::vector<std::string> &rel) {
  if (b.kind == "backup") return;
  const Partials::Batch *was = s_.partials.batch(from(), b.root);
  const double bytes = number(m, "bytes");
  if (!b.total && std::isfinite(bytes)) b.total = bytes;
  b.label = was && !was->name.empty() ? was->name : b.count == 1 ? rel.back() : rel.size() > 1 ? rel[0] : "";
  if (was) b.wasFiles = was->filesDone, b.wasBytes = was->moved;
  Transfers::Live t;
  t.key = key(id), t.dir = "in", t.kind = b.kind, t.peer = from(), t.peerName = peer().name, t.root = b.root;
  t.files = b.wasFiles + b.count, t.bytes = b.wasBytes + b.total, t.filesDone = b.wasFiles, t.bytesDone = b.wasBytes;
  t.name = b.label.empty() ? std::to_string(int64_t(t.files)) + " files" : b.label;
  t.ctl = b.ctl && b.kind == "send";
  if (b.kind == "send" && b.to.empty()) s_.partials.keepBatch(from(), b.root, [&](Partials::Batch &k) {
    k.dir = b.dir, k.tops = b.tops, k.placed = b.placed, k.name = t.name, k.peerName = t.peerName, k.files = t.files, k.bytes = t.bytes;
    k.filesDone = b.wasFiles, k.moved = b.wasBytes, k.ctl = b.ctl, k.state = "waiting", k.error = "", k.live = true;
  });
  s_.tx.start(std::move(t));
}
void Receive::following(Batch &, const File &f) { s_.tx.file(key(f.batch), f.id, f.name, double(f.size), double(f.got)); }
void Receive::fileEnd(const FilePtr &f, bool ok) {
  if (const BatchPtr b = ok ? batch(f->batch) : nullptr) b->gotBytes += double(f->size);
  s_.tx.fileEnd(key(f->batch), f->id, ok, double(f->size));
}
// Not finished: its folders and how far it was, for the rest.
void Receive::keep(Batch &b, const std::string &state, const std::string &error) {
  if (!b.to.empty()) return;
  s_.partials.keepBatch(from(), b.root, [&](Partials::Batch &k) {
    k.dir = b.dir, k.tops = b.tops, k.placed = b.placed, k.filesDone = b.wasFiles + b.ok, k.moved = b.wasBytes + b.gotBytes, k.state = state, k.error = error, k.live = false;
  });
}
bool Receive::quiet(const Batch &b) { return b.cont.empty() && b.had == b.count; } // nothing of it is new: it was over here, and shown, before the sender heard
void Receive::endedBatch(const std::string &id, Batch &b) {
  const bool all = b.ok >= b.count, send = b.kind == "send" && b.to.empty();
  const std::string error = b.error.empty() ? "Not everything arrived" : b.error;
  refused_.erase(id);
  if (send && b.cancelled) s_.partials.forget(from(), b.root);
  else if (send && all) s_.partials.dropBatch(from(), b.root);
  else if (send) keep(b, "failed", error);
  if (quiet(b)) s_.tx.stop(key(id));
  else if (all) s_.tx.finish(key(id), "done", "", b.placed->empty() ? "" : b.placed->front());
  else if (b.cancelled || send) s_.tx.stop(key(id)); // a failed Send is listed from what's kept of it
  else s_.tx.finish(key(id), "failed", error);
}
// The sender cancelled it all: its parts go.
void Receive::over(const std::string &id, const Json &root) {
  const BatchPtr b = batch(id);
  if (b) batches_.remove_if([&](const auto &x) { return x.first == id; }), s_.tx.stop(key(id));
  if (!b && root.kind() != Json::String) return;
  s_.loop.post([shared = std::weak_ptr<bool>(s_.alive), partials = &s_.partials, from = from(), r = b ? b->root : root.s()] { if (!shared.expired()) partials->forget(from, r); }); // after the files on their way let go of theirs
}
// file.cancel about no file on its way: the batch paused, is over, or a file of it isn't coming.
bool Receive::about(const Json &m) {
  if (m["batch"].kind() != Json::String) return false;
  const std::string &id = m["batch"].s();
  if (js::truthy(m["skip"])) return step(id, false), true;
  if (js::truthy(m["end"])) return over(id, m["root"]), true;
  if (js::truthy(m["pause"])) return pause(id, js::truthy(m["stop"])), true;
  return false;
}
// A file offered again that came whole just before the connection dropped: said so, nothing goes.
bool Receive::whole(const Json &m, Batch &b, int64_t size) {
  if (b.kind != "send" || !b.to.empty() || !js::truthy(m["rs"])) return false;
  if (s_.partials.whole(from(), m["rs"], size).empty()) return false;
  on_.send(Json{{"t", "file.accept"}, {"id", m["id"]}, {"rs", Json{{"done", 1}}}});
  b.had++;
  b.got += double(size), b.gotBytes += double(size);
  s_.tx.fileEnd(key(m["batch"].s()), m["id"].s(), true, double(size));
  step(m["batch"].s(), true);
  return true;
}
void Receive::cancelIn(const std::string &root) {
  const auto x = std::find_if(batches_.begin(), batches_.end(), [&](const auto &p) { return p.second->root == root; });
  const bool live = x != batches_.end();
  const BatchPtr b = live ? x->second : nullptr;
  const std::string id = live ? x->first : "";
  if (!live || b->ctl) ctl(root, "cancel"); // it stops there, and says so (file.cancel end)
  if (!live) return;
  b->cancelled = true;
  if (b->ctl) return;
  refused_.insert(id);
  for (const auto &f : of(id)) batchFail(f, "cancelled", true, true);
}

// A file of a batch came or failed; after the last one: files.done, shown, told.
void Receive::step(const std::string &id, bool ok) {
  const BatchPtr b = batch(id);
  if (!b) return;
  b->done++;
  if (ok) b->ok++;
  if (b->done < b->count) return changed();
  batches_.remove_if([&](const auto &x) { return x.first == id; });
  const bool all = b->ok == b->count;
  if (mac() && all) asked.finish(id, b->cont); // the asked-for transfer is in: the exception ends
  endedBatch(id, *b);
  on_.send(Json{{"t", "files.done"}, {"batch", id}, {"ok", all}, {"where", tilde(b->dir)}, {"files", b->ok}});
  if (quiet(*b)) return changed();
  const std::vector<std::string> placed = *b->placed;
  const Ended e{id, b->kind, b->to, b->flick, all, b->ok, b->count, placed};
  if (b->kind == "backup") { // Photo backup files it
    if (b->on) b->on(e);
    else if (on_.backup) on_.backup(e);
    return changed();
  }
  Recent r;
  r.name = items(placed), r.ok = b->ok > 0, r.all = placed;
  const std::string failed = std::to_string(b->count - b->ok) + " of " + std::to_string(b->count) + " failed";
  if (!mac()) last_ = Json{{"name", r.name}, {"ok", r.ok}, {"text", all ? "Saved to " + b->dir : failed}, {"at", double(s_.loop.now())}};
  else if (!all) r.error = failed;
  if (!placed.empty() && (mac() || r.ok)) r.path = placed[0], r.files = int(placed.size());
  else if (!mac()) r.ok = false, r.all.clear();
  remember(r);
  if (b->ok && !b->quiet && b->to.empty() && !placed.empty() && on_.show) {
    if (!mac()) on_.show(placed, b->kind == "paste");
    else if (b->kind == "paste" || (on_.reveal && on_.reveal())) on_.show({placed[0]}, false);
  }
  if (b->ok && b->to.empty() && b->kind == "send" && on_.clipReceived && on_.clipReceived() && on_.toClipboard) on_.toClipboard(placed);
  if (b->flick) landed(id, placed);
  if (on_.batch) on_.batch(e);
  changed();
}

// ---- where flicked files land (shared/flick-land.js) ----

// The first file of one, before its folder is chosen: what's in front is asked once.
bool Receive::flickWait(const Json &m, std::function<void()> then) {
  if (!m["drop"].is("send") || !isFlick(m["batch"]) || js::truthy(m["cont"]) || js::truthy(m["to"]) || !on_.flickOpen || !on_.flickOpen()) return false;
  const std::string &id = m["batch"].s();
  if (const auto had = flicks_.find(id); had != flicks_.end()) {
    if (had->second->waiting) had->second->then.push_back(std::move(then));
    return had->second->waiting;
  }
  const auto e = std::make_shared<Flick>();
  flicks_[id] = e;
  e->then.push_back(std::move(then));
  const std::weak_ptr<bool> alive = alive_;
  s_.loop.after(kKeepMs, [this, alive, id, e] {
    if (alive.expired()) return;
    if (const auto x = flicks_.find(id); x != flicks_.end() && x->second == e) flicks_.erase(x);
  });
  const auto got = [this, alive, id, e](const Front &f) {
    if (alive.expired() || !e->waiting) return;
    e->waiting = false;
    s_.loop.cancel(e->late);
    if (!f.folder.empty() && places::isFolder(f.folder)) e->dir = f.folder;
    else e->app = f.app;
    if (!e->dir.empty() || js::truthy(e->app)) expected_[id] = {++n_, Expect{e->dir, 0, true, false, nullptr}};
    for (auto &go : std::exchange(e->then, {})) go();
  };
  e->late = s_.loop.after(kFrontMs, [got] { got({}); });
  if (on_.front) on_.front([alive, loop = &s_.loop, got](Front f) { if (!alive.expired()) loop->post([got, f = std::move(f)] { got(f); }); });
  else s_.loop.post([got] { got({}); });
  return true;
}
void Receive::landed(const std::string &batch, const std::vector<std::string> &placed) {
  const auto x = flicks_.find(batch);
  if (x == flicks_.end()) return;
  const auto e = x->second;
  flicks_.erase(x);
  if (placed.empty()) return;
  if (js::truthy(e->app)) return on_.into ? on_.into(placed, e->app) : void();
  if (!e->dir.empty() && on_.flickShow) on_.flickShow(e->dir, placed);
}

// ---- the app's ----

void Receive::expect(const std::string &batch, Expect e) {
  const uint64_t n = ++n_;
  expected_[batch] = {n, std::move(e)};
  s_.loop.after(kKeepMs, [this, alive = std::weak_ptr<bool>(alive_), batch, n] {
    if (alive.expired()) return;
    if (const auto x = expected_.find(batch); x != expected_.end() && x->second.first == n) expected_.erase(x);
  });
}
Json Receive::progress(const std::string &id) const {
  const BatchPtr b = batch(id);
  if (!b) return {};
  double got = b->got;
  if (mac()) for (const auto &f : of(id)) if (!f->placing) got += double(f->got);
  return Json{{"got", got}, {"total", b->total}};
}
void Receive::stopBatch(const std::string &batch) {
  expected_.erase(batch); // not offered yet: it's refused then
  for (const auto &f : of(batch)) batchFail(f, "stopped", true, false);
}
bool Receive::busy() const {
  return singles() || std::any_of(batches_.begin(), batches_.end(), [](const auto &x) { return x.second->kind != "backup"; });
}
Json Receive::view() const {
  if (!mac()) {
    int n = 0;
    for (const auto &[k, f] : files_) {
      const BatchPtr b = f->batch.empty() ? nullptr : batch(f->batch);
      n += !(b && b->kind == "backup"); // Photo backup's files aren't shown
    }
    return Json{{"receiving", n}, {"last", last_}};
  }
  // A batch is one entry; the others one by one, the first few: a drag of 10,000 files isn't 10,000 lines.
  Json::List receiving, in, recent;
  int more = 0;
  for (const auto &[k, f] : files_) {
    if (!f->batch.empty()) continue;
    if (receiving.size() < 5) receiving.push_back(Json{{"name", f->name}, {"size", double(f->size)}, {"got", double(f->got)}});
    else more++;
  }
  for (const auto &[id, b] : batches_) {
    if (b->kind != "backup") in.push_back(Json{{"flick", b->flick}, {"kind", b->kind}, {"count", b->count}, {"done", b->done}, {"bytes", b->total}, {"got", progress(id)["got"]}, {"at", double(b->at)}});
  }
  for (const auto &r : recent_) recent.push_back(shown(r, os_));
  return Json{{"receiving", receiving}, {"receivingMore", more}, {"inBatches", in}, {"recent", recent}, {"defaultFolder", places::join(home_, "Downloads")}};
}

void Receive::remember(Recent r) {
  if (!mac() && !r.ok) r.path.clear();
  if (!mac() && r.name.empty() && r.path.empty()) return;
  r.at = s_.loop.now();
  r.from = on_.peer ? on_.peer().id : "";
  if (r.all.size() < 2) r.all.clear();
  recent_.push_front(std::move(r));
  if (recent_.size() > (mac() ? 20 : 30)) recent_.pop_back();
  if (on_.recent) on_.recent();
  if (mac()) changed();
}
Json Receive::shown(const Recent &r, Os os) {
  Json o{{"name", r.name}};
  if (os == Os::Mac) {
    o.set("size", r.size), o.set("path", r.path.empty() ? Json() : Json(r.path)), o.set("ok", r.ok);
    if (!r.error.empty()) o.set("error", r.error);
    o.set("at", double(r.at));
  } else o.set("path", r.path), o.set("at", double(r.at)), o.set("ok", r.ok);
  if (!r.from.empty()) o.set("from", r.from);
  if (os != Os::Mac && r.files > 1) o.set("files", r.files);
  return o;
}
std::vector<Receive::Recent> Receive::recentOf(const std::string &device) const {
  std::vector<Recent> o;
  for (const auto &r : recent_) if (r.ok && !r.path.empty() && r.from == device) o.push_back(r);
  return o;
}
void Receive::clearRecent() {
  recent_.clear();
  if (mac()) changed();
}
// By its place in the list: the path is one we saved, and only while it's still there.
void Receive::reveal(int index) {
  if (index < 0 || size_t(index) >= recent_.size()) return;
  const Recent &r = recent_[size_t(index)];
  if (r.path.empty() || (!mac() && !r.ok) || !places::taken(r.path) || !on_.show) return;
  on_.show({r.path}, false);
}

// ---- several devices ----

Receive &Receivers::add(const std::string &device, std::unique_ptr<Receive> r) {
  if (Receive *had = find(device)) return *had;
  all_.emplace_back(device, std::move(r));
  return *all_.back().second;
}
Receive *Receivers::find(const std::string &device) const {
  for (const auto &[id, r] : all_) if (id == device) return r.get();
  return nullptr;
}
std::vector<Receive *> Receivers::all() const {
  std::vector<Receive *> o;
  for (const auto &x : all_) o.push_back(x.second.get());
  return o;
}
std::vector<Receive *> Receivers::pointer() const {
  Receive *r = find(on_.partner ? on_.partner() : "");
  return r ? std::vector<Receive *>{r} : all();
}
void Receivers::expect(const std::string &batch, const Receive::Expect &e) {
  if (e.backup) for (auto *r : all()) r->expect(batch, e);
  else if (Receive *r = selected()) r->expect(batch, e);
}
Json Receivers::progress(const std::string &batch) const {
  for (auto *r : all()) if (Json p = r->progress(batch); p.kind() != Json::Null) return p;
  return {};
}
bool Receivers::busy() const {
  const auto l = all();
  return std::any_of(l.begin(), l.end(), [](const Receive *r) { return r->busy(); });
}
static std::vector<Receive::Recent> mergedRecent(const std::vector<Receive *> &units, Receive::Os os) {
  std::vector<Receive::Recent> o;
  for (auto *r : units) o.insert(o.end(), r->recent().begin(), r->recent().end());
  std::stable_sort(o.begin(), o.end(), [](const auto &a, const auto &b) { return a.at > b.at; });
  if (os == Receive::Os::Mac && o.size() > 20) o.resize(20);
  return o;
}
std::vector<Receive::Recent> Receivers::recent() const { return mergedRecent(all(), os_); }
Json Receivers::view() const {
  if (os_ != Receive::Os::Mac) {
    int n = 0;
    Json last;
    for (auto *r : all()) {
      n += r->view()["receiving"].i();
      if (r->last().kind() != Json::Null && (last.kind() == Json::Null || r->last()["at"].num() > last["at"].num())) last = r->last();
    }
    return Json{{"receiving", n}, {"last", last}};
  }
  return macView(all(), "");
}
Json Receivers::macView(const std::vector<Receive *> &units, const std::string &fallback) {
  Json::List receiving, in, recent_;
  double more = 0;
  std::string folder;
  for (auto *r : units) {
    const Json v = r->view();
    more += v["receivingMore"].num();
    for (const Json &x : v["receiving"].list()) receiving.size() < 5 ? receiving.push_back(x) : void(more++);
    for (const Json &x : v["inBatches"].list()) in.push_back(x);
    if (folder.empty()) folder = v["defaultFolder"].s();
  }
  if (folder.empty()) folder = fallback;
  for (const auto &r : mergedRecent(units, Receive::Os::Mac)) recent_.push_back(Receive::shown(r, Receive::Os::Mac));
  return Json{{"receiving", receiving}, {"receivingMore", more}, {"inBatches", in}, {"recent", recent_}, {"defaultFolder", folder}};
}

} // namespace td
