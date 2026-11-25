import { app, BrowserWindow, clipboard, dialog, ipcMain, Notification, safeStorage, shell } from 'electron'
import path from 'node:path'
import { mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createLocalRuntime } from './runtime.js'
import { createRuntimeStore } from './runtime-store.js'

const here = path.dirname(fileURLToPath(import.meta.url))
let window
let runtime
let quitting = false
let runtimeStarted = false

const dataDir = () => process.env.FINEMCHI_LOCAL_DATA_DIR || path.join(app.getPath('userData'), 'data')
const secretsDir = () => path.join(process.env.FINEMCHI_LOCAL_DATA_DIR || app.getPath('userData'), 'secrets')
const secretFile = provider => path.join(secretsDir(), provider + '.enc')
const secrets = {
  async get(provider) {
    const env = process.env[provider === 'deepseek' ? 'DEEPSEEK_API_KEY' : 'CEREBRAS_API_KEY']
    if (env) return env
    try {
      const encrypted = await readFile(secretFile(provider))
      if (!safeStorage.isEncryptionAvailable()) throw Error('Stockage sécurisé indisponible.')
      return safeStorage.decryptString(encrypted)
    } catch (error) {
      if (error.code === 'ENOENT') return ''
      throw error
    }
  },
  async set(provider, value) {
    if (!safeStorage.isEncryptionAvailable()) throw Error('Stockage sécurisé indisponible.')
    await mkdir(secretsDir(), { recursive: true })
    await writeFile(secretFile(provider), safeStorage.encryptString(value), { mode: 0o600 })
  },
  async clear(provider) { await unlink(secretFile(provider)).catch(error => { if (error.code !== 'ENOENT') throw error }) }
}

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
  runtime = createLocalRuntime({ dataDir: dataDir(), onState: publish, secrets, onNotify: ({ title, body }) => { if (Notification.isSupported()) new Notification({ title, body }).show() } })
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
    const stateStore = createRuntimeStore(dataDir())
    await stateStore.read().catch(async error => {
      if (error.code !== 'STATE_UNREADABLE') return
      const { response } = await dialog.showMessageBox({
        type: 'error',
        title: 'État local illisible',
        message: 'Le fichier d’état local et sa copie de secours sont illisibles.',
        detail: 'Remettre l’état à zéro effacera la liste anti-doublon des envois déjà confirmés : des formulaires pourraient être renvoyés. Le fichier corrompu sera conservé (renommé state.json.corrompu-…).\n\n' + error.message,
        buttons: ['Remettre à zéro', 'Quitter'],
        defaultId: 1,
        cancelId: 1
      })
      if (response !== 0) throw Error('Démarrage annulé : état local illisible.')
      await stateStore.quarantine()
    })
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
  let keepBrowser = false
  if (runtimeStarted && runtime.hasPreparedForm()) {
    const choice = dialog.showMessageBoxSync(window && !window.isDestroyed() ? window : undefined, {
      type: 'warning',
      buttons: ['Quitter et laisser Chrome ouvert', 'Rester dans l’application'],
      defaultId: 1,
      cancelId: 1,
      title: 'Formulaire prêt',
      message: 'Un formulaire préparé attend encore votre envoi.',
      detail: 'Chrome restera ouvert pour que vous puissiez finir l’envoi. Au prochain démarrage, vérifiez ce formulaire dans Google Forms.'
    })
    if (choice === 1) {
      // La fenêtre est déjà fermée quand on arrive ici par window-all-closed.
      if (!window || window.isDestroyed()) { createWindow(); publish(runtime.getState()) }
      return
    }
    keepBrowser = true
  }
  quitting = true
  // Puppeteer tue Chrome à la sortie du processus : on retire ses écouteurs pour le laisser ouvert.
  if (keepBrowser) process.removeAllListeners('exit')
  Promise.resolve(runtimeStarted ? runtime.stop({ keepBrowser }) : undefined).catch(console.error).finally(() => app.quit())
})
