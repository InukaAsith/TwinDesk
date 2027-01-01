// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "window.h"
#include "keys.h"
#include <CommonCrypto/CommonDigest.h>
#include <algorithm>
#include <objc/message.h>

using td::Json;

// ---- the window itself ----

@interface TDPage : NSObject <NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, NSDraggingSource>
@property(assign) td::Window *of; // null once it's gone
@end

// Electron's: takes the keyboard only when it may, and one without a frame may stand anywhere, over the menu bar too.
// A panel ("type") is one of these as well, and leaves the program in front where it is.
#define TD_WINDOW                                                                                                                                                                                      \
  -(td::Window *)of { return static_cast<TDPage *>(self.delegate).of; }                                                                                                                                \
  -(BOOL)canBecomeKeyWindow { return self.of && self.of->focusable(); }                                                                                                                                \
  -(BOOL)canBecomeMainWindow { return self.of && self.of->focusable(); }                                                                                                                               \
  -(NSRect)constrainFrameRect : (NSRect)r toScreen : (NSScreen *)s {                                                                                                                                   \
    if (!self.of || !self.of->framed()) return r;                                                                                                                                                      \
    return [super constrainFrameRect:r toScreen:self.of->larger() ? nil : s];                                                                                                                          \
  }                                                                                                                                                                                                    \
  -(void)performClose : (id)from { [self.delegate windowShouldClose:self]; } /* also one without a button for it */                                                                                    \
  -(void)noResponderFor : (SEL)what {} /* a key the page has no use for makes no noise */

@interface TDWindow : NSWindow
@end
@implementation TDWindow
TD_WINDOW
@end
@interface TDPanel : NSPanel
@end
@implementation TDPanel
TD_WINDOW
@end

@interface TDWeb : WKWebView
@property(assign) td::Window *of;
@end
@implementation TDWeb
- (BOOL)acceptsFirstMouse:(NSEvent *)e { return self.window.level > NSNormalWindowLevel || (self.of && self.of->firstMouse()); }
- (BOOL)mouseDownCanMoveWindow { return NO; }
- (void)willOpenMenu:(NSMenu *)m withEvent:(NSEvent *)e { [m removeAllItems]; } // Electron shows none
- (BOOL)performDragOperation:(id<NSDraggingInfo>)d {
  NSArray<NSURL *> *l = [d.draggingPasteboard readObjectsForClasses:@[ NSURL.class ] options:@{NSPasteboardURLReadingFileURLsOnlyKey : @YES}];
  if (l.count && self.of) self.of->files(l);
  return [super performDragOperation:d];
}
@end

@interface TDBack : NSView
@end
@implementation TDBack
- (BOOL)mouseDownCanMoveWindow { return NO; }
@end

