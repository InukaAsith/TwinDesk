// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows' clipboard, as Electron and the helper's ClipWatch.cs have it for today's app: text, pictures (a PNG where the
// program put one, else its bitmap), a password manager's marks (shared/eclip.js), and word of each copy as it's made.
#include "net.h"
#include "apart.h"
#include "png.h"
#include "windows/text.h"
#include <cmath>
#include <objbase.h>

namespace td {
namespace {

UINT format(const char *name) { return RegisterClipboardFormatA(name); }

// The window the clipboard is ours through, and told to. On a thread of its own: other programs' messages to it are
// answered at once, whatever the board is doing.
class Ear {
public:
  Ear(std::function<void()> changed) : changed_(std::move(changed)) {
    std::promise<HWND> up;
    auto its = up.get_future();
    thread_ = std::thread([this, &up] {
      WNDCLASSW c{};
      c.lpfnWndProc = [](HWND w, UINT m, WPARAM a, LPARAM b) -> LRESULT {
        auto *me = reinterpret_cast<Ear *>(GetWindowLongPtrW(w, GWLP_USERDATA));
        if (m == WM_CLIPBOARDUPDATE && me) return me->changed_(), 0;
        if (m == WM_CLOSE) return DestroyWindow(w), 0;
        if (m == WM_DESTROY) return PostQuitMessage(0), 0;
        return DefWindowProcW(w, m, a, b);
      };
      c.hInstance = GetModuleHandleW(nullptr), c.lpszClassName = L"TwinDeskClipboard";
      RegisterClassW(&c);
      const HWND w = CreateWindowW(c.lpszClassName, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, c.hInstance, nullptr);
      if (w) SetWindowLongPtrW(w, GWLP_USERDATA, LONG_PTR(this)), AddClipboardFormatListener(w);
      up.set_value(w);
      MSG m;
      while (w && GetMessageW(&m, nullptr, 0, 0) > 0) DispatchMessageW(&m);
    });
    win_ = its.get();
  }
  ~Ear() {
    if (win_) PostMessageW(win_, WM_CLOSE, 0, 0);
    thread_.join();
  }
  HWND window() const { return win_; }

private:
  const std::function<void()> changed_;
  HWND win_ = nullptr;
  std::thread thread_;
};

// Held by another program for a moment: again, for 200 ms.
struct Open {
  bool ok = false;
  explicit Open(HWND w) {
    for (int k = 0; w && !ok && k < 20; k++) if (!(ok = OpenClipboard(w))) Sleep(10);
  }
  ~Open() { if (ok) CloseClipboard(); }
  Open(const Open &) = delete;
  Open &operator=(const Open &) = delete;
};

std::string bytes(UINT f) {
  const HANDLE h = GetClipboardData(f);
  const void *p = h ? GlobalLock(h) : nullptr;
  if (!p) return "";
  std::string s(static_cast<const char *>(p), GlobalSize(h));
  GlobalUnlock(h);
  return s;
}
bool put(UINT f, const void *d, size_t n) {
  const HGLOBAL h = GlobalAlloc(GMEM_MOVEABLE, n);
  void *p = h ? GlobalLock(h) : nullptr;
  if (!p) return GlobalFree(h), false;
  memcpy(p, d, n);
  GlobalUnlock(h);
  return SetClipboardData(f, h) || (GlobalFree(h), false);
}

// A program's bitmap: drawn by Windows, which knows them all. What it says of see-through only counts when it can be so.
png::Ptr drawn(const std::string &dib) {
  if (dib.size() < sizeof(BITMAPINFOHEADER)) return nullptr;
  BITMAPINFOHEADER i;
  memcpy(&i, dib.data(), sizeof i);
  const int64_t w = i.biWidth, h = std::abs(int64_t(i.biHeight));
  if (i.biSize < sizeof i || i.biSize > dib.size() || w < 1 || h < 1 || w * h > 100000000) return nullptr;
  size_t head = i.biSize;
  if (i.biSize == sizeof i && i.biCompression == BI_BITFIELDS) head += 12;
  if (i.biSize == sizeof i && i.biCompression == 6 /* BI_ALPHABITFIELDS */) head += 16;
  if (i.biBitCount <= 8) head += size_t(i.biClrUsed ? i.biClrUsed : 1u << i.biBitCount) * 4;
  else head += size_t(i.biClrUsed) * 4;
  const size_t line = (size_t(w) * i.biBitCount + 31) / 32 * 4;
  if (head > dib.size() || ((i.biCompression == BI_RGB || i.biCompression == BI_BITFIELDS) && dib.size() - head < line * size_t(h))) return nullptr;
  BITMAPINFO o{};
  o.bmiHeader = {sizeof o.bmiHeader, LONG(w), LONG(-h), 1, 32, BI_RGB, 0, 0, 0, 0, 0};
  void *px = nullptr;
  const HDC dc = CreateCompatibleDC(nullptr);
  const HBITMAP b = CreateDIBSection(dc, &o, DIB_RGB_COLORS, &px, nullptr, 0);
  std::shared_ptr<png::Bitmap> out;
  if (b) {
    const HGDIOBJ was = SelectObject(dc, b);
    if (SetDIBitsToDevice(dc, 0, 0, DWORD(w), DWORD(h), 0, 0, 0, UINT(h), dib.data() + head, reinterpret_cast<const BITMAPINFO *>(dib.data()), DIB_RGB_COLORS)) {
      GdiFlush();
      out = std::make_shared<png::Bitmap>(png::Bitmap{unsigned(w), unsigned(h), std::string(static_cast<const char *>(px), size_t(w * h) * 4)});
    }
    SelectObject(dc, was);
    DeleteObject(b);
  }
  DeleteDC(dc);
  if (!out) return nullptr;
  auto *p = reinterpret_cast<uint8_t *>(out->px.data()), *const end = p + out->px.size();
  bool any = false, can = i.biBitCount == 32;
  for (const uint8_t *q = p; can && q < end; q += 4) any |= q[3] != 0, can = q[0] <= q[3] && q[1] <= q[3] && q[2] <= q[3];
  for (; p < end; p += 4) {
    if (!any || !can) p[3] = 255;
    else if (p[3] && p[3] < 255) for (int c = 0; c < 3; c++) p[c] = uint8_t((p[c] * 255 + p[3] / 2) / p[3]); // it's multiplied by it
  }
  return out;
}

class WinBoard final : public Board {
public:
  WinBoard(Loop &l, std::function<void(const Clip::Copy &)> copied) : loop_(l), copied_(std::move(copied)), ear_([away = away_, this] {
    std::lock_guard<std::mutex> g(away->lock);
    if (away->loop) away->loop->post([this, away] { if (away->loop) changed(); });
  }) {
    CoInitializeEx(nullptr, COINIT_MULTITHREADED);
  }
  ~WinBoard() override {
    loop_.cancel(soon_);
    {
      std::lock_guard<std::mutex> g(away_->lock);
      away_->loop = nullptr;
    }
    CoUninitialize();
  }

