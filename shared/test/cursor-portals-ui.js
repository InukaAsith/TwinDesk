// TwinDesk — Copyright (C) 2026 pengusto, inukaasith. GPL-3.0, see LICENSE.
// The Cursor portals card (shared/ui-cursor-portals.js) on a small fake DOM, without Electron: the switch, the
// editor shown only while it's on, edges picked by clicking the drawing, ranges set with the handles, keys,
// Add and Remove, a refused shared edge without a key, an older peer, a phone peer (the card says to connect a computer), Multi-device's picker,
// Source -> Destination labels, per-portal context menu (mouse, actions button, keyboard), delete, and local/remote reversal.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const docListeners = {};
class Element {
  constructor(tag) {
    this.tag = tag; this.children = []; this.attributes = {}; this.dataset = {}; this.style = {}; this._value = '';
    this.checked = false; this.disabled = false; this.hidden = false; this.isConnected = true; this.textContent = '';
    const cls = new Set();
    this.classList = { add: (c) => cls.add(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) };
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  append(...nodes) { this.children.push(...nodes); if (this.tag === 'select' && !this._value && this.children[0]) this._value = this.children[0].value; }
  replaceChildren(...nodes) { this.children = []; if (this.tag === 'select') this._value = ''; this.append(...nodes); }
  get options() { return this.children; }
  get value() { return this._value; }
  set value(v) { this._value = String(v); }
  focus() { document.activeElement = this; }
  contains(node) { return node === this || this.children.some((c) => c && typeof c.contains === 'function' && c.contains(node)); }
  click() { if (!this.disabled && this.onclick) this.onclick({ target: this }); }
}
const document = {
  activeElement: null,
  head: null,
  createElement: (tag) => new Element(tag),
  createElementNS: (_ns, tag) => new Element(tag),
  createTextNode: (text) => ({ textContent: text }),
  addEventListener: (type, fn) => { (docListeners[type] = docListeners[type] || []).push(fn); },
  dispatchEvent: (type, ev) => { for (const fn of docListeners[type] || []) fn(ev); },
};
let saved = null;
let kvm = null;
const ctx = { document, console, MacShareProtocol: { HOTKEYS: [], hotkeyName: () => '' },
  macshare: { setPortals(arg) { saved = arg; }, setKvm(v) { kvm = v; } }, I18n: { t: (s, v) => (v ? s.replace(/\{(\w+)\}/g, (_, k) => v[k]) : s) } };
ctx.window = ctx; ctx.self = ctx;
vm.createContext(ctx);
for (const file of ['mac/control.js', 'shared/cursor-portals.js', 'shared/ui-cursor-portals.js']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'), ctx, { filename: file });
}
const editor = vm.runInContext('CursorPortalsUI.create()', ctx);
const mine = [{ id: '1', name: 'Laptop', x: 0, y: 100, w: 100, h: 100 }, { id: '2', name: 'MSI', x: 80, y: 0, w: 150, h: 100 }];
const theirs = [{ id: '3', name: 'ARZOPA', x: 0, y: 0, w: 100, h: 100 }, { id: '4', name: 'Mini Display', x: 0, y: 100, w: 100, h: 100 }];
const pc = { id: 'peer', name: 'Office PC', os: 'windows', displays: theirs, rules: [] };
const state = { client: { id: 'peer', os: 'windows' }, kvm: { portalsOn: false },
  input: { where: 'home', portals: { supported: true, on: false, mine, peers: [pc] } } };
const all = (root) => [root, ...(root.children || []).flatMap(all)];
const byLabel = (label) => all(editor.el).find((n) => n.attributes && n.attributes['aria-label'] === label);
const byClass = (cls) => all(editor.el).find((n) => n.className && n.className.split(' ').includes(cls));
const allByClass = (cls) => all(editor.el).filter((n) => n.className && n.className.split(' ').includes(cls));
const button = (text) => all(editor.el).find((n) => n.tag === 'button' && n.textContent === text);
const editorEl = () => all(editor.el).find((n) => n.className === 'cp-editor');
const status = () => all(editor.el).find((n) => n.className === 'cp-status').textContent;
const listStatus = () => byClass('cp-list-status');
const menuEl = () => byClass('cp-menu');
const menuItem = (text) => all(menuEl()).find((n) => n.attributes && n.attributes.role === 'menuitem' && n.textContent === text);

// Off: the switch only; it turns them on.
editor.update(state);
assert.equal(editorEl().hidden, true, 'collapsed while off');
const sw = byLabel('Cursor portals');
sw.checked = true; sw.onchange();
assert.deepEqual({ ...kvm }, { portalsOn: true });
state.kvm.portalsOn = true;
editor.update(state);
assert.equal(editorEl().hidden, false, 'expanded while on');
assert.equal(button('Add portal').disabled, true, 'nothing picked yet');

// Setup panels clearly label Source -> Destination.
const minePanel = byClass('cp-mine');
const theirsPanel = byClass('cp-theirs');
assert.ok(all(minePanel).some((n) => n.className === 'cp-panel-role' && n.textContent === 'Source'), 'left panel labeled Source');
assert.ok(all(minePanel).some((n) => n.className === 'cp-panel-title' && n.textContent === 'This Mac'), 'left panel shows local name');
assert.ok(all(theirsPanel).some((n) => n.className === 'cp-panel-role' && n.textContent === 'Destination'), 'right panel labeled Destination');
assert.ok(all(theirsPanel).some((n) => n.className === 'cp-panel-title' && n.textContent === 'Office PC'), 'right panel shows peer name');

// Pick: display 1's right edge here (it touches nothing there), display 3's bottom edge there.
byLabel('This Mac, display 1, right edge').onclick();
byLabel('Other computer, display 1, bottom edge').onclick();
// the far end handle down to 60% with the keys
const end = byLabel('Destination end');
for (let i = 0; i < 8; i++) end.onkeydown({ key: 'ArrowLeft' });
assert.equal(byLabel('Destination end').attributes['aria-valuenow'], '60');
assert.equal(button('Add portal').disabled, false, status());
button('Add portal').click();
assert.equal(saved.peer, 'peer');
assert.equal(saved.rules.length, 1);
const r = saved.rules[0];
assert.equal(r.source.display, '1'); assert.equal(r.source.side, 'right');
assert.equal(r.target.display, '3'); assert.equal(r.target.side, 'bottom');
assert.equal(r.target.from, 0); assert.equal(r.target.to, 0.6);
assert.deepEqual(Array.from(r.modifiers), ['Command'], 'Command is the default key');

// Saved: listed with Source -> Destination, removable via direct button and via context menu.
pc.rules = saved.rules;
editor.update(state);
const remoteRuleText = byClass('cp-rule-text').textContent;
assert.match(remoteRuleText, /^Source: This Mac display 1 right 0–100% → Destination: Office PC display 1 bottom 0–60%$/);

// Remote portal context menu: right-click opens menu, communicates remote Reverse unavailability, Delete works.
{
  const row = byClass('cp-rule');
  const actionsBtn = byLabel('Portal actions');
  assert.equal(actionsBtn.attributes['aria-haspopup'], 'menu');
  assert.equal(actionsBtn.attributes['aria-expanded'], 'false');
  let prevented = false;
  row.oncontextmenu({ preventDefault() { prevented = true; }, clientX: 140, clientY: 180 });
  assert.equal(prevented, true, 'right-click prevents native context menu');
  assert.equal(menuEl().hidden, false, 'context menu opens on right-click');
  assert.equal(menuEl().style.left, '140px');
  assert.equal(menuEl().style.top, '180px');
  assert.equal(actionsBtn.attributes['aria-expanded'], 'true');
  const revItem = menuItem('Reverse direction');
  const delItem = menuItem('Delete portal');
  assert.equal(revItem.disabled, true, 'remote reverse is disabled');
  assert.equal(revItem.attributes['aria-disabled'], 'true');
  assert.ok(all(menuEl()).some((n) => n.className === 'cp-menu-note' && /local portals/.test(n.textContent)), 'remote reverse unavailability is explained');
  saved = null;
  revItem.click();
  assert.equal(saved, null, 'clicking disabled remote reverse does not mutate');
  assert.equal(delItem.disabled, false, 'delete is available on remote portal');
  assert.equal(document.activeElement, delItem, 'initial focus lands on first enabled item');
  // Escape closes and restores focus to actions button.
  delItem.onkeydown({ key: 'Escape' });
  assert.equal(menuEl().hidden, true, 'Escape closes menu');
  assert.equal(actionsBtn.attributes['aria-expanded'], 'false');
  assert.equal(document.activeElement, actionsBtn, 'Escape restores focus to trigger');
  // Re-open via visible actions button and delete via menu.
  actionsBtn.click();
  assert.equal(menuEl().hidden, false, 'actions button opens menu');
  saved = null;
  menuItem('Delete portal').click();
  assert.equal(saved.rules.length, 0, 'menu Delete removes the remote portal');
  assert.equal(menuEl().hidden, true, 'menu closes after delete');
}

// Existing direct Remove button still works.
pc.rules = [r];
editor.update(state);
saved = null;
byLabel('Remove').onclick();
assert.equal(saved.rules.length, 0);
pc.rules = [];
editor.update(state);

// Display 2's bottom edge touches display 1 here: it needs a key to hold.
byLabel('This Mac, display 2, bottom edge').onclick();
byLabel('Other computer, display 1, top edge').onclick();
byLabel('Command').onclick(); // off
assert.equal(button('Add portal').disabled, true, 'a shared edge with no key');
assert.match(status(), /key to hold/);
byLabel('Shift').onclick();
assert.equal(button('Add portal').disabled, false, status());
saved = null;
button('Add portal').click();
assert.deepEqual(Array.from(saved.rules[0].modifiers), ['Shift']);

// An older peer: no adding.
state.input.portals.supported = false;
editor.update(state);
assert.equal(button('Add portal').disabled, true);
state.input.portals.supported = true;

// A phone only: the card stays, saying to connect a computer, with no editor.
const phone = { client: { id: 'ph', os: 'android' }, kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [] } } };
editor.update(phone);
assert.equal(editor.el.hidden, false, 'the card stays with a phone');
assert.equal(editorEl().hidden, true, 'no editor without a computer');
assert.ok(all(editor.el).some((n) => n.textContent === 'Connect a computer to set up a portal.'), 'it says to connect a computer');
const phonePeer = { ...phone, client: null, input: { ...phone.input, portals: { ...phone.input.portals, peers: [{ id: 'ph', name: 'Pixel', os: 'android', displays: theirs, rules: [] }] } } };
editor.update(phonePeer);
assert.ok(!byLabel('Other computer, display 1, top edge') || !all(editor.el).some((n) => n.textContent === 'Pixel'), 'a phone is never a portal peer');

