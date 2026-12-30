// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The engine under the native shell: node start.js <app folder> [arguments]. require('electron') is
// electron.js here; the rest is the app as it is.
'use strict';

const Module = require('module');
const fs = require('fs');
const path = require('path');

const appDir = path.resolve(process.argv[2]);
const exe = process.env.TWINDESK_SHELL || process.execPath;
const args = process.argv.slice(3);
const packaged = process.env.TWINDESK_PACKAGED === '1';
process.env.TWINDESK_NODE = process.execPath;
delete process.env.TWINDESK_PACKAGED;
process.argv = packaged ? [exe, ...args] : [exe, appDir, ...args]; // as Electron has them
process.execPath = exe;
process.type = 'browser';
process.resourcesPath = path.dirname(appDir);

const ours = path.join(__dirname, 'electron.js');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (name, ...rest) { return name === 'electron' ? ours : resolve.call(this, name, ...rest); };

const pkg = JSON.parse(fs.readFileSync(path.join(appDir, 'package.json'), 'utf8'));
require('./electron.js').$start({ appDir, pkg, packaged, exe, args });
process.on('uncaughtException', (e) => console.error('[main] uncaught', e && e.stack || e)); // Electron shows it and goes on
process.on('unhandledRejection', (e) => console.error('[main] unhandled', e && e.stack || e));
require(path.join(appDir, pkg.main || 'index.js'));