  void text(std::function<void(std::optional<std::string>)> fn) override { fn(read()); }
  void remoteText(std::function<void(std::optional<std::string>)> fn) override { fn(read()); }
  void formats(std::function<void(std::vector<std::string>)> fn) override {
    std::vector<std::string> l;
    if (IsClipboardFormatAvailable(png_) || IsClipboardFormatAvailable(CF_DIB)) l.push_back("image/png");
    if (IsClipboardFormatAvailable(CF_UNICODETEXT)) l.push_back("text/plain");
    if (IsClipboardFormatAvailable(CF_HDROP)) l.push_back("text/uri-list");
    if (Open o(ear_.window()); o.ok) for (UINT f = 0; (f = EnumClipboardFormats(f)) != 0;) {
      wchar_t n[256];
      if (const int k = f >= 0xc000 ? GetClipboardFormatNameW(f, n, 256) : 0) l.push_back(narrow({n, size_t(k)}));
    }
    fn(l);
  }
  void files(std::function<void(bool)> fn) override { fn(IsClipboardFormatAvailable(CF_HDROP) != 0); }
  void info(std::function<void(Info)> fn) override { fn(now()); }

  void picture(std::function<void(Look)> fn) override {
    const DWORD n = GetClipboardSequenceNumber();
    if (look_ && n == looked_) return fn(look_); // the same as last time
    png::Ptr b;
    if (IsClipboardFormatAvailable(png_) || IsClipboardFormatAvailable(CF_DIB)) {
      std::string file, dib;
      if (Open o(ear_.window()); o.ok) {
        file = bytes(png_);
        if (file.empty()) dib = bytes(CF_DIB);
      }
      b = file.empty() ? drawn(dib) : png::open(file);
    }
    Look p;
    if (b) {
      const std::string how = png::look(*b), thumb = png::thumb(*b);
      std::string s = png::write(*b, b->px.size() > size_t(32) << 20);
      for (int k = 0; s.size() > clip::kMaxPicture && k < 5; k++) { // pngOf
        const double much = std::sqrt(double(clip::kMaxPicture) / double(s.size())) * 0.9, w = std::max(1.0, std::round(b->w * much));
        b = png::sized(*b, unsigned(w), unsigned(std::max(1.0, std::floor(w * b->h / b->w))));
        s = png::write(*b);
      }
      p = std::make_shared<const Picture>(Picture{s.size() > clip::kMaxPicture ? "" : std::move(s), double(b->w), double(b->h), how, thumb});
    }
    look_ = p, looked_ = n;
    fn(p);
  }

