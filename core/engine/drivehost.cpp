// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "drivehost.h"
#include "crypto.h"
#include "jstext.h"
#include "nfc.h"
#include "places.h"
#include "uri.h"

namespace td {

namespace folders {

namespace {
std::string ends(std::string s) {
  s.erase(s.find_last_not_of(". ") + 1);
  return s;
}
bool reserved(const std::string &s) {
  std::string b = s.substr(0, s.find('.'));
  for (char &c : b) if (c >= 'A' && c <= 'Z') c = char(c + 32);
  if (b == "con" || b == "prn" || b == "aux" || b == "nul" || b == "conin$" || b == "conout$") return true;
  if (b.compare(0, 3, "com") && b.compare(0, 3, "lpt")) return false;
  const std::string d = b.size() > 3 ? b.substr(3) : "";
  return (d.size() == 1 && d[0] >= '0' && d[0] <= '9') || d == "\xc2\xb9" || d == "\xc2\xb2" || d == "\xc2\xb3";
}
Json ids(const Json &d, size_t most, bool last) {
  Json::List l;
  for (const Json &x : d.list()) if (x.kind() == Json::String && !x.s().empty() && js::length(x.s()) <= 64 && std::none_of(l.begin(), l.end(), [&](const Json &y) { return y.is(x.s()); })) l.push_back(x);
  if (l.size() > most) last ? void(l.erase(l.begin(), l.end() - long(most))) : l.resize(most);
  return l;
}
} // namespace

bool isId(const Json &id) { return id.s().size() >= 8 && id.s().size() <= 40 && id.s().find_first_not_of("0123456789abcdef") == std::string::npos; }
std::string safeName(const std::string &n) {
  std::string s;
  for (const char c : nfc(js::utf8(n))) s += uint8_t(c) < 32 || strchr("\\/:*?\"<>|", c) ? ' ' : c;
  s.erase(0, std::min(s.find_first_not_of(". "), s.size()));
  s = ends(js::cut(ends(s), 60));
  if (reserved(s)) s = ends(js::cut("_" + s, 60));
  return s.empty() ? "Folder" : s;
}
Json cleanDevices(const Json &d) { return d.kind() == Json::Array ? ids(d, 32, false) : Json("all"); }
Json cleanPhones(const Json &l) { return ids(l, 32, true); }
Json clean(const Json &list) {
  Json::List o;
  for (const Json &f : list.list()) {
    if (!isId(f["id"]) || std::any_of(o.begin(), o.end(), [&](const Json &x) { return x["id"].is(f["id"].s()); })) continue;
    o.push_back(Json{{"id", f["id"]}, {"name", safeName(f["name"].s())}, {"path", places::absolute(f["path"].s()) ? js::cut(f["path"].s(), 1024) : ""}, {"devices", cleanDevices(f["devices"])}});
    if (o.size() >= kMost) break;
  }
  return o;
}
std::string pathOf(const Json &f, const std::string &home) { return !f["path"].s().empty() ? f["path"].s() : places::join(places::join(home, "TwinDesk Folders"), safeName(f["name"].s())); }
namespace {
bool shared(const Json &devices, const std::string &id) {
  return devices.kind() != Json::Array || std::any_of(devices.list().begin(), devices.list().end(), [&](const Json &x) { return x.is(id); });
}
} // namespace
Json forDevice(const Json &drive, const std::string &id, const std::string &home) {
  Json::List o;
  std::set<std::string> seen;
  const Json l = clean(drive["folders"]);
  for (const Json &f : l.list()) {
    if (!shared(f["devices"], id)) continue;
    std::string n = f["name"].s();
    for (int i = 2; !seen.insert(js::lower(nfc(n))).second; i++) n = f["name"].s() + " " + std::to_string(i);
    o.push_back(Json{{"name", n}, {"path", pathOf(f, home)}});
  }
  return o;
}

} // namespace folders

using namespace folders;

DriveHost::DriveHost(Loop &loop, Disk &disk, Net &net, Hooks h) : loop_(loop), disk_(disk), net_(net), h_(std::move(h)) { run(); }
DriveHost::~DriveHost() {
  alive_.reset();
  for (auto &[f, u] : units_) u->links.clear();
}

Json DriveHost::cfg() const {
  Json c = h_.settings();
  if (c.kind() != Json::Object) c = Json{{"on", false}, {"folder", ""}};
  if (c["folders"].kind() != Json::Array) c.set("folders", Json::List{});
  return c;
}
const Json *DriveHost::def(const Json &c, const std::string &f) const {
  if (f.empty()) return &c;
  for (const Json &x : c["folders"].list()) if (x["id"].is(f)) return &x;
  return nullptr;
}
std::string DriveHost::pathOf(const std::string &f) const {
  const Json c = cfg();
  const Json *d = def(c, f);
  if (f.empty()) return !c["folder"].s().empty() ? c["folder"].s() : places::join(h_.home, "TwinDesk Drive");
  return folders::pathOf(d ? *d : Json(), h_.home);
}
void DriveHost::keep(Json c) { h_.save(c); }
bool DriveHost::wanted() const {
  const Json c = cfg();
  return js::truthy(c["on"]) || !c["folders"].list().empty();
}
bool DriveHost::isPhone(const std::string &id) const {
  for (const auto &d : h_.devices()) if (d.id == id) return d.os == "android" || d.os == "ios";
  return false;
}
// Phones that can keep a folder the same: known from before, or heard speaking Drive.
bool DriveHost::syncs(const std::string &id) const { return !id.empty() && (h_.computer(id) || phones_.count(id) || (cfg()["phones"].kind() == Json::Array && shared(cfg()["phones"], id))); }
bool DriveHost::can(const std::string &f, const std::string &id) const {
  const Json c = cfg();
  const Json *d = def(c, f);
  if (!d || !shared((*d)["devices"], id) || !syncs(id)) return false;
  if (f.empty()) return true;
  const auto t = theirs_.find(id); // only once the other side lists it too
  return t != theirs_.end() && std::any_of(t->second.begin(), t->second.end(), [&](const auto &x) { return x.first == f; });
}

DriveLink *DriveHost::open(const std::string &f, const std::string &id) {
  const auto x = units_.find(f);
  if (x == units_.end() || !x->second->drive || !can(f, id)) return nullptr;
  Unit &u = *x->second;
  if (const auto l = u.links.find(id); l != u.links.end()) return l->second.get();
  auto &memory = u.memories[id];
  if (!memory) memory = std::make_shared<DriveLink::Memory>();
  DriveLink::Hooks h;
  h.send = [this, id](Json m) { h_.send(id, m); };
  h.session = [this, id] { return h_.session(id); };
  h.peer = [this, id] { return h_.peerName(id).empty() ? "the other computer" : h_.peerName(id); };
  h.change = h_.push, h.log = h_.log, h.gapMs = h_.gapMs, h.stableMs = h_.stableMs, h.heldMs = h_.heldMs;
  return (u.links[id] = std::make_unique<DriveLink>(loop_, disk_, net_, u.drive, f, memory, std::move(h))).get();
}
void DriveHost::close(const std::string &f, const std::string &id) {
  const auto x = units_.find(f);
  if (x != units_.end() && x->second->links.erase(id)) h_.push();
}
void DriveHost::settle() {
  const auto there = h_.connected();
  for (auto &[f, u] : units_) {
    std::vector<std::string> gone;
    for (const auto &[id, l] : u->links) if (!can(f, id)) gone.push_back(id);
    for (const auto &id : gone) close(f, id);
    for (const auto &id : there) if (!u->links.count(id)) if (DriveLink *l = open(f, id)) l->start();
  }
  h_.push();
}
void DriveHost::tell(const std::string &id) {
  if (!running_ || !syncs(id)) return;
  Json l = Json::List{};
  const Json c = cfg();
  for (const Json &d : c["folders"].list()) if (shared(d["devices"], id)) l.push(Json{{"f", d["id"]}, {"name", d["name"]}});
  h_.send(id, Json{{"t", "drive.folders"}, {"list", l}});
}
void DriveHost::tellAll() { for (const auto &id : h_.connected()) tell(id); }

// ---- what runs ----

void DriveHost::startUnit(const std::string &f) {
  if (units_.count(f)) return;
  auto &u = *(units_[f] = std::make_unique<Unit>());
  Drive::Hooks d;
  d.me = h_.me, d.name = h_.name, d.folder = pathOf(f), d.index = places::join(h_.data, f.empty() ? "drive-index.json" : "drive-index-" + f + ".json");
  d.trash = h_.trash, d.change = h_.push, d.watch = h_.watch, d.log = h_.log, d.platform = h_.platform;
  u.drive = std::make_shared<Drive>(loop_, std::move(d));
  u.drive->start([this, f, alive = std::weak_ptr<bool>(alive_)](const std::string &why) {
    const auto x = units_.find(f);
    if (!alive.lock() || x == units_.end()) return;
    x->second->error = why;
    for (const auto &id : h_.connected()) if (DriveLink *l = open(f, id)) l->start();
    h_.push();
  });
}
void DriveHost::stopUnit(const std::string &f) {
  const auto x = units_.find(f);
  if (x == units_.end()) return;
  x->second->links.clear();
  units_.erase(x);
  h_.push();
}
void DriveHost::run() {
  const Json c = cfg();
  std::set<std::string> want;
  if (js::truthy(c["on"])) want.insert("");
  for (const Json &d : c["folders"].list()) want.insert(d["id"].s());
  std::vector<std::string> gone;
  for (const auto &[f, u] : units_) if (!want.count(f)) gone.push_back(f);
  for (const auto &f : gone) stopUnit(f);
  const bool was = std::exchange(running_, !want.empty());
  if (!running_ && was) theirs_.clear();
  if (running_ && !was) tellAll();
  for (const auto &f : want) startUnit(f);
  if (running_ || was) h_.push();
}
void DriveHost::reload() {
  for (const auto &f : [&] { // another folder now
         std::vector<std::string> l;
         for (const auto &[f, u] : units_) if (u->drive->root() != pathOf(f)) l.push_back(f);
         return l;
       }()) stopUnit(f);
  run();
  if (running_) tellAll(), settle();
}

// ---- the sessions ----

void DriveHost::up(const std::string &id) {
  if (!running_) return;
  tell(id);
  if (DriveLink *l = open("", id)) l->start();
  h_.push();
}
void DriveHost::down(const std::string &id) {
  for (auto &[f, u] : units_) close(f, id);
  if (theirs_.erase(id) || running_) h_.push();
}
void DriveHost::moved(const std::string &id) {
  for (auto &[f, u] : units_) if (const auto l = u->links.find(id); l != u->links.end()) l->second->kick();
}
void DriveHost::message(const std::string &from, const Json &m) {
  const Json &t = m["t"];
  if (t.is("phone.info")) return phoneInfo(from, m);
  if (t.is("drive.folders")) return heard(from, m);
  if (t.s().rfind("drive.", 0) != 0) return;
  const std::string f = js::cut(m["f"].s(), 40);
  const auto u = units_.find(f);
  if (u == units_.end()) return;
  const bool hello = t.is("drive.hello");
  if (hello && m["v"].is(1)) phones_.insert(from);
  const auto l = u->second->links.find(from);
  DriveLink *const link = l != u->second->links.end() ? l->second.get() : hello ? open(f, from) : nullptr;
  if (link) link->message(m);
}
// What a computer shares with us; with nothing running too: the offer shows, and Add starts it.
void DriveHost::heard(const std::string &from, const Json &m) {
  if (from.empty()) return;
  if (!syncs(from)) {
    if (!m["v"].is(1)) return; // not a phone that says it can
    phones_.insert(from);
  }
  auto &l = theirs_[from];
  l.clear();
  size_t n = 0;
  for (const Json &x : m["list"].list()) {
    if (++n > kMost) break;
    if (!isId(x["f"])) continue;
    const std::string id = x["f"].s(), name = safeName(x["name"].s());
    const auto had = std::find_if(l.begin(), l.end(), [&](const auto &y) { return y.first == id; });
    if (had != l.end()) had->second = name;
    else l.emplace_back(id, name);
  }
  running_ ? settle() : h_.push();
}
void DriveHost::phoneInfo(const std::string &from, const Json &m) {
  if (from.empty() || !isPhone(from)) return;
  const bool can = m["caps"].kind() == Json::Array && shared(m["caps"], "drive");
  Json c = cfg(), rest = Json::List{};
  const bool was = c["phones"].kind() == Json::Array && shared(cleanPhones(c["phones"]), from);
  if (can == was) return;
  const Json known = cleanPhones(c["phones"]);
  for (const Json &x : known.list()) if (!x.is(from)) rest.push(x);
  if (can) rest.push(from);
  c.set("phones", cleanPhones(rest));
  keep(c);
  if (can && running_) {
    const auto there = h_.connected();
    if (std::find(there.begin(), there.end(), from) != there.end()) tell(from), settle();
  }
  h_.push();
}
bool DriveHost::request(const HttpServer::AskedPtr &a) {
  const std::string &path = a->request.path, at = DriveLink::kPath;
  if (path.compare(0, at.size(), at)) return false;
  if (!running_) return false;
  const size_t q = std::min(path.find('?'), path.size());
  std::string s = q < path.size() ? path.substr(q + 1) : "";
  s = s.substr(0, s.find('#'));
  std::replace(s.begin(), s.end(), '+', ' ');
  const auto query = uri::query(s);
  const auto f = query.find("f");
  const auto u = units_.find(f == query.end() ? "" : f->second);
  const std::string *token = a->request.header(DriveLink::kHeader);
  if (u != units_.end() && token && !token->empty()) for (const auto &[id, l] : u->second->links) {
    const auto x = h_.session(id);
    if (x && x->host && !x->token.empty() && uri::same(x->token, *token)) return l->request(a, path.substr(at.size(), q - at.size()), query), true;
  }
  return a->answer(403), true;
}

// ---- what's asked ----

void DriveHost::setOn(bool on) {
  Json c = cfg();
  c.set("on", on);
  keep(c), run();
}
void DriveHost::setFolder(const std::string &path) {
  Json c = cfg();
  c.set("folder", path);
  keep(c), reload();
}
std::string DriveHost::add(const std::string &id, const std::string &name, const std::string &path, const Json &devices) {
  Json c = cfg();
  if (c["folders"].list().size() >= kMost) return "";
  const std::string f = isId(id) ? id : randomHex(8);
  if (def(c, f)) return f;
  std::string n = name;
  if (n.empty()) for (const auto &[from, l] : theirs_) for (const auto &x : l) if (x.first == f) n = x.second;
  c.ref("folders").push(Json{{"id", f}, {"name", safeName(n)}, {"path", path}, {"devices", cleanDevices(devices)}});
  keep(c), run();
  tellAll(), settle(), h_.phones();
  return f;
}
void DriveHost::remove(const std::string &id) {
  Json c = cfg(), rest = Json::List{};
  if (!def(c, id) || id.empty()) return;
  for (const Json &x : c["folders"].list()) if (!x["id"].is(id)) rest.push(x);
  c.set("folders", rest);
  keep(c), tellAll(), run(), h_.phones(), h_.push(); // its files stay where they are
}
void DriveHost::setDevices(const std::string &f, const Json &devices) {
  Json c = cfg();
  if (!def(c, f)) return;
  if (f.empty()) c.set("devices", cleanDevices(devices));
  else for (Json &x : c.ref("folders").items()) if (x["id"].is(f)) x.set("devices", cleanDevices(devices));
  keep(c), tellAll(), settle(), h_.phones();
}
void DriveHost::setPath(const std::string &f, const std::string &path) {
  Json c = cfg();
  for (Json &x : c.ref("folders").items()) if (x["id"].is(f)) x.set("path", path);
  keep(c), reload();
}
void DriveHost::ask(const std::string &dir) {
  if (dir.empty()) return;
  sheet_ = Json{{"path", dir}, {"name", places::base(dir).empty() ? dir : places::base(dir)}};
  h_.show(), h_.push();
}
bool DriveHost::action(const std::string &name, const Json &a) {
  const Json c = cfg();
  if (name == "folderShare") {
    const std::string dir = places::absolute(a["path"].s()) ? a["path"].s() : "";
    sheet_ = Json();
    if (dir.empty()) return h_.push(), true;
    for (const Json &f : c["folders"].list()) if (folders::pathOf(f, h_.home) == dir) return setDevices(f["id"].s(), a["devices"]), true;
    add("", places::base(dir).empty() ? dir : places::base(dir), dir, a["devices"]);
  } else if (name == "folderSheet") sheet_ = Json(), h_.push();
  else if (name == "folderAdd") {
    if (h_.pick) h_.pick([this, alive = std::weak_ptr<bool>(alive_)](const std::string &dir) { if (alive.lock()) ask(dir); });
  } else if (name == "folderRemove") remove(a.s());
  else if (name == "folderDevices") {
    if (!a["id"].s().empty()) setDevices(a["id"].s(), a["devices"]);
  } else if (name == "folderAccept") {
    const Json v = view();
    for (const Json &o : v["offers"].list()) if (o["f"].is(a.s())) return add(a.s(), o["name"].s(), "", "all"), true;
  } else if (name == "folderDecline") { // hidden from now on; the other computer isn't told
    if (!isId(a)) return true;
    Json n = c, l = Json::List{};
    for (const Json &x : c["declined"].list()) if (!x.is(a.s())) l.push(x);
    l.push(a);
    if (l.list().size() > 64) l.items().erase(l.items().begin(), l.items().end() - 64);
    n.set("declined", l);
    keep(n), h_.push();
  } else if (name == "folderOpen") {
    if (const Json *f = a.s().empty() ? nullptr : def(c, a.s())) h_.open(folders::pathOf(*f, h_.home));
  } else return false;
  return true;
}

Json DriveHost::one(const std::string &f) const {
  const auto x = units_.find(f);
  const Unit *u = x == units_.end() ? nullptr : x->second.get();
  const Drive::Status s = u ? u->drive->status() : Drive::Status();
  int moving = 0;
  bool any = false;
  std::string names;
  if (u) for (const auto &[id, l] : u->links) {
    moving += l->moving();
    if (l->ready()) names += (any ? ", " : "") + (h_.peerName(id).empty() ? "the other computer" : h_.peerName(id)), any = true;
  }
  return Json{{"state", s.state}, {"files", s.files}, {"bytes", s.bytes}, {"skipped", s.skipped}, {"conflicts", s.conflicts}, {"lastSync", s.lastSync}, {"connected", any}, {"moving", moving}, {"peer", names}, {"error", u && !u->error.empty() ? u->error : s.error}};
}
Json DriveHost::view() const {
  const Json c = cfg();
  Json o{{"on", c["on"].yes()}, {"folder", folder()}, {"custom", !c["folder"].s().empty()}};
  const Json main = one("");
  for (const auto &[k, v] : main.map()) o.set(k, v);
  Json computers = Json::List{}, list = Json::List{}, offers = Json::List{};
  for (const auto &id : h_.connected()) if (syncs(id)) computers.push(Json{{"id", id}, {"name", h_.peerName(id).empty() ? "the other computer" : h_.peerName(id)}});
  for (const Json &d : c["folders"].list()) {
    Json x{{"id", d["id"]}, {"name", d["name"]}, {"path", pathOf(d["id"].s())}, {"custom", !d["path"].s().empty()}, {"devices", cleanDevices(d["devices"])}};
    const Json is = one(d["id"].s());
    for (const auto &[k, v] : is.map()) x.set(k, v);
    list.push(x);
  }
  for (const auto &[id, l] : theirs_) for (const auto &[f, name] : l) {
    if (def(c, f)) continue;
    const std::string who = h_.peerName(id).empty() ? "the other computer" : h_.peerName(id);
    bool had = false;
    for (Json &o : offers.items()) if (o["f"].is(f)) o.ref("from").push(who), had = true;
    if (!had) offers.push(Json{{"f", f}, {"name", name}, {"from", Json::List{who}}});
  }
  o.set("devices", cleanDevices(c["devices"])), o.set("computers", computers), o.set("folders", list), o.set("offers", offers);
  return o;
}
Json DriveHost::foldersView() const {
  const Json c = cfg(), v = view();
  Json list = Json::List{}, offers = Json::List{}, devices = Json::List{};
  const Json mine = clean(c["folders"]);
  for (const Json &f : mine.list()) {
    Json x = Json(std::initializer_list<std::pair<std::string, Json>>{});
    for (const Json &l : v["folders"].list()) if (l["id"].is(f["id"].s())) x = l;
    x.set("id", f["id"]), x.set("name", f["name"]), x.set("path", folders::pathOf(f, h_.home)), x.set("devices", f["devices"]);
    list.push(x);
  }
  for (const Json &o : v["offers"].list()) if (c["declined"].kind() != Json::Array || !shared(c["declined"], o["f"].s())) offers.push(o);
  const Json phones = cleanPhones(c["phones"]);
  for (const auto &d : h_.devices()) {
    if (devices.list().size() >= 32) break;
    Json x{{"id", d.id}, {"name", d.name.empty() ? js::cut(d.id, 8) : d.name}, {"os", d.os}};
    if (d.connected) x.set("connected", *d.connected);
    if (d.os == "android" || d.os == "ios") x.set("syncs", shared(phones, d.id));
    devices.push(x);
  }
  Json sheet = sheet_;
  if (sheet) {
    sheet.set("shared", Json());
    for (const Json &f : c["folders"].list()) if (folders::pathOf(f, h_.home) == sheet["path"].s()) {
      if (js::truthy(f["devices"])) sheet.set("shared", f["devices"]);
      break;
    }
  }
  return Json{{"max", kMost}, {"list", list}, {"offers", offers}, {"devices", devices}, {"sheet", sheet}};
}

} // namespace td
