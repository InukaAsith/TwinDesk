// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The administrator's part of unlocking this Mac with a phone (docs/mac-unlock.md): put the unlock service in, take
// it out, and say yes to a phone being added or removed. One macOS administrator prompt each; TwinDesk never sees
// the password typed there. What runs as root is either setup.sh's text, given to the prompt itself, or the
// installed service and undo.sh in root's own folders: never a file from a folder the person's programs can write. And
// with an environment of its own: one that TwinDesk was started with could replace commands (setup.sh).
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, execFileSync } = require('child_process');

const DIR = path.join(__dirname, '..', 'mac-helper', '.build', 'unlock'); // mac-helper/unlock/build.sh
const TOOL = '/Library/PrivilegedHelperTools/twindesk-unlockd';
const UNDO = '/Library/Application Support/TwinDesk Unlock/undo.sh';
const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const CODE = /^[A-Za-z0-9_-]{32,64}$/;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const apple = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`; // line ends stay as they are

// /bin/sh with nothing of the environment; exec is a builtin no function can stand in for there.
const clean = (...args) => `exec /usr/bin/env -i PATH=${PATH} /bin/sh ${args.map(q).join(' ')}`;

function environment() {
  const me = os.userInfo();
  return { PATH, HOME: me.homedir, USER: me.username, LOGNAME: me.username, LANG: 'en_US.UTF-8' };
}

function asAdmin(cmd, prompt, run = execFile) {
  return new Promise((resolve, reject) => {
    run('/usr/bin/osascript', ['-e', `do shell script ${apple(cmd)} with prompt ${apple(prompt)} with administrator privileges`], { timeout: 180000, env: environment() }, (err, out, errOut) => {
      if (!err) return resolve(out.trim());
      const why = String(errOut || err.message);
      if (/User cancell?ed|\(-128\)/.test(why)) return reject(new Error('cancelled'));
      reject(new Error(why.replace(/^.*?execution error: /s, '').replace(/\s*\(-?\d+\)\s*$/, '').replace(/\r/g, '\n').trim() || 'failed'));
    });
  });
}

// Only root can have put this file here, and only root can change it or a folder above it, up to `top`.
function rootsOwn(file, top, owner) {
  try {
    if (!fs.lstatSync(file).isFile()) return false;
    for (let p = file; ; p = path.dirname(p)) {
      const st = fs.lstatSync(p);
      if (st.isSymbolicLink() || st.uid !== owner || (st.mode & 0o022)) return false;
      const lists = execFileSync('/bin/ls', ['-lde', p], { encoding: 'utf8', env: { PATH } }).split('\n').slice(1);
      if (lists.some((l) => / allow .*(write|append|add_|delete|chown)/.test(l))) return false;
      if (p === top) return true;
      if (p === path.dirname(p)) return false;
    }
  } catch { return false; }
}

class UnlockSetup {
  constructor({ dir = DIR, tool = TOOL, undo = UNDO, top = '/Library', owner = 0, admin = asAdmin } = {}) {
    Object.assign(this, { dir, tool, undo, top, owner, admin });
  }

  // This build carries the service (mac/build-app.sh, TWINDESK_MAC_UNLOCK=1).
  available() { return fs.existsSync(path.join(this.dir, 'files.sha256')); }
  installed() { return fs.existsSync(this.tool); }
  left() { return fs.existsSync(this.undo); } // an undo that stopped half way leaves it (setup.sh)

  _sums() {
    const rows = fs.readFileSync(path.join(this.dir, 'files.sha256'), 'utf8').trim().split('\n').map((l) => l.split(/\s+/));
    if (rows.length !== 6 || rows.some(([sum, f]) => !/^[0-9a-f]{64}$/.test(sum) || !/^[A-Za-z0-9._/-]+$/.test(f) || f.split('/').includes('..'))) throw new Error('This copy of TwinDesk is damaged');
    return rows;
  }
  _text() { return fs.readFileSync(path.join(this.dir, 'setup.sh'), 'utf8'); }

  // A copy in a private temporary folder: the administrator's shell may not read Desktop, Documents or Downloads.
  // Its checksums are looked at by root, after root's own copy.
  async install() {
    const sums = this._sums();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'twindesk-unlock-'));
    try {
      for (const [, f] of sums) {
        fs.mkdirSync(path.join(tmp, path.dirname(f)), { recursive: true });
        fs.copyFileSync(path.join(this.dir, f), path.join(tmp, f));
      }
      await this.admin(clean('-c', this._text(), 'setup.sh', 'clean', 'install', tmp, ...sums.map(([s]) => s)), 'TwinDesk wants to add its unlock service, so that a phone you choose can unlock this Mac.');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  // Root's own copy when it is as root left it; this app's text only when it isn't there or can't be trusted.
  remove() {
    const own = rootsOwn(this.undo, this.top, this.owner);
    return this.admin(own ? clean(this.undo, 'clean', 'undo') : clean('-c', this._text(), 'setup.sh', 'clean', 'undo'), 'TwinDesk wants to remove its unlock service from this Mac.');
  }

  // code: what the service gave for this one change (service/Keys.swift).
  approve(code, prompt) {
    if (!CODE.test(code)) return Promise.reject(new Error('not a code'));
    return this.admin(`exec ${q(this.tool)} --approve ${q(code)}`, prompt);
  }
}

module.exports = { UnlockSetup, asAdmin };
