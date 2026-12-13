// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone media as a plugin (shared/plugins/phone-media, Wave 4) with stand-ins for what plays on the phone
// and the Bluetooth speaker: one-to-one, each made only once its switch is on (the Audio page's switch,
// heard as the 'settings' event), the page's controls and the phone to take the sound from, the speaker's
// switch usable before it's made, the Mac without one, stopped on stop; Multi-device, one per phone (the
// ones there and each new one, 'phoneUnit'), the active one's shown, and the speaker for the first phone
// once one is there. Audio › Media icon in the tray (./mediatray.js): Windows and Linux only, there while something
// plays and its switch and Media controls are on, gone when either is off, and gone with nativeTheme let go when the
// plugin stops. Its manifest fits every system. The Audio tab's phone card (shared/ui-phone-audio.js)
// keeps Phone sound goes through without the plugin and takes its rows with it.
// Run with: node shared/test/plugin-phone-media.js
'use strict';

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const main = require('../plugins/phone-media/main.js');

const tick = () => new Promise((r) => setTimeout(r, 5));

function fakes() {
  const made = { np: [], bt: [] };
  class NowPlaying {
    constructor(o) { this.o = o; this.applied = 0; this.controls = []; this.view = { title: 'Song', link: o.server }; made.np.push(this); }
    on(e, fn) { this.change = fn; }
    apply() { this.applied += 1; }
    control(a, pos) { this.controls.push([a, pos]); }
  }
  class BtAudio {
    constructor(o) { this.o = o; this.applied = 0; this.view = { on: true, state: 'choose' }; made.bt.push(this); }
    on(e, fn) { this.change = fn; }
    apply() { this.applied += 1; }
    pick(id) { this.picked = id; }
    stop() { this.stopped = true; }
  }
  return { made, NowPlaying, BtAudio };
}

function context(audio) {
  const c = { refreshed: 0, handlers: {}, stops: [], page: null, saved: 0 };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: (section) => {
      assert.strictEqual(section, 'audio');
      return {
        get: () => audio,
        save: () => { c.saved += 1; },
        onChange: (fn) => c.stops.push(Hooks.on('settings', (s) => s === 'audio' && fn())),
      };
    },
    refresh: () => { c.refreshed += 1; },
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.push(fn),
  };
  return c;
}

async function oneToOne() {
  Hooks._reset();
  const audio = { phoneMedia: false, phoneBt: false };
  const { made, NowPlaying, BtAudio } = fakes();
  let backends = 0;
  const c = context(audio);
  const started = main.activate(c.ctx, { NowPlaying, BtAudio });
  await tick();
  assert.strictEqual(c.page, null, 'it waits for the main to serve the phone');
  Hooks.serve('phones', { link: () => 'LINK', a2dp: () => { backends += 1; return { name: 'backend' }; } });
  await started;

  // Both off: nothing made, the speaker's switch can still turn it on.
  assert.deepStrictEqual([made.np.length, made.bt.length, backends], [0, 0, 0]);
  assert.deepStrictEqual(c.page(), { phoneMedia: null, btAudio: { on: false } });

  // Media controls on (the Audio page: setAudio, then the event): made on the phone's link, asked.
  audio.phoneMedia = true;
  Hooks.emit('settings', 'audio');
  assert.strictEqual(made.np.length, 1);
  const np = made.np[0];
  assert.strictEqual(np.o.server, 'LINK');
  assert.strictEqual(np.o.cfg(), audio, 'the live settings');
  assert.strictEqual(np.applied, 1);
  assert.strictEqual(made.bt.length, 0, 'the speaker still off');
  Hooks.emit('settings', 'other');
  assert.strictEqual(np.applied, 1, 'another section: not its business');
  const before = c.refreshed;
  np.change();
  assert.strictEqual(c.refreshed, before + 1, 'a change shows');
  c.handlers.control({ a: 'seek', pos: 12 });
  c.handlers.control(null);
  assert.deepStrictEqual(np.controls, [['seek', 12]]);
  assert.deepStrictEqual(c.page().phoneMedia, np.view);

  // The speaker on: made with the platform's backend, saved through the app.
  audio.phoneBt = true;
  Hooks.emit('settings', 'audio');
  assert.deepStrictEqual([made.np.length, np.applied, made.bt.length, backends], [1, 2, 1, 1]);
  const bt = made.bt[0];
  assert.deepStrictEqual([bt.o.server, bt.o.backend], ['LINK', { name: 'backend' }]);
  bt.o.save();
  assert.strictEqual(c.saved, 1);
  c.handlers.btPick({ id: 'AA:BB' });
  c.handlers.btPick({ id: 7 });
  assert.strictEqual(bt.picked, 'AA:BB');
  assert.deepStrictEqual(c.page().btAudio, bt.view);
  // Off again: applied (they stop themselves), not made again.
  audio.phoneMedia = false;
  audio.phoneBt = false;
  Hooks.emit('settings', 'audio');
  assert.deepStrictEqual([made.np.length, np.applied, made.bt.length, bt.applied], [1, 3, 1, 2]);

  for (const fn of c.stops) fn();
  assert.ok(bt.stopped, 'stopped: the speaker let go');
  audio.phoneMedia = true;
  Hooks.emit('settings', 'audio');
  assert.strictEqual(np.applied, 3, 'stopped: not told any more');
}

