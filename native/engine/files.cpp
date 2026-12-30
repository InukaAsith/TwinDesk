// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "files.h"
#include "crypto.h"
#include "js.h"
#include <cerrno>
#include <fcntl.h>
#include <openssl/evp.h>
#include <sys/stat.h>
#include <unistd.h>

namespace td {
namespace {

const std::string kPath = "/twindesk/fx/";
const char *const kHeader = "x-twindesk-fx";
constexpr size_t kMost = 16 + 2; // connections to one computer
constexpr size_t kRead = 256 * 1024, kAhead = 512 * 1024; // from disk at a time; waiting to go, at most
constexpr size_t kChunk = 512 * 1024; // bytes handed to the receiver at a time
constexpr int kPullMs = 10000, kIdleMs = 30000, kRetry2Ms = 60000;
constexpr size_t kThreads = 4;
const char *const kStopped = "the transfer stopped", *const kGone = "the other computer disconnected";

std::string encode(const std::string &s) { // encodeURIComponent
  std::string o;
  for (const char c : s) {
    if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c && strchr("-_.!~*'()", c))) o += c;
    else o += '%', o += "0123456789ABCDEF"[uint8_t(c) >> 4], o += "0123456789ABCDEF"[uint8_t(c) & 15];
  }
  return o;
}
std::string decode(const std::string &s) { // decodeURIComponent; "": it can't be
  std::string o;
  for (size_t k = 0; k < s.size(); k++) {
    if (s[k] != '%') {
      o += s[k];
      continue;
    }
    const std::string b = k + 3 <= s.size() ? unhex(s.substr(k + 1, 2)) : "";
    if (b.empty()) return "";
    o += b, k += 2;
  }
  return js::utf8(o) == o ? o : "";
}
bool same(const std::string &a, const std::string &b) { return a.size() == b.size() && CRYPTO_memcmp(a.data(), b.data(), a.size()) == 0; }
bool okPort(const Json &p) { return p.kind() == Json::Number && p.num() > 0 && p.num() < 65536 && p.num() == std::floor(p.num()); }

// An id as a message has it. One that isn't text is none of ours: a zero can't be in ours.
std::string key(const Json &m) { return m["id"].kind() == Json::String ? m["id"].s() : std::string(1, 0); }
std::string text(const Json &m) { return m.has("id") ? js::str(m["id"]) : "undefined"; } // String(m.id)
double number(const Json &m, const char *k) { // Number(m[k])
  const Json &v = m[k];
  if (!m.has(k)) return NAN;
  if (v.kind() == Json::Null) return 0;
  if (v.kind() != Json::String) return v.num(NAN);
  Json n;
  return v.s().empty() ? 0 : Json::parse(v.s(), n) && n.kind() == Json::Number ? n.num() : NAN;
}
std::string sysError(int e, const std::string &path) { // as Node says it
  const char *n = e == ENOENT ? "ENOENT: no such file or directory" : e == EACCES ? "EACCES: permission denied" : e == EISDIR ? "EISDIR: illegal operation on a directory" : e == EIO ? "EIO: i/o error" : nullptr;
  return (n ? std::string(n) : std::string(strerror(e))) + ", '" + path + "'";
}

} // namespace

// ---- the disk ----

Disk::~Disk() {
  {
    std::lock_guard<std::mutex> g(lock_);
    over_ = true;
    jobs_.clear();
  }
  wake_.notify_all();
  for (auto &t : threads_) t.join();
}
void Disk::run(std::function<std::function<void()>()> job) {
  std::lock_guard<std::mutex> g(lock_);
  jobs_.push_back(std::move(job));
  if (jobs_.size() > free_ && threads_.size() < kThreads) threads_.emplace_back([this] { work(); }); // started when there's work
  wake_.notify_one();
}
void Disk::work() {
  std::unique_lock<std::mutex> g(lock_);
  for (;;) {
    free_++;
    wake_.wait(g, [this] { return over_ || !jobs_.empty(); });
    free_--;
    if (over_) return;
    {
      auto job = std::move(jobs_.front());
      jobs_.pop_front();
      g.unlock();
      loop_.post(job());
    }
    g.lock();
  }
}

// ---- what's going on ----

