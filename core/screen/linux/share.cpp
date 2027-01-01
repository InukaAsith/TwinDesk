// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Linux's screen into TdStream. X11: MIT-SHM, woken by XDamage, the pointer from XFixes. Wayland: the
// PipeWire stream the desktop's portal gave (ShareOptions::pipewireFd, pipewireNode). Then FFmpeg's encoders:
// NVENC, VA-API, else x264. One thread, one picture at a time: always the newest.
#include "../gate.h"
#include "../picture.h"
#include "../screen.h"
#include "../settle.h"
#include "grab.h"
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstring>
#include <mutex>
#include <thread>
extern "C" {
#include <libavcodec/avcodec.h>
#include <libavutil/hwcontext.h>
#include <libavutil/opt.h>
#include <libswscale/swscale.h>
}

namespace td {

uint64_t clockUs() {
  return uint64_t(std::chrono::duration_cast<std::chrono::microseconds>(std::chrono::steady_clock::now().time_since_epoch()).count());
}

namespace {

// One of FFmpeg's encoders, set up to give a picture back at once.
class Encoder {
public:
  ~Encoder() { close(); }

  bool open(const char *name, int w, int h, int fps, int64_t bps, bool yuv = false, bool full = false) {
    close();
    yuv_ = yuv, full_ = full;
    const AVCodec *c = avcodec_find_encoder_by_name(name);
    if (!c) return false;
    name_ = name;
    vaapi_ = strstr(name, "vaapi");
    if (full && (vaapi_ || !strcmp(name, "libopenh264"))) return false;
    nvenc_ = strstr(name, "nvenc");
    ctx_ = avcodec_alloc_context3(c);
    ctx_->width = w, ctx_->height = h;
    ctx_->time_base = {1, 1000000};
    ctx_->framerate = {fps, 1};
    ctx_->pix_fmt = vaapi_ ? AV_PIX_FMT_VAAPI : full ? AV_PIX_FMT_YUV444P : nvenc_ && !yuv ? AV_PIX_FMT_BGR0 : AV_PIX_FMT_NV12;
    ctx_->max_b_frames = 0;
    ctx_->gop_size = 1 << 20; // key frames only when asked for
    ctx_->flags |= AV_CODEC_FLAG_LOW_DELAY;
    ctx_->color_range = AVCOL_RANGE_MPEG;
    ctx_->colorspace = AVCOL_SPC_BT709, ctx_->color_primaries = AVCOL_PRI_BT709, ctx_->color_trc = AVCOL_TRC_BT709;
    rates(bps, fps);
    auto opt = [&](const char *k, const char *v) { av_opt_set(ctx_->priv_data, k, v, 0); };
    if (nvenc_) {
      opt("preset", "p2"), opt("tune", "ull"), opt("rc", "cbr"), opt("zerolatency", "1"), opt("delay", "0"), opt("forced-idr", "1");
      if (full) opt("profile", strncmp(name, "hevc", 4) ? "high444p" : "rext");
    } else if (vaapi_) {
      opt("async_depth", "1"), opt("rc_mode", "CBR");
      if (av_hwdevice_ctx_create(&device_, AV_HWDEVICE_TYPE_VAAPI, nullptr, nullptr, 0) < 0) return close(), false;
      AVBufferRef *f = av_hwframe_ctx_alloc(device_);
      auto *fc = reinterpret_cast<AVHWFramesContext *>(f->data);
      fc->format = AV_PIX_FMT_VAAPI, fc->sw_format = AV_PIX_FMT_NV12, fc->width = w, fc->height = h, fc->initial_pool_size = 4;
      if (av_hwframe_ctx_init(f) < 0) return av_buffer_unref(&f), close(), false;
      ctx_->hw_frames_ctx = f;
    } else {
      opt("preset", "superfast"), opt("tune", "zerolatency"), opt("forced-idr", "1"), opt("sc_threshold", "0");
    }
    if (avcodec_open2(ctx_, c, nullptr) < 0) return close(), false;
    in_ = av_frame_alloc();
    in_->format = full ? AV_PIX_FMT_YUV444P : nvenc_ && !yuv ? AV_PIX_FMT_BGR0 : AV_PIX_FMT_NV12;
    in_->width = w, in_->height = h;
    if (av_frame_get_buffer(in_, 0) < 0) return close(), false;
    packet_ = av_packet_alloc();
    bps_ = bps;
    return true;
  }

