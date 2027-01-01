// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacpage.h"
#include "lane.h"
#include "js.h"
#include <set>
#include <chrono>
#include "remoteinput.h"
#include <algorithm>
#include <cmath>

namespace td::mac {
namespace {

Json object() { return Json{std::initializer_list<std::pair<std::string, Json>>{}}; }
Json over(const Json &a, const Json &b) { // {...a, ...b}
  Json o = a.kind() == Json::Object ? a : object();
  for (const auto &[k, v] : b.map()) o.set(k, v);
  return o;
}
Json number(const std::string &id) { // a CGDirectDisplayID
  return id.empty() || id.size() > 10 || id.find_first_not_of("0123456789") != std::string::npos ? Json() : Json(double(std::stoll(id)));
}
const char *paneOf(const std::string &what) { // ipc.js SETTINGS_URLS
  static constexpr struct { const char *what, *url; } kPanes[] = {
    {"screen", "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"},
    {"accessibility", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"},
    {"inputMonitoring", "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"},
    {"localNetwork", "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork"},
    {"fullDisk", "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"},
    {"bluetooth", "x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth"},
    {"location", "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices"},
    {"extensions", "x-apple.systempreferences:com.apple.ExtensionsPreferences?Sharing"},
    {"displays", "x-apple.systempreferences:com.apple.Displays-Settings.extension"},
  };
  for (const auto &p : kPanes) if (what == p.what) return p.url;
  return nullptr;
}
// A display picked by hand is the one shown, also while the virtual one is switched on (displays.js target()).
const char *modeOf(const Json &file) { return file["virtual"]["enabled"].yes() && !file["sharing"]["displayId"] ? "extend" : "mirror"; }

} // namespace

Json pageState(const Json &s, const Json &file, const Json &permissions, const Json &displays, const std::string &virtualId, const std::string &virtualError, const Json &extras) {
  Json o = s;
  const Json &dev = s["device"], &session = s["session"], &link = s["link"], &pc = s["pcScreen"];
  o.set("macName", dev["name"]), o.set("macId", dev["id"]);
  o.set("serverError", s["host"]["error"].s().empty() ? Json() : s["host"]["error"]);
  Json client;
  if (session["id"]) {
    client = Json{{"id", session["id"]}, {"name", session["name"]}, {"os", session["os"]}, {"role", session["role"]}, {"address", link["address"]}, {"rttMs", link["rtt"]}};
    client.set("transport", link["transport"].s().empty() ? Json("ip") : link["transport"]);
  }
  o.set("client", client);
  o.set("input", s["kvmState"]);
  // Somebody who asks to pair with us is `pairing`; us asking is the guest's.
  const Json &pair = s["pairing"];
  const bool asks = pair["phase"].is("request");
  o.set("pairing", asks ? Json{{"name", pair["macName"]}, {"os", pair["os"]}, {"code", pair["code"]}, {"allowed", pair["allowed"]}, {"wired", pair["wired"]}, {"qr", pair["qr"]}} : Json());
  o.set("paired", s["guests"].kind() == Json::Array ? s["guests"] : Json(Json::List{}));
  if (!s["guest"]) o.set("guest", Json{{"status", Json{{"state", "idle"}, {"message", ""}, {"busy", ""}}}, {"pairing", Json()}, {"hosts", Json::List{}}});
  Json connect = over(report(""), s["connect"]);
  connect.set("inviting", s["inviting"]);
  o.set("connect", connect);
  o.set("permissions", over(Json{{"screen", "unknown"}, {"accessibility", false}, {"inputMonitoring", Json()}}, permissions));
  o.set("helper", Json{{"running", s["kvmState"]["helper"].s().empty()}});
  o.set("universalControl", Json());

  Json list = Json::List{};
  const std::string mode = modeOf(file);
  std::string target, first;
  const Json &pick = file["sharing"]["displayId"];
  for (const Json &d : displays.list()) {
    const std::string id = d["id"].s();
    const bool made = !virtualId.empty() && id == virtualId;
    const double k = d["scale"].num(1);
    const std::string &label = d["label"].s();
    list.push(Json{{"id", number(id)}, {"label", made ? std::string("TwinDesk (virtual)") : !label.empty() ? label : d["internal"].yes() ? std::string("Built-in display") : "Display " + id}, {"width", d["w"]}, {"height", d["h"]},
      {"pixelWidth", std::round(d["w"].num() * k)}, {"pixelHeight", std::round(d["h"].num() * k)}, {"bounds", Json{{"x", d["x"]}, {"y", d["y"]}, {"width", d["w"]}, {"height", d["h"]}}},
      {"virtual", made}, {"primary", d["primary"]}, {"hz", d["hz"].num() > 0 ? d["hz"] : Json(60)}});
    if (d["primary"].yes()) first = id;
    if (pick && number(id).text() == pick.text()) target = id;
  }
  const Json plain = list;
  if (extras) list = Json::List{};
  if (extras) for (const Json &d : plain.list()) { // the added ones, by their names
    Json x = d;
    for (const Json &e : extras.list()) if (e["displayId"] && e["displayId"].text() == d["id"].text()) x.set("extra", e["slot"]), x.set("label", e["name"]);
    list.push(x);
  }
  if (mode == "extend" && !virtualId.empty()) target = virtualId;
  const bool picked = !target.empty() && target != virtualId;
  if (target.empty()) target = first;
  const Json &sh = file["sharing"];
  const bool on = pc["mode"].is("extend") || pc["mode"].is("mirror");
  o.set("sharing", Json{{"on", on}, {"audio", sh["audio"].yes()}, {"remote", !sh["remote"].is(false)}, {"pace", sh["pace"]}, {"codec", sh["codec"]}, {"webrtc", sh["webrtc"].yes()}, {"ways", true}, {"fps", sh["fps"]}, {"displayId", sh["displayId"]},
    {"bitrateMbps", file["bitrateMbps"]}, {"streamMaxHeight", file["streamMaxHeight"]}, {"displays", list}, {"targetId", number(target)},
    {"virtual", over(file["virtual"], Json{{"active", !virtualId.empty()}, {"error", virtualError.empty() ? Json() : Json(virtualError)}})}});
  if (extras) o.ref("sharing").set("virtuals", extras), o.ref("sharing").set("virtualsMax", kMaxExtra);
  const Json &st = pc["stats"];
  const std::string &status = pc["status"].s();
  o.set("stream", Json{{"status", !on ? std::string("off") : status.empty() ? std::string("waiting") : status}, {"display", pc["name"]}, {"width", pc["width"]}, {"height", pc["height"]}, {"fps", st["fps"].num()}, {"mbps", st["mbps"].num()},
    {"encoder", st["encoder"].s()}, {"codec", st["codec"].s()}, {"error", pc["error"]}});
  if (pc["targets"].kind() == Json::Array) { // streams.js view: each device's
    Json l = Json::List{};
    for (const Json &t : pc["targets"].list()) {
      Json x = t;
      x.set("displayId", t["monitor"]), x.set("mode", t["mode"].is("off") ? Json("none") : t["mode"]);
      l.push(x);
    }
    Json &to = o.ref("stream");
    to.set("targets", l), to.set("displays", pc["displays"]), to.set("deviceId", pc["deviceId"]);
  }
  if (st.kind() == Json::Object) for (const char *k : {"encodeMs", "targetMbps", "limit"}) if (st.has(k)) o.ref("stream").set(k, st[k]);
  o.set("streamInput", !file["streamInput"].is(false)), o.set("displayMode", picked && (target != first || file["virtual"]["enabled"].yes()) ? std::string("custom") : mode);

  const auto part = [&](const char *k, const Json &live) { o.set(k, over(file[k], live)); };
  part("ui", s["ui"]), part("app", Json()), part("kvm", Json()), part("keys", Json());
  part("files", s["files"]);
  // The other one's screen here (pcview.js view).
  const Json &w = s["stream"];
  const bool live = w["state"].is("on"), pictures = live && js::truthy(w["stats"]);
  Json seen = pictures ? w["stats"] : Json();
  if (pictures) for (const char *k : {"width", "height"}) if (!seen.has(k)) seen.set(k, w[k]);
  part("receive", Json{{"session", live ? Json(1) : Json()}, {"kind", ""}, {"status", pictures ? "live" : live ? "connecting" : "off"}, {"stats", seen}, {"open", w["watching"].yes()}, {"remote", w["remote"]}});
  part("apps", over(Json{{"launched", Json::List{}}, {"windows", 0}, {"sent", 0}}, s["pcApps"])), part("papps", s["apps"]);
  // audio.js view: what goes each way is a session there.
  const auto way = [](const Json &v) { return v.kind() == Json::Bool ? v.yes() ? Json{{"session", 1}, {"status", "live"}} : Json() : v; };
  Json sound = s["audio"];
  if (sound.kind() == Json::Object) {
    sound.set("sending", way(sound["sending"])), sound.set("receiving", way(sound["receiving"]));
    sound.set("peerAccepts", sound["macAccepts"].yes()), sound.set("screenCarries", on && status == "live" && sh["audio"].yes());
    o.set("audio", sound);
  }
  Json wake = s["wake"]; // wake.js view
  if (wake.kind() == Json::Object) {
    wake.set("womp", wake["on"]);
    wake.set("last", wake["waking"].s().empty() ? Json() : Json{{"id", wake["waking"]}, {"at", double(std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count())}});
    o.set("wake", wake);
  }
  if (o["input"].kind() == Json::Object && !o["input"].has("lockError")) o.ref("input").set("lockError", "");
  part("terminal", s["terminal"]);
  Json smb = file["smb"];
  smb.erase("secret"); // never to a page
  o.set("smb", over(smb, s["files"]["smb"]));
  o.set("btAudio", Json()); // a Mac can't be a phone's Bluetooth speaker
  return o;
}

std::optional<std::vector<Call>> asked(const std::string &name, const Json &a, const Json &s, const Json &file) {
  using L = std::vector<Call>;
  const auto one = [](const char *n, Json x = Json()) { return L{Call{n, std::move(x)}}; };
  const auto kept = [](const char *part, const char *key, Json v) { return Call{"mac:file", Json{{"part", part}, {"values", Json{{key, std::move(v)}}}}}; };
  const auto some = [&a](std::initializer_list<std::pair<const char *, const char *>> names) { // what's there of the Mac's, as the app calls it
    Json o = object();
    for (const auto &[from, to] : names) if (a.has(from)) o.set(to, a[from]);
    return o;
  };
  const auto sharing = [&s] { return s["pcScreen"]["mode"].is("extend") || s["pcScreen"]["mode"].is("mirror"); };

  // Share screen
  if (name == "setSharing") return one("setPcScreenMode", a.yes() ? modeOf(file) : "off");
  if (name == "setDisplayMode") {
    const bool mirror = a.is("mirror");
    L l{kept("virtual", "enabled", !mirror)};
    if (!mirror) l.push_back(kept("sharing", "displayId", Json()));
    else for (const Json &d : s["sharing"]["displays"].list()) if (d["primary"].yes() && !d["virtual"].yes()) l.push_back(kept("sharing", "displayId", d["id"])), l.push_back(Call{"setPcScreen", Json{{"monitor", js::str(d["id"])}}});
    if (sharing()) l.push_back(Call{"setPcScreenMode", mirror ? "mirror" : "extend"});
    return l;
  }
  if (name == "selectDisplay") {
    const Json id = a.kind() == Json::Number ? a : Json();
    L l{kept("sharing", "displayId", id), Call{"setPcScreen", Json{{"monitor", id ? js::str(id) : std::string()}}, Json()}};
    if (const char *to = !id && file["virtual"]["enabled"].yes() ? "extend" : "mirror"; sharing() && !s["pcScreen"]["mode"].is(to)) l.push_back(Call{"setPcScreenMode", to});
    return l;
  }
  if (name == "setVirtual") {
    const auto in = [&](const char *k, double min, double max) { return std::round(std::min(max, std::max(min, a[k].num()))); };
    Json v = object();
    if (a["enabled"].kind() == Json::Bool) v.set("enabled", a["enabled"]);
    if (a["hiDPI"].kind() == Json::Bool) v.set("hiDPI", a["hiDPI"]);
    if (a["width"].kind() == Json::Number) v.set("width", in("width", 640, 3840));
    if (a["height"].kind() == Json::Number) v.set("height", in("height", 480, 2160));
    if (a.has("hz")) v.set("hz", a["hz"].is(30) ? 30 : 60);
    return L{Call{"mac:file", Json{{"part", "virtual"}, {"values", v}}}, Call{"mac:virtual"}};
  }
  if (name == "setStreamMaxHeight") return one("setPcScreen", Json{{"maxHeight", a}});
  if (name == "setBitrate") return one("setPcScreen", Json{{"mbps", a}});
  if (name == "setStreamInput") return one("setPcScreen", Json{{"input", a.yes()}});
  if (name == "setScreenSound") return one("setPcScreen", Json{{"sound", a.yes()}});
  if (name == "setSharingOpts") {
    L l;
    if (const Json p = some({{"remote", "remote"}, {"codec", "codec"}, {"webrtc", "webrtc"}, {"fps", "fps"}}); !p.map().empty()) l.push_back(Call{"setPcScreen", p});
    if (a.has("pace")) l.push_back(Call{"setMonitor", Json{{"pacing", a["pace"]}}});
    return l;
  }
  // The other one's screen here
  if (name == "showPcView") return one("openMonitor");
  if (name == "closePcView") return one("mac:closeView");
  if (name == "setReceive") {
    L l;
    for (const char *k : {"on", "fullScreen", "input"}) if (a[k].kind() == Json::Bool) l.push_back(kept("receive", k, a[k]));
    if (const Json p = some({{"framegen", "framegen"}, {"bar", "bar"}, {"webrtc", "webrtc"}}); !p.map().empty()) l.push_back(Call{"setMonitor", p});
    return l;
  }
  // Connection
  if (name == "pairRespond") return one("respondPair", a);
  if (name == "pairWith") return one("mac:connect", a);
  if (name == "connectAddress") return one("mac:address", a);
  if (name == "confirmGuestCode") return one("confirmCode");
  if (name == "cancelGuestPair") return one("cancelPair");
  if (name == "forget") {
    for (const Json &h : s["guest"]["hosts"].list()) if (h["id"].text() == a.text()) return one("mac:forgetHost", a);
    return one("forgetGuest", a);
  }
  if (name == "forgetHost") return one("mac:forgetHost", a);
  // Several devices
  if (name == "selectPeer") return one("setActivePeer", a);
  if (name == "setStreamTarget") return a.kind() == Json::Object ? L{Call{"setPcScreenTarget", a["id"], a["choice"]}} : L{};
  if (name == "addVirtual" || name == "resizeVirtual") return L{Call{"mac:virtuals", name == "addVirtual" ? addVirtual(file["virtuals"], a) : resizeVirtual(file["virtuals"], a)}};
  if (name == "removeVirtual") {
    Json l = Json::List{};
    for (const Json &v : file["virtuals"].list()) if (v["slot"].text() != a.text()) l.push(v);
    return L{Call{"mac:virtuals", l, a}};
  }
  if (name == "phonePick") return a.kind() == Json::String ? one("mac:phone", a) : L{};
  if (name == "phoneAppMenu") return one("mac:phoneApp", a);
  // Network folders (smb.js)
  if (name == "setSmb") {
    Json p = object();
    for (const auto &[k, v] : a.map()) if ((k == "connectPc" && v.kind() == Json::Bool) || (k == "from" && (v.is("all") || v.kind() == Json::Array))) p.set(k, v);
    return L{Call{"mac:file", Json{{"part", "smb"}, {"values", p}}}, Call{"mac:smb"}};
  }
  if (name == "setShareMac") return one("setShareOn", a.yes());
  if (name == "stopSharingFolder") return one("removeShare");
  if (name == "openPcShare") return one("openMacDrive");
  if (name == "setWakeOnLan") return one("setWake", js::truthy(a));
  if (name == "setLayoutCell") return a.kind() == Json::Object ? L{Call{"setLayoutCell", a["id"], a["x"], a["y"]}} : L{};
  if (name == "moveOnMap" && a.kind() == Json::Object) return L{Call{"moveOnMap", a["id"], a["x"], a["y"], a["snap"]}};
  // More than one value, which its preload sends as one object.
  if (name == "setConsent") return a.kind() == Json::Object ? L{Call{"setConsent", a["id"], a["feature"], a["dir"], a["on"]}} : L{};
  if (name == "setCell") return a.kind() == Json::Object ? L{Call{"setCell", a["from"], a["to"], a["feature"], a["on"]}} : L{};
  if (name == "unlocker") return a.kind() == Json::Object ? L{Call{"unlocker", a["op"], a["arg"]}} : L{};
  if (name == "refreshDiscovery") return one("refreshFound");
  // The system
  if (name == "allowPermission") return paneOf(a.s()) ? one("mac:access", a) : L{};
  if (name == "bleFind" || name == "connectBle") return one(name.c_str(), a);
  if (name == "openSettings") return paneOf(a.s()) ? one("mac:url", paneOf(a.s())) : L{};
  if (name == "allowFullDisk") return L{Call{"mac:url", paneOf("fullDisk")}, Call{"mac:bundle"}}; // to drag in
  if (name == "openSharingSettings") return one("mac:url", "x-apple.systempreferences:com.apple.Sharing-Settings.extension");
  if (name == "skipSetup") return L{kept("ui", "setupSkipped", js::cut(js::truthy(a) ? js::str(a) : "", 200)), kept("ui", "setupDone", true), Call{"mac:setup"}};
  if (name == "setApp" && a["openAtLogin"].kind() == Json::Bool) {
    Json rest = a;
    rest.erase("openAtLogin");
    L l{kept("app", "openAtLogin", a["openAtLogin"]), Call{"setStartup", a["openAtLogin"]}};
    if (!rest.map().empty()) l.push_back(Call{"setApp", rest});
    return l;
  }
  // Files, apps
  if (name == "pickDropFolder") return one("chooseReceivedFolder");
  if (name == "resetDropFolder") return one("resetReceivedFolder");
  if (name == "cancelSend") return one("cancelDrop");
  if (name == "setFiles") {
    Json p = a;
    L l;
    for (const auto &[from, to] : {std::pair{"dragEdge", "edgeDrag"}, {"acceptDrops", "acceptFromMac"}}) if (p.has(from)) p.set(to, p[from]), p.erase(from);
    if (p["reveal"].kind() == Json::Bool) l.push_back(kept("files", "reveal", p["reveal"]));
    p.erase("reveal");
    if (!p.map().empty()) l.push_back(Call{"setFiles", p});
    return l;
  }
  if (name == "setApps") {
    L l;
    if (a["onVirtual"].kind() == Json::Bool) l.push_back(kept("apps", "onVirtual", a["onVirtual"]));
    if (const Json p = some({{"offer", "allow"}, {"moveWindows", "moveWindows"}, {"moveKey", "moveKey"}, {"hidden", "hidden"}}); !p.map().empty()) l.push_back(Call{"setPcApps", p});
    return l;
  }
  if (name == "setPcApps") return one("setMacApps", a); // the other one's, here
  if (name == "setRezume") return a.kind() == Json::Object ? one("setReZume", a) : L{};
  if (name == "notifReply" && a.kind() != Json::Object) return L{};
  if (name == "iosScreen" && a.kind() != Json::String) return L{};
  if (name == "listApps") return L{}; // as today's: nothing has it there
  if (name == "phoneCamera") return L{Call{"phoneCamera", a["open"], a["opts"]}};
  if (name == "phoneBtPick") return L{};
  return std::nullopt;
}

Json plan(const Json &dev, const std::string &address, const Json &paired, const Json &hosts) {
  const auto phone = [](const Json &d) { return d["os"].is("android") || d["os"].is("ios"); };
  const auto pending = [](const Json &id, const Json &name, const Json &at) { return js::truthy(id) ? Json{{"id", id}, {"name", js::truthy(name) ? name : Json("")}, {"address", js::truthy(at) ? at : Json("")}} : Json(); };
  Json host;
  for (const Json &h : hosts.list()) if (!host && (dev ? js::truthy(dev["id"]) && h["id"].text() == dev["id"].text() : !address.empty() && h["address"].is(address))) host = h;
  const auto invite = [&](bool expect, const char *words, const char *then) {
    const std::string name = dev["name"].s();
    std::string message = std::string(words) + name + then, key = std::string(words) + "{name}" + then;
    if (!expect) message += name + ".", key += "{name}.";
    return Json{{"action", "invite"}, {"expect", expect}, {"id", dev["id"]}, {"address", dev["address"]}, {"name", dev["name"]}, {"inviting", !expect && phone(dev)}, {"pending", pending(dev["id"], dev["name"], dev["address"])},
      {"message", message}, {"messageKey", key}, {"messageVars", Json{{"name", dev["name"]}}}};
  };
  bool known = false;
  if (dev) for (const Json &p : paired.list()) known |= p["id"].text() == dev["id"].text();
  if (known) return phone(dev) ? Json{{"action", "phone"}, {"id", dev["id"]}} : invite(true, "Connecting to ", "…");
  if (host && !(dev && phone(dev))) { // we're its guest
    const auto first = [](const Json &a, const Json &b) { return js::truthy(a) ? a : b; };
    const Json name = first(dev["name"], first(host["name"], address)), at = first(dev["address"], first(host["address"], address));
    return Json{{"action", "dial"}, {"id", host["id"]}, {"address", at}, {"port", first(dev["port"], host["port"])}, {"name", name}, {"pending", pending(host["id"], name, at)},
      {"message", "Connecting to " + name.s() + "…"}, {"messageKey", "Connecting to {name}…"}, {"messageVars", Json{{"name", name}}}};
  }
  if (dev && !dev["os"].is("mac")) return invite(false, "Asked ", " to connect. Confirm on ");
  return Json{{"action", "pair"}, {"address", dev ? dev["address"] : Json(address)}, {"port", dev["port"]}, {"name", dev ? dev["name"] : Json(address)}};
}
Json report(const std::string &message, bool error, const Json &plan) {
  return Json{{"busy", false}, {"message", message}, {"error", error}, {"pending", plan["pending"]}, {"messageKey", plan["messageKey"].s()}, {"messageVars", plan["messageVars"] ? plan["messageVars"] : object()}};
}
bool settles(const Json &connect, const std::string &id) { return !id.empty() && (connect["pending"]["id"].is(id) || connect["inviting"]["id"].is(id)); }

// ---- the virtual display ----

std::optional<PcScreen::Monitor> VirtualDisplay::here() const {
  if (!id_.empty()) for (const ScreenDisplay &d : on_.list()) if (d.id == id_) {
    const ScreenRect r = PcScreen::screenRect(d, false);
    return PcScreen::Monitor{id_, r.x, r.y, r.w, r.h};
  }
  return std::nullopt;
}
void VirtualDisplay::join(PcScreen::Hooks &h) {
  h.virtualState = [this] { return PcScreen::Virtual{true, true, "mac", !id_.empty(), here()}; };
  h.addMode = [](int, int) { return false; };
  h.virtualOn = [this](bool on, Found fn) { set(on, std::move(fn)); };
  // A phone's own size comes as half its pixels: HiDPI, as setOverride has it. Else it's the one in the settings.
  h.virtualSize = [this](const PcScreen::Monitor &, int w, int ht, std::function<void()> fn) {
    const Json v = asked();
    make(w, ht, v["width"].is(w) && v["height"].is(ht) ? v["hiDPI"].yes() : true, [fn = std::move(fn)](auto) { fn(); });
  };
  h.virtualFind = [this](Found fn) { fn(here()); };
}
std::string VirtualDisplay::size() const {
  const Json v = asked();
  return std::to_string(v["width"].i(1920)) + "x" + std::to_string(v["height"].i(1080));
}
Json VirtualDisplay::exactOf(const Json &f) {
  const double w = f["width"].num(), h = f["height"].num();
  if (f.kind() != Json::Object || f["width"].kind() != Json::Number || f["height"].kind() != Json::Number || !(w >= 480 && h >= 360 && w <= 7680 && h <= 4320)) return {};
  return Json{{"width", std::floor(w / 2) * 2}, {"height", std::floor(h / 2) * 2}, {"exact", !(f["scale"].num() >= 2)}};
}
bool VirtualDisplay::full(const Json &exact) {
  Json next; // Displays.setOverride: a pixel per point, or HiDPI
  if (exact) {
    const double k = exact["exact"].yes() ? 1 : 2;
    next = Json{{"width", std::max(480.0, std::floor(exact["width"].num() / k + 0.5))}, {"height", std::max(360.0, std::floor(exact["height"].num() / k + 0.5))}, {"hiDPI", k == 2}};
  }
  if (next.text() == full_.text()) return false;
  return full_ = next, true;
}
Json VirtualDisplay::asked() const { return full_ ? full_ : on_.wanted(); }
void VirtualDisplay::hold(const std::string &reason, bool on, std::function<void()> then) {
  on ? void(holds_.insert(reason)) : void(holds_.erase(reason));
  const auto done = [then = std::move(then)](auto) { then(); };
  if (on) return here() ? done(here()) : make(on_.wanted()["width"].i(1920), on_.wanted()["height"].i(1080), on_.wanted()["hiDPI"].yes(), done);
  holds_.empty() && !extend_ ? drop(done) : done(here());
}
void VirtualDisplay::web(double w, double h, Found fn) {
  holds_.insert("web");
  const Json v = on_.wanted();
  if (w > 0 && h > 0) return make(int(std::max(480.0, std::floor(w / 2 + 0.5))), int(std::max(360.0, std::floor(h / 2 + 0.5))), true, std::move(fn)); // HiDPI (setOverride)
  make(v["width"].i(1920), v["height"].i(1080), v["hiDPI"].yes(), std::move(fn));
}
void VirtualDisplay::set(bool on, Found fn) {
  extend_ = on;
  if (!on && !holds_.empty()) return fn(std::nullopt); // the windows there keep it
  if (on) {
    const Json v = asked();
    return make(v["width"].i(1920), v["height"].i(1080), v["hiDPI"].yes(), std::move(fn));
  }
  drop(std::move(fn));
}
void VirtualDisplay::drop(Found fn) {
  turn_++, error_.clear();
  const bool had = !id_.empty();
  id_.clear(), key_.clear();
  if (!had) return fn(std::nullopt);
  on_.request("destroyDisplay", object(), [this, alive = alive_, fn = std::move(fn)](const std::string &, const Json &) {
    if (!*alive) return;
    on_.look([alive, fn] { if (*alive) fn(std::nullopt); });
    on_.change();
  });
}
void VirtualDisplay::make(int w, int h, bool hiDPI, Found fn) {
  const int hz = on_.wanted()["hz"].i(60);
  const std::string key = Json(Json::List{w, h, hiDPI, hz}).text();
  if (key == key_ && here()) return fn(here());
  const int turn = ++turn_;
  error_.clear();
  on_.request("createDisplay", Json{{"width", w}, {"height", h}, {"hiDPI", hiDPI}, {"hz", hz}, {"name", "TwinDesk"}}, [this, alive = alive_, turn, key, fn = std::move(fn)](const std::string &e, const Json &r) {
    if (!*alive) return;
    if (turn != turn_) return fn(std::nullopt); // switched off, or made anew meanwhile
    if (!e.empty() || r["displayId"].num() <= 0) {
      id_.clear(), key_.clear(), error_ = e.empty() ? "no display" : e;
      on_.log("[displays] virtual display: " + error_);
      return on_.change(), fn(std::nullopt);
    }
    id_ = js::str(r["displayId"]), key_ = key;
    on_.log("[displays] virtual display " + id_ + ": " + js::str(r["pixelWidth"]) + "x" + js::str(r["pixelHeight"]) + " px");
    wait(20, turn, fn);
  });
}
void VirtualDisplay::wait(int left, int turn, Found fn) { // it's among the displays a moment later, 5 s at most
  on_.look([this, alive = alive_, left, turn, fn] {
    if (!*alive) return;
    if (turn != turn_) return fn(std::nullopt);
    if (const auto m = here(); m || !left) {
      if (!m) error_ = "The virtual display did not appear", on_.log("[displays] " + error_);
      return on_.change(), fn(m);
    }
    on_.later(250, [this, alive, left, turn, fn] { if (*alive) wait(left - 1, turn, fn); });
  });
}
void VirtualDisplay::gone() {
  if (id_.empty()) return;
  turn_++, id_.clear(), key_.clear();
  on_.change();
}

// ---- the added ones ----

namespace {
double within(const Json &v, double lo, double hi, double none) { return v.kind() == Json::Number && std::isfinite(v.num()) ? std::round(std::clamp(v.num(), lo, hi)) : none; }
std::string keyOf(const Json &v) { return Json(Json::List{v["width"], v["height"], js::truthy(v["hiDPI"]), v["name"].s()}).text(); }
bool isSlot(const Json &v) { return v.kind() == Json::Number && v.num() == std::floor(v.num()); }
} // namespace
Json addVirtual(const Json &list, const Json &size) {
  Json l = Json::List{};
  std::set<int> taken;
  for (const Json &v : list.list()) if (isSlot(v["slot"])) l.push(v), taken.insert(v["slot"].i());
  int slot = 1;
  while (taken.count(slot)) slot++;
  if (slot > kMaxExtra) return list;
  return l.push(Json{{"slot", slot}, {"name", "TwinDesk " + std::to_string(slot + 1)}, {"width", within(size["width"], 640, 3840, 1920)}, {"height", within(size["height"], 480, 2160, 1080)}, {"hiDPI", false}}), l;
}
Json resizeVirtual(const Json &list, const Json &size) {
  Json l = Json::List{};
  for (const Json &v : list.list()) {
    Json x = v;
    if (isSlot(size["slot"]) && v["slot"].text() == size["slot"].text())
      x.set("width", within(size["width"], 640, 3840, v["width"].num())), x.set("height", within(size["height"], 480, 2160, v["height"].num())), x.set("hiDPI", js::truthy(size["hiDPI"]));
    l.push(x);
  }
  return l;
}
Json wantedExtras(const Json &list) {
  Json l = Json::List{};
  for (const Json &v : list.list()) if (isSlot(v["slot"]) && v["slot"].num() > 0 && v["slot"].num() <= kMaxExtra && v["width"].num() > 0 && v["height"].num() > 0) l.push(v);
  return l;
}
void ExtraDisplays::apply() { // one at a time, as displays.js' queue
  if (busy_) return;
  const auto [on, all] = on_.wanted();
  const Json want = on ? wantedExtras(all) : Json(Json::List{});
  const auto next = [this, alive = alive_](auto then) { return [this, alive, then](const std::string &e, const Json &r) { if (*alive) busy_ = false, then(e, r), on_.change(), apply(); }; };
  for (const auto &[slot, x] : here_) {
    bool keep = false;
    for (const Json &v : want.list()) keep |= v["slot"].i() == slot && keyOf(v) == x.key;
    if (keep) continue;
    const int s = slot;
    here_.erase(s), busy_ = true;
    return on_.request("destroyDisplay", Json{{"slot", s}}, next([](const std::string &, const Json &) {}));
  }
  if (!on) failed_.clear();
  for (const Json &v : want.list()) {
    const int slot = v["slot"].i();
    const std::string key = keyOf(v), name = v["name"].s().empty() ? "TwinDesk " + std::to_string(slot + 1) : v["name"].s();
    if (here_.count(slot) || (failed_.count(slot) && failed_[slot] == key)) continue;
    busy_ = true;
    return on_.request("createDisplay", Json{{"slot", slot}, {"width", v["width"]}, {"height", v["height"]}, {"hiDPI", js::truthy(v["hiDPI"])}, {"hz", on_.hz()}, {"name", name}}, next([this, slot, key](const std::string &e, const Json &r) {
      if (!e.empty() || r["displayId"].num() <= 0) return failed_[slot] = key, on_.log("[displays] added virtual display " + std::to_string(slot) + ": " + (e.empty() ? "no display" : e));
      const std::string id = js::str(r["displayId"]), was = std::exchange(last_[slot], id);
      here_[slot] = {id, key}, failed_.erase(slot);
      on_.log("[displays] added virtual display " + std::to_string(slot) + " (" + id + ")");
      if (!was.empty() && was != id) on_.moved(was, id);
    }));
  }
}
void ExtraDisplays::gone(int slot) {
  slot ? void(here_.erase(slot)) : here_.clear();
  on_.change();
}
std::string ExtraDisplays::id(int slot) const {
  const auto x = here_.find(slot);
  return x == here_.end() ? "" : x->second.id;
}
int ExtraDisplays::slot(const std::string &id) const {
  for (const auto &[n, x] : here_) if (x.id == id) return n;
  return 0;
}
Json ExtraDisplays::view() const {
  Json l = Json::List{};
  const Json all = wantedExtras(on_.wanted().second);
  for (const Json &v : all.list()) {
    const std::string d = id(v["slot"].i());
    l.push(Json{{"slot", v["slot"]}, {"name", v["name"].s()}, {"width", v["width"]}, {"height", v["height"]}, {"hiDPI", js::truthy(v["hiDPI"])}, {"displayId", d.empty() ? Json() : number(d)}});
  }
  return l;
}

// ---- a viewer's input ----

namespace {
double finite(const Json &v) { return v.kind() == Json::Number && std::isfinite(v.num()) ? v.num() : 0; }
std::string other(const std::string &c) { // P.mapKeyFromOtherPlatform
  return c == "ControlLeft" ? "MetaLeft" : c == "ControlRight" ? "MetaRight" : c == "MetaLeft" ? "ControlLeft" : c == "MetaRight" ? "ControlRight" : c;
}
} // namespace

void ViewerInput::handle(const Json &m, const ScreenRect &r, const std::string &from, bool swap) {
  if (m["wid"]) return; // for one app's window
  const std::string &t = m["t"].s();
  const bool move = t == "in.mm", button = t == "in.md" || t == "in.mu", wheel = t == "in.wh";
  if (!move && !button && !wheel && t != "in.kd" && t != "in.ku") return;
  if (from != from_) release(), from_ = from;
  const Json bounds{{"x", r.x}, {"y", r.y}, {"width", r.w}, {"height", r.h}};
  Json ev{{"t", t}};
  if (move || button) ev.set("x", finite(m["x"])), ev.set("y", finite(m["y"]));
  if (button) ev.set("b", std::max(0, std::min(4, int(std::max(-1e6, std::min(1e6, finite(m["b"])))))));
  if (wheel) ev.set("dx", finite(m["dx"])), ev.set("dy", finite(m["dy"]));
  if (!move && !button && !wheel) {
    if (m["code"].kind() != Json::String || js::length(m["code"].s()) > 32) return;
    ev.set("code", swap ? other(m["code"].s()) : m["code"].s());
  }
  if (const Json pen = move || button ? penOf(m["pen"]) : Json(); pen) {
    ev.set("pen", pen);
    if (move) for (const PenPoint &q : penPoints(m["pts"], pen)) helper_("input", Json{{"ev", Json{{"t", t}, {"x", q.x}, {"y", q.y}, {"pen", q.pen}}}, {"bounds", bounds}});
  }
  if (!move && !wheel) dirty_ = true;
  helper_("input", Json{{"ev", ev}, {"bounds", bounds}});
}
void ViewerInput::release() {
  if (std::exchange(dirty_, false)) helper_("releaseAll", object());
}

Json engines(const Session &s, const Json &net, const std::string &lan, const Json &files, const std::string &engine, const Json &screen) {
  const bool ble = s.ble || s.address.rfind("ble:", 0) == 0;
  const Json input = s.lane
    ? Json{{"proto", "tdv2"}, {"native", true}, {"up", *s.lane != Lane::kDown}, {"rttMs", *s.lane >= 0 ? Json(*s.lane) : Json()}, {"why", ""}}
    : Json{{"proto", "tdv1"}, {"native", false}, {"up", false}, {"rttMs", Json()}, {"why", s.tcp ? "setting" : ble ? "bluetooth" : "peer"}};
  const std::string &codec = screen["codec"].s(), &encoder = screen["encoder"].s();
  return Json{{"link", Json{{"kind", ble ? "ble" : net["onGroup"].yes() ? net["kind"].is("hotspot") ? "hotspot" : "direct" : "ip"},
      {"address", ble ? "" : s.address.rfind("::ffff:", 0) == 0 ? s.address.substr(7) : s.address}, {"lan", lan}}},
    {"input", input}, {"files", files}, {"engine", engine}, {"engineWhy", ""}, {"screen", codec.empty() && encoder.empty() ? Json() : Json{{"codec", codec}, {"encoder", encoder}}}};
}

} // namespace td::mac
