// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Windows' screen into TdStream: Desktop Duplication (GDI where it isn't allowed: a remote session, some
// virtual machines) -> the GPU's video processor -> Media Foundation's hardware encoder, all on the GPU.
// Without one, Windows' own software encoder. One thread, one picture at a time: always the newest.
#include "../gate.h"
#include "../picture.h"
#include "../screen.h"
#include "../settle.h"
#include "../windowcapture.h"
#include "wgc.h"
#include "win.h"
#include <atomic>
#include <chrono>
#include <codecapi.h>
#include <dxgi1_6.h>
#include <icodecapi.h>
#include <mferror.h>
#include <mfidl.h>
#include <mftransform.h>
#include <mutex>
#include <thread>

namespace td {

uint64_t clockUs() {
  LARGE_INTEGER t, f;
  QueryPerformanceCounter(&t);
  QueryPerformanceFrequency(&f);
  return uint64_t(t.QuadPart / f.QuadPart * 1000000 + t.QuadPart % f.QuadPart * 1000000 / f.QuadPart);
}

namespace {

// ---- the pointer ----

struct Pointer {
  std::vector<uint8_t> shape;
  DXGI_OUTDUPL_POINTER_SHAPE_INFO info{};
  int x = 0, y = 0;
  bool visible = false;
  int height() const { return info.Type == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MONOCHROME ? int(info.Height) / 2 : int(info.Height); }

  // What it leaves of a pixel of the desktop (BGRA).
  uint32_t over(int sx, int sy, uint32_t under) const {
    if (info.Type == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MONOCHROME) {
      const uint8_t bit = uint8_t(0x80 >> (sx % 8));
      const bool keep = shape[size_t(sy) * info.Pitch + sx / 8] & bit, flip = shape[size_t(sy + height()) * info.Pitch + sx / 8] & bit;
      return ((under & (keep ? 0xffffffffu : 0xff000000u)) ^ (flip ? 0x00ffffffu : 0u)) | 0xff000000u;
    }
    uint32_t s;
    memcpy(&s, &shape[size_t(sy) * info.Pitch + size_t(sx) * 4], 4);
    const uint32_t a = s >> 24;
    if (info.Type == DXGI_OUTDUPL_POINTER_SHAPE_TYPE_MASKED_COLOR) return (a ? under ^ s : s) | 0xff000000u;
    uint32_t out = 0xff000000u;
    for (int k = 0; k < 24; k += 8) out |= (((s >> k & 255) * a + (under >> k & 255) * (255 - a) + 127) / 255) << k;
    return out;
  }
};

// ---- the screen ----

class Screen {
public:
  // The display's rectangle on the desktop.
  int w = 0, h = 0;
  const char *how = "";

