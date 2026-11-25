import { app, BrowserWindow, clipboard, dialog, ipcMain, shell } from 'electron'
import path from 'node:path'
import { readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createLocalRuntime } from './runtime.js'

const here = path.dirname(fileURLToPath(import.meta.url))
let window
let runtime
let quitting = false
let runtimeStarted = false

const dataDir = () => process.env.FINEMCHI_LOCAL_DATA_DIR || path.join(app.getPath('userData'), 'data')

function publish(state) {
  if (window && !window.isDestroyed()) window.webContents.send('state', state)
}

function createWindow() {
  window = new BrowserWindow({
    width: 1080,
    height: 760,
    minWidth: 840,
    minHeight: 600,
    title: 'Finemchi Local',
    backgroundColor: '#f8f7f4',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  window.loadFile(path.join(here, 'renderer', 'index.html'))
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
}

const primaryInstance = app.requestSingleInstanceLock()
if (!primaryInstance) app.quit()
else app.on('second-instance', () => {
  if (window?.isMinimized()) window.restore()
  window?.focus()
})

app.whenReady().then(async () => {
  if (!primaryInstance) return
  app.setAppUserModelId('ma.finemchi.local')
  runtime = createLocalRuntime({ dataDir: dataDir(), onState: publish })
  ipcMain.handle('get-state', () => runtime.getState())
  ipcMain.handle('dispatch', async (_event, action) => {
    if (!action || typeof action !== 'object' || typeof action.type !== 'string') throw new Error('Action invalide')
    return runtime.dispatch(action)
  })
  ipcMain.handle('choose-pdf-directory', async () => {
    const result = await dialog.showOpenDialog(window, {
      title: 'Choisir le dossier des PDF',
      properties: ['openDirectory', 'createDirectory']
    })
    return result.canceled ? null : result.filePaths[0]
  })
  ipcMain.handle('list-pdfs', async (_event, directory) => {
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) throw new Error('Dossier invalide')
    const entries = await readdir(directory, { withFileTypes: true })
    return entries.filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith('.pdf'))
      .map(entry => ({ name: entry.name, path: path.join(directory, entry.name) }))
  })
  ipcMain.handle('copy-text', (_event, value) => {
    if (typeof value !== 'string' || value.length > 200) throw new Error('Texte invalide')
    clipboard.writeText(value)
  })
  ipcMain.handle('open-url', async (_event, url) => {
    const parsed = new URL(url)
    if (parsed.protocol !== 'https:') throw new Error('Seuls les liens HTTPS peuvent être ouverts')
    await shell.openExternal(parsed.href)
  })
  try {
    await runtime.start()
    runtimeStarted = true
    createWindow()
    publish(runtime.getState())
  } catch (error) {
    dialog.showErrorBox('Démarrage impossible', error.message)
    app.quit()
  }
})

app.on('window-all-closed', () => app.quit())
app.on('before-quit', event => {
  if (quitting) return
  event.preventDefault()
  quitting = true
  Promise.resolve(runtimeStarted ? runtime.stop() : undefined).catch(console.error).finally(() => app.quit())
})
