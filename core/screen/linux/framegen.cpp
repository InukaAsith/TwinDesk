// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
#include "framegen.h"
#include <SDL_opengl.h>
#include <SDL_opengl_glext.h>
#include <initializer_list>
#include <string>
#include <utility>

namespace td {
namespace {

// shared/framegen.js' shaders, as they are there.
constexpr const char *kVert = R"(#version 300 es
  in vec2 p; out vec2 uv;
  void main() { uv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); })";
constexpr const char *kLuma = R"(#version 300 es
  precision highp float; in vec2 uv; out vec4 o; uniform sampler2D src; uniform vec2 texel;
  float l(vec2 q) { return dot(texture(src, q).rgb, vec3(0.299, 0.587, 0.114)); }
  void main() {
    vec2 d = texel * 1.0;
    o = vec4((l(uv + vec2(-d.x, -d.y)) + l(uv + vec2(d.x, -d.y)) + l(uv + vec2(-d.x, d.y)) + l(uv + d)) * 0.25);
  })";
constexpr const char *kMotion = R"(#version 300 es
  precision highp float; out vec4 o;
  uniform sampler2D a; uniform sampler2D b; uniform vec2 size; // luma size (quarter px)
  const float R = 16.0;
  float sad(vec2 base, vec2 v) {
    float s = 0.0;
    for (int y = 0; y < 8; y += 2) for (int x = 0; x < 8; x += 2) {
      vec2 q = base + vec2(float(x), float(y)) + 0.5;
      s += abs(texture(a, q / size).r - texture(b, (q + v) / size).r);
    }
    return s;
  }
  void main() {
    vec2 base = floor(gl_FragCoord.xy) * 8.0;
    float zero = sad(base, vec2(0.0));
    vec2 best = vec2(0.0); float bs = zero;
    for (float y = -R; y <= R; y += 2.0) for (float x = -R; x <= R; x += 2.0) {
      float s = sad(base, vec2(x, y)) + 0.002 * (abs(x) + abs(y));
      if (s < bs) { bs = s; best = vec2(x, y); }
    }
    vec2 c = best;
    for (float y = -1.0; y <= 1.0; y += 1.0) for (float x = -1.0; x <= 1.0; x += 1.0) {
      float s = sad(base, c + vec2(x, y)) + 0.002 * (abs(c.x + x) + abs(c.y + y));
      if (s < bs) { bs = s; best = c + vec2(x, y); }
    }
    if (bs > zero * 0.8) best = vec2(0.0); // not clearly better than standing still
    float conf = clamp(1.0 - bs / 3.0, 0.0, 1.0);
    o = vec4(best / R * 0.5 + 0.5, conf, 1.0);
  })";
constexpr const char *kBetween = R"(#version 300 es
  precision highp float; in vec2 uv; out vec4 o;
  uniform sampler2D prev; uniform sampler2D cur; uniform sampler2D mv; uniform vec2 size; uniform float t;
  const float R = 16.0;
  void main() {
    vec4 m = texture(mv, uv);
    vec2 v = (m.rg - 0.5) * 2.0 * R * 4.0 / size; // full-res uv per frame
    vec4 a = texture(prev, uv - v * t);
    vec4 b = texture(cur, uv + v * (1.0 - t));
    vec4 near = t < 0.5 ? a : b;
    float diff = dot(abs(a.rgb - b.rgb), vec3(0.333));
    float w = max(smoothstep(0.08, 0.2, diff), 1.0 - m.b); // unsure here: no blend, no ghost
    o = mix(mix(a, b, t), near, w);
    o.a = 1.0;
  })";
constexpr const char *kOnward = R"(#version 300 es
  precision highp float; in vec2 uv; out vec4 o;
  uniform sampler2D cur; uniform sampler2D mv; uniform vec2 size; uniform float k;
  const float R = 16.0;
  void main() {
    vec4 m = texture(mv, uv);
    vec2 v = (m.rg - 0.5) * 2.0 * R * 4.0 / size;
    o = vec4(texture(cur, uv - v * k * step(0.5, m.b)).rgb, 1.0);
  })";

