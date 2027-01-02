// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "window.h"
#include "keys.h"
#import <AVFoundation/AVFoundation.h>
#import <Carbon/Carbon.h>
#include <CommonCrypto/CommonDigest.h>
#import <IOKit/ps/IOPowerSources.h>
#import <IOKit/pwr_mgt/IOPMLib.h>
#import <QuickLookThumbnailing/QuickLookThumbnailing.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <ServiceManagement/ServiceManagement.h>
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>
#import <UserNotifications/UserNotifications.h>
#include <dlfcn.h>
#include <libproc.h>
#include <mach/mach_time.h>
#include <sys/file.h>
#include <sys/un.h>

using td::Json;

// Which item of a menu was chosen: its number goes to what the menu is for.
@interface TDPick : NSObject
@property(copy) void (^said)(int);
- (void)chosen:(NSMenuItem *)i;
@end
@implementation TDPick
- (void)chosen:(NSMenuItem *)i { self.said(int(i.tag)); }
@end

// Over the menu bar's button, as Electron's: a click is told also when it opens the menu.
@interface TDTray : NSView
@property(copy) void (^said)(const char *);
@property(weak) NSStatusItem *item;
@end
@implementation TDTray
- (void)clicked:(NSEvent *)e { self.said(e.clickCount == 2 ? "double-click" : "click"); }
- (void)mouseDown:(NSEvent *)e {
  if (self.item.menu.numberOfItems) [self clicked:e], [super mouseDown:e]; // the button behind opens it
  else [self.item.button highlight:YES];
}
- (void)mouseUp:(NSEvent *)e { [self.item.button highlight:NO], [self clicked:e]; }
- (void)rightMouseDown:(NSEvent *)e {
  self.said("right-click");
  if (self.item.menu.numberOfItems) [super mouseDown:e];
}
@end

@interface TDNotes : NSObject <UNUserNotificationCenterDelegate>
@property(copy) void (^said)(NSString *id, Json m);
@end
@implementation TDNotes
- (void)userNotificationCenter:(UNUserNotificationCenter *)c willPresentNotification:(UNNotification *)n withCompletionHandler:(void (^)(UNNotificationPresentationOptions))say {
  say(UNNotificationPresentationOptionBanner | UNNotificationPresentationOptionList | UNNotificationPresentationOptionSound); // also while TwinDesk is in front
}
- (void)userNotificationCenter:(UNUserNotificationCenter *)c didReceiveNotificationResponse:(UNNotificationResponse *)r withCompletionHandler:(void (^)(void))done {
  NSString *a = r.actionIdentifier;
  Json m;
  if ([a isEqualToString:UNNotificationDefaultActionIdentifier]) m = Json{{"what", "click"}};
  else if ([a isEqualToString:UNNotificationDismissActionIdentifier]) m = Json{{"what", "close"}};
  else if ([r isKindOfClass:UNTextInputNotificationResponse.class]) m = Json{{"what", "reply"}, {"text", td::str(static_cast<UNTextInputNotificationResponse *>(r).userText)}};
  else m = Json{{"what", "action"}, {"index", atoi(td::str(a).c_str() + 1)}};
  self.said(r.notification.request.identifier, m);
  done();
}
@end

