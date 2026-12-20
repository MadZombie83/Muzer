const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('muzerDesktop', {
  pickFolder: purpose => ipcRenderer.invoke('muzer:folder', purpose),
});