typedef void (APIENTRY *GetInteger)(GLenum, GLint *);
typedef void (APIENTRY *GenTexture)(GLsizei, GLuint *);
typedef void (APIENTRY *DeleteTexture)(GLsizei, const GLuint *);
typedef void (APIENTRY *BindTexture)(GLenum, GLuint);
typedef void (APIENTRY *TexParameter)(GLenum, GLenum, GLint);
typedef void (APIENTRY *TexImage)(GLenum, GLint, GLint, GLsizei, GLsizei, GLint, GLenum, GLenum, const void *);
typedef void (APIENTRY *Viewport)(GLint, GLint, GLsizei, GLsizei);
typedef void (APIENTRY *DrawArray)(GLenum, GLint, GLsizei);
typedef void (APIENTRY *Flush)();

#define TD_GL(X) \
  X(PFNGLCREATESHADERPROC, CreateShader) X(PFNGLSHADERSOURCEPROC, ShaderSource) X(PFNGLCOMPILESHADERPROC, CompileShader) \
  X(PFNGLGETSHADERIVPROC, GetShaderiv) X(PFNGLDELETESHADERPROC, DeleteShader) X(PFNGLCREATEPROGRAMPROC, CreateProgram) \
  X(PFNGLATTACHSHADERPROC, AttachShader) X(PFNGLBINDATTRIBLOCATIONPROC, BindAttribLocation) X(PFNGLLINKPROGRAMPROC, LinkProgram) \
  X(PFNGLGETPROGRAMIVPROC, GetProgramiv) X(PFNGLUSEPROGRAMPROC, UseProgram) X(PFNGLGETUNIFORMLOCATIONPROC, GetUniformLocation) \
  X(PFNGLUNIFORM1IPROC, Uniform1i) X(PFNGLUNIFORM1FPROC, Uniform1f) X(PFNGLUNIFORM2FPROC, Uniform2f) \
  X(PFNGLGENFRAMEBUFFERSPROC, GenFramebuffers) X(PFNGLBINDFRAMEBUFFERPROC, BindFramebuffer) X(PFNGLFRAMEBUFFERTEXTURE2DPROC, FramebufferTexture2D) \
  X(PFNGLCHECKFRAMEBUFFERSTATUSPROC, CheckFramebufferStatus) X(PFNGLGENBUFFERSPROC, GenBuffers) X(PFNGLBINDBUFFERPROC, BindBuffer) X(PFNGLBUFFERDATAPROC, BufferData) \
  X(PFNGLVERTEXATTRIBPOINTERPROC, VertexAttribPointer) X(PFNGLENABLEVERTEXATTRIBARRAYPROC, EnableVertexAttribArray) X(PFNGLACTIVETEXTUREPROC, ActiveTexture) \
  X(GetInteger, GetIntegerv) X(GenTexture, GenTextures) X(DeleteTexture, DeleteTextures) X(td::BindTexture, BindTexture) X(TexParameter, TexParameteri) \
  X(TexImage, TexImage2D) X(td::Viewport, Viewport) X(DrawArray, DrawArrays) X(td::Flush, Flush)

} // namespace

// A context of its own beside the renderer's, which sees its textures: nothing of the renderer's own state changes.
struct FrameGen::Gl {
#define X(type, name) type gl##name = nullptr;
  TD_GL(X)
#undef X
  SDL_Window *win = nullptr;
  SDL_GLContext its = nullptr, own = nullptr;
  GLuint luma = 0, motion = 0, between = 0, onward = 0, fb = 0;
  struct Target { GLuint tex = 0; int w = 0, h = 0; } lumas[2], mv;

