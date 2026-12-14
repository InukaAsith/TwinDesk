// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Asking (docs/debug.md, Asking): a device that needs something switched on here asks for it, and the person
// here answers in TwinDesk's own notification (shared/perm-pop.js) or in Debug › Requests: For an hour,
// Always, or Don't allow. What's allowed is listed in Debug › Permissions, where it's taken back.
//
// Wire (new types; an older app ignores them):
//   perm.ask {req, from, to, what, args, why}
//   perm.res {req, from, to, ok, until?, error?}    until: ms, or 0 (Always)
// what: one of WHAT, nothing else can be asked for. Only from the device itself (its own session): what's
// allowed is for the device that asked, so the message has to come from it, never passed on.
//
// The person decides, never the asker: nothing is allowed without an answer here. Limits: one ask at a
// time for the same thing from the same device; at most RATE shown a minute from a device; an ask unanswered
// for PENDING_MS is dropped (the asker hears "no answer"); after Don't allow, the same ask from that
// device is refused for DECLINED_MS without asking again.
//
//   new PermAsks({bus, self, nameOf, describe, apply, prompt, onChange, onAllowed, log})
//     describe(what, args, from) -> {label, where} | {already: until} | {error}   what allowing it means here
//     apply(what, args, from, until)                                            does it (until: ms or 0)
//     prompt: {show(ask), gone(id)}                                             the notification
//     onAllowed({to, name, what, args, until})   a yes to an ask of ours, also one that comes after ask() stopped waiting
//   .ask(to, what, args, why, waitMs) -> Promise<{ok, until?, error?}>          asking another device
//   .answer(id, 'hour' | 'always' | 'no')                                       the person's answer here
//   .view() -> {pending: [...], asked: [...]}                                   for the window
'use strict';

const WHAT = ['debug', 'commands', 'plugin.grant', 'plugin.on', 'plugin.install', 'localApi'];
const HOUR_MS = 60 * 60 * 1000;
const PENDING_MS = 10 * 60 * 1000;
const DECLINED_MS = 10 * 60 * 1000;
const RATE = 5;
const WAIT_MS = 120 * 1000;
const PLUGIN = /^[a-z][a-z0-9-]{1,39}$/;
const REQ = /^[A-Za-z0-9_-]{1,40}$/;

const str = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n) : '');

// args, checked against what's asked for: only a plugin's id, for the plugin asks.
function argsOf(what, a) {
  if (what === 'plugin.grant' || what === 'plugin.on' || what === 'plugin.install') {
    const plugin = a && typeof a.plugin === 'string' && PLUGIN.test(a.plugin) ? a.plugin : '';
    return plugin ? { plugin } : null;
  }
  return {};
}

class PermAsks {
  constructor(o) {
    this.bus = o.bus;
    this.self = o.self;
    this.nameOf = o.nameOf || ((id) => id);
    this.describe = o.describe;
    this.apply = o.apply;
    this.prompt = o.prompt || { show() {}, gone() {} };
    this.onChange = o.onChange || (() => {});
    this.onAllowed = o.onAllowed || (() => {});
    this.log = o.log || ((l) => console.log(l));
    this.now = o.now || (() => Date.now());
    this.pending = new Map(); // id -> ask here, waiting for the person
    this.waiting = new Map(); // req -> {resolve, timer, entry}: asks of ours, waiting for the answer
    this.asked = []; // ours, newest first: {to, name, what, args, at, state, until?, error?}
    this.declined = new Map(); // key -> until: Don't allow, recently
    this.recent = new Map(); // from -> [times]: the rate
    this.seq = 0;
  }

  start() {
    this.bus.on('perm.ask', (m, sender) => this._onAsk(m, sender));
    this.bus.on('perm.res', (m, sender) => this._onRes(m, sender));
    this.timer = setInterval(() => this._expire(), 30 * 1000);
    if (this.timer.unref) this.timer.unref();
    return this;
  }

  stop() { clearInterval(this.timer); }

  // ---- asking another device ----

