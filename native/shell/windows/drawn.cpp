// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Drawn with Direct2D by the processor into a picture of the window's size, which Windows then shows with what's see-through in it.
#include "drawn.h"
#include <algorithm>
#include <d2d1.h>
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
D2D1_MATRIX_3X2_F times(const D2D1_MATRIX_3X2_F &a, const D2D1_MATRIX_3X2_F &b) { // a first, then b
  return {a._11 * b._11 + a._12 * b._21, a._11 * b._12 + a._12 * b._22, a._21 * b._11 + a._22 * b._21, a._21 * b._12 + a._22 * b._22, a._31 * b._11 + a._32 * b._21 + b._31, a._31 * b._12 + a._32 * b._22 + b._32};
}
constexpr D2D1_MATRIX_3X2_F kPlain{1, 0, 0, 1, 0, 0};
constexpr UINT_PTR kTick = 7;

} // namespace

struct Drawn::Data final : IDropTarget {
  const HWND win;
  Drawing drawing;
  ComPtr<ID2D1DCRenderTarget> target;
  std::map<std::string, ComPtr<ID2D1Bitmap>> images; // the target's
  HDC dc = nullptr;
  HBITMAP sheet = nullptr;
  HGDIOBJ was = nullptr;
  SIZE size{};
  bool files = false, inside = false;
  int held = 0;

  explicit Data(HWND w) : win(w) {}
  double scale() const { return GetDpiForWindow(win) / 96.0; }
  void arm() {
    const int ms = drawing.wait();
    ms < 0 ? KillTimer(win, kTick) : SetTimer(win, kTick, UINT(std::max(ms, 10)), nullptr);
  }
  void drop() {
    if (dc) SelectObject(dc, was), DeleteObject(sheet), DeleteDC(dc);
    dc = nullptr, sheet = nullptr, size = {};
  }
  void draw();

  // ---- files over it ----
  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID i, void **to) override {
    if (i != __uuidof(IUnknown) && i != __uuidof(IDropTarget)) return *to = nullptr, E_NOINTERFACE;
    return *to = static_cast<IDropTarget *>(this), S_OK;
  }
  ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
  ULONG STDMETHODCALLTYPE Release() override { return 1; }
  DWORD may(DWORD can) const { return !files ? DROPEFFECT_NONE : can & DROPEFFECT_COPY ? DROPEFFECT_COPY : can & DROPEFFECT_LINK ? DROPEFFECT_LINK : can & DROPEFFECT_MOVE; }
  HRESULT STDMETHODCALLTYPE DragEnter(IDataObject *o, DWORD k, POINTL at, DWORD *effect) override {
    FORMATETC t{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
    files = o->QueryGetData(&t) == S_OK;
    return DragOver(k, at, effect);
  }
  HRESULT STDMETHODCALLTYPE DragOver(DWORD, POINTL at, DWORD *effect) override {
    POINT p{at.x, at.y};
    ScreenToClient(win, &p);
    if (files) drawing.over(p.x / scale(), p.y / scale());
    return *effect = may(*effect), S_OK;
  }
  HRESULT STDMETHODCALLTYPE DragLeave() override { return drawing.away(), S_OK; }
  HRESULT STDMETHODCALLTYPE Drop(IDataObject *o, DWORD, POINTL, DWORD *effect) override {
    *effect = may(*effect);
    Json l = Json::List{};
    FORMATETC t{CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL};
    STGMEDIUM m{};
    if (files && SUCCEEDED(o->GetData(&t, &m))) {
      const HDROP h = HDROP(m.hGlobal);
      for (UINT k = 0, n = DragQueryFileW(h, ~0u, nullptr, 0); k < n; k++) {
        std::wstring s(DragQueryFileW(h, k, nullptr, 0), L'\0');
        DragQueryFileW(h, k, s.data(), UINT(s.size() + 1)), l.push(narrow(s));
      }
      ReleaseStgMedium(&m);
    }
    return drawing.drop(std::move(l)), S_OK;
  }
};