// Multi-device: a picker for each computer; the second one gets its own list.
const mesh = { kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [pc, { id: 'mac2', name: 'Studio', os: 'mac', displays: theirs, rules: [] }] } } };
editor.update(mesh);
assert.equal(editor.el.hidden, false);
button('Studio').click();
byLabel('This Mac, display 1, left edge').onclick();
byLabel('Other computer, display 2, right edge').onclick();
saved = null;
button('Add portal').click();
assert.equal(saved.peer, 'mac2');
assert.equal(saved.rules[0].target.display, '4');

// Local portals: "This Mac" as a destination next to another computer, and alone without any remote peer.
const localPeer = { id: 'self', name: 'This Mac', os: 'mac', local: true, displays: mine, rules: [] };
const withLocal = { kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, keys: 'there', mine, peers: [pc, localPeer] } } };
editor.update(withLocal);
button('This Mac').click();
const wayRow = all(editor.el).find((n) => n.className === 'row' && all(n).some((c) => c.textContent === 'When to hold the keys'));
assert.equal(wayRow.hidden, true, 'coming-back key timing is hidden for local portals');
// Picking the same display on both sides is refused.
byLabel('This Mac, display 1, left edge').onclick();
byLabel('Destination, display 1, right edge').onclick();
assert.equal(button('Add portal').disabled, true, 'same display refused for local portal');
assert.equal(status(), 'Choose a different display for the destination.');
// Picking display 2 as destination works and saves under 'self'.
byLabel('Destination, display 2, right edge').onclick();
assert.equal(button('Add portal').disabled, false, status());
saved = null;
button('Add portal').click();
assert.equal(saved.peer, 'self');
assert.equal(saved.rules[0].source.display, '1');
assert.equal(saved.rules[0].target.display, '2');

