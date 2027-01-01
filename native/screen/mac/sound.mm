// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The speakers and microphones through Core Audio, and the Mac's sound through ScreenCaptureKit, as mac-helper's Audio.swift takes it
// (needs only Screen Recording).
#import <AudioToolbox/AudioToolbox.h>
#import <Cocoa/Cocoa.h>
#import <CoreAudio/CoreAudio.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include "../sound.h"
#include <atomic>
#include <libproc.h>
#include <set>
#include <mach/mach_time.h>
#include <unistd.h>

namespace td {
class ScreenSound;
}

@interface TDSoundOut : NSObject <SCStreamOutput, SCStreamDelegate> {
@public
  std::weak_ptr<td::ScreenSound> to;
}
@end

namespace td {

namespace {

template <class T> bool get(AudioObjectID o, AudioObjectPropertySelector what, T &v, AudioObjectPropertyScope scope = kAudioObjectPropertyScopeGlobal) {
  const AudioObjectPropertyAddress a{what, scope, kAudioObjectPropertyElementMain};
  UInt32 n = sizeof v;
  return AudioObjectGetPropertyData(o, &a, 0, nullptr, &n, &v) == noErr && n == sizeof v;
}
std::string text(AudioObjectID o, AudioObjectPropertySelector what) {
  CFStringRef s = nullptr;
  if (!get(o, what, s) || !s) return "";
  NSString *n = CFBridgingRelease(s);
  return n.UTF8String ?: "";
}
std::vector<AudioDeviceID> devices() {
  const AudioObjectPropertyAddress a{kAudioHardwarePropertyDevices, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};
  UInt32 n = 0;
  if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &a, 0, nullptr, &n) != noErr) return {};
  std::vector<AudioDeviceID> l(n / sizeof(AudioDeviceID));
  if (AudioObjectGetPropertyData(kAudioObjectSystemObject, &a, 0, nullptr, &n, l.data()) != noErr) return {};
  l.resize(n / sizeof(AudioDeviceID));
  return l;
}
bool plays(AudioDeviceID d, AudioObjectPropertyScope way = kAudioObjectPropertyScopeOutput) { // or hears
  const AudioObjectPropertyAddress a{kAudioDevicePropertyStreams, way, kAudioObjectPropertyElementMain};
  UInt32 n = 0;
  return AudioObjectGetPropertyDataSize(d, &a, 0, nullptr, &n) == noErr && n > 0;
}
// What Chromium puts behind the name: the other side tells a headset by it (soundroute sameHeadset).
const char *suffix(AudioDeviceID d) {
  UInt32 t = 0;
  get(d, kAudioDevicePropertyTransportType, t);
  switch (t) {
    case kAudioDeviceTransportTypeBuiltIn: return " (Built-in)";
    case kAudioDeviceTransportTypeBluetooth:
    case kAudioDeviceTransportTypeBluetoothLE: return " (Bluetooth)";
    case kAudioDeviceTransportTypeHDMI: return " (HDMI)";
    case kAudioDeviceTransportTypeDisplayPort: return " (DisplayPort)";
    case kAudioDeviceTransportTypeAirPlay: return " (AirPlay)";
    case kAudioDeviceTransportTypeThunderbolt: return " (Thunderbolt)";
    case kAudioDeviceTransportTypeVirtual: return " (Virtual)";
    default: return "";
  }
}
int64_t micros(uint64_t host) {
  static const mach_timebase_info_data_t base = [] {
    mach_timebase_info_data_t b;
    mach_timebase_info(&b);
    return b;
  }();
  return int64_t(double(host) * base.numer / base.denom / 1000);
}

// A moment of the system's clock as soundClock has it, which counts a Mac's sleep too.
int64_t clocked(int64_t hostUs) { return soundClock() - (micros(mach_absolute_time()) - hostUs); }

