const { contextBridge, ipcRenderer } = require('electron')
if (location.protocol === 'file:') contextBridge.exposeInMainWorld('settings', {
  read: () => ipcRenderer.invoke('setup-state'),
  connect: value => ipcRenderer.invoke('connect-server',value)
})
