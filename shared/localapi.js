// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// General › Local API (Mac, Windows, Linux; off unless switched on): for the person's own scripts
// and tools on this computer (a Shortcut, a script, a launcher) to use TwinDesk:
//   GET  /v1/status                      → {connected, device}
//   POST /v1/send       {"paths": [...]} → the files go as Send files does (or wait for the device)
//   POST /v1/clipboard  {"text": "…"}    → on this computer's clipboard, shared by Clipboard's rules
//   POST /v1/task-alert/start|finish|cancel → terminal task alerts to the phones (shared/task-alerts.js);
//        bin/twindesk-notify in TwinDesk's folder wraps a command with them (shared/twindesk-notify.js)
//   GET  /v1/plugins                     → [{id, version, on, ops}] (shared/plugin-host.js)
//   POST /v1/plugins/<id>/<op>  {…}      → what the plugin's handler answers (a plugin on, with localApi)
//   POST /v1/plugins/<id>/tools/<op> {device, args} → {data} or {data, bin (base64), mime}: one of a
//        plugin's tools, here or on a device of the mesh (tools/twindesk-mcp lists them for agents)
// One-to-one (the other device's id is "peer") and Multi-device (shared/mesh-control-api.js):
//   GET  /v1/pair                        → {deviceId: {feature: {out, in}}} every pair's switches
//   POST /v1/pair    {id, feature, dir, on} → that device's switches after the change
//   GET  /v1/audio                       → {send, receive, muteLocal, micSend, micReceive, volume, peers}
//   POST /v1/audio   {micSend?, …, peers?} → the same after the change (shared/mesh-control-api.js)
//   GET  /v1/kvm                         → {mode, partner, selected} where the keyboard and mouse are
// Multi-device, with Debug (docs/debug.md; the code agent's MCP server, tools/twindesk-mcp):
//   GET  /v1/layout                      → {rev, by, cells, grid, cursor} the shared screen grid (docs/local-api.md)
//   POST /v1/layout  {cells, cursor?}    → the new layout after the change (Multi-device only)
//   GET  /v1/debug/devices               → [{id, name, os, state, via, hello}] every device of the mesh
//   POST /v1/debug/ask  {to, op, args}   → {ok, data, bin?: base64} (to: a device's id or name, or 'self')
//   POST /v1/debug/request {to, what, args, why, wait} → {ok, until?, error?} asks that device to allow it
//     (shared/perm-asks.js); waits up to `wait` s for the person there
// Only this computer: it listens on 127.0.0.1, on a port of its own, and wants the key with every
// request (Authorization: Bearer <key>). Both are written to local-api.json in TwinDesk's own folder
// (readable by this user only), and the key is new each time it starts. A web page can't use it:
// anything a browser sends (an Origin or Sec-Fetch-* header, a Host that isn't 127.0.0.1/localhost)
// is refused, and requests must be JSON.
// Off: no socket, no file.
'use strict';
const AtomicFile = require('./atomicfile.js');

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const MAX_BODY = 256 * 1024;
const FILE = 'local-api.json';

class LocalApi {
  // dir: TwinDesk's own folder (userData). actions: {status() → {connected, device}, send(paths) →
  // 'sent'|'queued'|null, clipboard(text)}, and in Multi-device debug: {devices() → Promise<[…]>,
  // ask(to, op, args) → Promise<{ok, data, bin?}>}. Any of them may answer a promise.
  constructor({ dir, actions, runtime }) {
    this.dir = dir;
    this.runtime = runtime || ''; // the launcher's runtime (default: this process's own binary)
    this.notify = '';
    this.actions = actions;
    this.server = null;
    this.port = 0;
    this.token = '';
  }

  get file() { return path.join(this.dir, FILE); }
  get on() { return !!this.server; }

  apply(on) { return on ? this.start() : this.stop(); }

