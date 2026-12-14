// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Whether a page works with the device being managed (shared/ui-pairbar.js), run on a stand-in DOM with a window's
// state (state.plugins.pairs: shared/plugin-host.js pairsView):
//   positive  a page for every device says who it works with; a page about the selected device says it works with
//             it; Ask turns into Asked and sends perm.ask plugin.on for the right plugin (the one needed there, for
//             Share screen: Receive screen); Turn on switches it on here; a plugin's own page sums up every device
//   negative  off there, not there, failed there, a phone off-line, off here: each says so, with its fix; no Ask
//             without permAct (one-to-one); a page of no plugin that needs another device shows nothing; the sidebar
//             marks a feature that doesn't work with the selected device, not one whose device is just off-line
// Run with: node shared/test/ui-pairbar.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// ---- a stand-in DOM: what ui-pairbar.js uses ----
class El {
  constructor(tag) {
    Object.assign(this, { tagName: tag.toUpperCase(), children: [], parent: null, attrs: {}, dataset: {}, hidden: false, disabled: false, textContent: '', onclick: null });
    const cls = new Set();
    this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, on) => { if (on === undefined ? !cls.has(c) : on) cls.add(c); else cls.delete(c); return cls.has(c); } };
    Object.defineProperty(this, 'className', { get: () => [...cls].join(' '), set: (v) => { cls.clear(); for (const c of String(v).split(/\s+/).filter(Boolean)) cls.add(c); } });
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  append(...xs) { for (const x of xs) { x.parent = this; this.children.push(x); } }
  prepend(x) { x.parent = this; this.children.unshift(x); }
  after(x) { const s = this.parent.children; x.parent = this.parent; s.splice(s.indexOf(this) + 1, 0, x); }
  replaceChildren(...xs) { this.children = []; this.append(...xs); }
  click() { if (this.onclick) this.onclick(); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) {
    const direct = sel.startsWith(':scope > ');
    const cls = sel.replace(':scope > ', '').replace(/^\./, '');
    return (direct ? this.children : this.all()).filter((c) => c.classList.contains(cls));
  }
}
function windowOf() {
  const body = new El('body');
  const nav = new El('ul');
  nav.attrs.id = 'nav';
  body.append(nav);
  const pages = {};
  const navItems = {};
  const page = (id) => {
    const sec = new El('section');
    const head = new El('header');
    head.className = 'page-head';
    sec.append(head);
    body.append(sec);
    pages[id] = sec;
    const b = new El('button');
    b.className = 'nav-item';
    b.setAttribute('aria-controls', 'page-' + id);
    nav.append(b);
    navItems[id] = b;
  };
  ['clipboard', 'apps', 'pc-mac', 'cursor', 'plugin-ping'].forEach(page);
  const open = (id) => { for (const [k, b] of Object.entries(navItems)) b.classList.toggle('active', k === id); };
  const document = {
    getElementById: (id) => (id === 'nav' ? nav : pages[id.replace(/^page-/, '')] || null),
    querySelector: (sel) => (sel.startsWith('#nav .nav-item.active') ? Object.values(navItems).find((b) => b.classList.contains('active')) || null : null),
    querySelectorAll: (sel) => (sel === '#nav .nav-item' ? Object.values(navItems) : []),
    createElement: (tag) => new El(tag),
    addEventListener() {},
  };
  return { document, pages, navItems, open };
}

const lines = (sec) => {
  const h = sec.querySelector(':scope > .pair-head');
  if (!h || h.hidden) return [];
  return h.children.map((l) => (l.classList.contains('warn') ? '! ' : 'ok ') + l.children[0].textContent + (l.children[1] ? ` [${l.children[1].textContent}]` : ''));
};
const st = (o) => ({ mode: 'both', here: 'on', there: 'on', ok: true, fix: '', ...o });

