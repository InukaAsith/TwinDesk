// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Messages (docs/plugins-proposal.md, 2.1, Wave 4: the Phone hub's fifth piece): the phone's texts here, read and
// answered (Hub.kt on the phone, Messages' sms.* messages, which stay as they are). shared/phonehub.js ran it; its
// switch and the phone's permissions for it stay the hub's (settings.hub.messages, Messages › its switch, hub.state),
// so the phone is told as before (hub.policy), and Messages turned on or off on the phone still reaches it.
// What only the app has, served by each main (ctx.app 'phoneLink'):
//   link()     the phone's session as Calls and Messages have it
//   policy()   hub.policy again: the phone told whether to offer its texts (the phoneMessages hook)
// The Phone hub asks it: phoneMessages() (hub.policy's messages: the phone sends texts only while this runs).
// The page (./ui.js, the app's Messages page as it was) asks through 'ask' and hears the phone's answers through
// ctx.toWindow; 'seen' when it's looked at. Turned off: the page goes and the phone stops sending texts.
// Back up texts and calls (./textbackup.js, 'backup'): where to save is asked (Electron's dialog), then the phone's
// conversations, and its call history while Calls runs too, are asked for and written there as one JSON file.
'use strict';

const P = require('../../protocol.js');
const { gate } = require('../../plugin-gate.js');

const T = P.T;
const isPhone = (c) => !!c && P.isPhoneOs(c.os);
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const picture = (v, max) => (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max ? v : '');
// The phone's answers, passed to the page.
const ANSWERS = [T.SMS_THREADS, T.SMS_THREAD, T.SMS_PART, T.SMS_SENT, T.SMS_NEW];
const ASKS = [T.SMS_THREADS, T.SMS_THREAD, T.SMS_PART, T.SMS_SEND];

// What the page may ask the phone for: only the fields each takes. Null: not one of Messages'.
function ask(m) {
  if (!m || typeof m !== 'object' || !ASKS.includes(m.t)) return null;
  const n = (v, max, d) => Math.max(1, Math.min(max, Number.isInteger(v) ? v : d));
  const out = { t: m.t };
  switch (m.t) {
    case T.SMS_THREADS: out.n = n(m.n, 300, 60); break;
    case T.SMS_THREAD: Object.assign(out, { id: str(m.id, 20), before: Number(m.before) || 0, n: n(m.n, 200, 50) }); break;
    case T.SMS_PART: out.id = str(m.id, 40); break;
    case T.SMS_SEND: {
      Object.assign(out, { to: str(m.to, 60), body: str(m.body, 5000), ref: str(m.ref, 60), ...(Number.isInteger(m.sim) && m.sim >= 0 ? { sim: m.sim } : {}) });
      // An MMS (phones that say messages.mms): a picture, and/or everyone in a group.
      const addrs = Array.isArray(m.addrs) ? m.addrs.map((a) => str(a, 60).trim()).filter(Boolean).slice(0, 20) : [];
      if (addrs.length > 1) out.addrs = addrs;
      const image = picture(m.image, 6000000);
      if (image) out.image = image;
      break;
    }
    default: return null;
  }
  return out;
}

