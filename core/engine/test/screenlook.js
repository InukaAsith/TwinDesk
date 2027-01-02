// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// screenlook.cpp against what windows/monitor.html says over its picture: monitor.js, monitor-bar.js and monitor-drop.js, run here with
// a page that only keeps what's put in it. node screenlook.js <program> [scripts] [seed]
'use strict';
const path = require('path'), vm = require('vm'), fs = require('fs');
const count = Number(process.argv[3]) || 400, seed = Number(process.argv[4]) || 1;
const T = require('./pretend.js')(seed), { r, int, pick, quiet } = T, yes = (p = 0.5) => r() < p, J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
const ROOT = path.join(__dirname, '../../..'), html = fs.readFileSync(path.join(ROOT, 'windows/monitor.html'), 'utf8');
const LANGS = fs.readdirSync(path.join(ROOT, 'shared/lang')).filter((f) => /^[a-zA-Z-]+\.js$/.test(f) && f !== 'pick.js').map((f) => f.slice(0, -3));
const code = {}, script = (f) => code[f] || (code[f] = new vm.Script(fs.readFileSync(path.join(ROOT, f), 'utf8'), { filename: f }));
const lines = [], want = [], seen = {};

class El {
  constructor(id, cls = '', text = '') { Object.assign(this, { id, textContent: text, dataset: {}, hidden: false, disabled: false, style: {}, on: {}, attrs: {}, src: null, readyState: 0 }); const c = new Set(cls.split(' ').filter(Boolean)); this.classList = { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle: (x, f = !c.has(x)) => (f ? c.add(x) : c.delete(x), f) }; this.cls = c; }
  get className() { return [...this.cls].join(' '); } set className(v) { this.cls.clear(); for (const x of v.split(' ').filter(Boolean)) this.cls.add(x); }
  get srcObject() { return this.src; } set srcObject(v) { this.src = v; this.readyState = 0; }
  addEventListener(t, f) { (this.on[t] = this.on[t] || []).push(f); } say(t, e = {}) { for (const f of this.on[t] || []) f(e); }
  setAttribute(k, v) { this.attrs[k] = v; } removeAttribute(k) { delete this.attrs[k]; } hasAttribute(k) { return k in this.attrs; } getAttribute(k) { return this.attrs[k]; }
  querySelectorAll() { return []; } play() { return Promise.resolve(); } matches() { return false; } getBoundingClientRect() { return { left: 0, top: 0, width: 1, height: 1 }; } appendChild() {} append() {}
}
let p = null;
function page(lang) {
  const els = {};
  for (const m of html.matchAll(/<(\w+)([^>]*\bid="([^"]+)"[^>]*)>([^<]*)/g)) { els[m[3]] = new El(m[3], (/class="([^"]*)"/.exec(m[2]) || [])[1], m[4]); if (/\bhidden\b(?!")/.test(m[2].replace(/class="[^"]*"/, ''))) els[m[3]].hidden = true; if (/\bdata-i18n\b/.test(m[2])) els[m[3]].attrs['data-i18n'] = ''; }
  const fns = {}, api = new Proxy({}, { get: (_, k) => (/^on[A-Z]/.test(k) ? (f) => { (fns[k] = fns[k] || []).push(f); } : () => '') });
  const document = Object.assign(new El('document'), { getElementById: (id) => els[id] || (els[id] = new El(id)), documentElement: new El('html'), body: new El('body'), createElement: () => new El(''), querySelectorAll: () => Object.values(els).filter((e) => 'data-i18n' in e.attrs) });
  const win = new El('window');
  const g = { document, console: { log() {}, warn() {}, error() {} }, location: { search: '?language=' + lang }, URLSearchParams, Map, Set, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, performance: { now: () => 0 }, monitor: api, MediaStream: class {}, requestAnimationFrame() {}, innerWidth: 1, innerHeight: 1,
    addEventListener: (t, f) => win.addEventListener(t, f), navigator: {}, FrameGen: class { start() { this.on = true; } stop() { this.on = false; } }, ResizeObserver: class { observe() {} },
    RTCPeerConnection: class { constructor() { p.pc = this; this.connectionState = 'new'; } setRemoteDescription() { return p.bad ? Promise.reject(new Error(p.bad)) : Promise.resolve(); } addIceCandidate() { return Promise.resolve(); } createAnswer() { return Promise.resolve({}); } setLocalDescription() { this.localDescription = { sdp: '' }; return Promise.resolve(); } close() {} getReceivers() { return []; } getStats() { return Promise.resolve(p.report || new Map()); } } };
  g.window = g.self = g.globalThis = g;
  const ctx = vm.createContext(g);
  p = { els, fns, pc: null, bad: '', report: null, lang };
  for (const f of ['shared/lang/en.js', ...(lang === 'en' ? [] : [`shared/lang/${lang}.js`]), 'shared/i18n.js', 'shared/player-i18n.js', 'shared/protocol.js', 'windows/monitor.js', 'windows/monitor-drop.js', 'windows/monitor-bar.js']) script(f).runInContext(ctx);
  p.t = (k, v) => g.PlayerI18n.t(k, v);
}
const fire = (k, ...a) => { for (const f of p.fns[k] || []) f(...J(a)); };
const DO = {
  new: (lang) => page(lang), remote: (x) => fire('onRemote', x), info: (name) => fire('onRtc', { t: 'stream.info', name }), offer: () => { p.bad = ''; fire('onRtc', { t: 'rtc.offer', session: 1, sdp: '', ice: null }); },
  line(s) { if (!p.pc || !p.live) return; p.pc.connectionState = s; p.pc.onconnectionstatechange(); }, picture() { p.els.video.readyState = 4; p.els.video.say('playing'); },
  failed(e) { p.bad = e; fire('onRtc', { t: 'rtc.offer', session: 1, sdp: '', ice: null }); }, stop: () => { p.report = null; fire('onRtc', { t: 'stream.stop' }); }, pacing: (x) => fire('onPacing', x),
  files(v, peer) { p.files = true; if (v) fire('onDropProgress', { ...v, peerName: peer }); else { p.files = false; } }, numbers: () => fire('onToggleStats'),
  stats() {},
};
const shown = () => {
  const e = p.els, t = p.t, wait = e.overlay.classList.contains('hidden') ? null : { text: e.overlay.textContent, close: t('Close') }, buttons = [];
  for (const id of ['b-extend', 'b-mirror', 'sep-mode', 'b-fg', 'b-pin', 'b-full', 'sep-stop', 'b-stop']) {
    const b = e[id]; if (b.hidden) continue;
    buttons.push(id.startsWith('sep') ? null : { id: id.slice(2), text: t({ extend: 'Extend', mirror: 'Mirror', fg: 'Frame generation', pin: 'Keep on top', full: 'Full screen', stop: 'Stop' }[id.slice(2)]), on: b.classList.contains('on'), off: !!b.disabled });
  }
  const o = { wait, bar: { side: e.bar.dataset.side || 'top', buttons, hide: t('Hide bar') }, framegen: e['b-fg'].classList.contains('on') };
  if (p.files) { const d = e['drop-status']; o.drop = { kind: d.className, text: d.textContent }; }
  return o;
};
async function ask(op, ...a) {
  await DO[op](...a); await quiet();
  if (op === 'offer' || op === 'failed') p.live = op === 'offer'; else if (op === 'stop' || op === 'new') p.live = false;
  lines.push(JSON.stringify([op, ...a])); want.push(J(shown())); seen[op] = (seen[op] || 0) + 1;
}
const NAMES = ['Desk PC', 'Shared screen', '', 'Jo’s {x} Mac'];
const file = () => { const size = pick([0, 900, 5e6, 2e7, 3e9]); return { name: pick(['a.txt', 'Film (1).mkv']), size, sent: Math.floor(size * r()), index: int(0, 3), count: pick([1, 1, 4]) }; };
(async () => {
  for (let k = 0; k < count; k++) {
    await ask('new', pick(['en', pick(LANGS)]));
    for (let n = 0; n < 20; n++) {
      const d = int(0, 11);
      if (d < 3) await ask('remote', yes(0.1) ? null : { on: yes(), mode: pick(['extend', 'mirror', '']), remote: yes(0.7), modes: pick([[], ['mirror'], ['extend', 'mirror'], ['x', 'extend']]), place: '' });
      else if (d === 3) await ask('info', pick(NAMES));
      else if (d === 4) await ask('offer');
      else if (d === 5 && p.live) await ask('line', pick(['failed', 'disconnected', 'connecting', 'connected']));
      else if (d === 6 && p.live) await ask('picture');
      else if (d === 7) await (yes(0.3) ? ask('failed', 'no way') : ask('stop'));
      else if (d === 8) await ask('pacing', { bar: pick(['top', 'bottom', 'left', 'right', 'none']), framegen: yes() });
      else if (d > 8) await ask('files', { current: yes(0.6) ? file() : null, last: { ok: yes(), name: 'b.zip', itemCount: pick([1, 3]), ...(yes() ? { text: 'Sent' } : { text: 'x', messageKey: pick(['{name} disconnected', 'Cancelled', 'Sent to {name}']), ...(yes(0.3) ? { messageVars: { name: 'Other' } } : {}) }) } }, 'Desk PC');
    }
  }
  T.compare(path.resolve(process.argv[2]), lines, want);
  console.log(`over the picture: ${count} windows, ${lines.length} events the same (seed ${seed}); ${Object.entries(seen).map(([k, v]) => `${v} ${k}`).join(', ')}`);
})().catch((e) => { process.stderr.write(e.stack + '\n'); process.exit(1); });
