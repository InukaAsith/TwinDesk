// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "fx2engine.h"
#include "crypto.h"
#include "js.h"
#include "uri.h"
#include "posix.h"

namespace td {
namespace fx2 {
namespace {

const std::string kPath = "/twindesk/fx2/";
const char *const kHeader = "x-twindesk-fx";
constexpr int64_t kRanges = 4, kAlign = 1024 * 1024, kSegMin = 4 * 1024 * 1024, kSegMost = 2048; // kSegMost: their hashes go in file.end
constexpr size_t kRead = 256 * 1024, kAhead = 512 * 1024; // from disk at a time; waiting to go, at most
constexpr size_t kWrite = 1024 * 1024; // gathered before a write at an offset
constexpr int kLogMs = 500, kIdleMs = 30000, kReapMs = 10 * 60 * 1000, kReapEveryMs = 60000, kBytesMs = 50;
constexpr size_t kMost = 32; // connections
const char *const kStopped = "the transfer stopped", *const kNotPaired = "not the paired computer";
constexpr double kSafe = 9007199254740991.0;

int64_t up(int64_t a, int64_t b) { return (a + b - 1) / b; } // Math.ceil(a / b)

} // namespace

std::vector<Range> plan(int64_t size) {
  if (size <= kOneRangeMax) return {{0, 0, size}};
  const int64_t step = up(size, kRanges * kAlign) * kAlign;
  std::vector<Range> o;
  for (int64_t off = 0, i = 0; off < size; off += step, i++) o.push_back({i, off, std::min(step, size - off)});
  return o;
}
int64_t segSize(int64_t size) { return std::max(kSegMin, up(size, kSegMost * kAlign) * kAlign); }
int64_t segCount(int64_t size) { return up(size, segSize(size)); }
std::vector<Range> runs(int64_t size, const std::set<int64_t> &have) {
  const int64_t seg = segSize(size), n = segCount(size), most = std::max<int64_t>(1, up(n - int64_t(have.size()), kRanges));
  std::vector<Range> o;
  for (int64_t i = 0; i < n;) {
    if (have.count(i)) {
      i++;
      continue;
    }
    int64_t e = i;
    while (e < n && e - i < most && !have.count(e)) e++;
    o.push_back({i, i * seg, std::min(size, e * seg) - i * seg});
    i = e;
  }
  return o;
}

std::string Sha::hex() {
  unsigned char h[EVP_MAX_MD_SIZE];
  unsigned n = 0;
  EVP_DigestFinal_ex(c_.get(), h, &n);
  return toHex({reinterpret_cast<char *>(h), n});
}
void SegHash::add(std::string_view b, Segs &ended) {
  while (!b.empty() && left_ > 0) {
    const size_t n = size_t(std::min<int64_t>(int64_t(b.size()), left_));
    sha_.add(b.substr(0, n));
    left_ -= int64_t(n);
    if (left_) return;
    ended.emplace_back(i_, sha_.hex());
    i_++;
    start();
    b.remove_prefix(n);
  }
}

// ---- what's going on ----

struct Engine::Fd { // closed once nothing uses it: a write on its way too
  explicit Fd(int f) : fd(f) {}
  ~Fd() {
    if (fd >= 0) file::close(fd);
  }
  Fd(const Fd &) = delete;
  Fd &operator=(const Fd &) = delete;
  int fd;
};

// A resumable file's log: a line is added once its segment is in the file, so a kill at any moment leaves a log that
// says no more than what is there (a last line cut short is skipped when it's read).
class Engine::SegLog {
public:
  SegLog(Loop &loop, const std::string &file) : loop_(loop), fd_(td::file::open(file.c_str(), td::file::kAppend)) {} // none: the file just can't be resumed
  ~SegLog() { loop_.cancel(timer_), go(); }
  SegLog(const SegLog &) = delete;
  SegLog &operator=(const SegLog &) = delete;
  void add(const std::string &line) { // twice a second at most: what a kill loses of it comes again
    lines_ += line;
    if (!timer_) timer_ = loop_.after(kLogMs, [this] { timer_ = 0, go(); });
  }

private:
  void go() {
    for (size_t at = 0; fd_.fd >= 0 && at < lines_.size();) {
      const ssize_t n = file::write(fd_.fd, lines_.data() + at, lines_.size() - at);
      if (n < 0 && errno == EINTR) continue;
      if (n <= 0) break; // a full disk
      at += size_t(n);
    }
    lines_.clear();
  }
  Loop &loop_;
  const Fd fd_;
  std::string lines_;
  int timer_ = 0;
};

// A file on its way, either way: `serving`, `incoming`, `outgoing` and `pulls` keep these.
struct Engine::File {
  std::optional<std::string> path; // incoming: none yet while it waits for target
  int64_t size = 0, seg = 0;
  std::shared_ptr<Fd> fd;
  std::vector<std::string> hashes; // "": not yet
  int64_t left = 0, bytes = 0, touched = 0;
  std::set<int64_t> busy;
  std::set<ExPtr> reqs;
  std::vector<std::pair<int, std::function<void()>>> queue; // PUTs that wait for target
  int open = 0, tickets = 0;
  bool reading = false;
  bool resumes = false; // it came with rs:
  std::string key;
  Segs have;
  std::unique_ptr<SegLog> log;
  std::deque<Range> rest;
  std::function<void(const Range &)> go;