  void putText(const std::string &s, std::function<void(bool)> fn) override {
    const std::wstring w = wide(s);
    Open o(ear_.window());
    fn(o.ok && EmptyClipboard() && put(CF_UNICODETEXT, w.c_str(), (w.size() + 1) * 2));
  }
  void putPicture(Look p, std::function<void(bool)> fn) override {
    const auto b = p && !p->png.empty() ? png::open(p->png) : nullptr;
    if (!b) return fn(false);
    // As a bitmap too, for the programs that know nothing else: on white, for they'd show what's clear as black.
    BITMAPINFOHEADER i{};
    i.biSize = sizeof i, i.biWidth = LONG(b->w), i.biHeight = LONG(b->h), i.biPlanes = 1, i.biBitCount = 32, i.biSizeImage = DWORD(b->px.size());
    std::string dib(sizeof i + b->px.size(), 0);
    memcpy(dib.data(), &i, sizeof i);
    const size_t line = size_t(b->w) * 4;
    for (size_t y = 0; y < b->h; y++) {
      const auto *from = reinterpret_cast<const uint8_t *>(b->px.data()) + (b->h - 1 - y) * line;
      auto *to = reinterpret_cast<uint8_t *>(dib.data()) + sizeof i + y * line;
      for (size_t x = 0; x < line; x += 4) {
        const unsigned a = from[x + 3];
        for (size_t c = 0; c < 3; c++) to[x + c] = uint8_t((from[x + c] * a + 255 * (255 - a) + 127) / 255);
        to[x + 3] = 255;
      }
    }
    Open o(ear_.window());
    fn(o.ok && EmptyClipboard() && put(png_, p->png.data(), p->png.size()) && put(CF_DIB, dib.data(), dib.size()));
  }
  void decode(Bytes s, std::function<void(Look)> fn) override {
    const auto b = png::open(*s);
    fn(b ? std::make_shared<const Picture>(Picture{png::write(*b, b->px.size() > size_t(32) << 20), double(b->w), double(b->h), png::look(*b), png::thumb(*b)}) : nullptr);
  }

  void watch(bool on) override {
    loop_.cancel(std::exchange(soon_, 0));
    watching_ = on, told_ = 0;
    if (on) tell(true);
  }

private:
  struct Away { // what the window's thread may hold on to
    std::mutex lock;
    Loop *loop;
  };

  std::optional<std::string> read() {
    if (!IsClipboardFormatAvailable(CF_UNICODETEXT)) return "";
    std::string s;
    if (Open o(ear_.window()); o.ok) s = bytes(CF_UNICODETEXT);
    else return {};
    std::wstring w(s.size() / 2, 0);
    memcpy(w.data(), s.data(), w.size() * 2);
    return narrow({w.c_str(), wcsnlen(w.c_str(), w.size())});
  }
  Info now() {
    if (IsClipboardFormatAvailable(ignore_) || IsClipboardFormatAvailable(viewer_)) return {true, false};
    if (!IsClipboardFormatAvailable(history_)) return {};
    std::string s;
    if (Open o(ear_.window()); o.ok) s = bytes(history_);
    return {s.size() >= 4 && !s.compare(0, 4, std::string(4, '\0')), false};
  }
  // A program puts a copy on in several steps, each told of: one word for them, once it's quiet.
  void changed() {
    if (!watching_) return;
    loop_.cancel(soon_);
    soon_ = loop_.after(60, [this] { soon_ = 0, tell(false); });
  }
  void tell(bool first) {
    const DWORD n = GetClipboardSequenceNumber();
    if (!first && n == told_) return;
    told_ = n;
    const Info i = now();
    copied_({i.concealed, false, first});
  }

  Loop &loop_;
  const std::function<void(const Clip::Copy &)> copied_;
  const UINT png_ = format("PNG"), ignore_ = format("ExcludeClipboardContentFromMonitorProcessing"), viewer_ = format("Clipboard Viewer Ignore"), history_ = format("CanIncludeInClipboardHistory");
  std::shared_ptr<Away> away_ = std::shared_ptr<Away>(new Away{{}, &loop_});
  int soon_ = 0;
  bool watching_ = false;
  DWORD told_ = 0, looked_ = 0;
  Look look_; // the last picture read
  Ear ear_;   // last: it speaks to the rest
};

} // namespace

std::unique_ptr<Board> systemBoard(Loop &loop, std::function<void(const Clip::Copy &)> copied, std::function<void(std::string)> log) {
  return std::make_unique<Apart>(loop, std::move(copied), std::move(log), [](Loop &l, const Apart::Copied &told, const Apart::Log &) { return std::make_unique<WinBoard>(l, told); });
}

} // namespace td
