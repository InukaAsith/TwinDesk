// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The C++ settings against linux/settings.js and windows/settings.js: files as they could be, half of what's in them wrong.
//   node settings.js <program> [files] [seed]
'use strict';
const assert = require('assert');
const cp = require('child_process');
const path = require('path');
const COUNT = Number(process.argv[3] || 3000), SEED = Number(process.argv[4] || Date.now() % 1e6);
let n = SEED >>> 0;
const r = () => { n = (n + 0x6d2b79f5) >>> 0; let t = Math.imul(n ^ (n >>> 15), 1 | n); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (l) => l[Math.floor(r() * l.length)], times = (k, fn) => Array.from({ length: Math.floor(r() * (k + 1)) }, fn);

require('../../../shared/protocol.js').RESISTANCE_PX = 0; // different on purpose: a new install crosses at once (docs/native-progress.md)
const modules = {};
for (const os of ['linux', 'win']) { // what a path is depends on the system it runs on
  const was = path.isAbsolute;
  path.isAbsolute = os === 'win' ? path.win32.isAbsolute : path.posix.isAbsolute;
  modules[os] = require(`../../../${os === 'win' ? 'windows' : 'linux'}/settings.js`);
  path.isAbsolute = was;
}
const as = (os, fn) => { const was = path.isAbsolute; path.isAbsolute = os === 'win' ? path.win32.isAbsolute : path.posix.isAbsolute; try { return fn(modules[os]); } finally { path.isAbsolute = was; } };

const hex = (k) => Array.from({ length: k }, () => pick([...'0123456789abcdef'])).join('');
const id = () => pick([hex(32), hex(8), 'dev-1', 'a.b_c:d', '7', '12', '', 'x'.repeat(pick([64, 65, 100, 301])), 'Ünï', 'a b']);
const words = ['', 'fast', 'smooth', 'steady', 'switch', 'instant', 'tcp', 'udp', 'left', 'right', 'top', 'bottom', 'none', 'glow', 'edge', 'custom', 'system', 'ds4', 'xbox', 'h265', 'h264', 'mac', 'extend', '1920x1080', '1600x1000', '99999x10', '320x7680', '319x700',
  'adb', 'native', 'auto', 'phone', 'side', 'bt', 'link', 'pc', 'card', 'capsule', 'twindesk', 'quiet', 'hide', 'hybrid', 'ancs', 'app', 'gentle', 'firm', 'chromium', 'wgc', 'dda', 'display', 'receive', 'share', 'general', 'pc-mac', 'p-abc', 'p-', 'p-A',
  'dark', 'light', 'simple', 'glass', 'my-skin/a', 'a/b', 'ab/', 'ab/c9', 'own', 'own-dark', 'flat-light', 'glass-', 'solid', 'plain', 'bar', '#0A84ff', '#12', 'en', 'pt-BR', 'xx', 'Control', 'Command', 'Alt', 'AltRight', 'MetaLeft', 'ShiftLeft', 'F14', 'F25', 'Scrolllock',
  'Control+Alt+C', 'Control+Alt+V', 'Shift+A', 'Super+Shift+F24', 'Super+F25', 'Alt+F01', 'Control+Control+Alt+Shift+Super+Q', 'Control+', '+', 'Control+Space', 'Control+Alt+Command+Escape', 'Command+Shift+1', 'Ctrl+Alt+1', '22:30', '7:00', '24:00', '07:59', '12:60',
  '/home/me/x', 'C:\\Users\\me', 'c:/x', '\\\\pc\\share', 'relative/x', 'relay.example.org', 'relay.example.org:47100', '[fe80::1]:99', '[::1]', 'a:b', 'a b', ' host ', 'host:0', 'host:70000', 'user@host', '8080', ' 8080 ', '1e3', '0x10', '.5', '5.', '-3', '+7', '08', '- 1', 'NaN', ' ',
  'notepad.exe', ' KeePass.EXE ', '.exe', 'a/b.exe', 'CON', 'con.txt', 'com1', 'com¹', 'lpt', 'Photos. ', '..a:b?', 'tab\there', 'ends with a dot.', 'é'.repeat(70), 'x'.repeat(3000), 'aa:bb:cc:dd:ee:ff', 'AA:bb:cc:dd:ee:ff', 'aa:bb:cc:dd:ee', '€uro', 'default', 'home', 'files', 'terminal'];
const num = () => pick([0, 1, -1, 2, 7, 8, 9, 10, 11, 12, 20, 24, 30, 50, 60, 66, 75, 80, 85, 90, 100, 168, 180, 250, 270, 1024, 1080, 1280, 1440, 1600, 1920, 2160, 4455, 8080, 47800, 47801, 53, 6000, 65535, 65536, 0.25, 0.005, 0.125, 1.005, 2.675, r(), r() * 5, r() * 1000, -r(), 1e12, 1700000000000 + r() * 1e9]);
const any = (d = 0) => { const k = r(); return k < 0.3 ? pick(words) : k < 0.55 ? num() : k < 0.8 ? r() < 0.6 : k < 0.86 ? null : d > 2 ? 0 : k < 0.93 ? times(4, () => any(d + 1)) : Object.fromEntries(times(4, () => [id(), any(d + 1)])); };

// A file that's right, then things in it changed.
const app = () => ({ mode: pick(['quiet', 'hide', 'x']), name: pick(words) });
const rec = () => ({ name: pick(words), on: r() < 0.5, found: num(), sent: num(), last: pick([0, num()]) });
const dict = (k, v) => Object.fromEntries(times(k, () => [id() + pick(['', '', pick([...'abcdef'])]), v()]));
const rich = {
  kvm: () => ({ jumps: dict(20, () => pick(words)), linkedBy: dict(60, any), portalsByPeer: dict(4, () => [{ id: 'r1', enabled: true, a: { display: '1', side: pick(['left', 'x']), from: 0, to: r() }, b: { display: '2', side: 'right', from: 0, to: 1 } }]) }),
  keys: () => ({ modMap: { on: r() < 0.5, keys: { ControlLeft: 'MetaLeft', AltLeft: 'AltLeft' } }, presets: { active: 'a', profiles: [{ id: 'a', name: 'A', icon: 1, rules: [] }] } }),
  audio: () => ({ routes: dict(40, () => times(12, () => ({ id: pick(words), vol: pick([num(), any()]), delay: pick([num(), any()]) }))), ownOuts: times(12, () => ({ id: pick(words), vol: any(), delay: any() })) }),
  rezume: () => ({ windowApps: dict(130, rec), fileApps: dict(5, () => pick([rec(), any()])), with: pick([{ id: id(), at: any() }, any()]), hotkey: pick(words) }),
  notifs: () => ({ muted: times(12, () => pick(words)), quiet: { on: r() < 0.5, from: pick(words), to: pick(['23:59', '00:00', pick(words)]) }, phoneApps: dict(320, app), fromApps: dict(40, () => dict(4, () => pick(words))) }),
  ancs: () => ({ notif: r() < 0.5, mode: pick(words), dev: { addr: pick(['AA-bb-cc-dd-ee-ff', hex(36), hex(37), hex(5)]), name: any() } }),
  drive: () => ({ devices: pick(['all', times(40, id)]), folders: times(14, () => ({ id: pick([hex(8), 12345678, hex(40), hex(41), any()]), name: any(), path: pick(words), devices: any() })), declined: times(70, () => hex(8)), phones: times(40, id) }),
  drop: () => ({ on: true, blocked: dict(70, () => pick(words)) }),
  modules: () => ({ off: times(8, () => pick(['home', 'files', 'deck', 'web', 'x'])), was: times(4, () => pick(['home', 'files', 'x'])), gone: times(4, () => pick(['home', 'deck', 'web'])) }),
  net: () => ({ hotspots: dict(24, () => ({ ssid: pick(words), pass: pick(words) })), relay: { addr: pick(words), key: any() }, iface: pick(words), bleRoleBy: dict(70, () => pick(['pc', 'phone', 'x'])) }),
  hub: () => ({ btDevices: dict(24, () => pick(words)) }),
  terminal: () => ({ installedKeys: dict(40, () => pick([hex(64), hex(63)])), installedKey: any() }),
  pairSync: () => dict(24, () => ({ ...dict(14, () => ({ out: any(), in: any() })), ...(r() < 0.6 ? { values: { pace: pick(words), res: num(), speed: num(), gestures: any(), keyboard: any(), reverseScroll: any(), ble: any(), syncPads: any(), rezume: any() } } : {}) })),
  wake: () => ({ peers: dict(24, () => ({ name: any(), os: any(), macs: times(10, () => pick(words)).concat(pick([[], ['aa:bb:cc:dd:ee:ff']])), address: any(), at: any() })) }),
  pcScreen: () => ({ virtuals: times(12, () => ({ slot: pick([1, 3, 10, 11, any()]), width: pick([640, 1920, 5000]), height: pick([480, 1080, 100]) })) }),
  pcApps: () => ({ hidden: times(9, () => pick(words)) }),
  clipboard: () => ({ skipApps: times(40, () => pick([pick(words), `app${Math.floor(r() * 40)}.exe`])) }),
  phone: () => ({ manageApps: times(40, id) }),
  phoneKeys: () => dict(5, () => ({ key: pick([hex(16), 'x']), pub: pick(['abcd+/==', 'ab=c', '===', 'a'.repeat(401)]), code: pick(['1234 5678', 'x'.repeat(13), 5]) })),
  unlocker: () => ({ on: r() < 0.5, keys: dict(5, () => pick([hex(16), 'x'])) }),
  deckObs: () => ({ port: num(), pass: any() }),
  files: () => ({ mountFrom: pick(['all', times(40, id)]), receivedFolder: pick(words) }),
};
function file(os) {
  const s = as(os, (m) => m.normalize({}));
  for (const sec of Object.keys(s)) {
    if (s[sec] && typeof s[sec] === 'object') for (const k of Object.keys(s[sec])) if (r() < 0.35) s[sec][k] = any();
    if (rich[sec] && r() < 0.6) { const x = rich[sec](); for (const k of Object.keys(x)) if (r() < 0.8) (s[sec] || (s[sec] = {}))[k] = x[k]; }
    if (r() < 0.03) s[sec] = any();
    if (r() < 0.05) delete s[sec];
  }
  s.rev = pick([undefined, 6, 7, 8, 9, 10, 11, 12, 12, 12, '9', null]);
  if (s.kvm && typeof s.kvm === 'object' && !Array.isArray(s.kvm)) s.kvm.stopFlicks = pick([true, true, false, 1, 'x', null]); // today's has none
  if (r() < 0.05) s.deck = { a: 'x'.repeat(pick([10, 399990, 399991, 399992, 400001])) };
  return s;
}

const asked = [['linux', {}], ['win', {}], ['linux', null], ['win', 5]];
while (asked.length < COUNT) {
  const os = pick(['linux', 'win']), s = file(os);
  if (r() < 0.75) { asked.push([os, s]); continue; }
  const sec = pick([...Object.keys(as(os, (m) => m.normalize({}))), 'nothing']), from = file(os)[sec];
  if (sec === 'kvm' && from) delete from.stopFlicks;
  asked.push([os, s, sec, pick([from && typeof from === 'object' ? Object.fromEntries(Object.entries(from).filter(() => r() < 0.3)) : any(), any()])]);
}
const lines = asked.map((x) => JSON.stringify(x));
const c = cp.spawnSync(process.argv[2], { input: lines.join('\n') + '\n', maxBuffer: 1 << 30 });
assert.strictEqual(c.status, 0, String(c.stderr).slice(0, 3000));
const out = c.stdout.toString('utf8').split('\n');
let changes = 0;
lines.forEach((l, k) => {
  const [os, s, sec, part] = JSON.parse(l);
  let want = as(os, (m) => { const x = m.normalize(s); return sec === undefined ? x : (x, [m.apply(x, sec, part), x]); });
  if (sec !== undefined && want[0]) changes++;
  want = JSON.parse(JSON.stringify(want));
  (sec === undefined ? want : want[1]).kvm.stopFlicks = !!s && !!s.kvm && s.kvm.stopFlicks === true;
  const got = JSON.parse(out[k]);
  const a = sec === undefined ? got : got[1], b = sec === undefined ? want : want[1];
  for (const x of Object.keys(b)) assert.deepStrictEqual({ [x]: a[x] }, { [x]: b[x] }, `seed ${SEED}, file ${k}, ${os}: ${x}\nasked ${String(JSON.stringify(s && s[x])).slice(0, 3000)}\nC++ ${String(JSON.stringify(a[x])).slice(0, 1500)}\nJS  ${String(JSON.stringify(b[x])).slice(0, 1500)}`);
  assert.deepStrictEqual(got, want, `seed ${SEED}, file ${k}`);
  // where the order says which ones stay next time
  for (const [x, y] of [['notifs', 'phoneApps'], ['notifs', 'fromApps'], ['rezume', 'windowApps'], ['hub', 'btDevices'], ['net', 'hotspots'], ['pairSync']]) assert.deepStrictEqual(Object.keys(y ? a[x][y] : a[x]), Object.keys(y ? b[x][y] : b[x]), `${x} ${y}: the order`);
});
{ // The Deck's GitHub token, sealed, stays; today's forgets it at the next start.
  const t = cp.spawnSync(process.argv[2], { input: ['sealed', 5, '', 'x'.repeat(2000)].map((v) => JSON.stringify(['linux', { deckGitHub: v }])).join('\n') + '\n' });
  assert.deepStrictEqual(t.stdout.toString('utf8').trim().split('\n').map((l) => JSON.parse(l).deckGitHub), ['sealed', undefined, undefined, undefined]);
}
console.log(`settings: ${lines.length} files the same (${changes} changes made), seed ${SEED}`);
