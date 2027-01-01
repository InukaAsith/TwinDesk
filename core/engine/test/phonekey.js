// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// phonekey.cpp beside shared/phonekey.js: an Android phone with real keys that adds this computer and is opened by it, its mistakes and its lies,
// prompts that are cancelled, answered late or after the phone left. Each side has a phone of its own, as what's made at random differs; what both
// say is compared with that taken out, and every signature and box is checked.
// node phonekey.js <program> [scenes] [seed]
'use strict';
const assert = require('assert'), cp = require('child_process'), crypto = require('crypto'), path = require('path'), readline = require('readline'), { EventEmitter } = require('events');
const count = Number(process.argv[3]) || 200, seed = Number(process.argv[4]) || 1;
const T = require('./pretend.js')(seed), { r, int, pick, w, say, quiet } = T;
const { PhoneKey, transcript, codeOf } = require(path.join(__dirname, '../../../shared/phonekey.js'));
T.clock();
console.log = ((log) => (...a) => (String(a[0]).startsWith('[phonekey]') ? 0 : log(...a)))(console.log);
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex'), J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v)), yes = (p = 0.5) => r() < p;
const ec = () => crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }), spki = (p) => p.publicKey.export({ format: 'der', type: 'spki' });
const PHONES = [ec(), ec()], OURS = { mac: [ec(), ec(), ec()], hello: [0, 1, 2].map(() => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })) };
const nonce = () => crypto.randomBytes(32).toString('base64url');

