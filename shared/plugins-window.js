// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Plugins window (General › Plugins & Modules): Browse, Installed and Updates, and each plugin's own page (its icon, author,
// pictures and README, from the signed store list). It draws what shared/plugins-app.js says
// (view()) and sends it what's pressed; text from plugins and the store is only ever text.
'use strict';

(function () {
  const q = new URLSearchParams(location.search);
  const i18n = TwinDeskI18n.create(q.get('language') || 'en');
  const t = i18n.t;
  document.documentElement.lang = i18n.locale;
  document.documentElement.dir = i18n.dir;
  document.title = t('Plugins & Modules');
  if (/^#[0-9a-f]{6}$/i.test(q.get('accent') || '')) {
    const c = q.get('accent');
    document.documentElement.style.setProperty('--accent', c);
    // On a light accent (a theme's) the words are dark.
    if ([0.3, 0.59, 0.11].reduce((n, w, i) => n + w * parseInt(c.slice(1 + i * 2, 3 + i * 2), 16), 0) > 165) document.documentElement.style.setProperty('--on-accent', '#161618');
  }

  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, kids = []) => {
    const { text, ...rest } = props;
    const e = Object.assign(document.createElement(tag), rest);
    if (text !== undefined) e.textContent = text;
    e.append(...kids.filter(Boolean));
    return e;
  };
  let v = null;
  let tab = 'browse';
  let shown = ''; // the plugin whose page is open
  let icons = { plugins: {}, features: {} };
  let iconsOf = null; // the plugins they were asked for
  const abouts = new Map(); // id@version → {text, pictures}
  const pictures = new Map(); // id/n → its data: URL ('' couldn't be had)
  let error = '';
  let busy = false;

  async function act(a) {
    if (busy && a.do !== 'get') return null;
    busy = true;
    error = '';
    draw();
    let r = null;
    try { r = await window.plugins.act(a); } finally { busy = false; }
    if (r && r.view) v = r.view;
    if (r && !r.ok && r.error) error = t(r.error);
    draw(true);
    return r;
  }

  // A button's or a tab's icon, by what it says.
  const SIGNS = {
    'Install': 'M10 3v9 M6.5 8.5 10 12l3.5-3.5 M4 15.5h12', 'Update': 'M15.8 8A6 6 0 1 0 16 11.5 M16 4v4h-4', 'Uninstall': 'M4 5.5h12 M8 5.5V4h4v1.5 M5.5 5.5l.8 11h7.4l.8-11 M8.5 8.5v5 M11.5 8.5v5',
    'Open': 'M11.5 4H16v4.5 M16 4l-7 7 M13.5 11.5V16H4V6.5h4.5', 'Choose…': 'M2.5 5h5.5l1.5 2h8v9.5h-15z', 'Use': 'M4.5 10.5l3.5 3.5 7.5-8', 'Back': 'M12 4.5 6.5 10l5.5 5.5',
    'Browse': 'M4 4h5v5H4z M11 4h5v5h-5z M4 11h5v5H4z M11 11h5v5h-5z', 'Themes': 'M10 3a7 7 0 1 0 0 14c1.5 0 1.5-1.2 1-2s0-2 1.5-2H15a2.5 2.5 0 0 0 2-2.5C17 6 14 3 10 3z M6.5 9h.1 M9 6.3h.1 M12.5 7h.1',
    'Installed': 'M10 2.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15z M6.8 10.2l2.2 2.2 4.2-4.6',
  };
  Object.assign(SIGNS, { 'Updates': SIGNS.Update, 'Refresh': SIGNS.Update, 'Updating…': SIGNS.Update, 'Installing…': SIGNS.Install, 'Try again': SIGNS.Update, 'Restart': SIGNS.Update });
  let signs = null;
  function sign(b, text) {
    if (!signs) signs = new Map(Object.entries(SIGNS).map(([k, d]) => [t(k), d]));
    const d = signs.get(text);
    if (!d) return b;
    const NS = 'http://www.w3.org/2000/svg', s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    s.setAttribute('viewBox', '0 0 20 20');
    s.setAttribute('class', 'bi');
    s.setAttribute('aria-hidden', 'true');
    p.setAttribute('d', d);
    s.append(p);
    b.prepend(s);
    b.classList.toggle('red', text === t('Uninstall'));
    return b;
  }
  const button = (text, run, o = {}) => {
    const b = el('button', { type: 'button', className: `btn${o.primary ? ' primary' : ''}`, text, disabled: !!o.disabled || busy, onclick: run });
    if (o.label) b.setAttribute('aria-label', o.label);
    b.dataset.key = o.key || '';
    return sign(b, text);
  };
  const toggle = (label, on, run, key, disabled) => {
    const s = el('input', { type: 'checkbox', className: 'switch', checked: on, disabled: !!disabled || busy });
    s.setAttribute('role', 'switch');
    s.setAttribute('aria-label', label);
    s.dataset.key = key;
    s.onchange = () => run(s.checked);
    return s;
  };
  // A plugin's icon, or a feature's (the sidebar's); its first letter without one.
  function icon(id, name, feature) {
    const f = feature && icons.features && icons.features[id];
    const src = !feature && icons.plugins && icons.plugins[id];
    if (src) return el('img', { className: 'app-icon', src, alt: '' });
    const tile = el('span', { className: 'app-icon tile' });
    tile.setAttribute('aria-hidden', 'true');
    if (f) {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      const p = document.createElementNS(NS, 'path');
      svg.setAttribute('viewBox', '0 0 20 20');
      p.setAttribute('d', f[0]);
      svg.append(p);
      tile.append(svg);
      UI.glassIcon(tile, f[1], f[2] || '');
    } else tile.textContent = [...name][0] || '';
    return tile;
  }
  async function getIcons() {
    const now = JSON.stringify([(v.store || []).map((e) => [e.id, e.version]), v.plugins.map((p) => p.id)]);
    if (now === iconsOf) return;
    iconsOf = now;
    const r = await window.plugins.act({ do: 'icons' });
    if (r && r.ok) { icons = r; if (!document.querySelector('dialog')) draw(); }
  }
  let from = [0, '']; // the list's place, and the plugin pressed there
  const go = (id) => {
    if (id) from = [$('list').scrollTop, id];
    shown = id;
    error = '';
    draw(true);
    $('list').scrollTop = id ? 0 : from[0];
    const b = [...document.querySelectorAll('[data-key]')].find((x) => x.dataset.key === (id ? 'back' : 'about:' + from[1]));
    if (b) b.focus({ preventScroll: true });
  };

  // o: its picture, and open(): what a press on its name does.
  const row = (name, small, subs, controls, o = {}) => {
    const r = el('div', { className: `row${o.open ? ' opens' : ''}`, onclick: o.open ? (e) => { if (!e.target.closest('.controls')) o.open(); } : null }, [
    o.icon || null,
    el(o.open ? 'button' : 'div', { className: 'text', ...(o.open ? { type: 'button' } : {}) }, [
      el('div', { className: 'name', text: name }, [small ? el('small', { text: small }) : null]),
      ...subs.filter((s) => s && s.text).map((s) => el('div', { className: `sub${s.bad ? ' bad' : ''}`, text: s.text })),
    ]),
    el('div', { className: 'controls' }, controls),
  ]);
    if (o.key) r.querySelector('.text').dataset.key = o.key;
    return r;
  };
  const opens = (p) => ({ icon: icon(p.id, p.name), open: () => go(p.id), key: 'about:' + p.id });
  const by = (p) => ({ text: p.author ? t('By {name}', { name: p.author }) : '' });
  // How often it was downloaded, in the language's own short form (1.2K); none known: nothing.
  const downloads = (e) => (e && Number.isSafeInteger(e.downloads) && e.downloads > 0 ? (e.downloads === 1 ? t('1 download') : t('{n} downloads', { n: new Intl.NumberFormat(i18n.locale, { notation: 'compact', maximumFractionDigits: 1 }).format(e.downloads) })) : '');
  const section = (title, rows) => (rows.length ? [title ? el('h2', { text: title }) : null, el('div', { className: 'card' }, rows)] : []);
  const empty = (text) => el('div', { className: 'empty', text });
  const caps = (list) => list.map((c) => t(v.caps[c] || c));

  function ask(title, text, list, yes) {
    return new Promise((resolve) => {
      // Answered by the button itself: 'close' waits for as long as the window is covered.
      const done = (ok) => { resolve(ok); d.remove(); };
      const d = el('dialog', {}, [
        el('h3', { text: title }), text ? el('p', { text }) : null,
        list.length ? el('ul', {}, list.map((x) => el('li', { text: x }))) : null,
      ]);
      d.append(el('div', { className: 'controls' }, [
        el('button', { type: 'button', className: 'btn', text: t('Cancel'), onclick: () => done(false) }),
        el('button', { type: 'button', className: 'btn primary', text: yes, onclick: () => done(true) }),
      ]));
      d.onclose = () => done(false); // Esc
      document.body.append(d);
      d.showModal();
    });
  }

  // ---- a plugin's own rows: its cards and its settings ----

  function settingControl(p, d) {
    const now = p.values[d.key];
    const set = (value) => act({ do: 'setting', id: p.id, key: d.key, value });
    const key = `${p.id}:${d.key}`;
    if (d.type === 'bool') return toggle(d.label, now, set, key);
    if (d.type === 'color') return PluginRows.swatches({ value: now, options: d.options }, d.label, t('Any colour'), set);
    let c;
    if (d.type === 'choice') c = el('select', {}, d.options.map((x) => el('option', { value: x.value, text: x.label })));
    else c = el('input', { type: d.type === 'number' ? 'number' : 'text', spellcheck: false });
    c.value = now;
    c.setAttribute('aria-label', d.label);
    c.dataset.key = key;
    c.onchange = () => set(d.type === 'number' ? Number(c.value) : c.value);
    return c;
  }
  // The controls of its own rows (shared/ui/plugin-rows.js).
  const kit = (p) => ({
    t,
    run: async (op, args, confirm) => { if (!confirm || await ask(p.name, confirm, [], t('OK'))) act({ do: 'call', id: p.id, op, args }); },
    button: (label, fn, b = {}) => { const x = button(label, fn, { primary: b.primary, key: b.op ? `${p.id}:${b.op}` : '' }); if (b.danger) x.classList.add('danger'); return x; },
    toggle: (label, on, fn, disabled) => toggle(label, on, fn, `${p.id}:${label}`, disabled),
  });
  // Which of the other computers may use it here: all of them until one is changed.
  function devices(p) {
    if (!p.devices) return [];
    const time = (ms) => new Date(ms).toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' });
    return [
      row(t('Other computers'), '', [{ text: t('Which of your computers may use {name} on this one. All of them, unless you change it.', { name: p.name }) }], []),
      ...p.devices.map((d) => {
        const c = el('select', { disabled: busy }, [['always', t('Always allowed')], ['hour', t('For an hour')], ['no', t('Not allowed')]].map(([value, text]) => el('option', { value, text })));
        c.value = d.how;
        c.setAttribute('aria-label', d.name);
        c.dataset.key = `${p.id}@${d.id}`;
        c.onchange = async () => {
          await act({ do: 'allow', id: p.id, device: d.id, how: c.value });
          const now = [...document.querySelectorAll('[data-key]')].find((x) => x.dataset.key === c.dataset.key);
          if (now) now.focus({ preventScroll: true }); // it was drawn anew
        };
        return row(d.name, '', [d.away ? { text: t('Not connected') } : null, d.until ? { text: t('Allowed until {time}', { time: time(d.until) }) } : null], [c]);
      }),
      p.devices.length ? null : row(t('No other computer connected'), '', [], []),
    ].filter(Boolean);
  }
  // What it has to ask for (the screen, the mouse and keyboard): the person's answer, to change or take back.
  function grants(p) {
    const time = (ms) => new Date(ms).toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' });
    return (p.grants || []).map((g) => {
      const label = caps([g.cap])[0];
      const c = el('select', { disabled: busy }, [['ask', t('Ask each time')], ['hour', t('For an hour')], ['always', t('Always allowed')], ['no', t('Not allowed')]].map(([value, text]) => el('option', { value, text })));
      c.value = g.how;
      c.setAttribute('aria-label', label);
      c.dataset.key = `${p.id}!${g.cap}`;
      c.onchange = async () => {
        await act({ do: 'grant', id: p.id, cap: g.cap, how: c.value });
        const now = [...document.querySelectorAll('[data-key]')].find((x) => x.dataset.key === c.dataset.key);
        if (now) now.focus({ preventScroll: true }); // it was drawn anew
      };
      return row(label, '', [g.until ? { text: t('Allowed until {time}', { time: time(g.until) }) } : null, g.used ? { text: t('Last used at {time}', { time: time(g.used) }) } : null], [c]);
    });
  }
  function details(p) {
    if (!p.running) return null;
    const used = new Set();
    const rows = [];
    const own = (r) => { const x = row(r.label, '', [{ text: r.hint }], PluginRows.controls(r, kit(p))); const i = PluginRows.icon(r); if (i) x.prepend(i); return x; };
    const settingRow = (k) => {
      const d = p.settings.find((x) => x.key === k);
      if (!d || used.has(k)) return;
      used.add(k);
      rows.push(row(d.label, '', [{ text: d.hint }], [settingControl(p, d)]));
    };
    for (const c of p.cards) {
      if (p.tab) { for (const r of c.rows) if (r.setting) used.add(r.setting); continue; } // on its own page, in the sidebar
      if (c.note && c.note.text) rows.push(row(c.title, '', [{ text: c.note.text, bad: c.note.kind === 'bad' }], []));
      for (const r of c.rows) {
        if (r.setting) settingRow(r.setting);
        else rows.push(own(r));
      }
      if (c.list && c.list.length) rows.push(el('div', { className: 'plugin-list' }, c.list.map(own)));
    }
    for (const d of p.settings) settingRow(d.key);
    rows.push(...grants(p), ...devices(p));
    return rows.length ? el('div', { className: 'more' }, rows) : null;
  }

  // ---- the three tabs ----

  const matches = (...texts) => { const f = $('find').value.trim().toLowerCase(); return !f || texts.some((x) => String(x || '').toLowerCase().includes(f)); };

  async function getUpdate(p) {
    if (p.update.needs.length && !(await ask(t('Update {name}?', { name: p.name }), t('This version requires additional permissions:'), caps(p.update.needs), t('Update')))) return;
    act({ do: 'update', id: p.id });
  }
  const updateButton = (p) => button(v.working === p.id ? t('Updating…') : t('Update'), () => getUpdate(p), { primary: true, disabled: !!v.working, key: 'up:' + p.id, label: `${t('Update')} ${p.name}` });

  const installButton = (e) => button(v.working === e.id ? t('Installing…') : t('Install'), async () => {
    if (await ask(t('Install {name}?', { name: e.name }), e.needs.length ? t('This plugin requires permission to:') : '', caps(e.needs), t('Install'))) act({ do: 'install', id: e.id });
  }, { primary: true, disabled: !!v.working, key: 'in:' + e.id, label: `${t('Install')} ${e.name}` });
  const openButton = (p) => ((p.tab ? !p.restart : p.html) && p.running ? button(t('Open'), () => act({ do: 'page', id: p.id }), { key: 'open:' + p.id, label: `${t('Open')} ${p.name}` }) : null);
  const removeButton = (p) => button(t('Uninstall'), async () => { if (await ask(t('Uninstall {name}?', { name: p.name }), t('Its settings and data on this computer will also be deleted.'), [], t('Uninstall'))) act({ do: 'uninstall', id: p.id }); }, { key: 'rm:' + p.id, label: `${t('Uninstall')} ${p.name}` });
  const onSwitch = (p) => toggle(p.name, p.on && !p.blocked && !p.unfit, (on) => act({ do: 'set', id: p.id, on }), 'on:' + p.id, p.blocked || p.missing || p.unfit);
  // A theme: Use, and what the window has now.
  const useButtons = (p) => (p.on && !p.blocked ? (p.themes || []).map((x) => button(p.themes.length > 1 ? x.name : t('Use'), () => act({ do: 'theme', theme: x.id }), { disabled: x.using, key: 'use:' + x.id, label: `${t('Use')} ${x.name}` })) : []);
  const trouble = (p) => [
    p.source === 'manual' ? { text: t('Developer plugin, not verified by TwinDesk') } : null,
    p.unfit || p.error ? { text: p.unfit || p.error, bad: true } : null, // not for this TwinDesk, or what stopped it
    p.restart ? { text: t('Restart needed') } : null,
    p.missing ? { text: t('Plugin files are missing. Uninstall the plugin, then install it again.'), bad: true } : null,
  ].filter(Boolean);
  const whyNot = (e) => (e.why === 'newer' ? (e.min ? t('Requires TwinDesk {version} or later', { version: e.min }) : t('Requires a newer version of TwinDesk')) : e.why === 'old' ? t('Not made for this version of TwinDesk') : t('Not available for this computer'));
  const badge = () => el('span', { className: 'badge', text: t('Installed') });

  function installed() {
    const out = [];
    const own = [];
    for (const p of v.plugins.filter((x) => matches(x.name, x.description))) {
      own.push(row(p.name, p.version, [
        by(p), ...trouble(p),
      ], [p.update ? updateButton(p) : null, openButton(p), removeButton(p), onSwitch(p)].filter(Boolean), opens(p)));
      const d = details(p);
      if (d) own.push(d);
    }
    out.push(...section(t('Plugins'), own));
    out.push(...section(t('Comes with TwinDesk'), v.features.filter((f) => !f.gone && matches(t(f.label))).map((f) => row(t(f.label), '', [
      f.pro ? { text: t('Only in TwinDesk Professional (free)') } : null, f.restart ? { text: t('Restart needed') } : null,
    ], [
      f.fixed ? null : button(t('Uninstall'), async () => { if (await ask(t('Uninstall {name}?', { name: t(f.label) }), t('It will be removed after a restart. Its settings are kept, and you can reinstall it from Browse.'), [], t('Uninstall'))) act({ do: 'feature', id: f.id, on: false, gone: true }); }, { key: 'rm:' + f.id, label: `${t('Uninstall')} ${t(f.label)}` }),
      toggle(t(f.label), f.on, (on) => act({ do: 'feature', id: f.id, on, gone: false }), 'on:' + f.id),
    ].filter(Boolean), { icon: icon(f.id, t(f.label), true) }))));
    if (!$('find').value.trim()) {
      out.push(...section(t('Advanced'), [
        row(t('Developer mode'), '', [{ text: t('Load and test plugins from outside the store. TwinDesk has not verified them, and they have the same access to this computer as you.') }], [
          toggle(t('Developer mode'), v.manual, async (on) => {
            if (on && !(await ask(t('Turn on developer mode?'), t('Unverified plugins can read your files and what you type. Only load plugins from developers you trust.'), [], t('Turn on')))) return draw();
            act({ do: 'allowManual', on });
          }, 'manual'),
        ]),
        v.manual ? row(t('Load plugin'), '', [{ text: t('Select a .tdplugin file, or the twindesk-plugin.json file in a plugin’s folder') }], [button(t('Choose…'), () => act({ do: 'manual' }), { disabled: !!v.working, key: 'load' })]) : null,
      ].filter(Boolean)));
    }
    return out.length ? out : [empty(t('Nothing found'))];
  }

  function updates() {
    const list = v.plugins.filter((p) => p.update && matches(p.name));
    if (!list.length) return [empty(t('All plugins are up to date. Built-in features are updated with TwinDesk.'))];
    return section('', list.map((p) => row(p.name, `${p.version} → ${p.update.version}`, [by(p), { text: p.update.notes }], [updateButton(p)], opens(p))));
  }

  // Browse, and Themes: the store's list in the store's order (what's featured, then the most downloaded).
  function browse(themes) {
    const out = [];
    const list = (v.store || []).filter((e) => !!e.theme === !!themes && matches(e.name, e.description, e.author));
    const mine = themes ? new Map(v.plugins.map((p) => [p.id, p])) : null;
    if (themes) for (const p of v.plugins) if (p.theme && !list.some((e) => e.id === p.id) && matches(p.name, p.description, p.author)) list.push({ ...p, installed: true });
    out.push(...section(themes ? '' : t('Plugin store'), list.map((e) => row(e.name, e.version, [
      { text: e.description }, { text: [by(e).text, downloads(e)].filter(Boolean).join(', ') }, e.version || e.installed ? null : { text: whyNot(e) },
    ], [e.featured ? el('span', { className: 'badge featured', text: t('Featured') }) : null, ...(e.installed ? (themes && useButtons(mine.get(e.id)).length ? useButtons(mine.get(e.id)) : [badge()]) : [e.version ? installButton(e) : null])].filter(Boolean), opens(e)))));
    if (!themes) out.push(...section(t('Comes with TwinDesk'), v.features.filter((f) => f.gone && matches(t(f.label))).map((f) => row(t(f.label), '', [f.restart ? { text: t('Restart needed') } : null], [
      button(t('Install'), () => act({ do: 'feature', id: f.id, on: true, gone: false }), { primary: true, key: 'in:' + f.id, label: `${t('Install')} ${t(f.label)}` }),
    ], { icon: icon(f.id, t(f.label), true) }))));
    if (v.storeError && !v.store) out.push(empty(t('The plugin store is currently unavailable.')), el('div', { className: 'empty' }, [button(t('Try again'), () => act({ do: 'refresh' }), { key: 'again' })]));
    else if (!v.store) out.push(empty(t('Loading…')));
    else if (!out.length) out.push(empty(t('Nothing found')));
    return out;
  }

  // ---- a plugin's own page ----

  const date = (d) => { try { return new Intl.DateTimeFormat(i18n.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(d)); } catch { return d; } };
  const SYSTEMS = { win: 'Windows', mac: 'macOS', linux: 'Linux' };

  // Its pictures, asked for once the page is open: each is checked against the signed list first (shared/plugin-store.js).
  function gallery(id, texts) {
    const box = el('div', { className: 'gallery' });
    box.append(...texts.map((text, n) => {
      const b = el('button', { type: 'button', className: 'shot', title: text, onclick: () => look(id, texts, n) });
      b.dataset.key = `shot:${n}`;
      b.setAttribute('aria-label', text);
      const key = `${id}/${n}`;
      const show = () => { const src = pictures.get(key); if (src) b.replaceChildren(el('img', { src, alt: '' })); else b.hidden = src === ''; };
      if (pictures.has(key)) show();
      else window.plugins.act({ do: 'picture', id, n }).then((r) => { pictures.set(key, (r && r.ok && r.src) || ''); show(); });
      return b;
    }));
    return box;
  }
  // One of them large: the arrows go to the next, Esc or a press closes it.
  function look(id, texts, n) {
    if (!pictures.get(`${id}/${n}`)) return;
    const img = el('img', { alt: texts[n] });
    const cap = el('p');
    const show = () => { img.src = pictures.get(`${id}/${n}`); cap.textContent = texts[n]; };
    const step = (d) => { for (let i = 1; i <= texts.length; i++) { const k = (n + d * i + texts.length * i) % texts.length; if (pictures.get(`${id}/${k}`)) { n = k; return show(); } } return undefined; };
    const d = el('dialog', { className: 'look', onclick: () => d.close(), onclose: () => { d.remove(); draw(); }, onkeydown: (e) => { if (e.key === 'ArrowRight') step(1); else if (e.key === 'ArrowLeft') step(-1); } }, [img, cap]);
    show();
    document.body.append(d);
    d.showModal();
  }

  function page() {
    const e = (v.store || []).find((x) => x.id === shown);
    const p = v.plugins.find((x) => x.id === shown);
    if (!e && !p) return null; // gone from both
    const x = { ...(e || {}), ...(p || {}) };
    const key = `${x.id}@${(e && e.version) || ''}@${(p && p.version) || ''}`;
    if (!abouts.has(key)) { abouts.set(key, null); window.plugins.act({ do: 'about', id: x.id }).then((r) => { abouts.set(key, r && r.ok ? r : { text: '', pictures: [] }); if (shown === x.id && !document.querySelector('dialog')) draw(); }); }
    const more = abouts.get(key) || { text: '', pictures: [] };
    const version = p ? p.version : e.version;
    const subs = p ? trouble(p) : e.version ? [] : [{ text: whyNot(e) }];
    const facts = [
      [t('Author'), x.author], [t('Last update'), e && e.date ? date(e.date) : ''], [t('Version'), version],
      [t('Works on'), (x.systems || []).flatMap((s) => (s === 'any' ? Object.keys(SYSTEMS) : [s])).map((s) => SYSTEMS[s]).filter(Boolean).join(', ')],
      [t('Size'), e && e.size ? `${Math.max(1, Math.round(e.size / 1024))} KB` : ''], [t('Licence'), x.license],
      [t('Downloads'), e && e.downloads > 0 ? new Intl.NumberFormat(i18n.locale).format(e.downloads) : ''],
    ].filter((f) => f[1]);
    const needs = caps(x.needs || []);
    const fact = (name, kids) => el('div', { className: 'fact' }, [el('h4', { text: name }), ...kids]);
    return [
      el('div', { className: 'hero' }, [
        icon(x.id, x.name),
        el('div', { className: 'text' }, [
          el('h1', { text: x.name }),
          el('div', { className: 'sub', text: x.author ? t('By {name}', { name: x.author }) : '' }),
          ...subs.map((s) => el('div', { className: `sub${s.bad ? ' bad' : ''}`, text: s.text })),
        ]),
        el('div', { className: 'controls' }, p ? [p.on ? badge() : null, p.update ? updateButton(p) : null, openButton(p), ...useButtons(p), removeButton(p), onSwitch(p)].filter(Boolean) : e.version ? [installButton(e)] : []),
      ]),
      more.pictures.length ? gallery(x.id, more.pictures) : null,
      el('div', { className: 'columns' }, [
        el('div', { className: 'readme' }, [
          el('h4', { text: t('Description') }), el('p', { text: x.description }),
          ...(p && p.update && p.update.notes ? [el('h4', { text: t('What’s New') }), el('p', { text: p.update.notes })] : []),
          ...PluginReadme(more.text),
        ]),
        el('div', { className: 'facts' }, [
          ...facts.map(([name, text]) => fact(name, [el('div', { text })])),
          needs.length ? fact(t('Permissions'), [el('ul', {}, needs.map((text) => el('li', { text })))]) : null,
          x.homepage ? fact(t('Source code'), [el('a', { href: x.homepage, target: '_blank', text: t('Open on GitHub') })]) : null,
        ]),
      ]),
    ];
  }

  function draw(now) { // now === true: something here was just used
    if (!v) return;
    getIcons();
    const body = shown ? page() : null;
    if (!body) shown = '';
    const ups = v.plugins.filter((p) => p.update).length;
    $('find').hidden = !!shown;
    if (shown) {
      const b = el('button', { type: 'button', className: 'back', text: t('Back'), onclick: () => go('') });
      b.dataset.key = 'back';
      sign(b, t('Back'));
      $('tabs').replaceChildren(b);
    } else $('tabs').replaceChildren(...[['browse', t('Browse')], ['themes', t('Themes')], ['installed', t('Installed')], ['updates', t('Updates')]].map(([id, name]) => {
      const b = el('button', { type: 'button', text: name, onclick: () => { tab = id; draw(); $('list').scrollTop = 0; } }, [id === 'updates' && ups ? el('span', { className: 'count', text: String(ups) }) : null]);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(tab === id));
      b.dataset.key = 'tab:' + id;
      return sign(b, name);
    }));
    const restart = v.restart || v.features.some((f) => f.restart);
    $('bar').hidden = !error && !restart;
    $('bar').className = error ? 'bad' : '';
    $('bar').replaceChildren(el('span', { text: error || t('Restart TwinDesk to finish.') }), error ? '' : button(t('Restart'), () => act({ do: 'relaunch' }), { primary: true, key: 'restart' }));
    const list = $('list');
    const at = list.scrollTop;
    const f = document.activeElement;
    const key = f && f.dataset ? f.dataset.key : '';
    if (now !== true && !busy && ((f && list.contains(f) && f.matches('input:not(.switch), select')) || PluginRows.busy(list))) return; // being written in
    list.replaceChildren(...(body || { installed, updates, browse, themes: () => browse(true) }[tab]()).filter(Boolean));
    list.scrollTop = at;
    if (key && f !== $('find')) { const b = [...document.querySelectorAll('[data-key]')].find((x) => x.dataset.key === key); if (b) b.focus({ preventScroll: true }); }
  }

  $('find').placeholder = t('Search');
  $('find').setAttribute('aria-label', t('Search'));
  $('find').oninput = draw;
  // The list and its download counts again; the rest of the window stays usable meanwhile.
  const reload = $('reload');
  sign(reload, t('Refresh'));
  reload.title = t('Refresh');
  reload.setAttribute('aria-label', t('Refresh'));
  reload.onclick = async () => {
    if (reload.classList.contains('busy')) return;
    reload.classList.add('busy');
    try { await window.plugins.act({ do: 'refresh' }); } finally { reload.classList.remove('busy'); }
  };
  // Back: Esc, Alt+Left and the mouse's back button. To the list where it was.
  window.addEventListener('keydown', (e) => { if (shown && !document.querySelector('dialog') && (e.key === 'Escape' || (e.altKey && e.key === 'ArrowLeft'))) { e.preventDefault(); go(''); } });
  window.addEventListener('mouseup', (e) => { if (e.button === 3 && shown && !document.querySelector('dialog')) go(''); });
  // Opened for one plugin (its page), once the store's list is here.
  let want = q.get('show') || '';
  const wanted = () => {
    if (!want || document.querySelector('dialog') || !(v.store || []).concat(v.plugins).some((x) => x.id === want)) return;
    const id = want;
    want = '';
    go(id);
  };
  $('tabs').addEventListener('click', () => { want = ''; }); // they went elsewhere meanwhile
  window.plugins.onShow((id) => { want = id; wanted(); });
  window.plugins.onView((x) => { v = x; if (!document.querySelector('dialog')) draw(); wanted(); });
  act({ do: 'get' });
})();
