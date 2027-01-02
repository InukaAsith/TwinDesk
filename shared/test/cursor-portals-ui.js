// TwinDesk — Copyright (C) 2026 pengusto, inukaasith. GPL-3.0, see LICENSE.
// The Cursor portals card (shared/ui/ui-cursor-portals.js) on a small fake DOM, without Electron: the switch, the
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
    this.tag = tag; this.tagName = String(tag || '').toUpperCase();
    this.children = []; this.attributes = {}; this.dataset = {}; this.style = {}; this._value = '';
    this.checked = false; this.disabled = false; this.hidden = false; this.isConnected = true; this._text = '';
    const cls = new Set();
    this.classList = { add: (c) => cls.add(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) };
  }
  get textContent() { return this._text + this.children.map((c) => (c && c.textContent) || '').join(''); }
  set textContent(v) { this._text = String(v == null ? '' : v); this.children = []; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; }
  append(...nodes) { this.children.push(...nodes); if (this.tag === 'select' && !this._value && this.children[0]) this._value = this.children[0].value; }
  replaceChildren(...nodes) { this.children = []; this._text = ''; if (this.tag === 'select') this._value = ''; this.append(...nodes); }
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
for (const file of ['mac/control.js', 'shared/cursor-portals.js', 'shared/ui/ui-cursor-portals.js']) {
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
const menuItemLabel = (item) => {
  const lbl = all(item).find((n) => n.className === 'cp-menu-label');
  return lbl ? lbl.textContent : item.textContent;
};
const menuItem = (text) => all(menuEl()).find((n) => n.attributes && n.attributes.role === 'menuitem' && menuItemLabel(n) === text);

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

// Pick: Laptop's right edge here (it touches nothing there), ARZOPA's bottom edge there.
byLabel('This Mac, Laptop, right edge').onclick();
byLabel('Other computer, ARZOPA, bottom edge').onclick();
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
// List immediately reflects the newly added portal without waiting for the next update() push.
assert.equal(allByClass('cp-rule').length, 1, 'list updates immediately after Add');

// Saved: listed with compact monitor names (↔ for remote), full wording in aria-label, removable via direct button and via context menu.
pc.rules = saved.rules;
editor.update(state);
const remoteRuleRow = byClass('cp-rule');
const remoteRuleText = byClass('cp-rule-text').textContent;
assert.equal(remoteRuleText, 'Laptop right ↔ ARZOPA bottom 0–60%', 'compact remote list row omits 0–100% and uses ↔');
assert.match(remoteRuleRow.attributes['aria-label'], /^Source: This Mac Laptop right 0–100% → Destination: Office PC ARZOPA bottom 0–60%$/, 'full wording preserved in aria-label');

// Export shows a portable bundle (display names, no ids); importing it back restores the rules.
button('Export portals').click();
const transferText = byClass('cp-transfer-text');
const exported = JSON.parse(transferText.value);
assert.equal(exported.kind, 'twindesk-cursor-portals');
assert.equal(exported.peerName, 'Office PC');
assert.equal(exported.rules[0].source.displayName, 'Laptop');
assert.equal(exported.rules[0].target.displayName, 'ARZOPA');
assert.equal(byClass('cp-apply-import').hidden, true, 'no apply while showing an export');
button('Import portals').click();
transferText.value = JSON.stringify(exported);
byClass('cp-apply-import').click();
assert.equal(saved.rules.length, 1, 'import saved one portal');
assert.equal(saved.rules[0].source.display, '1');
assert.equal(saved.rules[0].target.display, '3');
editor.update(state);
button('Import portals').click();
transferText.value = '{nope';
const beforeBad = JSON.stringify(saved);
byClass('cp-apply-import').click();
assert.equal(JSON.stringify(saved), beforeBad, 'a refused import saves nothing');
assert.match(listStatus().textContent, /Import refused/);

// Remote portal context menu: right-click opens menu with 5 items, communicates remote Reverse unavailability, Remove works.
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
  const editItem = menuItem('Edit');
  const retargetItem = menuItem('Choose new target');
  const revItem = menuItem('Reverse direction');
  const wholeItem = menuItem('Whole edge');
  const delItem = menuItem('Remove');
  assert.ok(editItem && retargetItem && revItem && wholeItem && delItem, 'menu has all 5 portal actions with Remove wording');
  assert.equal(revItem.disabled, true, 'remote reverse is disabled');
  assert.equal(revItem.attributes['aria-disabled'], 'true');
  assert.ok(all(menuEl()).some((n) => n.className === 'cp-menu-note' && /local portals/.test(n.textContent)), 'remote reverse unavailability is explained');
  saved = null;
  revItem.click();
  assert.equal(saved, null, 'clicking disabled remote reverse does not mutate');
  assert.equal(delItem.disabled, false, 'remove is available on remote portal');
  assert.equal(document.activeElement, editItem, 'initial focus lands on first enabled item');
  // Escape closes and restores focus to actions button.
  editItem.onkeydown({ key: 'Escape' });
  assert.equal(menuEl().hidden, true, 'Escape closes menu');
  assert.equal(actionsBtn.attributes['aria-expanded'], 'false');
  assert.equal(document.activeElement, actionsBtn, 'Escape restores focus to trigger');
  // Re-open via visible actions button and remove via menu.
  actionsBtn.click();
  assert.equal(menuEl().hidden, false, 'actions button opens menu');
  saved = null;
  menuItem('Remove').click();
  assert.equal(saved.rules.length, 0, 'menu Remove removes the remote portal');
  assert.equal(menuEl().hidden, true, 'menu closes after remove');
  assert.equal(allByClass('cp-rule').length, 0, 'list updates immediately after Remove');
  // Undo button and Cmd+Z restore the removed portal.
  assert.equal(listStatus().hidden, false, 'undo hint shown after remove');
  assert.equal(button('Undo').hidden, false, 'Undo button is visible');
  saved = null;
  button('Undo').click();
  assert.equal(saved.rules.length, 1, 'Undo restores removed portal');
}

// Existing direct Remove button still works, and Cmd+Z restores it.
pc.rules = [r];
editor.update(state);
saved = null;
byLabel('Remove').onclick();
assert.equal(saved.rules.length, 0);
saved = null;
document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
assert.equal(saved.rules.length, 1, 'Cmd+Z restores removed portal');
pc.rules = [];
editor.update(state);

// MSI's bottom edge touches Laptop here: it needs a key to hold.
byLabel('This Mac, MSI, bottom edge').onclick();
byLabel('Other computer, ARZOPA, top edge').onclick();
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
assert.ok(!byLabel('Other computer, ARZOPA, top edge') || !all(editor.el).some((n) => n.textContent === 'Pixel'), 'a phone is never a portal peer');

// Multi-device: a picker for each computer; the second one gets its own list.
const mesh = { kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [pc, { id: 'mac2', name: 'Studio', os: 'mac', displays: theirs, rules: [] }] } } };
editor.update(mesh);
assert.equal(editor.el.hidden, false);
button('Studio').click();
byLabel('This Mac, Laptop, left edge').onclick();
byLabel('Other computer, Mini Display, right edge').onclick();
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
byLabel('This Mac, Laptop, left edge').onclick();
byLabel('Destination, Laptop, right edge').onclick();
assert.equal(button('Add portal').disabled, true, 'same display refused for local portal');
assert.equal(status(), 'Choose a different display for the destination.');
// Picking MSI as destination works and saves a two-way pair under 'self' by default.
byLabel('Destination, MSI, right edge').onclick();
assert.equal(button('Add portal').disabled, false, status());
saved = null;
button('Add portal').click();
assert.equal(saved.peer, 'self');
assert.equal(saved.rules.length, 2, 'new local portal saves forward and reverse rules by default');
assert.equal(saved.rules[0].source.display, '1');
assert.equal(saved.rules[0].target.display, '2');
assert.equal(saved.rules[1].source.display, '2');
assert.equal(saved.rules[1].target.display, '1');
assert.deepEqual(Array.from(saved.rules[1].modifiers), Array.from(saved.rules[0].modifiers), 'reverse rule keeps same modifiers');
assert.equal(saved.rules[1].key, saved.rules[0].key, 'reverse rule keeps same key');