async function mac() {
  Hooks._reset();
  const audio = { phoneMedia: true, phoneBt: true };
  const { made, NowPlaying, BtAudio } = fakes();
  const c = context(audio);
  Hooks.serve('phones', { link: () => 'PEER' });
  await main.activate(c.ctx, { NowPlaying, BtAudio });
  assert.strictEqual(made.np.length, 1, 'on: made at once');
  assert.strictEqual(made.bt.length, 0, 'macOS can’t be a Bluetooth speaker');
  assert.strictEqual(c.page().btAudio, null, 'the page says so');
}

// The tray icon: Windows and Linux, while something plays and both switches are on; never on the Mac.
async function trayIcon() {
  const electron = () => {
    const e = { trays: [], themed: [] };
    e.Tray = class { constructor() { this.dead = false; e.trays.push(this); } on() {} setImage() {} setToolTip(t) { this.tip = t; } setContextMenu() {} destroy() { this.dead = true; } };
    e.Menu = { buildFromTemplate: (t) => t };
    e.nativeImage = { createFromBitmap: () => ({ addRepresentation() {} }) };
    e.nativeTheme = { shouldUseDarkColors: true, on: (ev, fn) => e.themed.push(fn), removeListener: (ev, fn) => { e.themed = e.themed.filter((f) => f !== fn); } };
    return e;
  };
  Hooks._reset();
  const audio = { phoneMedia: true, phoneBt: false, mediaTray: true };
  const { made, NowPlaying, BtAudio } = fakes();
  const c = context(audio);
  const e = electron();
  Hooks.serve('phones', { link: () => 'LINK' });
  await main.activate(c.ctx, { NowPlaying, BtAudio, electron: e, platform: 'linux' });
  const np = made.np[0];
  assert.strictEqual(e.trays.length, 0, 'nothing plays: no icon');
  np.view = { now: { title: 'Song', artist: 'Band', playing: true } };
  np.change();
  assert.strictEqual(e.trays.length, 1, 'it plays: the icon');
  assert.strictEqual(e.trays[0].tip, 'Song — Band');
  audio.mediaTray = false;
  Hooks.emit('settings', 'audio');
  assert.ok(e.trays[0].dead, 'its switch off: gone');
  audio.mediaTray = true;
  Hooks.emit('settings', 'audio');
  assert.strictEqual(e.trays.length, 2, 'on again');
  audio.phoneMedia = false;
  Hooks.emit('settings', 'audio');
  assert.ok(e.trays[1].dead, 'Media controls off: gone');
  audio.phoneMedia = true;
  Hooks.emit('settings', 'audio');
  assert.strictEqual(e.themed.length, 1);
  for (const fn of c.stops.splice(0)) fn();
  assert.ok(e.trays.every((t) => t.dead), 'stopped: gone');
  assert.strictEqual(e.themed.length, 0, 'stopped: nativeTheme let go');

  // The Mac: no icon, nothing on nativeTheme.
  Hooks._reset();
  const m = fakes();
  const mc = context({ phoneMedia: true, mediaTray: true });
  const me = electron();
  Hooks.serve('phones', { link: () => 'PEER' });
  await main.activate(mc.ctx, { NowPlaying: m.NowPlaying, BtAudio: m.BtAudio, electron: me, platform: 'darwin' });
  m.made.np[0].view = { now: { title: 'Song', playing: true } };
  m.made.np[0].change();
  assert.deepStrictEqual([me.trays.length, me.themed.length], [0, 0]);
  for (const fn of mc.stops.splice(0)) fn();
}

