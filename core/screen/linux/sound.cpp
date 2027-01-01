// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The speakers and the capture through PulseAudio's library, which PipeWire answers too (pipewire-pulse), as Chromium does.
#include "../sound.h"
#include <atomic>
#include <cstring>
#include <pulse/pulseaudio.h>

namespace td {

namespace {

constexpr uint32_t kPiece = 48000 / 200 * 8; // 5 ms
constexpr uint32_t kMostPieces = 8; // 40 ms: a speaker that keeps running dry with less gets up to this much at once
const pa_sample_spec kSpec{PA_SAMPLE_FLOAT32LE, kSoundRate, 2};

// PulseAudio's thread and connection; everything of it under its lock.
struct Server {
  pa_threaded_mainloop *loop = pa_threaded_mainloop_new();
  pa_context *context = nullptr;
  std::function<void()> changed;

  ~Server() {
    pa_threaded_mainloop_lock(loop);
    drop();
    pa_threaded_mainloop_unlock(loop);
    pa_threaded_mainloop_stop(loop);
    pa_threaded_mainloop_free(loop);
  }
  void drop() {
    if (!context) return;
    pa_context_set_state_callback(context, nullptr, nullptr);
    pa_context_set_subscribe_callback(context, nullptr, nullptr);
    pa_context_disconnect(context);
    pa_context_unref(context);
    context = nullptr;
  }
  // Under the lock, not on its thread.
  bool ready() {
    if (context && !PA_CONTEXT_IS_GOOD(pa_context_get_state(context))) drop();
    if (!context) {
      context = pa_context_new(pa_threaded_mainloop_get_api(loop), "TwinDesk");
      if (!context) return false;
      pa_context_set_state_callback(context, [](pa_context *, void *me) { pa_threaded_mainloop_signal(static_cast<Server *>(me)->loop, 0); }, this);
      if (pa_context_connect(context, nullptr, PA_CONTEXT_NOAUTOSPAWN, nullptr) < 0) return drop(), false;
      while (PA_CONTEXT_IS_GOOD(pa_context_get_state(context)) && pa_context_get_state(context) != PA_CONTEXT_READY) pa_threaded_mainloop_wait(loop);
      if (pa_context_get_state(context) != PA_CONTEXT_READY) return drop(), false;
      pa_context_set_subscribe_callback(context, [](pa_context *, pa_subscription_event_type_t t, uint32_t, void *me) {
        const auto of = t & PA_SUBSCRIPTION_EVENT_FACILITY_MASK, what = t & PA_SUBSCRIPTION_EVENT_TYPE_MASK;
        // A sink's own changes are its volume and state; which there are, and the default one, matter.
        if (of == PA_SUBSCRIPTION_EVENT_SERVER || ((of == PA_SUBSCRIPTION_EVENT_SINK || of == PA_SUBSCRIPTION_EVENT_SOURCE) && what != PA_SUBSCRIPTION_EVENT_CHANGE)) static_cast<Server *>(me)->changed();
      }, this);
      pa_context_set_state_callback(context, [](pa_context *c, void *me) {
        if (!PA_CONTEXT_IS_GOOD(pa_context_get_state(c))) static_cast<Server *>(me)->changed();
        pa_threaded_mainloop_signal(static_cast<Server *>(me)->loop, 0);
      }, this);
      if (auto *o = pa_context_subscribe(context, pa_subscription_mask_t(PA_SUBSCRIPTION_MASK_SINK | PA_SUBSCRIPTION_MASK_SOURCE | PA_SUBSCRIPTION_MASK_SERVER), nullptr, nullptr)) pa_operation_unref(o);
    }
    return true;
  }
  void wait(pa_operation *o) {
    if (!o) return;
    while (pa_operation_get_state(o) == PA_OPERATION_RUNNING && PA_CONTEXT_IS_GOOD(pa_context_get_state(context))) pa_threaded_mainloop_wait(loop);
    pa_operation_unref(o);
  }
};

struct Lock {
  explicit Lock(Server &s) : s_(s) { pa_threaded_mainloop_lock(s_.loop); }
  ~Lock() { pa_threaded_mainloop_unlock(s_.loop); }
  Server &s_;
};

class Stream final : public SoundStream {
public:
  Stream(std::shared_ptr<Server> s, SoundSystem::Pull pull, SoundSystem::Got got, std::function<void(const std::string &)> failed)
      : server_(std::move(s)), pull_(std::move(pull)), got_(std::move(got)), failed_(std::move(failed)) {}
  ~Stream() override {
    Lock l(*server_);
    if (!stream_) return;
    pa_stream_set_state_callback(stream_, nullptr, nullptr);
    pa_stream_set_write_callback(stream_, nullptr, nullptr);
    pa_stream_set_read_callback(stream_, nullptr, nullptr);
    pa_stream_set_underflow_callback(stream_, nullptr, nullptr);
    pa_stream_disconnect(stream_);
    pa_stream_unref(stream_);
  }

