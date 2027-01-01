// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#pragma once
#include "../framegen.h"
#include <mutex>
#include <memory>
#include <atomic>
#include <simd/simd.h>
#import <Metal/Metal.h>
#import <QuartzCore/CAMetalLayer.h>

namespace td {
// shared/framegen.js. Keep the normal decoder shader independent of these optional passes.
static NSString *const generation = @R"(
constexpr sampler linearSampler(filter::linear, address::clamp_to_edge);
float grey(texture2d<float> a, float2 p) {
  return dot(a.sample(linearSampler,p).rgb,float3(.299,.587,.114));
}
fragment float4 luma(V v [[stage_in]], texture2d<float> a [[texture(0)]]) {
  float2 d = 1.0 / float2(a.get_width(),a.get_height());
  float2 e = float2(d.x,-d.y);
  return float4(.25*(grey(a,v.uv-d)+grey(a,v.uv+d)+grey(a,v.uv-e)+grey(a,v.uv+e)));
}
float score(texture2d<float> a, texture2d<float> b, float2 base, float2 delta) {
  float s = 0;
  float2 size = float2(a.get_width(),a.get_height());
  for (int y=0;y<8;y+=2) for (int x=0;x<8;x+=2) {
    float2 q = base+float2(x,y)+.5;
    s += abs(a.sample(linearSampler,q/size,level(0)).r-b.sample(linearSampler,(q+delta)/size,level(0)).r);
  }
  return s+.002*(abs(delta.x)+abs(delta.y));
}
fragment float4 motion(V v [[stage_in]], texture2d<float> a [[texture(0)]], texture2d<float> b [[texture(1)]]) {
  float2 base = floor(v.at.xy)*8, best = float2(0);
  float zero = score(a,b,base,best), bs = zero;
  for (int pass=0;pass<2;pass++) {
    float2 center = best;
    int r = pass ? 1 : 16, jump = pass ? 1 : 2;
    for (int y=-r;y<=r;y+=jump) for (int x=-r;x<=r;x+=jump) {
      float2 delta = center+float2(x,y);
      float s = score(a,b,base,delta);
      if (s<bs) { best=delta; bs=s; }
    }
  }
  if (bs>zero*.8) best=float2(0);
  return float4(best/32+.5,saturate(1-bs/3),1);
}
fragment float4 presentFrame(V v [[stage_in]], texture2d<float> a [[texture(0)]], texture2d<float> b [[texture(1)]],
                            texture2d<float> mv [[texture(2)]], constant float &t [[buffer(0)]]) {
  if (t==1) return b.sample(linearSampler,v.uv);
  if (t==0) return a.sample(linearSampler,v.uv);
  float4 m = mv.sample(linearSampler,v.uv);
  float2 shift = (m.rg-.5)*128/float2(b.get_width(),b.get_height());
  if (t<0) return b.sample(linearSampler,v.uv+shift*t*step(.5,m.b));
  float4 p = a.sample(linearSampler,v.uv-shift*t), q = b.sample(linearSampler,v.uv+shift*(1-t));
  float unsure = max(smoothstep(.08,.2,dot(abs(p.rgb-q.rgb),float3(.333))),1-m.b);
  return mix(mix(p,q,t),t<.5?p:q,unsure);
}
)";

class Generated : public std::enable_shared_from_this<Generated> {
  using Texture = id<MTLTexture>;
  using Pipeline = id<MTLRenderPipelineState>;
  CAMetalLayer *layer_;
  id<MTLCommandQueue> queue_;
  Pipeline grey_ = nil, motion_ = nil, show_ = nil;
  Texture older_ = nil, newer_ = nil, a_ = nil, b_ = nil, field_ = nil;
  FrameTimes times_;
  std::mutex lock_;
  dispatch_source_t timer_ = nil;
  std::atomic<bool> active_{true};