  void rs(const Json &r) {
    if (r.kind() != Json::Object) return;
    resumes = true;
    key = r["key"].s();
    for (const Json &e : r["have"].list()) {
      const Json &i = e.kind() == Json::Array ? e.at(0) : e;
      if (i.kind() == Json::Number && i.num() >= 0 && i.num() < double(segCount(size)) && i.num() == std::floor(i.num())) have.emplace_back(int64_t(i.num()), e.kind() == Json::Array ? e.at(1).s() : "");
    }
  }
  void count(int64_t n) { hashes.assign(size_t(n), ""), left = n; }
  void next() {
    if (rest.empty()) return;
    const Range r = rest.front();
    rest.pop_front();
    const auto fn = go;
    fn(r);
  }
};

// A range of a file being read, with its hash. One read at a time.
struct Engine::Reader {
  std::string path;
  int64_t at = 0, left = 0;
  std::unique_ptr<Fd> fd;
  std::unique_ptr<SegHash> segs;
  Sha sha;
  bool busy = false, ended = false; // on the loop

  struct Got {
    std::string data, error;
    Segs segs;
    bool last = false;
  };
  Got read() {
    Got g;
    if (!fd) {
      fd = std::make_unique<Fd>(file::open(path.c_str(), file::kRead));
      if (fd->fd < 0) return g.error = fileError(errno, "open", path), g;
    }
    g.data.resize(size_t(std::min<int64_t>(left, int64_t(kRead))));
    ssize_t n;
    do n = file::pread(fd->fd, g.data.data(), g.data.size(), int64_t(at));
    while (n < 0 && errno == EINTR);
    if (n <= 0) return g.error = n ? fileError(errno, "read") : "the file shrank", g.data.clear(), g;
    g.data.resize(size_t(n));
    at += n, left -= n, g.last = !left;
    if (segs) segs->add(g.data, g.segs);
    else sha.add(g.data);
    return g;
  }
};

// Writes a range into a file at its offset: gathered to kWrite, the source paused while one is on its way. Hashed in the
// same step, away from the loop.
struct Engine::Writer {
  std::shared_ptr<Fd> fd;
  int64_t pos = 0, left = 0;
  std::weak_ptr<Exchange> src; // which has this in what it calls
  std::string in, err;
  bool busy = false, finishing = false;
  Range range;
  std::unique_ptr<SegHash> segs;
  Sha sha;
  std::function<void()> ok;
};

struct Engine::Old { // the segments that went before and have to be read again
  std::vector<int64_t> l;
  size_t k = 0;
  int64_t pos = -1;
  std::string path;
  std::unique_ptr<Fd> fd;
  Sha sha;
};

Engine::Engine(Loop &loop, Says says, bool mesh) : loop_(loop), say_(std::move(says)), mesh_(mesh), disk_(loop), secure_(loop, true, kMost), clear_(loop, false, kMost) {}
Engine::~Engine() {
  reset();
  alive_.reset();
  loop_.cancel(countTimer_), loop_.cancel(reaper_);
}

// ---- the server (as the host) ----

void Engine::listen(const std::string &key, const std::string &cert) {
  if (server_) return say_.port(server_->port());
  try {
    server_ = std::make_unique<WebServer>(loop_, key, cert, 0);
  } catch (const std::exception &e) {
    fprintf(stderr, "[fx2] no server: %s\n", e.what());
    return say_.port(0);
  }
  https_ = std::make_unique<HttpServer>(loop_, 60000, [this](const HttpServer::AskedPtr &a) { return request(a, false); });
  server_->onHttp = [this](Handed &&h) { https_->adopt(std::move(h)); };
  if (!server_->listen(0)) {
    fprintf(stderr, "[fx2] server: %s\n", server_->error().c_str());
    server_ = nullptr;
    return say_.port(0);
  }
  say_.port(server_->port());
}

// Unencrypted file transfers: a plain HTTP server beside the HTTPS one, its own tokens.
void Engine::plain(bool on) {
  if (!on) {
    if (http_) http_->close(); // what it's in the middle of goes on
    plainTokens_.clear();
    return say_.plainPort(0);
  }
  if (!http_) http_ = std::make_unique<HttpServer>(loop_, 60000, [this](const HttpServer::AskedPtr &a) { return request(a, true); });
  if (!http_->port() && !http_->listen(0)) fprintf(stderr, "[fx2] plain server: %s\n", http_->error().c_str());
  if (http_->port()) say_.plainPort(http_->port());
}

// Not at once: the serve it comes for may still wait in the loop, behind it.
bool Engine::request(const HttpServer::AskedPtr &a, bool plain) {
  if (a->request.path.compare(0, kPath.size(), kPath) != 0) return mesh_ && (a->answer(403), true);
  a->pause(true);
  loop_.post([this, alive = std::weak_ptr<bool>(alive_), a, plain] {
    if (!alive.lock() || a->gone()) return;
    a->pause(false); // goes on after this
    answer(a, plain);
  });
  return true;
}
void Engine::answer(const HttpServer::AskedPtr &a, bool plain) {
  const Request &q = a->request;
  const std::string *theirs = q.header(kHeader);
  const auto &l = plain ? plainTokens_ : tokens_;
  std::string key; // mesh: whose file it is
  if (!theirs || std::none_of(l.begin(), l.end(), [&](const std::string &t) {
        const size_t eq = mesh_ ? t.find('=') : 0;
        if (!uri::same(*theirs, mesh_ ? t.substr(eq + 1) : t)) return false;
        if (mesh_) key = t.substr(0, eq) + '~';
        return true;
      })) return a->answer(403);
  const std::string url = q.path.substr(0, q.path.find('#'));
  const size_t mark = std::min(url.find('?'), url.size());
  std::string id = uri::decode(url.substr(kPath.size(), mark - kPath.size()));
  if (mesh_ && (!id.empty() || mark == kPath.size())) id = key + id;
  const auto query = uri::query(mark < url.size() ? url.substr(mark + 1) : "");
  bool good = !id.empty() && js::cut(id, 100) == id;
  const auto number = [&](const char *k) -> int64_t { // Number(…): none is 0
    const auto x = query.find(k);
    if (x == query.end() || x->second.empty()) return 0;
    Json n;
    if (Json::parse(x->second, n) && n.kind() == Json::Number && std::fabs(n.num()) <= kSafe && n.num() == std::floor(n.num())) return int64_t(n.num());
    return good = false, 0;
  };
  Range r{number("i"), number("off"), number("len")};
  const int64_t total = number("total");
  if (query.count("seg")) r.seg = number("seg");
  if (!good) return a->answer(400);
  if (query.count("seg")) {
    if (total <= 0 || r.seg != segSize(total) || r.i < 0 || r.i >= segCount(total) || r.len <= 0 || r.off != r.i * r.seg || r.len > total - r.off || ((r.off + r.len) % r.seg && r.off + r.len != total)) return a->answer(400);
  } else {
    const auto l = total < 0 ? std::vector<Range>() : plan(total);
    if (r.i < 0 || size_t(r.i) >= l.size() || l[size_t(r.i)].off != r.off || l[size_t(r.i)].len != r.len) return a->answer(400);
  }
  a->idle(kIdleMs);
  if (q.method == "GET") {
    const auto x = serving_.find(id);
    if (x == serving_.end() || x->second->size != total) a->answer(404);
    else get(id, r, a);
  } else if (q.method == "PUT") putIn(id, r, total, a);
  else a->answer(405);
}

// GET: a range of a file we serve.
void Engine::get(const std::string &id, const Range &r, const HttpServer::AskedPtr &a) {
  const FilePtr s = serving_[id];
  if (s->resumes != (r.seg != 0) || !free(*s, r)) return a->answer(404);
  take(*s, r);
  s->touched = loop_.now();
  s->reqs.insert(a);
  s->open++;
  const auto rd = std::make_shared<Reader>();
  rd->path = *s->path, rd->at = r.off, rd->left = r.len;
  if (s->resumes) rd->segs = std::make_unique<SegHash>(s->size, r.off);
  const std::weak_ptr<File> weak = s;
  const std::weak_ptr<Exchange> out = a;
  a->head(200, uint64_t(r.len));
  a->onDrain = [=] {
    const auto s = weak.lock();
    const auto o = out.lock();
    if (s && o) pump(id, s, serving_, rd, o);
  };
  a->onClosed = [=](const std::string &) {
    if (const auto s = weak.lock(); s && is(serving_, id, s)) failed(id, true, kStopped, s->bytes == 0);
  };
  a->onSent = [=] {
    const auto s = weak.lock();
    if (!s || !is(serving_, id, s)) return;
    s->reqs.erase(out.lock());
    s->open--;
    if (!s->resumes) s->hashes[size_t(r.i)] = rd->sha.hex(), s->left--;
    sent(id, s, serving_);
  };
  if (!r.len) return a->finish();
  pump(id, s, serving_, rd, a);
}

// Reads on while what's read goes out.
void Engine::pump(const std::string &id, const FilePtr &f, Map &map, const std::shared_ptr<Reader> &r, const ExPtr &out) {
  if (r->busy || r->ended || out->gone() || out->waiting() >= kAhead) return;
  r->busy = true;
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), id, r, m = &map, weak = std::weak_ptr<File>(f), o = std::weak_ptr<Exchange>(out)]() -> std::function<void()> {
    const auto g = std::make_shared<Reader::Got>(r->read());
    return [=] {
      const auto a = alive.lock();
      const FilePtr f = weak.lock();
      const ExPtr out = o.lock();
      r->busy = false;
      if (!a || !f || !out || !is(*m, id, f)) return;
      if (!g->error.empty()) return failed(id, true, g->error, m == &serving_ && f->bytes == 0);
      for (const auto &[i, hex] : g->segs) hashed(*f, i, hex, true);
      f->bytes += int64_t(g->data.size());
      f->touched = loop_.now();
      count(id, true, int64_t(g->data.size()));
      r->ended = g->last;
      out->write(std::move(g->data));
      if (r->ended) out->finish();
      else pump(id, f, *m, r, out);
    };
  });
}