  bool open(const ShareOptions &want) {
    const uint32_t display = want.display;
    const bool cursor = want.cursor;
    cursor_ = cursor;
    if (want.window) {
      window_ = reinterpret_cast<HWND>(uintptr_t(want.window));
      if (window_ == GetDesktopWindow() || window_ == GetShellWindow() || !GetWindowThreadProcessId(window_, &pid_)) return false;
      how = "PrintWindow";
      return makeDevice(nullptr, device, context) && bounds();
    }
    ComPtr<IDXGIFactory1> factory;
    if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&factory)))) return false;
    // The one at x, y (in pixels), else display: 1 for the first output, 2 for the next …; 0: the main one.
    ComPtr<IDXGIAdapter1> adapter, on;
    uint32_t n = 0;
    for (UINT i = 0; !out_ && factory->EnumAdapters1(i, &adapter) != DXGI_ERROR_NOT_FOUND; i++) {
      ComPtr<IDXGIOutput> o;
      for (UINT k = 0; adapter->EnumOutputs(k, &o) != DXGI_ERROR_NOT_FOUND; k++) {
        DXGI_OUTPUT_DESC d;
        if (FAILED(o->GetDesc(&d)) || !d.AttachedToDesktop) continue;
        n++;
        if (want.w > 0 ? d.DesktopCoordinates.left == want.x && d.DesktopCoordinates.top == want.y : display ? n == display : !d.DesktopCoordinates.left && !d.DesktopCoordinates.top) {
          o.As(&out_), on = adapter, rect_ = d.DesktopCoordinates;
          turned_ = d.Rotation > DXGI_MODE_ROTATION_IDENTITY;
          break;
        }
      }
    }
    if (!out_ && want.w > 0) rect_ = {want.x, want.y, want.x + want.w, want.y + want.h};
    else if (!out_) rect_ = {0, 0, GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)};
    if (!makeDevice(on.Get(), device, context)) return false;
    if (!textures()) return false;
    if (want.capture == "wgc" && graphics()) how = "Windows Graphics Capture";
    else if (!turned_ && duplicate()) how = "Desktop Duplication";
    else if (want.capture != "dda" && want.capture != "wgc" && Wgc::borderless() && graphics()) how = "Windows Graphics Capture";
    else how = "GDI";
    return true;
  }

  // A moved or covered window is still the same source. Never read the screen behind it.
  bool bounds() {
    DWORD pid = 0;
    RECT r{};
    if (!GetWindowThreadProcessId(window_, &pid) || pid != pid_ || !GetWindowRect(window_, &r)) return false;
    if (IsIconic(window_) && w) return true;
    const int64_t width = int64_t(r.right) - r.left, height = int64_t(r.bottom) - r.top;
    if (width < 2 || height < 2 || width > 16384 || height > 16384 || width * height > 64 * 1024 * 1024) return false;
    rect_ = r;
    if ((width & ~1) == w && (height & ~1) == h) return true;
    clean_.Reset(), staging_.Reset(), picture.Reset();
    return textures();
  }

  bool textures() {
    w = (rect_.right - rect_.left) & ~1, h = (rect_.bottom - rect_.top) & ~1;
    if (w < 2 || h < 2) return false;
    D3D11_TEXTURE2D_DESC t{};
    t.Width = UINT(w), t.Height = UINT(h), t.MipLevels = t.ArraySize = 1, t.Format = DXGI_FORMAT_B8G8R8A8_UNORM, t.SampleDesc.Count = 1;
    t.BindFlags = D3D11_BIND_RENDER_TARGET;
    if (FAILED(device->CreateTexture2D(&t, nullptr, &clean_)) || FAILED(device->CreateTexture2D(&t, nullptr, &picture))) return false;
    t.Usage = D3D11_USAGE_STAGING, t.BindFlags = 0, t.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
    if (FAILED(device->CreateTexture2D(&t, nullptr, &staging_))) return false;
    return true;
  }

  // Waits up to `ms` for a change; true: `picture` has the new screen after compose().
  bool changed(int ms) {
    if (window_) {
      if (!IsIconic(window_) && gdi()) return true;
      Sleep(DWORD(ms));
      return false;
    }
    if (wgc_ || !strcmp(how, "Windows Graphics Capture")) {
      if (!wgc_ && !graphics()) return Sleep(DWORD(ms)), false; // lost for now: a new mode
      bool lost = false;
      const bool yes = wgc_->next(ms, context.Get(), clean_.Get(), w, h, lost);
      if (lost) wgc_.reset();
      if (yes) at = clockUs(), have_ = true;
      return yes;
    }
    if (!dup_) {
      if (strcmp(how, "GDI") && !duplicate()) { // lost for now: the secure desktop, a new mode
        Sleep(DWORD(ms));
        return false;
      }
      if (!strcmp(how, "GDI")) return gdi();
    }
    bool yes = false;
    for (int wait = ms;; wait = 0) {
      DXGI_OUTDUPL_FRAME_INFO i{};
      ComPtr<IDXGIResource> r;
      const HRESULT hr = dup_->AcquireNextFrame(UINT(wait), &i, &r);
      if (hr == DXGI_ERROR_WAIT_TIMEOUT) return yes || first();
      if (FAILED(hr)) return dup_.Reset(), false;
      if (i.LastPresentTime.QuadPart) {
        ComPtr<ID3D11Texture2D> t;
        if (SUCCEEDED(r.As(&t))) copy(t.Get()), yes = true, at = clockUs();
      }
      if (i.LastMouseUpdateTime.QuadPart) {
        pointer_.visible = i.PointerPosition.Visible, pointer_.x = i.PointerPosition.Position.x, pointer_.y = i.PointerPosition.Position.y;
        if (cursor_) {
          if (!yes) at = clockUs();
          yes = true;
        }
      }
      if (i.PointerShapeBufferSize) {
        pointer_.shape.resize(i.PointerShapeBufferSize);
        UINT n;
        if (FAILED(dup_->GetFramePointerShape(i.PointerShapeBufferSize, pointer_.shape.data(), &n, &pointer_.info))) pointer_.shape.clear();
      }
      dup_->ReleaseFrame();
      if (yes) return have_ = true;
      if (!wait) return false;
    }
  }

  void compose() {
    context->CopyResource(picture.Get(), clean_.Get());
    const Pointer &p = pointer_;
    if (!cursor_ || !p.visible || p.shape.empty()) return;
    const int l = std::max(0, p.x), t = std::max(0, p.y), r = std::min(w, p.x + int(p.info.Width)), b = std::min(h, p.y + p.height());
    if (l >= r || t >= b) return;
    const D3D11_BOX box{UINT(l), UINT(t), 0, UINT(r), UINT(b), 1};
    context->CopySubresourceRegion(staging_.Get(), 0, 0, 0, 0, clean_.Get(), 0, &box);
    D3D11_MAPPED_SUBRESOURCE m;
    if (FAILED(context->Map(staging_.Get(), 0, D3D11_MAP_READ, 0, &m))) return;
    std::vector<uint32_t> px(size_t(r - l) * (b - t));
    for (int y = t; y < b; y++) {
      auto *row = reinterpret_cast<const uint32_t *>(static_cast<const uint8_t *>(m.pData) + size_t(y - t) * m.RowPitch);
      for (int x = l; x < r; x++) px[size_t(y - t) * (r - l) + (x - l)] = p.over(x - p.x, y - p.y, row[x - l]);
    }
    context->Unmap(staging_.Get(), 0);
    context->UpdateSubresource(picture.Get(), 0, &box, px.data(), UINT(r - l) * 4, 0);
  }

  // `picture` in memory, for the software encoder.
  template <class F> bool read(F f) {
    context->CopyResource(staging_.Get(), picture.Get());
    D3D11_MAPPED_SUBRESOURCE m;
    if (FAILED(context->Map(staging_.Get(), 0, D3D11_MAP_READ, 0, &m))) return false;
    f(static_cast<const uint8_t *>(m.pData), int(m.RowPitch));
    context->Unmap(staging_.Get(), 0);
    return true;
  }

  ComPtr<ID3D11Device> device;
  ComPtr<ID3D11DeviceContext> context;
  ComPtr<ID3D11Texture2D> picture;
  uint64_t at = 0;

