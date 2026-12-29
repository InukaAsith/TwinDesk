// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// TwinDesk's own Flick animation (flick.html): what two iPhones held together do. Held at the edge, a soft white light swells
// out of it around the file, which is half here and half on the other device, specks drift to it, and the screen near it blurs
// and stretches towards it. Let go, the light draws a breath and bursts: a white dome with a thin fringe of colour opens to a
// ring of glass that runs over the whole screen and bends what's under it, and the file comes out of it, blurred, and settles.
// Bending needs one still of the screen (flick-window.js asks the helper for it; it stays in this page and goes with it);
// without one it's the light alone. Cheap: one shader, no layout, and nothing runs once it's over.
'use strict';

const canvas = document.getElementById('c'), pile = document.getElementById('pile'), hazy = document.getElementById('hazy');
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const smooth = (v) => { v = clamp(v); return v * v * (3 - 2 * v); };
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const BREATH = 0.09; // seconds
const SIZE = 150, LONG = [1100, 800, 560]; // a file; the light's longer side, in its own pixels: less if this computer can't keep up

const FRAG = `precision highp float;
uniform vec2 res, p, n;      // the screen, the point on its edge, into the screen; all over its shorter side
uniform float grow, dome, domeA, R, ring, time, px, has, edge;
uniform vec3 tint;           // the light's colour, white at its heart
uniform sampler2D tex;
// Its edges may come the larger first, which the built-in one leaves to the graphics chip (as pow of less than 0: some phones drew nothing).
float ramp(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }
float hash(vec2 v) { return fract(sin(dot(v, vec2(41.3, 289.1))) * 43758.5453); }
void main() {
  vec2 v = vec2(gl_FragCoord.x, 0.) * px + vec2(0., res.y - gl_FragCoord.y * px);
  vec2 q = v - (p - n * .035), dir = normalize(q + n * .0001);
  float r = length(q), u = dot(v - p, n), s = dot(v - p, vec2(-n.y, n.x));
  // Held: a soft bell of light on the edge.
  float g = max(grow, .001), bell = exp(-pow(max(u, 0.) / (.155 * g), 1.35)) * exp(-s * s / (.13 * g * g));
  float soft = exp(-r * r / (.17 * g * g));
  // …and a tall one along the whole edge, a little colour where it ends, the screen beside it blurred.
  float side = edge * exp(-s * s / .55), tall = side * exp(-max(u, 0.) / .085), sheen = side * exp(-(u - .17) * (u - .17) / .0049);
  float glow = min(grow * 1.6, 1.) * (.80 * bell + .15 * soft);
  glow = 1. - (1. - glow) * (1. - .72 * tall);
  // The ring of glass.
  float wide = .085 + .055 * min(R, 1.6), x = (r - R) / wide, lens = exp(-x * x * 1.6);
  float inside = ramp(.6, -1.2, x);
  float far = exp(-r * r / (.10 * g * g)) * min(grow * 1.4, 1.);
  // What's under it, bent and blurred.
  vec2 bend = dir * (ring * x * lens * .17) + (n * .075 + vec2(-n.y, n.x) * s * .35) * far;
  float blur = .020 * far + .016 * side * ramp(.55, .05, u) + ring * (.0035 * lens + .009 * inside * exp(-(R - r) * 4.));
  float moved = length(bend) + blur;
  vec4 under = vec4(0.);
  if (has > .5 && moved > .0012) {
    vec3 sum = vec3(0.), w = vec3(0.);
    float turn = hash(gl_FragCoord.xy) * 6.2832;
    for (int i = 0; i < 6; i++) {          // each tap a little further along the spectrum: the fringe of colour
      float f = (float(i) + .5) / 6., k = float(i) * 2.39996 + turn;
      vec3 c = max(vec3(1. - abs(f - .12) * 2.6, 1. - abs(f - .5) * 2.6, 1. - abs(f - .88) * 2.6), .04);
      vec2 at = v + bend * (.84 + .32 * f) + vec2(cos(k), sin(k)) * sqrt(f) * blur;
      at = abs(at); at = res - abs(res - at); // mirrored at the screen's own edges
      sum += texture2D(tex, at / res).rgb * c; w += c;
    }
    under = vec4(sum / w, 1.) * ramp(.0012, .0034, moved);
  }
  // The dome, white, with its thin fringe; the crest of the ring and the light it leaves behind.
  float e = (r - dome) / .030;
  float white = domeA * ramp(1., -1., e), fringe = domeA * exp(-e * e * .9);
  float halo = domeA * .45 * exp(-max(r - dome, 0.) * 9.);
  float crest = ring * (.42 * exp(-x * x * 9.) + .16 * lens), wake = ring * .30 * inside * exp(-(R - r) * 2.8);
  vec3 fr = mix(vec3(.66, .97, 1.), vec3(1., .70, .82), ramp(-1.1, .9, e));
  vec3 cr = mix(vec3(.80, .97, 1.), vec3(.93, .82, 1.), ramp(-.9, .9, x));
  float A = 1. - (1. - glow) * (1. - white) * (1. - fringe * .8) * (1. - halo) * (1. - crest) * (1. - wake) * (1. - .13 * sheen);
  float all = glow + white * 2. + fringe + halo + crest + wake + .13 * sheen;
  vec3 C = (.13 * sheen * mix(vec3(.72, .95, 1.), vec3(1., .74, .92), ramp(-.3, .3, s + u - .17)) + glow * mix(tint, vec3(1.), glow * glow * .8) + white * 2. * mix(tint, vec3(1.), ramp(.9, -5., e)) + tint * (halo + wake * vec3(.96, .97, 1.) + fringe * fr + crest * cr)) / max(all, .0001);
  A = clamp(A + (hash(gl_FragCoord.xy + time) - .5) / 160. * step(.004, A), 0., 1.);
  gl_FragColor = vec4(C * A, A) + under * (1. - A);
}`;
const VERT = 'attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }';

