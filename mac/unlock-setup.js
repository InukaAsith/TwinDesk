// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The administrator's part of unlocking this Mac with a phone (docs/mac-unlock.md): put the unlock service in, take
// it out, and say yes to a phone being added or removed. One macOS administrator prompt each; TwinDesk never sees
// the password typed there. What runs as root is either setup.sh's text, given to the prompt itself, or the
// installed service in root's own folder: never a file from a folder the person's programs can write.
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const DIR = path.join(__dirname, '..', 'mac-helper', '.build', 'unlock'); // mac-helper/unlock/build.sh
const TOOL = '/Library/PrivilegedHelperTools/twindesk-unlockd';
const CODE = /^[A-Za-z0-9_-]{32,64}$/;
const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const apple = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`; // line ends stay as they are

function asAdmin(cmd, prompt) {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-e', `do shell script ${apple(cmd)} with prompt ${apple(prompt)} with administrator privileges`], { timeout: 180000 }, (err, out, errOut) => {
      if (!err) return resolve(out.trim());
      const why = String(errOut || err.message);
      if (/User cancell?ed|\(-128\)/.test(why)) return reject(new Error('cancelled'));
      reject(new Error(why.replace(/^.*?execution error: /s, '').replace(/\s*\(-?\d+\)\s*$/, '').replace(/\r/g, '\n').trim() || 'failed'));
    });
  });
}

class UnlockSetup {
  constructor({ dir = DIR, tool = TOOL, admin = asAdmin } = {}) {
    Object.assign(this, { dir, tool, admin });
  }

  // This build carries the service (mac/build-app.sh, TWINDESK_MAC_UNLOCK=1).
  available() { return fs.existsSync(path.join(this.dir, 'files.sha256')); }
  installed() { return fs.existsSync(this.tool); }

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
      await this.admin(`set -- install ${[tmp, ...sums.map(([s]) => s)].map(q).join(' ')}\n${this._text()}`, 'TwinDesk wants to add its unlock service, so that a phone you choose can unlock this Mac.');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  remove() { return this.admin(`set -- undo\n${this._text()}`, 'TwinDesk wants to remove its unlock service from this Mac.'); }

  // code: what the service gave for this one change (service/Keys.swift).
  approve(code, prompt) {
    if (!CODE.test(code)) return Promise.reject(new Error('not a code'));
    return this.admin(`exec ${q(this.tool)} --approve ${q(code)}`, prompt);
  }
}

module.exports = { UnlockSetup, asAdmin };
