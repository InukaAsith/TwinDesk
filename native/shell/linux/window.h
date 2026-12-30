// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One window with a page in it: node/electron.js's BrowserWindow.
#pragma once
#include "shell.h"

namespace td {

class Window {
public:
  Window(Shell &s, const Json &o);
  ~Window();
  Window(const Window &) = delete;

  void on(const std::string &op, const Json &m, Json &out);
  GtkWindow *gtk() const { return GTK_WINDOW(win_); }
  int id() const { return id_; }

private:
  void set(const std::string &k, const Json &v);
  void bounds(const Json &b);
  void hints();
  void show(bool on, bool focus);
  void state();
  void shapes();
  void css(const std::string &key, const Json &css);
  void eval(const Json &m);
  void message(const char *s, size_t n);
  void load(const std::string &at, const std::string &why = "");
  gboolean decide(WebKitPolicyDecision *d, WebKitPolicyDecisionType t);
  GdkWindow *gdk() const { return gtk_widget_get_window(win_); }

  Shell &shell_;
  const int id_;
  const std::string token_;
  GtkWidget *win_ = nullptr;
  WebKitWebView *web_ = nullptr;
  bool transparent_ = false, through_ = false, resizable_ = true, shown_ = false, own_ = false, plugin_ = false;
  int x_ = 0, y_ = 0, w_ = 0, h_ = 0;
  double aspect_ = 0;
  int minW_ = 0, minH_ = 0, maxW_ = 0, maxH_ = 0;
  GdkWindowState flags_ = GdkWindowState(0);
  std::string last_; // the state the engine knows
  std::vector<GdkRectangle> shape_;
  bool shaped_ = false;
  std::map<std::string, WebKitUserStyleSheet *> styles_;
  std::vector<std::string> dragging_;
  std::unique_ptr<GdkEvent, void (*)(GdkEvent *)> press_{nullptr, gdk_event_free};
};

} // namespace td