// A file being read, with its hash so far. One read at a time.
struct Files::Source {
  Source(std::string p, int64_t n) : path(std::move(p)), size(n), hash(EVP_MD_CTX_new(), EVP_MD_CTX_free) { EVP_DigestInit_ex(hash.get(), EVP_sha256(), nullptr); }
  ~Source() {
    if (fd >= 0) ::close(fd);
  }
  Source(const Source &) = delete;
  Source &operator=(const Source &) = delete;

  struct Got {
    std::string data, error, sha; // sha: that was the last of it
  };
  Got read() {
    Got g;
    if (fd < 0) {
      fd = ::open(path.c_str(), O_RDONLY | O_CLOEXEC | O_NONBLOCK); // a pipe with nobody at its other end doesn't hold us
      struct stat s;
      if (fd < 0 || fstat(fd, &s) != 0) return g.error = sysError(errno, path), g;
      if (!S_ISREG(s.st_mode)) return g.error = S_ISDIR(s.st_mode) ? sysError(EISDIR, path) : "not a file, '" + path + "'", g;
    }
    g.data.resize(size_t(std::min<int64_t>(size - at, int64_t(kRead)) + 1)); // one more: is there more than was offered?
    size_t have = 0;
    while (have < g.data.size()) {
      const ssize_t n = ::read(fd, g.data.data() + have, g.data.size() - have);
      if (n < 0 && errno == EINTR) continue;
      if (n < 0) return g.error = sysError(errno, path), g.data.clear(), g;
      if (n == 0) break;
      have += size_t(n);
    }
    const bool end = have < g.data.size();
    g.data.resize(have);
    at += int64_t(have);
    if (end ? at != size : at > size) return g.error = "the file changed", g.data.clear(), g;
    EVP_DigestUpdate(hash.get(), g.data.data(), g.data.size());
    if (!end) return g;
    unsigned char h[EVP_MAX_MD_SIZE];
    unsigned n = 0;
    EVP_DigestFinal_ex(hash.get(), h, &n);
    g.sha = toHex({reinterpret_cast<char *>(h), n});
    return g;
  }

  const std::string path;
  const int64_t size;
  int64_t at = 0;
  int fd = -1;
  std::unique_ptr<EVP_MD_CTX, decltype(&EVP_MD_CTX_free)> hash;
};

struct Files::Out { // a file of ours on its way
  bool put = false; // we're the guest
  int64_t sent = 0;
  int status = 0, timer = 0;
  bool reading = false;
  std::string sha;
  Bytes bytes;
  Done done;
  std::shared_ptr<Source> source;
  std::shared_ptr<Exchange> stream;
};
struct Files::In { // … and one of theirs
  int64_t seq = 0;
  std::string data;
  Json held; // its file.end, which overtook the last bytes
  bool paused = false;
  std::shared_ptr<Exchange> stream;
};
struct Files::Out2 {
  int64_t sent = 0;
  int timer = 0;
  Done done;
};
struct Files::In2 {
  std::shared_ptr<FileReceiver> to;
  std::optional<std::vector<std::string>> hashes;
  Json end;
  bool rs = false;
};

Files::Files(Loop &loop, Disk &disk, Hooks hooks, Ranges *ranges) : loop_(loop), disk_(disk), on_(std::move(hooks)), ranges_(ranges), secure_(loop, true, kMost), clear_(loop, false, kMost) {
  if (!ranges_) return;
  ranges_->want = [this](const std::string &id, int64_t size, bool rs, std::function<void(Ranges::Target)> reply) { target(id, size, rs, std::move(reply)); };
  ranges_->doneRecv = [this](const std::string &id, const std::vector<std::string> &hashes) { got2(id, hashes); };
  ranges_->failedRecv = [this](const std::string &id, bool early, const std::string &why) { recvFailed2(id, early, why); };
  ranges_->bytesRecv = [this](const std::string &id, int64_t n) { progress2(id, n); };
}
Files::~Files() {
  alive_.reset();
  if (ranges_) ranges_->want = nullptr, ranges_->doneRecv = nullptr, ranges_->failedRecv = nullptr, ranges_->bytesRecv = nullptr;
  for (const auto &[id, w] : outgoing_) {
    loop_.cancel(w->timer);
    if (w->stream) w->stream->destroy();
  }
  for (const auto &[id, w] : out2_) loop_.cancel(w->timer);
  for (const auto &[id, r] : arriving_) if (r->stream) r->stream->destroy();
}