  ~Gl() {
    if (own) SDL_GL_DeleteContext(own); // what it made that isn't shared; the shared ones go by hand
  }
  bool all() {
#define X(type, name) if (!(gl##name = reinterpret_cast<type>(SDL_GL_GetProcAddress("gl" #name)))) return false;
    TD_GL(X)
#undef X
    return true;
  }
  GLuint program(const char *frag) {
    const GLuint p = glCreateProgram();
    GLint good = 0;
    for (const auto &[type, text] : {std::pair(GLenum(GL_VERTEX_SHADER), kVert), std::pair(GLenum(GL_FRAGMENT_SHADER), frag)}) {
      const GLuint s = glCreateShader(type);
      glShaderSource(s, 1, &text, nullptr), glCompileShader(s), glGetShaderiv(s, GL_COMPILE_STATUS, &good);
      if (!good) return 0;
      glAttachShader(p, s), glDeleteShader(s);
    }
    glBindAttribLocation(p, 0, "p"), glLinkProgram(p), glGetProgramiv(p, GL_LINK_STATUS, &good);
    return good ? p : 0;
  }
  bool begin() { return SDL_GL_MakeCurrent(win, own) == 0; }
  void end() { glFlush(), SDL_GL_MakeCurrent(win, its); }
  bool start() {
    if (!all() || !(luma = program(kLuma)) || !(motion = program(kMotion)) || !(between = program(kBetween)) || !(onward = program(kOnward))) return false;
    const float at[] = {-1, -1, 1, -1, -1, 1, 1, 1};
    GLuint b = 0;
    glGenBuffers(1, &b), glBindBuffer(GL_ARRAY_BUFFER, b), glBufferData(GL_ARRAY_BUFFER, sizeof at, at, GL_STATIC_DRAW);
    glEnableVertexAttribArray(0), glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, 0, nullptr);
    glGenFramebuffers(1, &fb);
    return true;
  }
  void sized(Target &t, int w, int h) {
    if (t.w == w && t.h == h) return;
    if (!t.tex) glGenTextures(1, &t.tex);
    glActiveTexture(GL_TEXTURE0), glBindTexture(GL_TEXTURE_2D, t.tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, nullptr);
    t.w = w, t.h = h;
  }
  void gone() { for (Target *t : {&lumas[0], &lumas[1], &mv}) if (t->tex) glDeleteTextures(1, &t->tex), *t = {}; }
  // Into `to`; from: the program's samplers, by name.
  bool draw(GLuint p, GLuint to, int w, int h, std::initializer_list<std::pair<const char *, GLuint>> from) {
    int n = 0;
    for (const auto &[name, tex] : from) {
      glActiveTexture(GLenum(GL_TEXTURE0 + n)), glBindTexture(GL_TEXTURE_2D, tex);
      for (const GLenum k : {GL_TEXTURE_MIN_FILTER, GL_TEXTURE_MAG_FILTER}) glTexParameteri(GL_TEXTURE_2D, k, GL_LINEAR);
      for (const GLenum k : {GL_TEXTURE_WRAP_S, GL_TEXTURE_WRAP_T}) glTexParameteri(GL_TEXTURE_2D, k, GL_CLAMP_TO_EDGE);
      glUniform1i(glGetUniformLocation(p, name), n++);
    }
    glBindFramebuffer(GL_FRAMEBUFFER, fb), glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, to, 0);
    if (glCheckFramebufferStatus(GL_FRAMEBUFFER) != GL_FRAMEBUFFER_COMPLETE) return false;
    glViewport(0, 0, w, h), glDrawArrays(GL_TRIANGLE_STRIP, 0, 4);
    return true;
  }
  GLuint name(SDL_Texture *t) { // in the renderer's context; 0: not one of these
    GLint id = 0;
    if (SDL_GL_BindTexture(t, nullptr, nullptr) < 0) return 0;
    glGetIntegerv(GL_TEXTURE_BINDING_2D, &id);
    SDL_GL_UnbindTexture(t);
    return GLuint(id);
  }
};

FrameGen::FrameGen(SDL_Renderer *r) : r_(r) {
  SDL_RendererInfo i{};
  if (SDL_GetRendererInfo(r, &i) < 0 || std::string(i.name).rfind("opengl", 0) != 0) return;
  SDL_RenderFlush(r);
  auto g = std::make_unique<Gl>();
  g->win = SDL_GL_GetCurrentWindow(), g->its = SDL_GL_GetCurrentContext();
  int shared = 0;
  SDL_GL_GetAttribute(SDL_GL_SHARE_WITH_CURRENT_CONTEXT, &shared);
  SDL_GL_SetAttribute(SDL_GL_SHARE_WITH_CURRENT_CONTEXT, 1);
  if (g->win && g->its) g->own = SDL_GL_CreateContext(g->win);
  SDL_GL_SetAttribute(SDL_GL_SHARE_WITH_CURRENT_CONTEXT, shared);
  const bool good = g->own && g->start();
  if (g->its) SDL_GL_MakeCurrent(g->win, g->its);
  if (good) gl_ = std::move(g);
}

