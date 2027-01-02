// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Explore (Mac, Windows, Linux; one-to-one and Multi-device): what TwinDesk does with each kind of device,
// before one is connected. Pick a kind: its features, each with its page's own scene (shared/ui/feature-art.js),
// what it needs, Connect device, and Preview pages: the sidebar then shows that kind's real pages as they
// are with the device (shared/ui/ui-kinds.js, UI.preview), read-only until one is connected, with a bar on top
// to stop. The features are the setup's (shared/ui/ui-welcome.js, TwinFeatures).
//   UI.explore('android')   UI.previewKind('ios') / UI.previewKind(null)
'use strict';

(function () {
  const { el } = UI;
  const tr = (s, v) => I18n.t(s, v);
  const NAMES = { android: 'Android phone', ios: 'iPhone or iPad', computer: 'PC or Mac', tv: 'Android TV', web: 'Any browser' };
  let sel = 'android';
  const views = new Set(); // every view of it (this page, Home's Explore card): one kind chosen for all
  const choose = (k) => { if (NAMES[k]) sel = k; for (const v of views) v.paint(); };

  UI.explore = (kind) => { choose(kind); UI.go('explore'); };

  // The preview: the sidebar and pages of a kind, until Stop or a device connects. It shows in the sidebar, as
  // a device tile of its own above the pages (the kind, Preview, a click connects one, × stops).
  const side = el('div', { class: 'xp-side', hidden: true, attrs: { role: 'status' } });
  UI.previewKind = (kind) => {
    UI.preview = kind && kind !== 'web' ? kind : null;
    if (kind === 'web') { UI.go('web'); return; }
    paintBar();
    UI.go(UI.preview ? UI.pick('overview') : 'explore');
  };
  function paintBar() {
    setTimeout(place, 0);
    const on = !!UI.preview && !UI.anyConnected(UI.state);
    document.body.classList.toggle('previewing', on);
    const nav = document.getElementById('nav');
    if (nav && side.nextSibling !== nav) nav.parentElement.insertBefore(side, nav);
    side.hidden = !on;
    if (!on) return;
    const F = window.TwinFeatures;
    const ic = el('span', { class: 'xp-side-ic' });
    ic.innerHTML = F ? F.ICON(F.KINDS.find((x) => x[0] === UI.preview)[2], 18) : '';
    const tile = el('button', { class: 'xp-side-main', attrs: { title: tr('Connect device') } }, [ic,
      el('span', { class: 'xp-side-t' }, [el('span', { class: 'xp-side-n', text: tr(NAMES[UI.preview]) }), el('span', { class: 'xp-side-s', text: tr('Preview') })])]);
    tile.onclick = () => { UI.preview = null; paintBar(); UI.go('connection'); };
    const x = el('button', { class: 'xp-side-x', attrs: { 'aria-label': tr('Stop preview'), title: tr('Stop preview') } });
    x.innerHTML = '<svg viewBox="0 0 12 12" width="10" height="10"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
    x.onclick = () => UI.previewKind(null);
    side.replaceChildren(tile, x);
  }
  // A device connected while previewing: the preview ends by itself (its own pages now).
  setInterval(() => { if (UI.preview && UI.anyConnected(UI.state)) { UI.preview = null; paintBar(); } }, 1500);
  // And on the page shown, under its title: what this is, Connect, Stop. Inside the page, not over the window's top.
  const note = el('div', { class: 'xp-note', attrs: { role: 'status' } });
  const place = () => {
    const on = !!UI.preview && !UI.anyConnected(UI.state);
    const page = on && [...document.querySelectorAll('#pages > .page, .page')].find((p) => !p.hidden);
    if (!page) { note.remove(); return; }
    const [, connect] = WORDS[UI.preview] || ['', 'Connect device'];
    const F = window.TwinFeatures;
    const ic = el('span', { class: 'xp-note-ic' });
    ic.innerHTML = F ? F.ICON(F.KINDS.find((x) => x[0] === UI.preview)[2], 18) : '';
    note.replaceChildren(ic, el('span', { class: 'xp-note-t' }, [el('b', { text: tr('Previewing {kind}', { kind: tr(NAMES[UI.preview]) }) }),
      el('small', { text: tr('How this page looks with one connected. Nothing changes until you connect.') })]),
    UI.button(tr('Stop preview'), () => UI.previewKind(null), 'small'),
    UI.button(tr(connect), () => { const k = UI.preview; UI.preview = null; paintBar(); place(); UI.go(k === 'ios' ? 'iossign' : 'connection'); if (k === 'android' && UI.android) UI.android.connect(); }, 'small primary'));
    const head = page.querySelector(':scope > .page-head');
    if (head && head.nextSibling !== note) head.after(note);
  };

  UI.tab({
    id: 'explore',
    order: 1.5,
    group: 0,
    icon: 'explore',
    title: 'Explore',
    heading: 'Explore TwinDesk',
    color: 'linear-gradient(#ff6482, #ff2d55)', // pinkish red
    hidden: (s) => UI.anyConnected(s), // a device connected: its own pages instead
    build(body) {
      place();
      body.append(UI.exploreView().el);
      return () => paintBar();
    },
  });

  // The view: the kinds of device down the side, the chosen kind's features one at a time (the pages' own
  // scenes, all in one quiet colour, as the rest of the window), dots, and its two buttons. Compact (Home's
  // card): the same in less room. A slide moves on every few seconds, held while the pointer is on it and
  // while it isn't seen.
  //   const v = UI.exploreView({ compact }); box.append(v.el)
  const ART = 'linear-gradient(#d7dbe3, #8d95a5)'; // silver: the scenes in the window's own monotone
  const WORDS = {
    android: ['Explore phone view', 'Connect a phone'], ios: ['Explore iPhone view', 'Connect an iPhone'],
    computer: ['Explore computer view', 'Connect a computer'], tv: ['Explore TV view', 'Connect a TV'], web: ['Open TwinDesk Web', 'Connect a browser'],
  };
  UI.exploreView = ({ compact = false } = {}) => {
    const F = window.TwinFeatures;
    const ic = (name, size) => { const x = el('span', { class: 'xp-ic' }); x.innerHTML = F ? F.ICON(name, size) : ''; return x; };
    const list = el('div', { class: 'xp-kinds', attrs: { role: 'tablist', 'aria-label': tr('Device type') } });
    const main = el('div', { class: 'xp-main' });
    const root = el('div', { class: 'xp ' + (compact ? 'xp-compact' : 'xp-full') }, [list, main]);
    let at = 0;
    let timer = null;
    let hold = false;
    const stop = () => { clearInterval(timer); timer = null; };
    const view = { el: root, paint };
    views.add(view);
    function paint() {
      stop();
      at = 0;
      list.replaceChildren(...Object.keys(NAMES).map((k) => {
        const n = (F && F.FEATS[k] || []).length;
        const b = el('button', { class: 'xp-kind' + (k === sel ? ' on' : ''), attrs: { role: 'tab', 'aria-selected': String(k === sel) } }, [
          el('span', { class: 'xp-ktile' }, [ic(F ? F.KINDS.find((x) => x[0] === k)[2] : '', 18)]),
          el('span', { class: 'xp-kt' }, [el('span', { class: 'xp-kn', text: tr(NAMES[k]) }), el('span', { class: 'xp-ks', text: tr('{count} features', { count: n }) })]),
        ]);
        b.onclick = () => choose(k);
        return b;
      }));
      const feats = (F && F.FEATS[sel]) || [];
      const stage = el('div', { class: 'xp-stage' });
      const dots = el('div', { class: 'xp-dots' });
      const go = (i, user) => {
        if (!feats.length) return;
        at = (i + feats.length) % feats.length;
        const [scene, name, line] = feats[at];
        stage.replaceChildren(el('div', { class: 'xp-slide' }, [FeatureArt.picture(scene, { color: ART }),
          el('div', { class: 'xp-cap' }, [el('h2', { text: tr(name) }), el('p', { text: tr(line) })])]));
        // The page: every feature by name (a click shows it); Home's card: dots, for the room.
        dots.replaceChildren(...feats.map((f, j) => {
          const d = compact ? el('button', { class: 'xp-dot' + (j === at ? ' on' : ''), attrs: { 'aria-label': tr(f[1]) } })
            : el('button', { class: 'xp-chip' + (j === at ? ' on' : '') }, [ic(f[4], 14), el('span', { text: tr(f[1]) })]);
          d.onclick = () => go(j, true);
          return d;
        }));
        if (user) { stop(); start(); }
      };
      const start = () => { if (!timer) timer = setInterval(() => { if (!hold && !document.hidden && root.isConnected && root.offsetParent) go(at + 1); }, 4500); };
      const arrow = (name, d) => { const b = el('button', { class: 'xp-arrow xp-' + name, attrs: { 'aria-label': tr(name === 'prev' ? 'Previous' : 'Next') } }, [ic(name, 18)]); b.onclick = () => go(at + d, true); return b; };
      const show = el('div', { class: 'xp-show' }, [stage, arrow('prev', -1), arrow('next', 1)]);
      show.onmouseenter = () => { hold = true; };
      show.onmouseleave = () => { hold = false; };
      const [peek, connect] = WORDS[sel];
      dots.className = compact ? 'xp-dots' : 'xp-chips';
      const actions = el('div', { class: 'xp-actions' }, [
        UI.button(tr(peek), () => UI.previewKind(sel), 'small'),
        UI.button(tr(connect), () => { UI.go(sel === 'ios' ? 'iossign' : sel === 'web' ? 'web' : 'connection'); if (sel === 'android' && UI.android) UI.android.connect(); }, 'small primary'),
      ]);
      // The page: the kind and its two buttons in a bar above the picture, the features under it;
      // Home's card: dots and the buttons under the picture.
      if (compact) main.replaceChildren(show, el('div', { class: 'xp-foot' }, [dots, actions]));
      else main.replaceChildren(el('div', { class: 'xp-bar' }, [el('div', { class: 'xp-bar-t' }, [el('b', { text: tr(NAMES[sel]) }),
        el('small', { text: tr('{count} features. Preview its pages without a device, or connect one.', { count: feats.length }) })]), actions]), show, dots);
      go(0);
      start();
    }
    paint();
    return view;
  };

  // Every page change: the bar follows (it shows on each page while previewing).
  window.addEventListener('macshare-go', () => setTimeout(() => { place(); paintBar(); }, 0));
  // A page picked in the sidebar (not through UI.go): the note follows it.
  document.addEventListener('click', (e) => { if (UI.preview && e.target.closest && e.target.closest('#nav, #sidebar')) setTimeout(place, 0); }, true);

})();
