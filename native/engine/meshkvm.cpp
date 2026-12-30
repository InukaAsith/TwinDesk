// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "meshkvm.h"
#include <algorithm>

namespace td {
namespace {

constexpr int kTakeMs = 1000, kSilenceMs = 2000, kSilenceBleMs = 6000, kMoveBleMs = 16, kMoveMaxMs = 16, kDwellMs = 150, kKeepaliveMs = 500, kDeadmanMs = 1500, kDoubleTapMs = 400,
              kToggleGapMs = 300, kRequestMs = 3000, kPortalVersion = 3;
constexpr double kBleBacklog = 512, kIpBacklog = 64 * 1024;
const char *const kOffBle = "Cursor sharing is off over Bluetooth";
const char *const kOs[] = {"mac", "win", "linux"}, *const kMode[] = {"home", "driving", "driven"};

bool no(const Json &v) { return v.kind() == Json::Bool && !v; } // === false
double number(const Json &v) { // Number(v) || 0
  if (v.kind() == Json::String) {
    char *end = nullptr;
    const double d = strtod(v.c(), &end);
    return v.s().empty() || *end || !std::isfinite(d) ? 0 : d;
  }
  return std::isfinite(v.num()) ? v.num() : 0;
}
double finite(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) ? v.num() : 0; }
bool isNumber(const Json &v) { return v.kind() == Json::Number; }
bool isInt(const Json &v) { return isNumber(v) && std::isfinite(v.num()) && v.num() == std::floor(v.num()); }
std::string said(const Json &m, const char *key) { return m.has(key) ? js::str(m[key]) : "undefined"; } // for the log
std::string word(bool b) { return b ? "true" : "false"; }
Json name(Side s) { return s == NoSide ? Json() : Json(kSides[s]); }
std::string text(Side s) { return s == NoSide ? "null" : kSides[s]; }
Json names(const std::vector<Side> &l) {
  Json o = Json::List{};
  for (const Side s : l) o.push(kSides[s]);
  return o;
}
std::string joined(const Json &l) {
  std::string o;
  for (const Json &x : l.list()) o += (o.empty() ? "" : ",") + x.s();
  return o;
}
std::vector<std::string> strings(const Json &l) {
  std::vector<std::string> o;
  for (const Json &x : l.list()) if (x.kind() == Json::String) o.push_back(x.s());
  return o;
}
Json list(const std::vector<std::string> &l) {
  Json o = Json::List{};
  for (const std::string &x : l) o.push(x);
  return o;
}
Json message(const char *t) { return Json{{"t", t}}; }
Json onOff(bool on) { return Json{{"on", on}}; }
Json placed(const Json &side, Json offset) { return Json{{"side", side}, {"offset", std::move(offset)}}; }
void add(Json &to, const Json &from) { // ...from
  for (const auto &[key, v] : from.map()) to.set(key, v);
}
void copy(Json &to, const Json &from, const char *key) { // a field that isn't there stays so
  if (from.has(key)) to.set(key, from[key]);
}
bool isKey(const Json &m) { return m["t"].is("k.kd") || m["t"].is("k.ku"); }
bool isInput(const Json &m) { return isKey(m) || m["t"].is("k.mm") || m["t"].is("k.md") || m["t"].is("k.mu") || m["t"].is("k.wh"); }
std::string six(double v) { // toFixed(6) of 0 to 1: halves go up, where printf has them go to the even one
  char b[24];
  const double n = v * 128; // the only halves there are: odd 128ths
  if (n == std::floor(n) && std::fmod(n, 2) == 1) v = (std::floor(v * 1e6) + 1) / 1e6;
  snprintf(b, sizeof b, "%.6f", v);
  for (char &c : b) if (c == ',') c = '.'; // where people write it so
  return b;
}

} // namespace

HelperCalls MeshKvm::calls() {
  return {[this](const std::string &cmd, Json args, std::function<void(bool, const Json &)> done) { h_.request(cmd, std::move(args), kRequestMs, std::move(done)); },
          [this](const std::string &cmd, Json args) { h_.helper(cmd, std::move(args)); }};
}

MeshKvm::MeshKvm(Clock &clock, LayoutSync &layout, Options o, Hooks h)
    : clock_(clock), layout_(layout), o_(std::move(o)), h_(std::move(h)), mac_(o_.os == Mac), win_(o_.os == Win), s_(o_.settings), selected_(o_.selected), silent_([this] { return double(clock_.now()); }),
      // Moves summed while driving, sent as one: paced for Bluetooth, and held while the link is backed up, so the pointer
      // never goes through old ones. And the same for those that came in together, on the driven side.
      moves_(clock, {[this](double x, double y) { if (mode_ == Driving) driveMove(x, y); }, o_.later, [this] { return movesBle() ? kMoveBleMs : 0; },
                     [this] { return lanes_.drive.quiet() ? 0 : movesBle() ? h_.bleQueued() : partner_.empty() || bridged(partner_) ? 0 : h_.queued(partner_); },
                     [this] { return movesBle() ? kBleBacklog : kIpBacklog; }, [this] { return movesBle() ? INFINITY : kMoveMaxMs; }}),
      injectMoves_(clock, {[this](double x, double y) { if (mode_ == Driven) h_.inject(x, y); }, o_.later, nullptr, nullptr, nullptr, nullptr}),
      lanes_({[this](const std::string &id) {
                const Peer *p = bridged(id) ? nullptr : peer(id);
                return p && p->connected && !p->ble && p->lane && p->lane->started() ? p->lane : LanePtr();
              },
              [this](const std::string &id) { const Peer *p = peer(id); return p ? p->lane : LanePtr(); },
              [this] { return partner_; }, [this] { return uint32_t(peerRoute_); }, [this](double x, double y, const std::string &id) { laneMove(x, y, id); },
              [this](const Json &m, const std::string &id) { m["t"].is("k.ge") ? gesture(m, id) : mac_ ? inputMac(m, id) : input(m, id); }, [this] { return k()["speed"].num(1); }}),
      keys_(clock, calls(), [this] { return win_ && s_["keys"]["typeTheirs"].yes(); }), presets_(PresetInput::Os(o_.os), [this](const Json &m) { injectEv(m); }, [this] { keys_.refresh(); }),
      lockKey_([this] { return s_["keys"]["lockKeys"].s(); }), jumps_([this] { return k()["jumps"]; }, [this](const std::string &id) { jumpTo(id); }),
      caps_(clock, calls(), CapsSync::Os(o_.os), o_.soon) {
  if (mac_) every(silence_, 250, [this] { silenceCheck(); });
}
MeshKvm::~MeshKvm() {
  for (const int t : {accept_, keepalive_, silence_, pinch_}) clock_.cancel(t);
}
void MeshKvm::every(int &timer, int ms, std::function<void()> fn) {
  timer = clock_.after(ms, [this, &timer, ms, fn] {
    const int was = timer;
    fn();
    if (timer == was) every(timer, ms, fn); // nobody stopped it or began another
  });
}

// ---- the devices ----

const MeshKvm::Peer *MeshKvm::peer(const std::string &id) const {
  if (id.empty()) return nullptr;
  for (const Peer &p : peers_) if (p.id == id) return &p;
  return nullptr;
}
bool MeshKvm::up(const std::string &id) const {
  const Peer *p = peer(id);
  return p && p->connected;
}
Ids MeshKvm::connected() const {
  Ids o;
  for (const Peer &p : peers_) if (p.connected) o.push_back(p.id);
  return o;
}
std::string MeshKvm::osOf(const std::string &id) const {
  const Peer *p = peer(id);
  return p ? p->os : "mac";
}
bool MeshKvm::isPhone(const std::string &id) const {
  const std::string os = osOf(id);
  return os == "android" || os == "ios";
}
std::string MeshKvm::nameOf(const std::string &id) const {
  const Peer *p = peer(id);
  return p ? p->name : id.empty() ? "?" : js::cut(id, 8);
}
std::string MeshKvm::them(std::string s, const std::string &id) { // the Mac's messages name it; gone already: as we knew it last
  if (up(id)) lastName_ = peer(id)->name;
  for (size_t at; (at = s.find("{them}")) != std::string::npos;) s.replace(at, 6, lastName_.empty() ? "The other computer" : lastName_);
  return s;
}
bool MeshKvm::bleTo(const std::string &id) const {
  const Peer *p = peer(id);
  return p && p->connected && p->ble;
}
// Over Bluetooth off: nothing crosses while its session runs through it.
bool MeshKvm::pausedFor(const std::string &id) const { return no(k()["ble"]) && bleTo(id); }
bool MeshKvm::linked() const { return !no(k()["linked"]); }
bool MeshKvm::linkedFor(const std::string &id) const { return !id.empty() && id == selected_ ? linked() : !id.empty() && !no(k()["linkedBy"][id]); }
bool MeshKvm::reaches(const std::string &id) const {
  return up(id) && !((mac_ || win_) && osOf(id) == "ios") && linkedFor(id) && !pausedFor(id) && h_.allowed(id, true); // an iPhone can't be driven
}
bool MeshKvm::canDrive(const std::string &id) const { return reaches(id) && (mac_ || k()["mouse"] || k()["keyboard"]); }
Side MeshKvm::sideTo(const std::string &id) const {
  if (id.empty()) return NoSide;
  const auto e = layout_.neighbors();
  for (int s = 0; s < 4; s++) if (e.side[s] == id) return Side(s);
  return NoSide;
}
bool MeshKvm::select(const std::string &id) {
  if (!up(id)) return false;
  if (id != selected_) h_.select(id), selected(id);
  return true;
}

