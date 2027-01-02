// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Manual "Use USB" button on an Android phone's Overview (shared/ui-device-android.js),
// wired to phone.connected.cable and connectUsb across Mac, Windows and Linux (classic + Multi-device).
'use strict';

const assert = require('assert');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '../..');

// 1. Minimal DOM + UI harness to run shared/ui-device-parts.js and shared/ui-device-android.js.
function loadAndroidOverview({ connectUsb } = {}) {
  class El {
    constructor(tag, opts = {}, kids = []) {
      this.tag = tag;
      this.attrs = {};
      this.children = [];
      this.childNodes = [];
      this.classList = new Set();
      this.classList.add = (...cs) => cs.forEach((c) => c && Set.prototype.add.call(this.classList, c));
      this.classList.remove = (...cs) => cs.forEach((c) => Set.prototype.delete.call(this.classList, c));
      this.classList.toggle = (c, f) => { const on = f === undefined ? !this.classList.has(c) : !!f; on ? this.classList.add(c) : this.classList.remove(c); return on; };
      this.classList.contains = (c) => this.classList.has(c);
      this.hidden = !!opts.hidden;
      this.disabled = !!opts.disabled;
      this.title = opts.title || '';
      this.style = { setProperty() {}, removeProperty() {} };
      if (opts.class) String(opts.class).split(/\s+/).forEach((c) => this.classList.add(c));
      if (opts.attrs) Object.assign(this.attrs, opts.attrs);
      if (opts.text !== undefined) this.append(String(opts.text));
      this.append(...kids.filter(Boolean));
    }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return this.attrs[k]; }
    append(...nodes) {
      for (const n of nodes) {
        if (!n && n !== '') continue;
        const node = typeof n === 'string' ? { nodeType: 3, nodeValue: n } : n;
        this.childNodes.push(node);
        if (node.nodeType !== 3) this.children.push(node);
      }
    }
    prepend(n) {
      const node = typeof n === 'string' ? { nodeType: 3, nodeValue: n } : n;
      this.childNodes.unshift(node);
      if (node.nodeType !== 3) this.children.unshift(node);
    }
    replaceChildren(...nodes) { this.childNodes = []; this.children = []; this.append(...nodes); }
    querySelector(sel) {
      if (sel === 'h1 span' || sel === '.page-head p' || sel === '.controls') return new El('div');
      return null;
    }
    querySelectorAll() { return []; }
    click() { if (!this.disabled && this.onclick) this.onclick(); }
    get textContent() { return this.childNodes.map((n) => (n.nodeType === 3 ? n.nodeValue : n.textContent)).join(''); }
    set textContent(v) { this.replaceChildren(String(v)); }
  }

  let tabDef = null;
  let now = 10000;
  const timers = [];
  const api = {
    connectUsb,
    netWifi: () => {},
    phoneScreen: () => {},
    disconnectPhone: () => {},
    deviceDo: () => {},
    chooseSendFiles: () => {},
  };
  const UI = {
    api,
    state: null,
    tabs: [],
    el: (tag, opts, kids) => new El(tag, opts, kids),
    lineIcon: () => new El('span'),
    icon: () => new El('span'),
    glassIcon: () => {},
    fact: () => new El('div'),
    note: () => Object.assign(new El('div'), { set() {} }),
    card: () => new El('div'),
    row: () => new El('div'),
    slider: () => Object.assign(new El('div'), { set() {} }),
    segmented: () => ({ el: new El('div'), set() {} }),
    select: () => ({ el: new El('div'), set() {} }),
    button: (text, onclick) => { const b = new El('button', { text }); b.onclick = onclick; return b; },
    peer: (s) => ({ name: (s.peer && s.peer.name) || 'Pixel' }),
    ago: () => 'now',
    go: () => {},
    baseOf: (d) => d.variantOf || d.id,
    tab: (def) => { tabDef = def; UI.tabs.push(def); },
  };
  const ctx = {
    UI,
    I18n: { t: (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => (v && v[k] !== undefined ? String(v[k]) : '')) },
    document: { createElementNS: (_ns, tag) => new El(tag), querySelectorAll: () => [] },
    window: { I18n: null, matchMedia: () => ({ matches: false, addEventListener() {} }) },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    ResizeObserver: class { observe() {} },
    Date: { now: () => now },
    setTimeout: (fn, ms) => { const t = { fn, at: now + ms, cleared: false }; timers.push(t); return t; },
    clearTimeout: (t) => { if (t) t.cleared = true; },
  };
  ctx.window.I18n = ctx.I18n;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'shared/ui-device-parts.js'), 'utf8'), ctx, { filename: 'shared/ui-device-parts.js' });
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'shared/ui-device-android.js'), 'utf8'), ctx, { filename: 'shared/ui-device-android.js' });

  const body = new El('div');
  const page = new El('div');
  const update = tabDef.build(body, page);
  const hero = body.children.find((c) => c.classList.has('dv-hero'));
  const actions = hero.children[1].children.find((c) => c.classList.has('dv-actions'));
  const findBtn = (label) => actions.children.find((b) => b.textContent === label);
  const push = (s) => { UI.state = s; update(s); };
  const advance = (ms) => {
    now += ms;
    for (const t of [...timers]) {
      if (!t.cleared && t.at <= now) { t.cleared = true; t.fn(); }
    }
  };
  return { push, findBtn, actions, advance };
}

