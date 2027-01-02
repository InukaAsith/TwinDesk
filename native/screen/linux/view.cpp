// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TdStream -> FFmpeg (VA-API where the GPU decodes, else its own) -> an SDL window (Wayland and X11). A thread
// decodes and draws, the newest picture only, without waiting for the screen's refresh.
#include "../overlay.h"
#include "../picture.h"
#include "framegen.h"
#include "pen.h"
#include "shmwindow.h"
#include "../screen.h"
#include <SDL.h>
#include <SDL_syswm.h>
#include <X11/Xutil.h>
#include <array>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <deque>
#include <list>
#include <map>
#include <mutex>
#include <thread>
#include <utility>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/hwcontext.h>
#include <libavutil/opt.h>
#include <libswscale/swscale.h>
}

namespace td {
namespace {

// The graphics card, where there's one. Without one (a virtual machine, a missing driver) OpenGL is there all the same, worked out by
// the processor: at 1080p that takes 10 ms longer than drawing into the window directly, and the decoder's cores.
SDL_Renderer *drawsOn(SDL_Window *win) {
  SDL_Renderer *r = SDL_CreateRenderer(win, -1, SDL_RENDERER_ACCELERATED);
  SDL_RendererInfo is{};
  if (r && !SDL_GetHint(SDL_HINT_RENDER_DRIVER) && SDL_GetRendererInfo(r, &is) == 0 && !strncmp(is.name, "opengl", 6)) {
    using Get = const unsigned char *(*)(unsigned);
    const auto get = reinterpret_cast<Get>(SDL_GL_GetProcAddress("glGetString"));
    const auto *name = get ? reinterpret_cast<const char *>(get(0x1F01)) : nullptr; // GL_RENDERER
    if (name && (strstr(name, "llvmpipe") || strstr(name, "softpipe") || strstr(name, "Software Rasterizer"))) SDL_DestroyRenderer(r), r = nullptr;
  }
  return r ? r : SDL_CreateRenderer(win, -1, SDL_RENDERER_SOFTWARE);
}

class LinuxView final : public View {
public:
  LinuxView(bool window, const std::string &title, bool hidden, Kind kind, const Rect4 &at) : window_(window), away_(hidden), kind_(kind), first_(at), title_(title), thread_([this] { run(); }) {}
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
  void input(bool on) override {
    hands_.on(on);
    later([this, on] { for (auto &p : parts_) p->hands.on(on); });
  }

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
  void cuts(const std::vector<Cut> &l) override { later([this, l] { cut(l); }); }
  void dress(int64_t wid, double w, double h, double aspect) override { later([this, wid, w, h, aspect] { if (Part *p = part(wid)) dressed(*p, w, h, aspect); }); }
  void look(int64_t wid, const Look &l) override {
    if (l.w < 1 || l.h < 1 || l.w > 256 || l.h > 256 || l.bgra.size() != size_t(l.w) * l.h * 4) return;
    later([this, wid, l = Look(l)]() mutable { if (Part *p = part(wid)) drawn(p->win, l.bgra, l.w, l.h); });
  }
  void onCut(std::function<void(int64_t, const char *, const Room &)> fn) override {
    std::lock_guard<std::mutex> l(m_);
    cutSaid_ = fn;
  }
  void over(const Json &look) override {
    later([this, look] {
      if (look["scale"].num() > 0) scale_ = look["scale"].num();
      overlay_.set(look);
      int h = 0, w = 0;
      if (win_ && kind_ == Screen && renderer_ && SDL_GetRendererOutputSize(renderer_, &w, &h) == 0) sized(w, h);
    });
  }
  void generate(bool on) override { later([this, on] { fgOn_ = on; if (!on) frameGen(false); }); }
  How how() override {
    std::lock_guard<std::mutex> l(m_);
    return how_;
  }
  void onPress(std::function<void(const std::string &)> fn) override {
    std::lock_guard<std::mutex> l(m_);
    pressed_ = fn;
  }
  void onDrop(std::function<void(const std::vector<std::string> &, double, double)> fn) override {
    std::lock_guard<std::mutex> l(m_);
    dropped_ = fn;
  }
  void onAt(std::function<void(const At &)> fn) override {
    std::lock_guard<std::mutex> l(m_);
    atSaid_ = fn;
  }
  void cell(int x, int y, int n, int of) override { later([this, x, y, n, of] { fill(x, y, n, of); }); }
  void hide() override { later([this] { if (win_) SDL_SetWindowFullscreen(win_, 0), SDL_HideWindow(win_); }); }

private:
  // One app cut out of the picture: its window, all on the thread.
  struct Part {
    Cut c;
    SDL_Window *win = nullptr;
    SDL_Renderer *renderer = nullptr;
    SDL_Texture *texture = nullptr;
    SDL_Rect from{}; // the texture's part of the picture, whole pairs of pixels
    Uint32 format = 0;
    Hands hands;
    bool hidden = false;
    int mostW = 0, mostH = 0;
    ~Part() {
      if (texture) SDL_DestroyTexture(texture);
      if (renderer) SDL_DestroyRenderer(renderer);
      if (win) SDL_DestroyWindow(win);
    }
  };
  void later(std::function<void()> fn) {
    std::lock_guard<std::mutex> l(m_);
    do_.push_back(std::move(fn));
    wake_.notify_one();
  }
  Part *part(int64_t wid) {
    for (auto &p : parts_) if (p->c.wid == wid) return p.get();
    return nullptr;
  }
  static void drawn(SDL_Window *w, std::string &px, int iw, int ih) {
    if (SDL_Surface *s = SDL_CreateRGBSurfaceWithFormatFrom(px.data(), iw, ih, 32, iw * 4, SDL_PIXELFORMAT_ARGB8888)) SDL_SetWindowIcon(w, s), SDL_FreeSurface(s);
  }
  void say(int64_t wid, const char *what, const Room &r = {}) {
    std::function<void(int64_t, const char *, const Room &)> fn;
    {
      std::lock_guard<std::mutex> l(m_);
      fn = cutSaid_;
    }
    if (fn) fn(wid, what, r);
  }
  static bool points() { // its sizes are points; X11's are pixels
    const char *d = SDL_GetCurrentVideoDriver();
    return d && !strcmp(d, "wayland");
  }
  static Room room(SDL_Window *w) {
    Room r;
    int x = 0, y = 0, iw = 0, ih = 0;
    SDL_GetWindowPosition(w, &x, &y), SDL_GetWindowSize(w, &iw, &ih);
    r.x = x + iw / 2, r.y = y + ih / 2, r.pixels = !points();
    return r;
  }
  void cut(const std::vector<Cut> &l) {
    if (!win_) return;
    parts_.remove_if([&](auto &p) { return std::none_of(l.begin(), l.end(), [&](const Cut &c) { return c.wid == p->c.wid; }); });
    for (const Cut &c : l) {
      if (Part *p = part(c.wid)) {
        if (p->c.title != c.title) SDL_SetWindowTitle(p->win, c.title.c_str());
        p->c = c;
        upload(*p), show(*p);
        continue;
      }
      auto p = std::make_unique<Part>();
      p->c = c;
      p->win = SDL_CreateWindow(c.title.c_str(), SDL_WINDOWPOS_UNDEFINED, SDL_WINDOWPOS_UNDEFINED, 800, 600, SDL_WINDOW_RESIZABLE | SDL_WINDOW_ALLOW_HIGHDPI | SDL_WINDOW_HIDDEN);
      if (!p->win) continue;
      p->renderer = drawsOn(p->win);
      p->hands.on(hands_.on());
      p->hands.say = [this, wid = c.wid](const Hand &h) {
        if (h.what == Hand::Blur) return;
        if (h.what == Hand::Focus) return say(wid, "focus");
        if (hands_.say) hands_.say(h);
      };
      const Room r = room(p->win);
      upload(*p);
      parts_.push_back(std::move(p));
      say(c.wid, "made", r);
    }
  }
  void dressed(Part &p, double w, double h, double aspect) {
    p.mostW = std::max(1, int(w + 0.5)), p.mostH = std::max(1, int(h + 0.5));
    SDL_SetWindowSize(p.win, p.mostW, p.mostH);
    SDL_SetWindowMaximumSize(p.win, p.mostW, p.mostH);
    if (aspect > 0) LinuxView::aspect(p.win, aspect); // its shape stays
    SDL_ShowWindow(p.win), SDL_RaiseWindow(p.win);
    show(p);
  }
  // The largest it may be, in the middle: never full screen, never past the picture's own pixels.
  void largest(Part &p) {
    SDL_RestoreWindow(p.win);
    if (!p.mostW) return;
    SDL_Rect a;
    if (SDL_GetDisplayUsableBounds(std::max(0, SDL_GetWindowDisplayIndex(p.win)), &a) < 0) return;
    int top = 0, left = 0, bottom = 0, right = 0;
    SDL_GetWindowBordersSize(p.win, &top, &left, &bottom, &right);
    SDL_SetWindowSize(p.win, p.mostW, p.mostH);
    SDL_SetWindowPosition(p.win, a.x + (a.w - p.mostW - left - right) / 2 + left, a.y + (a.h - p.mostH - top - bottom) / 2 + top);
  }
  Hands::Box box(const Part &p) const {
    int w = 0, h = 0;
    SDL_GetWindowSize(p.win, &w, &h);
    return {double(w), double(h), p.c.w * std::max(1, tw_), p.c.h * std::max(1, th_), p.c.x, p.c.y, p.c.w, p.c.h};
  }
  void upload(Part &p) {
    const AVFrame *f = last_;
    if (!p.renderer || !f || !f->width || f->format == AV_PIX_FMT_YUV444P) return;
    const bool nv = f->format == AV_PIX_FMT_NV12;
    const Uint32 format = nv ? SDL_PIXELFORMAT_NV12 : SDL_PIXELFORMAT_IYUV;
    const int x = std::clamp(int(p.c.x * f->width), 0, f->width - 2) & ~1, y = std::clamp(int(p.c.y * f->height), 0, f->height - 2) & ~1;
    SDL_Rect r{x, y, std::min((int(std::ceil((p.c.x + p.c.w) * f->width)) - x + 1) & ~1, (f->width - x) & ~1), std::min((int(std::ceil((p.c.y + p.c.h) * f->height)) - y + 1) & ~1, (f->height - y) & ~1)};
    r.w = std::max(2, r.w), r.h = std::max(2, r.h);
    if (!p.texture || p.from.w != r.w || p.from.h != r.h || p.format != format) {
      if (p.texture) SDL_DestroyTexture(p.texture);
      p.texture = SDL_CreateTexture(p.renderer, format, SDL_TEXTUREACCESS_STREAMING, r.w, r.h), p.format = format;
    }
    p.from = r;
    if (!p.texture) return;
    const uint8_t *l = f->data[0] + ptrdiff_t(y) * f->linesize[0] + x;
    if (nv) SDL_UpdateNVTexture(p.texture, nullptr, l, f->linesize[0], f->data[1] + ptrdiff_t(y / 2) * f->linesize[1] + x, f->linesize[1]);
    else SDL_UpdateYUVTexture(p.texture, nullptr, l, f->linesize[0], f->data[1] + ptrdiff_t(y / 2) * f->linesize[1] + x / 2, f->linesize[1], f->data[2] + ptrdiff_t(y / 2) * f->linesize[2] + x / 2, f->linesize[2]);
  }
  void show(Part &p) {
    if (!p.renderer) return;
    SDL_SetRenderDrawColor(p.renderer, 0, 0, 0, 255);
    SDL_RenderClear(p.renderer);
    if (p.texture && last_ && last_->width) {
      int w = 0, h = 0;
      SDL_GetRendererOutputSize(p.renderer, &w, &h);
      const double pw = p.c.w * last_->width, ph = p.c.h * last_->height, by = std::min(w / pw, h / ph);
      const SDL_Rect in{int(p.c.x * last_->width + 0.5) - p.from.x, int(p.c.y * last_->height + 0.5) - p.from.y, std::max(1, int(pw + 0.5)), std::max(1, int(ph + 0.5))};
      SDL_Rect at{0, 0, int(pw * by + 0.5), int(ph * by + 0.5)};
      at.x = (w - at.w) / 2, at.y = (h - at.h) / 2;
      SDL_RenderCopy(p.renderer, p.texture, &in, &at);
    }
    SDL_RenderPresent(p.renderer);
  }
  Part *of(Uint32 id) {
    for (auto &p : parts_) if (SDL_GetWindowID(p->win) == id) return p.get();
    return nullptr;
  }
  static Uint32 whose(const SDL_Event &e) {
    switch (e.type) {
      case SDL_WINDOWEVENT: return e.window.windowID;
      case SDL_MOUSEMOTION: return e.motion.windowID;
      case SDL_MOUSEBUTTONDOWN: case SDL_MOUSEBUTTONUP: return e.button.windowID;
      case SDL_MOUSEWHEEL: return e.wheel.windowID;
      case SDL_KEYDOWN: case SDL_KEYUP: return e.key.windowID;
    }
    return 0;
  }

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
    last_ = av_frame_alloc();
    while (!stop_) {
      In in;
      bool more = false, clear = false, front = false;
      std::string title, icon;
      int full = -1, top = -1, mostW = 0, mostH = 0;
      Want want;
      bool limit = false;
      int iconW = 0, iconH = 0;
      std::vector<std::function<void()>> todo;
      {
        std::unique_lock<std::mutex> l(m_);
        wake_.wait_for(l, std::chrono::milliseconds(fg_ && clock() - fgAt_ < 1000 ? 1 : window_ ? 10 : 100), [&] { return stop_ || clear_ || retitle_ || front_ || full_ >= 0 || top_ >= 0 || !do_.empty() || want_.new_ || limit_ || !icon_.empty() || !in_.empty(); });
        if (!in_.empty()) in = std::move(in_.front()), in_.pop_front();
        more = !in_.empty();
        std::swap(todo, do_);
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
      if (win_ && !icon.empty()) drawn(win_, icon, iconW, iconH);
      for (const auto &fn : todo) fn();
      events();
      if (fg_ && clock() - fgAt_ < 1000 && clock() - drawn_ >= every_ - 1.5) { // a refresh; a still picture needs none
        drawn_ = clock();
        if (fg_->refresh(drawn_)) present();
        if (!fg_->ok()) frameGen(false), fgOn_ = false, present();
      }
      if (win_ && kind_ == Screen && overlay_.due(SDL_GetTicks())) present();
      if (win_ && straight_ && !fg_ && !fine_ && !in.len && texture_ && last_->width && clock() - drew_ > 150) fine_ = true, present();
      if (win_ && !title.empty()) SDL_SetWindowTitle(win_, title.c_str()), overlay_.titled(title);
      if (win_ && front) SDL_ShowWindow(win_), SDL_RestoreWindow(win_), SDL_RaiseWindow(win_);
      if (win_ && top >= 0) onTop(top);
      if (win_ && full >= 0) SDL_SetWindowFullscreen(win_, full ? SDL_WINDOW_FULLSCREEN_DESKTOP : 0);
      if (clear) {
        frameGen(false);
        avcodec_free_context(&ctx_);
        if (texture_) SDL_DestroyTexture(texture_), texture_ = nullptr;
        av_frame_unref(last_);
        for (auto &p : parts_) show(*p);
        present();
      }
      if (!in.len) continue;
      pkt->data = in.data.data(), pkt->size = int(in.len), pkt->pts = in.at;
      const double began = clock();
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
        {
          std::lock_guard<std::mutex> l(m_);
          how_ = {show == soft ? "VA-API" : "FFmpeg", show == soft, how_.ms ? how_.ms * 0.9 + (clock() - began) * 0.1 : clock() - began};
        }
        if (!more) { // a newer one is here already
          if (win_) av_frame_unref(last_), av_frame_ref(last_, show);
          draw(show);
          for (auto &p : parts_) upload(*p), this->show(*p);
        }
        if (pixels) hand(show);
        if (decoded) decoded(uint32_t(f->pts), f->width, f->height);
      }
    }
    av_frame_free(&f), av_frame_free(&soft), av_frame_free(&last_), av_packet_free(&pkt);
    avcodec_free_context(&ctx_);
    av_buffer_unref(&device_);
    sws_freeContext(sws_), sws_ = nullptr, av_frame_free(&rgb_);
    frameGen(false);
    parts_.clear();
    for (auto &s : sheets_) SDL_DestroyTexture(s.second);
    if (texture_) SDL_DestroyTexture(texture_);
    shm_.free();
    if (renderer_) SDL_DestroyRenderer(renderer_);
    pens_.reset();
    if (win_) SDL_DestroyWindow(win_), SDL_QuitSubSystem(SDL_INIT_VIDEO);
  }

