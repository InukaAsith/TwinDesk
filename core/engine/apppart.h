// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What the pieces joined to TwinDesk without Node.js (app.cpp) are given of it. Each piece has a file of its own, app*.h: it makes
// today's hooks out of this, and app.cpp hands it the messages and what the page asks.
#pragma once
#include "helper.h"
#include "json.h"
#include "loop.h"
#include "pages.h"
#include "window.h"
#include <optional>

namespace td {

// The one session, whichever side opened it (peer.js): a device that connected to us, or a computer we connected to.
struct AppPeer {
  std::string deviceId, name, os, address, fx, fp;
  bool host = false, ble = false, tds = false; // host: it came to us
  int rtt = -1, fx2 = 0, port = 0;
  bool android() const { return os == "android"; }
};

struct AppPart {
  Loop &loop;
  WindowPipe &window;
  Pages &pages;
  Helper &helper;
  std::filesystem::path app, data;                        // today's app folder, our own
  std::function<int()> number;                            // for a window or a notification
  std::function<const Json &()> settings;
  std::function<void(const char *section, const Json &)> keep; // what the piece itself changes: kept as it is, saved
  std::function<void()> push;                             // the page sees it
  std::function<void(const std::string &)> log;
  std::function<std::optional<AppPeer>()> peer;
  std::function<void(const Json &)> tell;                 // to it
  std::function<const Json &()> system;                   // displays, dark
  std::function<void(const std::string &page)> open;      // our window, at a page
  std::string tdsound;                                    // the sound's program
  // Several devices at once; missing: one at a time.
  std::function<std::vector<AppPeer>()> peers;            // the connected ones
  std::function<bool(const std::string &id, const Json &)> to;
  std::function<bool(const std::string &id, const char *feature, bool out)> may; // that one's pair (apppairs.h)
};

// macOS's leave for the microphone: known, or the person is asked.
inline void microphoneAllowed(WindowPipe &window, std::function<void(bool)> done) {
  window.call("access", Json{{"k", "microphone"}}, [&window, done = std::move(done)](const Json &v) {
    if (v.is("granted")) return done(true);
    window.call("access.ask", Json{{"k", "microphone"}}, [done](const Json &ok) { done(ok.yes()); });
  });
}

} // namespace td
