// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The helper, Finder and the window may all answer after the app starts quitting.
#include "../appmacfileswire.h"
#include <cassert>
#include <iostream>

using namespace td;
static host::Tools::Done finder;
void host::Tools::run(const std::vector<std::string> &command, int ms, Done done) {
  assert(command.at(0) == "/usr/bin/osascript" && ms == 3000);
  assert(loop_.now() > 0);
  assert(++next_ <= 2);
  finder = std::move(done);
}

int main() {
  Loop loop;
  host::Tools tools(loop);
  auto alive = std::make_shared<bool>(true);
  FileBox::Hooks f;
  mac::DropTarget::Hooks h;
  std::function<void(const Json &)> cursor, window;
  f.helper = [&](const char *cmd, const Json &, auto done) {
    assert(std::string(cmd) == "windowAt");
    window = std::move(done);
  };
  h.cursor = [&](auto done) { cursor = std::move(done); };
  h.folder = [&] { assert(alive); return "/downloads"; };
  h.desktop = "/desktop";
  h.target = [] { return ScreenDisplay{"1", "", 0, 0, 1600, 900}; };
  Disk disk(loop);
  mac::wireDrops(f, alive, tools, [&]() -> Disk & { assert(alive); return disk; }, h);
  const Json xy{{"x", 0.5}, {"y", 0.5}}, w{{"owner", "Finder"}, {"bounds", Json{{"x", 10}, {"y", 10}, {"width", 300}}}};
  int replies = 0;
  const auto received = [&](const std::string &dir) { assert(dir == "/downloads"); ++replies; };
  f.point(xy, received);
  window(w);
  finder("Not authorized", "");
  assert(replies == 1);
  f.point(xy, received);
  window(w);
  f.under([](const std::string &, bool) { assert(false); });
  f.point(xy, received);
  alive.reset();
  cursor(xy);
  window(Json());
  finder("", "10,10,310,510,/tmp/\n");
  // Flick into the app in front: nothing is pressed once the app is quitting.
  alive = std::make_shared<bool>(true);
  std::function<void(bool, const Json &)> front;
  std::function<void(bool)> put;
  int pressed = 0, fronts = 0;
  mac::FrontApp::Hooks x;
  x.ask = [&](auto done) { front = std::move(done); };
  x.put = [&](const auto &l, auto done) {
    assert(l.size() == 1 && l[0] == "/");
    put = std::move(done);
    loop.stop();
  };
  x.press = [&](const std::string &, bool) { if (++pressed == 4) loop.stop(); };
  const auto wired = mac::wireFront(alive, tools, loop, [&]() -> Disk & { return disk; }, x);
  mac::FrontApp::flicked(wired, [&](const Receive::Front &f) { assert(f.app.is("com.apple.mail") && f.folder.empty()); ++fronts; });
  front(true, Json{{"front", "com.apple.mail"}});
  assert(fronts == 1);
  mac::FrontApp::into(wired, {"/", "/not there"}, "com.apple.mail");
  front(true, Json{{"front", "com.apple.mail"}});
  loop.run();
  put(true);
  loop.run();
  assert(pressed == 4);
  put(true);
  alive.reset();
  loop.after(700, [&] { loop.stop(); });
  loop.run();
  assert(pressed == 4);
  finder = {};
  assert(replies == 1);
  std::cout << "Mac file drops: denied Finder access and late callbacks passed, and Flick into the app in front\n";
}
