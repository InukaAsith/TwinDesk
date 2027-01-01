// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "partials.h"
#include "crypto.h"
#include "fx2engine.h"
#include "js.h"
#include "places.h"
#include <algorithm>
#include <cmath>
#include <cstring>

namespace td {

namespace {

constexpr int64_t kDoneMs = 86400000; // a finished file, for a sender that didn't hear of it
constexpr size_t kMost = 500, kMostBatches = 50, kMostSmall = 2000;
constexpr int kSaveMs = 500;
constexpr int64_t kSpare = 64 * 1024 * 1024; // left free on the disk
const std::string kPart = ".macshare-part";

bool hex(const std::string &s, size_t n) { return s.size() == n && s.find_first_not_of("0123456789abcdef") == std::string::npos; }
bool isWhole(const Json &v) { return v.kind() == Json::Number && std::fabs(v.num()) <= 9007199254740991.0 && v.num() == std::floor(v.num()); } // Number.isSafeInteger
bool named(const Json &rs) { return rs.kind() == Json::Object && rs["id"].kind() == Json::String && hex(rs["id"].s(), 32); }
std::string keyOf(const std::string &from, const std::string &id) { return from + "|" + id; }
int64_t segBytes(int64_t size, int64_t i) { return std::min(fx2::segSize(size), size - i * fx2::segSize(size)); }

} // namespace

bool Partials::big(int64_t size) { return size > fx2::kOneRangeMax; }
std::string Partials::fileId(const std::string &root, const std::string &rel) { return sha256Hex(root + std::string(1, '\0') + rel).substr(0, 32); }

Json Partials::pack(const std::set<int64_t> &l) {
  std::vector<std::pair<int64_t, int64_t>> o;
  for (const int64_t i : l) {
    if (!o.empty() && o.back().second == i - 1) o.back().second = i;
    else o.emplace_back(i, i);
  }
  Json::List j;
  for (const auto &[a, b] : o) j.push_back(Json::List{double(a), double(b)});
  return j;
}
std::vector<int64_t> Partials::unpack(const Json &ranges, int64_t size) {
  const int64_t n = fx2::segCount(size);
  if (ranges.kind() != Json::Array || int64_t(ranges.list().size()) > n) return {};
  std::vector<int64_t> o;
  int64_t at = -1;
  for (const Json &r : ranges.list()) {
    if (r.kind() != Json::Array || !isWhole(r.at(0)) || !isWhole(r.at(1))) return {};
    const auto a = int64_t(r.at(0).num()), b = int64_t(r.at(1).num());
    if (a <= at || b < a || b >= n) return {};
    for (int64_t i = a; i <= b; i++) o.push_back(i);
    at = b;
  }
  return o;
}

std::string Partials::whyFailed(const std::string &m) {
  if (m.find("ENOSPC") != std::string::npos || m.find("EDQUOT") != std::string::npos) return "full";
  size_t k = 0;
  while (k < m.size() && m[k] >= 'A' && m[k] <= 'Z') k++;
  if (k < 2 || m[0] != 'E' || k == m.size() || m[k] != ':') return "";
  for (const char *net : {"ECONN", "EPIPE", "ETIMEDOUT", "EHOST", "ENET"}) if (!m.compare(0, strlen(net), net)) return "";
  return "here";
}

Partials::Partials(Loop &loop, std::string file, Hooks hooks, int64_t keepMs) : loop_(loop), file_(std::move(file)), on_(std::move(hooks)), keepMs_(keepMs) { load(); }

void Partials::load() {
  Json j;
  if (file_.empty() || !Json::parse(places::read(file_), j)) return;
  const auto ours = [](const Json &p) {
    const std::string &s = p.s();
    return p.kind() == Json::String && s.size() >= kPart.size() && !s.compare(s.size() - kPart.size(), kPart.size(), kPart) && places::absolute(s);
  };
  for (const Json &p : j["parts"].list()) {
    if (p["from"].kind() != Json::String || !named(p) || !isWhole(p["size"])) continue;
    if (!js::truthy(p["done"]) && !(ours(p["part"]) && ours(p["log"]))) continue;
    const auto e = std::make_shared<Entry>();
    e->from = p["from"].s(), e->id = p["id"].s(), e->key = keyOf(e->from, e->id);
    e->root = p["root"].s(), e->name = p["name"].s(), e->part = p["part"].s(), e->log = p["log"].s(), e->final = p["final"].s(), e->done = p["done"].s(), e->ino = p["ino"].s();
    e->size = int64_t(p["size"].num()), e->mtime = int64_t(p["mtime"].num()), e->at = int64_t(p["at"].num());
    parts_.erase(std::remove_if(parts_.begin(), parts_.end(), [&](const EntryPtr &x) { return x->key == e->key; }), parts_.end());
    parts_.push_back(e);
  }
  for (const Json &b : j["batches"].list()) {
    if (b["from"].kind() != Json::String || b["root"].kind() != Json::String || b["dir"].kind() != Json::String || !places::absolute(b["dir"].s()) || b["tops"].kind() != Json::Array || b["placed"].kind() != Json::Array) continue;
    const auto o = std::make_unique<Batch>();
    o->dir = b["dir"].s(), o->name = b["name"].s(), o->peerName = b["peerName"].s(), o->state = b["state"].s(), o->error = b["error"].s();
    o->files = b["files"].num(), o->bytes = b["bytes"].num(), o->filesDone = b["filesDone"].num(), o->moved = b["moved"].num();
    o->ctl = b["ctl"].yes();
    for (const Json &t : b["tops"].list()) if (t.kind() == Json::Array && t.list().size() == 2) o->tops->emplace_back(t.at(0).s(), t.at(1).s());
    for (const Json &p : b["placed"].list()) o->placed->push_back(p.s());
    const auto at = int64_t(b["at"].num());
    keepBatch(b["from"].s(), b["root"].s(), [&](Batch &x) { x = *o; }).at = at;
  }
  loop_.cancel(timer_), timer_ = 0; // nothing of it is new
}

// Written a moment later, and only when it isn't what was written last: files that come whole at once never touch it.
void Partials::later() {
  if (!file_.empty() && !timer_) timer_ = loop_.after(kSaveMs, [this] { timer_ = 0, save(); });
}
void Partials::save() {
  loop_.cancel(timer_);
  timer_ = 0;
  if (file_.empty()) return;
  std::string s;
  if (!parts_.empty() || !batches_.empty()) {
    Json::List parts, batches;
    for (const auto &e : parts_) {
      Json p{{"from", e->from}, {"id", e->id}, {"root", e->root}, {"name", e->name}, {"size", double(e->size)}, {"mtime", double(e->mtime)}};
      if (!e->done.empty()) p.set("done", e->done);
      else p.set("part", e->part), p.set("log", e->log), p.set("final", e->final), p.set("ino", e->ino);
      p.set("at", double(e->at));
      parts.push_back(p);
    }
    for (const auto &b : batches_) {
      Json::List tops, placed;
      for (const auto &[a, z] : *b->tops) tops.push_back(Json::List{a, z});
      for (const auto &p : *b->placed) placed.push_back(p);
      batches.push_back(Json{{"dir", b->dir}, {"tops", tops}, {"placed", placed}, {"name", b->name}, {"peerName", b->peerName}, {"files", b->files}, {"bytes", b->bytes}, {"filesDone", b->filesDone},
          {"moved", b->moved}, {"ctl", b->ctl}, {"state", b->state}, {"error", b->error}, {"from", b->from}, {"root", b->root}, {"at", double(b->at)}});
    }
    s = Json{{"parts", parts}, {"batches", batches}}.text();
  }
  if (s == saved_) return;
  const std::string e = !s.empty() ? places::write(file_, s) : places::taken(file_) ? places::remove(file_) : "";
  if (e.empty()) saved_ = s;
  else fprintf(stderr, "[files] %s\n", e.c_str());
}

// ---- parts ----

Partials::EntryPtr Partials::find(const std::string &key) const {
  for (const auto &e : parts_) if (e->key == key) return e;
  return nullptr;
}

std::unique_ptr<Partials::Part> Partials::offer(const std::string &from, const Json &rs, int64_t size, const std::string &final, const std::string &name, const std::string &root) {
  if (!named(rs) || !isWhole(rs["m"]) || !big(size) || from.empty()) return nullptr;
  const std::string key = keyOf(from, rs["id"].s());
  const auto m = int64_t(rs["m"].num());
  if (busy_.count(key)) return nullptr;
  EntryPtr e = find(key);
  std::map<int64_t, std::string> have;
  if (e && (!e->done.empty() || e->size != size || e->mtime != m || !read(*e, have))) drop(key), e = nullptr, have.clear();
  if (!e) {
    size_t to = 0;
    for (size_t n = 0; to < name.size(); to++) if ((uint8_t(name[to]) & 0xc0) != 0x80 && ++n > 40) break;
    std::string shortName = name.substr(0, to);
    shortName.erase(shortName.find_last_not_of(". ") + 1);
    const std::string base = places::join(places::dir(final), shortName + "." + randomHex(16));
    e = std::make_shared<Entry>();
    e->key = key, e->from = from, e->id = rs["id"].s(), e->root = root, e->name = name, e->size = size, e->mtime = m;
    e->part = base + kPart, e->log = base + ".log" + kPart, e->at = on_.now();
  }
  e->final = final;
  return std::unique_ptr<Part>(new Part(*this, e, std::move(have), ours_.count(key) > 0));
}

// Removed. On Windows a virus scanner or the indexer has it open for a moment at times, and then it can't be: again, for 3 s.
void Partials::away(const std::string &path) {
  const std::string e = places::remove(path);
  const auto x = std::find_if(held_.begin(), held_.end(), [&](const auto &h) { return h.first == path; });
  if (e.empty() || !places::taken(path)) {
    if (x != held_.end()) held_.erase(x);
    return;
  }
  if (x == held_.end()) fprintf(stderr, "[files] %s\n", e.c_str()), held_.emplace_back(path, 1);
  else if (++x->second > 15) return void(held_.erase(x));
  if (!again_) again_ = loop_.after(200, [this] {
    again_ = 0;
    for (const auto &[p, n] : std::vector<std::pair<std::string, int>>(held_)) away(p);
  });
}

std::string Partials::whole(const std::string &from, const Json &rs, int64_t size) {
  if (rs.kind() != Json::Object) return "";
  const std::string key = keyOf(from, js::str(rs["id"]));
  const auto same = [&](int64_t s, int64_t m) { return s == size && rs["m"].kind() == Json::Number && double(m) == rs["m"].num(); };
  std::string at;
  const auto s = std::find_if(small_.begin(), small_.end(), [&](const auto &x) { return x.first == key; });
  if (s != small_.end()) at = same(s->second.size, s->second.mtime) ? s->second.path : "";
  else if (const EntryPtr e = find(key); e && same(e->size, e->mtime)) at = !e->done.empty() ? e->done : busy_.count(key) ? "" : landed(e);
  if (at.empty()) return "";
  const auto st = places::look(at);
  return st.file && st.size == size ? at : "";
}

// The app ended between a file taking its place and that being noted: the file there is the part itself, which gets
// its name only when it's whole.
std::string Partials::landed(const EntryPtr &e) {
  const auto st = places::look(e->final);
  if (e->ino.empty() || !st.file || st.id != e->ino || st.size != e->size) return ""; // the size too: a number is given again once its file has gone
  if (places::look(e->part).there) away(e->part); // its other name
  done(e, e->final);
  return e->final;
}

void Partials::done(const EntryPtr &e, const std::string &final) {
  ours_.erase(e->key);
  const auto n = std::make_shared<Entry>();
  n->key = e->key, n->from = e->from, n->id = e->id, n->root = e->root, n->name = e->name, n->size = e->size, n->mtime = e->mtime, n->done = final, n->at = on_.now();
  const auto x = std::find_if(parts_.begin(), parts_.end(), [&](const EntryPtr &p) { return p->key == e->key; });
  if (x == parts_.end()) parts_.push_back(n);
  else *x = n;
  save(); // at once: a sender may ask after a crash
  if (places::plain(e->log)) away(e->log);
}

void Partials::arrived(const std::string &from, const Json &rs, int64_t size, const std::string &final) {
  if (from.empty() || !named(rs) || !isWhole(rs["m"])) return;
  const std::string key = keyOf(from, rs["id"].s());
  const Small s{size, int64_t(rs["m"].num()), final};
  const auto x = std::find_if(small_.begin(), small_.end(), [&](const auto &p) { return p.first == key; });
  if (x != small_.end()) x->second = s;
  else small_.emplace_back(key, s);
  if (small_.size() > kMostSmall) small_.erase(small_.begin());
}

std::function<void()> Partials::move(const std::string &from, const Json &rs) {
  if (!named(rs)) return [] {};
  const std::string key = keyOf(from, rs["id"].s());
  moves_[key];
  return [this, key] {
    const auto x = moves_.find(key);
    if (x == moves_.end()) return;
    for (auto &fn : x->second) loop_.post(std::move(fn));
    moves_.erase(x);
  };
}
bool Partials::moving(const std::string &from, const Json &rs, std::function<void()> then) {
  const auto x = rs.kind() == Json::Object ? moves_.find(keyOf(from, js::str(rs["id"]))) : moves_.end();
  if (x == moves_.end()) return false;
  x->second.push_back(std::move(then));
  return true;
}

// The segments in a part, from its log. false: it can't go on.
bool Partials::read(const Entry &e, std::map<int64_t, std::string> &have) const {
  if (!places::plain(e.part) || places::look(e.part).size != e.size || !places::plain(e.log)) return false;
  const std::string all = places::read(e.log);
  size_t at = 0, end = all.find('\n');
  Json h;
  if (end == std::string::npos || !Json::parse(all.substr(0, end), h)) return false;
  if (!h["id"].is(e.id.c_str()) || h["from"].s() != e.from || h["size"].num() != double(e.size) || h["mtime"].num() != double(e.mtime) || h["seg"].num() != double(fx2::segSize(e.size))) return false;
  const int64_t n = fx2::segCount(e.size);
  while ((at = end + 1, end = all.find('\n', at)) != std::string::npos) { // the last line: empty, or cut short
    std::string l = all.substr(at, end - at);
    const bool gone = !l.compare(0, 2, "x ");
    if (gone) l.erase(0, 2);
    const size_t d = std::min(l.find_first_not_of("0123456789"), l.size());
    const std::string hash = d < l.size() ? l.substr(d + 1) : "";
    if (!d || d > 5 || (d < l.size() && (l[d] != ' ' || !hex(hash, 64)))) continue;
    const int64_t i = std::stoll(l.substr(0, d));
    if (i >= n) continue;
    if (gone) have.erase(i);
    else if (!hash.empty()) have[i] = hash;
  }
  return true;
}

void Partials::drop(const std::string &key) {
  const auto x = std::find_if(parts_.begin(), parts_.end(), [&](const EntryPtr &p) { return p->key == key; });
  if (x == parts_.end()) return;
  const EntryPtr e = *x;
  parts_.erase(x);
  ours_.erase(key);
  if (e->done.empty()) for (const auto &p : {e->part, e->log}) if (places::plain(p)) away(p);
  later();
}

void Partials::forget(const std::string &from, const std::string &root) {
  for (const auto &e : std::vector<EntryPtr>(parts_)) if (e->from == from && e->root == root && !busy_.count(e->key)) drop(e->key);
  dropBatch(from, root);
  later();
}

std::set<std::string> Partials::paths() const {
  std::set<std::string> o;
  for (const auto &e : parts_) if (e->done.empty()) o.insert(e->part), o.insert(e->log);
  return o;
}

// The old ones go. Called when a file comes, and once after the start.
void Partials::prune() {
  const int64_t now = on_.now();
  for (const auto &e : std::vector<EntryPtr>(parts_)) {
    if (busy_.count(e->key)) continue;
    if (now - e->at > (e->done.empty() ? keepMs_ : kDoneMs) || (e->done.empty() && !places::plain(e->part) && places::isFolder(places::dir(e->part)))) drop(e->key);
  }
  size_t over = parts_.size() > kMost ? parts_.size() - kMost : 0;
  for (const auto &e : std::vector<EntryPtr>(parts_)) if (over && !busy_.count(e->key)) drop(e->key), over--;
  const auto let = [&](const auto &old) {
    for (size_t k = 0; k < batches_.size();) {
      if (!batches_[k]->live && old(*batches_[k])) batches_.erase(batches_.begin() + ptrdiff_t(k));
      else k++;
    }
  };
  let([&](const Batch &b) { return now - b.at > keepMs_; });
  let([&](const Batch &) { return batches_.size() > kMostBatches; });
  later();
}

// Is there room for `need` more bytes? When not, half-received files on that disk go, the oldest first.
bool Partials::fits(const std::string &dir, int64_t need, const std::string &but) {
  const auto fit = [&](int64_t n) {
    const int64_t free = on_.room(dir);
    return free < 0 || free >= n;
  };
  if (fit(need + kSpare)) return true;
  const auto dev = [](const std::string &p) { // of the folder a link points to as well
    const auto s = places::look(places::join(p, "."));
    return std::pair<bool, uint64_t>(s.there, s.dev);
  };
  const auto here = dev(dir);
  auto l = parts_;
  std::stable_sort(l.begin(), l.end(), [](const EntryPtr &a, const EntryPtr &b) { return a->at < b->at; });
  for (const auto &e : l) {
    if (!e->done.empty() || busy_.count(e->key) || e->key == but || dev(places::dir(e->part)) != here) continue;
    fprintf(stderr, "[files] the disk is short: the half-received %s goes\n", e->name.c_str());
    drop(e->key);
    if (fit(need + kSpare)) return true;
  }
  return fit(need);
}

// ---- batches ----

Partials::Batch *Partials::batch(const std::string &from, const std::string &root) {
  for (const auto &b : batches_) if (b->from == from && b->root == root) return b.get();
  return nullptr;
}
Partials::Batch &Partials::keepBatch(const std::string &from, const std::string &root, const std::function<void(Batch &)> &set) {
  Batch *b = batch(from, root);
  if (!b) batches_.push_back(std::make_unique<Batch>()), b = batches_.back().get();
  set(*b);
  b->from = from, b->root = root, b->at = on_.now();
  later();
  return *b;
}
void Partials::dropBatch(const std::string &from, const std::string &root) {
  const auto x = std::find_if(batches_.begin(), batches_.end(), [&](const auto &b) { return b->from == from && b->root == root; });
  if (x != batches_.end()) batches_.erase(x), later();
}

// ---- one file ----

Partials::Part::Part(Partials &all, EntryPtr e, std::map<int64_t, std::string> have, bool ours) : all_(all), e_(std::move(e)), have_(std::move(have)), ours_(ours) {
  // All of it: the last segment comes again, so that something goes and the end is told as usual.
  const int64_t n = fx2::segCount(e_->size);
  if (int64_t(have_.size()) == n) have_.erase(n - 1);
  all_.busy_.insert(e_->key);
}
std::set<int64_t> Partials::Part::segments() const {
  std::set<int64_t> o;
  for (const auto &[i, h] : have_) o.insert(i);
  return o;
}
int64_t Partials::Part::held() const {
  int64_t n = 0;
  for (const auto &[i, h] : have_) n += segBytes(e_->size, i);
  return n;
}
int64_t Partials::Part::need() const {
  const auto st = all_.find(e_->key) && places::plain(e_->part) ? places::look(e_->part) : places::Stat();
  return st.there ? std::max<int64_t>(0, e_->size - (st.blocks > 0 ? st.blocks * 512 : held())) : e_->size;
}

bool Partials::Part::open(std::string &path, Json &rs) {
  Entry &e = *e_;
  if (!all_.find(e.key)) {
    std::string why = places::create(e.part, "");
    if (why.empty()) {
      e.ino = places::look(e.part).id;
      const Json head{{"v", 1}, {"from", e.from}, {"id", e.id}, {"name", e.name}, {"size", double(e.size)}, {"mtime", double(e.mtime)}, {"seg", double(fx2::segSize(e.size))}, {"final", e.final}, {"at", double(e.at)}};
      why = places::create(e.log, head.text() + "\n");
      if (why.empty()) why = places::resize(e.part, e.size);
      if (!why.empty()) {
        if (places::plain(e.part)) all_.away(e.part);
        if (places::plain(e.log)) all_.away(e.log);
      }
    }
    if (!why.empty()) return fprintf(stderr, "[files] %s: %s\n", e.name.c_str(), why.c_str()), false;
    all_.parts_.push_back(e_);
    all_.ours_.insert(e.key);
  } else if (!places::plain(e.part) || !places::plain(e.log)) return false;
  e.at = all_.on_.now();
  all_.later();
  Json::List have;
  for (const auto &[i, h] : have_) have.push_back(Json::List{double(i), ours_ ? Json(h) : Json()});
  path = e.part;
  rs = Json{{"seg", double(fx2::segSize(e.size))}, {"have", have}, {"log", e.log}};
  return true;
}
void Partials::Part::bad(const std::vector<int> &l) {
  std::string s;
  for (const int i : l) s += "x " + std::to_string(i) + "\n";
  if (!s.empty() && !places::add(e_->log, s).empty()) all_.busy_.erase(e_->key), all_.drop(e_->key);
}
void Partials::Part::let() {
  all_.busy_.erase(e_->key);
  e_->at = all_.on_.now();
  all_.later();
}
void Partials::Part::discard() {
  let();
  all_.drop(e_->key);
}
void Partials::Part::done(const std::string &final) {
  placing = false;
  let();
  all_.done(e_, final);
}

} // namespace td
