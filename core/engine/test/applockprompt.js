// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// applockprompt.cpp against shared/proximity-lock-prompt.js: where the question opens, what it says in the person's language as it counts, what starts
// it and everything that cancels it. node applockprompt.js <program>
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), { EventEmitter } = require('events'), Module = require('module');
const { Win, until, sleep } = require('./app-window.js');
const ROOT = path.join(__dirname, '../../..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-prompt-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const DISPLAYS = [{ id: 1, workArea: { x: 0, y: 25, width: 1280, height: 775 }, bounds: { x: 0, y: 0, width: 1280, height: 800 } }, { id: 2, workArea: { x: 1280, y: -100, width: 1920, height: 1040 }, bounds: { x: 1280, y: -100, width: 1920, height: 1080 } }];
const at = (c) => DISPLAYS.find((d) => c.x >= d.bounds.x && c.x < d.bounds.x + d.bounds.width) || DISPLAYS[0];

// ---- today's ----
let w = null; // the last one made, read at once
let now = {}; // the scene that's showing: the scenes run side by side
class BrowserWindow extends EventEmitter {
  constructor(o) { super(); w = this; this.o = o; this.said = []; this.webContents = Object.assign(new EventEmitter(), { ipc: new EventEmitter(), send: (c, v) => this.said.push(v) }); }
  setAlwaysOnTop() { this.top = true; } setVisibleOnAllWorkspaces() {} setContentProtection(on) { this.protect = on; }
  isDestroyed() { return !!this.gone; } isVisible() { return !!this.visible; } destroy() { this.gone = true; } show() { this.visible = true; this.focus = true; } showInactive() { this.visible = true; }
  loadFile(_f, o) { this.query = o.query; return Promise.resolve(); }
}
const load = Module._load;
Module._load = function (id, ...a) { return id === 'electron' ? { BrowserWindow, nativeTheme: { get shouldUseDarkColors() { return !!now.dark; } }, screen: { getCursorScreenPoint: () => now.cursor, getDisplayNearestPoint: at }, app: { getLocale: () => 'en', getPath: () => dir } } : load.call(this, id, ...a); };
const { countdownPrompt } = require(ROOT + '/shared/proximity-lock-prompt.js');
Module._load = load;
const catalog = (l) => require(`${ROOT}/shared/lang/${l}.js`);

let made = 0;
async function scene(name, lang, wayland, f, steps) {
  let facts = f;
  const words = Object.assign({}, catalog('en'), catalog(lang)), said = [];
  const p = countdownPrompt({ i18n: { locale: lang, t: (k, v = {}) => (words[k] || k).replace(/\{(\w+)\}/g, (m, n) => (n in v ? v[n] : m)) }, messageKey: process.platform === 'darwin' ? 'Mac locks in {seconds} s' : 'Computer locks in {seconds} s', isUnlocked: () => !facts.locked, wayland });
  const cancel = () => { said.push('cancel'); p.hide(); }, ready = () => said.push('ready');
  const win = new Win(path.resolve(process.argv[2]), path.join(ROOT, 'linux'), path.join(dir, String(++made)), { PROMPT_LANG: lang, PROMPT_WAYLAND: wayland ? '1' : '0' });
  Object.assign(win.answers.hello, { displays: DISPLAYS }); win.answers.cursor = f.cursor;
  await until('up', () => { if (win.code !== null) throw new Error(`it ended (${win.code}): ${win.log.slice(-2000)}`); return /> up/.test(win.log); });
  let s = null, ours = null;
  const heard = () => win.log.split('\n').filter((l) => /^> (cancel|ready)/.test(l)).map((l) => l.slice(2));
  const small = (m) => win.event({ id: s.id, ...m });
  for (const [what, v] of steps) {
    if (what === 'facts') { facts = v; win.event({ e: 'facts', v }); } else if (what === 'show') {
      win.event({ e: 'facts', v: facts }); win.event({ e: 'show', seconds: 15, away: v }); now = facts; p.show({ seconds: 15, away: v, cancel, ready }); ours = w;
      s = await until('open', () => [...win.small.values()].pop()); await until('loaded, and kept out of pictures', () => s.url && s.did.some((d) => d.k === 'protect')); // said right after it opened
      const q = Object.fromEntries(new URL(s.url).searchParams), o = ours.o;
      assert.deepStrictEqual([q, s.m.title, s.m.background, s.m.width, s.m.height, s.m.top, s.m.skipTaskbar, s.m.focusable, s.m.resizable], [ours.query, o.title, o.backgroundColor, o.width, o.height, !!ours.top, o.skipTaskbar, o.focusable, o.resizable], name);
      if (!wayland) assert.deepStrictEqual([s.m.x, s.m.y], [o.x, o.y], name);
      assert(path.basename(new URL(s.url).pathname) === 'proximity-lock.html' && s.m.script.includes('proximity-lock:ready') && s.did.some((d) => d.k === 'protect' && d.v === true) === ours.protect, name);
    } else if (what === 'page') { s.say('proximity-lock:' + v); ours.webContents.ipc.emit('proximity-lock:' + v, {}); } else if (what === 'update') { win.event({ e: 'update', seconds: v }); p.update(v); } else if (what === 'focus') { small({ e: 'state', focused: v, bounds: s.m }); ours.emit(v ? 'focus' : 'blur'); } else if (what === 'hide') { win.event({ e: 'hide' }); p.hide(); } else if (what === 'closed') { small({ e: 'close' }); ours.emit('closed'); } else if (what === 'minimize') { small({ e: 'state', min: true, focused: false }); ours.emit('minimize'); } else if (what === 'stuck') { small({ e: 'stuck', on: true }); ours.emit('unresponsive'); } else if (what === 'crashed') { small({ e: 'crashed' }); ours.webContents.emit('render-process-gone'); } else if (what === 'wait') await sleep(v);
    await sleep(40); // what shouldn't come has come by now, and what should has a while
    for (let k = 0; k < 400 && (heard().length < said.length || (s && (s.said.length < ours.said.length || s.gone !== !!ours.gone || (!s.gone && s.did.some((d) => d.op === 'win.show') !== !!ours.visible)))); k++) await sleep(25);
    assert.deepStrictEqual(heard(), said, `${name}: ${what}`);
    if (s) { assert.deepStrictEqual(s.said.map((x) => x.a[0]), ours.said, `${name}: ${what}, said ${JSON.stringify(s.said.map((x) => x.a))}, not ${JSON.stringify(ours.said)}`); assert.strictEqual(s.gone, !!ours.gone, `${name}: ${what}, gone`); if (!s.gone) assert.strictEqual(s.did.some((d) => d.op === 'win.show'), !!ours.visible, `${name}: ${what}, shown ${JSON.stringify(s.did)}`); }
  }
  if (s && s.did.some((d) => d.op === 'win.show')) { const d = s.did.find((x) => x.op === 'win.show'); assert.strictEqual(d.focus, wayland, name); assert(s.did.some((x) => x.op === 'win.js' && x.code.includes('Escape')), name); }
  assert.strictEqual(await win.quit(), 0, name + win.log.slice(-2000));
}
(async () => {
  const L = { cursor: { x: 100, y: 100 } }, R = { cursor: { x: 2000, y: 0 }, dark: true };
  const jobs = [
    ['it counts', 'en', false, L, [['show', false], ['page', 'ready'], ['update', 14], ['update', 1], ['hide']]],
    ['away, on the other screen', 'de', false, R, [['show', true], ['page', 'ready'], ['update', 9], ['page', 'cancel']]],
    ['locked by then', 'ar', false, L, [['show', true], ['facts', { ...L, locked: true }], ['page', 'ready']]],
    ['Wayland', 'es', true, L, [['show', false], ['page', 'ready'], ['focus', true], ['update', 3], ['focus', false]]],
    ['Wayland, locked by then', 'en', true, L, [['show', false], ['page', 'ready'], ['facts', { ...L, locked: true }], ['focus', true]]],
    ...['closed', 'minimize', 'stuck', 'crashed'].map((x) => [x, 'en', false, L, [['show', false], ['page', 'ready'], [x]]]),
    ['its page never comes', 'en', false, L, [['show', false], ['wait', 5200]]],
    ['its page came, the keyboard never', 'en', true, L, [['show', false], ['page', 'ready'], ['wait', 5200]]],
    ['again after it was hidden', 'en', false, L, [['show', false], ['hide'], ['show', true], ['page', 'ready']]],
  ];
  await Promise.all([0, 1, 2, 3].map(async (k) => { for (; k < jobs.length; k += 4) await scene(...jobs[k]); }));
  console.log(`the question before it locks: ${jobs.length} scenes the same`);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e.message.slice(0, 3000)); process.exit(1); });
