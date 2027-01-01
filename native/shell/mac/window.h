// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One window with a page in it: node/electron.js's BrowserWindow.
#pragma once
#include "drawn.h"
#include "shell.h"
#import <WebKit/WebKit.h>

@class TDPage, TDStream, TDWeb;

namespace td {

// A page that's shut in: plugin.mm.
class Plugin {
public:
  Plugin(WKWebViewConfiguration *on, const std::string &cache, const Json &o); // o: partition, root (its folder's address), stream
  ~Plugin();
  Plugin(const Plugin &) = delete;
  void ready(std::function<void()> fn); // once what it may load is known
  void shut(WKWebView *v);              // nothing else from here on
  NSData *page(NSURL *u) const;         // what to show in the place of that file; nil: the file

private:
  const std::string stream_;
  TDStream *serves_ = nil;
  WKContentRuleList *filter_ = nil;
  std::function<void()> then_;
  const std::shared_ptr<Plugin *> me_ = std::make_shared<Plugin *>(this);
};

class Window {
public:
  Window(Shell &s, const Json &o);
  ~Window();
  Window(const Window &) = delete;

  void on(const std::string &op, const Json &m, Json &out);
  NSWindow *ns() const { return win_; }
  int id() const { return id_; }
  Json told() const; // {id, shown, focusable, bounds, focused, min, …}
  bool has(NSResponder *r) const; // what has the keyboard is this page, not one that lies over it
  std::vector<int> inside; // pages that lie over ours

  // What TDPage hears, the window's and the page's delegate.
  void state();
  void message(const std::string &s);
  void load(const char *at, const std::string &why = "");
  bool goes(WKNavigationAction *a); // whether the page may go there
  void committed();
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
  void place(const Json &b);
  void open(NSURL *u);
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
  TDWeb *web_ = nil;             // none where a plugin draws it
  std::unique_ptr<Drawn> drawn_; // … then this
  TDPage *page_ = nil;
  NSVisualEffectView *glass_ = nil;
  bool transparent_, framed_, inset_, resizable_, focusable_, contentSize_, plugin_, larger_, firstMouse_;
  bool shown_ = false, own_ = false, keys_ = false, turning_ = false, wantFull_ = false, asked_ = false, effect_ = false;
  int parent_ = 0, within_ = 0; // within: the window it lies in, over the page there
  std::unique_ptr<Plugin> shut_;
  std::function<void()> first_; // an empty page goes before the real one: what comes after it
  double aspect_ = 0, aspectW_ = 0, aspectH_ = 0;
  bool wide_ = false, sizing_ = false; // a resize under way, by the width
  double minW_, minH_, maxW_, maxH_;
  std::string last_; // the state the engine knows
  Json now_;
  int keyN_ = 0;
  std::map<int, NSEvent *> held_; // keys the engine is asked about
};

void forgetOwn(); // what our own pages remember, until the next one of them
void endGraphics(); // what WebKit keeps for the next page

} // namespace td
