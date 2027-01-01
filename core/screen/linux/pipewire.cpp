// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The PipeWire stream of a Wayland desktop's portal (or any other video source, by its node).
#include "grab.h"
#include "portal.h"
#include <chrono>
#include <condition_variable>
#include <mutex>
#include <poll.h>
#include <pipewire/pipewire.h>
#include <spa/debug/types.h>
#include <spa/param/video/format-utils.h>
#include <spa/param/video/type-info.h>
#include <sys/socket.h>
#include <thread>
#include <unistd.h>

namespace td {
namespace {

class PwGrab final : public Grab {
public:
  bool open(const ShareOptions &o, std::string &why) {
    static std::once_flag once;
    std::call_once(once, [] { pw_init(nullptr, nullptr); });
    loop_ = pw_thread_loop_new("tdstream-pw", nullptr);
    if (!loop_ || pw_thread_loop_start(loop_) < 0) return why = "PipeWire: no loop", false;
    if (o.portal.empty()) return connect(o, why);
    portal_ = portalAsk(o.portal, o.picked);
    if (portal_ < 0) return why = "it has to be picked again", false;
    asking_ = std::thread([this, o = ShareOptions(o)]() mutable { // the person may be choosing
      std::string no;
      const bool ok = portalAnswer(portal_, o.pipewireFd, o.pipewireNode, no) && connect(o, no);
      std::lock_guard<std::mutex> l(m_);
      if (ok) given_ = true;
      else error_ = no;
    });
    return true;
  }

  ~PwGrab() override {
    if (asking_.joinable()) shutdown(portal_, SHUT_RDWR), asking_.join();
    if (loop_) end();
    if (portal_ >= 0) close(portal_); // after the stream: the desktop ends it then
  }

  bool changed(int ms) override {
    std::unique_lock<std::mutex> l(m_);
    if (wake_.wait_for(l, std::chrono::milliseconds(ms), [&] { return newest_ != nullptr; })) return true;
    if (given_ && error_.empty()) {
      pollfd p{portal_, POLLRDHUP, 0};
      if (poll(&p, 1, 0) > 0) error_ = "the desktop ended it";
    }
    return false;
  }

  bool take(Shot &s) override {
    std::lock_guard<std::mutex> l(m_);
    if (!newest_) return false;
    s.own = newest_;
    s.at = at_;
    newest_ = nullptr;
    const spa_data &d = static_cast<pw_buffer *>(s.own)->buffer->datas[0];
    s.w = int(info_.size.width), s.h = int(info_.size.height), s.stride = d.chunk->stride ? d.chunk->stride : s.w * 4;
    s.rgb = info_.format == SPA_VIDEO_FORMAT_RGBx || info_.format == SPA_VIDEO_FORMAT_RGBA;
    s.data = static_cast<const uint8_t *>(d.data) + d.chunk->offset;
    if (d.data && s.stride > 0 && s.w > 1 && s.h > 1 && uint64_t(d.chunk->offset) + uint64_t(s.stride) * s.h <= d.maxsize && s.stride >= s.w * 4) return true;
    give(static_cast<pw_buffer *>(s.own));
    return false;
  }
  void done(Shot &s) override {
    std::lock_guard<std::mutex> l(m_);
    if (s.own) give(static_cast<pw_buffer *>(s.own));
    s.own = nullptr;
  }
  std::string error() const override {
    std::lock_guard<std::mutex> l(m_);
    return error_;
  }

private:
  void end() {
    pw_thread_loop_lock(loop_);
    if (stream_) {
      if (newest_) pw_stream_queue_buffer(stream_, newest_);
      pw_stream_destroy(stream_);
    }
    if (core_) pw_core_disconnect(core_);
    if (context_) pw_context_destroy(context_);
    pw_thread_loop_unlock(loop_);
    pw_thread_loop_stop(loop_);
    pw_thread_loop_destroy(loop_);
  }
  bool connect(const ShareOptions &o, std::string &why) {
    pw_thread_loop_lock(loop_);
    const bool ok = connect(o);
    pw_thread_loop_unlock(loop_);
    if (!ok) why = "PipeWire: can't connect";
    return ok;
  }
  // Holding m_. Buffers go back to PipeWire on its own thread (process), the only one that touches the stream.
  void give(pw_buffer *b) { back_.push_back(b); }

