// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Starting at login, in the tray (--hidden): linux/autostart.js, ~/.config/autostart/twindesk.desktop, and mac/login.js, a LaunchAgent. Windows'
// is its own list (app.login of the window's program). engine/test/startlogin.js holds it against today's.
#pragma once
#include <string>
#include <vector>

namespace td::startlogin {

using Command = std::vector<std::string>;
std::string entry(const Command &c); // Linux: the .desktop file's text
std::string plist(const Command &c); // the Mac's
Command command(const std::string &self); // Linux: what starts us: $TWINDESK_BIN, the AppImage itself, else self

// file: autostart/twindesk.desktop under $XDG_CONFIG_HOME or ~/.config; org.macshare.mac.plist in ~/Library/LaunchAgents.
class Linux {
public:
  Linux(std::string file, Command c) : file_(std::move(file)), command_(std::move(c)) {}
  static std::string file();
  bool on() const;
  std::string set(bool on) const; // "", or why not
  void refresh() const; // at the start: one that's on but from an older version, or a moved AppImage, is written again

private:
  const std::string file_;
  const Command command_;
};

class Mac {
public:
  Mac(std::string file, Command c) : file_(std::move(file)), command_(std::move(c)) {}
  static std::string file();
  bool on() const; // it starts this very copy
  std::string set(bool on) const; // the older login item is the window's program's to take away (app.login)

private:
  const std::string file_;
  const Command command_;
};

} // namespace td::startlogin
