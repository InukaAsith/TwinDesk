// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacpage.h"
#include "js.h"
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
const char *modeOf(const Json &file) { return file["virtual"]["enabled"].yes() ? "extend" : "mirror"; }

} // namespace

Json pageState(const Json &s, const Json &file, const Json &permissions, const Json &displays, const std::string &virtualId, const std::string &virtualError) {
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
  Json hosts = Json::List{}, out;
  const Json &to = s["paired"];
  if (to["macId"]) hosts.push(Json{{"id", to["macId"]}, {"name", to["macName"]}, {"os", to["os"]}, {"address", to["address"]}});
  if (pair && !asks) out = Json{{"phase", pair["phase"]}, {"address", pair["address"]}, {"port", pair["port"]}, {"name", pair["macName"]}, {"code", pair["code"]}, {"error", pair["error"]}};
  o.set("guest", Json{{"status", Json{{"state", link["state"]}, {"message", link["message"]}, {"busy", link["busy"]}}}, {"pairing", out}, {"hosts", hosts}});
  const Json &inv = s["inviting"];
  Json connect{{"busy", false}, {"message", ""}, {"error", false}};
  if (inv) connect.set("inviting", inv);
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
  if (mode == "extend" && !virtualId.empty()) target = virtualId;
  if (target.empty()) target = first;
  const Json &sh = file["sharing"];
  const bool on = pc["mode"].is("extend") || pc["mode"].is("mirror");
  o.set("sharing", Json{{"on", on}, {"audio", sh["audio"].yes()}, {"remote", !sh["remote"].is(false)}, {"pace", sh["pace"]}, {"codec", sh["codec"]}, {"fps", sh["fps"]}, {"displayId", sh["displayId"]},
    {"bitrateMbps", file["bitrateMbps"]}, {"streamMaxHeight", file["streamMaxHeight"]}, {"displays", list}, {"targetId", number(target)},
    {"virtual", over(file["virtual"], Json{{"active", !virtualId.empty()}, {"error", virtualError.empty() ? Json() : Json(virtualError)}})}});
  const Json &st = pc["stats"];
  const std::string &status = pc["status"].s();
  o.set("stream", Json{{"status", !on ? std::string("off") : status.empty() ? std::string("waiting") : status}, {"display", pc["name"]}, {"width", pc["width"]}, {"height", pc["height"]}, {"fps", st["fps"].num()}, {"mbps", st["mbps"].num()},
    {"encoder", st["encoder"].s()}, {"codec", st["codec"].s()}, {"error", pc["error"]}});
  o.set("streamInput", !file["streamInput"].is(false)), o.set("displayMode", mode);

  const auto part = [&](const char *k, const Json &live) { o.set(k, over(file[k], live)); };
  part("ui", s["ui"]), part("app", Json()), part("kvm", Json()), part("keys", Json());
  part("files", s["files"]);
  part("receive", s["screen"]), part("apps", s["pcApps"]), part("papps", s["apps"]);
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
    return L{kept("sharing", "displayId", id), Call{"setPcScreen", Json{{"monitor", id ? js::str(id) : std::string()}}, Json()}};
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
    if (const Json p = some({{"remote", "remote"}, {"codec", "codec"}, {"fps", "fps"}}); !p.map().empty()) l.push_back(Call{"setPcScreen", p});
    if (a.has("pace")) l.push_back(Call{"setMonitor", Json{{"pacing", a["pace"]}}});
    return l;
  }
  // The other one's screen here
  if (name == "showPcView") return one("openMonitor");
  if (name == "closePcView") return one("mac:closeView");
  if (name == "setReceive") {
    L l;
    for (const char *k : {"on", "fullScreen", "input"}) if (a[k].kind() == Json::Bool) l.push_back(kept("receive", k, a[k]));
    if (const Json p = some({{"framegen", "framegen"}, {"bar", "bar"}}); !p.map().empty()) l.push_back(Call{"setMonitor", p});
    return l;
  }
  // Connection
  if (name == "pairRespond") return one("respondPair", a);
  if (name == "pairWith") {
    for (const Json &d : s["guests"].list()) if (d["id"].text() == a.text()) return one("connectGuest", a);
    return one(s["paired"]["macId"].text() == a.text() ? "connectAgain" : "pair", a);
  }
  if (name == "confirmGuestCode") return one("confirmCode");
  if (name == "cancelGuestPair") return one("cancelPair");
  if (name == "forget") return s["paired"]["macId"] && s["paired"]["macId"].text() == a.text() ? one("forget") : one("forgetGuest", a);
  if (name == "forgetHost") return one("forget");
  if (name == "refreshDiscovery") return one("refreshFound");
  // The system
  if (name == "allowPermission") return paneOf(a.s()) ? one("mac:access", a) : L{};
  if (name == "openSettings") return paneOf(a.s()) ? one("mac:url", paneOf(a.s())) : L{};
  if (name == "allowFullDisk") return one("mac:url", paneOf("fullDisk"));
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
  if (name == "listPcApps") return one("listApps");
  if (name == "openPcApp") return one("launchApp", a);
  if (name == "phoneCamera") return L{Call{"phoneCamera", a["open"], a["opts"]}};
  if (name == "phoneBtPick") return L{};
  return std::nullopt;
}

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
    const Json v = on_.wanted();
    make(w, ht, v["width"].is(w) && v["height"].is(ht) ? v["hiDPI"].yes() : true, [fn = std::move(fn)](auto) { fn(); });
  };
  h.virtualFind = [this](Found fn) { fn(here()); };
}
std::string VirtualDisplay::size() const {
  const Json v = on_.wanted();
  return std::to_string(v["width"].i(1920)) + "x" + std::to_string(v["height"].i(1080));
}
void VirtualDisplay::set(bool on, Found fn) {
  if (on) {
    const Json v = on_.wanted();
    return make(v["width"].i(1920), v["height"].i(1080), v["hiDPI"].yes(), std::move(fn));
  }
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

} // namespace td::mac
