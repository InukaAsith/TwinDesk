// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "macspaces.h"
#include "js.h"
#include "jstext.h"
#include <map>
#include <set>

namespace td::spaces {
namespace {
bool digits(const std::string &s, size_t most = std::string::npos) { return !s.empty() && s.size() <= most && s.find_first_not_of("0123456789") == std::string::npos; }
bool whole(const Json &v) { return v.kind() == Json::Number && std::trunc(v.num()) == v.num() && std::fabs(v.num()) <= 9007199254740991.0; } // Number.isSafeInteger
bool within(const Json &v, double low) { return whole(v) && v.num() >= low && v.num() <= 0xffffffff; }
bool text(const Json &v) { return v.kind() == Json::String; }
bool some(const Json &v) { return v.kind() != Json::Null; }
bool object(const Json &v) { return v.kind() == Json::Object; }
bool spaceId(const Json &v) { return text(v) && digits(v.s(), 20) && v.s() != "0"; }
bool same(const Json &a, const Json &b) { return a.kind() == b.kind() && (text(a) ? a.s() == b.s() : a.num() == b.num()); }
double number(const std::string &s) { // Number(s) of plain digits; anything else is 0
  Json v;
  return Json::parse(s, v) ? v.num() : digits(s) ? strtod(s.c_str(), nullptr) : 0; // 007
}
Json no(const char *why) { return Json{{"ok", false}, {"why", why}}; }

std::string label(const Json &v) {
  return js::cut(js::squeeze(js::truthy(v) ? js::str(v) : "", [](uint32_t c) {
    return c <= 0x1f || c == 0x7f || (c >= 0x200b && c <= 0x200f) || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069) || c == 0xfeff ? 2 : 0;
  }), 60);
}

struct Named {
  std::string id, name;
  bool primary;
};
std::vector<Named> namedRows(const Json &l) {
  std::vector<Named> o;
  for (const Json &d : l.list()) {
    if (!object(d)) continue;
    const std::string id = d["id"].kind() == Json::Number || text(d["id"]) ? js::str(d["id"]) : "";
    if (!digits(id, 16) || id == "0" || std::any_of(o.begin(), o.end(), [&](const Named &n) { return n.id == id; })) continue;
    o.push_back({id, label(js::truthy(d["name"]) ? d["name"] : d["label"]), d["primary"].yes()});
    if (o.size() >= kMaxDisplays) break;
  }
  return o;
}

struct Row {
  std::string uuid, cg, current;
  std::vector<std::string> spaces;
  ptrdiff_t index(const std::string &id) const {
    const auto x = std::find(spaces.begin(), spaces.end(), id);
    return x == spaces.end() ? -1 : x - spaces.begin();
  }
};
std::vector<Row> cleanLook(const Json &look) {
  std::vector<Row> o;
  for (const Json &d : look["displays"].list()) {
    if (!text(d["uuid"]) || d["uuid"].s().empty()) continue;
    Row r{d["uuid"].s(), "", "", {}};
    for (const Json &id : d["spaces"].list()) if (spaceId(id) && r.index(id.s()) < 0) r.spaces.push_back(id.s());
    if (r.spaces.empty()) continue;
    if (text(d["current"]) && r.index(d["current"].s()) >= 0) r.current = d["current"].s();
    const Json &c = d["cgId"];
    if (whole(c) && c.num() > 0) r.cg = js::str(c);
    else if (text(c) && digits(c.s()) && c.s() != "0") r.cg = c.s();
    o.push_back(std::move(r));
  }
  return o;
}

std::string askedDisplay(const Json &msg) {
  const Json &d = msg["displayId"];
  if (!some(d) || d.is("")) return "";
  const std::string id = js::str(d);
  return digits(id.substr(!id.empty() && id[0] == '-')) ? id : "";
}
std::string viewedId(const Json &viewed) {
  if (!some(viewed["id"])) return "";
  const std::string id = js::str(viewed["id"]);
  return digits(id, 16) && id != "0" ? id : "";
}

// Whose desktop each is, and whether two displays have one of them.
std::map<std::string, std::string> owners(const std::vector<Row> &l, bool &shared) {
  std::map<std::string, std::string> o;
  for (const Row &d : l) for (const std::string &id : d.spaces) if (const auto [x, fresh] = o.emplace(id, d.uuid); !fresh && x->second != d.uuid) shared = true;
  return o;
}
struct Of { // one display among the others
  const Row *mine = nullptr;
  bool others = false, unnamed = false, shared = false;
  std::map<std::string, std::string> owner;
};
Of of(const std::vector<Row> &l, const std::string &id) {
  Of o;
  o.owner = owners(l, o.shared);
  for (const Row &d : l) if (!o.mine && d.cg == id) o.mine = &d;
  for (const Row &d : l) o.others = o.others || (o.mine && d.uuid != o.mine->uuid), o.unnamed = o.unnamed || d.cg.empty();
  return o;
}
std::string mapWhy(const std::string &why) {
  static const std::set<std::string> known = {"spans", "display", "unavailable", "overview", "stale", "ambiguous", "composed", "accessibility"};
  return why == "shared" ? "spans" : known.count(why) ? why : "unavailable";
}
bool alive(const Who &c) { return c && c->authed && !c->released && c->ws && c->open; }
} // namespace

