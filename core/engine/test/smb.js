// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Network folders, C++ against today's: the same things happen to both, and what each would run, send and show has to be the same.
// Nothing is run: the test answers. node test/smb.js <smb-test> linux|mac|windows [steps] [seed]
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto'), cp = require('child_process');
const { EventEmitter } = require('events');
const [, , bin, kind, a3, a4] = process.argv;
const steps = Number(a3 || 200), seed0 = Number(a4 || Date.now() % 1000000);
let seed = seed0;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
const pick = (l) => l[rnd(l.length)];
const root = path.join(__dirname, '../../..'), base = fs.mkdtempSync(path.join(os.tmpdir(), 'td-smb-'));
const homes = { js: path.join(base, 'js'), c: path.join(base, 'cc') };
for (const h of Object.values(homes)) for (const d of ['data', 'tmp', 'there', 'other']) fs.mkdirSync(path.join(h, d), { recursive: true });
const scripts = path.join(root, kind === 'mac' ? 'mac' : 'windows', 'scripts');
const spawnReal = cp.spawn, mac = kind === 'mac';
let step = 0;
const logs = { js: [], c: [] };
const plain = (side, x) => JSON.parse(JSON.stringify(x).split(homes[side]).join('HOME').replace(/macshare-(?!allow)[A-Za-z0-9]{6,12}\b/g, 'macshare-X'));
// What the system says to a command: the same to both, by what it is and the step.
const luck = (what, n) => crypto.createHash('md5').update(seed0 + '|' + step + '|' + what).digest()[0] % n;
function answer(side, c, input) {
  const one = plain(side, c), text = one.join(' '), l = luck(text, 6);
  const entry = { run: one, input: input === undefined ? null : input };
  const pw = /'([^']*(?:smb-pw\.tmp|macshare-[0-9a-zA-Z]+))'/.exec(c.join(' ')) || (/smb-share/.test(text) && kind === 'windows' ? [0, path.join(homes[side], 'data', 'smb-pw.tmp')] : null);
  if (pw && fs.existsSync(pw[1]) && fs.statSync(pw[1]).isFile()) entry.password = [fs.readFileSync(pw[1], 'utf8'), fs.statSync(pw[1]).mode & 0o777];
  logs[side].push(entry);
  const bad = (code, err) => ({ code, out: '', err });
  if (one[0] === 'gio' && one[1] === 'info') return l < 2 ? { code: 0, out: 'uri: x\nlocal path: ' + path.join(homes[side], 'there') + '\n', err: '' } : l < 4 ? { code: 0, out: 'uri: x\n', err: '' } : bad(1, 'gio: not mounted');
  if (one[0] === 'gio') return one[2] === '-u' || l < 3 ? { code: 0, out: '', err: '' } : l < 4 ? bad(2, 'gio: smb://x: Location is already mounted') : bad(2, 'Password required\nUser [x]: \ngio: smb://x: No route to host\n');
  if (one[0] === 'pkexec') return l < 4 ? { code: 0, out: '', err: '' } : l < 5 ? bad(126, 'dismissed') : bad(1, 'one\ntwo\n\nthree\n');
  if (one[0] === 'net.exe' && one.length === 2) return l < 4 ? { code: 0, out: 'New connections\r\nOK           y:        \\\\10.0.0.2\\Data          Microsoft Windows Network\r\n', err: '' } : bad(2, 'no');
  if (/\.exe$/.test(one[0]) && !/powershell/.test(one[0])) return l < 5 ? { code: 0, out: 'done', err: '' } : bad(2, 'System error 53 has occurred.\r\n\r\nThe network path was not found.\r\nmore');
  if (/smb-path/.test(text)) return { code: 0, out: l < 4 ? path.join(homes[side], 'MacShare') + '\r\n' : '', err: '' };
  if (/smb-share\.ps1/.test(text)) { if (l < 5) fs.writeFileSync(path.join(homes[side], 'data', 'smb-result.txt'), l < 3 ? 'ok\r\n' : 'error: Access is denied.\r\n'); return l < 5 ? { code: 0, out: '', err: '' } : bad(1, 'The operation was canceled by the user.\nat line 3'); }
  if (/powershell/.test(text)) return l < 3 ? { code: 0, out: '', err: '' } : l < 5 ? bad(1, 'The operation was canceled by the user.') : bad(5, '');
  if (/osascript/.test(text)) return l < 4 ? { code: 0, out: 'ok', err: '' } : l < 5 ? bad(1, '0:12: execution error: User canceled. (-128)') : bad(1, '0:12: execution error: chmod: Operation not permitted (1)');
  if (/sbin\/mount/.test(text)) return { code: 0, out: '/dev/disk1 on / (apfs)\n//macshare@10.0.0.2/Data%20Backup on /Volumes/Data Backup (smbfs, nodev)\n//u@10.0.0.2/Data on /Volumes/Data (smbfs)\n', err: '' };
  throw new Error('what is ' + text);
}
const helped = (side, op, a) => {
  logs[side].push({ helper: op, a: plain(side, a) });
  return op === 'smbUnmount' || luck(op + JSON.stringify(a), 3) ? { r: { path: path.join(homes[side], 'there') } } : { why: 'the server said no' };
};
const reached = (side, host) => { logs[side].push({ reach: host }); return luck('reach' + host, 4) > 0; };
const wifi = (side, on) => { logs[side].push({ wifi: on }); return luck('wifi', 3) > 0; };