@implementation TDPage
// the window
- (BOOL)windowShouldClose:(NSWindow *)w {
  if (self.of) self.of->event("close"); // the engine closes it, or not
  return NO;
}
- (void)windowDidMove:(NSNotification *)n { if (self.of) self.of->state(); }
- (void)windowDidResize:(NSNotification *)n { if (self.of) self.of->buttons(), self.of->state(); }
- (void)windowDidEndLiveResize:(NSNotification *)n { if (self.of) self.of->resized(); }
- (void)windowDidBecomeKey:(NSNotification *)n { if (self.of) self.of->buttons(), self.of->state(); }
- (void)windowDidResignKey:(NSNotification *)n { if (self.of) self.of->buttons(), self.of->state(); }
- (void)windowDidMiniaturize:(NSNotification *)n { if (self.of) self.of->state(); }
- (void)windowDidDeminiaturize:(NSNotification *)n { if (self.of) self.of->state(); }
- (void)windowWillEnterFullScreen:(NSNotification *)n { if (self.of) self.of->turning(true); }
- (void)windowWillExitFullScreen:(NSNotification *)n { if (self.of) self.of->turning(true); }
- (void)windowDidEnterFullScreen:(NSNotification *)n { if (self.of) self.of->turned(); }
- (void)windowDidExitFullScreen:(NSNotification *)n { if (self.of) self.of->turned(); }
- (void)windowDidFailToEnterFullScreen:(NSWindow *)w { if (self.of) self.of->turning(false), self.of->state(); }
- (void)windowDidFailToExitFullScreen:(NSWindow *)w { if (self.of) self.of->turning(false), self.of->state(); }
- (NSSize)windowWillResize:(NSWindow *)w toSize:(NSSize)to { return self.of ? self.of->resizing(to) : to; }
// the page
- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
  if (self.of && m.frameInfo.mainFrame && [m.body isKindOfClass:NSString.class]) self.of->message(td::str(m.body));
}
- (void)webView:(WKWebView *)w didStartProvisionalNavigation:(WKNavigation *)n { if (self.of) self.of->load("start"); }
- (void)webView:(WKWebView *)w didCommitNavigation:(WKNavigation *)n { if (self.of) self.of->committed(), self.of->load("commit"); }
- (void)webView:(WKWebView *)w didFinishNavigation:(WKNavigation *)n { if (self.of) self.of->load("done"); }
- (void)webView:(WKWebView *)w didFailNavigation:(WKNavigation *)n withError:(NSError *)e { [self failed:e]; }
- (void)webView:(WKWebView *)w didFailProvisionalNavigation:(WKNavigation *)n withError:(NSError *)e { [self failed:e]; }
- (void)failed:(NSError *)e {
  // 102: refused by us (goes), 204: a player has it.
  if (self.of && !([e.domain isEqualToString:@"WebKitErrorDomain"] && (e.code == 102 || e.code == 204))) self.of->load("fail", td::str(e.localizedDescription) + " (" + std::to_string(e.code) + ")");
}
- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)a decisionHandler:(void (^)(WKNavigationActionPolicy))say {
  say(self.of && self.of->goes(a) ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
- (WKWebView *)webView:(WKWebView *)w createWebViewWithConfiguration:(WKWebViewConfiguration *)c forNavigationAction:(WKNavigationAction *)a windowFeatures:(WKWindowFeatures *)f {
  if (self.of) self.of->event("popup", {{"url", td::str(a.request.URL.absoluteString)}});
  return nil;
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)w { if (self.of) self.of->event("crashed", {{"why", "crashed"}}); }
- (void)_webViewWebProcessDidBecomeUnresponsive:(WKWebView *)w { if (self.of) self.of->event("stuck", {{"on", true}}); }
- (void)_webViewWebProcessDidBecomeResponsive:(WKWebView *)w { if (self.of) self.of->event("stuck", {{"on", false}}); }
- (void)webView:(WKWebView *)w requestMediaCapturePermissionForOrigin:(WKSecurityOrigin *)o initiatedByFrame:(WKFrameInfo *)f type:(WKMediaCaptureType)t decisionHandler:(void (^)(WKPermissionDecision))say {
  // Our own pages, as in Electron; a plugin's (a session of its own) gets none.
  say(self.of && !self.of->plugin() ? WKPermissionDecisionGrant : WKPermissionDecisionDeny);
}
- (void)webView:(WKWebView *)w runOpenPanelWithParameters:(WKOpenPanelParameters *)p initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(NSArray<NSURL *> *))say {
  NSOpenPanel *o = [NSOpenPanel openPanel];
  o.allowsMultipleSelection = p.allowsMultipleSelection, o.canChooseDirectories = p.allowsDirectories, o.canChooseFiles = !p.allowsDirectories;
  void (^done)(NSModalResponse) = ^(NSModalResponse r) {
    NSArray<NSURL *> *l = r == NSModalResponseOK ? o.URLs : nil;
    if (l.count && self.of) self.of->files(l);
    say(l);
  };
  if (w.window.visible) [o beginSheetModalForWindow:w.window completionHandler:done];
  else [o beginWithCompletionHandler:done];
}
- (void)ask:(NSString *)text in:(WKWebView *)w cancel:(BOOL)cancel done:(void (^)(BOOL))say {
  NSAlert *a = [NSAlert new];
  a.messageText = text;
  [a addButtonWithTitle:@"OK"];
  if (cancel) [a addButtonWithTitle:@"Cancel"];
  if (w.window.visible) [a beginSheetModalForWindow:w.window completionHandler:^(NSModalResponse r) { say(r == NSAlertFirstButtonReturn); }];
  else say(NO);
}
- (void)webView:(WKWebView *)w runJavaScriptAlertPanelWithMessage:(NSString *)m initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(void))say {
  [self ask:m in:w cancel:NO done:^(BOOL) { say(); }];
}
- (void)webView:(WKWebView *)w runJavaScriptConfirmPanelWithMessage:(NSString *)m initiatedByFrame:(WKFrameInfo *)f completionHandler:(void (^)(BOOL))say {
  [self ask:m in:w cancel:YES done:say];
}
- (void)observeValueForKeyPath:(NSString *)k ofObject:(id)o change:(NSDictionary *)c context:(void *)x {
  NSString *t = static_cast<WKWebView *>(o).title;
  if (t.length && self.of) self.of->event("title", {{"title", td::str(t)}});
}
// what's dragged out of it
- (NSDragOperation)draggingSession:(NSDraggingSession *)s sourceOperationMaskForDraggingContext:(NSDraggingContext)c { return NSDragOperationEvery; }
@end

namespace td {
namespace {

using Any = id; // in Window, id is its number

NSColor *colour(const std::string &s) { // #rgb, #rrggbb, or Electron's #aarrggbb
  std::string h = s.empty() || s[0] != '#' ? "ffffff" : s.substr(1);
  if (h.size() == 3) h = {h[0], h[0], h[1], h[1], h[2], h[2]};
  double a = 1;
  if (h.size() == 8) a = double(strtoul(h.substr(0, 2).c_str(), nullptr, 16)) / 255, h.erase(0, 2);
  const unsigned long v = strtoul(h.c_str(), nullptr, 16);
  return [NSColor colorWithSRGBRed:double(v >> 16 & 255) / 255 green:double(v >> 8 & 255) / 255 blue:double(v & 255) / 255 alpha:a];
}

// What a page remembers, by partition: Electron's sessions. Kept for as long as we run, but for our own pages' (forgetOwn).
std::map<std::string, WKWebsiteDataStore *> gStores;
WKWebsiteDataStore *store(const std::string &partition, const Shell &shell) {
  __strong WKWebsiteDataStore *&s = gStores[partition];
  if (s) return s;
  // The app's own pages keep it, and so does a persist: one; others forget it all.
  if (!partition.empty() && partition.rfind("persist:", 0) != 0) return s = WKWebsiteDataStore.nonPersistentDataStore;
  if (@available(macOS 14.0, *)) { // by the settings folder, so another one's (a preview, a test) has its own
    const std::string of = shell.dataDir + "\n" + partition;
    unsigned char h[CC_SHA256_DIGEST_LENGTH];
    CC_SHA256(of.data(), CC_LONG(of.size()), h);
    return s = [WKWebsiteDataStore dataStoreForIdentifier:[[NSUUID alloc] initWithUUIDBytes:h]];
  }
  return s = WKWebsiteDataStore.defaultDataStore;
}

// What WebKit has but doesn't tell: left alone where a macOS doesn't have it.
void tell(id o, const char *what, NSUInteger v) {
  const SEL s = sel_registerName(what);
  if ([o respondsToSelector:s]) reinterpret_cast<void (*)(id, SEL, NSUInteger)>(objc_msgSend)(o, s, v);
}

id gPool; // WebKit's own, the same for every page
bool gAgain = false; // a key the engine has let through

// Keys before the page and the menus have them, and which button is down (a drag of the window or of files starts with it).
void watch() {
  static id once = nil;
  if (once) return;
  once = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown | NSEventMaskKeyUp | NSEventMaskFlagsChanged | NSEventMaskLeftMouseDown | NSEventMaskRightMouseDown | NSEventMaskLeftMouseDragged
                                               handler:^NSEvent *(NSEvent *e) {
    id<NSWindowDelegate> d = e.window.delegate;
    if (![d isKindOfClass:TDPage.class]) return e;
    Window *w = static_cast<TDPage *>(d).of;
    if (!w) return e;
    if (e.type != NSEventTypeKeyDown && e.type != NSEventTypeKeyUp && e.type != NSEventTypeFlagsChanged) return w->pressed = e, e;
    return !gAgain && w->has(e.window.firstResponder) && w->key(e) ? nil : e;
  }];
}

std::string before(const std::string &s, char c) { return s.substr(0, s.find(c)); }

} // namespace