namespace td {

NSData *un64(const std::string &s) { return s.empty() ? nil : [[NSData alloc] initWithBase64EncodedString:ns(s) options:NSDataBase64DecodingIgnoreUnknownCharacters]; }
std::string to64(NSData *d) { return d.length ? str([d base64EncodedStringWithOptions:0]) : ""; }

namespace {

// Core Foundation's things, given back when they go out of scope.
template <class T> struct CF {
  T v = nullptr;
  CF(T x = nullptr) : v(x) {}
  CF(CF &&o) : v(o.v) { o.v = nullptr; }
  CF &operator=(CF &&o) { return std::swap(v, o.v), *this; }
  ~CF() { if (v) CFRelease(v); }
  explicit operator bool() const { return v; }
};
using Image = CF<CGImageRef>;
using Shots = std::vector<std::shared_ptr<Image>>;

Image decoded(NSData *d) {
  if (!d.length) return {};
  const CF<CGImageSourceRef> s(CGImageSourceCreateWithData((__bridge CFDataRef)d, nullptr));
  return s ? CGImageSourceCreateImageAtIndex(s.v, 0, nullptr) : nullptr;
}
NSData *encoded(CGImageRef i, UTType *type, int quality = 0) {
  NSMutableData *d = [NSMutableData data];
  const CF<CGImageDestinationRef> to(CGImageDestinationCreateWithData((__bridge CFMutableDataRef)d, (__bridge CFStringRef)type.identifier, 1, nullptr));
  if (!to) return nil;
  CGImageDestinationAddImage(to.v, i, quality ? (__bridge CFDictionaryRef) @{(__bridge NSString *)kCGImageDestinationLossyCompressionQuality : @(std::clamp(quality, 1, 100) / 100.0)} : nullptr);
  return CGImageDestinationFinalize(to.v) ? d : nil;
}
NSData *png(CGImageRef i) { return i ? encoded(i, UTTypePNG) : nil; }

// Somewhere to draw it with its own colours, so none change on the way.
CF<CGContextRef> canvas(CGImageRef like, size_t w, size_t h) {
  const CF<CGColorSpaceRef> srgb(CGColorSpaceCreateWithName(kCGColorSpaceSRGB));
  CGColorSpaceRef own = CGImageGetColorSpace(like);
  if (!own || CGColorSpaceGetModel(own) != kCGColorSpaceModelRGB || !CGColorSpaceSupportsOutput(own)) own = srgb.v;
  return CGBitmapContextCreate(nullptr, w, h, 8, w * 4, own, uint32_t(kCGImageAlphaPremultipliedFirst) | uint32_t(kCGBitmapByteOrder32Little));
}

// It never keeps the bytes of a picture longer than it takes to answer.
Json image(const Json &m, CGImageRef shot = nullptr) {
  Image p;
  if (shot) p = CGImageRetain(shot);
  else if (m["raw"]) {
    NSData *b = un64(m["raw"].s());
    const int w = m["w"].i(), h = m["h"].i();
    if (w < 1 || h < 1 || b.length < size_t(w) * size_t(h) * 4) return {};
    const CF<CGColorSpaceRef> srgb(CGColorSpaceCreateWithName(kCGColorSpaceSRGB));
    const CF<CGDataProviderRef> from(CGDataProviderCreateWithCFData((__bridge CFDataRef)b));
    p = CGImageCreate(size_t(w), size_t(h), 8, 32, size_t(w) * 4, srgb.v, uint32_t(kCGImageAlphaFirst) | uint32_t(kCGBitmapByteOrder32Little), from.v, nullptr, false, kCGRenderingIntentDefault);
  } else p = decoded(m["path"] ? [NSData dataWithContentsOfFile:ns(m["path"].s())] : un64(m["data"].s()));
  if (!p) return {};
  for (const Json &o : m["ops"].list()) {
    if (const Json &r = o["resize"]) {
      const int w = r.at(0).i(), h = r.at(1).i();
      if (w < 1 || h < 1) return {};
      const auto c = canvas(p.v, size_t(w), size_t(h));
      if (!c) return {};
      CGContextSetInterpolationQuality(c.v, kCGInterpolationHigh);
      CGContextDrawImage(c.v, CGRectMake(0, 0, w, h), p.v);
      p = CGBitmapContextCreateImage(c.v);
    } else if (const Json &c = o["crop"]) {
      const int x = c.at(0).i(), y = c.at(1).i(), w = std::min(int(CGImageGetWidth(p.v)) - x, c.at(2).i()), h = std::min(int(CGImageGetHeight(p.v)) - y, c.at(3).i());
      if (x < 0 || y < 0 || w < 1 || h < 1) return {};
      p = CGImageCreateWithImageInRect(p.v, CGRectMake(x, y, w, h));
    }
    if (!p) return {};
  }
  const size_t w = CGImageGetWidth(p.v), h = CGImageGetHeight(p.v);
  const std::string &out = m["out"].s();
  if (out == "size") return {{"w", w}, {"h", h}};
  if (out == "png") return to64(png(p.v));
  if (out == "jpeg") return to64(encoded(p.v, UTTypeJPEG, m["quality"].i(80)));
  const auto c = canvas(p.v, w, h);
  if (!c) return {};
  CGContextSetBlendMode(c.v, kCGBlendModeCopy);
  CGContextDrawImage(c.v, CGRectMake(0, 0, double(w), double(h)), p.v);
  auto *b = static_cast<uint8_t *>(CGBitmapContextGetData(c.v));
  for (size_t k = 0; k < w * h; k++, b += 4) // the colours as they are, not dimmed by what shines through
    if (b[3] && b[3] < 255) for (int n = 0; n < 3; n++) b[n] = uint8_t(std::min(255, (b[n] * 255 + b[3] / 2) / b[3]));
  return to64([NSData dataWithBytesNoCopy:CGBitmapContextGetData(c.v) length:w * h * 4 freeWhenDone:NO]);
}

NSData *drawn(NSImage *i, int w, int h) { // a system's icon at a size, as a PNG
  NSRect r = NSMakeRect(0, 0, w, h);
  CGImageRef c = [i CGImageForProposedRect:&r context:nil hints:nil];
  if (!c) return nil;
  const auto to = canvas(c, size_t(w), size_t(h));
  if (!to) return nil;
  CGContextSetInterpolationQuality(to.v, kCGInterpolationHigh);
  CGContextDrawImage(to.v, CGRectMake(0, 0, w, h), c);
  const Image small(CGBitmapContextCreateImage(to.v));
  return png(small.v);
}

// ---- keys by Electron's names: "CmdOrCtrl+Shift+K" ----

struct Accelerator {
  bool cmd = false, ctrl = false, alt = false, shift = false;
  std::string key; // by KeyboardEvent.code
  bool ok = false;
};
Accelerator accelerator(const std::string &s) {
  Accelerator a;
  static const std::map<std::string, std::string> names{
      {"space", "Space"}, {"tab", "Tab"}, {"backspace", "Backspace"}, {"delete", "Delete"}, {"insert", "Insert"}, {"return", "Enter"}, {"enter", "Enter"}, {"up", "ArrowUp"}, {"down", "ArrowDown"}, {"left", "ArrowLeft"}, {"right", "ArrowRight"},
      {"home", "Home"}, {"end", "End"}, {"pageup", "PageUp"}, {"pagedown", "PageDown"}, {"escape", "Escape"}, {"esc", "Escape"}, {"plus", "Equal"}, {"capslock", "CapsLock"}, {"numlock", "NumLock"}, {"volumeup", "AudioVolumeUp"},
      {"volumedown", "AudioVolumeDown"}, {"volumemute", "AudioVolumeMute"}, {"numdec", "NumpadDecimal"}, {"numadd", "NumpadAdd"}, {"numsub", "NumpadSubtract"}, {"nummult", "NumpadMultiply"}, {"numdiv", "NumpadDivide"},
      {"=", "Equal"}, {"-", "Minus"}, {"[", "BracketLeft"}, {"]", "BracketRight"}, {"\\", "Backslash"}, {";", "Semicolon"}, {"'", "Quote"}, {",", "Comma"}, {".", "Period"}, {"/", "Slash"}, {"`", "Backquote"}};
  static const std::map<std::string, std::string> shifted{{"!", "Digit1"}, {"@", "Digit2"}, {"#", "Digit3"}, {"$", "Digit4"}, {"%", "Digit5"}, {"^", "Digit6"}, {"&", "Digit7"}, {"*", "Digit8"}, {"(", "Digit9"}, {")", "Digit0"},
                                                          {"_", "Minus"}, {"{", "BracketLeft"}, {"}", "BracketRight"}, {"|", "Backslash"}, {":", "Semicolon"}, {"\"", "Quote"}, {"<", "Comma"}, {">", "Period"}, {"?", "Slash"}, {"~", "Backquote"}};
  size_t at = 0;
  while (at <= s.size()) {
    size_t end = s.find('+', at);
    if (end == std::string::npos) end = s.size();
    std::string k = s.substr(at, end - at);
    at = end + 1;
    for (char &c : k) c = char(tolower(uint8_t(c)));
    if (k == "cmd" || k == "command" || k == "super" || k == "meta" || k == "cmdorctrl" || k == "commandorcontrol") a.cmd = true;
    else if (k == "ctrl" || k == "control") a.ctrl = true;
    else if (k == "alt" || k == "option") a.alt = true;
    else if (k == "altgr") a.alt = a.ctrl = true;
    else if (k == "shift") a.shift = true;
    else if (k.empty() || !a.key.empty()) return a;
    else if (const auto n = names.find(k); n != names.end()) a.key = n->second, a.shift |= k == "plus";
    else if (const auto x = shifted.find(k); x != shifted.end()) a.key = x->second, a.shift = true;
    else if (k.size() == 1 && isalpha(uint8_t(k[0]))) a.key = std::string("Key") + char(toupper(uint8_t(k[0])));
    else if (k.size() == 1 && isdigit(uint8_t(k[0]))) a.key = "Digit" + k;
    else if (k.size() == 4 && k.rfind("num", 0) == 0 && isdigit(uint8_t(k[3]))) a.key = std::string("Numpad") + k[3];
    else if (k[0] == 'f' && k.size() <= 3 && atoi(&k[1]) >= 1 && atoi(&k[1]) <= 20) a.key = "F" + k.substr(1);
    else return a;
  }
  a.ok = !a.key.empty();
  return a;
}
int keyCode(const std::string &code) {
  for (const auto &x : macKeys()) if (code == x.second.code) return x.first;
  return -1;
}
void keyOf(NSMenuItem *i, const std::string &acc) { // a menu item's
  const Accelerator a = accelerator(acc);
  if (!a.ok) return;
  static const std::map<std::string, unichar> named{{"Space", ' '}, {"Tab", '\t'}, {"Backspace", 8}, {"Delete", NSDeleteFunctionKey}, {"Enter", '\r'}, {"ArrowUp", NSUpArrowFunctionKey}, {"ArrowDown", NSDownArrowFunctionKey}, {"ArrowLeft", NSLeftArrowFunctionKey},
                                                    {"ArrowRight", NSRightArrowFunctionKey}, {"Home", NSHomeFunctionKey}, {"End", NSEndFunctionKey}, {"PageUp", NSPageUpFunctionKey}, {"PageDown", NSPageDownFunctionKey}, {"Escape", 27}, {"Equal", '='},
                                                    {"Minus", '-'}, {"BracketLeft", '['}, {"BracketRight", ']'}, {"Backslash", '\\'}, {"Semicolon", ';'}, {"Quote", '\''}, {"Comma", ','}, {"Period", '.'}, {"Slash", '/'}, {"Backquote", '`'}};
  unichar c = 0;
  if (const auto n = named.find(a.key); n != named.end()) c = n->second;
  else if (a.key.rfind("Key", 0) == 0) c = unichar(tolower(uint8_t(a.key[3])));
  else if (a.key.rfind("Digit", 0) == 0) c = unichar(a.key[5]);
  else if (a.key[0] == 'F') c = unichar(NSF1FunctionKey + atoi(&a.key[1]) - 1);
  else return;
  i.keyEquivalent = [NSString stringWithCharacters:&c length:1];
  i.keyEquivalentModifierMask = (a.cmd ? NSEventModifierFlagCommand : 0) | (a.ctrl ? NSEventModifierFlagControl : 0) | (a.alt ? NSEventModifierFlagOption : 0) | (a.shift ? NSEventModifierFlagShift : 0);
}

// ---- menus ----

struct Role {
  SEL does;
  const char *key;
};
const Role *role(const std::string &r) { // what the Mac does itself; the rest is the engine's
  static const std::map<std::string, Role> all{
      {"copy", {@selector(copy:), "Cmd+C"}}, {"cut", {@selector(cut:), "Cmd+X"}}, {"paste", {@selector(paste:), "Cmd+V"}}, {"pasteAndMatchStyle", {NSSelectorFromString(@"pasteAsPlainText:"), "Cmd+Alt+Shift+V"}},
      {"selectAll", {@selector(selectAll:), "Cmd+A"}}, {"undo", {NSSelectorFromString(@"undo:"), "Cmd+Z"}}, {"redo", {NSSelectorFromString(@"redo:"), "Cmd+Shift+Z"}}, {"delete", {@selector(delete:), ""}},
      {"hide", {@selector(hide:), "Cmd+H"}}, {"hideOthers", {@selector(hideOtherApplications:), "Cmd+Alt+H"}}, {"unhide", {@selector(unhideAllApplications:), ""}}, {"minimize", {@selector(performMiniaturize:), "Cmd+M"}},
      {"close", {@selector(performClose:), "Cmd+W"}}, {"zoom", {@selector(performZoom:), ""}}, {"front", {@selector(arrangeInFront:), ""}}, {"about", {@selector(orderFrontStandardAboutPanel:), ""}},
      {"togglefullscreen", {@selector(toggleFullScreen:), "Ctrl+Cmd+F"}}};
  const auto x = all.find(r);
  return x == all.end() ? nullptr : &x->second;
}
NSMenu *menu(const Json &items, TDPick *pick, NSString *title = @"") {
  NSMenu *m = [[NSMenu alloc] initWithTitle:title];
  m.autoenablesItems = NO;
  for (const Json &i : items.list()) {
    const std::string &type = i["type"].s();
    if (type == "separator") {
      [m addItem:NSMenuItem.separatorItem];
      continue;
    }
    std::string label = i["label"].s(); // "&" marks a letter elsewhere; "&&" is one
    for (size_t at = 0; (at = label.find('&', at)) != std::string::npos; at++) if (at + 1 < label.size() && label[at + 1] != ' ') label.erase(at, 1);
    NSMenuItem *x = [[NSMenuItem alloc] initWithTitle:ns(label) action:nil keyEquivalent:@""];
    x.tag = i["id"].i();
    x.enabled = bool(i["enabled"]);
    x.state = i["checked"] ? NSControlStateValueOn : NSControlStateValueOff;
    if (NSImage *p = picture(i["icon"].s())) x.image = p;
    if (type == "submenu") {
      x.submenu = menu(i["items"], pick, x.title);
      if (i["role"].is("windowMenu")) NSApp.windowsMenu = x.submenu;
    } else {
      const Role *r = role(i["role"].s());
      if (r) x.action = r->does;
      else x.target = pick, x.action = @selector(chosen:);
      keyOf(x, i["key"] ? i["key"].s() : r ? r->key : i["role"].is("quit") ? "Cmd+Q" : "");
      if (i["hidden"]) x.hidden = YES, x.allowsKeyEquivalentWhenHidden = YES;
    }
    [m addItem:x];
  }
  return m;
}

struct Tray {
  NSStatusItem *item;
  TDTray *view;
  TDPick *pick;
};

NSPasteboardType kind(const std::string &f) { // a page's name for it, the Mac's
  static const std::map<std::string, NSPasteboardType> all{{"text/plain", NSPasteboardTypeString}, {"text/html", NSPasteboardTypeHTML}, {"text/rtf", NSPasteboardTypeRTF}, {"image/png", NSPasteboardTypePNG}, {"image/tiff", NSPasteboardTypeTIFF}};
  const auto x = all.find(f);
  return x == all.end() ? ns(f) : x->second;
}

bool bundled() { return NSBundle.mainBundle.bundleIdentifier && [NSBundle.mainBundle.bundlePath hasSuffix:@".app"]; }

} // namespace

NSImage *picture(const std::string &b) { // as many points as it has pixels, as Electron's
  const Image i = decoded(un64(b));
  return i ? [[NSImage alloc] initWithCGImage:i.v size:NSMakeSize(double(CGImageGetWidth(i.v)), double(CGImageGetHeight(i.v)))] : nil;
}

struct System::Data {
  Shell &shell;
  std::map<int, Tray> trays;
  TDNotes *notes = [TDNotes new];
  NSMutableSet<UNNotificationCategory *> *kinds = [NSMutableSet set];
  std::map<int, IOPMAssertionID> awake;
  std::map<std::string, std::pair<EventHotKeyRef, UInt32>> keys;
  EventHandlerRef hears = nullptr;
  UInt32 keyN = 0;
  NSMenu *popup = nil;
  NSSharingServicePicker *sharing = nil;
  TDPick *appPick = [TDPick new];
  NSMutableArray *watching = [NSMutableArray array]; // {centre, observer}
  CFRunLoopSourceRef power = nullptr;
  bool onBattery = false;
  int lock = -1, held = -1;
  std::string socketAt;
  dispatch_source_t second = nil;
  std::string shown, look;
  bool soon = false;
  std::shared_ptr<bool> alive = std::make_shared<bool>(true);
  Shots shots; // pictures of the displays, until off
  int shotN = 0;

