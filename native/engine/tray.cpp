// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "tray.h"
#include "js.h"
#include "keys.h"
#include <algorithm>
#include <cmath>

namespace td::tray {
namespace {

using js::truthy;
using Do = Json::List;

Json sep() { return Json{{"type", "separator"}}; }
Json item(const std::string &label, Do what) { return Json{{"label", label}, {"do", std::move(what)}}; }
Json title(const std::string &label) { return Json{{"label", label}, {"enabled", false}}; }
Json check(const std::string &label, const Json &o) { return Json{{"label", label}, {"type", "checkbox"}, {"checked", truthy(o["checked"])}, {"do", o["do"]}}; }
Json check(const Json &o) { return check(o["label"].s(), o); }
Json toggle(bool checked, Do what) { return Json{{"checked", checked}, {"do", std::move(what)}}; }
Json toggle(const std::string &label, bool checked, Do what) { return Json{{"label", label}, {"checked", checked}, {"do", std::move(what)}}; }
Json radio(const std::string &label, bool checked, Do what) { return Json{{"label", label}, {"type", "radio"}, {"checked", checked}, {"do", std::move(what)}}; }
Json sub(const std::string &label, Json items) { return Json{{"label", label}, {"submenu", std::move(items)}}; }
void all(Json &to, const Json &list) { for (const Json &x : list.list()) to.push(x); }

bool on(const Json &m, const char *id) { return std::none_of(m["off"].list().begin(), m["off"].list().end(), [&](const Json &x) { return x.is(id); }); } // General › Modules
std::string kindOf(const Json &m) { return m["device"]["kind"].s().empty() ? "computer" : m["device"]["kind"].s(); }

Json connectTo(const Json &m, const Words &t) {
  Json l = Json::List{};
  if (m["found"].list().empty()) l.push(title(t("Nobody nearby")));
  all(l, m["found"]);
  l.push(sep()), l.push(item(t("Connect by Address…"), {"go", m["byAddress"]})), l.push(item(t("Look Again"), {"look"}));
  return sub(t("Connect To"), l);
}

// The menus by kind, the same in the tray and the Mac's menu bar. brief: the Mac's, where the names sit side by side.
void kinds(Json &to, const Json &m, const Words &t, bool brief = false) {
  const std::string kind = kindOf(m);
  const bool pc = kind == "computer", cursor = on(m, "cursor") && kind != "ios", keyboard = on(m, "keyboard") && kind != "ios"; // iOS takes no mouse or keyboard from an app
  if (cursor || keyboard) {
    Json l = Json::List{};
    if (keyboard) l.push(check(t("Share Keyboard"), m["keyboard"]));
    if (cursor) {
      if (truthy(m["lock"])) l.push(check(m["lock"]));
      if (keyboard) l.push(sep());
      l.push(check(m["drive"]));
      if (truthy(m["driven"]) && (pc || !truthy(m["device"]))) l.push(check(m["driven"]));
      l.push(sep()), l.push(check(t("Show a Popup When Switching"), m["popup"]));
    }
    to.push(sub(t(brief ? "Mouse & Keyboard" : "Mouse and Keyboard"), l));
  }
  if (on(m, "share") || on(m, "receive")) {
    Json l = Json::List{};
    for (const Json &x : m["screen"].list()) {
      if (truthy(x["sep"]) && truthy(m["device"]) && !pc) break; // only a computer shows its screen by Receive Screen
      l.push(truthy(x["sep"]) ? sep() : check(x));
    }
    to.push(sub(t("Screen"), l));
  }
  Json l = Json::List{};
  if (on(m, "clipboard") && kind != "tv") l.push(check(t("Share Clipboard"), m["clipboard"]));
  if (on(m, "audio")) l.push(check(t("Send Sound"), m["sound"]));
  if (!l.list().empty()) to.push(sub(t(brief ? "Clipboard & Sound" : "Clipboard and Sound"), l));
  if (on(m, "files") && (pc || kind == "android")) to.push(sub(t("Files"), Json::List{check(t("Drag Files Across the Screen Edge"), m["drag"]), check(m["shortcuts"])}));
  l = Json::List{};
  if (truthy(m["disconnect"])) l.push(m["disconnect"]), l.push(sep());
  l.push(connectTo(m, t));
  to.push(sub(t("Connection"), l));
}

// A device's own pages and actions, without those of modules that are off.
Json items(const Json &m, const Json &list) {
  Json o = Json::List{};
  for (Json x : list.list()) {
    if (x["module"] && !on(m, x["module"].c())) continue;
    x.erase("module");
    o.push(x);
  }
  return o;
}

std::string kindName(const Json &os, const Words &t) { return os.is("mac") ? "Mac" : os.is("linux") ? "Linux" : os.is("ios") ? "iPhone" : os.is("android") ? t("Phone") : "PC"; }

std::string joined(const Json &a, const Json &b) { // [a, b].filter(Boolean).join(', ')
  const std::string x = truthy(a) ? js::str(a) : "", y = truthy(b) ? js::str(b) : "";
  return x.empty() || y.empty() ? x + y : x + ", " + y;
}

Json rezume(const Json &facts, const Words &t, const std::string &name) { // Continue the other side's, Send ours there
  Json l = Json::List{};
  const Json &h = facts["rezume"];
  if (!truthy(h) || !truthy(h["connected"])) return l;
  const auto cut = [](const Json &s) { return js::length(s.s()) > 48 ? js::cut(s.s(), 47) + "…" : s.s(); };
  const Json &in = h["incoming"];
  if (truthy(in)) l.push(item(t("Continue {title} from {name}", {{"title", cut(truthy(in["title"]) ? in["title"] : truthy(in["name"]) ? in["name"] : in["appName"])}, {"name", name}}), {"rezume.take"}));
  if (truthy(h["last"]) && truthy(h["send"])) l.push(item(t("Send {title} to {name}", {{"title", cut(h["last"]["title"])}, {"name", name}}), {"rezume.push"}));
  return l;
}

} // namespace

Json menu(const Json &m, const Words &t) {
  Json o = Json::List{};
  const auto open = [&] {
    if (truthy(m["fileShelf"]) && on(m, "files") && on(m, "fileshelf")) o.push(item(t("File Shelf"), {"shelf"}));
    o.push(item(t("Open TwinDesk…"), {"open"})), o.push(item(t("Quit TwinDesk"), {"quit"}));
  };
  const Json &a = m["ancs"];
  if (!truthy(m["connected"]) && truthy(a)) { // only an iPhone's Bluetooth
    o.push(title(a["status"].s())), all(o, items(m, a["items"])), o.push(sep());
    Json l = a["connection"];
    l.push(sep());
    if (truthy(m["again"])) l.push(m["again"]);
    l.push(connectTo(m, t));
    o.push(sub(t("Connection"), l)), all(o, m["extra"]), o.push(sep());
    if (truthy(m["update"])) o.push(m["update"]);
    return open(), o;
  }
  o.push(title(m["status"].s()));
  if (!truthy(m["connected"])) {
    if (truthy(m["again"])) o.push(m["again"]);
    all(o, m["extra"]), o.push(connectTo(m, t)), o.push(sep());
    return open(), o;
  }
  if (truthy(m["home"])) o.push(item(t("Bring Mouse and Keyboard Back"), {"home"}));
  if (truthy(m["windowsBack"])) o.push(m["windowsBack"]);
  if (!m["rezume"].list().empty() && on(m, "rezume")) all(o, m["rezume"]), o.push(sep());
  if (on(m, "cursor") && kindOf(m) != "ios") o.push(check(t("Cursor Sharing"), m["shared"]));
  const Json own = items(m, m["device"]["items"]);
  if (!own.list().empty()) o.push(sep()), all(o, own);
  o.push(sep());
  kinds(o, m, t);
  if (truthy(a)) { // beside another device
    Json l = items(m, a["items"]);
    l.push(sep()), all(l, a["connection"]);
    o.push(sub(a["status"].s(), l));
  }
  all(o, m["extra"]), o.push(sep());
  if (truthy(m["update"])) o.push(m["update"]);
  return open(), o;
}

// While TwinDesk's window is in front. No Edit menu: its shortcuts are hidden items of the app's menu, which still work.
Json menuBar(const Json &m, const Words &t) {
  Json app = Json::List{title(m["status"].s())};
  if (truthy(m["again"])) app.push(m["again"]);
  if (truthy(m["home"])) app.push(item(t("Bring Mouse and Keyboard Back"), {"home"}));
  if (truthy(m["connected"]) && on(m, "cursor")) app.push(check(t("Cursor Sharing"), m["shared"]));
  app.push(sep());
  if (truthy(m["update"])) app.push(m["update"]);
  const auto keyed = [&](const char *label, const char *key, const char *what) {
    Json i = item(t(label), {what});
    i.set("accelerator", key), app.push(i);
  };
  keyed("Settings…", "CmdOrCtrl+,", "open"), app.push(sep());
  for (const char *r : {"hide", "hideOthers", "unhide"}) app.push(Json{{"role", r}});
  app.push(sep()), keyed("Quit TwinDesk", "CmdOrCtrl+Q", "quit");
  for (const char *r : {"undo", "redo", "cut", "copy", "paste", "pasteAndMatchStyle", "delete", "selectAll"}) app.push(Json{{"role", r}, {"visible", false}, {"acceleratorWorksWhenHidden", true}});
  Json o = Json::List{sub("TwinDesk", app)};
  if (truthy(m["connected"])) kinds(o, m, t, true);
  else o.push(sub(t("Connection"), Json::List{connectTo(m, t)}));
  if (truthy(m["connected"]) && !m["rezume"].list().empty() && on(m, "rezume")) o.push(sub("ReZume", m["rezume"]));
  o.push(Json{{"role", "windowMenu"}});
  return o;
}

Json device(const Json &s, const Words &t, bool several) {
  const Json &c = s["phone"]["connected"], &a = s["ancs"];
  std::string kind;
  if (s["link"]["state"].is("connected")) {
    const Json &os = truthy(s["peer"]["os"]) ? s["peer"]["os"] : c["os"];
    const auto &caps = s["phone"]["info"]["caps"].list();
    kind = os.is("ios") ? "ios" : !os.is("android") ? "computer" : truthy(c["tv"]) || std::any_of(caps.begin(), caps.end(), [](const Json &x) { return x.is("tv"); }) ? "tv" : "android";
  }
  const auto page = [&](const char *label, const char *tab, const char *module) {
    Json i = item(t(label), {"go", tab});
    i.set("module", module);
    return i;
  };
  const bool linked = truthy(a["running"]);
  Json modes = Json::List{};
  for (const auto &[id, name] : {std::pair{"hybrid", "Hybrid"}, {"app", "TwinDesk"}, {"ancs", "ANCS"}}) modes.push(radio(t(name), truthy(a["mode"]) ? a["mode"].is(id) : std::string(id) == "app", {"ancs", Json{{"mode", id}}}));
  const Json mode = sub(t("Connection mode"), modes), ring = item(t("Ring"), {"ring"});

  Json own = Json::List{};
  if (kind == "android") own = Json::List{page("Show Phone Screen", "mirror", "mirror"), page("Calls", "calls", "calls"), page("Messages", "messages", "messages"), page("Notifications", "notifications", "notifications"),
    page("Photos", "media", "media"), page("Phone Files", "pfiles", "pfiles"), page("Send files", "files", "files"), ring};
  else if (kind == "tv") own = Json::List{page("Send files", "files", "files")};
  else if (kind == "ios") own = Json::List{page("Show screen", "ios-mirror", "mirror"), page("Calls", "ios-calls", "calls"), page("Messages", "ios-messages", "messages"), page("Notifications", "notifications", "notifications"),
    page("Photos", "media", "media"), page("Send files", "files", "files"), ring, mode};

  // The iPhone's Bluetooth, when its app isn't what's connected.
  Json ancs;
  if (linked && kind != "ios") {
    const std::string name = truthy(a["name"]) ? js::str(a["name"]) : "iPhone";
    const Json &n = a["nowPlaying"];
    std::vector<const Json *> near;
    for (const Json &d : s["phone"]["nearby"].list()) if (truthy(d) && d["os"].is("ios") && !truthy(d["connected"])) near.push_back(&d);
    const Json *app = near.size() == 1 ? near[0] : nullptr;
    if (!app) for (const Json *d : near) if (!app && a["name"].kind() == Json::String && (*d)["name"].is(a["name"].s())) app = d;
    Json l = Json::List{page("Calls", "ancs:ios-calls", "calls"), page("Messages", "ancs:ios-messages", "messages"), page("Notifications", "ancs:notifications", "notifications")};
    if (truthy(n)) {
      const std::string what = js::cut(joined(n["title"], n["artist"]), 60);
      l.push(sep()), l.push(title(what.empty() ? t("Now playing") : what));
      l.push(item(t(truthy(n["playing"]) ? "Pause" : "Play"), {"ancs.media", "toggle"})), l.push(item(t("Next"), {"ancs.media", "next"})), l.push(item(t("Previous"), {"ancs.media", "prev"}));
    }
    Json by = Json::List{};
    if (app) by.push(item(t("Connect full"), {"phone.id", (*app)["id"]}));
    by.push(mode), by.push(item(t("Disconnect {name}", {{"name", name}}), {"ancs", Json{{"off", true}}}));
    ancs = Json{{"name", name}, {"status", name + ", " + t("ANCS mode") + (a["level"].kind() != Json::Null ? " · " + js::str(a["level"]) + "%" : "")}, {"items", l}, {"connection", by}};
  }

  Json extra = Json::List{};
  if (!linked && a["off"].yes() && !a["mode"].is("app") && truthy(a["dev"]) && kind != "ios") extra.push(item(t("Connect to {name}", {{"name", truthy(a["dev"]["name"]) ? a["dev"]["name"] : Json("iPhone")}}), {"ancs", Json{{"off", false}}}));
  Json peers = Json::List{};
  for (const Json &p : s["peers"].list()) if (truthy(p) && truthy(p["connected"]) && !p["state"].is("via")) peers.push(radio(p["name"].s(), truthy(p["selected"]), {"select", p["id"]}));
  if (peers.list().size() > 1 && several) extra.push(sub(t("Devices"), peers));
  std::string web;
  bool any = false;
  for (const Json &d : s["web"]["devices"].list()) if (truthy(d) && truthy(d["online"])) web += (any ? ", " : "") + (d["name"].kind() == Json::Null ? "" : js::str(d["name"])), any = true;
  if (any) extra.push(item(t("TwinDesk Web: {names}", {{"names", js::cut(web, 60)}}), {"go", "web"}));
  return Json{{"device", Json{{"kind", kind}, {"items", own}}}, {"ancs", ancs}, {"extra", extra}};
}

Json model(const Json &f, const Words &t, const std::string &os, bool several) {
  const Json &s = f["s"], &set = f["settings"], &k = set["kvm"], &link = s["link"], &shares = s["pcScreen"]["mode"];
  const bool connected = link["state"].is("connected"), driving = f["mode"].is("driving"), sharing = !shares.is("off");
  const std::string name = connected && truthy(s["peer"]) ? s["peer"]["name"].s() : "", other = name.empty() ? t("Other Computer") : name;
  const Json me = f["me"];
  Json m = device(s, t, several);
  m.set("off", f["off"]), m.set("connected", connected);
  const std::string rtt = os == "win" && connected && link["rtt"].kind() != Json::Null ? " · " + js::str(link["rtt"]) + " ms" : ""; // not where a new menu closes an open one
  m.set("status", connected ? t("Connected to {name}", {{"name", name}}) + rtt : t("Not connected"));
  m.set("home", driving || f["mode"].is("driven"));
  const int moved = f["moved"].i();
  if (moved) m.set("windowsBack", item(t(moved == 1 ? "Bring the Window Back from {name}" : "Bring {count} Windows Back from {name}", {{"count", moved}, {"name", other}}), {"windows.back"}));
  m.set("shared", toggle(truthy(f["linked"]) && !truthy(f["paused"]), {"shared"}));
  if (connected) m.set("lock", toggle(t("Lock Cursor on {name} ({keys})", {{"name", driving ? Json(other) : me}, {"keys", lockkey::label(set["keys"]["lockKeys"].s(), os)}}), truthy(f["locked"]), {"lock"}));
  m.set("keyboard", toggle(truthy(k["keyboard"]), {"set", "kvm", "keyboard"}));
  m.set("drive", toggle(t("Use Mouse and Keyboard on {name}", {{"name", other}}), truthy(k["driveOther"]), {"set", "kvm", "driveOther"}));
  m.set("driven", toggle(t("Let {name} Control {me}", {{"name", other}, {"me", me}}), truthy(k["beDriven"]), {"set", "kvm", "beDriven"}));
  m.set("popup", toggle(truthy(set["app"]["hud"]), {"set", "app", "hud"}));
  m.set("screen", Json::List{toggle(t("Share Screen"), sharing, {"share"}), toggle(t("Extend"), shares.is("extend"), {"extend"}), toggle(t("Mirror"), shares.is("mirror"), {"mirror"}),
    Json{{"sep", true}}, toggle(t("Receive Screen"), truthy(f["watching"]), {"receive"})});
  m.set("clipboard", toggle(truthy(set["clipboard"]["enabled"]), {"set", "clipboard", "enabled"}));
  m.set("sound", toggle(truthy(set["audio"]["send"]), {"set", "audio", "send"}));
  m.set("drag", toggle(truthy(set["files"]["edgeDrag"]), {"set", "files", "edgeDrag"}));
  m.set("shortcuts", toggle(t("Copy and Paste Files ({copy}, {paste})", {{"copy", lockkey::label(set["files"]["copyKeys"].s(), os)}, {"paste", lockkey::label(set["files"]["pasteKeys"].s(), os)}}), truthy(set["files"]["shortcuts"]), {"set", "files", "shortcuts"}));
  Json found = Json::List{};
  for (const Json &d : s["found"].list()) {
    if (truthy(s["peer"]) && d["id"].s() == s["peer"]["id"].s()) continue;
    found.push(item(d["name"].s() + " (" + kindName(d["os"], t) + ")", {d["os"].is("android") || d["os"].is("ios") ? "phone" : "pair", d}));
  }
  m.set("found", found), m.set("byAddress", several ? "connection" : "overview");
  const Json &host = s["paired"]["macName"];
  if (!several) {
    if (!connected && truthy(host) && (link["state"].is("stopped") || truthy(link["busy"]))) m.set("again", item(t(truthy(link["busy"]) ? "Take Over {name}" : "Connect to {name}", {{"name", host}}), {"connect"}));
    if (connected) m.set("disconnect", item(t("Disconnect {name}", {{"name", name}}), {"disconnect"}));
    m.set("rezume", rezume(f, t, s["peer"]["name"].s().empty() ? "the other computer" : s["peer"]["name"].s()));
  }
  if (truthy(s["updates"]) && truthy(s["updates"]["available"])) m.set("update", item(t("Download TwinDesk {version}…", {{"version", s["updates"]["latest"]}}), {"update"}));
  m.set("fileShelf", true);
  return m;
}

Json macModel(const Json &f, const Words &t) {
  const Json &c = f["client"], &set = f["settings"], &k = set["kvm"], &files = set["files"], &where = f["where"];
  const bool here = truthy(c), phone = here && (c["os"].is("android") || c["os"].is("ios")), shares = truthy(set["sharing"]["on"]);
  const std::string name = here ? c["name"].s() : t("Other Computer");
  Json m;
  m.set("off", f["off"]), m.set("connected", here);
  m.set("status", here ? t("Connected to {name}", {{"name", name}}) + (c["transport"].is("ble") ? " · " + t("Bluetooth") : "") : t("Not connected"));
  m.set("home", where.is("driving") || where.is("driven"));
  m.set("shared", toggle(!k["linked"].is(false) && !truthy(f["paused"]), {"set", "kvm", "shared"}));
  if (here) m.set("lock", toggle(t("Lock Cursor on {name} ({key})", {{"name", where.is("driving") ? Json(name) : f["me"]}, {"key", lockkey::label(set["keys"]["lockKeys"].s(), "mac")}}), truthy(f["locked"]), {"lock"}));
  m.set("keyboard", toggle(truthy(k["keyboard"]), {"set", "kvm", "keyboard"}));
  m.set("drive", toggle(t("Use Mouse and Keyboard on {name}", {{"name", name}}), truthy(k["driveOther"]), {"set", "kvm", "driveOther"}));
  if (!phone) m.set("driven", toggle(t("Let {name} Control {me}", {{"name", name}, {"me", f["me"]}}), truthy(k["beDriven"]), {"set", "kvm", "beDriven"}));
  m.set("popup", toggle(!set["app"]["hud"].is(false), {"set", "app", "hud"}));
  m.set("screen", Json::List{toggle(t("Share Screen"), shares, {"share"}), toggle(t("Extend"), shares && f["display"].is("extend"), {"extend"}), toggle(t("Mirror"), shares && f["display"].is("mirror"), {"mirror"}),
    Json{{"sep", true}}, phone ? toggle(t("Show Phone Screen"), truthy(f["phoneView"]), {"phone.screen"}) : toggle(t("Receive Screen"), truthy(f["pcView"]), {"receive"})});
  m.set("clipboard", toggle(truthy(set["clipboard"]["enabled"]), {"set", "clipboard", "enabled"}));
  m.set("sound", toggle(truthy(set["audio"]["send"]), {"set", "audio", "send"}));
  m.set("drag", toggle(!files["dragEdge"].is(false), {"set", "files", "dragEdge"}));
  m.set("shortcuts", toggle(t("Copy and Paste Files ({copy}, {paste})", {{"copy", lockkey::label(files["copyKeys"].s(), "mac")}, {"paste", lockkey::label(files["pasteKeys"].s(), "mac")}}), !files["shortcuts"].is(false), {"set", "files", "shortcuts"}));
  Json found = Json::List{};
  for (const Json &d : f["found"].list()) if (!here || d["id"].s() != c["id"].s()) found.push(item(d["name"].s() + " (" + kindName(d["os"], t) + ")", {"pair", d["id"]}));
  m.set("found", found), m.set("byAddress", "overview");
  const Json &st = f["status"], &hosts = f["hosts"];
  if (!here && !hosts.list().empty() && (st["state"].is("stopped") || truthy(st["busy"]))) m.set("again", item(t(truthy(st["busy"]) ? "Take Over {name}" : "Connect to {name}", {{"name", hosts.at(0)["name"]}}), {"connect"}));
  if (here) m.set("disconnect", item(phone ? t("Disconnect Phone") : t("Disconnect {name}", {{"name", name}}), {"disconnect"}));
  if (truthy(f["updates"]["available"])) m.set("update", item(t("TwinDesk {version} available…", {{"version", f["updates"]["latest"]}}), {"update"}));
  m.set("rezume", rezume(f, t, c["name"].s().empty() ? t("the other device") : name)), m.set("fileShelf", true);
  return m;
}

std::string status(const Json &s, const Words &t) {
  const Json &l = s["link"], &x = l["state"];
  if (x.is("connected")) return t("Connected to {name}", {{"name", l["macName"]}});
  if (x.is("connecting")) return t("Connecting…");
  if (x.is("reconnecting")) return truthy(l["busy"]) ? js::str(l["busy"]) : t("Reconnecting…");
  return t(x.is("stopped") ? "Disconnected" : x.is("identity_changed") ? "Pair again" : "Not paired");
}

bool connected(const Json &s) {
  const auto &web = s["web"]["devices"].list();
  return s["link"]["state"].is("connected") || truthy(s["phone"]["connected"]) || !s["mesh"]["connectedIds"].list().empty() || std::any_of(web.begin(), web.end(), [](const Json &d) { return truthy(d["online"]); });
}

std::string icon(const std::string &style, bool light, bool connected) { return std::string(style != "plain" ? "tray" : light ? "tray-black" : "tray-white") + (connected ? "-connected" : "") + ".ico"; }

Json media(const Json &view) {
  const Json &n = view["now"];
  if (!truthy(n)) return Json();
  const auto part = [](const Json &v, size_t most) { return js::cut(truthy(v) ? js::str(v) : "", most); };
  const std::string a = part(n["title"], 80), b = part(n["artist"], 60);
  std::string tip = a.empty() || b.empty() ? a + b : a + " — " + b;
  if (tip.empty()) tip = part(truthy(n["appName"]) ? n["appName"] : n["app"], 60);
  return Json{{"playing", truthy(n["playing"])}, {"tip", tip}, {"next", !n["next"].is(false)}, {"prev", !n["prev"].is(false)}};
}

Json mediaMenu(const Json &m, const Words &t) {
  const auto button = [&](const char *label, const char *what, bool enabled) {
    Json i = item(t(label), {"media", what});
    i.set("enabled", enabled);
    return i;
  };
  return Json::List{title(m["tip"].s().empty() ? t("Phone media") : m["tip"].s()), sep(), button("Previous", "prev", m["prev"].yes()), button(m["playing"].yes() ? "Pause" : "Play", "toggle", true), button("Next", "next", m["next"].yes())};
}

std::string glyph(bool pause, int scale, bool light) {
  const int n = 16 * scale;
  std::string o(size_t(n) * size_t(n) * 4, '\0');
  for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) {
    const double fx = (x + 0.5) / scale, fy = (y + 0.5) / scale;
    const bool in = pause ? fy >= 3 && fy <= 13 && ((fx >= 4 && fx <= 7) || (fx >= 9 && fx <= 12)) : fx >= 4 && fx <= 13 && std::fabs(fy - 8) <= (13 - fx) * (5.0 / 9) + 0.01; // its tip at (13, 8)
    if (in) for (int c = 0; c < 4; c++) o[size_t((y * n + x) * 4 + c)] = char(c == 3 || light ? 255 : 32);
  }
  return o;
}

