// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "plugin.h"
#include "shelfwindow.h"
#include "window.h"
#include <algorithm>
#include <cmath>
#include <dwmapi.h>
#include <propsys.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <shlwapi.h>
#include <thread>
#include <windowsx.h>

namespace td {
namespace {

// Something WebView2 calls: I is one of its handlers, A what it's called with.
template <class I, class... A> class Call final : public I {
public:
  explicit Call(std::function<void(A...)> fn) : fn_(std::move(fn)) {}
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **to) override {
    if (!to) return E_POINTER;
    if (id != __uuidof(IUnknown) && id != __uuidof(I)) return *to = nullptr, E_NOINTERFACE;
    AddRef();
    return *to = static_cast<I *>(this), S_OK;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return ULONG(InterlockedIncrement(&n_)); }
  ULONG STDMETHODCALLTYPE Release() override {
    const LONG n = InterlockedDecrement(&n_);
    if (!n) delete this;
    return ULONG(n);
  }
  HRESULT STDMETHODCALLTYPE Invoke(A... a) override { return fn_(a...), S_OK; }

private:
  ~Call() = default;
  LONG n_ = 0;
  const std::function<void(A...)> fn_;
};
template <class I, class... A, class F> ComPtr<I> call(F fn) { return ComPtr<I>(new Call<I, A...>(std::move(fn))); }

struct Text { // one Windows allocates for us
  wchar_t *s = nullptr;
  ~Text() { CoTaskMemFree(s); }
  wchar_t **operator&() { return &s; }
  std::string str() const { return s ? narrow(s) : ""; }
};

HRESULT give(LPWSTR *v, const wchar_t *s) {
  const size_t n = (wcslen(s) + 1) * sizeof(wchar_t);
  if (!(*v = static_cast<wchar_t *>(CoTaskMemAlloc(n)))) return E_OUTOFMEMORY;
  return memcpy(*v, s, n), S_OK;
}

// What a plugin streams to its page (td-stream://<plugin>/…): an address of our own, that made() answers.
class Scheme final : public ICoreWebView2CustomSchemeRegistration {
public:
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **to) override {
    if (!to) return E_POINTER;
    if (id != __uuidof(IUnknown) && id != __uuidof(ICoreWebView2CustomSchemeRegistration)) return *to = nullptr, E_NOINTERFACE;
    return *to = static_cast<ICoreWebView2CustomSchemeRegistration *>(this), S_OK;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return 1; } // a static one
  ULONG STDMETHODCALLTYPE Release() override { return 1; }
  HRESULT STDMETHODCALLTYPE get_SchemeName(LPWSTR *v) override { return give(v, L"td-stream"); }
  HRESULT STDMETHODCALLTYPE get_TreatAsSecure(BOOL *v) override { return *v = TRUE, S_OK; }
  HRESULT STDMETHODCALLTYPE put_TreatAsSecure(BOOL) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE GetAllowedOrigins(UINT32 *n, LPWSTR **l) override { return *n = 0, *l = nullptr, S_OK; } // pictures only, as today
  HRESULT STDMETHODCALLTYPE SetAllowedOrigins(UINT32, LPCWSTR *) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE get_HasAuthorityComponent(BOOL *v) override { return *v = TRUE, S_OK; }
  HRESULT STDMETHODCALLTYPE put_HasAuthorityComponent(BOOL) override { return S_OK; }
};

// Where the browser keeps its things. One that won't start there (the folder is another browser's, started as administrator or with other
// options, or it's spoilt) gets the next: a second folder, and last a new one of its own with hardly any options. 0: as always.
constexpr int kPlaces = 3;
int gPlace = 0;
HRESULT gWhy = S_OK; // why the last one didn't

class Options final : public ICoreWebView2EnvironmentOptions, public ICoreWebView2EnvironmentOptions4 {
public:
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **to) override {
    if (!to) return E_POINTER;
    if (id == __uuidof(ICoreWebView2EnvironmentOptions4)) return *to = static_cast<ICoreWebView2EnvironmentOptions4 *>(this), S_OK;
    if (id != __uuidof(IUnknown) && id != __uuidof(ICoreWebView2EnvironmentOptions)) return *to = nullptr, E_NOINTERFACE;
    return *to = static_cast<ICoreWebView2EnvironmentOptions *>(this), S_OK;
  }
  HRESULT STDMETHODCALLTYPE GetCustomSchemeRegistrations(UINT32 *n, ICoreWebView2CustomSchemeRegistration ***l) override {
    static Scheme ours;
    if (!(*l = static_cast<ICoreWebView2CustomSchemeRegistration **>(CoTaskMemAlloc(sizeof **l)))) return E_OUTOFMEMORY;
    return **l = &ours, *n = 1, S_OK;
  }
  HRESULT STDMETHODCALLTYPE SetCustomSchemeRegistrations(UINT32, ICoreWebView2CustomSchemeRegistration **) override { return S_OK; }
  ULONG STDMETHODCALLTYPE AddRef() override { return 1; } // a static one
  ULONG STDMETHODCALLTYPE Release() override { return 1; }
  HRESULT STDMETHODCALLTYPE get_AdditionalBrowserArguments(LPWSTR *v) override {
    // The browser's name for a monitor: "Entire screen" where there's one, else they're numbered.
    const std::wstring screen = GetSystemMetrics(SM_CMONITORS) > 1 ? L"Screen 1" : L"Entire screen";
    if (gPlace == kPlaces - 1) return give(v, L"--allow-file-access-from-files --autoplay-policy=no-user-gesture-required --disable-gpu --no-first-run");
    // As Electron has them: a page of ours that isn't seen goes on, sound starts by itself, and file: pages read their folder.
    return give(v, (L"--disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows "
                   L"--autoplay-policy=no-user-gesture-required --allow-file-access-from-files --disable-features=msSmartScreenProtection,CalculateNativeWinOcclusion,msWebOOUI,msPdfOOUI,GetDisplayMediaRequiresUserActivation,WebRtcHideLocalIpsWithMdns "
                   // A page of ours that captures the screen has the person's word already, in TwinDesk; plugins' get no capture (made()).
                   L"--auto-select-desktop-capture-source=\"" + screen + L"\" --force-fieldtrials=WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/WebRTC-FlexFEC-03/Enabled/WebRTC-FlexFEC-03-Advertised/Enabled/ "
                   L"--disable-background-networking --disable-component-update --no-first-run").c_str());
  }
  HRESULT STDMETHODCALLTYPE put_AdditionalBrowserArguments(LPCWSTR) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE get_Language(LPWSTR *v) override { return give(v, L"en-US"); } // the browser's own words, which the source above is one of
  HRESULT STDMETHODCALLTYPE put_Language(LPCWSTR) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE get_TargetCompatibleBrowserVersion(LPWSTR *v) override { return give(v, L"100.0.1185.39"); }
  HRESULT STDMETHODCALLTYPE put_TargetCompatibleBrowserVersion(LPCWSTR) override { return S_OK; }
  HRESULT STDMETHODCALLTYPE get_AllowSingleSignOnUsingOSPrimaryAccount(BOOL *v) override { return *v = FALSE, S_OK; }
  HRESULT STDMETHODCALLTYPE put_AllowSingleSignOnUsingOSPrimaryAccount(BOOL) override { return S_OK; }
};

// The web views' browser: one for all windows, there from the first one on.
ComPtr<ICoreWebView2Environment> gBrowser;
bool gAsked = false;
std::vector<std::function<void()>> gWaiting;

void nobody() { // no window of ours can show its page: said once, with what Windows says of it
  static bool told = false;
  if (std::exchange(told, true) || GetEnvironmentVariableW(L"TWINDESK_SHELL_QUIET", nullptr, 0)) return;
  std::thread([why = gWhy] {
    wchar_t t[400];
    swprintf(t, 400, L"TwinDesk couldn't start Microsoft Edge WebView2, which shows its window (%08lx). Restarting the computer may help. Windows 11 has WebView2; for Windows 10 it's free from Microsoft.", static_cast<unsigned long>(why));
    MessageBoxW(nullptr, t, L"TwinDesk", MB_ICONERROR);
  }).detach();
}

