// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/ui-plugin-moves.js with a stand-in sidebar, the one look every plugin has (CLAUDE.md): turned on, its
// tabs slide in and glow; turned off, red with a line through, a tab that goes folding away as a copy where it
// was, one that stays struck in place; the sidebar scrolls to the first; nothing moves for the first state, or
// for a state that changes no plugin. A tab not in the sidebar (Photos while a computer is picked): a copy where
// it would be (sliding in, or struck and folding), and a note names it; one copy per tab, toggled quickly;
// none of them in the window at all: Plugins glows; a plugin's manifest places (the Deck's) light up like a window script's. Run with: node shared/test/ui-plugin-moves.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'ui-plugin-moves.js'), 'utf8');

function classList() {
  const set = new Set();
  return { add: (...c) => c.forEach((x) => set.add(x)), remove: (...c) => c.forEach((x) => set.delete(x)), contains: (c) => set.has(c), get list() { return [...set]; } };
}

// A sidebar: one li per page, each with its button (.nav-item, aria-controls page-<id>).
function sidebar(ids) {
  const lis = [];
  const scrolled = [];
  const make = (id) => {
    const attrs = id ? { 'aria-controls': 'page-' + id } : {};
    const li = { hidden: false, text: '', classList: classList(), offsetWidth: 1, children: [], ghost: false };
    const b = {
      parentElement: li, attrs, get textContent() { return li.text || id; },
      getAttribute: (k) => attrs[k],
      removeAttribute: (k) => { delete attrs[k]; },
      closest: () => (li.hidden ? li : null),
      getClientRects: () => (li.hidden ? [] : [{}]),
    };
    li.button = b;
    li.children = [b];
    li.setAttribute = () => {};
    li.removeAttribute = () => {};
    li.querySelectorAll = () => li.children;
    li.addEventListener = () => {};
    li.scrollIntoView = () => scrolled.push(li);
    li.remove = () => { const i = lis.indexOf(li); if (i >= 0) lis.splice(i, 1); };
    li.before = (g) => { lis.splice(lis.indexOf(li), 0, g); };
    li.cloneNode = () => { const g = make(id); g.ghost = true; return g; };
    return li;
  };
  for (const id of ids) lis.push(make(id));
  const notes = [];
  const doc = {
    body: { append: (n) => notes.push(n) },
    createElement: () => ({ setAttribute() {}, remove() {} }),
    querySelectorAll: (sel) => (sel.startsWith('.nav-item') ? lis.map((l) => l.button).filter((b) => b.attrs['aria-controls']) : []),
  };
  return { lis, doc, scrolled, notes, li: (id) => lis.find((l) => !l.ghost && l.button.attrs['aria-controls'] === 'page-' + id) };
}

function setup(ids) {
  const bar = sidebar(ids);
  let listener = null;
  const frames = [];
  const timers = new Map(); // id → {fn, ms}
  let nextTimer = 0;
  const ctx = {
    document: bar.doc,
    window: null,
    requestAnimationFrame: (fn) => frames.push(fn),
    setTimeout: (fn, ms) => { nextTimer += 1; timers.set(nextTimer, { fn, ms }); return nextTimer; },
    clearTimeout: (t) => { timers.delete(t); },
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
  };
  ctx.window = ctx;
  ctx.macshare = { onState: (fn) => { listener = fn; } };
  ctx.TdPlugin = { places: { phonemedia: ['phone', 'audio'], pads: ['controller'], 'photo-backup': ['media'], deck: ['deck'] }, owners: { deck: 'deck' } };
  vm.runInNewContext(SRC, ctx);
  // A state: the window draws it (its own listener), then the frame.
  const manifest = { 'photo-backup': { name: 'Photo backup' }, spotify: { name: 'Spotify', places: ['deck'] }, deck: { name: 'Deck' }, obs: { name: 'OBS Studio', places: ['deck'] } };
  const push = (running, draw) => {
    listener({ plugins: { list: Object.entries(running).map(([id, on]) => ({ id, running: on, ...(manifest[id] || {}) })) } });
    if (draw) draw(bar);
    while (frames.length) frames.shift()();
  };
  // Time passes (up to the wait for a plugin turned on, not the animations' own ends).
  const wait = () => {
    for (const [k, t] of [...timers]) if (t.ms <= 300) { timers.delete(k); t.fn(); }
    while (frames.length) frames.shift()();
  };
  // The oldest timer of that length (a look's end, 2400 ms) runs now.
  const endOldest = (ms) => { for (const [k, t] of timers) if (t.ms === ms) { timers.delete(k); t.fn(); return true; } return false; };
  return { bar, push, wait, endOldest };
}

