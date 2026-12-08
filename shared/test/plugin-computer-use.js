// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The computer-use plugin (shared/plugins/computer-use) on a fake screen of two displays, asked from
// another device through the mesh, and the screen's pure parts (shared/plugin-screen.js). The screen
// capability is only for plugins that come with TwinDesk. Run with: node shared/test/plugin-computer-use.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const M = require('../plugin-model.js');
const { PluginHost } = require('../plugin-host.js');
const { gridDiff, toPixels, union } = require('../plugin-screen.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'td-cu-'));
const BUNDLED = path.join(__dirname, '..', 'plugins');
const tick = () => new Promise((r) => setTimeout(r, 5));

// ---- plugin-screen's arithmetic ----
assert.deepStrictEqual(union([{ bounds: { x: -1280, y: 0, width: 1280, height: 1024 } }, { bounds: { x: 0, y: -100, width: 1920, height: 1080 } }]), { x: -1280, y: -100, width: 3200, height: 1124 }, 'negative origins');
assert.deepStrictEqual(toPixels({ x: 100, y: 50, width: 200, height: 100 }, { x: 0, y: 0, width: 1000, height: 500 }, { width: 2000, height: 1000 }), { x: 200, y: 100, width: 400, height: 200 }, 'points to pixels at 2×');
assert.deepStrictEqual(toPixels({ x: -1180, y: 0, width: 100, height: 100 }, { x: -1280, y: 0, width: 1280, height: 1024 }, { width: 1280, height: 1024 }), { x: 100, y: 0, width: 100, height: 100 });
{
  const w = 8, h = 8;
  const a = Buffer.alloc(w * h * 4), b = Buffer.alloc(w * h * 4);
  assert.deepStrictEqual(gridDiff(a, b, w, h, 2, { width: 80, height: 80 }), { changed: 0, cells: [] });
  for (let y = 4; y < 8; y++) for (let x = 4; x < 8; x++) b[(y * w + x) * 4] = 200; // bottom right
  assert.deepStrictEqual(gridDiff(a, b, w, h, 2, { width: 80, height: 80 }), { changed: 0.25, cells: [{ x: 40, y: 40, width: 40, height: 40 }] });
}

// ---- a fake screen: display 0 at 1920×1080 (1×), display 1 to its right at 1280×800 points (2×) ----
function fakeScreen() {
  const list = [
    { index: 0, id: 10, primary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scale: 1, pixels: { width: 1920, height: 1080 } },
    { index: 1, id: 11, primary: false, bounds: { x: 1920, y: 0, width: 1280, height: 800 }, scale: 2, pixels: { width: 2560, height: 1600 } },
  ];
  const s = { frame: 0, calls: [] };
  s.displays = () => list.map((d) => JSON.parse(JSON.stringify(d)));
  s.capture = async ({ display, rect, maxSide, format }) => {
    s.calls.push({ display, rect, maxSide, format });
    const d = list[Number.isInteger(display) ? display : 0];
    const bounds = rect || d.bounds;
    let w = Math.round(bounds.width * d.scale), h = Math.round(bounds.height * d.scale);
    if (maxSide && Math.max(w, h) > maxSide) { const k = maxSide / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
    return { bin: Buffer.from(`frame ${s.frame}`), mime: format === 'jpeg' ? 'image/jpeg' : 'image/png', meta: { display: d.index, bounds, taken: d.pixels, width: w, height: h, scale: w / bounds.width, tool: 'fake', at: Date.now() } };
  };
  // OCR of display 0 (1920×1080 at 1×, the picture as taken): a menu line and a button's label.
  s.ocrReads = [];
  s.ocr = {
    available: () => s.noOcr || '',
    paddleWhy: () => s.noOcr || s.noPaddle || '',
    systemWhy: () => s.noOcr || '',
    info: async () => ({ paddle: !s.noPaddle, gpu: !s.noGpu, gpu_name: s.noGpu ? '' : 'Fake RTX', gpu_mem_mb: s.noGpu ? 0 : s.gpuMem || 4096, device: s.noGpu ? 'cpu' : 'gpu:0' }),
    read: async (png, o = {}) => { s.ocrReads.push({ n: png.length, engine: o.engine, device: o.device }); return ({ language: 'es', lines: [
      { text: 'Archivo Editar Ver', x: 10, y: 20, w: 200, h: 16, words: [{ text: 'Archivo', x: 10, y: 20, w: 60, h: 16 }, { text: 'Editar', x: 80, y: 20, w: 50, h: 16 }, { text: 'Ver', x: 140, y: 20, w: 30, h: 16 }] },
      { text: 'Guardar como…', x: 300, y: 500, w: 120, h: 20, words: [{ text: 'Guardar', x: 300, y: 500, w: 70, h: 20 }, { text: 'como…', x: 375, y: 500, w: 45, h: 20 }] },
      // slanted (PaddleOCR's quadrilateral): its centre isn't its box's
      { text: 'Inclinado', score: 0.97, x: 600, y: 600, w: 100, h: 40, poly: [[600, 630], [690, 600], [700, 610], [610, 640]], words: [] },
    ], engine: o.engine === 'system' ? 'windows' : 'paddleocr', device: o.engine === 'system' ? '' : o.device === 'cpu' || (o.device !== 'gpu' && s.noGpu) ? 'cpu' : 'gpu:0' }); },
  };
  s.idle = () => s.idleS || 0;
  const image = { diff: (x, y) => (x.equals(y) ? { changed: 0, cells: [] } : { changed: 0.1, cells: [{ x: 0, y: 0, width: 64, height: 32 }] }) };
  // The pointer, keys and windows, recorded.
  const did = [];
  const { codesOf } = require('../plugin-input.js');
  const wins = [{ id: '7', title: 'Untitled - Notepad', app: 'notepad.exe', pid: 1, popup: false, bounds: { x: 100, y: 100, width: 800, height: 600 } }];
  const input = {
    can: () => ({ pointer: true, keys: true, type: true, why: s.busy || '' }),
    click: async (x, y, o) => { if (s.busy) throw new Error(s.busy); did.push(['click', Math.round(x), Math.round(y), o.button, o.count]); },
    move: (x, y) => did.push(['move', Math.round(x), Math.round(y)]),
    drag: async (x0, y0, x1, y1) => did.push(['drag', x0, y0, x1, y1]),
    wheel: (dx, dy) => did.push(['wheel', dx, dy]),
    keys: async (k) => { const c = codesOf(k); if (!c) throw new Error('keys'); did.push(['keys', c]); },
    type: (t) => did.push(['type', t]),
    releaseAll: () => did.push(['releaseAll']),
  };
  const windows = {
    can: () => ({ list: true, place: true, why: '' }),
    list: async () => wins.map((w) => JSON.parse(JSON.stringify(w))),
    front: async () => (wins[0] ? { id: wins[0].id, title: wins[0].title, app: wins[0].app } : null),
    focus: (id) => did.push(['focus', id]),
    place: (id, r) => { const w = wins.find((x) => x.id === id); Object.assign(w.bounds, { x: r.x, y: r.y }, r.width ? { width: r.width, height: r.height } : {}); did.push(['place', id, r]); },
    close: (id) => did.push(['close', id]),
    launch: async (n) => { did.push(['launch', n]); return { started: n }; },
  };
  // UI Automation of Notepad (window 7): its tabs, the + (new tab) and the document.
  const tree = [
    { rid: '42.7', role: 'Window', name: 'Untitled - Notepad', actions: [], parent: -1, depth: 0, bounds: { x: 100, y: 100, width: 800, height: 600 }, enabled: true },
    { rid: '42.7.1', role: 'Tab', name: '', actions: [], parent: 0, depth: 1, bounds: { x: 110, y: 105, width: 600, height: 30 }, enabled: true },
    { rid: '42.7.2', role: 'TabItem', name: 'readme.txt', actions: ['select'], selected: true, parent: 1, depth: 2, bounds: { x: 112, y: 106, width: 120, height: 28 }, enabled: true },
    { rid: '42.7.3', role: 'Button', name: 'Agregar nueva pestaña', automation_id: 'AddButton', actions: ['invoke', 'focus'], parent: 1, depth: 2, bounds: { x: 240, y: 106, width: 30, height: 28 }, enabled: true },
    { rid: '42.7.4', role: 'Document', name: 'Editor de texto', actions: ['set_value', 'focus'], value: 'hello', parent: 0, depth: 1, bounds: { x: 110, y: 160, width: 780, height: 520 }, enabled: true },
    { rid: '42.7.5', role: 'Pane', name: '', actions: [], parent: 0, depth: 1, bounds: { x: 0, y: 0, width: 0, height: 0 }, enabled: true },
  ];
  const ui = {
    can: () => ({ tree: true, act: !s.busy, why: s.busy || '' }),
    tree: async (wid) => ({ window_id: String(wid || '7'), elements: tree.map((e) => JSON.parse(JSON.stringify(e))), truncated: false }),
    at: async (x, y) => {
      const hit = tree.slice().reverse().find((e) => e.bounds.width && x >= e.bounds.x && y >= e.bounds.y && x < e.bounds.x + e.bounds.width && y < e.bounds.y + e.bounds.height);
      return { element: hit ? JSON.parse(JSON.stringify(hit)) : null, path: [] };
    },
    status: async () => ({ enabled: true }),
    act: async (rid, action, value) => { if (s.busy) throw new Error(s.busy); did.push(['act', rid, action, value]); const e = tree.find((x) => x.rid === rid); if (action === 'set_value') e.value = value; return { element: JSON.parse(JSON.stringify(e)) }; },
  };
  return { screen: s, image, input, windows, ui, did, wins, tree };
}

function fakeMesh() {
  const nodes = new Map();
  const node = (id) => {
    const n = { id, handlers: new Map(), peer: new Map(), connected: new Set() };
    nodes.set(id, n);
    n.hub = {
      bus: {
        on: (t, fn) => { if (!n.handlers.has(t)) n.handlers.set(t, []); n.handlers.get(t).push(fn); },
        onPeer: (e, fn) => { if (!n.peer.has(e)) n.peer.set(e, []); n.peer.get(e).push(fn); },
        send: (to, m) => {
          if (!n.connected.has(to)) return false;
          const j = JSON.stringify(m);
          setImmediate(() => { for (const fn of nodes.get(to).handlers.get(m.t) || []) fn(JSON.parse(j), id); });
          return true;
        },
        connectedIds: () => [...n.connected],
      },
      peers: () => [...n.connected].map((x) => ({ id: x, name: x.toUpperCase(), os: 'win' })),
    };
    return n;
  };
  const connect = (a, b) => {
    a.connected.add(b.id); b.connected.add(a.id);
    for (const fn of a.peer.get('welcome') || []) fn(b.id);
    for (const fn of b.peer.get('welcome') || []) fn(a.id);
  };
  return { node, connect };
}

(async () => {
  try {
    const net = fakeMesh();
    const a = net.node('a'), b = net.node('b');
    const fake = fakeScreen();
    const mk = (name, sys, services) => {
      const dir = path.join(tmp, name);
      fs.mkdirSync(dir, { recursive: true });
      return new PluginHost({ system: sys, version: '3.3.3', bundledDir: BUNDLED, userDir: path.join(dir, 'plugins'), dataDir: dir, services, push: () => {}, log: () => {} });
    };
    const A = mk('A', 'linux', {});
    const B = mk('B', 'win', { screen: fake.screen, image: fake.image, input: fake.input, windows: fake.windows, ui: fake.ui });
    for (const [H, n] of [[A, a], [B, b]]) { H.start(); H.attach({ hub: n.hub }); }
    const v = B.view().list.find((p) => p.id === 'computer-use');
    assert.ok(v && v.ok, 'bundled, fits Windows');
    assert.strictEqual(v.on, false, 'off until switched on');
    assert.ok(v.granted.includes('screen'));
    for (const H of [A, B]) await H.act({ do: 'set', id: 'computer-use', on: true });
    net.connect(a, b);
    await tick();

    // Not without B's permission.
    const no = await A.tool('computer-use', 'observe', 'B', {});
    assert.strictEqual(no.code, 403);
    await B.act({ do: 'grant', id: 'computer-use', device: 'a', on: true });

    // observe display 1 at max 1000: 2560×1600 taken, 1000×625 sent, 1.28 points per pixel.
    const o = await A.tool('computer-use', 'observe', 'B', { display: 1, max_side: 1000 });
    assert.strictEqual(o.code, 200, JSON.stringify(o.body));
    assert.strictEqual(o.body.mime, 'image/png');
    assert.strictEqual(Buffer.from(o.body.bin, 'base64').toString(), 'frame 0');
    const snap = o.body.data;
    assert.deepStrictEqual(snap.image, { width: 1000, height: 625 });
    assert.deepStrictEqual(snap.covers, { x: 1920, y: 0, width: 1280, height: 800, space: 'desktop points' });
    assert.strictEqual(snap.desktop_points_per_pixel, 1.28);
    assert.strictEqual(fake.screen.calls.pop().maxSide, 1000);

    // resolve_point: the picture's centre is the display's centre; normalized the same.
    const r = await A.tool('computer-use', 'resolve_point', 'B', { snapshot_id: snap.snapshot_id, x: 500, y: 312.5 });
    assert.deepStrictEqual(r.body.data.desktop, { x: 2560, y: 400, space: 'desktop points' });
    assert.strictEqual(r.body.data.display, 1);
    assert.deepStrictEqual(r.body.data.display_pixel, { x: 1280, y: 800 }, 'physical pixels at 2×');
    const rn = await A.tool('computer-use', 'resolve_point', 'B', { snapshot_id: snap.snapshot_id, x: 500, y: 500, space: 'normalized' });
    assert.deepStrictEqual(rn.body.data.desktop, { x: 2560, y: 400, space: 'desktop points' });

    // inspect_region: pixels 100,100 + 200×100 of that picture = points 2048,128 + 256×128, taken again.
    const ir = await A.tool('computer-use', 'inspect_region', 'B', { snapshot_id: snap.snapshot_id, x: 100, y: 100, width: 200, height: 100 });
    assert.strictEqual(ir.code, 200, JSON.stringify(ir.body));
    assert.deepStrictEqual(fake.screen.calls.pop().rect, { x: 2048, y: 128, width: 256, height: 128 });
    assert.deepStrictEqual(ir.body.data.covers, { x: 2048, y: 128, width: 256, height: 128, space: 'desktop points' });
    assert.notStrictEqual(ir.body.data.snapshot_id, snap.snapshot_id, 'a new snapshot');
    const bad = await A.tool('computer-use', 'inspect_region', 'B', { snapshot_id: 'nope', x: 0, y: 0, width: 1, height: 1 });
    assert.strictEqual(bad.code, 502);
    assert.match(bad.body.error, /no snapshot nope/);

    // wait_for change: the third picture differs.
    setTimeout(() => { fake.screen.frame = 1; }, 400);
    const w = await A.tool('computer-use', 'wait_for', 'B', { until: 'change', timeout_ms: 5000 });
    assert.strictEqual(w.body.data.ok, true);
    assert.deepStrictEqual(w.body.data.regions, [{ x: 0, y: 0, width: Math.round(64 / (512 / 1920)), height: Math.round(32 / (512 / 1920)) }], 'in desktop points');
    const ws = await A.tool('computer-use', 'wait_for', 'B', { until: 'stable', stable_ms: 300, timeout_ms: 5000 });
    assert.strictEqual(ws.body.data.ok, true);
    const wt = await A.tool('computer-use', 'wait_for', 'B', { until: 'change', timeout_ms: 400 });
    assert.deepStrictEqual([wt.body.data.ok, wt.body.data.why], [false, 'timeout']);

    // Acting: a click at the centre of display 1's snapshot lands at 2560,400; a stale one is refused.
    const t = (op, args) => A.tool('computer-use', op, 'B', args);
    const o2 = await t('observe', { display: 1, max_side: 1000 });
    const sid = o2.body.data.snapshot_id;
    assert.strictEqual((await t('click', { snapshot_id: sid, x: 500, y: 312.5, count: 2 })).code, 200);
    assert.deepStrictEqual(fake.did.pop(), ['click', 2560, 400, 'left', 2]);
    assert.strictEqual((await t('click', { space: 'desktop', x: -1, y: 5000 })).code, 502, 'off every display');
    // window_id: the point must be on that window. Notepad (7) covers 100,100 800×600; a menu over it at 150,150.
    const onIt = await t('click', { space: 'desktop', x: 120, y: 120, window_id: '7' });
    assert.strictEqual(onIt.code, 200);
    assert.deepStrictEqual(onIt.body.data.on, { id: '7', title: 'Untitled - Notepad', app: 'notepad.exe' });
    fake.did.pop();
    fake.wins.unshift({ id: '9', title: 'Discord', app: 'Discord.exe', pid: 2, popup: false, bounds: { x: 0, y: 0, width: 400, height: 400 } });
    const before = fake.did.length;
    const covered = await t('click', { space: 'desktop', x: 120, y: 120, window_id: '7' });
    assert.strictEqual(covered.code, 502);
    assert.match(covered.body.error, /is on “Discord” \(Discord.exe\), not window 7: nothing done/);
    assert.strictEqual(fake.did.length, before, 'not clicked');
    fake.wins.shift();
    await t('click', { space: 'desktop', x: 10, y: 20, button: 'right' });
    assert.deepStrictEqual(fake.did.pop(), ['click', 10, 20, 'right', 1]);
    assert.strictEqual((await t('type_text', { text: 'Hello from nitro' })).code, 200);
    assert.deepStrictEqual(fake.did.pop(), ['type', 'Hello from nitro']);
    await t('press_keys', { keys: 'Ctrl+S' });
    assert.deepStrictEqual(fake.did.pop(), ['keys', ['ControlLeft', 'KeyS']]);
    assert.strictEqual((await t('press_keys', { keys: 'Ctrl+Banana' })).code, 502);
    await t('scroll', { snapshot_id: sid, x: 0, y: 0, dy: 3 });
    assert.deepStrictEqual(fake.did.slice(-2), [['move', 1920, 0], ['wheel', 0, 3]]);
    const realNow = Date.now;
    Date.now = () => realNow() + 121e3; // two minutes on: older than maxAge (120 s)
    try {
      const stale = await t('click', { snapshot_id: sid, x: 1, y: 1 });
      assert.strictEqual(stale.code, 502);
      assert.match(stale.body.error, /observe again before acting/);
    } finally { Date.now = realNow; }

    // Windows: listed with their display, moved to display 2 (left of the primary), centred.
    const wl = (await t('list_windows', {})).body.data.windows;
    assert.deepStrictEqual([wl[0].id, wl[0].display], ['7', 0]);
    const mv = await t('manage_window', { window_id: '7', action: 'move_to_display', display: 1 });
    assert.strictEqual(mv.code, 200, JSON.stringify(mv.body));
    assert.deepStrictEqual(mv.body.data.window.bounds, { x: 1920 + 240, y: 100, width: 800, height: 600 });
    assert.strictEqual(mv.body.data.window.display, 1);
    assert.strictEqual((await t('manage_window', { window_id: '99', action: 'focus' })).code, 502);
    await t('launch_app', { name: 'notepad' });
    assert.deepStrictEqual(fake.did.pop(), ['launch', 'notepad']);

    fake.wins[0].bounds = { x: 100, y: 100, width: 800, height: 600 }; // Notepad back where its controls are
    // Elements: the + found by name (any case, a part of it), clicked at its centre once checked.
    const fe = await t('find_elements', { name: 'nueva pestaña' });
    assert.strictEqual(fe.code, 200, JSON.stringify(fe.body));
    assert.strictEqual(fe.body.data.window.id, '7', 'the window in front');
    assert.strictEqual(fe.body.data.elements.length, 1);
    const plus = fe.body.data.elements[0];
    assert.deepStrictEqual([plus.role, plus.name, plus.automation_id, plus.actions], ['Button', 'Agregar nueva pestaña', 'AddButton', ['invoke', 'focus']]);
    assert.match(plus.in, /Tab/);
    const byRole = (await t('find_elements', { role: 'tabitem' })).body.data.elements;
    assert.deepStrictEqual(byRole.map((e) => [e.name, e.selected]), [['readme.txt', true]]);
    const plain = (await t('find_elements', {})).body.data.elements.map((e) => e.role);
    assert.ok(!plain.includes('Pane') && !plain.includes('Tab'), 'only what does something, or named text');
    const ce = await t('click', { element_id: plus.element_id });
    assert.strictEqual(ce.code, 200, JSON.stringify(ce.body));
    assert.deepStrictEqual(fake.did.pop(), ['click', 255, 120, 'left', 1], 'its centre');
    // invoke without the pointer; set_value; a toggle it can't do.
    assert.strictEqual((await t('invoke', { element_id: plus.element_id })).code, 200);
    assert.deepStrictEqual(fake.did.pop(), ['act', '42.7.3', 'invoke', undefined]);
    const doc = (await t('find_elements', { role: 'Document' })).body.data.elements[0];
    const sv = await t('invoke', { element_id: doc.element_id, action: 'set_value', value: 'Hola' });
    assert.deepStrictEqual(sv.body.data.element.value, 'Hola');
    assert.match((await t('invoke', { element_id: doc.element_id, action: 'toggle' })).body.error, /can’t toggle/);
    // stale: the + moved (something else is at its old centre now) → not clicked.
    fake.tree[3].bounds = { x: 600, y: 106, width: 30, height: 28 };
    const before2 = fake.did.length;
    const st = await t('click', { element_id: plus.element_id });
    assert.strictEqual(st.code, 502);
    assert.match(st.body.error, /find_elements again/);
    assert.strictEqual(fake.did.length, before2);
    fake.tree[3].bounds = { x: 240, y: 106, width: 30, height: 28 };
    assert.match((await t('inspect_element', { element_id: 'u999.1' })).body.error, /no element u999.1/);
    const ins = (await t('inspect_element', { element_id: fe.body.data.elements[0].element_id })).body.data;
    assert.strictEqual(ins.at_its_centre_now.same, true);
    // observe with elements: where each one is in the picture (display 0 at 1920×1080 → 1000 wide: ×0.5208).
    const oe = (await t('observe', { display: 0, max_side: 1000, elements: true })).body.data;
    const p2 = oe.elements.list.find((e) => e.name === 'Agregar nueva pestaña');
    assert.deepStrictEqual(p2.in_picture, { x: Math.round(240 * 1000 / 1920), y: Math.round(106 * 1000 / 1920), width: Math.round(30 * 1000 / 1920), height: Math.round(28 * 1000 / 1920) });

    // Text read from the picture: a word found (accents aside), clicked at its centre on the window it was on.
    const rt = await t('read_text', { display: 0, find: 'EDITAR' });
    assert.strictEqual(rt.code, 200, JSON.stringify(rt.body));
    assert.deepStrictEqual(rt.body.data.lines.map((l) => [l.text, l.bounds]), [['Editar', { x: 80, y: 20, width: 50, height: 16 }]]);
    fake.wins.unshift({ id: '11', title: 'Game', app: 'game.exe', pid: 3, popup: false, bounds: { x: 0, y: 0, width: 600, height: 600 } });
    const rt2 = (await t('read_text', { display: 0, find: 'guardar como' })).body.data.lines[0];
    assert.deepStrictEqual([rt2.text, rt2.window], ['Guardar como…', 'Game']);
    const okc = await t('click', { element_id: rt2.element_id });
    assert.strictEqual(okc.code, 200, JSON.stringify(okc.body));
    assert.deepStrictEqual(fake.did.pop(), ['click', 360, 510, 'left', 1]);
    fake.wins[0].bounds = { x: 900, y: 900, width: 100, height: 100 }; // the window moved: the text isn't on it any more
    const moved = await t('click', { element_id: rt2.element_id });
    assert.strictEqual(moved.code, 502);
    assert.match(moved.body.error, /not window 11/);
    fake.wins.shift();
    const all = (await t('read_text', { display: 0 })).body.data;
    assert.deepStrictEqual(all.lines.map((l) => l.text), ['Archivo Editar Ver', 'Guardar como…', 'Inclinado']);
    assert.deepStrictEqual([all.engine, all.device], ['paddleocr', 'gpu:0']);
    const slant = all.lines[2];
    assert.deepStrictEqual([slant.poly, slant.score], [[[600, 630], [690, 600], [700, 610], [610, 640]], 0.97], 'its four corners, in desktop points');
    await t('click', { element_id: slant.element_id });
    assert.deepStrictEqual(fake.did.pop(), ['click', 650, 620, 'left', 1], 'at the centre of its corners');
    const ot = (await t('observe', { display: 0, max_side: 960, text: true })).body.data.text;
    assert.deepStrictEqual(ot.lines[1].in_picture, { x: 150, y: 250, width: 60, height: 10 }, 'half size: half the box');
    // wait_for text: read at once, then again when the screen changes; the match comes with an element_id.
    const baseRead = fake.screen.ocr.read;
    fake.screen.ocr.read = async (png, o) => {
      const r = await baseRead(png, o);
      return fake.screen.frame === 7 ? { ...r, lines: [...r.lines, { text: 'Mensaje enviado', x: 400, y: 700, w: 150, h: 20, words: [] }] } : r;
    };
    setTimeout(() => { fake.screen.frame = 7; }, 400);
    const wtx = (await t('wait_for', { display: 0, text: 'mensaje ENVIADO', timeout_ms: 5000 })).body.data;
    assert.deepStrictEqual([wtx.ok, wtx.until, wtx.matches.map((m) => m.text)], [true, 'text', ['Mensaje enviado']]);
    assert.ok(wtx.reads >= 2, 'read again once the screen changed');
    await t('click', { element_id: wtx.matches[0].element_id });
    assert.deepStrictEqual(fake.did.pop(), ['click', 475, 710, 'left', 1]);
    const wno = (await t('wait_for', { display: 0, text: 'no such words', timeout_ms: 600 })).body.data;
    assert.deepStrictEqual([wno.ok, wno.why], [false, 'timeout']);
    const onOther = (await t('wait_for', { display: 0, text: 'mensaje enviado', window_id: '999', timeout_ms: 600 })).body.data;
    assert.strictEqual(onOther.ok, false, 'not on that window');
    setTimeout(() => { fake.screen.frame = 8; }, 400);
    const gone = (await t('wait_for', { display: 0, until: 'text_gone', text: 'mensaje enviado', timeout_ms: 5000 })).body.data;
    assert.deepStrictEqual([gone.ok, gone.until], [true, 'text_gone']);
    assert.match((await t('wait_for', { until: 'text' })).body.error, /text, the words/);
    fake.screen.ocr.read = baseRead;
    fake.screen.noOcr = 'PaddleOCR isn’t installed';
    assert.match((await t('read_text', {})).body.error, /no OCR to read with/);
    assert.match((await t('observe', { display: 0, text: true })).body.data.text.error, /no OCR/);
    fake.screen.noOcr = '';

    // Which OCR: B's settings choose; C lends its PaddleOCR (its GPU, or its CPU when idle).
    const c = net.node('c');
    const fc = fakeScreen();
    const C = mk('C', 'linux', { screen: fc.screen, image: fc.image, input: fc.input, windows: fc.windows, ui: fc.ui });
    C.start(); C.attach({ hub: c.hub });
    await C.act({ do: 'set', id: 'computer-use', on: true });
    net.connect(b, c);
    await tick();
    const setB = (o) => { B.cfg.settings['computer-use'] = { ...(B.cfg.settings['computer-use'] || {}), ...o }; };
    const setC = async (o) => { for (const [key, value] of Object.entries(o)) await C.act({ do: 'setting', id: 'computer-use', key, value }); await tick(); }; // as its page does
    // C doesn't lend (its default): B reads with its own PaddleOCR (auto).
    let rr = (await t('read_text', { display: 0 })).body.data;
    assert.deepStrictEqual([rr.engine, rr.device, rr.read_by], ['paddleocr', 'gpu:0', undefined]);
    // C lends its GPU, stronger than B's: B's picture goes there, read on C's GPU.
    fc.screen.gpuMem = 16384;
    await setC({ ocrLend: 'gpu' }); // B hears it at once
    fc.screen.ocrReads.length = 0;
    rr = (await t('read_text', { display: 0 })).body.data;
    assert.deepStrictEqual([rr.engine, rr.device, rr.read_by], ['paddleocr', 'gpu:0', 'C']);
    assert.deepStrictEqual(fc.screen.ocrReads.map((x) => [x.engine, x.device]), [['paddle', 'gpu']], 'read on C, with its GPU');
    assert.ok(fc.screen.ocrReads[0].n > 0, 'with B’s picture');
    assert.strictEqual(C.view().list.find((p) => p.id === 'computer-use').cards.find((x) => x.title === 'Reading the picture').rows.find((r) => r.label === 'Lent').value.text, '1×');
    // C's GPU no stronger than B's: B reads with its own (its picture stays there), C only if that fails.
    fc.screen.gpuMem = 4096;
    await C.act({ do: 'setting', id: 'computer-use', key: 'ocrLend', value: 'off' }); await setC({ ocrLend: 'gpu' }); // C says so again
    fc.screen.ocrReads.length = 0;
    rr = (await t('read_text', { display: 0 })).body.data;
    assert.deepStrictEqual([rr.engine, rr.device, rr.read_by], ['paddleocr', 'gpu:0', undefined]);
    assert.strictEqual(fc.screen.ocrReads.length, 0, 'not sent to C');
    const ownRead = fake.screen.ocr.read;
    fake.screen.ocr.read = async (png, o) => { if (o.engine === 'paddle') throw new Error('out of memory'); return ownRead(png, o); };
    rr = (await t('read_text', { display: 0 })).body.data;
    assert.strictEqual(rr.read_by, 'C', 'B’s own failed: C’s');
    fake.screen.ocr.read = ownRead;
    fake.screen.noGpu = true; // from here B has no GPU of its own
    // C has no GPU: only lent when idle, and only to a B that takes CPUs.
    fc.screen.noGpu = true;
    await setC({ ocrLend: 'idle' });
    B.plugins.get('computer-use') && null;
    const fresh = async () => { await B.act({ do: 'set', id: 'computer-use', on: false }); await B.act({ do: 'set', id: 'computer-use', on: true }); await tick(); await B.act({ do: 'grant', id: 'computer-use', device: 'a', on: true }); };
    await fresh(); // forget what C said
    fc.screen.idleS = 10; // someone's at C
    rr = (await t('read_text', { display: 0 })).body.data;
    assert.strictEqual(rr.read_by, undefined, 'not while someone’s at C');
    fc.screen.idleS = 600;
    setB({ ocrMesh: 'gpu' });
    await fresh();
    rr = (await t('read_text', { display: 0 })).body.data;
    assert.strictEqual(rr.read_by, undefined, 'B takes GPUs only');
    setB({ ocrMesh: 'any' });
    await fresh();
    rr = (await t('read_text', { display: 0 })).body.data;
    assert.deepStrictEqual([rr.read_by, rr.device], ['C', 'cpu'], 'C’s idle CPU');
    // Nothing lends, no PaddleOCR here, no system OCR wanted: it says so.
    await setC({ ocrLend: 'off' });
    setB({ ocrMesh: 'gpu', ocrLocal: 'off', ocrSystem: false });
    await fresh();
    assert.match((await t('read_text', { display: 0 })).body.error, /no OCR to read with/);
    setB({ ocrSystem: true });
    rr = (await t('read_text', { display: 0 })).body.data;
    assert.strictEqual(rr.engine, 'windows', 'the system’s');
    delete B.cfg.settings['computer-use'];
    fake.screen.noGpu = false;
    C.stopAll();

    // A grounding model (a stand-in OmniParser server): its elements, clickable, and its numbered picture.
    const http = require('http');
    let posted = null;
    const gm = http.createServer((req, res) => {
      let b = '';
      req.on('data', (d) => { b += d; });
      req.on('end', () => {
        posted = { url: req.url, body: JSON.parse(b) };
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ parsed_content_list: [{ type: 'icon', bbox: [0.5, 0.5, 0.55, 0.6], interactivity: true, content: 'settings gear' }, { type: 'text', bbox: [0, 0, 0.1, 0.05], interactivity: false, content: 'Title' }], som_image_base64: Buffer.from('som').toString('base64') }));
      });
    }).listen(0, '127.0.0.1');
    await new Promise((r) => gm.once('listening', r));
    assert.match((await t('detect_elements', {})).body.error, /no grounding model set/);
    B.cfg.settings['computer-use'] = { groundingUrl: `http://127.0.0.1:${gm.address().port}/` };
    const de = await t('detect_elements', { display: 0, max_side: 1920 });
    gm.close();
    assert.strictEqual(de.code, 200, JSON.stringify(de.body));
    assert.strictEqual(posted.url, '/parse/');
    assert.ok(posted.body.base64_image, 'the picture went');
    assert.deepStrictEqual(de.body.data.elements.map((e) => [e.role, e.name, e.interactive, e.bounds]), [['Icon', 'settings gear', true, { x: 960, y: 540, width: 96, height: 108 }], ['Text', 'Title', false, { x: 0, y: 0, width: 192, height: 54 }]]);
    assert.strictEqual(Buffer.from(de.body.bin, 'base64').toString(), 'som');
    await t('click', { element_id: de.body.data.elements[0].element_id });
    assert.deepStrictEqual(fake.did.pop(), ['click', 1008, 594, 'left', 1]);
    delete B.cfg.settings['computer-use'];

    // While mouse and keyboard sharing is in use: no.
    fake.screen.busy = 'Mouse and keyboard sharing is in use on this computer: not now';
    const busy = await t('click', { space: 'desktop', x: 10, y: 10 });
    assert.strictEqual(busy.code, 502);
    assert.match(busy.body.error, /sharing is in use/);
    fake.screen.busy = '';
    const plusAgain = (await t('find_elements', { name: 'nueva pestaña' })).body.data.elements[0];
    fake.screen.busy = 'Mouse and keyboard sharing is in use on this computer: not now';
    assert.match((await t('invoke', { element_id: plusAgain.element_id })).body.error, /sharing is in use/, 'nor controls');
    fake.screen.busy = '';

    // displays, capabilities, history: who did what.
    assert.strictEqual((await A.tool('computer-use', 'get_displays', 'B', {})).body.data.displays.length, 2);
    const caps = (await A.tool('computer-use', 'get_capabilities', 'B', {})).body.data;
    assert.deepStrictEqual([caps.os, caps.screen, caps.pointer, caps.windows, caps.accessibility, caps.ocr, caps.grounding_model], ['win', true, true, true, true, true, false]);
    assert.ok(caps.language && caps.notes.some((n) => /Ctrl\+U/.test(n)), 'shortcuts follow the language');
    const hist = (await A.tool('computer-use', 'get_action_history', 'B', { limit: 200 })).body.data;
    assert.ok(hist.length >= 8);
    assert.ok(hist.every((h) => h.by === 'A'), 'B knows it was A');
    assert.ok(hist.some((h) => !h.ok), 'failures are in it too');
    const page = B.view().list.find((p) => p.id === 'computer-use');
    assert.strictEqual(page.use.name, 'A');
    assert.ok(page.cards.find((c) => c.title === 'Recent actions').rows.length > 0);

    // On A (no screen service): it fits, but has nothing to look with here.
    const local = await A.tool('computer-use', 'observe', 'self', {});
    assert.strictEqual(local.code, 500);

    // The same plugin added by hand: the screen isn't for it.
    const copy = M.manifest(JSON.parse(fs.readFileSync(path.join(BUNDLED, 'computer-use', 'twindesk-plugin.json'), 'utf8')));
    assert.ok(copy.ok);
    assert.deepStrictEqual(M.fit(copy.m, 'win', '3.3.3').ok, false);
    assert.match(M.fit(copy.m, 'win', '3.3.3').why, /Only plugins that come with TwinDesk can use: screen/);

    // Stop: permission gone, everything let go.
    await B.act({ do: 'stopUse', id: 'computer-use' });
    assert.ok(fake.did.some((d) => d[0] === 'releaseAll'), 'released');
    assert.strictEqual((await A.tool('computer-use', 'observe', 'B', {})).code, 403);
    A.stopAll(); B.stopAll();
    console.log('plugin-computer-use: ok');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exit(1); });
