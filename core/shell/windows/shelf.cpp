// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Shelf's window (../shelf.h) on Windows: Win32's window and drags, drawn with Direct2D without the graphics card (it's small).
#include "../shelf.h"
#include "shelfwindow.h"
#include <commctrl.h>
#include <d2d1.h>
#include <dwmapi.h>
#include <dwrite.h>
#include <shellapi.h>
#include <shlobj.h>
#include <windowsx.h>

namespace td {
namespace {

ID2D1Factory *d2d() {
  static const ComPtr<ID2D1Factory> f = [] { ComPtr<ID2D1Factory> x; D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, __uuidof(ID2D1Factory), nullptr, reinterpret_cast<void **>(x.GetAddressOf())); return x; }();
  return f.Get();
}
IDWriteFactory *dwrite() {
  static const ComPtr<IDWriteFactory> f = [] { ComPtr<IDWriteFactory> x; DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory), reinterpret_cast<IUnknown **>(x.GetAddressOf())); return x; }();
  return f.Get();
}
float f(double v) { return float(v); }
D2D1_RECT_F rect(const ShelfBox &b) { return {f(b.x), f(b.y), f(b.x + b.w), f(b.y + b.h)}; }

class Paint final : public ShelfPaint {
public:
  explicit Paint(ID2D1RenderTarget *t) : t_(t) { t->CreateSolidColorBrush(D2D1_COLOR_F{0, 0, 0, 1}, D2D1_BRUSH_PROPERTIES{1, {1, 0, 0, 1, 0, 0}}, &brush_); }
  void fill(const ShelfBox &b, double r, ShelfColour c) override {
    if (r <= 0) t_->FillRectangle(rect(b), with(c));
    else t_->FillRoundedRectangle(D2D1_ROUNDED_RECT{rect(b), f(r), f(r)}, with(c));
  }
  void stroke(const ShelfBox &b, double r, double w, ShelfColour c, bool dashed) override {
    static const ComPtr<ID2D1StrokeStyle> dashes = [] {
      ComPtr<ID2D1StrokeStyle> s;
      const float l[] = {3, 3};
      d2d()->CreateStrokeStyle(D2D1_STROKE_STYLE_PROPERTIES{D2D1_CAP_STYLE_FLAT, D2D1_CAP_STYLE_FLAT, D2D1_CAP_STYLE_FLAT, D2D1_LINE_JOIN_MITER, 10, D2D1_DASH_STYLE_CUSTOM, 0}, l, 2, &s);
      return s;
    }();
    t_->DrawRoundedRectangle(D2D1_ROUNDED_RECT{rect(b.in(w / 2)), f(std::max(0.0, r - w / 2)), f(std::max(0.0, r - w / 2))}, with(c), f(w), dashed ? dashes.Get() : nullptr);
  }
  void text(const ShelfBox &b, const std::string &s, double size, int weight, ShelfColour c, Align a, bool wrap, double line) override {
    const auto l = layout(s, size, weight, std::max(0.0, b.w), std::max(b.h, line), wrap);
    if (!l) return;
    l->SetTextAlignment(a == Middle ? DWRITE_TEXT_ALIGNMENT_CENTER : DWRITE_TEXT_ALIGNMENT_LEADING);
    if (wrap) l->SetLineSpacing(DWRITE_LINE_SPACING_METHOD_UNIFORM, f(line), f((line - size * 1.33) / 2 + size * 1.08));
    else l->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
    t_->DrawTextLayout(D2D1_POINT_2F{f(b.x), f(b.y)}, l.Get(), with(c), D2D1_DRAW_TEXT_OPTIONS_CLIP);
  }
  void path(const ShelfPath &p, const ShelfBox &b, ShelfColour c) override {
    ComPtr<ID2D1PathGeometry> g;
    ComPtr<ID2D1GeometrySink> s;
    if (FAILED(d2d()->CreatePathGeometry(&g)) || FAILED(g->Open(&s))) return;
    s->SetFillMode(D2D1_FILL_MODE_WINDING);
    bool open = false;
    for (const auto &x : p.steps) {
      const D2D1_POINT_2F one{f(x.p[0]), f(x.p[1])};
      if (x.k == 'M' || x.k == 'Z') {
        if (open) s->EndFigure(D2D1_FIGURE_END_CLOSED);
        if ((open = x.k == 'M')) s->BeginFigure(one, D2D1_FIGURE_BEGIN_FILLED);
      } else if (x.k == 'L') s->AddLine(one);
      else s->AddBezier(D2D1_BEZIER_SEGMENT{one, {f(x.p[2]), f(x.p[3])}, {f(x.p[4]), f(x.p[5])}});
    }
    if (open) s->EndFigure(D2D1_FIGURE_END_CLOSED);
    if (FAILED(s->Close())) return;
    const D2D1_MATRIX_3X2_F was = [&] { D2D1_MATRIX_3X2_F m; t_->GetTransform(&m); return m; }();
    t_->SetTransform(D2D1_MATRIX_3X2_F{f(b.w / 24), 0, 0, f(b.h / 24), f(b.x), f(b.y)});
    t_->FillGeometry(g.Get(), with(c));
    t_->SetTransform(was);
  }
  void clip(const ShelfBox &b, double r) override {
    ComPtr<ID2D1RoundedRectangleGeometry> g;
    ComPtr<ID2D1Layer> layer;
    const bool round = r > 0 && SUCCEEDED(d2d()->CreateRoundedRectangleGeometry(D2D1_ROUNDED_RECT{rect(b), f(r), f(r)}, &g)) && SUCCEEDED(t_->CreateLayer(nullptr, &layer));
    if (round) t_->PushLayer(D2D1_LAYER_PARAMETERS{rect(b), g.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE, {1, 0, 0, 1, 0, 0}, 1, nullptr, D2D1_LAYER_OPTIONS_NONE}, layer.Get());
    else t_->PushAxisAlignedClip(rect(b), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE);
    clips_.push_back(round);
  }
  void unclip() override {
    clips_.back() ? t_->PopLayer() : t_->PopAxisAlignedClip();
    clips_.pop_back();
  }
  double width(const std::string &s, double size, int weight) override {
    const auto l = layout(s, size, weight, 1e5, 1e3, false);
    DWRITE_TEXT_METRICS m{};
    return l && SUCCEEDED(l->GetMetrics(&m)) ? m.widthIncludingTrailingWhitespace : 0;
  }
  int lines(const std::string &s, double size, int weight, double w) override {
    const auto l = layout(s, size, weight, w, 1e4, true);
    DWRITE_TEXT_METRICS m{};
    return l && SUCCEEDED(l->GetMetrics(&m)) ? std::max(1, int(m.lineCount)) : 1;
  }

private:
  ID2D1Brush *with(ShelfColour c) { return brush_->SetColor(D2D1_COLOR_F{f(c.r), f(c.g), f(c.b), f(c.a)}), brush_.Get(); }
  static ComPtr<IDWriteTextLayout> layout(const std::string &s, double size, int weight, double w, double h, bool wrap) {
    static std::map<std::pair<double, int>, ComPtr<IDWriteTextFormat>> formats;
    ComPtr<IDWriteTextLayout> l;
    auto &t = formats[{size, weight}];
    // Segoe UI has 400, 600 and 700: the next one there is, as a page takes it.
    if (!t && FAILED(dwrite()->CreateTextFormat(L"Segoe UI", nullptr, DWRITE_FONT_WEIGHT(weight > 600 ? 700 : weight > 500 ? 600 : 400), DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, f(size), L"", &t))) return l;
    const std::wstring x = wide(s);
    if (FAILED(dwrite()->CreateTextLayout(x.c_str(), UINT32(x.size()), t.Get(), f(w), f(h), &l))) return l;
    l->SetWordWrapping(wrap ? DWRITE_WORD_WRAPPING_WRAP : DWRITE_WORD_WRAPPING_NO_WRAP);
    if (!wrap) {
      ComPtr<IDWriteInlineObject> dots;
      const DWRITE_TRIMMING cut{DWRITE_TRIMMING_GRANULARITY_CHARACTER, 0, 0};
      if (SUCCEEDED(dwrite()->CreateEllipsisTrimmingSign(t.Get(), &dots))) l->SetTrimming(&cut, dots.Get());
    }
    return l;
  }
  ID2D1RenderTarget *const t_;
  ComPtr<ID2D1SolidColorBrush> brush_;
  std::vector<bool> clips_;
};

