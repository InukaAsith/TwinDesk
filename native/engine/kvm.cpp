// TwinDesk — Copyright (C) 2026 inukaasith, Erdoğan Yeşil. GPL-3.0, see LICENSE.
#include "kvm.h"

namespace td {
using namespace kvmpart;
namespace {
constexpr auto Home = MeshKvm::Home, Driving = MeshKvm::Driving, Driven = MeshKvm::Driven;
constexpr double kPortals = 3;
const char *const kSelf = "one";
Json orNull(const std::optional<double> &d) { return d ? Json(*d) : Json(); }
} // namespace

HelperCalls Kvm::calls() {
  return {[this](const std::string &cmd, Json args, std::function<void(bool, const Json &)> done) { h_.request(cmd, std::move(args), kRequestMs, std::move(done)); },
          [this](const std::string &cmd, Json args) { h_.helper(cmd, std::move(args)); }};
}

Kvm::Kvm(Clock &clock, Options o, Hooks h)
    : clock_(clock), o_(std::move(o)), h_(std::move(h)), mac_(o_.os == MeshKvm::Mac), win_(o_.os == MeshKvm::Win), s_(o_.settings), silent_([this] { return double(clock_.now()); }),
      // Moves summed while driving, sent as one: paced for Bluetooth, and held while the link is backed up, so the pointer
      // never goes through old ones. And the same for those that came in together, on the driven side.
      moves_(clock, {[this](double x, double y) { if (mode_ == Driving) driveMove(x, y); }, o_.later, [this] { return movesBle() ? kMoveBleMs : 0; },
                     [this] { return lanes_.drive.quiet() ? 0 : movesBle() ? h_.bleQueued() : bridged() || !connected_ ? 0 : h_.queued(peer_.id); },
                     [this] { return movesBle() ? kBleBacklog : kIpBacklog; }, [this] { return movesBle() ? INFINITY : kMoveMaxMs; }}),
      injectMoves_(clock, {[this](double x, double y) { if (mode_ == Driven) h_.inject(x, y); }, o_.later, nullptr, nullptr, nullptr, nullptr}),
      lanes_({[this](const std::string &) { return connected_ && !peer_.ble && !overBle_ && !bridged() && peer_.lane && peer_.lane->started() ? peer_.lane : LanePtr(); },
              [this](const std::string &) { return peer_.lane; }, [] { return std::string(kSelf); }, [this] { return uint32_t(peerRoute_); },
              [this](double x, double y, const std::string &) {
                if (mode_ != Driven) return;
                injectMoves_.add(x, y); // our own speed is in it already
                if (h_.direct && peer_.lane && !peer_.lane->directed()) peer_.lane->direct(h_.direct()); // those after it, until something changes
              },
              [this](const Json &m, const std::string &) { m["t"].is("k.ge") ? gesture(m) : mac_ ? inputMac(m) : input(m); }, [this] { return k()["speed"].num(1); },
              [this](const Json &m, const std::string &) { message(m); }}),
      keys_(clock, calls(), [this] { return win_ && s_["keys"]["typeTheirs"].yes(); }), presets_(PresetInput::Os(o_.os), [this](const Json &m) { injectEv(m); }, [this] { keys_.refresh(); }),
      lockKey_([this] { return s_["keys"]["lockKeys"].s(); }), caps_(clock, calls(), CapsSync::Os(o_.os), o_.soon),
      gestures_(clock, {int(o_.os), o_.dockSwipes, o_.gestureKeys, win_, h_.helper, h_.missionControl, h_.launcher}) {
  pcSide_ = sideOf(k()["pcSide"]);
  map_.mine = o_.displays;
}
Kvm::~Kvm() {
  for (const int t : {accept_, keepalive_, silence_, displaysTimer_}) clock_.cancel(t);
}
void Kvm::every(int &timer, int ms, std::function<void()> fn) {
  timer = clock_.after(ms, [this, &timer, ms, fn] {
    const int was = timer;
    fn();
    if (timer == was) every(timer, ms, fn); // nobody stopped it or began another
  });
}

// ---- the other computer ----

std::string Kvm::them(std::string s) { // the Mac's messages name it; gone already: as we knew it last
  if (connected_) lastName_ = peer_.name;
  for (size_t at; (at = s.find("{them}")) != std::string::npos;) s.replace(at, 6, lastName_.empty() ? "The other computer" : lastName_);
  return s;
}
bool Kvm::linked() const { return !no(k()["linked"]); }
bool Kvm::paused() const { return no(k()["ble"]) && onBle(); }
void Kvm::restoreLinked() { // cursor sharing is remembered for each pair
  const Json by = k()["linkedBy"];
  if (by.has(peer_.id) && by[peer_.id].num() != double(linked())) setLinked(by[peer_.id].yes(), false, false);
}
void Kvm::up(Peer p) {
  if (mac_ && mode_ == Driven) drivenHome("");
  peer_ = std::move(p);
  connected_ = true, connection_++;
  lanes_.attach(kSelf);
  if (mac_) {
    peerRoute_ = 0;
    wheel_.reset();
    lastName_ = peer_.name;
    log("[kvm] " + peer_.name + " connected: " + kMode[mode_] + ", cursor sharing " + (linked() ? "on" : "off") + (locked_ ? ", locked" : ""));
  } else peerDrags_ = true, sentPolicy_.reset(); // config sends ours again
  map_.theirs = Json::List{}, map_.peerVersion = 0; // they come again
  mapChanged();
  sendDisplays();
  if (mac_) {
    restoreLinked();
    if (peer_.dialled) sendLayout(side()), send(Json{{"t", "kvm.link"}, {"on", linked()}});
    return config();
  }
  config();
  // As the host this computer says where they are to each other. At first: the other one on the right.
  if (peer_.dialled) sendLayout(side() == NoSide ? Right : side());
  if (peer_.dialled && pcSide_ == NoSide) setPcSide(Left, nullptr);
  restoreLinked();
  if (peer_.dialled) send(Json{{"t", "kvm.link"}, {"on", linked()}});
}
void Kvm::down() {
  connected_ = false, connection_++;
  pending_.reset(), portalReturn_ = Json();
  if (mac_) {
    locked_ = false;
    config();
    if (mode_ == Driving) goHome(them("{them} disconnected"));
    else if (mode_ == Driven) drivenHome(them("{them} disconnected"));
  } else {
    linkLost("{Name} disconnected");
    locked_ = false;
    config();
  }
}
void Kvm::transport(bool ble) {
  peer_.ble = ble;
  mac_ ? bleCheck() : config();
}
void Kvm::settings(Json s) {
  const Json was = std::exchange(s_, std::move(s))["kvm"];
  if (!mac_) return config();
  const auto same = [&](const char *key) { return was[key].text() == k()[key].text(); };
  if (!same("linked")) {
    const bool on = linked();
    set("linked", was["linked"]); // setLinked does the work: home first, the other told
    return setLinked(on);
  }
  if (!same("pcSide") && same("along")) set("along", Json()); // a new side starts in the middle
  if (!same("pcSide") || !same("along")) sendLayout(side()), rearm();
  bleCheck();
  if (mode_ == Driving && !k()["driveOther"]) goHome("Turned off");
  if (mode_ == Driven && !k()["beDriven"]) sendHome(Json(), "Turned off");
}

// ---- where they are to each other ----

Side Kvm::side() const { return mac_ ? sideOf(k()["pcSide"]) : opposite(pcSide_); }
Json Kvm::along() const { return isNumber(k()["along"]) ? k()["along"] : Json(); }
Json Kvm::toPeer(const Json &offset) const { return isNumber(offset) ? Json(map_.toPeer(arrange(), offset.num())) : offset; }
void Kvm::sendLayout(Side pcSide) { send(Json{{"t", "kvm.layout"}, {"pcSide", name(pcSide)}, {"along", along()}}); }
void Kvm::sendDisplays() {
  Json m{{"t", "kvm.displays"}, {"displays", map_.mine}};
  if (map_.version != 0) m.set("portalVersion", map_.version);
  send(m);
}
void Kvm::mapChanged() {
  config();
  rearm();
  h_.change();
}
void Kvm::displays(Json mine) {
  newDisplays_ = std::move(mine);
  clock_.cancel(displaysTimer_);
  displaysTimer_ = clock_.after(300, [this] {
    displaysTimer_ = 0;
    map_.mine = newDisplays_;
    sendDisplays();
    mapChanged();
  });
}
void Kvm::setPcSide(Side pcSide, const Json *to) {
  pcSide_ = pcSide;
  set("pcSide", kSides[pcSide]);
  if (to) set("along", *to);
  save();
  config();
  h_.change();
}
// pcSide: the sender's side that faces us. along: where we are along it, so it's the other way round here; an older
// sender has none, and a new side starts in the middle. Nothing goes back.
void Kvm::onLayout(const Json &m) {
  const Side theirs = sideOf(m["pcSide"]), ours = opposite(theirs);
  if (theirs == NoSide) return;
  const bool number = isNumber(m["along"]) && std::isfinite(m["along"].num()), moved = theirs != opposite(side());
  const Json to = number ? Json(-m["along"].num()) : m.has("along") && !m["along"] && !number && m["along"].kind() == Json::Null ? Json() : moved ? Json() : k()["along"];
  if (!mac_) return setPcSide(theirs, &to);
  if (!moved && to.text() == k()["along"].text()) return;
  set("pcSide", kSides[ours]), set("along", to);
  save();
  mapChanged();
}
void Kvm::setLayout(const std::string &to) {
  const Side s = sideOf(to);
  if (s == NoSide || mac_) return;
  const Json at = s == side() ? k()["along"] : Json();
  setPcSide(opposite(s), &at);
  sendLayout(s);
}
void Kvm::moveTo(const std::string &to, const Json &at) { // dragged there in the Cursor tab
  const Side s = sideOf(to);
  const Json middle;
  if (!mac_ && s == NoSide) return;
  if (s != NoSide && s != side()) mac_ ? set("pcSide", kSides[s]) : setPcSide(opposite(s), &middle);
  if (side() == NoSide || !isNumber(at) || !std::isfinite(at.num())) return;
  set("along", map_.move(side(), at.num()));
  save();
  sendLayout(side());
  mapChanged();
}
void Kvm::identify(bool tell) {
  if (tell) send(Json{{"t", "kvm.identify"}});
  h_.numbers(map_.numbers());
}

// ---- its switches ----

// The one switch. Through Bluetooth, with sharing on, it's Over Bluetooth: off there leaves it on for Wi-Fi.
void Kvm::setShared(bool on) {
  if (onBle() && linked()) return setBle(on);
  if (on && onBle()) set("ble", true); // saved with the other
  setLinked(on);
}
void Kvm::setBle(bool on) {
  if (on == !no(k()["ble"])) return;
  set("ble", on);
  save();
  mac_ ? bleCheck() : config(); // off: everything home first
  h_.linked(on, true, true);
  h_.change();
}
void Kvm::bleCheck() {
  config();
  if (!paused()) return;
  if (mode_ == Driving) goHome(kOffBle);
  else if (mode_ == Driven) sendHome(Json(), kOffBle);
}
void Kvm::setLinked(bool on, bool tell, bool card) {
  if (connected_) {
    Json by = k()["linkedBy"];
    by.set(peer_.id, on);
    set("linkedBy", std::move(by));
  }
  if (on == linked()) {
    if (connected_) save();
    return;
  }
  if (!on) home();
  set("linked", on);
  if (on && !mac_) set("mouse", true); // the one switch turns the mouse on with it
  save();
  if (tell) send(Json{{"t", "kvm.link"}, {"on", on}});
  config();
  if (card) h_.linked(on, tell, false);
  h_.change();
}

// ---- what the helper is told ----

bool Kvm::canDrive() const {
  const Json &v = k();
  if (!connected_ || !linked() || paused() || !v["driveOther"]) return false;
  if ((mac_ || win_) && peer_.os == "ios") return false; // an iPhone can't be driven
  return mac_ ? mode_ == Home : v["mouse"] || v["keyboard"];
}
bool Kvm::dragsOut() const {
  if (mac_) return h_.dragSides();
  const Json &f = s_["files"];
  return f["edgeDrag"] && f["dropToMac"] && peerDrags_;
}
bool Kvm::flicks() const { // files thrown there are sent, though the pointer doesn't go there
  const Json &f = s_["files"];
  return connected_ && !o_.flickOff() && (mac_ ? f["flickThrow"].yes() : f["flickThrow"] && f["dropToMac"]);
}
std::optional<Json> Kvm::flickTo(const std::string &at, double offset) const {
  const Side s = sideOf(at);
  if (s == NoSide || s != side() || !flicks()) return {};
  return Json{{"to", ""}, {"toSide", kSides[opposite(s)]}, {"toAt", map_.toPeer(arrange(), offset)}};
}
std::optional<WindowTo> Kvm::windowTo(const std::string &at, double offset) const {
  const Side s = sideOf(at);
  if (!(offset >= 0 && offset <= 1) || mode_ != Home || locked_ || !k()["mouse"] || h_.blocked("") || k()["portalsOn"]) return {};
  if (s == NoSide || s != side() || !canDrive() || !map_.crosses(arrange(), offset)) return {};
  return WindowTo{peer_.id, map_.toPeer(arrange(), offset), map_.theirs};
}
void Kvm::config() {
  if (mac_) return configMac();
  const Json &v = k(), &f = s_["files"], &keys = s_["keys"];
  const Side s = side();
  const bool held = locked_ && mode_ == Home, phone = h_.blocked("");
  if (!win_) { // which of them keeps the edge from crossing, in the log when it changes
    std::string off;
    const auto because = [&](bool it, const char *why) { if (it) off += (off.empty() ? "" : ", ") + std::string(why); };
    because(!linked(), "not linked"), because(!v["driveOther"], "Mouse and keyboard to the other device is off"), because(!v["mouse"], "Mouse is off"), because(!connected_, "not connected");
    because(s == NoSide, "no side set in the layout"), because(phone, "a phone window has focus"), because(paused(), "paused"), because(held, "locked");
    if (edgeOff_ != off) edgeOff_ = off, log(off.empty() ? "[kvm] edge on: the " + text(s) + " side" : "[kvm] edge off: " + off);
  }
  const Json rules = portalRules();
  const bool all = ready(rules);
  const bool drives = all && linked() && v["driveOther"] && v["mouse"] && connected_ && !(win_ && peer_.os == "ios") && s != NoSide && !phone && !paused() && !held;
  const Json portals = all && !held && v["mouse"] ? portals::helperRules(map_.mine, rules) : Json(Json::List{});
  Json c{{"side", name(s)}, {"resistancePx", v["resistancePx"]}, {"hotkey", keys["hotkey"] ? keys["hotkey"] : Json("AltRight")},
         {"crossingModifier", crossing::modifier(v["portalsOn"] ? Json("") : v["crossingModifier"])}, // portals have their own keys
         {"stayFullscreen", bool(v["stayFullscreen"])}, {"emergencyKeys", crossing::emergency(keys["emergencyKeys"])}, {"driveOther", drives}, {"keyboard", bool(v["keyboard"])}};
  if (!win_) c.set("takeBack", !v["syncPads"]); // with Sync touchpads our own never takes the computer back
  add(c, Json{{"deadmanMs", kDeadmanMs}, {"doubleTapMs", kDoubleTapMs}, {"cooldownMs", v["crossCooldownMs"]}, {"arrivalGuardMs", v["arrivalGuardMs"]}, {"arrivalGuardPx", v["arrivalGuardPx"]},
              {"dwellMs", kDwellMs}, {"zones", map_.zones(arrange())}, {"portals", portals}, {"portalList", portals::helperList(portals)}, {"dragFiles", dragsOut()}});
  if (win_) add(c, Json{{"gestures", !no(v["gestures"])}, {"flash", !no(v["crossAnim"])}, {"shake", v["shakeLevel"] ? v["shakeLevel"] : Json("normal")}, {"takeBack", !v["syncPads"]}});
  else {
    add(c, Json{{"shortcuts", f["shortcuts"] && connected_}, {"copyKeys", f["copyKeys"]}, {"pasteKeys", f["pasteKeys"]}, {"lockKeys", connected_ ? Json(keys["lockKeys"].s()) : Json("")}});
    add(c, h_.accel());
  }
  h_.helper("kvmConfig", std::move(c));
  const bool flick = !drives && s != NoSide && flicks();
  Json sides = Json::List{};
  if (flick) sides.push(kSides[s]);
  h_.helper("flickSides", win_ ? Json{{"sides", sides}} : Json{{"sideList", flick ? kSides[s] : ""}});
  const bool accept = f["edgeDrag"] && f["acceptFromMac"];
  if (connected_ && sentPolicy_ != accept) sentPolicy_ = accept, send(Json{{"t", "drag.policy"}, {"accept", accept}});
  if (paused() && mode_ != Home) home(), note(kOffBle);
}
void Kvm::configMac() {
  const Json rules = portalRules(), &v = k(), &keys = s_["keys"];
  const Side s = side();
  const bool all = ready(rules);
  const bool drives = all && linked() && v["driveOther"] && v["mouse"] && connected_ && peer_.os != "ios" && !paused() && !(locked_ && mode_ == Home);
  Json sides = Json::List{};
  if (!drives && s != NoSide && flicks()) sides.push(kSides[s]);
  h_.request("flickSides", Json{{"sides", sides}}, kRequestMs, [](bool, const Json &) {});
  h_.request("kvmConfig",
             Json{{"side", name(s)}, {"resistancePx", v["resistancePx"]}, {"keyboard", bool(v["keyboard"])}, {"crossingModifier", v["portalsOn"] ? "" : v["crossingModifier"].s()},
                  {"stayFullscreen", bool(v["stayFullscreen"])}, {"driveOther", drives}, {"hotkey", keys["hotkey"] ? keys["hotkey"] : Json("AltRight")}, {"emergencyKeys", crossing::emergency(keys["emergencyKeys"])},
                  {"cooldownMs", v["crossCooldownMs"]}, {"arrivalGuardMs", v["arrivalGuardMs"]}, {"arrivalGuardPx", v["arrivalGuardPx"]}, {"dwellMs", kDwellMs}, {"zones", map_.zones(arrange())},
                  {"portals", all ? rules : Json(Json::List{})}, {"flash", !no(v["crossAnim"])}, {"gestures", !no(v["gestures"])}, {"takeBack", !v["syncPads"]}, {"dragFiles", h_.dragSides()}},
             kRequestMs, [this, a = std::weak_ptr<int>(alive_)](bool ok, const Json &e) { if (a.lock()) tapError(ok ? Json() : e); });
}
void Kvm::tapError(const Json &e) {
  if (tapError_.text() == e.text()) return;
  tapError_ = e;
  h_.change();
}
void Kvm::helperReady(bool started) {
  if (mac_ || started) checkPortals();
  if (!started) return;
  if (mac_) {
    clock_.after(150, [this, a = std::weak_ptr<int>(alive_)] { if (a.lock()) config(); });
    return;
  }
  config();
  if (mode_ == Driving) release(""); // it lost its state: nothing is captured any more
  else if (mode_ == Driven) drivenHome("TwinDesk’s helper restarted");
}
void Kvm::helperExit() {
  if (!mac_) {
    if (!win_) h_.change();
    return;
  }
  helperChecks_++;
  map_.version = 0;
  sendDisplays();
  if (mode_ == Driving) goHome("The helper stopped");
  else if (mode_ == Driven) drivenHome("The helper stopped");
}
void Kvm::checkPortals() {
  const int n = ++helperChecks_;
  if (mac_) map_.version = 0;
  h_.request("portalCapabilities", kNone, 1000, [this, n, a = std::weak_ptr<int>(alive_)](bool ok, const Json &r) {
    if (!a.lock() || (mac_ && n != helperChecks_)) return;
    map_.version = ok && r["version"].is(int(kPortals)) ? kPortals : 0;
    if (!ok && !mac_) return;
    sendDisplays();
    config();
    if (!mac_) h_.change();
  });
}

// ---- portals ----

Json Kvm::portalRules() {
  if (!k()["portalsOn"] || !connected_ || isPhone()) return Json::List{};
  const Json &all = k()["portalsByPeer"];
  if (!all.has(peer_.id)) return Json::List{};
  Json rules = portals::normalize(all[peer_.id]);
  if (rules.kind() != Json::Array) return Json();
  if (const Json named = portals::withNames(map_.mine, map_.theirs, rules)) {
    Json by = all;
    by.set(peer_.id, named);
    set("portalsByPeer", std::move(by));
    save();
    rules = named;
  }
  return portals::resolve(map_.mine, map_.theirs, rules);
}
bool Kvm::ready(const Json &rules) const {
  if (rules.kind() != Json::Array) return false;
  return rules.list().empty() || (map_.version == kPortals && map_.peerVersion == kPortals && std::all_of(rules.list().begin(), rules.list().end(), [&](const Json &r) {
    return portals::usableSource(map_.mine, r) && portals::usableTarget(map_.theirs, r["target"]);
  }));
}
Json Kvm::portalView() {
  Json peers = Json::List{};
  const Json rules = portalRules();
  if (connected_ && !isPhone()) {
    const Json &by = k()["portalsByPeer"], had = by.has(peer_.id) ? portals::normalize(by[peer_.id]) : Json();
    peers.push(Json{{"id", peer_.id}, {"name", peer_.name}, {"os", peer_.os}, {"displays", map_.theirs}, {"rules", portals::resolve(map_.mine, map_.theirs, had.kind() == Json::Array ? had : Json(Json::List{}))}});
  }
  return Json{{"supported", map_.version == kPortals && map_.peerVersion == kPortals}, {"on", bool(k()["portalsOn"])}, {"mine", map_.mine}, {"rules", rules}, {"peers", peers}};
}
bool Kvm::setPortals(const Json &value, const std::string &id) {
  const Json rules = portals::normalize(value);
  if (!connected_ || rules.kind() != Json::Array || mode_ != Home || (!id.empty() && id != peer_.id)) return false;
  Json by = k()["portalsByPeer"];
  const Json previous = portals::normalize(by[peer_.id]);
  for (const Json &r : rules.list()) {
    if (portals::usableSource(map_.mine, r) && portals::usableTarget(map_.theirs, r["target"])) continue;
    const std::string same = r.text(); // saved before, its display is away now: it may stay
    if (std::none_of(previous.list().begin(), previous.list().end(), [&](const Json &p) { return p.text() == same; })) return false;
  }
  by.set(peer_.id, portals::named(map_.mine, map_.theirs, rules));
  set("portalsByPeer", std::move(by));
  save();
  config();
  h_.change();
  return true;
}
void Kvm::onPortal(const Json &m) {
  const Json rules = portalRules(), &theirs = map_.theirs;
  const auto rule = std::find_if(rules.list().begin(), rules.list().end(), [&](const Json &r) { return m["id"].kind() == Json::String && r["id"].is(m["id"].s()); });
  const auto fits = [&] {
    if (rule == rules.list().end() || mode_ != Home || !canDrive() || !k()["mouse"] || locked_ || !ready(rules) || map_.version != kPortals || map_.peerVersion != kPortals || !isNumber(m["offset"])) return false;
    if (mac_ && h_.blocked("")) return false;
    const double at = m["offset"].num();
    return at >= (*rule)["source"]["from"].num() && at <= (*rule)["source"]["to"].num() &&
           std::any_of(theirs.list().begin(), theirs.list().end(), [&](const Json &d) { return d["id"].is((*rule)["target"]["display"].s()); });
  };
  if (!fits()) return h_.helper("capture", onOff(false));
  const Json target = (*rule)["target"];
  const auto offset = portals::mapOffset(*rule, m["offset"].num());
  Json where{{"portal", Json{{"target", target}, {"offset", orNull(offset)}}}};
  if (mac_) {
    Take t;
    t.flags = m["crossingFlags"];
    return takeMac(std::move(where), t);
  }
  // side and offset: where an older computer puts the pointer
  add(where, placed(target["side"], portals::desktopOffset(theirs, target, offset.value_or(NAN)).value_or(0.5)));
  take(std::move(where));
}
// Driven, taken through a portal: the helper puts the pointer on its stretch first.
void Kvm::onPortalTake(const Json &m) {
  const Json route = mac_ ? m["route"] : Json(number(m["route"]));
  const auto refuse = [this, route] { send(Json{{"t", "kvm.refuse"}, {"route", route}, {"why", "not_allowed"}}); };
  const Json &mine = map_.mine, target = portals::endpoint(m["portal"]["target"]), &offset = m["portal"]["offset"], end = target ? portals::helperEnd(mine, target) : Json();
  if (map_.version != kPortals || (mac_ && map_.peerVersion != kPortals) || mode_ != Home || pending_ || !target || (!mac_ && !end) || !isNumber(offset) || !std::isfinite(offset.num()) ||
      offset.num() < target["from"].num() || offset.num() > target["to"].num() || !portals::usableTarget(mine, target)) return refuse();
  if (mac_ && (!portals::desktopOffset(mine, target, target["from"].num()) || !portals::desktopOffset(mine, target, target["to"].num()))) return refuse();
  pending_ = Pending{++portalAsked_, connection_, number(m["route"])};
  Json at{{"display", target["display"]}};
  if (!mac_) at.set("cx", end["cx"]), at.set("cy", end["cy"]);
  add(at, Json{{"side", target["side"]}, {"offset", offset}, {"deadlineMs", double(clock_.now() + 700)}});
  h_.request("placePortal", std::move(at), 750, [this, a = std::weak_ptr<int>(alive_), asked = *pending_, m, target, refuse](bool ok, const Json &) {
    if (!a.lock() || !pending_ || pending_->n != asked.n) return;
    pending_.reset();
    if (!ok) return refuse();
    if (mac_ && (connection_ != asked.connection || mode_ != Home)) return;
    if (!connected_ || mode_ != Home || !portals::usableTarget(map_.mine, target)) return refuse();
    portalReturn_ = target;
    mac_ ? onTakeMac(m, true) : onTake(m, true);
  });
}

// ---- the lock ----

void Kvm::setLocked(bool on, bool tell) {
  if (on == locked_ || (on && !connected_)) return;
  locked_ = on;
  const Json m{{"t", "kvm.lock"}, {"on", on}};
  if (tell && mode_ == Driving) drive(m);
  else if (tell && mode_ == Driven) send(m);
  if (mode_ == Driven && (mac_ ? drivenMouse_ : !keyboardOnly_ && side() != NoSide)) h_.helper("armReturn", on ? onOff(false) : returns());
  config();
  h_.lock(on, mode_);
  h_.change();
}
void Kvm::toggleLock() { // a press and its echo count once
  const int64_t now = clock_.now();
  if (now - lockAt_ < kToggleGapMs) return;
  lockAt_ = now;
  setLocked(!locked_);
}
bool Kvm::lockKeyHere(const Json &ev) {
  const auto hit = lockKey_.intercept(ev);
  if (hit == LockKey::Press) toggleLock();
  return hit != LockKey::No;
}

// ---- driving ----

void Kvm::helperEvent(const std::string &what, const Json &m) {
  const auto is = [&](const char *s) { return what == s; };
  if (is("ev")) return onEv(m["ev"]);
  if (is("portal")) return onPortal(m);
  if (is("flick")) return h_.strip(m); // files held over an edge the mouse doesn't cross
  if (is("edge")) return onEdge(m);
  if (is("hotkey")) return onHotkey();
  if (is("emergency")) return emergency();
  if (is("shortcut") && !mac_ && !win_ && m["action"].is("lock")) return toggleLock();
  // Our own mouse moved while driven: it takes the computer back, but with Sync touchpads, where every mouse moves the one pointer.
  if (is("local") && mode_ == Driven && !locked_ && !k()["syncPads"]) return sendHome(Json());
  if (is("return") && mode_ == Driven && !locked_) {
    if (!mac_ && !win_) flash(side(), true);
    sendHome(m["offset"], "", js::truthy(m["drag"]) ? m["drag"] : kNone);
    if (m["moving"]) h_.moveWindow(m, peer_.id);
    return;
  }
  if (is("released") && !mac_ && !win_ && mode_ == Home) return h_.dragDrop(); // our button came up here, on the other computer's drag
  if (is("shake") && mode_ == Driving && !no(k()["shakeHome"])) return release("");
  if (is("captureEnded") && mode_ == Driving) { // the dead man's switch, or something else took the mouse
    const Json &why = m["reason"];
    if (mac_) return release(why.is("deadman") ? "Input came back by itself (safety timeout)" : "");
    if (win_) return release(why.is("secureDesktop") ? "Back here for the administrator prompt or lock screen" : "");
    return release(why.is("grab") ? "Another app is holding the mouse or keyboard" : "");
  }
  if (!win_) return;
  const std::string mode = std::string(" (") + kMode[mode_] + ")";
  if (is("adminWindow")) { // Windows lets no other app's input into such a window
    log("[kvm] the pointer stopped over a window run as administrator" + mode);
    if (mode_ == Driven) sendHome(Json(), "A window run as administrator here doesn’t take another computer’s mouse. Use this PC’s own, or the Full KVM build");
  } else if (is("letGo")) {
    log("[kvm] the helper let go of button(s) " + said(m, "buttons") + " after " + said(m, "silentMs") + " ms without a word from us" + mode);
  } else if (is("secureDesktop")) { // the other computer's input can't reach it
    log(std::string("[kvm] administrator prompt or lock screen ") + (m["on"] ? "up" : "gone") + " here" + mode);
    if (m["on"] && mode_ == Driven) sendHome(Json(), "Use this PC’s own mouse for the administrator prompt or lock screen");
  }
}
void Kvm::onEv(const Json &ev) {
  if (ev.kind() != Json::Object || mode_ != Driving) return;
  if (!mac_ && ev["t"].is("k.mod")) { // the keys held, for its way back
    moves_.flush();
    Json m = ev;
    m.set("flags", crossing::bits(ev["flags"]));
    return driveEvent(m);
  }
  if (!mac_ && !isInput(ev) && !(win_ && ev["t"].is("k.ge") && !no(k()["gestures"]))) return;
  if (bridged() && lockKeyHere(ev)) return; // a phone has no lock key: ours counts there
  if (h_.fileKeys(ev)) return; // done over there
  if (ev["t"].is("k.mm")) return moves_.add(number(ev["dx"]), number(ev["dy"]));
  moves_.flush(); // a click goes where the moves before it took the pointer
  const bool up = ev["t"].is("k.mu") && ev["b"].is(0);
  if (mac_ && up) dragOut_.reset(); // dropped over there
  driveEvent(keys_.tag(ev));
  if (!mac_ && up) dragPending_ = false;
}
void Kvm::onHotkey() { // sharing off, everything home, and on again
  if (!connected_) return;
  if (k()["hotkeySwitch"] && !k()["mouse"] && k()["keyboard"] && linked()) { // without the mouse: the keyboard over and back
    if (mode_ != Home) return home();
    if (!canDrive()) return !mac_ && !k()["driveOther"] ? note("Mouse and keyboard to the other computer is off") : void();
    h_.helper("capture", Json{{"on", true}, {"mouse", false}, {"keyboard", true}});
    if (!mac_) return take(kNone);
    Take t;
    t.mouse = false;
    return takeMac(kNone, t);
  }
  if (onBle() && linked() && k()["mouse"]) return setShared(paused());
  if (onBle()) set("ble", true); // saved below
  if (linked() && k()["mouse"]) return setLinked(false);
  if (mac_ && !k()["mouse"]) set("mouse", true), config();
  if (!linked()) return setLinked(true); // turns the mouse on too
  set("mouse", true);
  save();
  if (!mac_) config();
  h_.linked(true, true, false);
  h_.change();
}
void Kvm::onEdge(const Json &m) { // the helper is capturing already
  const Side s = side();
  const auto off = [this] { h_.helper("capture", onOff(false)); };
  if (mac_) {
    if (!ready(portalRules()) || !canDrive() || !k()["mouse"] || locked_ || (!m["moving"] && h_.blocked(""))) {
      off();
      if (!connected_) setMode(Home, "Nothing connected");
      return;
    }
    Take t;
    t.paths = strings(m["drag"]["paths"]), t.at = m["offset"], t.flags = m["crossingFlags"];
    takeMac(placed(name(opposite(s)), toPeer(m["offset"])), t);
    if (m["moving"]) h_.moveWindow(m, peer_.id);
    return;
  }
  if (mode_ != Home || !canDrive() || !k()["mouse"] || s == NoSide || locked_) return off();
  const auto paths = m["drag"]["paths"].kind() == Json::Array && dragsOut() ? strings(m["drag"]["paths"]) : std::vector<std::string>();
  const auto drag = paths.empty() ? std::nullopt : h_.prepare(paths, "");
  const Json at = toPeer(m["offset"]);
  Json where = placed(kSides[opposite(s)], at);
  where.set("crossingFlags", crossing::bits(m["crossingFlags"]));
  if (drag) where.set("drag", Json{{"count", drag->count}});
  take(std::move(where));
  if (!win_) flash(s, true);
  if (!drag) return m["moving"] ? h_.moveWindow(m, peer_.id) : void();
  h_.begin(*drag); // kvm.take, drag.start, then the files
  h_.flick(Json{{"side", kSides[s]}, {"at", m["offset"]}, {"toAt", at}, {"paths", list(paths)}});
  dragPending_ = true;
  dragOut_ = drag, dragPaths_ = paths; // for when it comes back still held
}
void Kvm::take(Json where) {
  caps_.driving();
  route_++;
  lanes_.drive.reset(uint32_t(route_));
  const Json &v = k();
  keyboardOnly_ = !js::truthy(where["side"]);
  // Full KVM: its service begins a new agent with what we said last, which was off; with only the keyboard it's said already.
  if (win_ && !keyboardOnly_) h_.helper("capture", Json{{"on", true}, {"mouse", bool(v["mouse"])}, {"keyboard", bool(v["keyboard"])}});
  Json m{{"t", "kvm.take"}, {"route", route_}};
  add(m, where);
  m.set("crossingModifierV1", true), m.set("crossingFlags", crossing::bits(where["crossingFlags"]));
  m.set("mouse", v["mouse"] && !keyboardOnly_), m.set("keyboard", bool(v["keyboard"]));
  drive(m);
  if (!bridged()) caps_.handOver([this](Json c) { send(c); });
  setMode(Driving, "");
  h_.clipboard();
  waitAccept();
}
void Kvm::takeMac(Json where, const Take &t) {
  route_++;
  lanes_.drive.reset(uint32_t(route_));
  setMode(Driving, "");
  h_.releaseInput();
  Json m{{"t", "kvm.take"}, {"route", route_}, {"mouse", t.mouse}, {"keyboard", bool(k()["keyboard"])}, {"crossingModifierV1", true}, {"crossingFlags", js::truthy(t.flags) ? t.flags : Json(0)}};
  add(m, where);
  const auto plan = t.paths.empty() ? std::nullopt : h_.prepare(t.paths, "");
  if (plan) m.set("drag", Json{{"count", plan->count}});
  drive(m);
  if (!bridged()) caps_.handOver([this](Json c) { send(c); });
  if (plan) {
    dragOut_ = plan, dragPaths_ = t.paths;
    h_.begin(*plan);
    if (js::truthy(where["side"])) h_.flick(Json{{"side", name(opposite(sideOf(where["side"])))}, {"at", t.at.kind() == Json::Null ? where["offset"] : t.at}, {"toAt", where["offset"]}, {"paths", list(t.paths)}});
    log("[drag] out " + plan->id + ": " + std::to_string(plan->count) + " item(s), " + std::to_string(plan->files) + " file(s), " + Json::number(plan->bytes) + " bytes");
  } else if (!t.paths.empty()) log("[drag] out: nothing sendable in " + list(t.paths).text());
  h_.clipboard();
  waitAccept();
}
void Kvm::waitAccept() {
  clearAccept();
  accept_ = clock_.after(kTakeMs, [this, route = route_] {
    accept_ = 0;
    if (mode_ == Driving && route_ == route) goHome(mac_ ? them("{them} didn’t answer") : "Your Mac didn’t answer");
  });
}
void Kvm::clearAccept() { clock_.cancel(accept_), accept_ = 0; }
void Kvm::release(const std::string &text) { // home by our own choice
  if (mac_) return goHome(text);
  drive(Json{{"t", "kvm.release"}, {"route", ++route_}});
  h_.helper("capture", onOff(false));
  setMode(Home, text);
}
void Kvm::goHome(const std::string &text, bool tell) { // tell: only the Mac's says so
  if (mac_) {
    if (mode_ != Driving) return;
    if (dragOut_) h_.unsent(std::exchange(dragOut_, std::nullopt)->id);
  }
  h_.helper("capture", onOff(false));
  if (mac_ && tell && connected_) drive(Json{{"t", "kvm.release"}, {"route", ++route_}});
  setMode(Home, text);
}
void Kvm::dragDone(const std::string &id) {
  if (dragOut_ && dragOut_->id == id) dragOut_.reset();
}
bool Kvm::canPortalDrag() { return mac_ && ready(portalRules()) && canDrive() && k()["mouse"] && !locked_ && h_.dragSides(); }
// Files held over the device's portal in File Shelf go on as a drag there, the pointer with them.
bool Kvm::portalDrag(const std::vector<std::string> &paths) {
  if (paths.empty() || !canPortalDrag()) return false;
  h_.helper("capture", Json{{"on", true}, {"mouse", true}, {"keyboard", bool(k()["keyboard"])}, {"swallowDrag", true}});
  Take t;
  t.paths = paths;
  takeMac(placed(name(opposite(side())), 0.5), t);
  return true;
}
void Kvm::drive(const Json &m) { // to the other computer, or through a phone's bridge
  if (!bridged()) return send(m);
  if (!mac_ || !m["t"].is("k.kd") || !js::truthy(m["code"])) return h_.phone(m, peer_.id);
  const auto typed = keys_.press(m["code"].s()); // the text it types, dead keys put together
  Json x = m;
  typed.swallow ? x.set("dead", true) : x.set("tc", typed.text);
  h_.phone(x, peer_.id);
}
void Kvm::driveMove(double dx, double dy) {
  if (!lanes_.drive.move(dx, dy, [this](const Json &m) { send(m); })) drive(Json{{"t", "k.mm"}, {"dx", dx}, {"dy", dy}});
}
void Kvm::driveEvent(const Json &m) {
  if (!mac_ && m["t"].is("k.kd")) caps_.forwardedKey(m["code"].s());
  if (!laneType(m) || bridged()) return drive(m);
  lanes_.drive.event(m, [this](const Json &x) { send(x); });
}

void Kvm::send(const Json &m) {
  if (connected_) h_.send(peer_.id, lanes_.cross(kSelf, m));
}
void Kvm::message(const Json &m) {
  if (!lanes_.crossed(kSelf, m)) return;
  const std::string &t = m["t"].s();
  const bool mine = mode_ == Driving && isNumber(m["route"]) && m["route"].num() == route_;
  if (isInput(m) || t == "k.ge" || t == "k.mod") return wire(m);
  if (t == "kvm.layout") return onLayout(m);
  if (t == "kvm.displays") {
    map_.theirs = normalizeDisplays(m["displays"]);
    map_.peerVersion = isInt(m["portalVersion"]) && m["portalVersion"].num() > 0 ? m["portalVersion"].num() : 0;
    return mapChanged();
  }
  if (t == "kvm.identify") return identify(false);
  if (t == "kvm.link") return setLinked(!no(m["on"]), false); // it switched it
  if (t == "kvm.lock") return mode_ != Home ? setLocked(m["on"].yes(), false) : void();
  if (t == "kvm.caps") return caps_.onPeer(m);
  if (t == "kvm.take") {
    mac_ ? onTakeMac(m) : onTake(m);
    if (mac_ && mode_ == Driven) caps_.expect();
  } else if (t == "kvm.home") {
    if (mac_ && mode_ == Home) caps_.expect(); // today's asks before the crossing is over: it never takes the Caps Lock home
    if (mine) onHome(m);
    if (mine && !mac_) caps_.expect();
  } else if (t == "kvm.accept") {
    if (!mine) return;
    clearAccept();
    if (m["crossingModifierV1"].yes()) h_.helper("crossingWatch", kNone); // it needs our held keys for its way back
  } else if (t == "kvm.refuse") {
    if (!mine) return;
    const bool busy = m["why"].is("busy"), not_ = m["why"].is("not_allowed");
    if (mac_) goHome(them(busy ? "{them} is using this computer right now" : not_ ? "{them} doesn’t accept input from here" : "{them} refused"), false);
    else goHome(busy ? "{Name} is driving {me}" : not_ ? "{Name} doesn't accept input from {me}" : "{Name} refused");
  } else if (t == "kvm.release") {
    if (pending_ && m["route"].num(-1) >= pending_->route) pending_.reset();
    if (mode_ == Driven && m["route"].num(-1) >= peerRoute_) drivenHome(mac_ ? "" : "{Name} took its input back", mac_);
  } else if (t == "drag.policy" && !mac_) {
    peerDrags_ = !no(m["accept"]);
    config();
  }
}
void Kvm::onHome(const Json &m) {
  const Json &d = m["drag"];
  // Ours came back with the button still held: it goes on here. Or the other computer's follows.
  const bool ours = (mac_ || (win_ && dragPending_)) && dragOut_ && d["back"].is(dragOut_->id);
  if (ours && mac_) h_.forgetDrag(std::exchange(dragOut_, std::nullopt)->id);
  if (js::truthy(d["count"])) {
    h_.dragBack(peer_.id);
    if (!mac_ && !win_) h_.helper("watchRelease", kNone); // `released`: our button came up here
  }
  Json c = onOff(false); // on the edge that touches it
  if (isNumber(m["offset"])) add(c, placed(name(side()), map_.land(arrange(), m["offset"].num())));
  h_.helper("capture", std::move(c));
  setMode(Home, "");
  if (!ours) return;
  if (mac_) log("[drag] back home: " + std::to_string(dragPaths_.size()) + " item(s)");
  h_.helper("dragLocal", Json{{"drag", "back"}, {"paths", list(dragPaths_)}});
}

// ---- driven ----

void Kvm::crossing(const Json &m) { // the driver's held keys; an older one can't say, and the way back stays open
  flags_ = m["crossingModifierV1"].yes();
  const Json &f = m["crossingFlags"];
  h_.helper("crossingFlags", Json{{"flags", !flags_ ? 0 : mac_ ? isInt(f) ? int(int64_t(f.num()) & 15) : 0 : crossing::bits(f)}});
}
void Kvm::onTake(const Json &m, bool placedThere) {
  const double route = number(m["route"]);
  const bool mouse = !no(m["mouse"]), open = k()["beDriven"] && linked() && !paused();
  if (js::truthy(m["portal"]) && mouse && !placedThere && mode_ == Home && open) return onPortalTake(m);
  const Json accept{{"t", "kvm.accept"}, {"route", route}, {"crossingModifierV1", true}};
  if (mode_ == Driving) return send(Json{{"t", "kvm.refuse"}, {"route", route}, {"why", "busy"}});
  if (mode_ == Driven) {
    if (route <= peerRoute_) return;
    h_.helper("releaseAll", kNone); // a new crossing: nothing held or changed from the last one
    presets_.reset(), lockKey_.reset(), keys_.reset();
    if (win_) injectMoves_.drop();
    peerRoute_ = route;
    caps_.taken();
    send(accept);
    crossing(m);
    if (js::truthy(m["side"]) && mouse) {
      Json at{{"side", m["side"]}};
      copy(at, m, "offset");
      h_.helper("place", std::move(at));
    }
    return lanes_.take(kSelf, uint32_t(route));
  }
  if (!open) {
    send(Json{{"t", "kvm.refuse"}, {"route", route}, {"why", "not_allowed"}});
    return note(paused() ? "{Name} tried to use {me} over Bluetooth. It’s turned off here." : "{Name} tried to use {me}. It’s turned off here.");
  }
  peerRoute_ = route;
  caps_.taken();
  send(accept);
  crossing(m);
  keyboardOnly_ = !mouse;
  setMode(Driven, "");
  if (mouse) {
    const Side s = sideOf(m["side"]);
    if (!placedThere) h_.helper("place", s == NoSide ? Json{{"center", true}} : placed(kSides[s], number(m["offset"])));
    if (side() != NoSide) h_.helper("armReturn", returns());
    if (!win_) flash(s, false);
  }
  lanes_.take(kSelf, uint32_t(route));
}
void Kvm::onTakeMac(const Json &m, bool placedThere) {
  const auto refuse = [&](const char *why) {
    if (placedThere) portalReturn_ = Json();
    send(Json{{"t", "kvm.refuse"}, {"route", m["route"]}, {"why", why}});
  };
  if (mode_ == Driving) return refuse("busy");
  if (!k()["beDriven"] || !linked() || paused()) return refuse("not_allowed");
  if (mode_ == Driven && !(m["route"].num(-1) > peerRoute_)) return;
  if (js::truthy(m["portal"]) && !placedThere) return onPortalTake(m);
  const bool first = mode_ != Driven, mouse = !no(m["mouse"]);
  if (!first) h_.helper("releaseAll", kNone), presets_.reset(), lockKey_.reset(), keys_.reset();
  peerRoute_ = m["route"].num();
  wheel_.reset();
  if (js::truthy(m["drag"])) log("[drag] in: the PC crossed with a drag of " + said(m["drag"], "count") + " item(s)"), h_.dragHere();
  setMode(Driven, "");
  send(Json{{"t", "kvm.accept"}, {"route", m["route"]}, {"crossingModifierV1", true}});
  if (first) h_.releaseInput();
  drivenMouse_ = mouse;
  crossing(m);
  if (mouse) {
    const double offset = number(m["offset"]);
    if (placedThere) {} // there already
    else if (m["side"].kind() == Json::String) h_.helper("place", placed(m["side"], offset != 0 ? offset : 0.5));
    else if (first) h_.helper("place", Json{{"center", true}});
    if (!locked_) h_.helper("armReturn", returns());
  }
  h_.dragPlaced();
  lanes_.take(kSelf, uint32_t(peerRoute_));
  if (h_.arming()) lanes_.hold(kSelf, true);
}
Json Kvm::returns() const { // the way back, only where the monitors touch; through a portal, its stretch only
  const Json &mine = map_.mine, &px = k()["resistancePx"];
  if (portalReturn_) {
    const Json &s = portalReturn_["side"], end = portals::helperEnd(mine, portalReturn_);
    const auto from = portals::desktopOffset(mine, portalReturn_, portalReturn_["from"].num()), to = portals::desktopOffset(mine, portalReturn_, portalReturn_["to"].num());
    if (mac_ && (!portals::usableTarget(mine, portalReturn_) || !from || !to)) return onOff(false);
    if (from && to && (mac_ || end)) {
      Json c{{"on", true}, {"side", s}};
      if (!mac_) c.set("sideList", s);
      add(c, Json{{"resistancePx", px}, {"zones", fixed(*from, 6) + "-" + fixed(*to, 6)}, {"portal", mac_ ? portalReturn_ : end}, {"requireModifier", flags_}});
      return c;
    }
  }
  return Json{{"on", true}, {"side", name(side())}, {"resistancePx", px}, {"zones", map_.zones(arrange())}, {"requireModifier", flags_}};
}
void Kvm::rearm() { // the layout or the monitors changed while driven
  if (mode_ != Driven) return;
  if (portalReturn_ && !portals::usableTarget(map_.mine, portalReturn_)) return sendHome(Json(), "The portal display is no longer available");
  if (!locked_ && (mac_ ? drivenMouse_ : !keyboardOnly_ && side() != NoSide)) h_.helper("armReturn", returns());
}

void Kvm::wire(const Json &m) {
  if (lanes_.wire(m, kSelf)) return;
  m["t"].is("k.ge") ? gesture(m) : mac_ ? inputMac(m) : input(m);
}
void Kvm::gesture(const Json &m) {
  if (mode_ == Driven && !no(k()["gestures"]) && m["g"].kind() == Json::String) gestures_.on(m);
}
void Kvm::injectEv(const Json &ev) { // a move with the others of this turn, anything else after them
  if (ev["t"].is("k.mm") && !ev["smooth"]) return injectMoves_.add(ev["dx"].num(), ev["dy"].num());
  injectMoves_.flush();
  h_.helper("inject", Json{{"ev", ev}});
}
void Kvm::input(const Json &m) {
  if (mode_ != Driven) return;
  Json ev = m;
  const std::string &t = m["t"].s();
  const bool key = isKey(m), down = t == "k.kd";
  if (t == "k.mod") {
    if (flags_ && crossing::validBits(m["flags"])) injectMoves_.flush(), h_.helper("crossingFlags", Json{{"flags", m["flags"]}});
    return;
  }
  if (t == "k.md") presets_.interrupt();
  if (key) {
    if (m["code"].kind() != Json::String) return;
    const bool swap = s_["keys"]["swapCtrlCmd"] && (peer_.os.empty() || peer_.os == "mac"); // Ctrl and Command, between a Mac and the others
    const auto x = presets_.key(down, m["code"].s(), s_["keys"], swap, isPhone());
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
  } else if (t == "k.wh" && (win_ || k()["reverseScroll"])) {
    const double way = k()["reverseScroll"] ? -1 : 1;
    ev.set("dx", number(m["dx"]) * way), ev.set("dy", number(m["dy"]) * way);
  }
  if (down && ev["code"].is("Escape") && !h_.carried().id.empty()) h_.dragCancel();
  injectEv(ev);
  if (t == "k.mu" && ev["b"].is(0)) h_.dragDrop(); // where the pointer is
}
void Kvm::inputMac(const Json &m) {
  if (mode_ != Driven) return;
  const std::string &t = m["t"].s();
  const Json &v = k();
  if (t == "k.mod") {
    if (flags_ && crossing::validBits(m["flags"])) injectMoves_.flush(), h_.helper("crossingFlags", Json{{"flags", m["flags"]}});
    return;
  }
  if (t == "k.mm") {
    const double speed = v["speed"].num(1), x = finite(m["dx"]) * speed, y = finite(m["dy"]) * speed;
    if (!h_.arming()) return injectMoves_.add(x, y);
    if (!held_) held_.emplace(0, 0);
    held_->first += x, held_->second += y; // the drag starts where the pointer came in; these follow once it has
    return;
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
  const auto x = presets_.key(down, code, s_["keys"], !no(s_["keys"]["swapCtrlCmd"]) && peer_.os != "mac", isPhone());
  if (!x) return;
  Json ev{{"t", t}, {"code", x->output}};
  if (x->managed) ev.set("preset", true);
  if (lockKeyHere(ev)) return;
  const auto to = x->mapped ? keys_.code(down, x->output, Json(), Json(), Json()) : keys_.code(down, x->output, m["ch"], m["tx"], m["im"]);
  if (!to || to->empty()) return;
  ev.set("code", *to);
  injectEv(ev);
}
void Kvm::dragArming() {
  if (mac_ && mode_ == Driven) lanes_.hold(kSelf, true);
}
void Kvm::dragStarted() {
  const auto h = std::exchange(held_, std::nullopt);
  lanes_.hold(kSelf, false);
  if (h && mode_ == Driven) injectEv(Json{{"t", "k.mm"}, {"dx", h->first}, {"dy", h->second}});
}

// ---- home again ----

// drag: from the return edge, where the driver's button may still be held: on its own drag, or on files here.
void Kvm::sendHome(const Json &offset, const std::string &text, const Json &drag) {
  if (mac_ && mode_ != Driven) return;
  Json m{{"t", "kvm.home"}, {"route", peerRoute_}};
  const bool has = isNumber(offset) && !portalReturn_; // through a portal: where it left, over there
  if (has) m.set("offset", toPeer(offset));
  std::optional<Drag> out;
  if (drag.kind() == Json::Object) {
    if (const Drag held = h_.carried(); !held.id.empty()) m.set("drag", Json{{"back", held.id}});
    else if (drag["paths"].kind() == Json::Array && dragsOut()) {
      const auto paths = strings(drag["paths"]);
      if (!paths.empty()) out = h_.prepare(paths, "");
      if (out) m.set("drag", Json{{"count", out->count}});
    }
  }
  send(m);
  caps_.handOver([this](Json c) { send(c); }, true);
  if (out) { // after kvm.home: drag.start, then the files
    h_.begin(*out);
    if (mac_ ? isNumber(offset) : side() != NoSide) {
      Json f{{"side", name(side())}};
      if (mac_ || has) f.set("at", offset), f.set("toAt", toPeer(offset));
      f.set("paths", drag["paths"]);
      h_.flick(f);
    }
    if (mac_) log("[drag] back " + out->id + ": " + std::to_string(out->count) + " item(s), " + std::to_string(out->files) + " file(s), " + Json::number(out->bytes) + " bytes");
  }
  drivenHome(text);
}
void Kvm::drivenHome(const std::string &text, bool clip) {
  if (mac_ && mode_ != Driven) return;
  held_.reset(), wheel_.reset();
  h_.dragGone(); // before releaseAll: the held button must not drop the files
  h_.helper("releaseAll", kNone);
  h_.helper("armReturn", onOff(false));
  setMode(Home, text);
  if (clip) h_.clipboard();
}
void Kvm::linkLost(const std::string &text) {
  if (mode_ == Driving) return goHome(text);
  if (mode_ != Driven) return;
  send(Json{{"t", "kvm.home"}, {"route", peerRoute_}}); // it may only have hiccupped: else it goes on driving a computer that let go
  if (!win_) h_.dragGone(); // Windows leaves a drag that was here, as today
  h_.helper("releaseAll", kNone);
  h_.helper("armReturn", onOff(false));
  setMode(Home, text);
}
void Kvm::emergency() { // home, and sharing off till it's turned on again
  home();
  if (linked()) setLinked(false);
  h_.helper("emergencyActive", onOff(false));
}
// Straight there, in by the edge that faces us, as if it had crossed. to: where it comes out instead.
bool Kvm::jumpTo(const std::string &id, const Json &to) {
  if (id == "self") return home(), true;
  if (!connected_ || id != peer_.id || locked_ || !k()["mouse"]) return false;
  if (mode_ == Driving) return true;
  if (mode_ != Home || !canDrive()) return false;
  const Side s = side() == NoSide ? Right : side();
  const Json at = !js::truthy(to) ? placed(kSides[opposite(s)], 0.5) : map_.peerVersion == kPortals ? portals::landing(map_.theirs, to) : Json();
  if (!at) return false;
  if (!win_) h_.helper("capture", Json{{"on", true}, {"mouse", true}, {"keyboard", bool(k()["keyboard"])}}); // Windows' take says it
  mac_ ? takeMac(at, Take()) : take(at);
  return true;
}
void Kvm::home() {
  if (mode_ == Driving) release("");
  else if (mode_ == Driven) sendHome(Json());
}
void Kvm::shutdown() {
  if (mode_ == Driving) release("");
  else if (mode_ == Driven) mac_ ? sendHome(Json()) : drivenHome("", false);
}

void Kvm::setMode(Mode mode, const std::string &text) {
  const Mode was = mode_;
  const bool changed = was != mode;
  mode_ = mode;
  silent_.start();
  h_.busy(peer_.id, mode != Home); // asked often whether it's there
  const auto lanes = [&] {
    lanes_.active(mode != Home);
    if (was == Driving && mode != Driving) lanes_.drive.idle();
    if (was == Driven && mode != Driven) lanes_.home(kSelf);
  };
  if (mac_) {
    if (mode == Home) clock_.cancel(silence_), silence_ = 0, portalReturn_ = Json();
    else if (!silence_) every(silence_, 250, [this] { silenceCheck(); });
  } else {
    lanes();
    if (was == Driven && mode != Driven) caps_.release(); // our own Num Lock back
  }
  if (changed && locked_) { // moved by the hotkey, the tray or a link that went: the lock was for where it was
    locked_ = false;
    if (was == Home) config();
  }
  if (changed) {
    lockKey_.reset();
    h_.helper("emergencyActive", onOff(mode != Home));
    presets_.reset(mode == Driven);
    keys_.reset();
    if (win_) gestures_.reset();
    if (mode != Home) keys_.refresh(); // the layout may have changed
  }
  if (!mac_ && !win_ && was == Driving && mode == Home && k()["mouse"]) flash(side(), false);
  if (changed) h_.where(mode, was);
  message_ = text;
  if (mac_) {
    lanes();
    if (mode != Driving) clearAccept(), moves_.drop();
    return h_.change();
  }
  if (mode == Home) portalReturn_ = Json();
  if (mode != Driving) moves_.drop();
  if (win_ && mode != Driven) injectMoves_.drop();
  if (mode == Home && dragPending_) dragPending_ = false, h_.unsent(""); // home before the button was let go: they don't go
  if (mode != Driving) h_.fileKeysReset(), clearAccept();
  // Driving: the helper stops capturing without it. Windows, driven: it lets go of the buttons if we freeze.
  if (win_ ? mode != Home && changed : mode == Driving && changed) {
    clock_.cancel(keepalive_);
    every(keepalive_, kKeepaliveMs, [this, args = mode == Driven ? Json{{"driven", true}} : kNone] { h_.helper("keepalive", args); });
  } else if (win_ ? mode == Home : mode != Driving) clock_.cancel(keepalive_), keepalive_ = 0;
  clock_.cancel(silence_), silence_ = 0;
  if (mode != Home) every(silence_, 250, [this] { silenceCheck(); });
  h_.change();
}
void Kvm::silenceCheck() {
  if (mode_ == Home) return;
  if (mac_ && mode_ == Driving) h_.helper("keepalive", kNone);
  if ((connected_ || !mac_) && silent_.ms(h_.heard(peer_.id)) <= (onBle() ? kSilenceBleMs : kSilenceMs)) return;
  if (!mac_) return linkLost("{Name} stopped answering");
  if (mode_ == Driving) return goHome(them("{them} stopped answering"));
  send(Json{{"t", "kvm.home"}, {"route", peerRoute_}});
  drivenHome(them("{them} stopped answering"));
}
void Kvm::flash(Side at, bool leaving) {
  if (no(k()["crossAnim"])) return;
  if (leaving) return h_.flash(at, true);
  clock_.after(60, [this, at, a = std::weak_ptr<int>(alive_)] { if (a.lock()) h_.flash(at, false); }); // once the helper put the pointer there
}

Json Kvm::view() {
  const Json map = map_.view(arrange());
  if (mac_) return Json{{"where", kMode[mode_]}, {"message", message_}, {"tapError", tapError_}, {"paused", paused()}, {"locked", locked_}, {"map", map}, {"portals", portalView()}};
  const Json portals = portalView();
  return Json{{"portals", portals}, {"linked", linked()}, {"paused", paused()}, {"mode", kMode[mode_]}, {"locked", locked_}, {"message", message_}, {"pcSide", name(pcSide_)}, {"map", map}};
}

} // namespace td
