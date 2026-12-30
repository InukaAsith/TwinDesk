const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  ask: (...a) => ipcRenderer.invoke('ask', ...a),
  nobody: () => ipcRenderer.invoke('nobody'),
  throws: () => ipcRenderer.invoke('throws'),
  say: (...a) => ipcRenderer.send('say', ...a),
  on: (fn) => ipcRenderer.on('hear', (_e, ...a) => fn(...a)),
});
