// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TdStream -> Media Foundation's decoder (on the GPU where it can) -> Direct3D 11. Each picture is on the
// screen as soon as it's decoded: a flip swap chain, no waiting for the refresh.
#include "../overlay.h"
#include "../picture.h"
#include "../screen.h"
#include "framegen.h"
#include "win.h"
#include <imm.h>
#include <windowsx.h>
#include <atomic>
#include <codecapi.h>
#include <condition_variable>
#include <d3dcompiler.h>
#include <dwmapi.h>
#include <dxgi1_5.h>
#include <future>
#include <icodecapi.h>
#include <map>
#include <memory>
#include <mferror.h>
#include <mfidl.h>
#include <mftransform.h>
#include <mutex>
#include <propsys.h>
#include <shellapi.h>
#include <thread>
#include <utility>

#pragma comment(lib, "dwmapi.lib")
#pragma comment(lib, "imm32.lib")
#pragma comment(lib, "shell32.lib")

namespace td {
namespace {

const char kShader[] = R"(
cbuffer C : register(b0) { float4 fit; float4 from; };
struct V { float4 at : SV_Position; float2 uv : TEXCOORD; };
V vert(uint i : SV_VertexID) {
  float2 p = float2(i & 1, i >> 1);
  V v; v.at = float4(((p * 2 - 1) * fit.xy + from.zw) * float2(1, -1), 0, 1); v.uv = from.xy + p * fit.zw; return v;
}
Texture2D<float> y : register(t0); Texture2D<float2> c : register(t1); SamplerState s : register(s0);
float4 frag(V v) : SV_Target {
  float l = (y.Sample(s, v.uv) - 16.0 / 255) * 255 / 219;
  float2 u = (c.Sample(s, v.uv) - 128.0 / 255) * 255 / 224;
  return float4(l + 1.5748 * u.y, l - 0.1873 * u.x - 0.4681 * u.y, l + 1.8556 * u.x, 1); // BT.709
}
Texture2D<float4> sheet : register(t2);
float4 over(V v) : SV_Target { return sheet.Sample(s, v.uv); }
)";

class WinView final : public View {
public:
  WinView(bool window, const std::string &title, bool hidden, Kind kind, const Rect4 &at) : away_(hidden || kind != Screen), kind_(kind), first_(at) {
    media_ = std::thread([this] { // Media Foundation stays up as long as this view; cut-out windows are drawn again here
      const Media m;
      started_.set_value(m.ok);
      for (std::unique_lock<std::mutex> l(pm_);;) {
        again_.wait(l, [this] { return over_ || redraw_ || !dead_.empty(); });
        if (over_) return;
        const auto dead = std::exchange(dead_, {});
        redraw_ = false;
        l.unlock();
        {
          std::lock_guard<std::mutex> d(m_);
          for (const auto &p : dead) p->target.Reset(), p->chain.Reset();
          if (kind_ == Screen) again();
          showParts();
        }
        l.lock();
      }
    });
    ok_ = started_.get_future().get() && makeDevice(nullptr, device_, context_);
    if (ok_ && window) {
      std::promise<HWND> made;
      auto got = made.get_future();
      pump_ = std::thread([this, title, &made] { pump(title, made); });
      win_ = got.get();
      if (win_) canDraw_ = drawing();
    }
    if (window) tell(win_ && canDraw_ ? "shown" : "failed");
  }
  ~WinView() override {
    {
      std::lock_guard<std::mutex> l(m_);
      fgOn_ = false, fg_.reset();
      t_.Reset(), chain_.Reset(), target_.Reset();
      std::lock_guard<std::mutex> p(pm_);
      for (const auto &x : parts_) x->target.Reset(), x->chain.Reset();
      closing_ = true;
    }
    if (gen_.joinable()) gen_.join();
    if (pump_.joinable()) {
      if (win_) PostMessageW(win_, kEnd, 0, 0);
      pump_.join();
    }
    {
      std::lock_guard<std::mutex> l(pm_);
      over_ = true;
    }
    again_.notify_one();
    media_.join();
  }

  bool frame(const uint8_t *data, size_t len, uint32_t at) override {
    Picture p;
    if (!ok_ || !read(data, len, p)) return false;
    std::lock_guard<std::mutex> l(m_);
    // Over WebRTC the size is in the picture itself (rtc.cpp gives 1x1): the decoder says it, and follows a change of it.
    const bool own = p.w == 1 && p.h == 1;
    if (p.key && (!t_ || p.codec != codec_ || own != own_ || (!own && (p.w != w_ || p.h != h_)))) {
      own_ = own;
      if (!open(p)) return false;
    }
    if (!t_) return false;
    ComPtr<IMFSample> in;
    ComPtr<IMFMediaBuffer> b;
    BYTE *to = nullptr;
    if (FAILED(MFCreateSample(&in)) || FAILED(MFCreateMemoryBuffer(DWORD(p.len), &b)) || FAILED(b->Lock(&to, nullptr, nullptr))) return false;
    memcpy(to, p.data, p.len);
    b->Unlock();
    b->SetCurrentLength(DWORD(p.len));
    in->AddBuffer(b.Get());
    in->SetSampleTime(LONGLONG(at) * 10); // the stamp, back with the picture
    began_ = clock();
    HRESULT hr = t_->ProcessInput(0, in.Get(), 0);
    if (hr == MF_E_NOTACCEPTING) {
      if (!output()) return t_.Reset(), false;
      hr = t_->ProcessInput(0, in.Get(), 0);
    }
    if (FAILED(hr) || !output()) return t_.Reset(), false; // from the next key frame
    return true;
  }

  void clear() override {
    std::lock_guard<std::mutex> l(m_);
    t_.Reset();
    lastY_.Reset(), lastC_.Reset();
    blank_ = true;
    fg_.reset();
    if (!canDraw_) return;
    showParts();
    again();
  }

  void onWindow(std::function<void(const char *)> fn) override {
    const char *now = nullptr;
    {
      std::lock_guard<std::mutex> l(tell_);
      told_ = fn, now = state_;
    }
    if (now && fn) fn(now);
  }
  void title(const std::string &t) override {
    if (win_) SendNotifyMessageW(win_, kTitle, 0, LPARAM(new std::wstring(wide(t))));
  }
  void front() override {
    if (win_) PostMessageW(win_, kFront, 0, 0);
  }
  void full(bool on) override {
    if (win_) PostMessageW(win_, kFull, on, 0);
  }
  void top(bool on) override {
    if (win_) PostMessageW(win_, kTop, on, 0);
  }

  void onHand(std::function<void(const Hand &)> fn) override {
    std::lock_guard<std::mutex> l(tell_);
    hand_ = fn;
  }
  void input(bool on) override {
    hands_.on(on);
    std::lock_guard<std::mutex> l(pm_);
    for (const auto &p : parts_) p->hands.on(on);
  }

  void place(int x, int y, int w, int h, bool first) override {
    if (win_) SendNotifyMessageW(win_, kPlace, first, LPARAM(new RECT{x, y, w, h}));
  }
  void most(int w, int h) override {
    if (win_) PostMessageW(win_, kMost, WPARAM(w), LPARAM(h));
  }
  void icon(int w, int h, const std::string &bgra, const std::string &app) override {
    if (win_) SendNotifyMessageW(win_, kIcon, 0, LPARAM(new Icon{w, h, bgra, wide(app)}));
  }
  void onPlace(std::function<void(const Place &)> fn) override {
    std::lock_guard<std::mutex> l(tell_);
    placed_ = fn;
  }
  void cuts(const std::vector<Cut> &l) override {
    if (win_ && canDraw_) SendNotifyMessageW(win_, kCuts, 0, LPARAM(new std::vector<Cut>(l)));
  }
  void dress(int64_t wid, double w, double h, double aspect) override {
    if (win_) SendNotifyMessageW(win_, kDress, 0, LPARAM(new Dress{wid, w, h, aspect}));
  }
  void look(int64_t wid, const Look &l) override {
    if (win_) SendNotifyMessageW(win_, kLook, 0, LPARAM(new std::pair<int64_t, Look>(wid, l)));
  }
  void onCut(std::function<void(int64_t, const char *, const Room &)> fn) override {
    std::lock_guard<std::mutex> l(tell_);
    cutSaid_ = fn;
  }
  void over(const Json &look) override {
    if (win_) SendNotifyMessageW(win_, kOver, 0, LPARAM(new Json(look)));
  }
  // Frame generation: while there's a picture, drawn at each refresh on a thread of its own (shared/framegen.js).
  void generate(bool on) override {
    if (kind_ != Screen || on == fgOn_) return;
    std::unique_lock<std::mutex> l(m_);
    if (!canDraw_) return;
    fgOn_ = on;
    if (!on) {
      fg_.reset();
      l.unlock();
      if (gen_.joinable()) gen_.join();
      std::lock_guard<std::mutex> g(m_);
      return again();
    }
    l.unlock();
    if (gen_.joinable()) gen_.join();
    gen_ = std::thread([this] {
      while (fgOn_) {
        if (FAILED(DwmFlush())) Sleep(8); // until the next refresh
        std::lock_guard<std::mutex> g(m_);
        if (fg_ && clock() - fgAt_ < 1000 && fg_->refresh(clock())) again();
      }
    });
  }
  How how() override {
    std::lock_guard<std::mutex> l(tell_);
    return how_;
  }
  void onPress(std::function<void(const std::string &)> fn) override {
    std::lock_guard<std::mutex> l(tell_);
    pressed_ = fn;
  }
  void onDrop(std::function<void(const std::vector<std::string> &, double, double)> fn) override {
    std::lock_guard<std::mutex> l(tell_);
    dropped_ = fn;
  }
  void onAt(std::function<void(const At &)> fn) override {
    {
      std::lock_guard<std::mutex> l(tell_);
      atSaid_ = fn;
    }
    if (win_) PostMessageW(win_, kAt, 0, 0);
  }
  void cell(int x, int y, int n, int of) override {
    if (win_) SendNotifyMessageW(win_, kCell, 0, LPARAM(new RECT{x, y, n, of}));
  }
  void hide() override {
    if (win_) PostMessageW(win_, kHide, 0, 0);
  }

private:
  enum : UINT { kEnd = WM_APP, kTitle, kFront, kShape, kFull, kTop, kPlace, kMost, kIcon, kCuts, kDress, kLook, kHide, kOver, kAt, kCell };
  struct Icon {
    int w, h;
    std::string bgra;
    std::wstring app;
  };
  struct Dress { int64_t wid; double w, h, aspect; };

