// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One window with a page in it: node/electron.js's BrowserWindow.
#pragma once
#include "frame.h"
#include <webkit2/webkit2.h>

namespace td {

// What keeps a plugin's page in its own folder (plugin.cpp).
class Plugin {
public:
  Plugin(WebKitWebContext *on, const std::string &cache, const Json &o); // o: partition, root (its folder's address), stream
  ~Plugin();
  Plugin(const Plugin &) = delete;
  void ready(std::function<void()> fn); // once it holds
  void load(WebKitWebView *v, const std::string &url);

private:
  const std::string id_, root_, stream_;
  WebKitUserContentFilter *filter_ = nullptr;
  std::function<void()> then_;
  const std::shared_ptr<Plugin *> me_ = std::make_shared<Plugin *>(this);
};

class Window;

// The program with the windows (pages.cpp).
class Pages : public Shell {
public:
  void on(const Json &m);
  Window *window(const Json &id) const;
  GtkWindow *gtk(const Json &id) const override;
  std::map<int, std::unique_ptr<Window>> windows;
};

class Window : public Frame {
public:
  Window(Pages &s, const Json &o);
  ~Window() override;
  std::vector<int> inside; // pages that lie over ours

  void on(const std::string &op, const Json &m, Json &out) override;
  int id() const { return id_; }
  static bool graphics(); // this computer has a graphics chip

private:
  void set(const std::string &k, const Json &v) override;
  void css(const std::string &key, const Json &css);
  void eval(const Json &m);
  void message(const char *s, size_t n);
  void load(const std::string &at, const std::string &why = "");
  gboolean decide(WebKitPolicyDecision *d, WebKitPolicyDecisionType t);
  void frames(WebKitPolicyDecision *d, const std::string &to);

  Pages &shell_;
  const std::string token_;
  GtkWidget *over_ = nullptr; // what holds its page, and those on it
  int within_ = 0; // the window it lies in, over the page there
  bool full_ = true; // its page may fill the screen
  std::unique_ptr<Plugin> shut_;
  WebKitWebView *web_ = nullptr;
  bool own_ = false, plugin_ = false;
  std::map<std::string, WebKitUserStyleSheet *> styles_;
  std::vector<std::string> dragging_;
  std::unique_ptr<GdkEvent, void (*)(GdkEvent *)> press_{nullptr, gdk_event_free};
};

} // namespace td