void MeshKvm::up(Peer p) {
  const std::string id = p.id;
  const auto had = std::find_if(peers_.begin(), peers_.end(), [&](const Peer &x) { return x.id == id; });
  const bool dialled = p.dialled;
  if (had != peers_.end()) *had = std::move(p);
  else peers_.push_back(std::move(p));
  lanes_.attach(id);
  if (!mac_) dragPolicy_.erase(id), sentPolicy_.reset(); // config sends ours again
  if (dialled) { // it gets its side of it and our switch
    const Side side = sideTo(id);
    if (side != NoSide) send(id, Json{{"t", "kvm.layout"}, {"pcSide", kSides[side]}});
    send(id, Json{{"t", "kvm.link"}, {"on", linkedFor(id)}});
  }
  config();
}
void MeshKvm::down(const std::string &id) {
  for (Peer &p : peers_) if (p.id == id) p.connected = false;
  if (mode_ != Home && id == partner_) {
    if (!mac_) linkLost("{Name} disconnected");
    else if (mode_ == Driving) goHome(them("{them} disconnected", id), true);
    else drivenHome(them("{them} disconnected", id));
  }
  if (locked_ && connected().empty()) locked_ = false;
  config();
}
void MeshKvm::transport(const std::string &id, bool ble) {
  for (Peer &p : peers_) if (p.id == id) p.ble = ble;
  mac_ ? bleCheck(id) : config();
}
void MeshKvm::forget(const std::string &id) {
  layout_.remove(id);
  config();
  lanes_.forget(id);
  peers_.erase(std::remove_if(peers_.begin(), peers_.end(), [&](const Peer &p) { return p.id == id && !p.connected; }), peers_.end());
}
void MeshKvm::selected(const std::string &id) {
  selected_ = id;
  const Json by = k()["linkedBy"];
  if (!id.empty() && by.has(id) && by[id].num() != linked()) { // the switch shows its pair; the pointer stays where it is
    set("linked", by[id]);
    save();
    h_.change();
  }
  config();
}
void MeshKvm::settings(Json s) {
  const Json was = std::exchange(s_, std::move(s))["kvm"];
  if (!mac_) return config();
  if (was["linked"].text() != k()["linked"].text()) {
    const bool on = linked();
    set("linked", was["linked"]); // setLinked does the work: home first, the other told
    return setLinked(on);
  }
  bleCheck(partner_);
  if (mode_ == Driving && !h_.allowed(partner_, true)) goHome("Turned off", true);
  if (mode_ == Driven && !h_.allowed(partner_, false)) sendHome({}, "Turned off");
}
void MeshKvm::layoutChanged() {
  config();
  for (const std::string &id : connected()) {
    const Side side = sideTo(id);
    if (side != NoSide) send(id, Json{{"t", "kvm.layout"}, {"pcSide", kSides[side]}}); // its edge towards us is the opposite one
  }
}
// From an app for one device: the edge of its screen that leads here, so it sits beyond our opposite one. A mesh device's changes nothing.
void MeshKvm::onOldLayout(const Json &m, const std::string &from) {
  const Peer *p = peer(from);
  const Side side = opposite(sideOf(m["pcSide"]));
  if (!p || p->mesh || side == NoSide || sideTo(from) == side) return;
  const auto map = layout_.view();
  const auto *me = map.cells.find(o_.self);
  if (!me) return;
  layout_.place(from, me->x + (side == Left ? -1 : side == Right ? 1 : 0), me->y + (side == Top ? -1 : side == Bottom ? 1 : 0));
}

// ---- its switches ----

void MeshKvm::setLinkedBy(const std::string &id, bool on) {
  Json by = k()["linkedBy"];
  by.set(id, on);
  set("linkedBy", std::move(by));
}
// The one switch. Through Bluetooth, with sharing on, it's Over Bluetooth: off there leaves it on for Wi-Fi.
void MeshKvm::setShared(bool on) {
  if (onBle() && linked()) return setBle(on);
  if (on && onBle()) set("ble", true); // saved with the other
  setLinked(on);
}
void MeshKvm::setBle(bool on) {
  if (on == !no(k()["ble"])) return;
  set("ble", on);
  save();
  mac_ ? bleCheck(selected_) : config(); // off: everything home first
  linkedNow(on, true, true);
  h_.change();
}
void MeshKvm::bleCheck(const std::string &id) {
  config();
  if (partner_.empty() || id != partner_ || !pausedFor(partner_)) return;
  if (mode_ == Driving) goHome(kOffBle, true);
  else if (mode_ == Driven) sendHome({}, kOffBle);
}
void MeshKvm::setLinked(bool on, bool tell, bool card) {
  const std::string id = up(selected_) ? selected_ : "";
  if (!id.empty()) setLinkedBy(id, on);
  if (on == linked()) {
    if (!id.empty()) save();
    return;
  }
  if (!on) home();
  set("linked", on);
  if (on && !mac_) set("mouse", true); // the one switch turns the mouse on with it
  save();
  if (tell && !id.empty()) send(id, Json{{"t", "kvm.link"}, {"on", on}});
  config();
  if (card) linkedNow(on, tell);
  h_.change();
}
void MeshKvm::setLinkedFor(const std::string &id, bool on) {
  if (id.empty()) return;
  if (id == selected_) return setLinked(on, true, false);
  setLinkedBy(id, on);
  if (!on && partner_ == id) home();
  save();
  send(id, Json{{"t", "kvm.link"}, {"on", on}});
  config();
  h_.change();
}
void MeshKvm::onLink(const Json &m, const std::string &from) { // it switched it; for another than the selected one it's only remembered
  const bool on = !no(m["on"]);
  if (from == selected_) return setLinked(on, false);
  setLinkedBy(from, on);
  save();
  if (mac_) return;
  config();
  h_.change();
}

// ---- what the helper is told ----

LayoutSync::EdgeConfig MeshKvm::edges() const {
  if (!k()["mouse"] || (locked_ && mode_ == Home)) return {{}, "none"};
  return layout_.edgeConfig([this](const std::string &id) { return reaches(id); });
}
bool MeshKvm::takes(const std::string &id) const {
  const auto x = dragPolicy_.find(id);
  return x == dragPolicy_.end() || x->second;
}
bool MeshKvm::dragsOut(const std::string &id) const { return s_["files"]["edgeDrag"] && s_["files"]["dropToMac"] && takes(id); }
std::string MeshKvm::whyNot(const std::string &id, bool paths) const {
  const Json &f = s_["files"];
  if (!f["edgeDrag"]) return "Drag across the edge is off here";
  if (!f["dropToMac"]) return "Send files is off here";
  if (!takes(id)) return nameOf(id) + " doesn’t take drags: its Drag across the edge or Receive files is off";
  return paths ? "nothing that can be sent" : "no file paths";
}
bool MeshKvm::flicks(const std::string &id) const {
  const Json &f = s_["files"];
  return !o_.flickOff() && (mac_ ? f["flickThrow"].yes() : f["flickThrow"] && f["dropToMac"]) && up(id);
}
Json MeshKvm::flickSides(const std::vector<Side> &cross) const { // files thrown there are sent, though the pointer doesn't go there
  std::vector<Side> o;
  for (const Side s : layout_.edgeConfig([this](const std::string &id) { return flicks(id); }).sides)
    if (std::find(cross.begin(), cross.end(), s) == cross.end()) o.push_back(s);
  return names(o);
}
std::optional<Json> MeshKvm::flickTo(const std::string &side, double at) const {
  const Side s = sideOf(side);
  const auto r = s == NoSide ? std::nullopt : layout_.cross(s, at);
  if (!r || !flicks(r->to)) return {};
  return Json{{"to", r->to}, {"toSide", kSides[opposite(s)]}, {"toAt", r->offset}};
}

void MeshKvm::config() {
  if (mac_) return configMac();
  const Json portals = portalList();
  const auto edge = edges();
  const Json sides = names(edge.sides), first = edge.sides.empty() ? Json() : sides.at(0);
  const auto next = layout_.neighbors();
  std::string key;
  for (const Side s : edge.sides) key += (key.empty() ? "" : ",") + std::string(kSides[s]) + "=" + (next.side[s].empty() ? "null" : next.side[s]);
  key += " " + edge.zones;
  if (sidesKey_ != key) { // only a change is worth a line
    sidesKey_ = key;
    Json e;
    for (int s = 0; s < 4; s++) e.set(kSides[s], next.side[s].empty() ? Json() : Json(next.side[s]));
    log("[kvm] watching sides: " + key + " (edges " + e.text() + ")");
  }
  if (mode_ != Home && !partner_.empty() && pausedFor(partner_)) home(), note(kOffBle);

  const Json &f = s_["files"];
  Json drags = Json::List{};
  std::string who;
  for (const Side s : edge.sides) if (dragsOut(next.side[s])) drags.push(kSides[s]), who += (who.empty() ? "" : ", ") + std::string(kSides[s]) + " (" + nameOf(next.side[s]) + ")";
  const std::string dragKey = joined(drags) + "|" + joined(sides);
  if (dragKey_ != dragKey) {
    dragKey_ = dragKey;
    log("[drag] the edge strip: " + (!who.empty() ? who
        : std::string("none (") + (edge.sides.empty() ? "no side leads to a device" : !f["edgeDrag"] ? "Drag across the edge is off here" : !f["dropToMac"] ? "Send files is off here" : "no device there takes drags") + ")"));
  }
  const Json &keys = s_["keys"], &v = k();
  const bool some = !connected().empty(), files = f["edgeDrag"] && f["dropToMac"];
  Json c{{"side", first}, {"sides", sides}, {"zones", edge.zones}, {"resistancePx", v["resistancePx"]}, {"hotkey", keys["hotkey"] ? keys["hotkey"] : Json("AltRight")},
         {"crossingModifier", crossing::modifier(v["portalsOn"] ? Json("") : v["crossingModifier"])}, // portals have their own keys
         {"stayFullscreen", bool(v["stayFullscreen"])}, {"emergencyKeys", crossing::emergency(keys["emergencyKeys"])}, {"driveOther", !edge.sides.empty() || !portals.list().empty()},
         {"portals", portals}, {"portalList", portals::helperList(portals)}, {"keyboard", bool(v["keyboard"])}};
  if (!win_) c.set("takeBack", !v["syncPads"]); // with Sync touchpads our own never takes the computer back
  add(c, Json{{"deadmanMs", kDeadmanMs}, {"doubleTapMs", kDoubleTapMs}, {"cooldownMs", v["crossCooldownMs"]}, {"arrivalGuardMs", v["arrivalGuardMs"]}, {"arrivalGuardPx", v["arrivalGuardPx"]}, {"dwellMs", kDwellMs}});
  if (win_) {
    add(c, Json{{"dragFiles", files}, {"dragSides", drags}, {"gestures", !no(v["gestures"])}, {"flash", !no(v["crossAnim"])}, {"shake", v["shakeLevel"] ? v["shakeLevel"] : Json("normal")}, {"takeBack", !v["syncPads"]}});
  } else { // its reader takes no arrays
    add(c, Json{{"sideList", joined(sides)}, {"dragFiles", files}, {"dragSideList", joined(drags)}, {"shortcuts", f["shortcuts"] && some}, {"copyKeys", f["copyKeys"]}, {"pasteKeys", f["pasteKeys"]},
                {"lockKeys", some ? Json(keys["lockKeys"].s()) : Json("")}});
    add(c, h_.accel());
  }
  h_.helper("kvmConfig", std::move(c));
  const Json flick = flickSides(edge.sides);
  h_.helper("flickSides", win_ ? Json{{"sides", flick}} : Json{{"sideList", joined(flick)}});
  const bool accept = f["edgeDrag"] && f["acceptFromMac"];
  if (sentPolicy_ != accept) {
    sentPolicy_ = accept;
    for (const std::string &id : connected()) send(id, Json{{"t", "drag.policy"}, {"accept", accept}});
  }
}
void MeshKvm::configMac() {
  const auto edge = edges();
  const Json portals = portalList(), sides = names(edge.sides), &v = k(), &keys = s_["keys"];
  h_.request("flickSides", Json{{"sides", flickSides(edge.sides)}}, kRequestMs, [](bool, const Json &) {});
  h_.request("kvmConfig",
             Json{{"side", edge.sides.empty() ? Json() : sides.at(0)}, {"sides", sides}, {"zones", edge.zones}, {"resistancePx", v["resistancePx"]}, {"keyboard", bool(v["keyboard"])},
                  {"driveOther", !edge.sides.empty() || !portals.list().empty()}, {"hotkey", keys["hotkey"] ? keys["hotkey"] : Json("AltRight")},
                  {"crossingModifier", crossing::modifier(v["portalsOn"] ? Json("") : v["crossingModifier"])}, {"stayFullscreen", bool(v["stayFullscreen"])}, {"portals", portals},
                  {"emergencyKeys", crossing::emergency(keys["emergencyKeys"])}, {"cooldownMs", v["crossCooldownMs"]}, {"arrivalGuardMs", v["arrivalGuardMs"]}, {"arrivalGuardPx", v["arrivalGuardPx"]},
                  {"dwellMs", kDwellMs}, {"flash", !no(v["crossAnim"])}, {"gestures", !no(v["gestures"])}, {"takeBack", !v["syncPads"]}, {"dragFiles", h_.dragSides()}},
             kRequestMs, [this, a = std::weak_ptr<int>(alive_)](bool ok, const Json &e) { if (a.lock()) tapError(ok ? Json() : e); });
}
void MeshKvm::tapError(const Json &e) {
  if (tapError_.text() == e.text()) return;
  tapError_ = e;
  h_.change();
}

