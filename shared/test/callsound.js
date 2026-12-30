// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A call's sound over TwinDesk's connection (shared/callsound.js) with a stand-in for the phone's helper:
// the key first, sound both ways, mute, stop, a phone that says no; which way the hub picks (Calls › Call
// sound through); and the shell line that marks or deletes a text conversation (shared/smsmanage.js).
'use strict';

const assert = require('assert');
const net = require('net');
const { spawnSync } = require('child_process');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const { CallSound, WHY } = require('../callsound.js');
const { PhoneHub } = require('../phonehub.js');
const Sms = require('../smsmanage.js');

const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const until = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await tick(10); } assert.fail(`waited for ${what}`); };

// The helper: a TCP port in place of its abstract socket; script says how it goes.
function phone(script = {}) {
  const st = { runs: [], heard: [], unforwarded: 0, pushed: 0, sockets: [] };
  const adb = {
    available: true, server: null,
    push: async () => { st.pushed++; return { code: 0, out: '', err: '' }; },
    forward: async () => st.port,
    unforward: async () => { st.unforwarded++; },
  };
  const s = new CallSound({ adb, serial: () => (script.away ? null : 'serial'), log: () => {}, askMic: script.askMic,
    makeWindow: (cb) => { const w = { sent: [], closed: false, ready: Promise.resolve(), send: (m) => w.sent.push(m), close: () => { w.closed = true; } }; st.win = w; st.cb = cb; return w; } });
  s._spawn = (serial, args) => {
    const p = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() { p.emit('exit', 1); } });
    st.runs.push(args);
    st.proc = p;
    if (args === 'chats') { setImmediate(() => p.stdout.write('CHAT com.discord Discord\nCHAT bad;rm x\nDONE\n')); return p; }
    if (script.no) { setImmediate(() => { p.stdout.write(`ERR ${script.no} because\n`); p.emit('exit', 1); }); return p; }
    p.stdin.once('data', (k) => {
      const key = Buffer.from(String(k).trim(), 'hex');
      const srv = net.createServer((c) => {
        st.sockets.push(c);
        c.on('error', () => {});
        let first = Buffer.alloc(0);
        c.on('data', (d) => {
          if (first.length < 32) { first = Buffer.concat([first, d]); if (first.length < 32) return; assert(first.subarray(0, 32).equals(key), 'the key comes first'); p.stdout.write('OK redirected\n'); return; }
          st.heard.push(d);
        });
      }).listen(0, '127.0.0.1', () => { st.port = srv.address().port; p.stdout.write('LISTEN\n'); });
      p.stdin.on('end', () => { srv.close(); for (const c of st.sockets) c.destroy(); p.emit('exit', 0); });
    });
    return p;
  };
  return { s, st };
}

async function sound() {
  const { s, st } = phone();
  assert.strictEqual(await s.start('com.whatsapp'), true);
  assert.deepStrictEqual(s.view, { state: 'on', app: 'com.whatsapp', error: '' });
  assert.match(st.runs[0], /^app twindesk_call_[0-9a-f]{12} com\.whatsapp$/);
  assert.strictEqual(await s.start('com.whatsapp'), true);
  assert.strictEqual(st.runs.length, 1, 'here already: not started again');
  st.cb.sound(Buffer.alloc(640, 7));
  await until(() => st.heard.length, 'the microphone on the phone');
  assert.strictEqual(st.heard[0].length, 640);
  st.sockets[0].write(Buffer.alloc(640, 9));
  await until(() => st.win.sent.some((m) => m.pcm), 'the call here');
  s.mute(true);
  assert(st.win.sent.some((m) => m.mute === true));
  const { win } = st;
  s.stop();
  assert.strictEqual(s.view.state, 'off');
  assert(win.closed && st.unforwarded === 1 && !s.run, 'nothing is left');

  // The phone line, and the other side hanging up.
  await s.start('');
  assert.match(st.runs[1], /^call twindesk_call_[0-9a-f]{12}$/);
  assert.strictEqual(st.pushed, 1, 'the helper is copied once');
  st.proc.stdout.write('END closed\n');
  await until(() => s.view.state === 'off', 'the end');
  assert.strictEqual(await s.start('x; reboot'), false, 'only a package name goes to the shell');
  assert.deepStrictEqual(await s.chats(), [{ pkg: 'com.discord', name: 'Discord' }]);

  for (const [script, why] of [[{ no: 'phone' }, WHY.phone], [{ no: 'old' }, WHY.old], [{ away: true }, WHY.adb], [{ askMic: async () => false }, WHY.micOff]]) {
    const p = phone(script);
    assert.strictEqual(await p.s.start(''), false);
    assert.deepStrictEqual(p.s.view, { state: 'failed', app: '', error: why });
    assert(!p.s.run && (!p.st.win || p.st.win.closed));
  }
  // Stopped while it starts: nothing comes later.
  const slow = phone({ askMic: () => tick(50).then(() => true) });
  const going = slow.s.start('');
  slow.s.stop();
  assert.strictEqual(await going, false);
  assert.strictEqual(slow.s.view.state, 'off');
  assert.strictEqual(slow.st.runs.length, 0);
}

