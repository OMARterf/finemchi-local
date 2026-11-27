// Diagnostic : l'onglet du formulaire est-il visible et dessiné par Chrome ? (--avant : le remettre au premier plan d'abord)
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'
const port = readFileSync(join(process.env.APPDATA, 'finemchi-local', 'data', 'chrome', 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]
const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null, protocolTimeout: 15000 })
const page = (await browser.pages()).find(tab => /docs\.google\.com\/forms\//.test(tab.url()))
const session = await page.createCDPSession()
const { windowId } = await session.send('Browser.getWindowForTarget')
if (process.argv.includes('--avant')) {
  await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } })
  await delay(300)
  await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
  await page.bringToFront()
  await delay(800)
}
console.log('visibilité :', await page.evaluate(() => document.visibilityState))
console.log('dessin :', await page.evaluate(() => Promise.race([new Promise(r => requestAnimationFrame(() => r('oui'))), new Promise(r => setTimeout(() => r('NON'), 2000))])))
console.log('fenêtre :', JSON.stringify((await session.send('Browser.getWindowBounds', { windowId })).bounds))
browser.disconnect()
