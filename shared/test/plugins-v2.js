// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plugins add to the window, the rows they draw, and the capabilities of docs/plugins.md, with fake phones and a
// fake system: the plugin in fixtures/plugins/full uses all of them. Run with: node shared/test/plugins-v2.js
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const { PluginHost } = require('../plugin-host.js');
const { PluginServices, EVENTS, SETTINGS, SOURCES, accel } = require('../plugin-services.js');
const Watch = require('../plugin-watch.js');

const T = P.T;
const FIX = path.join(__dirname, 'fixtures/plugins');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-plugins2-'));
const tick = (ms = 15) => new Promise((r) => setTimeout(r, ms));
const base = { id: 'demo', name: 'Demo', version: '1.0.0' };
const man = (x) => M.manifest({ ...base, ...x });
// Themes: colours only, and none that can't be read.
{
  const night = { id: 'night', name: 'Night {me}', light: { background: '#F6F6F4', card: '#ffffff', text: '#1d1d1f', accent: '#1f7a55' }, dark: { background: '#151517', card: '#202023', text: '#f4f4f5', accent: '#b5ead7', evil: 'url(x)' } };
  const look = (x) => man({ main: undefined, needs: [], page: undefined, contributes: { themes: [{ ...night, ...x }] } });
  const r = look({ radius: 99 });
  assert.ok(r.ok, r.why);
  assert.deepStrictEqual([r.m.main, M.onlyThemes(r.m)], ['', true], 'nothing to run');
  assert.deepStrictEqual(r.m.contributes.themes, [{ id: 'night', name: 'Night me', radius: 24, light: { ...night.light, background: '#f6f6f4' }, dark: { background: '#151517', card: '#202023', text: '#f4f4f5', accent: '#b5ead7' } }]);
  assert.strictEqual(M.onlyThemes(man({ contributes: { themes: [night] }, main: 'main.js' }).m), false, 'one with code too');
  for (const [why, x] of Object.entries({ 'light.card': { light: { ...night.light, card: undefined } }, 'a colour like': { dark: { ...night.dark, sidebar: 'red;}' } }, 'can’t be read': { dark: { ...night.dark, text: '#444444' } }, 'accent can’t': { light: { ...night.light, accent: '#b5ead7' } }, 'three colours': { colors: ['#ffffff'] }, name: { name: '' }, 'an id': { id: 'A/b' } })) {
    const bad = look(x);
    assert.ok(!bad.ok && bad.why.includes(why), `${why}: ${bad.why}`);
  }
  // Accents of its own, or none.
  const acc = (list) => look({ accents: list });
  assert.deepStrictEqual(acc([{ id: 'peach', name: 'Peach', light: '#B0561F', dark: '#ffccab', x: 1 }]).m.contributes.themes[0].accents, [{ id: 'peach', name: 'Peach', light: '#b0561f', dark: '#ffccab' }]);
  assert.ok(!('accents' in acc([]).m.contributes.themes[0]), 'an empty list is none');
  const peach = { id: 'peach', name: 'Peach', light: '#b0561f', dark: '#ffccab' };
  for (const [why, list] of Object.entries({ 'up to 12': Array(13).fill(peach), 'an id of its own': [peach, peach], 'a name': [{ ...peach, name: '' }], 'a colour like': [{ ...peach, dark: 'red' }], 'can’t be read': [{ ...peach, light: '#ffccab' }] })) assert.ok(!acc(list).ok && acc(list).why.includes(why), `${why}: ${acc(list).why}`);
  // A page's own icon: path data and nothing else.
  const ic = (icon) => man({ contributes: { pages: [{ id: 'main', title: 'A', icon }] } }).m.contributes.pages[0].icon;
  assert.deepStrictEqual([ic({ line: 'M1 1h3z', fill: 'm2 2 1-1', x: 1 }), ic('files'), ic({ line: 'M1"/><script>' }), ic({ line: 'url(x)' }), ic({ fill: 'M' + '1 '.repeat(800) })], [{ line: 'M1 1h3z', fill: 'm2 2 1-1' }, 'files', 'apps', 'apps', 'apps']);
  // Pictures to pick from: PNG, WebP or SVG in the data itself.
  const cs = man({ settings: [{ key: 'c', type: 'color', default: 'system', options: [{ value: 'system', label: 'System' }, { value: 'blue', color: '#2f8cff' }, { value: '#FFFFFF', color: 'red' }, { value: 3 }] }] }).m;
  const inOne = (colors) => man({ settings: [{ key: 'c', type: 'color', options: [{ value: 'multi', colors }] }] }).m.settings[0].options[0].colors;
  assert.deepStrictEqual([inOne(['#FF0000', '#00ff00']), inOne(['#ff0000']), inOne(['#ff0000', 'url(x)'])], [['#ff0000', '#00ff00'], undefined, undefined]);
  assert.deepStrictEqual(cs.settings[0].options, [{ value: 'system', label: 'System', color: '' }, { value: 'blue', label: 'blue', color: '#2f8cff' }, { value: '#ffffff', label: '#FFFFFF', color: '#FFFFFF' }]);
  assert.deepStrictEqual(['blue', '#ABCDEF', 'other', 'red;}', null].map((c) => M.settings(cs, { c }).c), ['blue', '#abcdef', 'system', 'system', 'system']);
  const pick = (options) => M.one([{ label: 'A', pick: { op: 'go', value: 'b', options } }]).rows[0].pick;
  const svg = 'data:image/svg+xml;base64,PHN2Zy8+';
  assert.deepStrictEqual(pick([{ value: 'b', label: 'B', image: svg, x: 1 }, { value: 'c', image: 'https://x.test/a.png' }, { value: 'd', image: 'data:text/html;base64,PGI+' }]), { op: 'go', args: {}, value: 'b', options: [{ value: 'b', label: 'B', image: svg }] });
  assert.strictEqual(pick([]), undefined);
  // A colour as a setting.
  const cm = man({ settings: [{ key: 'c', type: 'color', default: '#FF0000' }, { key: 'd', type: 'color', default: 'x' }] }).m;
  assert.deepStrictEqual([M.settings(cm, {}), M.settings(cm, { c: '#00FF00', d: 'url(x)' })], [{ c: '#ff0000', d: '#0a84ff' }, { c: '#00ff00', d: '#0a84ff' }]);
  const Look = require('../look.js');
  assert.deepStrictEqual(['peach', '', '<b>', null].map(Look.themeAccent), ['peach', '', '', '']);
  assert.strictEqual(Look.style('nights/night'), 'nights/night', 'kept while it’s away');
  assert.deepStrictEqual(['../x', 'a/b/c', 'x/<b>', {}].map(Look.style), ['glass', 'glass', 'glass', 'glass']);
  assert.deepStrictEqual([Look.view({ style: 'nights/night' }).style, Look.view({ style: 'nights/night' }).skin], ['glass', null]);
}