void Engine::serve(const std::string &id, const std::string &path, int64_t size, const Json &rs) {
  const auto s = std::make_shared<File>();
  s->path = path, s->size = size, s->touched = loop_.now();
  s->rs(rs);
  s->count(s->resumes ? segCount(size) : int64_t(plan(size).size()));
  serving_[id] = s;
  arm();
  if (s->resumes) oldSegs(id, s, true, serving_);
}

// ---- segments ----

// The segments of a range (a range without them: its own number).
std::vector<int64_t> Engine::parts(const Range &r) {
  if (!r.seg) return {r.i};
  std::vector<int64_t> o;
  for (int64_t i = r.i; i * r.seg < r.off + r.len; i++) o.push_back(i);
  return o;
}
bool Engine::free(const File &f, const Range &r) {
  const auto l = parts(r);
  return std::all_of(l.begin(), l.end(), [&](int64_t i) { return size_t(i) < f.hashes.size() && f.hashes[size_t(i)].empty() && !f.busy.count(i); });
}
void Engine::take(File &f, const Range &r) {
  for (const int64_t i : parts(r)) f.busy.insert(i);
}

// A segment's hash; keep: for a next time in this run (rs.key), as its sender.
void Engine::hashed(File &f, int64_t i, const std::string &hex, bool keep) {
  if (!f.hashes[size_t(i)].empty()) return;
  f.hashes[size_t(i)] = hex, f.left--;
  if (auto *k = keep ? known(f.key) : nullptr) (*k)[i] = hex;
}
std::map<int64_t, std::string> *Engine::known(const std::string &key) {
  if (key.empty()) return nullptr;
  knownOrder_.erase(std::remove(knownOrder_.begin(), knownOrder_.end(), key), knownOrder_.end());
  knownOrder_.push_back(key); // the newest last
  auto *const k = &known_[key];
  if (knownOrder_.size() > 50) known_.erase(knownOrder_.front()), knownOrder_.pop_front();
  return k;
}

