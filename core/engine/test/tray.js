// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The tray's menu, the Mac's menu bar and the app's words in C++ against today's: each */main.js's own updateTray, cut out of it, with made-up states.
// tray.js <tray-test> [seed]
'use strict';
const cp = require('child_process'), fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '../../..'), shared = path.join(root, 'shared');
const seed = Number(process.argv[3] ?? Date.now() % 1e6), COUNT = 6000;
let r = seed * 2654435761 >>> 0 || 1;
const rnd = (n) => { r ^= r << 13; r >>>= 0; r ^= r >>> 17; r ^= r << 5; r >>>= 0; return r % n; };
const pick = (l) => l[rnd(l.length)], maybe = (v, n = 2) => (rnd(n) ? v : undefined), yes = () => !rnd(2);
const I18n = require(path.join(shared, 'i18n.js')), trayMenu = require(path.join(shared, 'traymenu.js')), mediatray = require(path.join(shared, 'mediatray.js'));
const { hasConnection, trayIconFile } = require(path.join(root, 'windows/tray-status.js'));

// ---- today's ----
const need = (p) => (p.endsWith('/ancsmanager.js') ? { merge: (was, v) => { say('ancs', v); return was; } } : require(path.join(shared, path.basename(p))));
function cut(file, os) {
  const all = fs.readFileSync(path.join(root, file), 'utf8').replace(/\r/g, '');
  const fn = (name, must = true) => {
    const at = all.indexOf(`\nfunction ${name}(`);
    if (at < 0) { assert(!must, file + ': ' + name); return ''; }
    return all.slice(at, all.indexOf('\n}\n', at) + 2);
  };
  const names = os === 'mac'
    ? 'tray,state,settings,t,CL,P,id,svc,link,updates,modulesAtStart,displayMode,shareAs,actions,showWindow,showUpdateWindow,app,Menu,trayMenu,peer'
    : 'tray,settings,t,CL,P,device,kvm,screen,pcApps,pcScreen,modulesAtStart,hasConnection,applyTray,applySettings,saveSettings,pushState,goTab,showMain,discovery,link,connectPhoneDev,showUpdateWindow,showFileShelf,app,Menu,trayMenu,clip,sound,fileClip,phone,ancs,devctl,hub,proximityLock,rezume,peerName';
  return new Function('require', names, `'use strict'; let trayKey = '', trayTip = '', trayConnected;${fn('statusLine', os !== 'mac')}${fn('rezumeItems', false)}${fn('updateTray')}
    return { updateTray, statusLine: typeof statusLine === 'undefined' ? null : statusLine };`);
}
const today = {};
for (const os of ['win', 'linux', 'mac']) for (const several of [false, true]) if (os !== 'mac' || !several) today[os + several] = cut({ win: 'windows', linux: 'linux', mac: 'mac' }[os] + (several ? '/mesh' : '') + '/main.js', os);

