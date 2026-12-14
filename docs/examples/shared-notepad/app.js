// Shared notepad's page, drawn inside TwinDesk. Talks to main.js only through TwinDesk.call and TwinDesk.onState.
'use strict';
(function () {
  const $ = (id) => document.getElementById(id);
  const ta = $('text'), hl = $('hl'), edwrap = $('edwrap'), titleIn = $('title'), metaEl = $('meta');
  const listEl = $('list'), searchIn = $('search'), sortSel = $('sort'), countEl = $('count'), noMatch = $('noMatch');
  const bar = $('bar'), empty = $('empty'), statusEl = $('status'), statsEl = $('stats');
  const syncPill = $('sync'), syncText = $('syncText'), offEl = $('off');
  const ask = $('ask'), askText = $('askText');
  const toast = $('toast'), toastText = $('toastText'), toastUndo = $('toastUndo');
  const findBar = $('find'), findIn = $('findIn'), findCount = $('findCount');

  let notes = [], cur = null, me = '';
  let dirty = false, titleDirty = false, saving = false, again = false, failed = false;
  let timer = null, opening = null, lastId = null, pendingAsk = null, clip = true;
  let prefs = { font: 'mono', size: 14, wrap: true, sort: 'edited' }, prefsPending = 0;
  let query = '', matches = null, searchTimer = null, searchSeq = 0;
  let listKey = '', seen = null, lastStatus = '', undoFn = null, toastTimer = null, raf = 0;
  const flash = new Set();
  const find = { open: false, hits: [], i: -1, len: 0 };
  const MAX_HITS = 2000;

  const call = (op, args) => TwinDesk.call(op, args || {});
  const msg = (e) => (e && e.message) || String(e);
  const nf = (n) => n.toLocaleString();
  const plural = (n, one, many) => nf(n) + ' ' + (n === 1 ? one : many);
  function say(t, kind) {
    if (t !== lastStatus) { lastStatus = t; statusEl.textContent = t; }
    statusEl.dataset.kind = kind || '';
  }

  function ago(ts) {
    if (!ts) return '';
    const s = Math.max(0, (Date.now() - ts) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    if (s < 172800) return 'yesterday';
    const d = new Date(ts);
    const opt = d.getFullYear() === new Date().getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' };
    return 'on ' + d.toLocaleDateString(undefined, opt);
  }
  const whereName = (name) => (!name ? '' : name === me ? 'here' : 'on ' + name);

  // Text with the search words marked (built from text nodes: nothing a note holds is read as HTML).
  function withMarks(el, text, q) {
    el.textContent = '';
    if (!q) { el.textContent = text; return; }
    const low = text.toLowerCase();
    let i = 0, j;
    while ((j = low.indexOf(q, i)) >= 0) {
      if (j > i) el.append(text.slice(i, j));
      const m = document.createElement('mark');
      m.textContent = text.slice(j, j + q.length);
      el.append(m);
      i = j + q.length;
    }
    if (i < text.length) el.append(text.slice(i));
  }

  // ---- the list ----
  function shown() {
    let a = notes.slice();
    if (matches) a = a.filter((n) => matches.has(n.id));
    if (prefs.sort === 'edited') a.sort((x, y) => y.updatedAt - x.updatedAt);
    else if (prefs.sort === 'title') a.sort((x, y) => x.title.localeCompare(y.title, undefined, { numeric: true, sensitivity: 'base' }));
    return a;
  }

  function renderList() {
    const a = shown();
    const q = query.trim().toLowerCase();
    countEl.textContent = matches ? plural(a.length, 'match', 'matches') : plural(notes.length, 'note', 'notes');
    noMatch.hidden = !(matches && !a.length && notes.length);
    if (!noMatch.hidden) noMatch.textContent = 'No notes match “' + query.trim() + '”.';
    const key = JSON.stringify([cur && cur.id, q, Math.floor(Date.now() / 30000), [...flash],
      a.map((n) => [n.id, n.title, n.snippet, n.updatedAt, n.byName])]);
    if (key === listKey) return;
    listKey = key;
    const focused = document.activeElement && document.activeElement.classList.contains('item') ? document.activeElement.dataset.id : null;
    const active = a.some((n) => cur && n.id === cur.id) ? cur.id : (a[0] && a[0].id);
    const els = a.map((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'item' + (flash.has(n.id) ? ' flash' : '');
      b.dataset.id = n.id;
      b.tabIndex = n.id === active ? 0 : -1;
      if (cur && cur.id === n.id) b.setAttribute('aria-current', 'true');
      const t = document.createElement('span'); t.className = 't'; withMarks(t, n.title, q);
      const s = document.createElement('span'); s.className = 's' + (n.snippet ? '' : ' none');
      withMarks(s, n.snippet || 'Empty note', n.snippet ? q : '');
      const m = document.createElement('span'); m.className = 'm';
      m.textContent = ago(n.updatedAt) + (n.byName ? ' · ' + n.byName : '');
      b.append(t, s, m);
      b.title = n.title;
      b.addEventListener('click', () => openNote(n.id));
      return b;
    });
    listEl.replaceChildren(...els);
    if (focused) { const f = els.find((b) => b.dataset.id === focused); if (f) f.focus(); }
  }

  function renderMeta() {
    if (!cur) { metaEl.textContent = ''; return; }
    const w = whereName(cur.byName);
    metaEl.textContent = 'Edited ' + ago(cur.updatedAt) + (w ? ' ' + w : '') + (cur.createdAt ? ' · created ' + ago(cur.createdAt) : '');
  }

  function renderStats() {
    if (!cur) { statsEl.textContent = ''; return; }
    const v = ta.value;
    const words = (v.match(/\S+/g) || []).length;
    const lines = v ? v.split('\n').length : 0;
    let t = plural(words, 'word', 'words') + ' · ' + plural(v.length, 'character', 'characters') + ' · ' + plural(lines, 'line', 'lines');
    const sel = Math.abs(ta.selectionEnd - ta.selectionStart);
    if (sel && document.activeElement === ta) t = nf(sel) + ' selected · ' + t;
    statsEl.textContent = t;
  }
  function soon() {
    if (raf) return;
    raf = requestAnimationFrame(() => { raf = 0; renderStats(); if (find.open) runFind(false); });
  }

  function renderSync(s) {
    const shared = Array.isArray(s.shared) ? s.shared : [];
    const off = Array.isArray(s.off) ? s.off : [];
    if (s.syncing) { syncPill.dataset.kind = 'busy'; syncText.textContent = shared.length ? 'Syncing with ' + shared.join(', ') + '…' : 'Syncing…'; }
    else if (shared.length) { syncPill.dataset.kind = 'good'; syncText.textContent = 'Shared with ' + shared.join(', '); }
    else { syncPill.dataset.kind = ''; syncText.textContent = 'Only on ' + (me || 'this computer') + ' for now'; }
    syncPill.title = syncText.textContent;
    offEl.hidden = !off.length;
    offEl.textContent = off.length ? 'Off on ' + off.join(', ') + ': turn Shared notepad on there to share' : '';
  }

  function render() {
    const has = !!cur;
    bar.hidden = !has; edwrap.hidden = !has; empty.hidden = has || notes.length > 0;
    if (!has) { hideAsk(); closeFind(false); }
    renderList(); renderMeta(); renderStats();
  }

  // ---- view choices (kept per computer by the plugin) ----
  function applyPrefs() {
    edwrap.classList.toggle('sans', prefs.font === 'sans');
    edwrap.classList.toggle('nowrap', !prefs.wrap);
    ta.wrap = prefs.wrap ? 'soft' : 'off';
    edwrap.style.setProperty('--ed-size', prefs.size + 'px');
    $('wrap').setAttribute('aria-pressed', String(!!prefs.wrap));
    $('font').setAttribute('aria-pressed', String(prefs.font === 'mono'));
    $('smaller').disabled = prefs.size <= 11;
    $('bigger').disabled = prefs.size >= 22;
    $('smaller').title = 'Smaller text (now ' + prefs.size + ' px)';
    $('bigger').title = 'Bigger text (now ' + prefs.size + ' px)';
    if (sortSel.value !== prefs.sort) sortSel.value = prefs.sort;
    if (find.open) { paintHl(); }
  }
  function setPref(p) {
    prefs = Object.assign({}, prefs, p);
    applyPrefs(); listKey = ''; renderList();
    prefsPending++;
    call('prefs', p).catch((e) => say(msg(e), 'bad')).finally(() => { prefsPending--; });
  }

  // ---- opening and saving ----
  function show(d) {
    const same = cur && cur.id === d.id && document.activeElement === ta;
    const s = ta.selectionStart, e = ta.selectionEnd, st = ta.scrollTop;
    cur = { id: d.id, updatedAt: d.updatedAt, createdAt: d.createdAt, byName: d.byName };
    ta.value = d.text;
    if (same) { ta.setSelectionRange(Math.min(s, d.text.length), Math.min(e, d.text.length)); ta.scrollTop = st; }
    else ta.scrollTop = 0;
    titleIn.value = d.title;
    dirty = false; titleDirty = false;
    if (find.open) runFind(false);
  }

  async function openNote(id) {
    if (cur && cur.id === id) return;
    await saveNow();
    hideAsk();
    opening = id;
    try {
      const d = await call('get', { id: id });
      if (opening !== id) return;
      show(d); lastId = id; say('');
    } catch (e) { say(msg(e), 'bad'); }
    finally { if (opening === id) opening = null; }
    render();
  }

  function schedule() { clearTimeout(timer); timer = setTimeout(saveNow, 500); }

  async function saveNow() {
    clearTimeout(timer); timer = null;
    if (!cur || (!dirty && !titleDirty)) return;
    if (saving) { again = true; return; }
    saving = true;
    const id = cur.id, body = { id: id };
    if (dirty) body.text = ta.value;
    if (titleDirty) body.title = titleIn.value;
    say('Saving…', 'busy');
    try {
      const m = await call('save', body);
      failed = false;
      if (cur && cur.id === id) {
        cur.updatedAt = m.updatedAt; cur.byName = m.byName;
        if (body.text !== undefined && ta.value === body.text) dirty = false;
        if (body.title !== undefined && titleIn.value === body.title) titleDirty = false;
      }
      notes.forEach((n) => { if (n.id === m.id) Object.assign(n, m); });
      if (seen) seen.set(m.id, m.updatedAt);
      if (dirty || titleDirty) say('Editing…', 'busy'); else say('Saved', 'good');
      render();
    } catch (e) {
      failed = true;
      say(/isn’t there any more/.test(msg(e)) ? 'This note was deleted on another computer. Copy your text to keep it.'
        : 'Not saved: ' + msg(e), 'bad');
    } finally {
      saving = false;
      if (again) { again = false; saveNow(); }
    }
  }

  async function onState(s) {
    if (!s) return;
    me = s.me || '';
    const next = Array.isArray(s.notes) ? s.notes : [];
    if (seen) {
      for (const n of next) {
        const p = seen.get(n.id);
        if ((p == null || n.updatedAt > p) && n.byName && n.byName !== me) {
          flash.add(n.id);
          setTimeout(() => { flash.delete(n.id); listKey = ''; renderList(); }, 1700);
        }
      }
    }
    seen = new Map(next.map((n) => [n.id, n.updatedAt]));
    notes = next;
    clip = s.clipboard !== false;
    if (s.prefs && !prefsPending) { prefs = Object.assign({}, prefs, s.prefs); applyPrefs(); }
    renderSync(s);
    if (query.trim()) scheduleSearch();
    if (failed && (dirty || titleDirty) && !saving) saveNow();
    if (cur && !notes.some((n) => n.id === cur.id)) {
      if (dirty) say('This note was deleted on another computer. Copy your text to keep it.', 'bad');
      else { cur = null; say(''); }
    }
    if (!cur && notes.length && !opening) {
      const a = shown();
      const ids = notes.map((n) => n.id);
      await openNote(ids.indexOf(lastId) >= 0 ? lastId : (a[0] || notes[0]).id);
    } else if (cur) {
      const m = notes.find((n) => n.id === cur.id);
      if (m && m.updatedAt > cur.updatedAt && !dirty && !titleDirty && !saving) {
        try {
          const d = await call('get', { id: cur.id });
          if (!dirty && !titleDirty && cur && cur.id === d.id && d.updatedAt > cur.updatedAt) {
            show(d); say('Updated ' + whereName(d.byName || '') || 'Updated', 'good');
          }
        } catch (e) { /* gone meanwhile: the next state says so */ }
      }
    }
    render();
  }

  async function newNote() {
    await saveNow();
    if (query) { searchIn.value = ''; query = ''; searchSeq++; matches = null; }
    try {
      const d = await call('new', {});
      if (!notes.some((n) => n.id === d.id)) notes.push(d);
      await openNote(d.id);
      titleIn.focus(); titleIn.select();
    } catch (e) { say(msg(e), 'bad'); }
  }

  // ---- search the notes ----
  function scheduleSearch() { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 150); }
  async function runSearch() {
    const q = query.trim();
    const seq = ++searchSeq;
    if (!q) { matches = null; render(); return; }
    try {
      const ids = await call('search', { q: q });
      if (seq !== searchSeq) return;
      matches = new Set(ids);
    } catch (e) { say(msg(e), 'bad'); }
    render();
  }
  function clearSearch() { searchIn.value = ''; query = ''; searchSeq++; matches = null; render(); }
  searchIn.addEventListener('input', () => {
    query = searchIn.value;
    if (!query.trim()) clearSearch(); else scheduleSearch();
  });
  searchIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = shown()[0];
      const q = query.trim();
      if (first) openNote(first.id).then(() => { if (q) openFind(q); else ta.focus(); });
    } else if (e.key === 'Escape' && searchIn.value) {
      e.preventDefault(); clearSearch();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      const f = listEl.querySelector('.item[tabindex="0"]') || listEl.querySelector('.item');
      if (f) f.focus();
    }
  });
  sortSel.addEventListener('change', () => setPref({ sort: sortSel.value }));

  listEl.addEventListener('keydown', (e) => {
    const items = [...listEl.querySelectorAll('.item')];
    const i = items.indexOf(document.activeElement);
    if (i < 0) return;
    let j = null;
    if (e.key === 'ArrowDown') j = Math.min(items.length - 1, i + 1);
    else if (e.key === 'ArrowUp') { if (i === 0) { e.preventDefault(); searchIn.focus(); return; } j = i - 1; }
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = items.length - 1;
    else if (e.key === 'ArrowRight') { e.preventDefault(); ta.focus(); return; }
    if (j == null) return;
    e.preventDefault();
    const id = items[j].dataset.id;
    items[j].focus();
    openNote(id).then(() => { const b = listEl.querySelector('.item[data-id="' + id + '"]'); if (b) b.focus(); });
  });

  // ---- find in the note: every match marked on a layer behind the text ----
  function layoutHl() {
    hl.style.width = ta.clientWidth + 'px';
    hl.style.height = ta.clientHeight + 'px';
    syncScroll();
  }
  function syncScroll() { hl.scrollTop = ta.scrollTop; hl.scrollLeft = ta.scrollLeft; }
  function paintHl() {
    const q = findIn.value;
    findCount.textContent = !q ? '' : find.hits.length
      ? nf(find.i + 1) + ' of ' + nf(find.hits.length) + (find.hits.length >= MAX_HITS ? '+' : '')
      : 'No matches';
    findCount.classList.toggle('none', !!q && !find.hits.length);
    if (!find.open || !find.hits.length) { hl.replaceChildren(); return; }
    const v = ta.value, frag = document.createDocumentFragment();
    let at = 0;
    find.hits.forEach((h, k) => {
      if (h > at) frag.append(v.slice(at, h));
      const m = document.createElement('mark');
      if (k === find.i) m.className = 'cur';
      m.textContent = v.slice(h, h + find.len);
      frag.append(m);
      at = h + find.len;
    });
    frag.append(v.slice(at) + '\n');
    hl.replaceChildren(frag);
    layoutHl();
  }
  function runFind(jump) {
    const q = findIn.value.toLowerCase();
    const v = ta.value.toLowerCase();
    const prev = find.hits[find.i];
    const hits = [];
    if (q) { let i = 0, j; while (hits.length < MAX_HITS && (j = v.indexOf(q, i)) >= 0) { hits.push(j); i = j + q.length; } }
    find.hits = hits; find.len = q.length;
    if (!hits.length) find.i = -1;
    else {
      const from = jump ? ta.selectionStart : (prev != null ? prev : 0);
      const k = hits.findIndex((h) => h >= from);
      find.i = k < 0 ? 0 : k;
    }
    paintHl();
    if (jump) scrollToHit();
  }
  function scrollToHit() {
    const m = hl.querySelector('mark.cur');
    if (!m) return;
    ta.scrollTop = Math.max(0, m.offsetTop - ta.clientHeight / 3);
    if (!prefs.wrap) ta.scrollLeft = Math.max(0, m.offsetLeft - ta.clientWidth / 2);
    syncScroll();
  }
  function step(d) {
    if (!find.hits.length) return;
    find.i = (find.i + d + find.hits.length) % find.hits.length;
    paintHl(); scrollToHit();
  }
  function openFind(prefill) {
    if (!cur) return;
    find.open = true; findBar.hidden = false;
    $('findBtn').setAttribute('aria-pressed', 'true');
    let v = prefill;
    if (v == null && document.activeElement === ta) {
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
      if (sel && sel.length < 100 && sel.indexOf('\n') < 0) v = sel;
    }
    if (v != null) findIn.value = v;
    findIn.focus(); findIn.select();
    runFind(true);
  }
  function closeFind(select) {
    if (!find.open) return;
    const h = find.hits[find.i], len = find.len;
    find.open = false; findBar.hidden = true; find.hits = []; find.i = -1;
    $('findBtn').setAttribute('aria-pressed', 'false');
    hl.replaceChildren();
    if (select && cur) { ta.focus(); if (h != null) ta.setSelectionRange(h, h + len); }
  }
  findIn.addEventListener('input', () => runFind(true));
  findIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFind(true); }
  });
  $('findNext').addEventListener('click', () => step(1));
  $('findPrev').addEventListener('click', () => step(-1));
  $('findClose').addEventListener('click', () => closeFind(true));
  $('findBtn').addEventListener('click', () => { if (find.open) closeFind(true); else openFind(); });
  ta.addEventListener('scroll', () => { if (find.open) syncScroll(); });
  if (window.ResizeObserver) new ResizeObserver(() => { if (find.open) layoutHl(); }).observe(ta);

  // ---- confirm and undo ----
  function askFirst(text, yesLabel, fn) {
    hideToast();
    pendingAsk = fn;
    askText.textContent = text;
    $('askYes').textContent = yesLabel;
    ask.hidden = false;
    $('askNo').focus();
  }
  function hideAsk() { if (!ask.hidden) { ask.hidden = true; pendingAsk = null; } }
  function showToast(text, fn) {
    clearTimeout(toastTimer);
    undoFn = fn || null;
    toastText.textContent = text;
    toastUndo.hidden = !fn;
    toast.hidden = false;
    say(text);
    toastTimer = setTimeout(hideToast, 10000);
  }
  function hideToast() { clearTimeout(toastTimer); toast.hidden = true; undoFn = null; }
  toastUndo.addEventListener('click', () => { const fn = undoFn; hideToast(); if (fn) fn(); });
  $('toastClose').addEventListener('click', hideToast);
  $('askYes').addEventListener('click', () => { const fn = pendingAsk; hideAsk(); if (fn) fn(); });
  $('askNo').addEventListener('click', () => { hideAsk(); ta.focus(); });
  ask.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); hideAsk(); ta.focus(); } });

  async function bringBack(title, text) {
    try {
      const d = await call('new', { title: title, text: text });
      if (!notes.some((n) => n.id === d.id)) notes.push(d);
      await openNote(d.id);
      say('Brought back “' + d.title + '”', 'good');
    } catch (e) { say(msg(e), 'bad'); }
  }

  // ---- editing ----
  ta.addEventListener('input', () => { if (!cur) return; dirty = true; say('Editing…', 'busy'); schedule(); soon(); });
  for (const ev of ['select', 'keyup', 'mouseup', 'focus', 'blur']) ta.addEventListener(ev, soon);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Escape' && find.open) { e.preventDefault(); closeFind(false); } });
  titleIn.addEventListener('input', () => {
    if (!cur) return;
    titleDirty = true; say('Editing…', 'busy'); schedule();
    notes.forEach((n) => { if (n.id === cur.id) n.title = titleIn.value || 'Untitled'; });
    renderList();
  });
  titleIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); ta.focus(); } });
  $('add').addEventListener('click', newNote);
  $('add2').addEventListener('click', newNote);

  $('copy').addEventListener('click', async () => {
    if (!cur) return;
    await saveNow();
    if (clip) {
      try { const r = await call('copy', { id: cur.id }); say('Copied ' + plural(r.copied, 'character', 'characters'), 'good'); return; }
      catch (e) { say(msg(e), 'bad'); return; }
    }
    ta.focus(); ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    say(ok ? 'Copied ' + plural(ta.value.length, 'character', 'characters') : 'Text selected: press Ctrl+C to copy it', ok ? 'good' : '');
  });
  $('dup').addEventListener('click', async () => {
    if (!cur) return;
    await saveNow();
    try {
      const d = await call('duplicate', { id: cur.id });
      if (!notes.some((n) => n.id === d.id)) notes.push(d);
      await openNote(d.id);
      say('Made a copy: “' + d.title + '”', 'good');
    } catch (e) { say(msg(e), 'bad'); }
  });
  $('export').addEventListener('click', async () => {
    if (!cur) return;
    await saveNow();
    try { const r = await call('export', { id: cur.id }); say('Exported to ' + r.file, 'good'); }
    catch (e) { say(msg(e), 'bad'); }
  });
  $('wrap').addEventListener('click', () => setPref({ wrap: !prefs.wrap }));
  $('font').addEventListener('click', () => setPref({ font: prefs.font === 'mono' ? 'sans' : 'mono' }));
  $('smaller').addEventListener('click', () => setPref({ size: Math.max(11, prefs.size - 1) }));
  $('bigger').addEventListener('click', () => setPref({ size: Math.min(22, prefs.size + 1) }));

  $('clear').addEventListener('click', () => {
    if (!cur) return;
    if (!ta.value) { say('This note is already empty'); return; }
    const id = cur.id, old = ta.value, title = titleIn.value || 'Untitled';
    ta.value = ''; dirty = true; saveNow(); renderStats(); ta.focus();
    if (find.open) runFind(false);
    showToast('Cleared “' + title + '” on every computer.', async () => {
      if (cur && cur.id === id) { ta.value = old; dirty = true; await saveNow(); renderStats(); say('Text brought back', 'good'); return; }
      try { await call('save', { id: id, text: old }); await openNote(id); say('Text brought back', 'good'); }
      catch (e) { await bringBack(title, old); }
    });
  });
  $('del').addEventListener('click', () => {
    if (!cur) return;
    const id = cur.id;
    askFirst('Delete “' + (titleIn.value || 'Untitled') + '” from every computer?', 'Delete', async () => {
      const title = titleIn.value || 'Untitled', old = ta.value;
      try {
        clearTimeout(timer);
        await call('delete', { id: id });
        if (cur && cur.id === id) { cur = null; dirty = false; titleDirty = false; }
        notes = notes.filter((n) => n.id !== id);
        const next = shown()[0] || notes[0];
        if (next) await openNote(next.id);
        render();
        showToast('Deleted “' + title + '” from every computer.', () => bringBack(title, old));
      } catch (e) { say(msg(e), 'bad'); }
    });
  });

  // ---- keys anywhere on the page ----
  document.addEventListener('keydown', (e) => {
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    const k = (e.key || '').toLowerCase();
    if (mod && !e.shiftKey && k === 's') { e.preventDefault(); saveNow(); }
    else if (mod && !e.shiftKey && k === 'f') { if (cur) { e.preventDefault(); openFind(); } }
    else if (mod && !e.shiftKey && k === 'k') { e.preventDefault(); searchIn.focus(); searchIn.select(); }
    else if (mod && e.shiftKey && k === 'n') { e.preventDefault(); newNote(); }
    else if (e.key === 'F3' && find.open) { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  window.addEventListener('pagehide', () => { saveNow(); });
  setInterval(() => { renderList(); renderMeta(); }, 30000); // "2 min ago" stays true

  applyPrefs();
  TwinDesk.onState((s) => { onState(s); });
})();