  static double clock() { return double(SDL_GetPerformanceCounter()) * 1000 / double(SDL_GetPerformanceFrequency()); }
  // Frame generation: while there's a picture to draw (shared/framegen.js).
  void frameGen(bool on) {
    if (on == bool(fg_)) return;
    fg_.reset();
    if (!on) return;
    fg_ = std::make_unique<FrameGen>(renderer_);
    if (!fg_->ok()) fg_.reset(), fgOn_ = false; // this graphics card can't
    SDL_DisplayMode m{};
    every_ = SDL_GetCurrentDisplayMode(std::max(0, SDL_GetWindowDisplayIndex(win_)), &m) == 0 && m.refresh_rate > 0 ? 1000.0 / m.refresh_rate : 1000.0 / 60;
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
    const bool placed = first_.w > 0 && first_.h > 0;
    if (!at) win_ = SDL_CreateWindow(title.c_str(), placed ? first_.x : int(SDL_WINDOWPOS_UNDEFINED), placed ? first_.y : int(SDL_WINDOWPOS_UNDEFINED), placed ? first_.w : 1280, placed ? first_.h : 756, SDL_WINDOW_RESIZABLE | (kind_ == Screen ? SDL_WINDOW_BORDERLESS : 0) | SDL_WINDOW_ALLOW_HIGHDPI | (away_ ? SDL_WINDOW_HIDDEN : 0));
    if (at)
      win_ = SDL_CreateWindow(title.c_str(), at->x, at->y, std::max(1, at->w), std::max(1, at->h),
        SDL_WINDOW_ALLOW_HIGHDPI | (kind_ == Menu ? SDL_WINDOW_BORDERLESS | SDL_WINDOW_SKIP_TASKBAR | SDL_WINDOW_ALWAYS_ON_TOP | SDL_WINDOW_POPUP_MENU : SDL_WINDOW_RESIZABLE));
    if (!win_) return SDL_QuitSubSystem(SDL_INIT_VIDEO);
    renderer_ = drawsOn(win_);
    SDL_RendererInfo is{};
    slow_ = renderer_ && SDL_GetRendererInfo(renderer_, &is) == 0 && (is.flags & SDL_RENDERER_SOFTWARE);
    straight_ = slow_;
    SDL_SetYUVConversionMode(SDL_YUV_CONVERSION_BT709);
    if (kind_ == Screen) {
      SDL_SetWindowMinimumSize(win_, 360, 236);
      overlay_.frame(Overlay::Frame::Own), overlay_.titled(title);
      SDL_SetWindowHitTest(win_, [](SDL_Window *, const SDL_Point *at, void *me) { return static_cast<LinuxView *>(me)->holds(*at); }, this);
      overlay_.pressed = [this](const std::string &id) {
        if (id == "min") return SDL_MinimizeWindow(win_);
        if (id == "max") return largestSwitch();
        if (id == "shut") return tell("closed");
        if (id == "full") return fullSwitch();
        if (id == "pin") return onTop(!(SDL_GetWindowFlags(win_) & SDL_WINDOW_ALWAYS_ON_TOP));
        press(id);
      };
    }
    present();
  }

