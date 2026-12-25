// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// linux/clip.js instant mode (#586): wl-paste and qdbus (Klipper) both time out after 2 s, so a
// clipboard read can fail or outlast the 500 ms poll. The poll must swallow a failed read instead
// of leaving an unhandled rejection behind, and must not start a second read while one is running.
// Run with: node shared/test/linux-clipboard-poll.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const Module = require('module');

// The poll's timer, fired by hand; the away look (2 s) is left alone.
const timers = [];
const realInterval = global.setInterval;
global.setInterval = (fn, ms) => { const t = { fn, ms, unref() {} }; timers.push(t); return t; };
global.clearInterval = (t) => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); };

let reads = 0, open = 0, most = 0;
let read = async () => '';
let write = () => {};
const clipboard = {
  readText: () => { reads++; open++; most = Math.max(most, open); return read().finally(() => { open--; }); },
  writeText: (t) => write(t),
  availableFormats: async () => [],
  readBuffer: async () => Buffer.alloc(0),
};
delete process.env.WAYLAND_DISPLAY; // linux/wlclip.js: Electron's clipboard here, not wl-paste
const load = Module._load;
Module._load = function (id, ...args) {
  if (id === 'electron') return { clipboard, nativeImage: { createEmpty: () => ({ isEmpty: () => true }) } };
  return load.call(this, id, ...args);
};
const Clip = require('../../linux/clip.js');

const settings = { enabled: true, send: true, receive: true, mode: 'instant', maxKB: 1024, historySize: 10, images: true, queueLatest: true };
function setup() {
  reads = 0; open = 0; most = 0;
  const link = Object.assign(new EventEmitter(), {
    status: { state: 'connected' },
    bufferedAmount: 0,
    sent: [],
    send(m) { this.sent.push(m); return true; },
  });
  return { link, c: new Clip(link, () => settings, () => {}) };
}
const tick = () => timers.filter((t) => t.ms === 500).forEach((t) => t.fn());
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

const loose = [];
process.on('unhandledRejection', (e) => loose.push(e && e.message));