void ask(Shell &shell);

void started(Shell &shell, int place, ICoreWebView2Environment *e, HRESULT r) {
  gBrowser = e, gAsked = false;
  if (!e) {
    fprintf(stderr, "[shell] WebView2 didn't start (%08lx), place %d\n", static_cast<unsigned long>(r), place);
    gWhy = r;
    if (gPlace == place && place + 1 < kPlaces) ++gPlace;
    if (gPlace != place) return ask(shell);
    nobody();
  }
  const auto l = std::move(gWaiting);
  gWaiting.clear();
  for (const auto &fn : l) fn();
}

void ask(Shell &shell) {
  gAsked = true;
  std::string dir = shell.dataDir;
  if (dir.empty()) {
    Text t;
    SHGetKnownFolderPath(FOLDERID_RoamingAppData, 0, nullptr, &t);
    dir = t.str() + "\\" + shell.name;
  }
  dir += "\\WebView";
  if (gPlace == 1) dir += " 2";
  if (gPlace == 2) {
    wchar_t t[MAX_PATH + 1] = L"";
    GetTempPathW(MAX_PATH, t);
    dir = narrow(t) + "TwinDesk WebView " + std::to_string(GetCurrentProcessId());
  }
  SHCreateDirectoryExW(nullptr, wide(dir).c_str(), nullptr);
  static Options options;
  const HRESULT r = CreateCoreWebView2EnvironmentWithOptions(nullptr, wide(dir).c_str(), &options, call<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler, HRESULT, ICoreWebView2Environment *>([&shell, place = gPlace](HRESULT r, ICoreWebView2Environment *e) { started(shell, place, e, r); }).Get());
  if (FAILED(r)) shell.post([&shell, place = gPlace, r] { started(shell, place, nullptr, r); });
}

void browser(Shell &shell, std::function<void()> then) {
  if (gBrowser) return then();
  gWaiting.push_back(std::move(then));
  if (!gAsked) ask(shell);
}

COLORREF colour(const std::string &s, BYTE *alpha = nullptr) { // #rrggbb, #rgb, or Electron's #aarrggbb
  if (alpha) *alpha = 255;
  if (s.empty() || s[0] != '#') return 0xffffff;
  std::string h = s.substr(1);
  if (h.size() == 3) h = {h[0], h[0], h[1], h[1], h[2], h[2]};
  if (h.size() == 8 && alpha) *alpha = BYTE(strtoul(h.substr(0, 2).c_str(), nullptr, 16));
  if (h.size() == 8) h.erase(0, 2);
  const unsigned long v = strtoul(h.c_str(), nullptr, 16);
  return RGB(v >> 16 & 255, v >> 8 & 255, v & 255);
}

std::string before(const std::string &s, char c) { return s.substr(0, s.find(c)); }

constexpr wchar_t kClass[] = L"TwinDeskWindow";
constexpr UINT_PTR kAgain = 1;

} // namespace

void Window::closeBrowser() { gBrowser.Reset(), gWaiting.clear(); }

// ---- the window ----

Window::Window(Shell &s, const Json &o) : shell_(s), made_(o), id_(o["id"].i()), token_(o["token"].s()) {
  static const bool once = [] {
    WNDCLASSEXW c{};
    c.cbSize = sizeof c, c.style = CS_HREDRAW | CS_VREDRAW | CS_DBLCLKS, c.lpfnWndProc = proc, c.hInstance = GetModuleHandleW(nullptr);
    c.hCursor = LoadCursorW(nullptr, IDC_ARROW), c.lpszClassName = kClass;
    return RegisterClassExW(&c) != 0;
  }();
  (void)once;
  const HWND in = o["within"].i() ? shell_.hwnd(o["within"]) : nullptr;
  within_ = o["within"].i();
  transparent_ = o["transparent"].yes(), resizable_ = o["resizable"].yes() && !within_, framed_ = o["frame"].yes() && !within_;
  thick_ = !within_ && (framed_ || !transparent_), may_ = o["full"].yes();
  plugin_ = o["partition"].s().rfind("plugin-", 0) == 0, throttle_ = o["throttle"].yes();
  back_ = colour(o["background"].s());
  minW_ = o["min"].at(0).i(), minH_ = o["min"].at(1).i(), maxW_ = o["max"].at(0).i(), maxH_ = o["max"].at(1).i();
  at_ = {o["x"].i(), o["y"].i(), std::max(1, o["width"].i()), std::max(1, o["height"].i())};
  skip_ = o["skipTaskbar"].yes();
  if (within_) { // over the page of another
    if (in) win_ = CreateWindowExW(0, kClass, L"", WS_CHILD | WS_CLIPSIBLINGS | WS_CLIPCHILDREN, 0, 0, 1, 1, in, nullptr, GetModuleHandleW(nullptr), this);
    if (win_) place(at_, true, true), make();
    else none_ = true;
    return;
  }

  // Without the system's frame it's still an ordinary window (it snaps, has a shadow and edges): said() takes the title bar off.
  DWORD style = thick_ ? WS_CAPTION | WS_SYSMENU | WS_THICKFRAME : WS_POPUP;
  if (thick_ && o["minimizable"].yes()) style |= WS_MINIMIZEBOX;
  if (thick_ && resizable_ && o["maximizable"].yes()) style |= WS_MAXIMIZEBOX;
  if (framed_ && !resizable_) style &= ~DWORD(WS_THICKFRAME);
  DWORD ex = 0;
  if (o["top"].yes()) ex |= WS_EX_TOPMOST;
  if (!o["focusable"].yes()) ex |= WS_EX_NOACTIVATE;
  if (o["type"].is("toolbar") || (skip_ && !thick_)) ex |= WS_EX_TOOLWINDOW;
  placing_ = true;
  win_ = CreateWindowExW(ex, kClass, wide(o["title"].s()).c_str(), style | WS_CLIPCHILDREN, 0, 0, 1, 1, shell_.hwnd(o["parent"]), nullptr, GetModuleHandleW(nullptr), this);
  covered();
  if (o["contentSize"].yes() && framed_) {
    const double scale = screenFor(at_).scale;
    RECT r{0, 0, 0, 0};
    AdjustWindowRectExForDpi(&r, style, FALSE, ex, UINT(std::lround(96 * scale)));
    at_.width += int(std::lround((r.right - r.left) / scale)), at_.height += int(std::lround((r.bottom - r.top) / scale));
  }
  place(at_, true, true);
  if (transparent_) {
    // What isn't drawn shows what's behind.
    const HRGN none = CreateRectRgn(0, 0, -1, -1);
    const DWM_BLURBEHIND b{DWM_BB_ENABLE | DWM_BB_BLURREGION, TRUE, none, FALSE};
    DwmEnableBlurBehindWindow(win_, &b);
    DeleteObject(none);
  }
  if (o["icon"]) set("icon", o["icon"]);
  themed();
  if (o["draw"].yes()) none_ = true, drawn_ = std::make_unique<Drawn>(win_, [this](Json m) { m.set("e", "draw"), m.set("id", id_), shell_.event(std::move(m)); });
  else make();
}

Window::~Window() {
  *alive_ = false;
  drawn_.reset();
  waiting_.clear();
  if (ctl_) ctl_->Close();
  web_.Reset(), ctl_.Reset();
  behind_.reset();
  if (win_) SetWindowLongPtrW(win_, GWLP_USERDATA, 0), DestroyWindow(win_);
  if (big_) DestroyIcon(big_);
  if (small_) DestroyIcon(small_);
}