  bool dead() const override { return dead_; }
  SoundSystem::Heard heard; // instead of got: with when
  bool begin(const char *device) { // under the lock
    stream_ = pa_stream_new(server_->context, !pull_ ? heard ? "Microphone" : "Sound to send" : device ? "TwinDesk on a chosen speaker" : "Sound", &kSpec, nullptr);
    if (!stream_) return false;
    pa_stream_set_state_callback(stream_, [](pa_stream *s, void *me) {
      if (pa_stream_get_state(s) == PA_STREAM_FAILED) static_cast<Stream *>(me)->fail();
    }, this);
    pa_buffer_attr a;
    memset(&a, 0xff, sizeof a);
    const auto timing = PA_STREAM_ADJUST_LATENCY | PA_STREAM_AUTO_TIMING_UPDATE | PA_STREAM_INTERPOLATE_TIMING;
    if (pull_) {
      a.tlength = kPiece * 2, a.minreq = kPiece;
      pa_stream_set_underflow_callback(stream_, [](pa_stream *, void *me) { static_cast<Stream *>(me)->dry(); }, this);
      pa_stream_set_write_callback(stream_, [](pa_stream *, size_t n, void *me) { static_cast<Stream *>(me)->write(n); }, this);
      // On a speaker that was picked it stays: ours on the default one follow it, moved by loopback.cpp.
      return pa_stream_connect_playback(stream_, device, &a, pa_stream_flags_t(timing | (device ? PA_STREAM_DONT_MOVE : PA_STREAM_NOFLAGS)), nullptr, nullptr) >= 0;
    }
    a.fragsize = kPiece;
    pa_stream_set_read_callback(stream_, [](pa_stream *, size_t, void *me) { static_cast<Stream *>(me)->read(); }, this);
    return pa_stream_connect_record(stream_, device, &a, pa_stream_flags_t(timing | (device ? PA_STREAM_DONT_MOVE : PA_STREAM_NOFLAGS))) >= 0;
  }

private:
  void fail() {
    dead_ = true;
    if (failed_) failed_(pa_strerror(pa_context_errno(server_->context)));
  }
  // It ran dry: this computer is busy, or its sound card takes more at once. Twice within ten seconds: more is kept ready from now on.
  void dry() {
    const int64_t now = soundClock();
    if (!written_ || now - began_ < 1000000) return; // it only begins
    if (now - dryAt_ > 10000000) return void(dryAt_ = now);
    if (now - dryAt_ < 50000 || pieces_ >= kMostPieces) return;
    dryAt_ = 0, pieces_ *= 2;
    pa_buffer_attr a;
    memset(&a, 0xff, sizeof a);
    a.tlength = kPiece * pieces_, a.minreq = kPiece * pieces_ / 2;
    if (auto *o = pa_stream_set_buffer_attr(stream_, &a, nullptr, nullptr)) pa_operation_unref(o);
  }
  void write(size_t n) {
    if (!written_) written_ = true, began_ = soundClock();
    while (n >= 8) {
      void *b = nullptr;
      size_t len = n;
      if (pa_stream_begin_write(stream_, &b, &len) < 0 || !b || len < 8) return;
      len = std::min(len, n) / 8 * 8;
      pa_usec_t late = 0;
      int minus = 0;
      if (pa_stream_get_latency(stream_, &late, &minus) < 0 || minus) late = 0;
      pull_(static_cast<float *>(b), len / 8, int64_t(std::min<pa_usec_t>(late, 2000000)));
      if (pa_stream_write(stream_, b, len, nullptr, 0, PA_SEEK_RELATIVE) < 0) return;
      n -= len;
    }
  }
  void read() {
    while (pa_stream_readable_size(stream_) > 0) {
      const void *b = nullptr;
      size_t len = 0;
      if (pa_stream_peek(stream_, &b, &len) < 0 || !len) return;
      if (b) give(static_cast<const float *>(b), len / 8);
      else { // a hole: quiet
        const std::vector<float> none(std::min<size_t>(len / 8, kSoundRate) * 2);
        give(none.data(), none.size() / 2);
      }
      pa_stream_drop(stream_);
    }
  }