// Standalone local portals (no remote computer connected): editor stays open with "This Mac", pair renders as one ↔ row.
const localOnly = { kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, rules: saved.rules }] } } };
editor.update(localOnly);
assert.equal(editorEl().hidden, false, 'local portals work without another computer connected');
assert.equal(allByClass('cp-rule').length, 1, 'paired local portal renders as one compact row');
assert.equal(byClass('cp-rule-text').textContent, 'Laptop left ↔ MSI right', 'paired local portal uses ↔');
assert.ok(byClass('cp-rule').attributes['aria-label'].includes('This Mac'), 'full local aria-label names This Mac');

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
  assert.equal(byClass('cp-rule-text').textContent, 'Laptop left 10–60% → MSI right 20–80%', 'existing single local rule keeps →');
  // Keyboard open from actions button with ArrowUp focuses last item (Remove).
  actionsBtn.onkeydown({ key: 'ArrowUp' });
  assert.equal(menuEl().hidden, false);
  const editItem = menuItem('Edit');
  const revItem = menuItem('Reverse direction');
  const delItem = menuItem('Remove');
  assert.equal(revItem.disabled, false, 'local reverse is enabled');
  assert.equal(document.activeElement, delItem, 'ArrowUp on trigger focuses last item');
  // Keyboard navigation inside menu: ArrowDown wraps to Edit, End -> Delete, Home -> Edit, ArrowUp wraps to Delete.
  delItem.onkeydown({ key: 'ArrowDown' });
  assert.equal(document.activeElement, editItem);
  assert.equal(editItem.attributes.tabindex, '0');
  assert.equal(delItem.attributes.tabindex, '-1');
  editItem.onkeydown({ key: 'End' });
  assert.equal(document.activeElement, delItem);
  delItem.onkeydown({ key: 'Home' });
  assert.equal(document.activeElement, editItem);
  editItem.onkeydown({ key: 'ArrowUp' });
  assert.equal(document.activeElement, delItem);
  // Outside pointerdown closes menu.
  document.dispatchEvent('pointerdown', { target: editorEl() });
  assert.equal(menuEl().hidden, true, 'outside click closes menu');

  // Keyboard open from row with ContextMenu / Shift+F10, navigate to Reverse, then activate Reverse with Enter.
  row.onkeydown({ key: 'F10', shiftKey: true });
  assert.equal(menuEl().hidden, false, 'Shift+F10 opens menu from row');
  const revItem2 = menuItem('Reverse direction');
  assert.equal(document.activeElement, menuItem('Edit'));
  menuItem('Edit').onkeydown({ key: 'ArrowDown' }); // Choose new target
  menuItem('Choose new target').onkeydown({ key: 'ArrowDown' }); // Reverse direction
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

// Away from home: Reverse/Whole edge/Retarget disabled; Remove stays enabled and explains why without mutating.
{
  const r1 = { id: 'loc-away', source: { display: '1', side: 'left', from: 0, to: 1 }, target: { display: '2', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
  editor.update({ kvm: { portalsOn: true }, input: { where: 'driving', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, rules: [r1] }] } } });
  assert.equal(byLabel('Remove').disabled, false, 'Remove button stays enabled');
  byLabel('Portal actions').click();
  assert.equal(menuItem('Reverse direction').disabled, true, 'reverse disabled while driving');
  assert.equal(menuItem('Whole edge').disabled, true, 'whole edge disabled while driving');
  assert.equal(menuItem('Remove').disabled, false, 'remove menu item stays enabled');
  saved = null;
  menuItem('Reverse direction').click();
  menuItem('Remove').click();
  assert.equal(saved, null, 'away-from-home remove does not mutate');
  assert.match(listStatus().textContent, /Bring the pointer back/, 'explains why portal cannot be removed while away');
}

