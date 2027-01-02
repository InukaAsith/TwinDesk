// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Remote page's soft keyboard (android/…/web/remote.js) with an input method (#464): what's composed goes to the computer
// once, when it's done; Android's keyboards compose plain words too, so there it goes as it's typed.
// The events are modelled on WebKit's Editor.cpp (setComposition: on confirming, an input that empties the field, one with the
// text, compositionend), Chromium's order (issue 41300214: the last input comes before compositionend) and Firefox's (one after it).
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '../../android/app/src/main/assets/web/remote.js'), 'utf8');
const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15', maxTouchPoints: 5 };
const ANDROID = { userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) AppleWebKit/537.36 Chrome/143.0 Mobile', maxTouchPoints: 5 };
const TABLET = { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143.0', maxTouchPoints: 10 }; // Chrome's desktop site

function page(navigator) {
  const nodes = {}, made = [], sent = [], timers = [];
  const element = () => {
    const on = {};
    return { value: '', dataset: {}, style: { setProperty() {} }, classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
      addEventListener(k, fn) { (on[k] = on[k] || []).push(fn); }, fire(k, e = {}) { for (const fn of on[k] || []) fn({ preventDefault() {}, ...e }); },
      append() {}, appendChild() {}, replaceChildren() {}, setAttribute() {}, getAttribute: () => '', querySelector: element, querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }), focus() {}, blur() {} };
  };
  const window = Object.assign(element(), { innerWidth: 400, innerHeight: 800 });
  const document = Object.assign(element(), { documentElement: element(), body: element(), hidden: false,
    getElementById: (id) => nodes[id] = nodes[id] || element(), createElement: () => { const e = element(); made.push(e); return e; } });
  const TD = { send: (s) => sent.push(JSON.parse(s)), event() {}, ready() {}, tick() {}, haptic() {} };
  vm.runInNewContext(source, { window, document, navigator, TD, console, performance, setInterval() {}, clearTimeout() {}, requestAnimationFrame() {}, cancelAnimationFrame() {},
    setTimeout: (fn, ms) => { if (!ms) timers.push(fn); } });
  window.tdRecv({ t: 'remote.state', allowed: true, text: true });
  const { kbd } = nodes;
  const p = {
    window, kbd, key: (label) => made.find((b) => b.textContent === label).fire('click'),
    idle() { for (const fn of timers.splice(0)) fn(); return p; },
    input(value, isComposing = false) { kbd.value = value; kbd.fire('input', { isComposing }); return p; },
    typed(...values) { for (const v of values) p.input(v).idle(); return p; },
    compose(...values) { kbd.fire('compositionstart'); for (const v of values) p.input(v, true).idle(); return p; },
    end() { kbd.fire('compositionend'); return p; },
    take: () => sent.splice(0).filter((m) => /^remote\.(kd|ku|text)$/.test(m.t)),
  };
  p.take();
  return p;
}
const keys = (...codes) => codes.flatMap((code) => [{ t: 'remote.kd', code }, { t: 'remote.ku', code }]);
const text = (s) => [{ t: 'remote.text', text: s }];
const BACK = 'Backspace';
let failed = 0;
const test = (name, fn) => { try { fn(); } catch (e) { failed++; console.error(`FAIL ${name}\n${e.message}\n`); } };
const pinyin = ['n', 'ni', 'ni h', 'ni ha', 'ni hao'];

