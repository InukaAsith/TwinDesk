// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TdStream -> VideoToolbox -> Metal. Every picture is drawn the moment it's decoded, the newest one only.
#import <Cocoa/Cocoa.h>
#import <CoreMedia/CoreMedia.h>
#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>
#import <VideoToolbox/VideoToolbox.h>
#include "../picture.h"
#include "../screen.h"
#include <mutex>
#include <simd/simd.h>

static NSString *const kShader = @R"(
#include <metal_stdlib>
using namespace metal;
struct V { float4 at [[position]]; float2 uv; };
vertex V vert(uint i [[vertex_id]], constant float2 &fit [[buffer(0)]]) {
  float2 p = float2(i & 1, i >> 1);
  return { float4((p * 2 - 1) * fit * float2(1, -1), 0, 1), p };
}
fragment float4 frag(V v [[stage_in]], texture2d<float> y [[texture(0)]], texture2d<float> c [[texture(1)]]) {
  constexpr sampler s(filter::linear);
  float l = (y.sample(s, v.uv).r - 16.0 / 255) * 255 / 219;
  float2 uv = (c.sample(s, v.uv).rg - 128.0 / 255) * 255 / 224;
  return float4(l + 1.5748 * uv.y, l - 0.1873 * uv.x - 0.4681 * uv.y, l + 1.8556 * uv.x, 1); // BT.709
}
)";

// What the window says about itself.
@interface TDWindow : NSObject <NSWindowDelegate>
@property(nonatomic, copy) void (^told)(const char *);
@end
@implementation TDWindow
- (BOOL)windowShouldClose:(NSWindow *)w {
  if (self.told) self.told("closed");
  return NO;
}
- (void)windowDidMiniaturize:(NSNotification *)n {
  if (self.told) self.told("minimized");
}
- (void)windowDidDeminiaturize:(NSNotification *)n {
  if (self.told) self.told("restored");
}
@end

namespace td {

class MacView final : public View {
public:
  MacView(bool window, const std::string &title, bool hidden) {
    if (!window) return;
    device_ = MTLCreateSystemDefaultDevice();
    if (!device_) return;
    commands_ = [device_ newCommandQueue];
    NSError *e = nil;
    id<MTLLibrary> lib = [device_ newLibraryWithSource:kShader options:nil error:&e];
    MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
    d.vertexFunction = [lib newFunctionWithName:@"vert"];
    d.fragmentFunction = [lib newFunctionWithName:@"frag"];
    d.colorAttachments[0].pixelFormat = MTLPixelFormatBGRA8Unorm;
    pipeline_ = lib ? [device_ newRenderPipelineStateWithDescriptor:d error:&e] : nil;
    CVMetalTextureCacheCreate(nullptr, nullptr, device_, nullptr, &cache_);
    layer_ = [CAMetalLayer layer];
    layer_.device = device_;
    layer_.pixelFormat = MTLPixelFormatBGRA8Unorm;
    layer_.framebufferOnly = YES;
    layer_.maximumDrawableCount = 2; // nothing waits behind the picture on the screen
    layer_.displaySyncEnabled = NO;
    CGColorSpaceRef space = CGColorSpaceCreateWithName(kCGColorSpaceITUR_709);
    layer_.colorspace = space;
    CGColorSpaceRelease(space);
    window_ = [[NSWindow alloc] initWithContentRect:NSMakeRect(80, 80, 960, 600)
                                          styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable
                                            backing:NSBackingStoreBuffered defer:NO];
    window_.title = @(title.c_str());
    window_.releasedWhenClosed = NO;
    window_.collectionBehavior = NSWindowCollectionBehaviorFullScreenPrimary;
    window_.contentView.layer = layer_;
    window_.contentView.wantsLayer = YES;
    if (!hidden) [window_ makeKeyAndOrderFront:nil];
  }

  ~MacView() override {
    std::lock_guard<std::mutex> l(m_);
    closeDecoder();
    if (cache_) CFRelease(cache_);
    window_.delegate = nil;
    [window_ orderOut:nil];
  }

