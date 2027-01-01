// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// machine.cpp against shared/fullkvm/headless.js, both as whole programs, each in a machine folder with the same things in it. The same two computers
// and phone connect to each, drive it, are driven by it and unlock it; a pretend service has the mouse and keyboard. What each device, the service and
// the folder got has to be the same.  WS_MODULE=<folder of ws> node machine.js <program>
'use strict';
const assert = require('assert'), cp = require('child_process'), crypto = require('crypto'), fs = require('fs'), net = require('net'), os = require('os'), path = require('path');
const ROOT = path.join(__dirname, '../../..'), PROGRAM = path.resolve(process.argv[2]), WS = path.resolve(process.env.WS_MODULE || path.join(__dirname, '../out/node_modules/ws'));
const Settings = require(ROOT + '/linux/mesh/settings.js'), WebSocket = require(WS), wait = (ms) => new Promise((r) => setTimeout(r, ms)), sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
const top = fs.mkdtempSync(path.join(os.tmpdir(), 'td-machine-'));
const until = async (what, fn, ms = 12000) => { for (const end = Date.now() + ms; Date.now() < end;) { const v = await fn(); if (v) return v; await wait(20); } throw new Error(`never: ${what}`); };
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const token = (id) => sha('token of ' + id);
const A = { id: 'comp-a', name: 'Änn', os: 'win' }, B = { id: 'comp-b', name: 'Bob', os: 'linux' }, P = { id: 'phone', name: 'Phone', os: 'android' };
fs.mkdirSync(top + '/identity');
cp.execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30', '-subj', '/CN=MacShare', '-keyout', top + '/identity/key.pem', '-out', top + '/identity/cert.pem'], { stdio: 'ignore' });
// ws, which is beside the packed app; and the monitors the kernel has.
fs.writeFileSync(top + '/before.js', `const M = require('module'), l = M._load, fs = require('fs'), at = (p) => (typeof p === 'string' && process.env.TWINDESK_DRM ? p.replace('/sys/class/drm', process.env.TWINDESK_DRM) : p);
M._load = function (n, ...a) { return l.call(this, n === 'ws' ? ${JSON.stringify(WS)} : n, ...a); };
for (const f of ['readFileSync', 'readdirSync']) { const o = fs[f]; fs[f] = (p, ...a) => o.call(fs, at(p), ...a); }\n`);
// Different on purpose (docs/native-progress.md): the pointer crosses at once. In today's program, and where its files are read here.
const atOnce = { KVM_EDGE_DWELL_MS: 0, RESISTANCE_PX: 0 };
fs.appendFileSync(top + '/before.js', `\nObject.assign(require(${JSON.stringify(ROOT + '/shared/protocol.js')}), ${JSON.stringify(atOnce)});\n`);
Object.assign(require(ROOT + '/shared/protocol.js'), atOnce);