  // ---- pens (linux/pen.h) ----
  static Window xid(SDL_Window *w) {
    SDL_SysWMinfo i;
    SDL_VERSION(&i.version);
    return w && SDL_GetWindowWMInfo(w, &i) && i.subsystem == SDL_SYSWM_X11 ? i.info.x11.window : 0;
  }
  void penned(Window w, Pens::What what, const std::vector<PenSample> &l, int which) {
    Hands *hands = &hands_;
    Hands::Box in = box();
    if (w != xid(win_)) {
      const auto p = std::find_if(parts_.begin(), parts_.end(), [&](const auto &x) { return xid(x->win) == w; });
      if (p == parts_.end()) return;
      hands = &(*p)->hands, in = box(**p);
    } else if (kind_ == Screen && !hands_.penHeld()) { // the toolbar's: a mouse does there, as ours() hears it
      const double k = ratio();
      const bool there = overlay_.over(l.back().x * k, l.back().y * k);
      if (what == Pens::Down) penOurs_ = there;
      const bool its = there || penOurs_;
      if (what == Pens::Up) penOurs_ = false;
      if (its) return hands->penThere() ? hands->penAway(Hands::clock()) : void();
    }
    const double now = Hands::clock();
    if (what == Pens::Move) hands->penMove(l, in, now);
    else if (what == Pens::Down) hands->penDown(l.back(), which, in, now);
    else hands->penUp(l.back(), which, in, now);
  }
  void pens() {
    if (!SDL_GetCurrentVideoDriver() || strcmp(SDL_GetCurrentVideoDriver(), "x11") != 0) return;
    if (!pens_) pens_ = std::make_unique<Pens>([this](Window w, Pens::What what, const std::vector<PenSample> &l, int which) { penned(w, what, l, which); });
    std::vector<Window> l{xid(win_)};
    for (const auto &p : parts_) l.push_back(xid(p->win));
    pens_->windows(l), pens_->run();
  }

