// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#import <Cocoa/Cocoa.h>
#import <CoreText/CoreText.h>
#include "../overlay.h"
#include <cmath>

namespace td {
namespace {
struct CoreFonts final : Fonts {
  Ink text(const std::string &s, double px, double line, bool mono, int most, bool one) override {
    @autoreleasepool {
      NSFont *font = mono ? [NSFont monospacedSystemFontOfSize:px weight:NSFontWeightRegular] : [NSFont systemFontOfSize:px];
      NSDictionary *attrs = @{NSFontAttributeName:font, NSForegroundColorAttributeName:NSColor.whiteColor};
      NSString *str = @(s.c_str()) ?: @"";
      NSMutableArray *lines = [NSMutableArray array];
      double width = 1;
      for (NSString *part in [str componentsSeparatedByString:@"\n"]) {
        NSAttributedString *a = [[NSAttributedString alloc] initWithString:part attributes:attrs];
        CTTypesetterRef t = CTTypesetterCreateWithAttributedString((__bridge CFAttributedStringRef)a);
        CFIndex start = 0, end = part.length;
        do {
          CFIndex n = end - start;
          if (!one && most > 0 && n) {
            n = CTTypesetterSuggestLineBreak(t, start, most);
            if (!n) n = [part rangeOfComposedCharacterSequenceAtIndex:start].length;
          }
          CTLineRef row = CTTypesetterCreateLine(t, CFRangeMake(start, n));
          if (one && most > 0 && CTLineGetTypographicBounds(row, nullptr, nullptr, nullptr) > most) {
            NSAttributedString *dots = [[NSAttributedString alloc] initWithString:@"…" attributes:attrs];
            CTLineRef token = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)dots);
            CTLineRef cut = CTLineCreateTruncatedLine(row, most, kCTLineTruncationEnd, token);
            CFRelease(row);
            row = cut ?: token;
            if (cut) CFRelease(token);
          }
          width = std::max(width, CTLineGetTypographicBounds(row, nullptr, nullptr, nullptr));
          [lines addObject:CFBridgingRelease(row)];
          start += n;
        } while (start < end);
        CFRelease(t);
        if (one) break;
      }
      const int each = std::max(1, int(std::round(px * line)));
      Ink ink;
      ink.w = int(std::ceil(width)), ink.h = each * int(lines.count);
      if (most > 0) ink.w = std::min(ink.w, most);
      if (size_t(ink.w) * ink.h > 16777216) return {};
      ink.a.resize(size_t(ink.w) * ink.h);
      CGContextRef c = CGBitmapContextCreate(ink.a.data(), ink.w, ink.h, 8, ink.w, nullptr, kCGImageAlphaOnly);
      if (!c) return {};
      double y = ink.h - (each + font.ascender + font.descender) / 2;
      for (id item in lines) {
        CTLineRef row = (__bridge CTLineRef)item;
        CGContextSetTextPosition(c, mono ? 0 : CTLineGetPenOffsetForFlush(row, 0.5, ink.w), std::round(y));
        CTLineDraw(row, c);
        y -= each;
      }
      CGContextRelease(c);
      return ink;
    }
  }
};
}
std::unique_ptr<Fonts> Fonts::make() { return std::make_unique<CoreFonts>(); }
} // namespace td