// ---- New UX tests: in-place editing, right-click on graphic, drag-to-move, hover sync, Escape, Make room, Shared target warning, Unnamed fallback ----
{
  const p1 = { id: 'p-edit', source: { display: '1', side: 'left', from: 0.1, to: 0.5 }, target: { display: '3', side: 'bottom', from: 0.2, to: 0.6 }, modifiers: ['Command'], key: '' };
  const p2 = { id: 'p-other', source: { display: '1', side: 'right', from: 0, to: 0.5 }, target: { display: '4', side: 'top', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
  const editState = {
    kvm: { portalsOn: true },
    input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [p1, p2] }] } },
  };
  editor.update(editState);

  // 1. Hovering a portal line or row highlights source line, target line, and list row together.
  const hitLinesP1 = all(editor.el).filter((n) => n.attributes && n.attributes.class === 'cp-saved-hit' && n.attributes['data-rule-id'] === 'p-edit');
  const visLinesP1 = all(editor.el).filter((n) => n.attributes && n.attributes.class === 'cp-saved' && n.attributes['data-rule-id'] === 'p-edit');
  const rowP1 = allByClass('cp-rule')[0];
  assert.equal(hitLinesP1.length, 2, 'saved portal renders interactive source and target lines');
  hitLinesP1[0].onpointerenter();
  assert.equal(visLinesP1[0].classList.contains('cp-hover'), true, 'source line highlighted on hover');
  assert.equal(visLinesP1[1].classList.contains('cp-hover'), true, 'target line highlighted on hover');
  assert.equal(rowP1.classList.contains('cp-hover'), true, 'list row highlighted on hover');
  hitLinesP1[0].onpointerleave();
  assert.equal(rowP1.classList.contains('cp-hover'), false, 'hover clears on pointerleave');

  // 2. Right-clicking an SVG portal line opens the actions menu.
  let ctxPrevented = false;
  hitLinesP1[0].oncontextmenu({ preventDefault() { ctxPrevented = true; }, clientX: 80, clientY: 90 });
  assert.equal(ctxPrevented, true, 'right-click on portal line prevents default');
  assert.equal(menuEl().hidden, false, 'right-click on portal line opens actions menu');
  assert.equal(menuEl().dataset.ruleId, 'p-edit');

  // 3. "Whole edge" from context menu expands both source and target to 0..1 directly.
  saved = null;
  menuItem('Whole edge').click();
  assert.ok(saved, 'Whole edge saves directly');
  const expanded = saved.rules.find((x) => x.id === 'p-edit');
  assert.deepEqual({ from: expanded.source.from, to: expanded.source.to }, { from: 0, to: 1 });
  assert.deepEqual({ from: expanded.target.from, to: expanded.target.to }, { from: 0, to: 1 });

  // 4. Clicking a list row edits in place: both edges selected with handles, changes apply directly.
  editor.update(editState);
  allByClass('cp-rule')[0].click();
  assert.ok(byLabel('Source start') && byLabel('Source end') && byLabel('Destination start') && byLabel('Destination end'),
    'clicking row selects both source and destination handles');
  assert.equal(button('Add portal').hidden, true, 'Add portal hides while editing in place');
  assert.equal(button('Done').hidden, false, 'Done button shows while editing in place');
  assert.equal(allByClass('cp-remove')[0].disabled, false, 'Remove stays enabled while editing in place');
  saved = null;
  byLabel('Source end').onkeydown({ key: 'ArrowRight' }); // 0.5 -> 0.55
  assert.ok(saved, 'handle adjustment in edit mode saves directly');
  assert.equal(saved.rules.find((x) => x.id === 'p-edit').source.to, 0.55);

  // 5. Dragging the selected portal line slides it along its edge preserving length and saves directly.
  const srcSvg = byClass('cp-mine').children[1];
  srcSvg.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });
  const srcBar = all(srcSvg).find((n) => n.attributes && n.attributes.class === 'cp-range');
  const startY = Number(srcBar.attributes.y1);
  saved = null;
  srcBar.onpointerdown({ button: 0, clientX: Number(srcBar.attributes.x1), clientY: startY, currentTarget: srcBar, preventDefault() {} });
  srcBar.onpointermove({ clientX: Number(srcBar.attributes.x1), clientY: startY + 25 });
  srcBar.onpointerup({});
  assert.ok(saved, 'dragging portal line saves directly');
  const moved = saved.rules.find((x) => x.id === 'p-edit');
  assert.ok(moved.source.from > 0.1, 'dragging moved source.from down the edge');
  assert.ok(Math.abs((moved.source.to - moved.source.from) - 0.45) < 0.001, 'dragging preserves portal span');

  // 5b. Dragging a portal line onto another display/edge re-attaches it and saves directly.
  {
    const srcSvg2 = byClass('cp-mine').children[1];
    srcSvg2.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 180 });
    const srcBar2 = all(srcSvg2).find((n) => n.attributes && n.attributes.class === 'cp-range');
    // Move pointer to top edge of MSI (display '2': x 80..230, y 0..100 -> near top right of SVG).
    const msiTopEdge = byLabel('This Mac, MSI, top edge');
    const targetX = (Number(msiTopEdge.attributes.x1) + Number(msiTopEdge.attributes.x2)) / 2;
    const targetY = Number(msiTopEdge.attributes.y1);
    saved = null;
    srcBar2.onpointerdown({ button: 0, clientX: Number(srcBar2.attributes.x1), clientY: Number(srcBar2.attributes.y1), currentTarget: srcBar2, preventDefault() {} });
    srcBar2.onpointermove({ clientX: targetX, clientY: targetY });
    srcBar2.onpointerup({});
    assert.ok(saved, 'dragging portal line onto another display/edge saves directly');
    const reattached = saved.rules.find((x) => x.id === 'p-edit');
    assert.equal(reattached.source.display, '2', 're-attached to MSI display');
    assert.equal(reattached.source.side, 'top', 're-attached to MSI top edge');
  }

  // 5c. Clicking an SVG saved portal line enters in-place editing directly.
  editor.update(editState);
  const svgHit = all(editor.el).find((n) => n.attributes && n.attributes.class === 'cp-saved-hit' && n.attributes['data-rule-id'] === 'p-other');
  svgHit.onclick();
  assert.ok(byLabel('Source start') && byLabel('Destination start'), 'clicking SVG portal line selects both edges with handles');
  assert.equal(button('Done').hidden, false, 'clicking SVG portal line enters edit mode');
  document.dispatchEvent('keydown', { key: 'Escape', preventDefault() {} });

  // 6. "Choose new target" from menu lets clicking a destination edge update target directly.
  allByClass('cp-actions')[0].click();
  menuItem('Choose new target').click();
  assert.equal(byLabel('Destination start'), undefined, 'Choose new target clears target handles until a new edge is clicked');
  saved = null;
  byLabel('Other computer, Mini Display, right edge').onclick();
  assert.ok(saved, 'clicking a new destination edge saves directly');
  assert.equal(saved.rules.find((x) => x.id === 'p-edit').target.display, '4');
  assert.equal(saved.rules.find((x) => x.id === 'p-edit').target.side, 'right');

  // 7. Escape cancels active editing / draft.
  document.dispatchEvent('keydown', { key: 'Escape', preventDefault() {} });
  assert.equal(byLabel('Source start'), undefined, 'Escape cancels editing handles');
  assert.equal(button('Add portal').hidden, false, 'Add portal returns after Escape');

  // 8. Overlap highlights the conflicting portal red and "Make room" shortens it automatically (full & partial).
  editor.update(editState);
  byLabel('This Mac, Laptop, right edge').onclick(); // overlaps p2 (right 0..0.5) with 0..1
  const conflictRow = allByClass('cp-rule')[1];
  assert.equal(conflictRow.classList.contains('cp-conflict'), true, 'conflicting portal row marked red');
  const conflictSvgLines = all(editor.el).filter((n) => n.attributes && n.attributes.class === 'cp-saved' && n.attributes['data-rule-id'] === 'p-other');
  assert.equal(conflictSvgLines[0].classList.contains('cp-conflict'), true, 'conflicting portal line marked red');
  const makeRoom = button('Make room');
  assert.equal(makeRoom.hidden, false, 'Make room button offered on overlap');
  saved = null;
  makeRoom.click();
  assert.ok(saved, 'Make room saves shortened conflicting portal');
  const shortened = saved.rules.find((x) => x.id === 'p-other');
  assert.equal(shortened.source.from, 0);
  assert.equal(shortened.source.to, 0.25, 'full-overlap Make room splits conflicting portal cleanly');
  assert.equal(button('Make room').hidden, true, 'Make room hides once conflict is resolved');
  // Partial overlap: existing 0..1, draft 0.6..1 -> Make room shortens existing to 0..0.6 without shrinking draft.
  document.dispatchEvent('keydown', { key: 'Escape', preventDefault() {} });
  const fullRule = { id: 'p-full', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '4', side: 'top', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
  editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [fullRule] }] } } });
  byLabel('This Mac, Laptop, right edge').onclick();
  for (let i = 0; i < 12; i++) byLabel('Source start').onkeydown({ key: 'ArrowRight' }); // 0 -> 0.6
  assert.equal(byLabel('Source start').attributes['aria-valuenow'], '60');
  assert.equal(button('Make room').hidden, false, 'Make room offered on partial overlap');
  saved = null;
  button('Make room').click();
  assert.equal(saved.rules[0].source.from, 0);
  assert.equal(saved.rules[0].source.to, 0.6, 'partial overlap Make room shortens conflicting portal to 0..0.6');
  assert.equal(byLabel('Source start').attributes['aria-valuenow'], '60', 'draft keeps its 0.6..1 range');

  // 9. Shared target edge shows warning and "Split edge" divides the target cleanly.
  const sharedA = { id: 'sa', source: { display: '1', side: 'left', from: 0, to: 1 }, target: { display: '3', side: 'bottom', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
  const sharedB = { id: 'sb', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '3', side: 'bottom', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
  editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [sharedA, sharedB] }] } } });
  const warn = byClass('cp-warn');
  assert.equal(warn.hidden, false, 'shared target edge warning shown');
  assert.match(byClass('cp-warn-text').textContent, /Return path is ambiguous/);
  saved = null;
  button('Split edge').click();
  assert.ok(saved, 'Split edge saves updated targets');
  assert.deepEqual({ from: saved.rules[0].target.from, to: saved.rules[0].target.to }, { from: 0, to: 0.5 });
  assert.deepEqual({ from: saved.rules[1].target.from, to: saved.rules[1].target.to }, { from: 0.5, to: 1 });
  assert.equal(byClass('cp-warn').hidden, true, 'warning disappears once target edge is split');

  // 10. Unnamed displays fall back gracefully to "display N".
  const unnamedMine = [{ id: '10', name: '10', x: 0, y: 0, w: 100, h: 100 }];
  const unnamedTheirs = [{ id: '20', name: '', x: 0, y: 0, w: 100, h: 100 }];
  editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine: unnamedMine, peers: [{ ...pc, displays: unnamedTheirs, rules: [] }] } } });
  assert.ok(byLabel('This Mac, display 1, right edge'), 'unnamed display falls back to display N');
  assert.ok(byLabel('Other computer, display 1, left edge'), 'empty-named peer display falls back to display N');

  // ---- Review fixes: coincident edge offsets, two-way local pair sync, compact halves, editing indicator, built-in short labels ----

  // 11. Coincident edges (horizontal & vertical): portal lines offset inward into each display so both stay visible and clickable.
  {
    const stacked = [
      { id: 'top', name: 'MSI MD342CQP', x: 0, y: 0, w: 200, h: 100 },
      { id: 'bot', name: 'Built-in Retina Display', x: 0, y: 100, w: 200, h: 100 },
    ];
    const rTop = { id: 'c-top', source: { display: 'top', side: 'bottom', from: 0, to: 1 }, target: { display: '3', side: 'left', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    const rBot = { id: 'c-bot', source: { display: 'bot', side: 'top', from: 0, to: 1 }, target: { display: '3', side: 'left', from: 0.5, to: 1 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine: stacked, peers: [{ ...pc, rules: [rTop, rBot] }] } } });
    const srcSvg = byClass('cp-mine').children[1];
    const edgeTopBottom = all(srcSvg).find((n) => n.attributes && n.attributes['aria-label'] === 'This Mac, MSI MD342CQP, bottom edge');
    const seamY = Number(edgeTopBottom.attributes.y1);
    const visTop = all(srcSvg).find((n) => n.attributes && n.attributes.class === 'cp-saved' && n.attributes['data-rule-id'] === 'c-top');
    const visBot = all(srcSvg).find((n) => n.attributes && n.attributes.class === 'cp-saved' && n.attributes['data-rule-id'] === 'c-bot');
    const hitTop = all(srcSvg).find((n) => n.attributes && n.attributes.class === 'cp-saved-hit' && n.attributes['data-rule-id'] === 'c-top');
    const hitBot = all(srcSvg).find((n) => n.attributes && n.attributes.class === 'cp-saved-hit' && n.attributes['data-rule-id'] === 'c-bot');
    assert.ok(Number(visTop.attributes.y1) < seamY - 1, 'top display bottom-edge portal shifts upward inside top display');
    assert.ok(Number(visBot.attributes.y1) > seamY + 1, 'bottom display top-edge portal shifts downward inside bottom display');
    assert.equal(hitTop.attributes['data-coincident'], 'true', 'coincident hit line marked for split hit width');
    assert.equal(hitBot.attributes['data-coincident'], 'true', 'second coincident hit line marked for split hit width');
    assert.equal(hitTop.attributes.y1, visTop.attributes.y1, 'hit line aligns with offset visual line');
    // Clicking the earlier portal enters edit mode while keeping both lines separated on opposite sides of the seam.
    hitTop.onclick();
    const activeBar = all(srcSvg).find((n) => n.attributes && n.attributes.class === 'cp-range');
    const otherVisBot = all(srcSvg).find((n) => n.attributes && n.attributes.class === 'cp-saved' && n.attributes['data-rule-id'] === 'c-bot');
    assert.ok(Number(activeBar.attributes.y1) < seamY - 1, 'active editing bar stays offset inside top display');
    assert.ok(Number(otherVisBot.attributes.y1) > seamY + 1, 'coincident saved portal stays offset inside bottom display during edit');
    document.dispatchEvent('keydown', { key: 'Escape', preventDefault() {} });

    // Vertical coincident edges (side-by-side displays).
    const sideBySide = [
      { id: 'L', name: 'LeftMon', x: 0, y: 0, w: 100, h: 100 },
      { id: 'R', name: 'RightMon', x: 100, y: 0, w: 100, h: 100 },
    ];
    const rL = { id: 'c-l', source: { display: 'L', side: 'right', from: 0, to: 1 }, target: { display: '3', side: 'top', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    const rR = { id: 'c-r', source: { display: 'R', side: 'left', from: 0, to: 1 }, target: { display: '3', side: 'top', from: 0.5, to: 1 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine: sideBySide, peers: [{ ...pc, rules: [rL, rR] }] } } });
    const srcSvgV = byClass('cp-mine').children[1];
    const edgeLR = all(srcSvgV).find((n) => n.attributes && n.attributes['aria-label'] === 'This Mac, LeftMon, right edge');
    const seamX = Number(edgeLR.attributes.x1);
    const visL = all(srcSvgV).find((n) => n.attributes && n.attributes.class === 'cp-saved' && n.attributes['data-rule-id'] === 'c-l');
    const visR = all(srcSvgV).find((n) => n.attributes && n.attributes.class === 'cp-saved' && n.attributes['data-rule-id'] === 'c-r');
    assert.ok(Number(visL.attributes.x1) < seamX - 1, 'left display right-edge portal shifts left inside left display');
    assert.ok(Number(visR.attributes.x1) > seamX + 1, 'right display left-edge portal shifts right inside right display');
  }

  // 12. Compact list rows: halves (top/bottom/left/right half), omitted 0–100%, ↔ vs →, and full aria-label.
  {
    const halfRules = [
      { id: 'h1', source: { display: '2', side: 'right', from: 0, to: 1 }, target: { display: '3', side: 'left', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' },
      { id: 'h2', source: { display: '2', side: 'left', from: 0.5, to: 1 }, target: { display: '3', side: 'bottom', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' },
      { id: 'h3', source: { display: '2', side: 'top', from: 0.5, to: 1 }, target: { display: '4', side: 'right', from: 0.2, to: 0.8 }, modifiers: ['Command'], key: '' },
    ];
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: halfRules }] } } });
    const texts = allByClass('cp-rule-text').map((n) => n.textContent);
    assert.equal(texts[0], 'MSI right ↔ ARZOPA left top half');
    assert.equal(texts[1], 'MSI left bottom half ↔ ARZOPA bottom left half');
    assert.equal(texts[2], 'MSI top right half ↔ Mini Display right 20–80%');
    const aria0 = allByClass('cp-rule')[0].attributes['aria-label'];
    assert.equal(aria0, 'Source: This Mac MSI right 0–100% → Destination: Office PC ARZOPA left 0–50%');
  }

  // 13. Editing indicator banner and keys-row scoping while editing an existing portal.
  {
    const editRule = { id: 'ed-1', source: { display: '2', side: 'right', from: 0, to: 1 }, target: { display: '3', side: 'left', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [editRule] }] } } });
    const banner = byClass('cp-edit-banner');
    const keysGroup = byClass('cp-keys-group');
    const keysLabel = all(keysGroup).find((n) => n.className === 'label');
    assert.equal(banner.hidden, true, 'edit banner hidden when not editing');
    assert.equal(keysGroup.classList.contains('cp-editing'), false, 'keys group not highlighted when not editing');
    assert.equal(keysLabel.textContent, 'Hold to go through', 'default keys label when not editing');

    byClass('cp-rule').click();
    assert.equal(banner.hidden, false, 'edit banner shown while editing');
    assert.equal(byClass('cp-edit-label').textContent, 'Editing: MSI right ↔ ARZOPA left top half', 'edit banner names the compact portal');
    assert.equal(keysGroup.classList.contains('cp-editing'), true, 'keys group visually scoped while editing');
    assert.equal(keysLabel.textContent, 'Keys for this portal', 'keys label explicitly applies to the edited portal');
    saved = null;
    byLabel('Shift').click();
    assert.deepEqual(Array.from(saved.rules[0].modifiers), ['Command', 'Shift'], 'keys row updates the edited portal directly');

    button('Done').click();
    assert.equal(banner.hidden, true, 'edit banner hides after Done');
    assert.equal(keysGroup.classList.contains('cp-editing'), false, 'keys group un-highlights after Done');
    assert.equal(keysLabel.textContent, 'Hold to go through', 'keys label restores after Done');
  }

  // 14. Local two-way portal lifecycle: edit updates pair, remove deletes pair, undo restores pair, conflict falls back to single rule.
  {
    const fwd = { id: 'lp1', source: { display: '1', side: 'left', from: 0, to: 1 }, target: { display: '2', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    const rev = { id: 'lp1_r', source: { display: '2', side: 'right', from: 0, to: 1 }, target: { display: '1', side: 'left', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, rules: [fwd, rev] }] } } });
    assert.equal(allByClass('cp-rule').length, 1, 'local pair shows as 1 row');
    assert.equal(byClass('cp-rule-text').textContent, 'Laptop left ↔ MSI right');

    // Editing updates both forward and reverse rules (range + keys).
    byClass('cp-rule').click();
    saved = null;
    byLabel('Source end').onkeydown({ key: 'ArrowLeft' }); // 1 -> 0.95
    assert.equal(saved.rules.length, 2, 'pair preserved on range edit');
    assert.equal(saved.rules.find((x) => x.id === 'lp1').source.to, 0.95);
    assert.equal(saved.rules.find((x) => x.id === 'lp1_r').target.to, 0.95, 'reverse target follows forward source');
    saved = null;
    byLabel('Shift').click();
    assert.deepEqual(Array.from(saved.rules.find((x) => x.id === 'lp1').modifiers), ['Command', 'Shift']);
    assert.deepEqual(Array.from(saved.rules.find((x) => x.id === 'lp1_r').modifiers), ['Command', 'Shift'], 'reverse rule mirrors updated modifiers');
    button('Done').click();

    // Removing removes both rules; Undo restores both.
    saved = null;
    byLabel('Remove').click();
    assert.equal(saved.rules.length, 0, 'removing a paired local portal removes both rules');
    assert.equal(allByClass('cp-rule').length, 0);
    saved = null;
    button('Undo').click();
    assert.equal(saved.rules.length, 2, 'Undo restores both rules of the local pair');

    // Adding a local portal when the reverse edge conflicts (reservedSources) saves only the single forward rule.
    const reservedTarget = [{ display: '2', side: 'right', from: 0, to: 1 }];
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, reservedSources: reservedTarget, rules: [] }] } } });
    byLabel('This Mac, Laptop, left edge').onclick();
    byLabel('Destination, MSI, right edge').onclick();
    saved = null;
    button('Add portal').click();
    assert.equal(saved.rules.length, 1, 'falls back to single forward rule when reverse edge conflicts');
    assert.equal(byClass('cp-rule-text').textContent, 'Laptop left → MSI right', 'single fallback local portal shows →');
  }

  // 15. Built-in display gets shorter label ("MacBook" on Mac) and full name tooltip.
  {
    const realMac = [
      { id: '1', name: 'Built-in Retina Display', x: 0, y: 100, w: 120, h: 80 },
      { id: '2', name: 'MSI MD342CQP', x: 0, y: 0, w: 300, h: 100 },
    ];
    const bRule = { id: 'b1', source: { display: '1', side: 'left', from: 0, to: 1 }, target: { display: '3', side: 'right', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine: realMac, peers: [{ ...pc, rules: [bRule] }] } } });
    const srcSvg = byClass('cp-mine').children[1];
    const dispLabels = all(srcSvg).filter((n) => n.tag === 'text').map((n) => n.textContent);
    const dispTitles = all(srcSvg).filter((n) => n.tag === 'rect').map((r) => (r.children.find((c) => c.tag === 'title') || {}).textContent);
    assert.ok(dispLabels.includes('MacBook'), 'Mac built-in display uses short MacBook label in SVG');
    assert.ok(dispTitles.includes('Built-in Retina Display'), 'full built-in display name preserved in SVG tooltip');
    assert.equal(byClass('cp-rule-text').textContent, 'MacBook left ↔ ARZOPA right top half', 'compact row uses MacBook label');
    assert.ok(byClass('cp-rule').attributes['aria-label'].includes('Built-in Retina Display'), 'aria-label preserves full display name');
  }

  // ---- Keyboard shortcuts (1-7) and icons (8-11) ----

  // 16. Delete / Backspace removes the selected (being edited) portal and is undoable; ignored outside card or in select/input.
  {
    const k1 = { id: 'k1', source: { display: '1', side: 'left', from: 0, to: 0.5 }, target: { display: '3', side: 'bottom', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    const k2 = { id: 'k2', source: { display: '1', side: 'right', from: 0, to: 0.5 }, target: { display: '4', side: 'top', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [k1, k2] }] } } });
    // Not editing: Backspace does nothing.
    editor.el.focus();
    saved = null;
    document.dispatchEvent('keydown', { key: 'Backspace', preventDefault() {} });
    assert.equal(saved, null, 'Backspace does nothing when no portal is being edited');
    // Edit k1, focus outside card -> Backspace does nothing.
    allByClass('cp-rule')[0].click();
    const outside = document.createElement('div');
    outside.focus();
    saved = null;
    document.dispatchEvent('keydown', { key: 'Backspace', target: outside, preventDefault() {} });
    assert.equal(saved, null, 'Backspace ignored when focus is outside portal card');
    // Focus inside key <select> and text <input> -> shortcuts do not steal keys.
    const keySelect = byLabel('Additional shortcut key');
    keySelect.focus();
    saved = null;
    document.dispatchEvent('keydown', { key: 'Delete', target: keySelect, preventDefault() {} });
    document.dispatchEvent('keydown', { key: 'Enter', target: keySelect, preventDefault() {} });
    document.dispatchEvent('keydown', { key: 'ArrowDown', altKey: true, target: keySelect, preventDefault() {} });
    assert.equal(saved, null, 'Delete/Enter/Alt+Arrow ignored while focus is in select');
    assert.equal(button('Done').hidden, false, 'Enter in select did not exit edit mode');
    const textInput = document.createElement('input');
    saved = null;
    document.dispatchEvent('keydown', { key: 'Backspace', target: textInput, preventDefault() {} });
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, target: textInput, preventDefault() {} });
    assert.equal(saved, null, 'Backspace and Cmd+Z ignored in text input');
    // Focus outside card -> Cmd+Z / Enter / Option+Arrow / Tab ignored.
    outside.focus();
    saved = null;
    document.dispatchEvent('keydown', { key: 'ArrowDown', altKey: true, target: outside, preventDefault() {} });
    document.dispatchEvent('keydown', { key: 'Enter', target: outside, preventDefault() {} });
    document.dispatchEvent('keydown', { key: 'Tab', target: outside, preventDefault() {} });
    assert.equal(saved, null, 'Option+Arrow ignored outside portal card');
    assert.equal(button('Done').hidden, false, 'Enter outside card did not exit edit mode');
    assert.equal(document.activeElement, outside, 'Tab outside card did not steal focus');
    // Focus inside portal card -> Backspace removes edited portal k1.
    editor.el.focus();
    saved = null;
    document.dispatchEvent('keydown', { key: 'Backspace', preventDefault() {} });
    assert.equal(saved.rules.length, 1, 'Backspace removes edited portal');
    assert.equal(saved.rules[0].id, 'k2');
    // Undo via Cmd+Z restores k1; then Delete removes it again.
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.equal(saved.rules.length, 2, 'Cmd+Z restores portal removed with Backspace');
    allByClass('cp-rule')[1].click();
    saved = null;
    document.dispatchEvent('keydown', { key: 'Delete', preventDefault() {} });
    assert.equal(saved.rules.length, 1, 'Delete key removes edited portal');
    assert.equal(saved.rules[0].id, 'k1');
  }

  // 17. Return: "Done" while editing, "Add portal" while drafting when Add is enabled.
  {
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [] }] } } });
    // Pick only source edge -> Add disabled -> Enter does nothing.
    byLabel('This Mac, Laptop, left edge').onclick();
    saved = null;
    document.dispatchEvent('keydown', { key: 'Enter', preventDefault() {} });
    assert.equal(saved, null, 'Enter does not add when Add portal is disabled');
    // Pick destination edge -> Add enabled -> Enter adds portal.
    byLabel('Other computer, ARZOPA, top edge').onclick();
    assert.equal(button('Add portal').disabled, false);
    saved = null;
    document.dispatchEvent('keydown', { key: 'Enter', preventDefault() {} });
    assert.ok(saved && saved.rules.length === 1, 'Enter adds portal while drafting when Add is enabled');
    // Click row to edit -> Enter exits edit ("Done").
    byClass('cp-rule').click();
    assert.equal(button('Done').hidden, false);
    document.dispatchEvent('keydown', { key: 'Enter', preventDefault() {} });
    assert.equal(button('Done').hidden, true, 'Enter acts as Done while editing');
    assert.equal(byLabel('Source start'), undefined, 'handles clear after Enter Done');
  }

  // 18. Cmd+Z / Shift+Cmd+Z undo & redo for every change (add, remove, resize, move, keys, make room, whole edge, reverse), per peer, bounded.
  {
    const pA = { id: 'peerA', name: 'Alpha', os: 'mac', displays: theirs, rules: [] };
    const pB = { id: 'peerB', name: 'Beta', os: 'mac', displays: theirs, rules: [] };
    const localP = { id: 'self', name: 'This Mac', os: 'mac', local: true, displays: mine, rules: [] };
    const multiState = { kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [pA, pB, localP] } } };
    editor.update(multiState);
    // Add on peerA
    byLabel('This Mac, Laptop, left edge').onclick();
    byLabel('Other computer, ARZOPA, bottom edge').onclick();
    saved = null;
    button('Add portal').click();
    assert.equal(saved.rules.length, 1);
    const addedId = saved.rules[0].id;
    // Undo add -> 0 rules, Redo add -> 1 rule
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.equal(saved.rules.length, 0, 'Cmd+Z undoes Add');
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, preventDefault() {} });
    assert.equal(saved.rules.length, 1, 'Shift+Cmd+Z redoes Add');
    // Edit: resize handle + toggle Shift key + select KeyA
    byClass('cp-rule').click();
    saved = null;
    byLabel('Source end').onkeydown({ key: 'ArrowLeft' }); // 1 -> 0.95
    assert.equal(saved.rules[0].source.to, 0.95);
    saved = null;
    byLabel('Shift').click();
    assert.deepEqual(Array.from(saved.rules[0].modifiers), ['Command', 'Shift']);
    // Additional key select change is undoable & redoable
    const extraKeySel = byLabel('Additional shortcut key');
    saved = null;
    extraKeySel.value = 'KeyK';
    extraKeySel.onchange();
    assert.equal(saved.rules[0].key, 'KeyK');
    editor.el.focus();
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.equal(saved.rules[0].key, '', 'Cmd+Z undoes key select change');
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, preventDefault() {} });
    assert.equal(saved.rules[0].key, 'KeyK', 'Shift+Cmd+Z redoes key select change');
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} }); // back to ''
    // Undo key toggle -> Command only; Redo -> Command+Shift
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.deepEqual(Array.from(saved.rules[0].modifiers), ['Command'], 'Cmd+Z undoes key change');
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, preventDefault() {} });
    assert.deepEqual(Array.from(saved.rules[0].modifiers), ['Command', 'Shift'], 'Shift+Cmd+Z redoes key change');
    // Undo key + undo resize -> back to source.to === 1
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.equal(saved.rules[0].source.to, 1, 'Cmd+Z undoes handle resize');
    assert.equal(byLabel('Source end').attributes['aria-valuenow'], '100', 'active edit handle syncs on undo');
    // Whole edge from partial range is undoable
    byLabel('Source end').onkeydown({ key: 'ArrowLeft' }); // 0.95
    button('Done').click();
    byLabel('Portal actions').click();
    saved = null;
    menuItem('Whole edge').click();
    assert.equal(saved.rules[0].source.to, 1, 'Whole edge expands to 1');
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.equal(saved.rules[0].source.to, 0.95, 'Cmd+Z undoes Whole edge');
    // Make room is undoable
    byLabel('This Mac, Laptop, left edge').onclick();
    saved = null;
    button('Make room').click();
    assert.ok(saved.rules[0].source.to < 0.95, 'Make room shortens conflicting rule');
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.equal(saved.rules[0].source.to, 0.95, 'Cmd+Z undoes Make room');
    document.dispatchEvent('keydown', { key: 'Escape', preventDefault() {} });
    // Per-peer isolation: switch to peerB, add & undo does not affect peerA, and returning to peerA preserves peerA history
    button('Beta').click();
    byLabel('This Mac, Laptop, right edge').onclick();
    byLabel('Other computer, Mini Display, left edge').onclick();
    saved = null;
    button('Add portal').click();
    assert.equal(saved.peer, 'peerB');
    assert.equal(saved.rules.length, 1);
    button('Alpha').click();
    editor.el.focus();
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, preventDefault() {} });
    assert.equal(saved.peer, 'peerA', 'peerA keeps its own redo history across peer switches');
    // Reverse on local peer is undoable and redoable
    const singleLocal = { id: 'rev-u', source: { display: '1', side: 'left', from: 0, to: 0.5 }, target: { display: '2', side: 'right', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localP, rules: [singleLocal] }] } } });
    byLabel('Portal actions').click();
    saved = null;
    menuItem('Reverse direction').click();
    assert.equal(saved.rules[0].source.display, '2', 'Reverse swapped source to display 2');
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.equal(saved.rules[0].source.display, '1', 'Cmd+Z undoes Reverse');
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, preventDefault() {} });
    assert.equal(saved.rules[0].source.display, '2', 'Shift+Cmd+Z redoes Reverse');
    // Bounded history: > 25 edits stay bounded at 25 undo steps
    const boundRule = { id: 'bnd', source: { display: '1', side: 'left', from: 0, to: 0.5 }, target: { display: '3', side: 'bottom', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ id: 'boundPeer', name: 'Bound', os: 'mac', displays: theirs, rules: [boundRule] }] } } });
    byClass('cp-rule').click();
    for (let i = 0; i < 30; i++) {
      byLabel('Source end').onkeydown({ key: i % 2 === 0 ? 'ArrowRight' : 'ArrowLeft', shiftKey: true });
    }
    let undoCount = 0;
    for (let i = 0; i < 40; i++) {
      saved = null;
      document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
      if (saved) undoCount++;
    }
    assert.equal(undoCount, 25, 'history is bounded per peer (25 entries)');
  }

  // 19. Shift+Arrow moves handle in 1% steps (Arrow stays 5%), focus stays on handle.
  {
    const fineRule = { id: 'f1', source: { display: '1', side: 'left', from: 0.2, to: 0.6 }, target: { display: '3', side: 'bottom', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [fineRule] }] } } });
    byClass('cp-rule').click();
    const srcEnd = byLabel('Source end');
    srcEnd.focus();
    saved = null;
    srcEnd.onkeydown({ key: 'ArrowRight', shiftKey: true });
    assert.equal(saved.rules[0].source.to, 0.61, 'Shift+ArrowRight moves handle by 1%');
    assert.equal(document.activeElement.attributes['aria-label'], 'Source end', 'focus stays on handle after redraw');
    saved = null;
    byLabel('Source end').onkeydown({ key: 'ArrowLeft', shiftKey: true });
    assert.equal(saved.rules[0].source.to, 0.6, 'Shift+ArrowLeft moves handle back by 1%');
    saved = null;
    byLabel('Source end').onkeydown({ key: 'ArrowRight' });
    assert.equal(saved.rules[0].source.to, 0.65, 'plain ArrowRight still moves handle by 5%');
  }

  // 20. Option/Alt+Arrow moves the whole selected portal along its edge, keeping length, clamped.
  {
    const moveRule = { id: 'm1', source: { display: '1', side: 'left', from: 0.1, to: 0.4 }, target: { display: '3', side: 'bottom', from: 0.6, to: 0.9 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [moveRule] }] } } });
    byClass('cp-rule').click();
    // Vertical source edge: Option+ArrowDown shifts from 0.1..0.4 -> 0.15..0.45 (keeps 0.3 length)
    saved = null;
    document.dispatchEvent('keydown', { key: 'ArrowDown', altKey: true, preventDefault() {} });
    assert.deepEqual({ from: saved.rules[0].source.from, to: saved.rules[0].source.to }, { from: 0.15, to: 0.45 }, 'Option+ArrowDown slides vertical portal down keeping length');
    // Option+ArrowUp clamps at 0..0.3
    for (let i = 0; i < 6; i++) document.dispatchEvent('keydown', { key: 'ArrowUp', altKey: true, preventDefault() {} });
    assert.deepEqual({ from: saved.rules[0].source.from, to: saved.rules[0].source.to }, { from: 0, to: 0.3 }, 'Option+ArrowUp clamps at 0 while keeping length');
    // Focus destination handle: Option+ArrowRight moves horizontal destination edge and clamps at 0.7..1
    byLabel('Destination start').focus();
    saved = null;
    document.dispatchEvent('keydown', { key: 'ArrowRight', altKey: true, preventDefault() {} });
    assert.deepEqual({ from: saved.rules[0].target.from, to: saved.rules[0].target.to }, { from: 0.65, to: 0.95 }, 'Option+ArrowRight slides destination horizontal portal right');
    document.dispatchEvent('keydown', { key: 'ArrowRight', altKey: true, preventDefault() {} });
    document.dispatchEvent('keydown', { key: 'ArrowRight', altKey: true, preventDefault() {} });
    assert.deepEqual({ from: saved.rules[0].target.from, to: saved.rules[0].target.to }, { from: 0.7, to: 1 }, 'Option+ArrowRight clamps at 1 keeping length');
    // Option+Arrow move is undoable via Cmd+Z
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.deepEqual({ from: saved.rules[0].target.from, to: saved.rules[0].target.to }, { from: 0.65, to: 0.95 }, 'Cmd+Z undoes Option+Arrow move');
  }

  // 21. Tab / Shift+Tab move between portals (focus and highlight), Enter edits.
  {
    const t1 = { id: 'tab-1', source: { display: '1', side: 'left', from: 0, to: 0.5 }, target: { display: '3', side: 'bottom', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    const t2 = { id: 'tab-2', source: { display: '1', side: 'right', from: 0, to: 0.5 }, target: { display: '4', side: 'top', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [t1, t2] }] } } });
    editor.el.focus();
    document.dispatchEvent('keydown', { key: 'Tab', preventDefault() {} });
    const rows = allByClass('cp-rule');
    assert.equal(document.activeElement, rows[0], 'Tab focuses first portal row');
    assert.equal(rows[0].classList.contains('cp-hover'), true, 'Tab highlights focused portal');
    document.dispatchEvent('keydown', { key: 'Tab', preventDefault() {} });
    assert.equal(document.activeElement, rows[1], 'second Tab moves focus to second portal');
    assert.equal(rows[1].classList.contains('cp-hover'), true, 'second portal highlighted');
    assert.equal(rows[0].classList.contains('cp-hover'), false, 'first portal un-highlighted');
    document.dispatchEvent('keydown', { key: 'Tab', shiftKey: true, preventDefault() {} });
    assert.equal(document.activeElement, rows[0], 'Shift+Tab moves focus back to first portal');
    assert.equal(rows[0].classList.contains('cp-hover'), true, 'first portal re-highlighted');
    document.dispatchEvent('keydown', { key: 'Enter', preventDefault() {} });
    assert.equal(button('Done').hidden, false, 'Enter starts editing the focused portal');
    assert.match(byClass('cp-edit-label').textContent, /Laptop left/, 'editing the focused portal');
    // Pressing Enter again on the currently edited portal row finishes editing ("Done").
    document.dispatchEvent('keydown', { key: 'Enter', preventDefault() {} });
    assert.equal(button('Done').hidden, true, 'Enter on already-edited portal row acts as Done');
  }

  // 22. Double-click on an edge in the drawing selects the whole edge (0-100%).
  {
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [] }] } } });
    byLabel('This Mac, Laptop, left edge').onclick();
    for (let i = 0; i < 6; i++) byLabel('Source end').onkeydown({ key: 'ArrowLeft' }); // 0..0.7
    assert.equal(byLabel('Source end').attributes['aria-valuenow'], '70');
    byLabel('This Mac, Laptop, left edge').ondblclick({});
    assert.equal(byLabel('Source start').attributes['aria-valuenow'], '0', 'double-click edge resets start to 0%');
    assert.equal(byLabel('Source end').attributes['aria-valuenow'], '100', 'double-click edge expands end to 100%');
    // Double-click while editing saves 0-100% directly and is undoable
    const partRule = { id: 'dbl-1', source: { display: '1', side: 'left', from: 0.2, to: 0.7 }, target: { display: '3', side: 'bottom', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...pc, rules: [partRule] }] } } });
    byClass('cp-rule').click();
    saved = null;
    byLabel('This Mac, Laptop, left edge').ondblclick({});
    assert.deepEqual({ from: saved.rules[0].source.from, to: saved.rules[0].source.to }, { from: 0, to: 1 }, 'double-click edge while editing saves 0-100%');
    saved = null;
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    assert.deepEqual({ from: saved.rules[0].source.from, to: saved.rules[0].source.to }, { from: 0.2, to: 0.7 }, 'Cmd+Z undoes double-click whole edge');
    // Double-click directly on active range bar (cp-range) also expands to 0-100%
    const activeRangeBar = all(byClass('cp-mine').children[1]).find((n) => n.attributes && n.attributes.class === 'cp-range');
    saved = null;
    activeRangeBar.ondblclick({});
    assert.deepEqual({ from: saved.rules[0].source.from, to: saved.rules[0].source.to }, { from: 0, to: 1 }, 'double-click on active cp-range bar selects whole edge');
    // Double-click directly on saved portal hit line (cp-saved-hit) expands to 0-100%
    document.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
    button('Done').click();
    const savedHit = all(byClass('cp-mine').children[1]).find((n) => n.attributes && n.attributes.class === 'cp-saved-hit' && n.attributes['data-rule-id'] === 'dbl-1');
    saved = null;
    savedHit.ondblclick({});
    assert.deepEqual({ from: saved.rules[0].source.from, to: saved.rules[0].source.to }, { from: 0, to: 1 }, 'double-click on saved portal line selects whole edge');
    button('Done').click();
  }

  // 23. Icons: menu items + hints, dimmed no-key dash, display glyphs (laptop/monitor/portrait), warning triangles.
  {
    const glyphMine = [
      { id: 'b', name: 'Built-in Retina Display', x: 0, y: 0, w: 140, h: 90 },
      { id: 'p', name: 'Vertical Dell', x: 140, y: 0, w: 80, h: 140 },
    ];
    const glyphTheirs = [
      { id: 'm', name: 'Studio', x: 0, y: 0, w: 160, h: 100 },
    ];
    const noKeyRule = { id: 'nk', source: { display: 'b', side: 'left', from: 0, to: 1 }, target: { display: 'm', side: 'right', from: 0, to: 1 }, modifiers: [], key: '' };
    const portRule = { id: 'pt', source: { display: 'p', side: 'right', from: 0, to: 1 }, target: { display: 'm', side: 'right', from: 0, to: 1 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine: glyphMine, peers: [{ ...pc, displays: glyphTheirs, rules: [noKeyRule, portRule] }] } } });

    // Item 8: Context menu icons & shortcut hints
    allByClass('cp-actions')[0].click();
    const expectedIcons = [
      ['Edit', 'edit', '⏎'],
      ['Choose new target', 'target', ''],
      ['Reverse direction', 'reverse', ''],
      ['Whole edge', 'expand', ''],
      ['Remove', 'trash', '⌫'],
    ];
    for (const [lbl, ico, hint] of expectedIcons) {
      const item = menuItem(lbl);
      assert.ok(item, `menu item ${lbl} exists`);
      const svgIco = all(item).find((n) => n.tag === 'svg' && n.attributes && n.attributes['data-icon'] === ico);
      assert.ok(svgIco, `menu item ${lbl} has ${ico} icon`);
      const hintEl = all(item).find((n) => n.className === 'cp-menu-hint');
      assert.equal(hintEl ? hintEl.textContent : '', hint, `menu item ${lbl} shortcut hint`);
    }
    assert.ok(menuItem('Remove').className.split(' ').includes('danger'), 'Remove item marked danger for red trash icon');
    document.dispatchEvent('keydown', { key: 'Escape', preventDefault() {} });

    // Item 9: Dimmed dash for no key, accessible label preserved
    const keysNodes = allByClass('cp-keys');
    assert.equal(keysNodes[0].textContent, '—', 'no-key row displays dimmed dash');
    assert.ok(keysNodes[0].className.split(' ').includes('cp-keys-none'), 'no-key dash has dimmed class');
    assert.equal(keysNodes[0].attributes['aria-label'], 'No key', 'no-key dash preserves accessible label');
    assert.equal(keysNodes[1].textContent, '⌘', 'keyed row still displays its key');

    // Item 10: Display glyphs in SVG drawing and list rows (laptop, portrait, monitor)
    const srcSvg = byClass('cp-mine').children[1];
    const dstSvg = byClass('cp-theirs').children[1];
    const srcSvgIcons = all(srcSvg).filter((n) => n.attributes && n.attributes.class === 'cp-disp-glyph').map((n) => n.attributes['data-icon']);
    const dstSvgIcons = all(dstSvg).filter((n) => n.attributes && n.attributes.class === 'cp-disp-glyph').map((n) => n.attributes['data-icon']);
    assert.deepEqual(srcSvgIcons, ['laptop', 'portrait'], 'drawing shows laptop for built-in and portrait for height > width');
    assert.deepEqual(dstSvgIcons, ['monitor'], 'drawing shows monitor for external landscape display');
    const row0Icons = all(allByClass('cp-rule')[0]).filter((n) => n.tag === 'svg' && n.attributes && n.attributes.class === 'cp-disp-ico').map((n) => n.attributes['data-icon']);
    const row1Icons = all(allByClass('cp-rule')[1]).filter((n) => n.tag === 'svg' && n.attributes && n.attributes.class === 'cp-disp-ico').map((n) => n.attributes['data-icon']);
    assert.deepEqual(row0Icons, ['laptop', 'monitor'], 'list row 0 shows laptop + monitor glyphs');
    assert.deepEqual(row1Icons, ['portrait', 'monitor'], 'list row 1 shows portrait + monitor glyphs');

    // Item 11: Warning triangle on shared-target warning and overlap warning
    const warnEl = byClass('cp-warn');
    assert.equal(warnEl.hidden, false, 'shared-target warning visible');
    assert.ok(all(warnEl).some((n) => n.tag === 'svg' && n.attributes && n.attributes['data-icon'] === 'warn'), 'shared-target warning has warning triangle icon');
    // Overlap warning on status line
    const statusEl = byClass('cp-status');
    const statusWarnIco = all(statusEl).find((n) => n.tag === 'svg' && n.attributes && n.attributes['data-icon'] === 'warn');
    assert.equal(statusWarnIco.hidden, true, 'no warning triangle before overlap');
    byLabel('This Mac, Built-in Retina Display, left edge').onclick();
    assert.equal(statusWarnIco.hidden, false, 'overlap warning shows warning triangle icon');
    document.dispatchEvent('keydown', { key: 'Escape', preventDefault() {} });
    // Reverse overlap warning in list status bar shows warning triangle; normal remove status hides it
    const rA = { id: 'la', source: { display: '1', side: 'left', from: 0, to: 0.5 }, target: { display: '2', side: 'right', from: 0.2, to: 0.7 }, modifiers: ['Command'], key: '' };
    const rB = { id: 'lb', source: { display: '2', side: 'right', from: 0.5, to: 1 }, target: { display: '1', side: 'bottom', from: 0, to: 0.5 }, modifiers: ['Command'], key: '' };
    editor.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine, peers: [{ ...localPeer, rules: [rA, rB] }] } } });
    allByClass('cp-actions')[0].click();
    menuItem('Reverse direction').click();
    const listWarnIco = all(listStatus()).find((n) => n.tag === 'svg' && n.attributes && n.attributes['data-icon'] === 'warn');
    assert.equal(listWarnIco.hidden, false, 'reverse overlap warning shows warning triangle icon');
    allByClass('cp-remove')[0].click();
    assert.equal(listWarnIco.hidden, true, 'Portal removed status hides warning triangle icon');
  }
}

