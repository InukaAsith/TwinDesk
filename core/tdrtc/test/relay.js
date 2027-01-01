// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Two tdRTC peers through today's relay (shared/turn.js). node test/relay.js <relay-test>
'use strict';

const cp = require('child_process');
const path = require('path');
const { TurnThread } = require('../../../shared/turn.js');

process.exitCode = 1; // until it's through
const wait = setInterval(() => {}, 1000); // the relay's thread doesn't keep node here
(async () => {
  const s = require('net').createServer().listen(0, '127.0.0.1');
  await new Promise((ok) => s.once('listening', ok));
  const { port } = s.address();
  await new Promise((ok) => s.close(ok));
  const turn = new TurnThread({ port });
  await turn.start();
  const p = cp.spawn(path.resolve(process.argv[2]), [JSON.stringify(turn.ice())], { stdio: 'inherit' });
  p.on('exit', (code) => { clearInterval(wait); turn.stop(); process.exit(code === 0 ? 0 : 1); });
})().catch((e) => { console.error(e); process.exit(1); });
