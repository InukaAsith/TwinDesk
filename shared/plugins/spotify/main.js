// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Spotify (docs/plugins-proposal.md, 2.1, Wave 2): the Deck's Spotify tiles, as a bundled plugin, on by
// default (it was in shared/deck-sys.js). It runs the Deck's spotify actions, the same as before the move,
// so the phones' Spotify tiles don't change (ctx.deck, shared/deck-ext.js). Spotify's own app and links:
// no internet from here, no permission asked.
//   play     the link opened in the Spotify app (Linux: MPRIS OpenUri, which also starts it; else the
//            spotify: link, ctx.open with the manifest's schemes)
//   shuffle, repeat   Windows: the media session (the helper's deckMediaCtl); Linux: MPRIS's Shuffle and
//            LoopStatus through gdbus. macOS would need the Automation permission, so it has neither.
'use strict';

const fs = require('fs');
const path = require('path');

const MP = ['--session', '--dest', 'org.mpris.MediaPlayer2.spotify', '--object-path', '/org/mpris/MediaPlayer2'];
const which = (name) => (process.env.PATH || '').split(path.delimiter).some((d) => { try { return fs.statSync(path.join(d, name)).isFile(); } catch (_) { return false; } });

exports.activate = (ctx, { has = which } = {}) => {
  const os = ctx.system.os;
  const gdbus = () => os === 'linux' && !!ctx.shell && has('gdbus');
  ctx.deck.caps(() => ({ spotify: true, spotifyModes: os === 'win' || gdbus() }));

  ctx.deck.kind('spotify', {
    run: async (a) => {
      if (a.what === 'play') {
        if (!a.uri) throw new Error('No playlist, album or song set for this tile');
        if (gdbus()) {
          const ok = await ctx.shell.run('gdbus', ['call', ...MP, '--method', 'org.mpris.MediaPlayer2.Player.OpenUri', a.uri]).then(() => true, () => false);
          if (ok) return undefined;
        }
        return ctx.open(a.uri);
      }
      if (os === 'win') return ctx.helper.request('deckMediaCtl', { a: a.what, app: 'Spotify' });
      if (!gdbus()) throw new Error('Not on this computer');
      const prop = a.what === 'shuffle' ? 'Shuffle' : 'LoopStatus';
      const cur = await ctx.shell.run('gdbus', ['call', ...MP, '--method', 'org.freedesktop.DBus.Properties.Get', 'org.mpris.MediaPlayer2.Player', prop]).catch(() => { throw new Error('Spotify isn’t open'); });
      const next = a.what === 'shuffle' ? (/true/.test(cur) ? 'false' : 'true') : (/'None'/.test(cur) ? "'Playlist'" : "'None'");
      return ctx.shell.run('gdbus', ['call', ...MP, '--method', 'org.freedesktop.DBus.Properties.Set', 'org.mpris.MediaPlayer2.Player', prop, `<${next}>`]);
    },
  });
};