  void events() {
    if (!win_) return;
    pens();
    SDL_Event e;
    while (SDL_PollEvent(&e)) {
      if (pens_ && (e.type == SDL_MOUSEBUTTONDOWN || e.type == SDL_MOUSEBUTTONUP)) pens_->run(true); // it may be a pen's, which is heard over another line
      if (Part *p = parts_.empty() ? nullptr : of(whose(e))) {
        const int64_t wid = p->c.wid;
        if (!happened(*p, e)) parts_.remove_if([&](auto &x) { return x.get() == p; }), say(wid, "closed");
        continue;
      }
      if (e.type == SDL_DROPBEGIN) { files_.clear(); continue; }
      if (e.type == SDL_DROPFILE) { files_.push_back(e.drop.file), SDL_free(e.drop.file); continue; }
      if (e.type == SDL_DROPTEXT) { SDL_free(e.drop.file); continue; }
      if (e.type == SDL_DROPCOMPLETE) { dropped(); continue; }
      if (e.type != SDL_WINDOWEVENT) {
        if (kind_ != Screen || !ours(e)) hand(e, hands_, box());
        continue;
      }
      if (e.window.event == SDL_WINDOWEVENT_LEAVE) overlay_.left(SDL_GetTicks()), hands_.penThere() && !hands_.penHeld() ? hands_.penAway(Hands::clock()) : void();
      if (e.window.event == SDL_WINDOWEVENT_EXPOSED) present();
      else if (e.window.event == SDL_WINDOWEVENT_CLOSE) tell("closed");
      else if (e.window.event == SDL_WINDOWEVENT_MINIMIZED) tell("minimized");
      else if (e.window.event == SDL_WINDOWEVENT_RESTORED || (e.window.event == SDL_WINDOWEVENT_SHOWN && state_ == "minimized")) tell("restored"); // some window managers only show it again
      if (kind_ == Screen && (e.window.event == SDL_WINDOWEVENT_MAXIMIZED || e.window.event == SDL_WINDOWEVENT_RESTORED || e.window.event == SDL_WINDOWEVENT_FOCUS_GAINED || e.window.event == SDL_WINDOWEVENT_FOCUS_LOST)) present(); // the title bar says so
      if (kind_ != Menu && e.window.event == SDL_WINDOWEVENT_FOCUS_GAINED) hands_.focus(true);
      else if (kind_ != Menu && e.window.event == SDL_WINDOWEVENT_FOCUS_LOST) hands_.focus(false);
    }
    kind_ != Screen ? where() : whereNow();
    hands_.flush();
    for (auto &p : parts_) p->hands.flush();
    int x = 0, y = 0;
    SDL_GetMouseState(&x, &y);
    if (SDL_Window *over = parts_.empty() ? nullptr : SDL_GetMouseFocus(); over && over != win_) { // the picture has a pointer of its own
      if (hands_.on() != hidden_) hidden_ = !hidden_, SDL_ShowCursor(hidden_ ? SDL_DISABLE : SDL_ENABLE);
      return;
    }
    if (const bool hide = kind_ == Screen && texture_ && !overlay_.over(x * ratio(), y * ratio()) && hands_.over(x, y, box()); hide != hidden_) hidden_ = hide, SDL_ShowCursor(hide ? SDL_DISABLE : SDL_ENABLE);
  }
  Hands::Box box() const {
    int w = 0, h = 0;
    SDL_GetWindowSize(win_, &w, &h);
    Hands::Box b{double(w), double(h), double(tw_), double(th_)};
    if (kind_ == Screen) b.top = overlay_.strip() / ratio(), b.h = std::max(1.0, b.h - b.top);
    return b;
  }
  bool happened(Part &p, const SDL_Event &e) { // false: closed
    if (e.type != SDL_WINDOWEVENT) return hand(e, p.hands, box(p)), true;
    switch (e.window.event) {
      case SDL_WINDOWEVENT_CLOSE: return p.hands.focus(false), false;
      case SDL_WINDOWEVENT_EXPOSED: case SDL_WINDOWEVENT_SIZE_CHANGED: show(p); break;
      case SDL_WINDOWEVENT_MAXIMIZED: largest(p); break;
      case SDL_WINDOWEVENT_FOCUS_GAINED: p.hands.focus(true); break;
      case SDL_WINDOWEVENT_FOCUS_LOST: p.hands.focus(false); break;
      case SDL_WINDOWEVENT_LEAVE: if (p.hands.penThere() && !p.hands.penHeld()) p.hands.penAway(Hands::clock()); break;
    }
    return true;
  }
  void hand(const SDL_Event &e, Hands &hands, const Hands::Box &in) {
    const bool screen = kind_ == Screen && &hands == &hands_;
    if ((e.type == SDL_MOUSEMOTION || e.type == SDL_MOUSEBUTTONDOWN || e.type == SDL_MOUSEBUTTONUP) && !hands.holds() && hands.penRecent(Hands::clock())) return; // the one the system makes of a pen
    if (e.type == SDL_MOUSEMOTION) hands.move(e.motion.x, e.motion.y, in);
    else if (e.type == SDL_MOUSEBUTTONDOWN || e.type == SDL_MOUSEBUTTONUP) {
      const int b = e.button.button == SDL_BUTTON_LEFT ? 0 : e.button.button == SDL_BUTTON_RIGHT ? 1 : e.button.button == SDL_BUTTON_MIDDLE ? 2 : e.button.button == SDL_BUTTON_X1 ? 3 : e.button.button == SDL_BUTTON_X2 ? 4 : -1;
      if (b < 0) return;
      hands.button(b, e.type == SDL_MOUSEBUTTONDOWN, e.button.x, e.button.y, in);
      SDL_CaptureMouse(hands.holds() ? SDL_TRUE : SDL_FALSE); // a drag goes on outside the window
    } else if (e.type == SDL_MOUSEWHEEL) {
#if SDL_VERSION_ATLEAST(2, 0, 18)
      const double dx = e.wheel.preciseX, dy = e.wheel.preciseY;
#else
      const double dx = e.wheel.x, dy = e.wheel.y;
#endif
      int x = 0, y = 0;
      SDL_GetMouseState(&x, &y);
      hands.wheel(dx * 100, -dy * 100, x, y, in);
    } else if (e.type == SDL_KEYDOWN || e.type == SDL_KEYUP) {
      const int k = e.key.keysym.scancode;
      if (k == SDL_SCANCODE_F9 && screen) return e.type == SDL_KEYDOWN && !e.key.repeat ? press("numbers") : void();
      if (k != SDL_SCANCODE_F11 || !screen) return (void)hands.key(keyOfUsage(k), e.type == SDL_KEYDOWN);
      if (e.type == SDL_KEYDOWN && !e.key.repeat) fullSwitch();
    }
  }
  // ---- what lies over the picture ----

