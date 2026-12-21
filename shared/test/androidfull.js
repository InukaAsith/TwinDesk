// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// shared/androidfull.js: the full Android APK comes from this version's release, checked against the
// SHA-256 GitHub gives and kept; a local copy wins; a wrong file or a missing release is refused.
// Run: node shared/test/androidfull.js
'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fullApk } = require('../androidfull.js');

const body = Buffer.from('PK fake apk '.repeat(1000));
const sha = crypto.createHash('sha256').update(body).digest('hex');
const stream = (buf) => ({ getReader() { let done = false; return { read: async () => (done ? { done: true } : (done = true, { done: false, value: buf })) }; } });

function fakeFetch({ digest = `sha256:${sha}`, release = true, data = body } = {}) {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (url.includes('/releases/tags/')) {
      if (!release) return { ok: false, status: 404 };
      return { ok: true, status: 200, json: async () => ({ assets: [{ name: 'TwinDesk-3.3.3-full.apk', digest, size: data.length, browser_download_url: 'https://dl/full.apk' }] }) };
    }
    return { ok: true, status: 200, headers: { get: () => String(data.length) }, body: stream(data) };
  };
  return { fetch, calls };
}

(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'td-afull-'));
  const cacheDir = path.join(base, 'cache');
  const none = { vendor: path.join(base, 'nope.apk'), dist: path.join(base, 'nodist'), version: '3.3.3', cacheDir };

  const f1 = fakeFetch();
  const got = await fullApk({ ...none, fetch: f1.fetch });
  assert.strictEqual(got, path.join(cacheDir, 'TwinDesk-3.3.3-full.apk'));
  assert.ok(fs.readFileSync(got).equals(body));
  assert.ok(f1.calls[0].endsWith('/releases/tags/v3.3.3'));

  const f2 = fakeFetch();
  assert.strictEqual(await fullApk({ ...none, fetch: f2.fetch }), got, 'kept');
  assert.strictEqual(f2.calls.length, 0, 'no network the second time');

  fs.rmSync(cacheDir, { recursive: true });
  await assert.rejects(fullApk({ ...none, fetch: fakeFetch({ digest: `sha256:${'0'.repeat(64)}` }).fetch }), /didn’t match/);
  assert.ok(!fs.existsSync(got), 'a wrong file is not kept');
  await assert.rejects(fullApk({ ...none, fetch: fakeFetch({ release: false }).fetch }), /isn’t released/);

  const vendor = path.join(base, 'vendor.apk');
  fs.writeFileSync(vendor, 'x');
  const f3 = fakeFetch();
  assert.strictEqual(await fullApk({ ...none, vendor, fetch: f3.fetch }), vendor, 'a bundled copy wins');
  assert.strictEqual(f3.calls.length, 0);

  // A second Install click while the first download runs joins it, instead of deleting its .part,
  // and receives progress updates too. Equivalent cacheDir paths coalesce via path.resolve.
  fs.rmSync(cacheDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  const stalePid = path.join(cacheDir, 'TwinDesk-3.3.2-full.apk.99999.1.part');
  const staleLegacy = path.join(cacheDir, 'TwinDesk-3.3.2-full.apk.part');
  const freshOther = path.join(cacheDir, 'TwinDesk-3.3.3-full.apk.88888.1.part');
  const oldTime = new Date(Date.now() - 2 * 3600 * 1000);
  fs.writeFileSync(stalePid, 'old');
  fs.writeFileSync(staleLegacy, 'old-legacy');
  fs.writeFileSync(freshOther, 'active');
  fs.utimesSync(stalePid, oldTime, oldTime);
  fs.utimesSync(staleLegacy, oldTime, oldTime);

  const f4 = fakeFetch();
  const slow = async (url) => {
    const r = await f4.fetch(url);
    if (url.includes('/releases/tags/')) return r;
    const mid = Math.floor(body.length / 2);
    const chunks = [body.subarray(0, mid), body.subarray(mid)];
    let i = 0;
    return { ...r, body: { getReader() { return { read: async () => { await new Promise((x) => setTimeout(x, 20)); return i >= chunks.length ? { done: true } : { done: false, value: chunks[i++] }; } }; } } };
  };
  const p1 = [];
  const p2 = [];
  const altCache = path.join(cacheDir, '.', 'sub', '..');
  const [a1, a2] = await Promise.all([
    fullApk({ ...none, fetch: slow, onProgress: (v) => p1.push(v) }),
    fullApk({ ...none, cacheDir: altCache, fetch: slow, onProgress: (v) => p2.push(v) }),
  ]);
  assert.strictEqual(a1, a2, 'both callers get the same APK');
  assert.strictEqual(f4.calls.filter((u) => u.includes('/releases/tags/')).length, 1, 'only one release lookup');
  assert.ok(p1.length > 0 && p2.length > 0, 'both callers received progress');
  assert.ok(fs.readFileSync(a1).equals(body));
  assert.ok(!fs.existsSync(stalePid), 'stale pid .part removed');
  assert.ok(!fs.existsSync(staleLegacy), 'stale legacy .apk.part removed');
  assert.ok(fs.existsSync(freshOther), 'fresh foreign .part preserved');

  // Rejected download clears inflight so the next retry starts a fresh download.
  fs.rmSync(cacheDir, { recursive: true });
  await assert.rejects(fullApk({ ...none, fetch: fakeFetch({ release: false }).fetch }), /isn’t released/);
  const f5 = fakeFetch();
  assert.strictEqual(await fullApk({ ...none, fetch: f5.fetch }), got, 'retry succeeds after failure');
  assert.strictEqual(f5.calls.filter((u) => u.includes('/releases/tags/')).length, 1, 'retry made a fresh lookup');
  console.log('androidfull: ok');
})().catch((e) => { console.error(e); process.exit(1); });