console.log('cursor portal editor: switch, visual pick, keys, add, edit in place, drag, hover, make room, split target, undo, Escape, remove, context menu, local/remote reverse passed');

// Windows and Linux: the state comes as s.kvmState (s.input is the mode there), with Windows' key names and Ctrl+Z/Ctrl+Shift+Z.
{
  const wListeners = {};
  const wDoc = {
    activeElement: null,
    head: null,
    createElement: (tag) => new Element(tag),
    createElementNS: (_ns, tag) => new Element(tag),
    createTextNode: (text) => ({ textContent: text }),
    addEventListener: (type, fn) => { (wListeners[type] = wListeners[type] || []).push(fn); },
    dispatchEvent: (type, ev) => { for (const fn of wListeners[type] || []) fn(ev); },
  };
  let wSaved = null;
  const wctx = {
    ...ctx,
    document: wDoc,
    navigator: { platform: 'Win32' },
    macshare: { setPortals(arg) { wSaved = arg; }, setKvm(v) { kvm = v; } },
  };
  wctx.window = wctx; wctx.self = wctx;
  vm.createContext(wctx);
  for (const file of ['mac/control.js', 'shared/cursor-portals.js', 'shared/ui/ui-cursor-portals.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'), wctx, { filename: file });
  }
  const w = vm.runInContext('CursorPortalsUI.create()', wctx);
  const winMine = [{ id: '1', name: 'Built-in screen', x: 0, y: 0, w: 100, h: 100 }];
  const winRule = { id: 'w1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '3', side: 'left', from: 0, to: 1 }, modifiers: ['Control'], key: '' };
  w.update({ client: { id: 'peer', os: 'mac' }, kvm: { portalsOn: true }, input: 'home',
    kvmState: { mode: 'home', portals: { supported: true, on: true, mine: winMine, peers: [{ ...pc, os: 'mac', rules: [winRule] }] } } });
  const nodes = all(w.el);
  assert.equal(w.el.hidden, false, 'the card shows on Windows');
  assert.ok(nodes.some((n) => n.textContent === 'This PC'), 'this computer is called This PC');
  assert.ok(nodes.some((n) => n.tag === 'button' && n.textContent === 'Win'), 'Command is the Windows key');
  const winSvg = nodes.find((n) => n.className && n.className.split(' ').includes('cp-mine')).children[1];
  assert.ok(all(winSvg).some((n) => n.tag === 'text' && n.textContent === 'Built-in'), 'non-Mac built-in display uses Built-in short label');
  assert.ok(all(winSvg).some((n) => n.tag === 'title' && n.textContent === 'Built-in screen'), 'non-Mac built-in display keeps full name tooltip');
  // Windows context menu uses Enter / Del shortcut hints
  nodes.find((n) => n.className === 'cp-actions').click();
  const wMenu = all(w.el).find((n) => n.className === 'cp-menu');
  const wHints = all(wMenu).filter((n) => n.className === 'cp-menu-hint').map((n) => n.textContent);
  assert.deepEqual(wHints, ['Enter', 'Del'], 'Windows menu hints use Enter and Del');
  wDoc.dispatchEvent('keydown', { key: 'Escape', preventDefault() {} });
  // Windows uses Ctrl+Z / Ctrl+Shift+Z (not Meta+Z)
  wSaved = null;
  all(w.el).find((n) => n.className === 'cp-remove').click();
  assert.equal(wSaved.rules.length, 0);
  wDoc.activeElement = w.el;
  wSaved = null;
  wDoc.dispatchEvent('keydown', { key: 'z', metaKey: true, preventDefault() {} });
  assert.equal(wSaved, null, 'Meta+Z does not undo on Windows');
  wDoc.dispatchEvent('keydown', { key: 'z', ctrlKey: true, preventDefault() {} });
  assert.equal(wSaved.rules.length, 1, 'Ctrl+Z undoes on Windows');
  wSaved = null;
  wDoc.dispatchEvent('keydown', { key: 'z', ctrlKey: true, shiftKey: true, preventDefault() {} });
  assert.equal(wSaved.rules.length, 0, 'Ctrl+Shift+Z redoes on Windows');
}