void MeshKvm::helperReady(bool started) {
  checkPortals();
  if (!started) return;
  if (mac_) {
    clock_.after(150, [this, a = std::weak_ptr<int>(alive_)] { if (a.lock()) config(); });
    return;
  }
  config();
  if (mode_ == Driving) release(""); // it lost its state: nothing is captured any more
  else if (mode_ == Driven) drivenHome("TwinDesk’s helper restarted");
}
void MeshKvm::helperExit() {
  if (!mac_) {
    if (!win_) h_.change();
    return;
  }
  localPortals_ = portalHelper_ = false;
  if (mode_ == Driving) goHome("The helper stopped", true);
  else if (mode_ == Driven) drivenHome("The helper stopped");
}
void MeshKvm::checkPortals() {
  h_.request("portalCapabilities", kNone, 1000, [this, a = std::weak_ptr<int>(alive_)](bool ok, const Json &r) {
    if (!a.lock()) return;
    portalHelper_ = ok && r["version"].is(kPortalVersion);
    localPortals_ = mac_ && portalHelper_ && r["localDisplays"].yes();
    if (ok) config(), h_.change();
  });
}

// ---- portals ----

Json MeshKvm::theirs(const std::string &id) const {
  const Json all = layout_.allDisplays();
  return all[id].kind() == Json::Array ? all[id] : Json(Json::List{});
}
Ids MeshKvm::portalPeers() const {
  Ids o;
  for (const std::string &id : connected()) if (!isPhone(id)) o.push_back(id);
  return o;
}
static const char *const kLocal = "self"; // Portals.LOCAL_PEER
Json MeshKvm::rulesFor(const std::string &id) const {
  const Json &by = k()["portalsByPeer"];
  const Json r = by.has(id) ? portals::normalize(by[id], mac_ && id == kLocal) : Json();
  return r.kind() == Json::Array ? r : Json(Json::List{});
}
Json MeshKvm::resolvedFor(const std::string &id) {
  const Json here = mine(), there = id == kLocal ? here : theirs(id);
  Json rules = rulesFor(id);
  const Json named = portals::withNames(here, there, rules);
  if (named) {
    Json by = k()["portalsByPeer"];
    by.set(id, named);
    set("portalsByPeer", std::move(by));
    save();
    rules = named;
  }
  return portals::resolve(here, there, rules);
}
Json MeshKvm::remoteSources() {
  Json o = Json::List{};
  const Json by = k()["portalsByPeer"];
  for (const auto &x : by.map()) {
    if (x.first == kLocal) continue;
    const Json rules = resolvedFor(x.first);
    for (const Json &r : rules.list()) o.push(r["source"]);
  }
  return o;
}
// Every usable rule towards a computer we may drive now, and the Mac's own between its displays. One whose stretch is taken is left out.
Json MeshKvm::portalList() {
  portalIds_.clear();
  Json o = Json::List{};
  if (!k()["portalsOn"] || !portalHelper_ || !k()["mouse"] || (locked_ && mode_ == Home)) return o;
  const Json here = mine();
  const auto taken = [&](const Json &source) { return std::any_of(o.list().begin(), o.list().end(), [&](const Json &x) { return portals::overlaps(x["source"], source); }); };
  const auto all = [&](const std::string &id, bool local, const Json &there) {
    const Json rules = resolvedFor(id);
    for (Json r : rules.list()) {
      if (mac_ && !local && k()["portalKeys"].is("back")) { // keys only for coming back, but where the edge touches another display
        Json free = r;
        free.set("modifiers", Json::List{}), free.set("key", "");
        if (portals::usableSource(here, free)) r = std::move(free);
      }
      if (local ? !portals::usableLocal(here, r) : !portals::usableSource(here, r) || !portals::usableTarget(there, r["target"])) continue;
      if (taken(r["source"])) continue;
      const std::string hid = std::to_string(o.list().size()) + "-" + r["id"].s();
      Json out = r;
      out.set("id", hid);
      if (!mac_) {
        const Json source = portals::helperEnd(here, r["source"]);
        if (!source) continue;
        out.set("source", source);
      }
      if (local) out.set("local", true);
      else portalIds_[hid] = {id, r};
      o.push(std::move(out));
    }
  };
  for (const std::string &id : portalPeers()) if (canDrive(id)) all(id, false, theirs(id));
  if (localPortals_ && linked() && mode_ == Home) all(kLocal, true, here);
  return o;
}
Json MeshKvm::portalView() {
  const Json here = mine();
  Json local, peers = Json::List{};
  if (mac_) local = resolvedFor(kLocal);
  for (const std::string &id : portalPeers()) {
    const std::string n = nameOf(id);
    peers.push(Json{{"id", id}, {"name", n.empty() ? id : n}, {"os", osOf(id)}, {"displays", theirs(id)}, {"rules", resolvedFor(id)}});
  }
  if (localPortals_ && (here.list().size() >= 2 || !local.list().empty()))
    peers.push(Json{{"id", kLocal}, {"name", "This Mac"}, {"os", "mac"}, {"local", true}, {"displays", here}, {"rules", local}, {"reservedSources", remoteSources()}});
  Json v{{"supported", portalHelper_}, {"on", bool(k()["portalsOn"])}};
  if (mac_) v.set("keys", k()["portalKeys"] ? k()["portalKeys"] : Json("there"));
  add(v, Json{{"mine", here}, {"peers", peers}});
  return v;
}
bool MeshKvm::setPortals(const Json &value, const std::string &id) {
  const bool local = mac_ && id == kLocal;
  if (local && !localPortals_) return false;
  const Json rules = portals::normalize(value, local);
  const Ids can = portalPeers();
  if (rules.kind() != Json::Array || mode_ != Home || (!local && std::find(can.begin(), can.end(), id) == can.end())) return false;
  const Json here = mine(), there = local ? here : theirs(id), previous = rulesFor(id);
  Json reserved = Json::List{};
  if (local) reserved = remoteSources();
  else if (mac_) {
    const Json ours = resolvedFor(kLocal);
    for (const Json &r : ours.list()) reserved.push(r["source"]);
  }
  for (const Json &r : rules.list()) {
    const std::string same = r.text(); // saved before, its display is away now: it may stay
    if (std::any_of(previous.list().begin(), previous.list().end(), [&](const Json &p) { return p.text() == same; })) continue;
    if (local ? !portals::usableLocal(here, r) : !portals::usableSource(here, r) || !portals::usableTarget(there, r["target"])) return false;
    if (std::any_of(reserved.list().begin(), reserved.list().end(), [&](const Json &x) { return portals::overlaps(x, r["source"]); })) return false;
  }
  Json by = k()["portalsByPeer"];
  by.set(id, portals::named(here, there, rules));
  set("portalsByPeer", std::move(by));
  if (mac_) return true; // the page's settings are saved and applied with it
  save();
  config();
  h_.change();
  return true;
}
void MeshKvm::onPortal(const Json &m) {
  const auto hit = portalIds_.find(m["id"].s());
  const std::string before = selected_;
  const auto fits = [&] {
    if (hit == portalIds_.end() || mode_ != Home || locked_ || !k()["mouse"] || !k()["portalsOn"] || !canDrive(hit->second.first) || !isNumber(m["offset"])) return false;
    const Json &r = hit->second.second;
    return m["offset"].num() >= r["source"]["from"].num() && m["offset"].num() <= r["source"]["to"].num() && portals::usableTarget(theirs(hit->second.first), r["target"]) && !h_.blocked("");
  };
  if (!fits()) return h_.helper("capture", onOff(false));
  const auto [id, r] = hit->second; // a copy: selecting makes the list anew
  const Json there = theirs(id);
  if (!select(id)) return h_.helper("capture", onOff(false));
  const auto offset = portals::mapOffset(r, m["offset"].num());
  // side and offset: where a computer without portals puts the pointer
  const auto along = portals::desktopOffset(there, r["target"], offset.value_or(0));
  Json portal{{"target", r["target"]}, {"offset", offset ? Json(*offset) : Json()}};
  if (mac_) portal.set("id", r["id"]), portal.set("returns", exits(id));
  Take t;
  t.flags = m["crossingFlags"];
  take(Json{{"portal", portal}, {"side", r["target"]["side"]}, {"offset", along.value_or(0.5)}}, id, before, t);
}
Json MeshKvm::exits(const std::string &id) const { // the Mac's: every portal to it is a way back too
  Json o = Json::List{};
  if (!k()["portalsOn"]) return o;
  const bool back = k()["portalKeys"].is("back") || k()["portalKeys"].is("both");
  const Json there = theirs(id), rules = rulesFor(id);
  for (const Json &x : rules.list()) if (portals::usableTarget(there, x["target"])) o.push(Json{{"id", x["id"]}, {"target", x["target"]}, {"modifiers", back ? x["modifiers"] : Json(Json::List{})}});
  return o;
}
std::vector<MeshKvm::Way> MeshKvm::ways(const Json &v, const Json &target) const { // the driver's, held against our displays
  std::vector<Way> o;
  const Json here = mine();
  size_t n = 0;
  for (const Json &x : v.list()) {
    if (n++ >= 32) break;
    if (x["id"].kind() != Json::String || !portals::usableTarget(here, x["target"]) || x["modifiers"].kind() != Json::Array) continue;
    Json keys = Json::List{};
    bool good = true;
    for (const Json &m : x["modifiers"].list()) {
      good = good && (m.is("Command") || m.is("Control") || m.is("Alt") || m.is("Shift"));
      if (std::none_of(keys.list().begin(), keys.list().end(), [&](const Json &y) { return y.is(m.s()); })) keys.push(m);
    }
    if (good) o.push_back({x["id"].s(), portals::endpoint(x["target"]), keys});
  }
  if (o.empty() && target) o.push_back({"", target, Json::List{}});
  return o;
}
// Driven, taken through a portal: the helper puts the pointer on its stretch first. done: with the stretch, or null.
void MeshKvm::portalTake(const Json &m, std::function<void(const Json &)> done) {
  const Json here = mine(), target = portals::endpoint(m["portal"]["target"]), &offset = m["portal"]["offset"], end = target ? portals::helperEnd(here, target) : Json();
  if (!portalHelper_ || pendingPortal_ || !target || (!mac_ && !end) || !isNumber(offset) || offset.num() < target["from"].num() || offset.num() > target["to"].num() || !portals::usableTarget(here, target)) return done(Json());
  const int asked = pendingPortal_ = ++portalAsked_;
  Json at{{"display", target["display"]}};
  if (!mac_) at.set("cx", end["cx"]), at.set("cy", end["cy"]);
  add(at, Json{{"side", target["side"]}, {"offset", offset}, {"deadlineMs", double(clock_.now() + 700)}});
  h_.request("placePortal", std::move(at), 750, [this, a = std::weak_ptr<int>(alive_), asked, target, done = std::move(done)](bool ok, const Json &) {
    if (!a.lock() || pendingPortal_ != asked) return;
    pendingPortal_ = 0;
    done(ok && portals::usableTarget(mine(), target) ? target : Json());
  });
}