// ---- what the manifest may add ----
{
  const ok = man({ contributes: { pages: [{ id: 'main', title: 'My {me} page', icon: 'nothing', color: 'red', html: 'ui/a.html' }], cards: [{ id: 'k', page: 'camera', tab: 'controller' }], general: [{ id: 'g' }] } });
  assert.deepStrictEqual(ok.m.contributes, {
    pages: [{ id: 'main', title: 'My me page', desc: '', icon: 'apps', color: '#6e6e73', html: 'ui/a.html' }],
    cards: [{ id: 'k', title: 'Demo', page: 'camera', tab: 'controller' }], general: [{ id: 'g', title: 'Demo' }],
  });
  assert.strictEqual(M.tabId('demo', 'main'), 'p-demo-main');
  assert.strictEqual(man({}).m.contributes, null);
  assert.strictEqual(man({ contributes: { pages: [] } }).m.contributes, null);
  for (const c of [[], { pages: {} }, { pages: [{ id: '../x' }] }, { pages: [{ id: 'a' }, { id: 'a' }] }, { pages: [{ id: 'a', html: '../../x.html' }] }, { cards: [{ id: 'a' }] }, { cards: [{ id: 'a', page: 'x"]' }] }, { general: Array(9).fill({ id: 'a' }) }]) {
    const r = man({ contributes: c });
    assert.ok(!r.ok && r.why.startsWith('contributes'), `${JSON.stringify(c).slice(0, 60)}: ${r.why}`);
  }
  for (const f of ['ping', 'full']) assert.ok(M.manifest(JSON.parse(fs.readFileSync(path.join(FIX, f, 'twindesk-plugin.json'), 'utf8'))).ok, f);
}

// ---- its rows: only text, only its own ops ----
{
  const [c] = M.page([{ title: 'T', list: Array(1500).fill({ label: 'x' }), rows: [
    { label: 'a', switch: { op: 'on', value: 1 } }, { label: 'b', switch: { op: '__proto__', value: true } },
    { label: 'c', select: { op: 's', value: 2, options: [1, 2, { value: 3, label: 'Three' }, { value: {} }] } }, { label: 'd', select: { op: 's', options: [] } },
    { label: 'e', slider: { op: 's', min: 0, max: 10, value: 99 } }, { label: 'f', slider: { op: 's', min: 5, max: 5 } },
    { label: 'g', input: { op: 's', value: 7, max: 1e9, password: true } }, { label: 'h', keys: { op: 's', value: 'Alt+K', any: true } },
    { label: 'i', icon: 'data:image/svg+xml;base64,PHN2Zz4=' }, { label: 'j', icon: 'data:image/png;base64,' + 'A'.repeat(60000) }, { label: 'k', icon: 'data:image/png;base64,AAAA' },
    { label: 'l', buttons: [{ label: 'x', op: 'go', confirm: 'Sure?', danger: true, html: '<b>' }, { label: 'no op' }], menu: [{ op: 'go' }] },
  ] }]);
  const r = Object.fromEntries(c.rows.map((x) => [x.label, x]));
  assert.strictEqual(c.list.length, 1000);
  assert.ok(r.a.switch.value === false && !r.b.switch && !r.d.select && !r.f.slider && !r.i.icon && !r.j.icon && r.k.icon);
  assert.deepStrictEqual(r.c.select.options, [{ value: 1, label: '1' }, { value: 2, label: '2' }, { value: 3, label: 'Three' }]);
  assert.strictEqual(r.e.slider.value, 10);
  assert.deepStrictEqual(r.g.input, { op: 's', args: {}, value: '7', placeholder: '', max: 4000, password: true });
  assert.ok(r.h.keys.any && r.l.buttons.length === 1 && !('html' in r.l.buttons[0]) && r.l.menu[0].label === 'go');
}

