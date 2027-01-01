// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacfileswire.h"

namespace td::mac {
void wireDrops(FileBox::Hooks &f, host::Tools &tools, std::function<Disk &()> disk, DropTarget::Hooks h) {
  h.window = [ask = f.helper](const Json &p, auto done) { ask("windowAt", p, done); };
  h.finder = [&tools](auto done) {
    const char *script = R"(tell application "Finder" to set out to ""
tell application "Finder" to repeat with w in (every Finder window)
  try
    set b to bounds of w
    set out to out & (item 1 of b) & "," & (item 2 of b) & "," & (item 3 of b) & "," & (item 4 of b) & "," & (POSIX path of (target of w as alias)) & linefeed
  end try
end repeat
return out)";
    tools.run({"/usr/bin/osascript", "-e", script}, 3000, [done](const std::string &why, const std::string &out) { done(why.empty() ? out : ""); });
  };
  h.exists = [disk](const std::string &dir, auto done) {
    disk().run([dir, done] { return [done, ok = places::taken(dir)] { done(ok); }; });
  };
  f.point = [h](const Json &offer, DropTarget::Done done) { DropTarget::point(h, offer, std::move(done)); };
  f.under = [h](auto done) {
    h.cursor([h, done](const Json &p) {
      if (p["x"].kind() != Json::Number || p["y"].kind() != Json::Number) return done(h.folder(), false);
      DropTarget::at(h, p, [done, h](const std::string &dir) { done(dir, dir == h.desktop); });
    });
  };
}
} // namespace td::mac
