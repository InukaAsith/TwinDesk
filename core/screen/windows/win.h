// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <d3d11_4.h>
#include <mfapi.h>
#include <wrl/client.h>
#include <algorithm>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace td {

using Microsoft::WRL::ComPtr;

// COM and Media Foundation for the thread that has one of these.
struct Media {
  bool ok = false, com = false;
  Media() {
    com = SUCCEEDED(CoInitializeEx(nullptr, COINIT_MULTITHREADED));
    ok = SUCCEEDED(MFStartup(MF_VERSION, MFSTARTUP_LITE));
  }
  ~Media() {
    if (ok) MFShutdown();
    if (com) CoUninitialize();
  }
  Media(const Media &) = delete;
};

// On this adapter (null: the main GPU); Windows' software one if there's none.
inline bool makeDevice(IDXGIAdapter *on, ComPtr<ID3D11Device> &d, ComPtr<ID3D11DeviceContext> &c) {
  const UINT flags = D3D11_CREATE_DEVICE_BGRA_SUPPORT;
  auto make = [&](D3D_DRIVER_TYPE t, UINT more) {
    return SUCCEEDED(D3D11CreateDevice(t == D3D_DRIVER_TYPE_UNKNOWN ? on : nullptr, t, nullptr, flags | more, nullptr, 0, D3D11_SDK_VERSION, d.ReleaseAndGetAddressOf(), nullptr, c.ReleaseAndGetAddressOf()));
  };
  const D3D_DRIVER_TYPE first = on ? D3D_DRIVER_TYPE_UNKNOWN : D3D_DRIVER_TYPE_HARDWARE;
  if (!make(first, D3D11_CREATE_DEVICE_VIDEO_SUPPORT) && !make(first, 0) && !make(D3D_DRIVER_TYPE_WARP, 0)) return false;
  ComPtr<ID3D11Multithread> m;
  if (SUCCEEDED(c.As(&m))) m->SetMultithreadProtected(TRUE); // Media Foundation uses it from its own threads
  ComPtr<IDXGIDevice1> x;
  if (SUCCEEDED(d.As(&x))) x->SetMaximumFrameLatency(1);
  return true;
}

// BGRA to NV12, BT.709, 16..235.
inline void toNv12(const uint8_t *px, int stride, int w, int h, uint8_t *to) {
  uint8_t *uv = to + size_t(w) * h;
  for (int y = 0; y < h; y++) {
    const uint8_t *s = px + size_t(y) * stride;
    uint8_t *d = to + size_t(y) * w;
    for (int x = 0; x < w; x++) d[x] = uint8_t((47 * s[x * 4 + 2] + 157 * s[x * 4 + 1] + 16 * s[x * 4] + 4224) >> 8);
    if (y & 1) continue;
    const uint8_t *n = s + (y + 1 < h ? stride : 0);
    uint8_t *c = uv + size_t(y / 2) * w;
    for (int x = 0; x + 1 < w; x += 2) {
      const int b = s[x * 4] + s[x * 4 + 4] + n[x * 4] + n[x * 4 + 4], g = s[x * 4 + 1] + s[x * 4 + 5] + n[x * 4 + 1] + n[x * 4 + 5], r = s[x * 4 + 2] + s[x * 4 + 6] + n[x * 4 + 2] + n[x * 4 + 6];
      c[x] = uint8_t((-26 * r - 86 * g + 112 * b + 131584) >> 10);
      c[x + 1] = uint8_t((112 * r - 102 * g - 10 * b + 131584) >> 10);
    }
  }
}

} // namespace td
