// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's window without a page (../drawing.h), in the program with the tray: it needs no WebKit.
#pragma once
#include "../drawing.h"
#include "frame.h"

namespace td {

class DrawnWindow final : public Frame {
public:
  DrawnWindow(Shell &s, const Json &o);
  ~DrawnWindow() override;
  void on(const std::string &op, const Json &m, Json &out) override;

private:
  class Paint;
  void arm();
  void left(bool now);
  Drawing drawing_;
  GtkWidget *area_ = nullptr;
  std::map<std::string, Ref<GdkPixbuf>> images_;
  guint timer_ = 0, leaving_ = 0;
};

} // namespace td