LRESULT CALLBACK Window::proc(HWND w, UINT m, WPARAM a, LPARAM b) {
  if (m == WM_NCCREATE) {
    auto *self = static_cast<Window *>(reinterpret_cast<CREATESTRUCTW *>(b)->lpCreateParams);
    self->win_ = w;
    SetWindowLongPtrW(w, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
  }
  auto *self = reinterpret_cast<Window *>(GetWindowLongPtrW(w, GWLP_USERDATA));
  return self ? self->said(m, a, b) : DefWindowProcW(w, m, a, b);
}

int Window::border(double scale) const {
  const UINT dpi = UINT(std::lround(96 * scale));
  return GetSystemMetricsForDpi(SM_CXSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
}
RECT Window::outer(const Rect &r) const {
  RECT p = toPixels(r);
  if (thick_ && !framed_) {
    const int b = border(screenFor(r).scale);
    p.left -= b, p.right += b, p.bottom += b;
  }
  return p;
}
void Window::place(const Rect &r, bool move, bool size) {
  at_ = r;
  if (within_) { // in that page's points
    const double scale = GetDpiForWindow(win_) / 96.0;
    const auto px = [scale](int v) { return int(std::lround(v * scale)); };
    SetWindowPos(win_, HWND_TOP, px(r.x), px(r.y), px(r.x + r.width) - px(r.x), px(r.y + r.height) - px(r.y), SWP_NOACTIVATE);
    return;
  }
  const RECT p = outer(r);
  placing_ = true; // its size is ours to say, on a display with another scale too
  SetWindowPos(win_, nullptr, p.left, p.top, p.right - p.left, p.bottom - p.top, SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | (move ? 0 : SWP_NOMOVE) | (size ? 0 : SWP_NOSIZE));
  placing_ = false;
  shapes();
  if (low_) lower();
  if (behind_) behind_->moved(shown_);
}

// Where the page doesn't reach: the edges beside it. The title bar is the page's.
LRESULT Window::hit(LPARAM at) const {
  const POINT p{GET_X_LPARAM(at), GET_Y_LPARAM(at)};
  RECT c;
  GetClientRect(win_, &c);
  MapWindowPoints(win_, nullptr, reinterpret_cast<POINT *>(&c), 2);
  if (PtInRect(&c, p)) return HTCLIENT;
  if (!resizable_ || max_ || full_) return HTBORDER;
  const int corner = border(screenAt(p).scale) * 2;
  const bool left = p.x < c.left, right = p.x >= c.right, bottom = p.y >= c.bottom, up = p.y < c.top + corner, down = p.y >= c.bottom - corner;
  if (bottom) return p.x < c.left + corner ? HTBOTTOMLEFT : p.x >= c.right - corner ? HTBOTTOMRIGHT : HTBOTTOM;
  if (left) return up ? HTTOPLEFT : down ? HTBOTTOMLEFT : HTLEFT;
  if (right) return up ? HTTOPRIGHT : down ? HTBOTTOMRIGHT : HTRIGHT;
  return HTTOP;
}

LRESULT Window::said(UINT m, WPARAM a, LPARAM b) {
  if (LRESULT r; drawn_ && drawn_->said(m, a, b, r)) return r;
  switch (m) {
  case WM_NCCALCSIZE:
    if (framed_ || !a) break;
    if (!thick_ || full_) return 0;
    {
      RECT &r = reinterpret_cast<NCCALCSIZE_PARAMS *>(b)->rgrc[0];
      const LONG top = r.top;
      DefWindowProcW(win_, m, a, b);
      r.top = top + (IsZoomed(win_) ? border(GetDpiForWindow(win_) / 96.0) : 0); // the whole of a maximized one is on the screen
      return 0;
    }
  case WM_NCHITTEST:
    if (framed_ && resizable_) break;
    if (!framed_) return hit(b);
    {
      const LRESULT r = DefWindowProcW(win_, m, a, b);
      return r >= HTLEFT && r <= HTBOTTOMRIGHT ? HTBORDER : r;
    }
  case WM_ERASEBKGND: {
    RECT r;
    GetClientRect(win_, &r);
    const HBRUSH h = transparent_ ? static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)) : CreateSolidBrush(back_);
    FillRect(reinterpret_cast<HDC>(a), &r, h);
    if (!transparent_) DeleteObject(h);
    return 1;
  }
  case WM_GETMINMAXINFO: {
    auto *i = reinterpret_cast<MINMAXINFO *>(b);
    if (placing_ || !resizable_) { // ours to say
      i->ptMinTrackSize = {1, 1};
      i->ptMaxTrackSize = {32767, 32767};
      return 0;
    }
    const double scale = GetDpiForWindow(win_) / 96.0;
    const int e = thick_ && !framed_ ? border(scale) : 0;
    if (minW_) i->ptMinTrackSize.x = LONG(std::lround(minW_ * scale)) + 2 * e;
    if (minH_) i->ptMinTrackSize.y = LONG(std::lround(minH_ * scale)) + e;
    if (maxW_) i->ptMaxTrackSize.x = LONG(std::lround(maxW_ * scale)) + 2 * e;
    if (maxH_) i->ptMaxTrackSize.y = LONG(std::lround(maxH_ * scale)) + e;
    return 0;
  }
  case WM_SIZING:
    if (aspect_ > 0) {
      RECT &r = *reinterpret_cast<RECT *>(b);
      const int e = thick_ && !framed_ ? border(GetDpiForWindow(win_) / 96.0) : 0;
      const LONG w = r.right - r.left - 2 * e, h = r.bottom - r.top - e;
      if (a == WMSZ_TOP || a == WMSZ_BOTTOM) r.right = r.left + LONG(std::lround(h * aspect_)) + 2 * e;
      else if (a == WMSZ_TOPLEFT || a == WMSZ_TOPRIGHT) r.top = r.bottom - e - LONG(std::lround(w / aspect_));
      else r.bottom = r.top + e + LONG(std::lround(w / aspect_));
      return TRUE;
    }
    break;
  case WM_ENTERSIZEMOVE:
    GetWindowRect(win_, &drag_);
    break;
  case WM_EXITSIZEMOVE: { // let go of: a window that keeps a shape settles now
    RECT r;
    GetWindowRect(win_, &r);
    if (r.right - r.left != drag_.right - drag_.left || r.bottom - r.top != drag_.bottom - drag_.top) shell_.event({{"e", "resized"}, {"id", id_}});
    break;
  }
  case WM_SIZE:
    min_ = a == SIZE_MINIMIZED, max_ = a == SIZE_MAXIMIZED;
    fit(), visible();
    break; // WM_WINDOWPOSCHANGED says the state
  case WM_WINDOWPOSCHANGED: {
    const LRESULT r = DefWindowProcW(win_, m, a, b);
    if (ctl_) ctl_->NotifyParentWindowPositionChanged();
    if (!within_) for (const auto &[n, w] : shell_.windows) if (w && w->within_ == id_ && w->ctl_) w->ctl_->NotifyParentWindowPositionChanged();
    if (!placing_) state();
    return r;
  }
  case WM_DPICHANGED: // dragged onto a display with another scale
    if (!placing_) {
      const RECT &r = *reinterpret_cast<RECT *>(b);
      SetWindowPos(win_, nullptr, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE);
    }
    return 0;
  case WM_DPICHANGED_AFTERPARENT: // the window it lies in was
    if (within_) place(at_, true, true);
    return 0;
  case WM_ACTIVATE:
    focused_ = LOWORD(a) != WA_INACTIVE;
    state();
    break;
  case WM_SETFOCUS:
    if (ctl_) ctl_->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    return 0;
  case WM_MOUSEACTIVATE:
    if (GetWindowLongPtrW(win_, GWL_EXSTYLE) & WS_EX_NOACTIVATE) return MA_NOACTIVATE;
    break;
  case WM_TIMER:
    if (a != kAgain) break;
    KillTimer(win_, kAgain);
    return gBrowser.Reset(), make(), 0;
  case WM_CLOSE: return shell_.event({{"e", "close"}, {"id", id_}}), 0; // the engine closes it, or not
  case WM_NCDESTROY: {
    const HWND w = win_;
    win_ = nullptr;
    SetWindowLongPtrW(w, GWLP_USERDATA, 0);
    if (behind_) shell_.event({{"e", "close"}, {"id", id_}}); // it belonged to the taskbar, and went with it
    return DefWindowProcW(w, m, a, b);
  }
  }
  return DefWindowProcW(win_, m, a, b);
}

