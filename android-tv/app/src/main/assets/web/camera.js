'use strict';

(() => {
  const video = document.getElementById('video');
  const status = document.getElementById('status');
  const TD = window.TD || {};
  const lang = typeof TD.lang === 'function' ? TD.lang() : 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = (lang === 'he' || lang === 'ar' || lang === 'fa') ? 'rtl' : 'ltr';
  const t = (text, vars) => (typeof TD.tr === 'function'
    ? TD.tr(text, JSON.stringify(vars || {}))
    : text.replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m)));
  let pc = null;
  let pending = [];
  let turn = 0;
  let mirrored = false;
  let hostName = t('the computer');

  function send(msg) {
    if (window.TD && window.TD.send) window.TD.send(JSON.stringify(msg));
  }

  function say(text) {
    status.textContent = text || '';
    status.hidden = !text;
  }

  function place() {
    const side = turn % 180 !== 0;
    const w = window.innerWidth;
    const h = window.innerHeight;
    video.style.width = (side ? h : w) + 'px';
    video.style.height = (side ? w : h) + 'px';
    video.style.transform = 'translate(-50%, -50%) rotate(' + turn + 'deg)' + (mirrored ? ' scaleX(-1)' : '');
  }
  window.addEventListener('resize', place);
  place();

  function reset() {
    if (pc) {
      try { pc.close(); } catch (_) {}
    }
    pc = null;
    pending = [];
    video.srcObject = null;
  }

  async function onOffer(sdp) {
    const queue = pc ? [] : (pending || []);
    reset();
    pending = queue;
    const me = (pc = new RTCPeerConnection({ iceServers: [] }));
    me.ontrack = (e) => {
      if (pc !== me) return;
      video.srcObject = e.streams[0] || new MediaStream([e.track]);
      video.play().catch(() => {});
      say('');
    };
    me.onicecandidate = (e) => {
      if (e.candidate && pc === me) {
        send({ t: 'cam.ice', from: 'view', candidate: e.candidate.toJSON() });
      }
    };
    me.onconnectionstatechange = () => {
      if (pc !== me) return;
      if (me.connectionState === 'connected') {
        say('');
      } else if (me.connectionState === 'failed') {
        say(t('The picture could not get through from {name}. Make sure both are on the same network.', { name: hostName }));
      }
    };
    try {
      await me.setRemoteDescription({ type: 'offer', sdp });
      if (pc !== me) return;
      if (typeof RTCRtpReceiver !== 'undefined' && RTCRtpReceiver.getCapabilities) {
        const caps = RTCRtpReceiver.getCapabilities('video');
        if (caps && Array.isArray(caps.codecs)) {
          const h264 = caps.codecs.filter((c) => c.mimeType && c.mimeType.toLowerCase() === 'video/h264');
          const rest = caps.codecs.filter((c) => !c.mimeType || c.mimeType.toLowerCase() !== 'video/h264');
          if (h264.length) {
            const trs = me.getTransceivers ? me.getTransceivers() : [];
            for (let i = 0; i < trs.length; i++) {
              const tr = trs[i];
              if (tr.receiver && tr.receiver.track && tr.receiver.track.kind === 'video' && typeof tr.setCodecPreferences === 'function') {
                try { tr.setCodecPreferences(h264.concat(rest)); } catch (_) {}
              }
            }
          }
        }
      }
      const answer = await me.createAnswer();
      if (pc !== me) return;
      await me.setLocalDescription(answer);
      if (pc !== me) return;
      send({ t: 'cam.answer', sdp: me.localDescription.sdp });
      pending = null;
      for (const c of queue) {
        if (pc !== me) return;
        await me.addIceCandidate(c).catch(() => {});
      }
    } catch (e) {
      if (pc === me) {
        reset();
        say(t('The camera did not start: {error}', { error: e && e.message ? e.message : t('unknown error') }));
      }
    }
  }

  window.tdRecv = function (m) {
    if (!m || typeof m !== 'object') return;
    if (m.t === 'cam.opts') {
      if (m.name) hostName = String(m.name);
      if (typeof m.turn === 'number') turn = m.turn;
      if (typeof m.mirror === 'boolean') mirrored = m.mirror;
      place();
      return;
    }
    if (m.t === 'cam.rotate') {
      turn = (turn + 90) % 360;
      place();
      return;
    }
    if (m.t === 'cam.mirror') {
      mirrored = !mirrored;
      place();
      return;
    }
    if (m.t === 'cam.offer' && typeof m.sdp === 'string') {
      onOffer(m.sdp);
      return;
    }
    if (m.t === 'cam.ice' && m.candidate) {
      if (!pc || pending) (pending || (pending = [])).push(m.candidate);
      else pc.addIceCandidate(m.candidate).catch(() => {});
      return;
    }
    if (m.t === 'cam.close') {
      reset();
      say(t('{name} stopped its camera.', { name: hostName }));
      return;
    }
    if (m.t === 'cam.state') {
      const st = String(m.status || '');
      if (st === 'starting') {
        say(t('Asking {name} for its camera…', { name: hostName }));
      } else if (st === 'refused') {
        reset();
        say(t('{name} is not sharing its camera. Turn on Camera → “Let this TV see this camera” on {name}.', { name: hostName }));
      } else if (st === 'failed') {
        reset();
        say(t('{name}’s camera did not start: {error}', { name: hostName, error: m.error || t('unknown error') }));
      } else if (st === 'ended') {
        reset();
        say(t('{name} stopped its camera.', { name: hostName }));
      }
    }
  };

  if (window.TD && window.TD.ready) window.TD.ready();
})();
