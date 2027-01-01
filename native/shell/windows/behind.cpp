// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "behind.h"
#include <cmath>
#include <dwmapi.h>

namespace td {

namespace {

constexpr wchar_t kClass[] = L"TwinDeskBehind";
constexpr UINT_PTR kAgain = 1;
constexpr UINT kAgainMs[] = {500, 1000, 3000, 10000, 30000, 60000}; // a taskbar that is only just starting may not be there yet
constexpr UINT kStill = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER;

UINT barCame() { // Explorer started again: every window hears it
  static const UINT n = RegisterWindowMessageW(L"TaskbarCreated");
  return n;
}
// The taskbar on this window's display, else the main one.
HWND barOf(HWND w) {
  const HMONITOR on = MonitorFromWindow(w, MONITOR_DEFAULTTONEAREST);
  for (HWND x = nullptr; (x = FindWindowExW(nullptr, x, L"Shell_SecondaryTrayWnd", nullptr));) if (MonitorFromWindow(x, MONITOR_DEFAULTTONEAREST) == on) return x;
  return FindWindowExW(nullptr, nullptr, L"Shell_TrayWnd", nullptr);
}
void own(HWND w, HWND by) { SetWindowLongPtrW(w, GWLP_HWNDPARENT, reinterpret_cast<LONG_PTR>(by)); }

} // namespace

Behind::~Behind() {
  if (IsWindow(front_)) own(front_, nullptr); // or it would go with them
  for (const HWND w : {pane_, root_}) if (w) SetWindowLongPtrW(w, GWLP_USERDATA, 0), DestroyWindow(w);
}

HWND Behind::make(HWND owner, DWORD style, DWORD ex) {
  static const bool once = [] {
    WNDCLASSEXW c{};
    c.cbSize = sizeof c, c.lpfnWndProc = proc, c.hInstance = GetModuleHandleW(nullptr), c.hCursor = LoadCursorW(nullptr, IDC_ARROW), c.lpszClassName = kClass;
    return RegisterClassExW(&c) != 0;
  }();
  (void)once;
  const HWND w = CreateWindowExW(ex | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, kClass, L"", style, 0, 0, 1, 1, owner, nullptr, GetModuleHandleW(nullptr), nullptr);
  if (w) SetWindowLongPtrW(w, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(this));
  return w;
}

LRESULT CALLBACK Behind::proc(HWND w, UINT m, WPARAM a, LPARAM b) {
  auto *self = reinterpret_cast<Behind *>(GetWindowLongPtrW(w, GWLP_USERDATA));
  switch (m) {
  case WM_NCCALCSIZE: if (a) return 0; break; // all of it is its inside
  case WM_NCACTIVATE: return DefWindowProcW(w, m, TRUE, -1); // one that isn't in front would have a plain colour for its material
  case WM_MOUSEACTIVATE: return MA_NOACTIVATE;
  case WM_ERASEBKGND: {
    RECT r;
    GetClientRect(w, &r);
    return FillRect(reinterpret_cast<HDC>(a), &r, static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH))), 1; // black: the material shows
  }
  case WM_GETMINMAXINFO:
    reinterpret_cast<MINMAXINFO *>(b)->ptMinTrackSize = {1, 1};
    return 0;
  case WM_TIMER:
    if (!self || a != kAgain) break;
    KillTimer(w, kAgain);
    return self->belong(), 0;
  case WM_CLOSE: return 0;
  case WM_NCDESTROY:
    if (self) (w == self->root_ ? self->root_ : self->pane_) = nullptr;
    break;
  default:
    if (self && w == self->root_ && m == barCame()) self->bar_ = nullptr, self->tries_ = 0, self->belong();
  }
  return DefWindowProcW(w, m, a, b);
}