// What flies in from all over the screen to the file: streaks, a few dots and blurred discs. All in the vertex shader: the
// processor only says what time it is.
const MOTES = 34;
const MOTE_VERT = `precision highp float;
attribute vec2 a; attribute vec4 seed;
uniform vec2 res, aim; uniform float flow, much; uniform vec3 tint;
varying vec2 c; varying float o, kind; varying vec3 col;
vec2 way(vec2 from, float t) {
  vec2 d = aim - from;
  return from + d * pow(t, 2.4) + vec2(-d.y, d.x) * (seed.w - .5) * .55 * sin(t * 3.1416) * (1. - t);
}
void main() {
  kind = seed.w < .64 ? 0. : seed.w < .88 ? 1. : 2.; // streak, dot, disc
  float t = fract(seed.z + flow * (.26 + .30 * fract(seed.w * 7.3)) * (kind == 2. ? .55 : 1.));
  vec2 from = (seed.xy * 1.16 - .08) * res, at = way(from, t), v = at - way(from, max(t - .02, 0.));
  float speed = length(v), far = length(aim - at);
  vec2 along = speed > .00001 ? v / speed : vec2(1., 0.);
  float w = kind == 0. ? .0017 + .0012 * seed.x : kind == 1. ? .0030 + .0022 * seed.y : .013 + .015 * seed.x;
  float l = kind == 0. ? clamp(speed * 1.1, .006, .085) : w;
  vec2 pos = at + along * a.x * l + vec2(-along.y, along.x) * a.y * w;
  c = a;
  o = much * smoothstep(0., .16, t) * smoothstep(.03, .22, far) * (kind == 0. ? .60 : kind == 1. ? .60 : .15);
  float hue = fract(seed.x * 9.);
  col = hue < .6 ? vec3(1.) : hue < .8 ? vec3(.74, .95, 1.) : vec3(1., .84, .94);
  col *= mix(tint, vec3(1.), .25);
  gl_Position = vec4(pos.x / res.x * 2. - 1., 1. - pos.y / res.y * 2., 0., 1.);
}`;
const MOTE_FRAG = `precision mediump float;
varying vec2 c; varying float o, kind; varying vec3 col;
float ramp(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }
void main() {
  float d = kind == 0. ? (1. - c.y * c.y) * ramp(-1., .7, c.x) * ramp(1., .75, c.x) : kind == 1. ? exp(-dot(c, c) * 3.5) : ramp(1., .45, length(c));
  float A = max(d, 0.) * o;
  gl_FragColor = vec4(col * A, A);
}`;

// ---- the light ----

let rough = 0, late = 0; // which of LONG; how many frames came late lately
let gl = null, sky = null, motes = null, still0 = false; // still0: the screen's picture is there
function program(vert, frag) {
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  const at = {};
  return { prog, attr: (name) => gl.getAttribLocation(prog, name), at: (name) => (at[name] ||= gl.getUniformLocation(prog, name)) };
}
const buffer = (list) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW); return b; };

