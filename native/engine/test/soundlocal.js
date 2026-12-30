// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Today's shared/sound-local.js (with deck-sys.js) and windows/syscapture.js against soundlocal.cpp: the same random scripts,
// what they ask the system for and what they say compared line by line. node soundlocal.js <soundlocal-test> [seed] [scripts]
'use strict';

const path = require('path'), cp = require('child_process'), net = require('net');
const { EventEmitter } = require('events');
const ROOT = path.join(__dirname, '../../..');
const [program, seed0 = Date.now() % 1e6, count = 400] = process.argv.slice(2);
const turn = async () => { for (let k = 0; k < 4; k++) await new Promise((ok) => setImmediate(ok)); };
const fresh = (f) => { const p = require.resolve(path.join(ROOT, f)); delete require.cache[p]; return require(p); };

async function today(script) {
  const out = [], say = (...m) => out.push(JSON.stringify(m)), execFile = cp.execFile, connect = net.connect;
  let e, local, cap, helper, platform, users = 0;
  cp.execFile = (cmd, args, _o, done) => {
    const set = args[0] === 'set-sink-volume', what = set ? 'set' : args[0] === 'list' ? args[1] : args[0] === 'get-default-sink' ? 'def' : 'sources';
    if (set) say(cmd, ...args);
    const r = what === 'sources' ? '' : e[what];
    setImmediate(() => (typeof r === 'string' ? done(null, r) : done(new Error('no'))));
  };
  net.connect = (_p, ok) => { const s = new EventEmitter(); s.destroy = () => {}; setImmediate(ok); return s; };
  try {
    for (const o of script) {
      out.push(JSON.stringify(o));
      if (o.op === 'new') {
        e = o.e, platform = o.linux ? 'linux' : 'win32', users = 0;
        helper = {
          request: (cmd, args) => {
            if (cmd === 'soundCapture') return Promise.resolve({ ok: true, pipe: 'x' });
            say('request', cmd, args);
            return e[cmd] ? Promise.resolve(e[cmd]) : Promise.reject(new Error('no'));
          },
          send: (cmd, args) => say('send', cmd, args),
        };
        fresh('shared/deck-sys.js'); local = fresh('shared/sound-local.js'); cap = fresh('windows/syscapture.js');
        cap.useHelper(helper);
      } else if (o.op === 'set') e = o.e;
      else if (o.op === 'volume') say('volume', await local.volume(platform, helper, o.level).catch(() => ({ volume: null })));
      else if (o.op === 'acquire') cap.acquire(++users, { isDestroyed: () => false, send() {} });
      else if (o.op === 'release') { if (users) cap.release(users--); } else if (o.op === 'mute') cap.setMute(o.on);
      else if (o.op === 'quit') { cap.shutdown(); users = 0; }
      await turn();
    }
  } finally { cp.execFile = execFile; net.connect = connect; }
  return out;
}

function script(seed) {
  let x = seed * 2654435761 >>> 0 || 1;
  const r = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  const pick = (...a) => a[Math.floor(r() * a.length)], yes = (p = 0.5) => r() < p, linux = yes();
  const NAME = () => pick('alsa_output.pci', 'alsa_output.pci', 'hdmi', 'hdmi', 'x.monitor', 'twindesk_cap');
  const sink = (_, k) => [`Sink #${k}`, `\tState: ${pick('RUNNING', 'SUSPENDED')}`, `\tName: ${NAME()}`, '\tDescription: Built-in 50% Audio: Name: x', ...(yes(0.9) ? [`\tMute: ${pick('yes', 'no')}`] : []),
    ...(yes(0.9) ? [`\tVolume: ${pick('front-left: 45875 /  70% / -9.29 dB,   front-right: 45875 /  70% / -9.29 dB', 'mono: 6554 /   7% / -60 dB', 'front-left: 98304 / 150% / 10 dB', '(invalid)')}`, '\t        balance 0.00', '\tBase Volume: 65536 / 100% / 0.00 dB'] : []),
    '\tProperties:', '\t\talsa.name = "Volume: 3%"', ''].join('\n');
  const env = () => ({
    ...(yes(0.9) ? { set: '' } : {}), ...(yes(0.9) ? { sinks: Array.from({ length: Math.floor(r() * 4) }, sink).join('\n') } : {}), ...(yes(0.9) ? { def: `${NAME()}\n` } : {}),
    ...(yes(0.9) ? { deckVolume: { ok: true } } : {}), ...(yes(0.9) ? { deckAudio: { ok: true, ...(yes(0.8) ? { volume: pick(0, 0.25, 1, 0.333, '1') } : {}), ...(yes(0.8) ? { muted: yes() } : {}) } } : {}),
  });
  const all = [() => ({ op: 'set', e: env() }), () => ({ op: 'volume' }), () => ({ op: 'volume', level: pick(0, 0.5, 1, 0.005, 0.115, 0.555, r(), r(), -1, 3, '0.5', null, true) }),
    ...(linux ? [] : [() => ({ op: 'acquire' }), () => ({ op: 'release' }), () => ({ op: 'mute', on: yes(0.7) }), () => ({ op: 'mute', on: true }), () => (yes(0.2) ? { op: 'quit' } : { op: 'acquire' })])];
  return [{ op: 'new', linux, e: env() }, ...Array.from({ length: 40 }, () => pick(...all)())];
}

(async () => {
  const whole = JSON.parse(JSON.stringify(Array.from({ length: Number(count) }, (_, k) => script(Number(seed0) + k)).flat()));
  const r = cp.spawnSync(program, { input: `${whole.map((o) => JSON.stringify(o)).join('\n')}\n`, encoding: 'utf8', maxBuffer: 1 << 30 });
  if (r.status !== 0) { console.error(`C++ ended with ${r.status} ${r.signal || r.error || ''}\n${(r.stderr || '').slice(-3000)}`); process.exit(1); }
  const log = console.log; console.log = () => {};
  const a = await today(whole), b = r.stdout.trimEnd().split('\n');
  console.log = log;
  const k = a.findIndex((l, i) => l !== b[i]);
  if (k >= 0 || a.length !== b.length) { console.error(`FAIL soundlocal: seed ${seed0}, line ${k}\n${a.slice(Math.max(0, k - 6), k).join('\n')}\n  JavaScript: ${a[k]}\n  C++:        ${b[k]}`); process.exit(1); }
  const n = (w) => a.filter((l) => l.startsWith(`["${w}"`)).length, read = a.filter((l) => /^\["volume",\{"volume":[\d.]/.test(l)).length;
  if (read < 100 || n('send') < 3) throw new Error(`only ${read} volumes read, ${n('send')} given back at the end: the test tries too little`);
  console.log(`soundlocal: ${count} random scripts from seed ${seed0}, ${a.length} lines the same (${read} volumes, ${n('pactl')} pactl, ${n('request')} asked of the helper)`);
})();