{
  const { bar, push, wait } = setup(['overview', 'phone', 'audio', 'controller', 'plugin-power']);
  // First state: nothing moves.
  push({ phonemedia: true, pads: true, power: true });
  assert.ok(bar.lis.every((l) => !l.classList.list.length && !l.ghost));

  // Controller sharing off: its page goes (the window hides it); a copy folds where it was.
  push({ phonemedia: true, pads: false, power: true }, (b) => { b.li('controller').hidden = true; });
  const ghost = bar.lis.find((l) => l.ghost);
  assert.ok(ghost && ghost.classList.contains('td-move-out'), 'a copy folds away');
  assert.strictEqual(bar.lis.indexOf(ghost) + 1, bar.lis.indexOf(bar.li('controller')), 'where it was');
  assert.strictEqual(ghost.button.attrs['aria-controls'], undefined, 'the copy isn’t a page’s button');
  assert.deepStrictEqual(bar.scrolled, [ghost]);
  ghost.remove();

  // Phone media off: the pages it took from stay, struck in place (no copy).
  push({ phonemedia: false, pads: false, power: true });
  assert.ok(bar.li('phone').classList.contains('td-move-strike') && bar.li('audio').classList.contains('td-move-strike'));
  assert.strictEqual(bar.lis.filter((l) => l.ghost).length, 0, 'staying: no extra tab');
  assert.ok(!bar.li('overview').classList.list.length, 'not one of its places');

  // Back on: Controller slides in, and so do Phone and Audio (the same look).
  push({ phonemedia: true, pads: true, power: true }, (b) => { b.li('controller').hidden = false; });
  assert.ok(!bar.li('controller').classList.contains('td-move-in'), 'turned on: shown at the next state, not yet');
  wait();
  assert.ok(bar.li('controller').classList.contains('td-move-in'), 'or a moment later');
  assert.ok(bar.li('phone').classList.contains('td-move-in'));
  assert.ok(!bar.li('phone').classList.contains('td-move-strike'));
  assert.strictEqual(bar.lis.filter((l) => l.ghost).length, 0);

  // Its own page ('plugin-<id>'), without places.
  push({ phonemedia: true, pads: true, power: false }, (b) => { b.li('plugin-power').hidden = true; });
  assert.ok(bar.lis.some((l) => l.ghost), 'Power’s page folds away');

  // A state that changes no plugin: nothing new.
  const before = bar.lis.map((l) => l.classList.list.join());
  push({ phonemedia: true, pads: true, power: false });
  assert.deepStrictEqual(bar.lis.map((l) => l.classList.list.join()), before);
}

{
  // Photos is a phone's page: not in the sidebar while a computer is picked.
  const { bar, push, wait } = setup(['overview', 'media', 'deck', 'plugins']);
  bar.li('media').hidden = true;
  bar.li('media').text = 'Photos';
  push({ 'photo-backup': true, spotify: true });
  push({ 'photo-backup': false, spotify: true });
  const peek = bar.lis.find((l) => l.ghost);
  assert.ok(peek && peek.classList.contains('td-move-peek') && peek.classList.contains('td-move-strike') && !peek.classList.contains('td-move-out'),
    'Photos’ tab stays (Photo backup only adds to it): a struck copy that fades, not one that folds away');
  assert.strictEqual(bar.lis.indexOf(peek) + 1, bar.lis.indexOf(bar.li('media')), 'where it would be');
  assert.strictEqual(peek.hidden, false);
  assert.ok(bar.li('media').hidden && !bar.li('media').classList.list.length, 'the tab itself stays hidden');
  assert.ok(!bar.li('plugins').classList.list.length, 'Plugins doesn’t glow: the tab shows where');
  assert.deepStrictEqual(bar.scrolled, [peek]);
  peek.remove();
  assert.strictEqual(bar.notes.length, 1);
  assert.strictEqual(bar.notes[0].textContent, 'Photo backup turned off: Photos', 'the note names where');
  // A manifest's places: the Deck lights up for Spotify.
  push({ 'photo-backup': false, spotify: false });
  assert.ok(bar.li('deck').classList.contains('td-move-strike'));
  assert.strictEqual(bar.notes.length, 1, 'shown in the sidebar: no note');
  // Back on, still hidden: a copy slides in.
  push({ 'photo-backup': true, spotify: false });
  wait();
  assert.ok(bar.lis.find((l) => l.ghost).classList.contains('td-move-peek'));
  // On and off quickly: one copy, the newest.
  push({ 'photo-backup': false, spotify: false });
  push({ 'photo-backup': true, spotify: false });
  push({ 'photo-backup': false, spotify: false });
  wait();
  const copies = bar.lis.filter((l) => l.ghost);
  assert.strictEqual(copies.length, 1, 'one copy of Photos');
  assert.ok(copies[0].classList.contains('td-move-strike'), 'the newest: off');
}