double top() { return NSMaxY(NSScreen.screens.firstObject.frame); }
Json json(NSRect r) { return {{"x", lround(NSMinX(r))}, {"y", lround(top() - NSMaxY(r))}, {"width", lround(NSWidth(r))}, {"height", lround(NSHeight(r))}}; }
NSRect frame(double x, double y, double w, double h) { return NSMakeRect(x, top() - y - h, w, h); }

Window::Window(Shell &s, const Json &o) : shell_(s), id_(o["id"].i()), token_(o["token"].s()) {
  watch();
  const std::string &style = o["titleBarStyle"].s(), &type = o["type"].s();
  transparent_ = bool(o["transparent"]), framed_ = bool(o["frame"]), inset_ = framed_ && style == "hiddenInset", resizable_ = bool(o["resizable"]), focusable_ = bool(o["focusable"]);
  contentSize_ = bool(o["contentSize"]), plugin_ = o["partition"].s().rfind("plugin-", 0) == 0, larger_ = bool(o["larger"]), firstMouse_ = bool(o["firstMouse"]);
  minW_ = o["min"].at(0).num(), minH_ = o["min"].at(1).num(), maxW_ = o["max"].at(0).num(), maxH_ = o["max"].at(1).num();
  if (Window *over = o["within"].i() ? shell_.window(o["within"]) : nullptr) within_ = over->id_;
  const bool drawn = !framed_ || style == "hidden" || inset_, panel = type == "panel"; // drawn: the page has the title bar's place too

  // Titled also without a frame, as Electron's: round corners, a shadow, full screen.
  NSWindowStyleMask mask = NSWindowStyleMaskTitled;
  if (drawn) mask |= NSWindowStyleMaskFullSizeContentView;
  if (resizable_) mask |= NSWindowStyleMaskResizable;
  if (!o.has("closable") || o["closable"]) mask |= NSWindowStyleMaskClosable;
  if (o["minimizable"]) mask |= NSWindowStyleMaskMiniaturizable;
  if (panel) mask |= NSWindowStyleMaskNonactivatingPanel;
  if (o.has("round") && !o["round"] && !framed_) mask = NSWindowStyleMaskBorderless | (resizable_ ? NSWindowStyleMaskResizable : 0) | (panel ? NSWindowStyleMaskNonactivatingPanel : 0);
  const double w = std::max(1, o["width"].i()), h = std::max(1, o["height"].i());
  Class kind = panel ? TDPanel.class : TDWindow.class;
  win_ = [[kind alloc] initWithContentRect:NSMakeRect(0, 0, w, h) styleMask:mask backing:NSBackingStoreBuffered defer:NO];
  page_ = [TDPage new];
  page_.of = this;
  win_.releasedWhenClosed = NO;
  win_.delegate = page_;
  win_.title = td::ns(o["title"].s());
  win_.hasShadow = bool(o["shadow"]);
  win_.movable = !o.has("movable") || bool(o["movable"]);
  if (panel) {
    static_cast<NSPanel *>(win_).hidesOnDeactivate = NO;
    static_cast<NSPanel *>(win_).worksWhenModal = YES;
  }
  if (!framed_) win_.animationBehavior = NSWindowAnimationBehaviorNone;
  if (drawn) win_.titleVisibility = NSWindowTitleHidden, win_.titlebarAppearsTransparent = YES;
  if (!framed_) for (const NSWindowButton b : {NSWindowCloseButton, NSWindowMiniaturizeButton, NSWindowZoomButton}) [win_ standardWindowButton:b].hidden = YES;
  if (!o["maximizable"]) [win_ standardWindowButton:NSWindowZoomButton].enabled = NO;
  const bool canFull = !o.has("fullscreenable") || o["fullscreenable"];
  win_.collectionBehavior = canFull ? NSWindowCollectionBehaviorFullScreenPrimary : NSWindowCollectionBehaviorFullScreenAuxiliary | NSWindowCollectionBehaviorFullScreenNone;
  const NSRect outer = contentSize_ ? [win_ frameRectForContentRect:NSMakeRect(0, 0, w, h)] : NSMakeRect(0, 0, w, h);
  [win_ setFrame:frame(o["x"].i(), o["y"].i(), NSWidth(outer), NSHeight(outer)) display:NO];
  limits();
  background(transparent_ ? "#00000000" : o["background"].s());
  if (o["top"]) level(true, "floating");
  if (o["draw"]) {
    win_.contentView = [[TDBack alloc] initWithFrame:[win_ contentRectForFrameRect:win_.frame]];
    drawn_ = std::make_unique<Drawn>(win_.contentView, [this](Json m) { m.set("e", "draw"), m.set("id", id_), shell_.engine ? shell_.event(std::move(m)) : void(); });
    if (o["parent"]) set("parent", o["parent"]);
    buttons();
    return;
  }

  WKWebViewConfiguration *c = [WKWebViewConfiguration new];
  gPool = [c valueForKey:@"processPool"];
  c.websiteDataStore = store(o["partition"].s(), shell_);
  c.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone; // Electron's own rule
  c.preferences.javaScriptCanOpenWindowsAutomatically = YES; // asked of the engine, never opened here
  [c.preferences setValue:@YES forKey:@"allowFileAccessFromFileURLs"]; // Electron's file: pages read their folder
  if (getenv("TWINDESK_SHELL_LOG")) [c.preferences setValue:@YES forKey:@"developerExtrasEnabled"];
  if (@available(macOS 12.3, *)) c.preferences.elementFullscreenEnabled = !plugin_ || (o["full"].yes() && !within_);
  if (!o["throttle"]) { // sound, a phone's picture: goes on behind other windows and with none open
    if (@available(macOS 14.0, *)) c.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyNone;
    tell(c.preferences, "_setHiddenPageDOMTimerThrottlingEnabled:", 0);
    tell(c.preferences, "_setPageVisibilityBasedProcessSuppressionEnabled:", 0);
  }
  [c.userContentController addScriptMessageHandler:page_ name:@"td"];
  [c.userContentController addUserScript:[[WKUserScript alloc] initWithSource:td::ns(o["script"].s()) injectionTime:WKUserScriptInjectionTimeAtDocumentStart forMainFrameOnly:YES]];

  if (!o["root"].s().empty()) shut_ = std::make_unique<Plugin>(c, shell_.dataDir, o);
  TDBack *back = [[TDBack alloc] initWithFrame:[win_ contentRectForFrameRect:win_.frame]];
  win_.contentView = back;
  web_ = [[TDWeb alloc] initWithFrame:back.bounds configuration:c];
  web_.of = this;
  web_.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  web_.navigationDelegate = page_, web_.UIDelegate = page_;
  web_.allowsLinkPreview = NO;
  if (!o["throttle"]) tell(web_, "_setWindowOcclusionDetectionEnabled:", 0);
  [web_ setValue:@NO forKey:@"drawsBackground"]; // the window's colour, until the page has one
  if (@available(macOS 13.3, *)) web_.inspectable = getenv("TWINDESK_SHELL_LOG") != nullptr;
  [web_ addObserver:page_ forKeyPath:@"title" options:NSKeyValueObservingOptionNew context:nullptr];
  [back addSubview:web_];
  win_.initialFirstResponder = web_;
  [win_ makeFirstResponder:web_];
  effect_ = o["effect"].s() == "active";
  if (Window *over = within_ ? shell_.window(within_) : nullptr) { // over the page of another: this window never shows
    over->inside.push_back(id_);
    web_.hidden = YES;
    web_.autoresizingMask = NSViewMinYMargin | NSViewMaxXMargin;
    [over->ns().contentView addSubview:web_];
    place(o);
    return;
  }
  if (const std::string &v = o["vibrancy"].s(); !v.empty()) vibrancy(v);
  if (o["parent"]) set("parent", o["parent"]);
  buttons();
}

