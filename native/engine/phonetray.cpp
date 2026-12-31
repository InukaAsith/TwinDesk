// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "imgsize.h"
#include "jspath.h"
#include "jstext.h"
#include "phoneout.h"
#include "places.h"

namespace td {

using jspath::below, jspath::exists, jspath::resolved;
using namespace phoneout;

namespace {
constexpr size_t kPhotos = 24, kFiles = 24, kShared = 12;
constexpr int kNoAnswerMs = 30000, kLeaveMs = 5 * 60000; // a copy may still be going when its window closes
double sizeOf(const std::string &p) {
  std::error_code e;
  const auto n = std::filesystem::file_size(std::filesystem::u8path(p), e);
  return e ? 0 : double(n);
}
bool settled(const std::string &s) { return s == "ok" || s == "loading" || s == "error"; }
} // namespace

PhoneTray::PhoneTray(Clock &clock, Loop *loop, Hooks h) : clock_(clock), h_(std::move(h)), disk_(loop) {}
PhoneTray::~PhoneTray() {
  alive_.reset();
  if (tap_) h_.untap(tap_);
  for (const auto &x : items_) if (x->state == "wait") h_.stopBatch(x->batch);
  clock_.cancel(tick_), clock_.cancel(leave_);
  remove(dir_), remove(left_);
}

void PhoneTray::handle(const Json &m) {
  const Json &a = m["a"], &what = m["what"];
  if (a.is("open")) return open();
  if (a.is("shut")) return shut();
  if (a.is("up")) return held_.clear();
  if (a.is("on") || a.is("ask")) {
    if (!mine() || !(what.is("media") || what.is("files"))) return;
    return h_.act(a.is("on") ? Json{{"do", "set"}, {"what", what}, {"on", true}} : Json{{"do", "ask"}, {"what", what}});
  }
  const auto at = std::find_if(items_.begin(), items_.end(), [&](const I &x) { return m["key"].is(x->key); });
  if (at == items_.end()) return;
  const I x = *at;
  if (a.is("fetch")) fetch(x);
  else if (a.is("stop")) stop(x);
  else if (a.is("drag")) drag(x);
}

// ---- open and shut ----

void PhoneTray::open() {
  if (open_) return;
  open_ = true;
  tap_ = h_.tap([alive = std::weak_ptr<bool>(alive_), this](const Json &m) { return !alive.expired() && answer(m); });
  items_.erase(std::remove_if(items_.begin(), items_.end(), [](const I &x) { return x->state != "ready" && x->state != "wait"; }), items_.end());
  photos_ = files_ = "new";
  shared(true);
  look();
  push();
}

void PhoneTray::shut() {
  if (!open_) return;
  open_ = false;
  held_.clear();
  for (const auto &x : std::vector<I>(items_)) stop(x), x->thumb.clear();
  if (tap_) h_.untap(std::exchange(tap_, 0));
}

void PhoneTray::close(bool now) {
  shut();
  const std::string dir = dir_.empty() ? left_ : dir_;
  dir_.clear(), left_ = now ? "" : dir; // quitting before its time comes: gone then
  items_.clear();
  clock_.cancel(leave_), leave_ = 0;
  if (dir.empty() || now) {
    remove(dir);
    if (h_.gone) h_.gone();
    return;
  }
  leave_ = clock_.after(kLeaveMs, [this] {
    leave_ = 0;
    remove(std::exchange(left_, ""));
    if (h_.gone) h_.gone();
  });
}

// ---- what the phone has ----

// The hub is with this window's phone (it serves one phone at a time).
bool PhoneTray::mine() const {
  const auto p = h_.peer();
  return p && p->id == h_.device();
}

std::string PhoneTray::why(const std::string &what) const {
  if (!mine()) return "other";
  if (h_.ble()) return "ble";
  const auto p = h_.peer();
  if (what == "files" && p->phone() && p->os != "android") return "hidden"; // no Downloads folder on an iPhone
  if (!h_.on(what.c_str())) return "off";
  const Json s = h_.state();
  if (!js::truthy(s)) return "wait";
  const Json &w = s[what.c_str()];
  if (w["perm"].is("none") || w["perm"].is("ask")) return w["perm"].s();
  if (what == "media" && !js::truthy(w["backup"])) return "old";
  if (what == "files" && !js::truthy(w["one"]) && !(h_.adb && h_.adb())) return "old";
  return "";
}

void PhoneTray::look() {
  if (!open_) return;
  bool news = false;
  for (const bool photos : {true, false}) {
    std::string &state = photos ? photos_ : files_;
    const std::string w = why(photos ? "media" : "files");
    if (w == state || (w.empty() && settled(state))) continue;
    state = w.empty() ? "loading" : w;
    news = true;
    if (!w.empty()) {
      for (const auto &x : std::vector<I>(items_)) {
        if (x->sec != (photos ? "photos" : "files") || x->state == "ready") continue;
        stop(x);
        items_.erase(std::remove(items_.begin(), items_.end(), x), items_.end());
      }
    } else if (photos) {
      before_ = "9999999999:" + std::to_string(h_.number()); // before the end of time: the newest, and our own answer to know it by
      h_.send(Json{{"t", "media.list"}, {"kind", "all"}, {"before", before_}, {"n", int(kPhotos)}});
    } else h_.send(Json{{"t", "fs.list"}, {"path", "./Download"}}); // the page's own is "Download"
  }
  if (news) push();
}

void PhoneTray::shared(bool first) {
  if (!open_) return;
  std::vector<std::string> l;
  std::string key;
  for (const auto &[path, at] : h_.recent()) {
    if (l.size() == kShared) break;
    if (exists(path)) l.push_back(path), key += path + std::to_string(at) + "\n";
  }
  if (!first && key == sharedKey_) return;
  sharedKey_ = key;
  items_.erase(std::remove_if(items_.begin(), items_.end(), [](const I &x) { return x->sec == "shared"; }), items_.end());
  for (const auto &p : l) {
    Item x;
    x.sec = "shared", x.name = places::base(p), x.size = sizeOf(p), x.path = p, x.state = "ready";
    add(std::move(x));
  }
  if (!first) push();
}

PhoneTray::I PhoneTray::add(Item x) {
  x.key = x.sec[0] + std::to_string(++n_);
  x.total = x.size;
  items_.push_back(std::make_shared<Item>(std::move(x)));
  return items_.back();
}

// The phone's answers. True: this tray's, not the window's.
bool PhoneTray::answer(const Json &m) {
  if (!mine()) return false;
  const Json &t = m["t"];
  if (t.is("media.list") && !before_.empty() && m["before"].is(before_)) {
    std::vector<Item> l;
    for (const Json &x : m["items"].list()) {
      if (x["id"].kind() != Json::String || js::length(x["id"].s()) > 200) continue;
      if (l.size() == kPhotos) break;
      Item i;
      i.id = x["id"].s(), i.name = safeName(js::truthy(x["name"]) ? js::str(x["name"]) : "photo.jpg"), i.size = js::number(x["size"]), i.video = js::truthy(x["video"]);
      l.push_back(std::move(i));
    }
    Json ids = Json::List{};
    for (const auto &id : fill("photos", std::move(l))) ids.push(id);
    if (!ids.list().empty()) h_.send(Json{{"t", "media.thumb"}, {"ids", ids}});
    return true;
  }
  if (t.is("media.thumb")) { // the Photos page may be waiting for the same one
    if (m["id"].s().empty() || m["data"].kind() != Json::String) return false;
    for (const auto &x : items_) if (m["id"].is(x->id)) x->thumb = m["data"].s(), h_.show(Json{{"thumb", Json{{"key", x->key}, {"data", x->thumb}}}});
    return false;
  }
  if (t.is("fs.list") && m["path"].is("./Download")) {
    if (js::truthy(m["error"])) return files_ = "error", push(), true;
    std::vector<std::pair<double, Item>> l;
    for (const Json &x : m["items"].list()) {
      const std::string &n = x["name"].s();
      if (js::truthy(x["dir"]) || n.empty() || n.find_first_of(std::string("/\0", 2)) != n.npos || ending(n, {"crdownload", "part", "tmp"})) continue;
      Item i;
      i.file = n, i.name = safeName(n), i.size = js::number(x["size"]);
      l.emplace_back(js::number(x["at"]), std::move(i));
    }
    std::stable_sort(l.begin(), l.end(), [](const auto &a, const auto &b) { return a.first > b.first; });
    std::vector<Item> f;
    for (auto &x : l) if (f.size() < kFiles) f.push_back(std::move(x.second));
    fill("files", std::move(f));
    return true;
  }
  const std::string b = batchOf(m);
  if (b.empty()) return false;
  const auto x = std::find_if(items_.begin(), items_.end(), [&](const I &y) { return y->batch == b; });
  if (x == items_.end()) return false;
  if (refused(m)) done(I(*x), false);
  return true;
}

// A section's new list: what was fetched already stays fetched.
std::vector<std::string> PhoneTray::fill(const std::string &sec, std::vector<Item> l) {
  std::vector<I> had;
  for (const auto &x : items_) if (x->sec == sec) had.push_back(x);
  items_.erase(std::remove_if(items_.begin(), items_.end(), [&](const I &x) { return x->sec == sec; }), items_.end());
  std::vector<std::string> ids;
  for (auto &x : l) {
    const auto old = std::find_if(had.begin(), had.end(), [&](const I &h) { return h->state == "ready" && h->size == x.size && (h->id.empty() ? h->file == x.file : h->id == x.id); });
    I i;
    if (old == had.end()) x.sec = sec, i = add(std::move(x));
    else if (i = *old; !has(i)) items_.push_back(i);
    if (!i->id.empty()) ids.push_back(i->id);
  }
  (sec == "photos" ? photos_ : files_) = "ok";
  push();
  return ids;
}

// ---- one file ----

void PhoneTray::fetch(const I &x) {
  if (x->state == "wait") return;
  if (x->state == "ready" && exists(x->path)) return one(x);
  if (x->sec == "shared") { // moved or deleted meanwhile
    items_.erase(std::remove(items_.begin(), items_.end(), x), items_.end());
    return push();
  }
  const bool photo = x->sec == "photos";
  if (!why(photo ? "media" : "files").empty()) return;
  if (dir_.empty()) {
    disk_.run([root = h_.root, now = clock_.now()] { return sweep(root, now), nullptr; });
    dir_ = runDir(h_.root);
    if (dir_.empty()) return done(x, false);
  }
  const std::string to = places::join(dir_, std::to_string(++n_)); // a folder of its own: two "IMG_1.jpg" both keep their name
  if (!newDir(to)) return done(x, false);
  const std::string batch = h_.uuid();
  x->state = "wait", x->path = "", x->got = 0, x->to = to, x->moved = clock_.now(), x->pulled = "", x->batch = batch;
  if (!photo && !js::truthy(h_.state()["files"]["one"])) pull(x, batch);
  else {
    h_.expect(batch, to, safe([this, x, batch](bool ok, const std::vector<std::string> &placed) {
      if (x->batch == batch) done(x, ok, placed.empty() ? "" : placed[0]);
    }));
    h_.send(photo ? Json{{"t", "media.backup"}, {"id", x->id}, {"batch", batch}} : Json{{"t", "fs.save"}, {"paths", Json::List{"Download/" + x->file}}, {"batch", batch}});
  }
  if (x->state == "wait") one(x);
  if (!tick_) tick_ = clock_.after(kTickMs, [this] { tick(); });
}

// A phone whose TwinDesk can't send one quietly: through wireless debugging.
void PhoneTray::pull(const I &x, const std::string &batch) {
  const std::string to = places::join(x->to, x->name);
  x->pulled = to;
  if (!(h_.adb && h_.adb())) return done(x, false, to);
  h_.pull("/sdcard/Download/" + x->file, to, safe([this, x, batch, to, dir = x->to](bool ok) {
    if (x->batch != batch) return remove(dir); // stopped meanwhile
    done(x, ok, to);
  }));
}

void PhoneTray::tick() {
  tick_ = 0;
  bool any = false;
  for (const auto &x : std::vector<I>(items_)) {
    if (x->state != "wait") continue;
    any = true;
    double got = 0;
    if (!x->pulled.empty()) got = sizeOf(x->pulled);
    else if (const Json p = h_.progress(x->batch); p) {
      got = p["got"].num();
      if (p["total"].num() > 0) x->total = p["total"].num();
    }
    if (got != x->got) x->got = got, x->moved = clock_.now(), one(x);
    if (clock_.now() - x->moved > (x->got > 0 ? kStalledMs : kNoAnswerMs)) stop(x), x->state = "failed", one(x);
  }
  if (any) tick_ = clock_.after(kTickMs, [this] { tick(); });
}

void PhoneTray::done(const I &x, bool ok, const std::string &file) {
  x->batch = "";
  const bool in = ok && !file.empty() && !x->to.empty() && !below(x->to, file).empty() && exists(file);
  x->state = in ? "ready" : "failed", x->path = in ? file : "";
  if (!in) remove(x->to);
  one(x);
  if (in && held_ == x->key) drag(x); // still held: the drag starts now
}

void PhoneTray::stop(const I &x) {
  if (x->state != "wait") return;
  const std::string batch = std::exchange(x->batch, ""), to = x->to;
  x->state = "";
  h_.stopBatch(batch);
  if (x->pulled.empty()) clock_.after(kLetGoMs, safe([this, to] { remove(to); }));
  one(x);
}

void PhoneTray::drag(const I &x) {
  if (x->state != "ready" || !exists(x->path)) return held_ = x->key, fetch(x);
  held_.clear();
  dragged_ = resolved(x->path), draggedAt_ = clock_.now();
  const std::string key = x->key;
  h_.drag(x->path, imgsize::urlFits(x->thumb, imgsize::kPhoto) ? x->thumb : "");
  draggedAt_ = clock_.now(); // on Windows it's over only now
  h_.show(Json{{"dropped", key}});
}

bool PhoneTray::owns(const std::string &p) const {
  return (!dir_.empty() && !below(dir_, p).empty()) || (!dragged_.empty() && dragged_ == resolved(p) && clock_.now() - draggedAt_ < 5000);
}

void PhoneTray::remove(const std::string &dir) {
  if (!dir.empty()) disk_.run([dir] { return phoneout::remove(dir), nullptr; });
}

// ---- to the page ----

bool PhoneTray::has(const I &x) const { return std::find(items_.begin(), items_.end(), x) != items_.end(); }

Json PhoneTray::view(const Item &x) const {
  return Json{{"key", x.key}, {"sec", x.sec}, {"name", x.name}, {"size", x.size}, {"video", x.video}, {"state", x.state}, {"got", x.got}, {"total", x.total != 0 ? x.total : x.size}};
}

void PhoneTray::one(const I &x) {
  if (open_ && has(x)) h_.show(Json{{"item", view(*x)}});
}

void PhoneTray::push() {
  if (!open_) return;
  Json l = Json::List{};
  for (const char *sec : {"photos", "files", "shared"}) {
    const std::string state = !strcmp(sec, "shared") ? "ok" : !strcmp(sec, "photos") ? photos_ : files_;
    if (state == "hidden") continue;
    Json items = Json::List{};
    for (const auto &x : items_) if (x->sec == sec) items.push(view(*x));
    l.push(Json{{"id", sec}, {"state", state}, {"items", items}});
  }
  h_.show(Json{{"sections", l}});
  for (const auto &x : std::vector<I>(items_)) if (!x->thumb.empty()) h_.show(Json{{"thumb", Json{{"key", x->key}, {"data", x->thumb}}}});
}

} // namespace td
