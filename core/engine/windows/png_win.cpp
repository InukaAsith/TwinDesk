// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// PNG for png.h with Windows' own codecs (WIC). The thread has COM (board_win.cpp).
#include "../net.h"
#include "../cliprules.h"
#include "../png.h"
#include <wincodec.h>
#include <wrl/client.h>
using Microsoft::WRL::ComPtr;

namespace td::png {

static ComPtr<IWICImagingFactory> imaging() {
  ComPtr<IWICImagingFactory> f;
  CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&f));
  return f;
}

Ptr open(const std::string &file) {
  const auto f = imaging();
  ComPtr<IWICStream> s;
  ComPtr<IWICBitmapDecoder> d;
  ComPtr<IWICBitmapFrameDecode> p;
  ComPtr<IWICFormatConverter> c;
  UINT w = 0, h = 0;
  if (!f || !clip::fits(file) || !whole(file) || FAILED(f->CreateStream(&s)) || FAILED(s->InitializeFromMemory(reinterpret_cast<BYTE *>(const_cast<char *>(file.data())), DWORD(file.size())))) return nullptr;
  if (FAILED(f->CreateDecoderFromStream(s.Get(), nullptr, WICDecodeMetadataCacheOnDemand, &d)) || FAILED(d->GetFrame(0, &p)) || FAILED(p->GetSize(&w, &h)) || !w || !h) return nullptr;
  if (FAILED(f->CreateFormatConverter(&c)) || FAILED(c->Initialize(p.Get(), GUID_WICPixelFormat32bppBGRA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom))) return nullptr;
  const auto b = std::make_shared<Bitmap>(Bitmap{w, h, std::string(size_t(w) * h * 4, 0)});
  if (FAILED(c->CopyPixels(nullptr, w * 4, UINT(b->px.size()), reinterpret_cast<BYTE *>(b->px.data())))) return nullptr;
  return b;
}

std::string write(const Bitmap &b, bool quick) {
  const auto f = imaging();
  ComPtr<IStream> s;
  ComPtr<IWICBitmapEncoder> e;
  ComPtr<IWICBitmapFrameEncode> p;
  ComPtr<IPropertyBag2> how;
  if (!f || FAILED(CreateStreamOnHGlobal(nullptr, TRUE, &s)) || FAILED(f->CreateEncoder(GUID_ContainerFormatPng, nullptr, &e)) || FAILED(e->Initialize(s.Get(), WICBitmapEncoderNoCache)) || FAILED(e->CreateNewFrame(&p, &how))) return "";
  if (quick) {
    PROPBAG2 o{};
    o.pstrName = const_cast<wchar_t *>(L"FilterOption");
    VARIANT v{};
    v.vt = VT_UI1, v.bVal = WICPngFilterSub; // one way for every line, not the best of five
    how->Write(1, &o, &v);
  }
  WICPixelFormatGUID kind = GUID_WICPixelFormat32bppBGRA;
  HGLOBAL g = nullptr;
  STATSTG n{};
  if (FAILED(p->Initialize(how.Get())) || FAILED(p->SetSize(b.w, b.h)) || FAILED(p->SetPixelFormat(&kind)) || !IsEqualGUID(kind, GUID_WICPixelFormat32bppBGRA)) return "";
  if (FAILED(p->WritePixels(b.h, b.w * 4, UINT(b.px.size()), reinterpret_cast<BYTE *>(const_cast<char *>(b.px.data())))) || FAILED(p->Commit()) || FAILED(e->Commit())) return "";
  if (FAILED(GetHGlobalFromStream(s.Get(), &g)) || FAILED(s->Stat(&n, STATFLAG_NONAME))) return "";
  const void *d = GlobalLock(g);
  std::string o = d ? std::string(static_cast<const char *>(d), size_t(n.cbSize.QuadPart)) : "";
  GlobalUnlock(g);
  return o;
}

} // namespace td::png