int dirOf(const Json &msg) {
  const Json &d = msg["dir"];
  return d.is("prev") || d.is(-1) ? -1 : d.is("next") || d.is(1) ? 1 : 0;
}

Json absoluteRequest(const Json &msg) {
  if (!msg.has("spaceId") && !msg.has("index") && !msg.has("count") && !msg.has("rev")) return {};
  if (some(msg["dir"]) && !msg["dir"].is("")) return Json{{"error", "space"}};
  if (!spaceId(msg["spaceId"]) || !whole(msg["index"]) || !whole(msg["count"]) || !whole(msg["rev"])) return Json{{"error", "space"}};
  const std::string display = askedDisplay(msg);
  if (display.empty()) return Json{{"error", "display"}};
  return Json{{"spaceId", msg["spaceId"]}, {"index", msg["index"]}, {"count", msg["count"]}, {"rev", msg["rev"]}, {"displayId", display}};
}

// The display the viewer is really shown. None while the picture is off, settling, or still the one before.
Json viewedDisplay(const Json &s) {
  if (!js::truthy(s) || (s["viewer"].kind() == Json::Bool && !s["viewer"].yes()) || s["waitingPolicy"].yes() || !s["sharing"].yes() || s["choiceMode"].is("none")) return {};
  const Json &want = s["want"];
  if (!some(want["id"]) || !some(s["activeId"]) || !same(s["activeId"], want["id"])) return {};
  return want;
}

Json resolveTarget(const Json &target, const Json &msg) {
  if (!some(target["id"])) return no("target");
  const std::string id = js::str(target["id"]), asked = askedDisplay(msg);
  if (!digits(id) || id == "0") return no("target");
  if (some(msg["displayId"]) && !msg["displayId"].is("") && asked.empty()) return no("display");
  if (!asked.empty() && asked != id) return no("display");
  return Json{{"ok", true}, {"displayId", id}};
}

Json viewToken(const Json &target) {
  const Json r = resolveTarget(target, Json(std::initializer_list<std::pair<std::string, Json>>{}));
  if (!r["ok"].yes()) return {};
  Json o{{"displayId", r["displayId"]}};
  if (target.has("generation")) o.set("generation", whole(target["generation"]) && target["generation"].num() >= 0 ? target["generation"] : Json());
  if (target.has("session")) o.set("session", whole(target["session"]) && target["session"].num() > 0 ? target["session"] : Json());
  return o;
}

bool sameView(const Json &a, const Json &b) {
  if (!object(a) || !object(b) || !same(a["displayId"], b["displayId"])) return false;
  const auto both = [&](const char *k) { return a.has(k) == b.has(k) && (!a.has(k) || (some(a[k]) && same(a[k], b[k]))); };
  return both("session") && both("generation");
}

