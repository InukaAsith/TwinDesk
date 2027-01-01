// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// As windows-helper/capture/screen.cpp has it. The newest picture is taken on the caller's thread; Windows' only says
// that there is one.
#define _SILENCE_EXPERIMENTAL_COROUTINE_DEPRECATION_WARNINGS // winrt/base.h takes that header in C++17; nothing here uses it
#include "wgc.h"
#include <unknwn.h>
#include <windows.graphics.capture.interop.h>
#include <windows.graphics.directx.direct3d11.interop.h>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Metadata.h>
#include <winrt/Windows.Graphics.Capture.h>
#include <winrt/Windows.Graphics.DirectX.h>
#include <winrt/Windows.Graphics.DirectX.Direct3D11.h>

namespace td {
namespace {

namespace cap = winrt::Windows::Graphics::Capture;
namespace dx = winrt::Windows::Graphics::DirectX;
using Access = ::Windows::Graphics::DirectX::Direct3D11::IDirect3DDxgiInterfaceAccess;

class Monitor final : public Wgc {
public:
  Monitor(ID3D11Device *device, HMONITOR monitor, bool cursor) : there_(CreateEventW(nullptr, FALSE, FALSE, nullptr)) {
    ComPtr<IDXGIDevice> dxgi;
    winrt::check_hresult(device->QueryInterface(IID_PPV_ARGS(&dxgi)));
    winrt::com_ptr<::IInspectable> made;
    winrt::check_hresult(CreateDirect3D11DeviceFromDXGIDevice(dxgi.Get(), made.put()));
    cap::GraphicsCaptureItem item{nullptr};
    const auto interop = winrt::get_activation_factory<cap::GraphicsCaptureItem, IGraphicsCaptureItemInterop>();
    winrt::check_hresult(interop->CreateForMonitor(monitor, winrt::guid_of<cap::GraphicsCaptureItem>(), winrt::put_abi(item)));
    size_ = item.Size();
    pool_ = cap::Direct3D11CaptureFramePool::CreateFreeThreaded(made.as<dx::Direct3D11::IDirect3DDevice>(), dx::DirectXPixelFormat::B8G8R8A8UIntNormalized, 2, size_);
    session_ = pool_.CreateCaptureSession(item);
    if (!cursor) session_.IsCursorCaptureEnabled(false);
    if (borderless()) try { session_.IsBorderRequired(false); } catch (const winrt::hresult_error &) {}
    arrived_ = pool_.FrameArrived([e = there_.get()](const auto &, const auto &) { SetEvent(e); });
    session_.StartCapture();
  }
  ~Monitor() override {
    try {
      pool_.FrameArrived(arrived_);
      session_.Close(), pool_.Close();
    } catch (const winrt::hresult_error &) {}
  }
  bool next(int ms, ID3D11DeviceContext *context, ID3D11Texture2D *to, int w, int h, bool &lost) override {
    try {
      cap::Direct3D11CaptureFrame frame{nullptr};
      for (int wait = ms;; wait = 0) {
        while (const auto f = pool_.TryGetNextFrame()) {
          if (frame) frame.Close();
          frame = f;
        }
        if (frame || !wait) break;
        if (WaitForSingleObject(there_.get(), DWORD(wait)) != WAIT_OBJECT_0) break;
      }
      if (!frame) return false;
      const auto size = frame.ContentSize();
      if (size.Width != size_.Width || size.Height != size_.Height) return lost = true, false; // another mode
      ComPtr<ID3D11Texture2D> t;
      winrt::check_hresult(frame.Surface().as<Access>()->GetInterface(IID_PPV_ARGS(&t)));
      const D3D11_BOX all{0, 0, 0, UINT(std::min(w, int(size.Width))), UINT(std::min(h, int(size.Height))), 1};
      context->CopySubresourceRegion(to, 0, 0, 0, 0, t.Get(), 0, &all);
      frame.Close();
      return true;
    } catch (const winrt::hresult_error &) { return lost = true, false; }
  }

private:
  winrt::handle there_;
  winrt::Windows::Graphics::SizeInt32 size_{};
  cap::Direct3D11CaptureFramePool pool_{nullptr};
  cap::GraphicsCaptureSession session_{nullptr};
  winrt::event_token arrived_{};
};

} // namespace

bool Wgc::borderless() {
  try {
    return winrt::Windows::Foundation::Metadata::ApiInformation::IsPropertyPresent(L"Windows.Graphics.Capture.GraphicsCaptureSession", L"IsBorderRequired");
  } catch (const winrt::hresult_error &) { return false; }
}

std::unique_ptr<Wgc> Wgc::open(ID3D11Device *device, const RECT &r, bool cursor) {
  const HMONITOR m = MonitorFromPoint({(r.left + r.right) / 2, (r.top + r.bottom) / 2}, MONITOR_DEFAULTTONULL);
  if (!m) return nullptr;
  try {
    if (!cap::GraphicsCaptureSession::IsSupported()) return nullptr;
    return std::make_unique<Monitor>(device, m, cursor);
  } catch (const winrt::hresult_error &) { return nullptr; }
}

} // namespace td