class Unit final : public SoundStream {
public:
  explicit Unit(SoundSystem::Pull pull) : pull_(std::move(pull)) {}
  ~Unit() override {
    if (!unit_) return;
    AudioOutputUnitStop(unit_);
    AudioUnitUninitialize(unit_);
    AudioComponentInstanceDispose(unit_);
  }
  bool begin(const std::string &id) {
    const AudioComponentDescription d{kAudioUnitType_Output, OSType(id.empty() ? kAudioUnitSubType_DefaultOutput : kAudioUnitSubType_HALOutput), kAudioUnitManufacturer_Apple, 0, 0};
    AudioComponent c = AudioComponentFindNext(nullptr, &d);
    if (!c || AudioComponentInstanceNew(c, &unit_) != noErr) return false;
    if (!id.empty()) {
      AudioDeviceID dev = 0;
      for (const AudioDeviceID x : devices()) if (text(x, kAudioDevicePropertyDeviceUID) == id) dev = x;
      if (!dev || AudioUnitSetProperty(unit_, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &dev, sizeof dev) != noErr) return false;
    }
    const AudioStreamBasicDescription f{kSoundRate, kAudioFormatLinearPCM, kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked, 8, 1, 8, 2, 32, 0};
    const AURenderCallbackStruct cb{[](void *me, AudioUnitRenderActionFlags *, const AudioTimeStamp *t, UInt32, UInt32 frames, AudioBufferList *b) -> OSStatus {
      if (b->mNumberBuffers != 1 || b->mBuffers[0].mDataByteSize < frames * 8) return noErr;
      const int64_t after = t->mFlags & kAudioTimeStampHostTimeValid ? micros(t->mHostTime) - micros(mach_absolute_time()) : 0;
      static_cast<Unit *>(me)->pull_(static_cast<float *>(b->mBuffers[0].mData), frames, std::clamp<int64_t>(after, 0, 2000000));
      return noErr;
    }, this};
    return AudioUnitSetProperty(unit_, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &f, sizeof f) == noErr &&
           AudioUnitSetProperty(unit_, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &cb, sizeof cb) == noErr && AudioUnitInitialize(unit_) == noErr && AudioOutputUnitStart(unit_) == noErr;
  }

private:
  const SoundSystem::Pull pull_;
  AudioUnit unit_ = nullptr;
};

// A microphone, at the rate it has: made 48 kHz here. Headphones take another rate as their microphone opens; then it begins again.
class Microphone final : public SoundStream {
public:
  Microphone(AudioDeviceID d, SoundSystem::Heard heard, std::function<void(const std::string &)> failed) : dev_(d), heard_(std::move(heard)), failed_(std::move(failed)) {
    queue_ = dispatch_queue_create("twindesk.microphone", DISPATCH_QUEUE_SERIAL);
    listener_ = ^(UInt32, const AudioObjectPropertyAddress *) {
      Float64 r = 0;
      if (!get(dev_, kAudioDevicePropertyNominalSampleRate, r) || r == rate_) return;
      end();
      if (!begin() && !lost_.exchange(true)) failed_("it can’t be opened");
    };
  }
  ~Microphone() override {
    AudioObjectRemovePropertyListenerBlock(dev_, &kRate, queue_, listener_);
    dispatch_sync(queue_, ^{ end(); });
  }
  bool start() {
    __block bool ok = false;
    dispatch_sync(queue_, ^{ ok = begin(); });
    if (ok) AudioObjectAddPropertyListenerBlock(dev_, &kRate, queue_, listener_);
    return ok;
  }
  bool dead() const override {
    UInt32 on = 0;
    return lost_ || !get(dev_, kAudioDevicePropertyDeviceIsAlive, on) || !on;
  }

private:
  static constexpr AudioObjectPropertyAddress kRate{kAudioDevicePropertyNominalSampleRate, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain};

