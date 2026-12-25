// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// What plays on this computer, for the Device page's media card (shared/ui-nowplaying.js), and its controls.
// Only ever answers a question: the card asks while it's on screen and set to this computer, and nothing is read
// otherwise. Windows: TwinDesk's helper (deckMedia); Linux: MPRIS (mpris.js); macOS: its Now Playing stream
// (web/pcmedia.js), which ends a few seconds after the last question.
//   const own = ownMedia({ key(code) })
//   own({ have }) → {title, artist, appName, playing, position, duration (ms), at, seek, next, prev, key, art?} or null
//     (art left out when have is its key: the card has it already); own({ a, pos }) does a control (pos in ms)
'use strict';

const ACTS = ['toggle', 'play', 'pause', 'next', 'prev', 'seek'];
const COVER = 300, COVER_MAX = 12 * 1024 * 1024;
const MAC_KEEP = 9000;
const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');

// A player's cover on Linux: a file here only (nothing is fetched from the network).
function cover(url) {
  try {
    if (!/^file:\/\//.test(url || '')) return '';
    const file = require('url').fileURLToPath(url);
    if (require('fs').statSync(file).size > COVER_MAX) return '';
    const img = require('electron').nativeImage.createFromPath(file);
    if (img.isEmpty()) return '';
    const { width, height } = img.getSize();
    const small = Math.max(width, height) > COVER ? img.resize(width > height ? { width: COVER } : { height: COVER }) : img;
    return `data:image/jpeg;base64,${small.toJPEG(82).toString('base64')}`;
  } catch (_) { return ''; }
}

function ownMedia({ key = () => {}, platform = process.platform, media = require('./web/pcmedia.js').PcMedia, mpris = null } = {}) {
  const linux = () => mpris || require('./mpris.js');
  let mac = null, end = null;
  const stream = async () => {
    clearTimeout(end);
    end = setTimeout(() => { mac.active(false); mac = null; }, MAC_KEEP);
    if (end.unref) end.unref();
    if (mac) return mac;
    const pc = mac = new media({ key, platform });
    await new Promise((resolve) => { pc.once('change', resolve); setTimeout(resolve, 1500); pc.active(true); });
    return pc;
  };

  // {title, artist, app, playing, position, duration (seconds), cover() } or null
  const read = async () => {
    if (platform === 'win32') {
      const p = ((await media.ask('deckMedia')) || {}).playing;
      return p && p.title ? { ...p, playing: p.state === 'playing', cover: async () => (((await media.ask('deckMedia', { art: true })) || {}).playing || {}).art } : null;
    }
    if (platform === 'darwin') {
      const pc = await stream(), p = pc.state();
      return p.title ? { ...p, ...((await pc.position()) || {}), title: p.title, playing: p.playing, seek: !!pc.proc, cover: () => pc.art() } : null;
    }
    const p = await linux().now();
    return p ? { ...p, cover: () => cover(p.artUrl) } : null;
  };

  const act = async (a, pos) => {
    if (!ACTS.includes(a)) return;
    const sec = Math.max(0, Number(pos) || 0) / 1000;
    if (platform === 'win32') await media.ask('deckMediaCtl', { a, ...(a === 'seek' ? { pos: sec } : {}) });
    else if (platform === 'darwin') { const pc = await stream(); if (a === 'seek') pc.seek(sec); else pc.do(a === 'prev' ? 'previous' : a); }
    else if (a === 'seek') await linux().seek(sec);
    else await linux().act(a === 'prev' ? 'previous' : a);
  };

  return async (o) => {
    try {
      if (o && o.a) { await act(String(o.a), o.pos); return null; }
      const p = await read();
      if (!p || /^twindesk/i.test(p.app || '')) return null; // TwinDesk playing the phone's sound isn't this computer's own
      const id = [p.app, p.title, p.artist].join('\n').slice(0, 900), long = p.duration > 0 ? p.duration * 1000 : 0;
      return {
        title: str(p.title, 200), artist: str(p.artist, 200), appName: str(p.app, 100), playing: p.playing === true,
        position: Math.max(0, Number(p.position) || 0) * 1000, duration: long, at: Date.now(), speed: 1,
        seek: long > 0 && p.seek !== false, next: true, prev: true, key: id,
        ...(o && o.have === id ? {} : { art: str(await p.cover(), 400000) }),
      };
    } catch (_) { return null; }
  };
}

module.exports = { ownMedia };
