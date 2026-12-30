// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An app window's app, started on its virtual display. scrcpy's start_app only names the display,
// and HyperOS/MIUI then opens the app as a small floating (freeform) window in the middle of it,
// which the phone window can't make bigger (#265). There it's started through adb with full-screen
// windowing (`am start --display N --windowingMode 1`); everywhere else, and whenever that fails,
// through scrcpy as before.
// A work profile's or a cloned app ("com.pkg@10", shared/phoneusers.js) always goes through adb with its
// --user: scrcpy would start user 0's. When it can't, fail(text) says why and nothing else opens.
'use strict';

const { lockState, openPad } = require('./devadb.js');

const FREEFORM_MAKERS = /xiaomi|redmi|poco/i;
const PKG = /^[A-Za-z][\w]*(\.[A-Za-z_][\w]*)+$/;

// scrcpy's "New display: 1080x2400/440 (id=12)" among the server's lines.
function displayIdOf(log) {
  for (let i = (log || []).length - 1; i >= 0; i--) {
    const m = /New display: .*\(id=(\d+)\)/.exec(log[i]);
    if (m) return Number(m[1]);
  }
  return null;
}

// The launcher activity of pkg ("pkg/.Main"), or ''.
function component(out, pkg) {
  const line = String(out || '').split('\n').map((l) => l.trim()).reverse().find((l) => l.startsWith(pkg + '/'));
  return line && /^[\w.]+\/[\w.$]+$/.test(line) ? line : '';
}

// session: scrcpy Session (log, startApp); adb + serial: the phone's; maker: phone.info.maker.
async function startApp(session, { adb, serial, maker, app, live = () => !session.closed, fail = () => {} }) {
  if (!live()) return;
  // A swipe-only lock screen (no PIN/password) still blocks an app window's virtual display until dismissed (#894).
  if (adb && serial) {
    const st = await lockState(adb, serial);
    if (!live()) return;
    if (st && st.locked && !st.secure) {
      await openPad(adb, serial);
      if (!live()) return;
    }
  }
  if (/@\d+$/.test(app || '')) return startUserApp(session, { adb, serial, maker, app, live, fail });
  const id = displayIdOf(session.log);
  if (id === null || !adb || !serial || !FREEFORM_MAKERS.test(maker || '') || !PKG.test(app || '')) return session.startApp(app);
  try {
    const r = await adb.shell(serial, `cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${app}`, { timeout: 5000 });
    if (!live()) return;
    const comp = component(r.out, app);
    if (!comp) return session.startApp(app);
    const s = await adb.shell(serial, `am start --display ${id} --windowingMode 1 -n ${comp}`, { timeout: 8000 });
    if (live() && /Error|Exception|not found/i.test(`${s.out || ''}\n${s.err || ''}`)) return session.startApp(app);
  } catch (_) {
    if (live()) session.startApp(app);
  }
}

const ASLEEP = 'Its profile is paused or locked. Turn it on and unlock it on the phone.';
const REFUSED = 'The phone doesn’t let a computer open this profile’s apps.';

async function startUserApp(session, { adb, serial, maker, app, live, fail }) {
  const k = require('./phoneusers.js').parseKey(app);
  const id = displayIdOf(session.log);
  const say = (text) => { if (live()) fail(text); };
  if (!k || id === null || !adb || !serial) return say('This app couldn’t be opened.');
  try {
    const st = await adb.shell(serial, `am get-started-user-state ${k.user}`, { timeout: 5000 });
    if (!live()) return;
    if (/not started|RUNNING_LOCKED|SHUTDOWN|STOPPING/i.test(st.out || '')) return say(ASLEEP);
    const r = await adb.shell(serial, `cmd package resolve-activity --brief --user ${k.user} -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${k.pkg}`, { timeout: 5000 });
    if (!live()) return;
    const denied = (x) => /SecurityException|does not have permission|INTERACT_ACROSS/i.test(`${x.out || ''}\n${x.err || ''}`);
    if (denied(r)) return say(REFUSED);
    const comp = component(r.out, k.pkg);
    if (!comp) return say('This app isn’t in that profile any more.');
    const s = await adb.shell(serial, `am start --user ${k.user} --display ${id}${FREEFORM_MAKERS.test(maker || '') ? ' --windowingMode 1' : ''} -n ${comp}`, { timeout: 8000 });
    if (denied(s)) return say(REFUSED);
    if (/Error|Exception|not found/i.test(`${s.out || ''}\n${s.err || ''}`)) say(/quiet|paused|locked/i.test(`${s.out}${s.err}`) ? ASLEEP : 'This app couldn’t be opened.');
  } catch (_) {
    say('This app couldn’t be opened.');
  }
}

module.exports = { startApp, displayIdOf, component };
