// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How busy this computer is, for the phone's PC performance widget (docs/widgets.md; Android's
// PcPerf.kt). It answers, it never sends by itself: dev.state says perf: 1 (shared/devctl.js), the phone
// asks (perf.ask) while such a widget is placed and its screen is on, and each ask gets one answer:
//   perf {cpu, ram, memTotal?, gpu?, temp?, disk?: {used, total}, net?: {down, up}, battery?, charging?}
//     cpu, ram, gpu 0–1; temp °C; sizes in bytes; net in bytes a second. What isn't known is left out.
// Loaded with the first ask. Nothing is read, no timer runs and no process starts between asks, with or
// without the Deck (its own widgets have deck.state). Several phones asking at once share one reading.
//   Windows: TwinDesk's helper (perfCounters: the network's counters, and the graphics card from
//     Windows' own performance counters). Heat isn't readable there without a driver.
//   Mac: the helper's deckState (memory, heat on Apple silicon), netstat and ioreg.
//   Linux: the kernel's files; nvidia-smi only while an NVIDIA card is awake already.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process'); // no shell

const T = { ASK: 'perf.ask', PERF: 'perf' };
const SAME_MS = 2000; // asks closer than this get the same reading
const OLD_MS = 90000; // counters older than this say nothing about now: read twice, FIRST_MS apart
const FIRST_MS = 600;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 4000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(err ? '' : String(out || '')));
});
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch (_) { return ''; } };
const dirs = (d) => { try { return fs.readdirSync(d); } catch (_) { return []; } };

// ---- the network's counters {down, up}: bytes since the computer started, its real adapters only
// (a VPN's or a virtual switch's bytes go through one of those as well) ----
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
// netstat -ibn: each adapter's <Link#…> line. The address column is empty for some, so from the right:
// … Ipkts Ierrs Ibytes Opkts Oerrs Obytes Coll.
function macNet(out) {
  const r = { down: 0, up: 0 };
  let any = false;
  for (const l of String(out).split('\n')) {
    if (!/^en\d+\*?\s/.test(l) || !/<Link#\d+>/.test(l)) continue;
    const c = l.trim().split(/\s+/);
    const d = Number(c[c.length - 5]), u = Number(c[c.length - 2]);
    if (!Number.isFinite(d) || !Number.isFinite(u)) continue;
    any = true; r.down += d; r.up += u;
  }
  return any ? r : null;
}

// ---- the graphics card, 0–1 ----
function macGpu(out) {
  const all = [...String(out).matchAll(/"Device Utilization %"\s*=\s*(\d+)/g)].map((m) => Number(m[1]));
  return all.length ? clamp01(Math.max(...all) / 100) : null;
}
async function linuxGpu(root = '/sys') {
  const drm = path.join(root, 'class/drm');
  const busy = dirs(drm).filter((d) => /^card\d+$/.test(d)).map((d) => read(path.join(drm, d, 'device/gpu_busy_percent'))).filter((v) => /^\d+$/.test(v)).map(Number);
  if (busy.length) return clamp01(Math.max(...busy) / 100);
  // Asking a sleeping NVIDIA card wakes it, and costs a laptop its battery: only one that's in use.
  const nv = path.join(root, 'bus/pci/drivers/nvidia');
  if (!dirs(nv).some((d) => /^[0-9a-f]{4}:/i.test(d) && read(path.join(nv, d, 'power/runtime_status')) === 'active')) return null;
  const all = (await run('nvidia-smi', ['--query-gpu=utilization.gpu', '--format=csv,noheader,nounits'])).split('\n').map((v) => v.trim()).filter((v) => /^\d+$/.test(v)).map(Number);
  return all.length ? clamp01(Math.max(...all) / 100) : null;
}

const cpuTimes = () => os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.all += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, all: 0 });

class Perf {
  // helper(): the platform's helper (request(cmd, args, timeout)), or null; battery(): {battery?, charging?}.
  // counters, disk, now, wait: for the tests.
  constructor({ platform = process.platform, helper = () => null, battery = () => ({}), counters = null, disk = null, now = Date.now, wait = null } = {}) {
    Object.assign(this, { platform, helper, battery, now });
    if (counters) this._counters = counters;
    if (disk) this._disk = disk;
    this.wait = wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.was = null; // the last counters {at, idle, all, down?, up?}
    this.last = null; // {at, value}
    this.busy = null;
  }

  async _ask(cmd) {
    const h = this.helper && this.helper();
    if (!h) return {};
    try { return (await h.request(cmd, {}, 5000)) || {}; } catch (_) { return {}; } // an older helper doesn't know it
  }

  // {idle, all, net: {down, up}|null, gpu, ram, temp}: the counters and the levels, now.
  async _counters() {
    const c = cpuTimes();
    let net = null, gpu = null, temp = null, ram = 1 - os.freemem() / os.totalmem();
    if (this.platform === 'win32') {
      const r = await this._ask('perfCounters');
      if (Number.isFinite(r.down) && Number.isFinite(r.up)) net = { down: r.down, up: r.up };
      if (Number.isFinite(r.gpu)) gpu = clamp01(r.gpu);
    } else if (this.platform === 'darwin') {
      const [st, ns, io] = await Promise.all([this._ask('deckState'), run('/usr/sbin/netstat', ['-ibn']), run('/usr/sbin/ioreg', ['-r', '-d', '1', '-w', '0', '-c', 'IOAccelerator'])]);
      if (Number.isFinite(st.memUsed)) ram = st.memUsed; // as Activity Monitor counts it
      if (Number.isFinite(st.temp)) temp = st.temp;
      net = macNet(ns);
      gpu = macGpu(io);
    } else {
      // MemAvailable, not free: the disk cache isn't memory in use.
      const mi = read('/proc/meminfo'), av = /MemAvailable:\s+(\d+)/.exec(mi), tot = /MemTotal:\s+(\d+)/.exec(mi);
      if (av && tot && Number(tot[1]) > 0) ram = 1 - Number(av[1]) / Number(tot[1]);
      net = linuxNet();
      gpu = await linuxGpu();
      temp = await require('./deck-sys.js').linuxTemp();
    }
    return { ...c, net, gpu, ram, temp };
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
    if (!this.was || this.now() - this.was.at > OLD_MS) {
      this.was = { at: this.now(), ...(await this._counters()) };
      await this.wait(FIRST_MS);
    }
    const was = this.was;
    const c = { at: this.now(), ...(await this._counters()) };
    this.was = c;
    const v = { ram: clamp01(c.ram), memTotal: os.totalmem() };
    if (c.all > was.all) v.cpu = clamp01(1 - (c.idle - was.idle) / (c.all - was.all));
    if (c.gpu !== null && c.gpu !== undefined) v.gpu = c.gpu;
    if (Number.isFinite(c.temp)) v.temp = Math.round(c.temp);
    const s = (c.at - was.at) / 1000;
    // Counters that went back (an adapter unplugged, the computer slept): no speed this time.
    if (c.net && was.net && s > 0 && c.net.down >= was.net.down && c.net.up >= was.net.up) v.net = { down: Math.round((c.net.down - was.net.down) / s), up: Math.round((c.net.up - was.net.up) / s) };
    const disk = await this._disk();
    if (disk) v.disk = disk;
    const b = this.battery() || {};
    if (Number.isInteger(b.battery)) { v.battery = b.battery; v.charging = !!b.charging; }
    this.last = { at: this.now(), value: v };
    return v;
  }
}

let one = null; // this computer's, whichever devices ask
const shared = (o) => one || (one = new Perf(o));

module.exports = { Perf, shared, T, linuxNet, linuxGpu, macNet, macGpu };
