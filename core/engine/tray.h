// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The tray's menu, laid out the same on every system, and the Mac's own menu bar: shared/{traymenu,traydevice,mediatray}.js, windows/tray-status.js
// and what each */main.js puts in. A menu is a list of {label, type?, checked?, enabled?, role?, accelerator?, visible?, submenu?, do?}; `do` is what a
// click means, by name with what it's about, and a switch's has its new state at the end. engine/test/tray.js holds it against today's.
#pragma once
#include "json.h"
#include "words.h"
#include <map>

namespace td::tray {

// What a click may mean: home · windows.back · shared, lock, share, extend, mirror, receive (on) · set (section, key, on: a setting, saved and applied) ·
// look, connect, disconnect, update, shelf, open, quit, ring, rezume.take, rezume.push · go (page) · pair, phone (a found device) · phone.id, select (id) ·
// ancs (what changes in its settings) · ancs.media (toggle, next, prev) · on the Mac also kvm, app, sharing, as (extend, mirror, none), phone.screen …

Json menu(const Json &model, const Words &t);    // template()
Json menuBar(const Json &model, const Words &t); // appMenu(): the Mac's
Json roled(const Json &menu); // what Electron puts in by itself for a role: its name, and the Window menu
Json device(const Json &state, const Words &t, bool several); // traydevice.js: {device, ancs, extra}

// What the menu shows, from the page's state and more:
//   {s: the state, settings, mode, linked, paused, locked: the mouse's, moved: windows on the other computer, watching: its screen is asked for,
//    me: this device's name, off: modules that are off, rezume: what Rezume shows, or null}
// os: win or linux. several: Multi-device.
Json model(const Json &facts, const Words &t, const std::string &os, bool several);
// The Mac's: {client: {name, id, os, transport} or null, settings, where, paused, locked, found, status, hosts, display: extend or mirror, pcView, phoneView, updates, me, off, rezume}
Json macModel(const Json &facts, const Words &t);

std::string status(const Json &state, const Words &t); // what pointing at it says, after "TwinDesk: "
bool connected(const Json &state); // anyone at all: its icon says so
std::string icon(const std::string &style, bool light, bool connected); // Windows' file

// The second icon, for what plays on the phone: {playing, tip, next, prev}, or null for none.
Json media(const Json &view);
Json mediaMenu(const Json &media, const Words &t); // do: media (prev, toggle, next)
std::string glyph(bool pause, int scale, bool light); // 16 × 16 by scale, BGRA

// A menu on its way to the window's program, and what was clicked in it.
class Shown {
public:
  Json wire(const Json &items, bool keys = false); // keys: the Mac's menu bar, whose hidden items' shortcuts work
  Json clicked(int id) const; // `do`; null: nothing

private:
  Json list(const Json &items, bool keys);
  std::map<int, Json> what_; // of the last few menus: one that was replaced while open still counts
  int next_ = 0;
};

} // namespace td::tray
