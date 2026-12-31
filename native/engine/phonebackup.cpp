// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phonebackup.h"
#include "crypto.h"
#include "disk.h"
#include "jstext.h"
#include "places.h"
#include "posix.h"
#include <filesystem>
#ifdef _WIN32
#include <io.h>
#endif

namespace td {

namespace {
constexpr int kPage = 500, kPages = 400; // items asked for at once; 200,000 an album at most
constexpr int kAnswerMs = 30000, kFileMs = 120000, kBusyMs = 2000, kGapMs = 60000;
constexpr int kSaveEvery = 20;
constexpr double kAgainMs = 6 * 3600000.0; // a file that failed: not asked for again before
constexpr int64_t kDayMs = 24 * 3600000;
constexpr double kMostContacts = 100000, kFewer = 0.8; // under this much of the last backup, the older copy is kept

Json object() { return Json(std::initializer_list<std::pair<std::string, Json>>{}); }
std::string text(const Json &v, size_t n) { return js::cut(v.s(), n); }
bool isKey(const std::string &s) {
  return !s.empty() && s.size() <= 80 && std::all_of(s.begin(), s.end(), [](char c) { return isalnum(uint8_t(c)) || (c && strchr("/_:.-", c)); });
}
std::string noCtl(std::string s, char to) {
  for (char &c : s) if (uint8_t(c) < 32 || strchr("<>:\"/\\|?*", c)) c = to;
  return s;
}
void noDots(std::string &s) { s.erase(s.find_last_not_of(". ") + 1); }
bool dots(const std::string &s) { return s.find_first_not_of('.') == s.npos; }
bool device(const std::string &s) { // con, com1…
  const std::string n = js::lower(s);
  return n == "con" || n == "prn" || n == "aux" || n == "nul" || (n.size() == 4 && (!n.compare(0, 3, "com") || !n.compare(0, 3, "lpt")) && isdigit(uint8_t(n[3])));
}
std::string letters(const std::string &s, size_t n) { // whole ones, not JavaScript's halves
  size_t k = 0;
  for (; n && k < s.size(); n--) js::letter(s, k);
  return s.substr(0, k);
}
std::string folderName(const std::string &s, const char *other) {
  std::string n = noCtl(s, ' ');
  noDots(n);
  n = places::capName(letters(js::flat(n), 80), 240);
  return n.empty() || dots(n) || device(n) ? other : n;
}
std::string fileName(const Json &v) {
  std::string n = js::cut(js::trim(noCtl(js::orNone(v), '_')), 10000);
  if (dots(n)) return "";
  return places::capName(device(n.substr(0, n.find('.'))) ? "_" + n : n);
}
std::string contactsName(const std::string &s) {
  std::string n = js::flat(noCtl(letters(js::cut(s, 400), 80), ' '));
  noDots(n);
  n = dots(n) ? "" : places::capName(js::trim(n), 180);
  return n.empty() ? "Phone" : n;
}
std::string resolved(const std::string &p) {
  std::string s = std::filesystem::u8path(p).lexically_normal().u8string();
  while (s.size() > 1 && (s.back() == '/' || s.back() == '\\') && s[s.size() - 2] != ':') s.pop_back();
  return s;
}
constexpr char kSlash = char(std::filesystem::path::preferred_separator);
std::string below(const std::string &root, const std::string &file) { // path.relative; "": it isn't in there
  std::string r = resolved(root);
  const std::string f = resolved(file);
  if (r.back() != kSlash) r += kSlash;
  return f.size() > r.size() && !f.compare(0, r.size(), r) ? f.substr(r.size()) : "";
}
double sizeOf(const std::string &p) { // of what a link points to
  std::error_code e;
  const auto f = std::filesystem::u8path(p);
  if (!std::filesystem::is_regular_file(f, e)) return -1;
  const auto n = std::filesystem::file_size(f, e);
  return e ? -1 : double(n);
}
bool hasIn(const std::string &file, const char *what) { return places::read(file).find(what) != std::string::npos; }
std::string id(const std::optional<PhoneHub::Peer> &p) { return p ? js::cut(p->id, 64) : ""; }
} // namespace

// ---- photos ----

PhotoBackup::PhotoBackup(Clock &clock, Loop *loop, Hooks h) : clock_(clock), h_(std::move(h)), disk_(loop) {
  if (!Json::parse(places::read(h_.file), data_) || data_.kind() != Json::Object || data_["phones"].kind() != Json::Object) data_ = Json{{"phones", object()}};
}
PhotoBackup::~PhotoBackup() {
  clock_.cancel(later_);
  for (const auto &x : waits_) clock_.cancel(x.second.timer);
  if (dirty_) save();
}
bool PhotoBackup::on(const std::string &file) { return hasIn(file, "\"on\":true"); }

std::string PhotoBackup::phone() const { return id(h_.peer()); }

void PhotoBackup::Phone::put(const std::string &key, std::string path, std::string album, double size) {
  Done &d = done[key];
  if (!d.n) d.n = ++n;
  d.path = std::move(path), d.album = std::move(album), d.size = size;
}
std::vector<const std::pair<const std::string, PhotoBackup::Done> *> PhotoBackup::Phone::inOrder() const {
  std::vector<const std::pair<const std::string, Done> *> l;
  for (const auto &x : done) l.push_back(&x);
  std::sort(l.begin(), l.end(), [](const auto *a, const auto *b) { return a->second.n < b->second.n; });
  return l;
}

PhotoBackup::Phone *PhotoBackup::its(const std::string &id) const {
  if (id.empty()) return nullptr;
  auto x = phones_.find(id);
  if (x == phones_.end()) {
    Phone p;
    p.its = data_["phones"][id].kind() == Json::Object ? data_["phones"][id] : object();
    Json &c = p.its;
    for (const auto &[k, v] : c["done"].map()) if (js::truthy(v)) p.put(k, v["p"].s(), v["a"].s(), v["s"].num(-1));
    for (const auto &[k, v] : c["failed"].map()) if (js::truthy(v)) p.failed[k] = js::number(v);
    c.erase("done"), c.erase("failed");
    for (const char *k : {"on", "videos", "deletes"}) if (c[k].kind() != Json::Bool) c.set(k, false);
    if (c["albums"].kind() != Json::Object) c.set("albums", object());
    if (c["folder"].kind() != Json::String) c.set("folder", "");
    x = phones_.emplace(id, std::move(p)).first;
  }
  if (const auto p = h_.peer(); td::id(p) == id && !p->name.empty()) x->second.its.set("name", js::cut(p->name, 100));
  return &x->second;
}
std::string PhotoBackup::folder(const Json &c, const std::string &pictures) {
  const std::string &own = c["folder"].s();
  if (!own.empty() && places::absolute(own)) return own;
  return places::join(places::join(pictures, "TwinDesk"), folderName(js::orNone(c["name"]), "Phone"));
}
bool PhotoBackup::can() const { return h_.peer() && !h_.ble() && h_.can(); }

void PhotoBackup::save() {
  dirty_ = 0;
  // Turned into text there: it may be tens of thousands of photos.
  disk_.run([file = h_.file, data = data_, phones = phones_, log = safe(h_.log)]() -> std::function<void()> {
    const auto name = [](const std::string &k, bool first) { return (first ? "" : ",") + Json(k).text() + ":"; };
    std::string l;
    const auto add = [&](const std::string &id, const Phone &p) {
      l += name(id, l.empty()) + p.its.text();
      l.back() = ',', l += "\"done\":{";
      for (const auto *x : p.inOrder()) l += name(x->first, l.back() == '{') + Json{{"p", x->second.path}, {"s", x->second.size}, {"a", x->second.album}}.text();
      l += "},\"failed\":{";
      for (auto x = p.failed.begin(); x != p.failed.end(); ++x) l += name(x->first, x == p.failed.begin()) + Json(x->second).text();
      l += "}}";
    };
    for (const auto &[id, p] : data["phones"].map()) if (!phones.count(id)) l += name(id, l.empty()) + p.text();
    for (const auto &[id, p] : phones) add(id, p);
    std::string out = "{\"phones\":{" + l + "}";
    for (const auto &[k, v] : data.map()) if (k != "phones") out += name(k, false) + v.text();
    std::string e = places::folder(places::dir(file));
    if (e.empty()) e = places::write(file, out + "}");
    return e.empty() ? std::function<void()>() : [log, e] { log("[backup] save: " + e); };
  });
}

void PhotoBackup::act(const Json &r) {
  const std::string who = phone();
  Phone *p = its(who);
  if (!p || r.kind() != Json::Object) return;
  const Json &a = r["a"];
  const auto again = [this](Phone &x) { // another folder: what's there is looked at again
    x.done.clear();
    save();
    h_.change();
    if (x.its["on"].yes()) kick(true);
  };
  if (a.is("set")) {
    for (const char *k : {"on", "videos", "deletes"}) if (r[k].kind() == Json::Bool) p->its.set(k, r[k]);
    if (r["albums"].kind() == Json::Object) {
      Json l = object();
      size_t n = 0;
      for (const auto &[id, name] : r["albums"].map()) {
        if (n++ == 200) break;
        if (isKey(id)) l.set(id, text(name, 100).empty() ? id : text(name, 100));
      }
      p->its.set("albums", l);
    }
    save();
    h_.policy();
    h_.change();
    if (p->its["on"].yes()) kick(true);
  } else if (a.is("folder")) {
    if (h_.choose) h_.choose(safe([this, who, again](const std::string &dir) {
      if (dir.empty() || !places::absolute(dir)) return;
      Phone &x = *its(who);
      x.its.set("folder", dir);
      again(x);
    }));
  } else if (a.is("default")) p->its.set("folder", ""), again(*p);
  else if (a.is("show")) {
    disk_.run([dir = folder(p->its, h_.pictures), show = safe(h_.reveal ? h_.reveal : [](const std::string &) {})] {
      places::folder(dir);
      return [show, dir] { show(dir); };
    });
  } else if (a.is("now")) p->failed.clear(), kick(true);
}

bool PhotoBackup::wanted() const {
  const std::string who = phone();
  if (who.empty() || (!phones_.count(who) && data_["phones"][who].kind() != Json::Object)) return false;
  const Json &c = its(who)->its;
  return c["on"].yes() && !c["albums"].map().empty();
}

Json PhotoBackup::view() const {
  const std::string who = phone();
  const Phone *p = its(who);
  if (!p) return {};
  const auto at = status_.find(who);
  const Json s = at == status_.end() ? Json{{"state", "idle"}} : at->second;
  const Json &c = p->its;
  return Json{{"can", can()}, {"ble", h_.ble()}, {"on", c["on"]}, {"videos", c["videos"]}, {"deletes", c["deletes"]}, {"albums", c["albums"]}, {"folder", folder(c, h_.pictures)},
      {"custom", !c["folder"].s().empty()}, {"done", p->done.size()}, {"state", s["state"]}, {"left", s["left"].num()}, {"error", s["error"].s()}, {"last", js::truthy(c["last"]) ? c["last"] : Json(0)}};
}

void PhotoBackup::answer(const Json &m) {
  const Json &t = m["t"];
  if (t.is("media.changed")) kick(false);
  else if (t.is("media.index")) resolve("index:" + text(m["album"], 80) + ":" + text(m["before"], 80), m);
  else if (t.is("media.has")) resolve("has", m);
  else if (t.is("media.backup") && m["ok"].kind() == Json::Bool && !m["ok"].yes()) resolve("batch:" + text(m["batch"], 64), Json{{"ok", false}, {"gone", js::truthy(m["gone"])}});
}
void PhotoBackup::wait(const std::string &key, double ms, std::function<void(const Json &)> fn) {
  if (const auto x = waits_.find(key); x != waits_.end()) clock_.cancel(x->second.timer);
  waits_[key] = {clock_.after(int(std::min(ms, 2e9)), [this, key] { resolve(key, Json()); }), std::move(fn)};
}
void PhotoBackup::resolve(const std::string &key, const Json &v) {
  const auto x = waits_.find(key);
  if (x == waits_.end()) return;
  const auto w = std::move(x->second);
  waits_.erase(x);
  clock_.cancel(w.timer);
  w.done(v);
}

// The phone connected, a setting changed, or its library did: a pass, now or once the one that runs ends. now false: a minute after the
// last at the soonest, as a phone says so often while photos are taken.
void PhotoBackup::kick(bool now) {
  if (gone_ || !wanted() || !can()) return;
  if (running_) return void(again_ = true);
  const int64_t gap = last_ + kGapMs - clock_.now();
  if (!now && gap > 0) {
    if (!later_) later_ = clock_.after(int(std::min<int64_t>(gap, INT32_MAX)), [this] { later_ = 0, kick(true); });
    return;
  }
  running_ = true;
  const auto p = std::make_shared<Pass>();
  p->id = phone();
  const Json &c = its(p->id)->its;
  p->root = folder(c, h_.pictures);
  for (const auto &[id, name] : c["albums"].map()) p->albums.emplace_back(id, js::orNone(name));
  set(p->id, "looking");
  list(p);
}
// The phone went: what waits gives up.
void PhotoBackup::stop() {
  if (later_) clock_.cancel(later_), later_ = 0;
  stops_++, gone_ = true;
  std::vector<std::string> keys;
  for (const auto &x : waits_) keys.push_back(x.first);
  for (const auto &k : keys) resolve(k, Json());
  gone_ = false;
}
void PhotoBackup::finish() {
  running_ = false;
  last_ = clock_.now();
  if (dirty_) save();
  if (std::exchange(again_, false)) kick(false);
}
void PhotoBackup::set(const std::string &id, const char *state, size_t left, const char *error) {
  status_[id] = Json{{"state", state}, {"left", left}, {"error", error}};
  h_.change();
}

// ---- a pass: what's in the albums, a page at a time ----

void PhotoBackup::list(const P &p) {
  if (p->album == p->albums.size()) {
    std::reverse(p->todo.begin(), p->todo.end()); // oldest first, so a folder fills in the order they were taken
    return copy(p);
  }
  if (!live(p->id)) return set(p->id, "waiting"), finish();
  const std::string &album = p->albums[p->album].first;
  wait("index:" + album + ":" + p->before, kAnswerMs, [this, p](const Json &m) { listed(p, m); });
  h_.send(Json{{"t", "media.index"}, {"album", album}, {"before", p->before}, {"n", kPage}, {"videos", its(p->id)->its["videos"]}});
}
void PhotoBackup::listed(const P &p, const Json &m) {
  const auto &[album, name] = p->albums[p->album];
  const Phone &c = *its(p->id);
  if (!js::truthy(m)) p->whole = false;
  for (const auto &x : m["items"].list()) {
    const std::string &key = x["key"].s();
    if (!isKey(key) || x["id"].kind() != Json::String || (js::truthy(x["video"]) && !c.its["videos"].yes())) continue;
    p->seen.insert(key);
    if (c.done.count(key)) continue;
    if (const auto f = c.failed.find(key); f != c.failed.end() && f->second && double(clock_.now()) - f->second < kAgainMs) continue;
    p->todo.push_back({key, text(x["id"], 40), fileName(x["name"]), album, places::join(resolved(p->root), folderName(name, "Album")), js::number(x["size"])});
  }
  const std::string next = text(m["next"], 80);
  if (js::truthy(m["more"]) && !m["items"].list().empty() && !next.empty() && next != p->before && ++p->page < kPages) p->before = next;
  else p->album++, p->page = 0, p->before.clear();
  list(p);
}

// ---- then each that isn't here yet ----

void PhotoBackup::copy(const P &p) {
  if (p->at >= p->todo.size()) return copied(p);
  const size_t left = p->todo.size() - p->at;
  if (!live(p->id) || !its(p->id)->its["on"].yes()) return set(p->id, "waiting", left), finish();
  set(p->id, "copying", left);
  // Already here (a backup whose list was lost, or the same folder chosen again): the same name and size.
  disk_.run([p, on = safe([this, p](size_t n) {
    Phone &c = *its(p->id);
    for (; n; n--, p->at++, dirty_++) {
      const Item &it = p->todo[p->at];
      c.put(it.key, below(p->root, places::join(it.dir, it.name)), it.album, it.size);
    }
    if (p->at >= p->todo.size()) return copied(p);
    set(p->id, "copying", p->todo.size() - p->at);
    fetch(p);
  })] {
    size_t n = 0;
    for (size_t k = p->at; k < p->todo.size(); k++, n++) {
      const Item &it = p->todo[k];
      if (it.name.empty() || it.size <= 0 || sizeOf(places::join(it.dir, it.name)) != it.size) break;
    }
    return [on, n] { on(n); };
  });
}
void PhotoBackup::fetch(const P &p) {
  // The person's own files go first.
  if (h_.busy() && live(p->id)) return void(clock_.after(kBusyMs, safe([this, p] { fetch(p); })));
  const std::string batch = h_.uuid();
  const auto on = safe([this, p, batch, was = stops_](bool ok) { // not inside the other: MSVC breaks down over it
    if (!ok) return set(p->id, "error", 0, "folder"), finish();
    const Item &it = p->todo[p->at];
    h_.expect(batch, it.dir, safe([this, batch](bool ok, const std::vector<std::string> &placed) { resolve("batch:" + batch, Json{{"ok", ok}, {"file", placed.empty() ? "" : placed[0]}}); }));
    wait("batch:" + batch, kFileMs + std::ceil(it.size / 1048576) * 2000, [this, p](const Json &r) { got(p, r); });
    h_.send(Json{{"t", "media.backup"}, {"id", it.id}, {"batch", batch}});
    if (was != stops_) resolve("batch:" + batch, Json()); // it went meanwhile
  });
  disk_.run([dir = p->todo[p->at].dir, on] {
    const bool ok = places::folder(dir).empty();
    return [on, ok] { on(ok); };
  });
}
void PhotoBackup::got(const P &p, const Json &r) {
  const Item &it = p->todo[p->at];
  const std::string &file = r["file"].s();
  const auto next = [this, p] {
    p->at++;
    if (++dirty_ >= kSaveEvery) save();
    copy(p);
  };
  if (r["ok"].yes() && !file.empty()) {
    disk_.run([file, on = safe([this, p, file, next](double size) {
      Phone &c = *its(p->id);
      const Item &it = p->todo[p->at];
      c.put(it.key, below(p->root, file), it.album, size);
      c.failed.erase(it.key);
      next();
    })] {
      const double size = sizeOf(file);
      return [on, size] { on(size); };
    });
  } else if (r["gone"].yes()) p->seen.erase(it.key), next(); // removed on the phone meanwhile
  else {
    its(p->id)->failed[it.key] = double(clock_.now());
    if (!js::truthy(r)) return copied(p); // no answer: the link is slow or gone, the next pass goes on
    next();
  }
}

// ---- then what went from the phone, if that's wanted ----

// Backed-up items of the picked albums that weren't in them: gone from the phone if it says so (one moved to another album is still there). To
// the Trash when the file is still the one put there, of the same size.
void PhotoBackup::copied(const P &p) {
  const Phone &c = *its(p->id);
  if (p->whole && c.its["deletes"].yes() && live(p->id)) {
    for (const auto *x : c.inOrder()) if (c.its["albums"].has(x->second.album) && !p->seen.count(x->first)) p->missing.push_back(x->first);
  }
  remove(p, 0);
}
void PhotoBackup::remove(const P &p, size_t at) {
  if (at >= p->missing.size() || !live(p->id)) return idle(p);
  const size_t to = std::min(at + 300, p->missing.size());
  Json keys = Json::List{};
  for (size_t k = at; k < to; k++) keys.push(p->missing[k]);
  wait("has", kAnswerMs, [this, p, at, to](const Json &m) {
    if (m["keys"].kind() != Json::Array) return idle(p); // an older phone, or no answer: nothing is removed
    std::set<std::string> still;
    for (const auto &k : m["keys"].list()) if (k.kind() == Json::String) still.insert(k.s());
    std::vector<std::string> gone;
    for (size_t k = to; k > at; k--) if (!still.count(p->missing[k - 1])) gone.push_back(p->missing[k - 1]);
    p->at = to;
    trash(p, std::move(gone));
  });
  h_.send(Json{{"t", "media.has"}, {"keys", keys}});
}
void PhotoBackup::trash(const P &p, std::vector<std::string> keys) { // the last one first
  if (keys.empty()) return remove(p, p->at);
  Phone &c = *its(p->id);
  const auto x = c.done.find(keys.back());
  keys.pop_back();
  if (x == c.done.end()) return trash(p, std::move(keys));
  const Done d = x->second;
  c.done.erase(x), dirty_++;
  const std::string file = resolved(places::absolute(d.path) ? d.path : places::join(p->root, d.path));
  if (below(p->root, file).empty() || d.size < 0 || !h_.trash) return trash(p, std::move(keys)); // never outside the backup's folder
  // Written out, and in two halves: MSVC falls over lambdas that hold one another.
  const std::weak_ptr<bool> alive = alive_;
  const double size = d.size;
  disk_.run([this, alive, p, keys, file, size]() -> std::function<void()> {
    const bool same = sizeOf(file) == size;
    return [this, alive, p, keys, file, same] { if (!alive.expired()) clean(p, keys, file, same); };
  });
}
void PhotoBackup::clean(const P &p, std::vector<std::string> keys, const std::string &file, bool same) { // file goes if it's the same; then the others
  if (!same) return trash(p, std::move(keys));
  h_.trash(file, [this, alive = std::weak_ptr<bool>(alive_), p, keys, file](const std::string &error) {
    if (alive.expired()) return;
    if (!error.empty()) h_.log("[backup] trash " + file + ": " + error);
    trash(p, keys);
  });
}
void PhotoBackup::idle(const P &p) {
  its(p->id)->its.set("last", double(clock_.now()));
  dirty_++;
  set(p->id, "idle");
  finish();
}

// ---- contacts ----

struct ContactsBackup::Run {
  std::string id, file, part, stamp, known; // known: the last one's stamp, when nothing may have changed
  double count = 0, after = 0;
  int stops = 0;
  Result done;
};

namespace {
constexpr const char *kAway = "The phone went away", *kUnfinished = "The backup didn’t finish";
const char *why(const Json &error) {
  if (error.is("off")) return "Allow it on the phone first: TwinDesk › General › Connections › Contacts backup";
  if (error.is("permission")) return "Allow Contacts for TwinDesk on the phone";
  if (error.is("bluetooth")) return "Connect over Wi-Fi or USB: contacts aren’t backed up over Bluetooth";
  if (error.is("away")) return "Your phone isn’t near this computer";
  return "The phone couldn’t read its contacts";
}
std::string failed(const std::error_code &e, const char *call, const std::string &file) { return e ? fileError(e.default_error_condition().value(), call, file) : ""; }
std::string flush(const std::string &file) { // to the disk itself
  const int fd = file::open(file.c_str(), file::kBoth);
  if (fd < 0) return fileError(errno, "open", file);
#ifdef _WIN32
  const int e = _commit(fd) == 0 ? 0 : errno;
#else
  const int e = fsync(fd) == 0 ? 0 : errno;
#endif
  file::close(fd);
  return e ? fileError(e, "fsync") : "";
}
// The larger copy from before stays, named by its day and how many it has.
std::string keepOld(const std::string &file, int had, std::string &kept) {
  const std::time_t t = std::time_t(places::look(file).mtime / 1000);
  char day[16] = "";
  std::tm u{};
#ifdef _WIN32
  gmtime_s(&u, &t);
#else
  gmtime_r(&t, &u);
#endif
  std::strftime(day, sizeof day, "%Y-%m-%d", &u);
  const std::string base = js::lower(places::ext(file)) == ".vcf" ? file.substr(0, file.size() - 4) : file, to = base + " " + day + " (" + std::to_string(had) + ")";
  kept = to + ".vcf";
  for (int i = 2; places::taken(kept); i++) kept = to + " " + std::to_string(i) + ".vcf";
  std::error_code e;
  std::filesystem::copy_file(std::filesystem::u8path(file), std::filesystem::u8path(kept), e);
  return failed(e, "copyfile", file);
}
} // namespace

ContactsBackup::ContactsBackup(Clock &clock, Loop *loop, Hooks h) : clock_(clock), h_(std::move(h)), disk_(loop) {
  if (!Json::parse(places::read(h_.file), data_) || data_["phones"].kind() != Json::Object) data_ = Json{{"phones", object()}};
}
ContactsBackup::~ContactsBackup() {
  clock_.cancel(timer_), clock_.cancel(late_);
  if (now_) disk_.run([r = now_]() -> std::function<void()> {
    if (!r->part.empty()) places::remove(r->part);
    return nullptr;
  });
}
bool ContactsBackup::on(const std::string &file) { return hasIn(file, "\"auto\":true"); }
std::string ContactsBackup::phone() const { return id(h_.peer()); }

Json *ContactsBackup::its() const {
  const auto p = h_.peer();
  if (id(p).empty()) return nullptr;
  Json &c = data_.ref("phones").ref(id(p));
  if (c.kind() != Json::Object) c = object();
  const std::string name = js::cut(p->name, 100);
  c.set("name", name.empty() ? js::truthy(c["name"]) ? c["name"] : Json("") : Json(name));
  return &c;
}
void ContactsBackup::save() {
  disk_.run([file = h_.file, text = data_.text(), log = safe(h_.log)]() -> std::function<void()> {
    std::string e = places::folder(places::dir(file));
    if (e.empty()) e = places::write(file, text);
    return e.empty() ? std::function<void()>() : [log, e] { log("[contacts] save: " + e); };
  });
}

// Two phones of the same name: the second gets a number. Names that differ only in case are one file on Windows and a Mac, so they
// are the same here too.
std::string ContactsBackup::file(const Json &c) const {
  const std::string &own = c["folder"].s(), &had = c["last"]["file"].s();
  const std::string dir = !own.empty() && places::absolute(own) ? own : places::join(h_.documents, "TwinDesk");
  std::set<std::string> taken;
  for (const auto &x : data_["phones"].map()) if (&x.second != &c && !x.second["last"]["file"].s().empty()) taken.insert(js::lower(x.second["last"]["file"].s()));
  const auto free = [&](const std::string &f) {
    if (taken.count(js::lower(f))) return false;
#ifdef __APPLE__ // so are names whose accents are written another way
    if (const std::string at = places::look(f).id; !at.empty()) for (const auto &x : data_["phones"].map()) {
      if (&x.second != &c && !x.second["last"]["file"].s().empty() && places::look(x.second["last"]["file"].s()).id == at) return false;
    }
#endif
    return true;
  };
  if (!had.empty() && places::dir(had) == dir && free(had)) return had;
  const std::string name = contactsName(c["name"].s()) + " contacts";
  for (int i = 1;; i++) if (const std::string f = places::join(resolved(dir), name + (i > 1 ? " " + std::to_string(i) : "") + ".vcf"); free(f)) return f;
}

std::string ContactsBackup::cant() const { // "": it can be done now
  const auto p = h_.peer();
  if (!p) return "Connect the phone first";
  if (p->os == "ios") return "Contacts backup needs an Android phone";
  const Json st = h_.state();
  if (!js::truthy(st)) return "TwinDesk on the phone needs an update for this";
  if (!js::truthy(st["on"])) return why("off");
  if (!st["perm"].is("ok")) return why("permission");
  return h_.ble() ? why("bluetooth") : "";
}

void ContactsBackup::act(const Json &r) {
  Json *c = its();
  const Json &a = r["a"];
  if (a.is("now")) return run(false, nullptr);
  if (!c) return;
  if (a.is("auto")) {
    c->set("auto", r["on"].yes());
    save();
    kick();
    h_.change();
  } else if (a.is("folder") && h_.choose) {
    h_.choose(safe([this, who = phone()](const std::string &dir) {
      if (dir.empty()) return;
      data_.ref("phones").ref(who).set("folder", dir);
      save();
      h_.change();
    }));
  } else if (a.is("reveal") && h_.reveal && !(*c)["last"]["file"].s().empty()) h_.reveal((*c)["last"]["file"].s());
}

// The phone connected, said what it allows, or the daily one was switched: due now? Else one timer until it is. Once a day at most, one
// that failed too.
void ContactsBackup::kick(bool) {
  clock_.cancel(std::exchange(timer_, 0));
  Json *c = gone_ ? nullptr : its();
  if (!c || !js::truthy((*c)["auto"]) || js::truthy(running_) || !cant().empty()) return;
  const double now = double(clock_.now());
  const auto since = [&](const Json &t) { const double d = now - js::number(t); return d < 0 ? INFINITY : d; }; // a clock set back: due
  const double ago = std::min(since((*c)["last"]["at"]), since((*c)["tried"]));
  if (ago < double(kDayMs)) return void(timer_ = clock_.after(int(double(kDayMs) - ago + 1000), [this] { timer_ = 0, kick(); }));
  c->set("tried", now);
  save();
  run(true, [this](const Json &) { kick(); });
}
void ContactsBackup::stop() {
  clock_.cancel(std::exchange(timer_, 0));
  stops_++, gone_ = true;
  if (const auto fn = std::exchange(answer_, nullptr)) clock_.cancel(late_), fn(nullptr, kAway);
  gone_ = false;
}
void ContactsBackup::answer(const Json &m) {
  if (!answer_ || !m["ref"].is(ref_)) return;
  clock_.cancel(late_);
  std::exchange(answer_, nullptr)(&m, "");
}

void ContactsBackup::run(bool daily, Result done) {
  const auto no = [&](const std::string &e) { if (done) done(Json{{"ok", false}, {"error", e}}); };
  if (js::truthy(running_)) return no("A backup is already under way");
  if (const std::string e = cant(); !e.empty()) return error_ = e, h_.change(), no(e);
  const Json &c = *its();
  const auto r = std::make_shared<Run>();
  now_ = r, r->id = phone(), r->stops = stops_, r->done = std::move(done);
  running_ = Json{{"done", 0}, {"total", 0}};
  error_.clear();
  h_.change();
  r->file = file(c);
  const std::string stamp = daily ? js::orNone(c["last"]["stamp"]) : "";
  disk_.run([r, stamp, had = c["last"]["count"].num(-1), on = safe([this, r](const std::string &e) { e.empty() ? ask(r) : fail(r, e); })] {
    const std::string part = r->file + "." + randomHex(4) + ".tmp";
    std::string e = places::folder(places::dir(r->file));
    if (e.empty()) e = places::create(part, "");
    if (e.empty()) {
      r->part = part;
      std::error_code x;
      std::filesystem::permissions(std::filesystem::u8path(part), std::filesystem::perms::owner_read | std::filesystem::perms::owner_write, x); // the person's alone
      if (!stamp.empty() && vcard::count(places::read(r->file)) == had) r->known = stamp;
    }
    return [on, e] { on(e); };
  });
}
void ContactsBackup::ask(const R &r) {
  if (r->stops != stops_) return fail(r, kAway);
  ref_ = h_.ref();
  Json m{{"t", "contacts.dump"}, {"ref", ref_}, {"after", r->after}};
  if (!r->known.empty() && !r->after) m.set("stamp", r->known);
  late_ = clock_.after(60000, [this] { if (const auto fn = std::exchange(answer_, nullptr)) fn(nullptr, "The phone didn’t answer"); });
  answer_ = [this, r](const Json *a, const std::string &e) { a ? page(r, *a) : fail(r, e); };
  h_.send(m);
}
void ContactsBackup::page(const R &r, const Json &a) {
  if (phone() != r->id) return fail(r, kAway); // another phone's never join this file
  if (js::truthy(a["error"])) return fail(r, why(a["error"]));
  if (a["same"].yes() && !r->known.empty() && !r->after) {
    Json &last = its()->ref("last");
    last.set("at", double(clock_.now()));
    save();
    return over(r, Json{{"ok", true}, {"count", last["count"]}, {"file", r->file}, {"kept", ""}, {"same", true}});
  }
  if (!r->after) r->stamp = text(a["stamp"], 60);
  Json::List items;
  for (const auto &x : a["items"].list()) if (x.kind() == Json::Object || x.kind() == Json::Array) items.push_back(x);
  const size_t n = items.size();
  const double next = js::number(a["next"]), total = js::number(a["total"]);
  const bool end = a["done"].yes();
  disk_.run([r, items = std::move(items), on = safe([this, r, n, next, total, end](const std::string &e) {
    if (!e.empty()) return fail(r, e);
    r->count += double(n);
    running_ = Json{{"done", r->count}, {"total", std::max({r->count, total, running_["total"].num()})}};
    h_.change();
    if (end) return whole(r);
    if (!n || next <= r->after || r->count > kMostContacts) return fail(r, kUnfinished); // no way on
    r->after = next;
    ask(r);
  })] {
    std::string cards;
    for (const auto &x : items) cards += vcard::card(x);
    const std::string e = cards.empty() ? "" : places::add(r->part, cards);
    return [on, e] { on(e); };
  });
}
void ContactsBackup::whole(const R &r) {
  if (!r->count) return fail(r, "No contacts came from the phone. The last backup is as it was");
  if (r->count < running_["total"].num() * 0.9) return fail(r, kUnfinished); // said more than it sent
  disk_.run([r, on = safe([this, r](const std::string &e, const std::string &kept) {
    if (!e.empty()) return fail(r, e);
    Json &c = data_.ref("phones").ref(r->id);
    c.set("last", Json{{"at", double(clock_.now())}, {"count", r->count}, {"file", r->file}, {"kept", kept}, {"stamp", r->stamp}});
    save();
    over(r, Json{{"ok", true}, {"count", r->count}, {"file", r->file}, {"kept", kept}});
  })] {
    std::string kept, e = flush(r->part);
    const int had = vcard::count(places::read(r->file));
    if (e.empty() && had && r->count < had * kFewer) e = keepOld(r->file, had, kept);
    if (e.empty()) {
      std::error_code x;
      std::filesystem::rename(std::filesystem::u8path(r->part), std::filesystem::u8path(r->file), x);
      e = failed(x, "rename", r->part);
      if (e.empty()) r->part.clear();
    }
    return [on, e, kept] { on(e, kept); };
  });
}
void ContactsBackup::fail(const R &r, const std::string &e) {
  error_ = e;
  over(r, Json{{"ok", false}, {"error", e}});
}
void ContactsBackup::over(const R &r, const Json &result) {
  now_ = nullptr;
  disk_.run([r]() -> std::function<void()> {
    if (!r->part.empty()) places::remove(r->part);
    return nullptr;
  });
  running_ = Json();
  h_.change();
  if (r->done) r->done(result);
}

Json ContactsBackup::view() const {
  const Json *c = its();
  const Json last = c ? (*c)["last"] : Json();
  return Json{{"loaded", true}, {"auto", c && js::truthy((*c)["auto"])}, {"running", running_}, {"error", error_}, {"cant", cant()}, {"folder", c ? places::dir(file(*c)) : ""},
      {"last", js::truthy(last) ? Json{{"at", last["at"]}, {"count", last["count"]}, {"file", places::base(last["file"].s())}, {"kept", places::base(last["kept"].s())}} : Json()}};
}

} // namespace td