// Standalone local portals (no remote computer connected): editor stays open with "This Mac".
const localOnly = { kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, rules: saved.rules }] } } };
editor.update(localOnly);
assert.equal(editorEl().hidden, false, 'local portals work without another computer connected');
assert.ok(all(editor.el).some((n) => n.className === 'cp-rule-text' && n.textContent.includes('This Mac')));

// Local portal context menu: keyboard open/navigation/close and valid reversal keeping id & shortcut and swapping full endpoints.
{
  const locRule = {
    id: 'loc-1',
    source: { display: '1', side: 'left', from: 0.1, to: 0.6 },
    target: { display: '2', side: 'right', from: 0.2, to: 0.8 },
    modifiers: ['Command', 'Shift'],
    key: 'KeyP',
  };
  const localState = {
    kvm: { portalsOn: true },
    input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, rules: [locRule] }] } },
  };
  editor.update(localState);

  const row = byClass('cp-rule');
  const actionsBtn = byLabel('Portal actions');
  // Keyboard open from actions button with ArrowUp focuses last item (Delete portal).
  actionsBtn.onkeydown({ key: 'ArrowUp' });
  assert.equal(menuEl().hidden, false);
  const revItem = menuItem('Reverse direction');
  const delItem = menuItem('Delete portal');
  assert.equal(revItem.disabled, false, 'local reverse is enabled');
  assert.equal(document.activeElement, delItem, 'ArrowUp on trigger focuses last item');
  // Keyboard navigation inside menu: ArrowDown wraps to Reverse, End -> Delete, Home -> Reverse, ArrowUp wraps to Delete.
  delItem.onkeydown({ key: 'ArrowDown' });
  assert.equal(document.activeElement, revItem);
  assert.equal(revItem.attributes.tabindex, '0');
  assert.equal(delItem.attributes.tabindex, '-1');
  revItem.onkeydown({ key: 'End' });
  assert.equal(document.activeElement, delItem);
  delItem.onkeydown({ key: 'Home' });
  assert.equal(document.activeElement, revItem);
  revItem.onkeydown({ key: 'ArrowUp' });
  assert.equal(document.activeElement, delItem);
  // Outside pointerdown closes menu.
  document.dispatchEvent('pointerdown', { target: editorEl() });
  assert.equal(menuEl().hidden, true, 'outside click closes menu');

  // Keyboard open from row with ContextMenu / Shift+F10, then activate Reverse with Enter.
  row.onkeydown({ key: 'F10', shiftKey: true });
  assert.equal(menuEl().hidden, false, 'Shift+F10 opens menu from row');
  const revItem2 = menuItem('Reverse direction');
  assert.equal(document.activeElement, revItem2);
  saved = null;
  revItem2.onkeydown({ key: 'Enter' });
  assert.ok(saved, 'valid local reverse saves');
  assert.equal(saved.peer, 'self');
  assert.equal(saved.rules.length, 1);
  assert.equal(saved.rules[0].id, 'loc-1', 'keeps rule id');
  assert.deepEqual({ ...saved.rules[0].source }, { display: '2', side: 'right', from: 0.2, to: 0.8 }, 'swaps complete target into source');
  assert.deepEqual({ ...saved.rules[0].target }, { display: '1', side: 'left', from: 0.1, to: 0.6 }, 'swaps complete source into target');
  assert.deepEqual(Array.from(saved.rules[0].modifiers), ['Command', 'Shift'], 'keeps modifiers');
  assert.equal(saved.rules[0].key, 'KeyP', 'keeps key');
  assert.equal(listStatus().hidden, true, 'no error after successful reverse');
  // Original rule object was not mutated in place.
  assert.equal(locRule.source.display, '1');
  assert.equal(locRule.target.display, '2');
}

