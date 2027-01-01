// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "drive.h"
#include "crypto.h"
#include "fx2engine.h"
#include "jstext.h"
#include "nfc.h"
#include "places.h"
#include "plugwatch.h"
#include "posix.h"
#include <condition_variable>

namespace td {

namespace drive {

namespace {

constexpr size_t kDepth = 32, kRel = 1024;
constexpr double kSafe = 9007199254740991.0;

std::string low(std::string s) {
  for (char &c : s) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  return s;
}
bool starts(const std::string &s, const char *a) { return s.rfind(a, 0) == 0; }
bool ends(const std::string &s, const std::string &e) { return s.size() >= e.size() && !s.compare(s.size() - e.size(), e.size(), e); }
std::vector<std::string> parts(const std::string &s) {
  std::vector<std::string> o{""};
  for (const char c : s) if (c == '/') o.emplace_back(); else o.back() += c;
  return o;
}

} // namespace

Json Entry::json() const {
  Json c = Json(std::initializer_list<std::pair<std::string, Json>>{});
  for (const auto &[k, n] : v) c.set(k, n);
  return Json{{"p", p}, {"s", s}, {"m", m}, {"h", h}, {"d", d}, {"v", c}, {"by", by}};
}

// System clutter, office lock files, unfinished downloads, our own folder.
bool ignored(const std::string &n) {
  if (n == kTmp || n == ".DS_Store" || n == "Icon\r" || n == ".fseventsd" || n == ".Spotlight-V100" || starts(n, "._") || starts(n, "~$") || starts(n, ".Trash")) return true;
  if (starts(n, ".~lock.") && n.size() > 7 && n.back() == '#') return true;
  const std::string l = low(n);
  if (l == "thumbs.db" || l == "desktop.ini" || l == "$recycle.bin" || l == "system volume information") return true;
  for (const char *e : {".crdownload", ".part", ".partial", ".download"}) if (ends(l, e)) return true;
  return false;
}
std::string cleanRel(const Json &rel) {
  if (rel.kind() != Json::String || rel.s().empty() || js::length(rel.s()) > kRel || js::utf8(rel.s()) != rel.s()) return "";
  const std::string n = nfc(rel.s());
  if (n[0] == '/' || n.find('\\') != n.npos || n.find('\0') != n.npos) return "";
  const auto l = parts(n);
  if (l.size() > kDepth) return "";
  for (const auto &p : l) if (p.empty() || p == "." || p == ".." || ignored(p)) return "";
  return n;
}
bool holdable(const std::string &rel, bool windows) {
  if (!windows) return true;
  for (const auto &p : parts(rel)) {
    if (!p.empty() && (p.back() == '.' || p.back() == ' ')) return false;
    for (const char c : p) if (uint8_t(c) < 32 || strchr("<>:\"|?*", c)) return false;
    const std::string b = low(p.substr(0, p.find('.')));
    if (b == "con" || b == "prn" || b == "aux" || b == "nul" || (b.size() == 4 && (starts(b, "com") || starts(b, "lpt")) && b[3] >= '0' && b[3] <= '9')) return false;
  }
  return true;
}
Order cmp(const Counts &a, const Counts &b) {
  bool more = false, less = false;
  const auto of = [](const Counts &c, const std::string &k) {
    const auto x = c.find(k);
    return x == c.end() ? 0 : x->second;
  };
  for (const auto &[k, n] : a) n > of(b, k) ? more = true : n < of(b, k) ? less = true : false;
  for (const auto &[k, n] : b) if (n > of(a, k)) less = true;
  return more && less ? Both : more ? Newer : less ? Older : Same;
}
Counts merge(const Counts &a, const Counts &b) {
  Counts o = a;
  for (const auto &[k, n] : b) o[k] = std::max(o[k], n);
  return o;
}
Counts bump(Counts v, const std::string &me) { return v[me]++, v; }
bool wins(const Entry &a, const Entry &b) { return a.m != b.m ? a.m > b.m : a.by > b.by; } // the same answer on every device

bool cleanEntry(const Json &e, Entry &o) {
  if (e.kind() != Json::Object) return false;
  o = {};
  o.p = cleanRel(e["p"]);
  const auto whole = [](const Json &n) { return n.kind() == Json::Number && std::floor(n.num()) == n.num() && std::fabs(n.num()) <= kSafe; };
  for (const auto &[k, n] : e["v"].map()) {
    if (js::length(k) > 64 || !whole(n) || n.num() < 1) continue;
    o.v[k] = int64_t(n.num());
    if (o.v.size() >= 64) break;
  }
  if (o.p.empty() || o.v.empty()) return false;
  o.d = e["d"].yes();
  if (!o.d) {
    o.h = e["h"].s();
    if (o.h.size() != 64 || o.h.find_first_not_of("0123456789abcdef") != o.h.npos || !whole(e["s"]) || e["s"].num() < 0) return false;
    o.s = int64_t(e["s"].num());
  }
  const Json &m = e["m"];
  o.m = m.kind() == Json::Number && std::isfinite(m.num()) && m.num() > 0 ? std::floor(m.num()) : 0;
  o.by = js::cut(e["by"].s(), 64);
  return true;
}
// "report.docx" -> "report (conflict from Mac 2026-11-14 1530).docx"
std::string conflictName(const std::string &rel, const std::string &who, int64_t t) {
  const size_t cut = rel.rfind('/') + 1, dot = rel.rfind('.'); // npos + 1: 0
  const bool has = dot != rel.npos && dot > cut;
  std::string w = who.empty() ? "another device" : who;
  for (char &c : w) if (c == '/' || c == '\\' || c == ':') c = '_';
  const time_t at = time_t((t + js::offset(t)) / 1000);
  tm d{};
#ifdef _WIN32
  gmtime_s(&d, &at);
#else
  gmtime_r(&at, &d);
#endif
  char b[40];
  strftime(b, sizeof b, "%Y-%m-%d %H%M", &d);
  return rel.substr(0, has ? dot : rel.npos) + " (conflict from " + js::cut(w, 40) + " " + b + ")" + (has ? rel.substr(dot) : "");
}

} // namespace drive

using namespace drive;

namespace {

constexpr size_t kFiles = 100000;
constexpr int kSettle = 2000, kScan = 60000, kWatch = 1500, kSave = 1000;

std::string here() { return places::kWindows ? "win" : places::kFold ? "mac" : "linux"; }

} // namespace

Drive::Drive(Loop &loop, Hooks h) : loop_(loop), h_(std::move(h)), win_((h_.platform.empty() ? here() : h_.platform) == "win"), fold_((h_.platform.empty() ? here() : h_.platform) != "linux"), epoch_(randomHex(8)) { gate_->drive = this; }
Drive::~Drive() {
  {
    std::lock_guard<std::mutex> g(gate_->lock);
    gate_->drive = nullptr;
  }
  *alive_ = false, over_ = true;
  if (!thread_.joinable()) return;
  its_->post([this] {
    watcher_.reset(), save();
    its_->stop();
  });
  thread_.join();
}

void Drive::post(std::function<void()> fn) { its_->post(std::move(fn)); }
void Drive::back(std::function<void()> fn) {
  loop_.post([alive = std::weak_ptr<bool>(alive_), fn = std::move(fn)] {
    const auto a = alive.lock();
    if (a && *a) fn();
  });
}
int64_t Drive::now() const { return h_.now ? h_.now() : its_->now(); }
void Drive::state(const char *s) {
  {
    std::lock_guard<std::mutex> g(lock_);
    status_.state = s;
  }
  tell();
}
void Drive::tell() {
  if (!told_.exchange(true)) back([this] { told_ = false, h_.change(); });
}

// ---- its life ----

void Drive::start(std::function<void(const std::string &)> then) {
  if (thread_.joinable()) return;
  thread_ = std::thread([l = its_] { l->run(); });
  post([this, then = std::move(then)] {
    state("starting");
    const std::string why = places::folder(h_.folder), tmp = places::join(h_.folder, kTmp);
    if (!why.empty()) {
      {
        std::lock_guard<std::mutex> g(lock_);
        status_.state = "off", status_.error = why;
      }
      tell();
      return back([then, why] { if (then) then(why); });
    }
    places::folder(tmp);
    for (const auto &n : places::names(tmp)) if (n.rfind("dl-", 0) == 0) places::remove(places::join(tmp, n));
    load(), loaded_ = true;
    state("idle");
    if (h_.watch) watch();
    doScan();
    back([then] { if (then) then(""); });
  });
}
void Drive::watch() {
  watcher_ = std::make_unique<plug::Watcher>(*its_, h_.folder, true, [this](const char *, const std::string &name) {
    size_t at = 0;
    for (std::string n = name; at != n.npos;) { // our own folder
      const size_t e = n.find_first_of("/\\", at);
      if (n.substr(at, e == n.npos ? n.npos : e - at) == kTmp) return;
      at = e == n.npos ? e : e + 1;
    }
    its_->cancel(soon_);
    soon_ = its_->after(kWatch, [this] { doScan(); });
  });
  const auto tick = std::make_shared<std::function<void()>>();
  *tick = [this, t = std::weak_ptr<std::function<void()>>(tick)] {
    if (h_.watch) doScan();
    if (const auto f = t.lock()) its_->after(kScan, [f] { (*f)(); });
  };
  its_->after(kScan, [tick] { (*tick)(); });
}
void Drive::again(int ms) {
  if (!h_.watch) return;
  its_->cancel(retry_);
  retry_ = its_->after(ms, [this] { doScan(); });
}

// ---- the index ----

const Entry *Drive::find(const std::string &rel) const {
  const auto x = at_.find(rel);
  return x == at_.end() ? nullptr : &list_[x->second].e;
}
void Drive::put(const Entry &e) {
  std::lock_guard<std::mutex> g(lock_);
  const auto [x, fresh] = at_.emplace(e.p, list_.size());
  if (fresh) list_.push_back({e, 0});
  else list_[x->second].e = e;
}
void Drive::load() {
  Json d;
  if (!Json::parse(places::read(h_.index), d) || !d["v"].is(1) || !d["folder"].is(h_.folder)) return; // another folder: start over
  Entry e;
  for (const Json &x : d["entries"].list()) if (cleanEntry(x, e)) put(e);
}
void Drive::save() {
  its_->cancel(saveTimer_), saveTimer_ = 0;
  if (h_.index.empty() || !loaded_) return;
  std::string s = "{\"v\":1,\"folder\":" + Json(h_.folder).text() + ",\"entries\":[";
  for (size_t k = 0; k < list_.size(); k++) s += (k ? "," : "") + list_[k].e.json().text();
  places::folder(places::dir(h_.index));
  const std::string why = places::write(h_.index, s + "]}");
  if (why.empty()) return;
  std::lock_guard<std::mutex> g(lock_);
  status_.error = why;
}
void Drive::saveSoon() {
  if (!saveTimer_) saveTimer_ = its_->after(kSave, [this] { save(); });
}
void Drive::changed(const std::vector<Entry> &l, int from, Paths known) {
  Range r{epoch_, 0, 0};
  {
    std::lock_guard<std::mutex> g(lock_);
    r.from = seq_;
    for (const Entry &e : l) list_[at_[e.p]].seq = ++seq_;
    r.to = seq_;
  }
  saveSoon();
  back([this, l, r, from, known = std::move(known)] {
    const auto to = listeners_; // one may go meanwhile
    for (const auto &[id, fn] : to) if (listeners_.count(id)) fn(l, r, from, known);
  });
}

// ---- looking ----

std::string Drive::hash(const std::string &path) const {
  const int fd = file::open(path.c_str(), file::kRead);
  if (fd < 0) return "";
  fx2::Sha sha;
  std::string b(1024 * 1024, '\0');
  ssize_t n;
  while ((n = file::read(fd, b.data(), b.size())) > 0 && !off()) sha.add({b.data(), size_t(n)});
  file::close(fd);
  return n || off() ? "" : sha.hex();
}

void Drive::doScan() {
  std::vector<Entry> l;
  if (stopped()) return;
  looked_ = std::chrono::steady_clock::now();
  state("scanning");
  look(l);
  state("idle");
  if (!l.empty()) changed(l);
}
void Drive::scan(std::function<void()> then) {
  post([this, then = std::move(then)] {
    doScan();
    back([then] { if (then) then(); });
  });
}
void Drive::look(std::vector<Entry> &changed) {
  struct File { std::string path, rel; };
  std::vector<File> files;
  std::vector<std::string> unread; // folders that are there but can't be read: what's in them isn't deleted
  bool partial = false, unsettled = false; // partial: nor is what wasn't looked at
  const std::function<void(const std::string &, const std::string &, size_t)> walk = [&](const std::string &dir, const std::string &rel, size_t depth) {
    if (depth > kDepth) return;
    if (files.size() >= kFiles || off()) return void(partial = true);
    std::vector<places::Entry> in;
    if (const int e = places::entries(dir, in)) {
      if (rel.empty()) partial = true; // the folder itself: a disk that went, never everything deleted
      else if (e != ENOENT) unread.push_back(nfc(rel) + "/");
      return;
    }
    for (const auto &x : in) {
      if (ignored(x.name) || js::utf8(x.name) != x.name) continue;
      const std::string path = places::join(dir, x.name), r = rel.empty() ? x.name : rel + "/" + x.name;
      if (x.folder) walk(path, r, depth + 1);
      else if (x.file) files.size() < kFiles ? files.push_back({path, r}) : void(partial = true); // links: never followed
    }
  };
  walk(h_.folder, "", 1);
  const int64_t t = now();
  Paths seen;
  for (const File &f : files) {
    if (off()) return;
    const std::string rel = nfc(f.rel);
    if (cleanRel(rel).empty()) continue;
    if (rel != f.rel || disk_.count(rel)) {
      std::lock_guard<std::mutex> g(lock_);
      if (rel != f.rel) disk_[rel] = f.rel;
      else disk_.erase(rel);
    }
    seen.insert(rel);
    const auto st = places::look(f.path);
    if (!st.file) continue;
    const Entry *l = find(rel);
    if (l && !l->d && l->s == st.size && l->m == double(st.whole)) continue;
    if (t - st.whole < kSettle) { unsettled = true; continue; } // still being written
    const std::string h = hash(f.path);
    if (h.empty()) continue;
    Entry e = l ? *l : Entry();
    const bool touched = l && !l->d && l->h == h; // not changed
    e.p = rel, e.s = st.size, e.m = double(st.whole);
    if (!touched) e.h = h, e.d = false, e.v = bump(e.v, h_.me), e.by = h_.me, changed.push_back(e);
    put(e);
  }
  if (!partial && !off()) for (size_t k = 0; k < list_.size(); k++) {
    Entry e = list_[k].e;
    if (e.d || seen.count(e.p) || skipped_.count(e.p)) continue;
    if (std::any_of(unread.begin(), unread.end(), [&](const std::string &d) { return e.p.rfind(d, 0) == 0; })) continue;
    {
      std::lock_guard<std::mutex> g(lock_);
      if (pending_.count(e.p)) continue;
    }
    e.s = 0, e.m = double(t), e.h.clear(), e.d = true, e.v = bump(e.v, h_.me), e.by = h_.me;
    put(e), changed.push_back(e);
  }
  if (unsettled) again(kSettle + 500);
}

// ---- merging ----

void Drive::merge(Json remote, const std::string &peer, int from, std::function<void(Merged)> then) {
  post([this, remote = std::move(remote), peer, from, then = std::move(then), came = std::chrono::steady_clock::now()] {
    Merged m;
    m.deferred = true;
    // What's here first, so that a change made a moment ago counts. Several that came while it looked share the next look: with a
    // thousand files each look takes a PC most of a second.
    if (!stopped() && looked_ <= came) doScan();
    if (!stopped()) m = doMerge(remote, peer, from);
    back([then, m] { then(m); });
  });
}
Drive::Merged Drive::doMerge(const Json &remote, const std::string &, int from) {
  Merged o;
  std::vector<Entry> l;
  std::map<std::string, Counts> told; // the version the other device has
  const auto now = [&](const Entry &e) { put(e), l.push_back(e); };
  const auto pull = [&](const Entry &r, Counts v, const Entry *mine) {
    Pull p;
    p.p = r.p, p.h = r.h, p.s = r.s, p.m = r.m, p.entry = r, p.entry.v = std::move(v), p.from = from;
    if (mine && !mine->d) p.expect = true, p.expectS = mine->s, p.expectM = int64_t(mine->m);
    std::lock_guard<std::mutex> g(lock_);
    pending_[r.p]++, o.pulls.push_back(std::move(p));
  };
  for (const Json &raw : remote.list()) {
    Entry r;
    if (off()) { o.deferred = true; break; }
    if (!cleanEntry(raw, r)) continue;
    told[r.p] = r.v;
    if (!holdable(r.p, win_)) {
      std::lock_guard<std::mutex> g(lock_);
      if (!r.d) skipped_.insert(r.p);
      continue;
    }
    const Entry *at = find(r.p);
    if (!at) {
      if (r.d) now(r); // deleted, and never here: remembered, and passed on
      else if (places::look(abs(r.p)).there) o.deferred = true; // there, but not seen yet: a conflict later
      else pull(r, r.v, nullptr);
      continue;
    }
    const Entry mine = *at;
    const Order c = cmp(r.v, mine.v);
    if (c == Same || c == Older) continue;
    if (c == Newer) {
      if (r.d) {
        if (!mine.d && (!unchanged(mine) || !bin(r.p).empty())) o.deferred = true; // changed here meanwhile: the next look makes it a conflict
        else now(r);
      } else if (!mine.d && mine.h == r.h) {
        Entry e = r; // the same file: only the version
        e.s = mine.s, e.m = mine.m;
        now(e);
      } else pull(r, r.v, &mine);
      continue;
    }
    // Both changed it.
    Entry e = mine;
    e.v = drive::merge(mine.v, r.v);
    if ((r.d && mine.d) || (!r.d && !mine.d && mine.h == r.h)) now(e);
    else if (r.d) e.v = bump(e.v, h_.me), e.by = h_.me, now(e); // deleted there, changed here: it stays, and now it's newer
    else if (mine.d) pull(r, e.v, &mine); // the other way round: theirs comes back
    else if (wins(r, mine)) { // ours is kept beside it
      if (!unchanged(mine) || !keepAsConflict(r.p)) o.deferred = true;
      else pull(r, e.v, nullptr);
    } // ours wins: the other device keeps its copy and takes ours
  }
  Paths known;
  for (const Entry &e : l) if (cmp(e.v, told[e.p]) == Same) known.insert(e.p);
  for (Pull &p : o.pulls) p.echo = cmp(p.entry.v, told[p.p]) == Same;
  if (!l.empty()) changed(l, from, std::move(known));
  tell();
  return o;
}

void Drive::release(const Pull &p) {
  std::lock_guard<std::mutex> g(lock_);
  const auto x = pending_.find(p.p);
  if (x != pending_.end() && --x->second <= 0) pending_.erase(x);
}

std::string Drive::abs(const std::string &rel) const {
  std::string r = rel;
  {
    std::lock_guard<std::mutex> g(lock_);
    if (const auto d = disk_.find(rel); d != disk_.end()) r = d->second;
  }
  std::string o = h_.folder;
  for (const auto &p : parts(r)) o = places::join(o, p);
  return o;
}
// Every part of it is a folder or a file of its own, not a link that leads out of the folder.
bool Drive::within(const std::string &rel) const {
  for (std::string p = abs(rel); p.size() > h_.folder.size(); p = places::dir(p)) {
    const auto s = places::look(p);
    if (s.there && !s.file && !s.folder) return false;
  }
  return true;
}
bool Drive::unchanged(const Entry &l) const { // or gone
  const auto s = places::look(abs(l.p));
  return !s.there || (s.size == l.s && double(s.whole) == l.m);
}

std::string Drive::trash(const std::string &path) {
  struct Wait {
    std::mutex lock;
    std::condition_variable wake;
    bool done = false;
    std::string why;
  };
  const auto w = std::make_shared<Wait>();
  back([this, path, w] {
    h_.trash(path, [w](const std::string &why) {
      std::lock_guard<std::mutex> g(w->lock);
      w->done = true, w->why = why, w->wake.notify_all();
    });
  });
  std::unique_lock<std::mutex> g(w->lock);
  while (!w->done && !off()) w->wake.wait_for(g, std::chrono::milliseconds(200));
  return w->done ? w->why : "stopped";
}
std::string Drive::bin(const std::string &rel) {
  if (!within(rel)) return "";
  const std::string path = abs(rel);
  if (!places::look(path).there) return "";
  const std::string why = trash(path);
  if (why.empty()) return prune(places::dir(path)), why;
  std::lock_guard<std::mutex> g(lock_);
  return status_.error = why;
}
void Drive::prune(std::string dir) { // folders a deletion emptied go too
  for (; dir.size() > h_.folder.size(); dir = places::dir(dir)) {
    std::vector<places::Entry> in;
    if (places::entries(dir, in)) return;
    if (std::any_of(in.begin(), in.end(), [](const auto &x) { return x.name != ".DS_Store"; })) return;
    if (!in.empty()) places::remove(places::join(dir, ".DS_Store"));
    if (!places::removeFolder(dir)) return;
  }
}
bool Drive::keepAsConflict(const std::string &rel) {
  if (!within(rel) || !places::look(abs(rel)).there) return true; // gone already: kept when somebody else's version came first
  std::string name = conflictName(rel, h_.name, now());
  for (int i = 2; places::taken(abs(name)); i++) name = conflictName(rel, h_.name + " " + std::to_string(i), now());
  const std::string from = abs(rel);
  if (!places::place(from, abs(name)).empty()) return false;
  {
    std::lock_guard<std::mutex> g(lock_);
    status_.conflicts++;
  }
  again(50); // a new file here: the next look sends it to everyone
  return true;
}

// ---- downloads ----

std::string Drive::temp() const { return places::join(places::join(h_.folder, kTmp), "dl-" + randomHex(8)); }
void Drive::adopt(Pull p, const std::string &tmp, std::function<void(bool)> then) {
  post([this, p = std::move(p), tmp, then = std::move(then)] {
    const std::string why = stopped() ? "stopped" : place(p, tmp);
    if (!why.empty()) places::remove(tmp);
    release(p);
    back([this, then, why, p = p.p] {
      if (!why.empty()) h_.log("[drive] " + p + " not put in place: " + why);
      then(why.empty());
    });
  });
}
std::string Drive::place(const Pull &p, const std::string &tmp) {
  if (hash(tmp) != p.h) return "not what was asked for";
  const Entry *l = find(p.p);
  if (l && cmp(p.entry.v, l->v) == Older) return "something newer came meanwhile";
  const auto skip = [&] {
    std::lock_guard<std::mutex> g(lock_);
    return skipped_.insert(p.p), "it can't be here";
  };
  if (!within(p.p)) return skip();
  const std::string to = abs(p.p);
  const auto st = places::look(to);
  if (st.there && (!p.expect || st.size != p.expectS || st.whole != p.expectM)) return "it changed here"; // or appeared
  if (caseClash(p.p)) return skip();
  if (const std::string why = places::folder(places::dir(to)); !why.empty()) return why;
  if (st.there) trash(to); // the old version
  if (off()) return "stopped";
  if (const std::string why = places::over(tmp, to); !why.empty()) return why;
  places::touch(to, p.m > 0 ? p.m : double(now()));
  const auto is = places::look(to);
  Entry e = p.entry;
  e.s = is.size, e.m = double(is.whole);
  put(e);
  {
    std::lock_guard<std::mutex> g(lock_);
    status_.lastSync = now();
  }
  changed({e}, p.echo ? p.from : 0, p.echo ? Paths{e.p} : Paths());
  tell();
  return "";
}
// "Report.txt" and "report.txt" are one file on a Mac or a PC: the second can't come.
bool Drive::caseClash(const std::string &rel) const {
  if (!fold_) return false;
  const std::string at = abs(rel), base = places::base(rel, false), low = js::lower(base);
  for (const auto &n : places::names(places::dir(at))) if (n != base && js::lower(nfc(n)) == low) return true;
  return false;
}

// ---- for others ----

std::vector<Entry> Drive::entries(int64_t since) const {
  std::lock_guard<std::mutex> g(lock_);
  std::vector<Entry> o;
  for (const Known &k : list_) if (k.seq > since && !skipped_.count(k.e.p)) o.push_back(k.e);
  return o;
}
Drive::Cursor Drive::cursor() const {
  std::lock_guard<std::mutex> g(lock_);
  return {epoch_, seq_};
}
std::string Drive::open(const std::string &rel, const std::string &h, int64_t &size) const {
  const std::string p = cleanRel(rel);
  Entry l;
  {
    std::lock_guard<std::mutex> g(lock_);
    const Entry *x = p.empty() ? nullptr : find(p);
    if (!x || x->d || x->h != h) return "";
    l = *x;
  }
  if (!within(p)) return "";
  const std::string path = abs(p);
  const auto s = places::look(path);
  if (!s.file || s.size != l.s || double(s.whole) != l.m) return ""; // changed: a look will say so
  return size = s.size, path;
}
Drive::Opener Drive::opener() const {
  return [gate = gate_](const std::string &rel, const std::string &h, int64_t &size) {
    std::lock_guard<std::mutex> g(gate->lock);
    return gate->drive ? gate->drive->open(rel, h, size) : std::string();
  };
}
bool Drive::stopped() const {
  std::lock_guard<std::mutex> g(lock_);
  return status_.state == "off" || over_;
}
Drive::Status Drive::status() const {
  std::lock_guard<std::mutex> g(lock_);
  Status s = status_;
  s.skipped = int64_t(skipped_.size());
  for (const Known &k : list_) if (!k.e.d) s.files++, s.bytes += k.e.s;
  return s;
}
int Drive::listen(Changed fn) { return listeners_[++next_] = std::move(fn), next_; }

} // namespace td
