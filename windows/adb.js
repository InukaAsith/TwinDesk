// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The bundled adb (Android platform-tools), for the phone's wireless debugging: pairing with
// its code, connecting, shell commands, pushing scrcpy-server and port forwards. Port of
// mac/adb.js. The installer has adb.exe in windows/vendor/adb (installer/build.js fetches it,
// scripts/fetch-adb.js for a dev run).
'use strict';

const fs = require('fs');
const path = require('path');
const { execFile, execFileSync, spawn } = require('child_process');
const adbmdns = require('../shared/adbmdns.js');
const { AdbTrack, parse } = require('../shared/adbtrack.js');

// platform-tools 37.0.0 shipped alongside Android 15's "ADB Wi-Fi 2.0", reworking the wireless
// debugging pairing/connect protocol. A client older than this talking to a newer phone doesn't
// get a clear version error: pairing just fails with an opaque "protocol fault (couldn't read
// status message): No error" (#387, #403).
const MIN_ADB_VERSION = [37, 0, 0];

function adbVersion(bin) {
  try {
    const out = execFileSync(bin, ['version'], { timeout: 5000, windowsHide: true }).toString();
    const m = /Version (\d+)\.(\d+)\.(\d+)/.exec(out);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  } catch {
    return null;
  }
}

function atLeast(version, min) {
  if (!version) return false;
  for (let i = 0; i < min.length; i++) {
    if (version[i] !== min[i]) return version[i] > min[i];
  }
  return true;
}

// A developer's own adb comes first: the one named by ADB (scrcpy's setting), else the Android
// SDK's platform-tools, which Flutter, Android Studio and a terminal use. Two different adb
// builds on one machine keep killing each other's server on port 5037, dropping every device on
// both sides. The bundled one is for everyone else; any other adb on PATH comes last.
// ADB itself is a deliberate choice and always wins, whatever its version. A developer's SDK adb
// only wins over the bundled one when it is new enough for wireless debugging pairing to work
// (MIN_ADB_VERSION); an older one there is still better than nothing if there's no bundled copy.
function findAdb() {
  const local = process.env.LOCALAPPDATA || '';
  const onPath = String(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.join(d, 'adb.exe'));
  const sdk = (p) => path.basename(path.dirname(p)).toLowerCase() === 'platform-tools';
  const explicit = process.env.ADB;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const sdkCandidates = [
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, 'platform-tools', 'adb.exe'),
    process.env.ANDROID_SDK_ROOT && path.join(process.env.ANDROID_SDK_ROOT, 'platform-tools', 'adb.exe'),
    local && path.join(local, 'Android', 'Sdk', 'platform-tools', 'adb.exe'),
    ...onPath.filter(sdk),
  ].filter((p) => p && fs.existsSync(p));
  const vendor = path.join(__dirname, 'vendor', 'adb', 'adb.exe');
  const goodSdk = sdkCandidates.find((p) => atLeast(adbVersion(p), MIN_ADB_VERSION));
  if (goodSdk) return goodSdk;
  if (fs.existsSync(vendor)) return vendor;
  if (sdkCandidates.length) return sdkCandidates[0];
  return onPath.find((p) => !sdk(p) && fs.existsSync(p)) || null;
}

function findServer() {
  const candidates = [
    path.join(__dirname, 'vendor', 'scrcpy-server'),
    path.join(__dirname, '..', 'mac', 'vendor', 'scrcpy-server'), // a dev run from the repo
  ];
  return candidates.find((p) => p && fs.existsSync(p)) || null;
}

class Adb {
  // Nothing runs until a phone is linked (wake) or plugged in: no mDNS watching, no adb server.
  constructor() {
    this.bin = findAdb();
    this.server = findServer();
    this.track = new AdbTrack(); // connects on the first devices()
  }

  // A phone is linked: from now on keep its announcements (mdns() finds them).
  wake() {
    adbmdns.watcher.start();
  }

  get available() {
    return !!(this.bin && this.server);
  }

  run(args, { timeout = 15000, input } = {}) {
    return new Promise((resolve) => {
      if (!this.bin) return resolve({ code: -1, out: '', err: 'adb is missing' });
      const p = execFile(this.bin, args, { timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true }, (err, out, errOut) => {
        resolve({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(out || ''), err: String(errOut || (err && err.message) || '') });
      });
      if (input != null) p.stdin.end(input);
    });
  }

  // [{serial, state}]
  async devices() {
    // The adb server's own feed once it's up (shared/adbtrack.js): no process per poll.
    if (this.track.list) return this.track.list.map((d) => ({ ...d }));
    const r = await this.run(['devices']);
    this.track.ensure();
    return parse(r.out.split('\n').slice(1).join('\n'));
  }


  // The phone's wireless debugging services: [{name, type: 'pairing'|'connect', address, port}].
  // adb's own mDNS often sees nothing where the system's does, so ours (shared/adbmdns.js, which
  // also keeps the phone's announcements) count too.
  async mdns() {
    this.wake();
    const [r, ours] = await Promise.all([this.run(['mdns', 'services'], { timeout: 5000 }), adbmdns.query()]);
    const out = [];
    for (const l of r.out.split(/\r?\n/)) {
      const m = /^(\S+)\s+_adb-tls-(pairing|connect)\._tcp\.?\s+([\d.]+):(\d+)/.exec(l.trim());
      if (m) out.push({ name: m[1], type: m[2], address: m[3], port: Number(m[4]) });
    }
    for (const s of [...ours]) if (!out.some((o) => o.type === s.type && o.address === s.address && o.port === s.port)) out.push(s);
    return out;
  }

  async pair(address, port, code) {
    const r = await this.run(['pair', `${address}:${port}`, String(code)], { timeout: 20000 });
    const text = `${r.out}${r.err}`;
    return { ok: /Successfully paired/i.test(text), text: text.trim() };
  }

  async connect(address, port) {
    const r = await this.run(['connect', `${address}:${port}`], { timeout: 10000 });
    const text = `${r.out}${r.err}`;
    return { ok: /connected to|already connected/i.test(text) && !/failed|unable|cannot/i.test(text), text: text.trim() };
  }

  disconnect(serial) {
    return this.run(['disconnect', serial], { timeout: 5000 });
  }

  shell(serial, command, opts) {
    return this.run(['-s', serial, 'shell', command], opts);
  }

  push(serial, local, remote) {
    return this.run(['-s', serial, 'push', local, remote], { timeout: 30000 });
  }

  // A local TCP port forwarded to an abstract socket on the phone; resolves to the port.
  async forward(serial, abstractName) {
    const r = await this.run(['-s', serial, 'forward', 'tcp:0', `localabstract:${abstractName}`]);
    const port = Number(r.out.trim());
    if (!port) throw new Error(`adb forward failed: ${r.err.trim() || r.out.trim()}`);
    return port;
  }

  unforward(serial, port) {
    return this.run(['-s', serial, 'forward', '--remove', `tcp:${port}`], { timeout: 5000 });
  }

  // A long-running shell command (scrcpy-server), as a child process.
  spawnShell(serial, command) {
    return spawn(this.bin, ['-s', serial, 'shell', command], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  }

  // The adb server keeps running after the app quits and would lock our adb.exe for the next
  // install: stop it at quit, when it is ours (not the Android SDK's).
  killServer() {
    if (this.bin && this.bin.startsWith(__dirname)) try { spawn(this.bin, ['kill-server'], { stdio: 'ignore', windowsHide: true, detached: true }).unref(); } catch {}
  }
}

module.exports = { Adb, findAdb };