// ---- today's, its system taken away ----
process.env.HOME = process.env.USERPROFILE = homes.js;
os.userInfo = () => ({ username: 'me' });
os.tmpdir = () => path.join(homes.js, 'tmp');
crypto.randomBytes = (n) => Buffer.alloc(n, 200 + step % 50);
cp.execFile = (cmd, args, o, done) => { const r = answer('js', [cmd, ...args]); setImmediate(() => { const e = r.code ? Object.assign(new Error('Command failed'), { code: r.code }) : null; done(e, r.out, r.err); }); };
cp.execFileSync = (cmd, args) => answer('js', [cmd, ...args]).out;
cp.spawn = (cmd, args) => {
  const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { end: (s) => { const r = answer('js', [cmd, ...args], s); setImmediate(() => { p.stdout.emit('data', r.out); p.stderr.emit('data', r.err); p.emit('exit', r.code); }); } }), kill() {} });
  return p;
};
require('net').connect = ({ host }) => { const s = Object.assign(new EventEmitter(), { destroy() {} }), ok = reached('js', host); setImmediate(() => s.emit(ok ? 'connect' : 'error', new Error('no'))); return s; };
const readReal = fs.readFileSync;
fs.readFileSync = (p, ...a) => readReal(p === '/etc/samba/twindesk.conf' ? path.join(homes.js, 'data/conf') : p, ...a);
const shows = (p) => { logs.js.push({ show: plain('js', p) }); };
const electron = {
  app: { getPath: () => path.join(homes.js, 'data') }, shell: { openPath: shows, openExternal: shows },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (s) => Buffer.from('S:' + s), decryptString: (b) => String(b).slice(2), decryptStringAsync: async (b) => ({ result: String(b).slice(2) }) },
};
const Module = require('module'), load = Module._load;
Module._load = function (n, ...a) { return n === 'electron' ? electron : load.call(this, n, ...a); };
let Smb = require(path.join(root, kind, 'smb.js')), set;
const { SmbSet } = require(path.join(root, mac ? 'mac/mesh/smbset.js' : 'shared/smb-mesh.js'));
if (mac) {
  // In today's the Mac's folder is never offered with several devices: smb.js looks for `current` where smbset.js has none.
  // And while only some devices' folders are shown here, sharing this one's is written to a copy of the settings.
  const allowed = SmbSet.prototype._allowed;
  SmbSet.prototype._allowed = function (id) { return id === undefined || allowed.call(this, id); };
  Smb = class extends Smb.Smb { constructor(o) { const s = Object.create(o.server); s.current = {}; super({ ...o, server: s }); } };
} else if (kind === 'linux') { // left out of Show shared folders from: today's looks for the folder under Windows' name and leaves it connected
  Object.defineProperty(Smb.prototype, 'drive', { get() { return this.mounted ? this.mounted.path || this.mounted.uri : ''; } });
}
const devices = {}, there = [];
const hub = {
  selectedId: '', handlers: new Map(), peerFns: { welcome: [], transport: [] },
  bus: {
    on: (t, fn) => { if (!hub.handlers.has(t)) hub.handlers.set(t, []); hub.handlers.get(t).push(fn); },
    onPeer: (e, fn) => hub.peerFns[e].push(fn), connectedIds: () => [...there],
    send: (to, m) => { logs.js.push({ to, m: JSON.parse(JSON.stringify(m)) }); return true; },
  },
  sessions: { get: (id) => { const d = devices[id]; return d ? { id, connected: true, hosting: true, hostUp: true, status: {}, link: null, transport: d.ble ? 'ble' : 'ip', ctx: { address: d.address, transport: d.ble ? 'ble' : 'ip', authed: true }, displayName: () => d.name } : null; } },
  peers: () => Object.entries(devices).map(([id, d]) => ({ id, ...d })), facade: { snapshot: () => ({ link: {} }) },
};
const settings = mac ? { smb: { sharing: false, folder: '', secret: '', connectPc: true, from: 'all' } } : { files: { shareOn: false, shareFolder: '', mountMac: true, mountFrom: 'all' } };
const group = mac ? 'smb' : 'files';

