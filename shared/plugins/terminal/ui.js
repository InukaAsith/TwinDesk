// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal tab, Windows and Linux: shells both ways as two direction cards, with any computer. The other
// computer → here: it opens a shell here (the OpenSSH server, ./win|linux/sshd.js). Here → the other computer:
// a shell there (./win|linux/terminal.js), also as `ssh twindesk` in any terminal. The Terminal plugin's
// window part: there while it runs. Its switches are the app's settings (setTerminal: pairs sync them); what
// stands now and its actions are the plugin's (TdPlugin('terminal')). Multi-device's part: shared/ui-term-mesh.js.
'use strict';

(function () {
if (/^Mac/.test(navigator.platform)) return; // the Mac's: ./ui-mac.js
const P = window.TdPlugin('terminal');
P.places(['terminal']);
const WIN = /^Win/.test(navigator.platform);
// What state.terminal was: the switches (the app's) with what stands now (the plugin's view and its server).
const T = (s) => { const x = P.state(s) || {}; return { ...(s.terminal || {}), ...(x.view || {}), server: x.server || {} }; };

UI.tab({
  id: 'terminal',
  wifiOnly: true, // over Bluetooth it can't work and doesn't move the session onto Wi-Fi: says so, with Connect with Wi-Fi Direct
  for: ['computer'], // another computer's (shared/ui-kinds.js)
  order: 60,
  title: I18n.t('Terminal'),
  color: 'linear-gradient(#3a3a3c, #1c1c1e)',
  desc: I18n.t('Open a terminal on the other computer.'),
  hidden: (s) => !P.running(s), // the plugin off (Plugins): gone
  badge: (s) => { const t = T(s); return t.status === 'unavailable' || t.status === 'error' ? 'warn' : t.status === 'ready' || (t.server.info && t.server.info.enabled) ? 'on' : ''; },
  build(body) {
    const { el, api } = UI;
    // Mac → PC (server here)
    const srvPill = el('span', { class: 'pill' });
    const setupBtn = UI.button(I18n.t('Set up'), () => P.call('setup'), 'small primary');
    const srvRow = UI.row(I18n.t('SSH server'), '', [srvPill, setupBtn]);
    const macRow = UI.row('', '');
    // PC → Mac (client here)
    const pill = el('span', { class: 'pill' });
    const openBtn = UI.button(I18n.t('Open Terminal'), () => P.call('open'), 'small primary');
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
    body.append(pair.el);
    // Multi-device: every computer of the mesh, asked and allowed one by one (shared/ui-term-mesh.js).
    const tm = window.TermMesh ? TermMesh.create() : null;
    if (tm) body.append(tm.el);
    const TEXT = { off: I18n.t('Off'), no_mac: I18n.t('Waiting for {name}'), waiting: I18n.t('Asking {name}…'), ready: I18n.t('Ready'), unavailable: I18n.t('Not available'), error: I18n.t('Problem') };
    const SRV = { running: I18n.t('Running'), stopped: I18n.t('Stopped'), missing: I18n.t('Not installed'), unknown: '' };
    // Multi-device: which device's terminal goes to which (shared/ui-matrix.js), as on Clipboard.
    const grid = window.MeshMatrix ? MeshMatrix.create({ feature: 'terminal', toggle: (id, f, dir, on) => UI.api.setConsent(id, f, dir, on) }) : null;
    const gridCard = grid ? UI.card(I18n.t('Devices'), [grid.el]) : null;
    if (gridCard) body.append(gridCard);
    return (s) => {
      if (gridCard) { gridCard.hidden = !s.mesh; if (s.mesh) grid.render(s.matrix); }
      if (tm) tm.render(s.termMesh);
      const t = T(s);
      const v = t.server;
      pair.update(s);
      srvPill.textContent = v.busy ? I18n.t('Setting up…') : SRV[v.service] || v.service;
      srvPill.className = 'pill ' + (v.service === 'running' ? 'good' : v.busy ? 'muted' : 'bad');
      setupBtn.hidden = v.service === 'running' || v.busy || !t.allowMac;
      srvRow.setHint(v.message ? I18n.t(v.message) : (v.service === 'running' ? '' : WIN ? I18n.t('Asks for administrator rights once') : I18n.t('Installs and starts OpenSSH. Asks for your password once')));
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
})();