void Files::later(Done done, FileError e) {
  loop_.post([alive = std::weak_ptr<bool>(alive_), done = std::move(done), e = std::move(e)] { if (alive.lock()) done(&e, ""); });
}

void Files::note(const char *way, const char *dir) { last_ = Json{{"way", way}, {"dir", dir}, {"plain", strcmp(way, "chunk") != 0 && plainNow(on_.session())}, {"at", loop_.now()}}; }
void Files::sentChunk() {
  if (!last_["way"].is("chunk") || !last_["dir"].is("send")) note("chunk", "send");
}
bool Files::plainNow(const std::optional<FilesSession> &s) const { return s && plainOn_ && (s->host ? !s->plainToken.empty() : s->plain.port > 0); }

// What the next file uses and why (shared/engines.js).
Json Files::describe() {
  const auto s = on_.session();
  const auto say = [&](const char *next, const char *why, bool plain) { return Json{{"next", next}, {"why", why}, {"plain", plain}, {"last", last_}}; };
  if (!s || s->token.empty()) return say("chunk", "peer", false);
  if (s->transport == "ble" || s->address.compare(0, 4, "ble:") == 0) return say("chunk", "bluetooth", false);
  if (broken_) return say("chunk", "failed", false);
  const bool plain = plainNow(s);
  if (usable2()) return say("fx2", "", plain);
  Json o = say("fx", !ranges_ ? "off" : broken2() ? "failed" : !s->fx2 ? "peer" : "engine", plain);
  o.set("detail", broken2() ? why2_ : "");
  return o;
}

// The ranges failed before a byte went: one stream for a minute, not for the whole session.
bool Files::broken2() { return loop_.now() < broken2Until_; }

void Files::fellBack(const char *from, const char *to, const std::string &why) {
  fprintf(stderr, "[files] %s -> %s: %s\n", from, to, why.c_str());
  if (on_.fallback) on_.fallback(from, to, js::cut(why, 200));
}
void Files::active() {
  if (on_.awake) on_.awake();
  if (on_.active) on_.active();
}

bool Files::usable() {
  const auto s = on_.session();
  return !broken_ && s && !s->token.empty() && s->transport != "ble" && s->address.compare(0, 4, "ble:") != 0;
}
bool Files::resumable() {
  if (!ranges_ || !usable()) return false;
  const auto s = on_.session();
  return s && s->fx2 && (s->host ? ranges_->ready() : ranges_->client() && s->fx2Port > 0);
}

// ---- unencrypted file transfers ----

void Files::setPlain(bool on) {
  if (on == plainOn_) return;
  plainOn_ = on;
  if (on) {
    if (!plain_) plain_ = std::make_unique<HttpServer>(loop_, 60000, [this](const HttpServer::AskedPtr &a) { return request(a, true); });
    if (!plain_->listen(0)) fprintf(stderr, "[fx] plain server: %s\n", plain_->error().c_str());
  } else {
    plain_->close(); // what it's in the middle of goes on
    clear_.destroy();
  }
  if (ranges_) ranges_->setPlain(on);
  tokens2_.reset();
  syncTokens();
}
Json Files::plainOffer(bool fx, bool wanted, std::string &token) {
  token = fx && wanted && plainOn_ && plainPort() > 0 ? on_.randomHex(16) : "";
  if (token.empty()) return {};
  Json o{{"port", plainPort()}};
  if (ranges_ && ranges_->plainPort() > 0) o.set("fx2Port", ranges_->plainPort());
  o.set("token", token);
  return o;
}
PlainWay Files::parsePlain(const Json &welcome) {
  const Json &p = welcome["fxPlain"];
  if (!okPort(p["port"]) || p["token"].kind() != Json::String || !isHex(p["token"].s(), 32)) return {};
  return {p["port"].i(), okPort(p["fx2Port"]) ? p["fx2Port"].i() : 0, p["token"].s()};
}

