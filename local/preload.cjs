const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('finemchi', {
  getState: () => ipcRenderer.invoke('get-state'),
  dispatch: action => ipcRenderer.invoke('dispatch', action),
  choosePdfDirectory: () => ipcRenderer.invoke('choose-pdf-directory'),
  listPdfs: directory => ipcRenderer.invoke('list-pdfs', directory),
  copyText: value => ipcRenderer.invoke('copy-text', value),
  openUrl: url => ipcRenderer.invoke('open-url', url),
  onState: callback => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('state', listener)
    return () => ipcRenderer.removeListener('state', listener)
  }
})