(async () => {
  // A read that fails every time (wl-paste or qdbus timed out) leaves nothing unhandled.
  let { c } = setup();
  read = async () => { throw new Error('wl-paste timed out'); };
  c.applySettings();
  await settle();
  tick(); tick();
  await settle();
  c._stopPoll();
  assert.deepStrictEqual(loose, [], 'a failed clipboard read is swallowed');

  // A read slower than POLL_MS: the next ticks wait instead of racing it.
  ({ c } = setup());
  let finish;
  read = () => new Promise((r) => { finish = r; });
  c.applySettings();
  await settle();
  tick(); tick(); tick();
  await settle();
  assert.strictEqual(most, 1, 'one clipboard read at a time');
  finish('a');
  await settle();
  c._stopPoll();

  // Stopped mid-read: what the poll saw doesn't land afterwards.
  ({ c } = setup());
  read = () => new Promise((r) => { finish = r; });
  c.applySettings();
  await settle();
  tick();
  await settle();
  c._stopPoll();
  finish('late');
  await settle();
  assert.strictEqual(c.seen, null, 'a read finishing after the poll stopped is dropped');

  // #462: a received copy whose write silently doesn't land (GNOME Wayland, background app)
  // must not make the poll bounce the old clipboard text back to the sender.
  let board, link;
  ({ c, link } = setup());
  board = 'old arch text';
  read = async () => board;
  write = () => {}; // the write never takes
  c.applySettings();
  await settle();
  await c._onClip({ text: 'from windows' });
  await settle();
  tick();
  await settle();
  assert.deepStrictEqual(link.sent.filter((m) => m.text), [], 'stale text is not bounced back');
  assert.strictEqual(c.seen, 'old arch text', 'seen is what is actually on the clipboard');
  c._stopPoll();

  // The write lands: no bounce of the received text, and a later local copy still goes out.
  ({ c, link } = setup());
  board = 'old arch text';
  read = async () => board;
  write = (t) => { board = t; };
  c.applySettings();
  await settle();
  await c._onClip({ text: 'from windows' });
  await settle();
  tick();
  await settle();
  assert.strictEqual(board, 'from windows', 'received text is on the clipboard');
  assert.deepStrictEqual(link.sent.filter((m) => m.text), [], 'received text is not sent back');
  board = 'copied here';
  tick();
  await settle();
  assert.deepStrictEqual(link.sent.filter((m) => m.text).map((m) => m.text), ['copied here'], 'a local copy still syncs');
  c._stopPoll();

  // Same guard when a Recent item is copied back and the write doesn't land.
  ({ c, link } = setup());
  board = 'old arch text';
  read = async () => board;
  write = () => {};
  c.applySettings();
  await settle();
  c.history = [{ dir: 'in', text: 'recent item', at: Date.now() }];
  c.copyHistory(0);
  await settle();
  while (c.putting) await new Promise((r) => setTimeout(r, 20)); // it looks again for a while first
  await settle();
  tick();
  await settle();
  assert.deepStrictEqual(link.sent.filter((m) => m.text), [], 'copyHistory failure bounces nothing');
  assert.strictEqual(c.seen, 'old arch text', 'seen stays on the actual clipboard text');
  c._stopPoll();

  // And when the latest queued copy is put on the clipboard and the write doesn't land.
  ({ c, link } = setup());
  board = 'old arch text';
  read = async () => board;
  write = () => {};
  c.applySettings();
  await settle();
  await c._onQueue({ items: [{ text: 'queued copy', at: Date.now() }] });
  await settle();
  tick();
  await settle();
  assert.deepStrictEqual(link.sent.filter((m) => m.text), [], 'queued-copy failure bounces nothing');
  assert.strictEqual(c.seen, 'old arch text', 'seen stays on the actual clipboard text');
  c._stopPoll();

  // A write that lands a moment later (wl-copy, Klipper) did land: nothing is bounced, and copying the
  // received text again here isn't sent back.
  ({ c, link } = setup());
  board = 'old arch text';
  read = async () => board;
  write = (t) => { setTimeout(() => { board = t; }, 100); };
  c.applySettings();
  await settle();
  const putting = c._onClip({ text: 'from windows' });
  await settle();
  tick(); // the poll waits while a text is being put there
  await putting;
  tick();
  await settle();
  assert.strictEqual(c.seen, 'from windows', 'a late write counts as landed');
  assert.strictEqual(c.lastSync.sent, null, 'the old text is not taken for one that was sent');
  assert.deepStrictEqual(link.sent.filter((m) => m.text), [], 'a late write bounces nothing');
  c._stopPoll();

  // The same in Multi-device's clipboard, which shares putText.
  {
    const { putText } = require('../clipput.js');
    const clip = {};
    let there = 'old';
    const put = (text, w) => putText(clip, text, async () => there, w);
    assert.strictEqual(await put('late', (t) => { setTimeout(() => { there = t; }, 100); }), 'late');
    assert.strictEqual(clip.putting, null);
    assert.strictEqual(await put('never', () => {}), 'late', 'a lost write says what is still there');
    assert.strictEqual(clip.seen, 'late');
    const first = put('one', () => {});
    const second = put('two', (t) => { there = t; });
    await Promise.all([first, second]);
    assert.strictEqual(clip.seen, 'two', 'the newer of two wins');
    assert.match(require('fs').readFileSync(require('path').join(__dirname, '../../linux/mesh/clip.js'), 'utf8'), /return putText\(this, text/);
  }

  assert.deepStrictEqual(loose, [], 'nothing unhandled');
  global.setInterval = realInterval;
  Module._load = load;
  console.log('linux-clipboard-poll: passed');
})().catch((e) => { console.error(e); process.exit(1); });
