// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's app (linux/pcscreen.js, sender.js, screen.js and their windows, in a real Electron) and the C++ engine share a
// screen with each other through WebRTC. Each has an X11 screen of its own; the colours are read back from the other's.
// node screen/test/today.js <electron> <both-test> <tdscreen> <pixels>
'use strict';

const assert = require('assert');
const cp = require('child_process');
const path = require('path');
const ROOT = path.join(__dirname, '../../..');

if (!process.versions.electron) run(); else app();

// ---- today's app ----

function app() {
  const { app: A, ipcMain, desktopCapturer } = require('electron');
  const { EventEmitter } = require('events');
  const P = require(path.join(ROOT, 'shared/protocol.js'));
  const say = (...m) => process.stdout.write(`\n@${JSON.stringify(m)}\n`);
  A.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  A.commandLine.appendSwitch('force-fieldtrials', 'WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/WebRTC-FlexFEC-03/Enabled/WebRTC-FlexFEC-03-Advertised/Enabled/'); // linux/main.js
  A.commandLine.appendSwitch('enable-features', require(path.join(ROOT, 'shared/screencodec.js')).features([]));
  A.on('window-all-closed', () => {});
  A.whenReady().then(() => {
    const Sender = require(path.join(ROOT, 'linux/sender.js')), PcScreen = require(path.join(ROOT, 'linux/pcscreen.js')), Screen = require(path.join(ROOT, 'linux/screen.js'));
    // As linux/peer.js: this one hosts the session, so names are swapped on the way.
    const link = new EventEmitter(), st = [P.newRoleSwapState('Native'), P.newRoleSwapState('Native')];
    link.setMaxListeners(0);
    Object.assign(link, { status: { state: 'connected' }, peerOs: 'linux', transport: 'ip', hosting: true, snapshot: () => ({ link: { macName: 'Native' } }), screenSocket: () => null,
      send: (m) => { for (const x of P.swapRole(m, st[1])) say('sent', x); return true; } });
    const settings = { pcScreen: { mode: 'off', monitor: '', mbps: 20, fps: 60, maxHeight: 0, sound: false, remote: true, input: false, codec: process.env.CODEC }, monitor: { pacing: 'fast', mute: false, volume: 1, bar: true }, windows: {}, ui: {} };
    const vdd = Object.assign(new EventEmitter(), { status: { installed: false, checked: true }, kind: '', view: () => ({}), set: async () => null, find: async () => null });
    const sender = new Sender(link);
    sender.codec = () => settings.pcScreen.codec;
    sender.on('state', (s, x) => say('state', x)); sender.on('stats', (s, x) => say('out', x));
    const helper = Object.assign(new EventEmitter(), { send() {}, on: EventEmitter.prototype.on });
    const pc = new PcScreen({ link, helper, sender, vdd, settings, popup() {}, inputAllowed: () => false, saveSettings() {}, onChange: () => pc.sendState() });
    const sc = new Screen({ link, clip: { sendIfChanged() {}, request() {} }, settings, saveSettings() {}, onChange: () => say('watch', sc.state), isQuitting: () => false, inputAllowed: () => false });
    require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
      const m = JSON.parse(l);
      if (m.hear) { for (const x of P.swapRole(m.hear, st[0])) link.emit(x.t, x); }
      else if (m.op === 'welcome') { link.emit('welcome', { os: 'linux' }); pc.sendState(); } // linux/main.js
      else if (m.op === 'open') sc.open(false);
      else if (m.op === 'close') sc.close();
      else if (m.op === 'pacing') { settings.monitor.pacing = m.pacing; sc.applyAudio(); pc.apply(); }
      else if (m.op === 'mode') pc.setMode(m.mode);
      else if (m.op === 'fps') { settings.pcScreen.fps = m.fps; pc.apply(); }
    }).on('close', () => A.exit(0));
    say('ready');
  });
  void ipcMain, desktopCapturer;
}

// ---- the test ----