constexpr wchar_t kClass[] = L"TwinDeskShelf";
constexpr UINT_PTR kTick = 1, kTip = 1;

} // namespace

struct ShelfWindow::Data final : IDropTarget {
  Shell &shell;
  const int id;
  HWND win = nullptr, tips = nullptr;
  Shelf shelf{false};
  bool focus = true, shown = false, files = false, inside = false;
  Json bounds;
  ComPtr<ID2D1HwndRenderTarget> target;
  ComPtr<IDropTargetHelper> image;
  std::string tip;

  Data(Shell &s, int n) : shell(s), id(n) {}
  double scale() const { return GetDpiForWindow(win) / 96.0; }
  void arm() {
    const int ms = shelf.wait();
    ms < 0 ? KillTimer(win, kTick) : SetTimer(win, kTick, UINT(std::max(ms, 10)), nullptr);
  }

  // ---- drawing ----
  void draw() {
    PAINTSTRUCT p;
    BeginPaint(win, &p);
    RECT r;
    GetClientRect(win, &r);
    const D2D1_SIZE_U size{UINT32(r.right), UINT32(r.bottom)};
    const float dpi = float(GetDpiForWindow(win));
    if (!target && d2d()) d2d()->CreateHwndRenderTarget(D2D1_RENDER_TARGET_PROPERTIES{D2D1_RENDER_TARGET_TYPE_SOFTWARE, {DXGI_FORMAT_UNKNOWN, D2D1_ALPHA_MODE_UNKNOWN}, dpi, dpi, D2D1_RENDER_TARGET_USAGE_NONE, D2D1_FEATURE_LEVEL_DEFAULT},
      D2D1_HWND_RENDER_TARGET_PROPERTIES{win, size, D2D1_PRESENT_OPTIONS_IMMEDIATELY}, &target);
    if (target && dwrite()) {
      const D2D1_SIZE_U had = target->GetPixelSize();
      if (had.width != size.width || had.height != size.height) target->Resize(&size);
      target->SetDpi(dpi, dpi);
      target->BeginDraw();
      {
        Paint paint(target.Get());
        shelf.draw(paint, r.right * 96.0 / dpi, r.bottom * 96.0 / dpi);
      }
      if (FAILED(target->EndDraw())) target.Reset(); // once more with a new one
    }
    EndPaint(win, &p);
    if (!target && IsWindowVisible(win)) InvalidateRect(win, nullptr, FALSE);
  }
  void themed(bool dark) const {
    const BOOL on = dark;
    DwmSetWindowAttribute(win, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &on, sizeof on);
  }