  double ratio() const { // the overlay counts pixels, the mouse points
    int w = 0, h = 0, ow = 0;
    SDL_GetWindowSize(win_, &w, &h), SDL_GetRendererOutputSize(renderer_, &ow, &h);
    return w > 0 && ow > 0 ? double(ow) / w : 1;
  }
  void press(const std::string &id) {
    std::function<void(const std::string &)> fn;
    {
      std::lock_guard<std::mutex> l(m_);
      fn = pressed_;
    }
    if (fn) fn(id);
  }
  void fullSwitch() { SDL_SetWindowFullscreen(win_, SDL_GetWindowFlags(win_) & SDL_WINDOW_FULLSCREEN_DESKTOP ? 0 : SDL_WINDOW_FULLSCREEN_DESKTOP); }
  void largestSwitch() { SDL_GetWindowFlags(win_) & SDL_WINDOW_MAXIMIZED ? SDL_RestoreWindow(win_) : SDL_MaximizeWindow(win_); }
  // The title bar, on X11: dragged, the window manager moves the window; pressed twice, it's as large as it goes. Not with SDL's
  // hit test, which hands over each press at once: a quick one is over by then, and the window hangs on the pointer.
  bool titled(const SDL_Event &e) {
    const bool down = e.type == SDL_MOUSEBUTTONDOWN, move = e.type == SDL_MOUSEMOTION;
    if (e.type == SDL_MOUSEBUTTONUP && e.button.button == SDL_BUTTON_LEFT) titleHeld_ = false;
    if (!down && !move) return false;
    if (down) {
      const double k = ratio();
      if (e.button.button != SDL_BUTTON_LEFT || !xid(win_) || overlay_.part(e.button.x * k, e.button.y * k) != Overlay::Part::Title) return false;
      if (e.button.clicks == 2) return largestSwitch(), true;
      return titleHeld_ = true, titleOn_ = {e.button.x, e.button.y}, true;
    }
    if (!titleHeld_) return false;
    if (std::abs(e.motion.x - titleOn_.x) + std::abs(e.motion.y - titleOn_.y) < 4) return true;
    titleHeld_ = false;
    SDL_SysWMinfo i;
    SDL_VERSION(&i.version);
    if (!SDL_GetWindowWMInfo(win_, &i) || i.subsystem != SDL_SYSWM_X11) return true;
    Display *d = i.info.x11.display;
    const Window root = DefaultRootWindow(d), w = i.info.x11.window;
    Window c;
    int x = 0, y = 0;
    XTranslateCoordinates(d, w, root, titleOn_.x, titleOn_.y, &x, &y, &c);
    XEvent up{}; // its end goes to the window manager: SDL would think the button is still held
    up.xbutton.type = ButtonRelease, up.xbutton.window = w, up.xbutton.root = root, up.xbutton.button = Button1, up.xbutton.x = titleOn_.x, up.xbutton.y = titleOn_.y, up.xbutton.same_screen = True;
    XSendEvent(d, w, False, ButtonReleaseMask, &up);
    XUngrabPointer(d, CurrentTime);
    XEvent m{};
    m.xclient.type = ClientMessage, m.xclient.window = w, m.xclient.format = 32, m.xclient.message_type = XInternAtom(d, "_NET_WM_MOVERESIZE", False);
    m.xclient.data.l[0] = x, m.xclient.data.l[1] = y, m.xclient.data.l[2] = 8, m.xclient.data.l[3] = Button1, m.xclient.data.l[4] = 1; // 8: moved
    XSendEvent(d, root, False, SubstructureRedirectMask | SubstructureNotifyMask, &m);
    XFlush(d);
    return true;
  }
  // What of the window the system takes: its edges, and the title bar where there's no button. Asked at each press and move.
  SDL_HitTestResult holds(const SDL_Point &p) {
    const Uint32 f = SDL_GetWindowFlags(win_);
    if (f & SDL_WINDOW_FULLSCREEN_DESKTOP) return SDL_HITTEST_NORMAL;
    int w = 0, h = 0;
    SDL_GetWindowSize(win_, &w, &h);
    if (!(f & SDL_WINDOW_MAXIMIZED) && !hands_.holds()) {
      const int edge = 5, corner = 14;
      const bool l = p.x < edge, r = p.x >= w - edge, t = p.y < edge, b = p.y >= h - edge;
      if (l || r || t || b) {
        const bool lc = p.x < corner, rc = p.x >= w - corner, tc = p.y < corner, bc = p.y >= h - corner;
        return tc && lc ? SDL_HITTEST_RESIZE_TOPLEFT : tc && rc ? SDL_HITTEST_RESIZE_TOPRIGHT : bc && lc ? SDL_HITTEST_RESIZE_BOTTOMLEFT : bc && rc ? SDL_HITTEST_RESIZE_BOTTOMRIGHT
          : l ? SDL_HITTEST_RESIZE_LEFT : r ? SDL_HITTEST_RESIZE_RIGHT : t ? SDL_HITTEST_RESIZE_TOP : SDL_HITTEST_RESIZE_BOTTOM;
      }
    }
    if (overlay_.part(p.x * ratio(), p.y * ratio()) != Overlay::Part::Title) return SDL_HITTEST_NORMAL;
    return xid(win_) ? SDL_HITTEST_NORMAL : SDL_HITTEST_DRAGGABLE; // X11: titled()
  }
  void sized(int w, int h) {
    int ww = 0, wh = 0;
    SDL_GetWindowSize(win_, &ww, &wh);
    const double k = ww > 0 ? double(w) / ww : 1;
    const Uint32 f = SDL_GetWindowFlags(win_);
    const int was = overlay_.strip();
    overlay_.state(f & SDL_WINDOW_FULLSCREEN_DESKTOP, f & SDL_WINDOW_MAXIMIZED, f & SDL_WINDOW_INPUT_FOCUS);
    overlay_.size(w, h, k > 1.01 ? k : scale_);
    if (was != overlay_.strip() && tw_ && th_) aspect(win_, double(tw_) / th_, int(overlay_.strip() / ratio() + 0.5));
  }
  void onTop(bool on) { SDL_SetWindowAlwaysOnTop(win_, on ? SDL_TRUE : SDL_FALSE), overlay_.pinned(on); }
  bool ours(const SDL_Event &e) {
    if (titled(e)) return true;
    const double k = ratio();
    if (e.type == SDL_MOUSEMOTION) return overlay_.move(e.motion.x * k, e.motion.y * k, e.motion.state != 0, SDL_GetTicks());
    if (e.type == SDL_MOUSEBUTTONDOWN || e.type == SDL_MOUSEBUTTONUP) return overlay_.button(e.button.button == SDL_BUTTON_LEFT ? 0 : 1, e.type == SDL_MOUSEBUTTONDOWN, e.button.x * k, e.button.y * k);
    if (e.type != SDL_MOUSEWHEEL) return false;
    int x = 0, y = 0;
    SDL_GetMouseState(&x, &y);
    return overlay_.over(x * k, y * k);
  }
  void dropped() {
    const auto files = std::exchange(files_, {});
    std::function<void(const std::vector<std::string> &, double, double)> fn;
    {
      std::lock_guard<std::mutex> l(m_);
      fn = dropped_;
    }
    if (files.empty() || !fn) return;
    int gx = 0, gy = 0, wx = 0, wy = 0;
    SDL_GetGlobalMouseState(&gx, &gy), SDL_GetWindowPosition(win_, &wx, &wy);
    double x = -1, y = -1;
    if (!texture_ || !Hands::spot(gx - wx, gy - wy, box(), x, y)) x = y = -1;
    fn(files, x, y);
  }
  void whereNow() {
    const Uint32 f = SDL_GetWindowFlags(win_);
    if (f & (SDL_WINDOW_HIDDEN | SDL_WINDOW_MINIMIZED)) return;
    At a;
    SDL_GetWindowPosition(win_, &a.now.x, &a.now.y), SDL_GetWindowSize(win_, &a.now.w, &a.now.h);
    a.full = f & SDL_WINDOW_FULLSCREEN_DESKTOP;
    a.normal = a.full || f & SDL_WINDOW_MAXIMIZED ? said_.normal : a.now;
    if (saidOnce_ && a.now == said_.now && a.normal == said_.normal && a.full == said_.full) return;
    std::function<void(const At &)> fn;
    {
      std::lock_guard<std::mutex> l(m_);
      fn = atSaid_;
    }
    if (fn) saidOnce_ = true, said_ = a, fn(a);
  }
  // shared/screen-place.js: the grid with the fewest empty cells, wider than tall first. The cell's shape, not the picture's.
  void fill(int px, int py, int n, int of) {
    if (!win_ || n < 0 || of < 1) return;
    int which = std::max(0, SDL_GetWindowDisplayIndex(win_));
    SDL_Rect r;
    for (int k = 0; k < SDL_GetNumVideoDisplays(); k++) if (SDL_GetDisplayBounds(k, &r) == 0 && px >= r.x && py >= r.y && px < r.x + r.w && py < r.y + r.h) which = k;
    if (SDL_GetDisplayUsableBounds(which, &r) < 0) return;
    const int cols = int(std::ceil(std::sqrt(of))), rows = (of + cols - 1) / cols, w = r.w / cols, h = r.h / rows;
    if (SDL_GetWindowFlags(win_) & SDL_WINDOW_FULLSCREEN_DESKTOP) SDL_SetWindowFullscreen(win_, 0);
    if (SDL_GetWindowFlags(win_) & SDL_WINDOW_MAXIMIZED) SDL_RestoreWindow(win_);
    aspect(win_, 0);
    int top = 0, left = 0, bottom = 0, right = 0;
    SDL_GetWindowBordersSize(win_, &top, &left, &bottom, &right);
    SDL_SetWindowSize(win_, std::max(1, w - left - right), std::max(1, h - top - bottom));
    SDL_SetWindowPosition(win_, r.x + n % cols * w + left, r.y + n / cols * h + top);
  }
  static void aspect(SDL_Window *w, double a, int top = 0) { // its shape stays, of what's below `top`; 0: any
    SDL_SysWMinfo i;
    SDL_VERSION(&i.version);
    if (!SDL_GetWindowWMInfo(w, &i) || i.subsystem != SDL_SYSWM_X11) return;
    XSizeHints s{};
    long got = 0;
    XGetWMNormalHints(i.info.x11.display, i.info.x11.window, &s, &got);
    if (a > 0) s.flags |= PAspect;
    else s.flags &= ~long(PAspect);
    if (top && a > 0) s.flags |= PBaseSize, s.base_width = 0, s.base_height = top;
    else s.flags &= ~long(PBaseSize);
    s.min_aspect.x = s.max_aspect.x = int(a * 10000 + 0.5), s.min_aspect.y = s.max_aspect.y = 10000;
    XSetWMNormalHints(i.info.x11.display, i.info.x11.window, &s);
  }
  const std::vector<Sheet> &sheetsOf(int w, int h) {
    static const std::vector<Sheet> none;
    if (kind_ != Screen) return none;
    sized(w, h);
    return overlay_.draw(SDL_GetTicks());
  }
  void sheets(int w, int h) {
    if (kind_ != Screen) return;
    std::map<uint64_t, SDL_Texture *> kept;
    for (const Sheet &s : sheetsOf(w, h)) {
      const auto was = sheets_.find(s.version);
      SDL_Texture *t = was == sheets_.end() ? nullptr : was->second;
      if (t) sheets_.erase(was);
      else if ((t = SDL_CreateTexture(renderer_, SDL_PIXELFORMAT_ARGB8888, SDL_TEXTUREACCESS_STATIC, s.w, s.h))) {
        std::vector<uint32_t> px(s.px); // SDL's own blending, which every renderer has, takes colors that aren't premultiplied
        for (uint32_t &p : px) if (const uint32_t a = p >> 24; a && a < 255) p = a << 24 | std::min(255u, (p >> 16 & 255) * 255 / a) << 16 | std::min(255u, (p >> 8 & 255) * 255 / a) << 8 | std::min(255u, (p & 255) * 255 / a);
        SDL_UpdateTexture(t, nullptr, px.data(), s.w * 4), SDL_SetTextureBlendMode(t, SDL_BLENDMODE_BLEND);
      }
      if (!t) continue;
      kept[s.version] = t;
      const SDL_Rect to{s.x, s.y, s.w, s.h};
      SDL_RenderCopy(renderer_, t, nullptr, &to);
    }
    for (auto &s : sheets_) SDL_DestroyTexture(s.second);
    sheets_ = std::move(kept);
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
    const int top = int(overlay_.strip() / ratio() + 0.5);
    aspect(win_, double(w) / h, top);
    if (SDL_GetWindowFlags(win_) & (SDL_WINDOW_FULLSCREEN | SDL_WINDOW_MAXIMIZED)) return;
    int x = 0, y = 0, ww = 0, wh = 0;
    SDL_GetWindowPosition(win_, &x, &y), SDL_GetWindowSize(win_, &ww, &wh);
    SDL_Rect area;
    if (SDL_GetDisplayUsableBounds(std::max(0, SDL_GetWindowDisplayIndex(win_)), &area) < 0) return;
    const double a = double(w) / h, side = std::max(ww, wh - top);
    double nw = a >= 1 ? side : side * a, nh = a >= 1 ? side / a : side;
    const double k = std::min({1.0, area.w / nw, (area.h - top) / nh});
    const int iw = std::max(64, int(nw * k + 0.5)), ih = std::max(64, int(nh * k + 0.5)) + top;
    SDL_SetWindowSize(win_, iw, ih);
    SDL_SetWindowPosition(win_, std::max(area.x, std::min(x, area.x + area.w - iw)), std::max(area.y, std::min(y, area.y + area.h - ih)));
  }