// ---- the lock ----

void MeshKvm::setLocked(bool on, bool tell) {
  if (on == locked_ || (on && connected().empty())) return;
  locked_ = on;
  const Json m{{"t", "kvm.lock"}, {"on", on}};
  if (tell && mode_ == Driving) drive(m);
  else if (tell && mode_ == Driven && !partner_.empty()) send(partner_, m);
  if (mode_ == Driven && sub_) h_.phone(m, sub_->to);
  else if (mode_ == Driven && (mac_ ? drivenMouse_ : !keyboardOnly_)) on ? h_.helper("armReturn", onOff(false)) : armReturn();
  config();
  h_.lock(on, mode_);
  h_.change();
}
void MeshKvm::toggleLock() { // a press and its echo count once
  const int64_t now = clock_.now();
  if (now - lockAt_ < kToggleGapMs) return;
  lockAt_ = now;
  setLocked(!locked_);
}
bool MeshKvm::lockKeyHere(const Json &ev) {
  const auto hit = lockKey_.intercept(ev);
  if (hit == LockKey::Press) toggleLock();
  return hit != LockKey::No;
}

// ---- driving ----

void MeshKvm::helperEvent(const std::string &what, const Json &m) {
  const auto is = [&](const char *s) { return what == s; };
  if (is("ev")) return onInput(m["ev"]);
  if (is("portal")) return onPortal(m);
  if (is("flick")) return h_.strip(m); // files held over an edge the mouse doesn't cross
  if (is("edge")) return onEdge(m);
  if (is("hotkey")) return onHotkey();
  if (is("emergency")) return emergency();
  if (is("shortcut") && !mac_ && !win_ && m["action"].is("lock")) return toggleLock();
  // Our own mouse moved while driven: it takes the computer back, but with Sync touchpads, where every mouse moves the one pointer.
  if (is("local") && mode_ == Driven && !locked_ && !k()["syncPads"]) return sendHome({});
  if (is("return") && mode_ == Driven && !locked_) {
    if (!mac_ && !win_) flash(sideOf(m["side"]), true);
    return onReturn(m);
  }
  if (is("shake") && mode_ == Driving && !no(k()["shakeHome"])) return release("");
  if (is("captureEnded")) { // the dead man's switch, or something else took the mouse
    if (!mac_) log("[kvm] capture ended by the helper: " + (m["reason"] ? js::str(m["reason"]) : std::string("stopped")));
    if (mode_ != Driving) return;
    if (mac_) return release(m["reason"].is("deadman") ? "Input came back by itself (safety timeout)" : "");
    if (win_) return release(m["reason"].is("secureDesktop") ? "Back here for the administrator prompt or lock screen" : "");
    return release(m["reason"].is("grab") ? "Another app is holding the mouse or keyboard" : "");
  }
  if (!win_) return;
  const std::string mode = std::string(" (") + kMode[mode_] + ")";
  if (is("edgeNote")) {
    const std::string side = said(m, "side"), at = " edge (" + said(m, "x") + "," + said(m, "y") + ")";
    if (m["outer"]) log("[kvm] push at the outer " + side + at + ": watched=" + (js::truthy(m["watched"]) ? js::str(m["watched"]) : "none") + " driveOther=" + said(m, "driveOther") + " button=" + said(m, "button") + " monitors " + said(m, "monitors"));
    else log("[kvm] push at " + side + at + " is not the outer edge; monitors " + said(m, "monitors"));
  } else if (is("adminWindow")) { // Windows lets no other app's input into such a window
    log("[kvm] the pointer stopped over a window run as administrator" + mode);
    if (mode_ == Driven) sendHome({}, "A window run as administrator here doesn’t take another computer’s mouse. Use this PC’s own, or the Full KVM build");
  } else if (is("letGo")) {
    log("[kvm] the helper let go of button(s) " + said(m, "buttons") + " after " + said(m, "silentMs") + " ms without a word from us" + mode);
  } else if (is("secureDesktop")) { // the other computer's input can't reach it
    log(std::string("[kvm] administrator prompt or lock screen ") + (m["on"] ? "up" : "gone") + " here" + mode);
    if (m["on"] && mode_ == Driven) sendHome({}, "Use this PC’s own mouse for the administrator prompt or lock screen");
  }
}
void MeshKvm::onInput(const Json &ev) {
  if (ev.kind() != Json::Object || mode_ != Driving) return;
  if (!mac_ && !isInput(ev) && !(win_ && ev["t"].is("k.ge") && !no(k()["gestures"]))) return;
  if (jumps_.intercept(ev)) return; // to that device, not typed there
  if (bridged(partner_) && lockKeyHere(ev)) return; // a phone has no lock key: ours counts there
  if (h_.fileKeys(ev)) return; // done over there
  if (ev["t"].is("k.mm")) return moves_.add(number(ev["dx"]), number(ev["dy"]));
  moves_.flush(); // a click goes where the moves before it took the pointer
  const bool up = ev["t"].is("k.mu") && ev["b"].is(0);
  if (mac_ && up) dragOut_.reset(); // dropped over there
  driveEvent(keys_.tag(ev));
  if (!mac_ && up) dragPending_ = false;
}
void MeshKvm::onHotkey() { // sharing off, everything home, and on again
  if (connected().empty()) return;
  if (mac_) {
    if (linked() && k()["mouse"]) return setLinked(false);
    if (!k()["mouse"]) set("mouse", true), config();
    if (!linked()) return setLinked(true);
    save();
    linkedNow(true, true);
    return h_.change();
  }
  if (onBle() && linked() && k()["mouse"]) return setShared(paused());
  if (onBle()) set("ble", true); // saved below
  if (linked() && k()["mouse"]) return setLinked(false);
  if (!linked()) return setLinked(true); // turns the mouse on too
  set("mouse", true);
  save();
  config();
  linkedNow(true, true);
  h_.change();
}
void MeshKvm::onEdge(const Json &m) {
  if (!mac_) {
    log("[kvm] edge " + said(m, "side") + " while " + kMode[mode_]);
    if (mode_ == Driving) return; // capturing already: a late one isn't ours to act on
  }
  Side side = sideOf(m["side"]); // an older helper names none
  if (side == NoSide) {
    if (!mac_) side = sideTo(selected_);
    else if (const auto e = edges(); !e.sides.empty()) side = e.sides[0];
  }
  const auto r = side == NoSide ? std::nullopt : layout_.cross(side, m["offset"].num());
  const std::string id = r ? r->to : "", before = selected_, at = side == NoSide ? "" : kSides[side];
  if (mac_) {
    if (mode_ != Home || locked_ || id.empty() || !canDrive(id) || !k()["mouse"] || (!m["moving"] && h_.blocked(at))) {
      h_.helper("capture", onOff(false)); // it began at the edge
      if (connected().empty()) setMode(Home, "Nothing connected");
      return;
    }
    if (!select(id)) return h_.helper("capture", onOff(false));
    Take t;
    t.paths = strings(m["drag"]["paths"]), t.at = m["offset"], t.flags = m["crossingFlags"];
    take(placed(kSides[opposite(side)], r->offset), id, before, t);
    if (m["moving"]) h_.moveWindow(m, id);
    return;
  }
  if (h_.blocked(at)) return h_.helper("capture", onOff(false));
  if (mode_ != Home || locked_ || id.empty() || !canDrive(id) || !k()["mouse"] || !select(id)) {
    log("[kvm] edge " + text(side) + " not taken: mode=" + kMode[mode_] + " device=" + (id.empty() ? "none" : id) + " canDrive=" + word(!id.empty() && canDrive(id)) + " mouse=" + said(k(), "mouse"));
    return h_.helper("capture", onOff(false));
  }
  const auto paths = m["drag"]["paths"].kind() == Json::Array && dragsOut(id) ? strings(m["drag"]["paths"]) : std::vector<std::string>();
  const auto drag = paths.empty() ? std::nullopt : h_.prepare(paths, "");
  if (js::truthy(m["drag"])) log("[drag] out to " + nameOf(id) + ": " + (drag ? std::to_string(drag->count) + " item(s)" : "not sent (" + whyNot(id, !paths.empty()) + ")"));
  Json where = placed(kSides[opposite(side)], r->offset);
  if (drag) where.set("drag", Json{{"count", drag->count}});
  take(where, id, before);
  if (!win_) flash(side, true), leftBy_ = side;
  if (!drag && m["moving"]) h_.moveWindow(m, id);
  if (!drag) return;
  h_.begin(*drag); // kvm.take, drag.start, then the files
  h_.flick(Json{{"side", at}, {"at", m["offset"]}, {"to", id}, {"toAt", r->offset}, {"paths", list(paths)}});
  dragPending_ = true;
  dragOut_ = drag, dragPaths_ = paths; // for when it comes back still held
}

