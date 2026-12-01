// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
'use strict';
// PhoneHub with backup options but off: photo-backup.js isn't loaded; with a file saying on, it is.
const path = require('path'), fs = require('fs'), os = require('os');
const { EventEmitter } = require('events');
const R = path.join(__dirname, '..') + '/';
const { PhoneHub } = require(R + 'phonehub.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-'));
const file = path.join(dir, 'photo-backup.json');
const server = new EventEmitter(); server.sendToClient = () => {}; server.current = { os: 'android', deviceId: 'p', name: 'P' };
const settings = { hub: { media: true } };
const hub = new PhoneHub({ server, getSettings: () => settings, save() {}, backup: { file, pictures: dir, receiver: () => null } });
hub.started();
const loaded = () => Object.keys(require.cache).some((k) => k.endsWith('photo-backup.js'));
if (loaded() || hub.backup) throw new Error('loaded while off');
fs.writeFileSync(file, JSON.stringify({ phones: { p: { on: false } } }));
hub.started();
if (loaded() || hub.backup) throw new Error('loaded while saved off');
fs.writeFileSync(file, JSON.stringify({ phones: { p: { on: true, albums: { 1: 'Camera' } } } }));
hub.started();
if (!loaded() || !hub.backup) throw new Error('not loaded while on');
fs.rmSync(dir, { recursive: true, force: true });
console.log('photo-backup-lazy: ok');