  void clear() override {
    std::lock_guard<std::mutex> l(m_);
    closeDecoder();
    sets_.clear();
    if (!pipeline_ || !layer_.drawableSize.width) return;
    @autoreleasepool {
      if (id<CAMetalDrawable> to = [layer_ nextDrawable]) { // black
        MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
        pass.colorAttachments[0].texture = to.texture;
        pass.colorAttachments[0].loadAction = MTLLoadActionClear;
        pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 1);
        pass.colorAttachments[0].storeAction = MTLStoreActionStore;
        id<MTLCommandBuffer> b = [commands_ commandBuffer];
        [[b renderCommandEncoderWithDescriptor:pass] endEncoding];
        [b presentDrawable:to];
        [b commit];
      }
    }
  }
  // These three on the main thread, as AppKit wants.
  void onWindow(std::function<void(const char *)> fn) override {
    if (!window_) return fn("failed");
    delegate_ = [TDWindow new];
    delegate_.told = ^(const char *what) { fn(what); };
    window_.delegate = delegate_;
    fn("shown");
  }
  void title(const std::string &t) override { window_.title = @(t.c_str()) ?: @"TwinDesk"; }
  void front() override {
    [window_ deminiaturize:nil];
    [window_ makeKeyAndOrderFront:nil];
  }
  void full(bool on) override {
    if (window_ && on != ((window_.styleMask & NSWindowStyleMaskFullScreen) != 0)) [window_ toggleFullScreen:nil];
  }
  void top(bool on) override { window_.level = on ? NSFloatingWindowLevel : NSNormalWindowLevel; }

  bool frame(const uint8_t *data, size_t len, uint32_t at) override {
    Picture p;
    if (!read(data, len, p)) return false;
    std::lock_guard<std::mutex> l(m_);
    const auto all = nals(p.data, p.len);
    if (p.key && !openDecoder(p, all)) return false;
    if (!dec_) return false;
    // Lengths in place of the start codes, the parameter sets left out: they're in the format.
    size_t n = 0;
    for (const auto &x : all) if (!isParameter(p.codec, nalType(p.codec, x))) n += 4 + x.len;
    if (!n) return false;
    CMBlockBufferRef block = nullptr;
    if (CMBlockBufferCreateWithMemoryBlock(nullptr, nullptr, n, nullptr, nullptr, 0, n, kCMBlockBufferAssureMemoryNowFlag, &block) != noErr) return false;
    size_t i = 0;
    for (const auto &x : all) {
      if (isParameter(p.codec, nalType(p.codec, x))) continue;
      const uint8_t head[4] = {uint8_t(x.len >> 24), uint8_t(x.len >> 16), uint8_t(x.len >> 8), uint8_t(x.len)};
      CMBlockBufferReplaceDataBytes(head, block, i, 4);
      CMBlockBufferReplaceDataBytes(x.data, block, i + 4, x.len);
      i += 4 + x.len;
    }
    CMSampleBufferRef sample = nullptr;
    const OSStatus made = CMSampleBufferCreateReady(nullptr, block, format_, 1, 0, nullptr, 1, &n, &sample);
    CFRelease(block);
    if (made != noErr) return false;
    const OSStatus s = VTDecompressionSessionDecodeFrame(dec_, sample, kVTDecodeFrame_1xRealTimePlayback, (void *)(uintptr_t)at, nullptr);
    CFRelease(sample);
    return s == noErr;
  }

private:
  bool openDecoder(const Picture &p, const std::vector<Nal> &all) {
    std::vector<const uint8_t *> sets;
    std::vector<size_t> sizes;
    std::vector<uint8_t> flat;
    for (const auto &x : all)
      if (isParameter(p.codec, nalType(p.codec, x))) {
        sets.push_back(x.data), sizes.push_back(x.len);
        flat.insert(flat.end(), x.data, x.data + x.len);
      }
    if (dec_ && flat == sets_) return true; // the same as before: carry on
    CMVideoFormatDescriptionRef f = nullptr;
    const OSStatus s = p.codec == H265 ? CMVideoFormatDescriptionCreateFromHEVCParameterSets(nullptr, sets.size(), sets.data(), sizes.data(), 4, nullptr, &f)
                                       : CMVideoFormatDescriptionCreateFromH264ParameterSets(nullptr, sets.size(), sets.data(), sizes.data(), 4, &f);
    if (s != noErr) return false;
    closeDecoder();
    format_ = f;
    sets_ = flat;
    NSDictionary *want = @{(id)kCVPixelBufferPixelFormatTypeKey: @(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange), (id)kCVPixelBufferMetalCompatibilityKey: @YES};
    VTDecompressionOutputCallbackRecord cb = {decodedOne, this};
    if (VTDecompressionSessionCreate(nullptr, format_, nullptr, (__bridge CFDictionaryRef)want, &cb, &dec_) != noErr) return dec_ = nullptr, false;
    VTSessionSetProperty(dec_, kVTDecompressionPropertyKey_RealTime, kCFBooleanTrue);
    return true;
  }

  void closeDecoder() {
    if (dec_) {
      VTDecompressionSessionWaitForAsynchronousFrames(dec_);
      VTDecompressionSessionInvalidate(dec_);
      CFRelease(dec_);
      dec_ = nullptr;
    }
    if (format_) CFRelease(format_);
    format_ = nullptr;
  }

