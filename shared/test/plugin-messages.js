// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages as a plugin (shared/plugins/messages, the Phone hub's fifth piece) with a stand-in phone link:
//   positive  the page's asks go to the phone with only their fields; the phone's answers reach the page
//             (ctx.toWindow), an MMS's picture kept; a new text counts as unread until seen; hub.policy's
//             messages asks the hook; turned on with a phone there, the phone is told
//   negative  an ask that isn't Messages' (a call, Photos, an unknown type), or with Messages switched off, or
//             without a phone, never reaches it; answers while switched off, or from a computer, aren't passed on;
//             a picture that isn't one is dropped; its own sent text isn't unread; turned off: its hook gone, the
//             phone told, nothing passed on any more; with no plugin the hub tells the phone no texts
//   backup    Back up texts and calls: where to save is asked, then every conversation (page by page) and, while
//             Calls runs, the call history go into one file; without Calls only the texts. Refused: no phone, both
//             off, a second one meanwhile; cancelled: nothing written; turned off while it waits: it ends, nothing
//             left listening
//   manifest  it fits each system; the module switched off in General › Modules keeps it off
// Run with: node shared/test/plugin-messages.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const Hooks = require('../app-hooks.js');
const M = require('../plugin-model.js');
const P = require('../protocol.js');
const main = require('../plugins/messages/main.js');

const T = P.T;
const PIC = 'data:image/jpeg;base64,AAAA';

function context(settings) {
  const c = { handlers: {}, stops: [], page: null, refreshed: 0, toWindow: [] };
  c.ctx = {
    app: { ready: (n) => Hooks.ready(n) },
    appSettings: () => ({ get: () => settings.hub, save() {}, onChange: (fn) => c.stops.push(Hooks.on('settings', (x) => x === 'hub' && fn())) }),
    hooks: { provide: (n, fn) => c.stops.push(Hooks.provide(n, 'Messages', fn)) },
    refresh: () => { c.refreshed += 1; },
    toWindow: (m) => c.toWindow.push(m),
    state: (fn) => { c.page = fn; },
    handle: (op, fn) => { c.handlers[op] = fn; },
    onStop: (fn) => c.stops.unshift(fn),
  };
  c.stop = () => { for (const fn of c.stops.splice(0)) fn(); };
  return c;
}

function phoneLink() {
  const link = new EventEmitter();
  link.current = null;
  link.sent = [];
  link.sendToClient = (m) => link.sent.push(m);
  return link;
}

