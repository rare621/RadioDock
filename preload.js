// RadioDock - SPDX-License-Identifier: GPL-3.0-or-later
const { contextBridge, ipcRenderer } = require('electron');

const invoke = async (name, ...args) => {
  const r = await ipcRenderer.invoke(name, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

contextBridge.exposeInMainWorld('api', {
  invoke,
  onProgress: (fn) => ipcRenderer.on('progress', (_e, msg) => fn(msg)),
  onCloseRequest: (fn) => ipcRenderer.on('window:request-close', fn),
});