// The segments that went before: their hashes, known from this run or read from the file again (while the rest goes).
void Engine::oldSegs(const std::string &id, const FilePtr &f, bool send, Map &map) {
  auto *const keep = send ? known(f->key) : nullptr;
  const auto o = std::make_shared<Old>();
  o->path = *f->path;
  for (const auto &[i, theirs] : f->have) {
    std::string hex = theirs;
    if (keep && hex.empty() && keep->count(i)) hex = (*keep)[i];
    f->busy.insert(i);
    if (hex.empty()) o->l.push_back(i);
    else hashed(*f, i, hex, send);
  }
  f->reading = true;
  readOld(id, f, send, map, o);
}
void Engine::readOld(const std::string &id, const FilePtr &f, bool send, Map &map, const std::shared_ptr<Old> &o) {
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), id, send, o, m = &map, weak = std::weak_ptr<File>(f), size = f->size]() -> std::function<void()> {
    std::string error, hex;
    int64_t i = 0;
    if (o->k < o->l.size()) { // a step of it: 1 MB
      i = o->l[o->k];
      const int64_t seg = segSize(size), end = std::min(size, (i + 1) * seg);
      if (!o->fd) o->fd = std::make_unique<Fd>(file::open(o->path.c_str(), file::kRead));
      if (o->fd->fd < 0) error = fileError(errno, "open", o->path);
      else {
        if (o->pos < 0) o->pos = i * seg, o->sha.start();
        std::string b(size_t(std::min<int64_t>(1024 * 1024, end - o->pos)), 0);
        ssize_t n;
        do n = file::pread(o->fd->fd, b.data(), b.size(), int64_t(o->pos));
        while (n < 0 && errno == EINTR);
        if (n <= 0) error = n ? fileError(errno, "read") : "the file shrank";
        else {
          o->sha.add({b.data(), size_t(n)});
          o->pos += n;
          if (o->pos == end) hex = o->sha.hex(), o->k++, o->pos = -1;
        }
      }
    }
    return [=] {
      const auto a = alive.lock();
      const FilePtr f = weak.lock();
      if (!a || !f || !is(*m, id, f)) return;
      if (!error.empty()) return failed(id, send, error);
      f->touched = loop_.now();
      if (!hex.empty()) hashed(*f, i, hex, send);
      if (o->k < o->l.size()) return readOld(id, f, send, *m, o);
      f->reading = false;
      if (send) sent(id, f, *m);
      else whole(id, f);
    };
  });
}