  // Into the window's own colours over all cores, where SDL can't (4:4:4) or takes one core for it (drawing without a graphics card).
  // to: there, w x h of it, instead of into rgb_.
  const AVFrame *mixed(const AVFrame *f, int w, int h, uint8_t *to = nullptr, int stride = 0) {
    const std::array<int, 8> what{f->width, f->height, f->format, f->colorspace, f->color_range, w, h, fine_};
    if (!sws_ || what != mixes_) {
      sws_freeContext(sws_), av_frame_free(&rgb_);
      if (!(sws_ = sws_alloc_context())) return nullptr;
      const auto set = [&](const char *k, int64_t v) { av_opt_set_int(sws_, k, v, 0); };
      set("srcw", f->width), set("srch", f->height), set("src_format", f->format), set("dstw", w), set("dsth", h), set("dst_format", AV_PIX_FMT_BGR0);
      set("sws_flags", (w < f->width || h < f->height ? SWS_AREA : SWS_BILINEAR) | (fine_ ? SWS_ACCURATE_RND | SWS_FULL_CHR_H_INT : 0)), set("threads", std::clamp(int(std::thread::hardware_concurrency()), 1, 8));
      if (sws_init_context(sws_, nullptr, nullptr) < 0) return sws_freeContext(sws_), sws_ = nullptr, nullptr;
      sws_setColorspaceDetails(sws_, sws_getCoefficients(f->colorspace == AVCOL_SPC_BT709 ? SWS_CS_ITU709 : SWS_CS_ITU601), f->color_range == AVCOL_RANGE_JPEG, sws_getCoefficients(SWS_CS_DEFAULT), 1, 0, 1 << 16, 1 << 16);
      mixes_ = what;
    }
    if (!rgb_ && !(rgb_ = av_frame_alloc())) return nullptr;
    if (to || !rgb_->buf[0] || !rgb_->opaque) {
      av_frame_unref(rgb_);
      rgb_->format = AV_PIX_FMT_BGR0, rgb_->width = w, rgb_->height = h;
      if (to) {
        rgb_->data[0] = to, rgb_->linesize[0] = stride;
        rgb_->buf[0] = av_buffer_create(to, size_t(stride) * size_t(h - 1) + size_t(w) * 4, [](void *, uint8_t *) {}, nullptr, 0); // the window's own, not freed
        if (!rgb_->buf[0]) return nullptr;
      } else {
        if (av_frame_get_buffer(rgb_, 0) < 0) return nullptr;
        rgb_->opaque = this; // ours, to use again
      }
    }
    return sws_scale_frame(sws_, rgb_, f) < 0 ? nullptr : rgb_;
  }

