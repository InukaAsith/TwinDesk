// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Hidden window (shared/callbridge.js), only during an iPhone's call: who calls, from the phone's call line, on
// the speaker picked; the microphone picked, into the line. Echo is cancelled on a microphone; Stereo Mix (what
// this computer plays) goes as it is.
'use strict';

const api = window.bridge;
const ear = document.getElementById('ear'); // who calls, here
const mouth = document.getElementById('mouth'); // here, to them
let streams = [];
let turn = 0;
let muted = false;

const bare = (l) => String(l || '').replace(/ \((Bluetooth|[0-9a-f]{4}:[0-9a-f]{4})\)$/i, '');
const real = (d) => !['default', 'communications'].includes(d.deviceId);
const isLine = (d, phone) => real(d) && /hands-?free/i.test(d.label) && d.label.toLowerCase().includes(phone.toLowerCase());
const MIX = /stereo mix|what u hear|wave out|loopback|cable output/i;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function stop() {
  turn++;
  for (const s of streams) for (const t of s.getTracks()) t.stop();
  streams = [];
  ear.srcObject = mouth.srcObject = null;
}

async function take(id, clean) {
  const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id }, echoCancellation: clean, noiseSuppression: clean, autoGainControl: clean }, video: false });
  return s;
}

async function start(m) {
  stop();
  const me = turn;
  muted = !!m.muted;
  const fail = (why) => { if (me !== turn) return; stop(); api.state({ state: 'failed', why }); };
  try {
    let all = [];
    let line = null;
    let lineOut = null;
    for (let i = 0; i < 12; i++) { // the line's two ends come a moment after it connects
      all = await navigator.mediaDevices.enumerateDevices();
      if (me !== turn) return;
      line = all.find((d) => d.kind === 'audioinput' && isLine(d, m.phone));
      lineOut = all.find((d) => d.kind === 'audiooutput' && isLine(d, m.phone));
      if (line && lineOut) break;
      await wait(400);
    }
    if (!line || !lineOut) return fail('line');
    const pick = (kind, want) => {
      const l = all.filter((d) => d.kind === kind && real(d) && !isLine(d, m.phone));
      if (want) return l.find((d) => bare(d.label) === bare(want)) || null;
      const def = all.find((d) => d.kind === kind && d.deviceId === 'default');
      return (def && l.find((d) => def.label.endsWith(d.label))) || l[0] || null;
    };
    const mic = pick('audioinput', m.mic);
    const out = pick('audiooutput', m.out);
    if (!out) return fail('speaker');
    if (!mic) return fail('mic');
    const theirs = await take(line.deviceId, false);
    if (me !== turn) return theirs.getTracks().forEach((t) => t.stop());
    streams.push(theirs);
    const ours = await take(mic.deviceId, !MIX.test(mic.label));
    if (me !== turn) return ours.getTracks().forEach((t) => t.stop());
    streams.push(ours);
    for (const t of ours.getTracks()) t.enabled = !muted;
    for (const t of [...theirs.getTracks(), ...ours.getTracks()]) t.onended = () => fail('gone'); // unplugged
    ear.srcObject = theirs;
    mouth.srcObject = ours;
    await ear.setSinkId(out.deviceId);
    await mouth.setSinkId(lineOut.deviceId);
    await Promise.all([ear.play(), mouth.play()]);
    if (me === turn) api.state({ state: 'on', mic: bare(mic.label), out: bare(out.label) });
  } catch (e) { fail(e.message || e.name || 'refused'); }
}

api.on((m) => {
  if (m.do === 'start') start(m);
  else if (m.do === 'stop') { stop(); api.state({ state: 'off' }); }
  else if (m.do === 'mute') { muted = !!m.on; if (streams[1]) for (const t of streams[1].getTracks()) t.enabled = !muted; }
});
api.state({ state: 'ready' });