void Behind::owners() {
  if (!root_ && !(root_ = make(nullptr, WS_POPUP, 0))) return;
  if (!kind_.empty() && !pane_) {
    pane_ = make(root_, WS_POPUP | WS_CAPTION | WS_THICKFRAME, WS_EX_TOPMOST); // a frame, which the material is drawn on, though none of it is seen
    if (pane_) {
      const MARGINS all{-1, -1, -1, -1};
      const BOOL off = TRUE;
      const int round = 2; // DWMWCP_ROUND
      DwmExtendFrameIntoClientArea(pane_, &all);
      DwmSetWindowAttribute(pane_, DWMWA_TRANSITIONS_FORCEDISABLED, &off, sizeof off);
      DwmSetWindowAttribute(pane_, 33 /* DWMWA_WINDOW_CORNER_PREFERENCE */, &round, sizeof round);
      SetWindowPos(pane_, nullptr, 0, 0, 0, 0, kStill | SWP_NOZORDER | SWP_FRAMECHANGED);
      SendMessageW(pane_, WM_NCACTIVATE, TRUE, 0);
      themed(dark_), unseen(unseen_);
    }
  }
  own(front_, kind_.empty() || !pane_ ? root_ : pane_);
  if (kind_.empty() && pane_) DestroyWindow(pane_);
  SetWindowPos(front_, HWND_TOPMOST, 0, 0, 0, 0, kStill);
}

void Behind::material(const std::string &kind, const Json &at, bool dark) {
  at_ = at, dark_ = dark;
  if (kind != kind_ || (!kind.empty() && !pane_)) {
    kind_ = kind;
    owners();
    const int type = kind == "acrylic" ? 3 : 2; // DWMSBT_TRANSIENTWINDOW, DWMSBT_MAINWINDOW
    if (pane_) DwmSetWindowAttribute(pane_, 38 /* DWMWA_SYSTEMBACKDROP_TYPE */, &type, sizeof type);
  }
  moved(shown_);
}

void Behind::taskbar(bool on) {
  if (on == taskbar_) return;
  taskbar_ = on, tries_ = 0;
  if (!root_) owners();
  belong();
}

void Behind::belong() {
  if (!root_) return;
  const HWND bar = taskbar_ ? barOf(front_) : nullptr;
  if (bar != bar_ || (bar && GetWindow(root_, GW_OWNER) != bar)) {
    own(root_, bar);
    bar_ = GetWindow(root_, GW_OWNER) == bar ? bar : nullptr;
    SetWindowPos(front_, HWND_TOPMOST, 0, 0, 0, 0, kStill);
    moved(shown_);
  }
  if (taskbar_ && !bar_ && tries_ < int(std::size(kAgainMs))) SetTimer(root_, kAgain, kAgainMs[tries_++], nullptr);
}

void Behind::moved(bool shown) {
  shown_ = shown;
  if (taskbar_ && bar_ && barOf(front_) != bar_) { // on another display now
    bar_ = nullptr, tries_ = 0;
    return belong();
  }
  if (!pane_) return;
  if (!shown || at_.kind() != Json::Object) return void(ShowWindow(pane_, SW_HIDE));
  RECT f;
  GetWindowRect(front_, &f);
  const double scale = GetDpiForWindow(front_) / 96.0;
  const auto px = [scale](double v) { return int(std::lround(v * scale)); };
  const int l = px(at_["x"].num()), t = px(at_["y"].num()), r = px(at_["x"].num() + at_["width"].num()), b = px(at_["y"].num() + at_["height"].num());
  SetWindowPos(pane_, front_, f.left + l, f.top + t, std::max(1, r - l), std::max(1, b - t), SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_SHOWWINDOW); // right behind it
}

void Behind::themed(bool dark) {
  dark_ = dark;
  const BOOL on = dark;
  if (pane_) DwmSetWindowAttribute(pane_, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &on, sizeof on);
}
void Behind::unseen(bool on) {
  unseen_ = on;
  if (pane_) SetWindowDisplayAffinity(pane_, on ? 0x11 /* WDA_EXCLUDEFROMCAPTURE */ : WDA_NONE);
}

} // namespace td