bool fenceView(const Json &a, const Json &b) {
  if (a.kind() == Json::Bool || b.kind() == Json::Bool) return false;
  if (!some(a) && !some(b)) return true;
  return some(a) && some(b) && sameView(a, b);
}

int64_t noteGeneration(Slot &s, const std::string &key) {
  if (s.key != key) s.key = key, s.generation++;
  return s.generation;
}

Json desktopCatalog(const Json &look, const Json &viewed, const Json &displays, bool offer) {
  const std::vector<Row> rows = cleanLook(look);
  const std::vector<Named> named = namedRows(displays);
  struct Pick {
    const Row *row;
    std::string name;
    bool primary;
  };
  std::vector<Pick> picked;
  const auto by = [&](const std::string &id) { const Row *o = nullptr; for (const Row &r : rows) if (r.cg == id) o = &r; return o; };
  const auto seen = [&](const std::string &id) { return std::any_of(picked.begin(), picked.end(), [&](const Pick &p) { return p.row->cg == id; }); };
  const auto add = [&](const std::string &id) {
    const Row *r = by(id);
    if (!r || seen(id) || picked.size() >= kMaxDisplays) return;
    const auto n = std::find_if(named.begin(), named.end(), [&](const Named &x) { return x.id == id; });
    picked.push_back(n == named.end() ? Pick{r, "", false} : Pick{r, n->name, n->primary});
  };
  const std::string vid = viewedId(viewed);
  if (offer) {
    for (const Named &n : named) add(n.id);
    // Extend's virtual display is no choice, but it's the picture on the screen: it stays, in the last one's place.
    if (!vid.empty() && !seen(vid) && by(vid) && picked.size() >= kMaxDisplays) picked.pop_back();
  }
  if (!vid.empty()) add(vid);
  if (picked.empty()) return {};
  Json l = Json::List{}, marks = Json::List{};
  for (const Pick &p : picked) {
    Json ids = Json::List{};
    for (const std::string &id : p.row->spaces) if (ids.list().size() < kMaxListed) ids.push(id);
    const Json current = p.row->current.empty() ? -1 : int(p.row->index(p.row->current)), count = p.row->spaces.size(), cut = p.row->spaces.size() > kMaxListed;
    l.push(Json{{"id", p.row->cg}, {"name", p.name}, {"primary", p.primary}, {"current", current}, {"count", count}, {"truncated", cut}, {"spaces", ids}});
    marks.push(Json{{"id", p.row->cg}, {"current", current}, {"count", count}, {"truncated", cut}, {"spaces", ids}});
  }
  const std::string viewing = !vid.empty() && seen(vid) ? vid : "";
  const Json gen = !viewing.empty() && within(viewed["generation"], 0) ? viewed["generation"] : Json(), capture = within(viewed["session"], 1) ? viewed["session"] : Json();
  // The capture's session is in it: a new picture can't go by an old list.
  uint32_t rev = 2166136261;
  for (const char c : Json{{"viewing", viewing}, {"viewGen", gen}, {"capture", some(capture) ? capture : Json(0)}, {"displays", marks}}.text()) rev = (rev ^ uint8_t(c)) * 16777619;
  Json o{{"rev", rev}, {"viewing", viewing}, {"displays", l}};
  if (some(gen)) o.set("viewGen", gen);
  if (some(capture)) o.set("capture", capture);
  return o;
}

