// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A computer's screen on an iPhone or iPad, for ios/TwinDesk/Core/TdPicture.swift (its bridging header).
#pragma once
#import <AVFoundation/AVFoundation.h>
#import <UIKit/UIKit.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct TdView TdView;

typedef struct {
  int64_t heard; // ms since the other side was heard; -1: never
  int64_t width, height; // of the newest picture shown; 0: none yet
  int64_t pictures, refused, bytes, sounds; // sounds: packets of sound
  int64_t loud; // how loud it was played since the last time, 0 to 1000
} TdViewStats;

// key: 32 bytes. NULL: it can't. The pictures go onto the layer, from a thread of its own.
TdView *_Nullable tdview_open(const uint8_t *_Nonnull key, const char *_Nonnull ip, uint16_t port, AVSampleBufferDisplayLayer *_Nonnull layer);
uint16_t tdview_port(TdView *_Nonnull v);
void tdview_look(TdView *_Nonnull v, BOOL on); // NO: the app is away, nothing is decoded or drawn; when this returns the last one is drawn
void tdview_sound(TdView *_Nonnull v, BOOL on); // the sound that comes with it
TdViewStats tdview_stats(TdView *_Nonnull v);
UIImage *_Nullable tdview_shot(TdView *_Nonnull v); // the newest picture
void tdview_close(TdView *_Nonnull v); // may take a while: not on the main thread

#ifdef __cplusplus
}
#endif
