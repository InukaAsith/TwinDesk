// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacfiles.h"
#include "js.h"
#include <cmath>
#include <sstream>

namespace td::mac {
ScreenDisplay DropTarget::display(const std::vector<ScreenDisplay> &all, const Json &file, const std::string &virtualId, bool apps) {
  if (all.empty()) return {};
  const Json &want = file["sharing"]["displayId"];
  const ScreenDisplay *made = nullptr, *picked = nullptr, *primary = nullptr, *real = nullptr;
  for (const auto &d : all) {
    if (!virtualId.empty() && d.id == virtualId) made = &d;
    else if (!real) real = &d;
    if (d.primary) primary = &d;
    if (want.kind() != Json::Null && d.id == js::str(want)) picked = &d;
  }
  if (apps && made) return *made;
  if (picked) return *picked;
  if (want.kind() != Json::Null && file["virtual"]["enabled"].is(false))
    return primary && primary != made ? *primary : real ? *real : all.front();
  return made ? *made : primary ? *primary : all.front();
}
std::string DropTarget::match(const Json &b, const std::string &windows) {
  std::istringstream lines(windows);
  for (std::string line; std::getline(lines, line);) {
    std::istringstream row(line);
    double x, y, right, bottom;
    char a, c, d, e;
    if (!(row >> x >> a >> y >> c >> right >> d >> bottom >> e) || a != ',' || c != ',' || d != ',' || e != ',') continue;
    if (std::abs(x - b["x"].num()) < 6 && std::abs(y - b["y"].num()) < 30 &&
        std::abs(right - b["x"].num() - b["width"].num()) < 6) return line.substr(size_t(row.tellg()));
  }
  return "";
}
void DropTarget::point(const Hooks &h, const Json &offer, Done done) {
  const auto t = h.target();
  if (t.id.empty() || offer["x"].kind() != Json::Number || offer["y"].kind() != Json::Number) return done(h.folder());
  at(h, Json{{"x", t.x + offer["x"].num() * t.w}, {"y", t.y + offer["y"].num() * t.h}}, std::move(done));
}
void DropTarget::at(const Hooks &h, const Json &p, Done done) {
  h.window(p, [h, fallback = h.folder(), done](const Json &w) {
    if (w.kind() != Json::Object) return done(fallback);
    if (!w["owner"]) return done(h.desktop);
    if (!w["owner"].is("Finder") || !w["bounds"]) return done(fallback);
    h.finder([h, fallback, done, b = w["bounds"]](const std::string &windows) {
      const auto dir = match(b, windows);
      if (dir.empty()) return done(fallback);
      h.exists(dir, [done, dir, fallback](bool ok) { done(ok ? dir : fallback); });
    });
  });
}
} // namespace td::mac