// Local reversal rejection: overlap with another local rule (no mutation).
{
  const r1 = { id: 'loc-a', source: { display: '1', side: 'left', from: 0, to: 0.5 }, target: { display: '2', side: 'right', from: 0.2, to: 0.7 }, modifiers: ['Command'], key: '' };
  const r2 = { id: 'loc-b', source: { display: '2', side: 'right', from: 0.5, to: 1 }, target: { display: '1', side: 'bottom', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
  editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, rules: [r1, r2] }] } } });
  const actionsBtns = allByClass('cp-actions');
  actionsBtns[0].click();
  saved = null;
  menuItem('Reverse direction').click();
  assert.equal(saved, null, 'overlapping local reverse rejected without saving');
  assert.equal(r1.source.display, '1', 'original rule not mutated on overlap rejection');
  assert.equal(r1.target.display, '2');
  assert.equal(listStatus().hidden, false);
  assert.match(listStatus().textContent, /already has a portal/);
}

// Local reversal rejection: overlap with reservedSources (no mutation).
{
  const r1 = { id: 'loc-res', source: { display: '1', side: 'left', from: 0, to: 0.5 }, target: { display: '2', side: 'right', from: 0.2, to: 0.7 }, modifiers: ['Command'], key: '' };
  const reserved = [{ display: '2', side: 'right', from: 0.4, to: 0.9 }];
  editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, reservedSources: reserved, rules: [r1] }] } } });
  byLabel('Portal actions').click();
  saved = null;
  menuItem('Reverse direction').click();
  assert.equal(saved, null, 'reservedSources overlap rejected without saving');
  assert.equal(r1.source.display, '1', 'original rule not mutated on reservedSources rejection');
  assert.match(listStatus().textContent, /already has a portal/);
}