let did; // what a click did, by the C++ one's names
const say = (...l) => { did.push(l); };
const quiet = () => {};
const rezumeOf = (f) => (f.rezume ? { view: f.rezume, take: () => say('rezume.take'), push: () => say('rezume.push') } : null);
function run(lang, os, several, f) {
  const i18n = I18n.create(lang), t = (...a) => i18n.t(...a);
  const menus = [], tip = {};
  const tray = { setToolTip: (x) => { tip.text = x; }, setContextMenu: (m) => menus.push(m) };
  const Menu = { buildFromTemplate: (m) => m, setApplicationMenu: (m) => menus.push(m) };
  const CL = need('cursorlock.js'), P = need('protocol.js'), app = { quit: () => say('quit') };
  const model = { template: (m) => trayMenu.template(m), appMenu: (m) => trayMenu.appMenu(m) };
  const s = JSON.parse(JSON.stringify(f.settings));
  s.rezume = { tray: true };
  let made;
  if (os === 'mac') {
    const set = (section) => (v) => { const [k] = Object.keys(v); say('set', section, k, v[k]); };
    const actions = { setKvm: set('kvm'), setApp: set('app'), setClipboard: set('clipboard'), setAudio: set('audio'), setFiles: set('files'), setSharing: (on) => say('share', on), phoneScreen: (on) => say('phone.screen', on),
      showPcView: () => say('receive', true), closePcView: () => say('receive', false), pairWith: (x) => say('pair', x), setTab: (x) => say('go', x), refreshDiscovery: () => say('look'), connectAgain: () => say('connect'),
      disconnect: () => say('disconnect'), showFileShelf: () => say('shelf') };
    let went = false; // Connect by Address: the page, and the window it's in
    const act = actions.setTab;
    actions.setTab = (x) => { went = true; act(x); };
    const svc = { kvm: { paused: f.paused, locked: f.locked, home: () => say('home'), setLocked: (on) => say('lock', on) }, rz: rezumeOf(f), pcView: { isOpen: f.pcView }, phoneViews: { list: () => (f.phoneView ? [{ kind: 'screen' }] : []) } };
    made = today.macfalse(need, tray, { client: f.client, input: { where: f.where }, found: f.found }, s, t, CL, P, { macName: f.me }, svc, { view: () => ({ status: f.status, hosts: f.hosts }) }, f.updates && { status: f.updates }, f.off,
      () => f.display, (m) => say(m || 'off', !!m), actions, () => { if (!went) say('open'); went = false; }, () => say('update'), app, Menu, model, { current: f.client });
  } else {
    const kvm = { mode: f.mode, linked: f.linked, paused: f.paused, locked: f.locked, home: () => say('home'), setShared: (on) => say('shared', on), setLocked: (on) => say('lock', on), applyConfig: quiet };
    let kind; // which of the screen's switches it was
    const pcScreen = { mode: f.s.pcScreen.mode, setMode: (m) => say(m === 'last' ? 'share' : m === 'mirror' ? 'mirror' : 'off', m !== 'off'), extend: () => say('extend', true) };
    const hub = { select: (x) => say('select', x) };
    made = today[os + several](need, tray, s, t, CL, P, { name: f.me }, kvm, { sentAccept: f.watching, open: () => say('receive', true), close: () => say('receive', false) }, { moved: { size: f.moved }, bringBack: () => say('windows.back') }, pcScreen,
      f.off, hasConnection, quiet, (_s, section, v) => { const [k] = Object.keys(v); say('set', section, k, v[k]); return true; }, quiet, quiet, (x) => say('go', x), () => { if (kind !== 'pair') say('open'); kind = ''; },
      { clearInvite: () => { kind = 'pair'; }, probe: () => say('look') }, { startPairing: (o) => say('pair', o.id), connect: () => say('connect'), disconnect: () => say('disconnect') }, (d) => say('phone', d.id), () => say('update'), () => say('shelf'),
      app, Menu, model, { applySettings: quiet }, { apply: quiet }, { apply: quiet }, { connect: (x) => say('phone.id', x) }, { mediaControl: (a) => say('ancs.media', a), applySettings: quiet }, { do: (o) => say(o.do) }, hub, null, rezumeOf(f), () => (f.s.peer && f.s.peer.name) || 'the other computer');
  }
  made.updateTray(f.s);
  return { menus, tip: tip.text, status: made.statusLine && made.statusLine(f.s) };
}
// A menu as the C++ one sends it, and what each click in it did.
function seen(menu, keys) {
  did = [];
  const list = (l) => l.filter((i) => i.visible !== false || keys).map((i) => {
    const at = did.length;
    if (i.click) i.click({ checked: !i.checked });
    if (did.length > at + 1) throw new Error('one click did ' + JSON.stringify(did.slice(at)));
    if (did[at] && did[at][0] === 'off') did[at][0] = i.label; // the screen's switches all say the same when switched off
    return { type: i.type || (i.submenu ? 'submenu' : 'normal'), label: i.label || '', enabled: i.enabled !== false, checked: !!i.checked, role: i.role || '', key: i.accelerator || '', ...(i.visible === false ? { hidden: 1 } : null), ...(i.submenu ? { items: list(i.submenu) } : null) };
  });
  return [list(menu), did];
}

// ---- made-up states ----
const NAMES = ['PC', 'Studio', 'Ana’s iPhone', '{name}', '$&', 'Büro "2"', '日本', ''], KEYS = ['Scrolllock', 'Control+Alt+L', '', 'Super+Shift+F9', 'Command+K'], LONG = 'Ein sehr langer Titel mit Emoji 😀😀😀😀 und noch viel mehr Text, der nicht hineinpasst';
const OFF = ['cursor', 'keyboard', 'share', 'receive', 'clipboard', 'audio', 'files', 'fileshelf', 'rezume', 'calls', 'mirror', 'media'];
const os = () => pick(['win', 'mac', 'linux', 'ios', 'android', 'android']);
const dev = () => ({ id: 'd' + rnd(6), name: pick(NAMES), os: os() });
const list = (n, fn) => Array.from({ length: rnd(n) }, fn);
const rez = () => pick([null, { connected: yes(), incoming: maybe({ title: maybe(pick([LONG, 'Doc'])), name: maybe('n.txt'), appName: 'App' }), last: maybe({ title: pick([LONG, 'x'.repeat(48), 'Mail']) }), send: yes() }]);
const settings = () => ({ kvm: { linked: yes(), keyboard: yes(), driveOther: yes(), beDriven: yes() }, app: { hud: yes() }, keys: { lockKeys: pick(KEYS) }, clipboard: { enabled: yes() }, audio: { send: yes() },
  files: { edgeDrag: yes(), dragEdge: yes(), shortcuts: yes(), copyKeys: pick(KEYS), pasteKeys: pick(KEYS) }, sharing: { on: yes() }, ancs: {} });