  // What the pointer rests on is called: the tip's place is that spot, none elsewhere.
  void tipped(double x, double y) {
    std::string now = shelf.tip(x, y);
    if (now == tip) return;
    tip = std::move(now);
    TTTOOLINFOW t{};
    t.cbSize = TTTOOLINFOW_V1_SIZE, t.hwnd = win, t.uId = kTip;
    if (!tip.empty()) for (const auto &p : shelf.parts()) if (p.box.has(x, y)) {
      const double k = scale();
      t.rect = {LONG(p.box.x * k), LONG(p.box.y * k), LONG((p.box.x + p.box.w) * k), LONG((p.box.y + p.box.h) * k)};
      break;
    }
    SendMessageW(tips, TTM_POP, 0, 0), SendMessageW(tips, TTM_NEWTOOLRECTW, 0, reinterpret_cast<LPARAM>(&t));
    std::wstring w = wide(tip);
    t.lpszText = w.data();
    SendMessageW(tips, TTM_UPDATETIPTEXTW, 0, reinterpret_cast<LPARAM>(&t));
  }

  LRESULT said(UINT m, WPARAM a, LPARAM b) {
    const double k = scale(), x = GET_X_LPARAM(b) / k, y = GET_Y_LPARAM(b) / k;
    switch (m) {
    case WM_PAINT: return draw(), 0;
    case WM_ERASEBKGND: return 1;
    case WM_CLOSE: return shelf.say(Json{{"do", "close"}}), 0;
    case WM_TIMER: return shelf.tick(), arm(), 0;
    case WM_LBUTTONDOWN:
    case WM_LBUTTONDBLCLK: return SetCapture(win), shelf.down(x, y, m == WM_LBUTTONDBLCLK ? 2 : 1), arm(), 0;
    case WM_LBUTTONUP: return ReleaseCapture(), shelf.up(x, y), 0;
    case WM_RBUTTONUP: return shelf.right(x, y), 0;
    case WM_MOUSEMOVE:
      if (!std::exchange(inside, true)) {
        TRACKMOUSEEVENT t{sizeof t, TME_LEAVE, win, 0};
        TrackMouseEvent(&t);
      }
      return shelf.move(x, y, a & MK_LBUTTON), tipped(x, y), arm(), 0;
    case WM_MOUSELEAVE: return inside = false, shelf.left(), 0;
    case WM_MOUSEWHEEL: {
      UINT lines = 3;
      SystemParametersInfoW(SPI_GETWHEELSCROLLLINES, 0, &lines, 0);
      return shelf.wheel(-GET_WHEEL_DELTA_WPARAM(a) / 120.0 * (lines == WHEEL_PAGESCROLL ? 250 : lines * 100.0 / 3)), 0;
    }
    case WM_SETCURSOR:
      if (LOWORD(b) == HTCLIENT) {
        POINT p;
        GetCursorPos(&p), ScreenToClient(win, &p);
        // Windows has no hand that takes hold: the page shows Chromium's own, this the plain one.
        return SetCursor(LoadCursorW(nullptr, shelf.hand(p.x / k, p.y / k) == Shelf::Arrow ? IDC_ARROW : IDC_HAND)), 1;
      }
      break;
    case WM_KEYDOWN: {
      static const std::map<WPARAM, Shelf::Key> keys{{VK_TAB, Shelf::Tab}, {VK_RETURN, Shelf::Enter}, {VK_SPACE, Shelf::Space}, {VK_DELETE, Shelf::Delete}, {VK_BACK, Shelf::Delete}, {VK_ESCAPE, Shelf::Escape}, {VK_UP, Shelf::UpKey},
        {VK_DOWN, Shelf::DownKey}, {VK_PRIOR, Shelf::PageUp}, {VK_NEXT, Shelf::PageDown}, {VK_HOME, Shelf::Home}, {VK_END, Shelf::End}};
      if (GetKeyState(VK_CONTROL) < 0) return a == 'V' && GetKeyState(VK_MENU) >= 0 ? (shelf.key(Shelf::Paste), 0) : 0;
      const auto key = keys.find(a);
      if (key != keys.end()) shelf.key(key->second == Shelf::Tab && GetKeyState(VK_SHIFT) < 0 ? Shelf::BackTab : key->second), arm();
      return 0;
    }
    case WM_DPICHANGED: {
      const RECT &r = *reinterpret_cast<const RECT *>(b);
      return SetWindowPos(win, nullptr, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE), InvalidateRect(win, nullptr, FALSE), 0;
    }
    default: break;
    }
    return DefWindowProcW(win, m, a, b);
  }
  static LRESULT CALLBACK proc(HWND w, UINT m, WPARAM a, LPARAM b) {
    if (m == WM_NCCREATE) {
      auto *d = static_cast<Data *>(reinterpret_cast<CREATESTRUCTW *>(b)->lpCreateParams);
      d->win = w, SetWindowLongPtrW(w, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(d));
    }
    auto *d = reinterpret_cast<Data *>(GetWindowLongPtrW(w, GWLP_USERDATA));
    return d ? d->said(m, a, b) : DefWindowProcW(w, m, a, b);
  }