// Local reversal rejection: inactive / missing display (no mutation).
{
  const r1 = { id: 'loc-miss', source: { display: '1', side: 'left', from: 0, to: 0.5 }, target: { display: '2', side: 'right', from: 0.2, to: 0.7 }, modifiers: ['Command'], key: '' };
  const onlyOneDisplay = [mine[0]];
  editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine: onlyOneDisplay, peers: [{ ...localPeer, displays: onlyOneDisplay, rules: [r1] }] } } });
  byLabel('Portal actions').click();
  saved = null;
  menuItem('Reverse direction').click();
  assert.equal(saved, null, 'missing display rejected without saving');
  assert.equal(r1.source.display, '1', 'original rule not mutated when display inactive');
  assert.match(listStatus().textContent, /isn’t available/);
}

// Local reversal rejection: shared edge without shortcut (no mutation).
{
  // Display 1 left is exposed (no shortcut needed); Display 2 bottom touches display 1 (requires shortcut when used as source).
  const r1 = { id: 'loc-shared', source: { display: '1', side: 'left', from: 0, to: 1 }, target: { display: '2', side: 'bottom', from: 0, to: 1 }, modifiers: [], key: '' };
  editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, rules: [r1] }] } } });
  byLabel('Portal actions').click();
  saved = null;
  menuItem('Reverse direction').click();
  assert.equal(saved, null, 'shared-edge reverse without shortcut rejected without saving');
  assert.equal(r1.source.display, '1', 'original rule not mutated on shared-edge rejection');
  assert.match(listStatus().textContent, /key to hold/);
}

// Away from home: menu actions are disabled and do not mutate.
{
  const r1 = { id: 'loc-away', source: { display: '1', side: 'left', from: 0, to: 1 }, target: { display: '2', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
  editor.update({ kvm: { portalsOn: true }, input: { where: 'driving', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, rules: [r1] }] } } });
  byLabel('Portal actions').click();
  assert.equal(menuItem('Reverse direction').disabled, true, 'reverse disabled while driving');
  assert.equal(menuItem('Delete portal').disabled, true, 'delete disabled while driving');
  saved = null;
  menuItem('Reverse direction').click();
  menuItem('Delete portal').click();
  assert.equal(saved, null);
}

console.log('cursor portal editor: switch, visual pick, keys, add, remove, shared edge, old peer, phone, Multi-device, Source->Destination, context menu, local/remote reverse passed');

// Windows and Linux: the state comes as s.kvmState (s.input is the mode there), with Windows' key names.
{
  const wctx = { ...ctx, navigator: { platform: 'Win32' } };
  wctx.window = wctx; wctx.self = wctx;
  vm.createContext(wctx);
  for (const file of ['mac/control.js', 'shared/cursor-portals.js', 'shared/ui-cursor-portals.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'), wctx, { filename: file });
  }
  const w = vm.runInContext('CursorPortalsUI.create()', wctx);
  w.update({ client: { id: 'peer', os: 'mac' }, kvm: { portalsOn: true }, input: 'home',
    kvmState: { mode: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, os: 'mac' }] } } });
  const nodes = all(w.el);
  assert.equal(w.el.hidden, false, 'the card shows on Windows');
  assert.ok(nodes.some((n) => n.textContent === 'This PC'), 'this computer is called This PC');
  assert.ok(nodes.some((n) => n.tag === 'button' && n.textContent === 'Win'), 'Command is the Windows key');
}
