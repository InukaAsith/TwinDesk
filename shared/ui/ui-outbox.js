// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// File Sharing › Transfers (Mac, Windows, Linux; shared/transfers.js): what is sent and received, on its
// way, waiting, paused, stopped, failed or just finished, with how far it is and its buttons; and how
// long files are kept for a device that's away (shared/outbox.js).
//   const box = UI.outboxCard(api); body.append(box.card); box.update(s.files);
// UI.outboxCard(api, { title, icon, only(x) }): just the rows `only` picks, no card without any (a device's Home,
// shared/ui/ui-live-cards.js).
// api: setFiles({outboxHours}), transfer({op, id}). files.transfers: [{id, dir: 'in'|'out', name, files,
// filesDone, bytes, moved, speed, left, now: [{name, size, moved}], peerName, state, error, at, can: [op]}].
// Rows are kept and only what changed in them is written: it's called twice a second while files move.
'use strict';

(function () {
  UI.outboxCard = (api, { title = '', only = null, icon = null } = {}) => {
    const t = (k, v) => I18n.t(k, v);
    const { el } = UI;
    const act = (op, id) => api.transfer({ op, id });
    const keep = UI.select([
      { value: 0, label: t('Off') }, { value: 1, label: t('1 hour') }, { value: 24, label: t('1 day') }, { value: 168, label: t('1 week') },
    ], (v) => api.setFiles({ outboxHours: Number(v) }));
    const keepRow = UI.row(t('Keep files to send'), t('Sent while the other device isn’t connected, or cut off: they go when it’s back'), [keep.el || keep], { literalHint: true });
    const none = UI.row(t('Nothing is being sent or received'), '', []);
    const list = el('div', { class: 'history' });
    const all = {
      pauseAll: UI.button(t('Pause all'), () => act('pauseAll'), 'small'),
      resumeAll: UI.button(t('Resume all'), () => act('resumeAll'), 'small'),
      cancelAll: UI.button(t('Cancel all'), () => act('cancelAll'), 'small'),
      clear: UI.button(t('Clear finished'), () => act('clear'), 'small'),
    };
    // On Home: its icon and title in the card, above its rows.
    function headRow() {
      const row = UI.row(t(title), '', [UI.btnIcon(UI.button(t('See all'), () => UI.go('files'), 'small'), 'all')]);
      row.classList.add('lc-row');
      if (icon) row.prepend(icon);
      return row;
    }
    const card = only ? UI.card('', [headRow(), list], { cls: 'keep-on' })
      : UI.card(t('Transfers'), [list, none, keepRow], { cls: 'keep-on', actions: Object.values(all) });
    const rows = new Map(); // id -> row
    let order = '';

    const labels = (x) => ({
      pause: t('Pause'), stop: t('Stop'), resume: x.state === 'failed' ? t('Retry') : t('Resume'),
      cancel: x.state === 'active' || !x.moved ? t('Cancel') : t('Delete'), // what's partly there goes too
      top: t('To the top'), up: t('Up'), down: t('Down'), open: t('Open'), show: t('Show in folder'), remove: t('Remove'),
    });
    const ORDER = ['pause', 'stop', 'resume', 'top', 'up', 'down', 'open', 'show', 'cancel', 'remove'];

    const bytes = (n) => { let i = 0; while (n >= 1000 && i < 4) { n /= 1024; i++; } return `${i && n < 100 ? n.toFixed(1) : Math.round(n)} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}`; }; // the Mac's kit has none
    const left = (s) => (s < 60 ? t('{count} s left', { count: s }) : s < 3600 ? t('{count} min left', { count: Math.ceil(s / 60) }) : t('{hours} h {minutes} min left', { hours: Math.floor(s / 3600), minutes: Math.floor((s % 3600) / 60) }));
    const pct = (x) => (x.bytes ? Math.min(x.state === 'done' ? 100 : 99, Math.floor((100 * x.moved) / x.bytes)) : 0);

    function status(x) {
      const device = x.peerName || t('the other device');
      if (x.state === 'active') return `${pct(x)}%, ${t('{done} of {total}', { done: bytes(x.moved), total: bytes(x.bytes) })}${x.speed ? `, ${bytes(x.speed)}/s` : ''}${x.left !== null ? `, ${left(x.left)}` : ''}`;
      const part = x.moved && x.bytes && x.state !== 'done' ? `, ${t('{done} of {total}', { done: bytes(x.moved), total: bytes(x.bytes) })}` : '';
      const s = x.state === 'paused' ? t('Paused') : x.state === 'stopped' ? t('Stopped') : x.state === 'failed' ? t('Failed: {error}', { error: t(x.error || 'Not everything arrived') })
        : x.state === 'done' ? t(x.dir === 'in' ? 'Received' : 'Sent') : t('Waiting for {device}', { device });
      return `${s}${part}, ${UI.ago(x.at)}`;
    }

    function make(x) {
      const r = { name: el('div', { class: 'hist-preview' }), who: el('div', { class: 'hint' }), now: el('div', { class: 'hint' }), bar: el('div', { class: 'bar' }, [el('span')]), status: el('div', { class: 'hint' }), acts: el('div', { class: 'transfer-acts' }) };
      r.el = el('div', { class: 'hist-item xfer' }, [
        el('span', { class: `hist-dir ${x.dir}` }, [UI.icon(x.dir === 'in' ? 'down' : 'up')]),
        el('div', { class: 'hist-text' }, [el('div', { class: 'xfer-head' }, [r.name, r.who]), r.now, r.bar, r.status]), r.acts,
      ]);
      return r;
    }
    const text = (n, s) => { if (n.textContent !== s) n.textContent = s; };

    function draw(r, x) {
      text(r.name, x.name || t(x.files === 1 ? '{count} file' : '{count} files', { count: x.files }));
      const who = x.peerName ? t(x.dir === 'in' ? 'From {device}' : 'To {device}', { device: x.peerName }) : '';
      text(r.who, x.files > 1 ? `${who ? who + ', ' : ''}${t('{done} of {total} files', { done: x.filesDone, total: x.files })}` : who);
      const f = x.files > 1 && x.state === 'active' ? x.now[0] : null;
      r.now.hidden = !f;
      if (f) text(r.now, `${f.name}, ${f.size ? Math.min(99, Math.floor((100 * f.moved) / f.size)) : 0}%`);
      const over = x.state === 'done' || !x.bytes || (x.state === 'waiting' && !x.moved);
      r.bar.hidden = over;
      const w = pct(x) + '%';
      if (!over && r.bar.firstChild.style.width !== w) r.bar.firstChild.style.width = w;
      text(r.status, status(x));
      const can = ORDER.filter((o) => x.can.includes(o));
      const k = can.join() + x.state + !!x.moved;
      if (k === r.can) return; // a button being pressed stays the same one
      r.can = k;
      const l = labels(x);
      r.acts.replaceChildren(...can.map((o) => UI.button(l[o], () => act(o, x.id), 'small grow')));
    }

    const update = (f) => {
      if (!f) return;
      keep.set(f.outboxHours === undefined ? 24 : f.outboxHours);
      const items = (Array.isArray(f.transfers) ? f.transfers : []).filter((x) => !only || only(x));
      if (only) card.hidden = !items.length;
      none.hidden = !!items.length;
      list.hidden = !items.length;
      for (const [op, b] of Object.entries(all)) b.hidden = op === 'clear' ? !items.some((x) => x.id.startsWith('f:')) : items.filter((x) => x.can.includes(op.replace('All', ''))).length < 2;
      for (const x of items) {
        if (!rows.has(x.id)) rows.set(x.id, make(x));
        draw(rows.get(x.id), x);
      }
      const o = items.map((x) => x.id).join('\n');
      if (o === order) return;
      order = o;
      const ids = new Set(items.map((x) => x.id));
      for (const id of [...rows.keys()]) if (!ids.has(id)) rows.delete(id);
      list.replaceChildren(...items.map((x) => rows.get(x.id).el));
    };
    return { card, update };
  };
})();
