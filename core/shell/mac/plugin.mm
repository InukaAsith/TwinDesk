// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's page (shared/plugin-windows.js): only files of its own folder load, nothing from the network but what its plugin streams to it
// (engine/plugstream.h). Every other request is refused by WebKit itself, before it's made.
#include "window.h"

using td::Json;

// What its plugin streams, for an <img> (WebKit plays no song from an address of its own kind: page/bridge.js gives those the real one).
@interface TDStream : NSObject <WKURLSchemeHandler, NSURLSessionDataDelegate>
@property(copy) NSString *ours, *from; // td-stream://<its own>/ and http://127.0.0.1:…/<its own>/
@end
@implementation TDStream {
  NSURLSession *_net;
  NSMapTable<NSURLSessionTask *, id<WKURLSchemeTask>> *_asked; // WebKit's, for as long as it still wants them; all on the main thread
}
- (void)webView:(WKWebView *)w startURLSchemeTask:(id<WKURLSchemeTask>)t {
  NSString *url = t.request.URL.absoluteString;
  NSURL *to = self.from.length && [url hasPrefix:self.ours] ? [NSURL URLWithString:[self.from stringByAppendingString:[url substringFromIndex:self.ours.length]]] : nil;
  if (!to) return [t didFailWithError:[NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorResourceUnavailable userInfo:nil]];
  if (!_net) {
    NSURLSessionConfiguration *c = NSURLSessionConfiguration.ephemeralSessionConfiguration;
    c.connectionProxyDictionary = @{}, c.URLCache = nil, c.HTTPShouldSetCookies = NO;
    _net = [NSURLSession sessionWithConfiguration:c delegate:self delegateQueue:NSOperationQueue.mainQueue];
    _asked = [NSMapTable strongToStrongObjectsMapTable];
  }
  NSMutableURLRequest *r = [NSMutableURLRequest requestWithURL:to];
  [r setValue:@"identity" forHTTPHeaderField:@"Accept-Encoding"];
  if (NSString *part = [t.request valueForHTTPHeaderField:@"Range"]) [r setValue:part forHTTPHeaderField:@"Range"];
  NSURLSessionDataTask *d = [_net dataTaskWithRequest:r];
  [_asked setObject:t forKey:d];
  [d resume];
}
- (void)webView:(WKWebView *)w stopURLSchemeTask:(id<WKURLSchemeTask>)t { // to say anything to it after this is an exception
  for (NSURLSessionTask *d in _asked.keyEnumerator.allObjects) if ([_asked objectForKey:d] == t) [_asked removeObjectForKey:d], [d cancel];
}
- (void)URLSession:(NSURLSession *)s task:(NSURLSessionTask *)d willPerformHTTPRedirection:(NSHTTPURLResponse *)r newRequest:(NSURLRequest *)q completionHandler:(void (^)(NSURLRequest *))say { say(nil); }
- (void)URLSession:(NSURLSession *)s dataTask:(NSURLSessionDataTask *)d didReceiveResponse:(NSURLResponse *)r completionHandler:(void (^)(NSURLSessionResponseDisposition))say {
  id<WKURLSchemeTask> t = [_asked objectForKey:d];
  if (!t) return say(NSURLSessionResponseCancel);
  NSHTTPURLResponse *h = static_cast<NSHTTPURLResponse *>(r);
  [t didReceiveResponse:[[NSHTTPURLResponse alloc] initWithURL:t.request.URL statusCode:h.statusCode HTTPVersion:@"HTTP/1.1" headerFields:h.allHeaderFields]];
  say(NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession *)s dataTask:(NSURLSessionDataTask *)d didReceiveData:(NSData *)b { [[_asked objectForKey:d] didReceiveData:b]; }
- (void)URLSession:(NSURLSession *)s task:(NSURLSessionTask *)d didCompleteWithError:(NSError *)e {
  id<WKURLSchemeTask> t = [_asked objectForKey:d];
  [_asked removeObjectForKey:d];
  e ? [t didFailWithError:e] : [t didFinish];
}
- (void)end { [_asked removeAllObjects], [_net invalidateAndCancel]; } // it holds us until then
@end

namespace td {
namespace {

std::string escaped(const std::string &s) { // for a url-filter, a regular expression
  std::string o;
  for (const char c : s) {
    if (strchr("\\^$.|?*+()[]{}", c)) o += '\\';
    o += c;
  }
  return o;
}

} // namespace

Plugin::Plugin(WKWebViewConfiguration *on, const std::string &cache, const Json &o) : stream_(o["stream"].s()) {
  const std::string id = o["partition"].s().substr(7), &root = o["root"].s();
  serves_ = [TDStream new];
  serves_.ours = ns("td-stream://" + id + "/"), serves_.from = ns(stream_);
  [on setURLSchemeHandler:serves_ forURLScheme:@"td-stream"];
  const auto rule = [](const std::string &what, const char *then) { return Json{{"trigger", Json{{"url-filter", what}, {"url-filter-is-case-sensitive", true}}}, {"action", Json{{"type", then}}}}; };
  Json l = Json::List{rule(".*", "block")};
  for (const std::string &x : {"^" + escaped(root), std::string("^data:"), std::string("^blob:"), "^td-stream://" + escaped(id) + "/", "^" + escaped(stream_)}) if (x.size() > 1) l.push(rule(x, "ignore-previous-rules"));
  WKContentRuleListStore *store = WKContentRuleListStore.defaultStore;
  if (!cache.empty()) {
    NSURL *at = [NSURL fileURLWithPath:ns(cache + "/filters") isDirectory:YES];
    if ([NSFileManager.defaultManager createDirectoryAtURL:at withIntermediateDirectories:YES attributes:nil error:nil]) store = [WKContentRuleListStore storeWithURL:at];
  }
  const std::weak_ptr<Plugin *> me = me_;
  [store compileContentRuleListForIdentifier:ns(id) encodedContentRuleList:ns(l.text()) completionHandler:^(WKContentRuleList *f, NSError *e) {
    if (!f) return void(fprintf(stderr, "[shell] a plugin's page stays shut: %s\n", str(e.localizedDescription).c_str())); // never open to all
    const auto a = me.lock();
    if (!a) return;
    (*a)->filter_ = f;
    if ((*a)->then_) std::exchange((*a)->then_, nullptr)();
  }];
}
Plugin::~Plugin() { [serves_ end]; }

void Plugin::ready(std::function<void()> fn) { filter_ ? fn() : void(then_ = std::move(fn)); }

void Plugin::shut(WKWebView *v) {
  [v.configuration.userContentController removeAllContentRuleLists];
  [v.configuration.userContentController addContentRuleList:filter_];
}

// A page with a policy of its own says td-stream: in it: where a song really comes from is that too. nil: as it is.
NSData *Plugin::page(NSURL *u) const {
  if (stream_.empty() || !u.fileURL) return nil;
  NSData *d = [NSData dataWithContentsOfFile:u.path];
  std::string s(static_cast<const char *>(d.bytes), d.length);
  if (s.find("Content-Security-Policy") == s.npos || s.find("td-stream:") == s.npos) return nil;
  const std::string there = stream_.substr(0, stream_.find('/', strlen("http://")));
  for (size_t at = 0; (at = s.find("td-stream:", at)) != s.npos;) {
    at += strlen("td-stream:");
    if (at < s.size() && s[at] != '/') s.insert(at, " " + there), at += there.size() + 1;
  }
  return [NSData dataWithBytes:s.data() length:s.size()];
}

} // namespace td
