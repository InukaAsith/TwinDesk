// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacspaces.h"
#include "js.h"
#include <algorithm>
#include <cmath>
#ifdef __APPLE__
#include <CoreFoundation/CoreFoundation.h>
#include <IOKit/IOKitLib.h>
#include <unistd.h>
#endif

namespace td::mac {
using namespace td::spaces;
namespace {
bool some(const Json &v) { return v.kind() != Json::Null; }
Json count(const Json &v, int none) { return v.kind() == Json::Number && v.num() == std::floor(v.num()) ? v : Json(none); }
} // namespace

Json lockedConsole(const Json &users, double uid) {
  const Json *at = nullptr;
  for (const Json &u : users.list()) {
    if (!u["kCGSSessionOnConsoleKey"].yes()) continue;
    if (at) return {};
    at = &u;
  }
  if (!at || (*at)["kCGSSessionUserIDKey"].kind() != Json::Number || (*at)["kCGSSessionUserIDKey"].num() != uid || !(*at)["kCGSessionLoginDoneKey"].yes()) return {};
  const Json &l = (*at)["CGSSessionScreenIsLocked"];
  return l.yes() ? Json(true) : !at->has("CGSSessionScreenIsLocked") || l.is(false) ? Json(false) : Json();
}

Json consoleLocked() {
#ifdef __APPLE__
  const io_registry_entry_t root = IORegistryGetRootEntry(MACH_PORT_NULL);
  if (!root) return {};
  const CFTypeRef users = IORegistryEntryCreateCFProperty(root, CFSTR("IOConsoleUsers"), nullptr, 0);
  IOObjectRelease(root);
  if (!users) return {};
  Json l = Json::List{};
  if (CFGetTypeID(users) == CFArrayGetTypeID()) for (CFIndex k = 0; k < CFArrayGetCount(CFArrayRef(users)); k++) {
    const CFTypeRef u = CFArrayGetValueAtIndex(CFArrayRef(users), k);
    if (CFGetTypeID(u) != CFDictionaryGetTypeID()) continue;
    Json o = Json{std::initializer_list<std::pair<std::string, Json>>{}};
    for (const char *name : {"kCGSSessionOnConsoleKey", "kCGSSessionUserIDKey", "kCGSessionLoginDoneKey", "CGSSessionScreenIsLocked"}) {
      const CFStringRef key = CFStringCreateWithCString(nullptr, name, kCFStringEncodingUTF8);
      const void *v = CFDictionaryGetValue(CFDictionaryRef(u), key);
      CFRelease(key);
      if (!v) continue;
      double n = 0;
      if (CFGetTypeID(v) == CFBooleanGetTypeID()) o.set(name, bool(CFBooleanGetValue(CFBooleanRef(v))));
      else if (CFGetTypeID(v) == CFNumberGetTypeID() && CFNumberGetValue(CFNumberRef(v), kCFNumberDoubleType, &n)) o.set(name, n);
      else o.set(name, Json()); // something else: can't tell
    }
    l.push(o);
  }
  CFRelease(users);
  return lockedConsole(l, double(getuid()));
#else
  return {};
#endif
}

Spaces::Spaces(Clock &clock, Hooks h, bool several) : on_(std::move(h)), several_(several),
  look_(clock, [this](const char *c, Json a, Done fn) { on_.request(c, std::move(a), 0, std::move(fn)); }, [this] { on_.change(); }),
  switch_(clock, [this] {
    SpaceSwitch::Hooks s;
    s.request = [this](const char *c, Json a, Done fn) { on_.request(c, std::move(a), 0, std::move(fn)); };
    s.enabled = [this] { return on_.input() && on_.home(); };
    s.authorize = [this](const Who &c) { return gate(c); };
    s.target = [this](const Who &c) { return c ? viewed(c->device) : Json(); };
    s.reply = [this](const Who &c, const Json &m) { if (c) on_.send(c->device, m); };
    s.names = [this] { return offer()["named"]; };
    s.offerDisplays = [this] { return offer()["offerDisplays"].yes(); };
    return s;
  }()),
  refresh_(look_, {[this](const Who &c) { return gate(c); }, [this](const Who &c) { return c ? viewToken(viewed(c->device)) : Json(); }, [this](const Who &c, const Json &m) { if (c) on_.send(c->device, m); }}),
  shots_(clock, [this] {
    DisplayShots::Hooks s;
    s.request = [this](const char *c, Json a, Done fn) { on_.request(c, std::move(a), preview::kTimeout + 250, std::move(fn)); };
    s.cancelShot = [this] { on_.request("displayShotCancel", Json{std::initializer_list<std::pair<std::string, Json>>{}}, 0, [](const std::string &, const Json &) {}); };
    s.locked = [this](Done fn) { fn("", on_.locked()); };
    s.look = [this](Done fn) { on_.request("spacesLook", Json{std::initializer_list<std::pair<std::string, Json>>{}}, 2000, std::move(fn)); };
    s.sample = [this]() -> std::optional<DisplayShots::Sample> { return asked_ ? sample(sheet_) : std::nullopt; };
    s.send = [this](const Who &c, const Json &m) { // while its session still writes on it
      if (const Who now = c ? preview::outbound(session(c->device)) : nullptr; now && now == c && now->ws) on_.send(c->device, m);
    };
    return s;
  }()) {}

// ---- who is there ----

Who Spaces::conn(const std::string &id, const Raw &r) {
  if (!r.of) return nullptr;
  Known &k = conns_[r.of.get()];
  if (!k.conn || k.of.expired()) k.conn = std::make_shared<Conn>(), k.of = r.of;
  Conn &c = *k.conn;
  c.device = id, c.ws = r.ws, c.alt = r.alt, c.authed = r.authed, c.released = r.released, c.open = r.open;
  return k.conn;
}

// As it is now. A connection somebody still holds and no session has any more isn't there.
std::shared_ptr<spaces::Session> Spaces::session(const std::string &id) {
  for (auto it = conns_.begin(); it != conns_.end();) {
    Conn &c = *it->second.conn;
    if (c.device == id || it->second.of.expired()) c.authed = c.open = false;
    it->second.of.expired() ? it = conns_.erase(it) : ++it;
  }
  const auto l = on_.line(id);
  if (!l) return sessions_.erase(id), nullptr;
  auto &s = sessions_[id];
  if (!s) s = std::make_shared<spaces::Session>();
  s->link = conn(id, l->link), s->ctx = conn(id, l->ctx);
  s->linkUp = l->linkUp, s->hostUp = l->hostUp, s->connected = l->linkUp || l->hostUp;
  return s;
}
Who Spaces::from(const std::string &id, const void *ws) { return meshSource(session(id), ws); }
Still Spaces::gate(const Who &c) {
  if (!c) return {};
  if (several_) return meshGate([this, id = c->device] { return session(id); }, c);
  return streamInputGate(c, [this, id = c->device] { return preview::outbound(session(id)); });
}

// ---- what it sees ----

Json Spaces::viewed(const std::string &id) {
  const Json s = on_.screen(id);
  if (!some(s)) return {};
  const Json all = on_.displays();
  Json want;
  for (const Json &d : all.list()) if (some(d["id"]) && js::str(d["id"]) == js::str(s["want"])) want = Json{{"id", d["id"]}, {"virtual", d["virtual"]}};
  const std::string key = s["mode"].s() + ":" + (some(want) ? js::str(want["id"]) : "") + ":" + js::str(s["session"]);
  const int64_t generation = noteGeneration(views_[id], key);
  Json v = viewedDisplay(Json{{"viewer", s["viewer"]}, {"waitingPolicy", s["waiting"]}, {"sharing", s["sharing"]}, {"activeId", some(want) && js::str(s["activeId"]) == js::str(want["id"]) ? want["id"] : Json()}, {"want", want}});
  if (!some(v)) return {};
  v.set("generation", double(generation)), v.set("session", s["session"]);
  return v;
}
Json Spaces::offer() const { return catalogOffer(on_.displays(), several_, on_.remote(), on_.held()); }

void Spaces::state(const std::string &id, Json &m) {
  // Asked only while somebody is shown a display; the read counts while the first such one sees what it saw.
  const Json seen = viewed(id);
  if (some(seen)) {
    const auto all = on_.ids();
    const auto first = std::find_if(all.begin(), all.end(), [this](const std::string &x) { return some(viewed(x)); });
    if (first != all.end() && *first == id) {
      SpaceLook::Ask a;
      a.view = [this, id] { return viewToken(viewed(id)); };
      look_.refresh(std::move(a));
    }
  }
  const Json &look = look_.current(), o = offer();
  m.set("spaces", offerSpaces(look, seen));
  if (o["offerDisplays"].yes()) { // shared/screen-pick.js stateFields
    m.set("displays", o["named"]);
    const Json want = on_.screen(id)["want"];
    for (const Json &d : o["named"].list()) if (some(want) && d["id"].is(js::str(want))) m.set("displayId", d["id"]);
  }
  if (const Json c = desktopCatalog(look, seen, o["named"], o["offerDisplays"].yes()); some(c)) m.set("desktops", c);
  if (const std::string h = spaceHold(look); !h.empty()) m.set("spaceHold", h);
  m.set("input", on_.input() && on_.home()); // Android shows its touchpad cue only then
}

std::optional<DisplayShots::Sample> Spaces::sample(const std::string &id) {
  const Who c = preview::outbound(session(id));
  if (!preview::liveConn(c)) return {};
  const Json seen = viewed(id), o = offer();
  DisplayShots::Sample s;
  s.conn = c, s.sharing = on_.sharing(), s.input = on_.remote() && on_.input();
  s.catalog = desktopCatalog(look_.current(), seen, o["named"], o["offerDisplays"].yes());
  s.capture = count(seen["session"], 0), s.viewGen = count(seen["generation"], -1);
  return s;
}

// ---- what it asks ----

bool Spaces::message(const std::string &id, const Json &m, const void *ws) {
  const Json &t = m["t"];
  if (t.is("screen.space")) return switch_.message(m, from(id, ws)), true;
  if (t.is("screen.desktops")) return refresh_.message(m, from(id, ws)), true;
  if (t.is("screen.preview.want")) return want(id, m, ws), true;
  return t.is("screen.ctl") && pick(id, m);
}

// Only on the connection this one's session writes to.
void Spaces::want(const std::string &id, const Json &m, const void *ws) {
  const Who c = from(id, ws);
  const auto s = sample(id);
  if (!preview::authorizeWant(s ? s->conn : nullptr, c)) return;
  const bool its = asked_ && sheet_ == id;
  const Json n = preview::askEpoch(m["epoch"]);
  if (!m["on"].yes()) {
    if (its && shots_.epoch() && some(n) && n.num() == *shots_.epoch()) shots_.cancel(false);
    return;
  }
  if (!s->sharing || !s->input) return its ? shots_.cancel(true) : void();
  if (!some(n)) return;
  sheet_ = id, asked_ = true;
  shots_.watch(c, n);
}

// A real display picked there (shared/screen-pick.js viewerPick). With several devices that's the owner's alone.
bool Spaces::pick(const std::string &id, const Json &m) {
  const Json &d = m["displayId"];
  if (m["share"].is(false) || !on_.remote() || !some(d) || d.is("")) return false;
  if (several_) return true;
  if (m["mode"].is("extend")) return false;
  const Json o = offer();
  const std::string to = js::str(d);
  Json at;
  if (d.kind() == Json::String || d.kind() == Json::Number)
    for (const Json &x : o["named"].list()) if (x["id"].is(to)) at = Json(strtod(to.c_str(), nullptr));
  if (!some(at) || on_.held()) return on_.again(id), true; // its list is old, or it can't be taken: what is on now
  on_.mirror(at, m["share"].yes() && !on_.sharing());
  return true;
}

void Spaces::came(const std::string &id) { if (asked_ && sheet_ == id) shots_.cancel(true); }
void Spaces::gone(const std::string &id) { came(id), sessions_.erase(id), views_.erase(id); }

} // namespace td::mac