// The sender: done once every range (and every segment that went before) has its hash.
void Engine::sent(const std::string &id, const FilePtr &f, Map &map) {
  if (f->left > 0 || f->reading || (f->resumes && f->open)) return;
  map.erase(id);
  flushCount(id, true);
  say_.done(id, true, f->hashes);
}
// The receiver, the same: no request still answering either.
void Engine::whole(const std::string &id, const FilePtr &f) {
  if (f->left > 0 || f->reading || (f->resumes && f->open)) return;
  received(id, f);
}
// A resumable file being received: every segment that is in the file goes in its log.
void Engine::gotSeg(File &f, int64_t i, const std::string &hex) {
  if (!f.hashes[size_t(i)].empty()) return;
  f.hashes[size_t(i)] = hex, f.left--;
  if (f.log) f.log->add(std::to_string(i) + " " + hex + "\n");
}

// PUT: a range of a file the guest sends us. The first one asks where it goes (want).
void Engine::putIn(const std::string &id, const Range &r, int64_t total, const HttpServer::AskedPtr &a) {
  auto x = incoming_.find(id);
  if (x == incoming_.end()) {
    const auto f = std::make_shared<File>();
    f->size = total, f->seg = r.seg, f->touched = loop_.now();
    f->count(r.seg ? segCount(total) : int64_t(plan(total).size()));
    x = incoming_.emplace(id, f).first;
    arm();
    say_.want(id, total, r.seg != 0);
  }
  const FilePtr f = x->second;
  if (f->size != total || f->seg != r.seg || !free(*f, r)) return a->answer(409);
  take(*f, r);
  f->touched = loop_.now();
  a->pause(true);
  f->reqs.insert(a);
  // A request that dies while it waits for target frees its range, so a retry isn't met by 409s; when nothing of
  // the file is left the file fails instead of staying in the way.
  const int ticket = ++f->tickets;
  const std::weak_ptr<File> weak = f;
  const std::weak_ptr<HttpServer::Asked> ask = a;
  a->onClosed = [=](const std::string &) {
    const FilePtr f = weak.lock();
    if (!f || !is(incoming_, id, f)) return;
    for (auto q = f->reqs.begin(); q != f->reqs.end();) q = (*q)->gone() ? f->reqs.erase(q) : std::next(q);
    for (const int64_t i : parts(r)) f->busy.erase(i);
    f->queue.erase(std::remove_if(f->queue.begin(), f->queue.end(), [&](const auto &q) { return q.first == ticket; }), f->queue.end());
    if (f->reqs.empty() && f->busy.empty()) failed(id, false, kStopped, f->bytes == 0);
  };
  const auto go = [=] {
    const FilePtr f = weak.lock();
    const auto a = ask.lock();
    if (f && a && !a->gone()) takeRange(id, f, r, a, [ask] { if (const auto a = ask.lock()) a->answer(200); });
  };
  if (!f->path) f->queue.emplace_back(ticket, go);
  else go();
}

