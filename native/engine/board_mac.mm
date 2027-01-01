// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac's clipboard: NSPasteboard, watched as Pasteboard.swift does (its counter, four times a second), and pictures
// as Electron and shared/clipimage.js have them (pngOf, sigOf, the 40 high preview).
#include "apart.h"
#include "crypto.h"
#include "js.h"
#import <Cocoa/Cocoa.h>
#include <cmath>

namespace td {
namespace {

constexpr int kTick = 250, kRemote = 3000; // ms

NSPasteboard *board() { // tests: another one each, as two engines on one Mac have only one
  static NSString *const name = [] { const char *s = getenv("TWINDESK_PASTEBOARD"); return s && *s ? @(s) : nil; }();
  return name ? [NSPasteboard pasteboardWithName:name] : NSPasteboard.generalPasteboard;
}

template <class T> struct Held { // a CoreFoundation thing, let go by itself
  T t = nullptr;
  explicit Held(T x = nullptr) : t(x) {}
  Held(Held &&o) : t(std::exchange(o.t, nullptr)) {}
  Held &operator=(Held &&o) { return std::swap(t, o.t), *this; }
  ~Held() { if (t) CFRelease(t); }
  operator T() const { return t; }
};
using Image = Held<CGImageRef>;

// Drawn anew: 8 bits a colour, sRGB, and nothing of what the file said beside its pixels.
Held<CGContextRef> draw(CGImageRef i, size_t w, size_t h) {
  const Held<CGColorSpaceRef> rgb(CGColorSpaceCreateWithName(kCGColorSpaceSRGB));
  Held<CGContextRef> c(CGBitmapContextCreate(nullptr, w, h, 8, w * 4, rgb, uint32_t(kCGImageAlphaPremultipliedFirst) | uint32_t(kCGBitmapByteOrder32Little)));
  if (!c) return c;
  CGContextSetInterpolationQuality(c, kCGInterpolationHigh);
  CGContextDrawImage(c, CGRectMake(0, 0, w, h), i);
  return c;
}
Image sized(CGImageRef i, size_t w, size_t h) {
  const auto c = draw(i, w, h);
  return Image(c ? CGBitmapContextCreateImage(c) : nullptr);
}

Image opened(NSData *d) {
  if (!d.length) return Image();
  const Held<CGImageSourceRef> s(CGImageSourceCreateWithData((__bridge CFDataRef)d, nullptr));
  if (!s || CGImageSourceGetStatus(s) != kCGImageStatusComplete) return Image();
  const Image i(CGImageSourceCreateImageAtIndex(s, 0, nullptr));
  return i ? sized(i, CGImageGetWidth(i), CGImageGetHeight(i)) : Image();
}

std::string png(CGImageRef i) {
  NSMutableData *out = [NSMutableData data];
  const Held<CGImageDestinationRef> d(CGImageDestinationCreateWithData((__bridge CFMutableDataRef)out, CFSTR("public.png"), 1, nullptr));
  if (!d) return "";
  CGImageDestinationAddImage(d, i, nullptr);
  return CGImageDestinationFinalize(d) ? std::string(static_cast<const char *>(out.bytes), out.length) : "";
}

std::string look(CGImageRef i) { // sigOf
  const auto c = draw(i, 16, 16);
  if (!c) return "";
  std::string q(static_cast<const char *>(CGBitmapContextGetData(c)), 16 * 16 * 4);
  for (char &x : q) x = char(uint8_t(x) >> 4);
  return std::to_string(CGImageGetWidth(i)) + "x" + std::to_string(CGImageGetHeight(i)) + ":" + sha256Hex(q).substr(0, 16);
}

std::string little(CGImageRef i) {
  const double w = double(CGImageGetWidth(i)), h = double(CGImageGetHeight(i));
  const Image s = sized(i, size_t(std::max(1.0, std::floor(40 * w / h))), 40);
  return s ? "data:image/png;base64," + js::base64(png(s)) : "";
}

class MacBoard final : public Board {
public:
  MacBoard(Loop &l, std::function<void(const Clip::Copy &)> copied) : loop_(l), copied_(std::move(copied)) {}
  ~MacBoard() override {
    watch(false);
    std::lock_guard<std::mutex> g(away_->lock);
    away_->loop = nullptr;
  }