function hub(via, { bt = false, adb = true } = {}) {
  const server = Object.assign(new EventEmitter(), { sendToClient() {} });
  const settings = { calls: true, messages: true, callAudio: true, callVia: via };
  const h = new PhoneHub({ server, getSettings: () => ({ hub: settings }), save() {}, callSound: { adb: { available: true }, serial: () => (adb ? 's' : null) } });
  const took = [];
  const fake = Object.assign(new EventEmitter(), { view: { state: 'off', app: '', error: '' }, start: (app) => { took.push(app); fake.view = { state: 'on', app, error: '' }; }, stop: () => { took.push('stop'); fake.view = { state: 'off', app: '', error: '' }; }, mute: (on) => took.push(`mute ${on}`) });
  h.sound = fake;
  Object.defineProperty(h, 'phone', { value: { os: 'android', name: 'Phone' } });
  const btTook = [];
  if (bt) h.audio = { view: { state: 'ready', here: false, canMove: true }, transfer: (x) => btTook.push(x), start() {}, stop() {}, idle() {}, mute() {} };
  return { h, took, btTook };
}

function route() {
  assert.strictEqual(hub('auto').h.viaLink, true, 'Automatic without Bluetooth: the connection');
  assert.strictEqual(hub('auto', { bt: true }).h.viaLink, false, 'Automatic with Bluetooth: Bluetooth');
  assert.strictEqual(hub('link', { bt: true }).h.viaLink, true);
  assert.strictEqual(hub('bt').h.viaLink, false);
  assert.strictEqual(hub('auto', { adb: false }).h.viaLink, false);
  const a = hub('auto');
  a.h.call = { state: 'offhook', pkg: 'com.whatsapp' };
  a.h.act({ do: 'audio', a: 'here' });
  assert.deepStrictEqual(a.took, ['mute false', 'com.whatsapp']);
  a.h.act({ do: 'call', a: 'mute', on: true });
  assert.strictEqual(a.took.pop(), 'mute true', 'the microphone here');
  a.h.act({ do: 'audio', a: 'phone' });
  assert.strictEqual(a.took.pop(), 'stop');
  const b = hub('auto', { bt: true });
  b.h.call = { state: 'offhook', pkg: '' };
  b.h.act({ do: 'audio', a: 'here' });
  assert.deepStrictEqual([b.took, b.btTook], [[], [true]], 'Bluetooth keeps the call when it can');
  const c = hub('auto');
  c.h.act({ do: 'chat', a: 'here', pkg: 'com.discord' });
  assert.deepStrictEqual(c.took, ['mute false', 'com.discord']);
  c.h.act({ do: 'opt', callVia: 'bt' });
  assert.strictEqual(c.h.settings.callVia, 'bt');
  assert.strictEqual(c.took.pop(), 'stop');
  c.h.act({ do: 'opt', callVia: 'nonsense' });
  assert.strictEqual(c.h.settings.callVia, 'bt');
}

async function texts() {
  for (const bad of ['', '1 or 1=1', '1"; reboot', null]) assert.strictEqual(Sms.command('delete', bad), null);
  assert.strictEqual(Sms.command('drop', '5'), null);
  for (const a of ['read', 'unread', 'delete']) {
    const l = Sms.command(a, '42');
    assert(l.includes('thread_id=42') && l.indexOf('WRITE_SMS allow') > 0, a);
    assert(l.lastIndexOf('WRITE_SMS ${was:-default}') > l.lastIndexOf('content '), 'the right is put back after');
  }
  const run = (r) => Sms.manage({ shell: async () => r }, 's', 'delete', '42');
  assert.deepStrictEqual(await run({ code: 0, out: '', err: '' }), { ok: true });
  assert.strictEqual((await run({ code: 0, out: 'Error while accessing provider:sms', err: '' })).ok, false);
  assert.strictEqual((await Sms.manage(null, null, 'read', '42')).ok, false);
  // Marking unread picks the newest that came in across texts and picture messages (a text's
  // date is milliseconds, a picture's seconds): the line itself, run in sh with a stand-in
  // `content` that answers rows and notes what it was asked to update.
  if (process.platform !== 'win32') {
    const marked = (smsRow, mmsRow) => {
      const stub = 'appops() { [ "$1" = get ] && echo "WRITE_SMS: allow"; }; '
        + 'content() { case "$*" in '
        + '"query --uri content://sms/inbox"*) printf "%s\\n" "$SMS_ROW";; '
        + '"query --uri content://mms/inbox"*) printf "%s\\n" "$MMS_ROW";; '
        + '"query"*) echo "Row: 0 _id=1";; '
        + '"update"*) echo "UPDATE $3";; esac; }; ';
      const r = spawnSync('sh', ['-c', stub + Sms.command('unread', '42')],
        { env: { ...process.env, SMS_ROW: smsRow, MMS_ROW: mmsRow }, encoding: 'utf8' });
      assert.strictEqual(r.status, 0, r.stdout + r.stderr);
      return /UPDATE (\S+)/.exec(r.stdout)[1];
    };
    const sms = (id, date) => `Row: 0 _id=${id}, thread_id=42, date=${date}, read=1, body=hi`;
    const mms = (id, date) => `Row: 0 _id=${id}, thread_id=42, date=${date}, read=1`;
    assert.strictEqual(marked(sms(7, 1700000000000), mms(9, 1700000100)), 'content://mms/9', 'the newer picture message');
    assert.strictEqual(marked(sms(7, 1700000200000), mms(9, 1700000100)), 'content://sms/7', 'the newer text');
    assert.strictEqual(marked('', mms(9, 1700000100)), 'content://mms/9', 'only a picture message');
    assert.strictEqual(marked(sms(7, 1700000000000), ''), 'content://sms/7', 'only a text');
  }
}

(async () => { route(); await texts(); await sound(); console.log('callsound: sound both ways, stopping, refusals, which way it goes, and texts on the phone passed'); process.exit(0); })().catch((e) => { console.error(e); process.exit(1); });
