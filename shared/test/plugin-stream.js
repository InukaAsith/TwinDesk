// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What a plugin streams to its own pages (ctx.stream, shared/plugin-stream.js): the answers, their parts, only what is
// taken, only while it's on. With Electron also a real, hidden plugin window that plays a sound from it and jumps ahead.
// Run: node shared/test/plugin-stream.js, and linux/node_modules/electron/dist/electron shared/test/plugin-stream.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Stream = require('../plugin-stream.js');
const { PluginHost } = require('../plugin-host.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-stream-'));
const at = path.join(tmp, 'plugins', 'tunes');
fs.mkdirSync(at, { recursive: true });
fs.writeFileSync(path.join(at, 'twindesk-plugin.json'), JSON.stringify({ id: 'tunes', name: 'Tunes', version: '1.0.0', engines: { api: 1 }, needs: ['window'] }));
fs.writeFileSync(path.join(at, 'main.js'), 'exports.activate = (ctx) => { global.tunes = ctx; };');
fs.writeFileSync(path.join(at, 'p.html'), '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'; media-src td-stream:"><audio id="a"></audio><script src="p.js"></script>');
fs.writeFileSync(path.join(at, 'p.js'), `const a = document.getElementById('a');
for (const e of ['playing', 'seeked', 'ended', 'error']) a.addEventListener(e, () => TwinDesk.send([e, a.currentTime, a.duration]));
TwinDesk.onMessage((m) => { if (m.src) { a.src = m.src; a.play().catch((e) => TwinDesk.send(['refused', String(e)])); } if (m.to) a.currentTime = m.to; });`);

// 60 s of a quiet tone, 8-bit 8 kHz.
const wav = Buffer.alloc(44 + 480000, 128);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write('data', 36); wav.writeUInt32LE(480000, 40);
for (let i = 44; i < wav.length; i++) wav[i] = 128 + (i % 256);

const make = () => new PluginHost({ system: 'linux', version: '3.5.2', dir: path.join(tmp, 'plugins'), dataDir: path.join(tmp, 'data'), log: () => {}, services: {},
  store: { settings: () => ({}), saveSettings() {}, secret: () => '', saveSecret() {} } });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function answers() {
  assert.deepStrictEqual(['bytes=0-9', 'bytes=5-', 'bytes=-3', 'bytes=0-99', 'bytes=10-', 'bytes=7-3', 'x', '', 'bytes=-'].map((r) => Stream.range(r, 10)),
    [[0, 9], [5, 9], [7, 9], [0, 9], false, false, null, null, null]);
  const h = make();
  assert.ok(h.run('tunes').ok);
  const get = (url, headers = {}) => Stream.respond(() => h, 'tunes', new Request('http://x', { headers }) && { url, headers: new Headers(headers) });
  const U = 'td-stream://tunes/song/a%20b';
  assert.strictEqual((await get(U)).status, 404, 'nothing to give yet');
  const asked = [];
  let more = {};
  global.tunes.stream((what) => { asked.push(what); return what === 'song/a b' ? { size: wav.length, type: 'audio/wav', read: async (p, n) => { asked.push([p, n]); return wav.subarray(p, p + n); }, ...more } : null; });
  let r = await get(U);
  assert.deepStrictEqual([r.status, r.headers.get('content-length'), r.headers.get('accept-ranges')], [200, String(wav.length), 'bytes']);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(wav));
  assert.ok(asked.slice(1).every((x) => x[1] <= 256 * 1024));
  r = await get(U, { range: 'bytes=100-299' });
  assert.deepStrictEqual([r.status, r.headers.get('content-range')], [206, `bytes 100-299/${wav.length}`]);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(wav.subarray(100, 300)));
  assert.strictEqual((await get(U, { range: `bytes=${wav.length}-` })).status, 416);
  // Only what is taken.
  asked.length = 0;
  more = { size: 1e9, read: async (p, n) => { asked.push(p); return Buffer.alloc(n); } };
  r = await get(U); const rd = r.body.getReader(); await rd.read(); await wait(30);
  assert.ok(asked.length <= 4, `asked ahead: ${asked.length}`); await rd.cancel(); const n = asked.length; await wait(30); assert.strictEqual(asked.length, n, 'let go: nothing more');
  more = {};
  for (const u of ['td-stream://other/song/a%20b', 'https://tunes/song/a%20b', 'td-stream://tunes/no', 'x']) assert.ok((await get(u)).status >= 400, u);
  for (const bad of [{ type: 'text/html' }, { size: -1 }, { size: 1.5 }, { read: 1 }]) { more = bad; assert.strictEqual((await get(U)).status, 404); }
  for (const read of [async () => Buffer.alloc(0), async () => { throw new Error('gone'); }, async (p, k) => Buffer.alloc(k + 1)]) { more = { read, size: 10 }; await assert.rejects((await get(U)).arrayBuffer()); }
  more = {};
  global.tunes.stream(() => { throw new Error('no'); }); assert.strictEqual((await get(U)).status, 502);
  // Turned off halfway.
  global.tunes.stream(() => ({ size: 1e6, type: 'audio/wav', read: async (p, k) => Buffer.alloc(k) }));
  r = await get(U); const half = r.body.getReader(); await half.read();
  h.stop('tunes');
  await assert.rejects(async () => { for (;;) if ((await half.read()).done) return; });
  assert.strictEqual((await get(U)).status, 404, 'off');
  h.stopAll();
}

