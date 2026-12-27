// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// ADB over Wi-Fi only while something uses it (#760). Connection › Keep ADB connected (settings.phone.adbHold,
// on: as always). Off: after REST_MS with nothing using it, the bridge's control session ends and adb
// disconnects from the phone. The bridge stays 'ready' and keeps its serial, so every feature that asks for
// them works as before: its next adb command connects again first (watch), and the cursor reaching the phone
// brings the control session back. While it rests, the phone's copies come only from its app.
// A cable is never rested (it costs no network), nor a phone whose sound, screen, camera, files or apps are in
// use here, nor one with an adb forward or a process of ours running.
//   watch(adb): counts what runs on each phone, and connects a rested one again before a command.
//   new AdbRest(bridge): poll(), slow(), kick(), took(), woke(), stop()
'use strict';

const REST_MS = 60000;
const TAKE_MS = 8000; // the cursor on a phone whose control session is coming back: this long, then home
const TCP = /^(\d{1,3}(?:\.\d{1,3}){3}):(\d+)$/; // "adb connect"'s own serials; adb connects its mDNS ones itself

function watch(adb) {
  if (adb.use) return adb.use;
  if (typeof adb.run !== 'function') return { of: () => ({}), back: async () => true, child: (_s, p) => p, idle: () => false, rest: async () => false };
  const run = adb.run.bind(adb);
  const by = new Map(); // serial -> {busy, forwards, last, out, back}
  const of = (serial) => {
    if (!by.has(serial)) by.set(serial, { busy: 0, forwards: 0, last: 0, out: false, back: null });
    return by.get(serial);
  };
  const back = (serial) => {
    const s = of(serial);
    if (!s.out) return Promise.resolve(true);
    if (!s.back) {
      const m = TCP.exec(serial);
      s.back = adb.connect(m[1], Number(m[2])).then((r) => !!(r && r.ok), () => false).then((ok) => { s.out = false; s.back = null; s.last = Date.now(); return ok; });
    }
    return s.back;
  };
  const use = adb.use = {
    of, back,
    // A process of ours on that phone (adb shell, exec-out…): in use until it ends.
    child(serial, p) {
      const s = of(serial);
      s.busy++;
      let done = false;
      const end = () => { if (done) return; done = true; s.busy--; s.last = Date.now(); };
      p.once('exit', end);
      p.once('error', end);
      return p;
    },
    idle: (serial, ms) => { const s = of(serial); return !s.busy && !s.forwards && !s.back && Date.now() - s.last >= ms; },
    async rest(serial) {
      const s = of(serial);
      if (s.out || !TCP.test(serial) || s.busy || s.forwards) return false;
      s.out = true; // before the disconnect: a command from now on connects again
      await adb.disconnect(serial);
      return true;
    },
  };
  adb.run = (args, opts) => {
    if (!Array.isArray(args) || args[0] !== '-s') return run(args, opts);
    const s = of(args[1]);
    const go = async () => {
      s.busy++;
      try {
        if (s.out) await back(args[1]);
        const r = await run(args, opts);
        if (args[2] === 'forward' && r && !r.code) {
          if (args[3] === '--remove') s.forwards = Math.max(0, s.forwards - 1);
          else if (!String(args[3]).startsWith('--')) s.forwards++;
        }
        return r;
      } finally {
        s.busy--;
        s.last = Date.now();
      }
    };
    return go();
  };
  const spawnShell = adb.spawnShell && adb.spawnShell.bind(adb);
  if (spawnShell) adb.spawnShell = (serial, command) => use.child(serial, spawnShell(serial, command));
  return use;
}

class AdbRest {
  constructor(bridge, { restMs = REST_MS } = {}) {
    this.b = bridge;
    this.restMs = restMs;
    this.waking = false;
    this.back = false; // the control session is coming back after a rest
    this.resting = false;
    this.usedAt = Date.now();
    this.use = watch(bridge.adb);
    this.turn = 0;
  }

  get held() {
    return (this.b.getSettings().phone || {}).adbHold !== false;
  }

  // Something here needs the control session, or runs through adb now.
  get wanted() {
    const b = this.b;
    return this.held || Date.now() - (this.nudged || 0) < this.restMs || b.via === 'usb' || !!b.kvm || (b.relayHeld || 0) > 0
      || !!(b.install && b.install.state === 'installing')
      || !!(b.views && [...b.views.views.values()].some((v) => !v.native && !v.net && !v.usb && !v.relay && v.kind !== 'netsound'));
  }

  // From the bridge's poll, with the phone ready. True: resting, nothing more to do.
  async poll() {
    const b = this.b;
    if (this.wanted) {
      this.usedAt = Date.now();
      if (this.waking) return true; // another poll is at it
      if (this.resting) {
        this.waking = true;
        console.log('[phone] ADB in use again');
        try { if (b.serial) await this.use.back(b.serial); } finally { this.waking = false; }
        if (!this.resting) return true; // the phone went meanwhile
        this.resting = false;
        this.back = true;
      }
      return false;
    }
    if (!b.serial || (!this.resting && (!b.control || b.control.closed))) return false;
    if (!this.resting) {
      if (Date.now() - this.usedAt < this.restMs) return false;
      console.log('[phone] ADB not in use: disconnecting until something needs it');
      this.resting = true;
      const c = b.control;
      b.control = null; // first: its end is ours, not a lost connection
      c.stop();
    }
    if (this.use.idle(b.serial, Math.min(this.restMs, 10000)) && !this.use.of(b.serial).out) await this.use.rest(b.serial);
    return true;
  }

  // The phone went, or its session was stopped.
  stop() {
    this.resting = this.back = false;
    this.usedAt = Date.now();
    this.turn = 0;
  }

  // Looking for a phone that hasn't been found for a minute: every fourth poll is enough. Anything that
  // happens (the phone says something, Try Again, a cable) looks at once (kick).
  slow() {
    if (this.asked || !(this.b.misses > 20) || this.b.state !== 'connecting') { this.asked = false; return false; }
    return ++this.turn % 4 !== 0;
  }

  kick() { this.asked = true; }

  // Something outside the bridge runs adb by itself (Debug): back, and kept a while.
  nudge() {
    this.nudged = Date.now();
    if (this.resting) this.b._kick();
  }

  // The cursor arrived with the control session resting: home again if it doesn't come back.
  took() {
    const b = this.b;
    const k = b.kvm;
    if (!this.resting || !k) return;
    b._kick();
    if (!b.ctl) setTimeout(() => { if (b.kvm === k && !b.ctl) b._goHome(); }, TAKE_MS);
  }

  // The control session is up, with the cursor already on the phone.
  woke() {
    const b = this.b;
    if (!this.back) return;
    this.back = false;
    if (!b.kvm) return;
    if (b.phoneWake) b.phoneWake.take();
    b._hover();
  }
}

module.exports = { AdbRest, watch, REST_MS };
