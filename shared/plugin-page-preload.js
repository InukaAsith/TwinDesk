// TwinDesk — Copyright (C) 2026 inukaasith. GPL-3.0, see LICENSE.
// A plugin's own page (docs/plugins.md, page.html): TwinDesk.call(op, args) runs one of its plugin's ctx.handle()
// ops, TwinDesk.onState(fn) gets its ctx.state() now and at each ctx.refresh(). Nothing else is reachable.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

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
});
