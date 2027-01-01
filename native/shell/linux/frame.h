// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A window without what's in it: its place, its shape, what it says of itself. One with a page (window.h) and one that's drawn (drawn.h) are both one.
#pragma once
#include "shell.h"

namespace td {

class Frame {
public:
  Frame(Shell &s, const Json &o);
  virtual ~Frame();
  Frame(const Frame &) = delete;
  virtual void on(const std::string &op, const Json &m, Json &out);
  GtkWindow *gtk() const { return GTK_WINDOW(win_); }
  Json told() const; // {id, shown, focusable, bounds, focused, min, …}

protected:
  virtual void set(const std::string &k, const Json &v);
  void bounds(const Json &b);
  void hints();
  void show(bool on, bool focus);
  void state();
  void shapes();
  GdkWindow *gdk() const { return gtk_widget_get_window(win_); }

  Shell &all_;
  const int id_;
  GtkWidget *win_ = nullptr;
  bool transparent_ = false, through_ = false, resizable_ = true, shown_ = false;
  int x_ = 0, y_ = 0, w_ = 0, h_ = 0;
  double aspect_ = 0;
  int minW_ = 0, minH_ = 0, maxW_ = 0, maxH_ = 0;
  GdkWindowState flags_ = GdkWindowState(0);
  std::string last_; // the state the engine knows
  Json now_;         // … and as it is
  std::vector<GdkRectangle> shape_;
  bool shaped_ = false;
};

} // namespace td