const updates = () => maybe({ available: yes(), latest: '4.0.' + rnd(3) });
const off = () => (rnd(3) ? [] : OFF.filter(() => !rnd(3)));
function facts(mac) {
  const more = { settings: settings(), paused: yes(), locked: yes(), me: pick(NAMES), off: off(), rezume: rez() };
  if (mac) return { ...more, client: rnd(4) ? { ...dev(), transport: pick(['ip', 'ble']) } : null, where: pick(['home', 'driving', 'driven', undefined]), found: list(4, dev), status: { state: pick(['stopped', 'connecting', '']), busy: maybe('In use by X') },
    hosts: list(3, dev), display: pick(['extend', 'mirror']), pcView: yes(), phoneView: yes(), updates: updates() };
  const state = pick(['connected', 'connected', 'connected', 'connecting', 'reconnecting', 'stopped', 'identity_changed', 'none']);
  const phone = maybe({ connected: maybe({ os: pick(['android', 'ios']), tv: yes() }), info: maybe({ caps: list(3, () => pick(['tv', 'calls'])) }), nearby: maybe(list(4, () => ({ ...dev(), os: pick(['ios', 'android']), connected: yes() }))) });
  return { ...more, mode: pick(['home', 'driving', 'driven']), linked: yes(), moved: rnd(4), watching: yes(), s: {
    link: { state, macName: pick(NAMES.filter(Boolean)), rtt: pick([null, undefined, 0, 12, 3.5]), busy: maybe('In use by X', 3) }, peer: maybe(dev(), 5) || null, paired: maybe({ macName: pick(NAMES) }), found: list(4, dev), pcScreen: { mode: pick(['off', 'extend', 'mirror']) }, phone,
    ancs: maybe({ running: yes(), mode: pick(['hybrid', 'app', 'ancs', undefined]), off: yes(), dev: maybe({ name: maybe('Ana') }), name: maybe(pick(NAMES)), level: pick([null, undefined, 0, 22]), nowPlaying: maybe({ title: pick(['Song', '', LONG]), artist: pick(['Ana', '', undefined]), playing: yes() }) }),
    web: { devices: list(4, () => ({ name: pick(['Safari', LONG]), online: yes() })) }, mesh: maybe({ connectedIds: list(2, () => 'x') }), peers: maybe(list(4, () => ({ ...dev(), connected: yes(), state: pick(['up', 'via']), selected: yes() }))), updates: updates() } };
}

