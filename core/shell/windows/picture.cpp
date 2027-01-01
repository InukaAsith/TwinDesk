// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "shell.h"
#include <algorithm>
#include <cstring>
#include <shlwapi.h>
#include <wincodec.h>
#include <wincrypt.h>

namespace td {
namespace {

constexpr int kMost = 16384; // a side

IWICImagingFactory *imaging() {
  static ComPtr<IWICImagingFactory> f = [] {
    ComPtr<IWICImagingFactory> x;
    CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&x));
    return x;
  }();
  return f.Get();
}

Picture pixels(IWICBitmapSource *s) {
  Picture p;
  ComPtr<IWICFormatConverter> c;
  UINT w = 0, h = 0;
  if (FAILED(imaging()->CreateFormatConverter(&c)) || FAILED(c->Initialize(s, GUID_WICPixelFormat32bppBGRA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom))) return p;
  c->GetSize(&w, &h);
  if (!w || !h || w > kMost || h > kMost) return p;
  p.px.resize(size_t(w) * h * 4);
  if (SUCCEEDED(c->CopyPixels(nullptr, w * 4, UINT(p.px.size()), reinterpret_cast<BYTE *>(p.px.data())))) p.w = int(w), p.h = int(h);
  return p;
}
Picture first(IWICBitmapDecoder *d) {
  // An icon file has several: the largest.
  UINT n = 0, most = 0;
  ComPtr<IWICBitmapFrameDecode> best;
  d->GetFrameCount(&n);
  for (UINT k = 0; k < std::min(n, 32u); k++) {
    ComPtr<IWICBitmapFrameDecode> f;
    UINT w = 0, h = 0;
    if (FAILED(d->GetFrame(k, &f)) || FAILED(f->GetSize(&w, &h))) continue;
    if (!best || w > most) best = f, most = w;
  }
  return best ? pixels(best.Get()) : Picture{};
}
ComPtr<IWICBitmap> source(const Picture &p) {
  ComPtr<IWICBitmap> b;
  if (p && imaging()) imaging()->CreateBitmapFromMemory(UINT(p.w), UINT(p.h), GUID_WICPixelFormat32bppBGRA, UINT(p.w * 4), UINT(p.px.size()), reinterpret_cast<BYTE *>(const_cast<char *>(p.px.data())), &b);
  return b;
}
HBITMAP dib(int w, int h, void **bits) {
  BITMAPV5HEADER i{};
  i.bV5Size = sizeof i, i.bV5Width = w, i.bV5Height = -h, i.bV5Planes = 1, i.bV5BitCount = 32, i.bV5Compression = BI_BITFIELDS;
  i.bV5RedMask = 0xff0000, i.bV5GreenMask = 0xff00, i.bV5BlueMask = 0xff, i.bV5AlphaMask = 0xff000000;
  return CreateDIBSection(nullptr, reinterpret_cast<BITMAPINFO *>(&i), DIB_RGB_COLORS, bits, nullptr, 0);
}
// Fitted into size × size, its shape kept, clear around it.
Picture square(const Picture &p, int size) {
  const double f = double(size) / std::max(p.w, p.h);
  const Picture s = scaled(p, std::max(1, int(p.w * f + .5)), std::max(1, int(p.h * f + .5)));
  if (!s || (s.w == size && s.h == size)) return s;
  Picture o{size, size, std::string(size_t(size) * size_t(size) * 4, 0)};
  const int x = (size - s.w) / 2, y = (size - s.h) / 2;
  for (int k = 0; k < s.h; k++) memcpy(&o.px[size_t((y + k) * size + x) * 4], &s.px[size_t(k * s.w) * 4], size_t(s.w) * 4);
  return o;
}
Picture ofBitmap(HBITMAP b, bool multiplied) {
  BITMAP i{};
  if (!GetObjectW(b, sizeof i, &i) || i.bmWidth < 1 || i.bmHeight < 1 || i.bmWidth > kMost || i.bmHeight > kMost) return {};
  Picture p{int(i.bmWidth), int(i.bmHeight), std::string(size_t(i.bmWidth) * size_t(i.bmHeight) * 4, 0)};
  BITMAPINFO h{};
  h.bmiHeader = {sizeof h.bmiHeader, p.w, -p.h, 1, 32, BI_RGB, 0, 0, 0, 0, 0};
  const HDC dc = GetDC(nullptr);
  const bool ok = GetDIBits(dc, b, 0, UINT(p.h), p.px.data(), &h, DIB_RGB_COLORS) != 0;
  ReleaseDC(nullptr, dc);
  if (!ok) return {};
  bool alpha = false;
  for (size_t k = 3; k < p.px.size() && !alpha; k += 4) alpha = p.px[k] != 0;
  for (size_t k = 0; k < p.px.size(); k += 4) {
    auto *c = reinterpret_cast<unsigned char *>(&p.px[k]);
    if (!alpha) c[3] = 255; // one that says nothing of it
    else if (multiplied && c[3]) for (int x = 0; x < 3; x++) c[x] = static_cast<unsigned char>(std::min(255, c[x] * 255 / c[3]));
  }
  return p;
}

} // namespace