  void text(std::function<void(std::optional<std::string>)> fn) override {
    @autoreleasepool { fn(read()); }
  }
  void formats(std::function<void(std::vector<std::string>)> fn) override {
    std::vector<std::string> l;
    @autoreleasepool {
      for (NSString *t in board().types) l.push_back([t isEqualToString:NSPasteboardTypePNG] || [t isEqualToString:NSPasteboardTypeTIFF] ? "image/png" : t.UTF8String ?: "");
    }
    fn(l);
  }
  void files(std::function<void(bool)> fn) override {
    bool some = false;
    @autoreleasepool { some = [board() readObjectsForClasses:@[ NSURL.class ] options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}].count; }
    fn(some);
  }
  void info(std::function<void(Info)> fn) override {
    Info i;
    @autoreleasepool { i = now(); }
    fn(i);
  }
  void picture(std::function<void(Look)> fn) override {
    Look p;
    @autoreleasepool {
      NSPasteboard *b = board();
      const NSInteger count = b.changeCount;
      if (look_ && count == looked_) return fn(look_); // the same as last time
      NSPasteboardType t = [b availableTypeFromArray:@[ NSPasteboardTypePNG, NSPasteboardTypeTIFF ]];
      Image i = t ? opened([b dataForType:t]) : Image();
      if (i) {
        const std::string how = look(i), thumb = little(i);
        std::string s = png(i);
        for (int n = 0; s.size() > clip::kMaxPicture && n < 5; n++) { // pngOf
          const double k = std::sqrt(double(clip::kMaxPicture) / double(s.size())) * 0.9, w = double(CGImageGetWidth(i)), h = double(CGImageGetHeight(i));
          const double nw = std::max(1.0, std::round(w * k));
          Image less = sized(i, size_t(nw), size_t(std::max(1.0, std::floor(nw * h / w))));
          if (!less) break;
          i = std::move(less), s = png(i);
        }
        p = std::make_shared<const Picture>(Picture{s.size() > clip::kMaxPicture ? "" : std::move(s), double(CGImageGetWidth(i)), double(CGImageGetHeight(i)), how, thumb});
      }
      look_ = p, looked_ = count;
    }
    fn(p);
  }

  void putText(const std::string &s, std::function<void(bool)> fn) override {
    bool ok = false;
    @autoreleasepool {
      NSString *t = [[NSString alloc] initWithBytes:s.data() length:s.size() encoding:NSUTF8StringEncoding];
      NSPasteboard *b = board();
      if (t) [b clearContents], ok = [b setString:t forType:NSPasteboardTypeString];
    }
    fn(ok);
  }
  void putFiles(const std::string &s, std::function<void(bool)> fn) override {
    bool ok = false;
    @autoreleasepool {
      NSString *list = [[NSString alloc] initWithBytes:s.data() length:s.size() encoding:NSUTF8StringEncoding];
      NSMutableArray<NSURL *> *files = [NSMutableArray array];
      for (NSString *line in [list componentsSeparatedByString:@"\r\n"]) {
        if (!line.length) continue;
        NSURL *url = [NSURL URLWithString:line];
        if (![line hasPrefix:@"file:///"] || !url.isFileURL || !url.path.length) {
          [files removeAllObjects];
          break;
        }
        [files addObject:url];
      }
      if (files.count) {
        NSPasteboard *b = board();
        [b clearContents];
        ok = [b writeObjects:files];
      }
    }
    fn(ok);
  }
  void putPicture(Look p, std::function<void(bool)> fn) override {
    bool ok = false;
    @autoreleasepool {
      NSPasteboard *b = board();
      if (p && !p->png.empty()) [b clearContents], ok = [b setData:[NSData dataWithBytes:p->png.data() length:p->png.size()] forType:NSPasteboardTypePNG];
    }
    fn(ok);
  }
  void decode(Bytes s, std::function<void(Look)> fn) override {
    Look p;
    @autoreleasepool {
      const Image i = opened([NSData dataWithBytes:s->data() length:s->size()]);
      if (i) p = std::make_shared<const Picture>(Picture{png(i), double(CGImageGetWidth(i)), double(CGImageGetHeight(i)), look(i), little(i)});
    }
    fn(p);
  }

