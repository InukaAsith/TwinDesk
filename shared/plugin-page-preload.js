// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's own page (docs/plugins.md: page.html, a contributed page's html, ctx.window.open). TwinDesk.call(op, args)
// runs one of its plugin's ctx.handle() ops, TwinDesk.onState(fn) gets its ctx.state() now and at each ctx.refresh().
// In a ctx.window window also send(msg) to the plugin, onMessage(fn) from it, drop([...files]): the paths of what was dropped,
// to the plugin, never to the page; and close(). Nothing else is reachable.
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const paths = (files) => Array.from(files || []).slice(0, 200).map((f) => { try { return webUtils.getPathForFile(f); } catch (_) { return ''; } }).filter(Boolean);

contextBridge.exposeInMainWorld('TwinDesk', {
  call: async (op, args) => {
    const r = await ipcRenderer.invoke('plugin-page', { op, args });
    if (!r || !r.ok) throw new Error((r && r.error) || 'failed');
    return r.value;
  },
  onState: (fn) => {
    ipcRenderer.on('plugin-state', (_e, s) => fn(s));
    ipcRenderer.invoke('plugin-page', {}).then((r) => { if (r && r.ok) fn(r.value); });
  },
  send: (msg) => ipcRenderer.send('plugin-page', { msg }),
  onMessage: (fn) => { ipcRenderer.on('plugin-msg', (_e, m) => fn(m)); },
  drop: (files) => ipcRenderer.send('plugin-page', { drop: paths(files) }),
  close: () => ipcRenderer.send('plugin-page', { close: true }),
});
