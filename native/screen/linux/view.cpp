// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TdStream -> FFmpeg (VA-API where the GPU decodes, else its own) -> an SDL window (Wayland and X11). A thread
// decodes and draws, the newest picture only, without waiting for the screen's refresh.
#include "../picture.h"
#include "../screen.h"
#include <SDL.h>
#include <atomic>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/hwcontext.h>
}

namespace td {
namespace {

class LinuxView final : public View {
public:
  LinuxView(bool window, const std::string &title) : window_(window), title_(title), thread_([this] { run(); }) {}
  ~LinuxView() override {
    stop_ = true;
    wake_.notify_one();
    thread_.join();
  }

  bool frame(const uint8_t *data, size_t len, uint32_t at) override {
    Picture p;
    if (!read(data, len, p)) return false;
    std::lock_guard<std::mutex> l(m_);
    if (!p.key && need_) return false;
    need_ = false;
    std::vector<uint8_t> b(p.len + AV_INPUT_BUFFER_PADDING_SIZE);
    memcpy(b.data(), p.data, p.len);
    in_.push_back({std::move(b), p.len, p.codec, at});
    wake_.notify_one();
    return !broken_.exchange(false);
  }

private:
  struct In {
    std::vector<uint8_t> data;
    size_t len = 0;
    uint8_t codec = 0;
    uint32_t at = 0;
  };

  bool open(uint8_t codec) {
    if (ctx_ && codec == codec_) return true;
    avcodec_free_context(&ctx_);
    const AVCodec *c = avcodec_find_decoder(codec == H265 ? AV_CODEC_ID_HEVC : AV_CODEC_ID_H264);
    if (!c) return false;
    ctx_ = avcodec_alloc_context3(c);
    ctx_->flags |= AV_CODEC_FLAG_LOW_DELAY;
    ctx_->thread_type = FF_THREAD_SLICE; // threads by frame would each hold one back
    ctx_->thread_count = 4;
    if (!device_ && !tried_) av_hwdevice_ctx_create(&device_, AV_HWDEVICE_TYPE_VAAPI, nullptr, nullptr, 0);
    tried_ = true;
    if (device_) {
      ctx_->hw_device_ctx = av_buffer_ref(device_);
      ctx_->get_format = [](AVCodecContext *x, const AVPixelFormat *f) {
        for (const AVPixelFormat *p = f; *p != AV_PIX_FMT_NONE; p++) if (*p == AV_PIX_FMT_VAAPI) return *p;
        return avcodec_default_get_format(x, f);
      };
    }
    codec_ = codec;
    return avcodec_open2(ctx_, c, nullptr) >= 0;
  }

  void run() {
    if (window_) openWindow();
    AVPacket *pkt = av_packet_alloc();
    AVFrame *f = av_frame_alloc(), *soft = av_frame_alloc();
    while (!stop_) {
      In in;
      bool more = false;
      {
        std::unique_lock<std::mutex> l(m_);
        wake_.wait_for(l, std::chrono::milliseconds(window_ ? 10 : 100), [&] { return stop_ || !in_.empty(); });
        if (!in_.empty()) in = std::move(in_.front()), in_.pop_front();
        more = !in_.empty();
      }
      events();
      if (!in.len) continue;
      pkt->data = in.data.data(), pkt->size = int(in.len), pkt->pts = in.at;
      int rr=0; if (!open(in.codec) || (rr=avcodec_send_packet(ctx_, pkt)) < 0) { fprintf(stderr,"DBG %d len %zu first %02x %02x %02x %02x %02x\n", rr, in.len, in.data[0],in.data[1],in.data[2],in.data[3],in.data[4]);
        std::lock_guard<std::mutex> l(m_);
        need_ = broken_ = true; // the next frame() says so
        continue;
      }
      while (avcodec_receive_frame(ctx_, f) >= 0) {
        AVFrame *show = f;
        if (f->format == AV_PIX_FMT_VAAPI) {
          av_frame_unref(soft);
          if (more && !decoded) continue;
          if (av_hwframe_transfer_data(soft, f, 0) < 0) continue;
          show = soft;
        }
        if (!more) draw(show); // a newer one is here already
        if (decoded) decoded(uint32_t(f->pts), f->width, f->height);
      }
    }
    av_frame_free(&f), av_frame_free(&soft), av_packet_free(&pkt);
    avcodec_free_context(&ctx_);
    av_buffer_unref(&device_);
    if (texture_) SDL_DestroyTexture(texture_);
    if (renderer_) SDL_DestroyRenderer(renderer_);
    if (win_) SDL_DestroyWindow(win_), SDL_QuitSubSystem(SDL_INIT_VIDEO);
  }