  bool begin() { // on queue_, as end()
    const AudioComponentDescription d{kAudioUnitType_Output, kAudioUnitSubType_HALOutput, kAudioUnitManufacturer_Apple, 0, 0};
    AudioComponent c = AudioComponentFindNext(nullptr, &d);
    if (!c || AudioComponentInstanceNew(c, &unit_) != noErr) return false;
    const UInt32 on = 1, off = 0;
    AudioStreamBasicDescription has{};
    UInt32 n = sizeof has;
    if (AudioUnitSetProperty(unit_, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Input, 1, &on, sizeof on) != noErr ||
        AudioUnitSetProperty(unit_, kAudioOutputUnitProperty_EnableIO, kAudioUnitScope_Output, 0, &off, sizeof off) != noErr ||
        AudioUnitSetProperty(unit_, kAudioOutputUnitProperty_CurrentDevice, kAudioUnitScope_Global, 0, &dev_, sizeof dev_) != noErr ||
        AudioUnitGetProperty(unit_, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 1, &has, &n) != noErr || has.mSampleRate < 1000 || !has.mChannelsPerFrame) return end(), false;
    rate_ = has.mSampleRate, channels_ = std::min<UInt32>(has.mChannelsPerFrame, 2);
    const UInt32 wide = channels_ * 4;
    const AudioStreamBasicDescription f{rate_, kAudioFormatLinearPCM, kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked, wide, 1, wide, channels_, 32, 0};
    const AudioStreamBasicDescription to{kSoundRate, kAudioFormatLinearPCM, kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked, wide, 1, wide, channels_, 32, 0};
    if (rate_ != kSoundRate && AudioConverterNew(&f, &to, &rates_) != noErr) return end(), false;
    UInt32 most = 4096;
    n = sizeof most;
    AudioUnitGetProperty(unit_, kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0, &most, &n);
    took_.assign(size_t(most) * channels_, 0), made_.assign((size_t(double(most) * kSoundRate / rate_) + 64) * channels_, 0), both_.assign(made_.size() / channels_ * 2, 0);
    const AURenderCallbackStruct cb{[](void *me, AudioUnitRenderActionFlags *flags, const AudioTimeStamp *t, UInt32 bus, UInt32 frames, AudioBufferList *) { return static_cast<Microphone *>(me)->took(flags, t, bus, frames); }, this};
    if (AudioUnitSetProperty(unit_, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 1, &f, sizeof f) != noErr ||
        AudioUnitSetProperty(unit_, kAudioOutputUnitProperty_SetInputCallback, kAudioUnitScope_Global, 0, &cb, sizeof cb) != noErr || AudioUnitInitialize(unit_) != noErr || AudioOutputUnitStart(unit_) != noErr) return end(), false;
    return true;
  }
  void end() {
    if (unit_) AudioOutputUnitStop(unit_), AudioUnitUninitialize(unit_), AudioComponentInstanceDispose(unit_);
    if (rates_) AudioConverterDispose(rates_);
    unit_ = nullptr, rates_ = nullptr;
  }

  struct Left { // what the converter may take still
    const float *at;
    UInt32 frames, channels;
  };
  OSStatus took(AudioUnitRenderActionFlags *flags, const AudioTimeStamp *t, UInt32 bus, UInt32 frames) {
    if (size_t(frames) * channels_ > took_.size()) return noErr;
    AudioBufferList l{1, {{channels_, frames * channels_ * 4, took_.data()}}};
    if (const OSStatus no = AudioUnitRender(unit_, flags, t, bus, frames, &l); no != noErr) return no;
    const float *from = took_.data();
    UInt32 n = frames;
    if (rates_) {
      Left left{took_.data(), frames, channels_};
      AudioBufferList o{1, {{channels_, UInt32(made_.size() * 4), made_.data()}}};
      n = UInt32(made_.size() / channels_);
      AudioConverterFillComplexBuffer(rates_, [](AudioConverterRef, UInt32 *packets, AudioBufferList *b, AudioStreamPacketDescription **, void *p) -> OSStatus {
        Left &x = *static_cast<Left *>(p);
        const UInt32 now = std::min(*packets, x.frames);
        *packets = now;
        b->mBuffers[0].mNumberChannels = x.channels, b->mBuffers[0].mDataByteSize = now * x.channels * 4, b->mBuffers[0].mData = const_cast<float *>(x.at);
        x.at += size_t(now) * x.channels, x.frames -= now;
        return now ? noErr : 1; // no more for now: it keeps its place
      }, &left, &n, &o, nullptr);
      from = made_.data();
    }
    for (UInt32 k = 0; k < n; k++) both_[k * 2] = from[k * channels_], both_[k * 2 + 1] = from[k * channels_ + channels_ - 1];
    if (n) heard_(both_.data(), n, t->mFlags & kAudioTimeStampHostTimeValid ? clocked(micros(t->mHostTime)) : soundClock());
    return noErr;
  }

