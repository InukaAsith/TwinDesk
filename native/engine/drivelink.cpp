// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "drivelink.h"
#include "crypto.h"
#include "places.h"
#include "posix.h"
#include "uri.h"

namespace td {

namespace {

constexpr size_t kPart = 1000, kChunk = 256 * 1024, kAhead = 1024 * 1024, kBehind = 4 * 1024 * 1024;
constexpr int kParallel = 4, kWantMs = 60000, kIdleMs = 30000, kFlapMs = 60000, kFlaps = 3;

std::optional<Drive::Cursor> cursor(const Json &c) {
  if (c["e"].kind() != Json::String || js::length(c["e"].s()) > 64 || c["n"].kind() != Json::Number || c["n"].num() < 0 || c["n"].num() != std::floor(c["n"].num()) || c["n"].num() > 9e15) return {};
  return Drive::Cursor{c["e"].s(), int64_t(c["n"].num())};
}
Json json(const Drive::Cursor &c) { return Json{{"e", c.e}, {"n", c.n}}; }

struct Fd {
  int fd = -1;
  ~Fd() { if (fd >= 0) file::close(fd); }
};
// A file that comes in, onto the disk one piece after the other.
struct Sink : Fd, std::enable_shared_from_this<Sink> {
  Disk &disk;
  std::string path, buf;
  std::weak_ptr<Exchange> from;
  bool busy = false, failed = false, ended = false, paused = false;
  std::function<void(bool)> done;
  Sink(Disk &d, std::string p) : disk(d), path(std::move(p)) {}
  void add(std::string_view b) {
    buf.append(b);
    if (const auto x = from.lock(); x && !paused && buf.size() > kBehind) paused = true, x->pause(true);
    if (buf.size() >= kChunk) go();
  }
  void finish(bool ok) {
    if (ended) return;
    ended = true, failed = failed || !ok, go();
  }
  void go() {
    if (busy || (!ended && buf.empty())) return;
    busy = true;
    disk.run([me = shared_from_this(), b = std::move(buf), last = ended]() -> std::function<void()> {
      if (!me->failed && me->fd < 0) me->fd = file::open(me->path.c_str(), file::kBoth | file::kCreate);
      bool ok = me->fd >= 0;
      for (size_t at = 0; ok && at < b.size();) {
        const ssize_t n = file::write(me->fd, b.data() + at, b.size() - at);
        if (n < 0 && errno == EINTR) continue;
        ok = n > 0, at += ok ? size_t(n) : 0;
      }
      if (last && me->fd >= 0) file::close(me->fd), me->fd = -1;
      if (last && !ok) places::remove(me->path);
      return [me, ok, last] {
        me->busy = false, me->failed = me->failed || !ok;
        const auto x = me->from.lock();
        if (me->failed && !last && x) x->destroy(), me->ended = true;
        if (last) {
          const auto done = std::exchange(me->done, nullptr); // it may hold the request, which holds us
          return done(!me->failed);
        }
        if (me->paused && x && me->buf.size() < kBehind) me->paused = false, x->pause(false);
        if (me->ended || me->buf.size() >= kChunk) me->go();
      };
    });
    buf.clear();
  }
};

} // namespace

DriveLink::DriveLink(Loop &loop, Disk &disk, Net &net, std::shared_ptr<Drive> drive, const std::string &folder, std::shared_ptr<Memory> memory, Hooks h)
    : loop_(loop), disk_(disk), keep_(std::move(drive)), drive_(*keep_), folder_(folder), memory_(std::move(memory)), h_(std::move(h)), client_(loop, true, kParallel + 1, &net) {
  id_ = drive_.listen([this](const Entries &l, const Drive::Range &r, int from, const std::set<std::string> &known) { update(l, r, from, known); });
}
DriveLink::~DriveLink() {
  alive_.reset();
  drive_.unlisten(id_);
  for (const int t : {holdTimer_, heldTimer_, retryTimer_, partTimer_}) loop_.cancel(t);
  for (const auto &p : queue_) drive_.release(p);
  for (const auto &[id, w] : wants_) {
    loop_.cancel(w.timer);
    if (!w.started) drive_.release(w.pull); // one that comes in gives it back itself
  }
}

bool DriveLink::ready() const {
  const auto s = h_.session();
  return they_ && s && !s->token.empty() && s->transport != "ble";
}
void DriveLink::out(Json m) {
  if (!folder_.empty()) m.set("f", folder_);
  h_.send(std::move(m));
}

// ---- the session ----

void DriveLink::start() {
  if (holding_ || said_) return;
  const int64_t now = loop_.now();
  auto &ups = memory_->ups;
  ups.erase(std::remove_if(ups.begin(), ups.end(), [&](int64_t t) { return now - t >= kFlapMs; }), ups.end());
  ups.push_back(now);
  if (ups.size() < size_t(kFlaps)) return hello();
  holding_ = true;
  h_.log("[drive] " + h_.peer() + ": came back " + std::to_string(ups.size()) + " times within a minute, syncing once it stays up " + std::to_string((h_.stableMs + 500) / 1000) + " s");
  holdTimer_ = loop_.after(h_.stableMs, [this] { holding_ = false, hello(); });
}
void DriveLink::hello() {
  said_ = true;
  sayHello(true); // again: a link of theirs that was there already (another folder chosen here) sends its index, which says hello for it
  if (they_) sendIndex();
}
void DriveLink::sayHello(bool again) {
  Json m{{"t", "drive.hello"}, {"v", 1}};
  if (memory_->have) m.set("have", json(*memory_->have));
  if (again) m.set("again", true);
  out(m);
}
void DriveLink::kick() {
  if (!ready() || holding_) return;
  sayHello(true);
  sendIndex();
}

void DriveLink::message(const Json &m) {
  const Json &t = m["t"];
  if (t.is("drive.hello")) {
    const bool first = !they_;
    they_ = true, theirs_ = cursor(m["have"]);
    if (holding_) return; // we say hello once the link stayed up
    if (!said_) start();
    else if (first || js::truthy(m["again"])) sendIndex();
    else sayHello(), sendIndex(); // today's, new there while ours stayed: it waits for one
    return;
  }
  if (!they_) { // its hello came before we shared this folder: what follows says as much
    if (!t.is("drive.index") || !said_ || holding_) return;
    they_ = true;
    sendIndex();
  }
  if (t.is("drive.index") || t.is("drive.update")) {
    const bool update = t.is("drive.update");
    if (!update) {
      if (!inIndex_) broken_ = false; // a new index covers what didn't come before
      inIndex_ = m["last"].is(false);
    }
    merge(m, update);
  } else if (t.is("drive.want")) put(m);
  else if (t.is("drive.gone")) wantDone(m["id"].s(), false);
}

// Ours, for them: what changed since they last had it all, or everything.
void DriveLink::sendIndex() {
  if (!ready()) return;
  const auto upto = drive_.cursor();
  const bool some = theirs_ && theirs_->e == upto.e && theirs_->n <= upto.n;
  const auto all = std::make_shared<Entries>(drive_.entries(some ? theirs_->n : -1));
  sent_ = upto;
  letGo(); // upto says it
  part(all, 0, upto, ++gen_);
}
void DriveLink::part(std::shared_ptr<Entries> all, size_t at, Drive::Cursor upto, int gen) {
  if (gen != gen_ || !ready()) return;
  const bool last = at + kPart >= all->size();
  Json l = Json::List{};
  for (size_t k = at; k < all->size() && k < at + kPart; k++) l.push((*all)[k].json());
  Json m{{"t", "drive.index"}, {"entries", std::move(l)}, {"last", last}};
  if (last) m.set("upto", json(upto));
  out(std::move(m));
  loop_.cancel(partTimer_), partTimer_ = 0;
  if (!last) partTimer_ = loop_.after(h_.gapMs, [=] { part(all, at + kPart, upto, gen); });
}

// What came from the other side isn't sent back to it; its numbers go with the next change here, or alone once everything came.
void DriveLink::update(const Entries &l, const Drive::Range &r, int from, const std::set<std::string> &known) {
  if (!ready() || !said_) return;
  if (sent_ && sent_->e == r.e && r.to <= sent_->n) return; // the index that went meanwhile had it
  if (held_) held_->to = r.to;
  else held_ = r;
  Entries news;
  for (const auto &e : l) if (from != id_ || !known.count(e.p)) news.push_back(e);
  loop_.cancel(heldTimer_), heldTimer_ = 0;
  if (news.empty()) heldTimer_ = loop_.after(h_.heldMs, [this] { tell({}); });
  else tell(news);
}
void DriveLink::tell(const Entries &l) {
  const auto r = held_;
  letGo();
  for (size_t at = 0; !at || at < l.size(); at += kPart) {
    Json e = Json::List{};
    for (size_t k = at; k < l.size() && k < at + kPart; k++) e.push(l[k].json());
    Json m{{"t", "drive.update"}, {"entries", std::move(e)}};
    if (r && at + kPart >= l.size()) m.set("r", Json{{"e", r->e}, {"from", r->from}, {"to", r->to}});
    if (ready() && said_) out(std::move(m));
  }
}
void DriveLink::letGo() { loop_.cancel(heldTimer_), heldTimer_ = 0, held_.reset(); }

std::optional<Drive::Cursor> DriveLink::mark(const Json &m) const {
  if (m["t"].is("drive.index")) return js::truthy(m["last"]) ? cursor(m["upto"]) : std::nullopt;
  const Json &r = m["r"];
  const auto from = cursor(Json{{"e", r["e"]}, {"n", r["from"]}}), to = cursor(Json{{"e", r["e"]}, {"n", r["to"]}});
  const auto &at = candidate_ ? candidate_ : memory_->have;
  return from && to && to->n >= from->n && at && at->e == from->e && at->n == from->n ? to : std::nullopt;
}
void DriveLink::merge(const Json &m, bool update) {
  const auto at = mark(m);
  if (at && !broken_) candidate_ = at;
  Json l = Json::List{};
  for (const Json &e : m["entries"].list()) if (l.list().size() < kPart) l.push(e);
  if (update && l.list().empty()) return settle(); // only a place in their index
  merging_++;
  drive_.merge(std::move(l), h_.peer(), id_, [this, alive = std::weak_ptr<bool>(alive_), drive = std::weak_ptr<Drive>(keep_)](Drive::Merged got) {
    if (!alive.lock()) {
      if (const auto d = drive.lock()) for (const auto &p : got.pulls) d->release(p);
      return;
    }
    merging_--;
    if (got.deferred) missed();
    if (!ready()) {
      for (const auto &p : got.pulls) drive_.release(p);
      if (!got.pulls.empty()) missed();
      return;
    }
    for (auto &p : got.pulls) queue_.push_back(std::move(p));
    next(), settle();
  });
}
void DriveLink::settle() { // everything on its way is here
  if (!candidate_ || broken_ || merging_ || !queue_.empty() || active_) return;
  memory_->have = candidate_, candidate_.reset();
  if (held_) tell({});
}

// ---- files ----

void DriveLink::next() {
  while (active_ < kParallel && !queue_.empty() && ready()) {
    const Drive::Pull p = std::move(queue_.front());
    queue_.pop_front(), active_++;
    const auto done = safe([this](bool ok) {
      active_--;
      if (!ok) {
        missed();
        loop_.cancel(retryTimer_);
        retryTimer_ = loop_.after(h_.retryMs, [this] { if (ready()) sayHello(true); });
      }
      h_.change(), next(), settle();
    });
    const auto s = h_.session();
    s->host ? want(p, done) : get(p, *s, done);
    h_.change();
  }
}

// Its body, onto the disk and to the engine. Whatever happens, the pull is given back once.
void DriveLink::take(const std::shared_ptr<Exchange> &x, const Drive::Pull &p, std::function<void(bool)> done) {
  const auto sink = std::make_shared<Sink>(disk_, drive_.temp());
  sink->from = x;
  sink->done = [this, alive = std::weak_ptr<bool>(alive_), drive = std::weak_ptr<Drive>(keep_), p, done, path = sink->path](bool ok) {
    if (!alive.lock()) {
      if (const auto d = drive.lock()) d->release(p);
      return void(places::remove(path));
    }
    if (ok) return drive_.adopt(p, path, safe([done](bool is) { done(is); })); // by then the link may be gone
    drive_.release(p), done(false);
  };
  x->idle(kIdleMs);
  // The request lets go of it at its end: what comes after (done) holds the request.
  const auto hold = std::make_shared<std::shared_ptr<Sink>>(sink);
  const auto end = [hold](bool ok) { if (const auto s = std::exchange(*hold, nullptr)) s->finish(ok); };
  x->onData = [hold](std::string_view b) { if (const auto s = *hold) s->add(b); };
  x->onEnd = [end] { end(true); };
  x->onClosed = [end](const std::string &) { end(false); };
}
void DriveLink::get(const Drive::Pull &p, const FilesSession &s, std::function<void(bool)> done) {
  const auto call = client_.request(s.address, s.port, s.fp, "GET", std::string(kPath) + "f?p=" + uri::encode(p.p) + "&h=" + p.h + (folder_.empty() ? "" : "&f=" + uri::encode(folder_)), {{kHeader, s.token}});
  HttpClient::Call *const c = call.get();
  call->idle(kIdleMs);
  const auto lost = safe([this, p, done, once = std::make_shared<bool>(false)] {
    if (std::exchange(*once, true)) return;
    drive_.release(p), done(false);
  });
  call->onReady = [c] { c->finish(); };
  call->onClosed = safe([this, lost, name = p.p](const std::string &why) { h_.log("[drive] " + h_.peer() + ": " + name + " didn't come: " + why), lost(); });
  call->onAnswer = safe([this, p, done, lost, c](int status) {
    if (status != 200) h_.log("[drive] " + h_.peer() + ": " + p.p + " didn't come: " + std::to_string(status));
    if (status == 200) return take(c->shared_from_this(), p, done);
    c->onClosed = nullptr, c->onEnd = nullptr, c->onData = nullptr;
    lost();
  });
}
void DriveLink::want(const Drive::Pull &p, std::function<void(bool)> done) {
  const std::string id = randomHex(8);
  wants_[id] = {p, std::move(done), loop_.after(kWantMs, [this, id] { wantDone(id, false); }), false};
  out(Json{{"t", "drive.want"}, {"id", id}, {"p", p.p}, {"h", p.h}});
}
void DriveLink::wantDone(const std::string &id, bool ok) {
  const auto x = wants_.find(id);
  if (x == wants_.end() || (x->second.started && !ok)) return;
  if (!ok) h_.log("[drive] " + h_.peer() + ": " + x->second.pull.p + " didn't come");
  const Want w = std::move(x->second);
  wants_.erase(x);
  loop_.cancel(w.timer);
  drive_.release(w.pull);
  w.done(ok);
}

// A file to them, read ahead of the line no further than kAhead.
void DriveLink::give(const std::shared_ptr<Exchange> &x, const std::string &path, int64_t size) {
  struct Source : Fd {
    std::string path;
    int64_t left = 0;
    bool busy = false;
  };
  const auto src = std::make_shared<Source>();
  src->path = path, src->left = size;
  const auto go = std::make_shared<std::function<void()>>();
  *go = [src, &disk = disk_, w = std::weak_ptr<Exchange>(x), again = std::weak_ptr<std::function<void()>>(go)] {
    const auto x = w.lock();
    if (!x || x->gone() || src->busy || src->left < 0 || x->waiting() >= kAhead) return;
    if (!src->left) return src->left = -1, x->finish();
    src->busy = true;
    disk.run([src, w, again]() -> std::function<void()> {
      if (src->fd < 0) src->fd = file::open(src->path.c_str(), file::kRead);
      std::string b(size_t(std::min<int64_t>(src->left, int64_t(kChunk))), '\0');
      const ssize_t n = src->fd < 0 ? -1 : file::read(src->fd, b.data(), b.size());
      b.resize(n > 0 ? size_t(n) : 0);
      return [src, w, again, b = std::move(b)] {
        const auto x = w.lock();
        src->busy = false;
        if (!x || x->gone()) return;
        if (b.empty()) return x->destroy(); // shorter than it was
        src->left -= int64_t(b.size());
        x->write(b);
        if (const auto f = again.lock()) (*f)();
      };
    });
  };
  x->onDrain = [go] { (*go)(); };
  (*go)();
}
void DriveLink::put(const Json &m) { // the host asked for a file
  const std::string id = js::cut(m["id"].s(), 32);
  const auto s = h_.session();
  if (!s || s->host) return out(Json{{"t", "drive.gone"}, {"id", id}});
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), open = drive_.opener(), p = m["p"].s(), h = m["h"].s(), id]() -> std::function<void()> {
    int64_t size = 0;
    const std::string path = open(p, h, size);
    return [=] {
      if (!alive.lock()) return;
      const auto s = h_.session();
      if (path.empty() || !s || s->host) return out(Json{{"t", "drive.gone"}, {"id", id}});
      const auto call = client_.request(s->address, s->port, s->fp, "PUT", std::string(kPath) + "u?id=" + uri::encode(id) + (folder_.empty() ? "" : "&f=" + uri::encode(folder_)), {{kHeader, s->token}, {"content-length", std::to_string(size)}});
      call->idle(kIdleMs);
      HttpClient::Call *const c = call.get();
      call->onReady = safe([this, c, path, size] { give(c->shared_from_this(), path, size); });
    };
  });
}