  explicit Data(Shell &s) : shell(s) {}

  void event(Json m) { if (shell.engine) shell.event(std::move(m)); }
  // Work that may take a while, off the main thread; its answer goes from there. (A block keeps a copy of a value, not of a reference.)
  void away(const Json id, std::function<Json(std::string &why)> f) {
    Shell *s = &shell;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      @autoreleasepool {
        std::string why;
        const Json v = f(why);
        Shell::post([s, id, v, why] {
          if (!s->engine || !id) return;
          if (why.empty()) s->engine->result(id, v);
          else s->engine->failed(id, why);
        });
      }
    });
  }

  // ---- displays, theme ----

  // A picture of each display, kept for `image`. None without Screen Recording: who asks for that is the page's own matter.
  void shoot(const Json id) {
    const int n = ++shotN;
    shots.clear();
    Json none = Json::List{};
    std::vector<CGDirectDisplayID> ids;
    for (NSScreen *s in NSScreen.screens) ids.push_back([s.deviceDescription[@"NSScreenNumber"] unsignedIntValue]), none.push(Json{{"w", 0}, {"h", 0}});
    Shell *s = &shell;
    if (!CGPreflightScreenCaptureAccess()) {
      if (id && s->engine) s->engine->result(id, none);
      return;
    }
    const std::weak_ptr<bool> w = alive;
    const auto all = std::make_shared<Shots>(ids.size());
    void (^done)(void) = ^{
      Shell::post([this, s, w, n, id, all] {
        if (w.expired() || !s->engine) return;
        Json l = Json::List{};
        for (const auto &x : *all) l.push(Json{{"w", x ? int(CGImageGetWidth(x->v)) : 0}, {"h", x ? int(CGImageGetHeight(x->v)) : 0}});
        if (n == shotN) shots = *all;
        if (id) s->engine->result(id, l);
      });
    };
    if (@available(macOS 14.0, *)) {
      [SCShareableContent getShareableContentExcludingDesktopWindows:NO onScreenWindowsOnly:YES completionHandler:^(SCShareableContent *c, NSError *) {
        dispatch_group_t g = dispatch_group_create();
        for (SCDisplay *d in c.displays) {
          const auto at = std::find(ids.begin(), ids.end(), d.displayID);
          if (at == ids.end()) continue;
          const size_t k = size_t(at - ids.begin());
          SCContentFilter *f = [[SCContentFilter alloc] initWithDisplay:d excludingWindows:@[]];
          SCStreamConfiguration *how = [SCStreamConfiguration new];
          how.width = size_t(lround(NSWidth(f.contentRect) * f.pointPixelScale)), how.height = size_t(lround(NSHeight(f.contentRect) * f.pointPixelScale));
          how.showsCursor = NO;
          dispatch_group_enter(g);
          [SCScreenshotManager captureImageWithFilter:f configuration:how completionHandler:^(CGImageRef i, NSError *) {
            if (i) (*all)[k] = std::make_shared<Image>(CGImageRetain(i)); // each has its own place
            dispatch_group_leave(g);
          }];
        }
        dispatch_group_notify(g, dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), done);
      }];
      return;
    }
    // Before macOS 14. By its name: newer SDKs no longer have it.
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
      const auto take = reinterpret_cast<CGImageRef (*)(CGDirectDisplayID)>(dlsym(RTLD_DEFAULT, "CGDisplayCreateImage"));
      for (size_t k = 0; take && k < ids.size(); k++) if (CGImageRef i = take(ids[k])) (*all)[k] = std::make_shared<Image>(i);
      done();
    });
  }

  static Json displays() {
    Json all = Json::List{};
    const auto size = [](NSRect r) { return Json{{"width", lround(NSWidth(r))}, {"height", lround(NSHeight(r))}}; };
    bool first = true;
    for (NSScreen *s in NSScreen.screens) {
      const CGDirectDisplayID id = [s.deviceDescription[@"NSScreenNumber"] unsignedIntValue];
      const double scale = s.backingScaleFactor;
      const Json b = json(s.frame);
      double hz = 60;
      if (@available(macOS 12.0, *)) hz = double(s.maximumFramesPerSecond);
      all.push(Json{{"id", id}, {"label", str(s.localizedName)}, {"bounds", b}, {"workArea", json(s.visibleFrame)}, {"scaleFactor", scale}, {"rotation", lround(CGDisplayRotation(id))}, {"size", size(s.frame)}, {"workAreaSize", size(s.visibleFrame)},
                    {"native", Json{{"x", lround(b["x"].num() * scale)}, {"y", lround(b["y"].num() * scale)}, {"width", lround(b["width"].num() * scale)}, {"height", lround(b["height"].num() * scale)}}}, {"internal", bool(CGDisplayIsBuiltin(id))},
                    {"displayFrequency", hz}, {"primary", first}, {"touchSupport", "unavailable"}, {"monochrome", false}, {"colorDepth", int(NSBitsPerPixelFromDepth(s.depth))}, {"depthPerComponent", int(NSBitsPerSampleFromDepth(s.depth))},
                    {"colorSpace", str(s.colorSpace.localizedName)}, {"detected", true}});
      first = false;
    }
    return all;
  }
  void displaysChanged() {
    if (soon) return;
    soon = true;
    const std::weak_ptr<bool> w = alive;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 100 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{ // a change comes as several
      if (w.expired()) return;
      soon = false;
      const Json l = displays();
      if (l.list().empty()) return; // between two
      std::string t = l.text();
      if (t != shown) shown = std::move(t), event({{"e", "displays"}, {"list", l}});
    });
  }
  static Json theme() { // the Mac's own, whatever TwinDesk was told to look like
    NSColor *a = [NSColor.controlAccentColor colorUsingColorSpace:NSColorSpace.sRGBColorSpace];
    char s[16] = "";
    if (a) snprintf(s, sizeof s, "%02x%02x%02x%02x", int(a.redComponent * 255 + .5), int(a.greenComponent * 255 + .5), int(a.blueComponent * 255 + .5), int(a.alphaComponent * 255 + .5));
    NSString *style = [NSUserDefaults.standardUserDefaults persistentDomainForName:NSGlobalDomain][@"AppleInterfaceStyle"];
    return {{"dark", bool([style isEqual:@"Dark"])}, {"accent", s}};
  }
  void themed() {
    Json m = theme();
    std::string t = m.text();
    if (t == look) return;
    look = std::move(t);
    m.set("e", "theme");
    event(m);
  }

  // ---- the clipboard ----

  static Json clip(const Json &m) {
    NSPasteboard *p = NSPasteboard.generalPasteboard;
    const std::string &what = m["what"].s();
    if (what == "text") return str([p stringForType:NSPasteboardTypeString]);
    if (what == "html") return str([p stringForType:NSPasteboardTypeHTML]);
    if (what == "image") {
      if (NSData *d = [p dataForType:NSPasteboardTypePNG]) return to64(d);
      const Image i = decoded([p dataForType:NSPasteboardTypeTIFF]);
      return i ? Json(to64(png(i.v))) : Json();
    }
    if (what == "formats") {
      Json l = Json::List{};
      const auto add = [&](const std::string &s) { if (std::none_of(l.list().begin(), l.list().end(), [&](const Json &x) { return x.is(s); })) l.push(s); };
      for (NSString *t in p.types) {
        if ([t isEqualToString:NSPasteboardTypeString]) add("text/plain");
        else if ([t isEqualToString:NSPasteboardTypeHTML]) add("text/html");
        else if ([t isEqualToString:NSPasteboardTypeRTF]) add("text/rtf");
        else if ([t isEqualToString:NSPasteboardTypePNG] || [t isEqualToString:NSPasteboardTypeTIFF]) add("image/png");
        else if ([t isEqualToString:NSPasteboardTypeFileURL]) add("text/uri-list");
        add(str(t));
      }
      return l;
    }
    if (what == "data") {
      const std::string &f = m["format"].s();
      if (f == "text/uri-list") {
        std::string s;
        for (NSURL *u in [p readObjectsForClasses:@[ NSURL.class ] options:nil]) s += str(u.absoluteString) + "\r\n";
        return to64([NSData dataWithBytes:s.data() length:s.size()]);
      }
      return to64([p dataForType:kind(f)]);
    }
    if (what == "clear") return [p clearContents], Json();
    if (what != "write") return {};
    // Several kinds of the same thing at once.
    [p clearContents];
    if (m["text"].kind() == Json::String) [p setString:ns(m["text"].s()) forType:NSPasteboardTypeString];
    if (m["html"].kind() == Json::String) [p setString:ns(m["html"].s()) forType:NSPasteboardTypeHTML];
    if (NSData *d = un64(m["image"].s())) {
      [p setData:d forType:NSPasteboardTypePNG];
      if (const Image i = decoded(d)) [p setData:encoded(i.v, UTTypeTIFF) forType:NSPasteboardTypeTIFF]; // what older programs read
    }
    for (const Json &x : m["data"].list()) {
      NSData *d = un64(x.at(1).s());
      if (x.at(0).is("text/uri-list")) {
        NSMutableArray *l = [NSMutableArray array];
        for (NSString *s in [[[NSString alloc] initWithData:d ? d : NSData.data encoding:NSUTF8StringEncoding] componentsSeparatedByCharactersInSet:NSCharacterSet.newlineCharacterSet])
          if (NSURL *u = s.length ? [NSURL URLWithString:s] : nil) [l addObject:u];
        [p writeObjects:l];
      } else [p setData:d ? d : NSData.data forType:kind(x.at(0).s())];
    }
    return {};
  }

  // ---- notifications ----

  void noted(int id, Json m) { m.set("e", "note"), m.set("id", id), event(std::move(m)); }
  void note(const Json &m) {
    const int id = m["id"].i();
    if (!bundled()) return noted(id, {{"what", "failed"}, {"why", "not run from an app"}}); // the system knows programs by their .app
    UNUserNotificationCenter *c = UNUserNotificationCenter.currentNotificationCenter;
    if (!notes.said) {
      Data *self = this;
      const std::weak_ptr<bool> w = alive;
      notes.said = ^(NSString *n, Json what) {
        const int from = n.intValue;
        Shell::post([self, w, from, what] { if (!w.expired()) self->noted(from, what); });
      };
      c.delegate = notes;
    }
    UNMutableNotificationContent *n = [UNMutableNotificationContent new];
    n.title = ns(m["title"].s()), n.subtitle = ns(m["subtitle"].s()), n.body = ns(m["body"].s());
    if (!m["silent"]) n.sound = UNNotificationSound.defaultSound;
    // Its buttons are a kind of notification, told to the system before.
    NSMutableArray<UNNotificationAction *> *does = [NSMutableArray array];
    std::string name = "k";
    if (m["reply"]) [does addObject:[UNTextInputNotificationAction actionWithIdentifier:@"reply" title:@"Reply" options:0 textInputButtonTitle:@"Send" textInputPlaceholder:ns(m["reply"].s())]], name += "r" + m["reply"].s();
    int k = 0;
    for (const Json &a : m["actions"].list()) [does addObject:[UNNotificationAction actionWithIdentifier:[NSString stringWithFormat:@"a%d", k++] title:ns(a.s()) options:0]], name += "\n" + a.s();
    [kinds addObject:[UNNotificationCategory categoryWithIdentifier:ns(name) actions:does intentIdentifiers:@[] options:UNNotificationCategoryOptionCustomDismissAction]];
    [c setNotificationCategories:kinds];
    n.categoryIdentifier = ns(name);
    if (NSData *d = un64(m["icon"].s())) { // the system takes the file with it
      NSURL *at = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:[NSUUID.UUID.UUIDString stringByAppendingString:@".png"]]];
      if ([d writeToURL:at atomically:NO]) {
        if (UNNotificationAttachment *a = [UNNotificationAttachment attachmentWithIdentifier:@"icon" URL:at options:nil error:nil]) n.attachments = @[ a ];
        else [NSFileManager.defaultManager removeItemAtURL:at error:nil];
      }
    }
    UNNotificationRequest *r = [UNNotificationRequest requestWithIdentifier:[NSString stringWithFormat:@"%d", id] content:n trigger:nil];
    Data *self = this;
    const std::weak_ptr<bool> w = alive;
    const auto say = [self, w, id](NSError *e) {
      const std::string why = e ? str(e.localizedDescription) : "";
      Shell::post([self, w, id, why] {
        if (w.expired()) return;
        self->noted(id, why.empty() ? Json{{"what", "show"}} : Json{{"what", "failed"}, {"why", why}});
      });
    };
    [c requestAuthorizationWithOptions:UNAuthorizationOptionAlert | UNAuthorizationOptionSound | UNAuthorizationOptionBadge completionHandler:^(BOOL ok, NSError *e) {
      if (!ok) return say(e ? e : [NSError errorWithDomain:UNErrorDomain code:UNErrorCodeNotificationsNotAllowed userInfo:@{NSLocalizedDescriptionKey : @"Notifications are off for TwinDesk in System Settings"}]);
      [c addNotificationRequest:r withCompletionHandler:^(NSError *bad) { say(bad); }];
    }];
  }

  // ---- dialogs ----

  void dialog(const Json &m) {
    const bool save = m["kind"].is("save");
    bool folder = false, many = false, files = false, all = false, inside = false;
    for (const Json &p : m["props"].list()) folder |= p.is("openDirectory"), many |= p.is("multiSelections"), files |= p.is("openFile"), all |= p.is("showHiddenFiles"), inside |= p.is("treatPackageAsDirectory");
    NSSavePanel *p = save ? [NSSavePanel savePanel] : [NSOpenPanel openPanel];
    if (!save) {
      NSOpenPanel *o = static_cast<NSOpenPanel *>(p);
      o.canChooseDirectories = folder, o.canChooseFiles = files || !folder, o.allowsMultipleSelection = many;
    }
    p.canCreateDirectories = YES, p.showsHiddenFiles = all, p.treatsFilePackagesAsDirectories = inside;
    if (m["title"]) p.title = ns(m["title"].s());
    if (m["button"]) p.prompt = ns(m["button"].s());
    if (NSString *at = ns(m["at"].s()).stringByExpandingTildeInPath; at.length) {
      BOOL dir = NO;
      if ([NSFileManager.defaultManager fileExistsAtPath:at isDirectory:&dir] && dir) p.directoryURL = [NSURL fileURLWithPath:at isDirectory:YES];
      else {
        if (at.absolutePath) p.directoryURL = [NSURL fileURLWithPath:at.stringByDeletingLastPathComponent isDirectory:YES];
        if (save) p.nameFieldStringValue = at.lastPathComponent;
      }
    }
    NSMutableArray<UTType *> *types = [NSMutableArray array];
    bool any = false;
    for (const Json &f : m["filters"].list())
      for (const Json &e : f["extensions"].list()) {
        any |= e.is("*");
        if (UTType *t = e.is("*") ? nil : [UTType typeWithFilenameExtension:ns(e.s())]) [types addObject:t];
      }
    if (types.count && !any) p.allowedContentTypes = types;
    Shell *s = &shell;
    const Json id = m["i"];
    void (^done)(NSModalResponse) = ^(NSModalResponse r) {
      Json l = Json::List{};
      if (r == NSModalResponseOK) for (NSURL *u in (save ? @[ p.URL ] : static_cast<NSOpenPanel *>(p).URLs)) l.push(str(u.path));
      if (s->engine) s->engine->result(id, l);
    };
    if (NSWindow *w = shell.nswindow(m["win"])) [p beginSheetModalForWindow:w completionHandler:done];
    else [NSApp activateIgnoringOtherApps:YES], [p beginWithCompletionHandler:done];
  }
  void message(const Json &m) {
    NSAlert *a = [NSAlert new];
    const std::string &t = m["type"].s();
    a.alertStyle = t == "error" ? NSAlertStyleCritical : t == "warning" ? NSAlertStyleWarning : NSAlertStyleInformational;
    a.messageText = ns(m["message"].s()), a.informativeText = ns(m["detail"].s());
    const int count = int(m["buttons"].list().size()), def = m["def"].i(), cancel = m["cancel"].i(-1);
    for (const Json &b : m["buttons"].list()) [a addButtonWithTitle:ns(b.s())].keyEquivalent = @"";
    for (int k = 0; k < count; k++) {
      NSButton *b = a.buttons[NSUInteger(k)];
      if (k == def) b.keyEquivalent = @"\r";
      else if (k == cancel) b.keyEquivalent = @"\033";
    }
    if (m["check"]) a.showsSuppressionButton = YES, a.suppressionButton.title = ns(m["check"].s()), a.suppressionButton.state = m["checked"] ? NSControlStateValueOn : NSControlStateValueOff;
    Shell *s = &shell;
    const Json id = m["i"];
    void (^done)(NSModalResponse) = ^(NSModalResponse r) {
      const int n = int(r - NSAlertFirstButtonReturn);
      if (s->engine) s->engine->result(id, Json{{"button", n >= 0 && n < count ? n : cancel >= 0 ? cancel : count - 1}, {"checked", bool(a.showsSuppressionButton && a.suppressionButton.state == NSControlStateValueOn)}});
    };
    if (NSWindow *w = shell.nswindow(m["win"])) return [a beginSheetModalForWindow:w completionHandler:done];
    [NSApp activateIgnoringOtherApps:YES];
    done([a runModal]); // in a loop of its own: the rest goes on
  }

  // ---- one TwinDesk ----

  // A lock the system lets go of when we end, however that was; a second one tells the first through the socket beside it.
  bool only(const Json &m) {
    if (held >= 0) return true;
    unsigned char h[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(m["name"].s().data(), CC_LONG(m["name"].s().size()), h);
    char id[33], dir[512];
    for (int k = 0; k < 16; k++) snprintf(id + 2 * k, 3, "%02x", h[k]);
    if (!confstr(_CS_DARWIN_USER_TEMP_DIR, dir, sizeof dir)) return true;
    const std::string at = std::string(dir) + "twindesk-" + std::string(id, 24);
    const int f = open((at + ".lock").c_str(), O_RDWR | O_CREAT | O_CLOEXEC, 0600);
    if (f < 0) return true;
    sockaddr_un a{};
    a.sun_family = AF_UNIX;
    socketAt = at + ".sock";
    if (socketAt.size() >= sizeof a.sun_path) return close(f), true;
    memcpy(a.sun_path, socketAt.data(), socketAt.size());
    const int s = socket(AF_UNIX, SOCK_STREAM, 0);
    fcntl(s, F_SETFD, FD_CLOEXEC);
    const auto *to = reinterpret_cast<const sockaddr *>(&a);
    if (!flock(f, LOCK_EX | LOCK_NB)) {
      held = f;
      unlink(socketAt.c_str()); // one that crashed left it
      if (bind(s, to, sizeof a) || listen(s, 8)) return close(s), true;
      lock = s;
      Data *self = this;
      second = dispatch_source_create(DISPATCH_SOURCE_TYPE_READ, uintptr_t(s), 0, dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0));
      const std::weak_ptr<bool> w = alive;
      dispatch_source_set_event_handler(second, ^{
        const int c = accept(s, nullptr, nullptr);
        if (c < 0) return;
        uid_t who;
        gid_t group;
        std::string b;
        const timeval t{1, 0}; // a stuck one doesn't hold the next
        setsockopt(c, SOL_SOCKET, SO_RCVTIMEO, &t, sizeof t);
        if (!getpeereid(c, &who, &group) && who == getuid()) {
          char part[4096];
          for (ssize_t got; b.size() < 1 << 20 && (got = read(c, part, sizeof part)) > 0;) b.append(part, size_t(got));
        }
        close(c);
        Json x;
        if (Json::parse(b, x)) Shell::post([self, w, x] { if (!w.expired()) self->event({{"e", "second"}, {"argv", x["argv"]}, {"cwd", x["cwd"]}, {"data", x["data"]}}); });
      });
      dispatch_source_set_cancel_handler(second, ^{ close(s); });
      dispatch_resume(second);
      return true;
    }
    close(f);
    for (int k = 0; k < 20; k++, usleep(50000)) { // it may be about to listen
      if (connect(s, to, sizeof a)) continue;
      const std::string t = m.text();
      for (size_t n = 0; n < t.size();) {
        const ssize_t did = ::write(s, t.data() + n, t.size() - n);
        if (did <= 0) break;
        n += size_t(did);
      }
      break;
    }
    close(s);
    return false;
  }
  void unlock() {
    if (second) dispatch_source_cancel(second), second = nil;
    if (lock >= 0) unlink(socketAt.c_str()), lock = -1;
    if (held >= 0) close(held), held = -1;
  }

  // ---- power ----

  static bool battery() {
    const CF<CFTypeRef> i(IOPSCopyPowerSourcesInfo());
    const CFStringRef s = i ? IOPSGetProvidingPowerSourceType(i.v) : nullptr;
    return s && CFEqual(s, CFSTR(kIOPMBatteryPowerKey));
  }
  void stayAwake(const Json &m) {
    const int id = m["id"].i();
    if (const auto x = awake.find(id); x != awake.end()) IOPMAssertionRelease(x->second), awake.erase(x);
    if (m["off"]) return;
    IOPMAssertionID a = 0;
    if (IOPMAssertionCreateWithName(m["type"].is("prevent-display-sleep") ? kIOPMAssertionTypePreventUserIdleDisplaySleep : kIOPMAssertionTypePreventUserIdleSystemSleep, kIOPMAssertionLevelOn, CFSTR("TwinDesk is in use"), &a) == kIOReturnSuccess) awake[id] = a;
  }

  // ---- the Keychain ----

  // Electron's password for what it seals (core/engine/safe.cpp has the same without the window): its name for it,
  // then an older one. Made when there's none at all, not when the person said no.
  Json secrets(bool make) const {
    NSString *service = ns(shell.name + " Safe Storage");
    Json l = Json::List{};
    bool none = true;
    for (NSString *account in @[ ns(shell.name + " Key"), ns(shell.name) ]) {
      CFTypeRef d = nullptr;
      const OSStatus e = SecItemCopyMatching((__bridge CFDictionaryRef) @{(__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword, (__bridge id)kSecAttrService : service, (__bridge id)kSecAttrAccount : account, (__bridge id)kSecReturnData : @YES}, &d);
      NSData *p = CFBridgingRelease(d);
      none &= e == errSecItemNotFound;
      if (e != errSecSuccess || !p.length) continue;
      l.push(std::string(static_cast<const char *>(p.bytes), p.length));
      return l;
    }
    if (!none || !make) return l;
    uint8_t r[16];
    arc4random_buf(r, sizeof r);
    const std::string p = to64([NSData dataWithBytes:r length:sizeof r]);
    if (SecItemAdd((__bridge CFDictionaryRef) @{(__bridge id)kSecClass : (__bridge id)kSecClassGenericPassword, (__bridge id)kSecAttrService : service, (__bridge id)kSecAttrAccount : ns(shell.name + " Key"), (__bridge id)kSecValueData : [NSData dataWithBytes:p.data() length:p.size()]}, nullptr) == errSecSuccess) l.push(p);
    return l;
  }

  // ---- processes ----

  // Us, the engine and WebKit's, which the system starts for us.
  static Json procs() {
    using Owner = pid_t (*)(pid_t);
    static const auto owner = reinterpret_cast<Owner>(dlsym(RTLD_DEFAULT, "responsibility_get_pid_responsible_for_pid"));
    std::vector<pid_t> all(size_t(std::max(0, proc_listallpids(nullptr, 0))) + 64);
    all.resize(size_t(std::max(0, proc_listallpids(all.data(), int(all.size() * sizeof(pid_t))))));
    const pid_t us = getpid();
    mach_timebase_info_data_t tick;
    mach_timebase_info(&tick);
    Json l = Json::List{};
    for (const pid_t pid : all) {
      proc_bsdshortinfo i{};
      if (proc_pidinfo(pid, PROC_PIDT_SHORTBSDINFO, 0, &i, sizeof i) != int(sizeof i)) continue;
      char at[PROC_PIDPATHINFO_MAXSIZE] = "";
      proc_pidpath(pid, at, sizeof at);
      const std::string path = at, name = path.substr(path.rfind('/') + 1);
      const bool web = name.rfind("com.apple.WebKit.", 0) == 0;
      if (pid != us && pid_t(i.pbsi_ppid) != us && !(web && owner && (owner(pid) == us || (owner(us) != us && owner(pid) == owner(us))))) continue;
      rusage_info_v2 r{};
      if (proc_pid_rusage(pid, RUSAGE_INFO_V2, reinterpret_cast<rusage_info_t *>(&r))) continue;
      l.push(Json{{"pid", pid}, {"name", name}, {"type", pid == us ? "GPU" : name == "com.apple.WebKit.WebContent" ? "Tab" : "Utility"}, {"cpu", double(r.ri_user_time + r.ri_system_time) * tick.numer / tick.denom / 1e9}, {"kb", double(r.ri_phys_footprint) / 1024}});
    }
    return l;
  }

  // ---- shortcuts everywhere ----

  bool key(const std::string &a) {
    const Accelerator k = accelerator(a);
    const int code = k.ok ? keyCode(k.key) : -1;
    if (code < 0 || keys.count(a)) return false;
    if (!hears) {
      const EventTypeSpec what{kEventClassKeyboard, kEventHotKeyPressed};
      InstallEventHandler(GetApplicationEventTarget(), [](EventHandlerCallRef, EventRef e, void *p) -> OSStatus {
        auto *d = static_cast<Data *>(p);
        EventHotKeyID id{};
        GetEventParameter(e, kEventParamDirectObject, typeEventHotKeyID, nullptr, sizeof id, nullptr, &id);
        for (const auto &x : d->keys) if (x.second.second == id.id) return d->event({{"e", "key"}, {"a", x.first}}), noErr;
        return eventNotHandledErr;
      }, 1, &what, this, &hears);
    }
    EventHotKeyRef r = nullptr;
    const UInt32 n = ++keyN;
    const UInt32 mods = UInt32((k.cmd ? cmdKey : 0) | (k.ctrl ? controlKey : 0) | (k.alt ? optionKey : 0) | (k.shift ? shiftKey : 0));
    if (RegisterEventHotKey(UInt32(code), mods, EventHotKeyID{'TwDk', n}, GetApplicationEventTarget(), 0, &r) != noErr) return false;
    keys[a] = {r, n};
    return true;
  }

  // ---- the menu bar ----

  void tray(int id, Tray &t, const Json &m) {
    NSImage *i = nil;
    if (m["file"]) { // with its sharper one beside it
      NSString *f = ns(m["file"].s());
      i = [[NSImage alloc] initWithContentsOfFile:f];
      NSString *two = [[f.stringByDeletingPathExtension stringByAppendingString:@"@2x"] stringByAppendingPathExtension:f.pathExtension];
      if (NSImageRep *r = i ? [NSBitmapImageRep imageRepWithContentsOfFile:two] : nil) r.size = i.size, [i addRepresentation:r];
    } else if (const Image one = decoded(un64(m["icon"].s()))) {
      NSBitmapImageRep *r = [[NSBitmapImageRep alloc] initWithCGImage:one.v];
      i = [[NSImage alloc] initWithSize:r.size]; // picture()'s snapshot can win over the 2x one
      [i addRepresentation:r];
    }
    if (const Image two = decoded(un64(m["icon2"].s())); i && two) {
      NSBitmapImageRep *r = [[NSBitmapImageRep alloc] initWithCGImage:two.v];
      r.size = i.size;
      [i addRepresentation:r];
    }
    [i setTemplate:bool(m["template"])];
    t.item.button.image = i;
    if (i) t.item.button.imagePosition = t.item.button.title.length ? NSImageLeft : NSImageOnly;
    (void)id;
  }
  static Json at(NSStatusItem *i) { return i.button.window ? json([i.button.window convertRectToScreen:[i.button convertRect:i.button.bounds toView:nil]]) : json(NSZeroRect); }
};