namespace {

// A line of text set in a box. Segoe UI has 400, 600 and 700: the next one there is, as a page takes it. Its digits are all as wide already.
bool line(const std::string &s, const DrawPaint::Font &o, double w, double h, ComPtr<IDWriteTextFormat> &t, ComPtr<IDWriteTextLayout> &l) {
  const std::wstring x = wide(s);
  return dwrite() && SUCCEEDED(dwrite()->CreateTextFormat(L"Segoe UI", nullptr, DWRITE_FONT_WEIGHT(o.weight > 600 ? 700 : o.weight > 500 ? 600 : 400), DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, f(o.size), L"", &t)) &&
         SUCCEEDED(dwrite()->CreateTextLayout(x.c_str(), UINT32(x.size()), t.Get(), f(w), f(h), &l));
}

class Paint final : public DrawPaint {
public:
  Paint(ID2D1RenderTarget *t, std::map<std::string, ComPtr<ID2D1Bitmap>> &images) : t_(t), images_(images) {}
  void save(const double *m) override {
    kept_.push_back({now_, 0});
    if (m) now_ = times(D2D1_MATRIX_3X2_F{f(m[0]), f(m[1]), f(m[2]), f(m[3]), f(m[4]), f(m[5])}, now_), t_->SetTransform(now_);
  }
  void restore() override {
    for (; kept_.back().second; kept_.back().second--) t_->PopLayer();
    now_ = kept_.back().first, kept_.pop_back(), t_->SetTransform(now_);
  }
  void clip(const ShelfPath &p) override {
    ComPtr<ID2D1Layer> layer;
    const auto g = path(p, true);
    if (!g || FAILED(t_->CreateLayer(nullptr, &layer))) return;
    t_->PushLayer(D2D1_LAYER_PARAMETERS{{-1e6f, -1e6f, 1e6f, 1e6f}, g.Get(), D2D1_ANTIALIAS_MODE_PER_PRIMITIVE, kPlain, 1, nullptr, D2D1_LAYER_OPTIONS_NONE}, layer.Get());
    kept_.back().second++;
  }
  void fill(const ShelfPath &p, const Ink &i, double seen) override {
    const auto g = path(p, true);
    const auto b = ink(i, seen);
    if (g && b) t_->FillGeometry(g.Get(), b.Get());
  }
  void stroke(const ShelfPath &p, const Ink &i, const Pen &w, double seen) override {
    const auto g = path(p, false);
    const auto b = ink(i, seen);
    ComPtr<ID2D1StrokeStyle> s;
    const float unit = f(std::max(0.01, w.width)), l[] = {f(w.on) / unit, f(w.off) / unit};
    const auto end = w.flat ? D2D1_CAP_STYLE_FLAT : D2D1_CAP_STYLE_ROUND;
    const bool dashed = w.on + w.off > 0;
    if (g && b && SUCCEEDED(d2d()->CreateStrokeStyle(D2D1_STROKE_STYLE_PROPERTIES{end, end, end, D2D1_LINE_JOIN_ROUND, 10, dashed ? D2D1_DASH_STYLE_CUSTOM : D2D1_DASH_STYLE_SOLID, 0}, dashed ? l : nullptr, dashed ? 2 : 0, &s)))
      t_->DrawGeometry(g.Get(), b.Get(), f(w.width), s.Get());
  }
  void text(const ShelfBox &b, const std::string &s, const Font &font, ShelfColour c, Align a) override {
    ComPtr<IDWriteTextFormat> t;
    ComPtr<IDWriteTextLayout> l;
    ComPtr<IDWriteInlineObject> dots;
    ComPtr<ID2D1SolidColorBrush> ink;
    if (!line(s, font, b.w, b.h, t, l) || FAILED(t_->CreateSolidColorBrush(D2D1_COLOR_F{f(c.r), f(c.g), f(c.b), f(c.a)}, D2D1_BRUSH_PROPERTIES{1, kPlain}, &ink))) return;
    l->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP), l->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
    l->SetTextAlignment(a == Middle ? DWRITE_TEXT_ALIGNMENT_CENTER : a == Right ? DWRITE_TEXT_ALIGNMENT_TRAILING : DWRITE_TEXT_ALIGNMENT_LEADING);
    const DWRITE_TRIMMING cut{DWRITE_TRIMMING_GRANULARITY_CHARACTER, 0, 0};
    if (SUCCEEDED(dwrite()->CreateEllipsisTrimmingSign(t.Get(), &dots))) l->SetTrimming(&cut, dots.Get());
    t_->DrawTextLayout(D2D1_POINT_2F{f(b.x), f(b.y)}, l.Get(), ink.Get(), D2D1_DRAW_TEXT_OPTIONS_NONE);
  }
  void image(const std::string &name, const std::string &bytes, const ShelfBox &b, double seen) override {
    auto &i = images_[name];
    if (!i) {
      Picture p = picture(bytes);
      if (!p) return;
      for (size_t k = 0; k + 3 < p.px.size(); k += 4) { // Direct2D wants its alpha multiplied in
        const unsigned a = uint8_t(p.px[k + 3]);
        for (size_t j = 0; j < 3; j++) p.px[k + j] = char((uint8_t(p.px[k + j]) * a + 127) / 255);
      }
      if (FAILED(t_->CreateBitmap(D2D1_SIZE_U{UINT32(p.w), UINT32(p.h)}, p.px.data(), UINT32(p.w * 4), D2D1_BITMAP_PROPERTIES{{DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED}, 96, 96}, &i))) return;
    }
    const D2D1_RECT_F to{f(b.x), f(b.y), f(b.x + b.w), f(b.y + b.h)};
    t_->DrawBitmap(i.Get(), &to, f(seen), D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, nullptr);
  }
  void forget(const std::string &name) override { images_.erase(name); }
  double dense() const override {
    float x = 96, y = 96;
    return t_->GetDpi(&x, &y), std::hypot(now_._11, now_._12) * x / 96;
  }
  lens::Pixels pixels(const std::string &bytes) override {
    const Picture p = picture(bytes);
    return p ? lens::Pixels{p.w, p.h, std::vector<uint8_t>(p.px.begin(), p.px.end())} : lens::Pixels{};
  }
  void pixels(const lens::Pixels &p, const ShelfBox &b) override {
    ComPtr<ID2D1Bitmap> i;
    if (FAILED(t_->CreateBitmap(D2D1_SIZE_U{UINT32(p.w), UINT32(p.h)}, p.px.data(), UINT32(p.w * 4), D2D1_BITMAP_PROPERTIES{{DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_IGNORE}, 96, 96}, &i))) return;
    const D2D1_RECT_F to{f(b.x), f(b.y), f(b.x + b.w), f(b.y + b.h)};
    t_->DrawBitmap(i.Get(), &to, 1, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, nullptr);
  }

private:
  static ComPtr<ID2D1PathGeometry> path(const ShelfPath &p, bool filled) {
    ComPtr<ID2D1PathGeometry> g;
    ComPtr<ID2D1GeometrySink> s;
    if (!d2d() || FAILED(d2d()->CreatePathGeometry(&g)) || FAILED(g->Open(&s))) return nullptr;
    s->SetFillMode(D2D1_FILL_MODE_WINDING);
    bool open = false;
    D2D1_POINT_2F from{0, 0};
    const auto begin = [&](D2D1_POINT_2F at) { if (!std::exchange(open, true)) s->BeginFigure(at, filled ? D2D1_FIGURE_BEGIN_FILLED : D2D1_FIGURE_BEGIN_HOLLOW); };
    for (const auto &x : p.steps) {
      const D2D1_POINT_2F one{f(x.p[0]), f(x.p[1])};
      if (x.k == 'M' || x.k == 'Z') {
        if (std::exchange(open, false)) s->EndFigure(x.k == 'Z' ? D2D1_FIGURE_END_CLOSED : D2D1_FIGURE_END_OPEN);
        if (x.k == 'M') from = one, begin(one);
        continue;
      }
      begin(from); // after a Z without an M it goes on where that began
      if (x.k == 'L') s->AddLine(one);
      else s->AddBezier(D2D1_BEZIER_SEGMENT{one, {f(x.p[2]), f(x.p[3])}, {f(x.p[4]), f(x.p[5])}});
    }
    if (open) s->EndFigure(D2D1_FIGURE_END_OPEN);
    return FAILED(s->Close()) ? nullptr : g;
  }
  ComPtr<ID2D1Brush> ink(const Ink &i, double seen) {
    const D2D1_BRUSH_PROPERTIES how{f(seen), kPlain};
    ComPtr<ID2D1Brush> o;
    if (i.kind == Ink::Plain) {
      ComPtr<ID2D1SolidColorBrush> b;
      if (SUCCEEDED(t_->CreateSolidColorBrush(D2D1_COLOR_F{f(i.c.r), f(i.c.g), f(i.c.b), f(i.c.a)}, how, &b))) o = b;
      return o;
    }
    std::vector<D2D1_GRADIENT_STOP> l;
    for (const auto &[at, c] : i.stops) l.push_back({f(at), {f(c.r), f(c.g), f(c.b), f(c.a)}});
    ComPtr<ID2D1GradientStopCollection> stops;
    if (FAILED(t_->CreateGradientStopCollection(l.data(), UINT32(l.size()), D2D1_GAMMA_2_2, D2D1_EXTEND_MODE_CLAMP, &stops))) return o;
    if (i.kind == Ink::Line) {
      ComPtr<ID2D1LinearGradientBrush> b;
      if (SUCCEEDED(t_->CreateLinearGradientBrush(D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES{{f(i.p[0]), f(i.p[1])}, {f(i.p[2]), f(i.p[3])}}, how, stops.Get(), &b))) o = b;
    } else {
      ComPtr<ID2D1RadialGradientBrush> b;
      if (SUCCEEDED(t_->CreateRadialGradientBrush(D2D1_RADIAL_GRADIENT_BRUSH_PROPERTIES{{f(i.p[0]), f(i.p[1])}, {0, 0}, f(i.p[2]), f(i.p[2])}, how, stops.Get(), &b))) o = b;
    }
    return o;
  }
  ID2D1RenderTarget *const t_;
  std::map<std::string, ComPtr<ID2D1Bitmap>> &images_;
  D2D1_MATRIX_3X2_F now_ = kPlain;
  std::vector<std::pair<D2D1_MATRIX_3X2_F, int>> kept_;
};

} // namespace