// back: the device selected before the crossing selected this one, selected again if this one doesn't take the input.
void MeshKvm::take(Json where, const std::string &id, const std::string &back, const Take &t) {
  selBack_ = back != id ? back : "";
  route_++;
  if (mac_) takeMac(std::move(where), id, t);
  else {
    keyboardOnly_ = !js::truthy(where["side"]);
    partner_ = id;
    lanes_.drive.reset(uint32_t(route_));
    Json m{{"t", "kvm.take"}, {"route", route_}};
    add(m, where);
    m.set("mouse", k()["mouse"] && !keyboardOnly_), m.set("keyboard", bool(k()["keyboard"]));
    drive(m);
    if (!partner_.empty() && !bridged(partner_)) caps_.handOver([this, to = partner_](Json c) { send(to, c); });
    setMode(Driving, "");
    h_.clipboard();
  }
  clearAccept();
  accept_ = clock_.after(kTakeMs, [this, route = route_, id] {
    accept_ = 0;
    if (mode_ != Driving || route_ != route) return;
    if (!mac_) log("[kvm] no kvm.accept from " + id + " within " + std::to_string(kTakeMs) + " ms: back home");
    goHome(mac_ ? them("{them} didn’t answer", partner_) : "Your Mac didn’t answer", true);
    selectBack();
  });
}
void MeshKvm::takeMac(Json where, const std::string &id, const Take &t) {
  // A phone we have no working bridge to: another computer that has one drives it for us, and it hands the pointer back to us.
  std::string to = id, via;
  if (bridged(id) && !h_.phoneReady(id)) {
    for (const Peer &p : peers_) if (p.id != id && p.connected && !isPhone(p.id) && canDrive(p.id)) {
      to = p.id, via = id;
      break;
    }
  }
  const Side side = sideOf(where["side"]);
  viaSide_ = via.empty() ? NoSide : opposite(side);
  partner_ = to;
  lanes_.drive.reset(uint32_t(route_));
  keyboardOnly_ = !js::truthy(where["side"]);
  setMode(Driving, "");
  h_.releaseInput();
  Json m{{"t", "kvm.take"}, {"route", route_}, {"mouse", k()["mouse"] && !keyboardOnly_}, {"keyboard", bool(k()["keyboard"])}};
  add(m, where);
  if (!via.empty()) m.set("via", via);
  if (!js::truthy(m["portal"]) && !to.empty()) m.set("portalReturns", exits(to)); // come over any other way, they lead back too
  if (js::truthy(m["portal"]) || !m["portalReturns"].list().empty()) m.set("portalMods", true), m.set("crossingFlags", crossing::bits(t.flags));
  const bool wants = h_.takesDrags(to);
  const auto plan = !t.paths.empty() && wants ? h_.prepare(t.paths, "") : std::nullopt;
  if (!t.paths.empty() && !wants) log("[drag] out: not sent (" + them("{them} doesn’t take file drags", to) + ")");
  if (plan) m.set("drag", Json{{"count", plan->count}});
  drive(m);
  if (!to.empty() && !bridged(to)) caps_.handOver([this, to](Json c) { send(to, c); });
  if (plan) {
    dragOut_ = plan;
    h_.begin(*plan);
    if (js::truthy(where["side"])) h_.flick(Json{{"side", name(opposite(side))}, {"at", isNumber(t.at) ? t.at : where["offset"]}, {"to", via.empty() ? to : via}, {"toAt", where["offset"]}, {"paths", list(t.paths)}});
    log("[drag] out " + plan->id + ": " + std::to_string(plan->count) + " item(s), " + std::to_string(plan->files) + " file(s), " + Json::number(plan->bytes) + " bytes");
  } else if (!t.paths.empty() && wants) log("[drag] out: nothing sendable in " + list(t.paths).text());
  h_.clipboard();
}
void MeshKvm::clearAccept() { clock_.cancel(accept_), accept_ = 0; }
void MeshKvm::selectBack() {
  const std::string id = std::exchange(selBack_, "");
  if (!id.empty()) select(id);
}
void MeshKvm::release(const std::string &message) { // home by our own choice
  if (mac_) return goHome(message, true);
  drive(Json{{"t", "kvm.release"}, {"route", ++route_}});
  h_.helper("capture", onOff(false));
  setMode(Home, message);
}
void MeshKvm::goHome(const std::string &message, bool tell) { // tell: only the Mac's says so
  if (mac_) {
    if (mode_ != Driving) return;
    if (dragOut_) h_.unsent(std::exchange(dragOut_, std::nullopt)->id);
  }
  h_.helper("capture", onOff(false));
  if (mac_ && tell && !partner_.empty()) drive(Json{{"t", "kvm.release"}, {"route", ++route_}});
  setMode(Home, message);
}
void MeshKvm::dragDone(const std::string &id) {
  if (dragOut_ && dragOut_->id == id) dragOut_.reset();
}

void MeshKvm::drive(const Json &m) { // to the partner: through the phone's bridge only if that is the phone
  if (partner_.empty()) return;
  bridged(partner_) ? h_.phone(m, partner_) : send(partner_, m);
}
void MeshKvm::driveMove(double dx, double dy) {
  const auto wss = [this](const Json &m) { drive(m); };
  if (!lanes_.drive.move(dx, dy, wss)) drive(Json{{"t", "k.mm"}, {"dx", dx}, {"dy", dy}});
}
void MeshKvm::driveEvent(const Json &m) {
  if (!laneType(m) || bridged(partner_)) return drive(m);
  lanes_.drive.event(m, [this](const Json &x) { drive(x); });
}

// The device we drive reached an edge that leads to another one: we let go of it and take that. Never from a phone.
void MeshKvm::onNext(const Json &m, const std::string &from) {
  if (mode_ != Driving || from != partner_ || !isNumber(m["route"]) || m["route"].num() != route_ || keyboardOnly_ || locked_ || isPhone(from)) return;
  const Side side = sideOf(m["side"]);
  const std::string to = m["to"].s();
  if (side == NoSide || to.empty() || to == from || to == o_.self) return;
  const auto r = layout_.cross(side, m["offset"].num(), from);
  if (!r || r->to != to || !canDrive(to) || !k()["mouse"] || !select(to)) return;
  send(from, Json{{"t", "kvm.release"}, {"route", ++route_}});
  take(placed(kSides[opposite(side)], r->offset), to, from);
}

void MeshKvm::message(const Json &m, const std::string &from) {
  if (from.empty()) return;
  const std::string &t = m["t"].s();
  const bool mine = mode_ == Driving && from == partner_ && isNumber(m["route"]) && m["route"].num() == route_;
  if (isInput(m) || t == "k.ge" || (mac_ && t == "k.mod")) return wire(m, from);
  if (t == "kvm.layout") return onOldLayout(m, from);
  if (t == "kvm.link") return onLink(m, from);
  if (t == "kvm.next") return onNext(m, from);
  if (t == "kvm.lock") return mode_ != Home && from == partner_ ? setLocked(m["on"].yes(), false) : void();
  if (t == "kvm.caps") return mode_ == Home || from == partner_ ? caps_.onPeer(m) : void();
  if (t == "kvm.take") {
    mac_ ? onTakeMac(m, from) : onTake(m, from);
    if (mode_ == Driven) mac_ ? caps_.expect() : caps_.taken();
  } else if (t == "kvm.home") {
    mac_ ? onHomeMac(m, from) : onHome(m, from);
    if (mode_ == Home) caps_.expect();
  } else if (t == "kvm.accept") {
    if (!mine) return;
    clearAccept();
    selBack_.clear();
    if (mac_ && m["portalMods"].yes()) h_.helper("crossingWatch", kNone);
  } else if (t == "kvm.refuse") {
    if (!mac_) {
      log("[kvm] kvm.refuse from " + from + " (" + said(m, "why") + ", mode " + kMode[mode_] + ")");
      if (sub_ && from == sub_->to && isNumber(m["route"]) && m["route"].num() == sub_->route) return relayBack({});
    }
    if (!mine) return;
    const bool busy = m["why"].is("busy"), not_ = m["why"].is("not_allowed");
    if (mac_) goHome(them(busy ? "{them} is using this computer right now" : not_ ? "{them} doesn’t accept input from here" : "{them} refused", from));
    else goHome(busy ? "{Name} is driving {me}" : not_ ? "{Name} doesn't accept input from {me}" : "{Name} refused");
    selectBack();
  } else if (t == "kvm.release") {
    if (mode_ == Driven && from == partner_ && m["route"].num(-1) >= peerRoute_) drivenHome(mac_ ? "" : "{Name} took its input back", false);
  } else if (t == "drag.policy" && !mac_) {
    const bool accept = !no(m["accept"]);
    const auto had = dragPolicy_.find(from);
    if (had == dragPolicy_.end() || had->second != accept) log("[drag] " + nameOf(from) + (accept ? " takes" : " doesn’t take") + " file drags");
    dragPolicy_[from] = accept;
    config();
  }
}
void MeshKvm::onHome(const Json &m, const std::string &from) {
  log("[kvm] kvm.home from " + from + " (offset " + said(m, "offset") + ", mode " + kMode[mode_] + ")");
  const bool has = isNumber(m["offset"]);
  if (sub_ && from == sub_->to && isNumber(m["route"]) && m["route"].num() == sub_->route) return relayBack(has ? std::optional<double>(m["offset"].num()) : std::nullopt);
  if (mode_ != Driving || from != partner_ || !isNumber(m["route"]) || m["route"].num() != route_) return;
  Side side = sideOf(m["side"]);
  if (side == NoSide) side = sideTo(from);
  const Json &d = m["drag"];
  // Ours came back with the button still held: it goes on here. Or the other device's follows.
  const bool ours = win_ && d["back"].kind() == Json::String && dragPending_ && dragOut_ && d["back"].is(dragOut_->id);
  if (js::truthy(d["count"])) {
    log("[drag] in from " + nameOf(from) + ": " + Json::number(number(d["count"])) + " item(s), with the pointer home");
    h_.dragBack(from);
  }
  Json c = onOff(false); // kept on the part of the side that touches it
  if (has && side != NoSide) add(c, placed(kSides[side], layout_.land(side, m["offset"].num(), from)));
  h_.helper("capture", std::move(c));
  setMode(Home, "");
  if (!ours) return;
  log("[drag] ours came back still held: it goes on here");
  h_.helper("dragLocal", Json{{"drag", "back"}, {"paths", list(dragPaths_)}});
}
void MeshKvm::onHomeMac(const Json &m, const std::string &from) {
  if (mode_ != Driving || from != partner_ || !isNumber(m["route"]) || m["route"].num() != route_) return;
  const Json &p = m["portal"], here = mine(), rules = rulesFor(from);
  if (p["id"].kind() == Json::String) for (const Json &r : rules.list()) { // back through another of our portals to it
    if (!r["id"].is(p["id"].s())) continue;
    if (!isNumber(p["offset"]) || !portals::usableTarget(here, r["source"])) break;
    const auto offset = portals::mapOffset(Json{{"source", r["target"]}, {"target", r["source"]}}, p["offset"].num());
    h_.helper("capture", onOff(false));
    h_.request("placePortal", Json{{"display", r["source"]["display"]}, {"side", r["source"]["side"]}, {"offset", offset ? Json(*offset) : Json()}, {"deadlineMs", double(clock_.now() + 700)}}, 750, [](bool, const Json &) {});
    return setMode(Home, "");
  }
  Side side = viaSide_; // a phone driven through a computer: at the edge that led to the phone
  if (side == NoSide) side = sideOf(m["side"]);
  if (side == NoSide) side = sideTo(from);
  Json c = onOff(false);
  if (isNumber(m["offset"]) && side != NoSide) add(c, placed(kSides[side], viaSide_ == NoSide ? layout_.land(side, m["offset"].num(), from) : m["offset"].num()));
  h_.helper("capture", std::move(c));
  setMode(Home, "");
}

