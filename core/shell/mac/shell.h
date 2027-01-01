// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The native shell on the Mac: AppKit windows with WKWebView in them. What the engine asks (node/electron.js)
// comes to Shell::on; everything here runs on the main thread.
#pragma once
#include "../engine.h"
#import <Cocoa/Cocoa.h>
#include <map>
#include <memory>

namespace td {

inline NSString *ns(const std::string &s) {
  NSString *t = [[NSString alloc] initWithBytes:s.data() length:s.size() encoding:NSUTF8StringEncoding];
  return t ? t : @"";
}
inline std::string str(NSString *s) { // half of a pair (an emoji cut in two) becomes a question mark, not nothing
  if (!s) return "";
  const char *c = s.UTF8String;
  if (c) return c;
  NSData *d = [s dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:YES];
  return std::string(static_cast<const char *>(d.bytes), d.length);
}
NSData *un64(const std::string &s);
std::string to64(NSData *d);
NSImage *picture(const std::string &base64); // nil when it isn't one

// The engine's rectangles start at the top left of the first display, the Mac's at its bottom left.
double top(); // where the engine's 0 is
Json json(NSRect r); // of a window or display, turned
NSRect frame(double x, double y, double w, double h);
void insetButtons(NSWindow *w); // Electron's hiddenInset: a little lower and more to the right

class Window;
class ShelfWindow;

class Shell {
public:
  Engine *engine = nullptr;
  std::string name = "TwinDesk", dataDir;

  void on(const Json &m);
  void event(Json m) { engine->event(std::move(m)); }
  Window *window(const Json &id) const;
  NSWindow *nswindow(const Json &id) const; // nil when it isn't shown
  void finish(int status);
  void drop(int id); // a window goes, out of the list first
  void idle();       // none left: what only they needed goes
  void clear();      // all of them
  int code = 0;

  bool unseen = false; // not in screen shares
  std::map<int, std::unique_ptr<Window>> windows;
  std::map<int, std::shared_ptr<ShelfWindow>> shelves; // File Shelf
  Json again; // start this once the engine has ended

  // Runs it on the main thread, in order, also while a menu is open or a window is dragged.
  static void post(std::function<void()> f);

private:
  void answer(const Json &m, Json v);
};

// system.mm: the clipboard, menus, menu bar, notifications, dialogs, displays …
class System {
public:
  explicit System(Shell &s);
  ~System();
  bool on(const std::string &op, const Json &m, Json &out, bool &answered); // false: not one of its own

private:
  struct Data;
  std::unique_ptr<Data> d_;
};

} // namespace td
