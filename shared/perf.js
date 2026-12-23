// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How busy this computer is, for the phone's PC performance widget (docs/widgets.md; Android's Widgets.kt).
// One answer to one tap there: dev.state says perf: 1 (shared/devctl.js), the phone asks (perf.ask), and
//   perf {cpu, ram, memTotal, temp?, disk?: {used, total}, net?: {down, up}, battery?, charging?}
//     cpu, ram 0–1; temp °C; sizes in bytes; net in bytes a second. What isn't known is left out.
// Loaded with the first ask, and between asks nothing is read and no timer runs. Only what the system
// hands over for next to nothing: it never starts a process, so no graphics card (Windows' counters for
// it take half a second of the processor), and the network's speed only on Linux.
//   Windows: Node's own numbers. Mac: also its helper's deckState (memory, heat on Apple silicon), once.
//   Linux: the kernel's files.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const T = { ASK: 'perf.ask', PERF: 'perf' };
const SAME_MS = 2000; // asks closer than this get the same reading
const APART_MS = 600; // the processor's use and the network's speed: two looks, this far apart

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch (_) { return ''; } };
const dirs = (d) => { try { return fs.readdirSync(d); } catch (_) { return []; } };

// Bytes since the computer started {down, up}, its real adapters only (a VPN's go through one as well).
function linuxNet(root = '/sys/class/net') {
  const r = { down: 0, up: 0 };
  let any = false;
  for (const n of dirs(root)) {
    if (!fs.existsSync(path.join(root, n, 'device'))) continue;
    const d = Number(read(path.join(root, n, 'statistics/rx_bytes')) || NaN), u = Number(read(path.join(root, n, 'statistics/tx_bytes')) || NaN);
    if (!Number.isFinite(d) || !Number.isFinite(u)) continue;
    any = true; r.down += d; r.up += u;
  }
  return any ? r : null;
}
// MemAvailable, not free: the disk cache isn't memory in use.
function linuxRam(info) {
  const av = /MemAvailable:\s+(\d+)/.exec(info), all = /MemTotal:\s+(\d+)/.exec(info);
  return av && all && Number(all[1]) > 0 ? 1 - Number(av[1]) / Number(all[1]) : null;
}
const cpuTimes = () => os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, all: 0 });

class Perf {
  // helper(): the Mac's helper (request(cmd, args, timeout)), or null; battery(): {battery?, charging?}.
  // counters, levels, disk, now, wait: for the tests.
  constructor({ platform = process.platform, helper = () => null, battery = () => ({}), counters = null, levels = null, disk = null, now = Date.now, wait = null } = {}) {
    Object.assign(this, { platform, helper, battery, now });
    if (counters) this._counters = counters;
    if (levels) this._levels = levels;
    if (disk) this._disk = disk;
    this.wait = wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.last = null; // {at, value}
    this.busy = null;
  }

  _counters() { return { ...cpuTimes(), net: this.platform === 'linux' ? linuxNet() : null }; }

  async _levels() {
    if (this.platform === 'darwin') {
      const h = this.helper && this.helper();
      const st = h ? await h.request('deckState', {}, 5000).catch(() => null) || {} : {};
      // Node's free memory leaves out what macOS could free at once: without the helper's count, none.
      return { ram: Number.isFinite(st.memUsed) ? st.memUsed : null, temp: st.temp };
    }
    if (this.platform === 'linux') return { ram: linuxRam(read('/proc/meminfo')), temp: await require('./deck-sys.js').linuxTemp() };
    return { ram: 1 - os.freemem() / os.totalmem() };
  }

  // The disk the person's files are on.
  async _disk() {
    try {
      const s = await fs.promises.statfs(os.homedir());
      const total = s.blocks * s.bsize;
      return total > 0 ? { used: total - s.bavail * s.bsize, total } : null;
    } catch (_) { return null; }
  }

  get() {
    if (this.last && this.now() - this.last.at < SAME_MS) return Promise.resolve(this.last.value);
    if (!this.busy) this.busy = this._read().finally(() => { this.busy = null; });
    return this.busy;
  }

  async _read() {
    const at = this.now(), was = this._counters();
    await this.wait(APART_MS);
    const c = this._counters(), s = (this.now() - at) / 1000;
    const [l, disk] = await Promise.all([this._levels(), this._disk()]);
    const v = { memTotal: os.totalmem() };
    if (c.all > was.all) v.cpu = clamp01(1 - (c.idle - was.idle) / (c.all - was.all));
    if (Number.isFinite(l.ram)) v.ram = clamp01(l.ram);
    if (Number.isFinite(l.temp)) v.temp = Math.round(l.temp);
    // Counters that went back (an adapter unplugged): no speed this time.
    if (c.net && was.net && s > 0 && c.net.down >= was.net.down && c.net.up >= was.net.up) v.net = { down: Math.round((c.net.down - was.net.down) / s), up: Math.round((c.net.up - was.net.up) / s) };
    if (disk) v.disk = disk;
    const b = this.battery() || {};
    if (Number.isInteger(b.battery)) { v.battery = b.battery; v.charging = !!b.charging; }
    this.last = { at: this.now(), value: v };
    return v;
  }
}

let one = null; // this computer's, whichever devices ask
const shared = (o) => one || (one = new Perf(o));

module.exports = { Perf, shared, T, linuxNet, linuxRam };