  // Without a graphics card: the picture goes into the window's memory as it's turned into colours, at the window's size. Through
  // SDL it was copied four times more, which took longer than everything else a picture waits for.
  bool straight() {
    const AVFrame *f = last_;
    if (!f || !f->width || !shm_.open(win_)) return false;
    const int w = shm_.width(), h = shm_.height();
    if (kind_ == Screen) sized(w, h);
    const SDL_Rect at = fits(w, h);
    if (at.w < 2 || at.h < 2) return false;
    for (int y = 0; y < h; y++) {
      if (y < at.y || y >= at.y + at.h) memset(shm_.at(0, y), 0, size_t(w) * 4);
      else if (at.w < w) memset(shm_.at(0, y), 0, size_t(at.x) * 4), memset(shm_.at(at.x + at.w, y), 0, size_t(w - at.x - at.w) * 4);
    }
    if (!mixed(f, at.w, at.h, shm_.at(at.x, at.y), shm_.stride())) return false;
    for (const Sheet &s : sheetsOf(w, h))
      for (int y = std::max(0, -s.y); y < s.h && s.y + y < h; y++) {
        uint8_t *to = shm_.at(0, s.y + y);
        for (int x = std::max(0, -s.x); x < s.w && s.x + x < w; x++) {
          const uint32_t c = s.px[size_t(y) * size_t(s.w) + size_t(x)], left = 255 - (c >> 24);
          uint8_t *p = to + ptrdiff_t(s.x + x) * 4;
          for (int k = 0; k < 3; k++) p[k] = uint8_t(std::min(255u, (c >> (8 * k) & 255) + (p[k] * left + 127) / 255));
        }
      }
    shm_.put();
    return true;
  }
  // Where the picture goes in a window of w x h.
  SDL_Rect fits(int w, int h) const {
    const int top = kind_ == Screen ? std::min(overlay_.strip(), h - 2) : 0;
    h -= top;
    const double by = std::min(double(w) / tw_, double(h) / th_);
    SDL_Rect at{0, 0, std::min(w, int(tw_ * by + 0.5)), std::min(h, int(th_ * by + 0.5))};
    at.x = (w - at.w) / 2, at.y = top + (h - at.h) / 2;
    return at;
  }