// As guest: where our requests go: plain when both agreed (and we still allow it), else the session's port.
Files::Way Files::to(const FilesSession &s) const {
  if (plainOn_ && s.plain.port > 0) return {true, s.plain.port, s.plain.token};
  return {false, s.port, s.token};
}
Ranges::To Files::to2(const FilesSession &s) const {
  if (plainOn_ && s.plain.port > 0 && s.plain.fx2Port > 0) return {s.address, s.plain.fx2Port, "", s.plain.token, true};
  return {s.address, s.fx2Port, s.fp, s.token, false};
}

// The host's ranges take the session's token, and only it.
void Files::syncTokens() {
  if (!ranges_) return;
  const auto s = on_.session();
  const std::string t = s && s->host && s->fx2 ? s->token : "", pt = !t.empty() && plainOn_ ? s->plainToken : "";
  if (tokens2_ && *tokens2_ == t + pt) return;
  tokens2_ = t + pt;
  const auto list = [](const std::string &x) { return x.empty() ? std::vector<std::string>{} : std::vector<std::string>{x}; };
  ranges_->setTokens(list(t), list(pt));
}

void Files::reset() {
  const auto keys = [](const auto &m) {
    std::vector<std::string> l;
    for (const auto &x : m) l.push_back(x.first);
    return l;
  };
  broken_ = false, broken2Until_ = 0, why2_.clear();
  if (ranges_) ranges_->reset();
  for (const auto &id : keys(out2_)) fail2(id, {kGone});
  for (const auto &id : keys(in2_)) {
    const auto x = in2_.find(id);
    if (x == in2_.end()) continue;
    const auto r = x->second;
    in2_.erase(x);
    r->to->fail(id, "disconnected");
  }
  ends_.clear();
  tokens2_.reset();
  syncTokens();
  for (const auto &id : keys(arriving_)) drop(id, true, false);
  for (const auto &id : keys(outgoing_)) fail(id, {kGone});
  secure_.destroy(), clear_.destroy();
}

// ---- sending ----

void Files::send(const std::string &id, const std::string &path, int64_t size, Bytes tell, Done done, const Json &rs) {
  if (outgoing_.count(id) || out2_.count(id)) return later(std::move(done), {"file is already transferring"});
  const auto s = on_.session();
  if (!s || s->token.empty()) return later(std::move(done), {"no fast files", true});
  const bool held = !rs["have"].list().empty();
  if (held && !resumable()) return later(std::move(done), {"the files engine isn’t there"});
  if (held || usable2()) {
    return send2(*s, id, path, size, tell, rs, [=](const FileError *e, const std::string &sha) {
      if (!e) return done(nullptr, sha);
      if (held || !e->early) {
        const FileError x{e->message};
        return done(&x, "");
      }
      broken2Until_ = loop_.now() + kRetry2Ms, why2_ = e->message;
      fellBack("fx2", "fx", e->message);
      send(id, path, size, tell, done);
    });
  }
  // The computer stays awake while the bytes go.
  Bytes bytes = [this, tell = std::move(tell)](int64_t n) { active(), tell(n); };
  if (s->host) offer(id, path, size, std::move(bytes), std::move(done));
  else put(*s, id, path, size, std::move(bytes), std::move(done));
}

void Files::cancel(const std::string &id) {
  fail(id, {"Cancelled"});
  drop(id, true, false);
  fail2(id, {"Cancelled"});
  in2_.erase(id), ends_.erase(id);
  if (ranges_) ranges_->cancel(id);
}

// Reads on while what's read goes out.
void Files::pump(const std::string &id, const OutPtr &w) {
  if (w->reading || !w->sha.empty() || !w->stream || w->stream->gone() || w->stream->waiting() >= kAhead) return;
  w->reading = true;
  disk_.run([this, alive = std::weak_ptr<bool>(alive_), id, src = w->source, weak = std::weak_ptr<Out>(w)]() -> std::function<void()> {
    const auto g = std::make_shared<Source::Got>(src->read());
    return [this, alive, id, weak, g] {
      const OutPtr w = weak.lock();
      if (!alive.lock() || !w) return;
      const auto ours = [&] {
        const auto x = outgoing_.find(id);
        return x != outgoing_.end() && x->second == w;
      };
      w->reading = false;
      if (!ours()) return;
      if (!g->error.empty()) return fail(id, {g->error});
      if (!g->data.empty()) {
        w->sent += int64_t(g->data.size());
        w->bytes(int64_t(g->data.size()));
        if (!ours()) return;
        w->stream->write(std::move(g->data));
      }
      w->sha = g->sha;
      if (w->sha.empty()) pump(id, w);
      else w->stream->finish();
    };
  });
}

