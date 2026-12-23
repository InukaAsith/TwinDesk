// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone's other users: a work profile, cloned apps (Xiaomi's Dual apps, Samsung's Dual Messenger),
// Samsung's Secure Folder and Android's private space are Android users of their own next to user 0.
// An app of one is named "com.pkg@10" everywhere here (its window, its pin, its shortcut); a plain
// "com.pkg" is user 0's, as it was before.
//   parseKey(key) → {pkg, user} | null;  keyOf(pkg, user);  KEY: the pattern of a key
//   parseUsers(pmListUsers, dumpsysUser) → [{id, name, kind, state}]   kind: work | clone | secure | private;
//     state: '' (running) | 'paused' | 'locked'
//   parseActivities(out) → ['pkg/.Main', …]   (cmd package query-activities --brief)
//   cleanProfiles(list) → the phone's own list of them (phone.apps `profiles`), checked
//   find(phone, key, t) → {id, name, base, icon, user, kind} | null   name: with its kind, "WhatsApp (Clone)"
'use strict';

const PKG = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const KEY = /^[\w.]{1,200}(@\d{1,5})?$/;
const KIND_NAME = { work: 'Work', clone: 'Clone', secure: 'Secure Folder', private: 'Private space' };
const CLONE_IDS = new Set([999, 95]); // Xiaomi's XSpace; Samsung's Dual Messenger
const CLONE_NAME = /xspace|dual|clone|parallel|twin|multi.?app|second space app/i;
const SECURE_NAME = /secure|knox/i;

function parseKey(key) {
  const m = /^([\w.]{1,200})(?:@(\d{1,5}))?$/.exec(typeof key === 'string' ? key : '');
  return m && PKG.test(m[1]) ? { pkg: m[1], user: m[2] ? Number(m[2]) : 0 } : null;
}
const keyOf = (pkg, user) => (user ? `${pkg}@${user}` : pkg);
const pkgOf = (key) => String(key || '').split('@')[0];

// The kind by its id alone, for a pin opened before the phone's users were asked for.
const kindOfId = (id) => (CLONE_IDS.has(id) ? 'clone' : id >= 150 && id < 160 ? 'secure' : 'work');

// `pm list users`: "UserInfo{10:Work profile:1030} running" (flags in hex). `dumpsys user` says the type
// and whether it's unlocked; older Androids have no type there, then the flags and the name do.
function parseUsers(list, dump = '') {
  const more = new Map(); // id → {type, state}
  let cur = null;
  for (const line of String(dump || '').split('\n')) {
    const u = /UserInfo\{(\d+):/.exec(line);
    if (u && /^\s*UserInfo\{/.test(line)) { cur = {}; more.set(Number(u[1]), cur); continue; }
    if (!cur) continue;
    const ty = /^\s*Type:\s*(\S+)/.exec(line);
    if (ty) cur.type = ty[1];
    const st = /^\s*State:\s*(\S+)/.exec(line);
    if (st) cur.state = st[1];
  }
  const out = [];
  for (const line of String(list || '').split('\n')) {
    const m = /UserInfo\{(\d+):(.*):([0-9a-fA-F]+)\}\s*(running)?/.exec(line);
    if (!m) continue;
    const id = Number(m[1]);
    if (!id) continue;
    const name = m[2].trim().slice(0, 60);
    const flags = parseInt(m[3], 16);
    const d = more.get(id) || {};
    const type = d.type || '';
    const kind = /PRIVATE/.test(type) ? 'private'
      : CLONE_IDS.has(id) || /CLONE/.test(type) || (CLONE_NAME.test(name) && !SECURE_NAME.test(name)) ? 'clone'
        : (id >= 150 && id < 160) || (SECURE_NAME.test(name) && !/^android\.os\.usertype\.full/.test(type)) ? 'secure'
          : /MANAGED/.test(type) || (flags & 0x20) ? 'work' : '';
    if (!kind) continue; // another person's user or a guest: its apps open only after switching to it on the phone
    const state = (flags & 0x80) ? 'paused' : /RUNNING_LOCKED/.test(d.state || '') ? 'locked' : m[4] || /RUNNING_UNLOCKED/.test(d.state || '') ? '' : 'paused';
    out.push({ id, name, kind, state });
  }
  return out;
}

function parseActivities(out) {
  const seen = new Map(); // package → its first activity
  for (const line of String(out || '').split('\n')) {
    const m = /^\s*([\w.]+)\/([\w.$]+)\s*$/.exec(line);
    if (m && PKG.test(m[1]) && !seen.has(m[1])) seen.set(m[1], `${m[1]}/${m[2]}`);
  }
  return [...seen.values()];
}

const png = (v) => (typeof v === 'string' && v.startsWith('data:image/png;base64,') && v.length < 60000 ? v : '');
function cleanProfiles(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 8).filter((p) => p && Number.isInteger(p.user) && p.user > 0 && p.user < 100000).map((p) => ({
    user: p.user, quiet: p.quiet === true,
    apps: (Array.isArray(p.apps) ? p.apps : []).slice(0, 1000).filter((a) => a && typeof a.id === 'string' && PKG.test(a.id) && a.id.length <= 200)
      .map((a) => ({ id: a.id, name: typeof a.name === 'string' && a.name ? a.name.slice(0, 100) : a.id, icon: png(a.icon) })),
  }));
}

// An app of the phone by its key, with its name and icon: a profile's own entry, else user 0's app of
// the same package (a cloned app is the same one).
function find(phone, key, t = (x) => x) {
  const k = parseKey(key);
  const apps = (phone && phone.apps) || [];
  if (!k || !k.user) return apps.find((a) => a.id === key) || null;
  const known = ((phone && phone.users) || []).find((u) => u.id === k.user);
  const kind = known ? known.kind : kindOfId(k.user);
  const p = ((phone && phone.profiles) || []).find((x) => x.user === k.user);
  const a = (p && p.apps.find((x) => x.id === k.pkg)) || apps.find((x) => x.id === k.pkg);
  return a ? { id: key, name: `${a.name} (${t(KIND_NAME[kind])})`, base: a.name, icon: a.icon || (apps.find((x) => x.id === k.pkg) || {}).icon || '', user: k.user, kind } : null;
}

module.exports = { PKG, KEY, KIND_NAME, parseKey, keyOf, pkgOf, kindOfId, parseUsers, parseActivities, cleanProfiles, find };