async function multiDevice() {
  Hooks._reset();
  const audio = { phoneMedia: true, phoneBt: true };
  const { made, NowPlaying, BtAudio } = fakes();
  const c = context(audio);
  const unit = (id) => ({ id, link: `link-${id}` });
  const set = { all: [], active: null, first: null };
  let have = null; // the PhoneSet, made after the plugins start
  Hooks.serve('phones', { link: () => (have && have.first ? have.first.link : null), set: () => have, a2dp: () => ({ name: 'backend' }) });
  await main.activate(c.ctx, { NowPlaying, BtAudio });
  assert.deepStrictEqual([made.np.length, made.bt.length], [0, 0], 'no phones yet');
  assert.strictEqual(c.page().phoneMedia, null);

  // The set is made with a phone already there; turning a switch asks it.
  have = set;
  set.first = set.active = unit('a');
  set.all.push(set.first);
  Hooks.emit('settings', 'audio');
  assert.strictEqual(made.np.length, 1);
  assert.strictEqual(made.np[0].o.server, 'link-a');
  assert.strictEqual(made.bt.length, 1, 'the speaker for the first phone');
  assert.strictEqual(made.bt[0].o.server, 'link-a');
  // A new phone: its own; the active one's is shown.
  const b = unit('b');
  set.all.push(b);
  Hooks.emit('phoneUnit', b);
  assert.strictEqual(made.np.length, 2);
  assert.strictEqual(made.np[1].o.server, 'link-b');
  assert.strictEqual(made.bt.length, 1, 'one phone’s speaker at a time');
  set.active = b;
  assert.strictEqual(c.page().phoneMedia.link, 'link-b');
  c.handlers.control({ a: 'next' });
  assert.deepStrictEqual([made.np[0].controls, made.np[1].controls], [[], [['next', undefined]]]);
  for (const fn of c.stops) fn();
}

async function speakerWaitsForAPhone() {
  Hooks._reset();
  const audio = { phoneMedia: false, phoneBt: true };
  const { made, NowPlaying, BtAudio } = fakes();
  const c = context(audio);
  let first = null;
  Hooks.serve('phones', { link: () => (first ? first.link : null), set: () => ({ all: first ? [first] : [], active: first }), a2dp: () => ({}) });
  await main.activate(c.ctx, { NowPlaying, BtAudio });
  assert.strictEqual(made.bt.length, 0);
  first = { link: 'link-a' };
  Hooks.emit('phoneUnit', first);
  assert.strictEqual(made.bt.length, 1, 'made once a phone is there');
  assert.strictEqual(made.np.length, 0, 'media controls still off');
  for (const fn of c.stops) fn();
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'phone-media', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.ui, ['ui.js']);
}

// ---- the window: the Audio tab's phone card, with stand-in UI parts ----

