// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "appmacfileswire.h"

namespace td::mac {
void wireDrops(FileBox::Hooks &f, std::weak_ptr<bool> alive, host::Tools &tools, std::function<Disk &()> disk, DropTarget::Hooks h) {
  const auto guarded = [alive](auto done) {
    return [alive, done](const auto &value) { if (!alive.expired()) done(value); };
  };
  h.window = [ask = f.helper, guarded](const Json &p, auto done) { ask("windowAt", p, guarded(done)); };
  h.finder = [&tools, guarded](auto done) {
    const char *script = R"(tell application "Finder" to set out to ""
tell application "Finder" to repeat with w in (every Finder window)
  try
    set b to bounds of w
    set out to out & (item 1 of b) & "," & (item 2 of b) & "," & (item 3 of b) & "," & (item 4 of b) & "," & (POSIX path of (target of w as alias)) & linefeed
  end try
end repeat
return out)";
    tools.run({"/usr/bin/osascript", "-e", script}, 3000, [done = guarded(done)](const std::string &why, const std::string &out) { done(why.empty() ? out : ""); });
  };
  h.exists = [disk, guarded](const std::string &dir, auto done) {
    disk().run([dir, done = guarded(done)] { return [done, ok = places::taken(dir)] { done(ok); }; });
  };
  f.point = [h](const Json &offer, DropTarget::Done done) { DropTarget::point(h, offer, std::move(done)); };
  f.under = [h, guarded](auto done) {
    h.cursor(guarded([h, done](const Json &p) {
      if (p["x"].kind() != Json::Number || p["y"].kind() != Json::Number) return done(h.folder(), false);
      DropTarget::at(h, p, [done, h](const std::string &dir) { done(dir, dir == h.desktop); });
    }));
  };
}
FrontApp::Hooks wireFront(std::weak_ptr<bool> alive, host::Tools &tools, Loop &loop, std::function<Disk &()> disk, FrontApp::Hooks h) {
  h.ask = [alive, ask = std::move(h.ask)](auto done) {
    ask([alive, done](bool ok, const Json &m) { if (!alive.expired()) done(ok, m); });
  };
  h.script = [alive, &tools](const char *script, auto done) {
    tools.run({"/usr/bin/osascript", "-e", script}, 3000, [alive, done](const std::string &why, const std::string &out) {
      if (!alive.expired()) done(why.empty() ? out : "");
    });
  };
  h.there = [alive, disk](const FrontApp::Paths &l, auto done) {
    disk().run([alive, l, done] {
      FrontApp::Paths there;
      for (const auto &p : l) if (places::absolute(p) && places::taken(p)) there.push_back(p);
      return [alive, done, there] { if (!alive.expired()) done(there); };
    });
  };
  h.put = [alive, put = std::move(h.put)](const FrontApp::Paths &l, auto done) {
    put(l, [alive, done](bool ok) { if (!alive.expired()) done(ok); });
  };
  h.after = [alive, &loop](int ms, auto done) { loop.after(ms, [alive, done] { if (!alive.expired()) done(); }); };
  return h;
}
} // namespace td::mac
