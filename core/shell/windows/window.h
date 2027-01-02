// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// One window with a page in it: node/electron.js's BrowserWindow.
#pragma once
#include "behind.h"
#include "drawn.h"
#include "shell.h"
#include <WebView2.h>

namespace td {

class Window {
public:
  Window(Shell &s, const Json &o);
  ~Window();
  Window(const Window &) = delete;

  void on(const std::string &op, const Json &m, Json &out);
  HWND hwnd() const { return win_; }
  Json told() const; // {id, shown, focusable, bounds, focused, min, …}
  void themed();
  void covered(); // after shell_.hidden changed
  static void closeBrowser(); // before the program ends

private:
  static LRESULT CALLBACK proc(HWND w, UINT m, WPARAM a, LPARAM b);
  LRESULT said(UINT m, WPARAM a, LPARAM b);
  LRESULT hit(LPARAM at) const;

  void set(const std::string &k, const Json &v);
  void place(const Rect &r, bool move, bool size);
  RECT outer(const Rect &r) const;   // the whole window in pixels for these bounds
  int border(double scale) const;    // the edge it's resized by, outside what's seen of it
  void show(bool on, bool focus);
  void state();
  void style(LONG_PTR on, LONG_PTR off, bool ex);
  void layered();
  void shapes();
  void taskbar();
  void lower();
  void fullscreen(bool on);
  void fit();
  void visible();

  // The page. The web view takes a moment to be there: what's asked of it before waits.
  void make();
  void made(ICoreWebView2Controller *c);
  void shut();
  void again(HRESULT why);
  void ready();
  void web(std::function<void()> fn);
  void message(const std::string &s);
  void load(const char *at, const std::string &url, const std::string &why = "");
  void eval(const Json &m);
  void devtools(const wchar_t *method, const Json &args, std::function<void(bool ok, const Json &r)> fn);
  void js(const std::string &code);
  void drag(const Json &m);

  Shell &shell_;
  const Json made_; // what it was made with
  const int id_;
  const std::string token_;
  HWND win_ = nullptr;
  ComPtr<ICoreWebView2Controller> ctl_;
  ComPtr<ICoreWebView2> web_;
  std::vector<std::function<void()>> waiting_, refuse_;
  bool ready_ = false, none_ = false; // none: this computer has no WebView2
  bool transparent_ = false, framed_ = true, thick_ = true, resizable_ = true, shown_ = false, hid_ = false, plugin_ = false, throttle_ = true;
  bool protect_ = false, own_ = false, through_ = false, skip_ = false, max_ = false, min_ = false, full_ = false, focused_ = false, placing_ = false;
  RECT drag_{}; // where it was when its frame was taken
  int tries_ = 0;
  HRESULT why_ = S_OK;
  std::string url_; // what the engine loads
  UINT64 nav_ = 0; // the load that counts
  Rect at_;
  double aspect_ = 0, opacity_ = 1;
  int minW_ = 0, minH_ = 0, maxW_ = 0, maxH_ = 0;
  std::vector<Rect> shape_;
  std::unique_ptr<Behind> behind_; // a plugin's
  std::unique_ptr<Drawn> drawn_;   // no page: a plugin draws it
  bool low_ = false;               // on the desktop, under every window
  WINDOWPLACEMENT before_{}; // full screen
  LONG_PTR beforeStyle_ = 0;
  std::string last_; // the state the engine knows
  Json now_;         // the same, as it is
  int within_ = 0;   // the window it lies in, over the page there
  bool may_ = false, filled_ = false; // a plugin's page may fill the screen; what of the page does
  COLORREF back_ = 0xffffff;
  HICON big_ = nullptr, small_ = nullptr;
  std::shared_ptr<bool> alive_ = std::make_shared<bool>(true);
};

} // namespace td