  const AudioDeviceID dev_;
  const SoundSystem::Heard heard_;
  const std::function<void(const std::string &)> failed_;
  dispatch_queue_t queue_;
  AudioObjectPropertyListenerBlock listener_;
  AudioUnit unit_ = nullptr;
  AudioConverterRef rates_ = nullptr;
  Float64 rate_ = 0;
  UInt32 channels_ = 1;
  std::vector<float> took_, made_, both_;
  std::atomic<bool> lost_{false};
};

} // namespace

// Shared with the stream's blocks: what comes after the end finds it closed.
class ScreenSound {
public:
  std::mutex lock;
  SoundSystem::Heard got;
  bool all = false; // TwinDesk's own too
  std::function<void(const std::string &)> failed;
  SCStream *stream = nil;
  TDSoundOut *out = nil;
  pid_t parent = 0;
  std::set<pid_t> without; // TwinDesk's programs left out now
  bool ended = false;
  std::atomic<bool> dead{false};

  void fail(const std::string &why) {
    std::function<void(const std::string &)> f;
    {
      std::lock_guard<std::mutex> l(lock);
      if (ended || dead) return;
      dead = true, f = failed;
    }
    f(why);
  }
  void took(CMSampleBufferRef sb) {
    const CMItemCount frames = CMSampleBufferGetNumSamples(sb);
    if (frames <= 0 || frames > kSoundRate) return;
    size_t size = 0;
    CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sb, &size, nullptr, 0, nullptr, nullptr, 0, nullptr);
    if (size < sizeof(AudioBufferList) || size > 4096) return;
    std::vector<uint64_t> mem(size / 8 + 1);
    auto *list = reinterpret_cast<AudioBufferList *>(mem.data());
    CMBlockBufferRef block = nullptr;
    if (CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sb, nullptr, list, size, nullptr, nullptr, 0, &block) != noErr) return;
    const AudioBuffer &a = list->mBuffers[0];
    const size_t n = size_t(frames);
    const float *l = static_cast<const float *>(a.mData), *r = list->mNumberBuffers > 1 ? static_cast<const float *>(list->mBuffers[1].mData) : l;
    std::vector<float> b;
    if (list->mNumberBuffers == 1 && a.mNumberChannels == 2 && a.mDataByteSize >= n * 8) b.assign(l, l + n * 2);
    else if (l && r && a.mNumberChannels == 1 && a.mDataByteSize >= n * 4 && (list->mNumberBuffers < 2 || list->mBuffers[1].mDataByteSize >= n * 4)) {
      b.resize(n * 2);
      for (size_t k = 0; k < n; k++) b[k * 2] = l[k], b[k * 2 + 1] = r[k];
    }
    if (block) CFRelease(block);
    std::lock_guard<std::mutex> g(lock);
    const CMTime at = CMSampleBufferGetPresentationTimeStamp(sb);
    if (!ended && !b.empty()) got(b.data(), n, CMTIME_IS_NUMERIC(at) ? clocked(int64_t(CMTimeGetSeconds(at) * 1e6)) : soundClock());
  }
};

