// Pilote temporaire : vide le brouillon Google, programme le clone dans l'app, répond aux cartes, puis relève l'état.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'

const url = process.argv[2]
const app = await puppeteer.connect({ browserURL: 'http://127.0.0.1:9333', defaultViewport: null })
const ui = (await app.pages()).find(p => p.url().includes('renderer/index.html'))
const call = action => ui.evaluate(a => window.finemchi.dispatch(a).then(() => 'ok', e => 'ERREUR ' + e.message), action)
const getState = () => ui.evaluate(() => window.finemchi.getState())

let state = await getState()
if (state.activeJob) console.log('annulation de l\'ancien formulaire :', await call({ type: 'form.cancel', id: state.activeJob.id }))
const port = readFileSync(join(process.env.APPDATA, 'finemchi-local', 'data', 'chrome', 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]
const chrome = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port}`, defaultViewport: null })
const tab = await chrome.newPage()
await tab.goto(url, { waitUntil: 'networkidle2' })
const clear = /^(clear form|effacer le formulaire)$/i
const cleared = await tab.evaluate(re => { const b = [...document.querySelectorAll('[role=button]')].find(b => new RegExp(re, 'i').test(b.innerText.trim())); b?.click(); return !!b }, clear.source)
if (cleared) {
  await tab.waitForFunction(re => [...document.querySelectorAll('[role=dialog] [role=button]')].some(b => new RegExp(re, 'i').test(b.innerText.trim()) && b.getClientRects().length), { timeout: 5000 }, clear.source)
  await tab.evaluate(re => [...document.querySelectorAll('[role=dialog] [role=button]')].find(b => new RegExp(re, 'i').test(b.innerText.trim()) && b.getClientRects().length).click(), clear.source)
  await delay(2000)
}
console.log('brouillon vidé :', cleared)
await tab.close()

console.log('programmation :', await call({ type: 'schedule.set', url, at: Date.now() + 5000 }))
const t0 = Date.now()
let last = ''
const tried = new Set()
for (;;) {
  await delay(1000)
  state = await getState()
  const job = state.activeJob
  const summary = JSON.stringify({ job: job?.status, error: job?.error })
  if (summary !== last) { console.log(`[${Math.round((Date.now() - t0) / 1000)} s]`, summary); last = summary }
  const open = (state.questions ?? []).filter(q => q.status === 'open' && !tried.has(q.id))
  if (job?.status === 'question' && open.length) {
    for (const q of open) {
      tried.add(q.id)
      const options = (q.options ?? []).map(o => o.value ?? o)
      const answer = q.suggestedAnswer ?? (q.type === 'choice' ? (q.checkbox ? [options[0]] : options[0]) : q.type === 'file' ? options[0] ?? null : q.type === 'date' ? '2000-01-01' : 'test')
      console.log(`  carte « ${q.label} » (${q.type}) → ${JSON.stringify(answer)} :`, await call({ type: 'question.answer', id: q.id, answer }))
    }
    continue
  }
  if (['ready', 'paused', 'error', 'done'].includes(job?.status) || Date.now() - t0 > 300000) break
}
const form = (await chrome.pages()).find(p => /docs\.google\.com\/forms\//.test(p.url()))
if (form) console.log('grille :', JSON.stringify(await form.evaluate(() => [...document.querySelectorAll('form [role=radiogroup][aria-label]')]
  .filter(r => r.getClientRects().length && /choix/.test(r.getAttribute('aria-label'))).map(r => r.getAttribute('aria-label') + ' = ' + (r.querySelector('[aria-checked=true]')?.dataset.value ?? '(vide)')))))
chrome.disconnect()
app.disconnect()
