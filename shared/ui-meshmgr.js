// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Mesh managers on computers (shared/mesh-manage.js) and Biometric unlock from this computer
// (shared/unlock-client.js):
//   MeshManagers.create({ set(id, {name, cls, perms} | null) })   Multi-device › Mesh managers: who manages
//     the mesh (phones by default, computers once made one) and what each may do. state.manage.managers
//   UnlockPeers.create({ on(v), unlock(id) })   Unlock other computers: the switch and the computers this one
//     may unlock (Touch ID on a Mac, Windows Hello). state.unlocker. One-to-one: on Overview
//   The Mesh manager tab (Multi-device): only on a computer the mesh made a manager (state.manage.me): the
//     mesh's computers with what it may do there, pairings waiting, and Unlock.
'use strict';

(function () {
  const t = (k, v) => I18n.t(k, v);
  const PERMS = [['power', 'Power'], ['pairing', 'Pairings'], ['layout', 'Layout'], ['unlock', 'Unlock']];
  const PERM_HINT = { power: 'Wake, lock, sleep, restart, shut down', pairing: 'Answer a pairing, remove a device', layout: 'Arrange the layout', unlock: 'Biometric unlock of the others' };
  const WHY = {
    off: 'It doesn’t let devices manage it', revoked: 'Not allowed: a mesh manager without that permission, or revoked there',
    cant: 'It can’t do that', nothing: 'Nothing to do', timeout: 'It didn’t answer', offline: 'Not connected', unknown: 'An older TwinDesk there',
  };

  function managers(opts) {
    const el = UI.el('div', { class: 'mm-managers' });
    let lastKey = '';
    function render(m) {
      if (!m || !Array.isArray(m.managers)) { el.hidden = true; return; }
      el.hidden = false;
      const key = JSON.stringify(m.managers);
      if (key === lastKey) return;
      lastKey = key;
      const rows = [];
      for (const d of m.managers) {
        const on = !!d.perms;
        const sw = UI.switch((v) => opts.set(d.id, v ? { name: d.name, cls: d.cls, perms: d.cls === 'phone' ? { power: true, pairing: true, layout: true, unlock: true } : { power: true, pairing: false, layout: false, unlock: false } } : { name: d.name, cls: d.cls, perms: null }), { label: t('Mesh manager') });
        sw.set(on);
        const what = d.self ? t('This computer') : d.cls === 'phone' ? t('Phone') : t('Computer');
        const row = UI.row(d.name, on ? what + ', ' + t('mesh manager') : what, [sw]);
        const label = row.querySelector && row.querySelector('.row-label, .label');
        if (label) label.setAttribute('data-literal', '');
        rows.push(row);
        if (on) {
          const chips = UI.el('div', { class: 'mm-perms' });
          for (const [p, name] of PERMS) {
            const c = UI.switch((v) => opts.set(d.id, { name: d.name, cls: d.cls, perms: { ...d.perms, [p]: v } }), { label: t(name) });
            c.set(!!d.perms[p]);
            chips.append(UI.row(t(name), t(PERM_HINT[p]), [c]));
          }
          rows.push(chips);
        }
      }
      el.replaceChildren(...rows);
    }
    return { el, render };
  }

  function unlockPeers(opts) {
    const el = UI.el('div', { class: 'unlock-peers' });
    const sw = UI.switch((v) => opts.on(v), { label: t('Unlock other computers') });
    const head = UI.row(t('Unlock other computers'), '', [sw]);
    const list = UI.el('div');
    const note = UI.note('info', '');
    el.append(head, list, note);
    function render(u) {
      if (!u) { el.hidden = true; return; }
      el.hidden = false;
      const how = u.kind === 'hello' ? t('Windows Hello') : t('Touch ID');
      sw.set(!!u.on);
      sw.disable(!u.can && !u.on);
      head.setHint(!u.can ? (u.kind === 'hello' ? t('Set up Windows Hello on this PC first') : t('Set up Touch ID on this Mac first'))
        : u.on ? t('{how} unlocks computers with Full KVM that allow computers. Add this computer from their Full KVM tab', { how })
          : t('Off: other computers can’t ask this one to unlock them'));
      const rows = [];
      if (u.on) {
        for (const c of u.targets || []) {
          const status = !c.set ? (c.on ? t('Not added yet: add this computer from its Full KVM tab') : (c.off ? t(c.off) : t('No Biometric unlock there')))
            : !c.on ? t(c.off || 'Not available right now') : c.locked ? t('Locked') : t('Unlocked');
          const b = UI.button(t('Unlock'), () => opts.unlock(c.id), 'small');
          b.disabled = !(c.set && c.on && c.locked) || !!u.busy;
          const r = UI.row(c.name, status, c.set ? [b] : []);
          const label = r.querySelector && r.querySelector('.row-label, .label');
          if (label) label.setAttribute('data-literal', '');
          rows.push(r);
        }
      }
      list.replaceChildren(...rows);
      note.set(u.busy ? t('Confirm with {how}…', { how }) : (u.note ? t(u.note) : ''));
    }
    return { el, render };
  }

  window.MeshManagers = { create: managers };
  window.UnlockPeers = { create: unlockPeers };

  if (!window.UI || !UI.tab) return;
  UI.tab({
    id: 'meshmgr',
    group: 'More',
    order: 94,
    title: t('Mesh manager'),
    heading: t('Mesh manager'),
    icon: 'overview',
    color: 'linear-gradient(#5e5ce6, #3634a3)',
    desc: t('Every computer of the mesh, and what this one may do there'),
    hidden: (s) => !(s.manage && s.manage.me),
    build(body) {
      const { api } = UI;
      const list = UI.el('div');
      const result = UI.note('warn', '');
      const unlock = unlockPeers({ on: (v) => api.unlocker && api.unlocker('on', v), unlock: (id) => api.unlocker && api.unlocker('unlock', id) });
      const permsLine = UI.row(t('This computer may'), '', []);
      body.append(
        UI.card(t('Computers'), [list, result]),
        UI.card(t('Biometric unlock'), [unlock.el]),
        UI.card(t('Permissions'), [permsLine]),
      );
      const go = (to, what, dev) => api.setManage({ act: { to, do: what, dev: dev || '' } });
      let lastKey = '';
      return (s) => {
        const m = s.manage || {};
        const me = m.me || {};
        permsLine.setHint(PERMS.filter(([p]) => me[p]).map(([, n]) => t(n)).join(', ') || t('Nothing yet'));
        unlock.render(me.unlock ? s.unlocker : null);
        result.set(m.result ? t(WHY[m.result] || m.result) : '');
        const v = m.view;
        const key = JSON.stringify([v && v.devices, me]);
        if (key === lastKey) return;
        lastKey = key;
        const rows = [];
        for (const d of (v && v.devices) || []) {
          const can = d.can || {};
          const acts = [];
          const add = (what, label, need) => { if (can[what] && me[need]) acts.push(UI.button(t(label), () => go(d.id, what), 'small')); };
          add('wake', 'Wake', 'power');
          add('lock', 'Lock', 'power');
          add('sleep', 'Sleep', 'power');
          add('restart', 'Restart', 'power');
          add('shutdown', 'Shut down', 'power');
          const batt = Number.isInteger(d.battery) ? ', ' + (d.charging ? t('Battery {percent}%, charging', { percent: d.battery }) : t('Battery {percent}%', { percent: d.battery })) : '';
          const state = (d.self ? t('This computer') : !d.online ? t('Not connected') : !d.on ? t('Doesn’t let devices manage it') : t('Connected')) + batt;
          const r = UI.row(d.name, state, acts);
          const label = r.querySelector && r.querySelector('.row-label, .label');
          if (label) label.setAttribute('data-literal', '');
          rows.push(r);
          if (d.pending && me.pairing) {
            rows.push(UI.row(t('{name} wants to pair with {computer}', { name: d.pending.name, computer: d.name }), t('Code {code}: check it’s the one on {name}', { code: d.pending.code, name: d.pending.name }), [
              UI.button(t('Allow'), () => go(d.id, 'approve'), 'small'),
              UI.button(t('Deny'), () => go(d.id, 'deny'), 'small'),
            ]));
          }
        }
        list.replaceChildren(...rows);
      };
    },
  });
})();
