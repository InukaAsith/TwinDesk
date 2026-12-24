// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Loaded into the benchmark's engine processes (files-rig.js): says how much CPU and memory they used.
'use strict';
process.on('message', (m) => { if (m && m.op === 'cpu') process.send({ ev: 'cpu', ...process.cpuUsage(), rss: process.resourceUsage().maxRSS, now: process.memoryUsage() }); });