class Side { // one of the two programs, with its service
  constructor(kind, port, scene) {
    Object.assign(this, { kind, port, scene, dir: path.join(top, scene.name.replace(/\W/g, '_') + '-' + kind), service: [], devices: {}, text: '' });
    fs.mkdirSync(this.dir);
    fs.cpSync(top + '/identity', this.dir + '/identity', { recursive: true });
    const put = (f, v) => fs.writeFileSync(path.join(this.dir, f), JSON.stringify(v));
    put('device.json', { id: 'here' });
    put('paired.json', [A, B, P].map((d) => ({ ...d, tokenHash: sha(token(d.id)), pairedAt: 1, lastSeen: 1 })));
    put('settings.json', { rev: 99, app: { tcpPort: port }, kvm: { enabled: true, ...scene.kvm }, keys: {}, fullkvm: { unlock: true, unlockPhones: true, unlockComputers: false, ...scene.unlock }, pairSync: { [B.id]: { cursor: { out: true, in: false } } } });
    put('multi.json', { on: true, layout: { rev: 3, by: 'here', cells: { here: { x: 0, y: 0 }, [A.id]: { x: 1, y: 0 }, [B.id]: { x: -1, y: 0 } } }, mesh: { autoJoin: true } });
    if (scene.kept) put('fullkvm-displays.json', scene.kept);
    if (scene.drm) for (const [n, status, modes] of scene.drm) { const d = path.join(this.dir, 'drm', n); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(d + '/status', status); if (modes !== null) fs.writeFileSync(d + '/modes', modes); }
  }
  async start() {
    this.sock = path.join(this.dir, 'kvm.sock');
    this.srv = net.createServer((c) => {
      this.c = c; let b = '';
      c.setEncoding('utf8'); c.on('error', () => {});
      c.on('close', () => this.service.push('closed'));
      c.on('data', (d) => { b += d; for (let i; (i = b.indexOf('\n')) >= 0; b = b.slice(i + 1)) this.cmd(JSON.parse(b.slice(0, i))); });
      this.say({ event: 'ready', backend: 'uinput' });
    });
    await new Promise((ok) => this.srv.listen(this.sock, ok));
    const env = { ...process.env, TWINDESK_MACHINE_DIR: this.dir, TWINDESK_KVM_SOCK: this.sock, TWINDESK_DRM: path.join(this.dir, 'drm') };
    this.p = this.kind === 'js' ? cp.spawn(process.execPath, ['-r', top + '/before.js', ROOT + '/shared/fullkvm/headless.js'], { env }) : cp.spawn(PROGRAM, [], { env });
    for (const s of [this.p.stdout, this.p.stderr]) s.on('data', (d) => { this.text += d; });
    this.over = new Promise((ok) => this.p.on('exit', (code, sig) => ok(sig || code)));
    await until('listening', () => this.text.includes('listening on ' + this.port));
    await until('the service', () => this.c);
  }
  say(m) { this.c.write(JSON.stringify(m) + '\n'); }
  cmd(m) {
    const { id, ...rest } = m;
    this.service.push(rest);
    if (id === undefined) return;
    const a = this.scene.answers && this.scene.answers[m.cmd] || { unlockInfo: { keys: [{ id: 'key_phone1', kind: 'fingerprint', name: 'Phone' }], locked: true, seat: 'greeter' }, unlockChallenge: { nonce: 'n'.repeat(43), user: 'ann' }, unlockSign: { how: 'fingerprint' } }[m.cmd];
    this.say(a ? { id, ok: true, ...a } : { id, ok: false, error: 'not here' });
  }
  async connect(d, hello = {}) {
    const ws = new WebSocket('wss://127.0.0.1:' + this.port, { rejectUnauthorized: false }), x = (this.devices[d.id] = { ws, heard: [] });
    ws.on('message', (t) => { const m = JSON.parse(t); if (m.t === 'ping') ws.send(JSON.stringify({ t: 'pong', ts: m.ts })); else if (m.t !== 'idle') x.heard.push(m); });
    ws.on('error', () => {}); ws.on('close', () => x.heard.push('closed'));
    await new Promise((ok) => ws.on('open', ok));
    if (hello) this.tell(d, { t: 'hello', v: 1, ...d, token: token(d.id), mesh: 1, ...hello });
  }
  tell(d, ...l) { for (const m of l) this.devices[d.id].ws.send(JSON.stringify(m)); }
  look(quiet) {
    const plain = (m) => JSON.stringify(m, (k, v) => (typeof v === 'string' && /^[0-9a-f]{32,}$/.test(v) ? '<hex>' : k === 'ts' || k === 'port' ? 0 : ['n', 's', 'rev'].includes(k) && v > 1e9 ? '<time>' : k === 'd' && Array.isArray(v) ? [...v].sort() : k === 'lanPort' || k === 'tcpPort' ? '<port>' : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
    const file = (f) => { try { return plain(JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8'))); } catch (e) { return e.code; } };
    // The crossing's settings go over several times as it starts, more often in one than in the other: the last ones count.
    const last = (l) => l.filter((m, k) => m.cmd !== 'kvmConfig' || !l.slice(k + 1).some((x) => x.cmd === 'kvmConfig'));
    const take = (l) => l.splice(0).map(plain).sort(); // the messages of two lanes may pass each other within a step
    return { service: take(last(this.service.splice(0))), ...Object.fromEntries(Object.entries(this.devices).map(([k, x]) => [k, take(x.heard)])), ...(quiet ? {} : { paired: file('paired.json'), pairings: file('pairings.json'), mesh: file('paired-mesh.json'), settings: plain(Settings.load({ read: (f, none) => { try { return JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')); } catch { return none; } } })) }) }; // as today's app reads them: it writes everything there is, C++ what changed
  }
}

const screens = (id, w, h) => ({ t: 'layout.displays', o: id, s: 5, h: 0, d: ['here'], displays: [{ id: '1', name: 'x', x: 0, y: 0, w, h, scale: 1, primary: true }] });
const both = [async (s) => { await s.connect(A); s.tell(A, screens(A.id, 2560, 1440)); }, async (s) => { await s.connect(B); s.tell(B, screens(B.id, 1920, 1080)); }];
const SCENES = [
  { name: 'driven', drm: [['card1-DP-1', 'connected\n', '2560x1440\n1920x1080\n'], ['card0-HDMI-A-1', 'connected\n', '1920x1080i\n'], ['card0-DP-9', 'disconnected\n', ''], ['card2-eDP-1', 'connected\n', ''], ['card2', 'connected\n', '1x1\n'], ['card2-x', 'connected\n', null], ['version', 'connected', '5x5']], steps: [...both,
    (s) => s.tell(A, { t: 'kvm.take', route: 7, side: 'right', offset: 0.4 }), (s) => s.tell(A, { t: 'k.mm', dx: 5, dy: -3 }), (s) => s.tell(A, { t: 'k.md', b: 0 }, { t: 'k.mu', b: 0 }, { t: 'k.kd', code: 'KeyA' }, { t: 'k.ku', code: 'KeyA' }, { t: 'k.mw', dx: 0, dy: 40 }),
    (s) => s.tell(B, { t: 'kvm.take', route: 9, side: 'left', offset: 0.5 }), (s) => s.say({ event: 'return', side: 'right', offset: 0.25 }), (s) => s.tell(B, { t: 'kvm.take', route: 11, side: 'left', offset: 0.5 }), (s) => s.tell(A, { t: 'kvm.take', route: 12, side: 'right', offset: 0.9 }), (s) => s.tell(A, { t: 'kvm.release', route: 12 }), (s) => s.devices[A.id].ws.close()] },
  { name: 'driving', kept: [{ id: 5, label: 'big', bounds: { x: 0, y: 0, width: 3000, height: 2000 }, scaleFactor: 2 }, { bounds: { x: 3000, y: 0, width: 800, height: 600 } }], steps: [...both,
    (s) => s.say({ event: 'edge', side: 'left', offset: 0.3 }), (s) => s.tell(B, { t: 'kvm.accept', route: s.devices[B.id].route }), (s) => s.say({ event: 'ev', ev: { t: 'k.mm', dx: 4, dy: 2 } }), (s) => s.say({ event: 'ev', ev: { t: 'k.kd', code: 'KeyQ' } }), (s) => s.say({ event: 'ev', ev: { t: 'k.ku', code: 'KeyQ' } }),
    (s) => s.tell(B, { t: 'kvm.home', route: s.devices[B.id].route, offset: 0.6, side: 'left' }), (s) => s.tell(A, { t: 'layout', o: A.id, s: 8, h: 0, d: ['here'], layout: { rev: 9, by: A.id, cells: { here: { x: 0, y: 0 }, [A.id]: { x: 0, y: 1 }, [B.id]: { x: 1, y: 0 } } } }), (s) => s.say({ event: 'edge', side: 'bottom', offset: 0.5 }), (s) => s.c.destroy(), () => wait(3200)] },
  { name: 'unlocking', steps: [(s) => s.connect(P), (s) => s.tell(P, { t: 'unlock.hi', key: 'key_phone1' }), (s) => s.tell(P, { t: 'unlock.want', key: 'key_phone1' }), (s) => s.tell(P, { t: 'unlock.sign', nonce: 'n'.repeat(43), key: 'key_phone1', sig: 'c2ln' }), () => wait(900),
    (s) => s.say({ event: 'unlockAsk', nonce: 'm'.repeat(43), user: 'ann', why: 'login', keys: ['key_phone1'] }), (s) => s.say({ event: 'unlockEnd', nonce: 'm'.repeat(43) }), (s) => s.tell(P, { t: 'unlock.no', nonce: 'm'.repeat(43), why: 'no' }), (s) => s.tell(P, { t: 'unlock.want', key: 'key_other' }),
    (s) => s.connect(A), (s) => s.tell(A, { t: 'unlock.hi', key: 'key_phone1' }), (s) => s.tell(A, { t: 'unlock.want', key: 'key_phone1' })] },
  { name: 'unlocking is off, crossing too', kvm: { enabled: false }, unlock: { unlock: false }, steps: [(s) => s.connect(P), (s) => s.tell(P, { t: 'unlock.hi', key: 'key_phone1' }), (s) => s.tell(P, { t: 'unlock.want', key: 'key_phone1' }), ...both, (s) => s.tell(A, { t: 'kvm.take', route: 7, side: 'right', offset: 0.4 }), (s) => s.say({ event: 'edge', side: 'right', offset: 0.3 })] },
  { name: 'nobody pairs here', steps: [async (s) => { await s.connect({ ...A, id: 'new' }, null); s.tell({ id: 'new' }, { t: 'pair.start', v: 1, id: 'new', name: 'New', os: 'linux', commit: sha(Buffer.alloc(16)) }); await until('its nonce', () => s.devices.new.heard.some((m) => m.t === 'pair.nonce')); s.tell({ id: 'new' }, { t: 'pair.reveal', nonce: '0'.repeat(32) }); },
    async (s) => { await s.connect(B, { token: 'wrong' }); }, (s) => s.connect(B)] },
];

async function run(scene) {
  const l = [];
  try {
    for (const k of ['js', 'cpp']) l.push(new Side(k, await freePort(), scene));
    await Promise.all(l.map((s) => s.start()));
    const same = async (what, quiet, none) => {
      await wait(350);
      if (none) for (const s of l) for (const d of Object.values(s.devices)) d.heard = d.heard.filter((m) => m.t !== none);
      for (const s of l) { const b = s.devices[B.id]; const t = b && b.heard.filter((m) => m.t === 'kvm.take').pop(); if (t) b.route = t.route; }
      const [js, cpp] = l.map((s) => s.look(quiet));
      try { assert.deepStrictEqual(cpp, js); } catch (e) { throw new Error(`${scene.name}, ${what}: ${e.message}\n${l.map((s) => `--- ${s.kind}\n${s.text.slice(-1500)}`).join('\n')}`); }
    };
    await same('at the start', true);
    for (let k = 0; k < scene.steps.length; k++) { await Promise.all(l.map((s) => scene.steps[k](s))); await same(`step ${k + 1}: ${scene.steps[k]}`.slice(0, 200)); }
    for (const s of l) s.p.kill('SIGTERM');
    const ends = await Promise.race([Promise.all(l.map((s) => s.over)), wait(6000)]);
    assert.deepStrictEqual(ends, [0, 0], scene.name + ': the end ' + l[1].text.slice(-3000));
    await same('the end', false, 'kvm.caps'); // said once the helper has answered, which an ending one may not wait for
  } finally { for (const s of l) { if (s.p) s.p.kill('SIGKILL'); if (s.srv) s.srv.close(); if (s.c) s.c.destroy(); for (const d of Object.values(s.devices)) d.ws.terminate(); } }
  console.log(`${scene.name}: ${scene.steps.length} steps the same`);
}
(async () => {
  let bad = 0;
  await Promise.all(SCENES.map((s) => run(s).catch((e) => { bad++; console.error('FAIL', String(e.message || e).slice(0, 6000)); })));
  fs.rmSync(top, { recursive: true, force: true });
  process.exit(bad ? 1 : 0);
})();