System::System(Shell &s) : d_(std::make_unique<Data>(s)) {
  Data *d = d_.get();
  const auto hear = [d](NSNotificationCenter *c, NSString *name, void (^fn)(NSNotification *)) { [d->watching addObject:@[ c, [c addObserverForName:name object:nil queue:NSOperationQueue.mainQueue usingBlock:fn] ]]; };
  const auto power = [&hear, d](NSNotificationCenter *c, NSString *name, const char *what) {
    hear(c, name, ^(NSNotification *) { d->event({{"e", "power"}, {"what", what}}); });
  };
  NSNotificationCenter *us = NSNotificationCenter.defaultCenter, *desk = NSWorkspace.sharedWorkspace.notificationCenter;
  NSDistributedNotificationCenter *all = NSDistributedNotificationCenter.defaultCenter;
  hear(us, NSApplicationDidChangeScreenParametersNotification, ^(NSNotification *) { d->displaysChanged(); });
  hear(us, NSSystemColorsDidChangeNotification, ^(NSNotification *) { d->themed(); });
  hear(all, @"AppleInterfaceThemeChangedNotification", ^(NSNotification *) { d->themed(); });
  hear(all, @"AppleColorPreferencesChangedNotification", ^(NSNotification *) { d->themed(); });
  power(desk, NSWorkspaceWillSleepNotification, "suspend");
  power(desk, NSWorkspaceDidWakeNotification, "resume");
  power(desk, NSWorkspaceWillPowerOffNotification, "shutdown");
  power(desk, NSWorkspaceSessionDidBecomeActiveNotification, "user-did-become-active");
  power(desk, NSWorkspaceSessionDidResignActiveNotification, "user-did-resign-active");
  power(all, @"com.apple.screenIsLocked", "lock-screen");
  power(all, @"com.apple.screenIsUnlocked", "unlock-screen");
  d->onBattery = Data::battery();
  d->power = IOPSNotificationCreateRunLoopSource([](void *p) {
    auto *d = static_cast<Data *>(p);
    const bool on = Data::battery();
    if (on != d->onBattery) d->onBattery = on, d->event({{"e", "power"}, {"what", on ? "on-battery" : "on-ac"}});
  }, d);
  if (d->power) CFRunLoopAddSource(CFRunLoopGetMain(), d->power, kCFRunLoopCommonModes);
  d->appPick.said = ^(int id) { d->event({{"e", "menu"}, {"item", id}}); };
}

