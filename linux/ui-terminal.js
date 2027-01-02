// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal tab (copy of windows/ui-terminal.js): shells both ways as two direction cards, with any
// computer. The other computer → here: it opens a shell here (the OpenSSH server, sshd.js).
// Here → the other computer: a shell there (terminal.js), also as `ssh twindesk` in any terminal.
'use strict';

UI.tab({
  id: 'terminal',
  wifiOnly: true, // over Bluetooth it can't work and doesn't move the session onto Wi-Fi: says so, with Connect with Wi-Fi Direct
  for: ['computer', 'android', 'ios'], // another computer's (shared/ui/ui-kinds.js); a phone's where this computer has a terminal for it
  hidden: (s) => UI.deviceKind(s) !== 'computer' && !(s.terminal && s.terminal.shells),
  order: 60,
  title: I18n.t('Terminal'),
  color: 'linear-gradient(#3a3a3c, #1c1c1e)',
  desc: I18n.t('Open a terminal on the other computer.'),
  badge: (s) => (s.terminal.status === 'unavailable' || s.terminal.status === 'error' ? 'warn' : s.terminal.status === 'ready' || (s.terminal.server.info && s.terminal.server.info.enabled) ? 'on' : ''),
  // General › Modules: switched off with the module (shared/ui/ui-modules.js), back on with it.
  moduleSwitch: { get: (s) => !!(s.terminal && (s.terminal.allowMac || s.terminal.enabled)), set: (v) => UI.api.setTerminal({ allowMac: v, enabled: v }) },
  build(body) {
    const { el, api } = UI;
    // What's between computers, and the phones that may open a terminal here (shared/ui/ui-term-mesh.js).
    const pcs = el('div', {}), phones = window.TermMesh ? TermMesh.phones() : null;
    pcs.style.display = 'contents';
    if (phones) body.append(phones.el);
    body.append(pcs);
    // Mac → PC (server here)
    const srvPill = el('span', { class: 'pill' });
    const setupBtn = UI.button(I18n.t('Set up'), () => api.setupSshd(), 'small primary');
    const srvRow = UI.row(I18n.t('SSH server'), '', [srvPill, setupBtn]);
    const macRow = UI.row('', '');
    // PC → Mac (client here)
    const pill = el('span', { class: 'pill' });
    const openBtn = UI.button(I18n.t('Open Terminal'), () => api.openTerminal(), 'small primary');
    const status = UI.row(I18n.t('Shell on {name}'), '', [pill, openBtn]);
    const cmdRow = UI.row(I18n.t('In any terminal'), '', [el('code', { class: 'mono', text: 'ssh twindesk' })]);
    const pair = UI.dirCards(
      { on: { get: (s) => s.terminal.allowMac, set: (v) => api.setTerminal({ allowMac: v }) }, label: I18n.t('Let {name} open a terminal on {me}'), rows: [
        srvRow,
        macRow,
      ] },
      { on: { get: (s) => s.terminal.enabled, set: (v) => api.setTerminal({ enabled: v }) }, label: I18n.t('Open a terminal on {name} from {me}'), rows: [
        status,
        cmdRow,
      ] },
    );
    const one = el('div', {}, [pair.el]);
    pcs.append(one);
    // Multi-device: every computer of the mesh, asked and allowed one by one (shared/ui/ui-term-mesh.js).
    const tm = window.TermMesh ? TermMesh.create() : null;
    if (tm) pcs.append(tm.el);
    const TEXT = { off: I18n.t('Off'), no_mac: I18n.t('Waiting for {name}'), waiting: I18n.t('Asking {name}…'), ready: I18n.t('Ready'), unavailable: I18n.t('Not available'), error: I18n.t('Problem') };
    const SRV = { running: I18n.t('Running'), stopped: I18n.t('Stopped'), missing: I18n.t('Not installed'), unknown: '' };
    // Multi-device: which device's terminal goes to which (shared/ui/ui-matrix.js), as on Clipboard.
    const grid = window.MeshMatrix ? MeshMatrix.create({ feature: 'terminal', toggle: (id, f, dir, on) => UI.api.setConsent(id, f, dir, on) }) : null;
    const gridCard = grid ? UI.card(I18n.t('Devices'), [grid.el]) : null;
    if (gridCard) pcs.append(gridCard);
    return (s) => {
      if (phones) phones.render(s);
      one.hidden = UI.deviceKind(s) !== 'computer'; // with a phone: its switch above, and Multi-device's computers
      if (gridCard) { gridCard.hidden = !s.mesh; if (s.mesh) grid.render(s.matrix); }
      if (tm) tm.render(s.termMesh);
      const t = s.terminal;
      const v = t.server;
      pair.update(s);
      srvPill.textContent = v.busy ? I18n.t('Setting up…') : SRV[v.service] || v.service;
      srvPill.className = 'pill ' + (v.service === 'running' ? 'good' : v.busy ? 'muted' : 'bad');
      setupBtn.hidden = v.service === 'running' || v.busy || !t.allowMac;
      srvRow.setHint(v.message ? I18n.t(v.message) : (v.service === 'running' ? '' : I18n.t('Installs and starts OpenSSH. Asks for your password once')));
      macRow.hidden = !t.allowMac;
      macRow.label.textContent = v.info && v.info.enabled ? I18n.t('Ready') : v.macAsked ? I18n.t('Not ready yet') : I18n.t('Waiting for {name}');
      macRow.setHint(v.macAsked && !(v.info && v.info.enabled) && v.service !== 'running' ? I18n.t('Set up the SSH server first') : '');

      pill.textContent = TEXT[t.status] || t.status;
      pill.className = 'pill ' + (t.status === 'ready' ? 'good' : t.status === 'unavailable' || t.status === 'error' ? 'bad' : 'muted');
      openBtn.disabled = t.status !== 'ready';
      status.setHint(t.message ? I18n.t(t.message) : (t.status === 'ready' ? I18n.t('As {user}', { user: t.user }) : t.status === 'unavailable' ? (UI.peer(s).os === 'mac' ? I18n.t('Turn on Remote Login on {name}') : I18n.t('Set up the SSH server on {name}')) : ''));
      cmdRow.hidden = t.status !== 'ready';
    };
  },
});
