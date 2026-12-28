// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The web devices as plugins' phone pages see them (shared/plugin-phone.js): who's connected, send, hear.
// Only those pages: for the rest of a plugin a web device isn't a connected device. The page's files come over
// http from here (/pp/<key>/<file>), each plugin's behind a key of its own for one device, into a frame that is
// cut off from TwinDesk's own page and from every other address (webhub.js _plugin, web/app.js).
//   ready(net) once there is a hub; whenReady(fn) for the plugin host. Either may come first, or never.
'use strict';

const crypto = require('crypto');

class PluginNet {
  // hub: {send(id, m), name(id) → its name or null when it isn't connected, ids(), note(id, m)}
  constructor(hub) {
    this.hub = hub;
    this.keys = new Map(); // key → {dev, p}
    this.message = null; // (m, from), up(id), down(id), file(id, dev, name) → {path, html} | null: the plugin host's
    this.up = null;
    this.down = null;
    this.file = null;
  }

  ids() { return this.hub.ids(); }
  info(id) { return { name: this.hub.name(id) || '', os: 'web' }; }
  ble() { return false; }

  send(id, m) {
    if (!this.hub.ids().includes(id)) return false;
    if (m.k === 'pages') {
      this.told = true;
      const { scenes, ...rest } = m; // a flicked file's animation is the apps' own
      m = { ...rest, pages: m.pages.map(({ files, ...p }) => ({ ...p, url: `/pp/${this._key(id, p.p)}/${p.html.split('/').map(encodeURIComponent).join('/')}` })) };
    }
    if (m.k === 'ask' || m.k === 'notify') this.hub.note(id, m);
    return this.hub.send(id, m);
  }

  _key(dev, p) {
    for (const [k, v] of this.keys) if (v.dev === dev && v.p === p) return k;
    const k = crypto.randomBytes(18).toString('base64url');
    this.keys.set(k, { dev, p });
    return k;
  }

  // '<key>/<file>' → {key, name, path, html}, or null: no such page, or its device isn't here or may no longer.
  find(rest) {
    const i = rest.indexOf('/');
    const at = i > 0 && this.keys.get(rest.slice(0, i));
    if (!at || !this.file || !this.hub.ids().includes(at.dev)) return null;
    const name = rest.slice(i + 1);
    const f = this.file(at.p, at.dev, name);
    return f && { key: rest.slice(0, i), name, ...f };
  }

  // A device's page opened or came back: what there is for it now, also when that's nothing.
  hello(dev) {
    this.told = false;
    if (this.up) this.up(dev);
    if (!this.told) this.hub.send(dev, { t: 'plugin.ph', k: 'pages', pages: [] });
  }

  gone(dev) { if (this.down) this.down(dev); } // its keys stay, for a page still open when it's back
}

let net = null;
let wait = null;
module.exports = {
  PluginNet,
  ready(n) { net = n; if (wait) wait(n); },
  whenReady(fn) { wait = fn; if (net) fn(net); },
};