void Files::finish(const std::string &id, const OutPtr &w, const FileError *e) {
  const auto x = outgoing_.find(id);
  if (x == outgoing_.end() || x->second != w) return;
  outgoing_.erase(x);
  loop_.cancel(w->timer);
  if (!e) note("fx", "send");
  else if (e->early) {
    if (!broken_) fellBack("fx", "file.chunk", e->message);
    broken_ = true;
  }
  loop_.post([alive = std::weak_ptr<bool>(alive_), done = std::move(w->done), sha = w->sha, bad = e != nullptr, e = e ? *e : FileError()] {
    if (alive.lock()) done(bad ? &e : nullptr, bad ? "" : sha);
  });
}
void Files::fail(const std::string &id, FileError e) {
  const auto x = outgoing_.find(id);
  if (x == outgoing_.end()) return;
  const OutPtr w = x->second;
  if (w->stream) w->stream->destroy();
  if (!w->put && w->sent) e.early = false;
  finish(id, w, &e);
}

// As guest: PUT it to the host.
void Files::put(const FilesSession &s, const std::string &id, const std::string &path, int64_t size, Bytes bytes, Done done) {
  const Way way = to(s);
  const auto w = std::make_shared<Out>();
  const auto call = (way.plain ? clear_ : secure_).request(s.address, way.port, s.fp, "PUT", kPath + encode(id),
                                                          {{kHeader, way.token}, {"content-type", "application/octet-stream"}, {"content-length", std::to_string(size)}});
  w->put = true, w->bytes = std::move(bytes), w->done = std::move(done), w->stream = call, w->source = std::make_shared<Source>(path, size);
  outgoing_[id] = w;
  const std::weak_ptr<Out> weak = w;
  call->idle(kIdleMs);
  call->onReady = call->onDrain = [this, id, weak] { if (const auto w = weak.lock()) pump(id, w); };
  call->onAnswer = [weak](int status) { if (const auto w = weak.lock()) w->status = status; };
  call->onEnd = [this, id, weak] {
    const auto w = weak.lock();
    if (!w) return;
    const FileError refused{"HTTP " + std::to_string(w->status), true}, stopped{kStopped}; // refused: before it took any of it
    finish(id, w, w->status != 200 ? &refused : w->sha.empty() ? &stopped : nullptr);
  };
  call->onClosed = [this, id, weak](const std::string &why) {
    const auto w = weak.lock();
    if (!w) return;
    const FileError e{w->status ? kStopped : why, !w->status && !w->sent};
    finish(id, w, &e);
  };
}

// As host: say file.pull, and serve the guest's GET.
void Files::offer(const std::string &id, const std::string &path, int64_t size, Bytes bytes, Done done) {
  const auto w = std::make_shared<Out>();
  w->bytes = std::move(bytes), w->done = std::move(done), w->source = std::make_shared<Source>(path, size);
  w->timer = loop_.after(kPullMs, [this, id] { fail(id, {"no pull", true}); });
  outgoing_[id] = w;
  if (!on_.send(Json{{"t", "file.pull"}, {"id", id}})) fail(id, {"control connection unavailable", true});
}
void Files::serve(const std::string &id, const HttpServer::AskedPtr &a) {
  const auto x = outgoing_.find(id);
  if (x == outgoing_.end() || x->second->put || x->second->stream) return a->answer(404);
  const OutPtr w = x->second;
  loop_.cancel(w->timer);
  w->timer = 0, w->stream = a;
  const std::weak_ptr<Out> weak = w;
  a->idle(kIdleMs);
  a->head(200, uint64_t(w->source->size));
  a->onDrain = [this, id, weak] { if (const auto w = weak.lock()) pump(id, w); };
  a->onSent = [this, id, weak] { if (const auto w = weak.lock()) finish(id, w, nullptr); };
  a->onClosed = [this, id, weak](const std::string &) {
    const FileError e{kStopped};
    if (const auto w = weak.lock()) finish(id, w, &e);
  };
  pump(id, w);
}

// ---- receiving ----