// A module switched off in General › Modules: the plugin stays off. Its settings stay the app's.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('messages') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('phoneLink');
  const S = ctx.appSettings('hub');
  const g = gate();
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  const link = g.link(app.link());
  let unread = 0; // texts that came in since the page was last looked at
  let stopped = false;

  const on = () => !stopped && !!S.get().messages;
  const phone = () => { const c = link.current; return isPhone(c) ? c : null; };

  link.on('client', (c) => { if (isPhone(c)) { unread = 0; ctx.refresh(); } });
  link.on('closed', (c) => { if (isPhone(c)) { unread = 0; ctx.refresh(); } });
  for (const t of ANSWERS) {
    link.on(`t:${t}`, (m, c) => {
      if (!isPhone(c) || !on()) return;
      if ('data' in m) m = { ...m, data: picture(m.data, 12e6) }; // pictures only (MMS)
      if (m.t === T.SMS_NEW && m.msg && !m.msg.out) { unread++; ctx.refresh(); }
      ctx.toWindow(m);
    });
  }
  S.onChange(() => { if (!S.get().messages && unread) { unread = 0; ctx.refresh(); } });

  // hub.policy: the phone sends its texts only while this runs.
  ctx.hooks.provide('phoneMessages', () => !stopped);
  if (phone() && app.policy) app.policy(); // turned on with a phone there: it's told

  ctx.onStop(() => {
    stopped = true;
    g.stop();
    if (phone() && app.policy) app.policy(); // the phone stops sending texts
  });

  ctx.state(() => ({ unread }));
  // The page: {t: 'sms.*', …}, to the phone (only while Messages is on and a phone is there).
  ctx.handle('ask', (m) => {
    const out = ask(m);
    if (!out || !on() || !phone()) return false;
    link.sendToClient(out);
    return true;
  });
  // Back up texts and calls: → {ok, path, threads, messages, calls} | {ok: false, error | canceled}. One at a time.
  const electron = o.electron || ctx.electron || null;
  const waits = new Set(); // the backup's questions to the phone, ended when the plugin is turned off
  const raw = app.link(); // its own listeners, each taken off again (removeListener)
  const request = (m, type, match = () => true) => new Promise((resolve, reject) => {
    const ev = `t:${type}`;
    const fn = (a, c) => { if (isPhone(c) && a && match(a)) { done(); resolve(a); } };
    const timer = setTimeout(() => { done(); reject(new Error('The phone didn’t answer')); }, 30000);
    const done = () => { clearTimeout(timer); raw.removeListener(ev, fn); waits.delete(w); };
    const w = () => { done(); reject(new Error('The backup didn’t finish')); };
    waits.add(w);
    raw.on(ev, fn);
    if (stopped || !phone()) { done(); return reject(new Error('The phone went away')); }
    link.sendToClient(m);
  });
  ctx.onStop(() => { for (const w of [...waits]) w(); });
  let backingUp = false;
  ctx.handle('backup', async () => {
    if (backingUp) return { ok: false, error: 'A backup is already under way' };
    const c = phone();
    // Calls' history only while the Calls plugin runs (the phone sends its calls only then).
    const texts = on(), calls = !!S.get().calls && require('../../app-hooks.js').call('phoneCalls') === true;
    if (!c) return { ok: false, error: 'Connect the phone first' };
    if (!texts && !calls) return { ok: false, error: 'Turn on Messages or Calls first' };
    if (!electron || !electron.dialog) return { ok: false, error: 'The backup didn’t finish' };
    backingUp = true;
    try {
      const { dialog, BrowserWindow, app: eApp } = electron;
      const day = new Date().toISOString().slice(0, 10);
      const pick = await dialog.showSaveDialog((BrowserWindow && BrowserWindow.getFocusedWindow()) || undefined, {
        defaultPath: require('path').join(eApp.getPath('documents'), `TwinDesk texts and calls ${day}.json`),
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
      if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
      const TB = require('./textbackup.js');
      const data = await TB.collect({ texts, calls, request });
      require('../../atomicfile.js').write(pick.filePath, TB.fileOf(data, { phone: c.name || '' }), { mode: 0o600 });
      return { ok: true, path: pick.filePath, threads: data.threads.length, messages: data.messages, calls: data.calls.length };
    } catch (e) {
      return { ok: false, error: (e && e.message) || 'The backup didn’t finish' };
    } finally {
      backingUp = false;
    }
  });
  // The page was looked at: none unread.
  ctx.handle('seen', () => {
    if (!unread) return;
    unread = 0;
    ctx.refresh();
  });
};

exports.ask = ask; // for its test