System::~System() {
  Data &d = *d_;
  for (NSArray *x in d.watching) [static_cast<NSNotificationCenter *>(x[0]) removeObserver:x[1]];
  if (d.power) CFRunLoopRemoveSource(CFRunLoopGetMain(), d.power, kCFRunLoopCommonModes), CFRelease(d.power);
  for (auto &x : d.keys) UnregisterEventHotKey(x.second.first);
  if (d.hears) RemoveEventHandler(d.hears);
  for (auto &x : d.trays) [NSStatusBar.systemStatusBar removeStatusItem:x.second.item];
  for (auto &x : d.awake) IOPMAssertionRelease(x.second);
  if (bundled() && d.notes.said) UNUserNotificationCenter.currentNotificationCenter.delegate = nil;
  d.unlock();
}

bool System::on(const std::string &op, const Json &m, Json &out, bool &answered) {
  Data &d = *d_;
  Shell &shell = d.shell;
  Shell *s = &shell;
  if (op == "hello") {
    shell.name = m["name"].s();
    out = Data::theme();
    d.look = out.text();
    out.set("pid", int(getpid()));
    out.set("displays", Data::displays());
    d.shown = out["displays"].text();
    Json l = Json::List{};
    for (NSString *x in NSLocale.preferredLanguages) l.push(str(x));
    // Chromium's names for the two ways to write Chinese.
    std::string first = l.list().empty() ? "en-US" : l.at(0).s();
    if (first.rfind("zh-Hans", 0) == 0) first = "zh-CN";
    if (first.rfind("zh-Hant", 0) == 0) first = "zh-TW";
    out.set("locale", first), out.set("languages", l);
    NSWorkspace *w = NSWorkspace.sharedWorkspace;
    out.set("contrast", bool(w.accessibilityDisplayShouldIncreaseContrast)), out.set("opaque", bool(w.accessibilityDisplayShouldReduceTransparency)), out.set("still", bool(w.accessibilityDisplayShouldReduceMotion));
  } else if (op == "cursor") {
    const CF<CGEventRef> e(CGEventCreate(nullptr));
    const CGPoint p = CGEventGetLocation(e.v);
    out = Json{{"x", int(floor(p.x))}, {"y", int(floor(p.y))}};
  } else if (op == "clip") out = Data::clip(m);
  else if (op == "shots") {
    if (m["off"].yes()) d.shots.clear(), d.shotN++;
    else answered = true, d.shoot(m["i"]);
  } else if (op == "image" && m["shot"]) { // a whole screen: away from here
    const size_t n = size_t(m["shot"].i() - 1);
    if (n >= d.shots.size() || !d.shots[n]) return true;
    answered = true;
    d.away(m["i"], [m, p = d.shots[n]](std::string &) { return image(m, p->v); });
  } else if (op == "image") out = image(m);
  else if (op == "thumb") {
    answered = true;
    const Json id = m["i"], path = m["path"];
    const CGSize size = CGSizeMake(std::max(1, m["w"].i()), std::max(1, m["h"].i()));
    QLThumbnailGenerationRequest *r = [[QLThumbnailGenerationRequest alloc] initWithFileAtURL:[NSURL fileURLWithPath:ns(path.s())] size:size scale:1 representationTypes:QLThumbnailGenerationRequestRepresentationTypeThumbnail];
    [QLThumbnailGenerator.sharedGenerator generateBestRepresentationForRequest:r completionHandler:^(QLThumbnailRepresentation *t, NSError *e) {
      const std::string b = t && !e ? to64(png(t.CGImage)) : "";
      Shell::post([s, id, b] {
        if (!s->engine) return;
        if (b.empty()) s->engine->failed(id, "no picture");
        else s->engine->result(id, b);
      });
    }];
  } else if (op == "icon") {
    const std::string path = m["path"].s();
    answered = true;
    d.away(m["i"], [path](std::string &why) {
      const std::string b = to64(drawn([NSWorkspace.sharedWorkspace iconForFile:ns(path)], 32, 32));
      if (b.empty()) why = "no picture";
      return Json(b);
    });
  } else if (op == "idle") out = CGEventSourceSecondsSinceLastEventType(kCGEventSourceStateCombinedSessionState, kCGAnyInputEventType);
  else if (op == "procs") out = Data::procs();
  else if (op == "secrets") out = d.secrets(bool(m["make"]));
  else if (op == "battery") out = Data::battery();
  else if (op == "awake") d.stayAwake(m);
  else if (op == "lock") out = d.only(m);
  else if (op == "unlock") d.unlock();
  else if (op == "data") shell.dataDir = m["dir"].s();
  else if (op == "theme") {
    const std::string &v = m["v"].s();
    NSApp.appearance = v == "dark" ? [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua] : v == "light" ? [NSAppearance appearanceNamed:NSAppearanceNameAqua] : nil;
  } else if (op == "beep") NSBeep();
  else if (op == "note") d.note(m);
  else if (op == "note.close") {
    if (!bundled()) return true;
    NSArray *l = @[ [NSString stringWithFormat:@"%d", m["id"].i()] ];
    [UNUserNotificationCenter.currentNotificationCenter removeDeliveredNotificationsWithIdentifiers:l];
    d.noted(m["id"].i(), {{"what", "close"}});
  } else if (op == "dialog") answered = true, d.dialog(m);
  else if (op == "message") answered = true, d.message(m);
  else if (op == "open") {
    answered = true;
    NSURL *u = m["path"] ? [NSURL fileURLWithPath:ns(m["path"].s())] : [NSURL URLWithString:ns(m["url"].s())];
    const Json id = m["i"];
    if (!u || (u.fileURL && ![u checkResourceIsReachableAndReturnError:nil])) return shell.engine->failed(id, m["path"] ? "Path does not exist" : "Invalid URL"), true;
    [NSWorkspace.sharedWorkspace openURL:u configuration:[NSWorkspaceOpenConfiguration configuration] completionHandler:^(NSRunningApplication *, NSError *e) {
      const std::string why = e ? str(e.localizedDescription) : "";
      Shell::post([s, id, why] {
        if (!s->engine) return;
        if (why.empty()) s->engine->result(id, true);
        else s->engine->failed(id, why);
      });
    }];
  } else if (op == "reveal") [NSWorkspace.sharedWorkspace activateFileViewerSelectingURLs:@[ [NSURL fileURLWithPath:ns(m["path"].s())] ]];
  else if (op == "trash") {
    answered = true;
    const std::string path = m["path"].s();
    d.away(m["i"], [path](std::string &why) {
      NSError *e = nil;
      if (![NSFileManager.defaultManager trashItemAtURL:[NSURL fileURLWithPath:ns(path)] resultingItemURL:nil error:&e]) why = e ? str(e.localizedDescription) : "failed";
      return Json(true);
    });
  } else if (op == "share") { // the system's share menu, at the pointer
    NSMutableArray *items = [NSMutableArray array];
    for (const Json &p : m["paths"].list()) [items addObject:[NSURL fileURLWithPath:ns(p.s())]];
    NSWindow *w = shell.nswindow(m["win"]);
    NSView *v = w ? w.contentView : NSApp.keyWindow.contentView;
    if (items.count && v) {
      const NSPoint p = [v convertPoint:[v.window convertPointFromScreen:NSEvent.mouseLocation] fromView:nil];
      d.sharing = [[NSSharingServicePicker alloc] initWithItems:items];
      [d.sharing showRelativeToRect:NSMakeRect(p.x, p.y, 1, 1) ofView:v preferredEdge:NSRectEdgeMinY];
    }
  } else if (op == "menu") {
    answered = true;
    [d.popup cancelTrackingWithoutAnimation];
    auto got = std::make_shared<int>(0);
    TDPick *pick = [TDPick new];
    pick.said = ^(int id) { *got = id; };
    NSMenu *x = d.popup = menu(m["items"], pick);
    NSWindow *w = shell.nswindow(m["win"]);
    const bool placed = w && m["x"].kind() == Json::Number;
    NSPoint p = NSEvent.mouseLocation;
    if (placed) p = [w convertPointToScreen:NSMakePoint(m["x"].num(), NSHeight(w.contentView.frame) - m["y"].num())];
    [x popUpMenuPositioningItem:nil atLocation:p inView:nil]; // until it's closed; the engine is answered meanwhile (Shell::post)
    if (d.popup == x) d.popup = nil;
    // The one chosen is said just after the menu has gone.
    const Json id = m["i"];
    Shell::post([s, id, got] { if (s->engine) s->engine->result(id, *got); });
  } else if (op == "menu.close") [d.popup cancelTracking];
  else if (op == "app.menu") {
    if (m["items"].list().empty()) NSApp.mainMenu = nil;
    else NSApp.mainMenu = menu(m["items"], d.appPick);
  } else if (op == "app.policy") {
    const NSApplicationActivationPolicy p = m["p"].is("accessory") ? NSApplicationActivationPolicyAccessory : m["p"].is("prohibited") ? NSApplicationActivationPolicyProhibited : NSApplicationActivationPolicyRegular;
    if (p == NSApplicationActivationPolicyAccessory) for (const auto &w : shell.windows) w.second->ns().canHide = NO; // losing the Dock icon hides those that can be
    if (NSApp.activationPolicy != p) [NSApp setActivationPolicy:p];
  } else if (op == "app.hide") [NSApp hide:nil];
  else if (op == "app.show") [NSApp unhideWithoutActivation];
  else if (op == "app.focus") [NSApp activateIgnoringOtherApps:bool(m["steal"])];
  else if (op == "app.badge") NSApp.dockTile.badgeLabel = m["text"] ? ns(m["text"].s()) : m["n"].i() > 0 ? [NSString stringWithFormat:@"%d", m["n"].i()] : @"";
  else if (op == "app.icon") NSApp.applicationIconImage = picture(m["icon"].s()); // none: the app's own
  else if (op == "app.login" || op == "app.logins") {
    bool on = false;
    if (@available(macOS 13.0, *)) {
      if (bundled()) {
        SMAppService *a = SMAppService.mainAppService;
        if (op == "app.login") m["on"] ? [a registerAndReturnError:nil] : [a unregisterAndReturnError:nil];
        on = a.status == SMAppServiceStatusEnabled;
      }
    }
    if (op == "app.logins") out = Json{{"openAtLogin", on}};
  } else if (op == "app.scheme") { // which program opens macshare: links
    NSString *scheme = ns(m["s"].s());
    NSURL *now = [NSWorkspace.sharedWorkspace URLForApplicationToOpenURL:[NSURL URLWithString:[scheme stringByAppendingString:@"://x"]]], *us = NSBundle.mainBundle.bundleURL;
    const bool ours = bundled() && [now.URLByResolvingSymlinksInPath isEqual:us.URLByResolvingSymlinksInPath];
    out = ours;
    if (m["set"] && bundled() && !ours) [NSWorkspace.sharedWorkspace setDefaultApplicationAtURL:us toOpenURLsWithScheme:scheme completionHandler:^(NSError *) {}], out = true;
  } else if (op == "app.id") {}
  else if (op == "access") {
    if (m["k"].is("screen")) out = CGPreflightScreenCaptureAccess() ? "granted" : "denied";
    else {
      const AVAuthorizationStatus a = [AVCaptureDevice authorizationStatusForMediaType:m["k"].is("camera") ? AVMediaTypeVideo : AVMediaTypeAudio];
      out = a == AVAuthorizationStatusAuthorized ? "granted" : a == AVAuthorizationStatusNotDetermined ? "not-determined" : a == AVAuthorizationStatusRestricted ? "restricted" : "denied";
    }
  } else if (op == "access.ask") {
    answered = true;
    const Json id = m["i"];
    [AVCaptureDevice requestAccessForMediaType:m["k"].is("camera") ? AVMediaTypeVideo : AVMediaTypeAudio completionHandler:^(BOOL ok) {
      Shell::post([s, id, ok] { if (s->engine) s->engine->result(id, bool(ok)); });
    }];
  } else if (op == "trusted") out = bool(AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef) @{(__bridge NSString *)kAXTrustedCheckOptionPrompt : @(bool(m["ask"]))}));
  else if (op == "default") {
    NSUserDefaults *u = NSUserDefaults.standardUserDefaults;
    NSString *k = ns(m["k"].s());
    const std::string &t = m["t"].s();
    if (t == "string" || t == "url") out = str([u stringForKey:k]);
    else if (t == "boolean") out = bool([u boolForKey:k]);
    else if (t == "integer") out = int64_t([u integerForKey:k]);
    else if (t == "float" || t == "double") out = [u doubleForKey:k];
    else if (id v = [u objectForKey:k]; v && [NSJSONSerialization isValidJSONObject:v]) {
      NSData *b = [NSJSONSerialization dataWithJSONObject:v options:0 error:nil];
      Json::parse(std::string_view(static_cast<const char *>(b.bytes), b.length), out);
    }
  } else if (op == "key") out = d.key(m["a"].s());
  else if (op == "key.off") {
    if (const auto x = d.keys.find(m["a"].s()); x != d.keys.end()) UnregisterEventHotKey(x->second.first), d.keys.erase(x);
  } else if (op.rfind("tray.", 0) == 0) {
    const int id = m["id"].i();
    if (op == "tray.new") {
      Tray t{[NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength], nil, [TDPick new]};
      t.view = [[TDTray alloc] initWithFrame:t.item.button.bounds];
      t.view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
      t.view.item = t.item;
      NSStatusItem *item = t.item;
      Data *self = &d;
      t.view.said = ^(const char *what) {
        const NSPoint p = NSEvent.mouseLocation;
        self->event({{"e", "tray"}, {"id", id}, {"what", what}, {"bounds", Data::at(item)}, {"at", Json{{"x", lround(p.x)}, {"y", lround(top() - p.y)}}}});
      };
      t.pick.said = ^(int n) { self->event({{"e", "tray"}, {"id", id}, {"item", n}}); };
      [t.item.button addSubview:t.view];
      d.trays[id] = t;
      out = true;
    }
    const auto x = d.trays.find(id);
    if (x == d.trays.end()) return true;
    Tray &t = x->second;
    if (op == "tray.new" || op == "tray.icon") d.tray(id, t, m);
    else if (op == "tray.gone") [NSStatusBar.systemStatusBar removeStatusItem:t.item], d.trays.erase(x);
    else if (op == "tray.bounds") out = Data::at(t.item);
    else if (op == "tray.tip") t.item.button.toolTip = t.view.toolTip = ns(m["text"].s());
    else if (op == "tray.title") {
      NSButton *b = t.item.button;
      b.font = m["mono"] ? [NSFont monospacedDigitSystemFontOfSize:0 weight:NSFontWeightRegular] : [NSFont menuBarFontOfSize:0];
      b.title = ns(m["text"].s());
      b.imagePosition = !b.image ? NSNoImage : b.title.length ? NSImageLeft : NSImageOnly;
    } else if (op == "tray.menu") t.item.menu = m["items"].list().empty() ? nil : menu(m["items"], t.pick);
  } else return false;
  return true;
}

} // namespace td
