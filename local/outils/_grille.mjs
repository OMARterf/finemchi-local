import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import puppeteer from 'puppeteer'
const port = readFileSync(join(process.env.APPDATA, 'finemchi-local', 'data', 'chrome', 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]
const chrome = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null })
const form = (await chrome.pages()).find(p => /docs\.google\.com\/forms\//.test(p.url()))
console.log(await form.evaluate(() => {
  const item = [...document.querySelectorAll('form [role=listitem]')].find(i => /Classez/.test(i.innerText))
  const strip = el => { const c = el.cloneNode(true); c.querySelectorAll('*').forEach(n => { for (const a of [...n.attributes]) if (!/^(role|aria-|data-value|data-answer|name|type|value|jsname)/.test(a.name)) n.removeAttribute(a.name) }); return c.outerHTML }
  return strip(item).replace(/<div>|<\/div>|<span>|<\/span>/g, '').slice(0, 6000)
}))
chrome.disconnect()