// ---- driven ----

void MeshKvm::onTake(const Json &m, const std::string &from) {
  const Json &drag = m["drag"];
  if (js::truthy(drag)) log("[drag] in from " + nameOf(from) + ": " + Json::number(number(drag["count"])) + " item(s)");
  log("[kvm] take from " + from + " route " + said(m, "route") + " side " + said(m, "side") + " (this " + (win_ ? "PC" : "computer") + " is " + kMode[mode_] + ")");
  const double route = number(m["route"]);
  const auto refuse = [&](const char *why) { send(from, Json{{"t", "kvm.refuse"}, {"route", route}, {"why", why}}); };
  const bool mouse = !no(m["mouse"]);
  if (mode_ == Driving || (mode_ == Driven && from != partner_)) return refuse("busy");
  if (mode_ == Driven) {
    if (route <= peerRoute_) return;
    h_.helper("releaseAll", kNone); // a new crossing: nothing held or changed from the last one
    presets_.reset(), lockKey_.reset(), keys_.reset();
    peerRoute_ = route;
    send(from, Json{{"t", "kvm.accept"}, {"route", route}});
    lanes_.take(from, uint32_t(route));
    if (js::truthy(m["side"]) && mouse) {
      Json at{{"side", m["side"]}};
      copy(at, m, "offset");
      h_.helper("place", std::move(at));
    }
    return;
  }
  if (!h_.allowed(from, false) || !linkedFor(from) || pausedFor(from)) {
    refuse("not_allowed");
    return note(pausedFor(from) ? "{Name} tried to use {me} over Bluetooth. It’s turned off here." : "{Name} tried to use {me}. It’s turned off here.");
  }
  // A driver with no bridge of its own to a phone asks us to drive it: its input goes on through ours.
  const std::string via = m["via"].s();
  if (!via.empty() && !(osOf(via) == "android" && bridged(via) && h_.phoneReady(via) && linkedFor(via))) {
    log("[kvm] " + from + " asked us to drive " + via + " but we cannot");
    return refuse("not_allowed");
  }
  if (js::truthy(m["portal"]) && mouse && !m.has("_portal") && via.empty()) {
    return portalTake(m, [this, m, from, route](const Json &target) { // on its stretch, else as over an edge
      if (mode_ != Home) return send(from, Json{{"t", "kvm.refuse"}, {"route", route}, {"why", "busy"}});
      Json n = m;
      n.set("_portal", target ? target : Json("none"));
      onTake(n, from);
    });
  }
  portalReturn_ = m["_portal"].kind() == Json::Object ? m["_portal"] : Json();
  partner_ = from;
  peerRoute_ = route;
  send(from, Json{{"t", "kvm.accept"}, {"route", route}});
  lanes_.take(from, uint32_t(route));
  keyboardOnly_ = !mouse;
  setMode(Driven, "");
  const Side side = sideOf(m["side"]);
  if (!via.empty()) {
    const double offset = number(m["offset"]);
    return relayTo(via, js::truthy(m["side"]) ? opposite(side) : Right, offset != 0 ? offset : 0.5, true);
  }
  if (!mouse) return;
  if (!portalReturn_) h_.helper("place", side == NoSide ? Json{{"center", true}} : placed(kSides[side], number(m["offset"])));
  armReturn();
  if (!win_) flash(side, false);
}
void MeshKvm::onTakeMac(const Json &m, const std::string &from) {
  const auto refuse = [this, from, route = m["route"]](const char *why) { send(from, Json{{"t", "kvm.refuse"}, {"route", route}, {"why", why}}); };
  const bool mouse = !no(m["mouse"]), first = mode_ != Driven;
  if (mode_ == Driving || (!first && from != partner_)) return refuse("busy");
  if (!h_.allowed(from, false) || !linkedFor(from) || pausedFor(from)) return refuse("not_allowed");
  if (!first && !(m["route"].num(-1) > peerRoute_)) return;
  if (js::truthy(m["portal"]) && mouse && !m.has("_portal")) {
    return portalTake(m, [this, m, from, refuse](const Json &target) {
      if (mode_ == Driving || (mode_ == Driven && from != partner_)) return refuse("busy");
      Json n = m;
      n.set("_portal", target ? target : Json("none"));
      onTakeMac(n, from);
    });
  }
  portalReturn_ = m["_portal"].kind() == Json::Object ? m["_portal"] : Json();
  portalId_ = portalReturn_ ? m["portal"]["id"].s() : "";
  ways_ = portalReturn_ ? ways(m["portal"]["returns"], portalReturn_) : std::vector<Way>();
  exits_ = portalReturn_ ? std::vector<Way>() : ways(m["portalReturns"], Json()); // come over an edge: they lead back beside it
  if (!first) h_.helper("releaseAll", kNone), presets_.reset(), lockKey_.reset(), keys_.reset();
  partner_ = from;
  peerRoute_ = m["route"].num();
  wheel_.reset();
  const Json &drag = m["drag"];
  if (js::truthy(drag)) log("[drag] in: the PC crossed with a drag of " + said(drag, "count") + " item(s)"), h_.dragHere();
  setMode(Driven, "");
  flags_ = m["portalMods"].yes();
  Json yes{{"t", "kvm.accept"}, {"route", m["route"]}};
  if (flags_) yes.set("portalMods", true);
  send(from, yes);
  lanes_.take(from, uint32_t(peerRoute_));
  if (first) h_.releaseInput();
  drivenMouse_ = mouse;
  h_.helper("crossingFlags", Json{{"flags", flags_ ? crossing::bits(m["crossingFlags"]) : 0}});
  if (mouse) {
    const double offset = number(m["offset"]);
    if (portalReturn_) {} // there already
    else if (m["side"].kind() == Json::String) h_.helper("place", placed(m["side"], offset != 0 ? offset : 0.5));
    else if (first) h_.helper("place", Json{{"center", true}});
    if (!locked_) armReturn();
  }
  h_.dragPlaced();
}

// The sides with a device behind them are watched while we're driven: the way back, and on to another device.
void MeshKvm::armReturn() {
  if (portalReturn_) { // back through its stretch only; the Mac's, through any of the driver's
    const Json here = mine(), end = portals::helperEnd(here, portalReturn_), &side = portalReturn_["side"];
    const auto from = portals::desktopOffset(here, portalReturn_, portalReturn_["from"].num()), to = portals::desktopOffset(here, portalReturn_, portalReturn_["to"].num());
    if ((mac_ || end) && from && to) {
      returnSide_ = sideOf(side);
      const std::string zones = six(*from) + "-" + six(*to);
      if (!mac_) return h_.helper("armReturn", Json{{"on", true}, {"side", side}, {"sides", Json::List{side}}, {"sideList", side}, {"zones", zones}, {"portal", end}, {"resistancePx", k()["resistancePx"]}});
      Json sides = Json::List{side}, all = Json::List{};
      for (const Way &w : ways_) {
        Json x = w.target;
        x.set("modifiers", w.modifiers);
        if (std::none_of(sides.list().begin(), sides.list().end(), [&](const Json &s) { return s.is(x["side"].s()); })) sides.push(x["side"]);
        all.push(std::move(x));
      }
      return h_.helper("armReturn", Json{{"on", true}, {"side", side}, {"sides", sides}, {"zones", zones}, {"portal", portalReturn_}, {"portals", all}, {"resistancePx", k()["resistancePx"]}});
    }
    portalReturn_ = Json();
  }
  const auto e = layout_.edgeConfig([](const std::string &) { return true; });
  const Json sides = names(e.sides);
  if (!mac_) log("[kvm] return watch on: " + joined(sides) + " (partner " + partner_ + ")");
  returnSide_ = e.sides.empty() ? NoSide : e.sides[0];
  Json c{{"on", true}, {"side", name(returnSide_)}, {"sides", sides}, {"zones", mac_ ? Json(e.zones) : Json()}};
  if (!mac_ && !win_) c.set("sideList", joined(sides));
  c.set("resistancePx", k()["resistancePx"]);
  if (mac_ && !exits_.empty()) {
    Json all = Json::List{};
    for (const Way &w : exits_) all.push(w.target), all.items().back().set("modifiers", w.modifiers);
    c.set("portals", all), c.set("portalOnly", false);
  }
  h_.helper("armReturn", std::move(c));
}
// The pointer left through `side`: back to the driver, or on to another device, which the driver then takes. Armed again unless
// we went home, so a driver that doesn't take that device leaves the edge live.
void MeshKvm::onReturn(const Json &m) {
  const bool moving = bool(m["moving"]);
  const auto way = [&](const std::vector<Way> &l) { return isInt(m["portal"]) && m["portal"].num() >= 0 && m["portal"].num() < double(l.size()) ? &l[size_t(m["portal"].num())] : nullptr; };
  if (portalReturn_) { // the same one: where it left; another: on its stretch there
    const std::string to = partner_;
    if (moving) h_.moveWindow(m, to);
    const Way *w = mac_ ? way(ways_) : nullptr;
    const bool other = w && !w->id.empty() && w->id != portalId_ && isNumber(m["portalOffset"]);
    return sendHome({}, "", NoSide, Json(), other ? Json{{"id", w->id}, {"offset", m["portalOffset"]}} : Json());
  }
  if (const Way *w = mac_ ? way(exits_) : nullptr; w && isNumber(m["portalOffset"])) {
    if (moving) h_.moveWindow(m, partner_);
    return sendHome({}, "", NoSide, Json(), Json{{"id", w->id}, {"offset", m["portalOffset"]}});
  }
  Side side = sideOf(m["side"]);
  if (side == NoSide) side = returnSide_; // an older helper names none: the first one we said
  const auto r = side == NoSide ? std::nullopt : layout_.cross(side, m["offset"].num());
  const std::string to = r ? r->to : "";
  if (!mac_) log("[kvm] return " + text(side) + " -> " + (to.empty() ? "nobody" : to) + " (partner " + partner_ + ")");
  if (side == NoSide || to == partner_ || (to.empty() && side == layout_.sideTo(partner_))) {
    if (moving) h_.moveWindow(m, partner_);
    const std::optional<double> own = isNumber(m["offset"]) ? std::optional<double>(m["offset"].num()) : std::nullopt;
    return sendHome(to == partner_ ? std::optional<double>(r->offset) : own, "", opposite(side), m["drag"]);
  }
  if (!to.empty() && !mac_ && canRelay(to)) return relayTo(to, side, r->offset);
  if (!to.empty()) send(partner_, Json{{"t", "kvm.next"}, {"route", peerRoute_}, {"to", to}, {"side", kSides[side]}, {"offset", number(m["offset"])}});
  armReturn();
}