private:
  bool graphics() { return bool(wgc_ = Wgc::open(device.Get(), rect_, cursor_)); }
  bool duplicate() {
    if (!out_) return false;
    return SUCCEEDED(out_->DuplicateOutput(device.Get(), &dup_));
  }
  void copy(ID3D11Texture2D *t) {
    D3D11_TEXTURE2D_DESC d;
    t->GetDesc(&d);
    if (d.Format != DXGI_FORMAT_B8G8R8A8_UNORM) return;
    const D3D11_BOX all{0, 0, 0, std::min(UINT(w), d.Width), std::min(UINT(h), d.Height), 1};
    context->CopySubresourceRegion(clean_.Get(), 0, 0, 0, 0, t, 0, &all);
  }
  // Duplication says nothing until something moves: the first picture comes from GDI.
  bool first() { return !have_ && gdi(); }

  bool gdi() {
    HDC screen = GetDC(nullptr), mem = CreateCompatibleDC(screen);
    BITMAPINFO b{};
    b.bmiHeader = {sizeof(BITMAPINFOHEADER), w, -h, 1, 32, BI_RGB, 0, 0, 0, 0, 0};
    void *bits = nullptr;
    HBITMAP map = CreateDIBSection(screen, &b, DIB_RGB_COLORS, &bits, nullptr, 0);
    bool yes = false;
    if (map) {
      HGDIOBJ old = SelectObject(mem, map);
      at = clockUs();
      if (window_) {
        // PW_RENDERFULLCONTENT asks for the app's composited content, including when covered.
        std::memset(bits, 0, size_t(w) * h * 4);
        yes = PrintWindow(window_, mem, 2) != FALSE;
      } else yes = BitBlt(mem, 0, 0, w, h, screen, rect_.left, rect_.top, SRCCOPY | CAPTUREBLT);
      CURSORINFO c{sizeof c, 0, nullptr, {}};
      if (yes && cursor_ && !dup_ && GetCursorInfo(&c) && c.flags == CURSOR_SHOWING &&
          (!window_ || GetAncestor(WindowFromPoint(c.ptScreenPos), GA_ROOT) == window_)) {
        ICONINFO i{};
        if (GetIconInfo(c.hCursor, &i)) {
          DrawIconEx(mem, c.ptScreenPos.x - rect_.left - int(i.xHotspot), c.ptScreenPos.y - rect_.top - int(i.yHotspot), c.hCursor, 0, 0, 0, nullptr, DI_NORMAL);
          if (i.hbmMask) DeleteObject(i.hbmMask);
          if (i.hbmColor) DeleteObject(i.hbmColor);
        }
      }
      GdiFlush();
      if (yes) context->UpdateSubresource(clean_.Get(), 0, nullptr, bits, UINT(w) * 4, 0), have_ = true;
      SelectObject(mem, old);
      DeleteObject(map);
    }
    DeleteDC(mem);
    ReleaseDC(nullptr, screen);
    return yes;
  }

  ComPtr<IDXGIOutput1> out_;
  std::unique_ptr<Wgc> wgc_;
  ComPtr<IDXGIOutputDuplication> dup_;
  ComPtr<ID3D11Texture2D> clean_, staging_;
  HWND window_ = nullptr;
  DWORD pid_ = 0;
  RECT rect_{};
  Pointer pointer_;
  bool cursor_ = true, turned_ = false, have_ = false;
};

