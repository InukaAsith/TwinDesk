#!/bin/bash
# TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
# Inside TwinDesk's programs on a Mac, in the menu bar: who asked for the memory they have.   look.sh <TwinDesk.app>
APP=$1; D=$(mktemp -d); export MACSHARE_PROFILE=$D/data; mkdir -p "$MACSHARE_PROFILE"
foot() { sudo footprint -p $1 2>/dev/null | awk '/Footprint:/{print; exit}'; }
cat > $D/floor.m <<'M'
#import <Cocoa/Cocoa.h>
int main(int c, char **v) { @autoreleasepool { NSString *k = @(v[1]);
  if ([k isEqual:@"cf"]) { CFRunLoopAddTimer(CFRunLoopGetMain(), CFRunLoopTimerCreateWithHandler(0, 1e9, 1e9, 0, 0, ^(CFRunLoopTimerRef t) {}), kCFRunLoopCommonModes); CFRunLoopRun(); }
  [NSApplication sharedApplication]; [NSApp setActivationPolicy:[k isEqual:@"none"] ? NSApplicationActivationPolicyProhibited : NSApplicationActivationPolicyAccessory];
  static NSStatusItem *s; if ([k isEqual:@"tray"]) { s = [NSStatusBar.systemStatusBar statusItemWithLength:-1]; s.button.title = @"x"; }
  [NSApp run]; } }
M
clang -O2 -fobjc-arc -framework Cocoa $D/floor.m -o $D/floor
clang -O2 -fobjc-arc -framework Cocoa -framework WebKit $D/floor.m -o $D/floorweb -Wl,-needed_framework,WebKit
for k in cf none accessory tray; do $D/floor $k & p=$!; sleep 4; echo "floor $k: $(foot $p)"; kill $p; done
$D/floorweb tray & p=$!; sleep 4; echo "floor tray with WebKit linked: $(foot $p)"; kill $p
cat > $D/sel.m <<'M'
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
int main() { for (Class k in @[WKProcessPool.class, object_getClass(WKProcessPool.class), WKWebsiteDataStore.class, WKWebView.class]) { unsigned n; Method *m = class_copyMethodList(k, &n); for (unsigned i = 0; i < n; i++) { NSString *s = NSStringFromSelector(method_getName(m[i])); if ([s rangeOfString:@"gpu|terminat|kill|networkProcess|prewarm|cache" options:NSRegularExpressionSearch | NSCaseInsensitiveSearch].location != NSNotFound) printf("%s %s\n", class_getName(k), s.UTF8String); } } }
M
clang -framework WebKit -framework Foundation $D/sel.m -o $D/sel && $D/sel
B="$APP/Contents/MacOS/TwinDesk"
MallocStackLogging=1 "$B" --hidden > $D/log 2>&1 & main=$!
sleep 25
for p in $(pgrep -f "$APP/Contents"); do
  n=$(ps -o comm= -p $p | sed 's|.*/||'); echo "######## $n $p $(foot $p)"; [ "$n" = "$last" ] && continue; last=$n
  sudo vmmap -summary $p 2>/dev/null | sed -n '/^REGION TYPE/,$p' | head -60
  echo "-- by what it is"; sudo heap -s $p 2>/dev/null | sed -n '/COUNT/,$p' | head -25
  echo "-- by who asked"; sudo malloc_history $p -allBySize 2>/dev/null | grep -E '^[0-9]+ calls? for' | head -45 | cut -c1-1500
done
kill $main; sleep 3
"$B" --hidden > $D/log 2>&1 & main=$!; sleep 12; "$B" > /dev/null 2>&1 & sleep 20
osascript -e 'tell application "System Events" to tell (first process whose unix id is '$main') to click (first button of window 1 whose subrole is "AXCloseButton")' >/dev/null 2>&1
sleep 20; echo "######## after its window: $(foot $main)"; sudo footprint -p $main | sed -n '/Dirty/,$p' | head -24
g=$(pgrep -f com.apple.WebKit.GPU); echo "GPU $g $(foot $g)"; kill -TERM $g; sleep 3; echo "GPU after: $(pgrep -f com.apple.WebKit.GPU)"; "$B" > /dev/null 2>&1 & sleep 12; screencapture -x look-again.png; pgrep -lf com.apple.WebKit
kill $main; sleep 2; tail -5 $D/log