// ---- the host's side ----

void DriveLink::request(const HttpServer::AskedPtr &a, const std::string &route, const std::map<std::string, std::string> &query) {
  const auto q = [&](const char *k) {
    const auto x = query.find(k);
    return x == query.end() ? std::string() : x->second;
  };
  if (!they_) return a->answer(403);
  if (a->request.method == "GET" && route == "f") {
    disk_.run([this, alive = std::weak_ptr<bool>(alive_), open = drive_.opener(), a, p = q("p"), h = q("h")]() -> std::function<void()> {
      int64_t size = 0;
      const std::string path = open(p, h, size);
      return [=] {
        if (a->gone()) return;
        if (!alive.lock() || path.empty()) return a->answer(404);
        a->idle(kIdleMs);
        a->head(200, uint64_t(size));
        give(a, path, size);
      };
    });
    return;
  }
  const std::string id = q("id");
  const auto w = wants_.find(id);
  if (a->request.method != "PUT" || route != "u" || w == wants_.end() || w->second.started) return a->answer(404);
  w->second.started = true;
  loop_.cancel(w->second.timer);
  take(a, w->second.pull, [this, id, a](bool ok) {
    const auto x = wants_.find(id);
    if (!a->gone()) a->answer(ok ? 200 : 409);
    if (x == wants_.end()) return;
    const auto done = x->second.done;
    wants_.erase(x);
    done(ok);
  });
}

} // namespace td
