// Shared notepad: notes shared by every computer of the mesh that has this plugin on.
// The editor is the plugin's own page (page.html), drawn inside TwinDesk; it reaches this file only through
// TwinDesk.call (the ops below) and TwinDesk.onState (ctx.state).
// Sync: each computer keeps every note; the newest edit wins; a deleted note is kept as a small marker so a
// computer that was away can't bring it back. The messages are the same as 1.0.0 and 2.0.0, so all versions sync.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_JSON = 240 * 1024; // one note must fit in one peer message (256 KB)
const TITLE_MAX = 80;
const SNIPPET = 110;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
const PREFS = { font: 'mono', size: 14, wrap: true, sort: 'edited' };
const COMPUTERS = ['mac', 'win', 'linux']; // phones don't run plugins: never "off" there

function cleanTitle(t) {
  return String(t == null ? '' : t).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, TITLE_MAX) || 'Untitled';
}

// This computer's view choices (font, size, wrap, sort), checked whatever they came from.
function cleanPrefs(p, base) {
  const o = { ...base };
  if (!p || typeof p !== 'object') return o;
  if (p.font === 'mono' || p.font === 'sans') o.font = p.font;
  const s = Number(p.size);
  if (p.size != null && Number.isFinite(s)) o.size = Math.min(22, Math.max(11, Math.round(s)));
  if (typeof p.wrap === 'boolean') o.wrap = p.wrap;
  if (['edited', 'created', 'title'].includes(p.sort)) o.sort = p.sort;
  return o;
}

// A note as it may be kept: checked whether it came from the page, the disk or another computer.
function valid(d) {
  if (!d || typeof d !== 'object') return null;
  if (typeof d.id !== 'string' || !ID_RE.test(d.id)) return null;
  const at = Number(d.updatedAt);
  if (!Number.isFinite(at) || at <= 0) return null;
  const deleted = d.deleted === true;
  if (!deleted && typeof d.text !== 'string') return null;
  const created = Number(d.createdAt);
  const v = {
    id: d.id,
    title: cleanTitle(d.title),
    text: deleted ? '' : d.text,
    createdAt: Number.isFinite(created) && created > 0 ? created : at,
    updatedAt: at,
    by: String(d.by || '').slice(0, 80),
    byName: String(d.byName || '').slice(0, 64),
    deleted,
  };
  if (Buffer.byteLength(JSON.stringify(v)) > MAX_JSON) return null;
  return v;
}

// Is a newer than b? (b missing: yes). Same time: the device id breaks the tie, the same way everywhere.
function newer(a, b) {
  if (!b) return true;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return String(a.by) > String(b.by);
}

function fileName(title) {
  let n = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[\s.]+|[\s.]+$/g, '').slice(0, 80);
  if (!n) n = 'note';
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n)) n = '_' + n;
  return n + '.txt';
}