  // BGRA in; false: the encoder is broken.
  bool encode(const Shot &s, uint64_t at, bool key, int64_t bps, std::vector<uint8_t> &out, bool &isKey) {
    if (bps > bps_ * 1.05 || bps < bps_ * 0.95) {
      const int fps = ctx_->framerate.num;
      const double by = double(bps) / double(bps_);
      if (!vaapi_) {
        rates(bps, fps); // x264 and NVENC follow while they run
        bps_ = bps;
      } else if ((by > 1.5 && at > opened_ + 1000000) || by < 0.7) {
        const std::string n = name_; // VA-API takes a new rate only when opened, which is a key frame too
        if (!open(n.c_str(), ctx_->width, ctx_->height, fps, bps, yuv_, full_)) return false;
        opened_ = at;
      }
    }
    if (av_frame_make_writable(in_) < 0) return false;
    if (s.i420) {
      if (!planes(s)) return false;
    } else if (nvenc_ && !full_ && s.w == in_->width && s.h == in_->height) {
      for (int y = 0; y < s.h; y++) memcpy(in_->data[0] + y * in_->linesize[0], s.data + size_t(y) * s.stride, size_t(s.w) * 4);
    } else {
      if (!scaler(s.w, s.h, s.rgb ? AV_PIX_FMT_RGB0 : AV_PIX_FMT_BGR0)) return false;
      sws_setColorspaceDetails(sws_, sws_getCoefficients(SWS_CS_DEFAULT), 1, sws_getCoefficients(SWS_CS_ITU709), 0, 0, 1 << 16, 1 << 16);
      const uint8_t *src[4] = {s.data};
      const int stride[4] = {s.stride};
      if (!convert(src, stride, s)) return false;
    }
    AVFrame *f = in_, *hw = nullptr;
    if (vaapi_) {
      hw = av_frame_alloc();
      if (av_hwframe_get_buffer(ctx_->hw_frames_ctx, hw, 0) < 0 || av_hwframe_transfer_data(hw, in_, 0) < 0) return av_frame_free(&hw), false;
      f = hw;
    }
    pts_ = std::max(pts_ + 1, int64_t(at));
    f->pts = pts_;
    f->pict_type = key ? AV_PICTURE_TYPE_I : AV_PICTURE_TYPE_NONE;
    const int sent = avcodec_send_frame(ctx_, f);
    av_frame_free(&hw);
    if (sent < 0) return false;
    isKey = false;
    for (;;) {
      const int r = avcodec_receive_packet(ctx_, packet_);
      if (r == AVERROR(EAGAIN)) return true;
      if (r < 0) return false;
      isKey |= packet_->flags & AV_PKT_FLAG_KEY;
      out.insert(out.end(), packet_->data, packet_->data + packet_->size); // Annex B, parameter sets with each key frame
      av_packet_unref(packet_);
    }
  }

  const std::string &name() const { return name_; }
  bool full() const { return full_; }
  int width() const { return ctx_ ? ctx_->width : 0; }
  int height() const { return ctx_ ? ctx_->height : 0; }