Window::~Window() {
  for (const int n : std::exchange(inside, {})) shell_.drop(n); // they go with it
  if (Window *in = within_ ? shell_.window(within_) : nullptr) in->inside.erase(std::remove(in->inside.begin(), in->inside.end(), id_), in->inside.end());
  page_.of = nullptr, web_.of = nullptr;
  drawn_.reset();
  [web_ removeObserver:page_ forKeyPath:@"title"];
  web_.navigationDelegate = nil, web_.UIDelegate = nil;
  [web_.configuration.userContentController removeAllScriptMessageHandlers];
  [web_.configuration.userContentController removeAllUserScripts];
  [web_ stopLoading];
  if (win_.attachedSheet) [win_ endSheet:win_.attachedSheet returnCode:NSModalResponseCancel];
  [win_.parentWindow removeChildWindow:win_];
  for (NSWindow *c in [win_.childWindows copy]) [win_ removeChildWindow:c];
  win_.delegate = nil;
  [web_ removeFromSuperview];
  [win_ orderOut:nil];
  [win_ close];
}

// ---- the page ----

bool Window::has(NSResponder *r) const { return inside.empty() || ![r isKindOfClass:NSView.class] || [static_cast<NSView *>(r) isDescendantOf:web_]; }

// An empty file of ours.
static NSURL *nothing() {
  static NSURL *const u = [] {
    NSURL *x = [NSURL fileURLWithPath:[NSTemporaryDirectory() stringByAppendingPathComponent:[NSString stringWithFormat:@"twindesk-%@.html", NSUUID.UUID.UUIDString]]];
    [@"<!doctype html>" writeToURL:x atomically:YES encoding:NSUTF8StringEncoding error:nil];
    return x;
  }();
  return u;
}

void Window::open(NSURL *u) {
  NSURL *all = [NSURL fileURLWithPath:@"/" isDirectory:YES];
  NSData *page = shut_ ? shut_->page(u) : nil;
  own_ = true;
  if (!page) {
    first_ = nullptr;
    if (shut_) shut_->shut(web_);
    if (u.fileURL) [web_ loadFileURL:u allowingReadAccessToURL:all];
    else [web_ loadRequest:[NSURLRequest requestWithURL:u]];
    return;
  }
  // A page from memory may read files only where one from a file was before it.
  first_ = [this, u, page] {
    own_ = true;
    shut_->shut(web_);
    [web_ loadData:page MIMEType:@"text/html" characterEncodingName:@"utf-8" baseURL:u];
  };
  [web_.configuration.userContentController removeAllContentRuleLists];
  [web_ loadFileURL:nothing() allowingReadAccessToURL:all];
}
void Window::committed() {
  if (!first_) own_ = false;
}

void Window::event(const char *e, Json m) {
  if (!shell_.engine) return;
  Json x{{"e", e}, {"id", id_}};
  for (const auto &f : m.map()) x.set(f.first, f.second);
  shell_.event(std::move(x));
}

void Window::message(const std::string &s) {
  if (first_) return; // the empty one before it
  if (s.compare(0, token_.size(), token_) != 0) return; // not from bridge.js
  const std::string m = s.substr(token_.size());
  // The window's own: at once, while the button is down.
  if (m == "[\"move\"]") {
    if (within_) return;
    if ((NSEvent.pressedMouseButtons & 1) && pressed && win_.movable) [win_ performWindowDragWithEvent:pressed];
    return;
  }
  event("page", {{"m", m}});
}