async function plugin() {
  Hooks._reset();
  const settings = { hub: { messages: true } };
  const link = phoneLink();
  const phone = { os: 'android', deviceId: 'p1', name: 'Pixel' };
  link.current = phone;
  let policies = 0;
  Hooks.serve('phoneLink', { link: () => link, policy: () => { policies += 1; } });
  const c = context(settings);
  await main.activate(c.ctx);
  assert.strictEqual(policies, 1, 'turned on with a phone there: the phone is told');
  assert.strictEqual(Hooks.call('phoneMessages'), true);

  // Positive: an ask with only its fields.
  assert.strictEqual(c.handlers.ask({ t: T.SMS_THREAD, id: '12', before: 5, n: 9999, extra: 'x' }), true);
  assert.deepStrictEqual(link.sent.pop(), { t: T.SMS_THREAD, id: '12', before: 5, n: 200 });
  c.handlers.ask({ t: T.SMS_SEND, to: '555', body: 'hi', ref: 'r1', sim: 1, addrs: ['a', 'b'], image: PIC });
  assert.deepStrictEqual(link.sent.pop(), { t: T.SMS_SEND, to: '555', body: 'hi', ref: 'r1', sim: 1, addrs: ['a', 'b'], image: PIC });
  // Negative: not Messages', a bad picture, an unknown type.
  for (const m of [{ t: T.CALL_DO, a: 'end' }, { t: T.MEDIA_LIST }, { t: 'sms.nope' }, null, 'sms.threads']) assert.strictEqual(c.handlers.ask(m), false);
  c.handlers.ask({ t: T.SMS_SEND, to: '555', body: 'x', image: 'data:text/html;base64,AAAA' });
  assert.strictEqual(link.sent.pop().image, undefined, 'not a picture: dropped');
  assert.strictEqual(link.sent.length, 0);

  // Positive: the phone's answers reach the page; a new text is unread until seen.
  link.emit(`t:${T.SMS_THREADS}`, { t: T.SMS_THREADS, threads: [] }, phone);
  link.emit(`t:${T.SMS_PART}`, { t: T.SMS_PART, id: '3', data: PIC }, phone);
  link.emit(`t:${T.SMS_NEW}`, { t: T.SMS_NEW, msg: { out: false, body: 'yo' } }, phone);
  assert.deepStrictEqual(c.toWindow.map((m) => m.t), [T.SMS_THREADS, T.SMS_PART, T.SMS_NEW]);
  assert.strictEqual(c.toWindow[1].data, PIC);
  assert.strictEqual(c.page().unread, 1);
  // Negative: its own sent text isn't unread; a bad picture is dropped; a computer's message isn't passed on.
  link.emit(`t:${T.SMS_NEW}`, { t: T.SMS_NEW, msg: { out: true } }, phone);
  assert.strictEqual(c.page().unread, 1);
  link.emit(`t:${T.SMS_PART}`, { t: T.SMS_PART, id: '4', data: 'javascript:1' }, phone);
  assert.strictEqual(c.toWindow.pop().data, '');
  const n = c.toWindow.length;
  link.emit(`t:${T.SMS_NEW}`, { t: T.SMS_NEW, msg: { out: false } }, { os: 'linux', deviceId: 'pc' });
  assert.strictEqual(c.toWindow.length, n, 'from a computer: not passed on');
  c.handlers.seen();
  assert.strictEqual(c.page().unread, 0);

  // Negative: Messages switched off (here or on the phone): nothing asked, nothing passed on, unread cleared.
  link.emit(`t:${T.SMS_NEW}`, { t: T.SMS_NEW, msg: { out: false } }, phone);
  settings.hub.messages = false;
  Hooks.emit('settings', 'hub');
  assert.strictEqual(c.page().unread, 0);
  assert.strictEqual(c.handlers.ask({ t: T.SMS_THREADS }), false);
  link.emit(`t:${T.SMS_THREADS}`, { t: T.SMS_THREADS }, phone);
  assert.strictEqual(c.toWindow.length, n + 1, 'switched off: not passed on');
  settings.hub.messages = true;
  // Negative: no phone.
  link.current = null;
  assert.strictEqual(c.handlers.ask({ t: T.SMS_THREADS }), false);
  link.current = phone;
  // A new session: nothing unread.
  link.emit(`t:${T.SMS_NEW}`, { t: T.SMS_NEW, msg: { out: false } }, phone);
  link.emit('client', phone);
  assert.strictEqual(c.page().unread, 0);

  // Turned off: its hook gone, the phone told, nothing passed on any more.
  const before = policies;
  c.stop();
  assert.strictEqual(policies, before + 1);
  assert.strictEqual(Hooks.has('phoneMessages'), false);
  const m = c.toWindow.length;
  link.emit(`t:${T.SMS_NEW}`, { t: T.SMS_NEW, msg: { out: false } }, phone);
  assert.strictEqual(c.toWindow.length, m);
}

// The hub: the phone sends texts only while the plugin runs; it no longer passes them on itself.
function hub() {
  Hooks._reset();
  const { PhoneHub } = require('../phonehub.js');
  const server = phoneLink();
  server.current = { os: 'android', deviceId: 'p', name: 'P' };
  const settings = { hub: { messages: true } };
  const h = new PhoneHub({ server, getSettings: () => settings, save() {} });
  h.policy();
  assert.strictEqual(server.sent.pop().messages, false, 'no plugin: no texts');
  const off = Hooks.provide('phoneMessages', 'x', () => true);
  h.policy();
  assert.strictEqual(server.sent.pop().messages, true);
  settings.hub.messages = false;
  h.policy();
  assert.strictEqual(server.sent.pop().messages, false, 'switched off: no texts');
  settings.hub.messages = true;
  assert.strictEqual(h.ask, undefined, 'the hub asks for no texts and passes none on');
  h.act({ do: 'send', msg: { t: T.SMS_THREADS, n: 5 } });
  assert.strictEqual(server.sent.length, 0, 'the hub asks for no texts');
  assert.strictEqual('unread' in h.view, false);
  off();
  assert.strictEqual(h.view.messages, true, 'the view shows the switch, plugin or not');
}

