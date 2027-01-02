// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Clipboard and Notifications (shared/ui/ui-feed.js): leaving the page closes its settings (#484), and search
// (shared/ui/ui-search.js) still finds a setting in there and opens them.
// Run with: node shared/test/feed-settings.js
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const observers = [];
const timers = [];
class Node {
  constructor(tag, opts = {}, children = []) {
    this.tag = tag; this.value = ''; this.dataset = {}; this.style = { setProperty() {} }; this.children = []; this._hidden = false;
    const { class: cls = '', text = '', attrs, ...rest } = opts;
    Object.assign(this, rest, { className: cls, textContent: text });
    this.classList = { contains: (c) => this.className.split(' ').includes(c), add() {}, remove() {}, toggle() {} };
    this.append(...children.filter(Boolean));
  }
  get hidden() { return this._hidden; }
  set hidden(v) { this._hidden = !!v; for (const o of observers) if (o.target === this) o.fn(); }
  append(...items) { for (const c of items) { c.parentElement = this; this.children.push(c); } }
  prepend(c) { this.append(c); }
  replaceChildren(...items) { this.children = []; this.append(...items); }
  all(cls) { return this.children.flatMap((c) => [...(c.classList.contains(cls) ? [c] : []), ...c.all(cls)]); }
  querySelectorAll(sel) { return sel[0] === '.' ? this.all(sel.slice(1)) : []; }
  querySelector(sel) { // '.feed-settings' or ':scope > .text > .label'
    if (sel[0] === '.') return this.all(sel.slice(1))[0] || null;
    return sel.split(' > ').slice(1).reduce((n, s) => n && n.children.find((c) => c.classList.contains(s.slice(1))) || null, this);
  }
  closest(sel) { for (let n = this; n; n = n.parentElement) if (n.classList.contains(sel.slice(1))) return n; return null; }
  setAttribute() {} addEventListener(type, fn) { this['on' + type] = fn; } focus() {} remove() {} scrollIntoView() {}
}

const el = (...a) => new Node(...a);
const pages = { clipboard: el('section'), other: el('section') };
const go = (id) => { for (const [k, p] of Object.entries(pages)) if (k !== id) p.hidden = true; pages[id].hidden = false; };
const row = (label) => el('div', { class: 'row' }, [el('div', { class: 'text' }, [el('div', { class: 'label', text: label }), el('div', { class: 'hint' })])]);
const overlays = [];
const UI = {
  iconFor: () => '', lineIcon: () => UI.el('i'),
  el, go, peek() {}, icon: () => el('svg'), gearButton: (onclick) => el('button', { class: 'gear-btn', onclick }),
  button: (text, onclick) => el('button', { text, onclick }), switch: () => el('switch'),
  row: (label) => Object.assign(row(label), { setHint() {} }), card: (title, children) => el('div', { class: 'card' }, children),
  deviceKind: () => 'computer', peer: () => ({}), api: {}, state: {},
  tabs: [{ id: 'clipboard' }, { id: 'other' }], baseOf: (d) => d.id, pageEl: (id) => pages[id],
};
const context = {
  UI, I18n: { t: (s) => s }, navigator: { platform: 'MacIntel' }, setTimeout: (fn) => timers.push(fn), requestAnimationFrame() {},
  window: { addEventListener() {}, TDSearch: { forApp: () => [], match: (q, all) => all.filter((e) => e.t === q) } },
  MutationObserver: class { constructor(fn) { this.fn = fn; } observe(target) { observers.push({ target, fn: this.fn }); } },
  document: {
    readyState: 'complete', createElementNS: () => el('svg'), getElementById: () => null,
    querySelectorAll: (sel) => (sel.includes('.nav-item')
      ? Object.keys(pages).map((id) => ({ dataset: { base: id }, querySelector: () => ({ textContent: id }) }))
      : []),
    body: { append: (n) => overlays.push(n) },
  },
};
vm.createContext(context);
vm.runInContext(src('ui-hub.js').match(/^ {2}UI\.onShown = [\s\S]*?^ {2}};$/m)[0], context);
vm.runInContext(src('ui-feed.js'), context);
vm.runInContext(src('ui-search.js'), context);
timers.length = 0;

const body = el('div', { class: 'page-body' });
pages.clipboard.append(body); // as the shells do, before the page is built
const keepFor = row('Keep for');
UI.feedPage(body, { kind: 'clip', feature: 'clipboard', settings: [UI.card('Options', [row('Pause Recent'), keepFor])] });
const drawn = []; // the shells' UI.renderOf: drawing hides what doesn't apply (Keep for, with history off)
UI.renderOf = (id) => { drawn.push(id); keepFor.hidden = true; };
const [main, settings] = body.children;
const gear = main.all('gear-btn')[0];
const shown = () => (settings.hidden ? (main.hidden ? 'nothing' : 'history') : 'settings');
const search = (label) => { // picks the row, if search lists it
  UI.search();
  const overlay = overlays.pop();
  const input = overlay.all('search-input')[0];
  input.value = label;
  input.oninput();
  input.onkeydown({ key: 'Enter', preventDefault() {} });
  while (timers.length) timers.shift()();
};

go('clipboard');
gear.onclick();
assert.strictEqual(shown(), 'settings', 'the gear opens the settings');
go('clipboard');
assert.strictEqual(shown(), 'settings', 'still on the page: they stay');
go('other');
go('clipboard');
assert.strictEqual(shown(), 'history', 'left and came back: the history');

go('other');
search('Pause Recent');
assert.strictEqual(pages.clipboard.hidden, false, 'search opened the page');
assert.strictEqual(shown(), 'settings', 'search from another page opens the settings');

go('other');
go('clipboard');
search('Pause Recent');
assert.strictEqual(shown(), 'settings', 'search on the page itself opens the settings');

go('other');
drawn.length = 0;
search('Keep for');
assert.strictEqual(pages.clipboard.hidden, true, 'a row drawing hides isn\u2019t listed, though the page was never drawn');
assert.deepStrictEqual(drawn, ['clipboard'], 'only the page with a settings view is drawn');
console.log('feed-settings: ok');
