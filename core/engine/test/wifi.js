// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// wifi.cpp against linux/wifi.js, with an nmcli, a wifiap tool and a pkexec that are scripts (radio-nm.sh): what they're
// asked, in which order, and what comes back has to be the same. No Wi-Fi is touched.
// node wifi.js <program> [scripts] [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [program, count, seedArg] = process.argv.slice(2);
const dice = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const base = fs.mkdtempSync(path.join(os.tmpdir(), 'tdwifi-'));
process.on('exit', () => fs.rmSync(base, { recursive: true, force: true }));

class Side {
  constructor(name, cmd, args, world, keep) {
    this.d = path.join(base, name); this.bin = path.join(this.d, 'bin'); this.said = [];
    fs.mkdirSync(this.bin, { recursive: true });
    for (const f of ['nmcli', 'pkexec', 'source', 'tool']) fs.copyFileSync(path.join(__dirname, 'radio-nm.sh'), path.join(this.bin, f));
    for (const f of ['nmcli', 'pkexec', 'source', 'tool']) fs.chmodSync(path.join(this.bin, f), 0o755);
    if (!world.installed) fs.rmSync(path.join(this.bin, 'tool'));
    fs.writeFileSync(path.join(this.d, 'log'), ''); this.set(world.files);
    this.p = cp.spawn(cmd, [...args, keep ? 'keep' : ''], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PATH: `${this.bin}:${process.env.PATH}`, WIFI_TEST: this.d, TWINDESK_WIFIAP: path.join(this.bin, 'tool'), TWINDESK_WIFIAP_SRC: path.join(this.bin, 'source') } });
    this.err = ''; this.p.stderr.on('data', (x) => { this.err += x; });
    this.exit = new Promise((ok) => this.p.on('exit', (c) => { this.gone = true; ok(c); }));
    require('readline').createInterface({ input: this.p.stdout }).on('line', (l) => this.said.push(JSON.parse(l)));
  }
  set(files) { for (const [k, v] of Object.entries(files)) v === null ? fs.rmSync(path.join(this.d, k), { force: true }) : fs.writeFileSync(path.join(this.d, k), v); }
  // Asked, answered, and nothing more was started for a while. Looks for a network again and again count once.
  async ask(asked, busy) {
    this.said = [];
    if (asked.length) this.p.stdin.write(asked.map((a) => `${JSON.stringify(a)}\n`).join('')); // in the same moment
    const need = asked.filter((a) => !['keep', 'ble'].includes(a[0])).length, log = path.join(this.d, 'log');
    let size = -1, quiet = 0;
    for (let k = 0; k < 1500 && quiet < busy; k++) {
      await sleep(20);
      if (this.gone) throw new Error(`it ended at ${JSON.stringify(asked)}: ${this.err.slice(0, 3000)}`);
      const n = fs.statSync(log).size, answers = this.said.filter((x) => !['log', 'change'].includes(x[0])).length;
      quiet = n === size && answers >= need ? quiet + 1 : 0; size = n;
    }
    const lines = fs.readFileSync(log, 'utf8').replaceAll(this.d, '<d>').trim().split('\n');
    fs.writeFileSync(log, '');
    const did = [];
    for (const l of lines) if (l && !(did.includes(l) && /-t> <-f> <SSID>|<connection> <up> .*passwd-file/.test(l))) did.push(l);
    return { did, said: JSON.parse(JSON.stringify(this.said).replaceAll(this.d, '<d>').replace(/\/[^ "]*\/twindesk-\w{6}\/twindesk-wifiap/g, '<copy>')) };
  }
}

function script(seed) {
  const r = dice(seed), pick = (l) => l[Math.floor(r() * l.length)], yes = (p) => r() < p;
  const dev = pick(['wlan0:wifi:connected:Home', 'wlan0:wifi:connected:Ho\\:me \\\\x', 'wlan0:wifi:disconnected:', 'wlan0:wifi:connected:TwinDesk host', 'wlan0:wifi:unavailable:', 'wlan0:wifi:connecting (getting IP configuration):Home', '']);
  const files = {
    device: `eth0:ethernet:connected:Wired\n${dev}${dev ? '\n' : ''}${yes(0.3) ? 'wlan1:wifi:disconnected:\n' : ''}lo:loopback:unmanaged:\n`,
    props: `WIFI-PROPERTIES.WEP:yes\nWIFI-PROPERTIES.AP:${yes(0.85) ? 'yes' : 'no'}\nWIFI-PROPERTIES.5GHZ:${yes(0.7) ? 'yes' : 'no'}\n`,
    states: `eth0:connected\nlo:${pick(['unmanaged', 'disconnected', 'disconnected', 'unavailable'])}\n`,
    channel: pick([':1:2412 MHz\n*:36:5180 MHz\n', '*:6:2437 MHz\n', ':1:2412 MHz\n', '']),
    active: pick(['Wired:802-3-ethernet:eth0\nHo\\:me \\\\x:802-11-wireless:wlan0\n', 'TwinDesk link:802-11-wireless:wlan0\n', 'Other:802-11-wireless:wlan7\n', '']),
    ssids: pick(['Cafe\nPeer\\:1\n', 'Cafe\nPeer\\:1\n', 'Cafe\n']), radio: `${pick(['enabled', 'enabled', 'disabled'])}\n`,
    version: `${pick(['3', '3', '3', '2'])}\n`, check: `${pick(['yes', 'yes', 'no'])}\n`,
  };
  const wrong = () => pick([{ 'fail-up': '4 Error: Connection activation failed: Secrets were required, but not provided.\n' }, { 'fail-up': '4 Error: no\n', always: '' }, { 'fail-add': '2 Error: invalid <ssid>.\n' }, { 'fail-pkexec': `${pick([126, 127, 1])} Not authorized\n` }, { 'fail-tool-add': `1 ${pick(['Operation not permitted', 'No such device'])}\n` }, { 'fail-tool-bletimeout': '1 no adapter\n' }, { 'fail-radio': '1 Error: not allowed\n' }, { gone: '' }]);
  const clear = Object.fromEntries(['fail-up', 'fail-add', 'fail-pkexec', 'fail-tool-add', 'fail-tool-bletimeout', 'fail-radio', 'gone', 'always'].map((k) => [k, null]));
  const steps = [], n = 7;
  for (let k = 0; k < n; k++) {
    const set = { ...clear, ...(yes(0.4) ? wrong() : {}), ...(yes(0.2) ? { radio: 'disabled\n' } : {}) };
    steps.push({ set, ask: pick([[['host', 'DIRECT-TD-1', 'secret pass']], [['host', 'DIRECT-TD-1', 'secret pass']], [['unhost']], [['join', 'Peer:1', 'their pass']], [['join', 'Peer:1', 'their pass']], [['leave']], [['refresh']], [['setup']], [['ble']], [['keep', yes(0.7)]], [['unhost'], ['join', 'Peer:1', 'their pass']], [['leave'], ['host', 'DIRECT-TD-2', 'secret pass']], [['refresh'], ['refresh']]]) });
  }
  return { world: { installed: yes(0.7), files }, keep: yes(0.8), steps };
}

// The app ends while it hosts, joins or asks: at once, and no password is left behind.
async function ends() {
  await Promise.all([0, 5, 20, 60, 150, 400].map(async (ms, k) => {
    const { world } = script(1), tmp = path.join(base, `tmp${k}`);
    fs.mkdirSync(tmp); process.env.TMPDIR = tmp;
    const c = new Side(`end${k}`, program, [], { ...world, installed: true, files: { ...world.files, ssids: k % 2 ? 'Cafe\n' : 'Peer\\:1\n', device: 'wlan0:wifi:connected:Home\n', states: 'lo:unavailable\n' } }, true);
    c.p.stdin.write('["join","Peer:1","their pass"]\n["host","DIRECT-TD-1","secret pass"]\n["refresh"]\n["setup"]\n');
    await sleep(ms); c.p.stdin.end();
    const from = Date.now();
    assert.strictEqual(await c.exit, 0, c.err.slice(0, 3000));
    assert(Date.now() - from < 3000, 'slow to end'); assert.deepStrictEqual(fs.readdirSync(tmp), []);
  }));
  delete process.env.TMPDIR;
}

(async () => {
  await ends();
  const n = Number(count) || 60, seed = Number(seedArg) || Math.floor(Date.now() / 1000) % 1000000, kinds = new Set();
  let next = 0, asked = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < n) {
      const at = seed + next++, { world, keep, steps } = script(at);
      const js = new Side(`js${at}`, process.execPath, [path.join(__dirname, 'nmwifi.js')], world, keep), c = new Side(`c${at}`, program, [], world, keep);
      steps.unshift({ set: {}, ask: [] });
      for (const [k, s] of steps.entries()) {
        js.set(s.set); c.set(s.set);
        const [a, b] = await Promise.all([js, c].map((x) => x.ask([...s.ask, ...(s.ask.length ? [] : [['view']])], k ? 5 : 12)));
        if (!k) a.said = [], b.said = [];
        const view = async () => { const l = await Promise.all([js, c].map((x) => x.ask([['view']], 1))); [a, b].forEach((x, i) => { x.did.push(...l[i].did); x.said = [...x.said.filter((y) => y[0] !== 'view'), ...l[i].said]; }); };
        await view();
        // Going back to the network, the Bluetooth timeout and the clean-up at the start aren't waited for: beside the rest.
        const lone = /^nmcli <connection> <up>|bletimeout/, together = s.ask.length > 1, order = (x) => (k && !together ? { did: x.did.filter((l) => !lone.test(l)), beside: x.did.filter((l) => lone.test(l)).sort(), said: x.said } : { did: [...x.did].sort(), said: [...x.said].map((l) => JSON.stringify(l)).sort() });
        for (let q = 0; q < 40 && !require('util').isDeepStrictEqual(order(b), order(a)); q++) { await sleep(50); await view(); } // one is later than the other
        try { assert.deepStrictEqual(order(b), order(a)); } catch (e) { console.log(`FAIL wifi: seed ${at}, step ${k}: ${JSON.stringify(s)}\nkeep ${keep}, ${JSON.stringify(world)}\n${e.message.slice(0, 3500)}`); process.exit(1); }
        asked += a.did.length; for (const x of a.said) if (x[1] && typeof x[1] === 'string') kinds.add(x[1].replace(/<.*?>/g, ''));
      }
      c.p.stdin.end(); js.p.stdin.end();
      assert.strictEqual(await c.exit, 0, c.err.slice(0, 3000));
      for (const x of [js, c]) fs.rmSync(x.d, { recursive: true, force: true });
    }
  }));
  console.log(`wifi: ${n} scripts from seed ${seed}, ${asked} commands the same, ${kinds.size} kinds of errors and notes`);
  process.exit(0);
})().catch((e) => { console.log('FAIL wifi:', e.stack); process.exit(1); });