namespace {

// Of that program's family: itself, what it started, and what those did.
bool family(pid_t p, pid_t head) {
  for (int k = 0; k < 8 && p > 1; k++) {
    if (p == head) return true;
    proc_bsdinfo i{};
    if (proc_pidinfo(p, PROC_PIDTBSDINFO, 0, &i, sizeof i) != int(sizeof i)) return false;
    p = pid_t(i.pbi_ppid);
  }
  return false;
}
// TwinDesk's own programs, which play the other devices' sound: sharing sound both ways would send that straight back.
NSArray *ours(SCShareableContent *content, pid_t parent, std::set<pid_t> &ids) {
  NSString *me = [NSRunningApplication runningApplicationWithProcessIdentifier:parent].bundleIdentifier;
  NSMutableArray *l = [NSMutableArray new];
  for (SCRunningApplication *a in content.applications)
    if (family(a.processID, parent) || (me.length && ([a.bundleIdentifier isEqualToString:me] || [a.bundleIdentifier hasPrefix:[me stringByAppendingString:@"."]]))) [l addObject:a], ids.insert(a.processID);
  return l;
}
// Those that start later are left out too: looked for every two seconds.
void again(std::weak_ptr<ScreenSound> w) {
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 2 * NSEC_PER_SEC), dispatch_get_global_queue(QOS_CLASS_UTILITY, 0), ^{
    if (const auto s = w.lock(); !s || s->dead) return;
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:NO completionHandler:^(SCShareableContent *content, NSError *) {
      const auto s = w.lock();
      if (!s || s->dead) return;
      SCStream *stream = nil;
      SCContentFilter *f = nil;
      {
        std::lock_guard<std::mutex> l(s->lock);
        if (s->ended) return;
        std::set<pid_t> ids;
        NSArray *a = ours(content, s->parent, ids);
        SCDisplay *display = content.displays.firstObject;
        if (display && ids != s->without) {
          s->without = ids, stream = s->stream;
          f = [[SCContentFilter alloc] initWithDisplay:display excludingApplications:a exceptingWindows:@[]];
        }
      }
      if (f) [stream updateContentFilter:f completionHandler:^(NSError *) {}];
      again(w);
    }];
  });
}

NSString *said(NSError *e) { return e.localizedDescription ?: @"Screen Recording?"; }

class ScreenStream final : public SoundStream {
public:
  explicit ScreenStream(std::shared_ptr<ScreenSound> s) : s_(std::move(s)) {}
  ~ScreenStream() override {
    SCStream *stream;
    {
      std::lock_guard<std::mutex> l(s_->lock);
      s_->ended = true, stream = s_->stream, s_->stream = nil;
    }
    [stream stopCaptureWithCompletionHandler:^(NSError *) {}];
  }
  bool dead() const override { return s_->dead; }

private:
  const std::shared_ptr<ScreenSound> s_;
};

const AudioObjectPropertyAddress kWatched[] = {{kAudioHardwarePropertyDevices, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain},
  {kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain},
  {kAudioHardwarePropertyDefaultInputDevice, kAudioObjectPropertyScopeGlobal, kAudioObjectPropertyElementMain}};

class CoreAudio final : public SoundSystem {
public:
  explicit CoreAudio(std::function<void()> changed) {
    listener_ = ^(UInt32, const AudioObjectPropertyAddress *) { changed(); };
    queue_ = dispatch_queue_create("twindesk.sound", DISPATCH_QUEUE_SERIAL);
    for (const auto &a : kWatched) AudioObjectAddPropertyListenerBlock(kAudioObjectSystemObject, &a, queue_, listener_);
  }
  ~CoreAudio() override {
    for (const auto &a : kWatched) AudioObjectRemovePropertyListenerBlock(kAudioObjectSystemObject, &a, queue_, listener_);
    dispatch_sync(queue_, ^{});
  }

  std::vector<Speaker> speakers() override { return all(kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeOutput); }
  std::vector<Speaker> microphones() override { return all(kAudioHardwarePropertyDefaultInputDevice, kAudioObjectPropertyScopeInput); }
  static std::vector<Speaker> all(AudioObjectPropertySelector which, AudioObjectPropertyScope way) {
    std::vector<Speaker> l;
    @autoreleasepool {
      AudioDeviceID def = 0;
      get(kAudioObjectSystemObject, which, def);
      for (const AudioDeviceID d : devices()) {
        if (!plays(d, way)) continue;
        const std::string id = text(d, kAudioDevicePropertyDeviceUID), name = text(d, kAudioObjectPropertyName);
        if (!id.empty()) l.push_back({id, name + suffix(d), d == def});
      }
    }
    return l;
  }

  std::unique_ptr<SoundStream> play(const std::string &id, Pull pull) override {
    auto u = std::make_unique<Unit>(std::move(pull));
    if (!u->begin(id)) return nullptr;
    return u;
  }

