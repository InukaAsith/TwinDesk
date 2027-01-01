// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What stands behind a plugin's window that floats (ctx.window's material and taskbar): Windows 11 draws its Mica and Acrylic only on a
// whole window, so an empty one stands there, as big as the part that wants it. And while Start is open Windows lifts the taskbar over
// every app's window; only one that belongs to the taskbar goes up with it.
#pragma once
#include "shell.h"

namespace td {

class Behind {
public:
  explicit Behind(HWND front) : front_(front) {}
  ~Behind();
  Behind(const Behind &) = delete;

  void material(const std::string &kind, const Json &at, bool dark); // mica, acrylic or "": none. at: the part of the front in its points, null: nowhere now
  void taskbar(bool on);
  void moved(bool shown); // the front was placed, sized, shown or hidden
  void themed(bool dark);
  void unseen(bool on);   // left out of screenshots, as the front is

private:
  static LRESULT CALLBACK proc(HWND w, UINT m, WPARAM a, LPARAM b);
  HWND make(HWND owner, DWORD style, DWORD ex);
  void owners();
  void belong();

  const HWND front_;
  HWND root_ = nullptr, pane_ = nullptr; // the front belongs to the pane, that to the root, which never shows, and that to the taskbar
  HWND bar_ = nullptr;
  std::string kind_;
  Json at_;
  bool taskbar_ = false, shown_ = false, dark_ = false, unseen_ = false;
  int tries_ = 0;
};

} // namespace td
