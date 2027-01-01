// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Mac: NSURLSession, with the proxy and the certificates macOS has.
#include "fetch.h"
#import <Foundation/Foundation.h>

@interface TDFetch : NSObject <NSURLSessionDataDelegate> {
@public
  td::Fetch::Into *into;
  int hops;
  dispatch_semaphore_t over;
  std::string why;
  bool stopped;
}
@end

@implementation TDFetch
- (void)URLSession:(NSURLSession *)s dataTask:(NSURLSessionDataTask *)t didReceiveResponse:(NSURLResponse *)r completionHandler:(void (^)(NSURLSessionResponseDisposition))go {
  const long long n = r.expectedContentLength;
  if (r.URL) into->from(r.URL.absoluteString.UTF8String);
  if ([r isKindOfClass:NSHTTPURLResponse.class]) [((NSHTTPURLResponse *)r).allHeaderFields enumerateKeysAndObjectsUsingBlock:^(id k, id v, BOOL *) {
    self->into->header(std::string([k description].UTF8String) + ": " + [v description].UTF8String);
  }];
  const long status = [r isKindOfClass:NSHTTPURLResponse.class] ? ((NSHTTPURLResponse *)r).statusCode : 0;
  stopped = !into->head(int(status), n > 0 ? uint64_t(n) : 0);
  go(stopped ? NSURLSessionResponseCancel : NSURLSessionResponseAllow);
}
- (void)URLSession:(NSURLSession *)s dataTask:(NSURLSessionDataTask *)t didReceiveData:(NSData *)d {
  [d enumerateByteRangesUsingBlock:^(const void *b, NSRange r, BOOL *stop) {
    if (!self->stopped && !self->into->data(static_cast<const char *>(b), r.length)) self->stopped = true, *stop = YES, [t cancel];
  }];
}
- (void)URLSession:(NSURLSession *)s task:(NSURLSessionTask *)t willPerformHTTPRedirection:(NSHTTPURLResponse *)r newRequest:(NSURLRequest *)q completionHandler:(void (^)(NSURLRequest *))go {
  const bool was = [t.originalRequest.URL.scheme isEqualToString:@"https"], is = [q.URL.scheme isEqualToString:@"https"];
  go((was && !is) || hops-- <= 0 ? nil : q);
}
- (void)URLSession:(NSURLSession *)s task:(NSURLSessionTask *)t didCompleteWithError:(NSError *)e {
  if (e && !stopped) why = e.localizedDescription.UTF8String;
  dispatch_semaphore_signal(over);
}
@end

namespace td {

std::string fetchNow(const Fetch::Ask &ask, Fetch::Into &into) {
  @autoreleasepool {
    NSURL *url = [NSURL URLWithString:@(ask.url.c_str())];
    if (!url) return "The address isn’t a safe one";
    TDFetch *d = [TDFetch new];
    d->into = &into, d->over = dispatch_semaphore_create(0), d->stopped = false, d->hops = ask.hops;
    NSURLSessionConfiguration *c = NSURLSessionConfiguration.ephemeralSessionConfiguration; // nothing kept on the disk
    c.timeoutIntervalForRequest = ask.ms ? ask.ms / 1000.0 : 60;
    if (ask.ms) c.timeoutIntervalForResource = ask.ms / 1000.0;
    c.requestCachePolicy = NSURLRequestReloadIgnoringLocalCacheData;
    NSURLSession *s = [NSURLSession sessionWithConfiguration:c delegate:d delegateQueue:nil];
    NSMutableURLRequest *q = [NSMutableURLRequest requestWithURL:url];
    q.HTTPMethod = @(ask.method.c_str());
    if (ask.sends) q.HTTPBody = [NSData dataWithBytes:ask.body.data() length:ask.body.size()];
    for (const auto &[k, v] : ask.headers) [q setValue:@(v.c_str()) forHTTPHeaderField:@(k.c_str())];
    NSURLSessionDataTask *t = [s dataTaskWithRequest:q];
    [t resume];
    while (dispatch_semaphore_wait(d->over, dispatch_time(DISPATCH_TIME_NOW, 200 * NSEC_PER_MSEC)) != 0)
      if (into.ended()) [t cancel];
    [s finishTasksAndInvalidate];
    return d->stopped || into.ended() ? "" : d->why;
  }
}

} // namespace td