function windowTest() {
  const read = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
  const load = (withPlugin) => {
    const calls = [];
    const node = (tag) => ({ tag, hidden: false });
    const UI = {
      el: node,
      api: { setAudio: (p) => calls.push(['setAudio', p]), setPhone: (p) => calls.push(['setPhone', p]) },
      switch: (fn) => ({ fn, on: null, off: false, set(v) { this.on = v; }, disable(v) { this.off = v; } }),
      row: (label, hint) => ({ label, hint, hidden: false, setHint(h) { this.hint = h; } }),
      select: (opts, fn) => (UI.picker = { fn, options(o) { this.opts = o; }, set(v) { this.value = v; } }),
      segmented: (opts, fn) => ({ el: node('seg'), fn, set(v) { this.value = v; } }),
      card: (title, rows) => ({ title, rows, hidden: false }),
      isPhone: (st) => !!st.phone,
    };
    const ctx = {
      UI,
      TdPlugin: (id) => ({ state: (st) => (st && st.plugins && st.plugins.state && st.plugins.state[id]) || null, running: (st) => !!(st && st.plugins && st.plugins.state && st.plugins.state[id]), places() {}, call: (op, args) => calls.push([op, args]) }),
      localStorage: { getItem: () => null, setItem() {} },
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    if (withPlugin) vm.runInContext(read('plugins', 'phone-media', 'ui.js'), ctx);
    vm.runInContext(read('ui-phone-audio.js'), ctx);
    return { UI, calls };
  };
  const phone = { connected: { name: 'Pixel' }, bridge: { soundMode: 'auto', soundVia: 'adb', state: 'ready' } };

  // Without the plugin: no slots filled; the card keeps the phone's sound route only.
  const off = load(false);
  assert.ok(!off.UI.nowPlaying && !off.UI.mediaControlsRow && !off.UI.phoneMediaRows);
  const bare = off.UI.phoneAudioCard();
  assert.strictEqual(bare.el.rows.length, 1);
  bare.update({ phone, audio: {} });
  assert.strictEqual(bare.el.hidden, false);
  assert.match(bare.el.rows[0].hint, /Auto: Full \(ADB\)/);
  bare.update({ phone: { connected: {}, bridge: {} }, audio: {} });
  assert.strictEqual(bare.el.hidden, true, 'nothing to show: a phone from before the choice');
  bare.update({ audio: {} });
  assert.strictEqual(bare.el.hidden, true, 'no phone');

  // With it: its rows, from its state.
  const on = load(true);
  assert.ok(on.UI.nowPlaying && on.UI.mediaControlsRow && on.UI.phoneMediaRows, 'the app’s three slots are filled');
  const card = on.UI.phoneAudioCard();
  const [, btRow, pickRow, mediaRow, trayRow] = card.el.rows;
  assert.strictEqual(card.el.rows.length, 5);
  const st = (pm) => ({ phone, audio: { phoneMedia: true }, plugins: { state: { 'phone-media': pm } } });
  card.update(st({ phoneMedia: null, btAudio: { on: false } }));
  assert.strictEqual(btRow.label, 'Play phone sound here (Bluetooth)');
  assert.strictEqual(pickRow.hidden, true);
  assert.match(btRow.hint, /Bluetooth speaker/, 'not made yet: it can be turned on');
  card.update(st({ phoneMedia: null, btAudio: null }));
  assert.match(btRow.hint, /macOS has no Bluetooth speaker mode/);
  assert.strictEqual(trayRow.hidden, true, 'the Mac has no tray icon setting: no row');
  card.update({ ...st({ phoneMedia: null, btAudio: null }), audio: { phoneMedia: true, mediaTray: false } });
  assert.strictEqual(trayRow.hidden, false, 'Windows and Linux: the tray icon’s row');
  trayRow.hidden = false;
  card.update({ ...st({ phoneMedia: null, btAudio: null }), audio: { phoneMedia: false, mediaTray: true } });
  assert.strictEqual(trayRow.hidden, true, 'it needs Media controls');
  card.update(st({ phoneMedia: { why: 'listener' }, btAudio: { on: true, state: 'choose', devices: [{ id: 'AA', name: 'Pixel' }] } }));
  assert.strictEqual(pickRow.hidden, false);
  assert.match(mediaRow.hint, /full TwinDesk app/);
  assert.strictEqual(JSON.stringify(on.UI.picker.opts.map((o) => o.value)), '["","AA"]'); // made in the window's realm
  on.UI.picker.fn('AA'); // picking the phone goes to the plugin
  assert.strictEqual(JSON.stringify(on.calls.at(-1)), '["btPick",{"id":"AA"}]');
  // Loaded but not running (turned off on the Plugins page): its rows and General's row go, the sound route stays.
  const offState = { phone, audio: { phoneMedia: true }, plugins: { state: {} } };
  card.update(offState);
  assert.strictEqual(card.el.hidden, false, 'the phone’s sound route is still there');
  assert.ok(btRow.hidden && pickRow.hidden && mediaRow.hidden && trayRow.hidden, 'its rows gone');
  card.update({ phone: { connected: {}, bridge: {} }, audio: {}, plugins: { state: {} } });
  assert.strictEqual(card.el.hidden, true, 'nothing left to show');
  const general = on.UI.mediaControlsRow();
  general.update(offState);
  assert.strictEqual(general.el.hidden, true, 'General’s row gone');
  general.update(st({ phoneMedia: null, btAudio: null }));
  assert.strictEqual(general.el.hidden, false, 'back once it runs');
}

(async () => {
  windowTest();
  await oneToOne();
  await mac();
  await trayIcon();
  await multiDevice();
  await speakerWaitsForAPhone();
  manifest();
  console.log('plugin-phone-media: ok');
})().catch((e) => { console.error(e); process.exit(1); });
