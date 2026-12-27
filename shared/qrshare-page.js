// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share by QR code's window (shared/qrshare.html; window.qrShare from shared/preload-qrshare.js).
// Not sharing: Files, Folder or Text, and whether the other device may send files back. Sharing: the
// code, what's shared, time left, what came back, Stop. Opened from a right-click Send menu it's
// already sharing what was picked there.
'use strict';

(function () {
  const api = window.qrShare;
  const el = (tag, props = {}, kids = []) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k === 'html') e.innerHTML = v; else e[k] = v;
    }
    for (const c of [].concat(kids)) if (c != null) e.append(c);
    return e;
  };
  const icon = (d) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); for (const p of d) { const x = document.createElementNS('http://www.w3.org/2000/svg', 'path'); x.setAttribute('d', p); s.append(x); } return s; };
  const ICONS = {
    files: ['M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5'],
    folder: ['M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'],
    text: ['M5 6h14', 'M5 11h14', 'M5 16h9'],
  };
  const bytes = (n) => { if (n < 1024) return `${n} B`; const u = ['KB', 'MB', 'GB', 'TB']; let i = -1; do { n /= 1024; i++; } while (n >= 1024 && i < 3); let s = n.toFixed(n < 10 ? 1 : 0); if (Number(s) >= 1024 && i < 3) { i++; s = (n / 1024).toFixed(1); } return `${s} ${u[i]}`; }; // 1048575 B is 1.0 MB, not 1024 KB

  // ---- not sharing ----
  const upload = el('input', { type: 'checkbox' });
  const why = el('div', { class: 'warn' });
  const textBox = el('textarea', { placeholder: 'Type or paste the text to share' });
  const textShare = el('button', { class: 'b primary', text: 'Share text' });
  const textBack = el('button', { class: 'b', text: 'Back' });
  const textPane = el('div', {}, [textBox, el('div', { class: 'btns' }, [textBack, textShare])]);
  textPane.style.cssText = 'display:flex;flex-direction:column;gap:8px';
  const pickBtn = (kind, label) => el('button', { class: 'pick' }, [icon(ICONS[kind]), el('span', { text: label })]);
  const pFiles = pickBtn('files', 'Files');
  const pFolder = pickBtn('folder', 'Folder');
  const pText = pickBtn('text', 'Text');
  const picks = el('div', { class: 'picks' }, [pFiles, pFolder, pText]);
  const upRow = el('label', { class: 'row' }, [el('div', { class: 't' }, [el('div', { text: 'Let them send files here' }), el('small', { text: 'Saved where received files go' })]), upload]);
  const idle = el('div', {}, [
    el('div', {}, [el('h1', { text: 'Share by QR code' }), el('div', { class: 'sub', text: 'With a phone or computer that doesn’t have TwinDesk. It opens in their browser, on this network only.' })]),
    picks, textPane, upRow, why,
  ]);
  idle.style.cssText = 'display:flex;flex-direction:column;gap:14px';
  textPane.hidden = true;

  // ---- sharing ----
  const qr = el('div', { class: 'qr' });
  const what = el('div', { class: 'what' });
  const link = el('div', { class: 'link' });
  const left = el('div', { class: 'left' });
  const got = el('div', { class: 'got' });
  const stop = el('button', { class: 'b', text: 'Stop sharing' });
  const show = el('button', { class: 'b', text: 'Show received' });
  const live = el('div', {}, [
    el('div', { class: 'sub', text: 'Scan with the other device’s camera' }), qr, what, link, left, got,
    el('div', { class: 'btns' }, [show, el('span', { class: 'grow' }), stop]),
  ]);
  live.style.cssText = 'display:flex;flex-direction:column;gap:10px;align-items:stretch;text-align:center';
  live.querySelector('.sub').style.textAlign = 'center';
  document.body.append(idle, live);

  const start = async (r) => paint(await api.call({ op: 'start', upload: upload.checked, ...r }));
  pFiles.onclick = async () => { const r = await api.call({ op: 'pickFiles' }); if (r.files && r.files.length) start({ files: r.files }); };
  pFolder.onclick = async () => { const r = await api.call({ op: 'pickFolder' }); if (r.folder) start({ folder: r.folder }); };
  pText.onclick = () => { picks.hidden = true; textPane.hidden = false; textBox.focus(); };
  textBack.onclick = () => { picks.hidden = false; textPane.hidden = true; };
  textBox.oninput = () => { textShare.disabled = !textBox.value.trim(); };
  textShare.onclick = () => start({ text: textBox.value });
  textShare.disabled = true;
  stop.onclick = async () => paint(await api.call({ op: 'stop' }));
  show.onclick = () => api.call({ op: 'openReceived' });

  let drawn = '';
  function paint(v) {
    v = v || { on: false };
    idle.hidden = !!v.on;
    live.hidden = !v.on;
    why.textContent = v.why || '';
    why.hidden = !v.why;
    if (!v.on) { drawn = ''; return; }
    if (drawn !== v.url) { qr.replaceChildren(Qr.canvas(v.url, 6)); drawn = v.url; }
    const items = v.items || [];
    what.textContent = items.length === 1 ? `${items[0].name} · ${bytes(items[0].size)}`
      : items.length ? `${items.length} files · ${bytes(items.reduce((a, i) => a + i.size, 0))}`
        : v.text ? 'A text' : 'Files sent to this computer';
    link.textContent = v.url;
    const mins = Math.max(0, Math.ceil((v.until - Date.now()) / 60000));
    left.textContent = `Ends in ${mins} min${v.upload ? ' · they can send files here' : ''}`;
    const rec = v.received || [];
    got.textContent = rec.length ? `Received: ${rec.map((r) => r.name).join(', ')}` : '';
    got.hidden = !rec.length;
    show.hidden = !rec.length;
  }
  api.onView(paint);
  api.call({ op: 'view' }).then(paint);
  setInterval(async () => { if (!document.hidden) paint(await api.call({ op: 'view' })); }, 2000);
})();
