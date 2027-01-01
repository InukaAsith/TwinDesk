// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// btaudio.cpp against shared/btaudio.js with linux/a2dp.js: a phone that comes and goes, a BlueZ made up, what each runs, says and
// shows, and when.   node btaudio.js <program> [seed] [phones]
'use strict';
const path = require('path'), { EventEmitter } = require('events');
const count = Number(process.argv[3]) || 400, seed = Number(process.argv[4]) || 1;
const T = require('./pretend.js')(seed), { r, int, many, w, say, quiet } = T, pick = (...l) => T.pick(l), ROOT = path.join(__dirname, '../../..');
const J = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v));
T.stand({ child_process: { execFile: (cmd, a, o, done) => T.ask('run', [[cmd, ...a], o.timeout]).then((v) => done(null, v, ''), (e) => done(new Error('Command failed'), '', `first\n${e.message}\n`)) } });
const { BtAudio } = require(path.join(ROOT, 'shared/btaudio.js')), { LinuxA2dp } = require(path.join(ROOT, 'linux/a2dp.js'));
T.clock();

let x;
const lines = [], want = [], seen = {};
const DO = {
  new(cfg) {
    T.fresh(); x = { cfg, server: new EventEmitter() }; x.server.current = null;
    x.b = new BtAudio({ server: x.server, backend: new LinuxA2dp(), cfg: () => x.cfg, save: () => say('saved', x.cfg.phoneBtDevice) });
    x.b.on('change', () => say('now', x.b.view));
  },
  phone(c) { const was = x.server.current; x.server.current = c; if (c) x.server.emit('client', c); else if (was) x.server.emit('closed', was); },
  state(m) { x.server.emit('t:hub.state', m, x.server.current || { os: 'android' }); },
  on(v) { x.cfg.phoneBt = v; x.b.apply(); }, pick(id) { x.b.pick(id); }, stop() { x.b.stop(); }, view() { say('view', x.b.view); },
  answer: T.answer, tick: T.tick,
};
async function step(...q) {
  q = J(q); w.log = []; lines.push(JSON.stringify(q));
  await DO[q[0]](...q.slice(1)); await quiet();
  for (const m of w.log) if (m[0] === 'now') seen[m[1].state] = (seen[m[1].state] || 0) + 1;
  want.push(J(w.log));
}
const MACS = ['AA:BB:CC:DD:EE:01', 'aa:bb:cc:dd:ee:02', 'AA:BB:CC:DD:EE:03'], NAMES = ['Pixel', 'Galaxy S', ' pixel ', 'Headphones'];
async function one() {
  const all = many(int(0, 3), (k) => ({ mac: MACS[k], name: pick(...NAMES), phone: r() < 0.85 }));
  await step('new', { ...(r() < 0.9 ? { phoneBt: r() < 0.8 } : {}), ...(r() < 0.3 ? { phoneBtDevice: pick(...MACS).toUpperCase() } : {}) });
  const reply = (k, { args: [c] }) => {
    if (r() < 0.08) return step('answer', k, pick('org.bluez.Error.Failed', 'br-connection-page-timeout ' + 'x'.repeat(200)), '');
    if (c[1] === 'devices') return step('answer', k, '', r() < 0.2 ? 'Invalid command' : all.map((d) => `Device ${d.mac} ${d.name}\n`).join(''));
    if (c[1] === 'paired-devices') return step('answer', k, '', all.map((d) => ` device ${d.mac}  ${d.name}\r\n`).join('') + 'Device x\nDevice AA:BB\n');
    if (c[1] === 'info') return step('answer', k, '', `Name: x\n\tUUID: Audio Source (${all.find((d) => d.mac === c[2]).phone ? '0000110A-0000-1000-8000-00805F9B34FB' : '0000110b-0000'})\n`);
    if (c[0] === 'busctl') return step('answer', k, '', `/org/bluez\n  /org/bluez/hci0\n${r() < 0.9 ? all.map((d) => `/org/bluez/hci0/dev_${d.mac.toUpperCase().replace(/:/g, '_')}\n/org/bluez/hci0/dev_x/player0\n`).join('') : ''}`);
    return step('answer', k, '', '()\n');
  };
  const acts = [() => ['phone', { os: 'android', name: pick('Pixel', 'Pixel', 'Galaxy S', '') }], () => ['phone', { os: 'android', name: 'Pixel' }], () => ['phone', null], () => ['phone', { os: 'ios', name: 'iPhone' }], () => ['state', pick({ bt: { name: pick(...NAMES), bonded: pick(true, false, 1) } }, {}, { bt: 5 }, null, { bt: { name: 'Pixel' } })],
    () => ['on', r() < 0.8], () => ['pick', pick(...MACS).toUpperCase()], () => ['view'], () => ['stop']];
  await step('phone', { os: 'android', name: 'Pixel' });
  for (let n = int(15, 50); n > 0; n--) {
    const open = [...w.asked.entries()];
    if (open.length && r() < 0.85) await reply(...(r() < 0.9 ? open[0] : pick(...open)));
    else if (w.timers.length && r() < 0.7) await step('tick', pick(2999, 3000, 10000, 61000));
    else await step(...pick(...acts)());
  }
  await step('view');
}
(async () => {
  for (let k = 0; k < count; k++) await one();
  T.compare(process.argv[2], lines, want);
  for (const k of ['looking', 'connecting', 'playing', 'choose', 'needs-pair', 'failed', 'unavailable', 'off']) if (!seen[k]) { console.error(`never: ${k}`, seen); process.exit(1); }
  console.log(`btaudio: ok, ${count} phones, ${lines.length} steps (seed ${seed})`);
})();