void Engine::target(const std::string &id, std::string path, const Json &rs) {
  const auto x = incoming_.find(id);
  if (x == incoming_.end() || x->second->path) return;
  const FilePtr f = x->second;
  if ((rs.kind() == Json::Object) != (f->seg != 0)) path.clear();
  if (path.empty()) {
    incoming_.erase(x);
    for (const auto &q : f->reqs) q->destroy();
    return;
  }
  const std::string e = openFile(*f, path, rs);
  if (!e.empty()) return failed(id, false, e, true);
  if (f->resumes) oldSegs(id, f, false, incoming_);
  const auto l = std::move(f->queue);
  f->queue.clear();
  for (const auto &q : l) q.second();
}

// The file a receiver writes into, at its whole size. A part (.macshare-part) is made before we hear of it: when it's gone by now
// (the connection broke meanwhile, on another thread) it isn't made again, or it would stay in their folder for good.
std::string Engine::openFile(File &f, const std::string &path, const Json &rs) {
  static const std::string part = ".macshare-part";
  const bool resumes = rs.kind() == Json::Object, made = resumes || (path.size() > part.size() && !path.compare(path.size() - part.size(), part.size(), part));
  const auto fd = std::make_shared<Fd>(file::open(path.c_str(), file::kBoth | (made ? 0 : file::kCreate)));
  if (fd->fd < 0) return fileError(errno, "open", path);
  const auto s = file::info(fd->fd);
  if (!resumes || (s.ok && s.size != f.size)) if (!file::size(fd->fd, f.size)) return fileError(errno, "ftruncate");
  f.fd = fd, f.path = path;
  f.rs(rs);
  if (!rs["log"].s().empty()) f.log = std::make_unique<SegLog>(loop_, rs["log"].s());
  return "";
}

// The body of a range (a PUT's or a GET's answer) into the file at its offset.
void Engine::takeRange(const std::string &id, const FilePtr &f, const Range &r, const ExPtr &src, std::function<void()> ok) {
  if (!receiving(id, f)) return src->destroy();
  const auto w = std::make_shared<Writer>();
  w->fd = f->fd, w->pos = r.off, w->left = r.len, w->src = src, w->range = r, w->ok = std::move(ok);
  if (f->resumes) w->segs = std::make_unique<SegHash>(f->size, r.off);
  f->open++;
  const std::weak_ptr<File> weak = f;
  f->reqs.insert(src);
  src->onData = [=](std::string_view b) {
    const FilePtr f = weak.lock();
    if (!f || !receiving(id, f)) return;
    if (int64_t(b.size()) > w->left - int64_t(w->in.size())) return failed(id, false, "more data than offered");
    w->in.append(b);
    f->bytes += int64_t(b.size());
    f->touched = loop_.now();
    count(id, false, int64_t(b.size()));
    if (w->in.size() >= kWrite) write(id, f, w);
  };
  src->onClosed = [=](const std::string &) {
    const FilePtr f = weak.lock();
    if (f && receiving(id, f)) failed(id, false, kStopped, f->bytes == 0);
  };
  src->onEnd = [=] {
    const FilePtr f = weak.lock();
    if (!f || !receiving(id, f)) return;
    w->finishing = true;
    write(id, f, w);
  };
  src->pause(false);
}

void Engine::write(const std::string &id, const FilePtr &f, const std::shared_ptr<Writer> &w) {
  if (w->busy) return;
  if (w->in.empty() || !w->err.empty()) return w->finishing ? written(id, f, w) : void();
  w->busy = true;
  if (const auto s = w->src.lock()) s->pause(true);
  const auto b = std::make_shared<std::string>(std::move(w->in));
  w->in = std::string();
  const int64_t pos = w->pos;
  w->pos += int64_t(b->size()), w->left -= int64_t(b->size());
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), id, w, b, pos, weak = std::weak_ptr<File>(f)]() -> std::function<void()> {
    Segs ended;
    std::string err;
    if (w->segs) w->segs->add(*b, ended);
    else w->sha.add(*b);
    for (size_t at = 0; at < b->size() && err.empty();) {
      const ssize_t n = file::pwrite(w->fd->fd, b->data() + at, b->size() - at, pos + int64_t(at));
      if (n < 0 && errno == EINTR) continue;
      if (n <= 0) err = fileError(n ? errno : EIO, "write");
      else at += size_t(n);
    }
    return [=] {
      const auto a = alive.lock();
      const FilePtr f = weak.lock();
      if (!a) return;
      w->busy = false, w->err = err;
      if (!f || !receiving(id, f)) return;
      if (err.empty()) for (const auto &[i, hex] : ended) gotSeg(*f, i, hex);
      if (const auto s = w->src.lock(); s && err.empty()) s->pause(false);
      if (w->in.size() >= kWrite || w->finishing) write(id, f, w);
    };
  });
}