FrameGen::~FrameGen() {
  if (gl_ && gl_->begin()) gl_->gone(), gl_->end();
  for (SDL_Texture *t : {frames_[0], frames_[1], out_}) if (t) SDL_DestroyTexture(t);
}

bool FrameGen::sized(int w, int h) {
  if (w == w_ && h == h_) return true;
  for (SDL_Texture **t : {&frames_[0], &frames_[1], &out_}) {
    if (*t) SDL_DestroyTexture(*t);
    *t = SDL_CreateTexture(r_, SDL_PIXELFORMAT_ARGB8888, SDL_TEXTUREACCESS_TARGET, w, h);
  }
  w_ = w, h_ = h, now_ = nullptr;
  times_.resized();
  return frames_[0] && frames_[1] && out_;
}

void FrameGen::came(SDL_Texture *picture, int w, int h, double at) {
  if (!gl_) return;
  if (!sized(w, h)) return gl_.reset();
  std::swap(frames_[0], frames_[1]), std::swap(gl_->lumas[0], gl_->lumas[1]);
  SDL_Texture *const before = SDL_GetRenderTarget(r_);
  SDL_SetRenderTarget(r_, frames_[1]), SDL_RenderCopy(r_, picture, nullptr, nullptr), SDL_SetRenderTarget(r_, before);
  SDL_RenderFlush(r_);
  times_.came(at);
  const GLuint newer = gl_->name(frames_[1]);
  if (!newer) return gl_.reset();
  if (!gl_->begin()) return gl_.reset();
  const int lw = (w + 3) / 4, lh = (h + 3) / 4;
  gl_->sized(gl_->lumas[1], lw, lh);
  gl_->glUseProgram(gl_->luma);
  gl_->glUniform2f(gl_->glGetUniformLocation(gl_->luma, "texel"), 1.0f / float(w), 1.0f / float(h));
  bool good = gl_->draw(gl_->luma, gl_->lumas[1].tex, lw, lh, {{"src", newer}});
  if (good && times_.two()) {
    const int bw = (lw + 7) / 8, bh = (lh + 7) / 8;
    gl_->sized(gl_->mv, bw, bh);
    gl_->glUseProgram(gl_->motion);
    gl_->glUniform2f(gl_->glGetUniformLocation(gl_->motion, "size"), float(lw), float(lh));
    good = gl_->draw(gl_->motion, gl_->mv.tex, bw, bh, {{"a", gl_->lumas[0].tex}, {"b", gl_->lumas[1].tex}});
  }
  gl_->end();
  if (!good) gl_.reset();
}

SDL_Texture *FrameGen::refresh(double at) {
  if (!gl_) return nullptr;
  const auto s = times_.refresh(at);
  if (s.what == FrameTimes::Show::Nothing) return nullptr;
  if (s.what == FrameTimes::Show::Older || s.what == FrameTimes::Show::Newer) return now_ = frames_[s.what == FrameTimes::Show::Newer];
  const GLuint older = gl_->name(frames_[0]), newer = gl_->name(frames_[1]), out = gl_->name(out_);
  if (!gl_->begin()) return nullptr;
  const bool between = s.what == FrameTimes::Show::Between;
  const GLuint p = between ? gl_->between : gl_->onward;
  gl_->glUseProgram(p);
  gl_->glUniform2f(gl_->glGetUniformLocation(p, "size"), float(w_), float(h_));
  gl_->glUniform1f(gl_->glGetUniformLocation(p, between ? "t" : "k"), s.at);
  if (between) gl_->draw(p, out, w_, h_, {{"prev", older}, {"cur", newer}, {"mv", gl_->mv.tex}});
  else gl_->draw(p, out, w_, h_, {{"cur", newer}, {"mv", gl_->mv.tex}});
  gl_->end();
  return now_ = out_;
}

} // namespace td