void Window::load(const char *at, const std::string &why) {
  if (first_) {
    if (std::string("done") == at || !why.empty()) std::exchange(first_, nullptr)();
    return;
  }
  if (!why.empty()) {
    if (own_ && web_.loading) return; // the one before it, ended by a newer load
    own_ = false;
  }
  Json m{{"at", at}, {"url", str(web_.URL.absoluteString)}};
  if (!why.empty()) m.set("why", why);
  event("load", std::move(m));
}

bool Window::goes(WKNavigationAction *a) {
  if (!a.targetFrame || !a.targetFrame.mainFrame) return true; // a new window (createWebView… says no), a frame in the page
  const std::string here = str(web_.URL.absoluteString), there = str(a.request.URL.absoluteString);
  const bool same = !here.empty() && before(here, '#') == before(there, '#');
  // The engine's own load and what it leads to (until the page is there), a reload, a place in the same page: go on.
  if (own_ || same || a.navigationType == WKNavigationTypeReload) {
    if (same && there.find('#') != std::string::npos) own_ = false; // nothing is loaded
    return true;
  }
  event("leave", {{"url", there}});
  return false;
}

void Window::js(const std::string &code) { [web_ evaluateJavaScript:td::ns(code) completionHandler:nil]; }

void Window::files(NSArray<NSURL *> *l) {
  Json p = Json::List{};
  for (NSURL *u in l) if (u.fileURL) p.push(str(u.path));
  js("window.__td&&__td(" + Json(token_).text() + "," + Json{{"p", p}}.text() + ")");
}

void Window::eval(const Json &m) {
  const Json ask = m["i"];
  Shell &shell = shell_;
  NSString *code = td::ns(m["code"].s());
  WKContentWorld *world = WKContentWorld.pageWorld;
  if (const std::string &w = m["world"].s(); !w.empty()) world = [WKContentWorld worldWithName:td::ns(w)];
  void (^failed)(NSError *) = ^(NSError *e) {
    NSString *said = e.userInfo[@"WKJavaScriptExceptionMessage"];
    if (shell.engine) shell.engine->failed(ask, str(said ? said : e.localizedDescription));
  };
  WKWebView *web = web_;
  [web_ callAsyncJavaScript:[NSString stringWithFormat:@"const r = await (%@\n); return r === undefined ? '' : JSON.stringify(r);", code]
                  arguments:nil
                    inFrame:nil
             inContentWorld:world
          completionHandler:^(Any v, NSError *e) {
            if (!e) {
              if (shell.engine) shell.engine->result(ask, [v isKindOfClass:NSString.class] ? Json(str(v)) : Json());
              return;
            }
            NSString *said = e.userInfo[@"WKJavaScriptExceptionMessage"];
            if (![said containsString:@"SyntaxError"]) return failed(e);
            // Not one expression: some statements then.
            [web evaluateJavaScript:code inFrame:nil inContentWorld:world completionHandler:^(Any r, NSError *e2) {
              if (e2 && e2.code != WKErrorJavaScriptResultTypeIsUnsupported) return failed(e2);
              NSData *d = r && !e2 ? [NSJSONSerialization dataWithJSONObject:r options:NSJSONWritingFragmentsAllowed error:nil] : nil;
              if (shell.engine) shell.engine->result(ask, std::string(static_cast<const char *>(d.bytes), d.length));
            }];
          }];
}

// Files dragged out of the page (webContents.startDrag).
void Window::drag(const Json &m) {
  if (!pressed || !(NSEvent.pressedMouseButtons & 1)) return;
  NSImage *icon = picture(m["icon"].s());
  const NSPoint at = [web_ convertPoint:win_.mouseLocationOutsideOfEventStream fromView:nil];
  const NSSize size = icon ? icon.size : NSMakeSize(32, 32);
  NSMutableArray *l = [NSMutableArray array];
  for (const Json &f : m["files"].list()) {
    NSString *path = td::ns(f.s());
    NSDraggingItem *i = [[NSDraggingItem alloc] initWithPasteboardWriter:[NSURL fileURLWithPath:path]];
    [i setDraggingFrame:NSMakeRect(at.x - size.width / 2, at.y - size.height / 2, size.width, size.height) contents:icon ? icon : [NSWorkspace.sharedWorkspace iconForFile:path]];
    [l addObject:i];
  }
  if (l.count) [web_ beginDraggingSessionWithItems:l event:pressed source:page_];
}

// ---- keys the engine sees first (webContents 'before-input-event') ----

