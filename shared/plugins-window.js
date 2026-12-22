// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The Plugins window (General › Plugins & Modules): Installed, Browse and Updates. It draws what shared/plugins-app.js says
// (view()) and sends it what's pressed; text from plugins and the store is only ever text.
'use strict';

(function () {
  const q = new URLSearchParams(location.search);
  const i18n = TwinDeskI18n.create(q.get('language') || 'en');
  const t = i18n.t;
  document.documentElement.lang = i18n.locale;
  document.documentElement.dir = i18n.dir;
  document.title = t('Plugins & Modules');
  if (/^#[0-9a-f]{6}$/i.test(q.get('accent') || '')) document.documentElement.style.setProperty('--accent', q.get('accent'));

  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, kids = []) => {
    const { text, ...rest } = props;
    const e = Object.assign(document.createElement(tag), rest);
    if (text !== undefined) e.textContent = text;
    e.append(...kids.filter(Boolean));
    return e;
  };
  let v = null;
  let tab = 'installed';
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
    draw(a.do === 'setting'); // saved: drawn though the field still has the keyboard
    return r;
  }

  const button = (text, run, o = {}) => {
    const b = el('button', { type: 'button', className: `btn${o.primary ? ' primary' : ''}`, text, disabled: !!o.disabled || busy, onclick: run });
    if (o.label) b.setAttribute('aria-label', o.label);
    b.dataset.key = o.key || '';
    return b;
  };
  const toggle = (label, on, run, key, disabled) => {
    const s = el('input', { type: 'checkbox', className: 'switch', checked: on, disabled: !!disabled || busy });
    s.setAttribute('role', 'switch');
    s.setAttribute('aria-label', label);
    s.dataset.key = key;
    s.onchange = () => run(s.checked);
    return s;
  };
  const row = (name, small, subs, controls) => el('div', { className: 'row' }, [
    el('div', { className: 'text' }, [
      el('div', { className: 'name', text: name }, [small ? el('small', { text: small }) : null]),
      ...subs.filter((s) => s && s.text).map((s) => el('div', { className: `sub${s.bad ? ' bad' : ''}`, text: s.text })),
    ]),
    el('div', { className: 'controls' }, controls),
  ]);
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
    let c;
    if (d.type === 'choice') c = el('select', {}, d.options.map((x) => el('option', { value: x.value, text: x.label })));
    else c = el('input', { type: d.type === 'number' ? 'number' : 'text', spellcheck: false });
    c.value = now;
    c.setAttribute('aria-label', d.label);
    c.dataset.key = key;
    c.onchange = () => set(d.type === 'number' ? Number(c.value) : c.value);
    return c;
  }
  // Which of the other computers may use it here (ctx.remote): none until allowed.
  function devices(p) {
    if (!p.devices) return [];
    const time = (ms) => new Date(ms).toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' });
    return [
      row(t('Other devices'), '', [{ text: t('Which of your computers may use {name} on this one. None until you allow it.', { name: p.name }) }], []),
      ...p.devices.map((d) => {
        const c = el('select', { disabled: busy }, [['', t('Not allowed')], ['hour', t('For an hour')], ['always', t('Until I switch it off')]].map(([value, text]) => el('option', { value, text })));
        c.value = d.allowed;
        c.setAttribute('aria-label', d.name);
        c.dataset.key = `${p.id}@${d.id}`;
        c.onchange = async () => {
          await act({ do: 'allow', id: p.id, device: d.id, how: c.value });
          const now = [...document.querySelectorAll('[data-key]')].find((x) => x.dataset.key === c.dataset.key);
          if (now) now.focus({ preventScroll: true }); // it was drawn anew
        };
        return row(d.name, '', [d.away ? { text: t('Not connected') } : null, d.until ? { text: t('Allowed until {time}', { time: time(d.until) }) } : null], [c]);
      }),
      p.devices.length ? null : row(t('No other device connected'), '', [], []),
    ].filter(Boolean);
  }
  function details(p) {
    if (!p.running) return null;
    const used = new Set();
    const rows = [];
    const settingRow = (k) => {
      const d = p.settings.find((x) => x.key === k);
      if (!d || used.has(k)) return;
      used.add(k);
      rows.push(row(d.label, '', [{ text: d.hint }], [settingControl(p, d)]));
    };
    for (const c of p.cards) {
      if (c.note && c.note.text) rows.push(row(c.title, '', [{ text: c.note.text, bad: c.note.kind === 'bad' }], []));
      for (const r of c.rows) {
        if (r.setting) settingRow(r.setting);
        else rows.push(row(r.label, '', [{ text: r.hint }], [
          r.value ? el('span', { className: `value ${r.value.kind}`, text: r.value.text }) : null,
          r.button ? button(r.button.label, () => act({ do: 'call', id: p.id, op: r.button.op, args: r.button.args }), { primary: r.button.primary, key: `${p.id}:${r.button.op}` }) : null,
        ].filter(Boolean)));
      }
    }
    for (const d of p.settings) settingRow(d.key);
    rows.push(...devices(p));
    return rows.length ? el('div', { className: 'more' }, rows) : null;
  }

  // ---- the three tabs ----

  const matches = (...texts) => { const f = $('find').value.trim().toLowerCase(); return !f || texts.some((x) => String(x || '').toLowerCase().includes(f)); };

  async function getUpdate(p) {
    if (p.update.needs.length && !(await ask(t('Update {name}?', { name: p.name }), t('The new version also asks to:'), caps(p.update.needs), t('Update')))) return;
    act({ do: 'update', id: p.id });
  }
  const updateButton = (p) => button(v.working === p.id ? t('Updating…') : t('Update'), () => getUpdate(p), { primary: true, disabled: !!v.working, key: 'up:' + p.id, label: `${t('Update')} ${p.name}` });

  function installed() {
    const out = [];
    const own = [];
    for (const p of v.plugins.filter((x) => matches(x.name, x.description))) {
      own.push(row(p.name, p.version, [
        { text: p.description },
        p.source === 'manual' ? { text: t('Loaded by hand: not checked by TwinDesk') } : null,
        p.error ? { text: p.error, bad: true } : null,
        p.missing ? { text: t('Its files are gone. Uninstall it, then install it again.'), bad: true } : null,
      ], [
        p.update ? updateButton(p) : null,
        p.html && p.running ? button(t('Open'), () => act({ do: 'page', id: p.id }), { key: 'open:' + p.id, label: `${t('Open')} ${p.name}` }) : null,
        button(t('Uninstall'), async () => { if (await ask(t('Uninstall {name}?', { name: p.name }), t('Its settings and data on this computer go too.'), [], t('Uninstall'))) act({ do: 'uninstall', id: p.id }); }, { key: 'rm:' + p.id, label: `${t('Uninstall')} ${p.name}` }),
        toggle(p.name, p.on && !p.blocked, (on) => act({ do: 'set', id: p.id, on }), 'on:' + p.id, p.blocked || p.missing),
      ].filter(Boolean)));
      const d = details(p);
      if (d) own.push(d);
    }
    out.push(...section(t('Plugins'), own));
    out.push(...section(t('Comes with TwinDesk'), v.features.filter((f) => !f.gone && matches(t(f.label))).map((f) => row(t(f.label), '', [
      f.pro ? { text: t('Only in TwinDesk Professional (free)') } : null, f.restart ? { text: t('Restart needed') } : null,
    ], [
      f.fixed ? null : button(t('Uninstall'), async () => { if (await ask(t('Uninstall {name}?', { name: t(f.label) }), t('It stops and leaves the app after a restart. Its settings are kept, and Browse brings it back.'), [], t('Uninstall'))) act({ do: 'feature', id: f.id, on: false, gone: true }); }, { key: 'rm:' + f.id, label: `${t('Uninstall')} ${t(f.label)}` }),
      toggle(t(f.label), f.on, (on) => act({ do: 'feature', id: f.id, on, gone: false }), 'on:' + f.id),
    ].filter(Boolean)))));
    if (!$('find').value.trim()) {
      out.push(...section(t('Advanced'), [
        row(t('Allow plugins loaded by hand'), '', [{ text: t('For people who make plugins. TwinDesk hasn’t checked these, and they can do anything you can on this computer.') }], [
          toggle(t('Allow plugins loaded by hand'), v.manual, async (on) => {
            if (on && !(await ask(t('Allow plugins loaded by hand?'), t('A plugin loaded by hand can read your files and what you type. Only load ones you made or trust.'), [], t('Allow')))) return draw();
            act({ do: 'allowManual', on });
          }, 'manual'),
        ]),
        v.manual ? row(t('Load a plugin'), '', [{ text: t('A .tdplugin file, or the twindesk-plugin.json in a plugin’s folder') }], [button(t('Choose…'), () => act({ do: 'manual' }), { disabled: !!v.working, key: 'load' })]) : null,
      ].filter(Boolean)));
    }
    return out.length ? out : [empty(t('Nothing found'))];
  }

  function updates() {
    const list = v.plugins.filter((p) => p.update && matches(p.name));
    if (!list.length) return [empty(t('Every plugin is up to date. The features that come with TwinDesk update with it.'))];
    return section('', list.map((p) => row(p.name, `${p.version} → ${p.update.version}`, [{ text: p.update.notes }], [updateButton(p)])));
  }

  function browse() {
    const out = [];
    out.push(...section(t('Comes with TwinDesk'), v.features.filter((f) => f.gone && matches(t(f.label))).map((f) => row(t(f.label), '', [f.restart ? { text: t('Restart needed') } : null], [
      button(t('Install'), () => act({ do: 'feature', id: f.id, on: true, gone: false }), { primary: true, key: 'in:' + f.id, label: `${t('Install')} ${t(f.label)}` }),
    ]))));
    const list = (v.store || []).filter((e) => !e.installed && matches(e.name, e.description, e.author));
    out.push(...section(t('Plugin store'), list.map((e) => row(e.name, e.version, [
      { text: e.description }, { text: [e.author, e.license].filter(Boolean).join(' · ') },
      e.version ? null : { text: e.why === 'newer' ? t('Needs a newer TwinDesk') : t('Not available for this computer') },
    ], [
      e.homepage ? button(t('Details'), () => window.open(e.homepage), { key: 'web:' + e.id, label: `${t('Details')} ${e.name}` }) : null,
      e.version ? button(v.working === e.id ? t('Installing…') : t('Install'), async () => {
        if (await ask(t('Install {name}?', { name: e.name }), e.needs.length ? t('It asks to:') : '', caps(e.needs), t('Install'))) act({ do: 'install', id: e.id });
      }, { primary: true, disabled: !!v.working, key: 'in:' + e.id, label: `${t('Install')} ${e.name}` }) : null,
    ].filter(Boolean)))));
    if (v.storeError && !v.store) out.push(empty(t('The plugin store can’t be reached right now.')), el('div', { className: 'empty' }, [button(t('Try again'), () => act({ do: 'refresh' }), { key: 'again' })]));
    else if (!v.store) out.push(empty(t('Loading…')));
    else if (!out.length) out.push(empty($('find').value.trim() ? t('Nothing found') : t('Everything in the store is installed.')));
    return out;
  }

  function draw(saved) {
    if (!v) return;
    const ups = v.plugins.filter((p) => p.update).length;
    $('tabs').replaceChildren(...[['installed', t('Installed')], ['browse', t('Browse')], ['updates', t('Updates')]].map(([id, name]) => {
      const b = el('button', { type: 'button', text: name, onclick: () => { tab = id; draw(); $('list').scrollTop = 0; } }, [id === 'updates' && ups ? el('span', { className: 'count', text: String(ups) }) : null]);
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(tab === id));
      b.dataset.key = 'tab:' + id;
      return b;
    }));
    const restart = v.features.some((f) => f.restart);
    $('bar').hidden = !error && !restart;
    $('bar').className = error ? 'bad' : '';
    $('bar').replaceChildren(el('span', { text: error || t('Restart TwinDesk to finish.') }), error ? '' : button(t('Restart'), () => act({ do: 'relaunch' }), { primary: true, key: 'restart' }));
    const list = $('list');
    const at = list.scrollTop;
    const f = document.activeElement;
    const key = f && f.dataset ? f.dataset.key : '';
    if (f && list.contains(f) && f.matches('input:not(.switch), select') && !busy && saved !== true) return; // being written in
    list.replaceChildren(...{ installed, updates, browse }[tab]().filter(Boolean));
    list.scrollTop = at;
    if (key && f !== $('find')) { const b = [...document.querySelectorAll('[data-key]')].find((x) => x.dataset.key === key); if (b) b.focus({ preventScroll: true }); }
  }

  $('find').placeholder = t('Search');
  $('find').setAttribute('aria-label', t('Search'));
  $('find').oninput = draw;
  window.plugins.onView((x) => { v = x; if (!document.querySelector('dialog')) draw(); });
  act({ do: 'get' });
})();
