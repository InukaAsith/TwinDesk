// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// viewer.html over a picture the app draws (TdStream, TdPicture.kt) against the same page with WebRTC's video: the same
// fingers, mouse and keys have to say the same to the computer. node android/app/src/test/js/under.js (needs playwright)
'use strict';
const assert = require('assert');
const path = require('path');
const { chromium } = require('playwright');

const PAGE = 'file://' + path.join(__dirname, '../../main/assets/web/viewer.html');
const W = 1280, H = 800, wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function open(browser, opts) {
  const ctx = await browser.newContext({ viewport: { width: 900, height: 700 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));
  await p.addInitScript(() => {
    window.sent = []; window.told = [];
    const tell = (name) => (...a) => { window.told.push([name, ...a]); };
    window.TD = { send: (s) => { const m = JSON.parse(s); window.sent.push(m); if (window.answer) window.answer(m); }, ready() {}, haptic() {}, tick() {},
      videoState: tell('videoState'), videoMetrics: tell('videoMetrics'), playing: tell('playing'), place: tell('place'), sound: tell('sound'), detail() {}, canDecodeVideo: () => false };
  });
  await p.goto(PAGE);
  await p.evaluate((o) => { window.opts = o; tdRecv({ t: 'opts', name: 'PC', inputOn: true, speed: 1, tap: true, touchpadZoom: true, ...o }); tdRecv({ t: 'screen.state', on: true, touch: false }); }, opts);
  assert.strictEqual(await p.isVisible('#by'), true, 'TdStream’s sign while it waits');
  return { p, errors, cdp: await ctx.newCDPSession(p) };
}

// The picture: the app's, or a real WebRTC call from the page to itself.
const show = {
  under: (p, w, h) => p.evaluate(([w, h]) => {
    tdRecv({ t: 'opts', name: 'PC', inputOn: true, speed: 1, tap: true, touchpadZoom: true, ...window.opts, sound: true }); tdRecv({ t: 'tds.offer', session: 7, viewerGeneration: 3, audio: true });
    tdRecv({ t: 'tds.size', session: 6, w: 1, h: 1 }); // one of before
    tdRecv({ t: 'tds.size', session: 7, w, h });
  }, [w, h]),
  video: (p, w, h) => p.evaluate(async ([w, h]) => {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h }), x = c.getContext('2d');
    setInterval(() => { x.fillStyle = `hsl(${Date.now() / 10 % 360} 80% 50%)`; x.fillRect(0, 0, w, h); }, 30);
    const pc = window.far = new RTCPeerConnection();
    pc.addTrack(c.captureStream(30).getVideoTracks()[0]);
    pc.onicecandidate = (e) => e.candidate && tdRecv({ t: 'rtc.ice', session: 7, candidate: e.candidate.toJSON() });
    window.answer = (m) => { if (m.t === 'rtc.answer') pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }); if (m.t === 'rtc.ice') pc.addIceCandidate(m.candidate); };
    await pc.setLocalDescription();
    tdRecv({ t: 'rtc.offer', session: 7, viewerGeneration: 3, sdp: pc.localDescription.sdp });
  }, [w, h]),
};