bool Window::key(NSEvent *e) {
  if (!keys_) return false;
  const auto k = macKeys().find(e.keyCode);
  const char *code = k == macKeys().end() ? "" : k->second.code;
  const NSEventModifierFlags f = e.modifierFlags;
  bool down = e.type == NSEventTypeKeyDown;
  if (e.type == NSEventTypeFlagsChanged) {
    static const std::map<int, NSUInteger> bits{{54, 0x10}, {55, 0x08}, {56, 0x02}, {60, 0x04}, {58, 0x20}, {61, 0x40}, {59, 0x01}, {62, 0x2000}, {57, NSEventModifierFlagCapsLock}, {63, NSEventModifierFlagFunction}};
    const auto b = bits.find(e.keyCode);
    if (b == bits.end()) return false;
    down = f & b->second;
    // One that a program made up may lack the bit of the side it's on.
    static const std::map<int, NSUInteger> any{{54, NSEventModifierFlagCommand}, {55, NSEventModifierFlagCommand}, {56, NSEventModifierFlagShift}, {60, NSEventModifierFlagShift}, {58, NSEventModifierFlagOption}, {61, NSEventModifierFlagOption}, {59, NSEventModifierFlagControl}, {62, NSEventModifierFlagControl}};
    if (const auto a = any.find(e.keyCode); a != any.end() && !(f & 0xffff)) down = f & a->second;
  } else if (!down && (f & NSEventModifierFlagCommand)) return false; // macOS keeps these to itself
  std::string key;
  if (k != macKeys().end() && k->second.key) key = k->second.key;
  else if (e.type != NSEventTypeFlagsChanged) {
    NSString *c = e.characters;
    if (!c.length || [c characterAtIndex:0] < 32) c = e.charactersIgnoringModifiers;
    key = str(c);
  }
  const std::string side = code;
  const auto ends = [&](const char *t) { const size_t n = strlen(t); return side.size() > n && side.compare(side.size() - n, n, t) == 0; };
  const bool mod = e.type == NSEventTypeFlagsChanged;
  const int n = ++keyN_;
  held_[n] = e;
  event("input", {{"n", n}, {"type", down ? "keyDown" : "keyUp"}, {"key", key}, {"code", code}, {"isAutoRepeat", !mod && e.isARepeat}, {"isComposing", false}, {"shift", bool(f & NSEventModifierFlagShift)},
                  {"control", bool(f & NSEventModifierFlagControl)}, {"alt", bool(f & NSEventModifierFlagOption)}, {"meta", bool(f & NSEventModifierFlagCommand)}, {"location", mod && ends("Left") ? 1 : mod && ends("Right") ? 2 : side.rfind("Numpad", 0) == 0 ? 3 : 0}});
  return true;
}

// ---- the window ----

void Window::on(const std::string &op, const Json &m, Json &out) {
  if (op == "win.draw" || op == "win.image") { if (drawn_) drawn_->on(op, m); }
  else if (op == "win.js") js(m["code"].s());
  else if (op == "win.set") set(m["k"].s(), m["v"]);
  else if (op == "win.load") {
    NSString *s = td::ns(m["url"].s());
    NSURL *u = [NSURL URLWithString:s];
    if (!u) return load("fail", "not an address: " + m["url"].s());
    if (shut_) shut_->ready([this, u] { open(u); });
    else open(u);
  } else if (op == "win.reload") [web_ reloadFromOrigin];
  else if (op == "win.eval") eval(m);
  else if (op == "win.css") {
    // A style sheet of the page's own list, put there from a world the page doesn't see.
    static WKContentWorld *const world = [WKContentWorld worldWithName:@"tdcss"];
    [web_ callAsyncJavaScript:@"const all = globalThis.tdcss || (globalThis.tdcss = {}); const was = all[key]; delete all[key];"
                              @"const l = [...document.adoptedStyleSheets].filter((s) => s !== was);"
                              @"if (css) { const s = all[key] = new CSSStyleSheet(); s.replaceSync(css); l.push(s); }"
                              @"document.adoptedStyleSheets = l;"
                    arguments:@{@"key" : td::ns(m["key"].s()), @"css" : td::ns(m["css"].s())}
                      inFrame:nil
               inContentWorld:world
            completionHandler:nil];
  } else if (op == "win.zoom") web_.pageZoom = m["z"].num(1);
  else if (op == "win.mute") tell(web_, "_setPageMuted:", m["on"] ? 1 : 0);
  else if (op == "win.tools") {
    const SEL inspector = sel_registerName("_inspector"), show = sel_registerName("show");
    if (![web_ respondsToSelector:inspector]) return;
    Any i = reinterpret_cast<Any (*)(Any, SEL)>(objc_msgSend)(web_, inspector);
    if ([i respondsToSelector:show]) reinterpret_cast<void (*)(Any, SEL)>(objc_msgSend)(i, show);
  } else if (op == "win.show") show(bool(m["on"]), bool(m["focus"]));
  else if (op == "win.focus" && within_) [web_.window makeFirstResponder:web_];
  else if (within_ && (op == "win.blur" || op == "win.raise")) {}
  else if (op == "win.focus") {
    [NSApp activateIgnoringOtherApps:YES];
    focusable_ ? [win_ makeKeyAndOrderFront:nil] : [win_ orderFrontRegardless];
  } else if (op == "win.blur") [win_ orderOut:nil], [win_ orderBack:nil];
  else if (op == "win.raise") [win_ orderWindow:NSWindowAbove relativeTo:0];
  else if (op == "win.handle") out = int(win_.windowNumber);
  else if (op == "win.edit") {
    static const std::map<std::string, SEL> all{{"copy", @selector(copy:)}, {"cut", @selector(cut:)}, {"paste", @selector(paste:)}, {"pasteAndMatchStyle", NSSelectorFromString(@"pasteAsPlainText:")},
                                                {"selectAll", @selector(selectAll:)}, {"undo", NSSelectorFromString(@"undo:")}, {"redo", NSSelectorFromString(@"redo:")}, {"delete", @selector(delete:)}};
    if (const auto x = all.find(m["what"].s()); x != all.end()) [NSApp sendAction:x->second to:web_ from:nil];
  } else if (op == "win.drag") drag(m);
  else if (op == "win.key") { // the engine has no use for it: on it goes
    const auto x = held_.find(m["n"].i());
    if (x == held_.end()) return;
    NSEvent *e = x->second;
    held_.erase(x);
    if (!m["go"]) return;
    gAgain = true;
    [NSApp sendEvent:e];
    gAgain = false;
  }
}

// In the points of the page it lies over, from its top left.
void Window::place(const Json &b) {
  const double w = std::max(1, b["width"].i()), h = std::max(1, b["height"].i());
  web_.frame = NSMakeRect(b["x"].num(), NSHeight(web_.superview.bounds) - b["y"].num() - h, w, h);
}

