// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "iosmesh.h"
#include "js.h"
#include "places.h"
#include <ctime>
#include <filesystem>
#include <fstream>

namespace td {
namespace {
namespace fs = std::filesystem;
constexpr int kIdle = 30000; // our own session, unwatched this long: closed
constexpr const char *kMirror = "https://raw.githubusercontent.com/doronz88/DeveloperDiskImage/main/PersonalizedImages/Xcode_iOS_DDI_Cryptex", *kReady = ".ready", *kManifest = "BuildManifest.plist";
constexpr const char *kFiles[] = {"BuildManifest.plist", "Image.dmg", "Image.dmg.trustcache", "Image.dmg.cryptex_info", "Image.dmg.root_hash"};
constexpr size_t kPart = 64 * 1024, kRound = 16;
constexpr double kTotal = 200.0 * 1024 * 1024;
constexpr int kMesh = 120000;

bool named(const std::string &id) {
  return id.size() >= 8 && id.size() <= 128 && std::all_of(id.begin(), id.end(), [](char c) { return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c == '-'; });
}
std::string word(const Json &v) { return js::truthy(v) ? js::str(v) : ""; }
double number(const Json &o, const char *k) { // Number(o[k])
  const Json &v = o[k];
  if (v.kind() == Json::String) {
    const std::string &s = v.s();
    char *end = nullptr;
    const double d = std::strtod(s.c_str(), &end);
    return end && !*end ? d : std::nan("");
  }
  return v.kind() == Json::Array || v.kind() == Json::Object || !o.has(k) ? std::nan("") : v.num();
}
bool good(const Json &l) { return l.kind() == Json::Object && l["phone"].kind() == Json::String && (l["phone"].s().empty() || named(l["phone"].s())) && std::isfinite(number(l, "at")); }
template <class T> auto at(T &l, const std::string &id) {
  return std::find_if(l.begin(), l.end(), [&](const auto &x) { return x.first == id; });
}

fs::path path(const std::string &p) { return fs::u8path(p); }
void clear(const std::string &p) {
  std::error_code e;
  fs::remove_all(path(p), e);
}
bool fresh(const std::string &p) { return clear(p), places::folder(p).empty(); }
bool adopt(const std::string &tmp, const std::string &dir) { // the finished copy becomes the one that's kept
  clear(dir);
  std::error_code e;
  fs::rename(path(tmp), path(dir), e);
  if (e) return false;
  const std::time_t now = std::time(nullptr);
  char at[40];
  std::strftime(at, sizeof at, "%Y-%m-%dT%H:%M:%S.000Z", std::gmtime(&now));
  return places::write(places::join(dir, kReady), at).empty();
}
// A path from another device: inside dir, nothing odd. "": refused.
std::string inside(const std::string &dir, const Json &rel) {
  const std::string &r = rel.s();
  if (r.empty() || js::length(r) > 200 || r.find('\\') != std::string::npos || r.find('\0') != std::string::npos || (places::kWindows && r.find(':') != std::string::npos)) return "";
  for (size_t a = 0; a <= r.size();) {
    const size_t e = std::min(r.find('/', a), r.size());
    const std::string p = r.substr(a, e - a);
    if (p.empty() || p == "." || p == "..") return "";
    a = e + 1;
  }
  return places::join(dir, r);
}
void files(const std::string &dir, const std::string &rel, std::vector<std::pair<std::string, int64_t>> &out) {
  auto l = places::names(rel.empty() ? dir : places::join(dir, rel));
  if (!places::kWindows) std::sort(l.begin(), l.end()); // as Node.js gets them: by name, but there as the disk has them
  for (const auto &n : l) {
    const std::string r = rel.empty() ? n : rel + "/" + n;
    const auto s = places::look(places::join(dir, r));
    if (s.folder) files(dir, r, out);
    else if (s.file && n[0] != '.') out.emplace_back(r, s.size);
  }
}
} // namespace

// ---- which is which ----

std::string IosLinks::plain(const std::string &udid) {
  std::string o;
  for (const char c : udid) {
    const char u = c >= 'a' && c <= 'z' ? char(c - 32) : c;
    if ((u >= '0' && u <= '9') || (u >= 'A' && u <= 'F')) o += u;
  }
  return o;
}

IosLinks::IosLinks(Clock &clock, const RelayMesh &mesh, const Json &links, std::function<void(const Json &)> save, std::function<void(const std::string &, Linked)> ask, std::function<void()> change)
    : clock_(clock), mesh_(mesh), save_(std::move(save)), ask_(std::move(ask)), change_(std::move(change)) {
  for (const auto &[u, l] : links.map()) if (good(l)) links_.set(plain(u), Json{{"phone", l["phone"]}, {"name", js::cut(word(l["name"]), 80)}, {"at", number(l, "at")}});
}

const Json &IosLinks::cable(const std::string &id) const {
  static const Json none = Json::List{};
  const auto x = at(cables_, id);
  return x == cables_.end() ? none : x->second;
}
std::string IosLinks::phoneOf(const std::string &udid) const { return links_[plain(udid)]["phone"].s(); }
std::string IosLinks::udidOf(const std::string &phone) const {
  for (const auto &[u, l] : links_.map()) if (l["phone"].is(phone)) return u;
  return "";
}
std::optional<IosLinks::Where> IosLinks::where(const std::string &phone) const {
  const auto look = [&](const std::string &id, const Json &l) -> std::optional<Where> {
    for (const Json &c : l.list()) if (c["phone"].is(phone)) return Where{id, c["udid"].s(), c["control"].yes()};
    return std::nullopt;
  };
  if (const auto mine = look(mesh_.self, cable(mesh_.self))) return mine;
  for (const auto &[id, l] : cables_) if (const auto w = look(id, l)) return w;
  return std::nullopt;
}

void IosLinks::local(std::vector<Dev> devs) {
  devs_.clear();
  for (Dev &d : devs) if (!d.udid.empty()) d.udid = plain(d.udid), devs_.push_back(std::move(d));
  // Asked again once it's plugged in again, or the app answers on it again: it may be a newer one.
  for (auto u = asked_.begin(); u != asked_.end();)
    u = std::any_of(devs_.begin(), devs_.end(), [&](const Dev &d) { return d.udid == *u && d.app; }) ? std::next(u) : asked_.erase(u);
  for (const Dev &d : std::vector<Dev>(devs_)) {
    if (!phoneOf(d.udid).empty() || !d.app || !asked_.insert(d.udid).second) continue;
    const std::string called = d.name.empty() ? d.udid : d.name;
    mesh_.log("[ios] asking the app on " + called + " to link its cable");
    ask_(d.udid, [this, alive = std::weak_ptr<bool>(alive_), called, u = d.udid](const std::string &id, const std::string &name) {
      if (alive.expired()) return;
      if (!named(id)) return mesh_.log("[ios] " + called + ": not linked");
      mesh_.log("[ios] " + called + " is " + name + " (" + id + "): linked");
      link(u, id, name);
    });
  }
  cableChanged();
}

// A change made here is newer than what it replaces, even when another computer's clock runs ahead.
double IosLinks::newer(const std::string &u) const { return std::max(double(clock_.now()), links_[u]["at"].num() + 1); }

void IosLinks::link(const std::string &udid, const std::string &phone, const std::string &name) {
  const std::string u = plain(udid);
  for (const auto &[k, l] : Json::Map(links_.map())) // one cable for each app: a new iPhone with the same app's data
    if (k != u && l["phone"].is(phone)) links_.set(k, Json{{"phone", ""}, {"name", l["name"]}, {"at", newer(k)}});
  links_.set(u, Json{{"phone", phone}, {"name", js::cut(name, 80)}, {"at", newer(u)}});
  linksChanged();
}
void IosLinks::unlink(const std::string &phone) {
  bool any = false;
  for (const auto &[k, l] : Json::Map(links_.map())) if (l["phone"].is(phone)) links_.set(k, Json{{"phone", ""}, {"name", l["name"]}, {"at", newer(k)}}), any = true;
  if (any) linksChanged();
}

void IosLinks::cableChanged() {
  Json mine = Json::List{};
  for (const Dev &d : devs_) if (const std::string p = phoneOf(d.udid); !p.empty()) mine.push(Json{{"phone", p}, {"udid", d.udid}, {"control", d.control}});
  if (mine.text() == cable(mesh_.self).text()) return;
  const auto x = at(cables_, mesh_.self);
  x == cables_.end() ? void(cables_.emplace_back(mesh_.self, mine)) : void(x->second = mine);
  for (const auto &id : mesh_.connected()) mesh_.send(id, Json{{"t", "ios.cable"}, {"phones", mine}});
  change_();
}
void IosLinks::linksChanged() {
  if (save_) save_(links_);
  for (const auto &id : mesh_.connected()) mesh_.send(id, Json{{"t", "ios.links"}, {"links", links_}});
  cableChanged(); // a new link names one on our cable
  change_();
}

void IosLinks::welcome(const std::string &id) {
  mesh_.send(id, Json{{"t", "ios.links"}, {"links", links_}});
  mesh_.send(id, Json{{"t", "ios.cable"}, {"phones", cable(mesh_.self)}});
}
void IosLinks::closed(const std::string &id) {
  const auto x = at(cables_, id);
  if (x != cables_.end()) cables_.erase(x), change_();
}
bool IosLinks::message(const Json &m, const std::string &from) {
  if (m["t"].is("ios.links")) {
    bool any = false;
    size_t n = 0;
    for (const auto &[u, l] : m["links"].map()) {
      if (++n > 200) break;
      const std::string k = plain(u);
      if (k.empty() || !good(l) || (links_.has(k) && links_[k]["at"].num() >= number(l, "at"))) continue;
      links_.set(k, Json{{"phone", l["phone"]}, {"name", js::cut(word(l["name"]), 80)}, {"at", number(l, "at")}}), any = true;
    }
    if (any) linksChanged(); // kept, and on to the others: who has it already ignores it
    return true;
  }
  if (!m["t"].is("ios.cable")) return false;
  Json l = Json::List{};
  std::string names;
  size_t n = 0;
  for (const Json &c : m["phones"].list()) {
    if (++n > 20) break;
    const std::string u = plain(word(c["udid"]));
    if (c["phone"].kind() != Json::String || !named(c["phone"].s()) || u.empty()) continue;
    const bool control = js::truthy(c["control"]);
    l.push(Json{{"phone", c["phone"]}, {"udid", u}, {"control", control}});
    names += (names.empty() ? "" : ", ") + c["phone"].s() + (control ? " (takes input)" : "");
  }
  if (l.text() == cable(from).text()) return true;
  const auto x = at(cables_, from);
  x == cables_.end() ? void(cables_.emplace_back(from, l)) : void(x->second = l);
  mesh_.log("[ios] cable of " + from + ": " + (names.empty() ? "none" : names));
  return change_(), true;
}

// ---- the sessions of those on ours ----

IosCable::~IosCable() {
  for (const auto &t : idle_) usb_.clock.cancel(t.second);
}
std::shared_ptr<SharedShow> IosCable::use(const std::string &udid) { return watched_[udid]++, session(udid); }
void IosCable::unuse(const std::string &udid) {
  const auto w = watched_.find(udid);
  if (w != watched_.end() && --w->second > 0) return;
  if (w != watched_.end()) watched_.erase(w);
  int &t = idle_[udid];
  usb_.clock.cancel(std::exchange(t, 0));
  if (at(own_, udid) != own_.end()) t = usb_.clock.after(kIdle, [this, udid] { release(udid); });
}
void IosCable::release(const std::string &udid) {
  const auto x = at(own_, udid);
  if (x == own_.end()) return;
  const auto s = x->second;
  own_.erase(x);
  usb_.clock.cancel(std::exchange(idle_[udid], 0));
  s->stop();
  usb_.clock.after(0, [s] {}); // this may be inside it
}
void IosCable::set(const std::vector<std::string> &udids) {
  std::vector<std::string> gone;
  for (const auto &o : own_) if (std::find(udids.begin(), udids.end(), o.first) == udids.end()) gone.push_back(o.first);
  for (const auto &u : gone) release(u);
}
std::shared_ptr<SharedShow> IosCable::session(const std::string &udid) {
  if (const auto b = borrow_(udid); b && !b->closed()) return b; // the window's, even while it starts: never a second stream
  usb_.clock.cancel(std::exchange(idle_[udid], 0));
  if (const auto x = at(own_, udid); x != own_.end() && !x->second->closed()) return x->second;
  IosUsbScreen::Options o;
  o.id = udid, o.control = true;
  PhoneViews::ShowHooks h;
  const auto its = std::make_shared<std::weak_ptr<IosUsbScreen>>();
  h.closed = [this, udid, its](const Scrcpy::Why &) {
    if (const auto x = at(own_, udid); x != own_.end() && x->second == its->lock()) usb_.clock.after(0, [s = x->second] {}), own_.erase(x);
  };
  const auto s = std::make_shared<IosUsbScreen>(usb_, std::move(o), std::move(h));
  *its = s;
  own_.emplace_back(udid, s);
  s->start([its, udid, log = usb_.log](const Scrcpy::Why *e) {
    if (e) return log("[ios] " + udid + ": " + e->text);
    if (const auto s = its->lock(); s && !s->controlled()) s->stop();
  });
  return s;
}

// ---- Apple's developer disk image ----

IosDdi::~IosDdi() {
  for (const auto &c : coming_) clock_.cancel(c->timer);
}
void IosDdi::job(std::function<std::function<void()>()> fn) {
  h_.disk([fn = std::move(fn), alive = std::weak_ptr<bool>(alive_)] {
    return [then = fn(), alive] { if (then && !alive.expired()) then(); };
  });
}

void IosDdi::ensure(std::function<void(const std::string &)> done) {
  waiting_.push_back(std::move(done));
  if (waiting_.size() > 1) return;
  job([this, dir = dir_, xcode = h_.xcode]() -> std::function<void()> {
    const auto is = [](const std::string &d, const char *f) { return places::taken(places::join(d, f)); };
    const std::string have = !xcode.empty() && is(xcode, kManifest) ? xcode : is(dir, kReady) && is(dir, kManifest) ? dir : "";
    return [this, have] { have.empty() ? fromMac(h_.macs()) : answer(have); };
  });
}
void IosDdi::answer(const std::string &dir) {
  for (const auto &fn : std::exchange(waiting_, {})) fn(dir);
}

void IosDdi::fromMac(std::vector<std::string> macs) {
  if (macs.empty()) return fromMirror(0);
  const std::string mac = macs.front(), id = h_.randomHex(8), tmp = dir_ + ".part-" + id;
  macs.erase(macs.begin());
  job([this, macs, mac, id, tmp]() -> std::function<void()> {
    const bool ok = fresh(tmp);
    return [this, macs, mac, id, tmp, ok] {
      if (!ok) return fromMac(macs);
      auto c = std::make_unique<Coming>();
      c->id = id, c->tmp = tmp, c->from = mac;
      c->timer = clock_.after(kMesh, [this, id] { finish(id, false); });
      c->done = [this, macs](bool ok) { ok ? answer(dir_) : fromMac(macs); };
      coming_.push_back(std::move(c));
      mesh_.log("[ios] asking " + mac + " for the developer disk image");
      mesh_.send(mac, Json{{"t", "ios.ddi.want"}, {"id", id}});
    };
  });
}
IosDdi::Coming *IosDdi::coming(const Json &m, const std::string &from) {
  for (const auto &c : coming_) if (c->id == word(m["id"]) && c->from == from) return c.get();
  return nullptr;
}
void IosDdi::part(const Json &m, const std::string &from) {
  Coming *const c = coming(m, from);
  if (!c) return;
  const std::string file = inside(c->tmp, m["path"]), id = c->id;
  const double off = number(m, "off");
  const bool text = m["data"].kind() == Json::String;
  if (text) c->got += double(m["data"].s().size() / 4 * 3); // near enough, before it's read
  if (file.empty() || !text || !(off >= 0) || off != std::floor(off) || off > kTotal || c->got > kTotal) return finish(id, false);
  job([this, file, id, off, data = m["data"].s()]() -> std::function<void()> {
    const std::string b = js::unbase64(data);
    bool ok = places::folder(places::dir(file)).empty();
    if (ok) {
      std::fstream f(path(file), std::ios::binary | std::ios::out | (off == 0 ? std::ios::trunc : std::ios::in));
      if (off != 0) f.seekp(std::streamoff(off));
      f.write(b.data(), std::streamsize(b.size())), f.close();
      ok = !f.fail();
    }
    if (ok) return nullptr;
    return [this, id] { finish(id, false); };
  });
}
void IosDdi::done(const Json &m, const std::string &from) {
  const Coming *const c = coming(m, from);
  if (!c) return;
  std::vector<std::pair<std::string, double>> l;
  for (const Json &f : m["files"].list()) l.emplace_back(inside(c->tmp, f["path"]), number(f, "size"));
  job([this, l, id = c->id]() -> std::function<void()> {
    const bool ok = !l.empty() && std::all_of(l.begin(), l.end(), [](const auto &f) {
      const auto s = f.first.empty() ? places::Stat() : places::look(f.first);
      return s.file && double(s.size) == f.second;
    });
    return [this, id, ok] { finish(id, ok); };
  });
}
void IosDdi::finish(const std::string &id, bool ok) {
  const auto x = std::find_if(coming_.begin(), coming_.end(), [&](const auto &c) { return c->id == id; });
  if (x == coming_.end()) return;
  const std::shared_ptr<Coming> c = std::move(*x);
  coming_.erase(x);
  clock_.cancel(c->timer);
  job([this, c, ok, dir = dir_]() -> std::function<void()> {
    const bool kept = ok && adopt(c->tmp, dir);
    if (!ok) clear(c->tmp);
    return [this, c, kept] {
      mesh_.log("[ios] the developer disk image from " + c->from + ": " + (kept ? "kept" : "not had"));
      c->done(kept);
    };
  });
}

bool IosDdi::message(const Json &m, const std::string &from) {
  const std::string &t = m["t"].s();
  if (t == "ios.ddi.want") serve(m, from);
  else if (t == "ios.ddi.part") part(m, from);
  else if (t == "ios.ddi.done") done(m, from);
  else if (t == "ios.ddi.none") finish(word(m["id"]), false);
  else return false;
  return true;
}

// A Mac with Xcode sends its copy to who asks, some at a time so that the session's other messages go too.
struct IosDdi::Going {
  std::string to, id, dir;
  std::vector<std::pair<std::string, int64_t>> files;
  size_t file = 0;
  int64_t off = 0;
};
void IosDdi::serve(const Json &m, const std::string &from) {
  const auto g = std::make_shared<Going>();
  g->to = from, g->id = word(m["id"]), g->dir = h_.xcode;
  const bool can = !g->dir.empty() && g->id.size() == 16 && g->id.find_first_not_of("0123456789abcdef") == std::string::npos;
  job([this, g, can]() -> std::function<void()> {
    const bool there = can && places::taken(places::join(g->dir, kManifest));
    if (there) files(g->dir, "", g->files);
    return [this, g, there] {
      if (!there) return void(mesh_.send(g->to, Json{{"t", "ios.ddi.none"}, {"id", g->id}}));
      mesh_.log("[ios] sending the developer disk image to " + g->to);
      go(g);
    };
  });
}
void IosDdi::go(const std::shared_ptr<Going> &g) {
  if (g->file == g->files.size()) {
    Json l = Json::List{};
    for (const auto &f : g->files) l.push(Json{{"path", f.first}, {"size", f.second}});
    mesh_.send(g->to, Json{{"t", "ios.ddi.done"}, {"id", g->id}, {"files", l}});
    return;
  }
  job([this, g]() -> std::function<void()> { // up to a round of one file
    const auto &[name, size] = g->files[g->file];
    const auto parts = std::make_shared<std::vector<Json>>();
    std::ifstream f(path(places::join(g->dir, name)), std::ios::binary);
    f.seekg(std::streamoff(g->off));
    bool ok = bool(f);
    while (ok && parts->size() < kRound && (g->off < size || (!size && parts->empty()))) {
      std::string b(size_t(std::min<int64_t>(kPart, size - g->off)), 0);
      ok = b.empty() || f.read(&b[0], std::streamsize(b.size()));
      parts->push_back(Json{{"t", "ios.ddi.part"}, {"id", g->id}, {"path", name}, {"off", g->off}, {"data", js::base64(b)}});
      g->off += int64_t(b.size());
    }
    const bool last = g->off >= size;
    return [this, g, parts, ok, last] {
      bool sent = ok;
      for (const Json &p : *parts) sent = sent && mesh_.send(g->to, p);
      if (!sent) return void(mesh_.send(g->to, Json{{"t", "ios.ddi.none"}, {"id", g->id}}));
      if (last) g->file++, g->off = 0;
      if (parts->size() < kRound) return go(g);
      clock_.after(5, [this, g, alive = std::weak_ptr<bool>(alive_)] { if (!alive.expired()) go(g); });
    };
  });
}

void IosDdi::fromMirror(size_t n) {
  const std::string tmp = dir_ + ".part-mirror";
  const auto failed = [this, tmp](const std::string &why) {
    mesh_.log("[ios] the developer disk image download: " + why);
    job([this, tmp]() -> std::function<void()> { return clear(tmp), [this] { answer(""); }; });
  };
  if (n == std::size(kFiles)) return job([this, tmp, dir = dir_, failed]() -> std::function<void()> {
    const bool ok = adopt(tmp, dir);
    return [this, ok, failed] { ok ? answer(dir_) : failed("it couldn’t be kept"); };
  });
  const auto next = [this, n, tmp, failed] {
    h_.fetch(std::string(kMirror) + "/" + kFiles[n], places::join(tmp, kFiles[n]), [this, n, failed, alive = std::weak_ptr<bool>(alive_)](const std::string &e) {
      if (!alive.expired()) e.empty() ? fromMirror(n + 1) : failed(e);
    });
  };
  if (n) return next();
  job([this, tmp, next, failed]() -> std::function<void()> {
    const bool ok = fresh(tmp);
    return [this, ok, next, failed] {
      if (!ok) return failed("no room for it");
      mesh_.log(std::string("[ios] downloading the developer disk image from ") + kMirror), next();
    };
  });
}

// ---- all of it ----

IosMesh::IosMesh(IosUsb &usb, const RelayMesh &mesh, ScreenHost &host, Hooks h)
    : links(usb.clock, mesh, h.links, h.save, h.ask, h.change), cable(usb, h.borrow), ddi(usb.clock, mesh, h.ddi, std::move(h.image)), usb_(usb), mesh_(mesh), apps_(std::move(h.apps)) {
  ScreenHost::Source s; // the host goes before this does
  s.find = [this](const std::string &phone) {
    const IosDevice *d = ours(phone);
    return d && d->control.value_or(false) ? d->id : "";
  };
  s.use = [this](const std::string &udid) { return cable.use(udid); };
  s.current = [this](const std::string &udid) { return cable.current(udid); };
  s.done = [this](const std::string &udid) { cable.unuse(udid); };
  host.add(std::move(s));
  usb.watch([this](std::vector<IosDevice> l) {
    cabled_ = std::move(l);
    std::vector<std::string> ids;
    for (const auto &d : cabled_) ids.push_back(d.id);
    cable.set(ids);
    local();
    // One that takes input: Apple's image ready for the helper, got once.
    if (usb_.ddi.empty() && std::any_of(cabled_.begin(), cabled_.end(), [](const IosDevice &d) { return d.control.value_or(false); }))
      ddi.ensure([this](const std::string &dir) { if (!dir.empty()) usb_.ddi = dir; });
  });
}

void IosMesh::local() {
  std::set<std::string> app;
  for (const auto &s : apps_()) app.insert(IosLinks::plain(s));
  std::vector<IosLinks::Dev> l;
  for (const auto &d : cabled_) l.push_back({d.id, d.name, d.control.value_or(false), app.count(IosLinks::plain(d.id)) > 0});
  links.local(std::move(l));
}
const IosDevice *IosMesh::ours(const std::string &phone) const {
  const auto w = links.where(phone);
  if (w && w->at == mesh_.self) for (const auto &d : cabled_) if (IosLinks::plain(d.id) == w->udid) return &d;
  return nullptr;
}
Json IosMesh::cableFor(const std::string &phone) const {
  if (const IosDevice *d = ours(phone)) return Json{{"udid", d->id}, {"control", d->control.value_or(false)}};
  const auto w = links.where(phone);
  const auto s = w && w->control ? mesh_.session(w->at) : std::nullopt;
  return s && s->connected ? Json{{"relay", Json{{"host", w->at}, {"id", phone}}}} : Json();
}
Json IosMesh::screens() const {
  Json o = Json::List{};
  for (const auto &[id, l] : links.cables()) {
    if (id != mesh_.self) if (const auto s = mesh_.session(id); !s || !s->connected) continue;
    for (const Json &c : l.list())
      if (c["control"].yes() && std::none_of(o.list().begin(), o.list().end(), [&](const Json &x) { return x.is(c["phone"].s()); })) o.push(c["phone"]);
  }
  return o;
}

} // namespace td