// ---- the encoder ----

class Encoder {
public:
  bool hardware = false;
  uint8_t codec = 0;
  ~Encoder() { close(); }

  bool open(Screen &s, int w, int h, int fps, bool h265, bool gpu, uint32_t bps) {
    close();
    const MFT_REGISTER_TYPE_INFO in{MFMediaType_Video, MFVideoFormat_NV12}, out{MFMediaType_Video, h265 ? MFVideoFormat_HEVC : MFVideoFormat_H264};
    IMFActivate **all = nullptr;
    UINT32 n = 0;
    const UINT32 flags = MFT_ENUM_FLAG_SORTANDFILTER | (gpu ? MFT_ENUM_FLAG_HARDWARE : MFT_ENUM_FLAG_SYNCMFT);
    if (FAILED(MFTEnumEx(MFT_CATEGORY_VIDEO_ENCODER, flags, &in, &out, &all, &n))) return false;
    bool ok = false;
    for (UINT32 i = 0; i < n; i++) {
      if (!ok) {
        close();
        ok = SUCCEEDED(all[i]->ActivateObject(IID_PPV_ARGS(&t_))) && setUp(s, w, h, fps, h265, gpu, bps);
      }
      all[i]->Release();
    }
    CoTaskMemFree(all);
    if (!ok) return close(), false;
    hardware = gpu, codec = h265 ? H265 : H264;
    w_ = w, h_ = h, fps_ = fps;
    return true;
  }

  // The screen's picture in; the encoded one is added to `out`, if it's ready (stamp: which it is).
  bool encode(Screen &s, uint64_t at, bool key, uint32_t bps, std::vector<uint8_t> &out, bool &isKey, uint64_t &stamp) {
    if (api_ && (bps > bps_ * 1.05 || bps < bps_ * 0.95)) rate(bps);
    if (api_ && key) set(CODECAPI_AVEncVideoForceKeyFrame, 1u);
    if (events_ && !wait(METransformNeedInput, need_, 200)) return false;
    ComPtr<IMFSample> in;
    if (!(hardware ? fromGpu(s, in) : fromMemory(s, in))) return false;
    pts_ = std::max(pts_ + 10, LONGLONG(at) * 10);
    stamps_.push_back({pts_, at});
    if (stamps_.size() > 16) stamps_.erase(stamps_.begin());
    in->SetSampleTime(pts_);
    in->SetSampleDuration(10000000 / fps_);
    if (events_) need_--;
    if (FAILED(t_->ProcessInput(0, in.Get(), 0))) return false;
    // Low latency: each picture in gives one out. An encoder that holds one back gives it with the next.
    if (events_ && !wait(METransformHaveOutput, have_, 100)) return true;
    if (events_) have_--;
    return output(out, isKey, stamp);
  }

