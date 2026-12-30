// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/tdsend.js, by which today's app sends its screen, against a real viewer (tdscreen view) on this computer: through
// TdStream the picture comes and stops when it's told; a device that doesn't get it, or hasn't TdStream, gets it through
// WebRTC; and what the program can't do is left to the page.
// node tdsend.js <tdscreen>   Linux: under xvfb-run.
'use strict';

const assert = require('assert');
const cp = require('child_process');
const path = require('path');
const { EventEmitter } = require('events');
const program = path.resolve(process.argv[2]);
process.env.TWINDESK_TDSCREEN = program;
const TdSend = require('../../../shared/tdsend.js');
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what, fn, ms = 25000) => { for (const end = Date.now() + ms; !fn(); await sleep(20)) if (Date.now() > end) throw new Error(`never ${what}`); };
const lines = (p, fn) => require('readline').createInterface({ input: p.stdout }).on('line', (l) => fn(JSON.parse(l)));

(async () => {
  const mon = await new Promise((ok) => lines(cp.spawn(program, ['monitors'], { stdio: ['pipe', 'pipe', 'inherit'] }), (m) => ok(m.monitors)));
  console.log('monitors:', JSON.stringify(mon));
  assert.ok(mon.length && mon[0].primary && mon[0].w > 0);
  const { x, y, w, h } = mon[0], rect = { x, y, width: w, height: h };

  const link = new EventEmitter(), sent = [], said = [], stats = [];
  Object.assign(link, { current: { tds: 1, address: '::ffff:127.0.0.1', transport: 'wifi', name: 'the tablet' }, status: { state: 'connected' }, send: (m) => { sent.push(m); link.emit('sent', m); return true; } });
  const live = new Set(), t = new TdSend(link, { live: (s) => live.has(s), state: (s, m) => said.push([s, m.status, m.error]), stats: (s, m) => stats.push([s, m]) });
  const opts = { rect, width: w, height: h, fps: 60, mbps: 20, offer: { kind: 'screen' } };

  // Not through a relay without TdStream, over Bluetooth, or a window.
  for (const [c, o] of [[{ tds: 0 }, { relay: true }], [{ transport: 'ble' }, {}], [{}, { offer: { kind: 'window' } }]]) {
    const was = link.current;
    link.current = { ...was, ...c };
    assert.strictEqual(t.start(1, { ...opts, ...o }), false);
    link.current = was;
  }

  const view = cp.spawn(program, ['view'], { stdio: ['pipe', 'pipe', 'inherit'] }), seen = [];
  lines(view, (m) => { seen.push(m); if (m.t === 'rtc.answer' || m.t === 'rtc.ice') t.tell({ ...m, t: m.t.replace('rtc.', 'rtc2.') }); if (m.say === 'ready') link.emit('tds.answer', { session: m.session, port: m.port }); });
  const join = (m) => m.t === 'tds.offer' && view.stdin.write(JSON.stringify({ op: 'join', session: m.session, key: m.key, ip: '127.0.0.1', port: m.port }) + '\n');
  link.on('sent', join);
  await until('a window', () => seen.some((m) => m.what === 'shown'));
  const began = Date.now();
  assert.ok(t.start(2, opts));
  await until('showing', () => seen.some((m) => m.say === 'showing'));
  const took = Date.now() - began, got = seen.find((m) => m.say === 'showing');
  assert.ok(got.width === (w & ~1) && got.height === (h & ~1), JSON.stringify(got));
  await until('live, with numbers', () => said.some((s) => s[0] === 2 && s[1] === 'live') && stats.length > 1);
  console.log(`ok   the picture, ${got.width}x${got.height}, ${took} ms after it was asked for: ${JSON.stringify(stats[stats.length - 1][1])}`);

  const last = stats[stats.length - 1][1];
  assert.ok(last.encoder === 'TdStream' && typeof last.hw === 'boolean' && last.rttMs >= 0 && last.dropped <= 60 * stats.length, JSON.stringify(last)); // pictures that never went, not each time one was tried
  assert.ok(t.stop(2, true) && !t.stop(2, true));
  assert.deepStrictEqual(sent[sent.length - 1], { t: 'tds.stop', session: 2 });
  assert.strictEqual(said.filter((s) => s[1] === 'failed').length, 0, JSON.stringify(said));
  assert.ok(t.start(3, opts)); // again at once
  await until('showing again', () => seen.some((m) => m.say === 'showing' && m.session === 3));
  t.stop(3, true);
  console.log('ok   stopped, and shared again');

  link.off('sent', join); // nobody answers: its firewall, say
  assert.ok(t.start(4, opts));
  await until('given up', () => said.some((s) => s[0] === 4 && s[1] === 'failed'));
  t.stop(4, true);
  assert.strictEqual(t.start(5, { ...opts, relay: true }), false, 'only the page can through a relay');

  const watch = async (session, what) => {
    const from = seen.length;
    const on = (m) => { if (m.session === session && /^rtc2\.(offer|ice)$/.test(m.t)) view.stdin.write(JSON.stringify({ ...m, t: m.t.replace('rtc2.', 'rtc.') }) + '\n'); };
    link.on('sent', on);
    const began = Date.now();
    assert.ok(t.start(session, { ...opts, ...what }));
    const got = () => seen.slice(from).find((m) => m.say === 'stats' && m.session === session && m.width === (w & ~1) && m.fps > 0);
    await until('a picture through WebRTC', got);
    assert.ok(said.some((x) => x[0] === session && x[1] === 'live'));
    console.log(`ok   through WebRTC, ${got().width}x${got().height} ${got().codec} within ${Date.now() - began} ms`);
    await until('numbers of it', () => stats.some((x) => x[0] === session && x[1].videoSent));
    link.off('sent', on);
    assert.ok(t.stop(session, true));
    assert.deepStrictEqual(sent[sent.length - 1], { t: 'rtc2.stop', session });
    view.stdin.write(JSON.stringify({ t: 'stream.stop' }) + '\n');
  };
  await watch(50, { codec: 'auto' }); // TdStream's packets didn't come: the same device this way
  link.current.tds = 0;
  await watch(51, { codec: 'h264' }); // one that never had it
  link.current.tds = 1;

  link.emit('welcome');
  assert.ok(t.start(6, opts), 'a new session: TdStream again');
  await until('an offer', () => sent.some((m) => m.t === 'tds.offer' && m.session === 6));
  link.emit('tds.leave', { session: 6, why: 'no way for it here' });
  assert.deepStrictEqual(said[said.length - 1].slice(0, 2), [6, 'failed']);
  t.stop(6, true);
  assert.strictEqual(t.start(7, { ...opts, relay: true }), false);
  console.log('ok   a device that doesn’t get it is given WebRTC, until the next session');
  view.stdin.end();
  await until('no program left', () => view.exitCode !== null, 5000);
  process.exit(0);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
