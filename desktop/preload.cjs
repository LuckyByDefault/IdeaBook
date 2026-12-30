const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('ideaDesktop', {
  version: process.argv.find((arg) => arg.startsWith('--ideabook-version='))?.split('=')[1],
  checkUpdates: () => ipcRenderer.invoke('check-updates'),
  draftState: (dirty) => ipcRenderer.send('draft-state', dirty),
  authorize: (url) => ipcRenderer.invoke('auth-browser', url),
  onDaily: (handler) => {
    const open = () => handler()
    ipcRenderer.on('show-daily', open)
    return () => ipcRenderer.removeListener('show-daily', open)
  },
})