std::string un64(const std::string &s) {
  DWORD n = 0;
  if (s.empty() || !CryptStringToBinaryA(s.data(), DWORD(s.size()), CRYPT_STRING_BASE64, nullptr, &n, nullptr, nullptr)) return "";
  std::string o(n, 0);
  CryptStringToBinaryA(s.data(), DWORD(s.size()), CRYPT_STRING_BASE64, reinterpret_cast<BYTE *>(o.data()), &n, nullptr, nullptr);
  o.resize(n);
  return o;
}
std::string to64(const void *p, size_t n) {
  DWORD l = 0;
  const auto *b = static_cast<const BYTE *>(p);
  if (!n || !CryptBinaryToStringA(b, DWORD(n), CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, nullptr, &l)) return "";
  std::string o(l, 0);
  CryptBinaryToStringA(b, DWORD(n), CRYPT_STRING_BASE64 | CRYPT_STRING_NOCRLF, o.data(), &l);
  o.resize(l);
  return o;
}

Picture picture(const std::string &b) {
  ComPtr<IWICStream> s;
  ComPtr<IWICBitmapDecoder> d;
  if (b.empty() || !imaging() || FAILED(imaging()->CreateStream(&s)) || FAILED(s->InitializeFromMemory(reinterpret_cast<BYTE *>(const_cast<char *>(b.data())), DWORD(b.size())))) return {};
  if (FAILED(imaging()->CreateDecoderFromStream(s.Get(), nullptr, WICDecodeMetadataCacheOnDemand, &d))) return {};
  return first(d.Get());
}
Picture pictureFile(const std::string &path) {
  ComPtr<IWICBitmapDecoder> d;
  if (!imaging() || FAILED(imaging()->CreateDecoderFromFilename(wide(path).c_str(), nullptr, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &d))) return {};
  return first(d.Get());
}
Picture scaled(const Picture &p, int w, int h) {
  if (w < 1 || h < 1 || w > kMost || h > kMost) return {};
  if (w == p.w && h == p.h) return p;
  const auto from = source(p);
  ComPtr<IWICBitmapScaler> s;
  if (!from || FAILED(imaging()->CreateBitmapScaler(&s)) || FAILED(s->Initialize(from.Get(), UINT(w), UINT(h), WICBitmapInterpolationModeFant))) return {};
  return pixels(s.Get());
}
std::string encoded(const Picture &p, bool jpeg, int quality) {
  ComPtr<IStream> s;
  ComPtr<IWICBitmapEncoder> e;
  ComPtr<IWICBitmapFrameEncode> f;
  ComPtr<IPropertyBag2> o;
  const auto from = source(p);
  s.Attach(SHCreateMemStream(nullptr, 0));
  if (!from || !s || FAILED(imaging()->CreateEncoder(jpeg ? GUID_ContainerFormatJpeg : GUID_ContainerFormatPng, nullptr, &e)) || FAILED(e->Initialize(s.Get(), WICBitmapEncoderNoCache)) || FAILED(e->CreateNewFrame(&f, &o))) return "";
  if (jpeg) {
    PROPBAG2 k{};
    wchar_t name[] = L"ImageQuality";
    k.pstrName = name;
    VARIANT v{};
    v.vt = VT_R4, v.fltVal = float(std::clamp(quality, 1, 100)) / 100;
    o->Write(1, &k, &v);
  }
  WICPixelFormatGUID kind = jpeg ? GUID_WICPixelFormat24bppBGR : GUID_WICPixelFormat32bppBGRA;
  if (FAILED(f->Initialize(o.Get())) || FAILED(f->SetSize(UINT(p.w), UINT(p.h))) || FAILED(f->SetPixelFormat(&kind))) return "";
  ComPtr<IWICBitmapSource> as;
  if (FAILED(WICConvertBitmapSource(kind, from.Get(), &as)) || FAILED(f->WriteSource(as.Get(), nullptr)) || FAILED(f->Commit()) || FAILED(e->Commit())) return "";
  STATSTG i{};
  if (FAILED(s->Stat(&i, STATFLAG_NONAME))) return "";
  std::string b(size_t(i.cbSize.QuadPart), 0);
  ULONG n = 0;
  s->Seek({}, STREAM_SEEK_SET, nullptr);
  s->Read(b.data(), ULONG(b.size()), &n);
  b.resize(n);
  return b;
}

HICON icon(const Picture &p, int size) {
  const Picture s = square(p, size);
  if (!s) return nullptr;
  void *bits = nullptr;
  const HBITMAP colour = dib(s.w, s.h, &bits), mask = CreateBitmap(s.w, s.h, 1, 1, nullptr);
  if (bits) memcpy(bits, s.px.data(), s.px.size());
  ICONINFO i{TRUE, 0, 0, mask, colour};
  const HICON h = colour && mask ? CreateIconIndirect(&i) : nullptr;
  DeleteObject(colour), DeleteObject(mask);
  return h;
}
HBITMAP bitmap(const Picture &p, int size) {
  const Picture s = size ? square(p, size) : p;
  if (!s) return nullptr;
  void *bits = nullptr;
  const HBITMAP b = dib(s.w, s.h, &bits);
  if (!b) return nullptr;
  auto *to = static_cast<unsigned char *>(bits);
  for (size_t k = 0; k < s.px.size(); k += 4) {
    const auto *c = reinterpret_cast<const unsigned char *>(&s.px[k]);
    for (int x = 0; x < 3; x++) to[k + size_t(x)] = static_cast<unsigned char>(c[x] * c[3] / 255);
    to[k + 3] = c[3];
  }
  return b;
}
Picture fromBitmap(HBITMAP b) { return ofBitmap(b, true); }
Picture fromIcon(HICON h) {
  ICONINFO i{};
  if (!h || !GetIconInfo(h, &i)) return {};
  const Picture p = i.hbmColor ? ofBitmap(i.hbmColor, false) : Picture{};
  if (i.hbmColor) DeleteObject(i.hbmColor);
  if (i.hbmMask) DeleteObject(i.hbmMask);
  return p;
}

} // namespace td