// ---- asked ----
const asked = [], want = [];
const ask = (q, a) => { asked.push(q); want.push(a); };
const LANGS = I18n.LANGUAGES;
for (const l of [...LANGS, 'xx', '']) { // every word of every language
  const words = I18n.create(l), all = Object.keys(require(path.join(shared, 'lang', (LANGS.includes(l) ? l : 'en') + '.js')));
  for (let k = rnd(5); k < all.length; k += l === 'de' || l === 'fa' ? 1 : 5) ask(['word', l, all[k], { name: '{keys} $1', count: 3 }], words.t(all[k], { name: '{keys} $1', count: 3 }));
  ask(['word', l, 'No such words, {name}{', { name: 'x' }], words.t('No such words, {name}{', { name: 'x' }));
}
for (const l of ['zh', 'zh_TW', 'zh-Hant-HK', 'zh-hanx', 'zh-mo-x', 'zh-Hans-CN', 'pa', 'pa-IN', 'pa-Guru-PK', 'pa-Arab', 'pa_PK', 'pa-Deva-IN', 'pa-', 'pa-in-x', 'pa-PKX', 'pt', 'pt-PT', 'iw-IL', 'in', 'id_ID', 'de-AT', 'den', 'fr_CA.UTF-8', 'xx', '', 'C', 'he', 'EN-us', 'ru-RU', 'ko-KR', 'zhx', 'ita', 'uk-UA', 'si-LK']) for (const c of ['', 'de', 'xx']) ask(['pick', c, l], I18n.resolveLanguage(c, l));
for (let n = 0; n < COUNT; n++) {
  const o = pick(['win', 'linux', 'mac']), several = o !== 'mac' && yes(), f = facts(o === 'mac'), l = pick([...LANGS, 'en', 'en']);
  const js = run(l, o, several, f);
  ask(['menu', l, o, several, f], [js.menus.map((m, k) => seen(m, k === 1)), js.status, o === 'mac' ? false : hasConnection(f.s), js.tip]);
}
for (const style of ['plain', 'colour', '']) for (const light of [false, true]) for (const on of [false, true]) ask(['icon', '', style, light, on], trayIconFile(style, light, on));
{ // what Electron puts in by itself for a role
  const item = (role, label, more) => ({ id: 0, type: 'normal', label, enabled: true, checked: false, role, key: '', hint: '', icon: '', ...more });
  ask(['roled', '', [{ label: 'App', submenu: [{ role: 'hide' }, { role: 'copy', visible: false }] }, { role: 'windowMenu' }]], [
    item('', 'App', { type: 'submenu', items: [item('hide', 'Hide TwinDesk'), item('copy', 'Copy', { hidden: 1 })] }),
    item('windowMenu', 'Window', { type: 'submenu', items: [item('minimize', 'Minimize'), item('zoom', 'Zoom'), item('', '', { type: 'separator' }), item('front', 'Bring All to Front')] })]);
}
for (const kind of [true, false]) for (const scale of [1, 2, 3]) for (const light of [false, true]) ask(['glyph', '', kind, scale, light], mediatray.glyph(kind ? 'pause' : 'play', scale, light).toString('base64'));
for (let n = 0; n < 300; n++) {
  const now = pick([null, undefined, { title: pick(['', undefined, LONG + LONG, 'Song']), artist: pick(['', 'Ana', LONG]), playing: yes(), appName: maybe('Spotify'), app: 'com.x', next: maybe(yes()), prev: maybe(yes()) }]);
  let menu = null, tip;
  class Tray { setImage() {} on() {} destroy() {} setToolTip(x) { tip = x; } setContextMenu(m) { menu = m; } }
  const image = { addRepresentation() {} };
  mediatray.createMediaTray({ electron: { Tray, Menu: { buildFromTemplate: (m) => m }, nativeImage: { createFromBitmap: () => image } }, getEnabled: () => true, nowPlaying: () => ({ view: { now }, control: (a) => say('media', a) }), t: I18n.create('de').t }).update();
  ask(['media', 'de', JSON.parse(JSON.stringify({ now: now ?? null }))], [mediatray.stateOf({ now }), menu && seen(menu), menu && tip]);
}

const p = cp.spawnSync(path.resolve(process.argv[2]), [path.join(shared, 'lang')], { input: asked.map((q) => JSON.stringify(q) + '\n').join(''), maxBuffer: 1 << 30, encoding: 'utf8' });
assert.strictEqual(p.status, 0, p.stderr.slice(-3000));
const got = p.stdout.trimEnd().split('\n').map((l) => JSON.parse(l));
assert.strictEqual(got.length, asked.length);
const plain = (l) => l.map(({ id, hint, icon, items, ...x }) => { assert(id > 0 && hint === '' && icon === ''); return { ...x, ...(items ? { items: plain(items) } : null) }; });
const names = { pair: 1, phone: 1 };
const clicks = (l, labels) => l.map((d) => (names[d[0]] && d[1] && d[1].id ? [d[0], d[1].id] : ['share', 'extend', 'mirror'].includes(d[0]) && d[1] === false ? [labels[d[0]], false] : d));
let items = 0;
asked.forEach((q, n) => {
  let a = got[n], b = want[n];
  const [op, lang, o] = q, where = `seed ${seed}, ${n}: ${JSON.stringify(q).slice(0, 3000)}`;
  if (op === 'menu') {
    const t = I18n.create(lang).t, labels = { share: o === 'mac' ? 'share' : t('Share Screen'), extend: t('Extend'), mirror: t('Mirror') };
    const menus = a.slice(0, o === 'mac' ? 2 : 1).map(([m, d]) => [plain(m), clicks(d, labels)]);
    items += b[0].reduce((x, [, d]) => x + d.length, 0);
    if (o !== 'mac') assert.strictEqual('TwinDesk: ' + a[2], b[3], where);
    else assert.strictEqual(b[3], q[4].client ? 'TwinDesk: ' + q[4].client.name : 'TwinDesk');
    a = [menus, o === 'mac' ? null : a[2], a[3]], b = [b[0], b[1], b[2]];
  } else if (op === 'media' && a[1]) a = [a[0], [plain(a[1][0]), a[1][1]]], b = [b[0], b[1]];
  else if (op === 'roled') a = JSON.parse(JSON.stringify(a), (k, v) => (k === 'id' ? 0 : v));
  else if (op === 'media') a = a[0], b = b[0];
  assert.deepStrictEqual(a, JSON.parse(JSON.stringify(b)), where);
});
console.log(`tray: ${asked.length} answers the same, ${COUNT} of them menus with ${items} clicks (seed ${seed})`);