void MeshKvm::wire(const Json &m, const std::string &from) {
  if (lanes_.wire(m, from)) return;
  m["t"].is("k.ge") ? gesture(m, from) : mac_ ? inputMac(m, from) : input(m, from);
}
void MeshKvm::laneMove(double dx, double dy, const std::string &from) { // our own speed is in it already
  if (mode_ != Driven || from != partner_) return;
  if (!sub_) return injectMoves_.add(dx, dy);
  const double speed = k()["speed"].num(1);
  input(Json{{"t", "k.mm"}, {"dx", speed != 0 ? dx / speed : 0}, {"dy", speed != 0 ? dy / speed : 0}}, from);
}
void MeshKvm::injectEv(const Json &ev) { // a move with the others of this turn, anything else after them
  if (ev["t"].is("k.mm") && !ev["smooth"]) return injectMoves_.add(ev["dx"].num(), ev["dy"].num());
  injectMoves_.flush();
  h_.helper("inject", Json{{"ev", ev}});
}
void MeshKvm::input(const Json &m, const std::string &from) {
  if (mode_ != Driven || from != partner_) return;
  Json ev = m;
  const std::string &t = m["t"].s();
  const bool key = isKey(m), down = t == "k.kd";
  if (key && m["code"].kind() != Json::String) return;
  const std::string theirs = osOf(from);
  const bool swap = key && s_["keys"]["swapCtrlCmd"] && (theirs.empty() || theirs == "mac"); // Ctrl and Command, between a Mac and the others
  if (t == "k.md") presets_.interrupt();
  if (sub_) { // on to the phone, in this computer's keys; presets are for its own apps
    if (swap) ev.set("code", otherPlatformKey(m["code"].s()));
    if (key && lockKeyHere(ev)) return;
    return h_.phone(ev, sub_->to);
  }
  if (key) {
    const auto x = presets_.key(down, m["code"].s(), s_["keys"], swap, isPhone(from));
    if (!x) return; // a preset took it
    ev.set("code", x->output);
    if (lockKeyHere(ev)) return;
    const auto code = x->mapped ? keys_.code(down, x->output, Json(), Json(), Json()) : keys_.code(down, x->output, m["ch"], m["tx"], m["im"]);
    if (!code || code->empty()) return; // another alphabet's letter: typed as it is
    ev.set("code", *code);
    for (const char *f : {"ch", "tx", "im"}) ev.erase(f);
  } else if (t == "k.mm") {
    const double speed = k()["speed"].num(1);
    ev.set("dx", number(m["dx"]) * speed), ev.set("dy", number(m["dy"]) * speed);
  } else if (t == "k.wh" && k()["reverseScroll"]) ev.set("dx", -number(m["dx"])), ev.set("dy", -number(m["dy"]));
  if (down && ev["code"].is("Escape") && h_.carried().id.size()) h_.dragCancel();
  injectEv(ev);
  if (t == "k.mu" && ev["b"].is(0)) h_.dragDrop(); // where the pointer is
}
void MeshKvm::inputMac(const Json &m, const std::string &from) {
  if (mode_ != Driven || from != partner_) return;
  const std::string &t = m["t"].s();
  const Json &v = k();
  if (t == "k.mod") {
    if (flags_ && crossing::validBits(m["flags"])) injectMoves_.flush(), h_.helper("crossingFlags", Json{{"flags", m["flags"]}});
    return;
  }
  if (t == "k.mm") {
    const double speed = v["speed"].num(1);
    return injectMoves_.add(finite(m["dx"]) * speed, finite(m["dy"]) * speed);
  }
  if (t == "k.md" || t == "k.mu") {
    if (t == "k.md") presets_.interrupt();
    const int b = int(std::max(0.0, std::min(4.0, std::trunc(std::fmod(finite(m["b"]), 4294967296.0)))));
    if (t == "k.mu" && b == 0) h_.dragDrop();
    return injectEv(Json{{"t", t}, {"b", b}});
  }
  if (t == "k.wh") {
    const double s = v["reverseScroll"] ? -1 : 1;
    const bool lines = m["mode"].is("line");
    if (!wheel_ || wheelLines_ != lines) wheel_.emplace(), wheelLines_ = lines;
    const auto [x, y] = wheel_->scale(finite(m["dx"]) * s, finite(m["dy"]) * s, v["scrollSpeed"].num(NAN));
    if (x == 0 && y == 0) return; // less than one so far
    return injectEv(Json{{"t", t}, {"dx", x}, {"dy", y}, {"mode", lines ? "line" : "pixel"}});
  }
  const std::string &code = m["code"].s();
  const bool down = t == "k.kd";
  if (m["code"].kind() != Json::String || js::length(code) > 32) return;
  if (code == "Escape" && !h_.carried().id.empty()) { // injected, it would go to the app in front
    if (down) h_.dragCancel();
    return;
  }
  const std::string theirs = osOf(from);
  const auto x = presets_.key(down, code, s_["keys"], !no(s_["keys"]["swapCtrlCmd"]) && theirs != "mac", isPhone(from));
  if (!x) return;
  Json ev{{"t", t}, {"code", x->output}};
  if (x->managed) ev.set("preset", true);
  if (lockKeyHere(ev)) return;
  const auto to = x->mapped ? keys_.code(down, x->output, Json(), Json(), Json()) : keys_.code(down, x->output, m["ch"], m["tx"], m["im"]);
  if (!to || to->empty()) return;
  ev.set("code", *to);
  injectEv(ev);
}

// ---- a phone past this computer's edge: the driver's input goes on to it through our bridge until it hands the pointer back ----

bool MeshKvm::canRelay(const std::string &to) const {
  return !sub_ && mode_ == Driven && !keyboardOnly_ && osOf(to) == "android" && bridged(to) && h_.phoneReady(to) && linkedFor(to) && h_.allowed(to, true) && k()["mouse"];
}
void MeshKvm::relayTo(const std::string &to, Side side, double offset, bool viaTake) {
  sub_ = Sub{to, side, ++subRoute_, viaTake};
  presets_.reset();
  log("[kvm] relay to " + to + " side " + (side == NoSide ? "undefined" : kSides[side]) + " (driven by " + partner_ + ")");
  h_.helper("armReturn", onOff(false));
  Json m{{"t", "kvm.take"}, {"route", subRoute_}};
  if (side != NoSide) m.set("side", kSides[opposite(side)]);
  add(m, Json{{"offset", offset}, {"mouse", true}, {"keyboard", true}});
  h_.phone(m, to);
}
void MeshKvm::relayBack(std::optional<double> offset) {
  if (!sub_) return;
  const Sub sub = *std::exchange(sub_, std::nullopt);
  presets_.reset();
  log("[kvm] relay back from " + sub.to);
  if (mode_ != Driven) return;
  if (sub.viaTake) { // the driver asked for this phone: straight back to it
    Json m{{"t", "kvm.home"}, {"route", peerRoute_}};
    if (offset) m.set("offset", *offset);
    send(partner_, m);
    return drivenHome("");
  }
  h_.helper("place", placed(kSides[sub.side], offset.value_or(0.5)));
  armReturn();
}
void MeshKvm::endRelay() {
  if (!sub_) return;
  const std::string to = std::exchange(sub_, std::nullopt)->to;
  h_.phone(td::message("kvm.release"), to);
}

// ---- gestures of its trackpad ----

void MeshKvm::combo(const std::vector<const char *> &codes) { // as they are: no Ctrl and Command swap for these
  for (const char *c : codes) h_.helper("inject", Json{{"ev", Json{{"t", "k.kd"}, {"code", c}}}});
  for (auto c = codes.rbegin(); c != codes.rend(); ++c) h_.helper("inject", Json{{"ev", Json{{"t", "k.ku"}, {"code", *c}}}});
}
void MeshKvm::gesture(const Json &m, const std::string &from) {
  if (mode_ != Driven || from != partner_ || no(k()["gestures"]) || m["g"].kind() != Json::String) return;
  const std::string &g = m["g"].s();
  const Json &phase = m["phase"];
  const auto pinch = [this](double v, const char *p) { h_.helper("gesture", Json{{"kind", "zoom"}, {"v", v}, {"phase", p}}); };
  if (mac_ && !o_.gestureKeys && g == "dock" && o_.dockSwipes) { // real swipes: macOS moves Spaces with the fingers
    const int motion = isInt(m["motion"]) ? m["motion"].i() : 0;
    if (motion < 1 || motion > 4) return;
    const bool good = phase.is("begin") || phase.is("change") || phase.is("end") || phase.is("cancel");
    return h_.helper("gesture", Json{{"kind", "dock"}, {"motion", motion == 4 ? 3 : motion}, {"v", finite(m["v"])}, {"exit", finite(m["exit"])}, {"phase", good ? phase : Json("change")}});
  }
  if (mac_ && !o_.gestureKeys && g == "zoom") { // one from a PC may have no phases: begun here, and ended when the steps stop
    if (!pinching_ || phase.is("begin")) pinching_ = true, pinch(0, "begin");
    if (!phase.is("begin")) pinch(finite(m["v"]), "change");
    clock_.cancel(pinch_), pinch_ = 0;
    const auto end = [this, pinch] { pinch_ = 0, pinching_ = false, pinch(0, "end"); };
    if (phase.is("end")) end();
    else pinch_ = clock_.after(250, end);
    return;
  }
  if (g == "dock") { // a system swipe acts once, at its end, on what it meant
    if (phase.is("end") && m["mean"].kind() == Json::String && !m["mean"].is("dock")) gesture(Json{{"g", m["mean"]}}, from);
    return;
  }
  if (g == "zoom") { // for every 0.15 of it one step
    if (phase.is("begin")) zoom_ = 0;
    zoom_ += finite(m["v"]);
    int notches = 0; // the wheel up makes it bigger
    for (; zoom_ >= 0.15; zoom_ -= 0.15) mac_ ? combo({"MetaLeft", "Equal"}) : void(notches--);
    for (; zoom_ <= -0.15; zoom_ += 0.15) mac_ ? combo({"MetaLeft", "Minus"}) : void(notches++);
    if (!notches) return;
    const auto inject = [this](Json ev) { h_.helper("inject", Json{{"ev", std::move(ev)}}); };
    inject(Json{{"t", "k.kd"}, {"code", "ControlLeft"}});
    inject(Json{{"t", "k.wh"}, {"dx", 0}, {"dy", notches}, {"mode", "line"}});
    return inject(Json{{"t", "k.ku"}, {"code", "ControlLeft"}});
  }
  const auto click = [this](int b) { for (const char *t : {"k.md", "k.mu"}) h_.helper("inject", Json{{"ev", Json{{"t", t}, {"b", b}}}}); };
  if (g == "smartZoom") return combo({mac_ ? "MetaLeft" : "ControlLeft", "Digit0"});
  if (g == "back") return mac_ ? combo({"MetaLeft", "BracketLeft"}) : click(3);
  if (g == "forward") return mac_ ? combo({"MetaLeft", "BracketRight"}) : click(4);
  if (g == "overview") return mac_ ? h_.missionControl("") : win_ ? combo({"MetaLeft", "Tab"}) : combo({"MetaLeft"});
  if (g == "appWindows" || g == "desktop") return mac_ ? h_.missionControl(g == "desktop" ? "1" : "2") : combo({"MetaLeft", "KeyD"});
  if (g == "spaceLeft" || g == "spaceRight") {
    const char *arrow = g == "spaceLeft" ? "ArrowLeft" : "ArrowRight";
    return mac_ ? combo({"ControlLeft", arrow}) : combo({"ControlLeft", win_ ? "MetaLeft" : "AltLeft", arrow});
  }
  if (g != "launcher") return; // turning means nothing everywhere
  if (!mac_) return win_ ? combo({"MetaLeft"}) : combo({"MetaLeft", "KeyA"});
  h_.launcher([this, a = std::weak_ptr<int>(alive_)] { if (a.lock()) combo({"MetaLeft", "Space"}); });
}

