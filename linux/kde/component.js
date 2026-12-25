// SPDX-License-Identifier: GPL-3.0-only
'use strict';
const { execFile } = require('child_process');
const path = require('path');
const { promisify } = require('util');
const Pkexec = require('../../shared/pkexec');
const exec = promisify(execFile);
const CHECK = 'check';
const STOP_TIMEOUT_MS = 5000;
const ACTIONS = new Set([CHECK, 'deps', 'install', 'remove']);
const available = info => info?.state === 'installed' || info?.state === 'external';

async function execute(action) {
  const [cmd, args] = Pkexec.command('/usr/bin/pkexec', []);
  const env = { ...process.env, PATH: '/usr/bin:/bin' };
  // Compile against the host, even when Electron was started by AppRun.
  for (const key of ['LD_LIBRARY_PATH', 'QT_PLUGIN_PATH', 'QML2_IMPORT_PATH', 'CMAKE_PREFIX_PATH',
    'PKG_CONFIG_PATH', 'PYTHONPATH', 'PYTHONHOME']) delete env[key];
  const { stdout } = await exec('/usr/bin/python3',
    ['-E', '-s', '-B', path.join(__dirname, 'component.py'), action, JSON.stringify([cmd, ...args])],
    { env, timeout: action === CHECK ? 15000 : 600000 });
  return JSON.parse(stdout);
}

class Component {
  constructor(moves, run = execute) {
    this.moves = moves;
    this.run = run;
    this.info = { state: 'checking' };
  }

  get ready() {
    return available(this.info) && !this.busy;
  }

  view() {
    return { ...this.info, busy: this.busy, detail: this.detail || this.moves.error,
      active: this.moves.windows.size > 0 };
  }

  async act(action) {
    const moves = this.moves;
    if (moves.closed || this.busy || !ACTIONS.has(action) || moves.windows.size || moves.suspended) return;
    if (action === 'remove' && !this.info.managed) return;
    if (action === 'install' && !['missing', 'update', 'installed'].includes(this.info.state)) return;
    if (action === 'deps' && this.info.state !== 'deps') return;
    this.busy = action;
    this.detail = '';
    moves.onChange();
    try {
      const proc = moves.proc;
      if (proc && action !== CHECK) {
        const closed = new Promise((resolve, reject) => {
          const timer = setTimeout(() => {
            proc.kill();
            reject(new Error('KWin bridge did not stop in time. Check again.'));
          }, STOP_TIMEOUT_MS);
          proc.once('close', () => { clearTimeout(timer); resolve(); });
        });
        moves.shutdown();
        await closed;
        if (moves.suspended || moves.closed) return;
      }
      this.info = await this.run(action);
      moves.error = '';
    } catch (e) {
      this.detail = (e.stderr || e.message).trim().slice(-800);
      if (action === CHECK) this.info = { state: 'failed' };
    } finally {
      this.busy = '';
      if (!moves.suspended && !moves.closed) moves.apply();
      moves.onChange();
    }
  }
}

module.exports = { Component, available, execute };
