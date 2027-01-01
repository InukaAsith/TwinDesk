// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/desktopapps.js: this computer's apps on Linux, from the desktop entries (*.desktop) the app menu shows, their icons from
// the icon themes, and starting one with its Exec line. It reads many files: not on the main thread.
#pragma once
#include "json.h"
#include <string>
#include <vector>

namespace td::desktopapps {

Json list(); // [{id, name, exec, icon, wmClass, file}] by name
std::vector<std::string> argv(const std::string &exec, const Json &entry);
std::string launch(const Json &entry, Json *started = nullptr); // "" or why not; started: {pid, exe}
std::string iconFile(const std::string &icon); // for an Icon= value; "": none
std::string icon(const Json &entry, unsigned px); // data:image/png;base64,…; "": none

} // namespace td::desktopapps