class Phone {
  constructor(n) { this.n = n; this.id = 'phone' + n; this.pair = PHONES[n]; this.pub = spki(this.pair).toString('base64'); this.did = {}; }
  sign(...f) { return crypto.sign('sha256', transcript(...f), this.pair.privateKey).toString('base64'); }
  ecdh() { this.e = crypto.createECDH('prime256v1'); return this.e.generateKeys('base64'); }
  open(m, bound) {
    const key = Buffer.from(crypto.hkdfSync('sha256', this.e.computeSecret(Buffer.from(m.eph, 'base64')), crypto.createHash('sha256').update(bound).digest(), 'twindesk-phone-unlock-v1 key', 32));
    const b = Buffer.from(m.box, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAAD(bound); d.setAuthTag(b.subarray(-16));
    return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('base64');
  }
  enroll(rid) { this.rid = rid; this.en = nonce(); const eph = this.ecdh(); this.did[rid] = [this.e, this.en]; return { rid, nonce: this.en, pub: this.pub, eph, sig: this.sign('enroll', this.id, 'pc', this.en, this.pub, eph) }; }
  took(m) { // what punlock.key says, checked
    const [e, n] = this.did[m.rid];
    this.e = e;
    const bound = transcript('add', this.id, 'pc', m.key, n, this.pub, this.e.getPublicKey('base64'), m.pub, m.eph, sha(m.wrapped));
    assert.ok(crypto.verify('sha256', bound, crypto.createPublicKey({ key: Buffer.from(m.pub, 'base64'), format: 'der', type: 'spki' }), Buffer.from(m.sig, 'base64')), 'signed');
    Object.assign(this, { key: m.key, peer: m.pub, wrapped: m.wrapped, k: this.open(m, bound) });
    assert.strictEqual(Buffer.from(this.wrapped, 'base64').toString(), 'W' + this.key + this.k);
  }
  ask() { this.an = nonce(); const eph = this.ecdh(); this.did[this.an] = [this.e, this.key, this.peer, this.k]; return { nonce: this.an, eph, wrapped: this.wrapped, sig: this.sign('ask', this.id, 'pc', this.key, this.an, eph, sha(this.wrapped)) }; }
  opened(m) {
    const [e, key, peer, k] = this.did[m.nonce];
    this.e = e;
    const bound = transcript('open', this.id, 'pc', key, m.nonce, this.e.getPublicKey('base64'), m.eph);
    assert.ok(crypto.verify('sha256', bound, crypto.createPublicKey({ key: Buffer.from(peer, 'base64'), format: 'der', type: 'spki' }), Buffer.from(m.sig, 'base64')), 'signed');
    assert.strictEqual(this.open(m, bound), k, 'what opens the PIN');
  }
}

// ---- both sides ----
class Today {
  async do(op, ...a) {
    w.log = [];
    if (op === 'new') {
      T.fresh();
      const [facts, settings] = a, ask = T.ask, server = this.server = new EventEmitter();
      Object.assign(this, { facts, settings });
      Object.defineProperty(server, 'current', { get: () => this.facts.phone });
      server.sendToClient = (m) => say('send', m);
      this.p = new PhoneKey({ server, settings: () => this.settings, save: () => say('saved', this.settings.phoneKeys), selfId: 'pc', push: () => say('push'), onPrompt: () => say('prompt'),
        signer: { kind: facts.kind, can: () => ask('can'), create: (k) => ask('create', k), wrap: (k, v) => ask('wrap', [k, v]), sign: (k, d, why, wr) => ask('sign', [k, d.toString('base64'), why, wr || '']), remove: (k) => ask('remove', k) } });
    } else if (op === 'facts') this.facts = a[0], this.settings.phone = a[1];
    else if (op === 'client' || op === 'closed') this.server.emit(op);
    else if (op === 'changed') this.p.changed();
    else if (op === 'msg') this.server.emit('t:' + a[0].t, a[0], this.facts.phone);
    else if (op === 'open') this.p.open({ auto: a[0] }).then((x) => say('done', x.ok, x.why));
    else if (op === 'answer') T.answer(...a);
    else if (op === 'tick') await T.tick(a[0]);
    await quiet();
    return J([w.log, this.p.state(), this.p.ready]);
  }
}
class Native {
  constructor(program) {
    this.c = cp.spawn(program, { stdio: ['pipe', 'pipe', 'inherit'] }), this.wait = [];
    this.c.on('exit', (code, sig) => { this.out = `${code} ${sig}`; for (const x of this.wait) x(null); });
    readline.createInterface({ input: this.c.stdout }).on('line', (l) => this.wait.shift()(JSON.parse(l)));
  }
  async do(...a) {
    const got = new Promise((ok) => this.wait.push(ok));
    this.c.stdin.write(JSON.stringify(J(a)) + '\n');
    const v = await got;
    assert.ok(v, 'the program ended: ' + this.out);
    return v;
  }
}

async function main() {
  const sides = [new Today(), new Native(process.argv[2])], seen = {};
  let said = [];
  const ALL = ['punlock.key', 'punlock.sign', 'done true ', 'punlock.no failed', 'punlock.no phone', 'punlock.no net', 'punlock.no off', 'punlock.no busy', 'punlock.no cancelled', 'punlock.forget', 'done false quiet', 'done false silent', 'done false closed'];
  let played = 0;
  for (let n = 0; n < count || (count >= 200 && n < count * 5 && ALL.some((t) => !seen[t])); n++, played++) { // on until everything there is came once
    const kind = pick(['hello', 'hello', 'mac']), phone = { os: 'android', deviceId: 'phone0', name: pick(['Pixel', '', 'P'.repeat(70)]), address: '192.168.1.7', transport: 'ip' };
    const facts = { kind, phone }, set = { fingerUnlock: yes(0.9) }, trace = [];
    for (const x of sides) Object.assign(x, { phones: [new Phone(0), new Phone(1)], ids: new Map(), asked: [], last: {} });
    let turn = 0, asks = [];
    const plain = (x, v) => { // without what was made at random
      if (Array.isArray(v)) return v.map((y) => plain(x, y));
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, y]) => [k, k === 'code' && y ? (assert.match(y, /^[0-9A-F]{4} [0-9A-F]{4}$/), 'code') : plain(x, y)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
      if (typeof v !== 'string') return v;
      if (/^p[0-9a-f]{24}$/.test(v)) { if (!x.ids.has(v)) x.ids.set(v, 'key' + x.ids.size); return x.ids.get(v); }
      return v.length >= 40 && /^[A-Za-z0-9+/_-]+=*$/.test(v) && !/^P+$/.test(v) ? 'random' : v;
    };
    const both = async (...op) => { // op: the same, or a function of the side
      const got = [];
      trace.push(typeof op[0] === 'string' ? op[0] + ' ' + op.slice(1).map((o) => (typeof o === 'function' ? '…' : JSON.stringify(o))).join(' ').slice(0, 300) : '');
      for (const x of sides) {
        const a = op.map((o) => (typeof o === 'function' ? o(x) : o));
        const one = await x.do(...a), two = await x.do('tick', 1); // what it answers with comes a moment later
        one[0].push(...two[0]), one[1] = two[1], one[2] = two[2];
        for (const l of one[0]) {
          if (l[0] === 'ask') x.asked[l[1]] = l;
          if (l[0] === 'saved') x.kept = l[1];
          if (l[0] === 'send') {
            const m = l[1], p = x.phones[facts.phone && facts.phone.deviceId === 'phone1' ? 1 : 0];
            x.last[m.t] = m;
            if (m.t === 'punlock.key') p.took(m), p.codeNow = codeOf(p.pub, m.pub);
            if (m.t === 'punlock.sign') p.opened(m);
          }
        }
        got.push(one);
      }
      const [a, b] = got.map((g, k) => plain(sides[k], g));
      try { assert.deepStrictEqual(b, a); } catch (e) { console.error(`FAIL phonekey, seed ${seed}, scene ${n}\n${trace.slice(-16).join('\n')}\n${e.message}`); process.exit(1); }
      for (const l of a[0]) { if (l[0] === 'ask') asks.push(l[1]); const t = l[0] === 'send' ? l[1].t + (l[1].why ? ' ' + l[1].why : '') : l[0] === 'done' ? `done ${l[1]} ${l[2]}` : ''; if (t) seen[t] = (seen[t] || 0) + 1; }
      turn++;
      return a;
    };
    const answer = async (k, why = '') => {
      asks = asks.filter((x) => x !== k);
      if (sides[0].asked[k][2] === 'can') why = ''; // which no signer says
      const nth = int(0, 2), dud = yes(0.02);
      await both('answer', k, why, (x) => {
        const [, , what, args] = x.asked[k];
        if (why) return null;
        if (what === 'can') return !dud;
        if (what === 'create') { x.keys = x.keys || {}; x.keys[args] = OURS[kind][nth]; const der = spki(x.keys[args]); return dud ? 'no key' : (kind === 'mac' ? der.subarray(-65) : der).toString('base64'); }
        if (what === 'wrap') return Buffer.from('W' + args[0] + args[1]).toString('base64');
        if (what === 'sign') return { sig: crypto.sign('sha256', Buffer.from(args[1], 'base64'), x.keys[args[0]].privateKey).toString('base64'), ...(args[3] ? { k: dud ? 'c2hvcnQ=' : Buffer.from(args[3], 'base64').toString().slice(1 + args[0].length) } : {}) };
        return null;
      });
    };
    const settle = async (p = 1) => { while (asks.length && yes(p)) await answer(pick(asks), yes(0.1) ? pick(['cancelled', 'failed', 'gone', 'gone']) : ''); };
    const at = () => (facts.phone && facts.phone.deviceId === 'phone1' ? 1 : 0), P = (x) => x.phones[at()];
    const spoil = (m, x) => { // a field of it isn't what was signed, or isn't there
      const k = said[0], how = said[1], o = { ...m };
      if (how === 0) delete o[k]; else if (how === 1) o[k] = 7; else if (how === 2) o[k] = 'x\ny'; else if (how === 3) o[k] = x.phones[1 - at()].pub; else o[k] = 'A'.repeat(3000);
      return o;
    };
    const msg = async (t, f, fields) => {
      const bad = fields && yes(0.12);
      if (bad) said = [pick(fields), int(0, 4)];
      await both('msg', (x) => ({ t: 'punlock.' + t, ...(bad ? spoil(f(x), x) : f(x)) }));
    };
    const enroll = async () => { const rid = 'rid' + Math.floor(r() * 1e12); await msg('enroll', (x) => P(x).enroll(rid), ['rid', 'nonce', 'pub', 'eph', 'sig']); };
    const there = async () => { const o = { on: yes(0.95), set: yes(0.95), ready: yes(0.95) }; await msg('state', (x) => ({ ...o, key: P(x).key || '' })); };

    await both('new', J(facts), J({ phone: set }));
    await settle(0.95);
    if (yes(0.9)) { // the way it goes
      await enroll(), await settle(0.97);
      await msg('saved', (x) => ({ rid: P(x).rid, key: P(x).key || '', ok: true })), await there(), await settle(0.9);
    }
    const ACTS = {
      enroll, there, settle: () => settle(0.95),
      saved: () => { const ok = yes(0.8), odd = yes(0.1); return msg('saved', (x) => ({ rid: odd ? 'another' : P(x).rid, key: P(x).key || '', ok })); },
      open: () => both('open', yes()),
      ask: () => (sides.every((x) => P(x).key) ? msg('ask', (x) => P(x).ask(), ['nonce', 'eph', 'wrapped', 'sig']) : both('changed')),
      again: () => (sides.every((x) => x.replay) ? both('msg', (x) => x.replay) : both('changed')),
      whole: async () => { // opened as it should be
        await settle(1), await both('open', yes(0.3));
        if (!sides.every((x) => P(x).key)) return;
        for (const x of sides) x.replay = null;
        await both('msg', (x) => (x.replay = { t: 'punlock.ask', ...P(x).ask() }));
        await settle(0.95);
        if (yes(0.15)) await both('msg', { t: 'punlock.done', ok: false, why: 'cancelled' }), await both('open', true);
        else if (yes(0.9)) { const ok = yes(0.8); await both('msg', { t: 'punlock.done', ok, why: ok ? pick(['', 'open']) : pick(['wrong', 'cancelled', 'w'.repeat(50)]) }); }
      },
      done: () => both('msg', { t: 'punlock.done', ok: pick([true, false, 1]), why: pick(['', 'wrong', 'cancelled']) }),
      forget: () => { const odd = yes(0.3); return both('msg', (x) => ({ t: 'punlock.forget', key: odd ? 'other' : P(x).key })); },
      toggle: async () => { set.fingerUnlock = yes(0.85); await both('facts', J(facts), J(set)), await both('changed'); },
      net: () => { Object.assign(facts.phone || {}, { address: pick(['192.168.1.7', '192.168.1.7', '100.90.1.2', '8.8.8.8', '::ffff:10.0.0.2']), transport: pick(['ip', 'ip', 'ble']) }); return both('facts', J(facts), J(set)); },
      leave: async () => { facts.phone = null; await both('facts', J(facts), J(set)), await both('closed'); },
      come: async () => { facts.phone = pick([{ ...phone }, { ...phone, deviceId: 'phone1' }, { ...phone, os: 'windows' }, { ...phone, deviceId: 'bad id' }]); await both('facts', J(facts), J(set)), await both('client'); },
      back: async () => { facts.phone = { ...phone }; await both('facts', J(facts), J(set)), await both('client'), await there(); },
      alone: async () => { await settle(1), await both('open', false), await both('tick', 11000); },
      time: () => both('tick', pick([100, 400, 6000, 11000, 40000, 70000])),
    };
    for (let k = int(4, 22); k > 0; k--) await ACTS[pick(['enroll', 'there', 'there', 'settle', 'settle', 'saved', 'open', 'ask', 'again', 'whole', 'whole', 'whole', 'whole', 'done', 'forget', 'alone', 'toggle', 'net', 'net', 'leave', 'come', 'back', 'back', 'time', 'time'])]();
    await settle(1);
    for (const x of sides) for (const p of x.phones) if (p.codeNow && x.kept && x.kept[p.id] && x.kept[p.id].key === p.key) assert.strictEqual(x.kept[p.id].code, p.codeNow);
  }
  sides[1].c.stdin.end();
  for (const t of ALL) assert.ok(count < 200 || seen[t], t + ' never came');
  process.stdout.write(`phonekey: ${played} scenes the same as today's (${Object.values(seen).reduce((a, b) => a + b, 0)} words, ${seen['punlock.sign'] || 0} times opened)\n`);
}
main().catch((e) => { console.error(`FAIL phonekey, seed ${seed}`, e); process.exit(1); });