// Back up texts and calls, with a phone that answers and Electron's save dialog stand-ins.
async function backup() {
  Hooks._reset();
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'td-backup-'));
  const settings = { hub: { messages: true, calls: true } };
  const link = phoneLink();
  const phone = { os: 'android', deviceId: 'p1', name: 'Pixel' };
  link.current = phone;
  let answer = true;
  link.sendToClient = (m) => {
    link.sent.push(m);
    if (!answer) return;
    const reply = m.t === T.SMS_THREADS ? { t: m.t, items: [{ id: '7', name: 'Ann', addrs: ['555'] }] }
      : m.t === T.SMS_THREAD ? { t: m.t, id: m.id, before: m.before, items: [{ id: 'a', at: 2, body: 'hi' }, { id: 'b', at: 1, body: 'yo', out: true }], more: false }
        : m.t === T.CALL_LOG ? { t: m.t, items: [{ number: '555', name: 'Ann', type: 'in', at: 3, dur: 60 }] } : null;
    if (reply) setImmediate(() => link.emit(`t:${m.t}`, reply, phone));
  };
  Hooks.serve('phoneLink', { link: () => link, policy() {} });
  let pick = path.join(dir, 'b.json');
  const electron = {
    dialog: { showSaveDialog: async () => (pick ? { canceled: false, filePath: pick } : { canceled: true }) },
    BrowserWindow: { getFocusedWindow: () => null },
    app: { getPath: () => dir },
  };
  const c = context(settings);
  await main.activate(c.ctx, { electron });

  // Positive: Calls running too, the texts and the calls in one file.
  let calls = Hooks.provide('phoneCalls', 'Calls', () => true);
  const r = await c.handlers.backup();
  assert.deepStrictEqual({ ...r, path: undefined }, { ok: true, path: undefined, threads: 1, messages: 2, calls: 1 });
  const file = JSON.parse(fs.readFileSync(pick, 'utf8'));
  assert.strictEqual(file.phone, 'Pixel');
  assert.deepStrictEqual(file.conversations[0].messages.map((m) => m.id), ['b', 'a'], 'oldest first');
  assert.strictEqual(file.calls[0].duration, 60);
  // Without Calls: only the texts, and the phone isn't asked for calls.
  calls();
  link.sent.length = 0;
  const r2 = await c.handlers.backup();
  assert.strictEqual(r2.calls, 0);
  assert.ok(!link.sent.some((m) => m.t === T.CALL_LOG));
  // Negative: cancelled (nothing asked), no phone, both off.
  pick = '';
  link.sent.length = 0;
  assert.deepStrictEqual(await c.handlers.backup(), { ok: false, canceled: true });
  assert.strictEqual(link.sent.length, 0);
  pick = path.join(dir, 'c.json');
  link.current = null;
  assert.deepStrictEqual(await c.handlers.backup(), { ok: false, error: 'Connect the phone first' });
  link.current = phone;
  settings.hub.messages = false;
  assert.deepStrictEqual(await c.handlers.backup(), { ok: false, error: 'Turn on Messages or Calls first' });
  settings.hub.messages = true;
  // A phone that doesn't answer: a second one meanwhile is refused; turned off, it ends and nothing listens.
  answer = false;
  const waiting = c.handlers.backup();
  await new Promise((res) => setImmediate(res));
  assert.deepStrictEqual(await c.handlers.backup(), { ok: false, error: 'A backup is already under way' });
  const listening = link.listenerCount(`t:${T.SMS_THREADS}`);
  c.stop();
  assert.deepStrictEqual(await waiting, { ok: false, error: 'The backup didn’t finish' });
  assert.ok(link.listenerCount(`t:${T.SMS_THREADS}`) < listening, 'its question let go');
  assert.strictEqual(fs.existsSync(path.join(dir, 'c.json')), false);
  fs.rmSync(dir, { recursive: true, force: true });
}

function manifest() {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'plugins', 'messages', 'twindesk-plugin.json'), 'utf8'));
  const r = M.manifest(raw, { bundled: true });
  assert.ok(r.ok, r.why);
  for (const sys of ['mac', 'win', 'linux']) assert.ok(M.fit(r.m, sys, '3.3.4').ok, sys);
  assert.deepStrictEqual(r.m.ui, ['ui.js']);
  const ui = fs.readFileSync(path.join(__dirname, '..', 'plugins', 'messages', 'ui.js'), 'utf8');
  assert.ok(/places\(\['messages'\]\)/.test(ui), 'Messages lights up when it’s turned on or off');
  // General › Modules had it off: it stays off; on, or never set: nothing.
  assert.deepStrictEqual(main.migrate({ modules: { off: ['messages'] } }), { $enabled: false });
  assert.deepStrictEqual(main.migrate({ modules: { off: ['calls'] } }), {});
  assert.deepStrictEqual(main.migrate(null), {});
  const Mods = require('../modules.js');
  assert.ok(!Mods.LIST.some((x) => x.id === 'messages'), 'no longer a module');
  assert.ok(Mods.normalize({ off: ['messages'] }).off.includes('messages'), 'kept in settings.modules for its migrate');
}

(async () => {
  await plugin();
  await backup();
  hub();
  manifest();
  console.log('plugin-messages: ok');
})().catch((e) => { console.error(e); process.exit(1); });
