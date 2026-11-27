// Compare un Chrome lancé sans et avec les options anti-veille : fenêtre recouverte, la page est-elle encore dessinée ?
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'
const antiVeille = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion']
for (const [nom, extra] of [['sans options', []], ['avec options', antiVeille]]) {
  const dir = mkdtempSync(join(tmpdir(), 'veille-'))
  const child = spawn(puppeteer.executablePath('chrome'), ['--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', ...extra, 'about:blank'], { stdio: 'ignore' })
  const file = join(dir, 'DevToolsActivePort')
  while (!existsSync(file) || !readFileSync(file, 'utf8').includes('\n')) await delay(100)
  const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${readFileSync(file, 'utf8').split(/\r?\n/)[0]}`, protocolTimeout: 20000 })
  const [page] = await browser.pages()
  const session = await page.createCDPSession()
  const { windowId } = await session.send('Browser.getWindowForTarget')
  await session.send('Browser.setWindowBounds', { windowId, bounds: { left: 0, top: 0, width: 800, height: 600 } })
  // Une 2e fenêtre posée exactement par-dessus recouvre la première.
  const root = await browser.target().createCDPSession()
  const { targetId } = await root.send('Target.createTarget', { url: 'about:blank', newWindow: true })
  const cover = await (await browser.waitForTarget(t => t._targetId === targetId)).page()
  const s2 = await cover.createCDPSession()
  await s2.send('Browser.setWindowBounds', { windowId: (await s2.send('Browser.getWindowForTarget')).windowId, bounds: { left: 0, top: 0, width: 800, height: 600 } }).catch(() => {})
  await delay(2500)
  const vis = await page.evaluate(() => document.visibilityState)
  const raf = await page.evaluate(() => Promise.race([new Promise(r => requestAnimationFrame(() => r('oui'))), new Promise(r => setTimeout(() => r('NON'), 2000))]))
  console.log(`${nom.padEnd(13)} fenêtre recouverte → visibilité ${vis}, dessin ${raf}`)
  await browser.close().catch(() => {})
  child.kill()
  await delay(500)
  try { rmSync(dir, { recursive: true, force: true }) } catch {}
}
