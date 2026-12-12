// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Whether a plugin works between this device and another, and what would fix it: the pair status that plugin pages,
// the device bar and the Debug tools show (docs/plugins-proposal.md: devices and plugins). Pure: the plugin host
// (shared/plugin-host.js) gives it what it knows, from each device's plugin.hi (`ps`: every plugin installed there,
// with its version and state).
//
//   pairStatus({ id, pair, here, peer }) → { mode, here, there, ok, fix }
//     id     the plugin's id
//     pair   its manifest's { mode: 'both' | 'one' | 'none' | 'with', with? } (shared/plugin-model.js)
//     here   its state on this device: 'on' | 'off' | 'error' | 'unfit' (doesn't fit this system)
//     peer   the other device: { online, phone, older, plugins: { id: { v, state } } }
//              phone: a phone or tablet, whose app has its side built in;
//              older: a TwinDesk that sends no states (before plugins told them; its features are built in)
//   there    'on' | 'off' | 'error' | 'unfit' | 'missing' (not installed there) | 'offline' | 'builtin' (a phone's
//            app) | 'older' | 'n/a' (it needs nothing there)
//   ok       it works with that device now (never while it's off-line: nothing works with a device that isn't there)
//   fix      what would make it work: 'turnOnHere' | 'askThere' (perm.ask plugin.on) | 'updateThere' | 'checkThere'
//            (it failed there) | 'wake' (a computer off-line) | 'connect' (a phone off-line: open its app) | '' (nothing
//            to do, or nothing TwinDesk can do)
'use strict';

const HERE = ['on', 'off', 'error', 'unfit'];

function thereOf(id, pair, peer) {
  if (!peer || !peer.online) return 'offline';
  if (peer.phone) return 'builtin';
  if (peer.older) return 'older';
  const want = pair.mode === 'with' ? pair.with : id;
  const p = peer.plugins && peer.plugins[want];
  return p ? (HERE.includes(p.state) ? p.state : 'off') : 'missing';
}

function pairStatus({ id, pair = { mode: 'none' }, here, peer }) {
  const mode = ['both', 'one', 'none', 'with'].includes(pair.mode) ? pair.mode : 'none';
  here = HERE.includes(here) ? here : 'off';
  const there = mode === 'none' ? 'n/a' : thereOf(id, { ...pair, mode }, peer);
  const needsThere = mode === 'both' || mode === 'with';
  const thereOk = ['on', 'builtin', 'older'].includes(there);
  const ok = here === 'on' && there !== 'offline' && (!needsThere || thereOk);
  let fix = '';
  if (here === 'off') fix = 'turnOnHere';
  else if (here === 'on' && there === 'offline') fix = peer && peer.phone ? 'connect' : 'wake';
  else if (here === 'on' && needsThere && !thereOk) {
    fix = there === 'off' ? 'askThere' : there === 'missing' ? 'updateThere' : there === 'error' ? 'checkThere' : '';
  }
  return { mode, here, there, ok, fix };
}

module.exports = { pairStatus };
