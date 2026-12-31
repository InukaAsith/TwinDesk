// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TdStream -> FFmpeg (VA-API where the GPU decodes, else its own) -> an SDL window (Wayland and X11). A thread
// decodes and draws, the newest picture only, without waiting for the screen's refresh.
#include "../picture.h"
#include "../screen.h"
#include <SDL.h>
#include <SDL_syswm.h>
#include <array>
#include <atomic>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>
#include <utility>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/hwcontext.h>
}

namespace td {
namespace {

class LinuxView final : public View {
public:
  LinuxView(bool window, const std::string &title, bool hidden, Kind kind) : window_(window), away_(hidden), kind_(kind), title_(title), thread_([this] { run(); }) {}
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

  void clear() override {
    std::lock_guard<std::mutex> l(m_);
    in_.clear();
    need_ = clear_ = true;
    wake_.notify_one();
  }
  void onWindow(std::function<void(const char *)> fn) override {
    std::string was;
    {
      std::lock_guard<std::mutex> l(m_);
      told_ = fn, was = state_;
    }
    if (!was.empty()) fn(was.c_str());
  }
  void title(const std::string &t) override {
    std::lock_guard<std::mutex> l(m_);
    title_ = t, retitle_ = true;
    wake_.notify_one();
  }
  void front() override {
    std::lock_guard<std::mutex> l(m_);
    front_ = true;
    wake_.notify_one();
  }

  void full(bool on) override {
    std::lock_guard<std::mutex> l(m_);
    full_ = on;
    wake_.notify_one();
  }
  void top(bool on) override {
    std::lock_guard<std::mutex> l(m_);
    top_ = on;
    wake_.notify_one();
  }

  void onHand(std::function<void(const Hand &)> fn) override {
    std::lock_guard<std::mutex> l(m_);
    hand_ = fn;
  }
  void input(bool on) override { hands_.on(on); }

