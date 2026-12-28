// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Flicked files on their way, live, on a Mac in Multi-device mode (docs/flick.md; the others show it with every batch's, in their
// mains): the popup's percentage while they move, and a notification of how it ended. Looks twice a second, and only while
// a flick is on its way.
//   watch(tx, { t, popup(kind, words), note(title, body) })   tx: shared/transfers.js
'use strict';

const { isFlick: named } = require('./flick-land.js');

const isFlick = (key, x) => named(x.root) || String(key).split(/[:/|]/).some(named);

function watch(tx, { t, popup, note }) {
  const known = new Map(); // key -> what it is, to say how it ended
  let timer = null;
  const label = (x) => (x.files > 1 ? t('{count} items', { count: x.files }) : x.name);
  const show = () => {
    let any = false;
    for (const [key, x] of tx.live) {
      if (!known.has(key)) continue;
      any = true;
      const p = tx.progress(key), percent = Math.min(99, Math.floor((100 * (p ? p.moved : 0)) / Math.max(1, x.bytes)));
      if (x.dir === 'out') popup('away', { key: 'Sending {file} to {name} · {percent} %', vars: { file: label(x), name: x.peerName, percent } });
      else popup('driven', { key: `${x.files === 1 ? 'Receiving {count} file from {name}' : 'Receiving {count} files from {name}'} · {percent} %`, vars: { count: x.files, name: x.peerName, percent } });
    }
    if (!any) { clearInterval(timer); timer = null; }
  };
  tx.on('change', () => {
    for (const [key, x] of tx.live) if (!known.has(key) && isFlick(key, x)) known.set(key, x);
    if (!known.size) return;
    for (const [key, x] of known) {
      if (tx.live.has(key)) continue;
      known.delete(key);
      queueMicrotask(() => over(x)); // it's in the finished ones a moment after it stops
    }
    if (known.size && !timer) { timer = setInterval(show, 500); show(); }
  });
  const over = (x) => {
    const end = tx.finished.find((f) => f.name === x.name && f.dir === x.dir && f.peer === x.peer && f.at >= x.at);
    if (!end) return; // paused or cut off: File Sharing › Transfers has it
    if (x.dir === 'out') note(end.state === 'done' ? t('Sent {file}', { file: label(x) }) : t('Not everything arrived'), t('On {name}', { name: x.peerName }));
    else note(end.state === 'done' ? t(x.files === 1 ? 'Received {count} file' : 'Received {count} files', { count: x.files }) : t('Nothing arrived'), t('From {name}', { name: x.peerName }));
  };
}

module.exports = { watch };
