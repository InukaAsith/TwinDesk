// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Terminal (docs/plugins-proposal.md, 2.1): a shell on another computer from this one (terminal.js: an ed25519 key
// handed over the paired link, `ssh twindesk` in ~/.ssh/config) and on this one from another (sshd.js: its key in
// authorized_keys, the OpenSSH server set up once), as a bundled plugin: Windows and Linux (./win, ./linux), and
// the Mac (./mac: client.js this way, server.js the other, with macOS's own Remote Login). Its ssh.* messages stay
// as they are.
// What stays the app's: its two switches (settings.terminal: allowMac, enabled), which pairs sync (one-to-one) or
// each pair keeps (Multi-device: shared/consent.js, read here through ctx.pairs); Multi-device's nicknames
// (shared/term-names.js) and the requests to open one here (pair asks), which the Mac shares.
// What only the app has, served by each main (ctx.app 'terminal'):
//   link    the session (one-to-one), or the selected device's (Multi-device); the Mac: server, its peer server
//   hub     Multi-device: the mesh (each computer's own link, which is selected)
//   names   Multi-device: the nicknames, alias(id, name) (`twindesk-<name>`); renamed: the 'termNames' event (ids)
//   ps      Windows: the app's PowerShell runner (windows/ps.js), for the OpenSSH server
//   scopedPeer()  the Mac in Multi-device: a peer for one device (mac/mesh/phones.js ScopedPhonePeer), bind(id) after
// Turned off, the keys it let in are taken out (nobody opens a shell here while it's off); not on quit.
'use strict';

const Hooks = require('../../app-hooks.js');
const { gate } = require('../../plugin-gate.js');

const OFF_VIEW = { status: 'off', message: '', command: 'ssh twindesk' };

// General › Modules had it: off there, off as a plugin.
exports.migrate = (old) => (((old && old.modules && old.modules.off) || []).includes('terminal') ? { $enabled: false } : {});

exports.activate = async (ctx, o = {}) => {
  const app = await ctx.app.ready('terminal');
  const S = ctx.appSettings('terminal');
  const g = gate();
  ctx.onStop(() => g.stop()); // closed even if starting fails part way (its listeners would keep the plugin in memory)
  let quitting = false;
  if (ctx.electron && ctx.electron.app) {
    const q = () => { quitting = true; };
    ctx.electron.app.on('before-quit', q);
    ctx.onStop(() => ctx.electron.app.removeListener('before-quit', q));
  }
  const side = ctx.system.os === 'mac' ? macSide(ctx, app, S, g, o) : pcSide(ctx, app, S, g, o);
  // This device forgotten (Connection's Forget): it may not log in any more.
  ctx.onStop(Hooks.on('forgotten', (id) => side.forgotten(id)));
  // Multi-device's Terminal page asks how a computer's Terminal stands (shared/term-mesh.js unit).
  ctx.hooks.provide('terminalUnit', (id) => side.unit(id));
  ctx.onStop(() => {
    g.stop(); // the app's link and mesh no longer reach these
    side.stop(!quitting);
  });
  ctx.state(() => side.view());
  ctx.handle('setup', () => side.setup()); // Windows and Linux: the OpenSSH server, set up once (a password or admin rights)
  ctx.handle('open', () => side.open()); // Open Terminal: a shell there
};

// Windows and Linux.
function pcSide(ctx, app, S, g, o) {
  const settings = { get terminal() { return S.get(); } }; // what the engines read (settings.terminal)
  const dir = ctx.system.os === 'win' ? './win' : './linux';
  const Sshd = o.Sshd || require(`${dir}/sshd.js`);
  const loadTerminal = () => o.Terminal || require(`${dir}/terminal.js`); // only once it's on
  const link = g.link(app.link);
  const refresh = () => ctx.refresh();

  let terminal = null; // this computer → another: one-to-one a Terminal, Multi-device one per computer
  let sshd = null; // another → this computer
  let unitOf = () => null; // Multi-device: a computer's Terminal
  if (app.hub) {
    const hub = g.hub(app.hub);
    const P = require('../../protocol.js');
    const SshConfig = require('../../sshconfig.js');
    const Terminal = loadTerminal();
    // One per computer (shared/papps-mesh.js), each with its own alias, `ssh twindesk-<name>`, and its own pair's
    // switch; `ssh twindesk` is the selected device's (#313).
    terminal = require('../../papps-mesh.js').appsSet({
      selectedId: () => hub.selectedId, empty: { status: 'no_mac', message: '', user: null, command: 'ssh ' + SshConfig.ALIAS },
      all: ['apply'], selected: ['open'],
    });
    unitOf = (id) => terminal.byId.get(id) || null;
    require('../../scoped-link.js').eachDevice(hub, (pid, scoped) => {
      const l = g.link(scoped); // its own link, gated too
      const x = hub.sessions.get(pid);
      if (!x || P.isPhoneOs(x.peerOs)) return;
      terminal.ensure(pid, () => new Terminal({
        link: l, settings, onChange: refresh, alias: app.names.alias(pid, x.displayName()),
        enabled: () => !!(ctx.pairs && ctx.pairs.get(pid, 'terminal', 'in')), isDefault: () => hub.selectedId === pid,
        address: () => (l.current && l.current.address) || '', peerName: () => (l.current && l.current.name) || '',
      }));
    });
    hub.on('selected', (pid) => { // `ssh twindesk`: the selected device's, or none
      const u = terminal.byId.get(pid);
      if (u) u.takeDefault();
      else try { SshConfig.setHost(null); } catch (_) { /* config not writable */ }
    });
    // Renamed (a nickname, here or on another computer): each one's alias again.
    ctx.onStop(Hooks.on('termNames', (ids) => {
      for (const id of ids || []) {
        const u = terminal.byId.get(id);
        const x = hub.sessions.get(id);
        if (u && x) u.rename(app.names.alias(id, x.displayName()));
      }
    }));
    sshd = new Sshd({ link, bus: hub.bus, consent: { get: (id, f, d) => !!(ctx.pairs && ctx.pairs.get(id, f, d)) }, settings, save: () => S.save(), onChange: refresh, ps: app.ps }); // every device's key, by its own pair
    if (ctx.pairs) ctx.pairs.onChange(() => { sshd.apply(); terminal.apply(); }); // a device's pair: its keys again
  } else {
    sshd = new Sshd({ link, settings, save: () => S.save(), onChange: refresh, ps: app.ps });
  }
  // One-to-one: made once its switch is on (Open a terminal on {name}).
  const loadOne = () => {
    if (app.hub || terminal || !S.get().enabled) return terminal;
    const Terminal = loadTerminal();
    terminal = new Terminal({ link, settings, onChange: refresh });
    terminal.apply();
    return terminal;
  };
  loadOne();
  // Its switches changed (its page, a pair's sync): each side again.
  S.onChange(() => { if (terminal) terminal.apply(); else loadOne(); sshd.apply(); refresh(); });
  const revoke = () => { try { const r = sshd.revokeAll(); if (r && r.catch) r.catch(() => {}); } catch (_) { /* nothing let in */ } };
  return {
    forgotten: () => revoke(),
    unit: (id) => { const u = unitOf(id); return u ? { ready: u.status === 'ready', why: u.status } : null; },
    stop: (revokeKeys) => { if (revokeKeys) revoke(); },
    view: () => ({ view: terminal ? terminal.view() : OFF_VIEW, server: sshd.view() }),
    setup: () => sshd.setup(),
    open: () => terminal && terminal.open(),
  };
}

