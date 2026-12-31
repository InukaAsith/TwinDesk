// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One window with a page in it: node/electron.js's BrowserWindow.
#pragma once
#include "shell.h"
#import <WebKit/WebKit.h>

@class TDPage, TDWeb;

namespace td {

class Window {
public:
  Window(Shell &s, const Json &o);
  ~Window();
  Window(const Window &) = delete;

  void on(const std::string &op, const Json &m, Json &out);
  NSWindow *ns() const { return win_; }
  int id() const { return id_; }

  // What TDPage hears, the window's and the page's delegate.
  void state();
  void message(const std::string &s);
  void load(const char *at, const std::string &why = "");
  bool goes(WKNavigationAction *a); // whether the page may go there
  void committed() { own_ = false; }
  void event(const char *e, Json m = Json());
  void files(NSArray<NSURL *> *l); // their paths, before the page has them
  void js(const std::string &code);
  bool key(NSEvent *e); // whether the engine has it now
  NSSize resizing(NSSize to);
  void buttons();
  void turning(bool on) { turning_ = on; }
  void turned();
  void resized();
  bool plugin() const { return plugin_; }
  bool framed() const { return framed_; }
  bool larger() const { return larger_; }
  bool focusable() const { return focusable_; }
  bool firstMouse() const { return firstMouse_; }
  NSEvent *pressed = nil; // the mouse button that went down in it last

private:
  void set(const std::string &k, const Json &v);
  void show(bool on, bool focus);
  void level(bool on, const std::string &name);
  void limits();
  void full(bool on);
  void vibrancy(const std::string &name);
  void background(const std::string &c);
  void eval(const Json &m);
  void drag(const Json &m);
  bool zoomed() const;

  Shell &shell_;
  const int id_;
  const std::string token_;
  NSWindow *win_ = nil;
  TDWeb *web_ = nil;
  TDPage *page_ = nil;
  NSVisualEffectView *glass_ = nil;
  bool transparent_, framed_, inset_, resizable_, focusable_, contentSize_, plugin_, larger_, firstMouse_;
  bool shown_ = false, own_ = false, keys_ = false, turning_ = false, wantFull_ = false, asked_ = false, effect_ = false;
  int parent_ = 0;
  double aspect_ = 0, aspectW_ = 0, aspectH_ = 0;
  bool wide_ = false, sizing_ = false; // a resize under way, by the width
  double minW_, minH_, maxW_, maxH_;
  double between_ = 0; // from one of the three buttons to the next
  std::string last_; // the state the engine knows
  int keyN_ = 0;
  std::map<int, NSEvent *> held_; // keys the engine is asked about
};

} // namespace td