// German localization sanity check: compact halves, Bearbeitet banner, Entfernen in both list button and menu, Keine Taste aria-label on dimmed dash.
{
  const I18n = require('../i18n.js');
  const deCtx = { ...ctx, I18n: I18n.create('de') };
  deCtx.window = deCtx; deCtx.self = deCtx;
  vm.createContext(deCtx);
  for (const file of ['mac/control.js', 'shared/cursor-portals.js', 'shared/ui/ui-cursor-portals.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../..', file), 'utf8'), deCtx, { filename: file });
  }
  const de = vm.runInContext('CursorPortalsUI.create()', deCtx);
  const deMine = [
    { id: '1', name: 'MSI MD342CQP', x: 0, y: 0, w: 200, h: 100 },
    { id: '2', name: 'Built-in Retina Display', x: 0, y: 100, w: 120, h: 80 },
  ];
  const deTheirs = [{ id: '3', name: 'ARZOPA', x: 0, y: 0, w: 100, h: 100 }];
  const deRule = { id: 'de1', source: { display: '1', side: 'right', from: 0, to: 1 }, target: { display: '3', side: 'left', from: 0, to: 0.5 }, modifiers: [], key: '' };
  de.update({ kvm: { portalsOn: true }, input: { where: 'home', portals: { supported: true, on: true, mine: deMine, peers: [{ id: 'mini', name: 'Mac mini', os: 'mac', displays: deTheirs, rules: [deRule] }] } } });
  const deNodes = all(de.el);
  const deRowText = deNodes.find((n) => n.className === 'cp-rule-text').textContent;
  assert.equal(deRowText, 'MSI MD342CQP rechts ↔ ARZOPA links obere Hälfte', 'German compact row uses obere Hälfte and omits 0–100%');
  const deKeys = deNodes.find((n) => n.className && n.className.split(' ').includes('cp-keys'));
  assert.equal(deKeys.textContent, '—', 'German no-key row uses dimmed dash');
  assert.equal(deKeys.attributes['aria-label'], 'Keine Taste', 'German no-key dash preserves localized aria-label');
  const deRemoveBtn = deNodes.find((n) => n.className === 'cp-remove');
  assert.equal(deRemoveBtn.attributes['aria-label'], 'Entfernen', 'German list remove button says Entfernen');
  const deActionsBtn = deNodes.find((n) => n.className === 'cp-actions');
  deActionsBtn.click();
  const deMenu = all(de.el).find((n) => n.className === 'cp-menu');
  assert.ok(all(deMenu).some((n) => n.attributes && n.attributes.role === 'menuitem' && menuItemLabel(n) === 'Entfernen'), 'German context menu says Entfernen');
  const deRow = deNodes.find((n) => n.className === 'cp-rule');
  deRow.click();
  const deEditLabel = all(de.el).find((n) => n.className === 'cp-edit-label').textContent;
  assert.equal(deEditLabel, 'Bearbeitet: MSI MD342CQP rechts ↔ ARZOPA links obere Hälfte', 'German editing banner says Bearbeitet');
}
