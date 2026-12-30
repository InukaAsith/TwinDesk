// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdscreen's main thread and the monitors, on a Mac.
#import <Cocoa/Cocoa.h>
#include "../screen.h"
#include <unistd.h>

namespace td {

void prepareProgram() {
  [NSApplication sharedApplication];
  NSApp.activationPolicy = NSApplicationActivationPolicyAccessory;
}

std::vector<Monitor> monitors() {
  std::vector<Monitor> out;
  @autoreleasepool {
    for (NSScreen *s in NSScreen.screens) { // the main one first
      const CGDirectDisplayID id = [s.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
      const CGRect r = CGDisplayBounds(id);
      Monitor m;
      m.id = std::to_string(id), m.label = s.localizedName.UTF8String ?: "";
      m.x = r.origin.x, m.y = r.origin.y, m.w = r.size.width, m.h = r.size.height;
      m.scale = s.backingScaleFactor, m.hz = double(s.maximumFramesPerSecond), m.internal = CGDisplayIsBuiltin(id);
      out.push_back(m);
    }
  }
  return out;
}

void runProgram(std::function<void(const std::string &)> line, std::function<void()> tick, const std::function<bool()> &end) {
  @autoreleasepool {
    __block std::string got;
    __block bool over = false;
    dispatch_source_t in = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, 0, 0, dispatch_get_main_queue());
    dispatch_source_set_event_handler(in, ^{
      char b[4096];
      const ssize_t n = read(0, b, sizeof b);
      if (n <= 0) return void(over = true);
      got.append(b, size_t(n));
      for (size_t e; (e = got.find('\n')) != std::string::npos && !end(); got.erase(0, e + 1)) line(got.substr(0, e));
      if (got.size() > 65536) over = true;
    });
    dispatch_resume(in);
    [NSApp finishLaunching];
    uint64_t next = 0;
    while (!over && !end()) {
      @autoreleasepool {
        if (clockUs() >= next) tick(), next = clockUs() + 100000;
        NSEvent *e = [NSApp nextEventMatchingMask:NSEventMaskAny untilDate:[NSDate dateWithTimeIntervalSinceNow:0.05] inMode:NSDefaultRunLoopMode dequeue:YES];
        if (e) [NSApp sendEvent:e];
      }
    }
    dispatch_source_cancel(in);
  }
}

} // namespace td
