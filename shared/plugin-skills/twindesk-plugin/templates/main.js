// Hello devices: a starter TwinDesk plugin (rename the folder, the id and the words).
// It asks the same plugin on every connected device to answer, and shows who did on its page. Everything goes
// through ctx, so switching it off undoes all of it.
'use strict';

exports.activate = (ctx) => {
  const answers = new Map(); // device id -> {text, at} or {error, at}

  // The other side: answer with this computer's greeting and name.
  ctx.peer.on('hello', (data, from) => {
    const s = ctx.settings();
    if (ctx.notify && s.notify) ctx.notify('Hello devices', `${ctx.deviceName(from) || 'A device'} says ${String((data && data.text) || 'hello').slice(0, 60)}`);
    return { text: `${s.greeting} from ${ctx.system.name()}` };
  });

  // The page's button, POST /v1/plugins/hello-devices/hello, and the agents' tool.
  ctx.handle('hello', async () => {
    const devices = ctx.peer.devices().filter((d) => d.has);
    if (!devices.length) throw new Error('No connected device has Hello devices on');
    await Promise.all(devices.map(async (d) => {
      try {
        const r = await ctx.peer.ask(d.id, 'hello', { text: ctx.settings().greeting }, 5000);
        answers.set(d.id, { text: String((r && r.text) || ''), at: Date.now() });
      } catch (e) {
        answers.set(d.id, { error: e.message, at: Date.now() });
      }
    }));
    ctx.refresh();
    return devices.map((d) => ({ device: d.name, ...answers.get(d.id) }));
  });

  // Devices came or went: the page again.
  ctx.peer.onChange(() => ctx.refresh());

  ctx.page(() => {
    const devices = ctx.peer.devices();
    return [
      {
        title: 'Devices',
        note: devices.length ? null : { kind: 'info', text: 'Nothing connected.' },
        rows: devices.map((d) => {
          const a = answers.get(d.id);
          const value = !d.has ? 'Not on there' : !a ? '—' : a.error ? a.error : a.text;
          return { label: d.name, hint: d.os, value, kind: !d.has ? '' : a && a.error ? 'bad' : a ? 'good' : '' };
        }),
      },
      { rows: [{ label: 'Say hello to every device', button: { label: 'Say hello', op: 'hello', primary: true } }, { setting: 'greeting' }, { setting: 'notify' }] },
    ];
  });
};
