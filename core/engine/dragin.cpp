// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "dragin.h"
#include "crypto.h"
#include "js.h"
#include "places.h"
#include "posix.h"
#include <cstring>
#include <algorithm>
#include <filesystem>
#include <openssl/evp.h>
#ifdef _WIN32
#include "windows/text.h"
#endif

namespace td {
namespace {

constexpr size_t kMostFiles = 10000, kMostDepth = 32;
constexpr double kMaxBytes = 17592186044416; // P.FILE_MAX_BYTES
constexpr int64_t kHighWater = 8 << 20;

std::string joined(const std::vector<std::string> &l, size_t n = SIZE_MAX) {
  std::string o;
  for (size_t k = 0; k < std::min(n, l.size()); k++) o += (k ? "/" : "") + l[k];
  return o;
}
std::vector<std::string> split(const std::string &s) {
  std::vector<std::string> o;
  for (size_t at = 0; at <= s.size();) {
    const size_t e = std::min(s.find('/', at), s.size());
    o.push_back(s.substr(at, e - at)), at = e + 1;
  }
  return o;
}
size_t depth(const std::string &s) { return size_t(std::count(s.begin(), s.end(), '/')); }
bool reserved(const std::string &s) { // con, prn, aux, nul, com1, lpt1, …, with any ending
  const std::string n = places::lower(s.substr(0, s.find('.')));
  return n == "con" || n == "prn" || n == "aux" || n == "nul" || (n.size() == 4 && (!n.compare(0, 3, "com") || !n.compare(0, 3, "lpt")) && n[3] >= '0' && n[3] <= '9');
}
void removeAll(const std::string &p) {
  std::error_code e;
#ifdef _WIN32
  std::filesystem::remove_all(wide(p), e);
#else
  std::filesystem::remove_all(p, e);
#endif
}

} // namespace

enum class State { Waiting, Arriving, Closing, Ok, Failed, Placed };

struct DragIn::Out { // only a Disk thread touches it, one job at a time
  ~Out() { close(); }
  void close() {
    if (fd >= 0) file::close(fd);
    fd = -1;
  }
  void put(const std::string &path, const std::string &b) {
    EVP_DigestUpdate(hash.get(), b.data(), b.size());
    if (error.empty() && fd < 0 && (fd = file::open(path.c_str(), file::kBoth | file::kCreate)) < 0) error = fileError(errno, "open", path);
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
  const std::unique_ptr<EVP_MD_CTX, void (*)(EVP_MD_CTX *)> hash{[] {
    EVP_MD_CTX *c = EVP_MD_CTX_new();
    EVP_DigestInit_ex(c, EVP_sha256(), nullptr);
    return c;
  }(), EVP_MD_CTX_free};
  int fd = -1;
  std::string error;
};

struct DragIn::File {
  std::string rel, tmp, id, sha, error;
  int64_t size = 0, got = 0, seq = 0, pending = 0;
  int index = 0;
  State state = State::Waiting;
  bool fx2 = false, verified = false, acked = false, writing = false;
  std::vector<std::string> queue;
  std::vector<std::function<void()>> waiting, idle; // for room; for all of it written
  std::shared_ptr<Out> out;
};

// Where things go in the chosen folder. Only one Disk job of a drag at a time, and nobody else, touches it.
struct DragIn::Placer {
  std::string dest;
  std::map<std::string, std::string> tops; // what it's called there -> here
  std::vector<std::string> placed;
  places::Paths seen;
  std::string final(const std::string &rel) {
    std::vector<std::string> l = split(rel);
    auto x = tops.find(l[0]);
    if (x == tops.end()) { // its top gets a free name, once
      const std::string top = places::unique(dest, l[0]);
      x = tops.emplace(l[0], places::base(top)).first;
      placed.push_back(top);
    }
    const std::string top = places::join(dest, x->second);
    l.erase(l.begin());
    return l.empty() ? top : places::inBatch(top, l, seen);
  }
  std::string take(const std::string &tmp, const std::string &rel, std::string &at) { // "" or why not
    std::string why;
    for (int k = 0; k < 20; k++) {
      at = final(rel);
      if (!(why = places::folder(places::dir(at))).empty()) return why;
      why = places::place(tmp, at);
      if (why.compare(0, strlen(places::kTaken), places::kTaken)) return why;
      if (rel.find('/') == std::string::npos) tops.erase(rel), placed.pop_back(); // somebody took the name this moment
    }
    return why;
  }
};

struct DragIn::Drag {
  std::string drag, batch, dir, name, where;
  std::vector<FilePtr> files;
  std::map<std::string, FilePtr> byRel, byId;
  std::vector<std::string> dirs; // those above first
  std::vector<std::string> names; // for the picture under the pointer
  int count = 0, writing = 0;
  enum { Dragging, Dropping, Copying, Pasting, Placing } state = Dragging;
  bool over = false;
  // Windows
  bool ready = false; // the helper has it
  std::vector<std::pair<const char *, Json>> later;
  // Linux
  bool shown = false, desktop = false, chosen = false, busy = false;
  std::shared_ptr<Placer> placer = std::make_shared<Placer>();
  std::vector<std::function<std::function<void()>()>> jobs;
  std::string result; // it ends so once nothing is on its way to its place
};

DragIn::~DragIn() {
  if (cur_) for (const auto &f : cur_->files) f->waiting.clear(), f->idle.clear();
}
void DragIn::clean(Disk &disk, const std::string &root) {
  for (const auto &n : places::names(root)) disk.run([p = places::join(root, n)]() -> std::function<void()> { return removeAll(p), [] {}; });
}

// "Photos/2024/a.jpg" in names this system takes; none: refused (.., empty, too deep).
std::vector<std::string> DragIn::rel(const Json &j) const {
  const std::string &s = j.s();
  if (j.kind() != Json::String || s.empty() || js::length(s) > 4000) return {};
  std::vector<std::string> l = split(s);
  if (l.size() > kMostDepth) return {};
  for (auto &x : l) {
    if (x.empty() || x == "." || x == "..") return {};
    for (char &c : x) if (uint8_t(c) < 0x20 || (os_ == Os::Windows && strchr("<>:\"\\|?*", c))) c = '_';
    if (os_ == Os::Windows) {
      x.erase(x.find_last_not_of(". ") + 1);
      if (x.empty()) return {};
      if (reserved(x)) x = "_" + x;
    }
    x = js::cut(x, 200);
    if (os_ == Os::Linux && x.size() > 255) x = places::capName(x); // a disk counts bytes
  }
  return l;
}

DragIn::FilePtr DragIn::find(const std::string &id) const {
  if (!cur_) return nullptr;
  const auto x = cur_->byId.find(id);
  return x == cur_->byId.end() ? nullptr : x->second;
}
bool DragIn::has(const std::string &id) const { return bool(find(id)); }
std::string DragIn::held() const { return cur_->drag; }
bool DragIn::dragging() const { return cur_ && cur_->state == Drag::Dragging; }

// ---- a drag begins ----

DragIn::DragPtr DragIn::build(const Json &list, const Json &dirs, const Json &items) {
  const bool win = os_ == Os::Windows;
  if ((list.list().empty() && dirs.list().empty()) || list.list().size() > kMostFiles || dirs.list().size() > kMostFiles) return nullptr;
  const auto d = std::make_shared<Drag>();
  d->dir = places::join(root_, randomHex(6));
  std::set<std::string> folders, used;
  const auto folder = [&](std::string x) { if (folders.insert(x).second) d->dirs.push_back(std::move(x)); };
  const auto above = [&](const std::vector<std::string> &l) { for (size_t k = 1; k < l.size(); k++) folder(joined(l, k)); };
  for (const Json &x : dirs.list()) {
    const auto l = rel(x);
    if (l.empty()) return nullptr;
    folder(joined(l));
    if (win) above(l);
  }
  std::vector<std::string> tops;
  for (const Json &x : list.list()) {
    const auto l = rel(x["rel"]);
    const double size = x["size"].kind() == Json::Number ? x["size"].num() : -1;
    if (l.empty() || !(size >= 0) || size > kMaxBytes || size != std::floor(size)) return nullptr;
    const auto f = std::make_shared<File>();
    f->rel = joined(l), f->size = int64_t(size), f->tmp = places::join(d->dir, std::to_string(d->files.size()) + ".part"), f->out = std::make_shared<Out>();
    if (!used.insert(places::key(f->rel, win)).second) return nullptr;
    if (win) above(l);
    if (std::find(tops.begin(), tops.end(), l[0]) == tops.end()) tops.push_back(l[0]);
    d->files.push_back(f), d->byRel[f->rel] = f;
  }
  std::stable_sort(d->dirs.begin(), d->dirs.end(), [win](const auto &a, const auto &b) { return depth(a) != depth(b) ? depth(a) < depth(b) : win && js::compare(a, b) < 0; });
  if (win) {
    if (d->dirs.size() + d->files.size() > kMostFiles) return nullptr;
    std::set<std::string> keys;
    for (const auto &x : d->dirs) if (const std::string k = places::key(x, true); used.count(k) || !keys.insert(k).second) return nullptr;
    const auto named = [&](const std::string &name, bool dir) { if (d->names.size() < 50) d->names.push_back(name + (dir ? "/" : "")); };
    d->count = int(items.list().empty() ? tops.size() : items.list().size());
    if (items.list().empty()) for (const auto &t : tops) named(t, folders.count(t) > 0);
    for (const Json &x : items.list()) {
      const auto l = rel(x["name"] ? x["name"] : Json("item"));
      named(l.empty() ? "item" : l.back(), bool(x["dir"]));
    }
    d->name = d->names.empty() ? "" : d->names[0];
    if (!d->name.empty() && d->name.back() == '/') d->name.pop_back();
  } else {
    for (const auto &x : d->dirs) if (const std::string t = x.substr(0, x.find('/')); std::find(tops.begin(), tops.end(), t) == tops.end()) tops.push_back(t);
    d->count = int(tops.size());
    d->name = tops.size() > 1 ? std::to_string(tops.size()) + " items" : tops[0];
  }
  return places::folder(d->dir).empty() ? d : nullptr;
}

void DragIn::start(const Json &m) {
  if (m["drag"].kind() != Json::String || m["drag"].s().empty()) return;
  const auto no = [&](const char *result, const char *why = "") {
    on_.log(std::string("[drag] in, ") + result + (*why ? ": " : "") + why);
    on_.send(Json{{"t", "drag.end"}, {"drag", m["drag"]}, {"result", result}});
  };
  stop("cancelled");
  const bool home = loop_.now() < homeUntil_;
  homeUntil_ = 0;
  if (!on_.edge()) return no("cancelled", "Drag across the edge is off here");
  if (!on_.accepts()) return no("cancelled", "Receive files is off here");
  if (!on_.driven() && !home) return no("cancelled", "the pointer isn’t here");
  const DragPtr d = build(m["list"], m["dirs"], m["items"]);
  if (!d) return no("failed");
  d->drag = m["drag"].s();
  cur_ = d;
  if (os_ == Os::Windows) begin(d, Json{{"home", home}});
  else if (on_.popup) on_.popup(d->name);
  on_.changed();
}

bool DragIn::startPaste(const std::string &batch, const Json &offer, const std::string &dir) {
  const Json &l = offer["list"];
  if (os_ != Os::Windows || l.kind() != Json::Array || l.list().size() > kMostFiles || (l.list().empty() && offer["dirs"].list().empty())) return false;
  stop("cancelled");
  const DragPtr d = build(l, offer["dirs"], offer["items"]);
  if (!d) return false;
  d->drag = "paste-" + batch, d->batch = batch, d->where = dir, d->state = Drag::Pasting;
  cur_ = d;
  begin(d, Json{{"into", dir}});
  on_.changed();
  return true;
}

// The helper hears of it once the temp files are there: it reads them as soon as somebody asks.
void DragIn::begin(const DragPtr &d, const Json &start) {
  Json::List entries, names;
  std::vector<std::string> l;
  for (const auto &x : d->dirs) entries.push_back(Json{{"rel", x}, {"dir", true}, {"size", 0}});
  for (const auto &f : d->files) {
    f->index = int(entries.size()), l.push_back(f->tmp);
    entries.push_back(Json{{"rel", f->rel}, {"size", double(f->size)}, {"temp", f->tmp}});
  }
  for (const auto &n : d->names) names.push_back(n);
  Json m{{"drag", d->drag}, {"entries", std::move(entries)}, {"names", std::move(names)}};
  for (const auto &[k, v] : start.map()) m.set(k, v);
  disk_.run([this, there = std::weak_ptr<bool>(alive_), d, m, l]() -> std::function<void()> {
    std::string why;
    for (const auto &p : l) {
      why = places::create(p, "");
      if (!why.compare(0, 6, "EEXIST")) why.clear(); // its first bytes were sooner
      if (!why.empty()) break;
    }
    return [=] {
      if (there.expired() || d->over) return;
      if (!why.empty()) return on_.log("[drag] in: " + why), finish(d, "failed");
      d->ready = true;
      on_.helper("dragStart", m);
      for (const auto &[cmd, x] : std::exchange(d->later, {})) on_.helper(cmd, x);
    };
  });
}
void DragIn::tell(const DragPtr &d, const char *cmd, Json m) {
  if (d->ready) on_.helper(cmd, m);
  else d->later.emplace_back(cmd, std::move(m));
}

// ---- its files ----

bool DragIn::mine(const Json &m) const { return m["drop"].is("drag") || (m["drop"].is("paste") && cur_ && !cur_->batch.empty() && m["batch"].is(cur_->batch.c_str())); }

void DragIn::offer(const Json &m) {
  const Json &id = m["id"];
  if (id.kind() != Json::String || id.s().empty() || js::length(id.s()) > 256) return;
  const auto refuse = [&] { on_.send(Json{{"t", "file.refuse"}, {"id", id}, {"why", "not_allowed"}}); };
  const DragPtr d = cur_;
  if (!d || !(d->batch.empty() ? m["drag"].is(d->drag.c_str()) : m["batch"].is(d->batch.c_str()))) return refuse();
  const auto x = d->byRel.find(joined(rel(m["rel"])));
  if (x == d->byRel.end() || !x->second->id.empty() || d->byId.count(id.s()) || m["size"].kind() != Json::Number || m["size"].num() != double(x->second->size)) return refuse();
  const FilePtr f = x->second;
  f->id = id.s(), f->state = State::Arriving;
  d->byId[f->id] = f;
  put(f, ""); // makes it
  on_.send(Json{{"t", "file.accept"}, {"id", f->id}});
}

void DragIn::chunk(const Json &m) {
  if (m["seq"].kind() == Json::Number && m["data"].kind() == Json::String && m["seq"].num() == std::floor(m["seq"].num()) && std::fabs(m["seq"].num()) < 1e15) chunk(m["id"].s(), int64_t(m["seq"].num()), js::unbase64(m["data"].s()));
}
void DragIn::chunk(const std::string &id, int64_t seq, std::string &&b) {
  const FilePtr f = find(id);
  if (!f || f->state != State::Arriving || seq != f->seq) return;
  if (int64_t(b.size()) > f->size - f->got) return fail(cur_, f, "size mismatch"); // more than it offered: it could fill the disk
  f->seq++, f->got += int64_t(b.size());
  put(f, std::move(b));
}
bool DragIn::pressure(const std::string &id, std::function<void()> go) {
  const FilePtr f = find(id);
  if (!f || f->pending <= kHighWater) return false;
  f->waiting.push_back(std::move(go));
  return true;
}

void DragIn::put(const FilePtr &f, std::string b) {
  f->pending += int64_t(b.size());
  f->queue.push_back(std::move(b));
  pump(cur_, f);
}
void DragIn::pump(const DragPtr &d, const FilePtr &f) {
  if (f->writing) return;
  const bool closing = f->state == State::Closing, swap = closing && f->fx2 && os_ == Os::Windows;
  if (f->queue.empty() && !closing) {
    for (const auto &go : std::exchange(f->idle, {})) go();
    return;
  }
  f->writing = true, d->writing++;
  disk_.run([this, there = std::weak_ptr<bool>(alive_), d, f, out = f->out, tmp = f->tmp, l = std::exchange(f->queue, {}), closing, swap]() -> std::function<void()> {
    int64_t n = 0;
    for (const auto &b : l) out->put(tmp, b), n += int64_t(b.size());
    const std::string digest = closing ? out->digest() : "";
    std::string error = out->error;
    if (swap && error.empty()) error = places::over(tmp + ".fx", tmp); // see receiver()
    return [=] {
      if (there.expired()) return;
      f->writing = false, d->writing--;
      f->pending -= n, f->error = error;
      if (f->pending <= kHighWater) for (const auto &go : std::exchange(f->waiting, {})) go();
      if (d->over) {
        f->out.reset();
        return d->writing ? void() : remove(d);
      }
      if (f->state != State::Arriving && f->state != State::Closing) return;
      if (!error.empty()) return fail(d, f, !error.compare(0, 6, "ENOSPC") ? "Not enough space here" : error);
      if (closing) return done(d, f, f->got == f->size && (f->verified || digest == f->sha));
      pump(d, f);
    };
  });
}

void DragIn::end(const Json &m) {
  const FilePtr f = find(m["id"].s());
  if (!f || f->state != State::Arriving) return;
  f->state = State::Closing, f->sha = m["sha256"].s();
  pump(cur_, f);
}
void DragIn::cancel(const Json &m) {
  if (const FilePtr f = find(m["id"].s()); f && f->state != State::Placed) fail(cur_, f, "");
}

void DragIn::done(const DragPtr &d, const FilePtr &f, bool ok) {
  if (os_ == Os::Linux) {
    if (!ok) return fail(d, f, "checksum mismatch");
    f->state = State::Ok;
    if (d->chosen) place(d, f);
    return;
  }
  f->state = ok ? State::Ok : State::Failed;
  tell(d, "dragFile", Json{{"drag", d->drag}, {"index", f->index}, {"state", ok ? "ok" : "failed"}});
  if (d->batch.empty()) return;
  // Its sender waits for this before the next file, and Windows for the next file's bytes: said as soon as it's here.
  f->acked = true;
  on_.send(ok ? Json{{"t", "file.done"}, {"id", f->id}, {"ok", true}} : Json{{"t", "file.done"}, {"id", f->id}, {"ok", false}, {"error", "checksum mismatch"}});
}

void DragIn::fail(const DragPtr &d, const FilePtr &f, const std::string &why) {
  if (f->state == State::Failed || (f->state == State::Ok && os_ == Os::Windows)) return;
  f->state = State::Failed;
  f->queue.clear();
  for (const auto &go : std::exchange(f->waiting, {})) go();
  for (const auto &go : std::exchange(f->idle, {})) go();
  if (os_ == Os::Windows) {
    tell(d, "dragFile", Json{{"drag", d->drag}, {"index", f->index}, {"state", "failed"}});
    if (d->batch.empty() || f->id.empty() || f->acked) return;
    f->acked = true;
    return on_.send(Json{{"t", "file.done"}, {"id", f->id}, {"ok", false}, {"error", "transfer failed"}});
  }
  if (!f->id.empty() && !why.empty()) on_.send(Json{{"t", "file.done"}, {"id", f->id}, {"ok", false}, {"error", why}});
  check(d);
}

// Files in ranges (fx2.h). On Windows they're written beside the temp file and moved over it when whole: the engine makes a
// file as long as it will be at once, and the helper, which reads as far as there is, gave Explorer zeros.
FileReceiver DragIn::receiver() {
  FileReceiver r;
  const auto its = [this](const std::string &id) {
    const FilePtr f = find(id);
    return f && f->state == State::Arriving ? f : nullptr;
  };
  r.target = [this, its](const std::string &id, int64_t size, bool rs, const std::function<void(Ranges::Target)> &reply) {
    const FilePtr f = its(id);
    if (!f || rs || f->fx2 || f->got || f->seq || f->size != size) return reply({});
    f->idle.push_back([this, its, id, f, reply] { // it's made first: the engine writes into it
      if (its(id) != f || f->got || f->seq || f->fx2 || !f->error.empty()) return reply({});
      f->fx2 = true;
      reply({os_ == Os::Windows ? f->tmp + ".fx" : f->tmp, {}});
    });
    pump(cur_, f);
  };
  r.untarget = [its](const std::string &id) { if (const FilePtr f = its(id)) f->fx2 = false; };
  r.bad = [](const std::string &, const std::vector<int> &) {};
  r.progress = [its](const std::string &id, int64_t n) { if (const FilePtr f = its(id); f && f->fx2) f->got += std::max<int64_t>(0, std::min(n, f->size - f->got)); };
  r.adopt = [this, its](const std::string &id) {
    const FilePtr f = its(id);
    if (!f || !f->fx2) return;
    f->got = f->size, f->verified = true;
    end(Json{{"id", id}, {"sha256", ""}});
  };
  r.fail = [this, its](const std::string &id, const std::string &why) { if (const FilePtr f = its(id)) fail(cur_, f, why.empty() ? "transfer failed" : why); };
  return r;
}

// ---- the drop ----

void DragIn::release() {
  const DragPtr d = cur_;
  if (!dragging()) return;
  if (os_ == Os::Windows) {
    d->state = Drag::Dropping;
    // The button the mouse's piece lets go drops it. The folder is for "Dropped in …"; and the helper is told, if that button didn't reach it.
    on_.under(safe([this, d](const std::string &folder, bool) { if (cur_ == d && !folder.empty()) d->where = folder; }));
    loop_.after(400, safe([this, d] { if (cur_ == d && d->state == Drag::Dropping) tell(d, "dragDrop", Json{{"drag", d->drag}}); }));
    return;
  }
  d->state = Drag::Placing;
  on_.changed();
  on_.under(safe([this, d](const std::string &folder, bool desktop) {
    if (cur_ != d || d->busy) return;
    d->jobs.push_back([this, there = std::weak_ptr<bool>(alive_), d, folder, desktop, other = on_.folder()]() -> std::function<void()> {
      Placer &p = *d->placer;
      const bool shown = !folder.empty() && places::isFolder(folder);
      p.dest = shown ? folder : other;
      if (places::folder(p.dest).empty()) for (const auto &x : d->dirs) if (!places::folder(p.final(x)).empty()) break; // the files say how it went
      return [this, there, d, shown, desktop, dest = p.dest] {
        if (there.expired()) return;
        d->shown = shown, d->desktop = shown && desktop, d->where = dest, d->chosen = true;
        for (const auto &f : d->files) if (f->state == State::Ok) place(d, f);
        check(d);
      };
    });
    next(d);
  }));
}

void DragIn::place(const DragPtr &d, const FilePtr &f) {
  d->jobs.push_back([this, there = std::weak_ptr<bool>(alive_), d, f]() -> std::function<void()> {
    std::string at;
    const std::string why = d->placer->take(f->tmp, f->rel, at);
    return [=] {
      if (there.expired()) return;
      f->state = why.empty() ? State::Placed : State::Failed;
      on_.send(why.empty() ? Json{{"t", "file.done"}, {"id", f->id}, {"ok", true}, {"path", at}} : Json{{"t", "file.done"}, {"id", f->id}, {"ok", false}, {"error", why}});
      check(d);
    };
  });
  next(d);
}
void DragIn::next(const DragPtr &d) { // one after the other
  if (d->busy || d->jobs.empty()) return;
  d->busy = true;
  auto job = std::move(d->jobs.front());
  d->jobs.erase(d->jobs.begin());
  disk_.run([this, there = std::weak_ptr<bool>(alive_), d, job = std::move(job)]() -> std::function<void()> {
    return [this, there, d, then = job()] {
      if (there.expired()) return;
      d->busy = false;
      then();
      next(d);
      if (!d->busy && !d->result.empty()) report(d, std::exchange(d->result, {}));
    };
  });
}
void DragIn::check(const DragPtr &d) {
  if (os_ != Os::Linux || d->over || d->state != Drag::Placing || !d->chosen) return;
  bool ok = true;
  for (const auto &f : d->files) {
    if (f->state != State::Placed && f->state != State::Failed) return on_.changed();
    ok = ok && f->state == State::Placed;
  }
  finish(d, ok ? "dropped" : "failed");
}

void DragIn::cancelled(const Json &m) { if (cur_ && m["drag"].is(cur_->drag.c_str())) stop("cancelled"); }

void DragIn::helperSaid(const std::string &name, const Json &m) {
  const DragPtr d = cur_;
  if (os_ != Os::Windows || !d || !m["drag"].is(d->drag.c_str())) return;
  if (name == "dragState") {
    if (m["result"].is("dropped")) d->state = Drag::Copying, on_.changed();
    else finish(d, m["result"].is("failed") ? "failed" : "cancelled");
  } else if (name == "dragDone") finish(d, m["ok"] ? "dropped" : d->state == Drag::Copying ? "failed" : "cancelled");
}

void DragIn::stop(const char *result, bool tellHelper) {
  if (!cur_) return;
  if (os_ == Os::Windows && tellHelper && cur_->ready) on_.helper("dragCancel", Json{{"drag", cur_->drag}});
  finish(cur_, result);
}

void DragIn::finish(DragPtr d, const std::string &result) {
  if (d->over) return;
  d->over = true;
  if (cur_ == d) cur_.reset();
  for (const auto &f : d->files) {
    f->queue.clear();
    if (!f->writing) f->out.reset();
    for (const auto &go : std::exchange(f->waiting, {})) go();
    for (const auto &go : std::exchange(f->idle, {})) go();
  }
  if (d->busy) d->result = result; // what's on its way to its place gets there first
  else report(d, result);
}

void DragIn::report(const DragPtr &d, const std::string &result) {
  const bool win = os_ == Os::Windows, dropped = result == "dropped";
  on_.log("[drag] in, " + result + " (" + std::to_string(d->files.size()) + " file(s))");
  const std::string w = places::lower(d->where);
  const bool desk = win ? w.size() >= 7 && !w.compare(w.size() - 7, 7, "desktop") : d->desktop;
  const std::string where = desk ? "Desktop" : win || dropped ? d->where : "";
  if (d->batch.empty()) {
    Json m{{"t", "drag.end"}, {"drag", d->drag}, {"result", result}};
    if (dropped && !where.empty()) m.set("where", where);
    on_.send(m);
  }
  int ok = 0;
  for (const auto &f : d->files) {
    const bool good = win && dropped && f->state == State::Ok;
    ok += good;
    if (f->id.empty() || f->acked || (!win && (f->state == State::Placed || f->state == State::Failed))) continue;
    on_.send(good ? Json{{"t", "file.done"}, {"id", f->id}, {"ok", true}} : Json{{"t", "file.done"}, {"id", f->id}, {"ok", false}, {"error", result}});
  }
  if (!d->batch.empty()) { // a paste ends as a batch does
    const bool all = dropped && ok == int(d->files.size());
    on_.send(Json{{"t", "files.done"}, {"batch", d->batch}, {"ok", all}, {"where", d->where}, {"files", ok}});
    if (on_.pasted) on_.pasted({d->batch, ok, int(d->files.size()), all});
  }
  if (!win && dropped && !d->shown && !d->placer->placed.empty() && on_.show) on_.show(d->placer->placed);
  const std::string label = win && d->count > 1 ? std::to_string(d->count) + " items" : d->name;
  std::string text = label + ": " + result;
  if (dropped) text = label + " dropped" + (win ? where.empty() ? "" : " in " + where : " in " + (desk ? where : places::base(where)));
  last_ = Json{{"ok", dropped}, {"text", text}, {"at", double(loop_.now())}};
  if (!d->writing) remove(d);
  on_.changed();
}
void DragIn::remove(const DragPtr &d) {
  const auto go = [this, dir = d->dir] { disk_.run([dir]() -> std::function<void()> { return removeAll(dir), [] {}; }); };
  if (os_ == Os::Windows) loop_.after(2000, safe(go)); // where it was dropped has read it by then
  else if (d->result.empty()) go();
}

Json DragIn::view() const {
  static const char *const words[] = {"dragging", "dropping", "copying", "pasting", "copying"};
  if (!cur_) return Json{{"state", ""}, {"last", last_}};
  return Json{{"state", words[cur_->state]}, {"name", os_ == Os::Windows && cur_->count > 1 ? std::to_string(cur_->count) + " items" : cur_->name}, {"last", last_}};
}

FileReceiver either(std::function<bool(const std::string &)> has, FileReceiver a, FileReceiver b) {
  const auto both = std::make_shared<std::pair<FileReceiver, FileReceiver>>(std::move(a), std::move(b));
  const auto of = [has = std::move(has), both](const std::string &id) -> FileReceiver & { return has(id) ? both->first : both->second; };
  FileReceiver r;
  r.target = [of](const std::string &id, int64_t size, bool rs, std::function<void(Ranges::Target)> reply) { of(id).target(id, size, rs, std::move(reply)); };
  r.untarget = [of](const std::string &id) { of(id).untarget(id); };
  r.bad = [of](const std::string &id, const std::vector<int> &l) { of(id).bad(id, l); };
  r.progress = [of](const std::string &id, int64_t n) { of(id).progress(id, n); };
  r.adopt = [of](const std::string &id) { of(id).adopt(id); };
  r.fail = [of](const std::string &id, const std::string &why) { of(id).fail(id, why); };
  return r;
}

} // namespace td