  // TwinDesk's own stays out: this program, the app it belongs to, and all that one started.
  std::unique_ptr<SoundStream> capture(const std::string &app, Got got, std::function<void(const std::string &)> failed) override {
    return take([got = std::move(got)](const float *b, size_t n, int64_t) { got(b, n); }, std::move(failed), app.empty() || !atoi(app.c_str()) ? getppid() : pid_t(atoi(app.c_str())), false);
  }
  std::unique_ptr<SoundStream> listen(const std::string &id, bool speaker, Heard heard, std::function<void(const std::string &)> failed) override {
    // What the speakers play, for the echo: only where Screen Recording is allowed already, nobody is asked for it here.
    if (speaker) return CGPreflightScreenCaptureAccess() ? take(std::move(heard), std::move(failed), 0, true) : nullptr;
    AudioDeviceID dev = 0;
    if (id.empty()) get(kAudioObjectSystemObject, kAudioHardwarePropertyDefaultInputDevice, dev);
    else for (const AudioDeviceID d : devices()) if (plays(d, kAudioObjectPropertyScopeInput) && text(d, kAudioDevicePropertyDeviceUID) == id) dev = d;
    auto m = std::make_unique<Microphone>(dev, std::move(heard), failed);
    if (dev && m->start()) return m;
    failed("it can’t be opened");
    return nullptr;
  }

private:
  static std::unique_ptr<SoundStream> take(Heard got, std::function<void(const std::string &)> failed, pid_t parent, bool all) {
    const auto s = std::make_shared<ScreenSound>();
    s->got = std::move(got), s->failed = std::move(failed), s->parent = parent, s->all = all;
    [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:NO completionHandler:^(SCShareableContent *content, NSError *error) {
      SCDisplay *display = content.displays.firstObject;
      if (!display) return s->fail(std::string("no display to capture audio from: ") + said(error).UTF8String);
      SCStreamConfiguration *c = [SCStreamConfiguration new];
      c.capturesAudio = YES, c.excludesCurrentProcessAudio = !s->all, c.sampleRate = kSoundRate, c.channelCount = 2;
      c.width = c.height = 2, c.minimumFrameInterval = CMTimeMake(1, 1); // it always captures the picture too: tiny and slow
      std::set<pid_t> ids;
      SCContentFilter *f = [[SCContentFilter alloc] initWithDisplay:display excludingApplications:(s->all ? @[] : ours(content, s->parent, ids)) exceptingWindows:@[]];
      SCStream *stream;
      {
        std::lock_guard<std::mutex> l(s->lock);
        if (s->ended) return;
        s->without = ids;
        s->out = [TDSoundOut new];
        s->out->to = s;
        stream = s->stream = [[SCStream alloc] initWithFilter:f configuration:c delegate:s->out];
      }
      NSError *bad = nil;
      if (![stream addStreamOutput:s->out type:SCStreamOutputTypeAudio sampleHandlerQueue:dispatch_queue_create("twindesk.sound.in", DISPATCH_QUEUE_SERIAL) error:&bad])
        return s->fail(std::string("audio output: ") + said(bad).UTF8String);
      [stream startCaptureWithCompletionHandler:^(NSError *e) {
        if (e) return s->fail(std::string("audio capture: ") + said(e).UTF8String);
        if (!s->all) again(s);
      }];
    }];
    return std::make_unique<ScreenStream>(s);
  }

  AudioObjectPropertyListenerBlock listener_;
  dispatch_queue_t queue_;
};

} // namespace

void SoundSystem::known() {
  static NSWindow *window;
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
    [NSApp finishLaunching];
    if (window) return;
    window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0, 0, 1, 1) styleMask:NSWindowStyleMaskBorderless backing:NSBackingStoreBuffered defer:NO];
    window.alphaValue = 0, window.ignoresMouseEvents = YES, window.releasedWhenClosed = NO;
    [window orderBack:nil];
  }
}

std::unique_ptr<SoundSystem> SoundSystem::make(std::function<void()> changed) { return std::make_unique<CoreAudio>(std::move(changed)); }

} // namespace td

@implementation TDSoundOut
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sb ofType:(SCStreamOutputType)type {
  if (type != SCStreamOutputTypeAudio || !CMSampleBufferIsValid(sb)) return;
  if (const auto s = to.lock()) s->took(sb);
}
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)e {
  if (const auto s = to.lock()) s->fail(e.localizedDescription.UTF8String ?: "it stopped");
}
@end
