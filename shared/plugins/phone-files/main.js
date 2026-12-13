// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Phone Files (docs/plugins-proposal.md, 2.1, Wave 4: the Phone hub's last piece): the phone's storage here, folder by
// folder, through TwinDesk on the phone (Hub.kt, FsBrowse.kt; fs.*, which stay as they are): open a folder, New
// folder, Rename, Delete, Save files and folders here, Upload into the folder that's open. shared/phonehub.js ran it;
// its switch and the phone's permissions stay the hub's (settings.hub.files, hub.state), so the phone is told as before
// (hub.policy). Shared folders with the phone are the Phone folders plugin's.
// What only the app has, served by each main (ctx.app 'phoneLink'):
//   link()        the phone's session as Calls and Messages have it
//   policy()      hub.policy again: the phone told whether to offer its files (the phoneFiles hook)
//   asked(phone)  a Save asked for: its files come back as an ordinary Send, taken even with Take files off (#239)
//   files()       {send(paths, batch) → bool (the file sender's sendBatch), choose() → [paths] (files picked here)}
// The Phone hub asks it: phoneFiles() (hub.policy's files: the phone offers its files only while this runs).
// The page (./ui.js, the app's Phone Files page as it was) asks through 'ask' and 'upload' and hears the answers
// through ctx.toWindow.
'use strict';

const crypto = require('crypto');
const P = require('../../protocol.js');
const { gate } = require('../../plugin-gate.js');

const T = P.T;
const isPhone = (c) => !!c && P.isPhoneOs(c.os);
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const ANSWERS = [T.FS_LIST, T.FS_DONE];
// A path on the phone, relative to its shared storage: no '..', no empty or odd segments.
const phonePath = (v) => {
  if (typeof v !== 'string' || v.length > 1000) return null;
  const parts = v.split('/').filter((p) => p !== '' && p !== '.');
  if (parts.some((p) => p === '..' || /[\u0000-\u001f]/.test(p))) return null;
  return parts.join('/');
};
const fileName = (v) => (typeof v === 'string' && v.trim() && v.length <= 255 && !/[/\u0000-\u001f]/.test(v) && v.trim() !== '.' && v.trim() !== '..' ? v.trim() : '');

// What the page may ask the phone for: only the fields each takes. Null: not Phone Files', or not to be sent.
function ask(m) {
  if (!m || typeof m !== 'object') return null;
  const out = { t: m.t };
  switch (m.t) {
    case T.FS_LIST: {
      const p = phonePath(m.path);
      if (p == null) return null;
      Object.assign(out, { path: p, hidden: !!m.hidden });
      return out;
    }
    case T.FS_DO: {
      const p = phonePath(m.path);
      const a = ['mkdir', 'rename', 'delete'].includes(m.a) ? m.a : '';
      if (p == null || !a) return null;
      Object.assign(out, { a, path: p, ref: str(m.ref, 60) });
      if (a !== 'delete' && !(out.name = fileName(m.name))) return null;
      if (a === 'delete') {
        out.paths = (Array.isArray(m.paths) ? m.paths : []).map(phonePath).filter((x) => x).slice(0, 500);
        if (!out.paths.length) return null;
      }
      return out;
    }
    case T.FS_SAVE:
      out.paths = (Array.isArray(m.paths) ? m.paths : []).map(phonePath).filter((x) => x).slice(0, 500);
      return out.paths.length ? out : null;
    default: return null;
  }
}

// A module switched off in General › Modules: the plugin stays off. Its settings stay the app's.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('pfiles') ? { $enabled: false } : {});

exports.activate = async (ctx) => {
  const app = await ctx.app.ready('phoneLink');
  const S = ctx.appSettings('hub');
  const g = gate();
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  const link = g.link(app.link());
  const svc = (app.files && app.files()) || {};
  let stopped = false;

  const on = () => !stopped && !!S.get().files;
  const phone = () => { const c = link.current; return isPhone(c) ? c : null; };

  for (const t of ANSWERS) {
    link.on(`t:${t}`, (m, c) => {
      if (!isPhone(c) || !on()) return;
      ctx.toWindow(m);
    });
  }

  ctx.hooks.provide('phoneFiles', () => !stopped); // hub.policy: the phone offers its files only while this runs
  if (phone() && app.policy) app.policy(); // turned on with a phone there: it's told

  ctx.onStop(() => {
    stopped = true;
    g.stop();
    if (phone() && app.policy) app.policy(); // the phone stops offering its files
  });

  ctx.state(() => ({ upload: !!svc.send })); // its page shows while it runs
  // The page: {t: 'fs.*', …}, to the phone (only while Phone Files is on and a phone is there).
  ctx.handle('ask', (m) => {
    const out = ask(m);
    const c = phone();
    if (!out || !on() || !c) return false;
    // Files › Save: the files come back as an ordinary Send (file.offer, drop 'send'), taken even with Take files
    // from {name} off, since they were asked for here (#239). The session goes with it.
    if (out.t === T.FS_SAVE && app.asked) app.asked(c);
    link.sendToClient(out);
    return true;
  });
  // Files from here into a folder on the phone: it's told where this batch goes, then the batch goes as Send does
  // (a direct Wi-Fi link through Bluetooth, as for any files). {path, paths? (none: chosen here first)}.
  ctx.handle('upload', async (r) => {
    const p = phonePath(r && r.path);
    if (p == null || !on() || !phone() || !svc.send) return false;
    let paths = r.paths;
    if (!Array.isArray(paths)) paths = svc.choose ? await svc.choose() : [];
    paths = (paths || []).filter((x) => typeof x === 'string' && x).slice(0, 1000);
    if (!paths.length || !phone() || !on()) return false;
    const batch = crypto.randomUUID();
    link.sendToClient({ t: T.FS_EXPECT, batch, path: p });
    if (!svc.send(paths, batch)) { ctx.toWindow({ t: T.FS_DONE, ok: false, error: 'Nothing to send', path: p }); return false; }
    return true;
  });
};

Object.assign(exports, { ask, phonePath }); // for its test
