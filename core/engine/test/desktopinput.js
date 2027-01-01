// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// desktopinput.cpp against linux/pointeraccel.js and linux/inputmethod.js: made-up settings of every desktop, and a pretend Fcitx 5 and IBus that start,
// stop and don't have everything, asked and answered in any order.  node desktopinput.js <program> [seed]
'use strict';
const path = require('path'), seed = Number(process.argv[3]) || Date.now() % 1000000;
const P = require('./pretend.js')(seed), { r, int, pick, many, w } = P, ROOT = path.join(__dirname, '../../..');
P.clock();
const env0 = process.env;
let files = {};
const fs = require('fs'), read = fs.readFileSync;
fs.readFileSync = (p, ...a) => { if (!String(p).startsWith('/cfg/')) return read(p, ...a); if (!(p in files)) throw new Error('ENOENT'); return files[p]; };
P.stand({ child_process: { execFile: (c, a, _o, cb) => { P.ask('run', [c, ...a]).then((v) => cb(null, v), (e) => cb(e)); } } });
const A = require(ROOT + '/linux/pointeraccel.js'), I = require(ROOT + '/linux/inputmethod.js');
const fresh = () => { delete require.cache[require.resolve(ROOT + '/linux/pointeraccel.js')]; return require(ROOT + '/linux/pointeraccel.js'); };

const num = () => pick(['0.5', '-0.200', '7', '-3', '0', '1e-1', '.25', '+0.3', '1.', 'abc', '0.2x', '', '-', '1', '2', '01']), word = () => pick(['true', 'false', '1', '0', 'enabled', 'disabled', 'YES', '"true"', "'yes'", 'no', 'x']);
const kde = () => many(int(0, 14), () => pick([
  () => `[Libinput][${int(1, 3)}][2][${pick(['Logitech Mouse', 'ELAN Touchpad', 'TOUCHPAD', 'Mouse [x]'])}]`, () => ` [Mouse] `, () => '[Libinput]', () => '[]', () => `PointerAcceleration=${num()}`, () => `  PointerAccelerationProfile = ${pick(['1', '2', '1.0', '01', 'x', '1 2'])} `,
  () => `TapToClick=${word()}`, () => `NaturalScroll =${word()} more`, () => 'PointerAccelerationX=3', () => '', () => '# PointerAcceleration=1', () => `PointerAcceleration=${num()}\r`])()).join('\n');
const lib = () => pick([undefined, null, {}, { accel_profile: pick(['flat', 'adaptive', 'FLAT', 'none', null]), accel_speed: pick([0.3, -2, 5, '0.4', null, true]), ...(r() < 0.6 ? { tap: pick(['enabled', 'disabled', true, 1, null]), natural_scroll: pick(['enabled', 'disabled', null]) } : {}) }]);
const sway = () => (r() < 0.1 ? pick(['no', '{}', '[', 'null']) : JSON.stringify(many(int(0, 5), () => pick([null, 1, { type: pick(['pointer', 'touchpad', 'keyboard']), libinput: lib() }, { type: 'pointer', libinput: lib() }]))));
const nodes = () => many(int(0, 6), () => pick(['tap', 'tap-button-map "left"', 'tapx', 'natural-scroll', 'natural-scroll-x', '// tap', 'tap // natural-scroll', 'accel-speed ' + num(), 'accel-speed  0.2 0.3', 'accel-profile "flat"', 'accel-profile "adaptive"', 'accel-profile', 'scroll { tap; accel-speed 1 }', 'x "a;b{c" ', 'y "q\\"}" z', 'dwt'])).join(pick(['\n', '; ', '\n   ', ';\n']));
const niri = () => many(int(0, 5), () => pick([() => `touchpad ${pick(['', ' '])}{ ${nodes()} }`, () => `mouse {\n${nodes()}\n}`, () => `mouse{${nodes()}}`, () => `mouse-x { ${nodes()} }`, () => '// mouse { accel-speed 1 }', nodes, () => `keyboard { ${nodes()} }`, () => 'touchpad off'])()).join(pick(['\n', ' ; ', ' '])).replace(/^/, pick(['', 'input {'])) + pick(['', '}', '\n}\n']);

const lines = [], want = [], ask = (q, a) => { lines.push(JSON.stringify(q)); want.push(JSON.parse(JSON.stringify(a === undefined ? null : a))); };
for (let k = 0; k < 4000; k++) { const a = kde(), b = sway(), c = niri(); ask(['kde', a], A.parseKde(a)); ask(['sway', b], A.parseSway(b)); ask(['niri', c], A.parseNiri(c)); }
const ENGINES = ['mozc', 'mozc-jp', 'anthy', 'kkc', 'skk', 'chewing', 'new-chewing', 'cangjie5', 'table:cangjie', 'cangjiex', 'quick', 'table:quick3', 'zhuyin', 'pinyin', 'table:pinyin', 'libpinyin', 'shuangpin', 'rime', 'wbx', 'wubi98', 'table:wubi_x', 'wubi-x', 'hangul', 'keyboard-us', 'xkb:us::eng', '', 'mozc-j'];
for (const e of ENGINES) ask(['language', e], I.langOf(e) || '');

