// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// As much of Android's decoder as android/view.cpp asks for, for test/androidview.cpp: it decodes nothing, and takes its time.
#pragma once
#include <cstddef>
#include <cstdint>
#include <sys/types.h>
struct ANativeWindow;
struct AMediaCodec;
struct AMediaFormat;
struct AMediaCrypto;
typedef int media_status_t;
constexpr media_status_t AMEDIA_OK = 0;
constexpr int AMEDIACODEC_INFO_TRY_AGAIN_LATER = -1, AMEDIACODEC_INFO_OUTPUT_FORMAT_CHANGED = -2, AMEDIACODEC_INFO_OUTPUT_BUFFERS_CHANGED = -3;
struct AMediaCodecBufferInfo { int32_t offset, size; int64_t presentationTimeUs; uint32_t flags; };
constexpr const char *AMEDIAFORMAT_KEY_MIME = "mime", *AMEDIAFORMAT_KEY_WIDTH = "width", *AMEDIAFORMAT_KEY_HEIGHT = "height";
AMediaCodec *AMediaCodec_createDecoderByType(const char *);
media_status_t AMediaCodec_configure(AMediaCodec *, const AMediaFormat *, ANativeWindow *, AMediaCrypto *, uint32_t);
media_status_t AMediaCodec_start(AMediaCodec *);
media_status_t AMediaCodec_stop(AMediaCodec *);
media_status_t AMediaCodec_delete(AMediaCodec *);
ssize_t AMediaCodec_dequeueInputBuffer(AMediaCodec *, int64_t);
uint8_t *AMediaCodec_getInputBuffer(AMediaCodec *, size_t, size_t *);
media_status_t AMediaCodec_queueInputBuffer(AMediaCodec *, size_t, off_t, size_t, uint64_t, uint32_t);
ssize_t AMediaCodec_dequeueOutputBuffer(AMediaCodec *, AMediaCodecBufferInfo *, int64_t);
media_status_t AMediaCodec_releaseOutputBuffer(AMediaCodec *, size_t, bool);
AMediaFormat *AMediaFormat_new();
void AMediaFormat_delete(AMediaFormat *);
void AMediaFormat_setString(AMediaFormat *, const char *, const char *);
void AMediaFormat_setInt32(AMediaFormat *, const char *, int32_t);
void AMediaFormat_setBuffer(AMediaFormat *, const char *, const void *, size_t);
