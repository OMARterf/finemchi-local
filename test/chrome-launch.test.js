import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import puppeteer from 'puppeteer'
import chromeDriver, { forgetLastSession } from '../chrome-launch.js'

async function temporaryProfile(t) {
  const dir = await mkdtemp(join(tmpdir(), 'finemchi-chrome-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  return dir
}

test('Chrome dédié se connecte avec navigator.webdriver à false et se ferme', { timeout: 30000 }, async t => {
  const userDataDir = await temporaryProfile(t)
  let chrome
  const browser = await chromeDriver.launch({ userDataDir, defaultViewport: null }, (...args) => {
    chrome = spawn(...args)
    return chrome
  })
  let disconnected = false
  browser.once('disconnected', () => { disconnected = true })
  try {
    assert.equal(browser.connected, true)
    const page = await browser.newPage()
    assert.equal(await page.evaluate(() => navigator.webdriver), false)
  } finally {
    await browser.close()
  }
  assert.equal(disconnected, true)
  assert.equal(browser.connected, false)
  assert.ok(chrome.exitCode !== null || chrome.signalCode !== null)
})

test('Le pilote affiche le message prévu si Chrome quitte avant d’écrire le port', { timeout: 5000 }, async t => {
  const userDataDir = await temporaryProfile(t)
  t.mock.method(puppeteer, 'executablePath', () => process.execPath)
  const spawnChrome = executable => spawn(executable, ['-e', ''], { stdio: 'ignore' })
  await assert.rejects(chromeDriver.launch({ userDataDir }, spawnChrome), {
    message: 'Chrome n’a pas pu démarrer : ferme la fenêtre Chrome de Finemchi déjà ouverte, puis réessaie.'
  })
})

test('Le lancement oublie les onglets et l’arrêt brutal de la session précédente', async t => {
  const userDataDir = await temporaryProfile(t)
  const profile = join(userDataDir, 'Default')
  await mkdir(join(profile, 'Sessions'), { recursive: true })
  await writeFile(join(profile, 'Sessions', 'Tabs_1'), 'x')
  await writeFile(join(profile, 'Preferences'), JSON.stringify({ profile: { exit_type: 'Crashed', exited_cleanly: false, name: 'Finemchi' } }))
  await forgetLastSession(userDataDir)
  await assert.rejects(stat(join(profile, 'Sessions')), { code: 'ENOENT' })
  assert.deepEqual(JSON.parse(await readFile(join(profile, 'Preferences'), 'utf8')).profile, { exit_type: 'Normal', exited_cleanly: true, name: 'Finemchi' })
  await forgetLastSession(await temporaryProfile(t))
})