Json Window::told() const {
  Json m = now_ ? now_ : Json{{"id", id_}};
  m.set("shown", shown_), m.set("focusable", !(GetWindowLongPtrW(win_, GWL_EXSTYLE) & WS_EX_NOACTIVATE));
  return m;
}

void Window::state() {
  if (!win_ || !shown_ || within_) return;
  RECT o, c;
  GetWindowRect(win_, &o);
  GetClientRect(win_, &c);
  MapWindowPoints(win_, nullptr, reinterpret_cast<POINT *>(&c), 2);
  if (!framed_) o = c;
  const Rect f = min_ ? at_ : toPoints(o), in = min_ ? at_ : toPoints(c);
  const Json m{{"e", "state"}, {"id", id_}, {"bounds", json(f)}, {"inset", json({in.x - f.x, in.y - f.y, f.width - in.width, f.height - in.height})},
               {"focused", focused_}, {"max", max_}, {"min", min_}, {"full", full_}};
  now_ = m;
  std::string s = m.text();
  if (s == last_) return;
  last_ = std::move(s);
  if (!max_ && !min_ && !full_) at_ = f;
  shell_.event(m);
}

void Window::show(bool on, bool focus) {
  if (within_) {
    shown_ = on, hid_ = !on;
    if (on) place(at_, true, true);
    ShowWindow(win_, on ? SW_SHOWNA : SW_HIDE);
    return visible();
  }
  if (!on) {
    shown_ = false, hid_ = true, last_.clear();
    ShowWindow(win_, SW_HIDE);
    if (behind_) behind_->moved(false);
    return visible();
  }
  if (!shown_) {
    shown_ = true;
    visible();
    ShowWindow(win_, focus ? SW_SHOW : SW_SHOWNA);
    if (skip_) taskbar();
    if (low_) lower();
    if (behind_) behind_->moved(true);
  }
  if (focus) SetForegroundWindow(win_), SetFocus(win_);
  state();
}

void Window::style(LONG_PTR on, LONG_PTR off, bool ex) {
  const int which = ex ? GWL_EXSTYLE : GWL_STYLE;
  const LONG_PTR was = GetWindowLongPtrW(win_, which), now = (was | on) & ~off;
  if (now == was) return;
  SetWindowLongPtrW(win_, which, now);
  SetWindowPos(win_, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_FRAMECHANGED);
}
// The mouse goes through it, or it's see-through as a whole.
void Window::layered() {
  const bool need = through_ || opacity_ < 1;
  style((need ? WS_EX_LAYERED : 0) | (through_ ? WS_EX_TRANSPARENT : 0), (need ? 0 : WS_EX_LAYERED) | (through_ ? 0 : WS_EX_TRANSPARENT), true);
  if (need) SetLayeredWindowAttributes(win_, 0, BYTE(std::lround(255 * std::clamp(opacity_, 0.0, 1.0))), LWA_ALPHA);
}
void Window::shapes() {
  if (shape_.empty()) return;
  const double scale = GetDpiForWindow(win_) / 96.0;
  const int e = thick_ && !framed_ ? border(scale) : 0;
  const HRGN all = CreateRectRgn(0, 0, 0, 0);
  for (const Rect &r : shape_) {
    const HRGN one = CreateRectRgn(e + int(std::floor(r.x * scale)), int(std::floor(r.y * scale)), e + int(std::ceil((r.x + r.width) * scale)), int(std::ceil((r.y + r.height) * scale)));
    CombineRgn(all, all, one, RGN_OR);
    DeleteObject(one);
  }
  SetWindowRgn(win_, all, TRUE); // the window's now
}
// Just above the window with the desktop's icons (Progman, or a WorkerW): under every other one.
void Window::lower() {
  static HWND desk = nullptr;
  if (!desk || !FindWindowExW(desk, nullptr, L"SHELLDLL_DefView", nullptr)) {
    desk = nullptr;
    EnumWindows([](HWND w, LPARAM to) -> BOOL { return FindWindowExW(w, nullptr, L"SHELLDLL_DefView", nullptr) ? (*reinterpret_cast<HWND *>(to) = w, FALSE) : TRUE; }, reinterpret_cast<LPARAM>(&desk));
  }
  HWND over = desk ? GetWindow(desk, GW_HWNDPREV) : HWND_BOTTOM;
  if (over == win_) return;
  if (!over || (desk && GetWindowLongPtrW(over, GWL_EXSTYLE) & WS_EX_TOPMOST)) over = HWND_TOP; // after one that's on top it would be too; then the desktop is the only ordinary one
  SetWindowPos(win_, over, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
}
void Window::taskbar() {
  ComPtr<ITaskbarList> t;
  if (FAILED(CoCreateInstance(CLSID_TaskbarList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&t))) || FAILED(t->HrInit())) return;
  skip_ ? t->DeleteTab(win_) : t->AddTab(win_);
}
void Window::fullscreen(bool on) {
  if (on == full_) return;
  if (on) {
    before_.length = sizeof before_;
    GetWindowPlacement(win_, &before_);
    beforeStyle_ = GetWindowLongPtrW(win_, GWL_STYLE);
    MONITORINFO i{};
    i.cbSize = sizeof i;
    GetMonitorInfoW(MonitorFromWindow(win_, MONITOR_DEFAULTTONEAREST), &i);
    full_ = true, placing_ = true;
    SetWindowLongPtrW(win_, GWL_STYLE, (beforeStyle_ & ~LONG_PTR(WS_CAPTION | WS_THICKFRAME | WS_MAXIMIZE)) | WS_POPUP);
    SetWindowPos(win_, nullptr, i.rcMonitor.left, i.rcMonitor.top, i.rcMonitor.right - i.rcMonitor.left, i.rcMonitor.bottom - i.rcMonitor.top, SWP_NOZORDER | SWP_FRAMECHANGED | SWP_NOOWNERZORDER | SWP_NOACTIVATE);
  } else {
    if (ready_ && std::exchange(filled_, false)) js("document.fullscreenElement&&document.exitFullscreen()");
    full_ = false, placing_ = true;
    SetWindowLongPtrW(win_, GWL_STYLE, (beforeStyle_ & ~LONG_PTR(WS_VISIBLE)) | (shown_ ? WS_VISIBLE : 0));
    if (!shown_) before_.showCmd = SW_HIDE;
    SetWindowPlacement(win_, &before_);
    SetWindowPos(win_, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED | SWP_NOOWNERZORDER | SWP_NOACTIVATE);
  }
  placing_ = false;
  fit(), state();
}

// Left out of screenshots and screen shares: this one's own wish, or all of them (hideshare.js).
void Window::covered() {
  const bool off = protect_ || shell_.unseen;
  SetWindowDisplayAffinity(win_, off ? 0x11 /* WDA_EXCLUDEFROMCAPTURE */ : WDA_NONE);
  if (behind_) behind_->unseen(off);
}

void Window::themed() {
  const BOOL dark = shell_.dark();
  DwmSetWindowAttribute(win_, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &dark, sizeof dark);
  if (behind_) behind_->themed(dark);
  ComPtr<ICoreWebView2_13> w;
  ComPtr<ICoreWebView2Profile> p;
  if (web_ && SUCCEEDED(web_.As(&w)) && SUCCEEDED(w->get_Profile(&p)))
    p->put_PreferredColorScheme(shell_.how == "dark" ? COREWEBVIEW2_PREFERRED_COLOR_SCHEME_DARK : shell_.how == "light" ? COREWEBVIEW2_PREFERRED_COLOR_SCHEME_LIGHT : COREWEBVIEW2_PREFERRED_COLOR_SCHEME_AUTO);
}