{
  // A tab that shows only once its plugin has said its state (the Deck's: hidden while it has no state), which comes in the state
  // after the one that says it runs: turned on, the tab itself slides in, with no copy and no note.
  const { bar, push, wait } = setup(['overview', 'deck', 'plugins']);
  bar.li('deck').text = 'Deck';
  const tab = bar.li('deck');
  push({ deck: true });
  push({ deck: false }, (b) => { b.li('deck').hidden = true; });
  const out = bar.lis.find((l) => l.ghost);
  assert.ok(out && out.classList.contains('td-move-out'), 'off: a copy folds away where it was');
  out.remove();
  const notes = bar.notes.length;
  push({ deck: true }); // runs, but no state yet: still hidden
  assert.ok(tab.hidden && !bar.lis.some((l) => l.ghost), 'not decided at the state that says it runs');
  push({ deck: true }, (b) => { b.li('deck').hidden = false; }); // its state: the tab shows
  assert.ok(tab.classList.contains('td-move-in'), 'the tab itself slides in');
  assert.ok(!bar.lis.some((l) => l.ghost), 'no copy');
  assert.strictEqual(bar.notes.length, notes, 'no note: it shows in the sidebar');
  wait();
  assert.ok(!bar.lis.some((l) => l.ghost), 'the wait finds nothing left to do');

  // Negative: turned on and off again before the next state: only its off.
  push({ deck: false }, (b) => { b.li('deck').hidden = true; });
  bar.lis.filter((l) => l.ghost).forEach((g) => g.remove());
  tab.classList.remove('td-move-in', 'td-move-strike');
  push({ deck: true });
  push({ deck: false });
  wait();
  assert.ok(!tab.classList.contains('td-move-in') && !bar.lis.some((l) => l.ghost && l.classList.contains('td-move-peek')), 'no slide-in for one that went again');
}

{
  // OBS Studio adds to the Deck's tab, which is the Deck plugin's (TdPlugin.owners). With the Deck off, the tab isn't there
  // for OBS Studio at all: no copy of it, Plugins lights up, and the note doesn't name it.
  const { bar, push, wait } = setup(['overview', 'deck', 'plugins']);
  bar.li('deck').text = 'Deck';
  const ghosts = () => bar.lis.filter((l) => l.ghost);
  const clear = () => { ghosts().forEach((g) => g.remove()); for (const l of bar.lis) l.classList.remove('td-move-in', 'td-move-strike'); };
  push({ deck: true, obs: true });
  push({ deck: false, obs: true }, (b) => { b.li('deck').hidden = true; });
  assert.strictEqual(ghosts().length, 1, 'Deck off: its tab folds away');
  clear();
  push({ deck: false, obs: false });
  assert.strictEqual(ghosts().length, 0, 'OBS Studio off with Deck off: no copy of the Deck’s tab');
  assert.ok(bar.li('plugins').classList.contains('td-move-strike'), 'Plugins instead');
  assert.strictEqual(bar.notes[bar.notes.length - 1].textContent, 'OBS Studio turned off', 'the note names no tab');
  clear();
  push({ deck: false, obs: true });
  wait();
  assert.strictEqual(ghosts().length, 0, 'OBS Studio on with Deck off: no glowing copy');
  assert.ok(bar.li('plugins').classList.contains('td-move-in'));

  // Both turned on together, the tab showing: it lights up once, and no note (it's in the sidebar).
  push({ deck: false, obs: false });
  wait();
  clear();
  const n = bar.notes.length;
  push({ deck: true, obs: true }); // running, no state yet: the tab still hidden
  push({ deck: true, obs: true }, (b) => { b.li('deck').hidden = false; });
  wait();
  assert.ok(bar.li('deck').classList.contains('td-move-in'));
  assert.strictEqual(ghosts().length, 0);
  assert.strictEqual(bar.notes.length, n);
  // Both off together: one copy folds away, not two.
  clear();
  push({ deck: false, obs: false }, (b) => { b.li('deck').hidden = true; });
  assert.strictEqual(ghosts().length, 1, 'one copy for both');

  // Negative: Deck itself, with OBS Studio off, its tab hidden by the device picked (a computer): Deck still gets
  // its copy where its tab would be; one note names both when they change together.
  clear();
  push({ deck: true, obs: true });
  wait();
  assert.strictEqual(ghosts().length, 1, 'the Deck’s own copy, though OBS Studio is off at first');
  assert.ok(ghosts()[0].classList.contains('td-move-peek'));
  assert.strictEqual(bar.notes[bar.notes.length - 1].textContent, 'Deck, OBS Studio turned on: Deck', 'one note for both');
}

