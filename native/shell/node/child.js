// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// In a process electron.js's utilityProcess starts: process.parentPort, as Electron has it.
'use strict';
const { EventEmitter } = require('events');
const port = new EventEmitter();
port.postMessage = (m) => { if (process.connected) process.send(m); };
port.start = () => {};
process.on('message', (data) => port.emit('message', { data, ports: [] }));
process.on('disconnect', () => process.exit(0)); // never outlives TwinDesk
process.parentPort = port;