  void close() {
    if (t_) {
      t_->ProcessMessage(MFT_MESSAGE_NOTIFY_END_OF_STREAM, 0);
      t_->ProcessMessage(MFT_MESSAGE_NOTIFY_END_STREAMING, 0);
      ComPtr<IMFShutdown> s;
      if (SUCCEEDED(t_.As(&s))) s->Shutdown();
    }
    events_.Reset(), api_.Reset(), t_.Reset(), manager_.Reset(), video_.Reset(), videoContext_.Reset(), processor_.Reset(), kinds_.Reset();
    need_ = have_ = 0;
    ring_.clear();
  }

private:
  bool setUp(Screen &s, int w, int h, int fps, bool h265, bool gpu, uint32_t bps) {
    ComPtr<IMFAttributes> a;
    if (SUCCEEDED(t_->GetAttributes(&a)) && a) {
      a->SetUINT32(MF_TRANSFORM_ASYNC_UNLOCK, TRUE);
      a->SetUINT32(MF_LOW_LATENCY, TRUE);
    }
    if (gpu) {
      UINT token;
      if (FAILED(MFCreateDXGIDeviceManager(&token, &manager_)) || FAILED(manager_->ResetDevice(s.device.Get(), token))) return false;
      if (FAILED(t_->ProcessMessage(MFT_MESSAGE_SET_D3D_MANAGER, ULONG_PTR(manager_.Get())))) return false; // another GPU's
      if (!converter(s, w, h)) return false;
    }
    t_.As(&api_);
    if (api_) {
      set(CODECAPI_AVEncCommonRateControlMode, UINT32(eAVEncCommonRateControlMode_CBR));
      set(CODECAPI_AVLowLatencyMode, true);
      set(CODECAPI_AVEncMPVDefaultBPictureCount, 0u);
      set(CODECAPI_AVEncMPVGOPSize, 0xffffffffu); // key frames only when asked for
      set(CODECAPI_AVEncCommonQualityVsSpeed, 0u);
    }
    ComPtr<IMFMediaType> o, i;
    MFCreateMediaType(&o);
    o->SetGUID(MF_MT_MAJOR_TYPE, MFMediaType_Video);
    o->SetGUID(MF_MT_SUBTYPE, h265 ? MFVideoFormat_HEVC : MFVideoFormat_H264);
    o->SetUINT32(MF_MT_AVG_BITRATE, bps);
    o->SetUINT32(MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive);
    MFSetAttributeSize(o.Get(), MF_MT_FRAME_SIZE, UINT32(w), UINT32(h));
    MFSetAttributeRatio(o.Get(), MF_MT_FRAME_RATE, UINT32(fps), 1);
    MFSetAttributeRatio(o.Get(), MF_MT_PIXEL_ASPECT_RATIO, 1, 1);
    colour(o.Get());
    if (!h265) o->SetUINT32(MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High);
    if (FAILED(t_->SetOutputType(0, o.Get(), 0))) return false;
    for (DWORD k = 0; SUCCEEDED(t_->GetInputAvailableType(0, k, i.ReleaseAndGetAddressOf())); k++) {
      GUID g;
      if (SUCCEEDED(i->GetGUID(MF_MT_SUBTYPE, &g)) && g == MFVideoFormat_NV12) break;
      i.Reset();
    }
    if (!i) return false;
    MFSetAttributeSize(i.Get(), MF_MT_FRAME_SIZE, UINT32(w), UINT32(h));
    MFSetAttributeRatio(i.Get(), MF_MT_FRAME_RATE, UINT32(fps), 1);
    colour(i.Get());
    if (FAILED(t_->SetInputType(0, i.Get(), 0))) return false;
    if (gpu && FAILED(t_.As(&events_))) return false;
    rate(bps);
    t_->ProcessMessage(MFT_MESSAGE_COMMAND_FLUSH, 0);
    return SUCCEEDED(t_->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING, 0)) && SUCCEEDED(t_->ProcessMessage(MFT_MESSAGE_NOTIFY_START_OF_STREAM, 0));
  }

  static void colour(IMFMediaType *t) {
    t->SetUINT32(MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235);
    t->SetUINT32(MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709);
    t->SetUINT32(MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709);
    t->SetUINT32(MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709);
  }

  void set(const GUID &k, UINT32 v) {
    VARIANT x;
    VariantInit(&x);
    x.vt = VT_UI4, x.ulVal = v;
    api_->SetValue(&k, &x);
  }
  void set(const GUID &k, bool v) {
    VARIANT x;
    VariantInit(&x);
    x.vt = VT_BOOL, x.boolVal = v ? VARIANT_TRUE : VARIANT_FALSE;
    api_->SetValue(&k, &x);
  }
  void rate(uint32_t bps) {
    if (!api_) return;
    set(CODECAPI_AVEncCommonMeanBitRate, bps);
    set(CODECAPI_AVEncCommonBufferSize, UINT32(uint64_t(bps) * 2 / UINT32(std::max(1, fps_)))); // no picture much larger than its share
    bps_ = bps;
  }

  bool converter(Screen &s, int w, int h) {
    if (FAILED(s.device.As(&video_)) || FAILED(s.context.As(&videoContext_))) return false;
    D3D11_VIDEO_PROCESSOR_CONTENT_DESC d{};
    d.InputFrameFormat = D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE;
    d.InputWidth = UINT(s.w), d.InputHeight = UINT(s.h), d.OutputWidth = UINT(w), d.OutputHeight = UINT(h);
    d.InputFrameRate = d.OutputFrameRate = {60, 1};
    d.Usage = D3D11_VIDEO_USAGE_OPTIMAL_SPEED;
    if (FAILED(video_->CreateVideoProcessorEnumerator(&d, &kinds_)) || FAILED(video_->CreateVideoProcessor(kinds_.Get(), 0, &processor_))) return false;
    D3D11_VIDEO_PROCESSOR_COLOR_SPACE full{}, yuv{};
    full.RGB_Range = 0; // 0..255
    yuv.YCbCr_Matrix = 1, yuv.Nominal_Range = D3D11_VIDEO_PROCESSOR_NOMINAL_RANGE_16_235; // BT.709
    videoContext_->VideoProcessorSetStreamColorSpace(processor_.Get(), 0, &full);
    videoContext_->VideoProcessorSetOutputColorSpace(processor_.Get(), &yuv);
    videoContext_->VideoProcessorSetStreamAutoProcessingMode(processor_.Get(), 0, FALSE);
    D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC iv{};
    iv.ViewDimension = D3D11_VPIV_DIMENSION_TEXTURE2D;
    if (FAILED(video_->CreateVideoProcessorInputView(s.picture.Get(), kinds_.Get(), &iv, inView_.ReleaseAndGetAddressOf()))) return false;
    D3D11_TEXTURE2D_DESC t{};
    t.Width = UINT(w), t.Height = UINT(h), t.MipLevels = t.ArraySize = 1, t.Format = DXGI_FORMAT_NV12, t.SampleDesc.Count = 1;
    t.BindFlags = D3D11_BIND_RENDER_TARGET | D3D11_BIND_VIDEO_ENCODER;
    for (int i = 0; i < 4; i++) { // the encoder reads the last ones still
      Slot x;
      if (FAILED(s.device->CreateTexture2D(&t, nullptr, &x.t))) {
        t.BindFlags = D3D11_BIND_RENDER_TARGET;
        if (FAILED(s.device->CreateTexture2D(&t, nullptr, &x.t))) return false;
      }
      D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC ov{};
      ov.ViewDimension = D3D11_VPOV_DIMENSION_TEXTURE2D;
      if (FAILED(video_->CreateVideoProcessorOutputView(x.t.Get(), kinds_.Get(), &ov, &x.view))) return false;
      ring_.push_back(x);
    }
    return true;
  }

  bool fromGpu(Screen &, ComPtr<IMFSample> &in) {
    Slot &x = ring_[turn_++ % ring_.size()];
    D3D11_VIDEO_PROCESSOR_STREAM v{};
    v.Enable = TRUE;
    v.pInputSurface = inView_.Get();
    if (FAILED(videoContext_->VideoProcessorBlt(processor_.Get(), x.view.Get(), 0, 1, &v))) return false;
    ComPtr<IMFMediaBuffer> b;
    if (FAILED(MFCreateDXGISurfaceBuffer(__uuidof(ID3D11Texture2D), x.t.Get(), 0, FALSE, &b)) || FAILED(MFCreateSample(&in))) return false;
    ComPtr<IMF2DBuffer> two;
    DWORD len = 0;
    if (SUCCEEDED(b.As(&two))) two->GetContiguousLength(&len);
    b->SetCurrentLength(len);
    return SUCCEEDED(in->AddBuffer(b.Get()));
  }

  bool fromMemory(Screen &s, ComPtr<IMFSample> &in) {
    if (s.w != w_ || s.h != h_) return false; // the software way doesn't scale
    ComPtr<IMFMediaBuffer> b;
    const DWORD size = DWORD(w_) * DWORD(h_) * 3 / 2;
    BYTE *to = nullptr;
    if (FAILED(MFCreateMemoryBuffer(size, &b)) || FAILED(MFCreateSample(&in)) || FAILED(b->Lock(&to, nullptr, nullptr))) return false;
    const bool ok = s.read([&](const uint8_t *px, int stride) { toNv12(px, stride, w_, h_, to); });
    b->Unlock();
    b->SetCurrentLength(size);
    return ok && SUCCEEDED(in->AddBuffer(b.Get()));
  }

  // An event of this kind, counting the others.
  bool wait(MediaEventType want, int &count, int ms) {
    const uint64_t end = clockUs() + uint64_t(ms) * 1000;
    while (!count) {
      ComPtr<IMFMediaEvent> e;
      const HRESULT hr = events_->GetEvent(MF_EVENT_FLAG_NO_WAIT, &e);
      if (hr == MF_E_NO_EVENTS_AVAILABLE) {
        if (clockUs() > end) return false;
        std::this_thread::sleep_for(std::chrono::microseconds(200));
        continue;
      }
      if (FAILED(hr)) return false;
      MediaEventType t;
      e->GetType(&t);
      if (t == METransformNeedInput) need_++;
      else if (t == METransformHaveOutput) have_++;
      else if (t == MEError) return false;
    }
    (void)want;
    return true;
  }

  bool output(std::vector<uint8_t> &out, bool &isKey, uint64_t &stamp) {
    MFT_OUTPUT_STREAM_INFO info{};
    t_->GetOutputStreamInfo(0, &info);
    for (int tries = 0; tries < 3; tries++) {
      MFT_OUTPUT_DATA_BUFFER o{};
      ComPtr<IMFSample> own;
      if (!(info.dwFlags & (MFT_OUTPUT_STREAM_PROVIDES_SAMPLES | MFT_OUTPUT_STREAM_CAN_PROVIDE_SAMPLES))) {
        ComPtr<IMFMediaBuffer> b;
        if (FAILED(MFCreateSample(&own)) || FAILED(MFCreateMemoryBuffer(std::max<DWORD>(info.cbSize, DWORD(w_ * h_ * 2)), &b))) return false;
        own->AddBuffer(b.Get());
        o.pSample = own.Get();
      }
      DWORD status;
      const HRESULT hr = t_->ProcessOutput(0, 1, &o, &status);
      if (o.pEvents) o.pEvents->Release();
      if (hr == MF_E_TRANSFORM_NEED_MORE_INPUT) return true;
      if (hr == MF_E_TRANSFORM_STREAM_CHANGE) {
        ComPtr<IMFMediaType> t;
        if (FAILED(t_->GetOutputAvailableType(0, 0, &t)) || FAILED(t_->SetOutputType(0, t.Get(), 0))) return false;
        continue;
      }
      if (FAILED(hr) || !o.pSample) return false;
      ComPtr<IMFSample> s;
      if (own) s = own;
      else s.Attach(o.pSample);
      ComPtr<IMFMediaBuffer> b;
      BYTE *d = nullptr;
      DWORD n = 0;
      if (FAILED(s->ConvertToContiguousBuffer(&b)) || FAILED(b->Lock(&d, nullptr, &n))) return false;
      for (const Nal &x : nals(d, n)) {
        const int type = nalType(codec, x);
        isKey |= codec == H265 ? type >= 16 && type <= 21 : type == 5;
        if (codec == H265 ? type == 35 : type == 9) continue; // delimiters
        static const uint8_t start[4] = {0, 0, 0, 1};
        out.insert(out.end(), start, start + 4);
        out.insert(out.end(), x.data, x.data + x.len);
      }
      b->Unlock();
      LONGLONG at = 0;
      s->GetSampleTime(&at);
      for (const auto &x : stamps_) if (x.first == at) stamp = x.second;
      if (isKey) withSets(out);
      return true;
    }
    return false;
  }

  // Some encoders put the parameter sets in the media type only.
  void withSets(std::vector<uint8_t> &out) {
    for (const Nal &x : nals(out.data() + kHead, out.size() - kHead)) if (isParameter(codec, nalType(codec, x))) return;
    ComPtr<IMFMediaType> t;
    UINT32 n = 0;
    if (FAILED(t_->GetOutputCurrentType(0, &t)) || FAILED(t->GetBlobSize(MF_MT_MPEG_SEQUENCE_HEADER, &n)) || !n) return;
    std::vector<uint8_t> sets(n);
    if (SUCCEEDED(t->GetBlob(MF_MT_MPEG_SEQUENCE_HEADER, sets.data(), n, nullptr))) out.insert(out.begin() + kHead, sets.begin(), sets.end());
  }

  struct Slot {
    ComPtr<ID3D11Texture2D> t;
    ComPtr<ID3D11VideoProcessorOutputView> view;
  };
  ComPtr<IMFTransform> t_;
  ComPtr<IMFMediaEventGenerator> events_;
  ComPtr<ICodecAPI> api_;
  ComPtr<IMFDXGIDeviceManager> manager_;
  ComPtr<ID3D11VideoDevice> video_;
  ComPtr<ID3D11VideoContext> videoContext_;
  ComPtr<ID3D11VideoProcessorEnumerator> kinds_;
  ComPtr<ID3D11VideoProcessor> processor_;
  ComPtr<ID3D11VideoProcessorInputView> inView_;
  std::vector<Slot> ring_;
  std::vector<std::pair<LONGLONG, uint64_t>> stamps_;
  size_t turn_ = 0;
  int need_ = 0, have_ = 0, w_ = 0, h_ = 0, fps_ = 60;
  uint32_t bps_ = 0;
  LONGLONG pts_ = 0;
};