  void watch(bool on) override {
    loop_.cancel(std::exchange(tick_, 0));
    last_ = seen_ = -1, first_ = true;
    if (on) tick_ = loop_.after(1, [this] { check(); });
  }
  // Read off this thread too: another Apple device has to send it first (#364).
  void remoteText(std::function<void(std::optional<std::string>)> fn) override {
    const auto once = std::make_shared<std::function<void(std::optional<std::string>)>>(std::move(fn));
    const auto answer = [once](std::optional<std::string> t) {
      if (const auto f = std::exchange(*once, nullptr)) f(std::move(t));
    };
    loop_.after(kRemote, [answer] { answer({}); });
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), [away = away_, answer] {
      std::optional<std::string> t;
      @autoreleasepool { t = read(); }
      std::lock_guard<std::mutex> g(away->lock);
      if (away->loop) away->loop->post([answer, t] { answer(t); });
    });
  }

private:
  struct Away { // what a read still under way may hold on to
    std::mutex lock;
    Loop *loop;
  };

  static std::string read() {
    NSData *d = [[board() stringForType:NSPasteboardTypeString] dataUsingEncoding:NSUTF8StringEncoding allowLossyConversion:YES];
    return d ? std::string(static_cast<const char *>(d.bytes), d.length) : "";
  }
  static Info now() {
    static NSSet *const secret = [NSSet setWithObjects:@"org.nspasteboard.ConcealedType", @"org.nspasteboard.TransientType",
                                                       @"org.nspasteboard.AutoGeneratedType", @"com.agilebits.onepassword", nil];
    NSSet *types = [NSSet setWithArray:board().types ?: @[]];
    return {bool([types intersectsSet:secret]), bool([types containsObject:@"com.apple.is-remote-clipboard"])};
  }
  // A program writes an item in several steps: it's told once the count is the same on two looks.
  void check() {
    tick_ = loop_.after(kTick, [this] { check(); });
    std::optional<Clip::Copy> copy;
    @autoreleasepool {
      const NSInteger count = board().changeCount, seen = std::exchange(seen_, count);
      if (count == last_ || (count != seen && last_ != -1)) return;
      last_ = count;
      const Info i = now();
      copy = Clip::Copy{i.concealed, i.remote, std::exchange(first_, false)};
    }
    copied_(*copy);
  }

  Loop &loop_;
  std::function<void(const Clip::Copy &)> copied_;
  std::shared_ptr<Away> away_ = std::shared_ptr<Away>(new Away{{}, &loop_});
  int tick_ = 0;
  NSInteger last_ = -1, seen_ = -1; // the count told of; the one on the last look
  bool first_ = true;
  Look look_; // the last picture read, and the count then
  NSInteger looked_ = -1;
};

} // namespace

std::unique_ptr<Board> systemBoard(Loop &loop, std::function<void(const Clip::Copy &)> copied, std::function<void(std::string)> log) {
  return std::make_unique<Apart>(loop, std::move(copied), std::move(log), [](Loop &l, const Apart::Copied &told, const Apart::Log &) { return std::make_unique<MacBoard>(l, told); });
}

} // namespace td