// Button visibility and click behavior.
const calls = [];
const h = loadAndroidOverview({ connectUsb: (id) => calls.push(id) });
const baseState = (connected) => ({
  phone: { connected, info: {}, bridge: { state: 'ready' }, ctl: { can: {} }, qs: null, top: [] },
  net: { transport: 'wifi', why: [] },
});

// Not on a cable: hidden.
h.push(baseState({ id: 'a1', name: 'Pixel', os: 'android', usb: false, cable: false }));
const usbBtn = h.findBtn('Use USB');
assert.ok(usbBtn, 'Use USB button exists on Android Overview');
assert.strictEqual(usbBtn.hidden, true, 'hidden when not plugged into a cable');

// On the cable and already wired: hidden.
h.push(baseState({ id: 'a1', name: 'Pixel', os: 'android', usb: true, cable: true }));
assert.strictEqual(usbBtn.hidden, true, 'hidden when already connected over USB');

// Non-Android: hidden even if cable is true.
h.push(baseState({ id: 'i1', name: 'iPhone', os: 'ios', usb: false, cable: true }));
assert.strictEqual(usbBtn.hidden, true, 'hidden for non-Android devices');

// Android on Wi-Fi while plugged into a cable: shown and clickable.
h.push(baseState({ id: 'a1', name: 'Pixel', os: 'android', usb: false, cable: true }));
assert.strictEqual(usbBtn.hidden, false, 'shown when plugged in and not over USB');
assert.strictEqual(usbBtn.disabled, false, 'enabled before click');
assert.strictEqual(usbBtn.textContent, 'Use USB');

usbBtn.click();
assert.deepStrictEqual(calls, ['a1'], 'clicking Use USB calls api.connectUsb with the connected device id');
assert.strictEqual(usbBtn.disabled, true, 'disabled while switching');
assert.strictEqual(usbBtn.textContent, 'Connecting…');
usbBtn.click();
assert.deepStrictEqual(calls, ['a1'], 'second click while switching is ignored');

// Switching to a different phone clears the busy state.
h.push(baseState({ id: 'a2', name: 'Galaxy', os: 'android', usb: false, cable: true }));
assert.strictEqual(usbBtn.disabled, false, 'busy state resets when the connected phone changes');
assert.strictEqual(usbBtn.textContent, 'Use USB');

// Timeout re-enables the button if the phone is still off USB.
usbBtn.click();
assert.deepStrictEqual(calls, ['a1', 'a2']);
assert.strictEqual(usbBtn.disabled, true);
h.advance(8000);
assert.strictEqual(usbBtn.disabled, false, 're-enabled after timeout');
assert.strictEqual(usbBtn.textContent, 'Use USB');

// Switching onto USB hides and clears busy state.
usbBtn.click();
h.push(baseState({ id: 'a2', name: 'Galaxy', os: 'android', usb: true, cable: true }));
assert.strictEqual(usbBtn.hidden, true);
h.push(baseState({ id: 'a2', name: 'Galaxy', os: 'android', usb: false, cable: true }));
assert.strictEqual(usbBtn.disabled, false, 'busy state cleared after session became wired');
assert.strictEqual(usbBtn.textContent, 'Use USB');

// Without api.connectUsb: stays hidden.
const noApi = loadAndroidOverview({});
noApi.push(baseState({ id: 'a1', name: 'Pixel', os: 'android', usb: false, cable: true }));
assert.strictEqual(noApi.findBtn('Use USB').hidden, true, 'hidden when api.connectUsb is unavailable');

// 2. Phone (classic) and PhoneSet (mesh) expose connected.cable and forward connectUsb to wired.toCable.
const fakeWired = (serialFor) => {
  const invited = [];
  return {
    byDevice: new Map(),
    invited,
    cableSerial: (id) => serialFor(id),
    toCable: (id) => { const s = serialFor(id); if (!s) return false; invited.push(id); return true; },
  };
};