  ask(to, what, args, why, waitMs = WAIT_MS) {
    if (!WHAT.includes(what)) return Promise.resolve({ ok: false, error: `what: one of ${WHAT.join(', ')}` });
    const a = argsOf(what, args);
    if (!a) return Promise.resolve({ ok: false, error: 'plugin: a plugin’s id' });
    const req = `${this.self.slice(0, 8)}-${Date.now().toString(36)}-${(++this.seq).toString(36)}`;
    const entry = { req, to, name: this.nameOf(to), what, args: a, at: this.now(), state: 'asked' };
    this.asked.unshift(entry);
    if (this.asked.length > 20) this.asked.pop();
    const msg = { t: 'perm.ask', req, from: this.self, to, what, args: a, why: str(why, 200) };
    if (!this.bus.send(to, msg)) { entry.state = 'failed'; entry.error = 'unreachable'; this.onChange(); return Promise.resolve({ ok: false, error: 'unreachable' }); }
    this.log(`[perm] asked ${entry.name} for ${what}${a.plugin ? ' ' + a.plugin : ''}`);
    this.onChange();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(req);
        resolve({ ok: false, error: 'waiting', note: `no answer yet: the person on ${entry.name} can still answer (it waits there for 10 minutes)` });
      }, Math.max(1000, Math.min(Number(waitMs) || WAIT_MS, PENDING_MS)));
      this.waiting.set(req, { resolve, timer, entry });
    });
  }

  _onRes(m, sender) {
    if (!m || m.to !== this.self || m.from !== sender || typeof m.req !== 'string') return;
    const entry = this.asked.find((e) => e.req === m.req);
    if (!entry || entry.to !== sender) return;
    entry.state = m.ok ? 'allowed' : 'refused';
    if (m.ok) entry.until = Number(m.until) || 0;
    else entry.error = str(m.error, 200) || 'not allowed';
    this.log(`[perm] ${entry.name}: ${entry.what} ${m.ok ? (entry.until ? 'allowed for a while' : 'allowed, always') : 'not allowed (' + entry.error + ')'}`);
    const w = this.waiting.get(m.req);
    if (w) {
      clearTimeout(w.timer);
      this.waiting.delete(m.req);
      w.resolve(m.ok ? { ok: true, until: entry.until } : { ok: false, error: entry.error });
    }
    if (m.ok) {
      try { this.onAllowed({ to: entry.to, name: entry.name, what: entry.what, args: entry.args, until: entry.until }); } catch (e) { this.log(`[perm] after the yes: ${e.message}`); }
    }
    this.onChange();
  }

  // ---- asked here ----

  _reply(m, x) {
    this.bus.send(m.from, { t: 'perm.res', req: m.req, from: this.self, to: m.from, ...x });
  }

  _onAsk(m, sender) {
    if (!m || m.to !== this.self || typeof m.req !== 'string' || !REQ.test(m.req)) return;
    if (m.from !== sender) return; // passed on by another device: what's allowed would be for one it can't vouch for
    if (!WHAT.includes(m.what)) return this._reply(m, { ok: false, error: 'not something that can be asked for' });
    const args = argsOf(m.what, m.args);
    if (!args) return this._reply(m, { ok: false, error: 'bad ask' });
    const now = this.now();
    // The rate counts only the asks shown to the person (one refused or allowed already at once doesn't).
    const times = (this.recent.get(m.from) || []).filter((t) => now - t < 60 * 1000);
    if (times.length >= RATE) return this._reply(m, { ok: false, error: 'too many asks: wait a minute' });
    const key = `${m.from}|${m.what}|${args.plugin || ''}`;
    if ((this.declined.get(key) || 0) > now) return this._reply(m, { ok: false, error: 'not allowed (asked again too soon)' });
    const d = this.describe(m.what, args, m.from) || { error: 'not here' };
    if (d.error) return this._reply(m, { ok: false, error: d.error });
    if ('already' in d) return this._reply(m, { ok: true, until: d.already });
    for (const p of this.pending.values()) {
      if (p.key === key) { // asked again: the same request, its asker told when it's answered
        p.reqs.push(m.req);
        return;
      }
    }
    const ask = {
      id: `${m.from.slice(0, 8)}-${m.req.slice(-12)}`, key, reqs: [m.req], from: m.from, name: this.nameOf(m.from),
      what: m.what, args, why: str(m.why, 200), label: d.label, where: d.where, at: now,
    };
    this.pending.set(ask.id, ask);
    times.push(now);
    this.recent.set(m.from, times);
    this.log(`[perm] ${ask.name} asks for ${m.what}${args.plugin ? ' ' + args.plugin : ''}${ask.why ? `: "${ask.why}"` : ''}`);
    try { this.prompt.show(ask); } catch (e) { this.log(`[perm] the notification: ${e.message}`); }
    this.onChange();
  }

  // The person's answer: 'hour' | 'always' | 'no'.
  async answer(id, choice) {
    const ask = this.pending.get(id);
    if (!ask || !['hour', 'always', 'no'].includes(choice)) return { ok: false };
    this.pending.delete(id);
    try { this.prompt.gone(id); } catch (_) { /* closed already */ }
    const send = (x) => { for (const req of ask.reqs) this._reply({ req, from: ask.from }, x); };
    if (choice === 'no') {
      this.declined.set(ask.key, this.now() + DECLINED_MS);
      this.log(`[perm] ${ask.name}: ${ask.what} not allowed`);
      send({ ok: false, error: 'not allowed' });
      this.onChange();
      return { ok: true };
    }
    const until = choice === 'always' ? 0 : this.now() + HOUR_MS;
    try {
      await this.apply(ask.what, ask.args, ask.from, until);
    } catch (e) {
      this.log(`[perm] ${ask.name}: ${ask.what} couldn’t be switched on: ${e.message}`);
      send({ ok: false, error: `allowed, but it didn’t switch on: ${e.message}` });
      this.onChange();
      return { ok: false, error: e.message };
    }
    this.log(`[perm] ${ask.name}: ${ask.what}${ask.args.plugin ? ' ' + ask.args.plugin : ''} allowed ${until ? 'for an hour' : 'until switched off'}`);
    send({ ok: true, until });
    this.onChange();
    return { ok: true };
  }

  _expire() {
    const now = this.now();
    let changed = false;
    for (const [id, ask] of this.pending) {
      if (now - ask.at < PENDING_MS) continue;
      this.pending.delete(id);
      try { this.prompt.gone(id); } catch (_) { /* closed already */ }
      for (const req of ask.reqs) this._reply({ req, from: ask.from }, { ok: false, error: 'no answer' });
      changed = true;
    }
    for (const [k, t] of this.declined) if (t <= now) this.declined.delete(k);
    for (const e of this.asked) if (e.state === 'asked' && now - e.at > PENDING_MS) { e.state = 'refused'; e.error = 'no answer'; changed = true; }
    if (changed) this.onChange();
  }

  view() {
    return {
      pending: [...this.pending.values()].map(({ id, from, name, what, args, why, label, where, at }) => ({ id, from, name, what, args, why, label, where, at })),
      asked: this.asked.slice(0, 10).map(({ to, name, what, args, at, state, until, error }) => ({ to, name, what, args, at, state, until, error })),
    };
  }
}

module.exports = { PermAsks, WHAT, HOUR_MS, PENDING_MS };
