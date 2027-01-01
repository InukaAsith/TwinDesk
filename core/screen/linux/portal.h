// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Wayland: which screen to share is asked by the desktop's portal (org.freedesktop.portal.ScreenCast), as Chromium does for
// linux/pcscreen.js: once until sharing is stopped. What it remembers ("transient") lasts as long as the connection to the
// bus that asked, so one program holds it while there are picks, and hands each capture its PipeWire stream:
//   tdscreen portal   told {op:'pick', n}; says {say:'picked', n, at, id, name}, or without an id when none was picked
// A capture connects to `at` (a socket without a file, this person's only), writes "<id>\n" and gets {node} with PipeWire's
// connection, or {error}; its session with the desktop is over when it hangs up,
// and it's hung up on when the desktop ends that.
#pragma once
#include <cstdint>
#include <string>

namespace td {

int runPortal();

// The capture's side: waits for the stream, which may be the person's choosing again. fd: the one to `at`, from portalAsk.
int portalAsk(const std::string &at, const std::string &id); // -1: it's gone
bool portalAnswer(int fd, int &pipewire, uint32_t &node, std::string &why);

} // namespace td