for (const plat of ['mac', 'windows', 'linux']) {
  const { Phone } = require(path.join(ROOT, plat, 'phone.js'));
  const current = { deviceId: 'a1', name: 'Pixel', os: 'android', rttMs: 5, ice: null };
  const server = Object.assign(new EventEmitter(), { current });
  const ph = new Phone({ server, raw: { phoneHolds: () => false }, discovery: { list: () => [] }, pairing: { list: () => [] } });
  const w = fakeWired((id) => (id === 'a1' ? 'SER1' : null));
  ph.wired = w;
  assert.strictEqual(ph.view.connected.cable, true, `${plat}/phone.js reports cable: true`);
  assert.strictEqual(ph.connectUsb('a1'), true, `${plat}/phone.js connectUsb invites matching Android phone`);
  assert.strictEqual(ph.connectUsb('other'), false, `${plat}/phone.js connectUsb refuses mismatched id`);
  assert.deepStrictEqual(w.invited, ['a1']);
  server.current = { deviceId: 'i1', name: 'iPhone', os: 'ios', rttMs: 5, ice: null };
  assert.strictEqual(ph.view.connected.cable, false, `${plat}/phone.js cable is false for iOS`);
  assert.strictEqual(ph.connectUsb('i1'), false, `${plat}/phone.js connectUsb refuses iOS`);

  // Multi-device PhoneSet.
  const { PhoneSet } = require(path.join(ROOT, plat, 'mesh', 'phones.js'));
  const meshLink = new EventEmitter();
  let curMesh = { deviceId: 'a1', name: 'Pixel', os: 'android', rttMs: 5, ice: null };
  meshLink.scoped = () => Object.defineProperty(Object.assign(new EventEmitter(), { id: null, bind(id) { this.id = id; } }), 'current', { get: () => curMesh });
  const mw = fakeWired((id) => (id === 'a1' ? 'SER1' : null));
  const set = new PhoneSet({
    hub: { selectedId: null },
    link: meshLink,
    raw: {},
    discovery: { list: () => [], get: () => null },
    pairing: { list: () => [] },
    wired: mw,
    make: () => ({ phone: Object.assign(new EventEmitter(), { view: { info: null, adb: {}, apps: 0, assets: 0, bridge: null } }), bridge: { state: 'off', via: '' }, views: {} }),
  });
  meshLink.emit('client', curMesh);
  assert.strictEqual(set.view.connected.cable, true, `${plat}/mesh/phones.js reports cable: true`);
  assert.strictEqual(set.connectUsb('a1'), true, `${plat}/mesh/phones.js connectUsb invites Android phone`);
  assert.strictEqual(set.connectUsb('missing'), false, `${plat}/mesh/phones.js connectUsb refuses unknown phone`);
  assert.deepStrictEqual(mw.invited, ['a1']);
  curMesh = { deviceId: 'i1', name: 'iPhone', os: 'ios', rttMs: 5, ice: null };
  assert.strictEqual(set.view.connected.cable, false, `${plat}/mesh/phones.js cable is false for iOS`);
  assert.strictEqual(set.connectUsb('a1'), false, `${plat}/mesh/phones.js connectUsb refuses non-Android`);
}

// 3. wired._poll emits 'change' when a new USB serial is plugged in.
async function checkWiredChange() {
  for (const rel of ['mac/wired.js', 'windows/wired.js', 'linux/wired.js', 'mac/mesh/wired.js', 'windows/mesh/wired.js', 'linux/mesh/wired.js']) {
    const { Wired } = require(path.join(ROOT, rel));
    const adb = {
      available: true,
      devices: async () => [{ serial: 'SER1', state: 'device' }],
      shell: async () => ({ code: 0, out: '' }), // no package: stops _invite early
      run: async () => ({ code: 0, out: '' }),
    };
    const peer = new EventEmitter();
    peer.all = () => [{ os: 'android' }];
    const w = new Wired({ adb, raw: { current: { os: 'android', deviceId: 'a1', address: '192.168.1.5', transport: 'wifi' }, port: 47800 }, peer, getId: () => 'pc', getName: () => 'PC' });
    w.turn = { start: async () => {}, stop: () => {}, ice: () => ({ iceServers: [{ urls: 'turn:127.0.0.1:47802?transport=tcp' }] }) };
    let changes = 0;
    w.on('change', () => { changes++; });
    try {
      await w._poll();
      assert.ok(changes >= 1, `${rel} emits change when a new USB device is plugged in`);
    } finally {
      w.stop();
    }
  }
}

// 4. Preload and IPC wiring exist in all 6 desktop variants.
for (const [preload, ipc] of [
  ['mac/preload-control.js', 'mac/ipc.js'],
  ['mac/mesh/preload-control.js', 'mac/mesh/ipc.js'],
  ['windows/preload-app.js', 'windows/ipc.js'],
  ['windows/mesh/preload-app.js', 'windows/mesh/ipc.js'],
  ['linux/preload-app.js', 'linux/ipc.js'],
  ['linux/mesh/preload-app.js', 'linux/mesh/ipc.js'],
]) {
  assert.ok(/connectUsb/.test(fs.readFileSync(path.join(ROOT, preload), 'utf8')), `${preload} exposes connectUsb`);
  assert.ok(/connectUsb/.test(fs.readFileSync(path.join(ROOT, ipc), 'utf8')), `${ipc} handles connectUsb`);
}

checkWiredChange().then(() => {
  console.log('device-android-usb: ok');
}, (e) => {
  console.error(e);
  process.exit(1);
});