  start() {
    if (this.server) return Promise.resolve(this.port);
    this.token = crypto.randomBytes(24).toString('hex');
    const server = http.createServer((req, res) => this._handle(req, res));
    server.headersTimeout = 10000;
    server.requestTimeout = 15000;
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', (e) => { this.server = null; reject(e); });
      server.listen(0, '127.0.0.1', () => {
        this.port = server.address().port;
        try {
          // Whole or not at all: a script reading it as it's written never gets half a key.
          AtomicFile.write(this.file, JSON.stringify({ url: `http://127.0.0.1:${this.port}/v1/`, port: this.port, key: this.token }, null, 2) + '\n', { mode: 0o600 });
          try { fs.chmodSync(this.file, 0o600); } catch (_) { /* Windows: the user's own folder */ }
        } catch (e) { console.error('[api] ' + e.message); }
        this._launcher();
        resolve(this.port);
      });
    });
  }

  stop() {
    const s = this.server;
    this.server = null;
    this.port = 0;
    this.token = '';
    try { fs.rmSync(this.file, { force: true }); } catch (_) {}
    return new Promise((resolve) => (s ? s.close(() => resolve()) : resolve()));
  }

  // bin/twindesk-notify (twindesk-notify.cmd on Windows): runs shared/twindesk-notify.js with this
  // app's own runtime, so a terminal needs no Node.js. Written again on each start (the app may
  // have moved or been updated); left in place when the API stops, where it says to turn it on.
  _launcher() {
    this.notify = '';
    if (!this.actions.taskAlerts) return;
    try {
      const bin = path.join(this.dir, 'bin');
      fs.mkdirSync(bin, { recursive: true });
      const script = path.join(bin, 'twindesk-notify.js');
      fs.writeFileSync(script, fs.readFileSync(path.join(__dirname, 'twindesk-notify.js')));
      const exe = this.runtime || process.execPath;
      if (process.platform === 'win32') {
        this.notify = path.join(bin, 'twindesk-notify.cmd');
        fs.writeFileSync(this.notify, `@echo off\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${exe}" "%~dp0twindesk-notify.js" %*\r\n`);
      } else {
        this.notify = path.join(bin, 'twindesk-notify');
        const q = (p) => "'" + p.replace(/'/g, "'\\''") + "'";
        fs.writeFileSync(this.notify, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${q(exe)} ${q(script)} "$@"\n`, { mode: 0o755 });
        fs.chmodSync(this.notify, 0o755);
      }
    } catch (e) { this.notify = ''; console.error('[api] launcher: ' + e.message); }
  }

  view() { return { on: this.on, file: this.on ? this.file : '', notify: this.on ? this.notify || '' : '' }; }

  _handle(req, res) {
    const send = (code, body) => {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    const h = req.headers;
    // A browser: never (a page could otherwise try ports on 127.0.0.1).
    if (h.origin || h['sec-fetch-site'] || h['sec-fetch-mode'] || h.referer) return send(403, { error: 'not from a browser' });
    const host = String(h.host || '').toLowerCase();
    if (host !== `127.0.0.1:${this.port}` && host !== `localhost:${this.port}`) return send(403, { error: 'host' });
    const auth = /^Bearer ([0-9a-f]{48})$/i.exec(String(h.authorization || ''));
    if (!auth || !this.token || !crypto.timingSafeEqual(Buffer.from(auth[1].toLowerCase()), Buffer.from(this.token))) return send(401, { error: 'key' });
    const route = `${req.method} ${String(req.url || '').split('?')[0]}`;
    const answer = (p) => Promise.resolve(p).then((v) => send(200, v), (e) => send(500, { error: e.message || String(e) }));
    if (route === 'GET /v1/status') return answer(this.actions.status());
    if (route === 'GET /v1/layout') {
      if (!this.actions.layout || !this.actions.layout.get) return send(404, { error: 'not in Multi-device' });
      const v = this.actions.layout.get();
      return v && v.error ? send(404, { error: v.error }) : answer(v);
    }
    if (route === 'GET /v1/plugins') return this.actions.plugins ? answer(this.actions.plugins.apiList()) : send(404, { error: 'no plugins' });
    const control = this.actions.control; // pairs, sound, keyboard and mouse (shared/mesh-control-api.js)
    if (route === 'GET /v1/pair' || route === 'GET /v1/audio' || route === 'GET /v1/kvm') {
      if (!control) return send(404, { error: 'not in Multi-device' });
      return answer(control[route.slice(8)].get());
    }
    if (route === 'GET /v1/debug/devices') return this.actions.debug ? answer(this.actions.debug.devices()) : send(404, { error: 'not in Multi-device' });
    if (req.method !== 'POST') return send(404, { error: 'not found' });
    if (!/^application\/json\b/i.test(String(h['content-type'] || ''))) return send(415, { error: 'JSON only' });
    const token = this.token;
    let size = 0;
    const parts = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { send(413, { error: 'too large' }); req.destroy(); return; }
      parts.push(c);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return;
      let body;
      try { body = JSON.parse(Buffer.concat(parts).toString('utf8') || '{}'); } catch (_) { return send(400, { error: 'bad JSON' }); }
      if (!body || typeof body !== 'object') return send(400, { error: 'bad JSON' });
      try {
        if (this.actions.taskAlerts && (route === 'POST /v1/task-alert/start' || route === 'POST /v1/task-alert/finish' || route === 'POST /v1/task-alert/cancel')) {
          if (this.token !== token) return send(401, { error: 'Local API restarted' });
          const taskAlerts = this.actions.taskAlerts;
          const result = route.endsWith('/start') ? taskAlerts.start(body)
            : route.endsWith('/cancel') ? taskAlerts.cancel(body) : taskAlerts.finish(body);
          return send(result.code, result.body);
        }
        if (route === 'POST /v1/send') {
          const paths = (Array.isArray(body.paths) ? body.paths : []).filter((p) => typeof p === 'string' && path.isAbsolute(p) && fs.existsSync(p)).slice(0, 1000);
          if (!paths.length) return send(400, { error: 'no files' });
          const host = this.actions.plugins; // the Files plugin sends them: off, nothing is kept to send later
          if (host && host.running && !host.running('files')) return send(409, { error: 'plugin off: files' });
          return answer(Promise.resolve(this.actions.send(paths)).then((r) => ({ ok: r !== null && r !== false, status: r || 'not sent' })));
        }
        if (route === 'POST /v1/debug/ask') {
          if (!this.actions.debug) return send(404, { error: 'not in Multi-device' });
          if (typeof body.to !== 'string' || typeof body.op !== 'string') return send(400, { error: 'to and op' });
          return answer(this.actions.debug.ask(body.to, body.op, body.args && typeof body.args === 'object' ? body.args : {}));
        }
        if (route === 'POST /v1/debug/request') {
          if (!this.actions.debug || !this.actions.debug.request) return send(404, { error: 'not in Multi-device' });
          if (typeof body.to !== 'string' || typeof body.what !== 'string') return send(400, { error: 'to and what' });
          return answer(this.actions.debug.request(body.to, body.what, body.args && typeof body.args === 'object' ? body.args : {}, typeof body.why === 'string' ? body.why : '', Number(body.wait) || 120));
        }
        if (route === 'POST /v1/debug/update') { // an installer of this computer, sent and installed there (docs/debug.md)
          if (!this.actions.debug || !this.actions.debug.update) return send(404, { error: 'not in Multi-device' });
          if (typeof body.to !== 'string' || typeof body.path !== 'string' || !path.isAbsolute(body.path) || !fs.existsSync(body.path)) return send(400, { error: 'to and an absolute path' });
          return answer(this.actions.debug.update(body.to, body.path, body.force === true));
        }
        if (route === 'POST /v1/debug/job') {
          if (!this.actions.debug || !this.actions.debug.job) return send(404, { error: 'not in Multi-device' });
          return answer(this.actions.debug.job(body.job));
        }
        const tool = /^POST \/v1\/plugins\/([a-z][a-z0-9-]{1,39})\/tools\/([a-zA-Z][\w.-]{0,63})$/.exec(route);
        if (tool) {
          if (!this.actions.plugins) return send(404, { error: 'no plugins' });
          if (body.device !== undefined && typeof body.device !== 'string') return send(400, { error: 'device' });
          return Promise.resolve(this.actions.plugins.tool(tool[1], tool[2], body.device, body.args)).then((r) => send(r.code, r.body), (e) => send(500, { error: e.message || String(e) }));
        }
        const plug = /^POST \/v1\/plugins\/([a-z][a-z0-9-]{1,39})\/([a-zA-Z][\w.-]{0,63})$/.exec(route);
        if (plug) {
          if (!this.actions.plugins) return send(404, { error: 'no plugins' });
          return Promise.resolve(this.actions.plugins.api(plug[1], plug[2], body)).then((r) => send(r.code, r.body), (e) => send(500, { error: e.message || String(e) }));
        }
        if (route === 'POST /v1/clipboard') {
          if (typeof body.text !== 'string' || body.text.length > 200000) return send(400, { error: 'text' });
          this.actions.clipboard(body.text);
          return send(200, { ok: true });
        }
        if (route === 'POST /v1/pair' || route === 'POST /v1/audio') {
          if (!control) return send(404, { error: 'not in Multi-device' });
          const r = control[route.slice(9)].post(body);
          if (!r.ok) return send(r.status || 400, { error: r.error || 'bad request' });
          return answer(r.body);
        }
        if (route === 'POST /v1/layout') {
          if (!this.actions.layout || !this.actions.layout.post) return send(404, { error: 'not in Multi-device' });
          const r = this.actions.layout.post(body);
          if (!r.ok) return send(r.status || 400, { error: r.error || 'layout' });
          return answer(r.body);
        }
      } catch (e) { return send(500, { error: e.message }); }
      return send(404, { error: 'not found' });
    });
  }
}

module.exports = { LocalApi, FILE };