function light() {
  if (gl !== null) return gl;
  // No graphics card behind it: the file alone, rather than a busy processor.
  gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, failIfMajorPerformanceCaveat: !window.TDFlick, powerPreference: 'low-power' }) || false; // (Android says so of phones that do well)
  if (!gl) return gl;
  try {
    sky = program(VERT, FRAG);
    motes = program(MOTE_VERT, MOTE_FRAG);
  } catch (err) { console.error('[flick] ' + err.message); return (gl = false); }
  sky.buf = buffer([-1, -1, 3, -1, -1, 3]);
  const l = [], corners = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1];
  for (let i = 0; i < MOTES; i++) { const seed = [Math.random(), Math.random(), Math.random(), Math.random()]; for (let j = 0; j < 12; j += 2) l.push(corners[j], corners[j + 1], ...seed); }
  motes.buf = buffer(l);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
  return gl;
}

// The still of the screen, for this one animation.
function under(src) {
  still0 = false;
  if (!src || !light()) return;
  const me = s, raw = atob(src.slice(src.indexOf(',') + 1)), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })).then((b) => { // decoded off this thread
    if (s === me && me) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b); still0 = true; }
    b.close();
  }, () => {});
}

function shine(s, o) {
  if (!light()) return;
  const m = Math.min(s.width, s.height), k = Math.min(1, LONG[rough] / Math.max(s.width, s.height));
  const w = Math.round(s.width * k), h = Math.round(s.height * k);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
  gl.disable(gl.BLEND);
  gl.useProgram(sky.prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, sky.buf);
  bind(sky, 'a', 2, 0, 0);
  gl.uniform2f(sky.at('res'), s.width / m, s.height / m);
  gl.uniform2f(sky.at('p'), s.hx / m, s.hy / m);
  gl.uniform2f(sky.at('n'), s.dx, s.dy);
  gl.uniform1f(sky.at('px'), 1 / (k * m));
  gl.uniform1f(sky.at('has'), still0 ? 1 : 0);
  gl.uniform3f(sky.at('tint'), ...s.tint);
  for (const name of ['edge', 'grow', 'dome', 'domeA', 'R', 'ring', 'time']) gl.uniform1f(sky.at(name), o[name]);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  if (o.much < 0.01) return;
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(motes.prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, motes.buf);
  bind(motes, 'a', 2, 24, 0);
  bind(motes, 'seed', 4, 24, 8);
  gl.uniform2f(motes.at('res'), s.width / m, s.height / m);
  gl.uniform2f(motes.at('aim'), s.cx / m, s.cy / m);
  gl.uniform3f(motes.at('tint'), ...s.tint);
  gl.uniform1f(motes.at('flow'), o.flow);
  gl.uniform1f(motes.at('much'), o.much);
  gl.drawArrays(gl.TRIANGLES, 0, MOTES * 6);
}
function bind(p, name, size, stride, offset) { const i = p.attr(name); gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride, offset); }

// ---- the files ----

function dress(el, f, then) {
  const kind = (/\.([a-z0-9]{1,5})$/i.exec(f.name) || [])[1] || '';
  el.className = 'tile ' + (f.dir ? 'dir' : f.thumb ? 'pic' : 'doc');
  el.textContent = '';
  const size = (w, h) => Object.assign(el.style, { width: w + 'px', height: h + 'px', left: -w / 2 + 'px', top: -h / 2 + 'px' });
  size(f.dir ? SIZE : SIZE * 0.8, f.dir ? SIZE * 0.78 : SIZE);
  el.style.backgroundImage = '';
  if (f.thumb && !f.dir) {
    const i = new Image();
    i.onload = () => { const r = clamp(i.width / i.height, 0.6, 1.8); size(r > 1 ? SIZE * 1.1 : SIZE * 1.1 * r, r > 1 ? (SIZE * 1.1) / r : SIZE * 1.1); el.style.backgroundImage = `url("${f.thumb}")`; (then || blurred)(); };
    i.src = f.thumb;
  } else if (!f.dir) el.append(Object.assign(document.createElement('span'), { textContent: kind.toUpperCase() }));
}

function build(files, count) {
  pile.textContent = '';
  const l = files.length ? files : [{ name: '', dir: false }];
  for (let i = l.length - 1; i >= 0; i--) {
    const el = document.createElement('div');
    dress(el, l[i]);
    el.dataset.i = i;
    el.style.transform = i ? `rotate(${i % 2 ? 8 : -8}deg) translate(${i % 2 ? 9 : -9}px, ${i * 3}px)` : '';
    pile.append(el);
  }
  if (count > 1) pile.append(Object.assign(document.createElement('div'), { id: 'count', textContent: count > 999 ? '999+' : count }));
  blurred();
}
const blurred = () => hazy.replaceChildren(...[...pile.querySelectorAll('.tile')].map((e) => e.cloneNode(true)));