// Everything of a range is written, or it can't be.
void Engine::written(const std::string &id, const FilePtr &f, const std::shared_ptr<Writer> &w) {
  if (!w->err.empty()) return failed(id, false, w->err);
  if (w->left) return failed(id, false, "size mismatch");
  f->reqs.erase(w->src.lock());
  f->open--;
  if (!f->resumes) f->hashes[size_t(w->range.i)] = w->sha.hex(), f->left--;
  w->fd = nullptr;
  if (w->ok) w->ok();
  f->next();
  whole(id, f);
}

void Engine::received(const std::string &id, const FilePtr &f) {
  if (is(incoming_, id, f)) incoming_.erase(id);
  if (is(pulls_, id, f)) pulls_.erase(id);
  f->log = nullptr;
  const int fd = std::exchange(f->fd->fd, -1); // nothing writes any more
  if (file::close(fd) != 0 && errno != EINTR) return say_.failed(id, false, false, fileError(errno, "close"));
  flushCount(id, false);
  say_.done(id, false, f->hashes);
}

// ---- the client (as the guest) ----

HttpClient::CallPtr Engine::ask(const To &to, const char *method, const std::string &id, const Range &r, int64_t size) {
  std::vector<std::pair<std::string, std::string>> h{{kHeader, to.token}};
  if (!strcmp(method, "PUT")) h.emplace_back("content-type", "application/octet-stream"), h.emplace_back("content-length", std::to_string(r.len));
  const std::string path = kPath + uri::encode(mesh_ ? id.substr(id.find('~') + 1) : id) + "?i=" + std::to_string(r.i) + "&off=" + std::to_string(r.off) + "&len=" + std::to_string(r.len) + "&total=" + std::to_string(size) + (r.seg ? "&seg=" + std::to_string(r.seg) : "");
  const auto call = (to.plain ? clear_ : secure_).request(to.host, to.port, to.fp, method, path, h);
  call->idle(kIdleMs);
  return call;
}

// The ranges to ask for or send.
std::vector<Range> Engine::ranges(int64_t size, const File &f) {
  if (!f.resumes) return plan(size);
  std::set<int64_t> have;
  for (const auto &x : f.have) have.insert(x.first);
  auto l = runs(size, have);
  for (auto &r : l) r.seg = segSize(size);
  return l;
}
// 4 of them at a time: what is left of a file cut off a few times can be more than that.
void Engine::few(const FilePtr &f, std::vector<Range> l, std::function<void(const Range &)> go) {
  f->rest.assign(l.begin(), l.end()), f->go = std::move(go);
  for (int64_t k = 0; k < kRanges; k++) f->next();
}

void Engine::put(const std::string &id, const std::string &path, int64_t size, const To &to, const Json &rs) {
  const auto o = std::make_shared<File>();
  o->path = path, o->size = size;
  o->rs(rs);
  const auto l = ranges(size, *o);
  o->count(o->resumes ? segCount(size) : int64_t(l.size()));
  outgoing_[id] = o;
  if (o->resumes) oldSegs(id, o, true, outgoing_);
  const std::weak_ptr<File> weak = o;
  few(o, l, [=](const Range &r) {
    const FilePtr o = weak.lock();
    if (!o) return;
    const auto call = ask(to, "PUT", id, r, size);
    o->reqs.insert(call);
    o->open++;
    const auto rd = std::make_shared<Reader>();
    rd->path = path, rd->at = r.off, rd->left = r.len;
    if (o->resumes) rd->segs = std::make_unique<SegHash>(size, r.off);
    const auto status = std::make_shared<int>(0);
    HttpClient::Call *const c = call.get(); // its own calls
    call->onReady = call->onDrain = [=] {
      const FilePtr o = weak.lock();
      if (!o || !is(outgoing_, id, o)) return;
      if (!r.len) c->finish();
      else pump(id, o, outgoing_, rd, c->shared_from_this());
    };
    call->onAnswer = [=](int s) { *status = s; };
    call->onEnd = [=] {
      const FilePtr o = weak.lock();
      if (!o || !is(outgoing_, id, o)) return;
      if (*status != 200) return failed(id, true, "HTTP " + std::to_string(*status), true);
      if (r.len && !rd->ended) return failed(id, true, kStopped);
      o->reqs.erase(c->shared_from_this());
      o->open--;
      if (!o->resumes) o->hashes[size_t(r.i)] = rd->sha.hex(), o->left--;
      o->next();
      sent(id, o, outgoing_);
    };
    call->onClosed = [=](const std::string &why) {
      if (const FilePtr o = weak.lock(); o && is(outgoing_, id, o)) failed(id, true, why, !o->bytes || why == kNotPaired);
    };
  });
}

