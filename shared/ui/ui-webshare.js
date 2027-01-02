// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Share to a browser, on Share screen (Mac, PC and Linux windows, both modes): one QR code that opens this screen in the browser of
// whatever scans it, with no app and nothing to press there. It's TwinDesk Web's code (state.web.links) with go=screen: the page
// (web/app.js) shows nothing but the screen. Opening the popup turns TwinDesk Web on. On this network, or through Tailscale where the engine says its address (links.tail).
//   UI.webShare.open('lan' | 'tail')   UI.webShare.card() → {el, update}   UI.webShare.tailscale() → the page's Tailscale section
'use strict';

(() => {
  const { el } = UI;
  const t = (text, vars) => (window.I18n ? window.I18n.t(text, vars) : text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)));
  const W = (s) => (s && s.web) || null;
  const can = (s) => !!(W(s) && UI.iphone && UI.api.webSet);
  const place = (w, far) => { const l = w && w.links; return !l ? null : far ? l.tail || null : l; };
  // Who watches now: {id, name}.
  const watching = (w) => {
    const d = w && w.screen && w.screen.dev;
    const id = d && typeof d === 'object' ? d.id : d;
    return (id && (w.devices || []).find((x) => x.id === id)) || null;
  };

  let dialog = null;
  function open(at = 'lan') {
    if (dialog || !can(UI.state)) return;
    const { modes } = UI.iphone.parts;
    let way = at === 'tail' ? 'tail' : 'lan';
    const title = el('h2', { text: t('Share to a browser') });
    const verdict = el('p', { class: 'dr-verdict', text: t('Scan once, and this screen plays there. No app needed.') });
    const pick = modes((id) => { way = id; paint(); }, [
      { id: 'lan', icon: 'wifi', name: t('On this network'), sub: t('On this network') },
      { id: 'tail', icon: 'globe', name: t('Tailscale'), sub: t('Reach it from anywhere, also on mobile data.') },
    ], t('Share to a browser'));
    const wait = el('span', { class: 'ws-wait', attrs: { 'aria-hidden': 'true' } });
    const qr = el('div', { class: 'im-qr ws-qr', attrs: { role: 'img', 'aria-label': t('QR code') } }, [wait]);
    const big = el('b', { class: 'ws-say' }), small = el('span', { class: 'hint' });
    const stop = UI.button(t('Stop'), () => UI.api.webStopScreen(), 'small');
    const get = UI.button(t('Get Tailscale'), () => UI.api.openLink('tailscale'), 'small primary');
    const copy = UI.button(t('Copy Link'), () => UI.api.webCopy(drawn), 'small'); // for a device without a camera: the same as the scan
    const control = UI.switch((v) => UI.api.webSet({ control: v }), { label: t('Let browsers control this computer') });
    const allow = UI.card('', [UI.row(t('Let browsers control this computer'), t('Off: they only watch.'), [control])], { cls: 'keep-on' });
    const close = UI.button(t('Close'), () => shut());
    const dlg = el('dialog', { class: 'sf-dialog dr-dialog im-dialog cx-dialog ws-dialog' }, [el('div', { class: 'sf-sheet dr-sheet', attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Share to a browser') } }, [
      el('div', { class: 'dr-head' }, [title, verdict]),
      el('div', { class: 'im-body ws-body' }, [el('div', { class: 'cx-way' }, [pick.el]), qr, el('div', { class: 'ws-now', attrs: { role: 'status' } }, [big, small, el('div', { class: 'ws-acts' }, [stop, get, copy])]), allow]),
      el('div', { class: 'sf-foot' }, [close, el('span', { class: 'sf-grow' })]),
    ])]);
    // It needs TwinDesk Web, with its screen allowed: opening this is asking for that.
    const cfg = (W(UI.state) || {}).cfg || {};
    if (!cfg.on || cfg.screen === false) UI.api.webSet({ on: true, screen: true });
    let drawn = '';
    function paint() {
      const w = W(UI.state) || { cfg: {}, devices: [] };
      const far = way === 'tail', p = place(w, far), url = w.running && p && p.qr ? `${p.qr}&go=screen` : '';
      const who = watching(w), none = far && w.running && !p;
      pick.set(way);
      if (url !== drawn) {
        drawn = url;
        const c = url && window.Qr ? Qr.canvas(url, 6) : null;
        if (c) c.className = 'im-qr-canvas';
        qr.replaceChildren(c || wait);
      }
      qr.hidden = none || (!url && !!w.error);
      big.textContent = who ? t('{name} is watching', { name: who.name }) : none ? t('This computer isn’t on Tailscale') : url ? t('Scan it with a camera') : w.error ? t('It can’t start') : t('Starting…');
      small.textContent = who ? '' : none ? t('Install Tailscale and sign in. It’s free for personal use.') : url ? (far ? t('From anywhere, with Tailscale on there too.') : t('On the same network.')) : w.error || '';
      small.hidden = !small.textContent;
      stop.hidden = !who;
      get.hidden = !none;
      copy.hidden = !url;
      allow.hidden = !url;
      control.set(w.cfg.control !== false);
    }
    const timer = setInterval(paint, 400); // only while it's open
    function shut() {
      clearInterval(timer);
      dialog = null;
      try { dlg.close(); } catch (_) { /* gone */ }
      dlg.remove();
    }
    dialog = { close: shut };
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); shut(); });
    dlg.addEventListener('mousedown', (e) => { if (e.target === dlg) shut(); });
    document.body.append(dlg);
    paint();
    dlg.showModal();
    close.focus();
  }

  // Share screen's first card.
  function card() {
    const row = UI.row(t('Share to a browser'), '', [UI.button(t('Show QR Code'), () => open('lan'), 'small primary')], { literalHint: true });
    const e = UI.card('', [row], { cls: 'keep-on' });
    const update = (s) => {
      e.hidden = !can(s);
      const who = watching(W(s));
      row.setHint(who ? t('{name} is watching', { name: who.name }) : t('One QR code opens this screen in any browser. No app needed.'));
    };
    return { el: e, update };
  }

  const tailscale = () => (UI.connect ? UI.connect.tailscale({ title: t('Share to a browser'), hint: t('One QR code opens this screen in any browser. No app needed.'), button: t('Show QR Code'), open: () => open('tail'), show: can }) : null);

  UI.webShare = { open, card, tailscale };
})();