  bool connect(const ShareOptions &o) {
    context_ = pw_context_new(pw_thread_loop_get_loop(loop_), nullptr, 0);
    if (!context_) return false;
    core_ = o.pipewireFd >= 0 ? pw_context_connect_fd(context_, o.pipewireFd, nullptr, 0) : pw_context_connect(context_, nullptr, 0);
    if (!core_) return false;
    stream_ = pw_stream_new(core_, "TwinDesk screen", pw_properties_new(PW_KEY_MEDIA_TYPE, "Video", PW_KEY_MEDIA_CATEGORY, "Capture", PW_KEY_MEDIA_ROLE, "Screen", nullptr));
    if (!stream_) return false;
    static const pw_stream_events events = [] {
      pw_stream_events e{};
      e.version = PW_VERSION_STREAM_EVENTS;
      e.state_changed = [](void *p, pw_stream_state, pw_stream_state now, const char *err) {
        auto *g = static_cast<PwGrab *>(p);
        std::lock_guard<std::mutex> l(g->m_);
        if (now == PW_STREAM_STATE_ERROR) g->error_ = std::string("PipeWire: ") + (err ? err : "stopped");
        if (now == PW_STREAM_STATE_UNCONNECTED && g->ran_) g->error_ = "PipeWire: the desktop ended it";
        g->ran_ |= now == PW_STREAM_STATE_STREAMING;
      };
      e.param_changed = [](void *p, uint32_t id, const spa_pod *param) { static_cast<PwGrab *>(p)->format(id, param); };
      e.remove_buffer = [](void *p, pw_buffer *b) {
        auto *g = static_cast<PwGrab *>(p);
        std::lock_guard<std::mutex> l(g->m_);
        if (g->newest_ == b) g->newest_ = nullptr;
        for (auto i = g->back_.begin(); i != g->back_.end();) i = *i == b ? g->back_.erase(i) : i + 1;
      };
      e.process = [](void *p) { static_cast<PwGrab *>(p)->process(); };
      return e;
    }();
    pw_stream_add_listener(stream_, &listener_, &events, this);
    uint8_t mem[1024];
    spa_pod_builder b = SPA_POD_BUILDER_INIT(mem, sizeof mem);
    const spa_rectangle size = SPA_RECTANGLE(1920, 1080), least = SPA_RECTANGLE(2, 2), most = SPA_RECTANGLE(16384, 16384);
    const spa_fraction rate = SPA_FRACTION(uint32_t(o.fps), 1), none = SPA_FRACTION(0, 1), high = SPA_FRACTION(480, 1);
    const spa_pod *params[1] = {static_cast<const spa_pod *>(spa_pod_builder_add_object(&b, SPA_TYPE_OBJECT_Format, SPA_PARAM_EnumFormat,
      SPA_FORMAT_mediaType, SPA_POD_Id(SPA_MEDIA_TYPE_video), SPA_FORMAT_mediaSubtype, SPA_POD_Id(SPA_MEDIA_SUBTYPE_raw),
      SPA_FORMAT_VIDEO_format, SPA_POD_CHOICE_ENUM_Id(5, SPA_VIDEO_FORMAT_BGRx, SPA_VIDEO_FORMAT_BGRx, SPA_VIDEO_FORMAT_BGRA, SPA_VIDEO_FORMAT_RGBx, SPA_VIDEO_FORMAT_RGBA),
      SPA_FORMAT_VIDEO_size, SPA_POD_CHOICE_RANGE_Rectangle(&size, &least, &most),
      SPA_FORMAT_VIDEO_framerate, SPA_POD_CHOICE_RANGE_Fraction(&none, &none, &high), // whenever it changes, or a rate of its own …
      SPA_FORMAT_VIDEO_maxFramerate, SPA_POD_CHOICE_RANGE_Fraction(&rate, &none, &high)))};
    return pw_stream_connect(stream_, PW_DIRECTION_INPUT, o.pipewireNode, pw_stream_flags(PW_STREAM_FLAG_AUTOCONNECT | PW_STREAM_FLAG_MAP_BUFFERS), params, 1) >= 0;
  }

  void format(uint32_t id, const spa_pod *param) {
    if (!param || id != SPA_PARAM_Format) return;
    {
      std::lock_guard<std::mutex> l(m_);
      if (spa_format_video_raw_parse(param, &info_) < 0) return;
    }
    uint8_t mem[512];
    spa_pod_builder b = SPA_POD_BUILDER_INIT(mem, sizeof mem);
    const spa_pod *params[1] = {static_cast<const spa_pod *>(spa_pod_builder_add_object(&b, SPA_TYPE_OBJECT_ParamBuffers, SPA_PARAM_Buffers,
      SPA_PARAM_BUFFERS_buffers, SPA_POD_CHOICE_RANGE_Int(5, 3, 8), SPA_PARAM_BUFFERS_blocks, SPA_POD_Int(1),
      SPA_PARAM_BUFFERS_dataType, SPA_POD_CHOICE_FLAGS_Int((1 << SPA_DATA_MemPtr) | (1 << SPA_DATA_MemFd))))};
    pw_stream_update_params(stream_, params, 1);
  }

  void process() {
    std::vector<pw_buffer *> back;
    pw_buffer *b = nullptr;
    while (pw_buffer *n = pw_stream_dequeue_buffer(stream_)) {
      if (b) back.push_back(b);
      b = n;
    }
    // Some desktops send only the pointer, with an empty picture.
    if (b && (!b->buffer->datas[0].chunk->size || b->buffer->datas[0].chunk->flags & SPA_CHUNK_FLAG_CORRUPTED)) back.push_back(b), b = nullptr;
    {
      std::lock_guard<std::mutex> l(m_);
      back.insert(back.end(), back_.begin(), back_.end());
      back_.clear();
      if (b) {
        if (newest_) back.push_back(newest_); // never taken: an older screen
        newest_ = b;
        at_ = clockUs();
      }
    }
    for (pw_buffer *x : back) pw_stream_queue_buffer(stream_, x);
    if (b) wake_.notify_one();
  }

  mutable std::mutex m_;
  std::condition_variable wake_;
  pw_thread_loop *loop_ = nullptr;
  pw_context *context_ = nullptr;
  pw_core *core_ = nullptr;
  pw_stream *stream_ = nullptr;
  spa_hook listener_{};
  spa_video_info_raw info_{};
  pw_buffer *newest_ = nullptr;
  std::vector<pw_buffer *> back_;
  uint64_t at_ = 0;
  bool ran_ = false;
  std::string error_;
  int portal_ = -1;
  bool given_ = false; // the portal gave the stream
  std::thread asking_;
};

} // namespace

std::unique_ptr<Grab> Grab::pipewire(const ShareOptions &o, std::string &why) {
  auto g = std::make_unique<PwGrab>();
  if (!g->open(o, why)) return nullptr;
  return g;
}

} // namespace td