function run() {
  const [electron, program, tdscreen, pixels] = process.argv.slice(2).map((p) => path.resolve(p));
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const started = [];
  process.on('exit', () => { for (const p of started) p.kill('SIGKILL'); });
  class Side {
    constructor(name, display, cmd, env) {
      Object.assign(this, { name, display, said: [], at: 0, err: '' });
      this.p = cp.spawn(cmd[0], cmd.slice(1), { env: { ...process.env, DISPLAY: display, ...env } });
      started.push(this.p);
      this.p.stderr.on('data', (d) => { this.err += String(d).split('\n').filter((l) => !/dbus|gvt1/.test(l)).join('\n'); });
      this.gone = new Promise((ok) => this.p.on('close', (c, s) => ok(s || c)));
      require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => {
        if (name === 'today' ? l[0] !== '@' : l[0] !== '[') return;
        const m = JSON.parse(name === 'today' ? l.slice(1) : l);
        this.said.push(m);
        if (m[0] === 'sent') this.to(m[1]);
      });
    }
    op(m) { if (!this.p.stdin.destroyed) this.p.stdin.write(`${JSON.stringify(m)}\n`); }
    async hear(what, fits, ms = 20000) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) {
        for (; this.at < this.said.length; this.at++) if (fits(this.said[this.at])) return this.said[this.at++][1];
        if (this.p.exitCode !== null) break;
      }
      throw new Error(`${this.name}: never ${what}\n${this.said.slice(-10).map((x) => JSON.stringify(x).slice(0, 700)).join('\n')}\n${this.err.slice(-2500)}`);
    }
    view(what, fits) { return this.hear(what, (m) => m[0] === 'view' && fits(m[1])); }
  }
  const x = (display, ...a) => cp.spawnSync(pixels, a, { encoding: 'utf8', env: { ...process.env, DISPLAY: display } }).stdout.trim();
  const COLOURS = [[0xc0, 0x20, 0x20], [0x20, 0xa0, 0x40], [0x20, 0x40, 0xc0], [0xd0, 0xc0, 0x20]];
  const right = (display, name) => {
    const t = x(display, 'look', name), c = t.split(' ').slice(2);
    return c.length === 4 && c.every((v, k) => COLOURS[k].every((o, i) => Math.abs(o - parseInt(v.slice(i * 2, i * 2 + 2), 16)) < 28)) ? true : t;
  };
  const until = async (what, fn, ms = 15000) => {
    let last;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) if ((last = await fn()) === true) return;
    throw new Error(`never ${what}: ${last}`);
  };
  const screenOf = async () => {
    const p = cp.spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x720x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    started.push(p);
    const d = `:${await new Promise((ok) => p.stdio[3].once('data', (n) => ok(String(n).trim())))}`;
    started.push(cp.spawn(pixels, ['paint', '600'], { env: { ...process.env, DISPLAY: d } }));
    return d;
  };

  (async () => {
    const [a, b] = [await screenOf(), await screenOf()];
    const today = new Side('today', a, [electron, '--no-sandbox', '--disable-gpu', __filename], { CODEC: 'h264' });
    const native = new Side('native', b, [program, 'alone', '-', tdscreen], {});
    // As over the session: in order, a turn later.
    today.to = (m) => native.op({ op: 'hear', m });
    native.to = (m) => today.op({ hear: m });
    await today.hear('ready', (m) => m[0] === 'ready');
    native.op({ op: 'welcome' }); today.op({ op: 'welcome' });

    // The C++ shares, today's app looks.
    today.op({ op: 'open' });
    await native.view('live', (v) => v.share.status === 'live');
    await until('the right picture in today’s window', () => right(a, 'Native'));
    const seen = await today.hear('its numbers', (m) => m[0] === 'watch' && m[1].stats && m[1].stats.fps > 5);
    const out = await native.view('its numbers', (v) => v.out && v.out.fps > 5 && v.out.mbps > 0);
    assert.deepStrictEqual([seen.width, seen.height, seen.stats.width, seen.stats.height, seen.stats.codec], [1280, 720, 1280, 720, 'H264']);
    console.log(`native -> today: ${seen.stats.fps} fps, ${out.out.mbps} Mb/s, jitter buffer and decoding ${seen.stats.delayMs} ms, ${seen.stats.freezes} freezes, round trip ${out.out.rttMs} ms`);
    native.op({ op: 'android', on: true }); native.op({ op: 'config', maxHeight: 360 }); // another session in the same window
    await today.hear('a smaller one', (m) => m[0] === 'watch' && m[1].stats && m[1].stats.height === 360);
    await until('the right picture again', () => right(a, 'Native'));
    // A phone zooms in: the same session, larger, and back.
    const offer = native.said.filter((m) => m[1].t === 'rtc2.offer').pop()[1];
    assert.deepStrictEqual(offer.detail, { baseline: 360, fps: 60, sizes: [{ width: 1280, height: 720 }] });
    for (const height of [720, 0]) {
      native.op({ op: 'hear', m: { t: 'rtc.detail', session: offer.session, height } });
      await today.hear(`detail ${height}`, (m) => m[0] === 'watch' && m[1].stats && m[1].stats.height === (height || 360));
      await until('the right picture in detail', () => right(a, 'Native'));
    }
    assert.strictEqual(native.said.filter((m) => m[1].t === 'rtc2.offer').pop()[1].session, offer.session);
    native.op({ op: 'android', on: false });
    today.op({ op: 'pacing', pacing: 'steady' }); native.op({ op: 'config', maxHeight: 0, steady: true }); // Playback › Steady
    await today.hear('a steady one', (m) => m[0] === 'watch' && m[1].stats && m[1].stats.height === 720 && m[1].stats.fps > 5);
    assert(!native.said.filter((m) => m[1].t === 'rtc2.offer').pop()[1].sdp.includes('playout-delay'));
    today.op({ op: 'pacing', pacing: 'fast' }); native.op({ op: 'config', steady: false });
    today.op({ op: 'close' });
    await native.view('off', (v) => v.share.status === 'off' && !v.share.sending);

    // Today's app shares, the C++ looks.
    native.op({ op: 'open' });
    await today.hear('live', (m) => m[0] === 'state' && m[1].status === 'live');
    await until('the right picture in the native window', () => right(b, 'Host'));
    const got = await native.view('its numbers', (v) => v.watch.state === 'on' && v.in && v.in.fps > 5);
    const sent = await today.hear('its numbers', (m) => m[0] === 'out' && m[1].fps > 5);
    assert.deepStrictEqual([got.in.width, got.in.height, got.in.codec], [1280, 720, 'H264']);
    console.log(`today -> native: ${got.in.fps} fps, ${got.in.mbps} Mb/s, ${got.in.refused} refused; it encodes in ${sent.encodeMs} ms, round trip ${sent.rttMs} ms`);
    today.op({ op: 'fps', fps: 30 });
    await native.view('nothing', (v) => v.watch.state === 'off' || !v.in);
    await until('the right picture once more', () => right(b, 'Host'));
    today.op({ op: 'mode', mode: 'off' });
    await native.view('nothing', (v) => v.watch.state === 'off' && v.window);
    await until('an empty window', () => (/( 000000){4}$/.test(x(b, 'look', 'Host')) ? true : x(b, 'look', 'Host')));
    native.p.stdin.end(); today.p.stdin.end();
    assert.strictEqual(await native.gone, 0, native.err.slice(-4000));
    console.log('today’s app and the C++: both ways well');
    process.exit(0);
  })().catch((e) => { console.error(e); process.exit(1); });
}