(async () => {
  let look;
  const c = spawnReal(bin, [kind, homes.c, scripts], { stdio: ['pipe', 'pipe', 'inherit'] });
  const say = (m) => c.stdin.write(JSON.stringify({ step, ...m }) + '\n');
  c.on('exit', (code, sig) => { console.error('ours ended', code, sig, 'seed', seed0); process.exit(1); });
  require('readline').createInterface({ input: c.stdout }).on('line', (l) => {
    const m = JSON.parse(l);
    if (m.look) return look(m);
    if (m.to) return logs.c.push(m);
    if (m.show !== undefined) return logs.c.push({ show: plain('c', m.show) });
    if (m.run) say({ op: 'answer', n: m.n, ...answer('c', m.run, m.input === null ? undefined : m.input) });
    else if (m.reach) say({ op: 'answer', n: m.n, ok: reached('c', m.reach) });
    else if (m.helper) say({ op: 'answer', n: m.n, ...helped('c', m.helper, m.a) });
    else say({ op: 'answer', n: m.n, ok: wifi('c', m.wifi) });
  });
  const helper = { request: async (op, a) => { const r = helped('js', op, a); if (r.why) throw new Error(r.why); return r.r; } };
  const start = () => {
    hub.handlers.clear(); hub.peerFns = { welcome: [], transport: [] }; there.length = 0;
    if (mac) { set = new SmbSet({ Smb, hub, helper, getSettings: () => settings, saveSettings() {} }); set.wifi = async (on) => wifi('js', on); }
    else {
      set = new SmbSet({ Smb, hub, settings, save() {}, onChange() {} });
      set.canMount = (id) => !devices[id].ble;
    }
    say({ op: 'start', settings: JSON.parse(JSON.stringify(settings[group]).split(homes.js).join(homes.c)) });
  };
  start();
  let failed = '';
  // Both quiet, and the same.
  const same = async (what) => {
    let a, b;
    const sorted = (side) => logs[side].map((x) => JSON.stringify(x)).filter((x, k, l) => x !== '{"wifi":false}' || l.indexOf(x) === k).sort();
    for (let k = 0; k < 150; k++) {
      await new Promise((r) => setTimeout(r, k < 3 ? 4 : 15));
      const got = await new Promise((r) => { look = r; say({ op: 'look' }); });
      const v = JSON.parse(JSON.stringify(mac ? set.view : set.view()));
      for (const d of v.drives) d.name = devices[d.id].name; // the Mac's session has it too
      a = { log: sorted('js'), view: plain('js', v), settings: plain('js', settings[group]), password: mac ? set.password() : '' };
      b = { log: sorted('c'), view: plain('c', got.look), settings: plain('c', got.settings), password: got.password };
      for (const x of [a.view, b.view]) if (mac) { delete x.busy; x.drives.forEach((d) => d); }
      if (k > 1 && JSON.stringify(a.log) === JSON.stringify(b.log)) try { assert.deepStrictEqual(b, a); logs.js.length = logs.c.length = 0; return; } catch { /* not yet */ }
    }
    try { assert.deepStrictEqual(b, a); } catch (e) { console.error(what, 'seed', seed0); throw e; }
  };
  await same('start');
  const addresses = ['10.0.0.2', '::ffff:10.0.0.3', 'fe80::1', '10.0.0.4'];
  for (step = 1; step <= steps; step++) {
    const id = pick(['A', 'B', 'C']), what = pick(['up', 'up', 'offer', 'offer', 'offer', 'revoke', 'state', 'ble', 'select', 'share', 'share', 'choose', 'unshare', 'settings', 'settings', 'open', 'openIt', 'again', 'conf']);
    const label = `${kind} step ${step} ${what} ${id}`;
    if (what === 'up') {
      if (there.includes(id)) { there.splice(there.indexOf(id), 1); say({ op: 'down', id }); }
      else {
        devices[id] = { name: pick(['Mac', 'It’s “me”', '']), address: pick(addresses), ble: false };
        there.push(id); say({ op: 'up', id, device: devices[id] });
        hub.peerFns.welcome.forEach((f) => f(id));
      }
    } else if (what === 'offer' || what === 'revoke' || what === 'state') {
      if (!there.includes(id)) continue;
      const m = what === 'offer' ? { t: 'smb.offer', share: pick(['Data', 'Data Backup', 'MacShare', 'bad/name']), user: 'macshare', password: 'p w', port: mac ? pick([445, 4450]) : 445 } : what === 'revoke' ? { t: 'smb.revoke', share: 'Data' } : { t: 'smb.state', share: 'MacShare', mounted: !!rnd(2), ...(rnd(2) ? { error: 'no' } : {}) };
      say({ op: 'msg', id, m }); (hub.handlers.get(m.t) || []).forEach((f) => f({ ...m }, id));
    } else if (what === 'ble') {
      if (!there.includes(id)) continue;
      devices[id].ble = !devices[id].ble; say({ op: 'moved', id, device: devices[id] }); hub.peerFns.transport.forEach((f) => f(id));
    } else if (what === 'select') { hub.selectedId = id; say({ op: 'select', id }); }
    else if (what === 'share') { const on = !!rnd(3); say({ op: 'share', on }); mac ? (on ? set.startSharing() : set.stopSharing()) : set.setShareOn(on); }
    else if (what === 'choose') {
      const n = pick(['other', "it's", 'gone']); for (const h of Object.values(homes)) if (n !== 'gone' || mac) fs.mkdirSync(path.join(h, n), { recursive: true });
      say({ op: 'choose', path: path.join(homes.c, n) });
      const p = path.join(homes.js, n);
      if (mac) (async () => { if (settings.smb.sharing) await set.stopSharing(); settings.smb.folder = p; set.startSharing(p); })(); else set.chooseFolder(p);
    } else if (what === 'unshare') { say({ op: 'unshare' }); mac ? set.stopSharing() : set.unshare(); }
    else if (what === 'settings') {
      const g = settings[group]; g[mac ? 'connectPc' : 'mountMac'] = !!rnd(4); g[mac ? 'from' : 'mountFrom'] = pick(['all', 'all', ['A'], ['B', 'C']]);
      const now = JSON.parse(JSON.stringify(g).split(homes.js).join(homes.c));
      say({ op: 'apply', settings: now });
      if (!mac) set.applyMount();
      else { g.connectPc ? set.mountPc() : set.unmountPc(); set.applyFrom(); }
    } else if (what === 'open' || what === 'openIt') {
      const to = what === 'open' ? '' : id;
      if (what === 'open' && !mac && !(set.mounted || set.drive)) { // main.js': over Wi-Fi Direct
        say({ op: 'open' });
        const c = set.current;
        if (c && c.mac && devices[hub.selectedId].ble && wifi('js', true)) set.mountNow().then(() => { if (set.mounted) set.open(); else if (set.drive) shows(set.drive + '\\'); });
      } else {
        say({ op: 'open', id: to });
        if (mac) to ? set.openDevice(to) : set.openPc();
        else if (kind === 'linux') { const u = to ? set.unitOf(to) : set; if (u && u.mounted) u.open(); }
        else { const u = to ? set.unitOf(to) : set; if (u && u.drive) shows(u.drive + '\\'); }
      }
    } else if (what === 'again') { start(); }
    else if (what === 'conf') for (const h of Object.values(homes)) fs.writeFileSync(path.join(h, 'data/conf'), '# x\n[MacShare]\n   comment = TwinDesk\n   path = ' + path.join(h, 'MacShare') + '\n');
    await same(label);
  }
  c.removeAllListeners('exit');
  c.stdin.end();
  fs.rmSync(base, { recursive: true, force: true });
  console.log(`Network folders as on ${kind}, seed ${seed0}: ${steps} steps the same`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