// What runs here: what a command says now; null: it isn't there.
class Desktop {
  constructor() { this.fcitx = r() < 0.5; this.ibus = r() < 0.5; this.on = many(int(1, 8), () => pick(ENGINES)); this.engine = pick(ENGINES); this.active = r() < 0.5; }
  run([c, ...a]) {
    if (c === 'gsettings') return a[1].endsWith('input-sources') ? (r() < 0.5 ? null : `[('xkb', 'us'), ${this.on.map((e) => `('ibus', '${e}')`).join(', ')}]`) : r() < 0.2 ? null : a[2] === 'accel-profile' ? pick(["'flat'", "'default'"]) : a[2] === 'speed' ? num() : word();
    if (c === 'hyprctl') return r() < 0.2 ? null : pick(['x', '{}', '{"str": "flat", "float": 0.25, "int": 0}', '{"str": "", "float": -4, "int": 1}', '{"int": 1.5}', '{"str":[1],"float":"0.5"}']);
    if (c === 'swaymsg') return r() < 0.2 ? null : sway();
    if (c === 'ibus' ? !this.ibus : !this.fcitx) return null;
    if (a[0] === 'read-config') return pick([null, 'x: 1', `other: 2\n  preload-engines: [${this.on.map((e) => `'${e}'`).join(', ')}]\n  y: []`, 'preload-engines: []', "preload-engines: ['a', b,, 'hangul']"]);
    const set = c === 'ibus' ? a[1] : a[0] === '-s' ? a[1] : undefined;
    if (set !== undefined) { if (this.on.includes(set)) this.engine = set; return ''; }
    if (a[0] === '-o') { this.active = true; return ''; }
    if (a[0] === '-c') { this.active = false; return ''; }
    return a[0] ? this.engine : this.active ? '2' : '1';
  }
}
(async () => {
  for (let c = 0; c < 250; c++) {
    P.fresh(); files = {};
    const env = { HOME: '/cfg/home', ...pick([{ WAYLAND_DISPLAY: 'w' }, { WAYLAND_DISPLAY: 'w' }, {}]), ...pick([{ XDG_CURRENT_DESKTOP: 'KDE' }, { XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }, { XDG_CURRENT_DESKTOP: 'Budgie' }, { XDG_CURRENT_DESKTOP: 'COSMIC' }, { XDG_CURRENT_DESKTOP: 'niri' }, { NIRI_SOCKET: 'x' }, { SWAYSOCK: 'x' }, { HYPRLAND_INSTANCE_SIGNATURE: 'x' }, {}]), ...pick([{}, {}, { TWINDESK_POINTER: pick(['box', ' output ', 'x']) }]), ...pick([{}, { XDG_CONFIG_HOME: '/cfg/x' }]) };
    const dir = env.XDG_CONFIG_HOME || '/cfg/home/.config', put = () => { files = {}; if (r() < 0.8) files[dir + '/kcminputrc'] = kde(); if (r() < 0.8) files[dir + '/niri/config.kdl'] = niri(); };
    put(); process.env = env;
    require('os').homedir = () => env.HOME;
    const now = fresh(), box = new Desktop(), im = I.wrap((cmd, args) => P.ask('helper ' + cmd, args), (cmd, args) => P.say('send', cmd, args));
    now.watch(() => P.say('accel', now.get()));
    let n = 0;
    const step = async (q, fn) => { await fn(); await P.quiet(); ask(q, w.log.splice(0)); };
    await P.quiet(); P.say('first', now.get()); // what's in a file is there at once
    ask(['new', env, files], w.log.splice(0));
    for (let k = 0; k < 60; k++) {
      const q = r(), open = [...w.asked.keys()];
      if (open.length && q < 0.72) {
        const id = r() < 0.7 ? open[0] : pick(open), a = w.asked.get(id);
        const v = a.what === 'run' ? box.run(a.args) : r() < 0.1 ? null : { layout: { KeyA: 'a' }, type: true, ...(r() < 0.2 ? { selectInput: true, im: 'x' } : {}) }, why = v === null ? 'no' : '';
        await step(['answer', id, why, v], () => P.answer(id, why, v));
      } else if (q < 0.8) { const m = ++n; await step(['request', 'keyLayout', null, m], () => { im.request('keyLayout', null).then((v) => P.say('done', m, true, v), (e) => P.say('done', m, false, e.message)); }); }
      else if (q < 0.83) { const m = ++n; await step(['request', 'caps', { a: 1 }, m], () => { im.request('caps', { a: 1 }).then((v) => P.say('done', m, true, v), (e) => P.say('done', m, false, e.message)); }); }
      else if (q < 0.91) { const a = r() < 0.35 ? { restore: true } : { lang: pick(['ja', 'ko', 'zh-Hans', 'zh-Hant', 'xx']) }; await step(['send', 'selectInput', a], () => im.send('selectInput', a)); }
      else if (q < 0.93) await step(['send', 'type', { s: 'x' }], () => im.send('type', { s: 'x' }));
      else if (q < 0.95) { box.fcitx = r() < 0.5; box.ibus = r() < 0.5; }
      else { put(); await step(['files', files], () => {}); const ms = pick([500, 29000, 31000]); await step(['tick', ms], () => P.tick(ms)); }
    }
  }
  process.env = env0;
  // Two that end with the same answer: which is told first is nobody's concern.
  P.compare(process.argv[2], lines, want, (l) => (Array.isArray(l) && l.every(Array.isArray) ? [...l.filter((x) => x[0] !== 'done'), ...l.filter((x) => x[0] === 'done').sort((a, b) => a[1] - b[1])] : l));
  console.log(`the desktop's mouse and input methods: ${lines.length} answers the same (seed ${seed})`);
})();
