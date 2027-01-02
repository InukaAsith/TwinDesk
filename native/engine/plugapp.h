// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plugins get of TwinDesk: the app's side of plugnode/host.inc, for PluginHost::Hooks (app, watch, ended). A script asks by name; whoever
// has it here answers: on("goTab", fn). What nobody has is refused ("Not in this app"), as today's code does in an app without it.
// The Deck's part, the shortcuts, and what goes with a plugin that ends are done here. test/plugservices.js, `answer`, is a whole made-up app.
//
// Args and answers. (…): only if it's asked for with `on`. null: nothing. Those marked * the script waits for; work still goes on another thread.
//   of the app      settings* {k} → that group    state* {k} → that part of the window's state    action {n, a: [args]} → what the window's own call n gives
//                   words* {s} → translated    goTab {id}    shelf {…}    plugins* → Plugins' switches    setPlugin* {id, on} → {ok, …}
//                   api* {p: layout | pair | audio | kvm} → Local API's GET    apiPost {p, v} → its POST    styles* → names    asking*, ownFocused* → bool
//                   look → how the window looks: {vars, font, dark, card, as} or null: closed    dark* → {app: TwinDesk's colours are dark, bar: the system's own are}
//                   ownPlaces* → [{x, y, width, height}] of TwinDesk's windows, null: Wayland doesn't say    quiet {k, on}, awake: files are on their way
//   devices         remote* {id} → {remote: its state}    tellDevice {id, cmd}    peek {id}    near* → discovery's list    battery → {battery, charging}
//                   link* {id} → a link of ours to it    connect {id}    sendFiles* {id, paths, batch?} → bool    sends* → {live: [ids], last: id}
//                   kvm* → {partner, mode, sub}    kvmHome    kvmTo* {id, to} → bool    displaysOf* {id} → [{id, name, x, y, w, h}]    portals* → its view
//   phones          phones* → [ids]    phoneInfo* {id} → {info, activeApp, views: bool}    phoneApps* {id}    phoneWindows* {id} → [{id, kind, app, title, size, focused, native, relay, usb}]
//                   openApp {id, app, name}    openScreen {id}    phoneInput {win, m}    hubPhone* → the one the pages are on    asked {id}
//                   pageLoading* {win}    pageSend {win, m}    pageRun {win, world, code, url}    pageCss {win, css} → key    pageCssOff {win, key}
//   notifications   notifs* → history    takes* {id} → bool    notifPicture* {id} → data:    notifAct {id, i}    notifDismiss {id}
//   this computer   padEdges* {edges: [left | right | top | bottom], size} → {pads, denied}; none: off. Done here, over helper
//                   helper {cmd, args, ms}    helperSend {cmd, args}    clipText → text    clipPut {text}    clipPicture {b64: png}    clipSecret → concealed?    share {paths}
//                   screens* → [{id, label, bounds, scaleFactor, primary}]    pointer* → {x, y}    dip* {p, to: dip | screen} → {x, y}    idle* → {seconds, locked?}
//                   keyTaken* {a}    key* {a, on} → bool: Electron's accelerator (pressed: pressed(a))
//                   pictureOf* {src} → [w, h]    picture* {src: {file} | {b64} | {shot}, steps: [{size: [w, h]} | {crop: [x, y, w, h]}], type: jpeg | png | raw (BGRA), q} → base64
//                   shots {w, h} → [{display, n, w, h}], `n` for src.shot    screenAllowed* → bool    shotTool*, shotAll: Wayland's (debuglocal.js) → base64
//   its windows     winOpen* {n, o} → why not    win {n, a: send | close | show | hide | place | shape | keyboard | clickThrough | material | taskbar, msg | p | r | on | kind, r}    winDrag {n, files} → bool
//                   displays    fileIcon {path} → png, base64    confirm {n, o} → the answer    unconfirm {n}    crossAnim {anim}    flashWhy*, flashPlay (Linux)    scene {scene, drag}    windowPid* → whose the windows are (Linux)    pill* → is TwinDesk's own pill (Pop-ups) on the screen?    flickWhy*    flickPreview* {arriving, drag} → why not
// What it's told: PluginHost::event(name, args) while watch(name) is on: helper [event, m], helperReady, lock, unlock, resume, near, theme, pill [on], devices (Windows), displays, transfers, batch [b],
// rezume [offer], where […], phoneWindows [phone], phoneWindowSize [phone, window], pageLoaded [win], pageSaid [win, m]; and for one plugin
// alone: win [n, message | closed | blur | shown | hidden | drop, …].
#pragma once
#include "deck.h"
#include "plughost.h"

namespace td::plug {

class PluginApp {
public:
  using Fn = std::function<void(const std::string &id, const Json &args, const Reply &)>;
  struct Hooks {
    Decks *decks = nullptr;
    DeckSys *sys = nullptr;
    std::vector<std::string> actions; // the window's calls this app has
    bool layout = false, flash = false; // several devices; Linux' own crossing animation
    std::function<void(const std::string &name, bool on)> watch = [](const std::string &, bool) {};
    std::function<void(const std::string &id)> ended = [](const std::string &) {};
  };
  PluginApp(PluginHost &host, Hooks h) : host_(host), h_(std::move(h)) {}
  void on(const std::string &what, Fn fn) { rest_[what] = std::move(fn); }
  void on(const std::string &what, std::function<Json(const Json &args)> fn) { // one that knows at once
    rest_[what] = [fn = std::move(fn)](const std::string &, const Json &a, const Reply &r) { r(true, fn(a)); };
  }

  void ask(const std::string &id, const std::string &what, const Json &args, const Reply &r); // Hooks::app
  void ended(const std::string &id); // Hooks::ended: a script that fell over undid nothing itself
  void pressed(const std::string &accelerator);

private:
  void pass(const std::string &id, const std::string &what, const Json &args, const Reply &r);
  void edges(const std::string &id, const Reply &r);

  PluginHost &host_;
  const Hooks h_;
  std::map<std::string, Fn> rest_;
  std::map<std::string, std::string> keys_; // accelerator → whose
  std::map<std::string, std::set<bool>> scenes_; // plugin → drags or flicks it draws
  std::map<std::string, Json> pads_; // plugin → the trackpad edges it listens to: {edges, size}
  std::string anim_; // whose crossing animation it is
};

} // namespace td::plug
