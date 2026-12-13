// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Photos (docs/plugins-proposal.md, 2.1, Wave 4: the Phone hub's seventh piece): the phone's photos and videos here,
// by album, viewed, saved, deleted, and a picture copied, shared or opened in this computer's own app (Hub.kt on the
// phone; media.*, which stay as they are). shared/phonehub.js ran it; its switch and the phone's permissions stay the
// hub's (settings.hub.media, hub.state), so the phone is told as before (hub.policy). Photo backup is its own plugin.
// What only the app has, served by each main (ctx.app 'phoneLink'):
//   link()        the phone's session as Calls and Messages have it
//   policy()      hub.policy again: the phone told whether to offer its photos (the phonePhotos hook)
//   hubState()    what the phone said it can (media.remove: it deletes)
//   asked(phone)  a Save asked for: its files come back as an ordinary Send, taken even with Take files off (#239)
//   photos()      {shareSheet(paths, title)?}: the system's Share (the Mac's share menu, Windows' through the helper)
// The Phone hub asks it: phonePhotos() (hub.policy's media: the phone offers its photos only while this runs).
// The page (./ui.js, the app's Photos page as it was) asks through 'ask' and hears the answers through ctx.toWindow.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const P = require('../../protocol.js');
const { gate } = require('../../plugin-gate.js');

const T = P.T;
const isPhone = (c) => !!c && P.isPhoneOs(c.os);
const str = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : '');
const picture = (v, max) => (typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max ? v : '');
const fileName = (v) => (typeof v === 'string' && v.trim() && v.length <= 255 && !/[/\u0000-\u001f]/.test(v) && v.trim() !== '.' && v.trim() !== '..' ? v.trim() : '');
const ANSWERS = [T.MEDIA_LIST, T.MEDIA_THUMB, T.MEDIA_VIEW, T.MEDIA_DELETE, T.MEDIA_ALBUMS];
const ASKS = [T.MEDIA_LIST, T.MEDIA_ALBUMS, T.MEDIA_THUMB, T.MEDIA_VIEW, T.MEDIA_SAVE, T.MEDIA_DELETE];

// What the page may ask the phone for: only the fields each takes. Null: not Photos', or not to be sent.
function ask(m, { remove = false } = {}) {
  if (!m || typeof m !== 'object' || !ASKS.includes(m.t)) return null;
  const n = (v, max, d) => Math.max(1, Math.min(max, Number.isInteger(v) ? v : d));
  const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && /^[a-z]?\d{1,18}$/.test(x)).slice(0, 300) : []);
  const out = { t: m.t };
  switch (m.t) {
    case T.MEDIA_LIST: Object.assign(out, { kind: ['all', 'photos', 'videos', 'screenshots'].includes(m.kind) ? m.kind : 'all', before: str(m.before, 40), n: n(m.n, 500, 120), ...(/^[A-Za-z0-9/_:.\-]{1,80}$/.test(m.album || '') ? { album: m.album } : {}) }); break; // album: one album's (media.albums: Android's bucket number, the iPhone's album identifier)
    case T.MEDIA_ALBUMS: break;
    case T.MEDIA_THUMB: out.ids = ids(m.ids); break;
    case T.MEDIA_VIEW: out.id = str(m.id, 40); break;
    case T.MEDIA_SAVE: out.ids = ids(m.ids); break;
    case T.MEDIA_DELETE:
      if (!remove) return null; // an older phone app
      out.ids = ids(m.ids);
      if (!out.ids.length) return null;
      break;
    default: return null;
  }
  return out;
}

// A phone's picture (media.view: a JPEG data: URL) as an Electron image, else null.
function photoImage(electron, data) {
  if (!electron || !picture(data, 40e6)) return null;
  try {
    const img = require('../../imgsize.js').fromDataURL(electron.nativeImage, data, require('../../imgsize.js').PIXELS.PHOTO); // its size read first
    return img.isEmpty() ? null : img;
  } catch (_) { return null; }
}

