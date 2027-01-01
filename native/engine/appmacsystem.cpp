// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacsystem.h"
#include <cstdlib>
#include <regex>

namespace td::mac {

// Off is Disable = true; nothing is written while it has never been turned off (allowed, the default).
Json UniversalControl::parse(const std::string &xml) {
  static const std::regex plist(R"(<plist[\s>])"), off(R"(<key>Disable</key>\s*<(?:(true|false)\s*/|integer>\s*(-?\d+)\s*</integer)>)");
  if (xml.size() > 1 << 20 || !std::regex_search(xml, plist)) return Json();
  std::smatch m;
  if (!std::regex_search(xml, m, off)) return xml.find("<key>Disable</key>") == std::string::npos ? Json(true) : Json();
  return m[1].matched ? m[1] == "false" : std::strtod(m[2].str().c_str(), nullptr) == 0;
}
void UniversalControl::read(const Hooks &h, std::function<void(const Json &)> done) {
  h.there(kApp, [h, done = std::move(done)](bool there) {
    if (!there) return done(Json());
    h.run({"/usr/bin/defaults", "-currentHost", "export", "com.apple.universalcontrol", "-"}, 3000, [done](bool ok, const std::string &out) { done(ok ? parse(out) : Json()); });
  });
}

} // namespace td::mac