// ---- shortcuts, as recorded and as written ----
assert.deepStrictEqual([['Mod+Shift+KeyK', 'win'], ['ctrl+k', 'win'], ['Meta+Digit1', 'mac'], ['KeyK', 'win'], ['Shift+K', 'win'], ['F13', 'win'], ['Hyper+K', 'win'], ['Alt+', 'win']].map((a) => accel(...a)),
  ['CommandOrControl+Shift+K', 'Control+K', 'Command+1', '', '', 'F13', '', '']);

// Every event has its source, and every setting is one a plugin can't use to let a device in.
assert.deepStrictEqual(Object.values(SOURCES).flatMap((s) => s.names).concat('computer.idle').sort(), EVENTS.slice().sort());
for (const [p] of SETTINGS) assert.ok(!/key$|token|secret|pass|pair|trust|terminal|ssh|drive|remote|allow/i.test(p.split('.')[1].replace(/driveOther|hotkey/, '')), p);
for (const p of ['kvm.mouse', 'kvm.keyboard', 'clipboard.receive', 'audio.receive', 'audio.micSend', 'notifs.receive', 'hub.calls', 'hub.messages', 'hub.media', 'hub.files']) assert.ok(SETTINGS.find((s) => s[0] === p)[3].offOnly, p);

(async () => {
  // ---- a phone over one session, and this computer, both made up ----
  const link = new EventEmitter();
  const sent = [];
  const answers = {};
  link.current = { deviceId: 'phone1', name: 'Pixel', os: 'android' };
  link.send = (m) => { sent.push(m); const a = answers[m.t] && answers[m.t](m); if (a) setImmediate(() => link.emit(a.t, a)); return true; };
  const helper = Object.assign(new EventEmitter(), { asked: [], request: async (cmd, a) => { helper.asked.push([cmd, a]); return cmd === 'deckWinFront' ? { wid: 7 } : {}; }, send: (...a) => helper.asked.push(a) });
  const settings = {
    kvm: { linked: true, mouse: true, speed: 1, pcSide: 'left' }, clipboard: { enabled: false, receive: false }, notifs: { receive: true }, audio: { phoneMedia: true, volume: 1 },
    hub: { calls: true, messages: false, media: true, files: true }, ui: { theme: 'system', token: 'x' },
  };
  const acts = { setKvm: (v) => Object.assign(settings.kvm, v), setClipboard: (v) => Object.assign(settings.clipboard, v), setLook: (v) => Object.assign(settings.ui, v), hub: (a) => { if (a.do === 'set') settings.hub[a.what] = a.on; } };
  const ctl = [];
  const discovery = Object.assign(new EventEmitter(), { near: [], list: () => discovery.near });
  const shortcuts = new Map();
  let idle = 0, lock = 'active';
  const electron = {
    globalShortcut: { isRegistered: (a) => shortcuts.has(a), register: (a, fn) => { if (a === 'Control+T') return false; shortcuts.set(a, fn); return true; }, unregister: (a) => shortcuts.delete(a) },
    powerMonitor: Object.assign(new EventEmitter(), { getSystemIdleTime: () => idle, getSystemIdleState: () => lock }), clipboard: { readText: async () => 'copied', writeText() {} },
  };
  const wins = [{ wid: 7, app: 'Editor', title: 'a.txt' }, { wid: 8, app: 'Browser', title: 'Home' }];
  const did = [];
  const services = new PluginServices({
    system: 'win', net: () => host.net, log: () => {}, electron, windows: () => ({ confirm: async (id, name, o) => { did.push([id, name, o.title]); return 'deny'; }, open: () => ({ on() {} }) }),
    deckSys: { wins: async () => ({ windows: wins, front: 7 }), apps: async () => [{ id: 'x', name: 'X' }], audio: async () => ({ volume: 0.5 }), volume: async (v) => did.push(['volume', v]), caps: () => ({}) },
    deps: () => ({ settings, t: (s) => s, helper, discovery, actions: acts, notifs: { history: [{ id: 'n1', app: 'a', title: 'Hi' }], act: () => true, dismiss: () => true }, devctl: { do: (c) => ctl.push(c), remote: { battery: 50, qs: { torch: false } } }, hub: () => null, phone: { info: { battery: 80 }, apps: [] }, views: null, api: null }),
  });
  const kept = {};
  const host = new PluginHost({ system: 'win', version: '3.4.0', dir: FIX, dataDir: path.join(tmp, 'data'), log: (s) => { if (/contributes has no|card broke/.test(s)) logs.push(s); }, services: { v2: (c, h) => services.v2(c, h), stopped() {}, notify() {} },
    store: { settings: (id) => kept[id], saveSettings: (id, v) => { kept[id] = v; }, secret: () => '', saveSecret() {} } });
  const logs = [];
  host.attach({ link });

  // A plugin of version 1 has nothing of the new.
  assert.ok(host.run('ping').ok);
  assert.ok(host.view('ping').cards.length && host.view('ping').running);
  host.stop('ping');

  assert.deepStrictEqual(host.run('full'), { ok: true });
  const call = async (op, args) => { const r = await host.call('full', op, args); if (!r.ok) throw new Error(r.error); return r.value; };
  const cap = (p, ...args) => call('cap', { path: p, args });
  const got = () => call('got');
  assert.strictEqual((await call('caps')).length, 12, 'all it asked for');
  assert.ok(logs.some((s) => /no page "undeclared"/.test(s)));

  // ---- its places ----
  const page = host.surface('full', 'page', 'main');
  assert.ok(page.running && page.cards.length === 2 && page.cards[1].list.length === 300);
  const loud = page.cards[0].rows.find((r) => r.label === 'Loud');
  assert.deepStrictEqual(loud.switch, { op: '@set', args: { key: 'loud' }, value: false });
  assert.ok((await host.call('full', '@set', { key: 'loud', value: true })).ok);
  assert.strictEqual(kept.full.loud, true);
  assert.strictEqual(host.surface('full', 'general', 'main').cards[0].rows.length, 1);
  const broke = host.surface('full', 'card', 'clip');
  assert.ok(broke.running && !broke.cards.some((c) => c.rows.length), 'one that throws is empty, and the plugin runs on');
  assert.strictEqual((await host.call('full', 'fail')).error, 'it said no');

  // ---- actions ----
  const cat = await cap('actions.catalog');
  assert.ok(cat.every((x) => x.id && x.label && x.group && Array.isArray(x.fields)) && cat.some((x) => x.id === 'volume.set') && cat.some((x) => x.id === 'phone.torch'));
  assert.deepStrictEqual(await cap('actions.run', { id: 'volume.set', args: { level: 30 } }), { ok: true });
  assert.deepStrictEqual(did.pop(), ['volume', { level: 0.3 }]);
  assert.deepStrictEqual(await cap('actions.run', { id: 'phone.torch', args: { on: true } }), { ok: true });
  assert.deepStrictEqual(ctl.pop(), { do: 'qs', id: 'torch', on: true });
  assert.ok((await cap('actions.run', { id: 'phone.notify', args: { title: 'A', text: 'B' } })).ok && sent.pop().body === 'B');
  assert.strictEqual((await cap('actions.run', { id: 'nope' })).ok, false);
  assert.strictEqual((await cap('actions.run', { id: 'phone.ring', device: 'other' })).why, 'That phone isn’t connected');

  // ---- phone: only what the person has on ----
  assert.deepStrictEqual(await cap('phone.devices'), [{ id: 'phone1', name: 'Pixel', os: 'android', battery: 80, charging: false }]);
  await assert.rejects(cap('phone.messages.threads'), /Messages is off in TwinDesk/);
  answers[T.CALL_LOG] = (m) => ({ t: T.CALL_LOG, items: [{ n: m.n }] });
  assert.deepStrictEqual(await cap('phone.calls.log', 'phone1', 5), [{ n: 5 }]);
  answers[T.MEDIA_LIST] = (m) => ({ t: T.MEDIA_LIST, kind: m.kind, items: [], more: true, next: '17:4' });
  assert.deepStrictEqual(await cap('phone.photos.list', {}, 'phone1'), { items: [], more: true, next: '17:4' });
  await assert.rejects(cap('phone.files.list', '../etc'), /path/);
  await assert.rejects(cap('phone.calls.log', 'phone9'), /isn’t connected/);
  assert.strictEqual((await cap('phone.notifications.list')).length, 1);

  // ---- control: no more than its list, and never a consent ----
  {
    const did2 = [];
    for (const n of ['pauseSend', 'launchApp', 'wakePeer', 'pair', 'respondPair', 'setConsent', 'setDebug', 'setTerminal', 'setMount', 'addShare', 'chooseShareFolder', 'camera', 'setChats', 'installVdd', 'showFileShelf']) acts[n] = (...a) => { did2.push([n, ...a]); return n === 'launchApp' ? { fine: 1, fn() {} } : undefined; };
    assert.deepStrictEqual(await cap('control.can'), ['pauseSend', 'launchApp', 'wakePeer'], 'only what this app has, of what is allowed');
    assert.deepStrictEqual(await cap('control.run', 'launchApp', 'x'), { fine: 1 });
    assert.strictEqual(await cap('control.run', 'wakePeer', 'pc'), null);
    for (const n of ['pair', 'respondPair', 'setConsent', 'setDebug', 'setTerminal', 'setMount', 'addShare', 'chooseShareFolder', 'camera', 'setChats', 'installVdd', 'constructor', '__proto__', 'getState']) await assert.rejects(cap('control.run', n, {}), /Not something a plugin may do/, n);
    await assert.rejects(cap('control.run', 'openMonitor'), /Not in this app/);
    await cap('control.shelf.open', 'recent');
    assert.deepStrictEqual(did2, [['launchApp', 'x'], ['wakePeer', 'pc'], ['showFileShelf', 'recent']]);
    for (const n of Object.keys(acts)) if (['pauseSend', 'launchApp', 'wakePeer', 'pair', 'respondPair', 'setConsent', 'setDebug', 'setTerminal', 'setMount', 'addShare', 'chooseShareFolder', 'camera', 'setChats', 'installVdd', 'showFileShelf'].includes(n)) delete acts[n];
  }
  assert.deepStrictEqual(await cap('control.set', 'kvm.speed', 2), { ok: true, value: 2 });
  assert.strictEqual((await cap('control.set', 'kvm.speed', 3.5)).ok, false, 'Windows keeps no more than 3');
  for (const p of ['clipboard.receive', 'hub.messages']) { assert.match((await cap('control.set', p, true)).why, /Only you/); }
  assert.ok((await cap('control.set', 'hub.calls', false)).ok && settings.hub.calls === false);
  await assert.rejects(cap('control.get', 'ui.token'), /No setting/);
  await assert.rejects(cap('control.get', '__proto__.x'), /No setting/);
  assert.ok((await cap('control.list')).every((x) => x.path && x.type && x.label && x.path !== 'ui.token'));
  assert.match((await cap('control.pairs.set', 'phone1', 'terminal', { out: true })).why, /Only you/);
  assert.match((await cap('control.pairs.set', 'phone1', 'files', { in: true })).why, /Only you/);
  assert.deepStrictEqual(await cap('control.layout.get'), { side: 'right', along: null }, 'where the other computer is: pcSide is this one, seen from it');
  assert.ok((await cap('control.layout.set', { side: 'top' })).ok && settings.kvm.pcSide === 'bottom');
  assert.strictEqual((await cap('control.layout.get')).side, 'top');

  // ---- TwinDesk's pages, the paired devices and Recent ----
  {
    const went = [];
    const deps = services.deps;
    let shown = {
      paired: { macId: 'pc1', macName: 'Desk', os: 'mac', key: 'secret' }, guests: [{ id: 'pc2', name: 'Lap', os: 'win' }], found: [{ id: 'pc1' }, { id: 'new', name: 'Stranger', os: 'win' }],
      phone: { nearby: [{ id: 'phone1', name: 'Pixel', connected: true }, { id: 'phone2', name: 'Tab' }] }, clipboard: { history: [{ at: 5, dir: 'in', text: 'x'.repeat(900) }, { at: 4, dir: 'out', image: true }] },
    };
    const more = { getState: () => shown, connectAgain: () => went.push('again'), connectGuest: (i) => went.push(i), connectPhone: (i) => went.push(i), pairWith: (i) => went.push(`mac ${i}`), copyHistory: (i) => went.push(`copy ${i}`) };
    services.deps = () => ({ ...deps(), actions: { ...acts, ...more }, goTab: (id) => went.push(`page ${id}`), views: { openScreen: () => went.push('screen') } });
    settings.modules = { off: ['deck'] };
    const pages = await cap('control.pages.list');
    assert.ok(pages.some((p) => p.id === 'clipboard' && p.title === 'Clipboard' && p.page === '') && pages.some((p) => p.id === 'general') && pages.some((p) => p.page && p.words));
    assert.ok(!pages.some((p) => p.id === 'deck' || p.id === 'fullkvm'), 'not those of a module that is off');
    assert.ok(await cap('control.pages.open', 'files'));
    await assert.rejects(cap('control.pages.open', 'deck'), /No such page/);
    const devices = await cap('control.devices.list');
    assert.deepStrictEqual(devices.map((d) => [d.id, d.connected, d.connect]), [['phone1', true, false], ['phone2', false, true], ['pc1', false, true], ['pc2', false, false]]);
    assert.ok(!JSON.stringify(devices).includes('secret'));
    for (const id of ['phone2', 'pc1']) await cap('control.devices.connect', id);
    await assert.rejects(cap('control.devices.connect', 'pc2'), /isn’t near/);
    await assert.rejects(cap('control.devices.connect', 'new'), /Not paired/);
    // What a connected device says of itself, and what it is asked: only what it can.
    const said = {}, before = services.deps, asked = ctl.length;
    services.deps = () => ({ ...before(), devctl: { do: (c) => ctl.push(c), remote: said } });
    assert.deepStrictEqual([devices[0].battery, devices[1].battery], [80, null], 'the battery, only of what is connected');
    Object.assign(said, { can: { ring: true, volume: true, lock: false }, volume: 0.4, charging: true });
    assert.deepStrictEqual(await cap('control.devices.state', 'phone1'), { can: ['ring', 'volume'], volume: 0.4, bluetooth: null, dnd: null, ringing: false, battery: 80, charging: true });
    assert.strictEqual(await cap('control.devices.state', 'phone2'), null, 'nothing of one that isn’t connected');
    await cap('control.devices.do', 'phone1', 'ring'); await cap('control.devices.do', 'phone1', 'volume', 7);
    assert.deepStrictEqual(ctl.slice(asked), [{ do: 'ring' }, { do: 'volume', level: 1 }]);
    await assert.rejects(cap('control.devices.do', 'phone1', 'lock'), /can’t/);
    await assert.rejects(cap('control.devices.do', 'phone1', 'wipe'), /ring/);
    await assert.rejects(cap('control.devices.do', 'phone2', 'ring'), /isn’t connected/);
    await assert.rejects(cap('control.devices.do', 'phone1', 'volume', 'x'), /0 to 1/);
    services.deps = before;
    const recent = await cap('control.clipboard.recent');
    assert.ok(recent.length === 2 && recent[0].text.length === 300 && recent[1].image && recent[1].text === '');
    await cap('control.clipboard.copy', 4);
    await assert.rejects(cap('control.clipboard.copy', 99), /gone/);
    await cap('phone.screen');
    shown = { paired: [{ id: 'pc3', name: 'Old', os: 'win' }], guest: { hosts: [] }, found: [{ id: 'pc3' }] }; // the Mac's
    await cap('control.devices.connect', 'pc3');
    assert.deepStrictEqual(went, ['page files', 'phone2', 'again', 'copy 1', 'screen', 'mac pc3']);
    services.deps = deps;
  }

  assert.strictEqual(await cap('confirm', { title: 'May I?' }), 'deny');
  assert.deepStrictEqual(did.pop(), ['full', 'Full', 'May I?']);

  // ---- shortcuts ----
  const wasType = process.env.XDG_SESSION_TYPE;
  const ends = [];
  assert.deepStrictEqual(await call('shortcut', { keys: 'Mod+Shift+KeyK' }), { ok: true });
  shortcuts.get('CommandOrControl+Shift+K')();
  assert.ok((await got()).some((x) => x[0] === 'shortcut'));
  assert.match((await call('shortcut', { keys: 'Ctrl+T' })).why, /Another app/);
  assert.strictEqual(shortcuts.size, 0, 'the one before is let go');
  services.system = 'linux'; process.env.XDG_SESSION_TYPE = 'wayland';
  assert.match((await call('shortcut', { keys: 'Ctrl+K' })).why, /Wayland/);
  const keys = services.v2('shortcuts', { id: 'full', safe: (fn) => fn(), onStop: (fn) => ends.push(fn) });
  let ran = 0;
  assert.match(keys.command('open', () => { ran++; }), / --plugin=full\/open$/);
  assert.strictEqual(keys.command('../x', () => {}), '');
  services.runCommand('full/open');
  services.runCommand('full/none');
  for (const fn of ends) fn();
  services.runCommand('full/open');
  assert.strictEqual(ran, 1, 'gone with the plugin');
  services.system = 'win'; if (wasType === undefined) delete process.env.XDG_SESSION_TYPE; else process.env.XDG_SESSION_TYPE = wasType;
  await call('shortcut', { keys: 'Ctrl+K' });

  // ---- events: each source while it's listened to, told by the system ----
  const listen = (name, seconds) => call('listen', { name, seconds });
  const last = async (name) => (await got()).filter((x) => x[0] === name).map((x) => x[1]).pop();
  assert.strictEqual(services.heard.size, 0, 'nothing is watched before');
  const asked = () => helper.asked.filter((x) => x[0] === 'sysWatch').map((x) => `${x[1].who} ${x[1].on}`);
  await listen('app.front');
  await tick();
  assert.deepStrictEqual(asked(), ['front true']);
  assert.deepStrictEqual(await last('app.front'), { device: '', app: 'Editor', title: 'a.txt' });
  services.made.deck.sys.wins = async () => ({ windows: wins, front: 8 });
  const looks = helper.asked.length;
  helper.emit('event', 'sys', { who: 'front', wid: 8 });
  await tick();
  assert.strictEqual((await last('app.front')).app, 'Browser');
  assert.strictEqual(helper.asked.length, looks, 'nothing asked again: Windows said which');
  await call('unlisten', { name: 'app.front' });
  await tick();
  assert.deepStrictEqual(asked(), ['front true', 'front false']);
  assert.ok(helper.listenerCount('event') === 0 && helper.listenerCount('ready') === 0 && services.heard.size === 0, 'the last one off ends it');

  await listen('computer.battery');
  helper.emit('event', 'sys', { who: 'power', level: 41, charging: true });
  await tick();
  assert.deepStrictEqual(await last('computer.battery'), { level: 41, charging: true });
  assert.deepStrictEqual(await cap('events.now', 'computer.battery'), { level: 41, charging: true }, 'known while it is watched');
  await call('unlisten', { name: 'computer.battery' });

  // How it is now: read once, and nothing stays watched.
  helper.asked.length = 0;
  const power = cap('events.now', 'computer.battery');
  await tick();
  helper.emit('event', 'sys', { who: 'power', level: 40, charging: false });
  assert.deepStrictEqual(await power, { level: 40, charging: false });
  await tick();
  assert.deepStrictEqual(asked(), ['power true', 'power false']);
  assert.deepStrictEqual(await cap('events.now', 'app.front'), { device: '', app: 'Browser', title: 'Home' });
  assert.deepStrictEqual(await cap('events.now', 'computer.locked'), { locked: false });
  lock = 'locked';
  assert.deepStrictEqual(await cap('events.now', 'computer.locked'), { locked: true });
  lock = 'unknown';
  assert.strictEqual(await cap('events.now', 'computer.locked'), null);
  assert.deepStrictEqual(await cap('events.now', 'computer.idle'), { seconds: 0 });
  await assert.rejects(cap('events.now', 'sms'), /Nothing to read/);
  assert.strictEqual(services.heard.size, 0);

  // Wi-Fi: Windows' helper calls it "net", and is asked for that.
  let net = 'Home';
  const request = helper.request;
  helper.request = async (cmd, a) => { helper.asked.push([cmd, a]); return cmd === 'wfdSsid' ? { ssid: net } : {}; };
  helper.asked.length = 0;
  await listen('wifi');
  await tick();
  net = 'Office';
  helper.emit('event', 'sys', { who: 'net' });
  await tick();
  assert.deepStrictEqual([asked(), await last('wifi')], [['net true'], { device: '', ssid: 'Office', connected: true }]);
  assert.deepStrictEqual(await cap('events.now', 'wifi'), { device: '', ssid: 'Office', connected: true });
  await call('unlisten', { name: 'wifi' });
  helper.request = request;

  await listen('computer.awake');
  electron.powerMonitor.emit('resume');
  assert.deepStrictEqual(await last('computer.awake'), {});
  await call('unlisten', { name: 'computer.awake' });
  assert.strictEqual(electron.powerMonitor.listenerCount('resume'), 0);

  await listen('device.near');
  discovery.near = [{ id: 'pc9', name: 'Desk', os: 'mac' }];
  discovery.emit('change');
  assert.deepStrictEqual(await last('device.near'), { device: 'pc9', name: 'Desk', os: 'mac' });
  await call('unlisten', { name: 'device.near' });
  assert.strictEqual(discovery.listenerCount('change'), 0);

  idle = 20;
  await listen('computer.idle', 10);
  assert.deepStrictEqual(await last('computer.idle'), { idle: true, seconds: 20 });

  // A Mac: its helper tells (frontWatch, which ReZume may have on too), from the first listener to the last.
  assert.strictEqual(await cap('events.why', 'app.front'), '');
  services.system = 'mac';
  helper.asked.length = 0;
  services.made.deck.sys.wins = async () => ({ windows: wins, front: 7 });
  await listen('app.front');
  await tick();
  assert.deepStrictEqual(helper.asked, [['frontWatch', { who: 'plugins', on: true }]]);
  services.made.deck.sys.wins = async () => ({ windows: wins, front: 8 });
  helper.emit('event', 'front', {});
  await tick();
  assert.strictEqual((await last('app.front')).app, 'Browser');
  link.emit(T.PHONE_ACTIVE_APP, { t: T.PHONE_ACTIVE_APP, pkg: 'com.chat' });
  assert.deepStrictEqual(await last('app.front'), { device: 'phone1', app: 'com.chat', title: '' });
  await call('unlisten', { name: 'app.front' });
  assert.deepStrictEqual([helper.asked.pop(), helper.listenerCount('event')], [['frontWatch', { who: 'plugins', on: false }], 0]);

  // Wayland tells nothing of it: the plugin hears why, and nothing is watched or polled instead.
  services.system = 'linux'; process.env.XDG_SESSION_TYPE = 'wayland';
  assert.match(await cap('events.why', 'app.front'), /Wayland/);
  const intervals = [], real = global.setInterval;
  global.setInterval = (...a) => { intervals.push(a[1]); return real(...a); };
  helper.asked.length = 0;
  await listen('app.front');
  await tick();
  global.setInterval = real;
  assert.deepStrictEqual([intervals, helper.asked], [[], []]);
  await call('unlisten', { name: 'app.front' });
  services.system = 'win'; if (wasType === undefined) delete process.env.XDG_SESSION_TYPE; else process.env.XDG_SESSION_TYPE = wasType;

  settings.hub.calls = true;
  await listen('call.ringing');
  link.emit(T.CALL_STATE, { t: T.CALL_STATE, state: 'ringing', number: '123', name: 'Ann' });
  assert.deepStrictEqual(await last('call.ringing'), { device: 'phone1', number: '123', name: 'Ann', dir: 'in' });
  await listen('device.disconnected');
  link.current = null;
  link.emit('closed');
  assert.strictEqual((await last('device.disconnected')).name, 'Pixel');
  await assert.rejects(listen('no.such'), /No event/);

  // ---- off: nothing of it stays ----
  const cache = () => Object.keys(require.cache).filter((f) => f.startsWith(FIX)).length;
  assert.ok(cache() > 0);
  host.stop('full');
  await tick();
  assert.ok(shortcuts.size === 0 && services.heard.size === 0 && cache() === 0);
  assert.strictEqual(host.surface('full', 'page', 'main').running, false);

  // ---- when the system says (Linux and the Mac: a program's lines), and when it can't ----
  {
    const procs = [];
    const spawn = (cmd) => { const p = Object.assign(new EventEmitter(), { cmd, stdout: new EventEmitter(), kill() { p.killed = true; } }); procs.push(p); return p; };
    let n = 0;
    const off = Watch.follow({ system: 'linux', d: {}, spawn }, 'front', () => { n++; });
    await tick();
    assert.ok(n === 1 && procs[0].cmd === 'xprop');
    procs[0].stdout.emit('data', '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x1');
    procs[0].stdout.emit('data', '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x2');
    await tick(150);
    assert.strictEqual(n, 2, 'one look for a burst');
    off();
    assert.ok(procs[0].killed);
    const mac = Watch.follow({ system: 'mac', d: {}, spawn }, 'wifi', () => { n++; });
    procs[1].stdout.emit('data', 'RTM_MISS: Lookup failed');
    await tick(30);
    procs[1].emit('error', new Error('ENOENT'));
    mac();
    assert.strictEqual(n, 3, 'only what is about addresses');
  }

  // ---- its windows: where the pointer is at each show, and the keyboard back to the app before ----
  {
    const Module = require('module');
    const made = [];
    let area = { x: 0, y: 0, width: 1000, height: 800 };
    class Win extends EventEmitter {
      constructor(o) { super(); this.o = o; this.did = []; this.up = false; this.webContents = Object.assign(new EventEmitter(), { id: made.length + 1, setWindowOpenHandler() {}, isDestroyed: () => false, isLoading: () => false, send() {} }); made.push(this); }
      setMenuBarVisibility() {} setAlwaysOnTop() {} loadFile() {} isDestroyed() { return false; }
      show() { this.up = true; } focus() { this.has = true; } isVisible() { return this.up; } isFocused() { return !!this.has; }
      blur() { this.did.push('blur'); this.has = false; this.emit('blur'); } hide() { this.did.push('hide'); this.up = false; } setBounds(b) { this.did.push([b.x, b.y]); }
    }
    const fake = { BrowserWindow: Win, ipcMain: { handle() {}, on() {} }, nativeTheme: {}, shell: {}, screen: { getCursorScreenPoint: () => ({}), getDisplayNearestPoint: () => ({ workArea: area }) },
      session: { fromPartition: () => ({ webRequest: { onBeforeRequest() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} }) } };
    const load = Module._load, real = Object.getOwnPropertyDescriptor(process, 'platform');
    Module._load = function (r, ...a) { return r === 'electron' ? fake : load.call(this, r, ...a); };
    const { PluginWindows } = require('../plugin-windows.js');
    const live = { m: man({}).m, dir: tmp };
    const windows = new PluginWindows({ host: () => ({ live: new Map([['demo', live]]), onState: () => () => {} }), language: () => 'en', accent: () => '' });
    const open = (platform, o) => { Object.defineProperty(process, 'platform', { value: platform }); const h = windows.open('demo', { html: 'a.html', width: 200, height: 100, frame: false, onTop: true, ...o }, (fn, ...a) => fn(...a)); const w = made[made.length - 1]; w.emit('ready-to-show'); return [h, w]; };
    try {
      const [h, w] = open('win32', { center: true });
      assert.deepStrictEqual([w.o.x, w.o.y, w.o.type], [400, 350, undefined]);
      h.hide();
      area = { x: 1000, y: 0, width: 600, height: 400 };
      h.show();
      h.show();
      assert.deepStrictEqual(w.did, ['blur', 'hide', [1200, 150]], 'the other display; not moved while it shows');
      const [m, mac] = open('darwin');
      m.hide(); m.show();
      assert.deepStrictEqual([mac.o.type, mac.did], ['panel', ['hide']]);
    } finally { Object.defineProperty(process, 'platform', real); Module._load = load; delete require.cache[require.resolve('../plugin-windows.js')]; }
  }

  // ---- nothing of this without a plugin ----
  {
    const Module = require('module');
    const user = path.join(tmp, 'user');
    fs.mkdirSync(user, { recursive: true });
    const ipc = [], sentTo = [];
    const timers = [], set = [global.setTimeout, global.setInterval];
    const fake = { app: { getPath: () => user, getVersion: () => '3.4.0', isPackaged: true, on() {}, relaunch() {}, quit() {} }, ipcMain: { handle: (n, fn) => ipc.push([n, fn]), on: (n) => ipc.push([n]) }, shell: {}, dialog: {}, BrowserWindow: class {}, nativeTheme: {} };
    const load = Module._load;
    Module._load = function (r, ...a) { return r === 'electron' ? fake : load.call(this, r, ...a); };
    const start = () => {
      for (const f of Object.keys(require.cache)) if (/shared[\\/]plugin/.test(f)) delete require.cache[f];
      global.setTimeout = (fn, ms, ...a) => { timers.push(ms); return set[0](() => {}, 0); };
      global.setInterval = (fn, ms) => { timers.push(ms); return set[1](() => {}, 1e6); };
      const wc = { send: (...a) => sentTo.push(a) };
      const win = { isDestroyed: () => false, webContents: wc };
      try { return { wc, ...require('../plugins-app.js').start({ system: 'win', link: new EventEmitter(), modules: () => ({ all: [] }), language: () => 'en', name: () => '', id: () => '', updates: () => true, log() {} }, () => win) }; } finally { [global.setTimeout, global.setInterval] = set; }
    };
    const loaded = () => Object.keys(require.cache).filter((f) => /shared[\\/]plugin/.test(f)).map((f) => path.basename(f)).sort();
    const none = start();
    assert.deepStrictEqual(none.query(), {}, 'the window is told nothing');
    assert.deepStrictEqual([['twindesk', '--plugin=full/open'], ['twindesk', '--hidden'], ['--plugin=../x']].map(none.argv), [true, false, false]);
    assert.deepStrictEqual(loaded(), ['plugins-app.js']);
    assert.deepStrictEqual([timers, sentTo], [[], []], 'no timer, no message');

    fs.cpSync(path.join(FIX, 'full'), path.join(user, 'plugins/full'), { recursive: true });
    const conf = (on, manual = true) => fs.writeFileSync(path.join(user, 'plugins.json'), JSON.stringify({ manual, installed: { full: { version: '1.0.0', name: 'Full', source: 'manual', on } } }));
    conf(false);
    assert.deepStrictEqual(start().query(), {}, 'installed and off: nothing');
    assert.ok(!loaded().includes('plugin-host.js') && !loaded().includes('plugin-services.js'));
    conf(true, false);
    assert.deepStrictEqual(start().query(), {}, 'by hand, and not allowed: nothing');
    conf(true);
    ipc.length = 0;
    const app = start();
    const plug = JSON.parse(app.query().plug);
    assert.deepStrictEqual([plug.length, plug[0].id, plug[0].pages.length, plug[0].cards.length, plug[0].general.length], [1, 'full', 2, 3, 1]);
    const ask = (a) => ipc.find((x) => x[0] === 'plugins')[1]({ sender: app.wc }, a);
    assert.deepStrictEqual(await ask({ do: 'restart' }), { restart: false });
    const s = await ask({ do: 'surface', id: 'full', kind: 'page', what: 'main' });
    assert.ok(s.on && !s.running, 'before it starts');
    assert.strictEqual(await ask({ do: 'surface', id: 'nobody', kind: 'page', what: 'main' }), null);
    const file = path.join(user, 'plugins/full/twindesk-plugin.json');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"version": "1.0.0"', '"version": "1.0.1"'));
    assert.deepStrictEqual(await ask({ do: 'restart' }), { restart: true }, 'updated: Restart needed');
    Module._load = load;
  }
  console.log('plugins-v2: ok');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(), 50).unref(); });
