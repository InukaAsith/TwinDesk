// This computer's media for the Device page's card (shared/ownmedia.js): read only when asked, the cover only for a
// new song, and TwinDesk's own playing left out. Run: node shared/test/ownmedia.js
'use strict';
const assert = require('assert');
const { EventEmitter } = require('events');
const { ownMedia } = require('../ownmedia.js');

(async () => {
  let song = { app: 'Spotify', title: 'A', artist: 'B', state: 'playing', position: 5, duration: 200 };
  const asked = [];
  const media = { ask: async (cmd, args) => { asked.push([cmd, args]); return { playing: song && { ...song, ...(args && args.art ? { art: 'data:image/jpeg;base64,x' } : {}) } }; } };
  const own = ownMedia({ platform: 'win32', media });
  assert.strictEqual(asked.length, 0, 'nothing is read until it is asked');
  const a = await own(null);
  assert.deepStrictEqual([a.title, a.playing, a.position, a.duration, a.seek, a.art], ['A', true, 5000, 200000, true, 'data:image/jpeg;base64,x']);
  asked.length = 0;
  const b = await own({ have: a.key });
  assert.ok(!('art' in b) && asked.length === 1, 'the same song: no cover again');
  await own({ a: 'seek', pos: 12000 });
  assert.deepStrictEqual(asked.pop(), ['deckMediaCtl', { a: 'seek', pos: 12 }]);
  asked.length = 0;
  await own({ a: 'format' });
  assert.strictEqual(asked.length, 0, 'only the known controls');
  song = { app: 'TwinDesk', title: 'phone', state: 'playing' };
  assert.strictEqual(await own(null), null);
  song = null;
  assert.strictEqual(await own(null), null);

  const did = [];
  const mpris = { now: async () => ({ app: 'vlc', title: 'L', artist: '', playing: false, position: 1, duration: 0, artUrl: 'https://example.com/a.jpg' }), act: async (x) => did.push(x), seek: async (x) => did.push(x) };
  const lin = ownMedia({ platform: 'linux', mpris, media: {} });
  const l = await lin(null);
  assert.deepStrictEqual([l.title, l.seek, l.art], ['L', false, ''], 'nothing is fetched from the network');
  await lin({ a: 'prev' }); await lin({ a: 'seek', pos: 3000 });
  assert.deepStrictEqual(did, ['previous', 3]);

  let made = 0, on = false;
  class Mac extends EventEmitter {
    constructor() { super(); made++; this.proc = {}; }
    active(v) { on = v; if (v) setImmediate(() => this.emit('change')); }
    state() { return { app: 'Music', title: 'M', playing: true }; }
    async position() { return { position: 2, duration: 9 }; }
    art() { return ''; }
    do(x) { did.push(x); }
  }
  const m = ownMedia({ platform: 'darwin', media: Mac });
  assert.strictEqual((await m(null)).duration, 9000);
  await m({ a: 'next' });
  assert.ok(made === 1 && on && did.pop() === 'next', 'one stream for every question');
  console.log('ownmedia: ok');
})().catch((e) => { console.error(e); process.exit(1); });