async function inWindow() {
  const { PluginWindows } = require('../plugin-windows.js');
  let host = null;
  const wins = new PluginWindows({ host: () => host, mainWin: () => null, language: () => 'en', accent: () => '#0a84ff', log: () => {} });
  host = make();
  assert.ok(host.run('tunes').ok);
  let reads = [];
  global.tunes.stream((what) => what === 'song' && { size: wav.length, type: 'audio/wav', read: async (p, n) => { reads.push(p); await wait(3); return wav.subarray(p, p + Math.min(n, 20000)); } });
  const w = wins.open('tunes', { html: 'p.html', focus: false }, (fn, ...a) => fn(...a));
  w.hide();
  const said = [];
  w.on('message', (m) => said.push(m));
  const heard = async (e) => { for (let i = 0; i < 400; i++) { const m = said.find((x) => x[0] === e); if (m) return m; await wait(20); } throw new Error(`no ${e}: ${JSON.stringify(said)}`); };
  w.send({ src: 'td-stream://tunes/song' });
  assert.ok(Math.abs((await heard('playing'))[2] - 60) < 0.1, 'plays, its length known');
  w.send({ to: 55 }); assert.ok((await heard('seeked'))[1] >= 55, 'jumps ahead');
  await wait(300); assert.ok(!w.visible(), 'never shown');
  said.length = 0; w.send({ src: 'td-stream://other/song' }); await heard('error');
  // Filling the screen: a window with a frame, not a floating one; a microphone never.
  const asks = async (o) => { const x = wins.open('tunes', { html: 'p.html', focus: false, ...o }, (fn, ...a) => fn(...a)); let got = null; const wc = [...wins.all.values()].at(-1).wc; await new Promise((r) => { if (wc.isLoading()) wc.once('did-finish-load', r); else r(); }); got = await wc.executeJavaScript('Promise.race([document.documentElement.requestFullscreen().then(() => "full", () => "no"), new Promise((r) => setTimeout(() => r("no"), 1500))])', true); const mic = await wc.executeJavaScript('navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "mic", (e) => e.name)', true); x.close(); return [got, mic === 'NotFoundError' ? 'NotAllowedError' : mic]; /* a computer without a microphone */ };
  assert.deepStrictEqual(await asks({}), ['full', 'NotAllowedError']); assert.deepStrictEqual(await asks({ at: 'top', width: 300, height: 100 }), ['no', 'NotAllowedError']);
  w.close(); host.stopAll();
}

const end = (code) => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* Windows: still in use */ } if (process.versions.electron) require('electron').app.exit(code); else process.exitCode = code; };
if (process.versions.electron) {
  const { app } = require('electron');
  Stream.register();
  app.setPath('userData', path.join(tmp, 'user'));
  app.on('window-all-closed', () => {});
  setTimeout(() => { console.error('plugin-stream: timed out'); app.exit(1); }, 40000);
  app.whenReady().then(answers).then(inWindow).then(() => { console.log('plugin-stream (window): ok'); end(0); }, (e) => { console.error(e); end(1); });
} else answers().then(() => { console.log('plugin-stream: ok'); end(0); }, (e) => { console.error(e); end(1); });
