// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ancscall.js: an iPhone's call in the call window, with and without the hands-free behind it.
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { AncsCalls } = require('../ancscall.js');
const { AncsLog, when } = require('../ancslog.js');
console.log = ((log) => (m) => /^\[ancs\]/.test(m) || log(m))(console.log);

function mk(audio) {
  const ancs = { linked: true, wantsCalls: true, name: 'My iPhone', ringing: null, log: new AncsLog(), done: [], callAction(uid, a) { this.done.push([uid, a]); } };
  const shown = []; let closed = 0; let on = true; let a = null;
  const makeAudio = audio && (() => { a = new EventEmitter(); a.log = []; a.status = ''; a.view = { state: 'ready', here: false, ui: { local: true } };
    for (const k of ['start', 'transfer', 'mute', 'end', 'answer', 'dial', 'check', 'stop']) a[k] = (x) => a.log.push([k, x]); return a; });
  const calls = new AncsCalls({ ancs, makeAudio, on: () => on, show: (h) => shown.push(h.view), close: () => { closed++; } });
  return { ancs, calls, shown, closed: () => closed, audio: () => a, off: () => { on = false; } };
}

{ // no hands-free (Mac, Linux): rings, answered on the phone, gone
  const t = mk(false);
  t.calls.apply();
  assert.strictEqual(t.calls.talk, null);
  t.ancs.ringing = { uid: 7, name: 'Ana' }; t.calls.ring();
  assert.strictEqual(t.shown.pop().call.name, 'Ana');
  t.calls.act({ do: 'call', a: 'answer' });
  assert.deepStrictEqual(t.ancs.done, [[7, 'answer']]);
  t.ancs.ringing = null; t.calls.ring();
  assert.strictEqual(t.closed(), 1);
}
{ // answered here: its sound comes, it goes on in the same window, muted, ended here
  const t = mk(true);
  t.calls.apply();
  const a = t.audio();
  assert.deepStrictEqual(a.log, [['start', 'My iPhone']]);
  a.emit('change');
  assert.deepStrictEqual(a.log.pop(), ['transfer', false], 'a call answered on the iPhone stays there');
  t.ancs.ringing = { uid: 7, name: 'Ana' }; t.calls.ring();
  t.calls.act({ do: 'call', a: 'answer' });
  assert.deepStrictEqual(a.log.pop(), ['transfer', true]);
  t.ancs.ringing = null; t.calls.ring();
  assert.strictEqual(t.closed(), 0, 'waits for the hands-free');
  a.status = 'talking'; a.emit('change');
  const v = t.shown.pop();
  assert.deepStrictEqual([v.call.state, v.call.name, v.call.dir], ['offhook', 'Ana', 'in']);
  t.calls.act({ do: 'call', a: 'mute', on: true });
  assert.strictEqual(t.shown.pop().muted, true);
  t.calls.act({ do: 'call', a: 'end' });
  assert.deepStrictEqual(a.log.pop(), ['end', undefined]);
  a.status = 'ended'; a.emit('change');
  const e = t.shown.pop();
  assert.deepStrictEqual([e.call, e.ended.name, t.calls.muted], [null, 'Ana', false]);
  const n = t.shown.length;
  a.emit('change');
  assert.strictEqual(t.shown.length, n, 'nothing more without a call');
  assert.deepStrictEqual(t.ancs.log.calls.map((c) => [c.type, c.name]), [['in', 'Ana']], 'one call in the log');
  t.off(); t.calls.apply();
  assert.deepStrictEqual(a.log.pop(), ['stop', undefined]);
}
{ // rings over the hands-free alone (nothing from ANCS), declined there
  const t = mk(true);
  t.calls.apply();
  const a = t.audio();
  a.status = 'incoming'; a.who = { name: '', number: '0771234567', out: false }; a.emit('change');
  assert.deepStrictEqual([t.shown.pop().call.state, t.calls.call.number], ['ringing', '0771234567']);
  t.ancs.ringing = { uid: 9, name: 'Ben' }; t.calls.ring(); // ANCS says who a moment later: the same call
  assert.strictEqual(t.shown.pop().call.name, 'Ben');
  assert.strictEqual(t.ancs.log.calls.length, 1);
  t.calls.act({ do: 'call', a: 'answer' });
  assert.deepStrictEqual(a.log.pop(), ['answer', undefined], 'as a headset: the sound comes along');
  a.view = { ...a.view, ui: { local: false } };
  t.calls.act({ do: 'call', a: 'answer' });
  assert.deepStrictEqual(t.ancs.done.pop(), [9, 'answer'], 'no microphone here: left to the iPhone');
  t.ancs.ringing = null; t.calls.ring(); a.status = 'ended'; a.emit('change');
  clearTimeout(t.calls.gap); t.calls.gap = null; t.calls._sync();
  t.ancs.log.missed({ title: 'Ben', app: 'com.apple.mobilephone', at: Date.now() });
  assert.deepStrictEqual(t.ancs.log.calls.map((c) => c.type), ['missed'], 'iOS says it was missed: the same line');
  t.calls.act({ do: 'dial', number: '*#06#' });
  assert.notStrictEqual(a.log[a.log.length - 1][0], 'dial', 'no codes');
  t.calls.act({ do: 'dial', number: '077 123 4567' });
  assert.deepStrictEqual(a.log.pop(), ['dial', '077 123 4567']);
  t.calls.stop();
}
{ // paired a moment ago: the call line isn't there yet, and is looked for; the one Apple device by another name
  const t = mk(true);
  t.calls.apply();
  const a = t.audio();
  a.view = { state: 'needs-pair' }; a.emit('change');
  assert.ok(t.calls.look, 'looked for again');
  a.view = { state: 'choose', devices: [{ id: 'x_VID&0001004c_y', name: 'Ana’s phone' }, { id: 'z_VID&00010075_', name: 'M01s' }] }; a.emit('change');
  assert.strictEqual(t.calls.device, 'x_VID&0001004c_y');
  assert.deepStrictEqual(a.log.pop(), ['check', undefined]);
  a.view = { state: 'ready' }; a.emit('change');
  assert.strictEqual(t.calls.look, null);
  t.ancs.linked = false; t.calls.apply(); t.ancs.linked = true; t.calls.apply();
  assert.deepStrictEqual(a.log.pop(), ['start', 'My iPhone'], 'in range again');
  t.calls.stop();
}
{ // texts by who sent them; the same one again isn't another
  const l = new AncsLog();
  const n = { app: 'com.apple.MobileSMS', appName: 'Messages', title: 'Ana', body: 'Hi', at: 5 };
  l.text(n); l.text(n); l.text({ ...n, body: 'There?', at: 6 }); l.text({ ...n, app: 'com.apple.news' });
  assert.deepStrictEqual([l.threads.size, l.unread, l.view().threads[0].items.map((x) => x.text)], [1, 2, ['Hi', 'There?']]);
  l.seen(l.view().threads[0].key);
  assert.strictEqual(l.unread, 0);
  assert.strictEqual(when('20260102T030405', Date.now()), new Date(2026, 0, 2, 3, 4, 5).getTime());
  assert.strictEqual(when('', 42), 42);
  assert.strictEqual(when('20261340T999999', 42), 42, 'not a real time: now, not a rolled-over day');
}
{ // a microphone picked: TwinDesk carries the sound; it failing gives the iPhone its call back
  const t = mk(true);
  const b = { state: 'off', why: '', log: [], start(o) { this.state = 'starting'; this.log.push(o); }, stop() { this.state = 'off'; }, mute() {} };
  let said; let picks = { mic: '', out: '' };
  t.calls.picks = () => picks; t.calls.bridge = b; said = () => t.calls._bridged();
  t.calls.apply();
  const a = t.audio(); a.release = () => a.log.push(['release']); a.emit('change');
  picks = { mic: 'Stereo Mix', out: 'SAMSUNG' }; t.calls.apply();
  assert.deepStrictEqual(a.log.pop(), ['start', 'My iPhone'], 'another pick: the line looked at again');
  a.status = 'incoming'; a.emit('change'); t.calls.act({ do: 'call', a: 'answer' });
  assert.strictEqual(b.log.length, 0, 'not while it rings');
  a.status = 'talking'; a.emit('change'); a.emit('change');
  assert.deepStrictEqual(b.log, [{ phone: 'My iPhone', mic: 'Stereo Mix', out: 'SAMSUNG', muted: false }], 'once');
  b.state = 'on'; said();
  assert.strictEqual(t.calls.now.audio.here, true);
  b.state = 'failed'; b.why = 'gone'; said();
  assert.deepStrictEqual([a.log.pop(), b.state, t.calls.now.audio.here], [['release'], 'off', false]);
  a.emit('change');
  assert.strictEqual(b.log.length, 1, 'not tried again by itself');
  a.status = 'ended'; a.emit('change');
  assert.ok(a.log.some((x) => x[0] === 'start'), 'the line back after the call');
  t.calls.stop();
}
{ // answered on the iPhone: its sound stays there
  const t = mk(true);
  const b = { state: 'off', start() { this.state = 'on'; }, stop() { this.state = 'off'; }, mute() {} };
  t.calls.picks = () => ({ mic: 'USB', out: '' }); t.calls.bridge = b; t.calls.apply();
  const a = t.audio(); a.status = 'incoming'; a.emit('change'); a.status = 'talking'; a.emit('change');
  assert.strictEqual(b.state, 'off');
  t.calls.act({ do: 'audio', a: 'here' });
  assert.strictEqual(b.state, 'on');
  t.calls.stop();
}
{ // rings here with no call line (no microphone): Answer goes to the iPhone, which keeps the sound
  const t = mk(false);
  t.calls.rings = () => true;
  t.ancs.ringing = { uid: 11, name: 'Ana' }; t.calls.ring();
  const v = t.calls.view;
  assert.deepStrictEqual([v.callRing, v.call.state], [true, 'ringing']);
  t.calls.act({ do: 'call', a: 'answer' });
  assert.deepStrictEqual(t.ancs.done.pop(), [11, 'answer']);
  t.calls.stop();
}
console.log('ancs calls: ok');