  void give(const float *b, size_t frames) {
    if (!heard) return got_(b, frames);
    pa_usec_t late = 0;
    int minus = 0; // of what a speaker plays: it's still to come
    if (pa_stream_get_latency(stream_, &late, &minus) < 0) late = 0;
    heard(b, frames, soundClock() + (minus ? 1 : -1) * int64_t(std::min<pa_usec_t>(late, 2000000)));
  }

  const std::shared_ptr<Server> server_;
  const SoundSystem::Pull pull_;
  const SoundSystem::Got got_;
  const std::function<void(const std::string &)> failed_;
  pa_stream *stream_ = nullptr;
  std::atomic<bool> dead_{false};
  uint32_t pieces_ = 2;
  bool written_ = false;
  int64_t began_ = 0, dryAt_ = -1000000000;
};

class Pulse final : public SoundSystem {
public:
  explicit Pulse(std::function<void()> changed) {
    server_->changed = std::move(changed);
    pa_threaded_mainloop_start(server_->loop);
  }

  std::vector<Speaker> speakers() override { return sinks(false); }
  std::vector<Speaker> outputs() override { return sinks(true); }
  std::vector<Speaker> sinks(bool ours) {
    struct Found {
      bool ours;
      std::vector<Speaker> l;
      std::string def;
      pa_threaded_mainloop *loop;
    } f;
    f.loop = server_->loop, f.ours = ours;
    Lock l(*server_);
    if (!server_->ready()) return {};
    server_->wait(pa_context_get_server_info(server_->context, [](pa_context *, const pa_server_info *i, void *f) {
      if (i && i->default_sink_name) static_cast<Found *>(f)->def = i->default_sink_name;
      pa_threaded_mainloop_signal(static_cast<Found *>(f)->loop, 0);
    }, &f));
    server_->wait(pa_context_get_sink_info_list(server_->context, [](pa_context *, const pa_sink_info *i, int end, void *p) {
      auto *f = static_cast<Found *>(p);
      if (end) return pa_threaded_mainloop_signal(f->loop, 0);
      const std::string id = i->name ? i->name : "", name = i->description ? i->description : id;
      // Our own sink (engine/loopback.cpp) is none of them: shared/sound-outs.js HIDE
      if (f->ours || (id.find("twindesk_") == std::string::npos && name.find("TwinDesk-") == std::string::npos)) f->l.push_back({id, name, id == f->def});
    }, &f));
    return f.l;
  }

  std::unique_ptr<SoundStream> play(const std::string &id, Pull pull) override {
    Lock l(*server_);
    if (!server_->ready()) return nullptr;
    auto s = std::make_unique<Stream>(server_, std::move(pull), nullptr, server_->changed ? [c = server_->changed](const std::string &) { c(); } : std::function<void(const std::string &)>());
    return s->begin(id.empty() ? nullptr : id.c_str()) ? std::move(s) : later(std::move(s));
  }