Json shareable(const Json &displays) {
  Json o = Json::List{};
  const auto dim = [](const Json &v) { const double n = std::floor((text(v) ? number(v.s()) : v.num()) + 0.5); return n > 0 && n <= 16384 ? n : 0; };
  for (const Json &d : displays.list()) {
    if (!js::truthy(d) || js::truthy(d["virtual"])) continue;
    const Json &v = d["id"];
    std::string id;
    if (whole(v)) id = js::str(v);
    else if (text(v) && digits(v.s().substr(!v.s().empty() && v.s()[0] == '-')))
      if (const Json n = v.s()[0] == '-' ? -number(v.s().substr(1)) : number(v.s()); whole(n)) id = js::str(n);
    if (id.empty() || std::any_of(o.list().begin(), o.list().end(), [&](const Json &x) { return x["id"].s() == id; })) continue;
    const Json &name = js::truthy(d["label"]) ? d["label"] : d["name"];
    std::string n = js::cut(js::squeeze(js::truthy(name) ? js::str(name) : "Display", [](uint32_t c) { return c <= 0x1f || c == 0x7f ? 2 : 0; }), 60);
    if (n.empty()) n = "Display";
    o.push(Json{{"id", id}, {"name", n}, {"primary", js::truthy(d["primary"])}, {"w", dim(some(d["pixelWidth"]) ? d["pixelWidth"] : d["w"])}, {"h", dim(some(d["pixelHeight"]) ? d["pixelHeight"] : d["h"])}});
    if (o.list().size() >= kMaxDisplays) break;
  }
  return o;
}
Json catalogOffer(const Json &displays, bool mesh, bool remote, bool held) {
  const Json named = shareable(displays);
  return Json{{"named", named}, {"offerDisplays", !mesh && remote && !held && !named.list().empty()}};
}

// More than one display and a desktop they share: a refusal. With one display nothing else can move with it.
Json planSwitch(const Json &look, const Json &q) {
  const Json &dir = q["dir"];
  if (!dir.is(-1) && !dir.is(1)) return no("dir");
  const std::string id = some(q["displayId"]) ? js::str(q["displayId"]) : "";
  if (!digits(id) || id == "0") return no("display");
  const auto l = cleanLook(look);
  if (l.empty()) return no("unavailable");
  const Of d = of(l, id);
  if (!d.mine || d.mine->current.empty()) return no(d.mine ? "unavailable" : "display");
  if (!look["composed"].yes()) return no("composed");
  if (d.others && (look["spans"].yes() || d.shared)) return no("spans");
  if (d.others && d.unnamed) return no("unavailable");
  const auto next = d.mine->index(d.mine->current) + dir.i();
  if (next < 0 || next >= ptrdiff_t(d.mine->spaces.size())) return Json{{"ok", false}, {"why", "edge"}, {"edge", dir.i() < 0 ? "first" : "last"}};
  const std::string &space = d.mine->spaces[size_t(next)];
  if (d.owner.at(space) != d.mine->uuid) return no("spans");
  return Json{{"ok", true}, {"spaceId", space}, {"displayId", id}, {"index", int(next)}, {"count", d.mine->spaces.size()}};
}

Json planSelect(const Json &look, const Json &q) {
  const std::string id = some(q["displayId"]) ? js::str(q["displayId"]) : "", space = text(q["spaceId"]) ? q["spaceId"].s() : "";
  if (!digits(id) || id == "0") return no("display");
  if (!digits(space, 20) || space == "0") return no("space");
  const Json &index = q["index"], &count = q["count"], &rev = q["rev"];
  if (!whole(index) || index.num() < 0 || index.num() >= kMaxListed) return no("space");
  if (!whole(count) || count.num() <= index.num() || count.num() > kMaxCount) return no("space");
  if (!within(rev, 0)) return no("stale");
  const auto l = cleanLook(look);
  if (l.empty()) return no("unavailable");
  const Of d = of(l, id);
  if (!d.mine || d.mine->current.empty()) return no(d.mine ? "unavailable" : "display");
  if (d.mine->spaces.size() != size_t(count.num()) || d.mine->spaces[size_t(index.num())] != space) return no("stale");
  const Json cat = desktopCatalog(look, q["viewed"], q["named"], js::truthy(q["offerDisplays"]));
  if (!some(cat) || cat["rev"].num() != rev.num()) return no("stale");
  if (std::none_of(cat["displays"].list().begin(), cat["displays"].list().end(), [&](const Json &x) { return x["id"].s() == id; })) return no("display");
  const bool already = d.mine->current == space;
  Json ok{{"ok", true}};
  if (already) ok.set("already", true);
  ok.set("spaceId", space), ok.set("displayId", id), ok.set("index", index), ok.set("count", count);
  if (!look["composed"].yes()) return already ? ok : no("composed");
  if (d.others && (look["spans"].yes() || d.shared || d.owner.at(space) != d.mine->uuid)) return already ? ok : no("spans");
  if (d.others && d.unnamed) return no("unavailable");
  return ok;
}