void Engine::pull(const std::string &id, const std::string &path, int64_t size, const To &to, const Json &rs) {
  const auto f = std::make_shared<File>();
  f->size = size;
  pulls_[id] = f;
  const std::string e = openFile(*f, path, rs);
  if (!e.empty()) return failed(id, false, e, true);
  const auto l = ranges(size, *f);
  f->count(f->resumes ? segCount(size) : int64_t(l.size()));
  if (f->resumes) oldSegs(id, f, false, pulls_);
  const std::weak_ptr<File> weak = f;
  few(f, l, [=](const Range &r) {
    const FilePtr f = weak.lock();
    if (!f) return;
    const auto call = ask(to, "GET", id, r, size);
    f->reqs.insert(call);
    HttpClient::Call *const c = call.get();
    call->onReady = [=] { c->finish(); };
    call->onClosed = [=](const std::string &why) {
      if (const FilePtr f = weak.lock(); f && is(pulls_, id, f)) failed(id, false, why, !f->bytes || why == kNotPaired);
    };
    call->onAnswer = [=](int status) {
      const FilePtr f = weak.lock();
      if (!f || !is(pulls_, id, f)) return c->destroy();
      if (status != 200) return failed(id, false, "HTTP " + std::to_string(status), !f->bytes);
      takeRange(id, f, r, c->shared_from_this(), nullptr);
    };
  });
}

// ---- the rest ----

void Engine::count(const std::string &id, bool send, int64_t n) {
  counts_[{id, send}] += n;
  if (countTimer_) return;
  countTimer_ = loop_.after(kBytesMs, [this] { // progress at most this often
    countTimer_ = 0;
    const auto l = std::move(counts_);
    counts_.clear();
    for (const auto &[k, v] : l) say_.bytes(k.first, k.second, v);
  });
}
void Engine::flushCount(const std::string &id, bool send) {
  const auto x = counts_.find({id, send});
  if (x == counts_.end()) return;
  const int64_t n = x->second;
  counts_.erase(x);
  say_.bytes(id, send, n);
}

// A transfer or a served file nothing has moved on for a while is dropped: a peer that goes quiet in the middle of a
// file otherwise leaves it open until reset. Runs only while there's one.
void Engine::arm() {
  if (!reaper_) reaper_ = loop_.after(kReapEveryMs, [this] { reaper_ = 0, reap(); });
}
void Engine::reap() {
  const int64_t now = loop_.now();
  for (const bool send : {false, true}) {
    const Map l = send ? serving_ : incoming_;
    for (const auto &[id, f] : l) if (now - f->touched > kReapMs) failed(id, send, "the transfer stalled", f->bytes == 0);
  }
  if (!incoming_.empty() || !serving_.empty()) arm();
}

// A file failed (once): everything of it stops, and who asked hears why.
void Engine::failed(const std::string &id, bool send, const std::string &why, bool early) {
  if (!stop(id, send, !send)) return;
  counts_.erase({id, send});
  say_.failed(id, send, early, why);
}
bool Engine::stop(const std::string &id, bool send, bool recv) {
  bool had = false;
  const auto drop = [&](Map &m) {
    const auto x = m.find(id);
    if (x == m.end()) return;
    const FilePtr f = x->second;
    m.erase(x);
    const auto l = std::move(f->reqs);
    f->reqs.clear(), f->rest.clear();
    for (const auto &q : l) q->destroy();
    f->log = nullptr;
    f->fd = nullptr; // a write on its way holds it still
    had = true;
  };
  if (send) drop(serving_), drop(outgoing_);
  if (recv) drop(incoming_), drop(pulls_);
  return had;
}
void Engine::cancel(const std::string &id) {
  stop(id, true, true);
  counts_.erase({id, true}), counts_.erase({id, false});
}
void Engine::resetKey(const std::string &key) {
  const std::string pre = key + '~';
  for (Map *m : {&serving_, &outgoing_, &incoming_, &pulls_})
    for (auto x = m->lower_bound(pre); x != m->end() && !x->first.compare(0, pre.size(), pre); x = m->lower_bound(pre)) cancel(std::string(x->first));
}
void Engine::reset() {
  for (Map *m : {&serving_, &outgoing_, &incoming_, &pulls_}) while (!m->empty()) cancel(std::string(m->begin()->first));
  secure_.destroy(), clear_.destroy();
}

} // namespace fx2
} // namespace td