void Window::set(const std::string &k, const Json &v) {
  if (within_) { // the window it lies in has the rest
    if (k == "bounds") place({v["x"].i(), v["y"].i(), std::max(1, v["width"].i()), std::max(1, v["height"].i())}, true, true);
    return;
  }
  if (k == "bounds") {
    if (max_ || full_) { // one that's moved is an ordinary one again
      if (full_) fullscreen(false);
      if (max_) ShowWindow(win_, SW_SHOWNOACTIVATE);
    }
    place({v["x"].i(), v["y"].i(), std::max(1, v["width"].i()), std::max(1, v["height"].i())}, v["move"].yes(), v["size"].yes());
    state();
  } else if (k == "title") SetWindowTextW(win_, wide(v.s()).c_str());
  else if (k == "top") SetWindowPos(win_, v["on"].yes() ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER);
  else if (k == "desktop") low_ = v.yes(), SetWindowPos(win_, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER), low_ ? lower() : void();
  else if ((k == "material" || k == "taskbar") && plugin_) {
    if (!behind_) {
      if (k == "material" ? v["kind"].s().empty() : !v.yes()) return;
      behind_ = std::make_unique<Behind>(win_);
      behind_->moved(shown_), behind_->unseen(protect_ || shell_.unseen);
    }
    k == "material" ? behind_->material(v["kind"].s(), v["at"], shell_.dark()) : behind_->taskbar(v.yes());
  }
  else if (k == "max") ShowWindow(win_, v.yes() ? SW_MAXIMIZE : SW_RESTORE);
  else if (k == "min") ShowWindow(win_, v.yes() ? SW_MINIMIZE : SW_RESTORE);
  else if (k == "full") fullscreen(v.yes());
  else if (k == "skipTaskbar") skip_ = v.yes(), taskbar();
  else if (k == "focusable") style(v.yes() ? 0 : WS_EX_NOACTIVATE, v.yes() ? WS_EX_NOACTIVATE : 0, true);
  else if (k == "resizable") {
    resizable_ = v.yes();
    const bool zoom = resizable_ && made_["maximizable"].yes();
    if (thick_) style((zoom ? WS_MAXIMIZEBOX : 0) | (framed_ && resizable_ ? WS_THICKFRAME : 0), (zoom ? 0 : WS_MAXIMIZEBOX) | (framed_ && !resizable_ ? WS_THICKFRAME : 0), false);
  } else if (k == "minSize") minW_ = v.at(0).i(), minH_ = v.at(1).i();
  else if (k == "maxSize") maxW_ = v.at(0).i(), maxH_ = v.at(1).i();
  else if (k == "aspect") aspect_ = v.num();
  else if (k == "opacity") opacity_ = v.num(1), layered();
  else if (k == "through") through_ = v["on"].yes(), layered();
  else if (k == "flash") {
    FLASHWINFO f{sizeof f, win_, DWORD(v.yes() ? FLASHW_ALL | FLASHW_TIMERNOFG : FLASHW_STOP), 0, 0};
    FlashWindowEx(&f);
  } else if (k == "parent") SetWindowLongPtrW(win_, GWLP_HWNDPARENT, reinterpret_cast<LONG_PTR>(shell_.hwnd(v)));
  else if (k == "protect") protect_ = v.yes(), covered();
  else if (k == "shape") {
    shape_.clear();
    for (const Json &r : v.list()) shape_.push_back({r["x"].i(), r["y"].i(), r["width"].i(), r["height"].i()});
    if (shape_.empty()) SetWindowRgn(win_, nullptr, TRUE);
    else shapes();
  } else if (k == "background" && !transparent_) {
    back_ = colour(v.s());
    InvalidateRect(win_, nullptr, TRUE);
    web([this] {
      ComPtr<ICoreWebView2Controller2> c;
      if (SUCCEEDED(ctl_.As(&c))) c->put_DefaultBackgroundColor({255, GetRValue(back_), GetGValue(back_), GetBValue(back_)});
    });
  } else if (k == "icon") {
    const Picture p = picture(un64(v.s()));
    if (!p) return;
    const UINT dpi = GetDpiForWindow(win_);
    const HICON big = icon(p, GetSystemMetricsForDpi(SM_CXICON, dpi)), little = icon(p, GetSystemMetricsForDpi(SM_CXSMICON, dpi));
    SendMessageW(win_, WM_SETICON, ICON_BIG, reinterpret_cast<LPARAM>(big)), SendMessageW(win_, WM_SETICON, ICON_SMALL, reinterpret_cast<LPARAM>(little));
    if (big_) DestroyIcon(big_);
    if (small_) DestroyIcon(small_);
    big_ = big, small_ = little;
  } else if (k == "details") { // a button of its own in the taskbar: {id, start, name, ico}
    ComPtr<IPropertyStore> p;
    if (FAILED(SHGetPropertyStoreForWindow(win_, IID_PPV_ARGS(&p)))) return;
    // AppUserModel's RelaunchCommand, RelaunchIconResource, RelaunchDisplayNameResource and, the last, its ID
    const std::pair<DWORD, std::wstring> all[] = {{2, wide(v["start"].s())}, {3, v["ico"].s().empty() ? L"" : wide(v["ico"].s()) + L",0"}, {4, wide(v["name"].s())}, {5, wide(v["id"].s())}};
    for (const auto &[n, text] : all) {
      if (text.empty()) continue;
      const PROPERTYKEY of{{0x9f4c2855, 0x9f79, 0x4b39, {0xa8, 0xd0, 0xe1, 0xd4, 0x2d, 0xe1, 0xd5, 0xf3}}, n};
      PROPVARIANT x{};
      x.vt = VT_LPWSTR, x.pwszVal = const_cast<wchar_t *>(text.c_str());
      p->SetValue(of, x);
    }
    p->Commit();
  } else if (k == "progress" || k == "overlay") {
    ComPtr<ITaskbarList3> t;
    if (FAILED(CoCreateInstance(CLSID_TaskbarList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&t))) || FAILED(t->HrInit())) return;
    if (k == "progress") {
      const double n = v.num(-1);
      t->SetProgressState(win_, n < 0 ? TBPF_NOPROGRESS : n > 1 ? TBPF_INDETERMINATE : TBPF_NORMAL);
      if (n >= 0 && n <= 1) t->SetProgressValue(win_, ULONGLONG(n * 1000), 1000);
    } else {
      const Picture p = picture(un64(v["icon"].s()));
      const HICON i = p ? icon(p, 16) : nullptr;
      t->SetOverlayIcon(win_, i, wide(v["text"].s()).c_str());
      if (i) DestroyIcon(i);
    }
  }
}

namespace {
std::string none() {
  char b[40];
  return snprintf(b, sizeof b, "no WebView2 (%08lx)", static_cast<unsigned long>(gWhy)), b;
}
} // namespace