void Window::set(const std::string &k, const Json &v) {
  if (within_) { // the window it lies in has the rest
    if (k == "bounds") place(v);
    else if (k == "keys") keys_ = bool(v);
    return;
  }
  if (k == "bounds") {
    if (!(win_.styleMask & NSWindowStyleMaskFullScreen) && !turning_) [win_ setFrame:frame(v["x"].num(), v["y"].num(), std::max(1, v["width"].i()), std::max(1, v["height"].i())) display:YES];
  } else if (k == "title") win_.title = td::ns(v.s()), buttons();
  else if (k == "top") level(bool(v["on"]), v["level"].s());
  else if (k == "max") {
    if (!(win_.styleMask & NSWindowStyleMaskFullScreen) && bool(v) != zoomed()) [win_ zoom:nil];
  } else if (k == "min") v ? [win_ miniaturize:nil] : [win_ deminiaturize:nil];
  else if (k == "full") full(bool(v));
  else if (k == "focusable") focusable_ = bool(v);
  else if (k == "resizable") {
    resizable_ = bool(v);
    win_.styleMask = resizable_ ? win_.styleMask | NSWindowStyleMaskResizable : win_.styleMask & ~NSWindowStyleMaskResizable;
    buttons();
  } else if (k == "movable") win_.movable = bool(v);
  else if (k == "minSize") minW_ = v.at(0).num(), minH_ = v.at(1).num(), limits();
  else if (k == "maxSize") maxW_ = v.at(0).num(), maxH_ = v.at(1).num(), limits();
  else if (k == "aspect") aspect_ = v["r"].num(), aspectW_ = v["width"].num(), aspectH_ = v["height"].num();
  else if (k == "opacity") win_.alphaValue = v.num(1);
  else if (k == "desktop") win_.level = bool(v) ? CGWindowLevelForKey(kCGDesktopIconWindowLevelKey) + 1 : NSNormalWindowLevel; // just above its icons, under every window
  else if (k == "everywhere") {
    NSWindowCollectionBehavior b = win_.collectionBehavior;
    b = v["on"] ? b | NSWindowCollectionBehaviorCanJoinAllSpaces : b & ~NSWindowCollectionBehaviorCanJoinAllSpaces;
    if (v["on"] && v["full"]) b = (b & ~(NSWindowCollectionBehaviorFullScreenPrimary | NSWindowCollectionBehaviorFullScreenNone)) | NSWindowCollectionBehaviorFullScreenAuxiliary;
    win_.collectionBehavior = b;
  } else if (k == "flash") {
    static NSInteger asked = 0;
    v ? void(asked = [NSApp requestUserAttention:NSInformationalRequest]) : [NSApp cancelUserAttentionRequest:asked];
  } else if (k == "parent") {
    [win_.parentWindow removeChildWindow:win_];
    // Put in front of it when both show: a child window shows with its parent.
    Window *p = shell_.window(v);
    if (p && shown_) [p->ns() addChildWindow:win_ ordered:NSWindowAbove];
    parent_ = p ? p->id() : 0;
  } else if (k == "through") {
    win_.ignoresMouseEvents = bool(v["on"]);
    win_.acceptsMouseMovedEvents = !v["on"] || v["forward"];
  } else if (k == "background") {
    if (!transparent_) background(v.s());
  } else if (k == "shadow") win_.hasShadow = bool(v);
  else if (k == "protect") win_.sharingType = v ? NSWindowSharingNone : NSWindowSharingReadOnly;
  else if (k == "vibrancy") vibrancy(v.s());
  else if (k == "keys") keys_ = bool(v);
}

void Window::background(const std::string &c) {
  NSColor *k = colour(c);
  win_.opaque = k.alphaComponent >= 1;
  win_.backgroundColor = k;
}

void Window::level(bool on, const std::string &name) {
  static const std::map<std::string, NSInteger> all{{"normal", NSNormalWindowLevel}, {"floating", NSFloatingWindowLevel}, {"torn-off-menu", NSTornOffMenuWindowLevel}, {"modal-panel", NSModalPanelWindowLevel}, {"main-menu", NSMainMenuWindowLevel},
                                                    {"status", NSStatusWindowLevel}, {"pop-up-menu", NSPopUpMenuWindowLevel}, {"screen-saver", NSScreenSaverWindowLevel}, {"dock", NSNormalWindowLevel + 20}};
  const auto x = all.find(name);
  win_.level = !on ? NSNormalWindowLevel : x == all.end() ? NSFloatingWindowLevel : x->second;
}

void Window::limits() {
  const NSSize least = NSMakeSize(minW_, minH_), most = NSMakeSize(maxW_ > 0 ? maxW_ : FLT_MAX, maxH_ > 0 ? maxH_ : FLT_MAX);
  if (contentSize_) win_.contentMinSize = least, win_.contentMaxSize = most;
  else win_.minSize = least, win_.maxSize = most;
}

void Window::vibrancy(const std::string &name) {
  static const std::map<std::string, NSVisualEffectMaterial> all{
      {"titlebar", NSVisualEffectMaterialTitlebar}, {"selection", NSVisualEffectMaterialSelection}, {"menu", NSVisualEffectMaterialMenu}, {"popover", NSVisualEffectMaterialPopover}, {"sidebar", NSVisualEffectMaterialSidebar},
      {"header", NSVisualEffectMaterialHeaderView}, {"sheet", NSVisualEffectMaterialSheet}, {"window", NSVisualEffectMaterialWindowBackground}, {"hud", NSVisualEffectMaterialHUDWindow}, {"fullscreen-ui", NSVisualEffectMaterialFullScreenUI},
      {"tooltip", NSVisualEffectMaterialToolTip}, {"content", NSVisualEffectMaterialContentBackground}, {"under-window", NSVisualEffectMaterialUnderWindowBackground}, {"under-page", NSVisualEffectMaterialUnderPageBackground}};
  const auto x = all.find(name);
  if (x == all.end()) {
    [glass_ removeFromSuperview], glass_ = nil;
    return;
  }
  if (!glass_) {
    glass_ = [[NSVisualEffectView alloc] initWithFrame:win_.contentView.bounds];
    glass_.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    glass_.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    glass_.state = effect_ ? NSVisualEffectStateActive : NSVisualEffectStateFollowsWindowActiveState;
    [win_.contentView addSubview:glass_ positioned:NSWindowBelow relativeTo:web_];
  }
  glass_.material = x->second;
}

