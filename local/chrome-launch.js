import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'

const startupError = 'Chrome n’a pas pu démarrer : ferme la fenêtre Chrome de Finemchi déjà ouverte, puis réessaie.'

function chromePath() {
  try {
    const path = puppeteer.executablePath('chrome')
    if (existsSync(path)) return path
  } catch {}
  throw Error('Google Chrome est introuvable. Installe-le puis réessaie.')
}

// Repart d'une fenêtre vierge : sans onglets à rouvrir ni « Restaurer les pages ? » après un arrêt brutal.
export async function forgetLastSession(userDataDir) {
  const profile = join(userDataDir, 'Default')
  await rm(join(profile, 'Sessions'), { recursive: true, force: true })
  const preferencesFile = join(profile, 'Preferences')
  let preferences
  try {
    preferences = JSON.parse(await readFile(preferencesFile, 'utf8'))
  } catch {
    return
  }
  preferences.profile = { ...preferences.profile, exit_type: 'Normal', exited_cleanly: true }
  await writeFile(preferencesFile, JSON.stringify(preferences))
}

async function closeTabs(browser) {
  const pages = await browser.pages()
  // Un onglet vide garde la fenêtre ouverte le temps de fermer les autres.
  await browser.newPage()
  await Promise.all(pages.map(page => page.close().catch(() => {})))
}

async function launch({ userDataDir, defaultViewport }, spawnChrome = spawn) {
  const executable = chromePath()
  const portFile = join(userDataDir, 'DevToolsActivePort')
  await rm(portFile, { force: true })
  await forgetLastSession(userDataDir)
  const child = spawnChrome(executable, [
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-crash-restore-bubble',
    // Chromium active navigator.webdriver dès que le port de débogage vaut 0.
    '--disable-blink-features=AutomationControlled',
    // Sans elles, Chrome met en veille l'onglet d'une fenêtre recouverte : Google Forms ne réagit plus aux clics.
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-features=CalculateNativeWinOcclusion'
  ], { stdio: 'ignore' })

  let exited = false
  const exit = new Promise(resolve => {
    const onExit = () => { exited = true; resolve() }
    child.once('exit', onExit)
    child.once('error', onExit)
  })
  async function stop() {
    if (!exited && child.kill('SIGKILL')) await exit
  }

  const deadline = performance.now() + 15000
  try {
    while (!exited && performance.now() < deadline) {
      const contents = await readFile(portFile, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error
        return ''
      })
      if (exited) break
      const port = Number(contents.match(/^(\d+)\r?\n/)?.[1])
      if (port > 0 && port <= 65535) {
        const browser = await Promise.race([
          puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport }),
          exit,
          delay(Math.max(0, deadline - performance.now()), undefined, { ref: false })
        ])
        if (!browser) throw Error(startupError)
        child.unref()
        const close = browser.close.bind(browser)
        browser.close = async () => {
          child.ref()
          try {
            await Promise.race([closeTabs(browser).catch(() => {}), delay(3000, undefined, { ref: false })])
            await Promise.race([close().then(() => exit), delay(3000, undefined, { ref: false })])
          } finally {
            await stop()
          }
        }
        return browser
      }
      await delay(100)
    }
    throw Error(startupError)
  } catch (error) {
    await stop()
    throw error
  }
}

export default { launch, connect: puppeteer.connect }