// ---- one animation ----

let s = null, asked = 0;

function begin(m) {
  s = { ...m, phase: m.do, since: 0, t0: 0, last: 0, hx: m.x, hy: m.y, tx: m.x, ty: m.y, vx: 0, vy: 0, scale: 0.86, fade: 0, grow: 0, edge: 0, much: 0, flow: 0, fx: null };
  const c = parseInt((m.light || '#ffffff').slice(1), 16);
  s.tint = [c >> 16, (c >> 8) & 255, c & 255].map((v) => v / 255);
  pile.style.display = hazy.style.display = m.light ? 'none' : ''; // under a plugin's scene: the light alone
  const o = inside(m.x, m.y), back = m.leaving ? (m.do === 'go' ? -0.35 : 0) : 1.1; // it comes from over the edge
  if (m.light && !light()) { s = null; return TwinDesk.close(); } // no graphics chip: nothing to light
  s.cx = o.x - m.dx * SIZE * back;
  s.cy = o.y - m.dy * SIZE * back;
  build(m.files, m.count);
  under(m.screen);
  go();
}

// Where the file is while it's held at (x, y): on the edge, but whole along it near a corner.
function inside(x, y) {
  const m = SIZE * 0.62;
  return s.dx ? { x, y: clamp(y, m, s.height - m) } : { x: clamp(x, m, s.width - m), y };
}

const go = () => { if (!asked) asked = requestAnimationFrame(frame); };
const phase = (name) => { s.phase = name; s.since = s.last; };
const toward = (v, to, rate, dt) => to + (v - to) * Math.exp(-rate * dt);

