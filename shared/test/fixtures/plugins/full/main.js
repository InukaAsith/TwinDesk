// Every place and capability of the plugin API (docs/plugins.md), for shared/test/plugins-v2.js and plugins-ui-window.js.
'use strict';

const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==';

exports.activate = (ctx) => {
  const got = []; // what happened, for the tests
  const now = { on: false, level: 40, mode: 'b', name: 'hello', keys: '' };
  const put = (k) => ({ value }) => { now[k] = value; got.push([k, value]); ctx.ui.refresh(); };

  ctx.ui.page('main', () => [
    { title: 'Controls', note: { kind: 'good', text: 'All of them' }, rows: [
      { label: 'Switch', hint: 'On or off', icon: DOT, switch: { op: 'on', value: now.on } },
      { label: 'Select', select: { op: 'mode', value: now.mode, options: [{ value: 'a', label: 'First' }, { value: 'b', label: 'Second' }] } },
      { label: 'Slider', slider: { op: 'level', value: now.level, min: 0, max: 100, step: 5 } },
      { label: 'Input', input: { op: 'name', value: now.name, placeholder: 'A name', max: 40 } },
      { label: 'Password', input: { op: 'name', value: '', password: true } },
      { label: 'Shortcut', keys: { op: 'keys', value: now.keys } },
      { label: 'One key', keys: { op: 'keys', value: '', any: true } },
      { label: 'Buttons', buttons: [{ label: 'Go', op: 'go', args: { n: 1 }, primary: true }, { label: 'Delete', op: 'go', args: { n: 2 }, danger: true, confirm: 'Really?' }] },
      { label: 'Menu', value: 'Ready', kind: 'good', menu: [{ label: 'Edit', op: 'go', args: { n: 3 } }, { label: 'Remove', op: 'go', args: { n: 4 }, danger: true }] },
      { label: 'Fails', button: { label: 'Fail', op: 'fail' } },
      { setting: 'loud' },
    ] },
    { title: 'A long list', list: Array.from({ length: 300 }, (_, i) => ({ label: `Row ${i + 1}`, value: i })) },
  ]);
  ctx.ui.card('keys', () => [{ label: 'Jump', keys: { op: 'keys', value: 'Space', any: true } }]);
  ctx.ui.card('clip', () => { throw new Error('card broke'); });
  ctx.ui.general('main', () => ({ note: { text: 'Two rules' }, rows: [{ label: 'Rule 1', switch: { op: 'on', value: now.on } }] }));
  ctx.ui.page('undeclared', () => []); // not in the manifest: logged, never shown

  ctx.state(() => ({ got }));
  for (const [op, k] of [['on', 'on'], ['mode', 'mode'], ['level', 'level'], ['name', 'name'], ['keys', 'keys']]) ctx.handle(op, put(k));
  ctx.handle('go', (a) => { got.push(['go', a.n]); });
  ctx.handle('fail', () => { throw new Error('it said no'); });
  ctx.handle('got', () => got);

  const offs = new Map();
  ctx.handle('listen', ({ name, seconds }) => { offs.set(name, ctx.events.on(name, (x) => got.push([name, x]), { seconds })); });
  ctx.handle('unlisten', ({ name }) => { offs.get(name)(); offs.delete(name); });
  // Any capability by its path: cap('phone.messages.send', [...])
  ctx.handle('cap', ({ path, args }) => { let at = ctx, fn = ctx; for (const p of path.split('.')) { at = fn; fn = fn[p]; } return fn.apply(at, args || []); });
  ctx.handle('caps', () => ['actions', 'events', 'phone', 'control', 'confirm', 'shortcuts', 'window', 'phoneWindow', 'screen', 'input', 'peer', 'notify', 'computer'].filter((k) => ctx[k]));
  ctx.handle('shortcut', ({ keys }) => ctx.shortcuts.set('one', keys, () => got.push(['shortcut'])));

  let win = null;
  ctx.handle('window', () => { win = ctx.window.open({ html: 'ui/small.html', width: 320, height: 180, frame: false }); win.on('message', (m) => got.push(['window', m])); win.on('closed', () => got.push(['window closed'])); });
  ctx.handle('corner', () => { win = ctx.window.open({ html: 'ui/small.html', width: 300, height: 90, frame: false, corner: true, focus: false }); });
  ctx.handle('look', (o) => ctx.screen.capture(o).then((p) => p.mime));
  ctx.handle('hit', ({ keys, why }) => ctx.input.keys(keys, { why }));
  ctx.handle('withdraw', async () => { const c = new AbortController(); setTimeout(() => c.abort(), 900); return ctx.confirm({ title: 'Take it back?', signal: c.signal }); });
  let bar = null;
  ctx.handle('float', (o) => { bar = ctx.window.open({ html: 'ui/small.html', focus: false, focusable: false, ...o }); bar.on('drop', (p) => got.push(['drop', p])); });
  ctx.handle('floatDo', ({ what, arg }) => bar[what](arg));
  ctx.handle('displays', () => ctx.window.displays());
  ctx.handle('windowSay', ({ text }) => win.send(text));
  ctx.handle('windowClose', () => win.close());

  let layer = null;
  ctx.phoneWindow.on('open', (w) => got.push(['phone window', w.kind]));
  ctx.handle('press', (a) => got.push(['press', a.win.id]));
  ctx.handle('layer', ({ win: w }) => {
    ctx.phoneWindow.button(w, { icon: 'M4 4h16v16H4z', title: 'Full', op: 'press' });
    layer = ctx.phoneWindow.layer(w, { js: 'ui/layer.js', css: 'ui/layer.css', data: { key: 'KeyW' } });
    layer.on('message', (m) => got.push(['layer', m]));
  });
  ctx.handle('layerOff', () => layer.remove());
  ctx.handle('layerBrief', ({ win: w }) => ctx.phoneWindow.layer(w, { js: 'ui/layer.js', data: { key: 'KeyQ' } }).remove());
};
