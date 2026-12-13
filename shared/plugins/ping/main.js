// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// Ping (docs/plugins.md): the example plugin. Asks the same plugin on each connected device to answer,
// times the round trip, and shows it on its page; the Local API's POST /v1/plugins/ping/now does the
// same for a script.
'use strict';

exports.activate = (ctx) => {
  const last = new Map(); // device id -> {ms, at, error}
  let stopTimer = null;

  // The other side: answer at once.
  ctx.peer.on('ping', (d) => ({ at: d && d.at, pong: Date.now() }));

  async function pingAll() {
    const devices = ctx.peer.devices().filter((d) => d.has);
    await Promise.all(devices.map(async (d) => {
      const was = last.get(d.id);
      const t0 = Date.now();
      try {
        await ctx.peer.ask(d.id, 'ping', { at: t0 }, 5000);
        last.set(d.id, { ms: Date.now() - t0, at: Date.now(), error: '' });
      } catch (e) {
        last.set(d.id, { ms: null, at: Date.now(), error: e.message });
        if (ctx.notify && ctx.settings().alert && was && !was.error) ctx.notify('Ping', `${d.name || d.id} stopped answering`);
      }
    }));
    ctx.refresh();
    return ctx.peer.devices().map((d) => ({ id: d.id, name: d.name, has: d.has, ...(d.has ? last.get(d.id) : {}) })); // what an old answer said isn't news
  }

  const schedule = (s) => {
    if (stopTimer) stopTimer();
    stopTimer = s.every > 0 ? ctx.every(s.every * 1000, pingAll) : null;
  };
  schedule(ctx.settings());
  ctx.onSettings(schedule);
  ctx.peer.onChange(() => ctx.refresh());

  ctx.handle('now', async (a) => {
    const list = await pingAll();
    // From its shortcut (Plugins › Keyboard shortcuts): the answers in a notification, as no page is in front to show them.
    if (a && a.by === 'shortcut' && ctx.notify) {
      const asked = list.filter((d) => d.has);
      ctx.notify('Ping', asked.length ? asked.map((d) => `${d.name || d.id}: ${d.error ? ctx.t('no answer') : `${d.ms} ms`}`).join('\n') : ctx.t('No device to ping'));
    }
    return list;
  }); // the page's button, its shortcut, and POST /v1/plugins/ping/now

  ctx.page(() => {
    const devices = ctx.peer.devices();
    return [
      {
        title: 'Devices',
        note: devices.length ? null : { kind: 'info', text: 'Nothing connected.' },
        rows: devices.map((d) => {
          const r = last.get(d.id);
          const text = !d.has ? 'Ping isn’t on there' : !r ? '—' : r.error ? r.error : `${r.ms} ms`;
          return { label: d.name || d.id, hint: d.os, value: text, kind: !d.has ? '' : r && r.error ? 'bad' : r ? 'good' : '' };
        }),
      },
      { rows: [{ label: 'Ping every connected device', button: { label: 'Ping now', op: 'now', primary: true } }, { setting: 'every' }, { setting: 'alert' }] },
    ];
  });
};