Json roled(const Json &menu) {
  static const std::map<std::string, const char *> names{{"hide", "Hide TwinDesk"}, {"hideOthers", "Hide Others"}, {"unhide", "Show All"}, {"undo", "Undo"}, {"redo", "Redo"}, {"cut", "Cut"}, {"copy", "Copy"}, {"paste", "Paste"},
    {"pasteAndMatchStyle", "Paste and Match Style"}, {"delete", "Delete"}, {"selectAll", "Select All"}, {"minimize", "Minimize"}, {"zoom", "Zoom"}, {"front", "Bring All to Front"}, {"windowMenu", "Window"}};
  Json o = Json::List{};
  for (Json i : menu.list()) {
    if (i["role"].is("windowMenu")) i.set("submenu", Json::List{Json{{"role", "minimize"}}, Json{{"role", "zoom"}}, sep(), Json{{"role", "front"}}});
    if (const auto x = names.find(i["role"].s()); x != names.end() && i["label"].s().empty()) i.set("label", x->second);
    if (i.has("submenu")) i.set("submenu", roled(i["submenu"]));
    o.push(i);
  }
  return o;
}

Json Shown::list(const Json &items, bool keys) {
  Json o = Json::List{};
  for (const Json &i : items.list()) {
    const bool hidden = i["visible"].is(false);
    if (hidden && !keys) continue;
    const int id = ++next_;
    const Json &type = i["type"];
    Json what = i["do"];
    if (type.is("checkbox")) what.push(!i["checked"].yes());
    if (truthy(what)) what_[id] = what;
    Json w{{"id", id}, {"type", type ? type : Json(i.has("submenu") ? "submenu" : "normal")}, {"label", i["label"].s()}, {"enabled", !i["enabled"].is(false)}, {"checked", i["checked"].yes()},
      {"role", i["role"].s()}, {"key", i["accelerator"].s()}, {"hint", ""}, {"icon", ""}};
    if (hidden) w.set("hidden", 1);
    if (i.has("submenu")) w.set("items", list(i["submenu"], keys));
    o.push(w);
  }
  return o;
}

Json Shown::wire(const Json &items, bool keys) {
  while (what_.size() > 600) what_.erase(what_.begin());
  return list(items, keys);
}

Json Shown::clicked(int id) const {
  const auto x = what_.find(id);
  return x == what_.end() ? Json() : x->second;
}

} // namespace td::tray
