// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The `shell` capability for first-party plugins (docs/plugins.md): run a program, and ask for the
// administrator's permission when a change needs it. What the apps did each on their own (pkexec on Linux,
// osascript's administrator privileges on the Mac, an elevated PowerShell script on Windows), once.
//   run(file, args, {timeout}) → stdout               a program, as this user (execFile: no shell)
//   admin(script, {timeout}) → stdout                 Linux and Mac: sh -c script as root, after the
//                                                     system's own password prompt. Rejects 'cancelled'
//                                                     when the person declines it
//   ps(file, params, {admin, timeout}) → stdout       Windows: a .ps1 file with named parameters
//                                                     (windows/ps.js), elevated with admin (one UAC prompt)
// The host gives a plugin ps() only for .ps1 files inside its own folder.
// shellService({platform, execFile?, ps?}): execFile and ps are there for tests.
'use strict';

const CANCELLED = 'cancelled';

function shellService({ platform, execFile = require('child_process').execFile, ps } = {}) {
  const exec = (file, args, timeout) => new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (!err) return resolve(String(stdout));
      reject(Object.assign(new Error(String(stderr || '').trim().split('\n')[0] || err.message), { code: err.code }));
    });
  });
  const winPs = () => ps || require('../windows/ps.js');
  return {
    run: (file, args = [], { timeout = 60000 } = {}) => exec(String(file), (args || []).map(String), timeout),
    admin(script, { timeout = 120000 } = {}) {
      script = String(script || '');
      if (platform === 'linux') {
        return exec('pkexec', ['sh', '-c', script], timeout).catch((e) => {
          throw e.code === 126 || e.code === 127 ? new Error(CANCELLED) : e; // the prompt was declined, or no agent
        });
      }
      if (platform === 'mac') {
        const quoted = script.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        return exec('/usr/bin/osascript', ['-e', `do shell script "${quoted}" with administrator privileges`], timeout).catch((e) => {
          throw /-128|User canceled/i.test(e.message) ? new Error(CANCELLED) : e;
        });
      }
      return Promise.reject(new Error('On Windows: ps(file, params, {admin: true})'));
    },
    ps(file, params = {}, { admin = false, timeout } = {}) {
      if (platform !== 'win') return Promise.reject(new Error('PowerShell scripts are for Windows'));
      const p = winPs();
      return (admin ? p.scriptAtElevated(file, params, timeout || 120000) : p.scriptAt(file, params, timeout || 60000)).catch((e) => {
        throw /cancel/i.test(e.message) ? new Error(CANCELLED) : e;
      });
    },
  };
}

module.exports = { shellService, CANCELLED };