// ---- iPhone ----
test('pinyin: once, with no letters and no Backspaces', () => {
  const p = page(IPHONE).compose(...pinyin);
  assert.deepStrictEqual(p.take(), [], 'nothing while composing');
  p.input('', true).input('你好', true).end().idle();
  assert.deepStrictEqual(p.take(), text('你好'));
  assert.strictEqual(p.kbd.value, '');
  assert.deepStrictEqual(p.typed('h', 'i').take(), keys('KeyH', 'KeyI'), 'then English as it was');
});
test('kana', () => assert.deepStrictEqual(page(IPHONE).compose('に', 'にほ', 'にほん').input('', true).input('日本', true).end().idle().take(), text('日本')));
test('the last input before compositionend (Chromium)', () => assert.deepStrictEqual(page(IPHONE).compose('ni', '你').end().idle().take(), text('你')));
test('an input after compositionend (Firefox)', () => assert.deepStrictEqual(page(IPHONE).compose('ni', '你').end().input('你').idle().take(), text('你')));
test('the text only after compositionend', () => assert.deepStrictEqual(page(IPHONE).compose('ni').input('', true).end().input('你').idle().take(), text('你')));
test('cancelled', () => assert.deepStrictEqual(page(IPHONE).compose('n', 'ni').input('', true).end().idle().take(), []));
test('the focus lost, compositionend after it', () => {
  const p = page(IPHONE).compose('ni', '你');
  p.kbd.fire('blur');
  assert.deepStrictEqual(p.end().idle().idle().take(), text('你'));
});
test('the focus lost, no compositionend (older WebKit)', () => {
  const p = page(IPHONE).compose('ni', '你');
  p.kbd.fire('blur');
  assert.deepStrictEqual(p.idle().idle().take(), text('你'));
  assert.deepStrictEqual(p.typed('h').take(), keys('KeyH'), 'and typing goes on');
});
test('its keys are the input method\'s while composing', () => {
  const p = page(IPHONE).compose('n', 'ni');
  for (const key of ['Backspace', 'Enter']) for (const type of ['keydown', 'keyup']) p.window.fire(type, { key, code: key, keyCode: key === 'Enter' ? 13 : 8, isComposing: true });
  p.key('⌫'); p.key('Enter'); p.key('Ctrl');
  assert.deepStrictEqual(p.take(), []);
  p.key('Mute'); p.key('Vol +'); p.key('⏯');
  assert.deepStrictEqual(p.take(), keys('AudioVolumeMute', 'AudioVolumeUp', 'MediaPlayPause'), 'those type nothing');
  p.input('', true).input('你', true).end();
  p.window.fire('keydown', { key: 'Enter', code: 'Enter', keyCode: 229, isComposing: false }); // the Enter that confirmed it
  p.window.fire('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, isComposing: false });
  assert.deepStrictEqual(p.idle().take(), text('你'));
  p.key('⌫');
  assert.deepStrictEqual(p.take(), keys(BACK), 'afterwards they go');
});
test('long text, in parts the computer takes, no emoji cut', () => {
  const long = `${'好'.repeat(59)}😀${'好'.repeat(70)}`;
  for (const s of [long, '😀'.repeat(70)]) {
    const parts = page(IPHONE).compose('hao').input('', true).input(s, true).end().idle().take().map((m) => m.text);
    assert.strictEqual(parts.join(''), s);
    assert.ok(parts.length > 1 && parts.every((part) => part.length <= 64 && part.isWellFormed())); // Windows counts an emoji as two
  }
});
test('a shortcut: Ctrl from the strip, then c', () => {
  const p = page(IPHONE), ctrl = (t) => ({ t, code: 'ControlLeft' });
  p.key('Ctrl');
  p.compose('c');
  assert.deepStrictEqual(p.take(), [ctrl('remote.kd'), ...keys('KeyC'), ctrl('remote.ku')], 'at once');
  p.input('ch', true).input('', true).input('吃', true).end().idle();
  assert.deepStrictEqual(p.take(), [...keys('KeyH', BACK, BACK), ...text('吃')], 'the rest of it live too');
});
test('the composition after a shortcut waits again', () => {
  const p = page(IPHONE);
  p.key('Ctrl');
  p.compose('c').input('', true).end().idle().take();
  assert.deepStrictEqual(p.compose('n', 'ni').take(), [], 'the next one waits again');
  assert.deepStrictEqual(p.input('', true).input('你', true).end().idle().take(), text('你'));
});
test('abandoned without an end, then typing', () => {
  const p = page(IPHONE).compose('n', 'ni');
  assert.deepStrictEqual(p.typed('nih').take(), keys('KeyN', 'KeyI', 'KeyH'), 'what stayed in the field goes once');
  assert.deepStrictEqual(p.typed('i').take(), keys('KeyI'));
  p.key('⌫');
  assert.deepStrictEqual(p.end().idle().take(), keys(BACK), 'a late end adds nothing');
});
test('abandoned without an end, then composing', () => {
  const p = page(IPHONE).compose('n', 'ni').compose('ni', 'ni h').input('ni', true).input('ni好', true).end().idle();
  assert.deepStrictEqual(p.take(), [...keys('KeyN', 'KeyI'), ...text('好')]);
  assert.deepStrictEqual(p.typed('h').take(), keys('KeyH'));
});
test('composed over text that went already', () => {
  const p = page(IPHONE).compose('にほん').input('', true).input('日本', true).end();
  assert.deepStrictEqual(p.take(), text('日本'));
  p.compose('日本', 'にほん').input('', true).input('二本', true).end().idle(); // reconverted before the field was emptied
  assert.deepStrictEqual(p.take(), [...keys(BACK, BACK), ...text('二本')]);
});
test('the next word composed at once', () => {
  const p = page(IPHONE).compose('にほん', '日本').end();
  p.take();
  assert.deepStrictEqual(p.compose('日本g', '日本ご', '日本語').end().idle().take(), text('語'));
});
test('English and autocorrect, composing nothing', () => {
  assert.deepStrictEqual(page(IPHONE).typed('h', 'i').take(), keys('KeyH', 'KeyI'));
  assert.deepStrictEqual(page(IPHONE).input('teh').input('the').idle().take(), [...keys('KeyT', 'KeyE', 'KeyH', BACK, BACK, 'KeyH', 'KeyE')]);
});

// ---- Android: as it always was ----
for (const [name, device] of [['Android', ANDROID], ['an Android tablet\'s desktop site', TABLET]]) {
  test(`${name}: an English word, letter by letter`, () => {
    const p = page(device).compose('h', 'he', 'hel');
    assert.deepStrictEqual(p.take(), keys('KeyH', 'KeyE', 'KeyL'));
    assert.deepStrictEqual(p.input('hello', true).end().idle().take(), keys('KeyL', 'KeyO'));
  });
  test(`${name}: pinyin, autocorrect and long text`, () => {
    assert.deepStrictEqual(page(device).compose('n', 'ni', '你').end().idle().take(), [...keys('KeyN', 'KeyI', BACK, BACK), ...text('你')]);
    assert.deepStrictEqual(page(device).compose('teh', 'the').end().idle().take(), keys('KeyT', 'KeyE', 'KeyH', BACK, BACK, 'KeyH', 'KeyE'));
    assert.deepStrictEqual(page(device).compose('好'.repeat(80)).end().idle().take(), text('好'.repeat(80)));
  });
}

if (failed) { console.error(`remote-ime: ${failed} failed`); process.exit(1); }
console.log('remote-ime: ok');
