// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal tab: shells both ways, no passwords — keys travel over the paired link.
'use strict';

UI.tab({
  id: 'terminal',
  wifiOnly: true, // over Bluetooth it can't work and doesn't move the session onto Wi-Fi: says so, with Connect with Wi-Fi Direct
  for: ['computer', 'android', 'ios'], // another computer's (shared/ui/ui-kinds.js); a phone's where this computer has a terminal for it
  hidden: (s) => UI.deviceKind(s) !== 'computer' && !(s.terminal && s.terminal.shells),
  group: 'More',
  order: 60,
  title: I18n.t('Terminal'),
  desc: I18n.t('Open a shell on the other computer. No passwords needed.'),
  color: 'linear-gradient(#3a3a3c, #1c1c1e)',
  badge: (s) => (s.terminal && (s.terminal.allowPc || s.terminal.connectPc) ? 'on' : ''),
  // General › Modules: switched off with the module (shared/ui/ui-modules.js), back on with it.
  moduleSwitch: { get: (s) => !!(s.terminal && (s.terminal.allowPc || s.terminal.connectPc)), set: (v) => UI.api.setTerminal({ allowPc: v, connectPc: v }) },
  build(body) {
    const { el, api } = UI;
    // What's between computers, and the phones that may open a terminal here (shared/ui/ui-term-mesh.js).
    const pcs = el('div', {}), phones = window.TermMesh ? TermMesh.phones() : null;
    pcs.style.display = 'contents';
    if (phones) body.append(phones.el);
    body.append(pcs);
    const outSw = UI.switch((v) => api.setTerminal({ connectPc: v }), { label: I18n.t('Open shells there') });
    const shellBtn = UI.button(I18n.t('Open'), () => api.openPcShell(), 'small');
    const outRow = UI.row(I18n.t('Open shells on {name} from {me}'), '', [outSw], { literalHint: true });
    const cmdRow = UI.row(I18n.t('In Terminal'), '', [el('code', { class: 'mono', text: 'ssh twindesk' }), shellBtn]);
    const inSw = UI.switch((v) => api.setTerminal({ allowPc: v }), { label: I18n.t('Allow shells here') });
    const inRow = UI.row(I18n.t('Let {name} open shells on {me}'), '', [inSw], { literalHint: true });
    const rl = UI.row(I18n.t('Remote Login'), '', [UI.button(I18n.t('Settings'), () => api.openSharingSettings(), 'small')]);
    const how = UI.row(I18n.t('On {name}'), '', [el('code', { class: 'mono', text: 'ssh twindesk' })]);
    const one = el('div', {}, [UI.pair(
      UI.dir('m2w', [outRow, cmdRow]),
      UI.dir('w2m', [inRow, rl, how]),
    )]);
    pcs.append(one);
    // Multi-device: every computer of the mesh, asked and allowed one by one (shared/ui/ui-term-mesh.js).
    const tm = window.TermMesh ? TermMesh.create() : null;
    if (tm) pcs.append(tm.el);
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
      if (!t) return;
      const pc = UI.peer(s).name;
      const o = t.toPc || {};
      outSw.set(t.connectPc);
      shellBtn.hidden = !o.ready;
      const WHY = { waiting: I18n.t('Waiting for {device}…', { device: pc }), not_allowed: I18n.t('Turned off on {device}', { device: pc }), remote_login_off: UI.peer(s).os === 'mac' ? I18n.t('Turn on Remote Login on {device}', { device: pc }) : I18n.t('Set up the SSH server in TwinDesk on {device}', { device: pc }),
        bluetooth: I18n.t('The terminal doesn’t work over Bluetooth. Connect with Wi-Fi Direct, or join {device}’s network.', { device: pc }) };
      outRow.setHint(!t.connectPc ? '' : o.ready ? I18n.t('Ready, signed in as {user}', { user: o.user }) : WHY[o.why] || (o.why ? I18n.t('Not ready: {why}', { why: o.why }) : I18n.t('Waiting for {device}', { device: pc })));
      cmdRow.setHint('');
      inSw.set(t.allowPc);
      inRow.setHint(!t.allowPc ? '' : t.installed ? I18n.t('Ready') : I18n.t('Turn on Terminal in TwinDesk on {device}', { device: pc }));
      rl.setHint(t.remoteLogin ? I18n.t('On') : t.remoteLogin === false ? I18n.t('Off. Turn it on in Sharing settings.') : '');
    };
  },
});