bool offerSpaces(const Json &look, const Json &viewed) {
  if (!look["ax"].yes() || look["inputHeld"].yes() || !some(viewed["id"])) return false;
  const std::string id = js::str(viewed["id"]);
  if (!digits(id) || id == "0") return false;
  return planSwitch(look, Json{{"displayId", id}, {"dir", 1}})["ok"].yes() || planSwitch(look, Json{{"displayId", id}, {"dir", -1}})["ok"].yes();
}
std::string spaceHold(const Json &look) { return !look["inputHeld"].yes() ? "" : look["holdWhy"].is("overview") ? "overview" : "accessibility"; }

Still streamInputGate(const Who &ctx, std::function<Who()> current) {
  if (!alive(ctx) || ctx->device.empty()) return {};
  const Who now = current();
  if (!alive(now) || now->ws != ctx->ws || now->device != ctx->device) return {};
  return [ctx, current = std::move(current), ws = ctx->ws, device = ctx->device] {
    const Who now = current();
    return alive(ctx) && alive(now) && now->ws == ws && now->device == device;
  };
}
namespace {
bool owns(const std::shared_ptr<Session> &s, const Who &source) {
  if (!s || !s->connected || !source) return false;
  return s->linkUp ? s->link == source : s->hostUp && s->ctx == source;
}
} // namespace
Still meshGate(std::function<std::shared_ptr<Session>()> session, const Who &source) {
  if (!alive(source) || !owns(session(), source)) return {};
  return [session = std::move(session), source, ws = source->ws] { return alive(source) && source->ws == ws && owns(session(), source); };
}
Who meshSource(const std::shared_ptr<Session> &s, const void *sock) {
  if (!s || !sock) return nullptr;
  if (s->link && s->link->ws == sock) return s->link;
  return s->ctx && (s->ctx->ws == sock || s->ctx->alt == sock) ? s->ctx : nullptr;
}

// ---- moving one ----

struct SpaceSwitch::Run {
  Json msg, captured, absolute;
  Who ctx;
  Still still;
  int dir = 0;
  std::string display, token;
  bool pressing = false, aborting = false, aborted = false;
  std::vector<std::function<void()>> then; // once the abort is answered
  int timer = 0;
};

SpaceSwitch::~SpaceSwitch() { if (now_) clock_.cancel(now_->timer), now_->then.clear(); }

void SpaceSwitch::message(const Json &msg, const Who &ctx) {
  const auto r = std::make_shared<Run>();
  // Who asked, and what they looked at, as of now: a later connection doesn't inherit it.
  r->msg = msg, r->ctx = ctx, r->still = on_.authorize(ctx), r->captured = viewToken(on_.target(ctx));
  waits_.push_back(r);
  if (!now_) next();
}
void SpaceSwitch::next() {
  if (now_ || waits_.empty()) return;
  now_ = waits_.front(), waits_.pop_front();
  one(R(now_)); // its own hold: now_ is let go of in done()
}
Json SpaceSwitch::live(const Run &r) const { return viewToken(on_.target(r.ctx)); }
std::string SpaceSwitch::lost(const Run &r) const { return !r.still() ? "stale" : !on_.enabled() ? "input" : !sameView(r.captured, live(r)) ? "display" : ""; }

