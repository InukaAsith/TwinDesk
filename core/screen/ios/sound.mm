// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The iPhone's or iPad's speaker, through Core Audio's RemoteIO: what a computer's screen brings with it (../screensound.h).
// Nothing is captured here. The audio session is the app's (Background.swift speaker).
#include "../sound.h"
#import <AVFoundation/AVFoundation.h>
#import <AudioToolbox/AudioToolbox.h>
#include <algorithm>
#include <atomic>
#include <mach/mach_time.h>

namespace td {

namespace {

int64_t micros(uint64_t host) {
  static const mach_timebase_info_data_t base = [] {
    mach_timebase_info_data_t b;
    mach_timebase_info(&b);
    return b;
  }();
  return int64_t(double(host) * base.numer / base.denom / 1000);
}

class Out final : public SoundStream {
public:
  explicit Out(SoundSystem::Pull pull) : pull_(std::move(pull)) {}
  ~Out() override {
    for (id w in watched_) [NSNotificationCenter.defaultCenter removeObserver:w];
    if (!unit_) return;
    AudioOutputUnitStop(unit_); // no callback after it
    AudioUnitUninitialize(unit_);
    AudioComponentInstanceDispose(unit_);
  }
  bool begin() {
    const AudioComponentDescription d{kAudioUnitType_Output, kAudioUnitSubType_RemoteIO, kAudioUnitManufacturer_Apple, 0, 0};
    AudioComponent c = AudioComponentFindNext(nullptr, &d);
    if (!c || AudioComponentInstanceNew(c, &unit_) != noErr) return unit_ = nullptr, false;
    const AudioStreamBasicDescription f{kSoundRate, kAudioFormatLinearPCM, kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked, 8, 1, 8, 2, 32, 0};
    const UInt32 most = 4096; // as iOS asks for with the screen locked
    const AURenderCallbackStruct cb{[](void *me, AudioUnitRenderActionFlags *, const AudioTimeStamp *t, UInt32, UInt32 frames, AudioBufferList *b) -> OSStatus {
      if (b->mNumberBuffers != 1 || b->mBuffers[0].mDataByteSize < frames * 8) return noErr;
      const int64_t after = t->mFlags & kAudioTimeStampHostTimeValid ? micros(t->mHostTime) - micros(mach_absolute_time()) : 0;
      static_cast<Out *>(me)->pull_(static_cast<float *>(b->mBuffers[0].mData), frames, std::clamp<int64_t>(after, 0, 2000000));
      return noErr;
    }, this};
    if (AudioUnitSetProperty(unit_, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &f, sizeof f) != noErr ||
        AudioUnitSetProperty(unit_, kAudioUnitProperty_MaximumFramesPerSlice, kAudioUnitScope_Global, 0, &most, sizeof most) != noErr ||
        AudioUnitSetProperty(unit_, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &cb, sizeof cb) != noErr || AudioUnitInitialize(unit_) != noErr) return false;
    // A call took the speaker, or iOS' sound started anew: opened again when it can be (screensound.cpp looks every second).
    const std::shared_ptr<std::atomic<bool>> dead = dead_;
    for (NSNotificationName n in @[AVAudioSessionInterruptionNotification, AVAudioSessionMediaServicesWereResetNotification])
      [watched_ addObject:[NSNotificationCenter.defaultCenter addObserverForName:n object:nil queue:nil usingBlock:^(NSNotification *) { *dead = true; }]];
    return AudioOutputUnitStart(unit_) == noErr;
  }
  bool dead() const override { return *dead_; }

private:
  const SoundSystem::Pull pull_;
  AudioUnit unit_ = nullptr;
  NSMutableArray *const watched_ = [NSMutableArray new];
  const std::shared_ptr<std::atomic<bool>> dead_ = std::make_shared<std::atomic<bool>>(false);
};

class Phone final : public SoundSystem {
public:
  std::vector<Speaker> speakers() override { return {{"default", "Speaker", true}}; }
  std::unique_ptr<SoundStream> play(const std::string &, Pull pull) override {
    @autoreleasepool {
      auto o = std::make_unique<Out>(std::move(pull));
      if (!o->begin()) return nullptr;
      return o;
    }
  }
  std::unique_ptr<SoundStream> capture(const std::string &, Got, std::function<void(const std::string &)>) override { return nullptr; }
};

} // namespace

void SoundSystem::known() {}
std::unique_ptr<SoundSystem> SoundSystem::make(std::function<void()>) { return std::make_unique<Phone>(); }

} // namespace td
