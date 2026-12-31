// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "phoneout.h"
#include "crypto.h"
#include "imgsize.h"
#include "jspath.h"
#include "jstext.h"
#include "places.h"
#include <cmath>
#ifdef _WIN32
#include <process.h>
#else
#include <unistd.h>
#endif

namespace td {

using jspath::below, jspath::exists, jspath::resolved;
using namespace phoneout;

namespace {
constexpr int64_t kOldMs = 24 * 3600000;
} // namespace

// ---- for both ----

void phoneout::remove(const std::string &dir) {
  std::error_code e; // in use: the next sweep's
  if (!dir.empty()) std::filesystem::remove_all(std::filesystem::u8path(dir), e);
}
std::string phoneout::runDir(const std::string &root) {
  if (!places::folder(root).empty()) return "";
#ifdef _WIN32
  const int pid = _getpid();
#else
  const int pid = int(getpid());
#endif
  for (int k = 0; k < 20; k++) {
    const std::string d = places::join(root, std::to_string(pid) + "-" + randomHex(3));
    std::error_code e;
    if (std::filesystem::create_directory(std::filesystem::u8path(d), e)) return d;
    if (e) return "";
  }
  return "";
}
bool phoneout::newDir(const std::string &d) {
  std::error_code e;
  return std::filesystem::create_directory(std::filesystem::u8path(d), e);
}
bool phoneout::ending(const std::string &name, std::initializer_list<const char *> l) {
  const size_t at = name.rfind('.');
  if (at == name.npos) return false;
  std::string x = name.substr(at + 1);
  for (char &c : x) c = c >= 'A' && c <= 'Z' ? char(c + 32) : c;
  return std::any_of(l.begin(), l.end(), [&](const char *y) { return x == y; });
}
std::string phoneout::batchOf(const Json &m) { return m["t"].is("media.backup") ? m["batch"].s() : m["t"].is("fs.done") ? m["ref"].s() : ""; }
bool phoneout::refused(const Json &m) { return m["ok"].kind() == Json::Bool && !m["ok"].yes(); }

std::string phoneout::safeName(const std::string &name) {
  std::string s;
  for (size_t k = name.find_last_of("/\\") + 1; k < name.size();) {
    const size_t at = k;
    const uint32_t u = js::letter(name, k);
    if (u < 32 || u == 127 || (u < 127 && strchr("<>:\"|?*", int(u))) || (u >= 0x202a && u <= 0x202e) || (u >= 0x2066 && u <= 0x2069)) s += '_';
    else s.append(name, at, k - at);
  }
  s.erase(s.find_last_not_of(". ") + 1);
  s.erase(0, s.find_first_not_of('.'));
  std::string d = js::lower(s.substr(0, s.find('.')));
  if (d.size() == 4 && isdigit(uint8_t(d[3])) && (!d.compare(0, 3, "com") || !d.compare(0, 3, "lpt"))) d = "con";
  if (d == "con" || d == "prn" || d == "aux" || d == "nul") s = "_" + s;
  s = places::capName(s, 120);
  return s.empty() ? "file" : s;
}

std::string phoneout::thumb(const std::string &u) {
  const bool picture = !u.compare(0, 23, "data:image/jpeg;base64,") || !u.compare(0, 22, "data:image/png;base64,") || !u.compare(0, 23, "data:image/webp;base64,");
  return picture && u.size() < 4000000 && imgsize::urlFits(u, imgsize::kPhoto) ? u : "";
}

void phoneout::sweep(const std::string &root, int64_t now) {
  std::error_code e;
  std::vector<std::filesystem::path> l;
  for (auto i = std::filesystem::directory_iterator(std::filesystem::u8path(root), e); !e && i != std::filesystem::directory_iterator(); i.increment(e)) l.push_back(i->path());
  for (const auto &p : l) {
    const auto s = places::look(p.u8string());
    if (s.there && now - s.mtime > kOldMs) remove(p.u8string());
  }
}

std::string phoneout::url(const std::string &file) { // pathToFileURL
  std::string o = "file://", p = resolved(file);
#ifdef _WIN32
  std::replace(p.begin(), p.end(), '\\', '/');
  if (p.compare(0, 2, "//") == 0) p.erase(0, 2); // \\server\share
  else o += '/';
#endif
  for (const char c : p) {
    if (uint8_t(c) > 32 && uint8_t(c) < 127 && !strchr("\"#%<>?[\\]^`{|}~", c)) o += c;
    else o += '%', o += "0123456789ABCDEF"[uint8_t(c) >> 4], o += "0123456789ABCDEF"[uint8_t(c) & 15];
  }
  return o;
}

// ---- off the pages ----

namespace {
constexpr size_t kMost = 100, kAtOnce = 3; // items in one drag; coming at a time
constexpr int kOutNoAnswerMs = 60000; // a video in iCloud is downloaded by the phone first
constexpr double kKeepBytes = 2e9; // copies past this much go, oldest first, once an app has had time to read them
constexpr int64_t kKeepMs = 5 * 60000;

bool mediaId(const std::string &s) { // /^[a-z]?\d{1,18}$/
  const size_t k = !s.empty() && s[0] >= 'a' && s[0] <= 'z';
  return s.size() > k && s.size() <= k + 18 && s.find_first_not_of("0123456789", k) == s.npos;
}
} // namespace

PhoneOut::PhoneOut(Clock &clock, Loop *loop, Hooks h) : clock_(clock), h_(std::move(h)), disk_(loop) {
  h_.tap([alive = std::weak_ptr<bool>(alive_), this](const Json &m) { return !alive.expired() && answer(m); });
}
PhoneOut::~PhoneOut() {
  clock_.cancel(timer_);
  remove(dir_);
}

void PhoneOut::act(const Json &r) {
  const Json &a = r["a"];
  if (a.is("drag")) drag(r);
  else if (a.is("up")) {
    if (held_) held_->down = false; // what's on its way still comes: the next drag starts at once
  } else if (a.is("play") || a.is("open")) play(r);
  else if (a.is("stop")) want_.reset(), trim();
}

void PhoneOut::say(Json m) {
  m.set("t", "phone.out");
  h_.data(m);
}

PhoneOut::I PhoneOut::find(const std::string &key) const {
  for (const auto &x : items_) if (x->key == key) return x;
  return nullptr;
}

// Why it can't be fetched, for the page to say. "": it can.
std::string PhoneOut::why(const std::string &what, const std::vector<I> &items) const {
  const Json s = h_.state();
  if (!h_.peer() || !js::truthy(s) || !h_.on(what.c_str()) || h_.ble()) return "off";
  if (what == "media") return js::truthy(s["media"]["backup"]) ? "" : "old";
  return js::truthy(s["files"]["one"]) && (js::truthy(s["files"]["folders"]) || std::none_of(items.begin(), items.end(), [](const I &x) { return x->dir; })) ? "" : "old";
}

// What the page named. Its paths and ids are checked as Save's are.
std::vector<PhoneOut::I> PhoneOut::take(const Json &r, size_t most) {
  const std::string what = r["what"].is("files") ? "files" : "media";
  std::vector<I> out;
  size_t n = 0;
  for (const Json &x : r["items"].list()) {
    if (n++ == most) break;
    if (x.kind() != Json::Object && x.kind() != Json::Array) continue;
    auto it = std::make_shared<Item>();
    it->what = what, it->size = std::max(0.0, js::number(x["size"]));
    if (what == "media") {
      it->id = x["id"].s();
      if (!mediaId(it->id)) continue;
      it->name = phoneout::safeName(js::truthy(x["name"]) ? js::str(x["name"]) : "photo");
    } else {
      const auto p = PhoneHub::phonePath(x["path"]);
      if (!p || p->empty()) continue;
      it->path = *p, it->name = phoneout::safeName(*p), it->dir = js::truthy(x["dir"]);
    }
    char b[80];
    snprintf(b, sizeof b, "\n%.17g\n%.17g", it->size, js::number(x["at"]));
    it->key = what + "\n" + (what == "media" ? it->id : it->path) + b;
    it->total = it->size;
    const auto at = std::find_if(items_.begin(), items_.end(), [&](const I &y) { return y->key == it->key; });
    if (at == items_.end()) {
      items_.push_back(it), out.push_back(it);
      continue;
    }
    const I was = *at;
    // A folder's own date says nothing of what's inside it: fetched again each time.
    if (was->state == "wait" || std::find(queue_.begin(), queue_.end(), was) != queue_.end() || (was->state == "ready" && !was->dir && exists(was->file))) {
      out.push_back(was);
      continue;
    }
    if (was->state == "ready") old_.push_back(was);
    *at = it, out.push_back(it);
  }
  return out;
}

void PhoneOut::drag(const Json &r) {
  const auto items = take(r, kMost);
  if (items.empty()) return;
  held_.reset();
  if (const std::string w = why(items[0]->what, items); !w.empty()) return say(Json{{"a", "drag"}, {"state", "failed"}, {"why", w}});
  held_.emplace();
  for (const auto &x : items) held_->keys.push_back(x->key);
  held_->thumb = r["thumb"].s();
  trim(); // an earlier one let go of, still coming: this one first
  fetch(items);
  look();
}

void PhoneOut::look() {
  if (held_) {
    std::vector<I> l;
    for (const auto &k : held_->keys) if (const I x = find(k)) l.push_back(x);
    if (l.size() < held_->keys.size() || std::any_of(l.begin(), l.end(), [](const I &x) { return x->state == "failed"; })) {
      held_.reset();
      say(Json{{"a", "drag"}, {"state", "failed"}});
    } else if (std::all_of(l.begin(), l.end(), [](const I &x) { return x->state == "ready"; })) {
      const Held h = std::move(*held_);
      held_.reset();
      say(Json{{"a", "drag"}, {"state", "ready"}, {"dragging", h.down}});
      if (h.down) {
        std::vector<std::string> files;
        for (const auto &x : l) x->at = clock_.now(), files.push_back(x->file);
        h_.drag(files, thumb(h.thumb));
      }
    } else {
      Json m = sum(l);
      m.set("a", "drag"), m.set("state", "wait"), say(m);
    }
  }
  if (!want_) return;
  const I x = find(want_->key);
  if (x && x->state != "failed" && x->state != "ready") {
    Json m = sum({x});
    m.set("a", want_->a), m.set("id", want_->id), m.set("state", "wait");
    return say(m);
  }
  const Want w = std::move(*want_);
  want_.reset();
  // Open hands only a video to the system, never a program.
  if (!x || x->state == "failed" || (w.a != "play" && !ending(x->file, {"mp4", "m4v", "mov", "3gp", "3g2", "mkv", "webm", "avi", "mts", "m2ts", "ts", "mpg", "mpeg", "wmv"})))
    return say(Json{{"a", w.a}, {"id", w.id}, {"state", "failed"}});
  if (w.a == "play") return say(Json{{"a", "play"}, {"id", w.id}, {"state", "ready"}, {"url", phoneout::url(x->file)}});
  say(Json{{"a", "open"}, {"id", w.id}, {"state", "ready"}});
  h_.open(x->file);
}

Json PhoneOut::sum(const std::vector<I> &l) const {
  double got = 0, total = 0;
  bool known = true;
  for (const auto &x : l) got += x->state == "ready" ? x->total : x->got, total += x->total, known = known && x->total > 0;
  return Json{{"got", got}, {"total", known ? total : 0}};
}

void PhoneOut::play(const Json &r) {
  const auto l = take(r, kMost);
  if (l.empty()) return;
  const I x = l[0];
  const std::string a = r["a"].s();
  const Json id = x->what == "media" ? Json(x->id) : Json();
  if (const std::string w = why(x->what, {x}); !w.empty()) return say(Json{{"a", a}, {"id", id}, {"state", "failed"}, {"why", w}});
  want_ = Want{a, x->key, id};
  trim(); // the video before it, still coming: not wanted any more
  fetch({x});
  look();
}

// Stops what nothing waits for.
void PhoneOut::trim() {
  std::set<std::string> keep;
  if (held_) keep.insert(held_->keys.begin(), held_->keys.end());
  if (want_) keep.insert(want_->key);
  queue_.erase(std::remove_if(queue_.begin(), queue_.end(), [&](const I &x) { return !keep.count(x->key); }), queue_.end());
  for (const auto &x : std::vector<I>(items_)) if (x->state == "wait" && !keep.count(x->key)) stop(x, "");
  next();
}

void PhoneOut::fetch(const std::vector<I> &l) {
  for (const auto &x : l) if ((x->state.empty() || x->state == "failed") && std::find(queue_.begin(), queue_.end(), x) == queue_.end()) x->state = "", queue_.push_back(x);
  next();
}

void PhoneOut::next() {
  while (!queue_.empty() && size_t(std::count_if(items_.begin(), items_.end(), [](const I &x) { return x->state == "wait"; })) < kAtOnce) {
    const I x = queue_.front();
    queue_.erase(queue_.begin());
    ask(x);
  }
}

void PhoneOut::ask(const I &x) {
  x->state = "failed";
  if (!h_.peer()) return;
  room();
  if (dir_.empty()) {
    disk_.run([root = h_.root, now = clock_.now()] { return phoneout::sweep(root, now), nullptr; });
    dir_ = runDir(h_.root);
    if (dir_.empty()) return;
  }
  x->to = places::join(dir_, std::to_string(++n_)); // a folder of its own: two "IMG_1.jpg" both keep their name
  if (!newDir(x->to)) return;
  const std::string batch = h_.uuid();
  x->state = "wait", x->batch = batch, x->got = 0, x->moved = x->at = clock_.now();
  h_.expect(batch, x->to, safe([this, x, batch](bool ok, const std::vector<std::string> &placed) {
    if (x->batch == batch) done(x, ok, placed.empty() ? "" : placed[0]);
  }));
  h_.send(x->what == "media" ? Json{{"t", "media.backup"}, {"id", x->id}, {"batch", batch}} : Json{{"t", "fs.save"}, {"paths", Json::List{x->path}}, {"batch", batch}});
  if (!timer_) timer_ = clock_.after(kTickMs, [this] { tick(); });
}

void PhoneOut::tick() {
  timer_ = 0;
  bool any = false, news = false;
  for (const auto &x : std::vector<I>(items_)) {
    if (x->state != "wait") continue;
    any = true;
    const Json p = h_.progress(x->batch);
    if (p["total"].num() > 0) x->total = p["total"].num();
    if (p && p["got"].num() != x->got) x->got = p["got"].num(), x->moved = clock_.now(), news = true;
    if (clock_.now() - x->moved > (x->got > 0 ? kStalledMs : kOutNoAnswerMs)) stop(x, "failed"), news = true;
  }
  if (any) timer_ = clock_.after(kTickMs, [this] { tick(); });
  if (news) next(), look();
}

// The phone couldn't read it. True: the answer was for this, not for the window.
bool PhoneOut::answer(const Json &m) {
  const std::string b = batchOf(m);
  if (b.empty()) return false;
  const auto x = std::find_if(items_.begin(), items_.end(), [&](const I &y) { return y->batch == b; });
  if (x == items_.end()) return false;
  if (refused(m)) stop(I(*x), "failed"), next(), look();
  return true;
}

void PhoneOut::done(const I &x, bool ok, const std::string &file) {
  x->batch = "";
  const bool in = ok && !file.empty() && !below(x->to, file).empty() && exists(file);
  x->state = in ? "ready" : "failed", x->file = in ? file : "";
  if (in) x->at = clock_.now();
  else remove(x->to);
  next();
  look();
}

void PhoneOut::stop(const I &x, const char *state) {
  const std::string batch = std::exchange(x->batch, ""), to = x->to;
  x->state = state, x->got = 0;
  if (!batch.empty()) h_.stopBatch(batch);
  if (!to.empty()) clock_.after(kLetGoMs, safe([this, to] { remove(to); }));
}

void PhoneOut::remove(const std::string &dir) {
  if (!dir.empty()) disk_.run([dir] { return phoneout::remove(dir), nullptr; });
}

// Room for the next one: the oldest copies go.
void PhoneOut::room() {
  std::vector<I> have;
  for (const auto &x : old_) if (!x->to.empty()) have.push_back(x);
  for (const auto &x : items_) if (x->state == "ready" && !x->to.empty()) have.push_back(x);
  std::stable_sort(have.begin(), have.end(), [](const I &a, const I &b) { return a->at < b->at; });
  double sum = 0;
  for (const auto &x : have) sum += x->total;
  for (const auto &x : have) {
    if (sum <= kKeepBytes || clock_.now() - x->at < kKeepMs) return;
    if (held_ && std::find(held_->keys.begin(), held_->keys.end(), x->key) != held_->keys.end()) continue;
    remove(x->to);
    sum -= x->total;
    old_.erase(std::remove(old_.begin(), old_.end(), x), old_.end());
    items_.erase(std::remove(items_.begin(), items_.end(), x), items_.end());
  }
}

// An iPhone numbers its photos anew: nothing is known by its id any more. The copies stay, an app may be reading one.
void PhoneOut::reset() {
  queue_.clear();
  for (const auto &x : std::vector<I>(items_)) {
    if (x->state == "wait") stop(x, "failed");
    else if (x->state == "ready") old_.push_back(x);
  }
  look();
  items_.clear();
}

bool PhoneOut::owns(const std::string &p) { return !dir_.empty() && !below(dir_, p).empty(); }

} // namespace td
