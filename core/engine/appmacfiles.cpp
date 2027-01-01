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

namespace {
constexpr int kSettle = 500; // shared/pastefiles.js SETTLE_MS
const char *const kSelection = R"(tell application "Finder"
set out to ""
repeat with i in (get selection)
set out to out & POSIX path of (i as alias) & linefeed
end repeat
return out
end tell)";
const char *const kFolder = R"(tell application "Finder" to if (count of Finder windows) > 0 then return POSIX path of (target of front Finder window as alias))";

std::string trimmed(const std::string &s) {
  const char *const space = " \t\r\n\v\f";
  const size_t a = s.find_first_not_of(space);
  return a == std::string::npos ? "" : s.substr(a, s.find_last_not_of(space) - a + 1);
}
} // namespace

void FrontApp::front(const Hooks &h, std::function<void(FileClip::Front)> done) {
  h.ask([h, done](bool ok, const Json &m) {
    FileClip::Front f;
    if (ok) f.app = m["front"].s();
    f.ours = f.app.rfind("org.macshare.", 0) == 0;
    f.manager = f.app == "com.apple.finder";
    if (!f.manager) return done(f);
    h.script(kFolder, [f, done](const std::string &out) mutable { f.folder = trimmed(out), done(f); });
  });
}
void FrontApp::source(const Hooks &h, std::function<void(FileClip::Source)> done) {
  h.ask([h, done](bool ok, const Json &m) {
    FileClip::Source s;
    if (!ok) return done(s);
    for (const Json &x : m["files"].list()) s.copied.push_back(x.s());
    if (!m["front"].is("com.apple.finder")) return done(s);
    h.script(kSelection, [s, done](const std::string &out) mutable {
      std::istringstream lines(trimmed(out));
      for (std::string l; std::getline(lines, l);) {
        if (!l.empty() && l.back() == '/') l.pop_back();
        if (!l.empty()) s.selected.push_back(l);
      }
      done(s);
    });
  });
}
void FrontApp::flicked(const Hooks &h, std::function<void(Receive::Front)> done) {
  front(h, [done](const FileClip::Front &f) {
    std::string dir = f.folder;
    if (!dir.empty() && dir.back() == '/') dir.pop_back();
    done({dir, f.manager || f.ours || f.app.empty() ? Json() : Json(f.app)});
  });
}
void FrontApp::into(const Hooks &h, const Paths &paths, const Json &app) {
  h.ask([h, paths, app](bool ok, const Json &m) {
    if (!ok || !app.is(m["front"].s())) return; // another one is in front by now: they stay where they were saved
    h.there(paths, [h](const Paths &there) {
      if (there.empty()) return;
      h.put(there, [h](bool ok) {
        if (ok) h.after(kSettle, [h] {
          h.press("MetaLeft", true), h.press("KeyV", true), h.press("KeyV", false), h.press("MetaLeft", false);
        });
      });
    });
  });
}
} // namespace td::mac
