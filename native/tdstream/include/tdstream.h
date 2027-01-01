/* TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
 * TdStream for C and C++ (docs/tdstream.md): picture, input and sound over one encrypted UDP socket.
 * Calls may come from any thread. Callbacks run on TdStream's own thread, one at a time: copy what you
 * keep, return quickly, and don't call tds_close from one. */
#ifndef TDSTREAM_H
#define TDSTREAM_H
#include <stddef.h>
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

typedef struct tds tds;

typedef struct {
  void *ctx;
  /* viewer: a whole frame. refs: the frame it's drawn on, 0 for a key frame. capture: as tds_push had it. */
  void (*frame)(void *ctx, uint32_t id, uint32_t refs, uint32_t capture_us, const uint8_t *data, size_t len);
  void (*sound)(void *ctx, uint32_t n, const uint8_t *opus, size_t len); /* viewer; a gap in n: lost */
  void (*state)(void *ctx, const uint8_t *data, size_t len);   /* the newest totals from the other side */
  void (*message)(void *ctx, const uint8_t *data, size_t len); /* once each, in order */
} tds_callbacks; /* any of them may be NULL */

typedef struct {
  double rate, rtt_ms, loss; /* sharer: bits a second, and the line as it is. viewer: rtt_ms of the way in use (0: not known), and the
                                share of the sound's packets that were lost lately, before the next ones brought them again */
  uint64_t heard_ms;         /* since the other side was last heard; UINT64_MAX: never */
  uint64_t restarts;         /* sharer: times the viewer had to start over */
  uint64_t paused_ms;        /* sharer: how long the line carried nothing, in all */
} tds_stats;

/* sharer: 1 for the computer whose screen it is. key: 32 random bytes from the session. port 0: any.
 * fps and the rates (bits a second) matter to the sharer only. NULL: no socket. */
tds *tds_open(int32_t sharer, const uint8_t *key, uint16_t port, double fps, double start, double min, double max, tds_callbacks cb);
uint16_t tds_port(const tds *s);
/* Where the other side is. The sharer also follows the viewer to a new address. 0: not an address. */
int32_t tds_peer(tds *s, const char *ip, uint16_t port);

/* sharer: ask before encoding. 1: encode now, about `bytes`, drawn on frame `refs` (0: a key frame).
 * 0: leave this picture out, the line is busy. */
int32_t tds_next(tds *s, size_t *bytes, uint32_t *refs);
/* The frame's id (1, 2, 3 …); refs as tds_next said, or 0 if the encoder made a key frame. 0: refused. */
uint32_t tds_push(tds *s, uint32_t capture_us, uint32_t refs, const uint8_t *data, size_t len);
/* viewer: the decoder lost its way: forget every frame so far, the next one has to be a key frame */
void tds_key(tds *s);
/* sharer, before the first picture: every time the viewer has to start over it gets a key frame, also when the encoder is busy
 * as it asks. Without it such a wish is mostly lost: fewer key frames, and now and then a longer wait for one. */
void tds_strict(tds *s);
/* This device's own addresses, comma-separated: the other side is told, both measure every way between them, and each sends on
   the best one from then on, or on another when that one breaks. Without it, or with an older side: only the way from tds_peer. */
void tds_here(tds *s, const char *ips);
/* The address it sends to just now, "" if none. */
void tds_where(const tds *s, char *out, size_t len);
/* sharer: no more pictures a second than this (0: as many as there are), each as much larger: the viewer's decoder is behind */
void tds_fps(tds *s, double most);
void tds_sound(tds *s, const uint8_t *opus, size_t len);

/* both: 0 if too long (128 and 900 bytes) or the other side is gone: send it over the session */
int32_t tds_state(tds *s, const uint8_t *data, size_t len);
int32_t tds_message(tds *s, const uint8_t *data, size_t len);

tds_stats tds_get_stats(const tds *s);
void tds_close(tds *s);

#ifdef __cplusplus
}
#endif
#endif