function run({ permAct = true, extra = [] } = {}) {
  const w = windowOf();
  const calls = { perm: [], plugin: [], go: [], pick: [], wake: [], connect: [] };
  const UI = {
    api: { plugin: (a) => { calls.plugin.push(a); return Promise.resolve(); }, connectPhone: (id) => { calls.connect.push(id); }, ...(permAct ? { permAct: (a) => { calls.perm.push(a); return Promise.resolve(); } } : {}) },
    isPhone: () => false,
    go: (id) => calls.go.push(id),
    debugPick: (id) => calls.pick.push(id),
  };
  const ctx = { window: {}, document: w.document, MutationObserver: class { observe() {} }, queueMicrotask, setTimeout, Promise, console };
  ctx.window = ctx;
  ctx.UI = UI;
  // The Power plugin's Wake: it never heard how to wake one (false), as its handler answers.
  ctx.TdPlugin = Object.assign((id) => ({ call: (op, args) => { calls.wake.push([id, op, args.id]); return Promise.resolve({ ok: true, value: false }); } }), { places: {} });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'ui-pairbar.js'), 'utf8'), ctx);
  const state = {
    name: 'nitro',
    peers: [{ id: 'mac', name: 'Mac', selected: true }, { id: 'pc', name: 'PC' }],
    plugins: {
      list: [
        { id: 'clipboard', name: 'Clipboard', places: ['clipboard'], pair: { mode: 'both' } },
        { id: 'apps', name: 'Apps', places: ['apps'], pair: { mode: 'both' } },
        { id: 'share-screen', name: 'Share screen', places: ['pc-mac'], pair: { mode: 'with', with: 'receive-screen' } },
        { id: 'receive-screen', name: 'Receive screen', places: ['mac-pc'], pair: { mode: 'with', with: 'share-screen' } },
        { id: 'ping', name: 'Ping', page: {}, places: [], pair: { mode: 'both' } },
        ...extra,
      ],
      pairs: { devices: [
        { id: 'mac', name: 'Mac', os: 'mac', online: true, plugins: { clipboard: st(), apps: st(), 'share-screen': st({ mode: 'with' }), ping: st({ there: 'off', ok: false, fix: 'askThere' }) } },
        { id: 'pc', name: 'PC', os: 'win', online: true, plugins: { clipboard: st({ there: 'off', ok: false, fix: 'askThere' }), apps: st({ there: 'missing', ok: false, fix: 'updateThere' }), 'share-screen': st({ mode: 'with', there: 'off', ok: false, fix: 'askThere' }), ping: st() } },
        { id: 'ph', name: 'Pixel', os: 'android', online: false, plugins: { clipboard: st({ there: 'offline', ok: false, fix: 'connect' }) } },
      ] },
    },
  };
  return { w, calls, state, render: (s) => ctx.PairBar.render(s) };
}