// Where the three buttons are over a page that has the title bar's place: 12, 11 from the corner, as in Electron.
void Window::buttons() {
  if (inset_ && !(win_.styleMask & NSWindowStyleMaskFullScreen) && !turning_) insetButtons(win_);
}
void insetButtons(NSWindow *win) {
  NSButton *close = [win standardWindowButton:NSWindowCloseButton], *mini = [win standardWindowButton:NSWindowMiniaturizeButton], *zoom = [win standardWindowButton:NSWindowZoomButton];
  NSView *bar = close.superview.superview;
  if (!bar) return;
  const double w = NSWidth(close.frame), h = NSHeight(close.frame), between = fabs(NSMinX(mini.frame) - NSMinX(close.frame));
  const bool turned = NSApp.userInterfaceLayoutDirection == NSUserInterfaceLayoutDirectionRightToLeft;
  NSRect r = bar.frame;
  r.size.height = h + 2 * 11, r.origin.y = NSHeight(win.frame) - r.size.height;
  bar.frame = r;
  double x = turned ? NSWidth(win.frame) - 12 - w : 12;
  for (NSButton *b in @[ close, mini, zoom ]) [b setFrameOrigin:NSMakePoint(x, (NSHeight(b.superview.frame) - h) / 2)], x += turned ? -between : between;
}

void Window::full(bool on) {
  wantFull_ = on, asked_ = turning_;
  if (turning_ || on == bool(win_.styleMask & NSWindowStyleMaskFullScreen)) return;
  [win_ toggleFullScreen:nil];
}
void Window::turned() {
  turning_ = false;
  const bool is = win_.styleMask & NSWindowStyleMaskFullScreen;
  buttons(), state();
  if (asked_ && wantFull_ != is) full(wantFull_); // changed its mind on the way
  asked_ = false;
}

void Window::resized() {
  wide_ = false, sizing_ = false;
  buttons(), state();
  event("resized");
}

// The page's shape kept while an edge is dragged (setAspectRatio): by the side that was moved.
NSSize Window::resizing(NSSize to) {
  if (aspect_ <= 0) return to;
  const NSSize now = win_.frame.size, in = [win_ contentRectForFrameRect:win_.frame].size;
  if (!sizing_ && !NSEqualSizes(now, to)) sizing_ = true, wide_ = fabs(to.width - now.width) > fabs(to.height - now.height);
  const double w = now.width - in.width + aspectW_, h = now.height - in.height + aspectH_; // what isn't part of the shape
  const NSSize least = win_.minSize;
  if (wide_) {
    to.width = std::max(to.width, least.width);
    to.height = round((to.width - w) / aspect_ + h);
    if (to.height < least.height) to.height = least.height, to.width = round((to.height - h) * aspect_ + w);
  } else {
    to.height = std::max(to.height, least.height);
    to.width = round((to.height - h) * aspect_ + w);
    if (to.width < least.width) to.width = least.width, to.height = round((to.width - w) / aspect_ + h);
  }
  return to;
}

void Window::show(bool on, bool focus) {
  if (within_) {
    web_.hidden = !on;
    if (on && focus) [web_.window makeFirstResponder:web_];
    return;
  }
  if (drawn_) drawn_->seen(on);
  if (!on) {
    shown_ = false, last_.clear();
    [win_.parentWindow removeChildWindow:win_];
    [win_ orderOut:nil];
    return;
  }
  shown_ = true;
  if (Window *p = parent_ ? shell_.window(parent_) : nullptr; p && !win_.parentWindow) [p->ns() addChildWindow:win_ ordered:NSWindowAbove];
  if (focus && focusable_) {
    [NSApp activateIgnoringOtherApps:YES];
    [win_ makeKeyAndOrderFront:nil];
  } else [win_ orderFrontRegardless];
  buttons(), state();
}

bool Window::zoomed() const {
  if (win_.styleMask & NSWindowStyleMaskResizable) return win_.zoomed;
  return NSEqualRects(win_.frame, win_.screen.visibleFrame);
}

Json Window::told() const {
  Json m = now_ ? now_ : Json{{"id", id_}};
  m.set("shown", shown_), m.set("focusable", focusable_);
  return m;
}

void Window::state() {
  if (within_ || !shown_ || turning_) return;
  const NSRect f = win_.frame, in = [win_ contentRectForFrameRect:f];
  const bool is = win_.styleMask & NSWindowStyleMaskFullScreen;
  const Json m{{"e", "state"}, {"id", id_}, {"bounds", json(f)},
               {"inset", Json{{"x", lround(NSMinX(in) - NSMinX(f))}, {"y", lround(NSMaxY(f) - NSMaxY(in))}, {"width", lround(NSWidth(f) - NSWidth(in))}, {"height", lround(NSHeight(f) - NSHeight(in))}}},
               {"focused", bool(win_.keyWindow)}, {"max", !is && zoomed()}, {"min", bool(win_.miniaturized)}, {"full", is}};
  std::string s = m.text();
  if (s == last_ || !shell_.engine) return;
  last_ = std::move(s), now_ = m;
  shell_.event(m);
}

// With no window left: our own pages' store is on the disk, and WebKit's network program stays for as long as we hold it.
// Others stay: a page from the web may be signed in by what is only in memory.
void forgetOwn() { gStores.erase(""); }

// WebKit's graphics program (7 MB) waits for the next page until macOS is short of memory. With no page left nothing is in it,
// and the next one starts another, as the first one did.
void endGraphics() {
  const SEL s = sel_registerName("_gpuProcessIdentifier");
  if (![gPool respondsToSelector:s]) return;
  if (const pid_t p = reinterpret_cast<pid_t (*)(id, SEL)>(objc_msgSend)(gPool, s); p > 1) kill(p, SIGTERM);
}

} // namespace td