// The Mac: this way ./mac/client.js (one per computer in Multi-device), the other ./mac/server.js, which lets keys
// into authorized_keys for macOS's own Remote Login (System Settings › General › Sharing).
function macSide(ctx, app, S, g, o) {
  const getSettings = () => ({ terminal: S.get() }); // what the engines read (getSettings().terminal)
  const Server = o.MacServer || require('./mac/server.js').Terminal;
  const SshClient = o.MacClient || require('./mac/client.js').SshClient;
  const peer = g.link(app.server);
  const refresh = () => ctx.refresh();
  const allowed = (id, dir) => !!(ctx.pairs && ctx.pairs.get(id, 'terminal', dir));
  let server;
  let client;
  if (app.hub) {
    const hub = g.hub(app.hub);
    const P = require('../../protocol.js');
    const SshConfig = require('../../sshconfig.js');
    server = new Server(peer, getSettings, { bus: hub.bus, consent: { get: (id, f, d) => (f === 'terminal' ? allowed(id, d) : false) } }); // every device's key, by its own pair
    // One per computer (shared/papps-mesh.js), each with its own alias, `ssh twindesk-<name>`, and its own pair's
    // switch; `ssh twindesk` is the selected device's (#313).
    client = require('../../papps-mesh.js').appsSet({
      selectedId: () => hub.selectedId, viewAs: 'getter', empty: { ready: false, why: null, user: null, alias: SshConfig.ALIAS },
      all: ['applySettings'], selected: ['openShell'],
    });
    const unit = (pid) => {
      const x = hub.sessions.get(pid);
      if (!x || P.isPhoneOs(x.peerOs)) return;
      client.ensure(pid, () => {
        const p = app.scopedPeer();
        const u = new SshClient(g.link(p), getSettings, {
          alias: app.names.alias(pid, x.displayName()), isDefault: () => hub.selectedId === pid, enabled: () => allowed(pid, 'in'),
        });
        p.bind(pid); // after it listens: its 'client' now
        return u;
      });
    };
    hub.bus.onPeer('welcome', unit);
    for (const x of hub.sessions.list()) if (x.connected) unit(x.id);
    hub.on('selected', (pid) => { // `ssh twindesk`: the selected device's, or none
      const u = client.byId.get(pid);
      if (u) u.takeDefault();
      else try { SshConfig.setHost(null); } catch (_) { /* config not writable */ }
    });
    ctx.onStop(Hooks.on('termNames', (ids) => {
      for (const id of ids || []) {
        const u = client.byId.get(id);
        const x = hub.sessions.get(id);
        if (u && x) u.rename(app.names.alias(id, x.displayName()));
      }
    }));
    if (ctx.pairs) ctx.pairs.onChange(() => { server.applySettings(); client.applySettings(); }); // a device's pair: its key again
  } else {
    server = new Server(peer, getSettings);
    client = new SshClient(peer, getSettings);
  }
  server.on('change', refresh);
  client.on('change', refresh);
  // Its switches changed (its page, a pair's switch or sync): each side again.
  S.onChange(() => { server.applySettings(); client.applySettings(); refresh(); });
  return {
    forgotten: (id) => { if (id) server.forget(String(id)); },
    unit: (id) => { const u = client.byId && client.byId.get(id); return u ? { ready: !!u.status.ready, why: u.status.why || '' } : null; },
    stop: (revokeKeys) => { server.stop(); if (revokeKeys) server.revokeAll(); },
    view: () => ({ view: server.view, toPc: client.view }),
    setup: () => null, // macOS's Remote Login: System Settings (the page's Settings button)
    open: () => client.openShell(),
  };
}