void SpaceSwitch::one(const R &r) {
  r->absolute = absoluteRequest(r->msg);
  r->dir = object(r->absolute) ? 0 : dirOf(r->msg);
  if (!r->still) return done(r, no("unauthorized"));
  if (!on_.enabled()) return done(r, no("input"));
  if (!r->still()) return done(r, no("stale"));
  if (r->absolute.has("error")) return done(r, no(r->absolute["error"].c()));
  if (!object(r->absolute) && !r->dir) return done(r, no("dir"));
  if (!object(r->captured)) return done(r, no("target"));
  const Json to = resolveTarget(Json{{"id", r->captured["displayId"]}}, r->msg);
  if (!to["ok"].yes()) return done(r, no(to["why"].c()));
  r->display = to["displayId"].s();
  if (!sameView(r->captured, live(*r))) return done(r, no("display"));
  on_.request("spacesLook", Json(std::initializer_list<std::pair<std::string, Json>>{}), [this, r, a = std::weak_ptr<char>(alive_)](const std::string &why, const Json &look) {
    if (!a.expired()) looked(r, why, look);
  });
}

void SpaceSwitch::looked(const R &r, const std::string &why, const Json &look) {
  if (!why.empty()) return done(r, no("unavailable"));
  if (const std::string l = lost(*r); !l.empty()) return done(r, no(l.c_str()));
  if (!look["ax"].yes()) return done(r, no("accessibility"));
  if (look["inputHeld"].yes()) return done(r, no(look["holdWhy"].is("overview") ? "overview" : "accessibility"));
  Json plan;
  if (object(r->absolute)) {
    const Json names = on_.names ? on_.names() : Json(Json::List{});
    if (!some(names)) return done(r, no("unavailable"));
    Json viewed = r->captured, q = r->absolute;
    viewed.set("id", r->captured["displayId"]);
    q.set("displayId", r->display), q.set("viewed", viewed), q.set("named", names), q.set("offerDisplays", on_.offerDisplays && on_.offerDisplays());
    plan = planSelect(look, q);
  } else plan = planSwitch(look, Json{{"displayId", r->display}, {"dir", r->dir}});
  if (!plan["ok"].yes() || plan["already"].yes()) return done(r, plan);
  press(r, plan);
}

// The helper says when it's ready to press, and presses only at the second word: who asked is looked at in between, and all
// the while, so a session that's gone is told to it before the press.
void SpaceSwitch::press(const R &r, const Json &plan) {
  r->token = std::to_string(++seq_), r->pressing = true;
  watch(r);
  const std::weak_ptr<char> a = alive_;
  const auto fail = [this, r](const std::string &why) { abort(r, [this, r, why] { done(r, no(why.c_str())); }); };
  on_.request("spacesSwitch", Json{{"displayId", number(plan["displayId"].s())}, {"spaceId", plan["spaceId"]}, {"index", plan["index"]}, {"count", plan["count"]}, {"token", r->token}},
              [this, r, a, fail](const std::string &why, const Json &armed) {
    if (a.expired()) return;
    if (!why.empty()) return fail(mapWhy(why));
    if (r->aborting || !lost(*r).empty() || !armed["phase"].is("armed") || !armed["token"].is(r->token)) return abort(r, [this, r] {
      const std::string l = lost(*r);
      done(r, no(l.empty() ? "stale" : l.c_str()));
    });
    on_.request("spacesCommit", Json{{"token", r->token}}, [this, r, a](const std::string &why, const Json &) {
      if (a.expired()) return;
      if (why.empty()) return done(r, Json{{"ok", true}});
      abort(r, [this, r, why] {
        const std::string l = lost(*r);
        done(r, no((l.empty() ? mapWhy(why) : l).c_str()));
      });
    });
  });
}
void SpaceSwitch::watch(const R &r) {
  r->timer = clock_.after(5, [this, r] {
    r->timer = 0;
    if (!r->pressing) return;
    if (!lost(*r).empty()) abort(r, {});
    if (!r->aborting) watch(r);
  });
}
void SpaceSwitch::abort(const R &r, std::function<void()> then) {
  if (r->aborted) return then ? then() : void();
  if (then) r->then.push_back(std::move(then));
  if (std::exchange(r->aborting, true)) return;
  on_.request("spacesAbort", Json{{"token", r->token}}, [r, a = std::weak_ptr<char>(alive_)](const std::string &, const Json &) {
    if (a.expired()) return;
    r->aborted = true;
    for (const auto &f : std::exchange(r->then, {})) f();
  });
}