void Window::on(const std::string &op, const Json &m, Json &out) {
  if (!ready_ && (op == "win.load" || op == "win.eval")) { // what to say if there's never a page
    auto no = [this, load_ = op == "win.load", url = m["url"].s(), id = m["i"]] { load_ ? (load("start", url), load("fail", url, none())) : shell_.engine->failed(id, none()); };
    if (none_) return no();
    refuse_.push_back(std::move(no));
  }
  if (op == "win.draw" || op == "win.image" || op == "win.measure") return drawn_ ? drawn_->on(op, m) : void();
  if (op == "win.js") web([this, code = m["code"].s()] { js(code); });
  else if (op == "win.set") set(m["k"].s(), m["v"]);
  else if (op == "win.load") web([this, url = m["url"].s()] {
    own_ = true, url_ = url;
    if (FAILED(web_->Navigate(wide(url).c_str()))) own_ = false, load("start", url), load("fail", url, "not an address");
  });
  else if (op == "win.reload") web([this] { own_ = true, web_->Reload(); });
  else if (op == "win.eval") web([this, m] { eval(m); });
  else if (op == "win.css") web([this, m] {
    const std::string key = Json(m["key"].s()).text();
    js("{const l=document.adoptedStyleSheets.filter(x=>x.__td!==" + key + ");" + (m["css"] ? "const s=new CSSStyleSheet();s.__td=" + key + ";s.replaceSync(" + Json(m["css"].s()).text() + ");l.push(s);" : "") + "document.adoptedStyleSheets=l}");
  });
  else if (op == "win.zoom") web([this, z = m["z"].num(1)] { ctl_->put_ZoomFactor(z); });
  else if (op == "win.mute") web([this, on = m["on"].yes()] {
    ComPtr<ICoreWebView2_8> w;
    if (SUCCEEDED(web_.As(&w))) w->put_IsMuted(on);
  });
  else if (op == "win.tools") web([this] { web_->OpenDevToolsWindow(); });
  else if (op == "win.show") show(m["on"].yes(), m["focus"].yes()), drawn_ ? drawn_->seen(shown_) : void();
  else if (op == "win.focus" && within_) SetFocus(win_);
  else if (op == "win.focus") SetForegroundWindow(win_), SetFocus(win_);
  else if (op == "win.blur") { if (GetForegroundWindow() == win_) if (const HWND next = GetNextWindow(win_, GW_HWNDNEXT)) SetForegroundWindow(next); }
  else if (op == "win.raise") SetWindowPos(win_, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
  else if (op == "win.handle") out = uint64_t(reinterpret_cast<uintptr_t>(win_));
  else if (op == "win.edit") web([this, what = m["what"].s()] {
    // As a key press that does it, which is what a page may paste with.
    devtools(L"Input.dispatchKeyEvent", Json{{"type", "rawKeyDown"}, {"commands", Json::List{what}}}, {});
    devtools(L"Input.dispatchKeyEvent", Json{{"type", "keyUp"}}, {});
  });
  else if (op == "win.drag") drag(m);
}

// ---- the page ----

void Window::web(std::function<void()> fn) {
  if (none_) return;
  if (ready_) return fn();
  waiting_.push_back(std::move(fn));
}

void Window::make() {
  browser(shell_, [this, alive = std::weak_ptr<bool>(alive_)] {
    const auto a = alive.lock();
    if (!a || !*a) return;
    if (!gBrowser) return none_ = true, ready();
    place_ = gPlace;
    const auto then = call<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler, HRESULT, ICoreWebView2Controller *>([this, alive](HRESULT r, ICoreWebView2Controller *c) {
      const auto a = alive.lock();
      if (!a || !*a) return void(c ? c->Close() : S_OK);
      if (c) return tries_ = 0, made(c);
      again(r);
    });
    // Electron's sessions: the app's own pages keep what they remember, and so does a persist: one; others forget it all.
    ComPtr<ICoreWebView2Environment10> e;
    ComPtr<ICoreWebView2ControllerOptions> o;
    if (SUCCEEDED(gBrowser.As(&e)) && SUCCEEDED(e->CreateCoreWebView2ControllerOptions(&o))) {
      std::string name = made_["partition"].s().substr(0, 60);
      o->put_IsInPrivateModeEnabled(!name.empty() && name.rfind("persist:", 0) != 0);
      for (char &x : name) if (!isalnum(static_cast<unsigned char>(x)) && x != '-') x = '_';
      if (!name.empty()) o->put_ProfileName(wide(name).c_str());
      if (SUCCEEDED(e->CreateCoreWebView2ControllerWithOptions(win_, o.Get(), then.Get()))) return;
    }
    const HRESULT r = gBrowser->CreateCoreWebView2Controller(win_, then.Get());
    if (FAILED(r)) again(r);
  });
}

// The browser ends when its last page has gone, and may just have been doing so: another one, soon.
void Window::again(HRESULT why) {
  if (!win_) return; // its parent took it along
  fprintf(stderr, "[shell] a page didn't start (%08lx)\n", static_cast<unsigned long>(why));
  gWhy = why;
  if (place_ != gPlace) tries_ = 0; // another window of ours went on already
  else if (++tries_ > 6) { // not just ending, then
    if (gPlace + 1 >= kPlaces) return nobody(), none_ = true, ready();
    ++gPlace, tries_ = 0;
  }
  SetTimer(win_, kAgain, UINT(40 * (tries_ + 1)), nullptr);
}

void Window::made(ICoreWebView2Controller *c) {
  ctl_ = c;
  c->get_CoreWebView2(&web_);
  ComPtr<ICoreWebView2Controller2> c2;
  if (SUCCEEDED(ctl_.As(&c2))) c2->put_DefaultBackgroundColor(transparent_ ? COREWEBVIEW2_COLOR{0, 0, 0, 0} : COREWEBVIEW2_COLOR{255, GetRValue(back_), GetGValue(back_), GetBValue(back_)});
  ComPtr<ICoreWebView2Settings> s;
  web_->get_Settings(&s);
  const BOOL dev = GetEnvironmentVariableW(L"TWINDESK_SHELL_LOG", nullptr, 0) != 0;
  s->put_AreDefaultContextMenusEnabled(FALSE), s->put_AreDevToolsEnabled(dev), s->put_AreHostObjectsAllowed(FALSE);
  s->put_IsStatusBarEnabled(FALSE), s->put_IsZoomControlEnabled(FALSE), s->put_IsBuiltInErrorPageEnabled(FALSE);
  if (ComPtr<ICoreWebView2Settings3> x; SUCCEEDED(s.As(&x))) x->put_AreBrowserAcceleratorKeysEnabled(FALSE);
  if (ComPtr<ICoreWebView2Settings4> x; SUCCEEDED(s.As(&x))) x->put_IsPasswordAutosaveEnabled(FALSE), x->put_IsGeneralAutofillEnabled(FALSE);
  if (ComPtr<ICoreWebView2Settings5> x; SUCCEEDED(s.As(&x))) x->put_IsPinchZoomEnabled(FALSE);
  if (ComPtr<ICoreWebView2Settings6> x; SUCCEEDED(s.As(&x))) x->put_IsSwipeNavigationEnabled(FALSE);
  if (ComPtr<ICoreWebView2Settings8> x; SUCCEEDED(s.As(&x))) x->put_IsReputationCheckingRequired(FALSE);
  if (ComPtr<ICoreWebView2Settings9> x; SUCCEEDED(s.As(&x))) x->put_IsNonClientRegionSupportEnabled(TRUE); // -webkit-app-region

  EventRegistrationToken t; // they end with the web view
  web_->add_WebMessageReceived(call<ICoreWebView2WebMessageReceivedEventHandler, ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *>([this](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs *a) {
    Text m;
    if (FAILED(a->TryGetWebMessageAsString(&m))) return;
    const std::string s = m.str();
    // A drop: the paths of the files that came with it.
    if (s == token_ + "[\"files\"]") {
      ComPtr<ICoreWebView2WebMessageReceivedEventArgs2> a2;
      ComPtr<ICoreWebView2ObjectCollectionView> l;
      Json paths = Json::List{};
      UINT32 n = 0;
      if (SUCCEEDED(a->QueryInterface(IID_PPV_ARGS(&a2))) && SUCCEEDED(a2->get_AdditionalObjects(&l)) && l) l->get_Count(&n);
      for (UINT32 k = 0; k < n; k++) {
        ComPtr<IUnknown> u;
        ComPtr<ICoreWebView2File> f;
        Text p;
        if (SUCCEEDED(l->GetValueAtIndex(k, &u)) && u && SUCCEEDED(u.As(&f)) && SUCCEEDED(f->get_Path(&p))) paths.push(p.str());
      }
      return js("window.__td&&__td(" + Json(token_).text() + "," + Json{{"p", paths}}.text() + ")");
    }
    message(s);
  }).Get(), &t);
  web_->add_NavigationStarting(call<ICoreWebView2NavigationStartingEventHandler, ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs *>([this](ICoreWebView2 *w, ICoreWebView2NavigationStartingEventArgs *a) {
    Text to, at;
    BOOL again = FALSE;
    UINT64 n = 0;
    a->get_Uri(&to), a->get_IsRedirected(&again), a->get_NavigationId(&n), w->get_Source(&at);
    const std::string there = to.str();
    // The engine's own load, what it leads to, a reload, a place in the same page: go on.
    if (!own_ && !again && before(at.str(), '#') != before(there, '#')) {
      a->put_Cancel(TRUE);
      return shell_.event({{"e", "leave"}, {"id", id_}, {"url", there}});
    }
    own_ = false;
    if (n == nav_) return; // led on
    nav_ = n;
    load("start", there);
  }).Get(), &t);
  web_->add_ContentLoading(call<ICoreWebView2ContentLoadingEventHandler, ICoreWebView2 *, ICoreWebView2ContentLoadingEventArgs *>([this](ICoreWebView2 *w, ICoreWebView2ContentLoadingEventArgs *a) {
    UINT64 n = 0;
    BOOL bad = FALSE;
    a->get_NavigationId(&n), a->get_IsErrorPage(&bad);
    if (n != nav_ || bad) return;
    Text at;
    w->get_Source(&at);
    load("commit", at.str());
  }).Get(), &t);
  web_->add_NavigationCompleted(call<ICoreWebView2NavigationCompletedEventHandler, ICoreWebView2 *, ICoreWebView2NavigationCompletedEventArgs *>([this](ICoreWebView2 *w, ICoreWebView2NavigationCompletedEventArgs *a) {
    UINT64 n = 0;
    BOOL ok = FALSE;
    COREWEBVIEW2_WEB_ERROR_STATUS why = COREWEBVIEW2_WEB_ERROR_STATUS_UNKNOWN;
    a->get_NavigationId(&n), a->get_IsSuccess(&ok), a->get_WebErrorStatus(&why);
    if (n != nav_) return; // one that was refused, or is over
    Text at;
    w->get_Source(&at);
    ok ? load("done", at.str()) : load("fail", url_, "error " + std::to_string(int(why)));
  }).Get(), &t);
  web_->add_NewWindowRequested(call<ICoreWebView2NewWindowRequestedEventHandler, ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *>([this](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs *a) {
    Text to;
    a->get_Uri(&to), a->put_Handled(TRUE);
    shell_.event({{"e", "popup"}, {"id", id_}, {"url", to.str()}});
  }).Get(), &t);
  web_->add_PermissionRequested(call<ICoreWebView2PermissionRequestedEventHandler, ICoreWebView2 *, ICoreWebView2PermissionRequestedEventArgs *>([this](ICoreWebView2 *, ICoreWebView2PermissionRequestedEventArgs *a) {
    // Our own pages, as in Electron; a plugin's (a session of its own) gets none.
    a->put_State(plugin_ ? COREWEBVIEW2_PERMISSION_STATE_DENY : COREWEBVIEW2_PERMISSION_STATE_ALLOW);
  }).Get(), &t);
  if (ComPtr<ICoreWebView2_27> x; plugin_ && SUCCEEDED(web_.As(&x)))
    x->add_ScreenCaptureStarting(call<ICoreWebView2ScreenCaptureStartingEventHandler, ICoreWebView2 *, ICoreWebView2ScreenCaptureStartingEventArgs *>([](ICoreWebView2 *, ICoreWebView2ScreenCaptureStartingEventArgs *a) { a->put_Cancel(TRUE); }).Get(), &t);
  // What of a page fills the screen takes its window along; a plugin's only where that's allowed.
  web_->add_ContainsFullScreenElementChanged(call<ICoreWebView2ContainsFullScreenElementChangedEventHandler, ICoreWebView2 *, IUnknown *>([this](ICoreWebView2 *w, IUnknown *) {
    BOOL on = FALSE;
    w->get_ContainsFullScreenElement(&on);
    if (on && (plugin_ ? !may_ || within_ : false)) return js("document.exitFullscreen()");
    if (on ? full_ : !std::exchange(filled_, false)) return; // it was full by itself
    filled_ = on != FALSE;
    fullscreen(on != FALSE);
  }).Get(), &t);
  if (!made_["root"].s().empty()) shut();
  web_->add_DocumentTitleChanged(call<ICoreWebView2DocumentTitleChangedEventHandler, ICoreWebView2 *, IUnknown *>([this](ICoreWebView2 *w, IUnknown *) {
    Text x;
    w->get_DocumentTitle(&x);
    // One without a title has its address there: Electron says nothing of it.
    const std::string s = x.str();
    Text at;
    w->get_Source(&at);
    if (!s.empty() && at.str().find(s) == std::string::npos) shell_.event({{"e", "title"}, {"id", id_}, {"title", s}});
  }).Get(), &t);
  web_->add_ProcessFailed(call<ICoreWebView2ProcessFailedEventHandler, ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs *>([this](ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs *a) {
    COREWEBVIEW2_PROCESS_FAILED_KIND k;
    a->get_ProcessFailedKind(&k);
    if (k == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE) return shell_.event({{"e", "stuck"}, {"id", id_}, {"on", true}});
    if (k != COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED && k != COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) return; // it mends itself
    if (k == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) { // all of it: a new one, not inside its own call
      gBrowser.Reset();
      shell_.post([this, alive = std::weak_ptr<bool>(alive_)] {
        const auto a = alive.lock();
        if (!a || !*a) return;
        ready_ = false, web_.Reset(), ctl_.Reset();
        make();
      });
    }
    shell_.event({{"e", "crashed"}, {"id", id_}, {"why", "crashed"}});
  }).Get(), &t);

  // The bridge first; then the page. In the page's own frame only: what's in it belongs to someone else.
  const std::string script = "if(window===window.top){" + made_["script"].s() + "}";
  web_->AddScriptToExecuteOnDocumentCreated(wide(script).c_str(), call<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler, HRESULT, LPCWSTR>([this, alive = std::weak_ptr<bool>(alive_)](HRESULT, LPCWSTR) {
    if (const auto a = alive.lock(); a && *a) ready();
  }).Get());
  themed(), fit(), visible();
}

// A plugin's page: only files of its own folder load, nothing from the network but what its plugin streams to it.
void Window::shut() {
  ComPtr<ICoreWebView2_22> w;
  if (SUCCEEDED(web_.As(&w))) w->AddWebResourceRequestedFilterWithRequestSourceKinds(L"*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL, COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL);
  else web_->AddWebResourceRequestedFilter(L"*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
  EventRegistrationToken t;
  web_->add_WebResourceRequested(call<ICoreWebView2WebResourceRequestedEventHandler, ICoreWebView2 *, ICoreWebView2WebResourceRequestedEventArgs *>([this](ICoreWebView2 *, ICoreWebView2WebResourceRequestedEventArgs *a) {
    ComPtr<ICoreWebView2WebResourceRequest> r;
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT what = COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL;
    Text to;
    if (SUCCEEDED(a->get_Request(&r))) r->get_Uri(&to);
    a->get_ResourceContext(&what);
    const std::string url = to.str(), &stream = made_["stream"].s(), own = "td-stream://" + made_["partition"].s().substr(7) + "/";
    const auto answer = [](ICoreWebView2WebResourceRequestedEventArgs *on, int status, const std::string &headers, const std::string &body) {
      ComPtr<IStream> s;
      ComPtr<ICoreWebView2WebResourceResponse> x;
      if (!body.empty()) s.Attach(SHCreateMemStream(reinterpret_cast<const BYTE *>(body.data()), UINT(body.size())));
      if (gBrowser && SUCCEEDED(gBrowser->CreateWebResourceResponse(s.Get(), status, status < 300 ? L"OK" : L"No", wide(headers).c_str(), &x))) on->put_Response(x.Get());
    };
    if (plugin::inside(url, made_["root"].s())) {
      if (what != COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT) return;
      const std::string html = plugin::page(url, stream);
      return answer(a, html.empty() ? 404 : 200, "Content-Type: text/html", html);
    }
    if (url.rfind("data:", 0) == 0 || url.rfind("blob:", 0) == 0 || (!stream.empty() && url.rfind(stream, 0) == 0)) return;
    if (stream.empty() || url.rfind(own, 0) != 0) return answer(a, 403, "", "");
    // A picture (page/bridge.js gives a song or a film the real address). Not while everything else waits for it.
    ComPtr<ICoreWebView2HttpRequestHeaders> h;
    Text range;
    if (SUCCEEDED(r->get_Headers(&h))) h->GetHeader(L"Range", &range);
    ComPtr<ICoreWebView2Deferral> later;
    if (FAILED(a->GetDeferral(&later))) return answer(a, 502, "", "");
    std::thread([&shell = shell_, alive = std::weak_ptr<bool>(alive_), answer, on = ComPtr<ICoreWebView2WebResourceRequestedEventArgs>(a), later, from = stream + url.substr(own.size()), part = range.str()]() mutable {
      auto g = std::make_shared<plugin::Got>(plugin::fetch(from, part));
      // Everything of the browser's is let go of where it was made.
      shell.post([alive = std::move(alive), answer, on = std::move(on), later = std::move(later), g] {
        const auto is = alive.lock();
        if (!is || !*is) return;
        answer(on.Get(), g->status ? g->status : 502, g->headers, g->body);
        later->Complete();
      });
    }).detach();
  }).Get(), &t);
}

void Window::ready() {
  ready_ = !none_;
  const auto l = std::move(none_ ? refuse_ : waiting_);
  waiting_.clear(), refuse_.clear();
  for (const auto &fn : l) fn();
  if (focused_ && ctl_) ctl_->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
}

void Window::fit() {
  if (!ctl_ || !win_ || min_) return;
  RECT r;
  GetClientRect(win_, &r);
  ctl_->put_Bounds(r);
}
// One not shown yet is loaded and drawn, as Electron does; one that was hidden rests, unless it's to go on.
void Window::visible() {
  if (!ctl_) return;
  ctl_->put_IsVisible(!throttle_ || (shown_ ? !min_ : !hid_));
}

void Window::message(const std::string &s) {
  if (s.compare(0, token_.size(), token_) != 0) return; // not from bridge.js
  const std::string m = s.substr(token_.size());
  // The window's own: at once, while the button is down.
  if (m == "[\"move\"]" || m.compare(0, 8, "[\"size\",") == 0) {
    if (within_) return;
    if (!(GetAsyncKeyState(GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON) & 0x8000)) return;
    WPARAM where = HTCAPTION;
    if (m[2] == 's') {
      Json j;
      static const std::map<std::string, WPARAM> edges{{"n", HTTOP}, {"s", HTBOTTOM}, {"w", HTLEFT}, {"e", HTRIGHT}, {"nw", HTTOPLEFT}, {"ne", HTTOPRIGHT}, {"sw", HTBOTTOMLEFT}, {"se", HTBOTTOMRIGHT}};
      if (!Json::parse(m, j)) return;
      const auto e = edges.find(j.at(1).s());
      if (e == edges.end() || !resizable_ || max_) return;
      where = e->second;
    }
    POINT p;
    GetCursorPos(&p);
    ReleaseCapture();
    PostMessageW(win_, WM_NCLBUTTONDOWN, where, MAKELPARAM(p.x, p.y));
    return;
  }
  shell_.event({{"e", "page"}, {"id", id_}, {"m", m}});
}

void Window::load(const char *at, const std::string &url, const std::string &why) {
  Json m{{"e", "load"}, {"id", id_}, {"at", at}, {"url", url}};
  if (!why.empty()) m.set("why", why);
  shell_.event(m);
}

void Window::js(const std::string &code) { web_->ExecuteScript(wide(code).c_str(), nullptr); }

void Window::devtools(const wchar_t *method, const Json &args, std::function<void(bool, const Json &)> fn) {
  web_->CallDevToolsProtocolMethod(method, wide(args.text()).c_str(), fn ? call<ICoreWebView2CallDevToolsProtocolMethodCompletedHandler, HRESULT, LPCWSTR>([fn, alive = std::weak_ptr<bool>(alive_)](HRESULT r, LPCWSTR s) {
    Json j;
    const bool ok = SUCCEEDED(r) && s && Json::parse(narrow(s), j);
    fn(ok, j);
  }).Get() : nullptr);
}

// executeJavaScript: the value of the last statement, or what a promise comes to.
void Window::eval(const Json &m) {
  Engine *const engine = shell_.engine;
  const Json id = m["i"];
  const auto said = [engine, id](bool ok, const Json &r) {
    if (!ok) return engine->failed(id, "the page is gone");
    const Json &x = r["exceptionDetails"];
    if (x) return engine->failed(id, x["exception"]["description"].s().empty() ? x["text"].s() : before(x["exception"]["description"].s(), '\n'));
    const Json &v = r["result"];
    engine->result(id, v["type"].is("undefined") ? Json("") : v["unserializableValue"] ? Json("null") : Json(v["value"].text()));
  };
  const auto run = [this, code = m["code"].s(), said](const Json &world) {
    Json a{{"expression", code}, {"awaitPromise", true}, {"returnByValue", true}, {"userGesture", true}};
    if (world) a.set("contextId", world);
    devtools(L"Runtime.evaluate", a, said);
  };
  if (m["world"].s().empty()) return run({});
  const std::weak_ptr<bool> alive = alive_;
  devtools(L"Page.getFrameTree", Json{{"_", 0}}, [this, alive, run, said, world = m["world"].s()](bool ok, const Json &r) {
    const auto a = alive.lock();
    if (!ok || !a || !*a || !web_) return said(false, {});
    devtools(L"Page.createIsolatedWorld", Json{{"frameId", r["frameTree"]["frame"]["id"]}, {"worldName", world}}, [alive, run, said](bool ok, const Json &r) {
      const auto a = alive.lock();
      if (!ok || !a || !*a) return said(false, {});
      run(r["executionContextId"]);
    });
  });
}

// ---- files dragged out of a page (webContents.startDrag) ----

namespace {
class Source final : public IDropSource { // on the stack of the drag
public:
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id, void **to) override {
    if (id != __uuidof(IUnknown) && id != __uuidof(IDropSource)) return *to = nullptr, E_NOINTERFACE;
    return *to = static_cast<IDropSource *>(this), S_OK;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
  ULONG STDMETHODCALLTYPE Release() override { return 1; }
  // The button went down in the page's window, another process's: what the mouse does now, not what we were told.
  HRESULT STDMETHODCALLTYPE QueryContinueDrag(BOOL escape, DWORD) override {
    const bool down = GetAsyncKeyState(GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON) & 0x8000;
    return escape ? DRAGDROP_S_CANCEL : down ? S_OK : DRAGDROP_S_DROP;
  }
  HRESULT STDMETHODCALLTYPE GiveFeedback(DWORD) override { return DRAGDROP_S_USEDEFAULTCURSORS; }
};
} // namespace

void dragFiles(const std::vector<std::string> &files, const Picture &p, POINT at) {
  std::vector<PIDLIST_ABSOLUTE> items;
  for (const std::string &f : files) if (PIDLIST_ABSOLUTE one = nullptr; SUCCEEDED(SHParseDisplayName(wide(f).c_str(), nullptr, &one, 0, nullptr))) items.push_back(one);
  ComPtr<IShellItemArray> l;
  ComPtr<IDataObject> d;
  if (!items.empty() && SUCCEEDED(SHCreateShellItemArrayFromIDLists(UINT(items.size()), const_cast<PCIDLIST_ABSOLUTE *>(items.data()), &l)) && SUCCEEDED(l->BindToHandler(nullptr, BHID_DataObject, IID_PPV_ARGS(&d)))) {
    if (p) {
      ComPtr<IDragSourceHelper> h;
      const HBITMAP b = bitmap(p, 0);
      SHDRAGIMAGE i{{p.w, p.h}, at, b, CLR_NONE};
      if (FAILED(CoCreateInstance(CLSID_DragDropHelper, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&h))) || FAILED(h->InitializeFromBitmap(&i, d.Get()))) DeleteObject(b);
    }
    Source source;
    DWORD did = 0;
    ReleaseCapture();
    DoDragDrop(d.Get(), &source, DROPEFFECT_COPY | DROPEFFECT_LINK, &did);
  }
  for (const auto x : items) CoTaskMemFree(x);
}

void Window::drag(const Json &m) {
  std::vector<std::string> l;
  for (const Json &f : m["files"].list()) l.push_back(f.s());
  const Picture p = picture(un64(m["icon"].s()));
  dragFiles(l, p, {p.w / 2, p.h / 2});
}

} // namespace td