  // ---- files over it, from here or elsewhere; the window has it as long as it's there ----
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID i, void **to) override {
    if (i != __uuidof(IUnknown) && i != __uuidof(IDropTarget)) return *to = nullptr, E_NOINTERFACE;
    return *to = static_cast<IDropTarget *>(this), S_OK;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
  ULONG STDMETHODCALLTYPE Release() override { return 1; }
  DWORD may(DWORD can) const { return !files ? DROPEFFECT_NONE : can & DROPEFFECT_COPY ? DROPEFFECT_COPY : can & DROPEFFECT_LINK ? DROPEFFECT_LINK : can & DROPEFFECT_MOVE; }
  void over(POINTL at) {
    POINT p{at.x, at.y};
    ScreenToClient(win, &p);
    if (files) shelf.dragOver(p.x / scale(), p.y / scale(), at.x, at.y), arm();
  }
  HRESULT STDMETHODCALLTYPE DragEnter(IDataObject *o, DWORD, POINTL at, DWORD *effect) override {
    FORMATETC f{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
    files = o->QueryGetData(&f) == S_OK;
    if (!image) CoCreateInstance(CLSID_DragDropHelper, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&image));
    POINT p{at.x, at.y};
    over(at), *effect = may(*effect);
    if (image) image->DragEnter(win, o, &p, *effect);
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE DragOver(DWORD, POINTL at, DWORD *effect) override {
    POINT p{at.x, at.y};
    over(at), *effect = may(*effect);
    if (image) image->DragOver(&p, *effect);
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE DragLeave() override {
    if (image) image->DragLeave();
    return shelf.dragLeave(), arm(), S_OK;
  }
  HRESULT STDMETHODCALLTYPE Drop(IDataObject *o, DWORD, POINTL at, DWORD *effect) override {
    POINT p{at.x, at.y};
    *effect = may(*effect);
    if (image) image->Drop(o, &p, *effect);
    if (!files) return S_OK;
    Json l = Json::List{};
    FORMATETC f{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
    STGMEDIUM m{};
    if (SUCCEEDED(o->GetData(&f, &m))) {
      const HDROP h = HDROP(m.hGlobal);
      for (UINT k = 0, n = DragQueryFileW(h, ~0u, nullptr, 0); k < n; k++) {
        std::wstring s(DragQueryFileW(h, k, nullptr, 0), L'\0');
        DragQueryFileW(h, k, s.data(), UINT(s.size() + 1)), l.push(narrow(s));
      }
      ReleaseStgMedium(&m);
    }
    ScreenToClient(win, &p);
    return shelf.drop(p.x / scale(), p.y / scale(), l), arm(), S_OK;
  }
};

ShelfWindow::ShelfWindow(Shell &s, const Json &m) : d_(new Data(s, m["id"].i())) {
  static const bool once = [] {
    WNDCLASSEXW c{};
    c.cbSize = sizeof c, c.style = CS_DBLCLKS, c.lpfnWndProc = Data::proc, c.hInstance = GetModuleHandleW(nullptr), c.lpszClassName = kClass;
    c.hIcon = LoadIconW(c.hInstance, MAKEINTRESOURCEW(1));
    return RegisterClassExW(&c) != 0;
  }();
  (void)once;
  Data *const d = d_.get();
  d->bounds = m["bounds"], d->focus = m["focus"].yes();
  d->shelf.say = [d](Json x) { x.set("e", "shelf"), x.set("id", d->id), d->shell.event(std::move(x)); };
  d->shelf.redraw = [d] { InvalidateRect(d->win, nullptr, FALSE); };
  BOOL moves = TRUE;
  SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &moves, 0);
  d->shelf.calm = !moves;
  // Owned by a window nobody sees: it has no button in the taskbar.
  CreateWindowExW(WS_EX_TOPMOST, kClass, wide(m["title"].s()).c_str(), WS_POPUP | WS_CAPTION | WS_SYSMENU, 0, 0, 1, 1, s.hidden, nullptr, GetModuleHandleW(nullptr), d);
  const RECT r = toPixels({d->bounds["x"].i(), d->bounds["y"].i(), d->bounds["width"].i(280), d->bounds["height"].i(360)});
  for (int k = 0; k < 2; k++) SetWindowPos(d->win, nullptr, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOZORDER | SWP_NOACTIVATE); // twice: a display with another scale changes the size it came with
  if (s.unseen) cover(true);
  d->themed(m["dark"].yes());
  RegisterDragDrop(d->win, d);
  const INITCOMMONCONTROLSEX c{sizeof c, ICC_BAR_CLASSES};
  InitCommonControlsEx(&c);
  d->tips = CreateWindowExW(WS_EX_TOPMOST, TOOLTIPS_CLASSW, nullptr, WS_POPUP | TTS_NOPREFIX, 0, 0, 0, 0, d->win, nullptr, GetModuleHandleW(nullptr), nullptr);
  wchar_t none[] = L"";
  TTTOOLINFOW t{};
  t.cbSize = TTTOOLINFOW_V1_SIZE, t.uFlags = TTF_SUBCLASS, t.hwnd = d->win, t.uId = kTip, t.lpszText = none;
  SendMessageW(d->tips, TTM_ADDTOOLW, 0, reinterpret_cast<LPARAM>(&t));
}

ShelfWindow::~ShelfWindow() {
  RevokeDragDrop(d_->win), SetWindowLongPtrW(d_->win, GWLP_USERDATA, 0), DestroyWindow(d_->win), d_->win = nullptr;
}

HWND ShelfWindow::hwnd() const { return d_->win; }

void ShelfWindow::on(const std::string &op, const Json &m) {
  Data &d = *d_;
  const auto front = [&d] { ShowWindow(d.win, SW_SHOW), SetForegroundWindow(d.win), SetFocus(d.win); };
  if (op == "shelf.state") {
    d.shelf.state(m["state"]), d.themed(m["state"]["dark"].yes()), d.arm();
    if (std::exchange(d.shown, true)) return;
    d.focus ? front() : void(ShowWindow(d.win, SW_SHOWNOACTIVATE)); // the first: it has something to show
  } else if (op == "shelf.show") d.focus = true, d.shown ? front() : void();
  else if (op == "shelf.drag") {
    std::vector<std::string> l;
    for (const Json &f : m["files"].list()) l.push_back(f.s());
    // The engine may say it's gone while files are dragged: it stays until they're let go.
    const auto self = shared_from_this();
    const int size = int(std::lround(48 * d.scale()));
    const Picture icon = picture(un64(m["icon"].s()));
    if (!l.empty() && GetAsyncKeyState(GetSystemMetrics(SM_SWAPBUTTON) ? VK_RBUTTON : VK_LBUTTON) & 0x8000) dragFiles(l, icon ? scaled(icon, size, size) : icon, {size / 2, size / 2});
    d.shelf.dragEnded(), d.arm();
  }
}

} // namespace td