void Drawn::Data::draw() {
  PAINTSTRUCT p;
  const HDC to = BeginPaint(win, &p);
  RECT r;
  GetClientRect(win, &r);
  if (to && r.right > 0 && r.bottom > 0) {
    if (!dc || size.cx != r.right || size.cy != r.bottom) {
      drop();
      BITMAPINFO i{};
      i.bmiHeader.biSize = sizeof i.bmiHeader, i.bmiHeader.biWidth = r.right, i.bmiHeader.biHeight = -r.bottom, i.bmiHeader.biPlanes = 1, i.bmiHeader.biBitCount = 32, i.bmiHeader.biCompression = BI_RGB;
      void *bits = nullptr;
      if ((sheet = CreateDIBSection(to, &i, DIB_RGB_COLORS, &bits, nullptr, 0))) {
        if ((dc = CreateCompatibleDC(to))) was = SelectObject(dc, sheet), size = {r.right, r.bottom};
        else DeleteObject(sheet), sheet = nullptr;
      }
    }
    const float dpi = float(GetDpiForWindow(win));
    if (!target && d2d()) images.clear(), d2d()->CreateDCRenderTarget(std::initializer_list<D2D1_RENDER_TARGET_PROPERTIES>{{D2D1_RENDER_TARGET_TYPE_SOFTWARE, {DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED}, 0, 0, D2D1_RENDER_TARGET_USAGE_NONE, D2D1_FEATURE_LEVEL_DEFAULT}}.begin(), &target);
    if (dc && target && SUCCEEDED(target->BindDC(dc, &r))) {
      target->SetDpi(dpi, dpi), target->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE); // ClearType would need to know what's behind it
      target->BeginDraw();
      target->SetTransform(kPlain);
      const D2D1_COLOR_F none{0, 0, 0, 0};
      target->Clear(&none);
      {
        Paint paint(target.Get(), images);
        drawing.paint(paint);
      }
      if (FAILED(target->EndDraw())) target.Reset(), images.clear(); // once more with a new one, the next time
      else BitBlt(to, 0, 0, r.right, r.bottom, dc, 0, 0, SRCCOPY);
    }
  }
  EndPaint(win, &p);
  arm();
}

