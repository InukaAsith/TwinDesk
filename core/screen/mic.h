// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Audio › Microphone in tdsound (Linux, the Mac): what today's hidden window does (shared/mic-renderer.js) and with its words. This computer's
// microphone to the other one, its echo, noise and level seen to, and the other's into the TwinDesk microphone, or the output picked.
// On Windows it's still the page: its web view has all of it.
//   told  {t: devices | start-send | stop-send | stop-recv | mic.offer | mic.answer | mic.ice}
//   says  {t: mic.offer | mic.answer | mic.ice}, {state: {sending, receiving, error, into, outError, inputs, outputs}}
#pragma once
#include "../engine/json.h"
#include "../engine/loop.h"
#include "sound.h"

namespace td {

class MicPeer {
public:
  virtual ~MicPeer() = default;
  virtual void told(const Json &m) = 0;
  virtual void changed() = 0; // which devices there are
  static std::unique_ptr<MicPeer> make(Loop &loop, SoundSystem &system, std::function<void(const Json &)> say);
};

// A phone's call on this computer's speaker and microphone (shared/callsound-renderer.js), 16 kHz mono, 16 bits, in base64.
//   told  {pcm}, {mute}      says  {on: true} once, {mic}, {error}
class CallVoice {
public:
  virtual ~CallVoice() = default;
  virtual void told(const Json &m) = 0;
  virtual void changed() = 0; // which devices there are
  static std::unique_ptr<CallVoice> make(Loop &loop, SoundSystem &system, std::function<void(const Json &)> say);
};

// The microphone as others hear it: without what this computer's speakers play, the room's noise, and too quiet or too loud.
class Voice {
public:
  using Out = std::function<void(const float *stereo, size_t frames, int64_t at)>;
  explicit Voice(Out out);
  ~Voice();
  Voice(const Voice &) = delete;
  // at: when the first of them sounds, or was heard (µs). Each from a thread of its own.
  void played(const float *stereo, size_t frames, int64_t at);
  void heard(const float *stereo, size_t frames, int64_t at);

private:
  struct Data;
  std::unique_ptr<Data> d_;
};

} // namespace td