function frame(now) {
  asked = 0;
  if (!s) return;
  now /= 1000;
  if (!s.t0) { s.t0 = s.last = s.since = now; }
  const dt = Math.min(0.05, now - s.last), t = now - s.since;
  if (now - s.last > 0.024) { if (++late > 4 && rough < LONG.length - 1) { rough++; late = 0; } } else late = Math.max(0, late - 0.1);
  s.last = now;
  const held = s.phase === 'hold', over = s.phase === 'off' || s.phase === 'drop', drag = s.phase === 'go' && s.drag && !s.leaving;

  // The hand along the edge: smoothed, as it comes over the network in steps.
  s.hx = toward(s.hx, s.tx, 18, dt);
  s.hy = toward(s.hy, s.ty, 18, dt);

  // Held: the light swells and breathes. Let go: a breath in (BREATH), the dome, then the ring over the whole screen.
  const o1 = { dome: 0, domeA: 0, R: 0, ring: 0 }, go1 = s.phase === 'go', loud = s.soft || (s.drag && !s.flick) ? 0.45 : s.leaving ? 0.75 : 1; // still held: nothing in the way
  if (held) s.grow = toward(s.grow, 1 + 0.035 * Math.sin(now * 2.1), 3.4, dt);
  else if (over) s.grow = toward(s.grow, 0, 9, dt);
  else {
    s.grow = t < BREATH ? toward(s.grow, 0.42, 20, dt) : toward(s.grow, 0, 11, dt);
    const d = t - BREATH * 0.8, w = t - BREATH - 0.10;
    if (d > 0) { o1.dome = 0.30 * (1 - (1 - clamp(d / 0.2)) ** 3); o1.domeA = loud * smooth(d / 0.05) * (1 - smooth((d - 0.12) / 0.2)); }
    if (w > 0) { o1.R = 0.20 + 1.5 * w + 1.9 * w * w; o1.ring = loud * smooth(w / 0.07) * (1 - smooth((w - 0.38) / 0.4)); }
  }
  // The specks: drawn in faster once it's let go, and gone with the light.
  s.much = held ? toward(s.much, 1, 5, dt) : over ? toward(s.much, 0, 8, dt) : toward(s.much, t < 0.4 ? 1 : 0, t < 0.4 ? 14 : 5, dt);
  s.flow += dt * (held ? 1 : 1.9);
  s.edge = toward(s.edge, held ? 1 : 0, held ? 4 : over ? 9 : 7, dt);
  if (still) { Object.assign(o1, { domeA: 0, ring: 0 }); s.much = 0; }
  shine(s, { ...o1, edge: s.edge, grow: s.grow, much: s.much, flow: s.flow, time: still ? 0 : now - s.t0 });

  // The file, on a spring.
  const o = inside(s.hx, s.hy);
  let to = o, w = 17, z = 0.86, scale = 1, fade = 1;
  if (s.phase === 'off') { to = s.leaving ? o : { x: o.x - s.dx * SIZE, y: o.y - s.dy * SIZE }; fade = s.leaving ? 1 - smooth(t / 0.2) : 1 - smooth((t - 0.15) / 0.2); }
  else if (s.phase === 'drop') { to = s.fx || s.land; w = 40; scale = 0.55; fade = 1 - smooth(t / 0.28); }
  else if (drag) { to = s.fx || s.land; w = s.fx ? 34 : 14; z = 1; scale = 0.74; fade = 0.96; }
  else if (s.phase === 'go' && s.leaving) { to = { x: o.x - s.dx * SIZE * 1.3, y: o.y - s.dy * SIZE * 1.3 }; w = 13; z = 1; fade = 1; }
  else if (s.phase === 'go') { const out = t > BREATH + 0.05; to = out ? s.land : o; w = out ? 11 : 17; z = 0.8; scale = t < 0.95 ? 1.04 : 0.6; fade = 1 - smooth((t - 1.05) / 0.3); }
  for (let left = dt; left > 0; left -= 1 / 240) {
    const h = Math.min(left, 1 / 240);
    s.vx += (w * w * (to.x - s.cx) - 2 * z * w * s.vx) * h; s.vy += (w * w * (to.y - s.cy) - 2 * z * w * s.vy) * h;
    s.cx += s.vx * h; s.cy += s.vy * h;
  }
  if (still) { s.cx = to.x; s.cy = to.y; }
  s.scale = toward(s.scale, scale, t > 0.85 ? 9 : 13, dt);
  s.fade = fade < 0.95 ? Math.min(s.fade, fade) : toward(s.fade, fade, 26, dt);
  const lean = clamp(s.vx * 0.004, -7, 7), speed = Math.hypot(s.vx, s.vy), pull = go1 && !still ? Math.min(0.28, speed * 0.00016) : 0;
  // Above the pointer while a drag goes on, so that what is under it can be seen.
  s.up = toward(s.up || 0, drag || (s.phase === 'drop' && s.drag) ? 96 : 0, 10, dt);
  pile.style.transform = `translate3d(${s.cx.toFixed(2)}px, ${(s.cy - s.up).toFixed(2)}px, 0) rotate(${lean.toFixed(2)}deg) scale(${(s.scale * (s.dx ? 1 + pull : 1 - pull * 0.4)).toFixed(4)}, ${(s.scale * (s.dx ? 1 - pull * 0.4 : 1 + pull)).toFixed(4)})`;
  // Out of the light: stretched the way it goes, and not sharp yet. One blur, made beforehand and faded: a new strength for
  // each frame made graphics drivers stall.
  const haze = go1 && !still ? smooth(speed / 1500) : 0;
  hazy.style.transform = pile.style.transform;
  hazy.style.opacity = Math.max(0.01, s.fade * Math.min(1, haze * 1.5)).toFixed(3);
  pile.style.opacity = (s.fade * (1 - haze * 0.85)).toFixed(3);

  const dark = s.grow < 0.01 && s.edge < 0.01 && s.much < 0.01 && (!go1 || t > 1);
  if (over ? t > 0.4 && dark : s.phase === 'go' && (s.leaving ? t > 1 : !s.drag && t > 1.4)) return end();
  // Carried around with the light gone: only a move of the pointer needs a frame.
  if (drag && dark && t > 1.5 && Math.abs(s.vx) + Math.abs(s.vy) < 1 && Math.hypot(to.x - s.cx, to.y - s.cy) < 0.3) { s.idle = true; return; }
  go();
}

function end() {
  s = null;
  still0 = false;
  pile.style.opacity = hazy.style.opacity = 0;
  if (gl) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
  TwinDesk.close();
}

TwinDesk.onMessage((m) => {
  if (!m) return;
  if (m.do === 'hold') return begin(m);
  if (m.do === 'go') { if (!s || s.phase !== 'hold') return begin(m); Object.assign(s, { land: m.land, drag: m.drag, tx: m.x, ty: m.y }); phase('go'); }
  if (!s) return;
  if (m.do === 'at') { s.tx = m.x; s.ty = m.y; }
  if (m.do === 'screen') under(m.screen); // a phone's still of its screen, ready a moment later
  if (m.do === 'pics') for (const el of pile.querySelectorAll('.tile')) { const f = m.files[el.dataset.i]; if (f && f.thumb) dress(el, f, blurred); }
  if (m.do === 'follow') s.fx = { x: m.x, y: m.y };
  if ((m.do === 'off' || m.do === 'drop') && s.phase !== m.do) phase(m.do);
  if (s.idle) { s.idle = false; s.last = performance.now() / 1000; }
  go();
});
