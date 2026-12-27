// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The ring of the call window (callpop.js), made here: two soft notes, twice, every three seconds, on the speaker
// picked for calls (else this computer's own). Nothing runs unless a call rings; closing the window ends it.
'use strict';

window.CallRing = (() => {
  let ctx = null;
  let timer = null;
  let turn = 0;

  function note(at, hz) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.value = hz;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(0.22, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.34);
    o.connect(g).connect(ctx.destination);
    o.start(at);
    o.stop(at + 0.36);
  }

  function round() {
    if (!ctx) return;
    const t = ctx.currentTime + 0.05;
    for (const [d, hz] of [[0, 784], [0.18, 988], [0.7, 784], [0.88, 988]]) note(t + d, hz);
  }

  async function set(on, name) {
    if (on === !!timer) return;
    const mine = ++turn;
    clearInterval(timer);
    timer = null;
    if (ctx) { ctx.close().catch(() => {}); ctx = null; }
    if (!on) return;
    timer = setInterval(round, 3000);
    let sinkId = '';
    if (name) {
      const bare = (l) => String(l).replace(/^(Default|Communications) - /, '').replace(/ \([0-9a-f]{4}:[0-9a-f]{4}\)$/i, '');
      const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const d = all.find((x) => x.kind === 'audiooutput' && bare(x.label) === name);
      if (d) sinkId = d.deviceId;
    }
    if (mine !== turn) return; // answered meanwhile
    try { ctx = new AudioContext(sinkId ? { sinkId } : {}); round(); } catch (_) {} // no speaker: the window alone
  }

  return { set, get on() { return !!timer; } };
})();
