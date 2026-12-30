// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ link of a Mac with one device against today's: the same made-up computers do the same to both, and what it
// said, saved and sent has to be the same. WS_MODULE=<folder of ws> node engine/test/maclink.js <program> [seed] [only this]
'use strict';

const cp = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { inTime, Scene, say, sleep, differ, base, MINE, OTHER, TOKEN, program, seed0, only } = require('./link.js');

class Solo extends Scene {
  begin(hosts = []) {
    const a = [JSON.stringify(hosts)];
    this.p = this.kind === 'js' ? cp.spawn(process.execPath, [path.join(__dirname, 'solo.js'), ...a]) : cp.spawn(program, a);
    this.p.stdin.on('error', () => {});
    this.p.stderr.on('data', (d) => { this.err += d; });
    this.exit = new Promise((ok) => this.p.on('exit', (c, s) => { this.gone = s || c; ok(this.gone); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.note(['link', ...JSON.parse(l)]));
  }
  state(s, ms) { return this.until(s, (x) => x[1] === 'state' && x[2].status.state === s, ms); }
  phase(s, ms) { return this.until(s, (x) => x[1] === 'state' && x[2].pairing && x[2].pairing.phase === s, ms); }
  of(h, more) { return { id: h.name, name: `Host ${h.name}`, os: 'mac', address: '127.0.0.1', port: h.port, fp: MINE.fp, token: TOKEN, lastSeen: 5, ...more }; }
  dial(h, more) { this.op('pair', { address: '127.0.0.1', port: h.port, name: 'Desk', ...more }); return h.sock(); }
  async code(h, more) { const ws = await this.dial(h); await h.got(ws, 'pair.start'); say(ws, { t: 'pair.nonce', nonce: 'ab'.repeat(16), ...more }); return ws; }
}
const NONCE = 'ab'.repeat(16);

const SCENES = {
  async pairing(s) {
    const a = await s.host('a'), b = await s.host('b');
    s.begin(); s.op('start'); s.op('poke'); s.op('connect'); s.op('confirm'); s.op('cancel');
    for (const h of [a, b, a]) {
      const ws = await s.code(h, { os: h === a ? 'mac' : undefined }); await h.got(ws, 'pair.reveal'); await s.phase('code');
      say(ws, { t: 'pair.ok', token: 'early', macId: 'x' }); await sleep(50);
      s.op('confirm'); await h.got(ws, 'pair.confirm');
      say(ws, { t: 'pair.ok', token: TOKEN, macId: h.name, macName: h === a ? 'é'.repeat(70) : '', os: h === a ? 'mac' : undefined });
      await h.got(ws, 'hello'); say(ws, { t: 'clip', before: 1 });
      say(ws, { t: 'welcome', macName: `New ${h.name}`, tail: h === a ? ['100.64.1.1', 5] : undefined, one: { u: 'u', p: 'p' } }); await s.event('welcome');
      for (const m of [{ t: 'clip', text: 'é🙂' }, { t: 'rtc.offer', sdp: 'x' }, { t: 5 }, 'nope', '[1]', Buffer.from([1]), { t: 'welcome' }, { t: 'ping', ts: 7 }, { t: 'pong', ts: 'x' }, { t: 'clip', last: 1 }]) say(ws, m);
      await s.until('the last', (x) => x[1] === 'message' && x[2].last); await h.got(ws, 'pong');
      s.op('send', { m: { t: 'clip', back: 1 } }); await h.got(ws, 'clip');
    }
    s.op('forget', { id: 'a' }); await s.event('closed'); s.op('forget', { id: 'b' }); s.op('forget', { id: 'zz' }); s.op('poke'); await s.state('idle');
  },
  async pairingFails(s) {
    const h = await s.host('a');
    s.begin([s.of(h, { address: '127.0.0.9', port: 1 })]);
    for (const m of [{ nonce: 'AB'.repeat(16) }, { nonce: 5 }, { nonce: 'abc'.repeat(11) }, { nonce: NONCE, os: 'linux' }]) { await s.code(h, m); await s.phase('failed'); }
    let ws = await s.code(h); await s.phase('code'); say(ws, { t: 'pair.cancel' }); await s.phase('failed');
    ws = await s.code(h); await s.phase('code'); s.op('cancel'); await h.got(ws, 'pair.cancel'); await sleep(50);
    ws = await s.code(h); await s.phase('code'); s.op('confirm'); await h.got(ws, 'pair.confirm'); say(ws, { t: 'pair.ok', token: '', macId: 'x' }); await s.phase('failed');
    ws = await s.code(h); await s.phase('code'); s.op('confirm'); await h.got(ws, 'pair.confirm'); ws.terminate(); await s.phase('failed');
    for (const e of [{ code: 'pair_refused' }, { code: 'busy' }, { code: 'pair_timeout' }, { code: 'version_mismatch' }, { code: 'version_mismatch', message: 'speaks v0' }, { code: 'version_mismatch', message: 'speaks v9' }, { code: 'strange' }, { code: 7 }, {}]) { ws = await s.dial(h); await h.got(ws, 'pair.start'); say(ws, { t: 'error', ...e }); await s.phase('failed'); }
    s.op('pair', { address: '127.0.0.1', port: 1 }); await s.phase('failed'); s.op('connect'); s.op('poke');
    s.op('cancel'); await s.until('the end', (x) => x[1] === 'state' && !x[2].pairing);
  },
  async refusals(s) {
    const h = await s.host('a');
    s.begin([s.of(h)]); s.op('start');
    for (const e of [{ code: 'version_mismatch' }, { code: 'asleep' }, {}, { code: 'busy', message: `In use by ${'🙂é'.repeat(70)}` }]) { const ws = await h.sock(); await h.got(ws, 'hello'); say(ws, { t: 'error', ...e }); ws.close(1008); }
    await sleep(200); s.op('poke');
    for (const e of [{ code: 'replaced' }, { code: 'released' }, { code: 'released', message: 'It let go' }]) { const ws = await h.welcome(); await s.event('welcome'); say(ws, { t: 'error', ...e }); ws.close(1008); await s.state('stopped'); await sleep(60); s.op('poke'); s.op('connect', { takeover: true }); }
    const ws = await h.sock(); await h.got(ws, 'hello'); say(ws, { t: 'error', code: 'bad_token' }); await s.state('idle'); await sleep(150);
  },
  async several(s) { // the one that's there, the one asked for, one that moved, one that isn't it
    const a = await s.host('a', MINE, '127.0.0.2'), b = await s.host('b', MINE, '127.0.0.3'), x = await s.host('other', OTHER, '127.0.0.4');
    s.begin([s.of(a, { address: '127.0.0.9', port: 1 }), s.of(b, { address: '127.0.0.8', port: 1, tail: ['100.64.0.1'] })]);
    s.op('seen', { id: 'b', v: { address: '127.0.0.3', port: b.port } }); s.op('start');
    const w = await b.welcome({ tail: [] }); await s.event('welcome');
    s.op('seen', { id: 'a', v: { address: '127.0.0.2', port: a.port } });
    s.op('disconnect'); await b.got(w, 'bye'); await s.state('stopped');
    s.op('connect', { prefer: 'b' }); await b.welcome(); await s.event('welcome'); s.op('disconnect'); await s.state('stopped');
    s.op('connect', { prefer: { id: 'a' } }); await a.welcome(); await s.event('welcome'); s.op('disconnect'); await s.state('stopped');
    s.op('seen', { id: 'a', v: null }); s.op('seen', { id: 'b', v: null });
    s.op('connect', { prefer: { id: 'b', address: '127.0.0.3', port: b.port } }); await b.welcome(); await s.event('welcome');
    s.op('seen', { id: 'b', v: { address: '127.0.0.4', port: x.port } }); s.op('disconnect'); await s.state('stopped'); s.op('connect', { prefer: 'b' });
    await x.sock(); await sleep(300); s.op('disconnect'); await s.state('stopped'); // someone else there
    s.op('blocked', { on: true }); s.op('connect', { prefer: 'b' }); await s.state('standby'); s.op('blocked', { on: false }); s.op('connect', { prefer: 'b' });
    await b.welcome(); await s.event('welcome'); s.op('disconnect'); await s.state('stopped');
    await sleep(200); b.close(); await sleep(100); await s.host('b2', OTHER, '127.0.0.3', b.port); s.op('seen', { id: 'b', v: null });
    s.op('connect', { prefer: 'b' }); await s.state('identity_changed'); await sleep(200); s.op('stop');
  },
  async silence(s) {
    const h = await s.host('a');
    s.begin([s.of(h)]); s.op('start');
    await h.got(await h.sock(), 'hello'); await h.welcome(); await s.event('welcome'); // no welcome the first time
    await sleep(1500); h.deaf = true; await s.event('closed', 11000); h.deaf = false; s.op('stop'); await sleep(100);
  },
  async noAnswer(s) { const h = await s.host('a'); s.begin(); await s.dial(h); await s.phase('failed', 17000); },
  async quiet(s) {
    const h = await s.host('a');
    s.begin([s.of(h)]); s.op('start');
    const ws = await h.welcome(); await s.event('welcome'); say(ws, { t: 'idle', on: true });
    if ((await h.got(ws, 'idle', 20000)).on !== true) throw new Error('not quiet');
    await sleep(1300); const n = ws.pings.length; await sleep(2300); if (ws.pings.length !== n) throw new Error('pings while quiet');
    s.op('hold', { key: 'kvm', on: true }); if ((await h.got(ws, 'idle', 1500)).on !== false) throw new Error('still quiet');
  },
};
void crypto;

(async () => {
  const names = Object.keys(SCENES).filter((n) => !only || n === only);
  let bad = 0, said = 0;
  await Promise.all(names.map(async (n) => {
    try {
      const both = await Promise.all(['js', 'cpp'].map(async (kind) => {
        const s = new Solo(kind, 'mac', false);
        let plain;
        try { await inTime(SCENES[n](s)); await sleep(300); plain = s.plain(); } catch (e) { throw new Error(`${kind}: ${e.message}`); } finally { if (s.p) await s.end().catch((e) => { s.late = e; }); }
        if (s.late) throw new Error(`${kind}: ${s.late.message}`);
        return plain;
      }));
      const d = differ(...both);
      if (d) throw new Error(d);
      said += Object.values(both[0]).reduce((a, l) => a + l.length, 0);
    } catch (e) { bad++; console.log(`FAIL ${n}: ${String(e.message).slice(0, 1800)}`); }
  }));
  fs.rmSync(base, { recursive: true, force: true });
  console.log(bad ? `FAIL: ${bad} of ${names.length}` : `maclink: ${names.length} runs the same with both, ${said} things said (seed ${seed0})`);
  process.exit(bad ? 1 : 0);
})();