// ---- the two together ----

class WinShare final : public Share {
public:
  WinShare(To s, const ShareOptions &o) : gate_(s), opt_(o), thread_([this] { run(); }) {}
  ~WinShare() override {
    stop_ = true;
    thread_.join();
  }
  ShareStats stats() const override {
    std::lock_guard<std::mutex> l(m_);
    return stats_;
  }
  std::string error() const override {
    std::lock_guard<std::mutex> l(m_);
    return error_;
  }

private:
  void fail(const std::string &e) {
    std::lock_guard<std::mutex> l(m_);
    error_ = e;
  }

  bool openEncoder(Encoder &e, Screen &s, uint32_t bps) {
    const auto fit = windowcapture::fit(s.w, s.h, opt_.width, opt_.height, opt_.h265);
    const int w = opt_.window ? fit.first : (opt_.width ? opt_.width : s.w) & ~1;
    const int h = opt_.window ? fit.second : (opt_.height ? opt_.height : s.h) & ~1;
    for (const bool gpu : {true, false})
      for (const bool h265 : {true, false}) {
        if (h265 && (!opt_.h265 || !gpu)) continue;
        if (gpu && getenv("TWINDESK_SOFTWARE_ENCODER")) continue; // General › Advanced › Hardware encoder is off
        // Windows' own encoder doesn't scale: the screen as it is.
        if (!e.open(s, gpu ? w : s.w, gpu ? h : s.h, opt_.fps, h265, gpu, bps)) continue;
        std::lock_guard<std::mutex> l(m_);
        stats_.hardware = gpu, stats_.codec = e.codec, stats_.how = s.how;
        w_ = gpu ? w : s.w, h_ = gpu ? h : s.h;
        if (opt_.window) stats_.width = w_, stats_.height = h_;
        return true;
      }
    return false;
  }

