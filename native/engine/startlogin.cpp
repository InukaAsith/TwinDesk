// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "startlogin.h"
#include "places.h"
#include <algorithm>
#include <cstdlib>
#include <cstring>

namespace td::startlogin {
namespace {

std::string env(const char *name) {
  const char *v = std::getenv(name);
  return v ? v : "";
}
bool plain(const std::string &s) {
  return !s.empty() && std::all_of(s.begin(), s.end(), [](char c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || (c && std::strchr("_@%+=:,./-", c)); });
}
std::string replaced(const std::string &s, const char *of, const char *before, const char *after = "") { // each of these, with that around it
  std::string o;
  for (const char c : s) c && std::strchr(of, c) ? (o += before, o += c, o += after) : o += c;
  return o;
}
// The Exec key's quoting, then the desktop file's own string escape, which a reader undoes first; % is %% (field codes).
std::string quote(const std::string &s) { return replaced(plain(s) ? s : "\"" + replaced(s, "\"`$\\", "\\") + "\"", "\\", "\\"); }
std::string percent(const std::string &s) { return replaced(s, "%", "%"); }
// A word of sh's script: as is when it's plain, else in single quotes (a ' inside is '"'"').
std::string word(const std::string &s) { return plain(s) ? s : "'" + replaced(s, "'", "'\"", "\"'") + "'"; }
std::string escaped(const std::string &s) {
  std::string o;
  for (const char c : s) c == '&' ? o += "&amp;" : c == '<' ? o += "&lt;" : c == '>' ? o += "&gt;" : o += c;
  return o;
}
// A line "key=value". Spaces around the = and a CRLF ending are still the same key to who reads a desktop file (PR 991).
bool line(const std::string &text, const std::string &key, const std::string &value) {
  const auto blank = [](char c) { return c == ' ' || c == '\t'; };
  for (size_t at = 0; at < text.size();) {
    size_t end = text.find_first_of("\r\n", at);
    if (end == std::string::npos) end = text.size();
    size_t k = at + key.size();
    if (k < end && text.compare(at, key.size(), key) == 0) {
      while (k < end && blank(text[k])) k++;
      if (k < end && text[k] == '=') {
        for (k++; k < end && blank(text[k]);) k++;
        size_t e = end;
        while (e > k && blank(text[e - 1])) e--;
        if (text.compare(k, e - k, value) == 0) return true;
      }
    }
    at = end + 1;
  }
  return false;
}

} // namespace

// Through sh with stdout and stderr to /dev/null: a session start has no terminal, and a pipe nobody reads is what made the console logger loop
// (#162). The command is written into sh's script itself, so the Exec line has no $ and, for an ordinary path, no backslash: systemd's XDG
// autostart generator (KDE Plasma 6 and other systemd sessions) kept the backslash of "exec \"\$0\" ...", and sh ran a command named $0 (#189).
std::string entry(const Command &c) {
  std::string script = "exec";
  for (const auto &a : c) script += " " + word(a);
  return "[Desktop Entry]\nType=Application\nName=TwinDesk\nComment=Share mouse, keyboard, clipboard and screens with your other computer\nExec=sh -c " + percent(quote(script + " >/dev/null 2>&1")) +
    "\nIcon=twindesk\nTerminal=false\nX-GNOME-Autostart-enabled=true\n";
}

std::string plist(const Command &c) {
  std::string list;
  for (const auto &a : c) list += "<string>" + escaped(a) + "</string>";
  return "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict>\n"
    "  <key>Label</key><string>org.macshare.mac</string>\n  <key>ProgramArguments</key><array>" + list + "</array>\n  <key>RunAtLoad</key><true/>\n  <key>ProcessType</key><string>Interactive</string>\n</dict></plist>\n";
}

Command command(const std::string &self) {
  for (const char *v : {"TWINDESK_BIN", "APPIMAGE"}) if (!env(v).empty()) return {env(v), "--hidden"};
  return {self, "--hidden"};
}

std::string Linux::file() { return (env("XDG_CONFIG_HOME").empty() ? env("HOME") + "/.config" : env("XDG_CONFIG_HOME")) + "/autostart/twindesk.desktop"; }

bool Linux::on() const {
  if (!places::taken(file_)) return false;
  const std::string t = places::read(file_);
  return !line(t, "Hidden", "true") && !line(t, "X-GNOME-Autostart-enabled", "false");
}
std::string Linux::set(bool on) const {
  if (!on) return places::remove(file_), "";
  const std::string why = places::folder(places::dir(file_, false));
  return why.empty() ? places::write(file_, entry(command_)) : why;
}
void Linux::refresh() const { if (on() && places::read(file_) != entry(command_)) places::write(file_, entry(command_)); }

std::string Mac::file() { return env("HOME") + "/Library/LaunchAgents/org.macshare.mac.plist"; }

bool Mac::on() const { return places::taken(file_) && places::read(file_) == plist(command_); }
std::string Mac::set(bool on) const {
  if (!on) return places::remove(file_), "";
  // A copy run from the disk image or translocated (a quarantined app not yet in Applications) would write a path that is gone next login:
  // what's there stays.
  if (command_[0].find("/AppTranslocation/") != std::string::npos || command_[0].compare(0, 9, "/Volumes/") == 0) return "";
  const std::string why = places::folder(places::dir(file_, false));
  return why.empty() ? places::write(file_, plist(command_)) : why;
}

} // namespace td::startlogin