  void place(int x, int y, int w, int h, bool first) override {
    std::lock_guard<std::mutex> l(m_);
    const bool was = want_.first; // it may not have come up yet
    want_ = {x, y, w, h, first || was, true};
    wake_.notify_one();
  }
  void most(int w, int h) override {
    std::lock_guard<std::mutex> l(m_);
    mostW_ = w, mostH_ = h, limit_ = true;
    wake_.notify_one();
  }
  void icon(int w, int h, const std::string &bgra, const std::string &) override {
    if (w < 1 || h < 1 || w > 256 || h > 256 || bgra.size() != size_t(w) * h * 4) return;
    std::lock_guard<std::mutex> l(m_);
    icon_ = bgra, iconW_ = w, iconH_ = h;
    wake_.notify_one();
  }
  void onPlace(std::function<void(const Place &)> fn) override {
    std::lock_guard<std::mutex> l(m_);
    placed_ = fn;
  }

private:
  struct Want {
    int x = 0, y = 0, w = 0, h = 0;
    bool first = false, new_ = false;
  };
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
    if (window_ && kind_ == Screen) openWindow(), tell(win_ ? "shown" : "failed");
    AVPacket *pkt = av_packet_alloc();
    AVFrame *f = av_frame_alloc(), *soft = av_frame_alloc();
    while (!stop_) {
      In in;
      bool more = false, clear = false, front = false;
      std::string title, icon;
      int full = -1, top = -1, mostW = 0, mostH = 0;
      Want want;
      bool limit = false;
      int iconW = 0, iconH = 0;
      {
        std::unique_lock<std::mutex> l(m_);
        wake_.wait_for(l, std::chrono::milliseconds(window_ ? 10 : 100), [&] { return stop_ || clear_ || retitle_ || front_ || full_ >= 0 || top_ >= 0 || want_.new_ || limit_ || !icon_.empty() || !in_.empty(); });
        if (!in_.empty()) in = std::move(in_.front()), in_.pop_front();
        more = !in_.empty();
        std::swap(clear, clear_), std::swap(front, front_), std::swap(full, full_), std::swap(top, top_);
        if (std::exchange(retitle_, false)) title = title_;
        std::swap(want, want_), std::swap(icon, icon_), std::swap(limit, limit_), mostW = mostW_, mostH = mostH_, iconW = iconW_, iconH = iconH_;
      }
      if (want.new_ && !win_) {
        if (want.first && !std::exchange(opened_, true)) openWindow(&want), tell(win_ ? "shown" : "failed");
      } else if (want.new_) {
        if (kind_ == Menu) SDL_SetWindowPosition(win_, want.x, want.y);
        SDL_SetWindowSize(win_, want.w, want.h);
      }
      if (win_ && limit) SDL_SetWindowMaximumSize(win_, std::max(1, mostW), std::max(1, mostH));
      if (win_ && !icon.empty())
        if (SDL_Surface *s = SDL_CreateRGBSurfaceWithFormatFrom(icon.data(), iconW, iconH, 32, iconW * 4, SDL_PIXELFORMAT_ARGB8888)) SDL_SetWindowIcon(win_, s), SDL_FreeSurface(s);
      events();
      if (win_ && !title.empty()) SDL_SetWindowTitle(win_, title.c_str());
      if (win_ && front) SDL_ShowWindow(win_), SDL_RestoreWindow(win_), SDL_RaiseWindow(win_);
      if (win_ && top >= 0) SDL_SetWindowAlwaysOnTop(win_, top ? SDL_TRUE : SDL_FALSE);
      if (win_ && full >= 0) SDL_SetWindowFullscreen(win_, full ? SDL_WINDOW_FULLSCREEN_DESKTOP : 0);
      if (clear) {
        avcodec_free_context(&ctx_);
        if (texture_) SDL_DestroyTexture(texture_), texture_ = nullptr;
        present();
      }
      if (!in.len) continue;
      pkt->data = in.data.data(), pkt->size = int(in.len), pkt->pts = in.at;
      if (!open(in.codec) || avcodec_send_packet(ctx_, pkt) < 0) {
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
        if (pixels) hand(show);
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

  void hand(const AVFrame *f) {
    const bool nv = f->format == AV_PIX_FMT_NV12;
    if (!nv && f->format != AV_PIX_FMT_YUV420P && f->format != AV_PIX_FMT_YUVJ420P) return;
    Pixels p;
    p.y = f->data[0], p.u = f->data[1], p.v = nv ? f->data[1] + 1 : f->data[2];
    p.yStride = f->linesize[0], p.cStride = f->linesize[1], p.cStep = nv ? 2 : 1, p.w = f->width, p.h = f->height;
    p.bt709 = f->colorspace == AVCOL_SPC_BT709;
    pixels(p);
  }

  void openWindow(const Want *at = nullptr) {
    if (at) {
      // Where it goes can only be said in X11, which Wayland's desktops have too.
      const char *x = getenv("DISPLAY");
      if (x && *x) setenv("SDL_VIDEODRIVER", "x11", 1);
      if (kind_ == Menu) SDL_SetHint(SDL_HINT_WINDOW_NO_ACTIVATION_WHEN_SHOWN, "1");
    }
    SDL_SetHint(SDL_HINT_RENDER_SCALE_QUALITY, "1");
    SDL_SetHint(SDL_HINT_VIDEO_X11_NET_WM_BYPASS_COMPOSITOR, "0");
    SDL_SetHint(SDL_HINT_NO_SIGNAL_HANDLERS, "1");
    SDL_SetHint(SDL_HINT_MOUSE_FOCUS_CLICKTHROUGH, "1"); // the click that gives it the focus counts
    if (SDL_InitSubSystem(SDL_INIT_VIDEO) < 0) return;
    SDL_StopTextInput(); // an input method would keep keys
    hands_.say = [this](const Hand &h) {
      std::function<void(const Hand &)> fn;
      {
        std::lock_guard<std::mutex> l(m_);
        fn = hand_;
      }
      if (fn) fn(h);
    };
    std::string title;
    {
      std::lock_guard<std::mutex> l(m_);
      title = title_;
    }
    if (!at) win_ = SDL_CreateWindow(title.c_str(), SDL_WINDOWPOS_UNDEFINED, SDL_WINDOWPOS_UNDEFINED, 960, 600, SDL_WINDOW_RESIZABLE | SDL_WINDOW_ALLOW_HIGHDPI | (away_ ? SDL_WINDOW_HIDDEN : 0));
    if (at)
      win_ = SDL_CreateWindow(title.c_str(), at->x, at->y, std::max(1, at->w), std::max(1, at->h),
        SDL_WINDOW_ALLOW_HIGHDPI | (kind_ == Menu ? SDL_WINDOW_BORDERLESS | SDL_WINDOW_SKIP_TASKBAR | SDL_WINDOW_ALWAYS_ON_TOP | SDL_WINDOW_POPUP_MENU : SDL_WINDOW_RESIZABLE));
    if (!win_) return SDL_QuitSubSystem(SDL_INIT_VIDEO);
    renderer_ = SDL_CreateRenderer(win_, -1, SDL_RENDERER_ACCELERATED);
    if (!renderer_) renderer_ = SDL_CreateRenderer(win_, -1, SDL_RENDERER_SOFTWARE);
    SDL_SetYUVConversionMode(SDL_YUV_CONVERSION_BT709);
    present();
  }

  void events() {
    if (!win_) return;
    SDL_Event e;
    while (SDL_PollEvent(&e)) {
      if (e.type != SDL_WINDOWEVENT) {
        hand(e);
        continue;
      }
      if (e.window.event == SDL_WINDOWEVENT_EXPOSED) present();
      else if (e.window.event == SDL_WINDOWEVENT_CLOSE) tell("closed");
      else if (e.window.event == SDL_WINDOWEVENT_MINIMIZED) tell("minimized");
      else if (e.window.event == SDL_WINDOWEVENT_RESTORED) tell("restored");
      else if (kind_ != Menu && e.window.event == SDL_WINDOWEVENT_FOCUS_GAINED) hands_.focus(true);
      else if (kind_ != Menu && e.window.event == SDL_WINDOWEVENT_FOCUS_LOST) hands_.focus(false);
    }
    if (kind_ != Screen) where();
    hands_.flush();
    int x = 0, y = 0;
    SDL_GetMouseState(&x, &y);
    if (const bool hide = kind_ == Screen && hands_.over(x, y, box()); hide != hidden_) hidden_ = hide, SDL_ShowCursor(hide ? SDL_DISABLE : SDL_ENABLE);
  }
  Hands::Box box() const {
    int w = 0, h = 0;
    SDL_GetWindowSize(win_, &w, &h);
    return {double(w), double(h), double(tw_), double(th_)};
  }
  void hand(const SDL_Event &e) {
    if (e.type == SDL_MOUSEMOTION) hands_.move(e.motion.x, e.motion.y, box());
    else if (e.type == SDL_MOUSEBUTTONDOWN || e.type == SDL_MOUSEBUTTONUP) {
      const int b = e.button.button == SDL_BUTTON_LEFT ? 0 : e.button.button == SDL_BUTTON_RIGHT ? 1 : e.button.button == SDL_BUTTON_MIDDLE ? 2 : e.button.button == SDL_BUTTON_X1 ? 3 : e.button.button == SDL_BUTTON_X2 ? 4 : -1;
      if (b < 0) return;
      hands_.button(b, e.type == SDL_MOUSEBUTTONDOWN, e.button.x, e.button.y, box());
      SDL_CaptureMouse(hands_.holds() ? SDL_TRUE : SDL_FALSE); // a drag goes on outside the window
    } else if (e.type == SDL_MOUSEWHEEL) {
#if SDL_VERSION_ATLEAST(2, 0, 18)
      const double dx = e.wheel.preciseX, dy = e.wheel.preciseY;
#else
      const double dx = e.wheel.x, dy = e.wheel.y;
#endif
      int x = 0, y = 0;
      SDL_GetMouseState(&x, &y);
      hands_.wheel(dx * 100, -dy * 100, x, y, box());
    } else if (e.type == SDL_KEYDOWN || e.type == SDL_KEYUP) {
      const int k = e.key.keysym.scancode;
      if (k == SDL_SCANCODE_F9 && kind_ == Screen) return; // today's window has its numbers there
      if (k != SDL_SCANCODE_F11 || kind_ != Screen) return (void)hands_.key(keyOfUsage(k), e.type == SDL_KEYDOWN);
      if (e.type == SDL_KEYDOWN && !e.key.repeat) SDL_SetWindowFullscreen(win_, SDL_GetWindowFlags(win_) & SDL_WINDOW_FULLSCREEN_DESKTOP ? 0 : SDL_WINDOW_FULLSCREEN_DESKTOP);
    }
  }
  void tell(const char *what) {
    std::function<void(const char *)> fn;
    {
      std::lock_guard<std::mutex> l(m_);
      fn = told_, state_ = what;
    }
    if (fn) fn(what);
  }

  // Said when it's another than before.
  void where() {
    Place p;
    SDL_GetWindowPosition(win_, &p.x, &p.y), SDL_GetWindowSize(win_, &p.w, &p.h);
    SDL_GetWindowBordersSize(win_, &p.top, &p.left, &p.bottom, &p.right);
    p.min = SDL_GetWindowFlags(win_) & SDL_WINDOW_MINIMIZED;
    SDL_SysWMinfo i;
    SDL_VERSION(&i.version);
    if (SDL_GetWindowWMInfo(win_, &i) && i.subsystem == SDL_SYSWM_X11) p.window = i.info.x11.window;
    const std::array<uint64_t, 10> now{uint64_t(p.x), uint64_t(p.y), uint64_t(p.w), uint64_t(p.h), uint64_t(p.left), uint64_t(p.top), uint64_t(p.right), uint64_t(p.bottom), uint64_t(p.min), p.window};
    if (now == where_) return;
    std::function<void(const Place &)> fn;
    {
      std::lock_guard<std::mutex> l(m_);
      fn = placed_;
    }
    if (fn) where_ = now, fn(p);
  }

  // The window takes the picture's shape, in the room it has: a portrait screen isn't a small one between black bars.
  void shape(int w, int h) {
    if (kind_ != Screen) return;
    if (SDL_GetWindowFlags(win_) & (SDL_WINDOW_FULLSCREEN | SDL_WINDOW_MAXIMIZED)) return;
    int x = 0, y = 0, ww = 0, wh = 0;
    SDL_GetWindowPosition(win_, &x, &y), SDL_GetWindowSize(win_, &ww, &wh);
    SDL_Rect area;
    if (SDL_GetDisplayUsableBounds(std::max(0, SDL_GetWindowDisplayIndex(win_)), &area) < 0) return;
    const double a = double(w) / h, side = std::max(ww, wh);
    double nw = a >= 1 ? side : side * a, nh = a >= 1 ? side / a : side;
    const double k = std::min({1.0, area.w / nw, area.h / nh});
    const int iw = std::max(64, int(nw * k + 0.5)), ih = std::max(64, int(nh * k + 0.5));
    SDL_SetWindowSize(win_, iw, ih);
    SDL_SetWindowPosition(win_, std::max(area.x, std::min(x, area.x + area.w - iw)), std::max(area.y, std::min(y, area.y + area.h - ih)));
  }

  void draw(const AVFrame *f) {
    if (!renderer_) return;
    const Uint32 format = f->format == AV_PIX_FMT_NV12 ? SDL_PIXELFORMAT_NV12 : SDL_PIXELFORMAT_IYUV;
    if (f->format != AV_PIX_FMT_NV12 && f->format != AV_PIX_FMT_YUV420P && f->format != AV_PIX_FMT_YUVJ420P) return;
    if (!texture_ || tw_ != f->width || th_ != f->height || tf_ != format) {
      if (texture_) SDL_DestroyTexture(texture_);
      // Not for each size: a busy stream may be scaled down and back.
      if (!tw_ || !th_ || std::abs(double(tw_) / th_ - double(f->width) / f->height) > 0.02 * tw_ / th_) shape(f->width, f->height);
      texture_ = SDL_CreateTexture(renderer_, format, SDL_TEXTUREACCESS_STREAMING, f->width, f->height);
      tw_ = f->width, th_ = f->height, tf_ = format;
    }
    if (!texture_) return;
    if (format == SDL_PIXELFORMAT_NV12) SDL_UpdateNVTexture(texture_, nullptr, f->data[0], f->linesize[0], f->data[1], f->linesize[1]);
    else SDL_UpdateYUVTexture(texture_, nullptr, f->data[0], f->linesize[0], f->data[1], f->linesize[1], f->data[2], f->linesize[2]);
    present();
  }

  void present() {
    if (!renderer_) return;
    SDL_SetRenderDrawColor(renderer_, 0, 0, 0, 255);
    SDL_RenderClear(renderer_);
    if (!texture_) return SDL_RenderPresent(renderer_);
    int w = 0, h = 0;
    SDL_GetRendererOutputSize(renderer_, &w, &h);
    const double by = std::min(double(w) / tw_, double(h) / th_);
    SDL_Rect at{0, 0, int(tw_ * by + 0.5), int(th_ * by + 0.5)};
    at.x = (w - at.w) / 2, at.y = (h - at.h) / 2;
    SDL_RenderCopy(renderer_, texture_, nullptr, &at);
    SDL_RenderPresent(renderer_);
  }

  const bool window_, away_;
  const Kind kind_;
  std::string title_; // under m_ once the thread runs, as those after it
  bool clear_ = false, retitle_ = false, front_ = false;
  int full_ = -1, top_ = -1; // -1: as it is
  Want want_;
  int mostW_ = 0, mostH_ = 0, iconW_ = 0, iconH_ = 0;
  bool limit_ = false;
  std::string icon_;
  std::function<void(const Place &)> placed_;
  std::function<void(const char *)> told_;
  std::function<void(const Hand &)> hand_;
  std::string state_;
  std::mutex m_;
  std::condition_variable wake_;
  std::deque<In> in_;
  bool need_ = true, tried_ = false;
  std::atomic<bool> stop_{false}, broken_{false};
  AVCodecContext *ctx_ = nullptr;
  AVBufferRef *device_ = nullptr;
  uint8_t codec_ = 0;
  Hands hands_;
  bool opened_ = false; // the thread's, as the next
  std::array<uint64_t, 10> where_{};
  bool hidden_ = false; // our own pointer, over the picture
  SDL_Window *win_ = nullptr;
  SDL_Renderer *renderer_ = nullptr;
  SDL_Texture *texture_ = nullptr;
  int tw_ = 0, th_ = 0;
  Uint32 tf_ = 0;
  std::thread thread_; // last: it uses all of the above
};

} // namespace

std::unique_ptr<View> View::make(bool window, const std::string &title, bool hidden, Kind kind) { return std::make_unique<LinuxView>(window, title, hidden, kind); }

} // namespace td