  void close() {
    av_packet_free(&packet_);
    av_frame_free(&in_);
    avcodec_free_context(&ctx_);
    av_buffer_unref(&device_);
    sws_freeContext(sws_);
    sws_ = nullptr;
  }

private:
  // Not SWS_FAST_BILINEAR: it smears each line sideways, also where nothing is scaled. By area when it gets smaller, as
  // text stays sharp so. Over the cores: at 4K it's 20 ms of one.
  bool scaler(int w, int h, AVPixelFormat from) {
    const std::array<int, 5> what{w, h, from, in_->width, in_->height};
    if (sws_ && what == scales_) return true;
    sws_freeContext(sws_);
    if (!(sws_ = sws_alloc_context())) return false;
    const auto set = [&](const char *k, int64_t v) { av_opt_set_int(sws_, k, v, 0); };
    set("srcw", w), set("srch", h), set("src_format", from), set("dstw", in_->width), set("dsth", in_->height), set("dst_format", in_->format);
    set("sws_flags", in_->width < w || in_->height < h ? SWS_AREA : SWS_BILINEAR);
    set("threads", std::clamp(int(std::thread::hardware_concurrency()), 1, 8));
    if (sws_init_context(sws_, nullptr, nullptr) < 0) return sws_freeContext(sws_), sws_ = nullptr, false;
    scales_ = what;
    return true;
  }
  bool planes(const Shot &s) {
    if (!scaler(s.w, s.h, AV_PIX_FMT_YUV420P)) return false;
    if (!s.bt709) sws_setColorspaceDetails(sws_, sws_getCoefficients(SWS_CS_ITU601), 0, sws_getCoefficients(SWS_CS_ITU709), 0, 0, 1 << 16, 1 << 16);
    const int half = (s.stride + 1) / 2;
    const size_t y = size_t(s.stride) * s.h;
    const uint8_t *src[4] = {s.data, s.data + y, s.data + y + size_t(half) * ((s.h + 1) / 2)};
    const int stride[4] = {s.stride, half, half};
    return convert(src, stride, s);
  }
  // sws_scale_frame, as plain sws_scale does all of it in one thread whatever `threads` says: 4.5 ms at 1080p, this 1.2 in four.
  bool convert(const uint8_t *const *data, const int *stride, const Shot &s) {
    AVFrame *from = av_frame_alloc();
    if (!from) return false;
    from->format = scales_[2], from->width = s.w, from->height = s.h;
    for (int k = 0; k < 3; k++) from->data[k] = const_cast<uint8_t *>(data[k]), from->linesize[k] = stride[k];
    from->buf[0] = av_buffer_create(from->data[0], size_t(stride[0]) * size_t(s.h), [](void *, uint8_t *) {}, nullptr, AV_BUFFER_FLAG_READONLY); // the grab's own, not copied
    const bool ok = from->buf[0] && sws_scale_frame(sws_, in_, from) >= 0;
    av_frame_free(&from);
    return ok;
  }
  void rates(int64_t bps, int fps) {
    ctx_->bit_rate = ctx_->rc_max_rate = bps;
    ctx_->rc_buffer_size = int(std::min<int64_t>(bps * 4 / fps, INT32_MAX)); // no picture much larger than its share; with 2 a page that scrolls stays blurred, and it's no quicker
  }
  std::string name_;
  bool vaapi_ = false, nvenc_ = false, yuv_ = false, full_ = false;
  int64_t bps_ = 0, pts_ = 0;
  uint64_t opened_ = 0;
  AVCodecContext *ctx_ = nullptr;
  AVBufferRef *device_ = nullptr;
  AVFrame *in_ = nullptr;
  AVPacket *packet_ = nullptr;
  SwsContext *sws_ = nullptr;
  std::array<int, 5> scales_{};
};

class LinuxShare final : public Share {
public:
  LinuxShare(To s, const ShareOptions &o) : gate_(s), opt_(o), size_{o.width, o.height}, thread_([this] { run(); }) {}
  ~LinuxShare() override {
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
  void inset(int l, int r, int t, int b) override {
    std::lock_guard<std::mutex> g(m_);
    inset_[0] = l, inset_[1] = r, inset_[2] = t, inset_[3] = b;
    resized_ = true;
  }
  void size(int w, int h) override {
    std::lock_guard<std::mutex> l(m_);
    size_[0] = w, size_[1] = h;
    resized_ = true;
  }

  void colors() override {
    if (!full_.exchange(opt_.colors) && opt_.colors) resized_ = true;
  }

private:
  void fail(const std::string &e) {
    std::lock_guard<std::mutex> l(m_);
    error_ = e;
  }

  // Of a window: what's inside its border, which is even as 4:2:0 pictures are, or all of it.
  void crop(Shot &s) const {
    const auto [l, r, t, b] = inset_;
    const int x = l & ~1, y = t & ~1, w = (s.w - x - r) & ~1, h = (s.h - y - b) & ~1;
    if (!(l || r || t || b) || w < 16 || h < 16) return;
    s.data += size_t(y) * s.stride + size_t(x) * 4, s.w = w, s.h = h;
  }
  // Its picture's size: its own, no larger than asked for.
  void fit(const Shot &s, int &w, int &h) const {
    const double by = std::min({1.0, size_[0] ? double(size_[0]) / s.w : 1.0, size_[1] ? double(size_[1]) / s.h : 1.0});
    w = std::max(2, int(std::lround(s.w * by)) & ~1), h = std::max(2, int(std::lround(s.h * by)) & ~1);
    // The graphics chips' H.265 encoders have a smallest size, and what was agreed on can't change for a window made small.
    for (; opt_.h265 && (w < 160 || h < 160) && w < 4096 && h < 4096;) w *= 2, h *= 2;
  }

  bool openEncoder(int w, int h, int64_t bps, bool yuv, bool full) {
    static const char *const names[] = {"hevc_nvenc", "hevc_vaapi", "h264_nvenc", "h264_vaapi", "libx264", "libopenh264"};
    for (const char *n : names) {
      const bool h265 = !strncmp(n, "hevc", 4);
      if (h265 && !opt_.h265) continue;
      if (!enc_.open(n, w, h, opt_.fps, bps, yuv, full)) continue;
      std::lock_guard<std::mutex> l(m_);
      stats_.codec = h265 ? H265 : H264;
      stats_.hardware = strncmp(n, "lib", 3);
      return true;
    }
    return full && (full_ = false, openEncoder(w, h, bps, yuv, false)); // none does it: as usual
  }

  void run() {
    av_log_set_level(AV_LOG_WARNING);
    std::string why;
    std::shared_ptr<Grab> grab = opt_.grab ? opt_.grab : opt_.window ? Grab::window(opt_, why) : opt_.pipewireNode || !opt_.portal.empty() ? Grab::pipewire(opt_, why) : Grab::x11(opt_, why);
    if (!grab) return fail(why);
    const auto gap = std::chrono::microseconds(1000000 / opt_.fps);
    auto turn = std::chrono::steady_clock::now(), due = turn;
    bool waiting = false; // a change that isn't sent yet
    Settle settle;
    bool again = false; // nothing changed: the same, only better
    std::vector<uint8_t> out;
    while (!stop_) {
      std::this_thread::sleep_until(turn);
      if (!waiting) {
        again = false;
        const bool changed = grab->changed(settle.wait(clockUs()));
        if (!changed && !grab->error().empty()) return fail(grab->error());
        if (!changed && !gate_.asks() && !resized_) {
          if (!settle.due(clockUs())) continue;
          again = true;
        } else {
          settle.moved(clockUs());
        }
        resized_ = false;
        waiting = true;
        due = std::chrono::steady_clock::now() + gap;
        std::lock_guard<std::mutex> l(m_);
        stats_.captured++;
      }
      size_t bytes = 0;
      bool key = false;
      if (!gate_.ask(bytes, key)) {
        // Asked before the picture is taken, so what goes out when there's room is the screen as it is then.
        const auto until = std::chrono::steady_clock::now() + std::chrono::milliseconds(2);
        const bool changed = grab->changed(2);
        if (changed) again = false, settle.moved(clockUs());
        if (changed && until >= due) { // each move of the pointer is a change: one picture a turn counts
          due = until + gap;
          std::lock_guard<std::mutex> l(m_);
          stats_.captured++, stats_.left++; // the one before it never went
        }
        std::this_thread::sleep_until(until);
        continue;
      }
      turn = std::max(again ? turn : turn + gap, std::chrono::steady_clock::now() - gap); // the same once more takes no turn: a change may come any moment
      Shot shot;
      if (!grab->take(shot)) {
        gate_.failed(key);
        if (!grab->error().empty()) return fail(grab->error());
        waiting = false;
        continue;
      }
      int w, h;
      Shot part = shot;
      {
        std::lock_guard<std::mutex> l(m_);
        if (opt_.follow && !shot.i420) crop(part);
        if (opt_.follow) fit(part, w, h);
        else w = (size_[0] ? size_[0] : shot.w) & ~1, h = (size_[1] ? size_[1] : shot.h) & ~1;
      }
      const int64_t bps = int64_t(bytes) * 8 * opt_.fps;
      const bool full = full_ && !shot.i420; // what comes as 4:2:0 has no more to give
      if ((enc_.width() != w || enc_.height() != h || enc_.full() != full) && !openEncoder(w, h, bps, shot.i420, full)) return gate_.failed(key), fail("no video encoder");
      const uint64_t began = clockUs();
      out.clear();
      putHead(out, 0, false, w, h);
      bool isKey = false;
      const bool ok = enc_.encode(part, shot.at, key, bps, out, isKey);
      grab->done(shot);
      if (!ok) return gate_.failed(key), fail("the encoder stopped: " + enc_.name());
      waiting = false;
      if (out.size() <= kHead) {
        gate_.failed(key);
        continue;
      }
      settle.sent(clockUs(), opt_.fps, out.size(), bytes);
      std::lock_guard<std::mutex> l(m_);
      out[0] = stats_.codec, out[1] = isKey;
      stats_.encoded++;
      if (opt_.follow) stats_.width = w, stats_.height = h;
      stats_.encodeMs = double(clockUs() - began) / 1000;
      gate_.push(shot.at, isKey, out.data(), out.size());
    }
  }

  Gate gate_;
  const ShareOptions opt_;
  int size_[2];
  std::array<int, 4> inset_{}; // left, right, top, bottom
  std::atomic<bool> resized_{false}, full_{false};
  Encoder enc_;
  mutable std::mutex m_;
  ShareStats stats_;
  std::string error_;
  std::atomic<bool> stop_{false};
  std::thread thread_; // last: it uses all of the above
};

} // namespace

bool Share::h265() {
  const int was = av_log_get_level();
  av_log_set_level(AV_LOG_QUIET); // most computers lack one of them
  Encoder e;
  const bool yes = e.open("hevc_nvenc", 1280, 720, 60, 8000000) || e.open("hevc_vaapi", 1280, 720, 60, 8000000);
  e.close();
  av_log_set_level(was);
  return yes;
}

std::unique_ptr<Share> Share::start(To s, const ShareOptions &o) { return std::make_unique<LinuxShare>(s, o); }

} // namespace td