  std::unique_ptr<SoundStream> capture(const std::string &label, Got got, std::function<void(const std::string &)> failed) override {
    struct Found {
      std::string label, name;
      pa_threaded_mainloop *loop;
    } f{label, "", server_->loop};
    Lock l(*server_);
    if (!server_->ready()) return failed("PulseAudio or PipeWire isn’t running"), nullptr;
    server_->wait(pa_context_get_source_info_list(server_->context, [](pa_context *, const pa_source_info *i, int end, void *p) {
      auto *f = static_cast<Found *>(p);
      if (end) return pa_threaded_mainloop_signal(f->loop, 0);
      if (f->name.empty() && i->monitor_of_sink == PA_INVALID_INDEX && i->description && strstr(i->description, f->label.c_str())) f->name = i->name;
    }, &f));
    if (f.name.empty()) return failed("the sound loopback device didn’t show up"), nullptr;
    auto s = std::make_unique<Stream>(server_, nullptr, std::move(got), failed);
    if (s->begin(f.name.c_str())) return s;
    failed("the sound loopback device can’t be opened");
    return later(std::move(s));
  }

  std::vector<Speaker> microphones() override {
    struct Found {
      std::vector<Speaker> l;
      std::string def;
      pa_threaded_mainloop *loop;
    } f;
    f.loop = server_->loop;
    Lock l(*server_);
    if (!server_->ready()) return {};
    server_->wait(pa_context_get_server_info(server_->context, [](pa_context *, const pa_server_info *i, void *f) {
      if (i && i->default_source_name) static_cast<Found *>(f)->def = i->default_source_name;
      pa_threaded_mainloop_signal(static_cast<Found *>(f)->loop, 0);
    }, &f));
    server_->wait(pa_context_get_source_info_list(server_->context, [](pa_context *, const pa_source_info *i, int end, void *p) {
      auto *f = static_cast<Found *>(p);
      if (end) return pa_threaded_mainloop_signal(f->loop, 0);
      if (i->monitor_of_sink == PA_INVALID_INDEX && i->name) f->l.push_back({i->name, i->description ? i->description : i->name, i->name == f->def});
    }, &f));
    return f.l;
  }

  std::unique_ptr<SoundStream> listen(const std::string &id, bool speaker, Heard heard, std::function<void(const std::string &)> failed) override {
    std::string device = id;
    if (speaker) { // the default one; while this computer's sound is sent that's ours (engine/loopback.cpp), and it's the one that plays
      struct Found {
        std::string def, runs, first;
        pa_threaded_mainloop *loop;
      } f;
      f.loop = server_->loop;
      Lock l(*server_);
      if (!server_->ready()) return nullptr;
      server_->wait(pa_context_get_server_info(server_->context, [](pa_context *, const pa_server_info *i, void *f) {
        if (i && i->default_sink_name) static_cast<Found *>(f)->def = i->default_sink_name;
        pa_threaded_mainloop_signal(static_cast<Found *>(f)->loop, 0);
      }, &f));
      server_->wait(pa_context_get_sink_info_list(server_->context, [](pa_context *, const pa_sink_info *i, int end, void *p) {
        auto *f = static_cast<Found *>(p);
        if (end) return pa_threaded_mainloop_signal(f->loop, 0);
        if (!i->name || !i->monitor_source_name || strstr(i->name, "twindesk_")) return;
        if (f->def == i->name) f->first = i->monitor_source_name, f->def.clear();
        else if (i->state == PA_SINK_RUNNING && f->runs.empty()) f->runs = i->monitor_source_name;
      }, &f));
      device = f.first.empty() ? f.runs : f.first;
      if (device.empty()) return nullptr;
    }
    Lock l(*server_);
    if (!server_->ready()) return failed("PulseAudio or PipeWire isn’t running"), nullptr;
    auto s = std::make_unique<Stream>(server_, nullptr, nullptr, failed);
    s->heard = std::move(heard);
    if (s->begin(device.empty() ? nullptr : device.c_str())) return s;
    failed("it can’t be opened");
    return later(std::move(s));
  }

private:
  // One that didn't start ends without the lock that's held here.
  std::unique_ptr<SoundStream> later(std::unique_ptr<Stream> s) {
    pa_threaded_mainloop_unlock(server_->loop);
    s.reset();
    pa_threaded_mainloop_lock(server_->loop);
    return nullptr;
  }
  const std::shared_ptr<Server> server_ = std::make_shared<Server>();
};

} // namespace

void SoundSystem::known() {}
std::unique_ptr<SoundSystem> SoundSystem::make(std::function<void()> changed) { return std::make_unique<Pulse>(std::move(changed)); }

} // namespace td
