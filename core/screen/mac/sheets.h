// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#include "../overlay.h"

namespace td {
// Overlay counts from the top in backing pixels. Layers move independently of the Metal drawable.
inline void sheets(CALayer *root, const std::vector<Sheet> &list, double scale) {
  [CATransaction begin];
  [CATransaction setDisableActions:YES];
  NSUInteger i = 0;
  for (const Sheet &s : list) {
    if (s.w <= 0 || s.h <= 0) continue;
    if (i == root.sublayers.count) [root addSublayer:[CALayer layer]];
    CALayer *layer = root.sublayers[i++];
    if ([[layer valueForKey:@"sheetVersion"] unsignedLongLongValue] != s.version) {
      NSData *data = [NSData dataWithBytes:s.px.data() length:s.px.size() * sizeof(uint32_t)];
      CGDataProviderRef provider = CGDataProviderCreateWithCFData((__bridge CFDataRef)data);
      CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
      CGImageRef image = CGImageCreate(s.w, s.h, 8, 32, s.w * 4, space,
          CGBitmapInfo(kCGBitmapByteOrder32Little) | CGBitmapInfo(kCGImageAlphaPremultipliedFirst), provider, nullptr, false, kCGRenderingIntentDefault);
      layer.contents = (__bridge id)image;
      CGImageRelease(image);
      CGColorSpaceRelease(space);
      CGDataProviderRelease(provider);
      [layer setValue:@(s.version) forKey:@"sheetVersion"];
    }
    layer.contentsScale = scale;
    layer.frame = CGRectMake(s.x / scale, root.geometryFlipped ? s.y / scale : root.bounds.size.height - (s.y + s.h) / scale, s.w / scale, s.h / scale);
  }
  while (root.sublayers.count > i) [root.sublayers.lastObject removeFromSuperlayer];
  [CATransaction commit];
}
}