  // ---- apps cut out of the picture: their windows are the window's thread's, what's drawn in them is under m_ ----

  struct Part {
    WinView *view = nullptr;
    HWND win = nullptr;
    Cut c; // under pm_, as the list; the thread's own reading needs none
    Hands hands;
    int mostW = 0, mostH = 0;
    double aspect = 0;
    HICON icon = nullptr;
    ULONGLONG went = 0;
    ComPtr<IDXGISwapChain1> chain;
    ComPtr<ID3D11RenderTargetView> target;
    UINT w = 0, h = 0;
  };
  using PartPtr = std::shared_ptr<Part>;
  void say(int64_t wid, const char *what, const Room &r = {}) {
    std::function<void(int64_t, const char *, const Room &)> fn;
    {
      std::lock_guard<std::mutex> l(tell_);
      fn = cutSaid_;
    }
    if (fn) fn(wid, what, r);
  }
  PartPtr part(int64_t wid) const { // on the window's thread, which alone changes the list
    for (const auto &p : parts_) if (p->c.wid == wid) return p;
    return nullptr;
  }
  void drawAgain() {
    {
      std::lock_guard<std::mutex> l(pm_);
      redraw_ = true;
    }
    again_.notify_one();
  }
  void drop(const PartPtr &p) {
    {
      std::lock_guard<std::mutex> l(pm_);
      parts_.erase(std::remove(parts_.begin(), parts_.end(), p), parts_.end());
      dead_.push_back(p);
    }
    again_.notify_one();
    SetWindowLongPtrW(p->win, GWLP_USERDATA, 0);
    DestroyWindow(p->win);
    if (p->icon) DestroyIcon(p->icon);
  }
  void cut(const std::vector<Cut> &l) {
    for (const auto &p : std::vector<PartPtr>(parts_))
      if (std::none_of(l.begin(), l.end(), [&](const Cut &c) { return c.wid == p->c.wid; })) drop(p);
    for (const Cut &c : l) {
      if (const PartPtr p = part(c.wid)) {
        if (p->c.title != c.title) SetWindowTextW(p->win, wide(c.title).c_str());
        std::lock_guard<std::mutex> g(pm_);
        p->c = c;
        continue;
      }
      static const ATOM made = [] {
        WNDCLASSW k{};
        k.lpfnWndProc = [](HWND w, UINT m, WPARAM a, LPARAM b) -> LRESULT {
          if (m == WM_NCCREATE) SetWindowLongPtrW(w, GWLP_USERDATA, LONG_PTR(reinterpret_cast<CREATESTRUCTW *>(b)->lpCreateParams));
          if (const auto p = reinterpret_cast<Part *>(GetWindowLongPtrW(w, GWLP_USERDATA))) return p->view->cutHeard(*p, w, m, a, b);
          return DefWindowProcW(w, m, a, b);
        };
        k.hInstance = GetModuleHandleW(nullptr), k.lpszClassName = L"TwinDeskApp";
        k.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32512)), k.hbrBackground = HBRUSH(GetStockObject(BLACK_BRUSH));
        return RegisterClassW(&k);
      }();
      if (!made) return;
      const PartPtr p = std::make_shared<Part>();
      p->view = this, p->c = c;
      p->hands.on(hands_.on());
      p->hands.say = [this, wid = c.wid](const Hand &h) {
        if (h.what == Hand::Blur) return;
        if (h.what == Hand::Focus) return say(wid, "focus");
        if (hands_.say) hands_.say(h);
      };
      p->win = CreateWindowExW(0, L"TwinDeskApp", wide(c.title).c_str(), WS_OVERLAPPEDWINDOW, CW_USEDEFAULT, CW_USEDEFAULT, 800, 600, nullptr, nullptr, GetModuleHandleW(nullptr), p.get());
      if (!p->win) continue;
      ImmAssociateContext(p->win, nullptr);
      {
        std::lock_guard<std::mutex> g(pm_);
        parts_.push_back(p);
      }
      RECT r{};
      GetWindowRect(p->win, &r);
      Room at;
      at.x = (double(r.left) + r.right) / 2, at.y = (double(r.top) + r.bottom) / 2;
      say(c.wid, "made", at);
    }
    drawAgain();
  }
  void dressed(const Dress &d) {
    const PartPtr p = part(d.wid);
    if (!p) return;
    p->mostW = std::max(1, int(d.w + 0.5)), p->mostH = std::max(1, int(d.h + 0.5)), p->aspect = d.aspect;
    const SIZE s = around(p->win, p->mostW, p->mostH);
    SetWindowPos(p->win, nullptr, 0, 0, s.cx, s.cy, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
    ShowWindow(p->win, SW_SHOW), SetForegroundWindow(p->win);
    drawAgain();
  }
  void looks(const std::pair<int64_t, Look> &x) {
    const PartPtr p = part(x.first);
    if (!p) return;
    const Look &l = x.second;
    wear(p->win, {l.w, l.h, l.bgra, wide(l.app)}, p->icon);
    ComPtr<IPropertyStore> s;
    if (l.start.empty() || FAILED(SHGetPropertyStoreForWindow(p->win, IID_PPV_ARGS(&s)))) return;
    const std::wstring words[] = {wide(l.start), l.ico.empty() ? L"" : wide(l.ico) + L",0", wide(l.name)}; // AppUserModel's RelaunchCommand, …IconResource, …DisplayNameResource
    for (DWORD k = 0; k < 3; k++) {
      if (words[k].empty()) continue;
      const PROPERTYKEY id{{0x9f4c2855, 0x9f79, 0x4b39, {0xa8, 0xd0, 0xe1, 0xd4, 0x2d, 0xe1, 0xd5, 0xf3}}, k + 2};
      PROPVARIANT v{};
      v.vt = VT_LPWSTR, v.pwszVal = const_cast<wchar_t *>(words[k].c_str());
      s->SetValue(id, v);
    }
    s->Commit();
  }
  // The largest it may be, in the middle: never full screen, never past the picture's own pixels.
  static void largest(const Part &p) {
    MONITORINFO m{};
    m.cbSize = sizeof m;
    if (!p.mostW || !GetMonitorInfoW(MonitorFromWindow(p.win, MONITOR_DEFAULTTONEAREST), &m)) return;
    const SIZE s = around(p.win, p.mostW, p.mostH);
    const RECT &a = m.rcWork;
    SetWindowPos(p.win, nullptr, a.left + (a.right - a.left - s.cx) / 2, a.top + (a.bottom - a.top - s.cy) / 2, s.cx, s.cy, SWP_NOZORDER | SWP_NOACTIVATE);
  }
  Hands::Box box(const Part &p) const {
    RECT r{};
    GetClientRect(p.win, &r);
    const uint64_t s = picture_;
    return {double(r.right), double(r.bottom), p.c.w * std::max(1.0, double(s >> 32)), p.c.h * std::max(1.0, double(uint32_t(s))), p.c.x, p.c.y, p.c.w, p.c.h};
  }
  static void shaped(HWND w, WPARAM a, RECT &r, double aspect, const SIZE *own = nullptr) { // WM_SIZING. own: what's around the picture, where it isn't the system's frame
    const SIZE edge = own ? *own : around(w, 0, 0);
    const double iw = double(r.right) - r.left - edge.cx, ih = double(r.bottom) - r.top - edge.cy;
    const bool tall = a == WMSZ_TOP || a == WMSZ_BOTTOM;
    const int cx = int((tall ? ih * aspect : iw) + 0.5) + edge.cx, cy = int((tall ? ih : iw / aspect) + 0.5) + edge.cy;
    if (a == WMSZ_LEFT || a == WMSZ_TOPLEFT || a == WMSZ_BOTTOMLEFT) r.left = r.right - cx;
    else r.right = r.left + cx;
    if (a == WMSZ_TOP || a == WMSZ_TOPLEFT || a == WMSZ_TOPRIGHT) r.top = r.bottom - cy;
    else r.bottom = r.top + cy;
  }
  LRESULT cutHeard(Part &p, HWND w, UINT m, WPARAM a, LPARAM b) {
    LRESULT done = 0;
    if (p.win && hand(w, m, a, b, p.hands, p.win ? box(p) : Hands::Box{}, p.went, false, done)) return done;
    switch (m) {
      case WM_SETCURSOR:
        if (LOWORD(b) != HTCLIENT || !p.hands.on()) break;
        return SetCursor(nullptr), TRUE; // the picture has a pointer of its own
      case WM_SETFOCUS: return p.hands.focus(true), 0;
      case WM_KILLFOCUS: return p.hands.focus(false), 0;
      case WM_GETMINMAXINFO:
        if (p.mostW > 0) {
          const SIZE s = around(w, p.mostW, p.mostH);
          reinterpret_cast<MINMAXINFO *>(b)->ptMaxTrackSize = {s.cx, s.cy};
        }
        return 0;
      case WM_SYSCOMMAND:
        if ((a & 0xfff0) != SC_MAXIMIZE) break;
        return largest(p), 0;
      case WM_SIZING: { // its shape stays
        if (p.aspect <= 0) break;
        return shaped(w, a, *reinterpret_cast<RECT *>(b), p.aspect), TRUE;
      }
      case WM_SIZE:
        if (a != SIZE_MINIMIZED) drawAgain();
        return 0;
      case WM_DPICHANGED: {
        const RECT &r = *reinterpret_cast<RECT *>(b);
        return SetWindowPos(w, nullptr, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE), 0;
      }
      case WM_CLOSE: {
        const int64_t wid = p.c.wid;
        p.hands.focus(false);
        if (const PartPtr me = part(wid)) drop(me);
        return say(wid, "closed"), 0;
      }
    }
    return DefWindowProcW(w, m, a, b);
  }

  // ---- an app's window, on its thread ----

  // From its inside to all of it.
  static SIZE around(HWND w, int iw, int ih) {
    RECT r{0, 0, iw, ih};
    AdjustWindowRectExForDpi(&r, DWORD(GetWindowLongPtrW(w, GWL_STYLE)), FALSE, DWORD(GetWindowLongPtrW(w, GWL_EXSTYLE)), GetDpiForWindow(w));
    return {r.right - r.left, r.bottom - r.top};
  }
  void put(HWND w, const RECT &r, bool first) {
    if (first) SetWindowPos(w, nullptr, r.left, r.top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE); // its monitor's DPI first
    const SIZE s = around(w, r.right, r.bottom);
    SetWindowPos(w, kind_ == Menu ? HWND_TOPMOST : nullptr, r.left, r.top, s.cx, s.cy, (first || kind_ == Menu ? 0 : SWP_NOMOVE) | (kind_ == Menu ? 0 : SWP_NOZORDER) | SWP_NOACTIVATE);
    if (!first) return;
    ShowWindow(w, kind_ == Menu ? SW_SHOWNOACTIVATE : SW_SHOW);
    if (kind_ == App) SetForegroundWindow(w);
    there_ = true, where(w, false);
  }
  void where(HWND w, bool last) {
    if (kind_ == Screen || !there_) return;
    RECT in{}, out{};
    POINT p{};
    GetClientRect(w, &in), GetWindowRect(w, &out), ClientToScreen(w, &p);
    Place at;
    at.min = IsIconic(w), at.last = last, at.window = uint64_t(reinterpret_cast<uintptr_t>(w));
    at.x = p.x, at.y = p.y, at.w = in.right, at.h = in.bottom;
    at.left = p.x - out.left, at.top = p.y - out.top, at.right = out.right - p.x - in.right, at.bottom = out.bottom - p.y - in.bottom;
    std::function<void(const Place &)> fn;
    {
      std::lock_guard<std::mutex> l(tell_);
      fn = placed_;
    }
    if (fn) fn(at);
  }
  // A taskbar button of its own for each app, with the app's icon.
  static void wear(HWND w, const Icon &i, HICON &held) {
    ComPtr<IPropertyStore> s;
    if (!i.app.empty() && SUCCEEDED(SHGetPropertyStoreForWindow(w, IID_PPV_ARGS(&s)))) {
      const PROPERTYKEY id{{0x9f4c2855, 0x9f79, 0x4b39, {0xa8, 0xd0, 0xe1, 0xd4, 0x2d, 0xe1, 0xd5, 0xf3}}, 5}; // AppUserModel.ID
      PROPVARIANT v{};
      v.vt = VT_LPWSTR, v.pwszVal = const_cast<wchar_t *>(i.app.c_str());
      s->SetValue(id, v), s->Commit();
    }
    if (i.w < 1 || i.h < 1 || i.w > 256 || i.h > 256 || i.bgra.size() != size_t(i.w) * i.h * 4) return;
    const std::string mask(size_t((i.w + 15) / 16 * 2) * i.h, 0);
    ICONINFO n{};
    n.fIcon = TRUE;
    n.hbmColor = CreateBitmap(i.w, i.h, 1, 32, i.bgra.data()), n.hbmMask = CreateBitmap(i.w, i.h, 1, 1, mask.data());
    const HICON made = CreateIconIndirect(&n);
    DeleteObject(n.hbmColor), DeleteObject(n.hbmMask);
    if (!made) return;
    SendMessageW(w, WM_SETICON, ICON_BIG, LPARAM(made)), SendMessageW(w, WM_SETICON, ICON_SMALL, LPARAM(made));
    if (const HICON was = std::exchange(held, made)) DestroyIcon(was);
  }

  static std::wstring wide(const std::string &t) {
    std::wstring name(t.size() + 1, 0);
    name.resize(size_t(std::max(0, MultiByteToWideChar(CP_UTF8, 0, t.c_str(), int(t.size()), &name[0], int(name.size())))));
    return name;
  }

  void tell(const char *what) {
    std::function<void(const char *)> fn;
    {
      std::lock_guard<std::mutex> l(tell_);
      fn = told_, state_ = what;
    }
    if (fn) fn(what);
  }

  // The window takes the picture's shape, in the room it has: a portrait screen isn't a small one between black bars.
  void shape(HWND win, int w, int h) {
    if (kind_ != Screen) return;
    aspect_ = double(w) / h;
    if (IsZoomed(win) || IsIconic(win) || !(GetWindowLongPtrW(win, GWL_STYLE) & WS_CAPTION)) return;
    RECT out{}, in{};
    MONITORINFO m{};
    m.cbSize = sizeof m;
    if (!GetWindowRect(win, &out) || !GetClientRect(win, &in) || !GetMonitorInfoW(MonitorFromWindow(win, MONITOR_DEFAULTTONEAREST), &m)) return;
    const RECT &area = m.rcWork;
    const int edgeW = out.right - out.left - in.right, edgeH = out.bottom - out.top - in.bottom + strip_;
    const double a = double(w) / h, side = std::max(in.right, in.bottom - LONG(strip_));
    const double nw = a >= 1 ? side : side * a, nh = a >= 1 ? side / a : side;
    const double k = std::min({1.0, (area.right - area.left - edgeW) / nw, (area.bottom - area.top - edgeH) / nh});
    const int iw = std::max(64, int(nw * k + 0.5)) + edgeW, ih = std::max(64, int(nh * k + 0.5)) + edgeH;
    const int x = std::max(int(area.left), std::min(int(out.left), int(area.right) - iw)), y = std::max(int(area.top), std::min(int(out.top), int(area.bottom) - ih));
    SetWindowPos(win, nullptr, x, y, iw, ih, SWP_NOZORDER | SWP_NOACTIVATE);
  }

  // ---- the mouse and keys over it, on the window's thread ----

  Hands::Box box(HWND w) const {
    RECT r{};
    GetClientRect(w, &r);
    const uint64_t p = picture_;
    Hands::Box b{double(r.right), double(r.bottom), double(p >> 32), double(uint32_t(p))};
    b.top = strip_, b.h = std::max(1.0, b.h - b.top);
    return b;
  }
  void full(HWND w) {
    const LONG_PTR style = GetWindowLongPtrW(w, GWL_STYLE);
    if (!(style & WS_CAPTION)) {
      SetWindowLongPtrW(w, GWL_STYLE, style | WS_OVERLAPPEDWINDOW);
      SetWindowPlacement(w, &before_);
      SetWindowPos(w, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED);
      return;
    }
    MONITORINFO m{};
    m.cbSize = sizeof m, before_.length = sizeof before_;
    if (!GetWindowPlacement(w, &before_) || !GetMonitorInfoW(MonitorFromWindow(w, MONITOR_DEFAULTTONEAREST), &m)) return;
    SetWindowLongPtrW(w, GWL_STYLE, style & ~LONG_PTR(WS_OVERLAPPEDWINDOW));
    SetWindowPos(w, HWND_TOP, m.rcMonitor.left, m.rcMonitor.top, m.rcMonitor.right - m.rcMonitor.left, m.rcMonitor.bottom - m.rcMonitor.top, SWP_FRAMECHANGED);
  }
  bool key(HWND w, WPARAM vk, LPARAM b, bool down, Hands &hands, bool screen) {
    if (vk == VK_F9 && screen) {
      if (down && !(b & (1 << 30))) press("numbers");
      return true;
    }
    if (vk == VK_F11 && screen) {
      if (down && !(b & (1 << 30))) full(w);
      return true;
    }
    int scan = int(b >> 16 & 0xff);
    bool e0 = (b >> 24 & 1) != 0;
    if (!scan) { // typed by a program
      const UINT s = MapVirtualKeyW(UINT(vk), MAPVK_VK_TO_VSC_EX);
      scan = int(s & 0x7f), e0 = (s & 0xff00) == 0xe000;
    }
    return hands.key(keyOfScan(scan, e0), down);
  }
  static void pressed(HWND w, int which, bool down, LPARAM b, Hands &hands, const Hands::Box &in) {
    hands.button(which, down, GET_X_LPARAM(b), GET_Y_LPARAM(b), in);
    if (hands.holds()) SetCapture(w); // a drag goes on outside the window
    else if (GetCapture() == w) ReleaseCapture();
  }
  static void rolled(HWND w, WPARAM a, LPARAM b, bool across, Hands &hands, const Hands::Box &in) {
    POINT p{GET_X_LPARAM(b), GET_Y_LPARAM(b)};
    ScreenToClient(w, &p);
    const double by = GET_WHEEL_DELTA_WPARAM(a) * 100.0 / WHEEL_DELTA;
    hands.wheel(across ? by : 0, across ? 0 : -by, p.x, p.y, in);
  }
  static void went(HWND w, LPARAM b, Hands &hands, const Hands::Box &in, ULONGLONG &last) { // a mouse may say it a thousand times a second
    hands.move(GET_X_LPARAM(b), GET_Y_LPARAM(b), in);
    if (!hands.waiting()) return;
    const ULONGLONG now = GetTickCount64();
    if (now - last >= 8) last = now, hands.flush();
    else SetTimer(w, 1, USER_TIMER_MINIMUM, nullptr);
  }

  // A pen's own messages (shared/viewer-pen.js). false: not a pen's, or over the toolbar: the system makes a mouse of it.
  bool pen(HWND w, UINT m, WPARAM a, Hands &hands, const Hands::Box &in, bool screen, LRESULT &done) {
    if (m == 0x02cc /* WM_TABLET_QUERYSYSTEMGESTURESTATUS */) return done = 0x1 | 0x8 | 0x10 | 0x10000, hands.on(); // no press and hold, no rings, no flicks
    if (m != WM_POINTERDOWN && m != WM_POINTERUP && m != WM_POINTERUPDATE && m != WM_POINTERLEAVE && m != WM_POINTERCAPTURECHANGED) return false;
    const UINT32 id = GET_POINTERID_WPARAM(a);
    POINTER_INPUT_TYPE type = PT_POINTER;
    if (!hands.on() || !GetPointerType(id, &type) || type != PT_PEN) return false;
    const double now = Hands::clock();
    if (m == WM_POINTERLEAVE || m == WM_POINTERCAPTURECHANGED) {
      if (m == WM_POINTERLEAVE || hands.penHeld()) hands.penAway(now);
      return false;
    }
    POINTER_PEN_INFO last{};
    if (!GetPointerPenInfo(id, &last)) return false;
    const auto sample = [&](const POINTER_PEN_INFO &i) {
      static const double tick = [] {
        LARGE_INTEGER f{};
        return QueryPerformanceFrequency(&f) && f.QuadPart ? 1000.0 / double(f.QuadPart) : 0;
      }();
      const POINTER_INFO &o = i.pointerInfo;
      POINT at = o.ptPixelLocation;
      ScreenToClient(w, &at);
      PenSample s;
      s.ms = o.PerformanceCount ? double(o.PerformanceCount) * tick : double(o.dwTime), s.x = at.x, s.y = at.y;
      const bool eraser = (i.penFlags & (PEN_FLAG_ERASER | PEN_FLAG_INVERTED)) != 0;
      s.p = i.penMask & PEN_MASK_PRESSURE ? i.pressure / 1024.0 : 0; // none: as a page's, 0
      s.tx = i.penMask & PEN_MASK_TILT_X ? i.tiltX : 0, s.ty = i.penMask & PEN_MASK_TILT_Y ? i.tiltY : 0, s.tw = i.penMask & PEN_MASK_ROTATION ? i.rotation : 0;
      s.buttons = (o.pointerFlags & POINTER_FLAG_FIRSTBUTTON ? eraser ? 32 : 1 : 0) | (o.pointerFlags & POINTER_FLAG_SECONDBUTTON ? 2 : 0);
      return s;
    };
    const PenSample s = sample(last);
    if (screen && !hands.penHeld()) { // the toolbar's: a mouse does there
      const bool down = m == WM_POINTERDOWN, there = m == WM_POINTERUPDATE && !penOurs_ ? overlay_.move(int(s.x), int(s.y), false, int64_t(GetTickCount64())) : overlay_.over(int(s.x), int(s.y));
      if (down) penOurs_ = there;
      const bool its = penOurs_ || there;
      if (m == WM_POINTERUP) penOurs_ = false;
      if (its) return hands.penThere() ? hands.penAway(now) : void(), false;
    }
    const bool eraser = (last.penFlags & (PEN_FLAG_ERASER | PEN_FLAG_INVERTED)) != 0;
    const POINTER_BUTTON_CHANGE_TYPE how = last.pointerInfo.ButtonChangeType;
    const int which = how == POINTER_CHANGE_SECONDBUTTON_DOWN || how == POINTER_CHANGE_SECONDBUTTON_UP ? 2 : eraser ? 5 : 0;
    if (m == WM_POINTERDOWN) return hands.penDown(s, which, in, now), true;
    if (m == WM_POINTERUP) return hands.penUp(s, which, in, now), true;
    std::vector<PenSample> all;
    UINT32 n = std::min<UINT32>(last.pointerInfo.historyCount, 256);
    std::vector<POINTER_PEN_INFO> l(n);
    if (n > 1 && GetPointerPenInfoHistory(id, &n, l.data())) for (size_t k = std::min<size_t>(n, l.size()); k > 0; k--) all.push_back(sample(l[k - 1])); // the newest comes first
    if (all.empty()) all.push_back(s);
    return hands.penMove(all, in, now), true;
  }

  // The mouse and keys over one of our windows; false: something else.
  bool hand(HWND w, UINT m, WPARAM a, LPARAM b, Hands &hands, const Hands::Box &in, ULONGLONG &last, bool screen, LRESULT &done) {
    done = 0;
    if (pen(w, m, a, hands, in, screen, done)) return true;
    const bool mouse = m == WM_MOUSEMOVE || m == WM_LBUTTONDOWN || m == WM_LBUTTONUP || m == WM_RBUTTONDOWN || m == WM_RBUTTONUP || m == WM_MBUTTONDOWN || m == WM_MBUTTONUP;
    if (mouse && !hands.holds() && hands.penRecent(Hands::clock())) return true; // the one the system makes of a pen
    switch (m) {
      case WM_MOUSEMOVE: return went(w, b, hands, in, last), true;
      case WM_TIMER: return a != 1 ? false : KillTimer(w, 1), last = GetTickCount64(), hands.flush(), true;
      case WM_LBUTTONDOWN: case WM_LBUTTONUP: return pressed(w, 0, m == WM_LBUTTONDOWN, b, hands, in), true;
      case WM_RBUTTONDOWN: case WM_RBUTTONUP: return pressed(w, 1, m == WM_RBUTTONDOWN, b, hands, in), true;
      case WM_MBUTTONDOWN: case WM_MBUTTONUP: return pressed(w, 2, m == WM_MBUTTONDOWN, b, hands, in), true;
      case WM_XBUTTONDOWN: case WM_XBUTTONUP: return pressed(w, GET_XBUTTON_WPARAM(a) == XBUTTON1 ? 3 : 4, m == WM_XBUTTONDOWN, b, hands, in), done = TRUE, true;
      case WM_MOUSEWHEEL: case WM_MOUSEHWHEEL: return rolled(w, a, b, m == WM_MOUSEHWHEEL, hands, in), true;
      case WM_KEYDOWN: case WM_SYSKEYDOWN: return key(w, a, b, true, hands, screen);
      case WM_KEYUP: case WM_SYSKEYUP: return key(w, a, b, false, hands, screen);
      case WM_SYSCHAR: return hands.on(); // else it rings, or opens the window's menu
    }
    return false;
  }

  // ---- what lies over the picture, on the window's thread ----

  void press(const std::string &id) {
    std::function<void(const std::string &)> fn;
    {
      std::lock_guard<std::mutex> l(tell_);
      fn = pressed_;
    }
    if (fn) fn(id);
  }
  void onTop(HWND w, bool on) { SetWindowPos(w, on ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE), overlay_.pinned(on); }
  static std::string narrow(const std::wstring &s) {
    std::string o(size_t(std::max(0, WideCharToMultiByte(CP_UTF8, 0, s.c_str(), int(s.size()), nullptr, 0, nullptr, nullptr))), 0);
    WideCharToMultiByte(CP_UTF8, 0, s.c_str(), int(s.size()), &o[0], int(o.size()), nullptr, nullptr);
    return o;
  }

  // ---- the title bar: ours, where the system's would be (its edges, shadow and snapping stay) ----

  SIZE edges(HWND w) const { // all that isn't picture
    RECT in{}, out{};
    GetClientRect(w, &in), GetWindowRect(w, &out);
    return {out.right - out.left - in.right, out.bottom - out.top - in.bottom + LONG(strip_)};
  }
  static int thick(HWND w) { // an edge to resize by
    const UINT d = GetDpiForWindow(w);
    return GetSystemMetricsForDpi(SM_CYSIZEFRAME, d) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, d);
  }
  bool framed(HWND w, UINT m, WPARAM a, LPARAM b, LRESULT &done) {
    if (!(GetWindowLongPtrW(w, GWL_STYLE) & WS_CAPTION)) return false; // full screen
    switch (m) {
      case WM_NCCALCSIZE: {
        if (!a) return false;
        RECT &r = reinterpret_cast<NCCALCSIZE_PARAMS *>(b)->rgrc[0];
        const LONG top = r.top;
        DefWindowProcW(w, m, a, b);
        r.top = top + (IsZoomed(w) ? thick(w) : 0); // as large as it goes, its edges are outside the screen
        return done = 0, true;
      }
      case WM_NCHITTEST: {
        done = DefWindowProcW(w, m, a, b);
        if (done != HTCLIENT) return true;
        POINT p{GET_X_LPARAM(b), GET_Y_LPARAM(b)};
        ScreenToClient(w, &p);
        if (p.y >= int(strip_)) return true;
        const auto part = overlay_.part(p.x, p.y);
        if (!IsZoomed(w) && p.y < thick(w) / 2) return done = HTTOP, true;
        if (part == Overlay::Part::Title) done = HTCAPTION;
        if (part == Overlay::Part::Largest) done = HTMAXBUTTON; // Windows 11 shows its layouts there
        return true;
      }
      // That button's are told of as the frame's.
      case WM_NCMOUSEMOVE: {
        POINT p{GET_X_LPARAM(b), GET_Y_LPARAM(b)};
        ScreenToClient(w, &p);
        if (!ncTracked_) {
          TRACKMOUSEEVENT t{sizeof t, TME_LEAVE | TME_NONCLIENT, w, 0};
          ncTracked_ = TrackMouseEvent(&t);
        }
        overlay_.move(p.x, p.y, false, int64_t(GetTickCount64()));
        return false;
      }
      case WM_NCMOUSELEAVE: return ncTracked_ = false, tracked_ ? void() : overlay_.left(int64_t(GetTickCount64())), false;
      case WM_NCLBUTTONDOWN: case WM_NCLBUTTONDBLCLK: return a == HTMAXBUTTON ? (maxHeld_ = true, done = 0, true) : false;
      case WM_NCLBUTTONUP:
        if (!std::exchange(maxHeld_, false) || a != HTMAXBUTTON) return false;
        return ShowWindow(w, IsZoomed(w) ? SW_RESTORE : SW_MAXIMIZE), done = 0, true;
      case WM_NCACTIVATE: return done = DefWindowProcW(w, m, a, -1), true; // without drawing the system's title bar
    }
    return false;
  }
  void overlays(HWND w) { // drawn again when something of it changed
    RECT r{};
    GetClientRect(w, &r);
    overlay_.state(!(GetWindowLongPtrW(w, GWL_STYLE) & WS_CAPTION), IsZoomed(w), GetForegroundWindow() == w);
    overlay_.size(r.right, r.bottom, GetDpiForWindow(w) / 96.0);
    strip_ = overlay_.strip();
    const int64_t now = int64_t(GetTickCount64());
    if (!overlay_.due(now)) return;
    auto l = std::make_shared<std::vector<Sheet>>(overlay_.draw(now));
    {
      std::lock_guard<std::mutex> g(pm_);
      sheets_ = std::move(l);
    }
    drawAgain();
  }
  bool ours(HWND w, UINT m, WPARAM a, LPARAM b) {
    if (m == WM_MOUSELEAVE) return tracked_ = false, overlay_.left(int64_t(GetTickCount64())), true;
    if (m == WM_MOUSEMOVE) {
      if (!tracked_) {
        TRACKMOUSEEVENT t{sizeof t, TME_LEAVE, w, 0};
        tracked_ = TrackMouseEvent(&t);
      }
      return overlay_.move(GET_X_LPARAM(b), GET_Y_LPARAM(b), (a & (MK_LBUTTON | MK_RBUTTON | MK_MBUTTON | MK_XBUTTON1 | MK_XBUTTON2)) != 0, int64_t(GetTickCount64()));
    }
    if (m == WM_LBUTTONDOWN || m == WM_LBUTTONUP) return overlay_.button(0, m == WM_LBUTTONDOWN, GET_X_LPARAM(b), GET_Y_LPARAM(b));
    if (m == WM_RBUTTONDOWN || m == WM_MBUTTONDOWN || m == WM_XBUTTONDOWN) return overlay_.button(1, true, GET_X_LPARAM(b), GET_Y_LPARAM(b));
    if (m != WM_MOUSEWHEEL && m != WM_MOUSEHWHEEL) return false;
    POINT p{GET_X_LPARAM(b), GET_Y_LPARAM(b)};
    ScreenToClient(w, &p);
    return overlay_.over(p.x, p.y);
  }
  void whereNow(HWND w) {
    if (kind_ != Screen || IsIconic(w) || !IsWindowVisible(w)) return;
    RECT r{};
    GetWindowRect(w, &r);
    At n;
    n.now = {r.left, r.top, r.right - r.left, r.bottom - r.top};
    n.full = !(GetWindowLongPtrW(w, GWL_STYLE) & WS_CAPTION);
    n.normal = n.full || IsZoomed(w) ? said_.normal : n.now;
    if (n.now == said_.now && n.normal == said_.normal && n.full == said_.full) return;
    std::function<void(const At &)> fn;
    {
      std::lock_guard<std::mutex> l(tell_);
      fn = atSaid_;
    }
    if (fn) said_ = n, fn(n);
  }
  // shared/screen-place.js: the grid with the fewest empty cells, wider than tall first. The cell's shape, not the picture's.
  void fill(HWND w, const RECT &to) {
    const int n = to.right, of = to.bottom;
    MONITORINFO m{};
    m.cbSize = sizeof m;
    if (n < 0 || of < 1 || !GetMonitorInfoW(MonitorFromPoint({to.left, to.top}, MONITOR_DEFAULTTONEAREST), &m)) return;
    const RECT &r = m.rcWork;
    const int cols = int(std::ceil(std::sqrt(of))), rows = (of + cols - 1) / cols, cw = (r.right - r.left) / cols, ch = (r.bottom - r.top) / rows;
    if (!(GetWindowLongPtrW(w, GWL_STYLE) & WS_CAPTION)) full(w);
    if (IsZoomed(w)) ShowWindow(w, SW_RESTORE);
    aspect_ = 0;
    SetWindowPos(w, nullptr, r.left + n % cols * cw, r.top + n / cols * ch, cw, ch, SWP_NOZORDER | SWP_NOACTIVATE);
  }
  struct Dropping final : IDropTarget { // files from the desktop
    WinView &v;
    explicit Dropping(WinView &o) : v(o) {}
    bool has = false;
    HRESULT __stdcall QueryInterface(REFIID id, void **to) override {
      if (id != IID_IUnknown && id != IID_IDropTarget) return *to = nullptr, E_NOINTERFACE;
      return *to = this, S_OK;
    }
    ULONG __stdcall AddRef() override { return 1; } // the view's, for as long as its window
    ULONG __stdcall Release() override { return 1; }
    HRESULT __stdcall DragEnter(IDataObject *d, DWORD, POINTL, DWORD *how) override {
      FORMATETC f{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
      has = d && d->QueryGetData(&f) == S_OK;
      v.overlay_.dragging(has);
      return *how = has ? DROPEFFECT_COPY : DROPEFFECT_NONE, S_OK;
    }
    HRESULT __stdcall DragOver(DWORD, POINTL, DWORD *how) override { return *how = has ? DROPEFFECT_COPY : DROPEFFECT_NONE, S_OK; }
    HRESULT __stdcall DragLeave() override { return v.overlay_.dragging(false), S_OK; }
    HRESULT __stdcall Drop(IDataObject *d, DWORD, POINTL at, DWORD *how) override {
      v.overlay_.dragging(false);
      *how = DROPEFFECT_NONE;
      FORMATETC f{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
      STGMEDIUM s{};
      if (!has || FAILED(d->GetData(&f, &s))) return S_OK;
      std::vector<std::string> paths;
      const HDROP drop = HDROP(s.hGlobal);
      const UINT count = DragQueryFileW(drop, 0xffffffff, nullptr, 0);
      for (UINT k = 0; k < count; k++) {
        std::wstring name(DragQueryFileW(drop, k, nullptr, 0) + 1, 0);
        name.resize(DragQueryFileW(drop, k, &name[0], UINT(name.size())));
        std::string text(name.size() * 3, 0);
        text.resize(size_t(std::max(0, WideCharToMultiByte(CP_UTF8, 0, name.c_str(), int(name.size()), &text[0], int(text.size()), nullptr, nullptr))));
        paths.push_back(text);
      }
      ReleaseStgMedium(&s);
      *how = DROPEFFECT_COPY;
      POINT p{at.x, at.y};
      ScreenToClient(v.win_, &p);
      double x = -1, y = -1;
      if (v.blank_ || !Hands::spot(p.x, p.y, v.box(v.win_), x, y)) x = y = -1;
      std::function<void(const std::vector<std::string> &, double, double)> fn;
      {
        std::lock_guard<std::mutex> l(v.tell_);
        fn = v.dropped_;
      }
      if (fn && !paths.empty()) fn(paths, x, y);
      return S_OK;
    }
  };

  LRESULT heard(HWND w, UINT m, WPARAM a, LPARAM b) {
    LRESULT done = 0;
    if (kind_ == Screen && framed(w, m, a, b, done)) return done;
    if (kind_ == Screen && ours(w, m, a, b)) return m == WM_XBUTTONDOWN;
    if (m == WM_TIMER && a == 2) return overlays(w), 0;
    if (hand(w, m, a, b, hands_, box(w), went_, kind_ == Screen, done)) return done;
    switch (m) {
      case WM_SETFOCUS: return kind_ == Menu ? void() : hands_.focus(true), 0;
      case WM_KILLFOCUS: return kind_ == Menu ? void() : hands_.focus(false), 0;
      case WM_MOUSEACTIVATE: if (kind_ == Menu) return MA_NOACTIVATE; break;
      case WM_SIZING:
        if (kind_ != Screen || aspect_ <= 0) break;
        {
          const SIZE edge = edges(w);
          return shaped(w, a, *reinterpret_cast<RECT *>(b), aspect_, &edge), TRUE;
        }
      case kOver: {
        const std::unique_ptr<Json> j(reinterpret_cast<Json *>(b));
        return overlay_.set(*j), 0;
      }
      case kAt: return said_ = {}, whereNow(w), 0;
      case kCell: {
        const std::unique_ptr<RECT> r(reinterpret_cast<RECT *>(b));
        return fill(w, *r), 0;
      }
      case WM_GETMINMAXINFO:
        if (kind_ == Screen) {
          const double k = GetDpiForWindow(w) / 96.0;
          reinterpret_cast<MINMAXINFO *>(b)->ptMinTrackSize = {LONG(360 * k), LONG(236 * k)};
        }
        if (kind_ == App && mostW_ > 0 && mostH_ > 0) {
          const SIZE s = around(w, mostW_, mostH_);
          MINMAXINFO &i = *reinterpret_cast<MINMAXINFO *>(b);
          i.ptMaxTrackSize = {s.cx, s.cy}, i.ptMaxSize = {std::min(i.ptMaxSize.x, s.cx), std::min(i.ptMaxSize.y, s.cy)};
        }
        return 0;
      case WM_ENTERSIZEMOVE: {
        RECT r{};
        GetClientRect(w, &r), held_ = {r.right, r.bottom};
        return 0;
      }
      case WM_EXITSIZEMOVE: {
        RECT r{};
        GetClientRect(w, &r);
        if (r.right != held_.cx || r.bottom != held_.cy) where(w, true);
        return 0;
      }
      case WM_MOVE: return where(w, false), whereNow(w), 0;
      case WM_DPICHANGED: {
        const RECT &r = *reinterpret_cast<RECT *>(b);
        return SetWindowPos(w, nullptr, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE), 0;
      }
      case kPlace: {
        const std::unique_ptr<RECT> r(reinterpret_cast<RECT *>(b));
        return put(w, *r, a != 0), 0;
      }
      case kMost: return mostW_ = int(a), mostH_ = int(b), 0;
      case kIcon: {
        const std::unique_ptr<Icon> i(reinterpret_cast<Icon *>(b));
        return wear(w, *i, icon_), 0;
      }
      case kCuts: {
        const std::unique_ptr<std::vector<Cut>> l(reinterpret_cast<std::vector<Cut> *>(b));
        return cut(*l), 0;
      }
      case kDress: {
        const std::unique_ptr<Dress> d(reinterpret_cast<Dress *>(b));
        return dressed(*d), 0;
      }
      case kLook: {
        const std::unique_ptr<std::pair<int64_t, Look>> l(reinterpret_cast<std::pair<int64_t, Look> *>(b));
        return looks(*l), 0;
      }
      case kHide: return GetWindowLongPtrW(w, GWL_STYLE) & WS_CAPTION ? void() : full(w), ShowWindow(w, SW_HIDE), 0;
      case WM_SETCURSOR: {
        POINT p{};
        if (kind_ != Screen || LOWORD(b) != HTCLIENT || !GetCursorPos(&p) || !ScreenToClient(w, &p) || blank_ || overlay_.over(p.x, p.y) || !hands_.over(p.x, p.y, box(w))) break;
        return SetCursor(nullptr), TRUE;
      }
      case WM_CLOSE: return kind_ == Screen ? void(ShowWindow(w, SW_HIDE)) : void(), tell("closed"), 0; // whoever made the view ends it
      case WM_SIZE:
        if (a == SIZE_MINIMIZED) small_ = true, tell("minimized");
        else if (std::exchange(small_, false)) tell("restored");
        if (kind_ == Screen && a != SIZE_MINIMIZED) overlays(w); // the title bar is as wide at once
        where(w, false), whereNow(w);
        return 0;
      case kEnd: {
        if (dropping_) RevokeDragDrop(w);
        for (const auto &p : std::vector<PartPtr>(parts_)) drop(p);
        return DestroyWindow(w), 0;
      }
      case kTitle: {
        const std::unique_ptr<std::wstring> t(reinterpret_cast<std::wstring *>(b));
        if (kind_ == Screen) overlay_.titled(narrow(*t));
        return SetWindowTextW(w, t->c_str()), 0;
      }
      case kFront: return ShowWindow(w, IsIconic(w) ? SW_RESTORE : SW_SHOW), SetForegroundWindow(w), whereNow(w), 0;
      case kFull: return (GetWindowLongPtrW(w, GWL_STYLE) & WS_CAPTION ? a != 0 : a == 0) ? full(w) : void(), 0;
      case kTop: return onTop(w, a != 0), 0;
      case kShape: return shape(w, int(a), int(b)), 0;
      case WM_DESTROY: return PostQuitMessage(0), 0;
      case WM_ERASEBKGND: return 1;
    }
    return DefWindowProcW(w, m, a, b);
  }

  bool open(const Picture &p) {
    t_.Reset();
    const MFT_REGISTER_TYPE_INFO in{MFMediaType_Video, p.codec == H265 ? MFVideoFormat_HEVC : MFVideoFormat_H264};
    IMFActivate **all = nullptr;
    UINT32 n = 0;
    if (FAILED(MFTEnumEx(MFT_CATEGORY_VIDEO_DECODER, MFT_ENUM_FLAG_SYNCMFT | MFT_ENUM_FLAG_SORTANDFILTER, &in, nullptr, &all, &n))) return false;
    for (UINT32 i = 0; i < n; i++) {
      if (!t_ && SUCCEEDED(all[i]->ActivateObject(IID_PPV_ARGS(&t_))) && !setUp(p)) t_.Reset();
      all[i]->Release();
    }
    CoTaskMemFree(all);
    codec_ = p.codec;
    if (!own_) sized(p.w, p.h);
    return !!t_;
  }

  // Not a new shape for each size: a busy stream may be scaled down and back.
  void sized(int w, int h) {
    if (w == w_ && h == h_) return;
    if (win_ && (!w_ || !h_ || std::abs(double(w_) / h_ - double(w) / h) > 0.02 * w_ / h_)) PostMessageW(win_, kShape, WPARAM(w), LPARAM(h));
    w_ = w, h_ = h, picture_ = uint64_t(uint32_t(w)) << 32 | uint32_t(h);
  }

  bool setUp(const Picture &p) {
    ComPtr<IMFAttributes> a;
    UINT32 aware = 0;
    if (SUCCEEDED(t_->GetAttributes(&a)) && a) {
      a->GetUINT32(MF_SA_D3D11_AWARE, &aware);
      a->SetUINT32(CODECAPI_AVLowLatencyMode, TRUE);
      a->SetUINT32(MF_LOW_LATENCY, TRUE);
    }
    if (aware && !pixels) { // for those it decodes in memory
      UINT token;
      if (!manager_ && (FAILED(MFCreateDXGIDeviceManager(&token, &manager_)) || FAILED(manager_->ResetDevice(device_.Get(), token)))) manager_.Reset();
      if (manager_) t_->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, ULONG_PTR(manager_.Get())); // refused: it decodes in memory
    }
    ComPtr<IMFMediaType> i;
    MFCreateMediaType(&i);
    i->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    i->SetGUID(MF_MT_SUBTYPE, p.codec == H265 ? MFVideoFormat_HEVC : MFVideoFormat_H264);
    i->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    MFSetAttributeSize(i.Get(), MF_MT_FRAME_SIZE, own_ ? 1920 : UINT32(p.w), own_ ? 1080 : UINT32(p.h)); // until it has read the picture's own
    if (FAILED(t_->SetInputType(0, i.Get(), 0)) || !outputType()) return false;
    t_->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0);
    t_->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0);
    return true;
  }

  bool outputType() {
    ComPtr<IMFMediaType> t;
    for (DWORD k = 0; SUCCEEDED(t_->GetOutputAvailableType(0, k, t.ReleaseAndGetAddressOf())); k++) {
      GUID g;
      if (FAILED(t->GetGUID(MF_MT_SUBTYPE, &g)) || g != MFVideoFormat_NV12) continue;
      UINT32 w = 0, h = 0, stride = 0;
      MFGetAttributeSize(t.Get(), MF_MT_FRAME_SIZE, &w, &h);
      if (FAILED(t->GetUINT32(MF_MT_DEFAULT_STRIDE, &stride))) stride = w;
      ow_ = w, oh_ = h, stride_ = INT32(stride);
      MFVideoArea seen{}; // without what's only there to fill the last blocks (1080 lines of 1088)
      const bool part = SUCCEEDED(t->GetBlob(MF_MT_MINIMUM_DISPLAY_APERTURE, reinterpret_cast<UINT8 *>(&seen), sizeof seen, nullptr)) && seen.Area.cx > 0 && seen.Area.cy > 0;
      seenW_ = part ? int(seen.Area.cx) : int(w), seenH_ = part ? int(seen.Area.cy) : int(h);
      return SUCCEEDED(t_->SetOutputType(0, t.Get(), 0));
    }
    return false;
  }

  bool output() {
    for (int changes = 0;;) {
      MFT_OUTPUT_STREAM_INFO info{};
      t_->GetOutputStreamInfo(0, &info);
      MFT_OUTPUT_DATA_BUFFER o{};
      ComPtr<IMFSample> own;
      if (!(info.dwFlags & (MFT_OUTPUT_STREAM_PROVIDES_SAMPLES | MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES))) {
        ComPtr<IMFMediaBuffer> b;
        if (FAILED(MFCreateSample(&own)) || FAILED(MFCreateMemoryBuffer(std::max<DWORD>(info.cbSize, 1024), &b))) return false;
        own->AddBuffer(b.Get());
        o.pSample = own.Get();
      }
      DWORD status;
      const HRESULT hr = t_->ProcessOutput(0, 1, &o, &status);
      if (o.pEvents) o.pEvents->Release();
      if (hr == MF_E_TRANSFORM_NEED_MORE_INPUT) return true;
      if (hr == MF_E_TRANSFORM_STREAM_CHANGE) {
        if (++changes > 4 || !outputType()) return false;
        continue;
      }
      if (FAILED(hr) || !o.pSample) return false;
      ComPtr<IMFSample> s;
      if (own) s = own;
      else s.Attach(o.pSample);
      {
        std::lock_guard<std::mutex> g(tell_);
        const double ms = clock() - began_;
        how_ = {"Media Foundation", manager_ != nullptr, how_.ms ? how_.ms * 0.9 + ms * 0.1 : ms};
      }
      if (own_ && seenW_ > 0 && seenH_ > 0) sized(seenW_, seenH_);
      ComPtr<IMFMediaBuffer> b;
      if (SUCCEEDED(s->GetBufferByIndex(0, &b)) && (canDraw_ || pixels)) canDraw_ ? draw(b.Get()) : hand(b.Get());
      LONGLONG at = 0;
      s->GetSampleTime(&at);
      if (decoded) decoded(uint32_t(at / 10), w_, h_);
    }
  }

  // ---- the window ----

  bool drawing() {
    ComPtr<ID3DBlob> v, f, err;
    if (FAILED(D3DCompile(kShader, sizeof kShader - 1, nullptr, nullptr, nullptr, "vert", "vs_4_0", 0, 0, &v, &err))) return false;
    if (FAILED(D3DCompile(kShader, sizeof kShader - 1, nullptr, nullptr, nullptr, "frag", "ps_4_0", 0, 0, &f, &err))) return false;
    device_->CreateVertexShader(v->GetBufferPointer(), v->GetBufferSize(), nullptr, &vert_);
    device_->CreatePixelShader(f->GetBufferPointer(), f->GetBufferSize(), nullptr, &frag_);
    if (FAILED(D3DCompile(kShader, sizeof kShader - 1, nullptr, nullptr, nullptr, "over", "ps_4_0", 0, 0, &f, &err))) return false;
    device_->CreatePixelShader(f->GetBufferPointer(), f->GetBufferSize(), nullptr, &overFrag_);
    D3D11_BLEND_DESC mix{};
    mix.RenderTarget[0].BlendEnable = TRUE, mix.RenderTarget[0].RenderTargetWriteMask = D3D11_COLOR_WRITE_ENABLE_ALL;
    mix.RenderTarget[0].SrcBlend = mix.RenderTarget[0].SrcBlendAlpha = D3D11_BLEND_ONE, mix.RenderTarget[0].DestBlend = mix.RenderTarget[0].DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
    mix.RenderTarget[0].BlendOp = mix.RenderTarget[0].BlendOpAlpha = D3D11_BLEND_OP_ADD;
    device_->CreateBlendState(&mix, &mix_);
    D3D11_SAMPLER_DESC s{};
    s.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR, s.AddressU = s.AddressV = s.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP, s.MaxLOD = D3D11_FLOAT32_MAX;
    device_->CreateSamplerState(&s, &sampler_);
    const D3D11_BUFFER_DESC c{32, D3D11_USAGE_DEFAULT, D3D11_BIND_CONSTANT_BUFFER, 0, 0, 0};
    device_->CreateBuffer(&c, nullptr, &fit_);
    return chainOf(win_, chain_) && vert_ && frag_ && sampler_ && fit_;
  }
  bool chainOf(HWND w, ComPtr<IDXGISwapChain1> &to) {
    ComPtr<IDXGIDevice> d;
    ComPtr<IDXGIAdapter> a;
    ComPtr<IDXGIFactory2> factory;
    if (FAILED(device_.As(&d)) || FAILED(d->GetAdapter(&a)) || FAILED(a->GetParent(IID_PPV_ARGS(&factory)))) return false;
    ComPtr<IDXGIFactory5> five;
    BOOL tear = FALSE;
    if (SUCCEEDED(factory.As(&five))) five->CheckFeatureSupport(DXGI_FEATURE_PRESENT_ALLOW_TEARING, &tear, sizeof tear);
    tear_ = tear;
    DXGI_SWAP_CHAIN_DESC1 x{};
    x.Format = DXGI_FORMAT_B8G8R8A8_UNORM, x.SampleDesc.Count = 1, x.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT, x.BufferCount = 2;
    x.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD, x.Scaling = DXGI_SCALING_STRETCH;
    x.Flags = tear ? DXGI_SWAP_CHAIN_FLAG_ALLOW_TEARING : 0;
    if (FAILED(factory->CreateSwapChainForHwnd(device_.Get(), w, &x, nullptr, nullptr, &to))) return false;
    factory->MakeWindowAssociation(w, DXGI_MWA_NO_ALT_ENTER);
    return true;
  }

  bool textures(UINT w, UINT h) {
    if (y_ && tw_ == w && th_ == h) return true;
    y_.Reset(), c_.Reset(), nv_.Reset(), yv_.Reset(), cv_.Reset();
    tw_ = w, th_ = h;
    D3D11_TEXTURE2D_DESC t{};
    t.Width = w, t.Height = h, t.MipLevels = t.ArraySize = 1, t.SampleDesc.Count = 1, t.BindFlags = D3D11_BIND_SHADER_RESOURCE;
    t.Format = DXGI_FORMAT_R8_UNORM;
    if (FAILED(device_->CreateTexture2D(&t, nullptr, &y_))) return false;
    t.Width = w / 2, t.Height = h / 2, t.Format = DXGI_FORMAT_R8G8_UNORM;
    return SUCCEEDED(device_->CreateTexture2D(&t, nullptr, &c_)) && SUCCEEDED(device_->CreateShaderResourceView(y_.Get(), nullptr, &yv_)) && SUCCEEDED(device_->CreateShaderResourceView(c_.Get(), nullptr, &cv_));
  }

  bool fromGpu(IMFDXGIBuffer *g) {
    ComPtr<ID3D11Texture2D> from;
    UINT slice = 0;
    if (FAILED(g->GetResource(IID_PPV_ARGS(&from)))) return false;
    g->GetSubresourceIndex(&slice);
    D3D11_TEXTURE2D_DESC d;
    from->GetDesc(&d);
    if (!nv_ || nw_ != d.Width || nh_ != d.Height) {
      nv_.Reset(), nyv_.Reset(), ncv_.Reset();
      d.ArraySize = d.MipLevels = 1, d.BindFlags = D3D11_BIND_SHADER_RESOURCE, d.MiscFlags = 0, d.CPUAccessFlags = 0, d.Usage = D3D11_USAGE_DEFAULT;
      if (FAILED(device_->CreateTexture2D(&d, nullptr, &nv_))) return false;
      D3D11_SHADER_RESOURCE_VIEW_DESC v{};
      v.ViewDimension = D3D11_SRV_DIMENSION_TEXTURE2D, v.Texture2D.MipLevels = 1, v.Format = DXGI_FORMAT_R8_UNORM;
      if (FAILED(device_->CreateShaderResourceView(nv_.Get(), &v, &nyv_))) return false;
      v.Format = DXGI_FORMAT_R8G8_UNORM;
      if (FAILED(device_->CreateShaderResourceView(nv_.Get(), &v, &ncv_))) return false;
      nw_ = d.Width, nh_ = d.Height;
    }
    context_->CopySubresourceRegion(nv_.Get(), 0, 0, 0, 0, from.Get(), slice, nullptr);
    show(nyv_.Get(), ncv_.Get(), float(w_) / float(nw_), float(h_) / float(nh_));
    return true;
  }

  void hand(IMFMediaBuffer *b) {
    BYTE *d = nullptr;
    DWORD n = 0;
    LONG pitch = stride_;
    ComPtr<IMF2DBuffer> two;
    const bool flat = FAILED(b->QueryInterface(IID_PPV_ARGS(&two))) || FAILED(two->Lock2D(&d, &pitch));
    if (flat && FAILED(b->Lock(&d, nullptr, &n))) return;
    if (pitch >= LONG(ow_) && (!flat || uint64_t(n) >= uint64_t(pitch) * oh_ * 3 / 2)) {
      Pixels p;
      p.y = d, p.u = d + size_t(pitch) * oh_, p.v = p.u + 1, p.yStride = p.cStride = int(pitch), p.cStep = 2, p.w = std::min(w_, int(ow_)), p.h = std::min(h_, int(oh_));
      pixels(p);
    }
    if (flat) b->Unlock();
    else two->Unlock2D();
  }

  void draw(IMFMediaBuffer *b) {
    ComPtr<IMFDXGIBuffer> g;
    if (SUCCEEDED(b->QueryInterface(IID_PPV_ARGS(&g))) && fromGpu(g.Get())) return;
    BYTE *d = nullptr;
    DWORD n = 0;
    LONG pitch = stride_;
    ComPtr<IMF2DBuffer> two;
    const bool flat = FAILED(b->QueryInterface(IID_PPV_ARGS(&two))) || FAILED(two->Lock2D(&d, &pitch));
    if (flat && FAILED(b->Lock(&d, nullptr, &n))) return;
    if (pitch >= LONG(ow_) && (!flat || uint64_t(n) >= uint64_t(pitch) * oh_ * 3 / 2) && textures(ow_ & ~1u, oh_ & ~1u)) {
      context_->UpdateSubresource(y_.Get(), 0, nullptr, d, UINT(pitch), 0);
      context_->UpdateSubresource(c_.Get(), 0, nullptr, d + size_t(pitch) * oh_, UINT(pitch), 0);
      show(yv_.Get(), cv_.Get(), float(w_) / float(ow_), float(h_) / float(oh_));
    }
    if (flat) b->Unlock();
    else two->Unlock2D();
  }

  void show(ID3D11ShaderResourceView *y, ID3D11ShaderResourceView *c, float u, float v) {
    blank_ = false;
    lastY_ = y, lastC_ = c, lastU_ = std::min(u, 1.0f), lastV_ = std::min(v, 1.0f);
    if (fgOn_ && !fg_) {
      fg_ = std::make_unique<FrameGen>(device_.Get(), context_.Get(), sampler_.Get());
      if (!fg_->ok()) fg_.reset(), fgOn_ = false; // this graphics card can't
    }
    if (fg_) { // drawn at the next refresh
      fgAt_ = clock();
      fg_->came(UINT(w_), UINT(h_), fgAt_, [this] { picture(1, 1, Cut{0, 0, 0, 1, 1, {}}); });
      if (!fg_->ok()) fg_.reset(), fgOn_ = false;
      else return showParts();
    }
    draw(win_, chain_, target_, cw_, ch_, Cut{0, 0, 0, 1, 1, {}});
    showParts();
  }
  void again() { // under m_
    {
      std::lock_guard<std::mutex> g(pm_);
      if (closing_) return;
    }
    if (canDraw_ && chain_) draw(win_, chain_, target_, cw_, ch_, Cut{0, 0, 0, 1, 1, {}});
  }
  void overPicture(UINT w, UINT h) { // the sheets, as the window's thread drew them last
    std::shared_ptr<const std::vector<Sheet>> l;
    {
      std::lock_guard<std::mutex> g(pm_);
      l = sheets_;
    }
    std::map<uint64_t, ComPtr<ID3D11ShaderResourceView>> kept;
    if (l && !l->empty() && mix_ && overFrag_) {
      context_->OMSetBlendState(mix_.Get(), nullptr, 0xffffffff);
      context_->PSSetShader(overFrag_.Get(), nullptr, 0);
      for (const Sheet &s : *l) {
        auto &view = kept[s.version] = held2_[s.version];
        if (!view) {
          D3D11_TEXTURE2D_DESC t{};
          t.Width = UINT(s.w), t.Height = UINT(s.h), t.MipLevels = t.ArraySize = 1, t.SampleDesc.Count = 1, t.BindFlags = D3D11_BIND_SHADER_RESOURCE, t.Format = DXGI_FORMAT_B8G8R8A8_UNORM;
          const D3D11_SUBRESOURCE_DATA px{s.px.data(), UINT(s.w * 4), 0};
          ComPtr<ID3D11Texture2D> made;
          if (FAILED(device_->CreateTexture2D(&t, &px, &made)) || FAILED(device_->CreateShaderResourceView(made.Get(), nullptr, &view))) continue;
        }
        const float fit[8] = {float(s.w) / w, float(s.h) / h, 1, 1, 0, 0, (2.0f * s.x + s.w) / w - 1, (2.0f * s.y + s.h) / h - 1};
        context_->UpdateSubresource(fit_.Get(), 0, nullptr, fit, 0, 0);
        context_->PSSetShaderResources(2, 1, view.GetAddressOf());
        context_->Draw(4, 0);
      }
      ID3D11ShaderResourceView *none = nullptr;
      context_->PSSetShaderResources(2, 1, &none);
      context_->OMSetBlendState(nullptr, nullptr, 0xffffffff);
    }
    held2_ = std::move(kept);
  }
  void showParts() { // under m_
    if (!canDraw_) return;
    std::vector<std::pair<PartPtr, Cut>> l;
    {
      std::lock_guard<std::mutex> g(pm_);
      if (closing_) return;
      for (const auto &p : parts_) l.push_back({p, p->c});
    }
    for (const auto &[p, cut] : l) if (p->chain || chainOf(p->win, p->chain)) draw(p->win, p->chain, p->target, p->w, p->h, cut);
  }
  // Into what's bound: across w and h of it. rgb: this picture instead.
  void picture(float w, float h, const Cut &part, ID3D11ShaderResourceView *rgb = nullptr, bool some = true) {
    const float u = rgb ? 1 : lastU_, v = rgb ? 1 : lastV_;
    const float fit[8] = {w, h, u * float(part.w), v * float(part.h), u * float(part.x), v * float(part.y), 0, 0};
    context_->UpdateSubresource(fit_.Get(), 0, nullptr, fit, 0, 0);
    context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
    context_->VSSetShader(vert_.Get(), nullptr, 0);
    context_->VSSetConstantBuffers(0, 1, fit_.GetAddressOf());
    context_->PSSetShader(rgb ? overFrag_.Get() : frag_.Get(), nullptr, 0);
    ID3D11ShaderResourceView *views[3] = {rgb ? nullptr : lastY_.Get(), rgb ? nullptr : lastC_.Get(), rgb};
    context_->PSSetShaderResources(0, 3, views);
    context_->PSSetSamplers(0, 1, sampler_.GetAddressOf());
    if (some) context_->Draw(4, 0);
    ID3D11ShaderResourceView *none[3] = {};
    context_->PSSetShaderResources(0, 3, none);
  }
  // The picture, or the part of it that `part` is, as large as it goes into a window.
  void draw(HWND win, ComPtr<IDXGISwapChain1> &chain, ComPtr<ID3D11RenderTargetView> &target, UINT &cw, UINT &ch, const Cut &part) {
    RECT r{};
    GetClientRect(win, &r);
    const UINT w = UINT(r.right), h = UINT(r.bottom);
    if (!w || !h) return; // minimised
    if (!target || w != cw || h != ch) {
      target.Reset();
      context_->ClearState();
      chain->ResizeBuffers(0, w, h, DXGI_FORMAT_UNKNOWN, tear_ ? DXGI_SWAP_CHAIN_FLAG_ALLOW_TEARING : 0);
      ComPtr<ID3D11Texture2D> back;
      if (FAILED(chain->GetBuffer(0, IID_PPV_ARGS(&back))) || FAILED(device_->CreateRenderTargetView(back.Get(), nullptr, &target))) return;
      cw = w, ch = h;
    }
    const float black[4] = {0, 0, 0, 1};
    context_->ClearRenderTargetView(target.Get(), black);
    const bool some = lastY_ && w_ > 0 && h_ > 0, main = win == win_ && kind_ == Screen;
    if (!some && !main) return void(chain->Present(0, tear_ ? DXGI_PRESENT_ALLOW_TEARING : 0));
    const bool made = main && fg_ && fg_->now();
    const float pw = float(w_ * part.w), ph = float(h_ * part.h), by = some ? std::min(float(w) / pw, (float(h) - (main ? float(int(strip_)) : 0)) / ph) : 0;
    const float top = main ? std::min(float(int(strip_)), float(h) - 1) : 0, tall = float(h) - top; // the title bar is above the picture
    const D3D11_VIEWPORT port{0, top, float(w), tall, 0, 1}, whole{0, 0, float(w), float(h), 0, 1};
    context_->OMSetRenderTargets(1, target.GetAddressOf(), nullptr);
    context_->RSSetViewports(1, &port);
    picture(pw * by / w, ph * by / tall, part, made ? fg_->now() : nullptr, some);
    if (main) context_->RSSetViewports(1, &whole), overPicture(w, h);
    chain->Present(0, tear_ ? DXGI_PRESENT_ALLOW_TEARING : 0);
  }

  void pump(const std::string &title, std::promise<HWND> &made) {
    hands_.say = [this](const Hand &h) {
      std::function<void(const Hand &)> fn;
      {
        std::lock_guard<std::mutex> l(tell_);
        fn = hand_;
      }
      if (fn) fn(h);
    };
    WNDCLASSW c{};
    c.lpfnWndProc = [](HWND w, UINT m, WPARAM a, LPARAM b) -> LRESULT {
      if (m == WM_NCCREATE) SetWindowLongPtrW(w, GWLP_USERDATA, LONG_PTR(reinterpret_cast<CREATESTRUCTW *>(b)->lpCreateParams));
      if (const auto me = reinterpret_cast<WinView *>(GetWindowLongPtrW(w, GWLP_USERDATA))) return me->heard(w, m, a, b);
      return DefWindowProcW(w, m, a, b);
    };
    c.hInstance = GetModuleHandleW(nullptr);
    c.lpszClassName = L"TwinDeskStream";
    c.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32512)); // the arrow
    RegisterClassW(&c);
    HWND w = CreateWindowExW(kind_ == Menu ? WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE : 0, c.lpszClassName, wide(title).c_str(), (kind_ == Menu ? WS_POPUP : WS_OVERLAPPEDWINDOW) | (away_ ? 0 : WS_VISIBLE), first_.w > 0 ? first_.x : CW_USEDEFAULT, first_.w > 0 ? first_.y : CW_USEDEFAULT, first_.w > 0 ? first_.w : 1280, first_.w > 0 ? first_.h : 760, nullptr, nullptr, c.hInstance, this);
    if (w) ImmAssociateContext(w, nullptr); // an input method would keep keys
    Dropping target(*this);
    const bool ole = w && kind_ == Screen && SUCCEEDED(OleInitialize(nullptr));
    if (w && kind_ == Screen) {
      overlay_.frame(Overlay::Frame::Own), overlay_.titled(title);
      overlays(w);
      SetWindowPos(w, nullptr, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
      overlay_.pressed = [this, w](const std::string &id) {
        if (id == "min") return void(ShowWindow(w, SW_MINIMIZE));
        if (id == "max") return void(ShowWindow(w, IsZoomed(w) ? SW_RESTORE : SW_MAXIMIZE)); // by a pen
        if (id == "shut") return void(PostMessageW(w, WM_CLOSE, 0, 0));
        if (id == "full") return full(w), whereNow(w);
        if (id == "pin") return onTop(w, !(GetWindowLongPtrW(w, GWL_EXSTYLE) & WS_EX_TOPMOST));
        press(id);
      };
      SetTimer(w, 2, 15, nullptr);
      dropping_ = ole && SUCCEEDED(RegisterDragDrop(w, &target));
    }
    made.set_value(w);
    if (!w) return;
    MSG m;
    while (GetMessageW(&m, nullptr, 0, 0) > 0) TranslateMessage(&m), DispatchMessageW(&m);
    if (ole) OleUninitialize();
  }

  const bool away_;
  const Kind kind_;
  const Rect4 first_;
  Overlay overlay_; // the window's thread's, as the next
  At said_;
  double aspect_ = 0;
  bool penOurs_ = false, tracked_ = false, ncTracked_ = false, maxHeld_ = false, dropping_ = false;
  std::function<void(const std::string &)> pressed_; // under tell_, as the next two
  std::function<void(const std::vector<std::string> &, double, double)> dropped_;
  std::function<void(const At &)> atSaid_;
  std::shared_ptr<const std::vector<Sheet>> sheets_; // under pm_
  std::map<uint64_t, ComPtr<ID3D11ShaderResourceView>> held2_; // under m_: as they were drawn last
  ComPtr<ID3D11PixelShader> overFrag_;
  ComPtr<ID3D11BlendState> mix_;
  std::atomic<bool> blank_{true};
  std::atomic<int> strip_{0}; // the title bar's height; 0: full screen
  static double clock() { return double(clockUs()) / 1000; }
  std::unique_ptr<FrameGen> fg_; // under m_, as the next two
  double fgAt_ = 0, began_ = 0;
  std::atomic<bool> fgOn_{false};
  std::thread gen_;
  How how_; // under tell_
  std::mutex m_, tell_;
  std::function<void(const char *)> told_; // under tell_, as what's next
  const char *state_ = nullptr;
  std::function<void(const Hand &)> hand_;
  std::function<void(const Place &)> placed_;
  Hands hands_;
  std::atomic<uint64_t> picture_{0}; // w_ and h_, for the window's thread
  ULONGLONG went_ = 0; // that thread's, as the next
  WINDOWPLACEMENT before_{};
  bool small_ = false, there_ = false; // the window's thread, as the next
  int mostW_ = 0, mostH_ = 0;
  SIZE held_{};
  HICON icon_ = nullptr;
  bool ok_ = false, canDraw_ = false, tear_ = false;
  std::promise<bool> started_;
  std::mutex pm_; // held for moments, and never while m_ is waited for; the window's thread takes only this one
  std::condition_variable again_;
  bool over_ = false, redraw_ = false, closing_ = false;
  std::vector<PartPtr> parts_, dead_; // dead_: what was drawn there is still to go
  std::function<void(int64_t, const char *, const Room &)> cutSaid_; // under tell_
  ComPtr<ID3D11ShaderResourceView> lastY_, lastC_; // the picture shown now
  float lastU_ = 1, lastV_ = 1;
  std::thread media_, pump_;
  HWND win_ = nullptr;
  ComPtr<ID3D11Device> device_;
  ComPtr<ID3D11DeviceContext> context_;
  ComPtr<IMFTransform> t_;
  ComPtr<IMFDXGIDeviceManager> manager_;
  uint8_t codec_ = 0;
  int w_ = 0, h_ = 0, seenW_ = 0, seenH_ = 0;
  bool own_ = false; // the size is the picture's own
  UINT32 ow_ = 0, oh_ = 0;
  LONG stride_ = 0;
  ComPtr<IDXGISwapChain1> chain_;
  ComPtr<ID3D11RenderTargetView> target_;
  ComPtr<ID3D11VertexShader> vert_;
  ComPtr<ID3D11PixelShader> frag_;
  ComPtr<ID3D11SamplerState> sampler_;
  ComPtr<ID3D11Buffer> fit_;
  ComPtr<ID3D11Texture2D> y_, c_, nv_;
  ComPtr<ID3D11ShaderResourceView> yv_, cv_, nyv_, ncv_;
  UINT tw_ = 0, th_ = 0, nw_ = 0, nh_ = 0, cw_ = 0, ch_ = 0;
};

} // namespace

std::unique_ptr<View> View::make(bool window, const std::string &title, bool hidden, Kind kind, const Rect4 &at) { return std::make_unique<WinView>(window, title, hidden, kind, at); }

} // namespace td
