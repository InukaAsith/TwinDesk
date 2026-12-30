// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// tdRTC with a real Chromium: electron test/chromium.js <mirror> [seconds] [relay: only through today's shared/turn.js]. A picture that says the time and a tone go to
// mirror.cpp and come back; the page checks every picture and measures how old it is.
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const cp = require('child_process');
const [program, seconds = '8', relay] = process.argv.slice(2).filter((a) => !a.startsWith('-') && !/chromium\.js$/.test(a));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

function page(seconds, ice) {
  const { ipcRenderer } = require('electron');
  const W = 1280, H = 720, N = 20, CELL = 64;
  const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  const t0 = performance.now();
  const draw = () => {
    const t = Math.round(performance.now() - t0) & 0xfffff;
    g.fillStyle = `hsl(${t / 20 % 360} 60% 50%)`; g.fillRect(0, CELL, W, H);
    for (let k = 0; k < 40; k++) { g.fillStyle = `hsl(${k * 9 + t / 9} 80% 60%)`; g.fillRect((k * 97 + t / 3) % W, 100 + (k * 53) % 560, 60, 40); }
    for (let k = 0; k < N; k++) { g.fillStyle = t >> k & 1 ? '#fff' : '#000'; g.fillRect(k * CELL, 0, CELL, CELL); }
  };
  draw(); setInterval(draw, 1000 / 30);
  const ctx = new AudioContext({ sampleRate: 48000 }), osc = ctx.createOscillator(), dest = ctx.createMediaStreamDestination();
  osc.frequency.value = 1000; osc.connect(dest); osc.start();
  const a = new RTCPeerConnection(ice), b = new RTCPeerConnection(ice);
  const mine = c.captureStream(30).getVideoTracks()[0]; mine.contentHint = 'motion';
  const tr = a.addTransceiver(mine, { direction: 'sendonly' }); a.addTransceiver(dest.stream.getAudioTracks()[0], { direction: 'sendonly' });
  tr.setCodecPreferences(RTCRtpSender.getCapabilities('video').codecs.filter((x) => /h264/i.test(x.mimeType)).concat(RTCRtpSender.getCapabilities('video').codecs.filter((x) => !/h264/i.test(x.mimeType))));
  const say = (m) => ipcRenderer.send('say', m), who = { in: a, out: b }, wait = { in: [], out: [] };
  for (const [n, p] of Object.entries(who)) p.onicecandidate = (e) => e.candidate && say({ who: n, candidate: e.candidate.candidate });
  const seen = { ok: 0, bad: 0, ages: [], sizes: new Set(), tone: 0 };
  const video = document.createElement('video'); video.muted = true;
  const back = document.createElement('canvas'); back.width = W; back.height = CELL; const bg = back.getContext('2d', { willReadFrequently: true });
  const each = () => {
    seen.sizes.add(`${video.videoWidth}x${video.videoHeight}`);
    bg.drawImage(video, 0, 0, video.videoWidth, video.videoHeight * CELL / H, 0, 0, W, CELL);
    const d = bg.getImageData(0, CELL / 2, W, 1).data; let t = 0, sure = true;
    for (let k = 0; k < N; k++) { const v = d[(k * CELL + CELL / 2) * 4]; if (v > 60 && v < 195) sure = false; if (v > 128) t |= 1 << k; }
    const age = (Math.round(performance.now() - t0) & 0xfffff) - t;
    if (sure && age >= 0 && age < 3000) { seen.ok++; seen.ages.push(age); } else seen.bad++;
    video.requestVideoFrameCallback(each);
  };
  b.ontrack = (e) => {
    e.receiver.jitterBufferTarget = 0;
    if (e.track.kind === 'video') { video.srcObject = new MediaStream([e.track]); video.play(); video.requestVideoFrameCallback(each); return; }
    const el = new Audio(); el.muted = true; el.srcObject = new MediaStream([e.track]); el.play().catch(() => {});
    const an = ctx.createAnalyser(); an.fftSize = 2048; ctx.createMediaStreamSource(new MediaStream([e.track])).connect(an);
    setInterval(() => { const f = new Uint8Array(an.frequencyBinCount); an.getByteFrequencyData(f); const top = f.indexOf(Math.max(...f)); if (f[top] > 100 && Math.abs(top * 48000 / 2048 - 1000) < 60) seen.tone++; }, 100);
  };
  ipcRenderer.on('say', async (_e, m) => {
    const p = who[m.who];
    if (m.candidate) { if (p.remoteDescription) p.addIceCandidate({ candidate: m.candidate, sdpMid: m.mid, sdpMLineIndex: m.index }); else wait[m.who].push(m); return; }
    if (m.sdp === undefined) return;
    if (m.who === 'in') await a.setRemoteDescription({ type: 'answer', sdp: m.sdp });
    else { await b.setRemoteDescription({ type: 'offer', sdp: m.sdp }); await b.setLocalDescription(await b.createAnswer()); say({ who: 'out', sdp: b.localDescription.sdp }); }
    for (const x of wait[m.who]) p.addIceCandidate({ candidate: x.candidate, sdpMid: x.mid, sdpMLineIndex: x.index });
  });
  a.onnegotiationneeded = null;
  (async () => { await a.setLocalDescription(await a.createOffer()); say({ who: 'in', sdp: a.localDescription.sdp }); })();
  setTimeout(async () => {
    const st = async (p, type) => [...(await p.getStats()).values()].filter((x) => x.type === type);
    const s = seen.ages.sort((x, y) => x - y), v = (await st(b, 'inbound-rtp')).find((x) => x.kind === 'video') || {}, o = (await st(a, 'outbound-rtp')).find((x) => x.kind === 'video') || {}, t = (await st(a, 'transport'))[0] || {}, pr = (await st(a, 'candidate-pair')).find((x) => x.nominated) || {};
    ipcRenderer.send('done', { ok: seen.ok, bad: seen.bad, half: s[s.length >> 1], most: s[Math.floor(s.length * 0.95)], sizes: [...seen.sizes], tone: seen.tone, a: a.connectionState, b: b.connectionState, decoded: v.framesDecoded, dropped: v.framesDropped, freezes: v.freezeCount, lost: v.packetsLost, nack: v.nackCount, pli: v.pliCount, sent: o.framesEncoded, srtp: t.srtpCipher, estimate: pr.availableOutgoingBitrate });
  }, seconds * 1000);
}