async function main() {
  // A page for every device: who it works with, and each one it doesn't, with Ask.
  const a = run();
  a.w.open('clipboard');
  a.render(a.state);
  assert.deepStrictEqual(lines(a.w.pages.clipboard), ['ok Clipboard works with Mac', '! Clipboard is off on PC [Ask PC to turn it on]'], 'the off-line phone isn’t counted');
  const head = a.w.pages.clipboard.querySelector(':scope > .pair-head');
  head.children[1].children[1].click();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepStrictEqual(a.calls.perm.map((x) => [x.request.to, x.request.what, x.request.args.plugin]), [['pc', 'plugin.on', 'clipboard']], 'perm.ask plugin.on to that device');
  assert.match(a.calls.perm[0].request.why, /Clipboard with nitro/, 'its reason names this computer');
  assert.deepStrictEqual(lines(a.w.pages.clipboard)[1], '! Clipboard is off on PC [Asked]', 'asked: the button says so');

  // A page about the selected device: works with the Mac; with the PC selected, what's wrong there.
  a.w.open('apps');
  a.render(a.state);
  assert.deepStrictEqual(lines(a.w.pages.apps), ['ok Apps works with Mac']);
  const pcSel = { ...a.state, peers: [{ id: 'mac', name: 'Mac' }, { id: 'pc', name: 'PC', selected: true }] };
  a.render(pcSel);
  assert.deepStrictEqual(lines(a.w.pages.apps), ['! PC doesn’t have Apps: update TwinDesk there'], 'not there: update it (no button)');
  // Share screen needs Receive screen there: named, and asked for.
  a.w.open('pc-mac');
  a.render(pcSel);
  assert.deepStrictEqual(lines(a.w.pages['pc-mac']), ['! Receive screen is off on PC [Ask PC to turn it on]']);
  a.w.pages['pc-mac'].querySelector(':scope > .pair-head').children[0].children[1].click();
  await new Promise((r) => setTimeout(r, 5));
  assert.strictEqual(a.calls.perm[1].request.args.plugin, 'receive-screen', 'the plugin needed there');
  // The sidebar: Apps and Share screen marked for the PC; Clipboard too (off there); Cursor not (no plugin).
  assert.ok(a.w.navItems.apps.classList.contains('pair-warn') && a.w.navItems['pc-mac'].classList.contains('pair-warn') && a.w.navItems.clipboard.classList.contains('pair-warn'));
  assert.strictEqual(a.w.navItems.apps.dataset.pairWarn, 'Apps', 'its reason in the tooltip');
  assert.ok(!a.w.navItems.cursor.classList.contains('pair-warn'));
  // A page of no plugin that needs another device: nothing.
  a.w.open('cursor');
  a.render(a.state);
  assert.deepStrictEqual(lines(a.w.pages.cursor), []);
  // A plugin's own page: every device.
  a.w.open('plugin-ping');
  a.render(a.state);
  assert.deepStrictEqual(lines(a.w.pages['plugin-ping']), ['ok Ping works with PC', '! Ping is off on Mac [Ask Mac to turn it on]']);

  // Off here: Turn on; failed there; a phone off-line; no Ask without permAct (one-to-one).
  const b = run({ permAct: false });
  b.state.plugins.pairs.devices[0].plugins.apps = st({ here: 'off', ok: false, fix: 'turnOnHere' });
  b.w.open('apps');
  b.render(b.state);
  assert.deepStrictEqual(lines(b.w.pages.apps), ['! Apps is off on this computer [Turn on]']);
  b.w.pages.apps.querySelector(':scope > .pair-head').children[0].children[1].click();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(b.calls.plugin)), [{ do: 'set', id: 'apps', on: true }], 'Turn on: on here'); // made in the window's context
  b.state.plugins.pairs.devices[0].plugins.apps = st({ there: 'error', ok: false, fix: 'checkThere' });
  b.render(b.state);
  assert.deepStrictEqual(lines(b.w.pages.apps), ['! Apps failed to start on Mac']);
  b.w.open('clipboard');
  b.render({ ...b.state, peers: [] });
  assert.deepStrictEqual(lines(b.w.pages.clipboard), ['ok Clipboard works with Mac', '! Clipboard is off on PC'], 'one-to-one: no Ask, the reason only');
  const phoneSel = { ...b.state, peers: [{ id: 'ph', name: 'Pixel', selected: true }] };
  b.w.open('apps');
  b.render(phoneSel);
  assert.deepStrictEqual(lines(b.w.pages.apps), [], 'a phone selected: Apps isn’t for phones (no status)');
  assert.ok(!b.w.navItems.clipboard.classList.contains('pair-warn'), 'off-line only: not marked');
  // The fixes that need another plugin: Update and Show its log (Debug on that device), Wake (Power), Connect.
  const c = run({ extra: [{ id: 'debug', name: 'Debug', running: true }, { id: 'power', name: 'Power', running: true }] });
  c.w.open('apps');
  const pcSel2 = { ...c.state, peers: [{ id: 'mac', name: 'Mac' }, { id: 'pc', name: 'PC', selected: true }] };
  c.render(pcSel2);
  assert.deepStrictEqual(lines(c.w.pages.apps), ['! PC doesn’t have Apps: update TwinDesk there [Update it from Debug]']);
  c.w.pages.apps.querySelector(':scope > .pair-head').children[0].children[1].click();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepStrictEqual([c.calls.go, c.calls.pick], [['debug'], ['pc']], 'Debug, on that device');
  c.state.plugins.pairs.devices[1].plugins.apps = st({ there: 'error', ok: false, fix: 'checkThere' });
  c.render(pcSel2);
  assert.deepStrictEqual(lines(c.w.pages.apps), ['! Apps failed to start on PC [Show its log]']);
  // A computer off-line, selected: Wake; it never said how: the line says so, no button.
  c.state.plugins.pairs.devices[1] = { ...c.state.plugins.pairs.devices[1], online: false, plugins: { ...c.state.plugins.pairs.devices[1].plugins, apps: st({ there: 'offline', ok: false, fix: 'wake' }) } };
  c.render(pcSel2);
  assert.deepStrictEqual(lines(c.w.pages.apps), ['! PC isn’t connected [Wake PC]']);
  c.w.pages.apps.querySelector(':scope > .pair-head').children[0].children[1].click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepStrictEqual(c.calls.wake, [['power', 'wake', 'pc']], 'the Power plugin’s Wake, for that device');
  assert.deepStrictEqual(lines(c.w.pages.apps), ['! PC isn’t connected, and never said how to wake it']);
  // A phone off-line but nearby: Connect; not nearby: only its app can.
  c.w.open('clipboard');
  c.state.plugins.pairs.devices[2].plugins.clipboard = st({ there: 'offline', ok: false, fix: 'connect' });
  const phone = { ...c.state, phone: { nearby: [{ id: 'ph', name: 'Pixel' }] }, peers: [{ id: 'ph', name: 'Pixel', selected: true }] };
  c.w.open('apps');
  c.state.plugins.list.find((p) => p.id === 'apps').places.push('apps');
  c.state.plugins.pairs.devices[2].plugins.apps = st({ there: 'offline', ok: false, fix: 'connect' });
  c.render(phone);
  assert.deepStrictEqual(lines(c.w.pages.apps), ['! Pixel isn’t connected: open TwinDesk on it [Connect]']);
  c.w.pages.apps.querySelector(':scope > .pair-head').children[0].children[1].click();
  assert.deepStrictEqual(c.calls.connect, ['ph'], 'connected here');
  c.render({ ...phone, phone: { nearby: [] } });
  assert.deepStrictEqual(lines(c.w.pages.apps), ['! Pixel isn’t connected: open TwinDesk on it'], 'not nearby: only its app can');

  // Every window loads it and calls it with every state, once its sidebar is drawn.
  const root = path.join(__dirname, '..', '..');
  for (const [html, js] of [['linux/app.html', 'linux/app.js'], ['linux/mesh/app.html', 'linux/mesh/app.js'], ['windows/app.html', 'windows/app.js'], ['windows/mesh/app.html', 'windows/mesh/app.js'], ['mac/control.html', 'mac/ui-start.js'], ['mac/mesh/control.html', 'mac/mesh/ui-start.js']]) {
    const h = fs.readFileSync(path.join(root, html), 'utf8');
    assert.ok(h.includes('<script src="../shared/ui-pairbar.js"></script>') && h.includes('<link rel="stylesheet" href="../shared/ui-pairbar.css">'), `${html} loads it`);
    assert.ok(/function render\(s\) \{\n    if \(window\.PairBar\) queueMicrotask\(\(\) => PairBar\.render\(s\)\);/.test(fs.readFileSync(path.join(root, js), 'utf8')), `${js} calls it`);
  }
  console.log('ui-pairbar: ok');
}

main().catch((e) => { console.error(e); process.exit(1); });