  Texture target(NSUInteger w, NSUInteger h) {
    auto d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatBGRA8Unorm width:w height:h mipmapped:NO];
    d.usage = MTLTextureUsageShaderRead | MTLTextureUsageRenderTarget;
    d.storageMode = MTLStorageModePrivate;
    return [queue_.device newTextureWithDescriptor:d];
  }
  static void pass(id<MTLCommandBuffer> cmd, Pipeline pipeline, Texture to, Texture a, Texture b = nil, Texture field = nil, float t = 1) {
    auto desc = [MTLRenderPassDescriptor renderPassDescriptor];
    desc.colorAttachments[0].texture = to;
    desc.colorAttachments[0].loadAction = MTLLoadActionDontCare;
    desc.colorAttachments[0].storeAction = MTLStoreActionStore;
    auto e = [cmd renderCommandEncoderWithDescriptor:desc];
    const simd_float2 fit = {1,1};
    [e setRenderPipelineState:pipeline];
    [e setVertexBytes:&fit length:sizeof fit atIndex:0];
    [e setFragmentTexture:a atIndex:0];
    if (b) [e setFragmentTexture:b atIndex:1];
    if (field) {
      [e setFragmentTexture:field atIndex:2];
      [e setFragmentBytes:&t length:sizeof t atIndex:0];
    }
    [e drawPrimitives:MTLPrimitiveTypeTriangleStrip vertexStart:0 vertexCount:4];
    [e endEncoding];
  }
  void refresh() {
    std::lock_guard<std::mutex> guard(lock_);
    if (!active_ || !newer_) return;
    using S = FrameTimes::Show;
    auto s = times_.refresh(CACurrentMediaTime()*1000);
    if (s.what == S::Nothing) return;
    float t = s.what == S::Newer ? 1 : s.what == S::Onward ? -s.at : s.at;
    id<CAMetalDrawable> to = [layer_ nextDrawable];
    if (!to || !active_) return;
    auto cmd = [queue_ commandBuffer];
    pass(cmd,show_,to.texture,older_,newer_,field_,t);
    [cmd presentDrawable:to];
    [cmd commit];
  }
public:
  Generated(CAMetalLayer *layer, id<MTLCommandQueue> q, NSString *base) : layer_(layer), queue_(q) {
    NSError *error = nil;
    auto lib = [q.device newLibraryWithSource:[base stringByAppendingString:generation] options:nil error:&error];
    if (!lib) { NSLog(@"Frame generation: %@",error); return; }
    auto d = [MTLRenderPipelineDescriptor new];
    d.vertexFunction = [lib newFunctionWithName:@"vert"];
    d.colorAttachments[0].pixelFormat = MTLPixelFormatBGRA8Unorm;
    auto make = [&](NSString *name) {
      d.fragmentFunction = [lib newFunctionWithName:name];
      return [q.device newRenderPipelineStateWithDescriptor:d error:&error];
    };
    grey_ = make(@"luma");
    motion_ = make(@"motion");
    show_ = make(@"presentFrame");
    if (!ok()) NSLog(@"Frame generation: %@",error);
  }
  bool ok() const { return grey_ && motion_ && show_; }
  ~Generated() { if (timer_) dispatch_source_cancel(timer_); }
  void stop() { active_ = false; }
  bool came(Pipeline decode, Texture y, Texture uv, int hz, CVMetalTextureRef ky, CVMetalTextureRef kc) {
    std::lock_guard<std::mutex> guard(lock_);
    if (!ok() || !active_) return false;
    const auto w = y.width, h = y.height, lw = (w+3)/4, lh = (h+3)/4;
    if (newer_.width != w || newer_.height != h) {
      older_ = target(w,h), newer_ = target(w,h);
      a_ = target(lw,lh), b_ = target(lw,lh);
      field_ = target((lw+7)/8,(lh+7)/8);
      times_.resized();
    }
    if (!older_ || !newer_ || !a_ || !b_ || !field_) return false;
    std::swap(older_,newer_);
    std::swap(a_,b_);
    times_.came(CACurrentMediaTime()*1000);
    auto cmd = [queue_ commandBuffer];
    pass(cmd,decode,newer_,y,uv);
    pass(cmd,grey_,b_,newer_);
    if (times_.two()) pass(cmd,motion_,field_,a_,b_);
    [cmd addCompletedHandler:^(id<MTLCommandBuffer>) { CFRelease(ky); CFRelease(kc); }];
    [cmd commit];
    if (!timer_) {
      timer_ = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER,0,0,dispatch_get_global_queue(QOS_CLASS_USER_INTERACTIVE,0));
      auto weak = weak_from_this();
      dispatch_source_set_event_handler(timer_, ^{ @autoreleasepool { if (auto g = weak.lock()) g->refresh(); } });
      dispatch_source_set_timer(timer_,DISPATCH_TIME_NOW,NSEC_PER_SEC / hz,0);
      dispatch_resume(timer_);
    }
    return true;
  }
};
}