  static void decodedOne(void *ctx, void *ref, OSStatus status, VTDecodeInfoFlags, CVImageBufferRef img, CMTime, CMTime) {
    auto *self = static_cast<MacView *>(ctx);
    if (status != noErr || !img) return;
    if (self->pipeline_) self->draw(img);
    if (self->pixels) self->hand(img);
    if (self->decoded) self->decoded(uint32_t(uintptr_t(ref)), (int)CVPixelBufferGetWidth(img), (int)CVPixelBufferGetHeight(img));
  }

  void hand(CVPixelBufferRef px) {
    if (CVPixelBufferLockBaseAddress(px, kCVPixelBufferLock_ReadOnly) != kCVReturnSuccess) return;
    Pixels p;
    p.y = (const uint8_t *)CVPixelBufferGetBaseAddressOfPlane(px, 0), p.u = (const uint8_t *)CVPixelBufferGetBaseAddressOfPlane(px, 1), p.v = p.u + 1;
    p.yStride = (int)CVPixelBufferGetBytesPerRowOfPlane(px, 0), p.cStride = (int)CVPixelBufferGetBytesPerRowOfPlane(px, 1), p.cStep = 2;
    p.w = (int)CVPixelBufferGetWidth(px), p.h = (int)CVPixelBufferGetHeight(px);
    CFTypeRef m = CVBufferCopyAttachment(px, kCVImageBufferYCbCrMatrixKey, nullptr);
    p.bt709 = m && CFEqual(m, kCVImageBufferYCbCrMatrix_ITU_R_709_2);
    if (m) CFRelease(m);
    pixels(p);
    CVPixelBufferUnlockBaseAddress(px, kCVPixelBufferLock_ReadOnly);
  }

  void draw(CVPixelBufferRef px) {
    @autoreleasepool {
      const size_t w = CVPixelBufferGetWidth(px), h = CVPixelBufferGetHeight(px);
      CVMetalTextureRef y = nullptr, c = nullptr;
      CVMetalTextureCacheCreateTextureFromImage(nullptr, cache_, px, nullptr, MTLPixelFormatR8Unorm, w, h, 0, &y);
      CVMetalTextureCacheCreateTextureFromImage(nullptr, cache_, px, nullptr, MTLPixelFormatRG8Unorm, w / 2, h / 2, 1, &c);
      if (y && c) {
        if (layer_.drawableSize.width != w || layer_.drawableSize.height != h) layer_.drawableSize = CGSizeMake(w, h);
        if (id<CAMetalDrawable> to = [layer_ nextDrawable]) {
          MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
          pass.colorAttachments[0].texture = to.texture;
          pass.colorAttachments[0].loadAction = MTLLoadActionClear;
          pass.colorAttachments[0].storeAction = MTLStoreActionStore;
          id<MTLCommandBuffer> b = [commands_ commandBuffer];
          id<MTLRenderCommandEncoder> e = [b renderCommandEncoderWithDescriptor:pass];
          const simd_float2 fit = {1, 1};
          [e setRenderPipelineState:pipeline_];
          [e setVertexBytes:&fit length:sizeof fit atIndex:0];
          [e setFragmentTexture:CVMetalTextureGetTexture(y) atIndex:0];
          [e setFragmentTexture:CVMetalTextureGetTexture(c) atIndex:1];
          [e drawPrimitives:MTLPrimitiveTypeTriangleStrip vertexStart:0 vertexCount:4];
          [e endEncoding];
          [b presentDrawable:to];
          CVMetalTextureRef ky = y, kc = c; // until the GPU has read them
          y = c = nullptr;
          [b addCompletedHandler:^(id<MTLCommandBuffer>) { CFRelease(ky); CFRelease(kc); }];
          [b commit];
        }
      }
      if (y) CFRelease(y);
      if (c) CFRelease(c);
    }
  }

  std::mutex m_;
  VTDecompressionSessionRef dec_ = nullptr;
  CMVideoFormatDescriptionRef format_ = nullptr;
  std::vector<uint8_t> sets_;
  id<MTLDevice> device_ = nil;
  id<MTLCommandQueue> commands_ = nil;
  id<MTLRenderPipelineState> pipeline_ = nil;
  CVMetalTextureCacheRef cache_ = nullptr;
  CAMetalLayer *layer_ = nil;
  NSWindow *window_ = nil;
  TDWindow *delegate_ = nil;
};

std::unique_ptr<View> View::make(bool window, const std::string &title, bool hidden) { return std::make_unique<MacView>(window, title, hidden); }

} // namespace td
