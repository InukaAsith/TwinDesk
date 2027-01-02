// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// This computer's apps on the phone (Mac, PC and Linux, both modes): the phone's Apps page lists them and
// opens each window there, as another computer does (mac/appsend.js, windows/pcapps.js, linux/pcapps.js).
// The same switch as the computers' Apps tab (the Mac's apps.offer, the PC's and Linux's pcApps.allow).
//   UI.appsShare({ compact }) → { el, update(s) }: the switch, what's open there, which apps it can open
//     (shared/apps-offer.js) and the picture. compact: the switch alone, the rest behind Options.
// Android: at the top of Phone apps (shared/ui/ui-mirror.js). An iPhone's or iPad's own apps can't open
// here, so their Apps page is only this.
'use strict';

(() => {
  const tr = (text, vars) => window.I18n ? window.I18n.t(text, vars)
    : text.replace(/\{(\w+)\}/g, (m, k) => vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m);

  UI.appsShare = ({ compact = false } = {}) => {
    const { el, api } = UI;
    const mac = !!api.setApps; // the Mac's own bridge (the PC's and Linux's: setPcApps with allow)
    const of = (s) => (mac ? s.apps : s.pcApps) || null;
    const set = (partial) => (mac ? api.setApps(partial) : api.setPcApps(partial));

    const sw = UI.switch((v) => set(mac ? { offer: v } : { allow: v }), { label: tr('Share apps') });
    let open = !compact;
    const options = compact ? UI.button(tr('Options'), () => { open = !open; if (UI.state) update(UI.state); }, 'small') : null;
    const row = UI.row(tr('Open {me}’s apps on {name}', { me: UI.fill('{me}') }), '', [options, sw].filter(Boolean));
    const now = UI.row(tr('Open there now'), '', [], { literal: true });
    const sharePage = mac ? 'share' : 'pc-mac';
    const picture = UI.tabs.some((d) => d.id === sharePage) || !UI.tabs.length
      ? UI.row(tr('Picture quality'), tr('The same as Share screen’s'), [UI.button(tr('Share screen'), () => UI.go(sharePage), 'small')]) : null;

    // Which apps: this computer's are listed only once it's opened.
    let hidden = new Set();
    let apps = null;
    let picking = false;
    const choose = UI.button(tr('Choose…'), () => { picking = !picking; if (picking && !apps) load(); draw(); if (UI.state) update(UI.state); }, 'small');
    const which = UI.row(tr('Apps it can open'), '', [choose], { literal: true });
    const search = el('input', { type: 'search', placeholder: tr('Search apps'), autocomplete: 'off', spellcheck: false, attrs: { 'aria-label': tr('Search apps') } });
    const say = el('div', { class: 'hint papps-listnote', attrs: { role: 'status' } });
    const rows = el('div', { class: 'papps-list' });
    const picker = el('div', { hidden: true }, [el('div', { class: 'papps-bar apps-share-bar' }, [search]), say, rows]);
    search.oninput = () => draw();

    async function load() {
      say.textContent = tr('Loading…');
      const r = await Promise.resolve(api.ownApps()).catch(() => null);
      apps = Array.isArray(r) && r.length ? r : null; // nothing: asked again next time
      say.textContent = apps ? '' : tr('Couldn’t list the apps');
      draw();
    }
    let switches = new Map();
    function draw() {
      if (!apps || !picking) return;
      const q = search.value.trim().toLowerCase();
      const list = apps.filter((a) => !q || a.name.toLowerCase().includes(q)).slice(0, 500);
      say.textContent = list.length ? '' : tr('No app matches');
      switches = new Map();
      rows.replaceChildren(...list.map((a) => {
        const s = UI.switch((v) => {
          if (v) hidden.delete(a.id); else hidden.add(a.id);
          set({ hidden: [...hidden] });
        }, { label: a.name });
        s.set(!hidden.has(a.id));
        switches.set(a.id, s);
        const r = UI.row(a.name, '', [s], { literal: true });
        if (a.icon) r.prepend(UI.appIcon(a.icon));
        return r;
      }));
    }

    const box = UI.card(compact ? '' : tr('Share apps'), [row, now, which, picker, picture].filter(Boolean));
    let key = '';
    function update(s) {
      const a = of(s);
      box.hidden = !a;
      if (box.hidden) return;
      const on = !!(mac ? a.offer : a.allow);
      sw.set(on);
      const more = on && open;
      if (options) { options.hidden = !on; options.setAttribute('aria-expanded', String(open)); }
      now.hidden = !more;
      which.hidden = !more || !api.ownApps;
      picker.hidden = !more || !picking;
      if (picture) picture.hidden = !more;
      const name = UI.peer(s).name;
      const n = (mac ? a.sent : a.open) || 0;
      row.setHint(a.wayland ? tr('Needs an Xorg session: Wayland doesn’t let apps show other apps’ windows') : on ? tr('On {name}, open Apps in TwinDesk') : '');
      now.setHint(n ? tr('{count} open on {name}', { count: n, name }) : tr('None open'));
      const h = Array.isArray(a.hidden) ? a.hidden : [];
      which.setHint(h.length ? tr('{count} hidden, on every device', { count: h.length }) : tr('All of them. Switch off the ones no device should see or open'));
      choose.textContent = picking ? tr('Done') : tr('Choose…');
      const k = JSON.stringify(h);
      if (k !== key) { key = k; hidden = new Set(h); for (const [id, x] of switches) x.set(!hidden.has(id)); }
    }
    return { el: box, update };
  };

  UI.tab({
    id: 'ios-papps',
    variantOf: 'papps', // in Phone apps' place
    for: ['ios'],
    order: 7.5,
    title: tr('Apps'),
    icon: 'apps',
    color: 'linear-gradient(#5ac8fa, #007aff)',
    desc: tr('Open this computer’s apps on the iPhone or iPad.'),
    hidden: (s) => !(s && s.phone && s.phone.connected),
    build(body) {
      const share = UI.appsShare();
      body.append(share.el);
      return (s) => share.update(s);
    },
  });
})();
