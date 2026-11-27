const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('finemchi', {
  getState: () => ipcRenderer.invoke('get-state'),
  dispatch: action => ipcRenderer.invoke('dispatch', action),
  setRegions: regions => ipcRenderer.invoke('dispatch', { type: 'regions.save', regions }),
  choosePdf: () => ipcRenderer.invoke('choose-pdf'),
  pathForFile: file => webUtils.getPathForFile(file),
  copyText: value => ipcRenderer.invoke('copy-text', value),
  openUrl: url => ipcRenderer.invoke('open-url', url),
  onState: callback => {
    const listener = (_event, state) => callback(state)
    ipcRenderer.on('state', listener)
    return () => ipcRenderer.removeListener('state', listener)
  }
})
