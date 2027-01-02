// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Clipboard and Notifications pages (Mac, Windows, Linux; one-to-one and Multi-device), laid out as Drop:
//   at the top, two switches in a line, Share (this device's to the others) and Receive (the others' here),
//   each with Edit in Multi-device: a picker as the Share-folder one, All devices by default (one pool,
//   devices added later too), or the devices ticked; More settings and the gear open the rest:
//   Devices (the two pickers and the grid of the whole mesh) and Settings (the page's own cards).
//   Below, what came and went, as rows of one width, the newest first.
//
//   const f = UI.feedPage(body, { kind: 'clip' | 'notifs', feature, flat(s) → {out, in}, setFlat(dir, on),
//     shareLabel, receiveLabel, grid: {el, render(s)} | null, settings: [cards], devices?: [cards] })
//   f.render(s)
// The pickers' choice is kept on this computer (localStorage); each device's own switch is consent
// (setConsent), the same the grid shows.
'use strict';

(function () {
  const t = (k, v) => I18n.t(k, v);
  const el = (...a) => UI.el(...a);
  const OSNAME = { mac: 'Mac', win: 'Windows', linux: 'Linux', android: 'Android', ios: 'iPhone', ipados: 'iPad' };
  const ICON = {
    gear: 'M16.02 8.14 L18.04 8.37 L18.04 11.63 L16.02 11.86 L15.57 12.94 L16.83 14.53 L14.53 16.83 L12.94 15.57 L11.86 16.02 L11.63 18.04 L8.37 18.04 L8.14 16.02 L7.06 15.57 L5.47 16.83 L3.17 14.53 L4.43 12.94 L3.98 11.86 L1.96 11.63 L1.96 8.37 L3.98 8.14 L4.43 7.06 L3.17 5.47 L5.47 3.17 L7.06 4.43 L8.14 3.98 L8.37 1.96 L11.63 1.96 L11.86 3.98 L12.94 4.43 L14.53 3.17 L16.83 5.47 L15.57 7.06Z M12.5 10a2.5 2.5 0 1 1-5 0a2.5 2.5 0 1 1 5 0z',
    copy: 'M7 7h9.5v9.5H7z M13 7V3.5H3.5V13H7',
    open: 'M11 3.5h5.5V9 M16.5 3.5 9 11 M14 12v4.5H3.5V6H8',
    clear: 'M7 5.5h10 M5 10h10 M3 14.5h10', // Android's Clear all: three lines, each further in
    trash: 'M4 5.5h12 M8 5.5V3.5h4v2 M5.5 5.5l.7 11h7.6l.7-11 M8.5 8.5v5 M11.5 8.5v5',
    pin: 'M7.5 3h5 M8.5 3v5L5.5 11h9l-3-3V3 M10 11v6',
  };
  const svg = (name) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 20 20');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', ICON[name]);
    s.append(p);
    return s;
  };
  const act = (icon, label, fn) => {
    const b = el('button', { class: 'drop-act', title: label, attrs: { 'aria-label': label } }, [svg(icon)]);
    b.onclick = (e) => { e.stopPropagation(); fn(); };
    return b;
  };
  // A row swept aside, either way, goes: a finger, a pen, two fingers on a touchpad; the mouse too where its text isn't to be
  // selected. hold(on): the list stays as it is meanwhile.
  function swipe(row, { mouse, hold, gone }) {
    let from = null, dx = 0, over = false, rolled = null;
    const put = (x) => {
      dx = x;
      row.style.transform = x ? `translateX(${x}px)` : '';
      row.style.opacity = x ? String(Math.max(0.25, 1 - Math.abs(x) / row.offsetWidth)) : '';
    };
    const begin = () => { over = true; row.classList.add('nf-swiping'); hold(true); };
    const end = (fling) => {
      if (!over) return;
      over = false;
      row.classList.remove('nf-swiping');
      if (Math.abs(dx) < Math.min(row.offsetWidth * 0.35, 160) && !(fling && Math.abs(dx) > 40)) { put(0); hold(false); return; }
      leave(row, Math.sign(dx)).then(() => { gone(); hold(false); });
    };
    row.addEventListener('pointerdown', (e) => {
      if (e.button || (e.pointerType === 'mouse' && !mouse) || e.target.closest('button, a')) return;
      from = { x: e.clientX, y: e.clientY, at: e.timeStamp, id: e.pointerId };
    });
    row.addEventListener('pointermove', (e) => {
      if (!from || e.pointerId !== from.id) return;
      const x = e.clientX - from.x, y = e.clientY - from.y;
      if (!over) {
        if (Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) { from = null; return; }
        if (Math.abs(x) < 8) return;
        begin();
        row.setPointerCapture(e.pointerId);
      }
      put(x);
    });
    const up = (e) => {
      if (!from || e.pointerId !== from.id) return;
      const fast = e.type === 'pointerup' && Math.abs(dx) / Math.max(1, e.timeStamp - from.at) > 0.6;
      from = null;
      if (e.type !== 'pointerup') put(0);
      end(fast);
    };
    row.addEventListener('pointerup', up);
    row.addEventListener('pointercancel', up);
    row.addEventListener('wheel', (e) => {
      if (from || row.classList.contains('nf-leaving') || (!over && Math.abs(e.deltaX) <= Math.abs(e.deltaY) * 1.5) || !e.deltaX || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      if (!over) begin();
      put(dx - e.deltaX);
      clearTimeout(rolled);
      rolled = setTimeout(() => end(false), 140);
    }, { passive: false });
  }
  // Out at a side (0: where it is), and the others close up.
  function leave(row, side) {
    row.classList.add('nf-leaving');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { row.remove(); return Promise.resolve(); }
    const h = row.offsetHeight, was = row.style.transform || 'none', dim = row.style.opacity || 1;
    return row.animate([{ transform: was, opacity: dim }, { transform: side ? `translateX(${side * 100}%)` : 'scale(.97)', opacity: 0 }], { duration: 140, easing: 'ease-out', fill: 'forwards' }).finished
      .then(() => row.animate([{ height: `${h}px`, marginBottom: '0px' }, { height: '0px', paddingTop: 0, paddingBottom: 0, marginBottom: '-6px' }], { duration: 130, easing: 'ease-out', fill: 'forwards' }).finished)
      .then(() => row.remove(), () => row.remove());
  }

  // Multi-device: the mesh window (its MESH pill), whatever the grid knows yet.
  const mesh = () => !!document.querySelector('.app-name .mesh-pill:not(.portable-pill)');

  // The mesh's other devices with this computer's side of the feature for each (state.matrix, cells' `ours`).
  function devicesOf(s, feature, flat) {
    const m = s.matrix;
    const peers0 = (s.peers || []).filter((p) => p && p.id);
    // Before the grid knows the mesh: the devices this window lists, each as the flat switches say.
    const flatOnly = () => peers0.map((p) => ({ id: p.id, name: p.name || p.id.slice(0, 8), os: p.os, connected: !!p.connected || p.state === 'via', out: !!(flat && flat.out), in: !!(flat && flat.in) }));
    if (!m || !m.devices || !(m.features || []).includes(feature)) return flatOnly();
    const self = m.devices.find((d) => d.self);
    if (!self) return flatOnly();
    const cells = m.cells[feature] || [];
    const cell = (from, to) => cells.find((c) => c.from === from && c.to === to) || {};
    const peers = new Map((s.peers || []).map((p) => [p.id, p]));
    return m.devices.filter((d) => !d.self).map((d) => {
      const p = peers.get(d.id) || {};
      return { id: d.id, name: d.name, os: d.os, connected: !!p.connected || p.state === 'via', out: cell(self.id, d.id).ours === true, in: cell(d.id, self.id).ours === true };
    });
  }

  // The picker: All devices (includes those added later) or the ones ticked. Centred, Cancel and Save.
  // extra: {label, run()}: a button at the foot's start (Send's Share by QR code), which closes it.
  function pick({ title, devs, sel, onSave, extra = null }) {
    const box = (on, change, label) => {
      const c = el('input', { type: 'checkbox', attrs: { 'aria-label': label } });
      c.checked = on;
      c.onchange = () => change(c.checked);
      return c;
    };
    const list = el('div', { class: 'sf-devs' });
    const allRow = el('label', { class: 'sf-all' }, [
      box(sel === 'all', (v) => { sel = v ? 'all' : devs.map((d) => d.id); draw(); }, t('All devices')),
      el('span', {}, [el('b', { text: t('All devices') }), el('small', { text: t('Includes devices added later') })]),
    ]);
    const save = UI.button(t('Save'), () => { close(); onSave(sel); }, 'primary');
    function draw() {
      allRow.querySelector('input').checked = sel === 'all';
      list.replaceChildren(...devs.map((d) => el('label', { class: 'sf-dev' }, [
        box(sel === 'all' || sel.includes(d.id), (v) => {
          const now = sel === 'all' ? devs.map((x) => x.id) : sel;
          sel = v ? [...new Set([...now, d.id])] : now.filter((x) => x !== d.id);
          draw();
        }, d.name),
        el('span', { class: 'sf-dev-name', text: d.name }),
        el('span', { class: 'sf-dev-os', text: d.connected ? (OSNAME[d.os] || '') : t('Not connected') }),
      ])));
      if (!devs.length) list.append(el('div', { class: 'sf-empty', text: t('No other device yet') }));
      save.disabled = sel !== 'all' && !sel.length;
    }
    draw();
    const sheet = el('div', { class: 'sf-sheet', attrs: { role: 'dialog', 'aria-modal': 'true' } }, [
      el('div', { class: 'sf-editor', attrs: { 'data-literal': '' } }, [el('h2', { text: title }), allRow, list,
        el('div', { class: 'sf-foot' }, [extra ? UI.button(extra.label, () => { close(); extra.run(); }) : null, el('span', { class: 'sf-grow' }), UI.button(t('Cancel'), () => close()), save])]),
    ]);
    const dlg = el('dialog', { class: 'sf-dialog' }, [sheet]);
    const close = () => { try { dlg.close(); } catch (_) { /* gone */ } dlg.remove(); };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    document.body.append(dlg);
    dlg.showModal();
  }

  UI.pickDevices = pick; // the picker on its own (File Sharing's Send to)
  // Finder › Send with TwinDesk (Multi-device, mac/finder.js): which devices get what was picked there.
  setTimeout(() => {
    if (!UI.api || !UI.api.onSendPick) return;
    UI.api.onSendPick(async (paths) => {
      const s = UI.state || await UI.api.getState(); // the window may just have been made
      if (!s || !Array.isArray(paths) || !paths.length) return;
      const devs = devicesOf(s, 'files', null);
      const sel = (s.peers || []).filter((p) => p.selected).map((p) => p.id);
      const name = paths.length === 1 ? paths[0].split('/').pop() : t('{count} items', { count: paths.length });
      pick({
        title: t('Send “{name}” to', { name }), devs, sel: sel.length ? sel : 'all',
        onSave: (picked) => UI.api.sendFiles(paths, picked === 'all' ? devs.filter((d) => d.connected).map((d) => d.id) : picked),
        // Or for a device without TwinDesk: Share by QR code's window, sharing them (shared/qrshare-host.js).
        extra: UI.api.qrShare ? { label: t('Share by QR code'), run: () => UI.api.qrShare({ op: 'window', files: paths }) } : null,
      });
    });
  }, 0);
  UI.meshDevices = devicesOf;
  // What a receiving picker shows: 'all' only while it's really on for every device, those added later too
  // (on: the flat switch); else the ids of the devices it's on for ([]: off).
  UI.takesFrom = (devs, on, kept) => (on && kept === 'all' && devs.every((d) => d.in) ? 'all' : devs.filter((d) => d.in).map((d) => d.id));

  // Share and Receive, each a switch with Edit (Multi-device: which devices), as one line of two.
  //   const p = UI.dirPickers({ feature, flat(s), setFlat(dir, on), shareLabel, receiveLabel, shareWith?, receiveFrom? })
  //   card.append(...p.items); p.render(s); p.edit(dir); p.summary(dir)
  UI.dirPickers = (o) => {
    const { api } = UI;
    const KEY = (dir) => `td.pick.${o.feature}.${dir}`;
    const chosen = (dir) => { try { const v = JSON.parse(localStorage.getItem(KEY(dir)) || '"all"'); return v === 'all' || Array.isArray(v) ? v : 'all'; } catch (_) { return 'all'; } };
    const keep = (dir, v) => { try { localStorage.setItem(KEY(dir), JSON.stringify(v)); } catch (_) { /* this window only */ } };
    let last = null;

    // Apply a direction: on/off with the choice kept (All devices: every device, the flat switch too).
    function apply(dir, on, sel = chosen(dir)) {
      if (!last) return;
      if (o.ancs && UI.ancsNotifs && UI.ancsNotifs(last)) { if (dir === 'in') o.ancs.set(on); return; }
      if (!mesh(last)) return o.setFlat(dir, on);
      if (sel === 'all' || !on) o.setFlat(dir, on); // the flat switch: the selected device and those added later
      for (const d of devicesOf(last, o.feature, o.flat(last))) {
        const want = on && (sel === 'all' || sel.includes(d.id));
        if (d[dir] !== want) api.setConsent(d.id, o.feature, dir, want);
      }
    }
    const edit = (dir) => {
      if (!last) return;
      const devs = devicesOf(last, o.feature, o.flat(last));
      pick({
        title: dir === 'out' ? o.shareWith || t('Share with') : o.receiveFrom || t('Receive from'),
        devs, sel: chosen(dir),
        onSave: (sel) => { keep(dir, sel); apply(dir, true, sel); },
      });
    };
    // Multi-device: All devices, the one device picked by name, or how many were picked.
    const summary = (dir) => {
      const sel = chosen(dir);
      if (sel === 'all') return t('All devices');
      if (sel.length === 1 && last) { const d = devicesOf(last, o.feature, o.flat(last)).find((x) => x.id === sel[0]); if (d) return d.name; }
      return t('{count} selected devices', { count: sel.length });
    };

    // ---- the top: two switches in a line, Edit beside each, More settings ----
    const shareSw = UI.switch((v) => {
      apply('out', v);
      if (v && o.feature === 'notifs' && !recvSw.el.checked) apply('in', true); // notifications turned on: the other devices' show here too, until that switch is turned off
    }, { label: o.shareLabel });
    const recvSw = UI.switch((v) => apply('in', v), { label: o.receiveLabel });
    const shareEdit = UI.button(t('Edit'), () => edit('out'), 'small');
    const recvEdit = UI.button(t('Edit'), () => edit('in'), 'small');
    const shareSub = el('small', { class: 'feed-sub' });
    const recvSub = el('small', { class: 'feed-sub' });
    const item = (sw, label, sub, btn) => el('div', { class: 'feed-ctl' }, [sw.el || sw, el('span', { class: 'feed-ctl-text' }, [el('b', { text: label }), sub]), btn]);
    const items = [item(shareSw, o.shareLabel, shareSub, shareEdit), item(recvSw, o.receiveLabel, recvSub, recvEdit)];
    return {
      items,
      edit, summary,
      render(s) {
        last = s;
        const f = o.flat(s) || {};
        // Only the iPhone's Bluetooth: its notifications come (their own switch), nothing goes to it.
        const a = !!(o.ancs && UI.ancsNotifs && UI.ancsNotifs(s));
        shareSw.disable(a);
        recvSw.el.classList.toggle('local-setting', a);
        items[0].classList.toggle('feed-na', a);
        if (a) {
          shareSw.set(false);
          recvSw.set(o.ancs.get(s));
          shareEdit.hidden = recvEdit.hidden = true;
          shareSub.textContent = t('Not possible with an iPhone over ANCS');
          recvSub.textContent = t('From {name}', { name: s.ancs.name || 'iPhone' });
          return;
        }
        const m = mesh(s);
        const devs = m ? devicesOf(s, o.feature, o.flat(s)) : [];
        // On: the flat switch, or (Multi-device) any device it goes to.
        shareSw.set(!!f.out || devs.some((d) => d.out));
        recvSw.set(!!f.in || devs.some((d) => d.in));
        shareEdit.hidden = recvEdit.hidden = !m;
        shareSub.textContent = m ? summary('out') : t('With the other device');
        recvSub.textContent = m ? summary('in') : t('From the other device');
      },
    };
  };

  // One picker as a row: its label, what's chosen under it (All devices, or how many), and Edit.
  //   const r = UI.pickRow({ key, label, title, devices(s) → [{id, name, os, connected}], get(s) → 'all' | ids, save(sel, s) })
  //   card.append(r.el); r.render(s)
  UI.pickRow = (o) => {
    let last = null;
    const btn = UI.button(t('Edit'), () => last && pick({ title: o.title, devs: o.devices(last), sel: o.get(last), onSave: (sel) => o.save(sel, last) }), 'small');
    const row = UI.row(o.label, '', [btn]);
    return {
      el: row,
      render(s) {
        last = s;
        row.hidden = !mesh();
        const sel = o.get(s);
        row.setHint(sel === 'all' ? t('All devices') : !sel.length ? t('Off') : t(sel.length === 1 ? '1 device' : '{count} devices', { count: sel.length }));
      },
    };
  };
  UI.inMesh = mesh;

  UI.feedPage = (body, o) => {
    const { api } = UI;
    let last = null;
    const pk = UI.dirPickers(o);
    const { edit, summary } = pk;
    const more = UI.gearButton(() => show(true)); // the settings, as a gear at the end of the line
    const top = el('div', { class: 'card feed-top' }, [...pk.items, more]);

    // ---- the feed: rows, the newest first ----
    const rows = el('div', { class: 'nf-list' });
    const empty = el('div', { class: 'hub-conv-empty hint', text: o.kind === 'clip' ? t('Nothing copied yet. What you copy here and on the other devices shows up here.') : t('No notifications yet. Notifications from the other devices show up here.') });
    const scroll = el('div', { class: 'hub-conv-scroll' }, [empty, rows]);
    const clear = act('clear', t('Clear All'), () => (o.kind === 'clip' ? api.clearHistory() : api.clearNotifHistory()));
    clear.className = 'gear-btn feed-clear';
    const conv = el('div', { class: 'hub-conv' }, [el('div', { class: 'hub-conv-head web-conv-head' }, [el('div', { class: 'hub-conv-name', text: t('Recent') }), clear]), scroll]);
    const feed = el('div', { class: 'card web-drop drop-room feed-room keep-on' }, [conv]); // its list kept here: readable while off

    // ---- More settings: Devices and Settings, with Back ----
    const shareRow = UI.row(o.shareWith || t('Share with'), '', [UI.button(t('Edit'), () => edit('out'), 'small')]);
    const recvRow = UI.row(o.receiveFrom || t('Receive from'), '', [UI.button(t('Edit'), () => edit('in'), 'small')]);
    const pickCard = UI.card(t('Devices'), [shareRow, recvRow], { cls: 'keep-on' });
    const gridCard = o.grid ? (o.grid.el.classList.contains('card-wrap') ? o.grid.el : UI.card(t('Across the mesh'), [o.grid.el], { cls: 'keep-on' })) : null;
    // One column, no tabs: the device pickers and the grid (Multi-device), then the settings.
    const tabs = el('div', { class: 'feed-stack' }, [pickCard, gridCard, ...(o.devices || []), ...o.settings].filter(Boolean));
    const back = UI.button(t('Back'), () => show(false), 'small');
    const settingsView = el('div', { class: 'feed-settings', hidden: true }, [el('div', { class: 'feed-back' }, [back]), tabs]);
    const mainView = el('div', { class: 'feed-main' }, [top, feed]);
    body.append(mainView, settingsView);
    function show(on) {
      settingsView.hidden = !on;
      mainView.hidden = on;
    }
    settingsView.open = () => show(true); // search: a setting found in here (shared/ui/ui-search.js)
    UI.onShown(body.parentElement, (shown) => { if (!shown) show(false); }); // left: back to the feed (#484)

    // The feed fills the window below the top, as Drop's does.
    const fit = () => {
      const tp = feed.getBoundingClientRect().top;
      if (!feed.offsetParent || tp <= 0) return;
      feed.style.setProperty('--drop-h', `${Math.max(300, Math.floor(window.innerHeight - tp - 20))}px`);
    };
    window.addEventListener('resize', fit);

    const time = (at) => new Date(at).toLocaleTimeString(I18n.locale || undefined, { hour: 'numeric', minute: '2-digit' });
    const clock = (at) => (UI.clock ? UI.clock(at) : new Date(at).toLocaleDateString());

    // One of them away: its button, or swept aside. Only where the engine can (the native app).
    const removable = () => !!(api.removeHistory && UI.state && UI.state.appTools);
    let held = false;
    function goes(row, acts, remove) {
      if (!removable()) return;
      const b = act('trash', t('Delete'), () => { held = true; leave(row, 0).then(() => { remove(); hold(false); }); });
      b.classList.add('nf-del');
      acts.append(b);
      swipe(row, { mouse: o.kind !== 'clip', hold, gone: remove });
    }
    const hold = (on) => { held = on; if (!on && last) paint(last); };

    // What was copied, as a notification's row: every one as wide, an arrow for the way it went.
    function clipRow(h, i, s) {
      const out = h.dir === 'out';
      const ico = el('div', { class: 'nf-ico nf-ico-dir' }, [UI.icon(out ? 'up' : 'down')]);
      const head = el('div', { class: 'nf-head' }, [
        el('span', { class: 'nf-app', text: out ? (mesh(s) ? t('Copied here') : t('To {name}', { name: UI.peer(s).name })) : (h.from || UI.peer(s).name) }),
        el('span', { class: 'nf-time', text: time(h.at), title: new Date(h.at).toLocaleString() }),
      ]);
      const text = [head];
      if (h.image && h.image.thumb) text.push(el('img', { class: 'nf-pic', src: h.image.thumb, alt: '' }));
      text.push(el('div', { class: 'nf-body' + (h.image ? '' : ' nf-copied'), text: h.image ? `${t(h.image.shot ? 'Screenshot' : 'Picture')}, ${h.image.w} × ${h.image.h}` : (h.text || '').trim().replace(/\n\s*\n/g, '\n') || t('(whitespace)') }));
      const acts = el('div', { class: 'nf-acts' });
      const a = !h.image && api.openClip && window.ClipAct && ClipAct.of(h.text);
      if (a) acts.append(act('open', t({ link: 'Open', mail: 'Email', call: 'Call' }[a.kind]), () => api.openClip(i)));
      if (!h.image || h.image.copy) acts.append(act('copy', t('Copy'), () => api.copyHistory(i)));
      // Pinned: stays in Recent, through Clear and past Recent items' number (shared/cliprecent.js).
      if (api.pinHistory) {
        const p = act('pin', h.pinned ? t('Unpin') : t('Pin'), () => api.pinHistory({ index: i, on: !h.pinned }));
        if (h.pinned) p.classList.add('on');
        acts.append(p);
      }
      const b = el('div', { class: `nf-row${h.pinned ? ' pinned' : ''}` }, [ico, el('div', { class: 'nf-main' }, text), acts]);
      goes(b, acts, () => api.removeHistory({ index: i, at: h.at }));
      // Double-click: copied again at once, as its Copy button does.
      if (!h.image || h.image.copy) b.ondblclick = (e) => { if (!e.target.closest('button')) { window.getSelection()?.removeAllRanges(); api.copyHistory(i); } };
      return b;
    }

    // A notification as Windows' and macOS' own lists show one, not a chat bubble: the app's icon, the
    // app and the device, the time on the right, the title, the text below (three lines at most).
    function notifRow(x, s, ids) {
      const times = ids.length;
      const icons = (s.notifs && s.notifs.historyIcons) || {};
      const appName = x.appName || x.app || '';
      const ico = icons[x.app]
        ? el('img', { class: 'nf-ico', src: icons[x.app], alt: '' })
        : el('div', { class: 'nf-ico nf-ico-letter', text: (appName.trim()[0] || '•').toUpperCase() });
      const head = el('div', { class: 'nf-head' }, [
        el('span', { class: 'nf-app', text: appName }),
        el('span', { class: 'nf-dev', text: x.on || UI.peer(s).name || '' }),
        ...(times > 1 ? [el('span', { class: 'nf-count', text: `×${times}`, title: t('{count} times', { count: times }) })] : []),
        el('span', { class: 'nf-time', text: time(x.at), title: new Date(x.at).toLocaleString() }),
      ]);
      const sub = [x.subtitle, x.body].filter(Boolean).join(' — ');
      const text = [head];
      if (x.title) text.push(el('div', { class: 'nf-title', text: x.title }));
      if (sub) text.push(el('div', { class: 'nf-body', text: sub }));
      const acts = el('div', { class: 'nf-acts' });
      const copy = [x.title, sub].filter(Boolean).join('\n');
      if (copy) acts.append(act('copy', t('Copy'), () => (api.copyText ? api.copyText(copy) : navigator.clipboard.writeText(copy).catch(() => {}))));
      if (o.open) { const b = o.open(x, s); if (b) acts.append(b); }
      const row = el('div', { class: 'nf-row nf-note' }, [ico, el('div', { class: 'nf-main' }, text), acts]);
      goes(row, acts, () => api.removeNotifs(ids));
      return row;
    }

    // The same notification again (a calendar's reminder, an app that posts it anew): one row, the newest, ×n.
    function collapse(list) {
      const seen = new Map();
      const out = [];
      for (const x of list) {
        const k = JSON.stringify([x.on || '', x.app || '', x.title || '', x.subtitle || '', x.body || '', new Date(x.at).toDateString()]);
        const had = seen.get(k);
        if (had) { had.ids.push(x.id); continue; }
        const e = { x, ids: [x.id] };
        seen.set(k, e);
        out.push(e);
      }
      return out;
    }

    let feedKey = '';
    function paint(s) {
      if (held) return; // painted once it's let go of
      const items = o.kind === 'clip' ? ((s.clipboard && s.clipboard.history) || []) : ((s.notifs && s.notifs.history) || []);
      const key = JSON.stringify([items.map((x) => [x.at, x.id, x.dir, x.from, x.on, !!x.pinned]), mesh(s), removable()]);
      if (key === feedKey) return;
      feedKey = key;
      empty.hidden = items.length > 0;
      clear.disabled = !items.some((x) => !x.pinned); // pinned ones stay
      const nodes = [];
      let day = '';
      // A day heading between days.
      const add = (at, row) => {
        const d = new Date(at).toDateString();
        if (d !== day) { day = d; nodes.push(el('div', { class: 'nf-day', text: d === new Date().toDateString() ? t('Today') : clock(at) })); }
        nodes.push(row);
      };
      if (o.kind === 'clip') items.slice(0, 100).forEach((x, i) => add(x.at, clipRow(x, i, s)));
      else for (const { x, ids } of collapse(items.slice(0, 100))) add(x.at, notifRow(x, s, ids));
      rows.replaceChildren(...nodes);
      if (paint.first) scroll.scrollTop = 0;
      paint.first = false;
    }
    paint.first = true;

    return {
      show,
      render(s) {
        last = s;
        requestAnimationFrame(fit);
        const m = mesh(s);
        pk.render(s);
        shareRow.setHint(summary('out'));
        recvRow.setHint(summary('in'));
        pickCard.hidden = !m;
        if (gridCard) gridCard.hidden = !m;
        if (o.grid) o.grid.render(s);
        paint(s);
      },
    };
  };
})();