bool Files::incoming(const Json &m) {
  const Json &t = m["t"];
  if (t.is("file.chunk")) {
    if (on_.awake) on_.awake();
    if (!last_["way"].is("chunk") || !last_["dir"].is("recv")) note("chunk", "recv");
    return false;
  }
  if (t.is("file.end")) {
    if (const auto x = in2_.find(key(m)); x != in2_.end()) {
      const auto r = x->second;
      r->end = m;
      return settle2(key(m), r), true;
    }
    const auto x = arriving_.find(key(m));
    if (x == arriving_.end()) return false;
    x->second->held = m; // overtook the last bytes: delivered when they're in
    return true;
  }
  if (t.is("file.pull")) {
    const bool failed = js::truthy(m["failed"]);
    const FileError couldnt{"the other computer couldn’t fetch it", true};
    if (js::truthy(m["fx2"])) failed ? fail2(key(m), couldnt) : pull2(text(m), number(m, "size"), js::truthy(m["rs"]));
    else failed ? fail(key(m), couldnt) : pull(text(m));
    return true;
  }
  if (t.is("file.cancel")) cancel(key(m));
  return false;
}

bool Files::request(const HttpServer::AskedPtr &a, bool plain) {
  const Request &q = a->request;
  if (q.path.compare(0, kPath.size(), kPath) != 0) return false;
  const auto s = on_.session();
  const std::string token = !s || !s->host ? "" : !plain ? s->token : plainOn_ ? s->plainToken : "";
  const std::string *theirs = q.header(kHeader);
  if (token.empty() || !theirs || !same(*theirs, token)) return a->answer(403), true;
  const std::string id = decode(q.path.substr(kPath.size()));
  if (id.empty() || js::cut(id, 100) != id) a->answer(400);
  else if (q.method == "GET") serve(id, a);
  else if (q.method == "PUT") {
    a->idle(kIdleMs);
    receive(id, track(id, a), [a = std::weak_ptr<HttpServer::Asked>(a)] { if (const auto x = a.lock()) x->answer(200); });
  } else a->answer(405);
  return true;
}

// As guest: GET what the host offered.
void Files::pull(const std::string &id) {
  const auto s = on_.session();
  const auto failed = [this, id] { on_.send(Json{{"t", "file.pull"}, {"id", id}, {"failed", true}}); };
  if (!s || s->host || s->token.empty()) return failed();
  const InPtr r = track(id, nullptr);
  const Way way = to(*s);
  const auto call = (way.plain ? clear_ : secure_).request(s->address, way.port, s->fp, "GET", kPath + encode(id), {{kHeader, way.token}});
  r->stream = call;
  const std::weak_ptr<In> weak = r;
  const auto ours = [this, id, weak] {
    const auto x = arriving_.find(id);
    return x != arriving_.end() && x->second == weak.lock();
  };
  const auto lost = [=] { // nothing arrived: the host sends it the old way
    if (!ours()) return;
    drop(id, true, false);
    failed();
  };
  HttpClient::Call *const c = call.get(); // its own calls
  call->idle(kIdleMs);
  call->onReady = [c] { c->finish(); };
  call->onClosed = [lost](const std::string &) { lost(); };
  call->onAnswer = [=](int status) {
    if (status != 200) return lost();
    if (const InPtr r = weak.lock(); r && ours()) receive(id, r, nullptr);
  };
}

Files::InPtr Files::track(const std::string &id, std::shared_ptr<Exchange> stream) {
  drop(id, true, false);
  const auto r = std::make_shared<In>();
  r->stream = std::move(stream);
  return arriving_[id] = r;
}

// The other end's body, as chunks.
void Files::receive(const std::string &id, const InPtr &in, std::function<void()> ok) {
  const std::weak_ptr<In> weak = in;
  const auto ours = [this, id, weak]() -> InPtr {
    const auto x = arriving_.find(id);
    return x != arriving_.end() && x->second == weak.lock() ? x->second : nullptr;
  };
  in->stream->onData = [=](std::string_view b) {
    const InPtr r = ours();
    if (!r) return;
    active();
    if (r->data.empty()) r->data.reserve(kChunk + 16384);
    r->data.append(b);
    if (r->data.size() >= kChunk) flush(id, r);
  };
  in->stream->onEnd = [=] {
    if (const InPtr r = ours()) flush(id, r);
    if (!ours()) return;
    note("fx", "recv");
    if (ok) ok();
    if (ours()) drop(id, false);
  };
  // The receiver gets a file.end that waited all the same: it checks what it has.
  // (Not onClosed of a call that's running: this one replaces it from inside onAnswer.)
  in->stream->onClosed = [=](const std::string &) { if (ours()) drop(id, false); };
}

