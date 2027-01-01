// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The microphone as Chromium's getUserMedia gives it (echoCancellation, noiseSuppression, autoGainControl): 48 kHz, mono, 480 samples a go.
#pragma once
#ifdef __cplusplus
extern "C" {
#endif
typedef struct TdVoice TdVoice;
TdVoice *td_voice_new(void);
void td_voice_free(TdVoice *);
// played: what the speakers play then, or null while they play nothing.
void td_voice_run(TdVoice *, const float *played, const float *heard, float *out);
#ifdef __cplusplus
}
#endif
