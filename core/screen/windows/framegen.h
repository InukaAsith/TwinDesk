// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Frame generation in the viewer's Direct3D 11: shared/framegen.js' shaders in HLSL.
#pragma once
#include "../framegen.h"
#include "win.h"
#include <cmath>
#include <d3dcompiler.h>
#include <functional>
#include <memory>
#include <utility>

namespace td {

inline constexpr char kGenShader[] = R"(
cbuffer C : register(b0) { float2 size; float k; float pad; };
struct V { float4 at : SV_Position; float2 uv : TEXCOORD; };
V vert(uint i : SV_VertexID) { float2 p = float2(i & 1, i >> 1); V v; v.at = float4((p * 2 - 1) * float2(1, -1), 0, 1); v.uv = p; return v; }
Texture2D<float4> a : register(t0); Texture2D<float4> b : register(t1); Texture2D<float4> mv : register(t2); SamplerState s : register(s0);
static const float R = 16;
float l(float2 q) { return dot(a.SampleLevel(s, q, 0).rgb, float3(0.299, 0.587, 0.114)); }
float4 luma(V v) : SV_Target {
  float2 d = 1 / size;
  float x = (l(v.uv - d) + l(v.uv + float2(d.x, -d.y)) + l(v.uv + float2(-d.x, d.y)) + l(v.uv + d)) * 0.25;
  return float4(x, x, x, x);
}
float sad(float2 base, float2 v) {
  float t = 0;
  [unroll] for (int y = 0; y < 8; y += 2) [unroll] for (int x = 0; x < 8; x += 2) {
    float2 q = base + float2(x, y) + 0.5;
    t += abs(a.SampleLevel(s, q / size, 0).r - b.SampleLevel(s, (q + v) / size, 0).r);
  }
  return t;
}
float4 motion(V v) : SV_Target {
  float2 base = floor(v.at.xy) * 8, best = float2(0, 0);
  float zero = sad(base, best), bs = zero;
  [loop] for (float y = -R; y <= R; y += 2) [loop] for (float x = -R; x <= R; x += 2) {
    float t = sad(base, float2(x, y)) + 0.002 * (abs(x) + abs(y));
    if (t < bs) { bs = t; best = float2(x, y); }
  }
  float2 c = best;
  [loop] for (float j = -1; j <= 1; j += 1) [loop] for (float i = -1; i <= 1; i += 1) {
    float t = sad(base, c + float2(i, j)) + 0.002 * (abs(c.x + i) + abs(c.y + j));
    if (t < bs) { bs = t; best = c + float2(i, j); }
  }
  if (bs > zero * 0.8) best = float2(0, 0);
  return float4(best / R * 0.5 + 0.5, saturate(1 - bs / 3), 1);
}
float4 between(V v) : SV_Target {
  float4 m = mv.Sample(s, v.uv);
  float2 w = (m.rg - 0.5) * 2 * R * 4 / size;
  float4 p = a.Sample(s, v.uv - w * k), q = b.Sample(s, v.uv + w * (1 - k));
  float unsure = max(smoothstep(0.08, 0.2, dot(abs(p.rgb - q.rgb), float3(0.333, 0.333, 0.333))), 1 - m.b);
  return float4(lerp(lerp(p, q, k), k < 0.5 ? p : q, unsure).rgb, 1);
}
float4 onward(V v) : SV_Target {
  float4 m = mv.Sample(s, v.uv);
  return float4(b.Sample(s, v.uv - (m.rg - 0.5) * 2 * R * 4 / size * k * step(0.5, m.b)).rgb, 1);
}
)";