  void run() {
    const Media media;
    if (!media.ok) return fail("no Media Foundation (Windows N needs the Media Feature Pack)");
    Screen s;
    if (!s.open(opt_)) return fail("no screen to capture");
    Encoder e;
    bool opened = false, waiting = false;
    int broken = 0;
    const auto gap = std::chrono::microseconds(1000000 / opt_.fps);
    auto turn = std::chrono::steady_clock::now(), due = turn;
    Settle settle;
    bool again = false; // nothing changed: the same, only better
    std::vector<uint8_t> out;
    while (!stop_) {
      std::this_thread::sleep_until(turn);
      if (opt_.window) {
        const int oldW = s.w, oldH = s.h;
        if (!s.bounds()) return fail("the window went away");
        if (s.w != oldW || s.h != oldH) opened = waiting = false;
      }
      // Also while one waits: what goes out when there's room is the screen as it is then.
      if ((!opt_.window || !waiting) && s.changed(waiting ? 1 : settle.wait(clockUs()))) {
        const bool was = again; // one that only was to be better is no loss
        settle.moved(clockUs()), again = false;
        const auto now = std::chrono::steady_clock::now();
        if (!waiting || now >= due) { // each move of the pointer is a change: one picture a turn counts, not a thousand
          std::lock_guard<std::mutex> l(m_);
          stats_.captured++;
          stats_.left += waiting && !was; // the one before it never went
          due = now + gap;
        }
        waiting = true;
      }
      if (!waiting && opened && settle.due(clockUs())) waiting = again = true;
      if (!waiting) continue;
      size_t bytes = 0;
      bool key = false;
      if (!gate_.ask(bytes, key)) {
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
        continue;
      }
      turn = std::max(again ? turn : turn + gap, std::chrono::steady_clock::now() - gap); // the same once more takes no turn: a change may come any moment
      const uint32_t bps = uint32_t(std::min<uint64_t>(uint64_t(bytes) * 8 * uint64_t(opt_.fps), 400000000));
      if (!opened) {
        if (!openEncoder(e, s, bps)) return gate_.failed(key), fail("no video encoder");
        opened = key = true;
      }
      const uint64_t began = clockUs();
      if (again) s.at = began;
      s.compose();
      out.clear();
      putHead(out, e.codec, false, w_, h_);
      bool isKey = false;
      uint64_t stamp = s.at;
      if (!e.encode(s, s.at, key, bps, out, isKey, stamp)) {
        gate_.failed(key);
        opened = false; // a driver that stalled: once more from the start
        if (++broken > 3) return fail("the encoder stopped");
        continue;
      }
      waiting = again = false;
      settle.sent(clockUs(), opt_.fps, out.size(), bytes);
      if (out.size() <= kHead) {
        if (!key) gate_.failed(false);
        continue; // it comes with the next one
      }
      broken = 0;
      out[1] = isKey;
      gate_.push(stamp, isKey, out.data(), out.size());
      std::lock_guard<std::mutex> l(m_);
      stats_.encoded++;
      stats_.encodeMs = double(clockUs() - began) / 1000;
    }
  }

  Gate gate_;
  const ShareOptions opt_;
  int w_ = 0, h_ = 0;
  mutable std::mutex m_;
  ShareStats stats_;
  std::string error_;
  std::atomic<bool> stop_{false};
  std::thread thread_; // last: it uses all of the above
};

} // namespace

bool Share::h265() {
  const MFT_REGISTER_TYPE_INFO in{MFMediaType_Video, MFVideoFormat_NV12}, out{MFMediaType_Video, MFVideoFormat_HEVC};
  IMFActivate **all = nullptr;
  UINT32 n = 0;
  if (FAILED(MFTEnumEx(MFT_CATEGORY_VIDEO_ENCODER, MFT_ENUM_FLAG_HARDWARE | MFT_ENUM_FLAG_SORTANDFILTER, &in, &out, &all, &n))) return false;
  for (UINT32 i = 0; i < n; i++) all[i]->Release();
  CoTaskMemFree(all);
  return n > 0;
}

std::unique_ptr<Share> Share::start(To s, const ShareOptions &o) { return std::make_unique<WinShare>(s, o); }

} // namespace td