{
  // Deck on, its tab hidden by the device picked: OBS Studio off leaves the tab (the Deck's) where it is: a struck copy
  // that fades, never one that folds away as the Deck's own does when the Deck goes.
  const { bar, push, wait } = setup(['overview', 'deck', 'plugins']);
  bar.li('deck').hidden = true;
  bar.li('deck').text = 'Deck';
  const ghosts = () => bar.lis.filter((l) => l.ghost);
  push({ deck: true, obs: true });
  push({ deck: true, obs: false });
  assert.strictEqual(ghosts().length, 1);
  assert.ok(ghosts()[0].classList.contains('td-move-peek') && ghosts()[0].classList.contains('td-move-strike'), 'OBS Studio off: struck, fades');
  assert.ok(!ghosts()[0].classList.contains('td-move-out'), 'not folding: Deck stays');
  ghosts().forEach((g) => g.remove());
  push({ deck: false, obs: false });
  assert.ok(ghosts()[0].classList.contains('td-move-out'), 'Deck off: its own tab folds away');
  ghosts().forEach((g) => g.remove());

  // Both off in one go: the Deck's copy folds; OBS Studio, with nothing of its own left, gets no Plugins glow on top, and
  // the note keeps them apart.
  push({ deck: true, obs: true });
  wait();
  ghosts().forEach((g) => g.remove());
  bar.li('plugins').classList.remove('td-move-in', 'td-move-strike');
  push({ deck: false, obs: false });
  assert.strictEqual(ghosts().length, 1, 'one copy, the Deck’s');
  assert.ok(ghosts()[0].classList.contains('td-move-out'));
  assert.ok(!bar.li('plugins').classList.contains('td-move-strike'), 'no Plugins glow besides it');
  assert.strictEqual(bar.notes[bar.notes.length - 1].textContent, 'Deck turned off: Deck · OBS Studio turned off', 'apart: OBS Studio had no place left');
}

{
  // A note keeps apart those with a place and those without: OBS Studio (Deck off) and Photo backup (Photos hidden).
  const { bar, push } = setup(['overview', 'media', 'deck', 'plugins']);
  bar.li('media').hidden = true;
  bar.li('media').text = 'Photos';
  bar.li('deck').hidden = true;
  push({ deck: false, obs: true, 'photo-backup': true });
  push({ deck: false, obs: false, 'photo-backup': false });
  assert.strictEqual(bar.notes[bar.notes.length - 1].textContent, 'Photo backup turned off: Photos · OBS Studio turned off', 'never as if OBS Studio were on Photos');
  assert.ok(!bar.li('plugins').classList.contains('td-move-strike'), 'something lit (Photos’ copy): no Plugins glow');
}

{
  // The same look again on a tab soon after: the newer isn't cut short when the older's time is up.
  const { bar, push, wait, endOldest } = setup(['overview', 'deck', 'plugins']);
  push({ deck: true, obs: false });
  push({ deck: true, obs: true }); // in
  wait();
  push({ deck: true, obs: false }); // struck
  push({ deck: true, obs: true }); // in again
  wait();
  assert.ok(bar.li('deck').classList.contains('td-move-in'));
  assert.ok(endOldest(2400), 'the first slide-in’s time is up');
  assert.ok(bar.li('deck').classList.contains('td-move-in'), 'the newer look stays until its own end');
  endOldest(2400); // the strike's
  assert.ok(bar.li('deck').classList.contains('td-move-in'), 'the newer look stays until its own end');
  endOldest(2400);
  assert.ok(!bar.li('deck').classList.contains('td-move-in'), 'then it goes');
}

{
  // None of its pages in this window at all: Plugins glows, and the note says it.
  const { bar, push, wait } = setup(['overview', 'plugins']);
  push({ 'photo-backup': true });
  wait();
  push({ 'photo-backup': false });
  assert.ok(bar.li('plugins').classList.contains('td-move-strike'), 'Plugins glows instead');
  assert.strictEqual(bar.notes[0].textContent, 'Photo backup turned off');
}

// Every bundled plugin says where it shows, so turning it on or off lights something up: its own page, its manifest's
// places, or TdPlugin(id).places in its window script (or the app's page that draws it, as shared/ui-camera.js does Camera).
{
  const root = path.join(__dirname, '..', 'plugins');
  const core = fs.readdirSync(path.join(__dirname, '..')).filter((f) => /^ui-.*\.js$/.test(f)).map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
  for (const id of fs.readdirSync(root)) {
    const file = path.join(root, id, 'twindesk-plugin.json');
    if (!fs.existsSync(file)) continue;
    const m = JSON.parse(fs.readFileSync(file, 'utf8'));
    const scripts = (m.ui || []).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(root, id, f), 'utf8')).join('\n');
    const where = !!m.page || (Array.isArray(m.places) && m.places.length > 0) || /\.places\(\[/.test(scripts) || core.includes(`TdPlugin('${m.id}').places(`);
    assert.ok(where, `${m.id}: no place in the sidebar lights up when it's turned on or off (manifest places, or TdPlugin(id).places)`);
  }
}

console.log('ui-plugin-moves: ok');