class FrameGen { // under the view's lock
public:
  FrameGen(ID3D11Device *d, ID3D11DeviceContext *c, ID3D11SamplerState *s) : device_(d), context_(c), sampler_(s) {
    ComPtr<ID3DBlob> v, f, err;
    if (FAILED(D3DCompile(kGenShader, sizeof kGenShader - 1, nullptr, nullptr, nullptr, "vert", "vs_4_0", 0, 0, &v, &err)) || FAILED(d->CreateVertexShader(v->GetBufferPointer(), v->GetBufferSize(), nullptr, &vert_))) return;
    for (const auto &[name, to] : {std::pair("luma", std::addressof(luma_)), std::pair("motion", std::addressof(motion_)), std::pair("between", std::addressof(between_)), std::pair("onward", std::addressof(onward_))})
      if (FAILED(D3DCompile(kGenShader, sizeof kGenShader - 1, nullptr, nullptr, nullptr, name, "ps_4_0", 0, 0, &f, &err)) || FAILED(d->CreatePixelShader(f->GetBufferPointer(), f->GetBufferSize(), nullptr, to->ReleaseAndGetAddressOf()))) return;
    D3D11_BUFFER_DESC b{};
    b.ByteWidth = 16, b.BindFlags = D3D11_BIND_CONSTANT_BUFFER;
    ok_ = SUCCEEDED(d->CreateBuffer(&b, nullptr, &numbers_));
  }
  bool ok() const { return ok_; }
  // draw: the new picture into what's bound, w × h.
  void came(UINT w, UINT h, double now, const std::function<void()> &draw) {
    if (!ok_) return;
    if (w != w_ || h != h_) {
      w_ = w, h_ = h, show_ = nullptr;
      const UINT lw = (w + 3) / 4, lh = (h + 3) / 4;
      if (!made(frames_[0], w, h) || !made(frames_[1], w, h) || !made(out_, w, h) || !made(lumas_[0], lw, lh) || !made(lumas_[1], lw, lh) || !made(mv_, (lw + 7) / 8, (lh + 7) / 8)) return void(ok_ = false);
      times_.resized();
    }
    std::swap(frames_[0], frames_[1]), std::swap(lumas_[0], lumas_[1]);
    bind(frames_[1]);
    draw();
    times_.came(now);
    pass(luma_.Get(), lumas_[1], {float(w), float(h), 0, 0}, {frames_[1].view.Get(), nullptr, nullptr});
    if (times_.two()) pass(motion_.Get(), mv_, {float(lumas_[1].w), float(lumas_[1].h), 0, 0}, {lumas_[0].view.Get(), lumas_[1].view.Get(), nullptr});
  }
  bool refresh(double now) { // false: what's shown stays
    if (!ok_) return false;
    const auto s = times_.refresh(now);
    if (s.what == FrameTimes::Show::Nothing) return false;
    if (s.what == FrameTimes::Show::Older || s.what == FrameTimes::Show::Newer) return show_ = frames_[s.what == FrameTimes::Show::Newer].view.Get(), true;
    pass(s.what == FrameTimes::Show::Between ? between_.Get() : onward_.Get(), out_, {float(w_), float(h_), s.at, 0}, {frames_[0].view.Get(), frames_[1].view.Get(), mv_.view.Get()});
    return show_ = out_.view.Get(), true;
  }
  ID3D11ShaderResourceView *now() const { return show_; }

private:
  struct Target {
    ComPtr<ID3D11Texture2D> tex;
    ComPtr<ID3D11RenderTargetView> target;
    ComPtr<ID3D11ShaderResourceView> view;
    UINT w = 0, h = 0;
  };
  struct Views { ID3D11ShaderResourceView *v[3]; };
  struct Numbers { float n[4]; };
  bool made(Target &t, UINT w, UINT h) {
    t = {};
    D3D11_TEXTURE2D_DESC d{};
    d.Width = t.w = w, d.Height = t.h = h, d.MipLevels = d.ArraySize = 1, d.SampleDesc.Count = 1, d.Format = DXGI_FORMAT_R8G8B8A8_UNORM, d.BindFlags = D3D11_BIND_SHADER_RESOURCE | D3D11_BIND_RENDER_TARGET;
    return SUCCEEDED(device_->CreateTexture2D(&d, nullptr, &t.tex)) && SUCCEEDED(device_->CreateRenderTargetView(t.tex.Get(), nullptr, &t.target)) && SUCCEEDED(device_->CreateShaderResourceView(t.tex.Get(), nullptr, &t.view));
  }
  void bind(Target &t) {
    const D3D11_VIEWPORT port{0, 0, float(t.w), float(t.h), 0, 1};
    context_->OMSetRenderTargets(1, t.target.GetAddressOf(), nullptr);
    context_->OMSetBlendState(nullptr, nullptr, 0xffffffff);
    context_->RSSetViewports(1, &port);
    context_->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
    context_->PSSetSamplers(0, 1, &sampler_);
  }
  void pass(ID3D11PixelShader *p, Target &to, const Numbers &n, const Views &from) {
    Views none{};
    context_->PSSetShaderResources(0, 3, none.v);
    bind(to);
    context_->UpdateSubresource(numbers_.Get(), 0, nullptr, n.n, 0, 0);
    context_->VSSetShader(vert_.Get(), nullptr, 0);
    context_->PSSetShader(p, nullptr, 0);
    context_->PSSetConstantBuffers(0, 1, numbers_.GetAddressOf());
    context_->PSSetShaderResources(0, 3, from.v);
    context_->Draw(4, 0);
    context_->PSSetShaderResources(0, 3, none.v);
    ID3D11RenderTargetView *off = nullptr;
    context_->OMSetRenderTargets(1, &off, nullptr);
  }

  ID3D11Device *const device_;
  ID3D11DeviceContext *const context_;
  ID3D11SamplerState *const sampler_;
  ComPtr<ID3D11VertexShader> vert_;
  ComPtr<ID3D11PixelShader> luma_, motion_, between_, onward_;
  ComPtr<ID3D11Buffer> numbers_;
  Target frames_[2], lumas_[2], mv_, out_; // the older, the newer
  ID3D11ShaderResourceView *show_ = nullptr;
  UINT w_ = 0, h_ = 0;
  FrameTimes times_;
  bool ok_ = false;
};

} // namespace td
