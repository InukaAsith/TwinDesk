// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// An iPhone's HEVC as H.264 for a window that can't decode HEVC (shared/hevc-h264.js): ffmpeg's
// output split into the windows' packets (parameter sets, then frames, keyframes marked), and a
// computer without ffmpeg. ffmpeg itself is stood in for by a script.
// Run with: node --test shared/test/hevc-h264.test.js
'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { test } = require('node:test');

const { HevcToH264, nals } = require('../hevc-h264.js');

const nal = (type, ...body) => Buffer.from([0, 0, 0, 1, type, ...body]);
const AUD = nal(9, 0xf0);
const SPS = nal(0x67, 0x42, 0xe0, 0x1f);
const PPS = nal(0x68, 0xce);
const IDR = nal(0x65, 0x88, 0x84);
const P1 = nal(0x41, 0x9a);

// A stand-in ffmpeg: what it writes, in two pieces (an access unit across them).
function fake(out) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hevc-h264-'));
  const bin = path.join(dir, 'ffmpeg');
  const half = Math.floor(out.length / 2);
  fs.writeFileSync(bin, `#!${process.execPath}\nconst b = Buffer.from('${out.toString('hex')}', 'hex');\nprocess.stdout.write(b.subarray(0, ${half}));\nsetTimeout(() => process.stdout.write(b.subarray(${half})), 30);\nprocess.stdin.resume();\n`);
  fs.chmodSync(bin, 0o755);
  return bin;
}

test('start codes of 3 and 4 bytes', () => {
  assert.deepStrictEqual(nals(Buffer.concat([AUD, Buffer.from([0, 0, 1, 0x41, 1])])), [0, 6]);
});

// (the stand-in is a #! script, which Windows can't run: there it is left out)
test('ffmpeg’s H.264 as the windows’ packets', { skip: process.platform === 'win32' }, async () => {
  const t = new HevcToH264({ bin: fake(Buffer.concat([AUD, SPS, PPS, IDR, AUD, P1, AUD])) });
  const got = [];
  t.on('video', (p) => got.push(p));
  // The stand-in is a node process: its start takes longer than the 30 ms between its pieces.
  for (let i = 0; i < 100 && got.length < 3; i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 100));
  t.close();
  assert.strictEqual(got.length, 3);
  assert.deepStrictEqual([got[0].config, got[0].data], [true, Buffer.concat([SPS, PPS])]);
  assert.deepStrictEqual([got[1].config, got[1].key, got[1].data], [false, true, IDR]);
  assert.deepStrictEqual([got[2].key, got[2].data], [false, P1]);
  assert.ok(got[2].pts > got[1].pts);
});

test('no ffmpeg: closed, missing', async () => {
  const t = new HevcToH264({ bin: path.join(os.tmpdir(), 'no-such-ffmpeg-here') });
  const why = await new Promise((r) => t.once('closed', r));
  assert.strictEqual(why, 'missing');
});