void SpaceSwitch::done(const R &r, const Json &b) {
  if (now_ != r) return;
  r->pressing = false, clock_.cancel(std::exchange(r->timer, 0));
  Json m{{"t", "screen.space.result"}, {"ok", b["ok"].yes()}};
  if (!b["ok"].yes()) m.set("why", b["why"]);
  if (b.has("edge")) m.set("edge", b["edge"]);
  if (b["already"].yes()) m.set("already", true);
  if (r->dir) m.set("dir", r->dir < 0 ? "prev" : "next");
  now_ = nullptr;
  const std::weak_ptr<char> a = alive_;
  on_.reply(r->ctx, m);
  if (!a.expired()) next();
}

// ---- looking ----

std::string finger(const Json &look) {
  if (!js::truthy(look)) return "";
  Json l = Json::List{};
  for (const Json &d : look["displays"].list()) {
    Json ids = Json::List{};
    for (const Json &id : d["spaces"].list()) ids.push(js::str(id));
    l.push(Json{{"cgId", some(d["cgId"]) ? js::str(d["cgId"]) : ""}, {"current", some(d["current"]) ? js::str(d["current"]) : ""}, {"spaces", ids}});
  }
  const Json &h = look["holdWhy"];
  return Json{{"composed", look["composed"].yes()}, {"spans", look["spans"].yes()}, {"ax", look["ax"].yes()}, {"inputHeld", look["inputHeld"].yes()}, {"holdWhy", h.is("overview") || h.is("accessibility") ? h : Json("")}, {"displays", l}}.text();
}

void SpaceLook::refresh(Ask ask) {
  if (!request_) return;
  if (busy_) return again_ = true, againForce_ = againForce_ || ask.force, againAsk_ = std::move(ask), void();
  if (!ask.force && at_ && clock_.now() - at_ < 1000) return;
  busy_ = true;
  const Json started = ask.view ? ask.view() : Json();
  request_("spacesLook", Json(std::initializer_list<std::pair<std::string, Json>>{}), [this, ask, started, a = std::weak_ptr<char>(alive_)](const std::string &why, const Json &v) {
    if (!a.expired()) finish(ask, started, why.empty() && (object(v) || v.kind() == Json::Array) ? v : Json());
  });
}
void SpaceLook::finish(const Ask &ask, const Json &started, const Json &look) {
  const bool stale = (ask.still && !ask.still()) || (ask.view && !fenceView(started, ask.view()));
  busy_ = false, at_ = clock_.now();
  const bool again = std::exchange(again_, false), force = std::exchange(againForce_, false);
  Ask next = std::exchange(againAsk_, {});
  const std::weak_ptr<char> a = alive_;
  if (stale) {
    if (ask.stale) ask.stale();
  } else {
    look_ = look;
    const std::string f = finger(look);
    const bool other = std::exchange(finger_, f) != f;
    if ((other || ask.force) && changed_) changed_();
    if (!a.expired() && ask.fresh) ask.fresh();
  }
  if (a.expired() || !again) return;
  next.force = next.force || force;
  refresh(std::move(next));
}

void DesktopRefresh::message(const Json &msg, const Who &ctx) {
  const Still still = on_.authorize(ctx);
  if (!still) return;
  const auto say = [this, ctx, still, epoch = within(msg["epoch"], 0) ? msg["epoch"] : Json(0)](bool ok) {
    if (!still()) return;
    Json m{{"t", "screen.desktops"}, {"ok", ok}, {"epoch", epoch}};
    if (!ok) m.set("why", "stale");
    on_.reply(ctx, m);
  };
  look_.refresh({true, still, [this, ctx] { return on_.view(ctx); }, [say] { say(true); }, [say] { say(false); }});
}

} // namespace td::spaces
