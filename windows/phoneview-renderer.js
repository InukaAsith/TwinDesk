// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// The phone window: decodes the phone's H.264 (WebCodecs, Annex B with SPS/PPS in band) onto a
// canvas, plays its sound (raw 48 kHz stereo PCM through pcm-worklet.js), and turns this PC's
// mouse, touchpad and keyboard into the phone's touches, scrolls and keys (port of
// mac/phoneview-renderer.js):
//   click / drag = a finger · hover = the mouse · right click = Back · middle click = Home
//   wheel / two-finger scroll = scroll · pinch = two fingers pinching · keys = keys
'use strict';

(() => {
  const api = window.phoneview;
  const playerI18n = window.PlayerI18n;
  const q = new URLSearchParams(location.search);
  const kind = q.get('kind') || 'screen';
  // A camera's window opens hidden: its picture goes to the Camera tab, and to the virtual camera
  // while that's on (shared/vcam-feed.js); Camera › Rotate turns it here too.
  const vcam = kind === 'camera' && window.CamOut ? window.CamOut() : null;
  let turn = 0;
  let mirrored = false; // Camera › Mirror (shared/vcam-feed.js)
  document.body.classList.add(kind);
  const titleKey = q.get('titleKey');
  const localTitle = ['Phone', 'Phone Camera', 'Phone sound', '{name} Camera'].includes(titleKey);
  for (const el of [document.getElementById('title'), document.querySelector('title')]) {
    if (localTitle) playerI18n.text(el, titleKey, { name: q.get('titleName') || '' });
    else if (q.get('title')) playerI18n.literal(el, q.get('title'));
    else playerI18n.text(el, 'Phone');
  }
  const canvas = document.getElementById('screen');
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
  const status = document.getElementById('status');
  const localStatuses = new Set(['The phone can’t share its screen', 'The phone’s screen helper didn’t start', 'the screen helper stopped', 'the connection closed', 'closed', 'stopped']);
  let closedStatus = null;
  const ACTION = { DOWN: 0, UP: 1, MOVE: 2, HOVER_MOVE: 7, HOVER_EXIT: 10 };
  const FINGER = -2; // scrcpy's generic finger
  let size = null; // video size
  let decoder = null;
  let config = null; // SPS/PPS, sent in front of the next key frame
  let waitingKey = true;
  // Skip to the next keyframe, and ask the phone for one now (it sends one only every ~10 s):
  // the frames in between build on each other, so drawing them on a gap smears the picture.
  let askedKey = 0;
  function needKey() {
    waitingKey = true;
    const now = performance.now();
    if (now - askedKey < 1000) return;
    askedKey = now;
    api.send({ t: 'resetVideo' });
  }

  const setStatus = (key, vars) => {
    closedStatus = null;
    playerI18n.text(status, key, vars);
    status.hidden = !key;
  };

  function renderClosedStatus(s) {
    const key = s.closedKey || (localStatuses.has(s.closed) ? s.closed : '');
    setStatus('The phone stopped sharing ({reason}).', { reason: key ? playerI18n.t(key, s.closedVars) : s.closed });
    closedStatus = s;
  }
  playerI18n.onChange(() => { if (closedStatus) renderClosedStatus(closedStatus); });

  // ---- video ----

  // H.265 (an iPhone on the cable, ios-control's stream): its config packet is VPS, SPS and PPS. The
  // codec string comes from the SPS's profile_tier_level (ISO/IEC 14496-15 E.3): hvc1.<space><profile>.
  // <compatibility, bits reversed>.<tier><level>[.<constraint bytes>]. null: not H.265.
  function hevcCodecOf(cfg) {
    for (let i = 0; i + 5 < cfg.length; i++) {
      if (cfg[i] !== 0 || cfg[i + 1] !== 0 || cfg[i + 2] !== 1 || ((cfg[i + 3] >> 1) & 0x3f) !== 33) continue;
      const raw = [];
      let zeros = 0;
      for (let j = i + 5; j < cfg.length && raw.length < 14; j++) { // past the NAL header, emulation bytes out
        const b = cfg[j];
        if (zeros >= 2 && b === 3) { zeros = 0; continue; }
        zeros = b === 0 ? zeros + 1 : 0;
        raw.push(b);
      }
      if (raw.length < 13) return null;
      const ptl = raw.slice(1, 13);
      const space = ['', 'A', 'B', 'C'][ptl[0] >> 6];
      const tier = (ptl[0] >> 5) & 1 ? 'H' : 'L';
      const profile = ptl[0] & 0x1f;
      let compat = 0;
      for (let k = 0; k < 32; k++) if ((((ptl[1] << 24) | (ptl[2] << 16) | (ptl[3] << 8) | ptl[4]) >>> k) & 1) compat |= 1 << (31 - k);
      const cons = ptl.slice(5, 11);
      let last = cons.length;
      while (last > 0 && cons[last - 1] === 0) last--;
      const tail = cons.slice(0, last).map((b) => '.' + b.toString(16).toUpperCase()).join('');
      return `hvc1.${space}${profile}.${(compat >>> 0).toString(16).toUpperCase()}.${tier}${ptl[11]}${tail}`;
    }
    return null;
  }

  function codecOf(sps) {
    const hevc = hevcCodecOf(sps);
    if (hevc) return hevc;
    // Annex B: find the SPS NAL (type 7); profile, constraints and level are the next three bytes.
    for (let i = 0; i + 4 < sps.length; i++) {
      if (sps[i] === 0 && sps[i + 1] === 0 && sps[i + 2] === 1 && (sps[i + 3] & 0x1f) === 7) {
        const h = (b) => b.toString(16).padStart(2, '0');
        return `avc1.${h(sps[i + 4])}${h(sps[i + 5])}${h(sps[i + 6])}`;
      }
    }
    return 'avc1.42e01f';
  }

  let recorder = null;
  let minimized = false;
  let heldFrame = null;
  let pendingFrame = null;
  let rafId = 0;
  let videoEpoch = 0;

  function releaseHeldFrame() {
    if (heldFrame) heldFrame.close();
    heldFrame = null;
  }

  function releasePendingFrame() {
    if (pendingFrame) pendingFrame.close();
    pendingFrame = null;
    if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId);
    rafId = 0;
  }

  function paintFrame(frame) {
    // A picture a little larger than the screen it shows (an iPhone's encoder pads to its blocks,
    // without saying so in the stream): the screen's part only.
    const fw = frame.displayWidth;
    const fh = frame.displayHeight;
    const crop = size && size.width <= fw && size.height <= fh && fw - size.width < 32 && fh - size.height < 32;
    const cw = crop ? size.width : fw;
    const ch = crop ? size.height : fh;
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
      fit();
    }
    ctx.drawImage(frame, 0, 0, cw, ch, 0, 0, cw, ch);
    if (vcam) vcam.push(frame, fw, fh);
  }

  function flushPendingFrame() {
    rafId = 0;
    if (!pendingFrame) return;
    const f = pendingFrame;
    pendingFrame = null;
    try { paintFrame(f); } finally { f.close(); }
  }

  function paintHeldFrame() {
    flushPendingFrame();
    if (!heldFrame) return;
    try { paintFrame(heldFrame); } finally { releaseHeldFrame(); }
  }

  window.addEventListener('beforeunload', () => { videoEpoch++; releasePendingFrame(); releaseHeldFrame(); });
  function makeDecoder(codec) {
    if (decoder && decoder.state !== 'closed') try { decoder.close(); } catch {}
    releasePendingFrame();
    releaseHeldFrame();
    const epoch = ++videoEpoch;
    decoder = new VideoDecoder({
      output: (frame) => {
        if (epoch !== videoEpoch) { frame.close(); return; }
        const recording = !!(recorder && recorder.recording());
        if (kind === 'app' && minimized && !recording) {
          releasePendingFrame();
          releaseHeldFrame();
          heldFrame = frame;
        } else if (typeof requestAnimationFrame === 'function' && !recording && !vcam) {
          releaseHeldFrame();
          if (pendingFrame) pendingFrame.close();
          pendingFrame = frame;
          if (!rafId) rafId = requestAnimationFrame(flushPendingFrame);
        } else {
          releasePendingFrame();
          releaseHeldFrame();
          try { paintFrame(frame); } finally { frame.close(); }
        }
        if (!status.hidden) setStatus('');
      },
      error: (e) => {
        if (epoch !== videoEpoch) return;
        releasePendingFrame();
        releaseHeldFrame();
        console.warn('decoder', e.message);
        // The GPU's decoder refused this stream (some drivers, a high H.264 level): the window waited
        // for the picture for good (#233), as a closed decoder takes nothing more. Software from then on.
        if (hwDecode) {
          hwDecode = false;
          console.warn('decoder: trying software decoding');
          setTimeout(() => {
            if (epoch !== videoEpoch) return;
            makeDecoder(codec); waitingKey = true; needKey();
          }, 0);
          return;
        }
        needKey();
      },
    });
    decoder.configure({ codec, optimizeForLatency: true, hardwareAcceleration: hwDecode ? 'prefer-hardware' : 'prefer-software' });
  }
  let hwDecode = true;

  api.on('video', (p) => {
    const data = p.data instanceof Uint8Array ? p.data : new Uint8Array(p.data);
    if (p.config) {
      config = data;
      makeDecoder(codecOf(data));
      waitingKey = true;
      return;
    }
    if (!decoder || decoder.state !== 'configured') return;
    if (waitingKey && !p.key) return needKey();
    // Behind (a slow decoder): drop up to a fresh keyframe rather than one frame, which smears.
    if (decoder.decodeQueueSize > 4 && !p.key) return needKey();
    let chunk = data;
    if (p.key && config) {
      chunk = new Uint8Array(config.length + data.length);
      chunk.set(config, 0);
      chunk.set(data, config.length);
    }
    waitingKey = false;
    decoder.decode(new EncodedVideoChunk({ type: p.key ? 'key' : 'delta', timestamp: p.pts, data: chunk }));
  });

  api.on('size', (s) => {
    size = s;
    fit();
  });

  // A brief message that floats over the picture on its own (the video status line below is cleared
  // by the next frame, so it can't hold a note): used for the unlock result.
  let toastTimer = 0;
  function toast(key, vars) {
    let el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:60;max-width:80vw;padding:9px 16px;border-radius:999px;background:rgba(28,28,30,.92);color:#f5f5f7;font:13px system-ui,-apple-system,sans-serif;box-shadow:0 6px 24px rgba(0,0,0,.5);opacity:0;transition:opacity .18s;pointer-events:none';
      document.body.appendChild(el);
    }
    playerI18n.text(el, key, vars);
    el.style.opacity = '1';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2200);
  }

  api.on('status', (s) => {
    if (s.noteKey) toast(s.noteKey, s.noteVars);
    if (s.via) {
      const el = document.getElementById('via');
      el.textContent = s.via === 'usb' ? 'USB' : 'Wi-Fi';
      el.className = s.via;
      el.dataset.i18nTitle = s.via === 'usb' ? 'Through the USB cable' : 'Through wireless debugging';
      playerI18n.translate(el);
      el.hidden = false;
    }
    if (s.closed || s.error) { releasePendingFrame(); releaseHeldFrame(); }
    if (s.closed) videoEpoch++;
    if (s.error) {
      closedStatus = null;
      if (s.errorKey) setStatus(s.errorKey, s.errorVars);
      else if (localStatuses.has(s.error)) setStatus(s.error);
      else { playerI18n.literal(status, s.error); status.hidden = false; }
    } else if (s.closed) renderClosedStatus(s);
    else if (s.ready && !size) setStatus('Waiting for the picture…');
  });

  // An app's virtual display has at least 2 pixels per point, like the Mac's: at 100% scaling a
  // 1-pixel display looks blurry. Same rule as phoneview.js's openApp.
  const appScale = () => Math.max(2, devicePixelRatio);

  // Keep the picture fitted to the stage. For an app window in the same orientation as the stage,
  // fill the stage smoothly when aspect differences are small (16px encoder snapping and active
  // resize drags) so black bars do not appear while dragging in portrait or landscape.
  let resizing = false;
  let resizeEndTimer = 0;
  function fit() {
    const stage = document.getElementById('stage');
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    if (!sw || !sh) return;
    const w = canvas.width || (size && size.width) || 9;
    const h = canvas.height || (size && size.height) || 19;
    const side = turn % 180 !== 0; // turned sideways: fitted by its turned size
    const vw = side ? h : w;
    const vh = side ? w : h;
    let cw, ch;
    const isFull = !!(document.body && document.body.classList && typeof document.body.classList.contains === 'function' && document.body.classList.contains('full'));
    if (kind === 'app' && !side && !isFull
        && Math.max(sw / sh, sh / sw) <= 22 / 9 + 0.05
        && (sw >= sh) === (vw >= vh) // an app turned the other way (#258) stays letterboxed, even mid-drag
        && (resizing || Math.abs(Math.log((sw / sh) / (vw / vh))) <= 0.08)) { // settled: only a few pixels' snap is filled
      cw = sw;
      ch = sh;
    } else {
      const k = Math.min(sw / vw, sh / vh);
      cw = Math.round(w * k);
      ch = Math.round(h * k);
    }
    canvas.style.width = `${cw}px`;
    canvas.style.height = `${ch}px`;
    canvas.style.transform = [mirrored ? 'scaleX(-1)' : '', turn ? `rotate(${turn}deg)` : ''].join(' ').trim(); // Camera › Mirror: after the turn
  }
  if (vcam) vcam.onRotate((deg, mir) => { turn = deg; mirrored = !!mir; fit(); });
  let lastResizeSent = '';
  let lastResizeAt = 0;
  function sendAppResize() {
    const stage = document.getElementById('stage');
    const cw = stage.clientWidth, ch = stage.clientHeight;
    if (cw <= 0 || ch <= 0) return;
    const s = appScale();
    const w = Math.round(cw * s), h = Math.round(ch * s);
    const key = `${w}x${h}:${cw}x${ch}`;
    if (key === lastResizeSent) return;
    lastResizeSent = key;
    lastResizeAt = performance.now();
    api.send({ t: 'resize', w, h, cw, ch });
  }
  new ResizeObserver(() => {
    if (kind === 'app') {
      resizing = true;
      clearTimeout(resizeEndTimer);
      resizeEndTimer = setTimeout(() => { resizing = false; fit(); }, 450);
    }
    fit();
    // An app window: its virtual display follows the window (device pixels).
    if (kind === 'app') {
      clearTimeout(fit.timer);
      const elapsed = performance.now() - lastResizeAt;
      fit.timer = setTimeout(sendAppResize, elapsed >= 80 ? 16 : 80 - elapsed);
    }
  }).observe(document.getElementById('stage'));

  // ---- sound ----

  let player = null;
  let actx = null;
  async function startAudio() {
    actx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    await actx.audioWorklet.addModule('pcm-worklet.js');
    player = new AudioWorkletNode(actx, 'pcm-player', { outputChannelCount: [2] });
    player.connect(actx.destination);
    await micSink();
    if (actx.state === 'suspended') await actx.resume(); // never left waiting for a click
  }

  // The phone's microphone (kind 'mic'): played into what apps here take as a microphone, the
  // output picked, else the TwinDesk Microphone's sink (Linux), else a virtual audio cable.
  const CABLE = /CABLE Input|VB-Audio|BlackHole|Loopback Audio|Soundflower|Virtual Cable/i;
  async function micSink() {
    if (kind !== 'mic' || !actx || typeof actx.setSinkId !== 'function') return;
    try {
      const outs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
      const sink = q.get('sink');
      const d = (sink && outs.find((o) => o.deviceId === sink))
        || (q.get('virtual') && outs.find((o) => /TwinDesk.Microphone.output/i.test(o.label)))
        || outs.find((o) => CABLE.test(o.label));
      if (d) await actx.setSinkId(d.deviceId); // none: the speakers, as a computer's microphone does
    } catch (e) { console.warn('mic output', e.message); }
  }
  if (kind === 'mic') navigator.mediaDevices.addEventListener('devicechange', () => micSink());
  api.on('audio', (d) => {
    if (!player) {
      if (!startAudio.started) startAudio.started = startAudio().catch((e) => console.warn('audio', e.message));
      return;
    }
    const u8 = d instanceof Uint8Array ? d : new Uint8Array(d);
    const s16 = new Int16Array(u8.buffer, u8.byteOffset, u8.byteLength >> 1);
    const f = new Float32Array(s16.length);
    for (let i = 0; i < s16.length; i++) f[i] = s16[i] / 32768;
    player.port.postMessage(f, [f.buffer]);
  });

  // The phone's own capture (no wireless debugging): Opus packets through the session, 20 ms each
  // (or raw 48 kHz stereo s16le from a phone without an Opus encoder).
  let opusDec = null;
  let ts = 0;
  const play = (f) => player && player.port.postMessage(f, [f.buffer]);
  const fromOpus = (a) => {
    const n = a.numberOfFrames;
    const f = new Float32Array(n * 2);
    const ch = [];
    for (let c = 0; c < Math.min(2, a.numberOfChannels); c++) {
      const p = new Float32Array(n);
      a.copyTo(p, { planeIndex: c, format: 'f32-planar' });
      ch.push(p);
    }
    a.close();
    const [l, r = l] = ch;
    for (let i = 0; i < n; i++) { f[i * 2] = l[i]; f[i * 2 + 1] = r[i]; }
    play(f);
  };
  api.on('netaudio', (m) => {
    if (!player) {
      if (!startAudio.started) startAudio.started = startAudio().catch((e) => console.warn('audio', e.message));
      return;
    }
    for (const b64 of m.p) {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      if (m.codec === 'pcm') {
        const s16 = new Int16Array(u8.buffer, 0, u8.byteLength >> 1);
        const f = new Float32Array(s16.length);
        for (let i = 0; i < s16.length; i++) f[i] = s16[i] / 32768;
        play(f);
        continue;
      }
      if (!opusDec || opusDec.state === 'closed') {
        opusDec = new AudioDecoder({ output: fromOpus, error: (e) => console.warn('opus', e.message) });
        opusDec.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 });
        ts = 0;
      }
      opusDec.decode(new EncodedAudioChunk({ type: 'key', timestamp: ts, data: u8 }));
      ts += 20000;
    }
  });

  // ---- input ----

  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    const w = (size && size.width) || canvas.width;
    const h = (size && size.height) || canvas.height;
    return { x: Math.max(0, Math.min(w - 1, ((e.clientX - r.left) / r.width) * w)), y: Math.max(0, Math.min(h - 1, ((e.clientY - r.top) / r.height) * h)) };
  };

  let down = false;
  let rightDown = false;
  let rightDragging = false;
  let rightStart = null;

  // A touchscreen on this computer (#316): each finger is one of the phone's, so a tap taps, a swipe
  // swipes and two fingers pinch, without the mouse's right-click Back or hover. The canvas takes
  // touches itself (touch-action: none in phoneview.css), or Chromium would pan with them and cancel.
  const fingers = new Map(); // pointerId -> the phone's pointer id, 0..9
  const fingerDown = (e) => {
    let id = 0;
    const used = new Set(fingers.values());
    while (used.has(id) && id < 9) id++;
    if (used.has(id)) return; // ten already
    fingers.set(e.pointerId, id);
    try { canvas.setPointerCapture(e.pointerId); } catch {}
    api.send({ t: 'touch', action: ACTION.DOWN, pointer: id, ...at(e) });
  };
  const fingerMove = (e) => {
    if (fingers.has(e.pointerId)) api.send({ t: 'touch', action: ACTION.MOVE, pointer: fingers.get(e.pointerId), ...at(e) });
  };
  const fingerUp = (e) => {
    if (!fingers.has(e.pointerId)) return;
    try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch {}
    api.send({ t: 'touch', action: ACTION.UP, pointer: fingers.get(e.pointerId), ...at(e) });
    fingers.delete(e.pointerId);
  };

  canvas.addEventListener('pointerdown', (e) => {
    canvas.focus();
    if (e.pointerType === 'touch') return fingerDown(e);
    if (e.button === 1) return api.send({ t: 'nav', key: 'home' });
    if (e.button === 2) {
      canvas.setPointerCapture(e.pointerId);
      rightDown = true;
      rightDragging = false;
      rightStart = { ...at(e), clientX: e.clientX, clientY: e.clientY };
      return;
    }
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    down = true;
    api.send({ t: 'touch', action: ACTION.DOWN, pointer: FINGER, ...at(e) });
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return fingerMove(e);
    if (rightDown && rightStart) {
      const dist = Math.hypot(e.clientX - rightStart.clientX, e.clientY - rightStart.clientY);
      if (!rightDragging && dist > 5) {
        rightDragging = true;
        api.send({ t: 'touch', action: ACTION.DOWN, pointer: FINGER, x: rightStart.x, y: rightStart.y });
      }
      if (rightDragging) {
        api.send({ t: 'touch', action: ACTION.MOVE, pointer: FINGER, ...at(e) });
      }
      return;
    }
    if (down) api.send({ t: 'touch', action: ACTION.MOVE, pointer: FINGER, ...at(e) });
    else api.send({ t: 'touch', action: ACTION.HOVER_MOVE, pointer: -1, ...at(e) });
  });

  const up = (e) => {
    if (e.pointerType === 'touch') return fingerUp(e);
    try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch {}
    if (e.button === 2 && rightDown) {
      if (rightDragging) {
        api.send({ t: 'touch', action: ACTION.UP, pointer: FINGER, ...at(e) });
      } else {
        // Simple right-click tap without dragging: standard Back action
        api.send({ t: 'nav', key: 'back' });
      }
      rightDown = false;
      rightDragging = false;
      rightStart = null;
      return;
    }
    if (!down) return;
    down = false;
    api.send({ t: 'touch', action: ACTION.UP, pointer: FINGER, ...at(e) });
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', (e) => {
    if (e.pointerType === 'touch') return fingerUp(e);
    try { if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId); } catch {}
    if (rightDown) {
      if (rightDragging) api.send({ t: 'touch', action: ACTION.UP, pointer: FINGER, ...at(e) });
      rightDown = false;
      rightDragging = false;
      rightStart = null;
    }
    if (down) {
      down = false;
      api.send({ t: 'touch', action: ACTION.UP, pointer: FINGER, ...at(e) });
    }
  });
  // Off the picture: the mouse stops hovering there (left hovering, the phone's edges and gesture
  // navigation stop answering touches until it restarts).
  canvas.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'touch') return;
    if (!down && !rightDown) api.send({ t: 'touch', action: ACTION.HOVER_EXIT, pointer: -1, ...at(e) });
  });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // Scroll, and pinch (Chromium turns a touchpad pinch into ctrl+wheel): two fingers around the
  // pointer, moving apart or together, lifted when the pinch stops.
  let pinch = null;
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const p = at(e);
    if (e.ctrlKey) {
      const w = (size && size.width) || canvas.width;
      if (!pinch) {
        pinch = { cx: p.x, cy: p.y, d: w * 0.08 };
        api.send({ t: 'touch', action: ACTION.DOWN, pointer: 0, x: pinch.cx - pinch.d, y: pinch.cy });
        api.send({ t: 'touch', action: ACTION.DOWN, pointer: 1, x: pinch.cx + pinch.d, y: pinch.cy });
      }
      pinch.d = Math.max(10, Math.min(w * 0.45, pinch.d * Math.exp(-e.deltaY / 60)));
      api.send({ t: 'touch', action: ACTION.MOVE, pointer: 0, x: pinch.cx - pinch.d, y: pinch.cy });
      api.send({ t: 'touch', action: ACTION.MOVE, pointer: 1, x: pinch.cx + pinch.d, y: pinch.cy });
      clearTimeout(pinch.timer);
      pinch.timer = setTimeout(() => {
        api.send({ t: 'touch', action: ACTION.UP, pointer: 0, x: pinch.cx - pinch.d, y: pinch.cy });
        api.send({ t: 'touch', action: ACTION.UP, pointer: 1, x: pinch.cx + pinch.d, y: pinch.cy });
        pinch = null;
      }, 160);
      return;
    }
    const k = e.deltaMode === 1 ? 1 : 1 / 100; // lines, or pixels (100 a wheel notch)
    api.send({ t: 'scroll', ...p, hs: -e.deltaX * k, vs: -e.deltaY * k });
  }, { passive: false });

  // Keys go to the phone; Alt+F4 closes the window like any other. Enter in a chat app and the
  // arrows that swipe are worked out in phoneview.js (shared/phonechat.js).
  const onKey = (e) => {
    if (e.altKey && e.code === 'F4') return;
    if (e.isComposing || e.keyCode === 229) return; // the IME's (Korean, Chinese, Japanese): its text comes from ime below
    e.preventDefault();
    api.send({ t: 'key', code: e.code, down: e.type === 'keydown', repeat: e.repeat, key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, altGr: !!(e.getModifierState && e.getModifierState('AltGraph')) }); // key: what it types here (shared/phonetype.js)
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);

  // This computer's IME (Korean, Chinese, Japanese…, #447): it composes only into a text field, so
  // one stays focused out of sight. What it commits goes to the phone as text (the phone's keyboard
  // never sees the keys it took); the keys it doesn't take are kept from the field (onKey) and go as keys.
  const ime = document.createElement('textarea');
  ime.setAttribute('aria-hidden', 'true');
  ime.tabIndex = -1;
  ime.style.cssText = 'position:fixed;left:-1000px;top:0;width:10px;height:10px;opacity:0;pointer-events:none';
  document.body.appendChild(ime);
  const typed = (text) => { if (text) api.send({ t: 'text', text: String(text).slice(0, 1000) }); };
  const tapKey = (code) => { api.send({ t: 'key', code, key: code, down: true }); api.send({ t: 'key', code, key: code, down: false }); };
  ime.addEventListener('compositionend', (e) => { typed(e.data); setTimeout(() => { ime.value = ''; }, 0); });
  ime.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'insertCompositionText') return; // being composed: it comes at compositionend
    e.preventDefault();
    if (e.inputType === 'insertText') typed(e.data); // committed without a composition
    else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') tapKey('Enter'); // Enter that ended a composition
  });
  const imeFocus = () => { if (document.activeElement !== ime) ime.focus({ preventScroll: true }); };
  window.addEventListener('focus', imeFocus);
  document.addEventListener('pointerup', () => setTimeout(imeFocus, 0));
  imeFocus();
  window.addEventListener('blur', () => {
    if (rightDown) {
      if (rightDragging) api.send({ t: 'touch', action: ACTION.UP, pointer: FINGER, x: 0, y: 0 });
      rightDown = false;
      rightDragging = false;
      rightStart = null;
    }
    if (down) {
      down = false;
      api.send({ t: 'touch', action: ACTION.UP, pointer: FINGER, x: 0, y: 0 });
    }
    for (const code of ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight']) api.send({ t: 'key', code, down: false });
  });

  // Files dragged onto the window go to the phone.
  document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drop'); });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
  document.addEventListener('drop', (e) => {
    e.preventDefault();
    document.body.classList.remove('drop');
    // As an array: a FileList reaches the preload as a plain object, which can't be iterated.
    if (e.dataTransfer && e.dataTransfer.files.length) api.drop([...e.dataTransfer.files]);
  });

  // ---- controls ----
  // In the title bar, as on the Mac (the default), or a side panel down the right (Phone page ›
  // Side panel). An app window runs on a display
  // of its own, so what acts on the phone's main screen (Recents, the shade, Power) isn't there,
  // and its Rotate turns the window round. A camera window has the camera's own.
  const ICONS = {
    tray: '<path d="M3.5 11.5v4h13v-4 M10 3.5v8 M6.8 8.4l3.2 3.2 3.2-3.2"/>',
    back: '<path d="M12.5 4.5 7 10l5.5 5.5"/>',
    home: '<circle cx="10" cy="10" r="5.5"/>',
    recents: '<rect x="5" y="5" width="10" height="10" rx="1.5"/>',
    notifications: '<path d="M5.5 13.5V9a4.5 4.5 0 0 1 9 0v4.5l1.5 1.5h-12z M8.5 16.5a1.5 1.5 0 0 0 3 0"/>',
    settings: '<path d="M4 6h12 M4 10h12 M4 14h12"/><circle cx="7.5" cy="6" r="1.6"/><circle cx="12.5" cy="10" r="1.6"/><circle cx="8.5" cy="14" r="1.6"/>',
    rotate: '<path d="M4.5 10a5.5 5.5 0 1 0 1.6-3.9 M4.5 3.5v3h3"/>',
    autoRotate: '<rect x="6.5" y="4" width="7" height="12" rx="1.5"/><path d="M3 8.5a7.5 7.5 0 0 1 2-4 M17 11.5a7.5 7.5 0 0 1-2 4 M3.5 4.2l1.5.3-.2 1.6 M16.5 15.8l-1.5-.3.2-1.6"/>',
    volumeUp: '<path d="M3.5 8h2.5l3.5-3v10l-3.5-3H3.5z M14 7.5v5 M11.5 10h5"/>',
    volumeDown: '<path d="M3.5 8h2.5l3.5-3v10l-3.5-3H3.5z M11.5 10h5"/>',
    mute: '<path d="M3.5 8h2.5l3.5-3v10l-3.5-3H3.5z M12 8l4 4 M16 8l-4 4"/>',
    power: '<path d="M10 3.5v6 M6.2 6a5.5 5.5 0 1 0 7.6 0"/>',
    unlock: '<rect x="5" y="9" width="10" height="7.5" rx="1.5"/><path d="M7.5 9V6.5a2.5 2.5 0 0 1 4.9-.7"/><circle cx="10" cy="12.5" r="1"/>',
    screenOff: '<rect x="6" y="3" width="8" height="14" rx="1.5"/><path d="M3.5 3.5l13 13"/>',
    enterSends: '<path d="M3.5 10l13-5.5-4 11-2.5-4.5z M10 11l6.5-6.5"/>',
    arrowSwipe: '<path d="M10 3.5v13 M7.5 6 10 3.5 12.5 6 M7.5 14l2.5 2.5 2.5-2.5"/>',
    shot: '<path d="M3.5 6.5h3l1.5-2h4l1.5 2h3v9h-13z"/><circle cx="10" cy="11" r="2.8"/>',
    rec: '<circle cx="10" cy="10" r="6"/><circle class="dot" cx="10" cy="10" r="3"/>',
    pin: '<path d="M8 3.5h4l-.5 5 2.5 2.5h-8l2.5-2.5z M10 11v5.5"/>',
    torch: '<path d="M7 3.5h6v3.5l-2 3v6.5H9v-6.5l-2-3z M7 7h6"/>',
    flip: '<path d="M3.5 7h11 M12 4.5 14.5 7 12 9.5 M16.5 13h-11 M8 10.5 5.5 13 8 15.5"/>',
    zoomIn: '<circle cx="9" cy="9" r="5.5"/><path d="M13 13l3.5 3.5 M9 6.5v5 M6.5 9h5"/>',
    zoomOut: '<circle cx="9" cy="9" r="5.5"/><path d="M13 13l3.5 3.5 M6.5 9h5"/>',
  };
  // in: the windows it shows in (default the screen and app windows); nav: Back, Home and Recents
  // (the side panel's foot, or first in the title bar); toggle: lit while on (phoneview.js says, 'opts').
  const PHONE = ['screen', 'app'];
  const CAMERA = ['torch', 'flip', 'zoomIn', 'zoomOut'];
  // Record (shared/mirror-rail.js, its recorder without a rail of its own: the side panel is ours).
  recorder = window.MirrorRail && !['sound', 'mic', 'netsound'].includes(kind) ? window.MirrorRail({ api, canvas, kind, sound: () => (actx && player ? { actx, node: player } : null) }) : null;
  const CONTROLS = [
    { k: 'volumeUp', title: 'Volume up' },
    { k: 'volumeDown', title: 'Volume down' },
    { k: 'mute', title: 'Mute' },
    { k: 'rotate', title: kind === 'app' ? 'Rotate the window' : 'Rotate' },
    { k: 'torch', title: 'Light', in: ['camera'], toggle: true },
    { k: 'flip', title: 'Front or back camera', in: ['camera'] },
    { k: 'zoomIn', title: 'Zoom in', in: ['camera'] },
    { k: 'zoomOut', title: 'Zoom out', in: ['camera'] },
    { k: 'shot', title: 'Screenshot (copied, and saved in Pictures › TwinDesk)', in: ['screen', 'app', 'camera'] },
    { k: 'rec', title: 'Record (saved in Videos › TwinDesk)', in: ['screen', 'app', 'camera'] },
    ...(recorder && recorder.controls.some((x) => x.k === 'tray') ? [{ k: 'tray', title: 'Files from the phone, to drag out' }] : []),
    { k: 'notifications', title: 'Notifications', in: ['screen'] },
    { k: 'settings', title: 'Quick settings', in: ['screen'] },
    { k: 'power', title: 'Power (lock or wake the phone)', in: ['screen'] },
    { k: 'unlock', title: 'Unlock (wake the phone and swipe the lock screen up)', in: ['screen'] },
    { k: 'autoRotate', title: kind === 'app' ? 'Auto-rotate: the window turns with the app' : 'Auto-rotate: the window turns with the phone', in: ['screen', 'app'], toggle: true },
    { k: 'screenOff', title: 'Phone screen off (it keeps showing here, and saves the battery)', in: ['screen', 'app'], toggle: true },
    { k: 'enterSends', title: 'Enter sends in WhatsApp, Instagram and Telegram (Shift+Enter: a new line)', toggle: true },
    { k: 'arrowSwipe', title: 'Arrow keys swipe the screen (feeds, Reels, Shorts)', toggle: true },
    { k: 'pin', title: 'Keep on top', in: ['screen', 'app', 'camera'], toggle: true },
    { k: 'back', title: 'Back (right click, Esc)', nav: true },
    { k: 'home', title: 'Home (middle click)', nav: true },
    { k: 'recents', title: 'Recent apps', nav: true, in: ['screen'] },
  ].filter((c) => (c.in || PHONE).includes(kind));
  // The title bar has what the Mac's has: Back, Home, Recents, Notifications, and a camera's own.
  // Rotate, Phone screen off, Enter sends and Arrow keys swipe are on the Phone page.
  const TOP = ['tray', 'notifications', ...CAMERA, 'pin'];
  const OPT = { pin: 'pinned', screenOff: 'screenOff', autoRotate: 'autoRotate', enterSends: 'enterSends', arrowSwipe: 'arrowSwipe', torch: 'torch' };
  for (const c of CONTROLS) {
    c.el = document.createElement('button');
    c.el.className = 'ctl';
    c.el.dataset.k = c.k;
    c.el.dataset.i18nTitle = c.title;
    c.el.dataset.i18nLabel = c.title;
    playerI18n.translate(c.el);
    c.el.innerHTML = `<svg viewBox="0 0 20 20">${ICONS[c.k]}</svg>`;
    c.el.onclick = () => {
      if (c.k === 'shot') return shot();
      if (c.k === 'rec') { paintHeldFrame(); return recorder && recorder.controls.find((x) => x.k === 'rec').el.click(); } // shared/mirror-rail.js
      if (c.k === 'tray') return recorder.controls.find((x) => x.k === 'tray').el.click(); // shared/phonetray-ui.js
      if (c.k === 'pin') return api.send({ t: 'pin' });
      if (c.k === 'unlock') return promptUnlock();
      if (c.k === 'enterSends' || c.k === 'arrowSwipe' || c.k === 'autoRotate') api.send({ t: 'toggle', what: c.k });
      else if (c.k === 'screenOff') api.send({ t: 'nav', key: 'screenPower' });
      else if (CAMERA.includes(c.k)) api.send({ t: 'camera', what: c.k });
      else api.send({ t: 'nav', key: c.k });
      canvas.focus();
    };
  }
  playerI18n.onChange(() => { for (const c of CONTROLS) playerI18n.translate(c.el); });
  const els = (list) => list.map((c) => c.el);
  const fullBtn = document.getElementById('fullBtn');
  fullBtn.onclick = () => { api.send({ t: 'full' }); canvas.focus(); };
  // The title bar's side panel button (Phone › Side panel, at hand): lit while it's down the right.
  const sideBtn = document.getElementById('b-rail');
  if (sideBtn) sideBtn.onclick = () => { api.send({ t: 'sidePanel' }); canvas.focus(); };
  window.addEventListener('keydown', (e) => { if (e.key === 'F11') { e.preventDefault(); e.stopPropagation(); api.send({ t: 'full' }); } }, true);
  function layout(mode) {
    mode = mode === 'side' ? 'side' : 'top';
    document.body.dataset.controls = mode;
    const panel = document.getElementById('panel');
    const tools = document.querySelector('#bar .tools');
    for (const box of [panel, tools]) box.replaceChildren();
    const nav = els(CONTROLS.filter((c) => c.nav));
    if (mode === 'side') {
      const gap = document.createElement('div');
      gap.className = 'gap';
      panel.append(...els(CONTROLS.filter((c) => !c.nav)), gap, ...nav);
    } else tools.append(...nav, ...els(TOP.map((k) => CONTROLS.find((c) => c.k === k)).filter(Boolean)));
  }
  layout(q.get('controls'));
  if (sideBtn) sideBtn.classList.toggle('on', q.get('controls') === 'side');
  api.on('opts', (m) => {
    if (!m) return;
    if (kind === 'app' && typeof m.minimized === 'boolean') {
      minimized = m.minimized;
      if (!minimized) paintHeldFrame();
    }
    if (m.controls) layout(m.controls);
    if (m.controls && sideBtn) { sideBtn.classList.toggle('on', m.controls === 'side'); sideBtn.setAttribute('aria-pressed', String(m.controls === 'side')); }
    if (typeof m.full === 'boolean') { document.body.classList.toggle('full', m.full); fit(); }
    for (const c of CONTROLS) if (c.toggle && typeof m[OPT[c.k]] === 'boolean') c.el.classList.toggle('on', m[OPT[c.k]]);
  });

  // Unlock the phone from here (Android over wireless debugging): ask for the PIN/password, then let
  // phoneview.js wake and swipe the keyguard and type it (shared/devadb.js). Empty = a swipe-only
  // phone. A small overlay, not a browser prompt() (which would freeze the window).
  let unlockBox = null;
  function promptUnlock() {
    if (unlockBox) { unlockBox.remove(); unlockBox = null; }
    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;inset:0;z-index:70;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55)';
    const card = document.createElement('div');
    card.style.cssText = 'background:#1c1c1e;color:#f5f5f7;padding:18px 18px 16px;border-radius:14px;width:min(290px,82vw);box-shadow:0 10px 44px rgba(0,0,0,.6);font:13px system-ui,-apple-system,sans-serif';
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:600;font-size:15px;margin-bottom:5px';
    playerI18n.text(title, 'Unlock the phone');
    const hint = document.createElement('div');
    hint.style.cssText = 'opacity:.7;margin-bottom:13px;line-height:1.45';
    playerI18n.text(hint, 'Type the PIN or password. Leave it empty if the phone only needs a swipe.');
    const input = document.createElement('input');
    input.type = 'password';
    input.inputMode = 'numeric';
    input.style.cssText = 'width:100%;box-sizing:border-box;padding:9px 11px;border-radius:9px;border:1px solid #48484a;background:#2c2c2e;color:#fff;font:15px system-ui;margin-bottom:11px';
    const alphaLabel = document.createElement('label');
    alphaLabel.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:15px;cursor:pointer';
    const alpha = document.createElement('input');
    alpha.type = 'checkbox';
    alpha.onchange = () => { input.inputMode = alpha.checked ? 'text' : 'numeric'; input.focus(); };
    const alphaText = document.createElement('span');
    playerI18n.text(alphaText, 'It’s a password (letters), not a numeric PIN');
    alphaLabel.append(alpha, alphaText);
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const cancel = document.createElement('button');
    cancel.style.cssText = 'padding:7px 15px;border-radius:9px;border:1px solid #48484a;background:transparent;color:#f5f5f7;cursor:pointer;font:13px system-ui';
    playerI18n.text(cancel, 'Cancel');
    const go = document.createElement('button');
    go.style.cssText = 'padding:7px 15px;border-radius:9px;border:0;background:#0a84ff;color:#fff;cursor:pointer;font:13px system-ui';
    playerI18n.text(go, 'Unlock');
    row.append(cancel, go);
    card.append(title, hint, input, alphaLabel, row);
    wrap.append(card);
    document.body.append(wrap);
    unlockBox = wrap;
    const close = () => { wrap.remove(); if (unlockBox === wrap) unlockBox = null; canvas.focus(); };
    const submit = () => { api.send({ t: 'nav', key: 'unlock', pin: input.value, alpha: alpha.checked }); close(); };
    cancel.onclick = close;
    go.onclick = submit;
    wrap.onclick = (e) => { if (e.target === wrap) close(); };
    // Keep keystrokes out of the phone (the window-wide key handlers) while typing the PIN here.
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') submit();
      else if (e.key === 'Escape') close();
    });
    setTimeout(() => input.focus(), 0);
  }

  // The picture as it is now, as a PNG (phoneview.js puts it on the clipboard).
  function shot() {
    paintHeldFrame();
    if (!canvas.width || !canvas.height) return;
    canvas.toBlob((blob) => { if (blob) blob.arrayBuffer().then((b) => api.send({ t: 'shot', png: new Uint8Array(b), save: true })); }, 'image/png');
  }

  canvas.focus();
})();