// The picture as a file in the temp folder's TwinDesk Photos (emptied of ones over an hour old).
function tempPhoto(data, name, dir = path.join(os.tmpdir(), 'TwinDesk Photos')) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      try { if (Date.now() - fs.statSync(p).mtimeMs > 3600000) fs.rmSync(p, { force: true }); } catch (_) { /* in use */ }
    }
    const base = (fileName(name) || 'Photo').replace(/\.[^.]*$/, '').replace(/[\\:*?"<>|]/g, '_').slice(0, 120) || 'Photo';
    const file = path.join(dir, base + '.jpg');
    fs.writeFileSync(file, Buffer.from(String(data).slice(String(data).indexOf(',') + 1), 'base64'));
    return file;
  } catch (e) {
    return '';
  }
}

// A module switched off in General › Modules: the plugin stays off. Its settings stay the app's.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('media') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('phoneLink');
  const S = ctx.appSettings('hub');
  const g = gate();
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  const link = g.link(app.link());
  const svc = (app.photos && app.photos()) || {};
  const electron = o.electron || ctx.electron || null;
  const tempDir = o.tempDir; // the tests'
  let stopped = false;

  const on = () => !stopped && !!S.get().media;
  const phone = () => { const c = link.current; return isPhone(c) ? c : null; };
  const canRemove = () => { const st = app.hubState && app.hubState(); return !!(st && st.media && st.media.remove); };

  for (const t of ANSWERS) {
    link.on(`t:${t}`, (m, c) => {
      if (!isPhone(c) || !on()) return;
      if ('data' in m) m = { ...m, data: picture(m.data, 12e6) }; // pictures only (thumbnails, previews)
      ctx.toWindow(m);
    });
  }

  ctx.hooks.provide('phonePhotos', () => !stopped); // hub.policy: the phone offers its photos only while this runs
  if (phone() && app.policy) app.policy(); // turned on with a phone there: it's told

  ctx.onStop(() => {
    stopped = true;
    g.stop();
    if (phone() && app.policy) app.policy(); // the phone stops offering its photos
  });

  ctx.state(() => ({ shareSheet: !!svc.shareSheet })); // Photos' Share (none on Linux)
  // The page: {t: 'media.*', …}, to the phone (only while Photos is on and a phone is there).
  ctx.handle('ask', (m) => {
    const out = ask(m, { remove: canRemove() });
    const c = phone();
    if (!out || !on() || !c) return false;
    // Photos › Save: the files come back as an ordinary Send (file.offer, drop 'send'), taken even with Take files
    // from {name} off, since they were asked for here (#239). The session goes with it.
    if (out.t === T.MEDIA_SAVE) { if (!out.ids.length) return false; if (app.asked) app.asked(c); }
    link.sendToClient(out);
    return true;
  });
  // The viewer's picture on this computer's clipboard.
  ctx.handle('copyImage', (r) => {
    const img = photoImage(electron, r && r.data);
    if (!img) return false;
    // Electron 44 has no clipboard.writeImage (#414): clipimage.js writes a ClipboardItem there.
    const { writeClipImage } = require('../../clipimage.js');
    writeClipImage(electron.clipboard, img, img.toPNG()).catch((e) => ctx.log && ctx.log(`copy picture: ${e.message}`));
    return true;
  });
  // The picture as a file (the temp folder's TwinDesk Photos), then the system's Share for it.
  ctx.handle('shareImage', (r) => {
    if (!svc.shareSheet || !photoImage(electron, r && r.data)) return false;
    const file = tempPhoto(r.data, r.name, tempDir);
    if (!file) return false;
    svc.shareSheet([file], path.basename(file, '.jpg'));
    return true;
  });
  // The picture opened in this computer's own app for pictures; with: Windows' "Open with" list.
  ctx.handle('openImage', (r) => {
    if (!photoImage(electron, r && r.data)) return false;
    const file = tempPhoto(r.data, r.name, tempDir);
    if (!file) return false;
    if (r.with === true && process.platform === 'win32') {
      require('child_process').execFile('rundll32.exe', ['shell32.dll,OpenAs_RunDLL', file], { windowsHide: true }, () => {});
      return true;
    }
    electron.shell.openPath(file).then((err) => err && ctx.log && ctx.log(`open: ${err}`), () => {});
    return true;
  });
};

Object.assign(exports, { ask, tempPhoto }); // for its test