void Files::flush(const std::string &id, const InPtr &r) {
  if (r->data.empty()) return;
  std::string data = std::move(r->data);
  r->data = std::string();
  on_.chunk(id, r->seq++, std::move(data));
  if (r->paused || !r->stream) return;
  for (const auto &fn : pressures_) {
    const auto go = [this, alive = std::weak_ptr<bool>(alive_), id, weak = std::weak_ptr<In>(r)] {
      const auto a = alive.lock();
      if (!a) return;
      loop_.post([this, alive, id, weak] { // never inside the receiver's call
        const InPtr r = weak.lock();
        if (!alive.lock() || !r) return;
        r->paused = false;
        const auto x = arriving_.find(id);
        if (x != arriving_.end() && x->second == r) r->stream->pause(false);
      });
    };
    if (!fn(id, go)) continue;
    r->paused = true;
    r->stream->pause(true);
    return;
  }
}

// Done with an incoming file: a waiting file.end goes on (complete or not: the receiver checks).
void Files::drop(const std::string &id, bool destroy, bool end) {
  const auto x = arriving_.find(id);
  if (x == arriving_.end()) return;
  const InPtr r = x->second;
  arriving_.erase(x);
  if (destroy && r->stream) r->stream->destroy();
  if (end && r->held.kind() != Json::Null) on_.deliver(r->held);
}

// ---- in ranges: sending ----

Json Files::endFields(const std::string &id) {
  const auto x = ends_.find(id);
  Json::List l;
  if (x == ends_.end()) return Json(std::initializer_list<std::pair<std::string, Json>>{});
  for (const auto &h : x->second) l.push_back(h);
  ends_.erase(x);
  return Json{{"fx2", l}};
}

void Files::send2(const FilesSession &s, const std::string &id, const std::string &path, int64_t size, Bytes tell, const Json &rs, Done done) {
  const auto through = [this, id, done](const std::vector<std::string> &hashes) { // the sha256 of file.end: over the ranges' hashes
    std::string all;
    for (const auto &h : hashes) all += (all.empty() ? "" : ",") + h;
    ends_[id] = hashes;
    note("fx2", "send");
    done(nullptr, sha256Hex(all));
  };
  Bytes bytes = [this, tell = std::move(tell)](int64_t n) { active(), tell(n); };
  const std::weak_ptr<bool> alive = alive_;
  if (!s.host) {
    return ranges_->put(id, path, size, to2(s), std::move(bytes), rs, [=](const FileError *e, std::vector<std::string> hashes) {
      if (alive.lock()) e ? done(e, "") : through(hashes);
    });
  }
  syncTokens();
  const auto w = std::make_shared<Out2>();
  w->done = done;
  w->timer = loop_.after(kPullMs, [this, id] { fail2(id, {"no pull", true}); });
  out2_[id] = w;
  const auto ours = [this, id, w] {
    const auto x = out2_.find(id);
    return x != out2_.end() && x->second == w;
  };
  ranges_->serve(id, path, size, [=](int64_t n) {
    if (!alive.lock()) return;
    loop_.cancel(w->timer);
    w->timer = 0, w->sent += n;
    bytes(n);
  }, rs, [=](const FileError *e, std::vector<std::string> hashes) {
    if (!alive.lock() || !ours()) return;
    if (e) return e->early && !w->sent ? void() : fail2(id, *e); // early: the guest's file.pull {failed} (or the timer) says it
    out2_.erase(id);
    loop_.cancel(w->timer);
    through(hashes);
  });
  Json m{{"t", "file.pull"}, {"id", id}, {"fx2", 1}, {"size", size}};
  if (rs.kind() != Json::Null) m.set("rs", 1);
  if (!on_.send(m)) fail2(id, {"control connection unavailable", true});
}
void Files::fail2(const std::string &id, FileError e) {
  const auto x = out2_.find(id);
  if (x == out2_.end()) return;
  const auto w = x->second;
  out2_.erase(x);
  loop_.cancel(w->timer);
  ranges_->cancel(id);
  e.early = e.early && !w->sent;
  later([done = w->done](const FileError *e, const std::string &) { done(e, ""); }, e);
}

