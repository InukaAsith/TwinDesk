// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The sidebar's arrangement, as data: the pages' order, groups (open and close in the sidebar), pages
// the person made (a grid or list that opens other pages), spaces and separators. One per kind of
// device connected, and one for nothing connected (shared/ui/ui-arrange.js, localStorage):
//   ['overview', '|', '||', { k: 'group' | 'page', id: 'x-1a2b', name, icon, view: 'grid' | 'list', items: ['camera'] }]
// '|' a space, '||' a separator. A page that isn't named keeps its default place. CommonJS in tests,
// a plain <script> in the window (window.NavLayout).
'use strict';

(function (root) {
  const SPACE = '|', RULE = '||';
  const isMark = (x) => x === SPACE || x === RULE;
  // Icons a group or page can have: names UI.icon draws on every computer.
  const ICONS = ['folder', 'apps', 'deck', 'explore', 'overview', 'display', 'phone', 'multi', 'link', 'globe', 'cursor', 'keyboard', 'remote',
    'message', 'call', 'bell', 'photo', 'camera', 'audio', 'files', 'doc', 'clipboard', 'activity', 'terminal', 'rezume', 'pin', 'general'];

  const PAGE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/i; // a plugin's page: p-<plugin>-<id> (shared/plugin-model.js), up to 63
  const OWN_ID = /^x-[a-z0-9]{1,16}$/;
  const isPageId = (x) => typeof x === 'string' && PAGE_ID.test(x) && !OWN_ID.test(x);
  const newId = () => 'x-' + Math.random().toString(36).slice(2, 10).padEnd(4, '0');
  // eslint-disable-next-line no-control-regex
  const cleanName = (s, kind) => String(s == null ? '' : s).replace(/[{}\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || (kind === 'page' ? 'Page' : 'Group');

  // Items as they were saved: well-formed, each page once, no space first,
  // last or twice (a separator wins over a space beside it).
  function cleanItems(v) {
    const out = [];
    const seen = new Set();
    const once = (id) => isPageId(id) && !seen.has(id) && !!seen.add(id);
    for (const x of (Array.isArray(v) ? v : []).slice(0, 300)) {
      if (isMark(x)) {
        if (!out.length) continue;
        if (isMark(out[out.length - 1])) { if (x === RULE) out[out.length - 1] = RULE; } else out.push(x);
      } else if (typeof x === 'string') { if (once(x)) out.push(x); } else if (x && typeof x === 'object' && OWN_ID.test(x.id) && !seen.has(x.id)) {
        seen.add(x.id);
        const k = x.k === 'page' ? 'page' : 'group';
        out.push({ k, id: x.id, name: cleanName(x.name, k), icon: ICONS.includes(x.icon) ? x.icon : 'folder', view: x.view === 'list' ? 'list' : 'grid',
          items: (Array.isArray(x.items) ? x.items : []).slice(0, 100).filter(once) });
      }
    }
    while (out.length && isMark(out[out.length - 1])) out.pop();
    return out;
  }
  // The ids in order, a group's own id before what's in it.
  const flat = (items) => items.flatMap((x) => (isMark(x) ? [] : typeof x === 'string' ? [x] : [x.id, ...x.items]));

  // Every page of ids (in their default order) placed: the arrangement's items, then a page it doesn't
  // name after the one it follows by default. What isn't in ids goes.
  function place(saved, ids) {
    const items = cleanItems(cleanItems(saved).map((x) => (typeof x === 'string' ? x : { ...x, items: x.items.filter((i) => ids.includes(i)) }))
      .filter((x) => typeof x !== 'string' || isMark(x) || ids.includes(x)));
    ids.forEach((id, i) => {
      if (flat(items).includes(id)) return;
      const before = ids[i - 1];
      const at = items.findIndex((x) => x === before || (x.items && x.items.includes(before)));
      items.splice(at + 1, 0, id);
    });
    return items;
  }

  const api = { SPACE, RULE, isMark, ICONS, newId, cleanItems, flat, place };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NavLayout = api;
})(typeof window !== 'undefined' ? window : globalThis);