app.whenReady().then(async () => {
  let ice = { iceServers: [] };
  if (relay) {
    const s = require('net').createServer().listen(0, '127.0.0.1');
    await new Promise((ok) => s.once('listening', ok));
    const { port } = s.address();
    await new Promise((ok) => s.close(ok));
    const turn = new (require('../../../shared/turn.js').TurnThread)({ port });
    await turn.start();
    ice = turn.ice();
  }
  const c = cp.spawn(program, ['loopback', JSON.stringify(ice)], { stdio: ['pipe', 'pipe', 'inherit'] });
  const w = new BrowserWindow({ width: 900, height: 600, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  await w.loadURL('data:text/html,<body>');
  w.webContents.on('console-message', (e) => console.log('page:', e.message));
  let stats = null;
  require('readline').createInterface({ input: c.stdout }).on('line', (l) => { const m = JSON.parse(l); if (m.stats) stats = m.stats; else if (process.env.TALK) console.log(l.slice(0, 1500)); w.webContents.send('say', m); });
  ipcMain.on('say', (_e, m) => { if (process.env.TALK) console.log('>', JSON.stringify(m).slice(0, 300)); c.stdin.write(`${JSON.stringify(m)}\n`); });
  ipcMain.once('done', async (_e, r) => {
    c.stdin.write('{"ask":"stats"}\n'); await new Promise((ok) => setTimeout(ok, 300));
    const gone = new Promise((ok) => c.on('exit', ok)); c.stdin.end(); const code = await gone;
    console.log(JSON.stringify(r)); console.log(JSON.stringify(stats));
    const s = Number(seconds), good = code === 0 && r.ok > s * 15 && r.bad <= 3 && r.tone > s * 5 && r.a === 'connected' && r.b === 'connected';
    console.log(good ? 'ok: pictures and sound through tdRTC and back' : `FAIL (it ended with ${code})`);
    app.exit(good ? 0 : 1);
  });
  await w.webContents.executeJavaScript(`(${page})(${seconds}, ${JSON.stringify(ice)})`);
});