// ---- in ranges: receiving ----

// Where an incoming file goes: the first receiver whose it is. It's followed until its file.end then.
void Files::target(const std::string &id, int64_t size, bool rs, std::function<void(Ranges::Target)> reply, size_t from) {
  if (from >= receivers_.size()) return reply({});
  const auto to = receivers_[from];
  to->target(id, size, rs, [=, alive = std::weak_ptr<bool>(alive_)](Ranges::Target t) {
    if (!alive.lock()) return;
    if (t.path.empty()) return target(id, size, rs, reply, from + 1);
    const auto r = std::make_shared<In2>();
    r->to = to, r->rs = rs;
    in2_[id] = r;
    reply(std::move(t));
  });
}

// As guest: the host said file.pull {fx2}.
void Files::pull2(const std::string &id, double size, bool rs) {
  const auto s = on_.session();
  const auto failed = [this, id] { on_.send(Json{{"t", "file.pull"}, {"id", id}, {"failed", true}, {"fx2", 1}}); };
  if (!s || s->host || s->token.empty() || !ranges_ || !ranges_->client() || s->fx2Port <= 0) return failed();
  if (arriving_.count(id) || !(size >= 0 && size <= 9007199254740991.0 && size == std::floor(size))) return failed();
  target(id, int64_t(size), rs, [=, s = *s](Ranges::Target t) {
    if (t.path.empty()) return failed();
    const std::weak_ptr<bool> alive = alive_;
    ranges_->pull(id, t.path, int64_t(size), to2(s), [=](int64_t n) { if (alive.lock()) progress2(id, n); }, rs ? t.rs : Json(), [=](const FileError *e, std::vector<std::string> hashes) {
      if (alive.lock()) e ? recvFailed2(id, e->early, e->message) : got2(id, hashes);
    });
  });
}

void Files::progress2(const std::string &id, int64_t n) {
  active();
  if (const auto x = in2_.find(id); x != in2_.end()) {
    const auto r = x->second;
    if (r->to->progress) r->to->progress(id, n);
  }
}
void Files::got2(const std::string &id, const std::vector<std::string> &hashes) {
  const auto x = in2_.find(id);
  if (x == in2_.end()) return;
  const auto r = x->second;
  r->hashes = hashes;
  note("fx2", "recv");
  settle2(id, r);
}
void Files::recvFailed2(const std::string &id, bool early, const std::string &why) {
  const auto x = in2_.find(id);
  if (x == in2_.end()) return;
  const auto r = x->second;
  in2_.erase(x);
  if (!early) return r->to->fail(id, why.empty() ? kStopped : why);
  if (r->to->untarget) r->to->untarget(id);
  const auto s = on_.session();
  if (s && !s->host) on_.send(Json{{"t", "file.pull"}, {"id", id}, {"failed", true}, {"fx2", 1}}); // the host sends it as one stream
}

// Both the bytes and file.end are in: the hashes match, or the file failed.
void Files::settle2(const std::string &id, const std::shared_ptr<In2> &r) {
  if (!r->hashes || r->end.kind() == Json::Null) return;
  in2_.erase(id);
  const Json &theirs = r->end["fx2"];
  std::vector<int> wrong;
  for (size_t k = 0; k < r->hashes->size(); k++) {
    std::string h = theirs.kind() == Json::Array ? theirs.at(k).s() : "";
    for (char &c : h) if (c >= 'A' && c <= 'Z') c = char(c + 32);
    if (h != (*r->hashes)[k] || h.empty()) wrong.push_back(int(k));
  }
  const bool ok = theirs.kind() == Json::Array && theirs.list().size() == r->hashes->size() && wrong.empty();
  if (!ok && r->rs && r->to->bad) r->to->bad(id, wrong); // only the segments that don't match are thrown away
  if (ok) r->to->adopt(id);
  else r->to->fail(id, "checksum mismatch");
}

} // namespace td