  void openWindow() {
    SDL_SetHint(SDL_HINT_RENDER_SCALE_QUALITY, "1");
    SDL_SetHint(SDL_HINT_VIDEO_X11_NET_WM_BYPASS_COMPOSITOR, "0");
    SDL_SetHint(SDL_HINT_NO_SIGNAL_HANDLERS, "1");
    if (SDL_InitSubSystem(SDL_INIT_VIDEO) < 0) return;
    win_ = SDL_CreateWindow(title_.c_str(), SDL_WINDOWPOS_UNDEFINED, SDL_WINDOWPOS_UNDEFINED, 960, 600, SDL_WINDOW_RESIZABLE | SDL_WINDOW_ALLOW_HIGHDPI);
    if (!win_) return SDL_QuitSubSystem(SDL_INIT_VIDEO);
    renderer_ = SDL_CreateRenderer(win_, -1, SDL_RENDERER_ACCELERATED);
    if (!renderer_) renderer_ = SDL_CreateRenderer(win_, -1, SDL_RENDERER_SOFTWARE);
    SDL_SetYUVConversionMode(SDL_YUV_CONVERSION_BT709);
  }

  void events() {
    if (!win_) return;
    SDL_Event e;
    while (SDL_PollEvent(&e))
      if (e.type == SDL_WINDOWEVENT && e.window.event == SDL_WINDOWEVENT_EXPOSED) present();
  }

  void draw(const AVFrame *f) {
    if (!renderer_) return;
    const Uint32 format = f->format == AV_PIX_FMT_NV12 ? SDL_PIXELFORMAT_NV12 : SDL_PIXELFORMAT_IYUV;
    if (f->format != AV_PIX_FMT_NV12 && f->format != AV_PIX_FMT_YUV420P && f->format != AV_PIX_FMT_YUVJ420P) return;
    if (!texture_ || tw_ != f->width || th_ != f->height || tf_ != format) {
      if (texture_) SDL_DestroyTexture(texture_);
      texture_ = SDL_CreateTexture(renderer_, format, SDL_TEXTUREACCESS_STREAMING, f->width, f->height);
      tw_ = f->width, th_ = f->height, tf_ = format;
    }
    if (!texture_) return;
    if (format == SDL_PIXELFORMAT_NV12) SDL_UpdateNVTexture(texture_, nullptr, f->data[0], f->linesize[0], f->data[1], f->linesize[1]);
    else SDL_UpdateYUVTexture(texture_, nullptr, f->data[0], f->linesize[0], f->data[1], f->linesize[1], f->data[2], f->linesize[2]);
    present();
  }

  void present() {
    if (!renderer_ || !texture_) return;
    int w = 0, h = 0;
    SDL_GetRendererOutputSize(renderer_, &w, &h);
    const double by = std::min(double(w) / tw_, double(h) / th_);
    SDL_Rect at{0, 0, int(tw_ * by + 0.5), int(th_ * by + 0.5)};
    at.x = (w - at.w) / 2, at.y = (h - at.h) / 2;
    SDL_SetRenderDrawColor(renderer_, 0, 0, 0, 255);
    SDL_RenderClear(renderer_);
    SDL_RenderCopy(renderer_, texture_, nullptr, &at);
    SDL_RenderPresent(renderer_);
  }

  const bool window_;
  const std::string title_;
  std::mutex m_;
  std::condition_variable wake_;
  std::deque<In> in_;
  bool need_ = true, tried_ = false;
  std::atomic<bool> stop_{false}, broken_{false};
  AVCodecContext *ctx_ = nullptr;
  AVBufferRef *device_ = nullptr;
  uint8_t codec_ = 0;
  SDL_Window *win_ = nullptr;
  SDL_Renderer *renderer_ = nullptr;
  SDL_Texture *texture_ = nullptr;
  int tw_ = 0, th_ = 0;
  Uint32 tf_ = 0;
  std::thread thread_; // last: it uses all of the above
};

} // namespace

std::unique_ptr<View> View::make(bool window, const std::string &title) { return std::make_unique<LinuxView>(window, title); }

} // namespace td