  void draw(const AVFrame *f) {
    if (!renderer_) return;
    drew_ = clock(), fine_ = false;
    const bool full = f->format == AV_PIX_FMT_YUV444P, mix = full || (slow_ && (f->format == AV_PIX_FMT_YUV420P || f->format == AV_PIX_FMT_NV12));
    const Uint32 format = mix ? Uint32(SDL_PIXELFORMAT_RGB888) : Uint32(f->format == AV_PIX_FMT_NV12 ? SDL_PIXELFORMAT_NV12 : SDL_PIXELFORMAT_IYUV);
    if (!mix && f->format != AV_PIX_FMT_NV12 && f->format != AV_PIX_FMT_YUV420P && f->format != AV_PIX_FMT_YUVJ420P) return;
    if (!texture_ || tw_ != f->width || th_ != f->height || tf_ != format) {
      if (texture_) SDL_DestroyTexture(texture_);
      // Not for each size: a busy stream may be scaled down and back.
      if (!tw_ || !th_ || std::abs(double(tw_) / th_ - double(f->width) / f->height) > 0.02 * tw_ / th_) shape(f->width, f->height);
      texture_ = SDL_CreateTexture(renderer_, format, SDL_TEXTUREACCESS_STREAMING, f->width, f->height);
      tw_ = f->width, th_ = f->height, tf_ = format;
    }
    if (!texture_) return;
    if (mix) {
      if (slow_ && straight_ && !fg_) return present();
      const AVFrame *m = mixed(f, f->width, f->height);
      if (!m) return;
      SDL_UpdateTexture(texture_, nullptr, m->data[0], m->linesize[0]);
    } else if (format == SDL_PIXELFORMAT_NV12) SDL_UpdateNVTexture(texture_, nullptr, f->data[0], f->linesize[0], f->data[1], f->linesize[1]);
    else SDL_UpdateYUVTexture(texture_, nullptr, f->data[0], f->linesize[0], f->data[1], f->linesize[1], f->data[2], f->linesize[2]);
    if (fgOn_ && kind_ == Screen) frameGen(true);
    if (fg_) return fgAt_ = clock(), fg_->came(texture_, tw_, th_, fgAt_); // drawn at the next refresh
    present();
  }

  void present() {
    if (!renderer_) return;
    int w = 0, h = 0;
    SDL_GetRendererOutputSize(renderer_, &w, &h);
    if (kind_ == Screen) sized(w, h);
    if (texture_ && straight_ && !fg_) {
      if (straight()) return;
      straight_ = false; // this window can't: through SDL, from the next picture on
    }
    SDL_SetRenderDrawColor(renderer_, 0, 0, 0, 255);
    SDL_RenderClear(renderer_);
    if (!texture_) return sheets(w, h), SDL_RenderPresent(renderer_);
    const SDL_Rect at = fits(w, h);
    SDL_RenderCopy(renderer_, fg_ && fg_->now() ? fg_->now() : texture_, nullptr, &at);
    sheets(w, h);
    SDL_RenderPresent(renderer_);
  }

  SwsContext *sws_ = nullptr;
  AVFrame *rgb_ = nullptr;
  std::array<int, 8> mixes_{};
  double drew_ = 0; // when the last picture came
  bool fine_ = false; // it stands still: its colours are worked out exactly, which takes too long for one that moves
  bool slow_ = false; // drawn by the processor
  bool straight_ = false; // … into the window's own memory
  ShmWindow shm_;
  const bool window_, away_;
  const Kind kind_;
  const Rect4 first_;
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
  std::function<void(const std::string &)> pressed_;
  std::function<void(const std::vector<std::string> &, double, double)> dropped_;
  std::function<void(const At &)> atSaid_;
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
  std::vector<std::function<void()>> do_; // under m_, as the next
  std::function<void(int64_t, const char *, const Room &)> cutSaid_;
  std::list<std::unique_ptr<Part>> parts_; // the thread's, as those after it
  AVFrame *last_ = nullptr; // the picture shown now
  bool opened_ = false;
  Overlay overlay_;
  std::unique_ptr<FrameGen> fg_;
  bool fgOn_ = false;
  double fgAt_ = 0, drawn_ = 0, every_ = 1000.0 / 60; // ms: the last picture, the last refresh, and how often the screen has one
  How how_;
  std::map<uint64_t, SDL_Texture *> sheets_; // as they were drawn last
  double scale_ = 1;
  std::vector<std::string> files_;
  At said_;
  bool saidOnce_ = false;
  std::array<uint64_t, 10> where_{};
  bool hidden_ = false; // our own pointer, over the picture
  std::unique_ptr<Pens> pens_;
  bool titleHeld_ = false; // the title bar is, since there
  SDL_Point titleOn_{};
  bool penOurs_ = false; // it was pressed on the toolbar
  SDL_Window *win_ = nullptr;
  SDL_Renderer *renderer_ = nullptr;
  SDL_Texture *texture_ = nullptr;
  int tw_ = 0, th_ = 0;
  Uint32 tf_ = 0;
  std::thread thread_; // last: it uses all of the above
};

} // namespace

std::unique_ptr<View> View::make(bool window, const std::string &title, bool hidden, Kind kind, const Rect4 &at) { return std::make_unique<LinuxView>(window, title, hidden, kind, at); }

} // namespace td