// ---- home again ----

// side: the driver's that the pointer comes back through. drag: the button was held, on the driver's own drag or on files here.
void MeshKvm::sendHome(std::optional<double> offset, const std::string &text, Side side, const Json &drag, const Json &portal) {
  if (mac_ && mode_ != Driven) return;
  const std::string to = partner_;
  Json m{{"t", "kvm.home"}, {"route", peerRoute_}};
  if (portal) m.set("portal", portal);
  if (offset) m.set("offset", *offset);
  if (offset && side != NoSide) m.set("side", kSides[side]);
  std::optional<Drag> out;
  std::vector<std::string> paths;
  if (!mac_ && drag.kind() == Json::Object && !to.empty()) {
    if (const Drag held = h_.carried(); !held.id.empty()) {
      m.set("drag", Json{{"back", held.id}});
      log("[drag] back home to " + nameOf(to) + ": its own drag, still held");
    } else {
      if (drag["paths"].kind() == Json::Array && dragsOut(to)) paths = strings(drag["paths"]);
      if (!paths.empty()) out = h_.prepare(paths, to);
      log("[drag] back home to " + nameOf(to) + ": " + (out ? std::to_string(out->count) + " item(s)" : "not sent (" + whyNot(to, !paths.empty()) + ")"));
      if (out) m.set("drag", Json{{"count", out->count}});
    }
  }
  send(to, m);
  caps_.handOver([this, to](Json c) { send(to, c); }, true);
  if (out) {
    h_.begin(*out);
    if (side != NoSide) h_.flick(Json{{"side", kSides[opposite(side)]}, {"at", offset ? Json(*offset) : Json()}, {"to", to}, {"toSide", kSides[side]}, {"paths", drag["paths"]}});
  }
  drivenHome(text);
}
void MeshKvm::drivenHome(const std::string &text, bool clip, bool drag) {
  if (mac_ && mode_ != Driven) return;
  wheel_.reset();
  endRelay();
  if (drag) h_.dragGone(); // before releaseAll: the held button must not drop the files
  h_.helper("releaseAll", kNone);
  h_.helper("armReturn", onOff(false));
  if (mac_) {
    flags_ = false;
    h_.helper("crossingFlags", Json{{"flags", 0}});
    portalReturn_ = Json(), ways_.clear(), exits_.clear();
  }
  setMode(Home, text);
  if (clip || mac_) h_.clipboard();
}
void MeshKvm::linkLost(const std::string &text) {
  if (mode_ == Driving) return goHome(text);
  if (mode_ != Driven) return;
  send(partner_, Json{{"t", "kvm.home"}, {"route", peerRoute_}}); // it may only have hiccupped: else it goes on driving a computer that let go
  drivenHome(text, false, !win_); // Windows leaves a drag that was here, as today
}
void MeshKvm::emergency() { // home, and sharing off till it's turned on again
  home();
  if (linked()) setLinked(false);
  h_.helper("emergencyActive", onOff(false));
}
// Straight there, in by the edge that faces us, as if it had crossed. to: where it comes out instead.
bool MeshKvm::jumpTo(const std::string &id, const Json &to) {
  if (id == "self") return home(), true;
  if (id.empty() || mode_ == Driven || locked_ || !k()["mouse"] || !canDrive(id)) return false;
  if (mode_ == Driving) {
    if (partner_ == id) return true;
    release("");
  }
  const Json at = js::truthy(to) ? portals::landing(theirs(id), to) : Json();
  if (js::truthy(to) && !at) return false;
  const std::string before = selected_;
  if (!select(id)) return false;
  const Side side = sideTo(id);
  h_.helper("capture", Json{{"on", true}, {"mouse", true}, {"keyboard", bool(k()["keyboard"])}});
  take(at ? at : placed(side == NoSide ? "left" : kSides[opposite(side)], 0.5), id, before);
  return true;
}
void MeshKvm::home() {
  if (mode_ == Driving) release("");
  else if (mode_ == Driven) sendHome({});
}
void MeshKvm::shutdown() {
  if (mode_ == Driving) release("");
  else if (mode_ == Driven) mac_ ? sendHome({}) : drivenHome("", false);
}

void MeshKvm::setMode(Mode mode, const std::string &text) {
  const Mode was = mode_;
  const bool changed = was != mode;
  if (mac_ && changed) log(std::string("[kvm] ") + kMode[was] + " -> " + kMode[mode] + (text.empty() ? "" : " (" + text + ")"));
  mode_ = mode;
  silent_.start();
  if (was == Driving && mode != Driving) lanes_.drive.idle();
  if (was == Driven && mode != Driven) {
    lanes_.home(partner_);
    if (!mac_) caps_.release(); // our own Num Lock back
  }
  lanes_.active(mode != Home);
  // Its link is asked often while input is shared, so the other end never takes it for gone.
  const std::string busy = mode == Home ? "" : partner_;
  if (!busy_.empty() && busy_ != busy) h_.busy(busy_, false);
  if (!busy.empty()) h_.busy(busy, true);
  busy_ = busy;
  const bool locked = locked_ && was == Home;
  if (changed && locked_) { // moved by the hotkey, the tray or a link that went: the lock was for where it was
    locked_ = false;
    if (!mac_ && locked) config();
  }
  if (mac_ && changed && (locked || (localPortals_ && !rulesFor(kLocal).list().empty()))) config();
  if (changed) {
    lockKey_.reset();
    h_.helper("emergencyActive", onOff(mode != Home));
    presets_.reset(mode == Driven);
    keys_.reset();
    if (mode != Home) keys_.refresh(); // the layout may have changed
  }
  if (mode != Driving && !mac_) moves_.drop();
  if (!mac_ && changed) log(std::string("[kvm] ") + kMode[was] + " -> " + kMode[mode] + " (partner " + (partner_.empty() ? "-" : partner_) + ")" + (text.empty() ? "" : ": " + text));
  if (mode == Home) partner_.clear();
  if (!mac_ && !win_ && was == Driving && mode == Home && k()["mouse"]) flash(leftBy_, false);
  if (changed) h_.where(mode, was);
  if (!mac_ && mode == Home && dragPending_) dragPending_ = false, h_.unsent(""); // home before the button was let go: they don't go
  message_ = text;
  if (mode == Home && !mac_) portalReturn_ = Json(), pendingPortal_ = 0;
  if (mac_) {
    if (mode != Driving) clearAccept(), moves_.drop();
    return h_.change();
  }
  if (mode != Driving) h_.fileKeysReset();
  // Driving: the helper stops capturing without it. Windows, driven: it lets go of the buttons if we freeze.
  if (win_ ? mode != Home && changed : mode == Driving && changed) {
    clock_.cancel(keepalive_);
    every(keepalive_, kKeepaliveMs, [this, args = mode == Driven ? Json{{"driven", true}} : kNone] { h_.helper("keepalive", args); });
  } else if (win_ ? mode == Home : mode != Driving) clock_.cancel(keepalive_), keepalive_ = 0;
  if (mode != Driving) clearAccept();
  clock_.cancel(silence_), silence_ = 0;
  if (mode != Home) every(silence_, 250, [this] { silenceCheck(); });
  h_.change();
}
void MeshKvm::silenceCheck() {
  if (mode_ == Home) return;
  if (mac_ && mode_ == Driving) h_.helper("keepalive", kNone);
  const bool here = up(partner_);
  if (!mac_) {
    if (silent_.ms(peer(partner_) ? h_.heard(partner_) : 0) > (bleTo(partner_) ? kSilenceBleMs : kSilenceMs)) linkLost("{Name} stopped answering");
    return;
  }
  if (here && silent_.ms(h_.heard(partner_)) <= (bleTo(partner_) ? kSilenceBleMs : kSilenceMs)) return;
  const std::string text = them("{them} stopped answering", partner_);
  if (mode_ == Driving) return goHome(text, true);
  if (here) send(partner_, Json{{"t", "kvm.home"}, {"route", peerRoute_}});
  drivenHome(text);
}
void MeshKvm::flash(Side side, bool leaving) {
  if (no(k()["crossAnim"])) return;
  if (leaving) return h_.flash(side, true);
  clock_.after(60, [this, side, a = std::weak_ptr<int>(alive_)] { if (a.lock()) h_.flash(side, false); }); // once the helper put the pointer there
}

Json MeshKvm::view() {
  const Json portals = portalView();
  if (mac_) return Json{{"where", kMode[mode_]}, {"message", message_}, {"tapError", tapError_}, {"paused", paused()}, {"locked", locked_}, {"portals", portals}};
  const auto e = layout_.neighbors();
  Json edges;
  for (int s = 0; s < 4; s++) edges.set(kSides[s], e.side[s].empty() ? Json() : Json(e.side[s]));
  return Json{{"portals", portals}, {"linked", linked()}, {"paused", paused()}, {"mode", kMode[mode_]}, {"locked", locked_}, {"message", message_}, {"edges", edges}};
}

} // namespace td