async function hands({ p, cdp }) {
  const touch = (type, ...pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
  const go = async (from, to, steps = 5) => { // fingers from one place to another
    await touch('touchStart', ...from);
    for (let k = 1; k <= steps; k++) { await touch('touchMove', ...from.map(([x, y], i) => [x + (to[i][0] - x) * k / steps, y + (to[i][1] - y) * k / steps])); await wait(20); }
    await touch('touchEnd');
    await wait(450);
  };
  await touch('touchStart', [300, 300]); await touch('touchEnd'); await wait(450); // tap
  await go([[200, 200]], [[420, 330]]);
  await go([[300, 300], [360, 300]], [[300, 420], [360, 420]]); // two fingers
  await go([[400, 350], [500, 350]], [[250, 350], [650, 350]]); // pinch
  await go([[200, 200]], [[420, 330]]);
  await touch('touchStart', [450, 350]); await wait(800); await touch('touchEnd'); await wait(450); // hold
  await p.mouse.move(500, 400); await p.mouse.down(); await p.mouse.move(560, 420); await p.mouse.up(); await p.mouse.wheel(0, 120);
  await p.keyboard.press('Shift+KeyA'); await p.keyboard.press('ArrowLeft');
  await wait(300);
}

(async () => {
  const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
  let bad = 0;
  for (const opts of [{ touch: 'pad' }, { touch: 'direct' }]) { // one page at a time: gestures go by the clock
    const said = {};
    for (const how of Object.keys(show)) {
      const page = await open(browser, opts), { p } = page;
      await show[how](p, W, H);
      await p.waitForFunction(() => told.some((x) => x[0] === 'videoState' && x[3] === true), null, { timeout: 15000 });
      assert.strictEqual(await p.isVisible('#by'), false, 'no sign over a picture');
      const overlay = await p.evaluate(() => document.getElementById('overlay').classList.contains('hidden'));
      await p.evaluate(() => { sent.length = 0; });
      await hands(page);
      said[how] = { overlay, aspect: await p.evaluate(() => { const v = told.filter((x) => x[0] === 'videoState' && x[3]).pop(); return v[4] / v[5]; }), zoom: await p.evaluate(() => document.getElementById('video').style.transform),
        sent: (await p.evaluate(() => sent)).filter((m) => m.t.startsWith('in.')) };
      if (how === 'under') {
        const place = await p.evaluate(() => told.filter((x) => x[0] === 'place').pop());
        const [, x, y, z] = said.under.zoom.match(/translate\((.*)px, (.*)px\) scale\((.*)\)/).map(Number);
        assert.deepStrictEqual(place.map((v) => (typeof v === 'number' ? Math.round(v * 1000) : v)), ['place', ...[x * 2, y * 2, z].map((v) => Math.round(v * 1000))]);
        const seen = await p.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, getComputedStyle(document.body).backgroundColor, getComputedStyle(document.getElementById('video')).visibility]);
        assert.deepStrictEqual(seen, ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)', 'hidden']);
        assert.deepStrictEqual(await p.evaluate(() => told.filter((x) => x[0] === 'sound').pop()), ['sound', true]);
        await p.evaluate(() => { let n = 0; tdRecv({ t: 'tds.stats', session: 7, at: 1000, pictures: 0, refused: 0, bytes: 0 }); window.feed = setInterval(() => { n++; tdRecv({ t: 'tds.stats', session: 7, at: 1000 + n * 100, pictures: n * 6, refused: 2, bytes: n * 25000 }); }, 100); });
        await p.waitForFunction(() => told.some((x) => x[0] === 'videoMetrics' && x[5] === 60 && x[6] === 2000 && x[7] === 2), null, { timeout: 8000 });
        await p.evaluate(() => { clearInterval(feed); tdRecv({ t: 'tds.lost', session: 7 }); });
        assert.deepStrictEqual(await p.evaluate(() => [document.documentElement.className, getComputedStyle(document.body).backgroundColor, document.getElementById('overlay').textContent, told.filter((x) => x[0] === 'videoState').pop()[3]]), ['', 'rgb(0, 0, 0)', 'Reconnecting…', false]);
        await show.video(p, 640, 400); // the computer goes on with WebRTC
        await p.waitForFunction(() => { const v = told[told.length - 1]; return v[0] === 'videoState' && v[3] === true && v[4] === 640; }, null, { timeout: 15000 });
      }
      assert.deepStrictEqual(page.errors, []);
      await p.context().close();
    }
    try {
      const kinds = new Set(said.video.sent.map((m) => m.t));
      const near = (s) => JSON.parse(JSON.stringify(s), (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 200) / 200 : v));
      assert.deepStrictEqual(near(said.under), near(said.video));
      console.log(`ok   ${opts.touch}: ${said.video.sent.length} things said, the same over both: ${[...kinds].join(' ')}`);
    } catch (e) { bad++; console.log(`FAIL ${opts.touch}: ${e.message.slice(0, 1500)}`); }
  }
  await browser.close();
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
