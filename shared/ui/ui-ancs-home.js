// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The iPhone's Home while only its Bluetooth is used (ANCS mode, Windows and Linux): its battery, how it's
// connected, what plays there, its last calls and messages; without the TwinDesk app ever paired, a card about it.
// Shown with nothing else connected, or with another device connected once the iPhone's tile is picked
// (UI.ancsMode, shared/ui/ui-kinds.js).
'use strict';

if (UI.api.ancsDo) (() => {
  const D = UI.deviceParts;
  const { t } = D;
  const STANDARD = { rows: 1, items: [{ id: 'p.ios-calls', s: 's' }, { id: 'p.ios-messages', s: 's' }, { id: 'p.notifications', s: 's' }, { id: 'p.iossign', s: 's' }] };

  UI.tab({
    id: 'ancs-home',
    variantOf: 'home',
    ancsHome: true,
    order: -1,
    group: 0,
    title: 'Home',
    heading: 'Home',
    icon: 'overview',
    color: 'linear-gradient(#aeaeb2, #636366)',
    desc: '',
    build(body, page) {
      const { el, api } = UI;
      const { h1, desc } = D.setup(body, page);
      const open = (id) => () => UI.go(id);
      const ln = UI.iphone.links();
      const hero = D.hero([UI.button(t('Calls'), open('ios-calls'), 'primary'), UI.button(t('Messages'), open('ios-messages')), ln.off, ln.unlink]);
      const how = UI.iphone.slider();
      hero.el.querySelector('.dv-hero-main').append(how.el);
      const shortcuts = D.tilesCard(t('Shortcuts'), { key: 'ancs.shortcuts', standard: STANDARD });
      const media = D.media();

      const calls = el('div', { class: 'hub-list' });
      const texts = el('div', { class: 'hub-list' });
      const all = (id) => [UI.button(t('See all'), open(id), 'small link')];
      const callsCard = UI.card(t('Recent calls'), [calls], { actions: all('ios-calls') });
      const textsCard = UI.card(t('Latest messages'), [texts], { actions: all('ios-messages') });
      const lists = el('div', { class: 'ancs-lists' }, [callsCard, textsCard]);

      const appTitle = el('b');
      const appText = el('span', { class: 'hint' });
      const appGo = UI.button('', () => appDo(), 'primary');
      let appDo = () => {};
      const app = el('div', { class: 'card call-ask' }, [el('span', { class: 'call-ask-ic', attrs: { 'aria-hidden': 'true' } }, [UI.icon('phone')]), el('div', { class: 'text' }, [appTitle, appText]), el('div', { class: 'call-ask-do' }, [appGo])]);
      body.append(hero.el, shortcuts.el, media.el, lists, app);

      const none = (text) => UI.row(text, '', []);
      const fill = (l) => {
        const TYPE = { in: t('Incoming'), out: t('Outgoing'), missed: t('Missed'), rejected: t('Declined') };
        const c = ((l && l.calls) || []).slice(0, 4);
        const m = ((l && l.threads) || []).slice(0, 4);
        calls.replaceChildren(...(c.length ? c.map((x) => { const r = UI.row(x.name || x.number || t('Unknown number'), [TYPE[x.type], UI.clock(x.at)].filter(Boolean).join(', '), [], { literal: true }); r.prepend(UI.avatar(x.name || x.number)); if (x.type === 'missed') r.label.classList.add('hub-missed'); return r; }) : [none(t('No calls yet'))]));
        texts.replaceChildren(...(m.length ? m.map((x) => { const last = x.items[x.items.length - 1]; const r = UI.row(x.name, (last && last.text) || '', [], { literal: true }); r.prepend(UI.avatar(x.name)); return r; }) : [none(t('No messages yet'))]));
      };
      let stamp = -1;
      const render = (s) => {
        const a = s.ancs || {};
        const name = a.name || 'iPhone';
        h1.textContent = name;
        desc.textContent = '';
        hero.name.textContent = name;
        hero.sub.textContent = t('Connected, ANCS mode');
        D.phonePic(hero.pic, {});
        hero.battery(a.level, false);
        hero.setFacts([[t('Link'), `${t('Bluetooth')}, ANCS`]]);
        how.update(s);
        ln.update(s);
        shortcuts.render(D.pageTiles(s).filter(Boolean));
        media.update(s);
        callsCard.hidden = !a.call;
        textsCard.hidden = !a.notif;
        appTitle.textContent = a.app ? t('Open TwinDesk on the iPhone for the rest') : t('Install TwinDesk on the iPhone');
        appText.textContent = a.app ? t('Files, clipboard, photos and its screen come through the app. It connects by itself when it’s opened.')
          : t('Calls, messages and notifications work without it. The app adds files, clipboard, photos and its screen.');
        const d = UI.iphone.near(s), going = !!(d && s.phone.connecting && s.phone.connecting.id === d.id);
        appGo.textContent = !a.app ? t('Install') : going ? t('Connecting…') : t('Connect full');
        appGo.disabled = going;
        appGo.hidden = !!a.app && !d;
        if (d && a.app) appTitle.textContent = t('TwinDesk is near on the iPhone');
        appDo = a.app ? () => d && api.connectPhone(d.id) : open('iossign');
        if (!page.hidden && a.stamp !== stamp) { stamp = a.stamp; Promise.resolve(api.ancsDo({ do: 'log' })).then(fill); }
      };
      UI.onShown(page, (shown) => { if (shown) { stamp = -1; if (UI.state) render(UI.state); } });
      return render;
    },
  });
})();
