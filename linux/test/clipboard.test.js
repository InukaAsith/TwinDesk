'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const Module = require('node:module');
const P = require('../../shared/protocol');
let read, writes;
const load = Module._load;
const mockLoad = function (id, ...args) {
  if (id === 'electron') return { clipboard: { readText: () => read(), writeText: t => writes.push(t), availableFormats: () => [], readBuffer: () => Buffer.alloc(0) } };
  return load.call(this, id, ...args);
};
delete process.env.WAYLAND_DISPLAY;
Module._load = mockLoad;
const Clip = require('../clip');
Module._load = load;
function fixture() {
  writes = []; read = () => 'text';
  const sent = [], cfg = { enabled: true, send: true, receive: true, historySize: 10, maxKB: 1024, mode: 'switch' };
  const link = Object.assign(new EventEmitter(), { status: { state: 'connected' }, send: m => { sent.push(m); return true; } });
  Module._load = mockLoad;
  const clip = new Clip(link, () => cfg, () => {});
  Module._load = load;
  return { clip, cfg, link, sent };
}
test('queued copies are not flushed while the link is disconnected (clip.queue)', async () => {
  const f = fixture(); f.link.status.state = 'closed';
  const helper = new EventEmitter(); f.clip.useHelper(helper);
  read = () => 'first'; helper.emit('event', 'clipboard'); await new Promise(r => setImmediate(r));
  f.link.emit(P.T.CLIP_POLICY, { accept: true, queue: true });
  assert.equal(f.sent.some(m => m.t === P.T.CLIP_QUEUE), false);
  assert.equal(f.clip.view.queued, 1);
  f.link.status.state = 'connected';
  f.link.emit(P.T.CLIP_POLICY, { accept: true, queue: true });
  const q = f.sent.find(m => m.t === P.T.CLIP_QUEUE);
  assert.deepEqual(q.items.map(x => x.text), ['first']);
  assert.equal(f.clip.view.queued, 0);
});
