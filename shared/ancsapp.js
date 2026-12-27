// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The TwinDesk app on the iPhone whose Bluetooth this computer uses (ancsmanager.js): told how the two are
// connected (its Home shows it, only here it can be changed), and given what its Phone and Messages pages
// list, when they ask. iOS lets no app read the calls or messages itself.
//   ancs.state {mode, on, stamp}  computer->iPhone, as its session starts and when it changes
//   ancs.ask {do: 'log'|'seen', key?}  iPhone->computer; log is answered with ancs.log {calls, threads}
// Only the iPhone that is this one gets the lists: with several paired, the one of that name.
'use strict';

const P = require('./protocol.js');

const cut = (v, n) => String(v || '').slice(0, n);

class AncsApp {
  // paired() -> [{id, os, name}]; ancs, mode(): 'app'|'hybrid'|'ancs'
  constructor({ ancs, server, paired, mode }) {
    Object.assign(this, { ancs, server, paired, mode });
    this.ctxs = new Map(); // ctx -> what it was told last
    server.on('client', (ctx) => { if (ctx && ctx.os === P.OS.IOS) { this.ctxs.set(ctx, ''); this.tell(); } });
    server.on('closed', (ctx) => this.ctxs.delete(ctx));
    server.on(`t:${P.T.ANCS_ASK}`, (m, ctx) => this._ask(m || {}, ctx));
  }

  any() { return this.paired().some((d) => d.os === P.OS.IOS); }

  isIt(ctx) {
    if (!this.ancs.addr || /^0+$/.test(this.ancs.addr)) return false;
    const ios = this.paired().filter((d) => d.os === P.OS.IOS);
    if (ios.length === 1) return ios[0].id === ctx.deviceId;
    const named = ios.filter((d) => d.name && d.name === this.ancs.view().name);
    return named.length === 1 && named[0].id === ctx.deviceId;
  }

  tell() {
    for (const [ctx, was] of this.ctxs) {
      const mine = this.isIt(ctx);
      const m = { t: P.T.ANCS_STATE, mode: this.mode(), on: mine && this.ancs.linked, stamp: mine ? this.ancs.log.stamp + (this.ancs.book ? this.ancs.book.stamp : 0) : 0 };
      const key = JSON.stringify(m);
      if (key === was) continue;
      this.ctxs.set(ctx, key);
      try { this.server.send(ctx, m); } catch (_) { /* gone */ }
    }
  }

  _ask(m, ctx) {
    if (!this.ctxs.has(ctx) || !this.isIt(ctx)) return;
    if (m.do === 'seen') return void this.ancs.act({ do: 'seen', key: cut(m.key, 400) });
    if (m.do !== 'log') return;
    const v = this.ancs.act({ do: 'log' });
    this.server.send(ctx, { t: P.T.ANCS_LOG,
      calls: v.calls.slice(0, 80).map((c) => ({ type: c.type, name: cut(c.name, 100), number: cut(c.number, 40), at: c.at, dur: c.dur, app: cut(c.app, 40) })),
      threads: v.threads.slice(0, 30).map((t) => ({ key: t.key, name: cut(t.name, 100), app: cut(t.appName, 40), sms: t.sms, unread: t.unread, at: t.at,
        items: t.items.slice(-15).map((x) => ({ at: x.at, text: cut(x.text, 600), from: cut(x.from, 100) })) })) });
  }
}

module.exports = { AncsApp };
