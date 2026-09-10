const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('popup', {
  onShow: (cb) => ipcRenderer.on('popup-show', (_e, payload) => cb(payload))
});