exports.activate = (ctx) => {
  const dir = ctx.dataDir();
  const file = path.join(dir, 'notes.json');
  const prefsFile = path.join(dir, 'prefs.json');
  let stopped = false;
  const docs = Object.create(null);

  // ---- the notes on disk ----
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const d of Object.values((j && j.docs) || {})) {
      const v = valid(d);
      if (v) docs[v.id] = v;
    }
  } catch (e) {
    if (e.code !== 'ENOENT') {
      const bad = path.join(dir, `notes.unreadable-${Date.now()}.json`);
      try { fs.renameSync(file, bad); } catch (_) { /* nothing to keep */ }
      ctx.log(`Couldn't read the notes (${e.message}); the file was kept as ${bad}`);
    }
  }

  let prefs = { ...PREFS };
  try { prefs = cleanPrefs(JSON.parse(fs.readFileSync(prefsFile, 'utf8')), PREFS); } catch (_) { /* defaults */ }

  let cancelWrite = null;
  function flush() {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ v: 2, docs }));
      fs.renameSync(tmp, file);
    } catch (e) {
      ctx.log(`Couldn't save the notes: ${e.message}`);
    }
  }
  function persist() {
    if (stopped || cancelWrite) return;
    cancelWrite = ctx.after(300, () => { cancelWrite = null; flush(); });
  }
  ctx.onStop(() => {
    stopped = true;
    if (cancelWrite) { cancelWrite(); cancelWrite = null; }
    flush();
  });

  const me = () => ({ by: String(ctx.system.id() || ''), byName: String(ctx.system.name() || '') });
  const live = () => Object.values(docs).filter((d) => !d.deleted)
    .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  const snippet = (t) => t.slice(0, 600).replace(/\s+/g, ' ').trim().slice(0, SNIPPET);
  const meta = (d) => ({ id: d.id, title: d.title, createdAt: d.createdAt, updatedAt: d.updatedAt, byName: d.byName, len: d.text.length, snippet: snippet(d.text) });
  const sharing = () => ctx.peer.devices().filter((d) => d.has);

  function liveDoc(id) {
    const d = typeof id === 'string' ? docs[id] : null;
    if (!d || d.deleted) throw new Error('That note isn’t there any more: it was deleted, maybe on another computer.');
    return d;
  }

  function broadcast(d) {
    if (!sharing().length) return;
    try { ctx.peer.send('*', 'put', d); } catch (e) { ctx.log(`Couldn't send a note: ${e.message}`); }
  }

  // A change made here: stamped, kept, sent to every computer that has it on.
  function commit(next) {
    const v = valid(next);
    if (!v) throw new Error('This note is too long to share (about 240 KB at most). Move part of it to another note.');
    docs[v.id] = v;
    persist();
    broadcast(v);
    ctx.refresh();
    return v;
  }
  function stamp(cur) { return { updatedAt: Math.max(Date.now(), cur ? cur.updatedAt + 1 : 0), ...me() }; }

  function create(title, text) {
    if (text != null && typeof text !== 'string') throw new Error('A note’s text must be text.');
    const n = live().length + 1;
    let id;
    do { id = crypto.randomBytes(6).toString('hex'); } while (docs[id]);
    return commit({ id, title: title == null || title === '' ? `Note ${n}` : title, text: text || '', createdAt: Date.now(), deleted: false, ...stamp(null) });
  }
  function change(id, patch) {
    const cur = liveDoc(id);
    if (patch.text != null && typeof patch.text !== 'string') throw new Error('A note’s text must be text.');
    const next = { ...cur };
    if (typeof patch.text === 'string') next.text = patch.text;
    if (patch.title != null) next.title = cleanTitle(patch.title);
    if (next.text === cur.text && next.title === cur.title) return cur;
    return commit({ ...next, ...stamp(cur) });
  }
  function remove(id) {
    const cur = liveDoc(id);
    return commit({ ...cur, text: '', deleted: true, ...stamp(cur) });
  }

  // Another computer's note: kept only if it's newer than ours.
  function merge(data) {
    if (stopped) return false;
    const v = valid(data);
    if (!v || !newer(v, docs[v.id])) return false;
    docs[v.id] = v;
    persist();
    ctx.refresh();
    return true;
  }

  // ---- other computers (the same messages as 1.0.0, so every version syncs) ----
  ctx.peer.on('index', () => ({ docs: Object.values(docs).map((d) => ({ id: d.id, updatedAt: d.updatedAt, by: d.by })) }));
  ctx.peer.on('get', (data) => {
    const d = data && typeof data.id === 'string' ? docs[data.id] : null;
    return d || null;
  });
  ctx.peer.on('put', (data) => ({ ok: merge(data) }));

  const synced = new Set();
  const syncing = new Set();
  async function syncWith(dev) {
    if (syncing.has(dev.id)) return;
    syncing.add(dev.id);
    ctx.refresh();
    try {
      const r = await ctx.peer.ask(dev.id, 'index', {}, 10000);
      const theirs = new Map();
      for (const x of (r && Array.isArray(r.docs) ? r.docs : [])) {
        if (x && typeof x.id === 'string' && ID_RE.test(x.id)) theirs.set(x.id, { updatedAt: Number(x.updatedAt) || 0, by: String(x.by || '') });
      }
      for (const [id, t] of theirs) {
        if (stopped) return;
        if (newer(t, docs[id])) merge(await ctx.peer.ask(dev.id, 'get', { id }, 10000));
      }
      for (const d of Object.values(docs)) {
        if (stopped) return;
        const t = theirs.get(d.id);
        if (!t || newer(d, t)) ctx.peer.send(dev.id, 'put', d);
      }
      synced.add(dev.id);
    } catch (e) {
      ctx.log(`Couldn't sync with ${dev.name || ctx.deviceName(dev.id) || dev.id}: ${e.message}`);
    } finally {
      syncing.delete(dev.id);
      if (!stopped) ctx.refresh();
    }
  }
  function syncAll() {
    if (stopped) return;
    const devs = sharing();
    const ids = new Set(devs.map((d) => d.id));
    for (const id of [...synced]) if (!ids.has(id)) synced.delete(id);
    for (const d of devs) if (!synced.has(d.id)) syncWith(d).catch(() => {});
    ctx.refresh();
  }
  ctx.peer.onChange(syncAll);
  ctx.after(1000, syncAll);
  ctx.every(120000, () => { synced.clear(); syncAll(); }); // catches anything a lost message missed

  // ---- the page (page.html): its state and its ops ----
  ctx.state(() => {
    const devs = ctx.peer.devices();
    return {
      me: String(ctx.system.name() || ''),
      shared: devs.filter((d) => d.has).map((d) => d.name).filter(Boolean),
      off: devs.filter((d) => !d.has && COMPUTERS.includes(d.os)).map((d) => d.name).filter(Boolean),
      syncing: syncing.size > 0,
      clipboard: !!ctx.clipboard,
      prefs,
      notes: live().map(meta),
    };
  });
  const arg = (a) => (a && typeof a === 'object' ? a : {});

  ctx.handle('list', () => live().map(meta));
  ctx.handle('get', (a) => { const d = liveDoc(arg(a).id); return { id: d.id, title: d.title, text: d.text, createdAt: d.createdAt, updatedAt: d.updatedAt, byName: d.byName }; });
  ctx.handle('new', (a) => meta(create(arg(a).title, arg(a).text)));
  ctx.handle('duplicate', (a) => { const d = liveDoc(arg(a).id); return meta(create(cleanTitle(d.title.slice(0, TITLE_MAX - 7) + ' (copy)'), d.text)); });
  ctx.handle('save', (a) => { a = arg(a); return meta(change(a.id, { text: a.text, title: a.title })); });
  ctx.handle('delete', (a) => { remove(arg(a).id); return { ok: true }; });
  ctx.handle('search', (a) => {
    const q = String(arg(a).q == null ? '' : arg(a).q).trim().toLowerCase().slice(0, 200);
    const all = live();
    if (!q) return all.map((d) => d.id);
    return all.filter((d) => d.title.toLowerCase().includes(q) || d.text.toLowerCase().includes(q)).map((d) => d.id);
  });
  ctx.handle('prefs', (a) => {
    prefs = cleanPrefs(arg(a), prefs);
    try { fs.writeFileSync(prefsFile, JSON.stringify(prefs)); } catch (e) { ctx.log(`Couldn't save the view settings: ${e.message}`); }
    ctx.refresh();
    return prefs;
  });
  ctx.handle('copy', async (a) => {
    const d = liveDoc(arg(a).id);
    if (!ctx.clipboard) throw new Error('Copying needs TwinDesk’s clipboard, which isn’t available here. Select the text and press Ctrl+C.');
    await ctx.clipboard.write(d.text);
    return { copied: d.text.length };
  });
  ctx.handle('export', async (a) => {
    const d = liveDoc(arg(a).id);
    const folder = path.join(dir, 'exports');
    fs.mkdirSync(folder, { recursive: true });
    const out = path.join(folder, fileName(d.title));
    fs.writeFileSync(out, d.text, 'utf8');
    try { await ctx.open(folder); } catch (e) { ctx.log(`Couldn't open the exports folder: ${e.message}`); }
    return { file: out };
  });
};
