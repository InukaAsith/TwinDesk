// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// How fast files go, between two programs on this computer: one big file, then many of 10 KB, 16 at once
// (mover.cpp). filespeed.sh builds and starts it.  filespeed.js <mover> [MB] [files]
'use strict';
const fs = require('fs'), crypto = require('crypto');
const { Peer, base, FP } = require('./filepeer.js');
const [program, mb = 400, many = 10000] = process.argv.slice(2), TOKEN = 'a1'.repeat(16), SMALL = 10000;

async function pair() {
  const host = new Peer('cpp', [], program), guest = new Peer('cpp', [], program), wait = new Map();
  for (const [a, b] of [[host, guest], [guest, host]]) a.onEvent = (e) => {
    if (e[0] === 'send') b.do('message', { m: e[1] });
    if (e[0] === 'sent') b.do('message', { m: e[3] });
    if (['unsent', 'fallback', 'fail'].includes(e[0])) throw new Error(JSON.stringify(e));
    if (['end', 'adopt'].includes(e[0]) && wait.has(e[1])) { wait.get(e[1])(); wait.delete(e[1]); }
  };
  const [, port] = await host.until((e) => e[0] === 'port', 'port');
  await guest.until((e) => e[0] === 'port', 'port');
  const s = { token: TOKEN, transport: 'ip', address: '127.0.0.1', fx2: true };
  await host.ask('session', { s: { ...s, host: true } });
  const [fx2Port] = await host.ask('ready');
  await guest.ask('ready');
  await guest.ask('session', { s: { ...s, host: false, port, fp: FP, fx2Port } });
  const into = fs.mkdtempSync(`${base}/in`);
  return {
    async send(id, path, size) {
      await host.ask('accept', { id, path: `${into}/${id}`, size }, 'accepted');
      const there = new Promise((ok) => { wait.set(id, ok); });
      guest.do('send', { id, path, size });
      return there;
    },
    async close() { await Promise.all([host.close(), guest.close()]); fs.rmSync(into, { recursive: true }); },
  };
}

(async () => {
  const size = mb * 1e6, big = `${base}/big`, small = `${base}/small`;
  fs.writeFileSync(big, crypto.randomBytes(size)), fs.writeFileSync(small, crypto.randomBytes(SMALL));
  for (let round = 0; round < 2; round++) {
    const p = await pair();
    let at = Date.now();
    await p.send('big', big, size);
    console.log(`${mb} MB in one file: ${Math.round(size / 1000 / (Date.now() - at))} MB/s`);
    at = Date.now();
    let k = 0;
    await Promise.all(Array.from({ length: 16 }, async () => { while (k < many) await p.send(`s${k++}`, small, SMALL); }));
    console.log(`${many} files of 10 KB: ${((Date.now() - at) / 1000).toFixed(2)} s`);
    await p.close();
  }
  process.exit();
})().catch((e) => { console.error(e); process.exit(1); });