Drawn::Drawn(HWND win, std::function<void(Json)> say) : d_(new Data(win)) {
  d_->drawing.redraw = [win] { InvalidateRect(win, nullptr, FALSE); };
  d_->drawing.say = std::move(say);
  d_->drawing.wide = [](const std::string &s, const DrawPaint::Font &font) {
    ComPtr<IDWriteTextFormat> t;
    ComPtr<IDWriteTextLayout> l;
    DWRITE_TEXT_METRICS m{};
    if (!line(s, font, 1e5, 1e3, t, l) || FAILED(l->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)) || FAILED(l->GetMetrics(&m))) return 0.0;
    return double(m.widthIncludingTrailingWhitespace);
  };
  RegisterDragDrop(win, d_.get());
}
Drawn::~Drawn() { RevokeDragDrop(d_->win), KillTimer(d_->win, kTick), d_->drop(); }

void Drawn::on(const std::string &op, const Json &m) {
  if (op == "win.draw") d_->drawing.set(m["list"]);
  else if (op == "win.image") d_->drawing.image(m["name"].s(), m["data"]);
  else if (op == "win.measure") d_->drawing.measure(m["n"], m["list"]);
}
void Drawn::seen(bool on) { d_->drawing.seen(on), d_->arm(); }

bool Drawn::said(UINT m, WPARAM a, LPARAM b, LRESULT &r) {
  Data &d = *d_;
  const double k = d.scale(), x = GET_X_LPARAM(b) / k, y = GET_Y_LPARAM(b) / k;
  const auto press = [&](bool down, int which) {
    if (down ? !d.held++ : false) SetCapture(d.win);
    if (!down && d.held && !--d.held) ReleaseCapture();
    d.drawing.button(down, which, x, y), d.arm();
    return true;
  };
  r = 0;
  switch (m) {
  case WM_PAINT: return d.draw(), true;
  case WM_ERASEBKGND: return r = 1, true;
  case WM_TIMER: return a == kTick && (d.drawing.tick(), d.arm(), true);
  case WM_LBUTTONDOWN:
  case WM_LBUTTONDBLCLK: return press(true, 0);
  case WM_LBUTTONUP: return press(false, 0);
  case WM_MBUTTONDOWN:
  case WM_MBUTTONDBLCLK: return press(true, 1);
  case WM_MBUTTONUP: return press(false, 1);
  case WM_RBUTTONDOWN:
  case WM_RBUTTONDBLCLK: return press(true, 2);
  case WM_RBUTTONUP: return press(false, 2);
  case WM_CAPTURECHANGED: return d.held = 0, true;
  case WM_MOUSEMOVE:
    if (!std::exchange(d.inside, true)) {
      TRACKMOUSEEVENT t{sizeof t, TME_LEAVE, d.win, 0};
      TrackMouseEvent(&t);
    }
    return d.drawing.move(x, y, a & (MK_LBUTTON | MK_MBUTTON | MK_RBUTTON)), d.arm(), true;
  case WM_MOUSELEAVE: return d.inside = false, d.drawing.leave(), d.arm(), true;
  case WM_MOUSEWHEEL:
  case WM_MOUSEHWHEEL: { // as a page has it: 100 for a notch of three lines
    UINT lines = 3;
    SystemParametersInfoW(m == WM_MOUSEWHEEL ? SPI_GETWHEELSCROLLLINES : SPI_GETWHEELSCROLLCHARS, 0, &lines, 0);
    const double by = GET_WHEEL_DELTA_WPARAM(a) / 120.0 * (lines == WHEEL_PAGESCROLL ? 300 : lines * 100.0 / 3);
    POINT p{GET_X_LPARAM(b), GET_Y_LPARAM(b)}; // of the screen, unlike the others'
    ScreenToClient(d.win, &p);
    return d.drawing.wheel(p.x / k, p.y / k, m == WM_MOUSEHWHEEL ? by : 0, m == WM_MOUSEWHEEL ? -by : 0), true;
  }
  default: return false;
  }
}

} // namespace td
