// Labo des listes déroulantes Google Forms : teste seulement la sélection d'une option, sans lancer l'app.
// Se branche sur le Chrome de Finemchi (ou sur 127.0.0.1:9222), sur l'onglet du formulaire déjà ouvert,
// et travaille sur la page affichée. N'envoie jamais le formulaire.
// Usage : node outils/listes-labo.mjs [--methode souris|clavier|toutes] [--tours 3] [--port 9222]
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'

const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : fallback }
const methods = option('methode', 'toutes') === 'toutes' ? ['corrige-different', 'corrige-deja'] : [option('methode')]
const rounds = Number(option('tours', 3))

function port() {
  if (option('port')) return option('port')
  try { return readFileSync(join(process.env.APPDATA, 'finemchi-local', 'data', 'chrome', 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0] } catch { return '9222' }
}

const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${port()}`, defaultViewport: null })
const page = (await browser.pages()).find(tab => /docs\.google\.com\/forms\//.test(tab.url()))
if (!page) { console.log('Aucun onglet Google Forms ouvert dans ce Chrome.'); process.exit(1) }
await page.bringToFront()

// Toutes les listes de la page visible, avec leurs options réelles (hors « Choose »).
async function lists() {
  return page.evaluate(() => [...document.querySelectorAll('form [role=listitem]')]
    .filter(item => item.getBoundingClientRect().height > 0 && item.querySelector('[role=listbox]'))
    .map((item, index) => {
      item.dataset.labo = String(index)
      const label = item.querySelector('[role=heading]')?.textContent.replace(/\s+/g, ' ').trim() ?? '?'
      const options = [...item.querySelectorAll('[role=option]')].map(o => o.dataset.value).filter(Boolean)
      return { index, label, options }
    }))
}

async function state(index) {
  return page.evaluate(i => {
    const list = document.querySelector(`[data-labo="${i}"] [role=listbox]`)
    const selected = [...list.querySelectorAll('[role=option][aria-selected=true]')].map(o => o.dataset.value)
    return { open: list.getAttribute('aria-expanded') === 'true', selected }
  }, index)
}

async function close(index) {
  if ((await state(index)).open) { await page.keyboard.press('Escape'); await delay(300) }
}

// Méthode actuelle du moteur : clic sur la liste, attente d'une position stable, clic sur l'option.
async function souris(index, value) {
  const list = await page.$(`[data-labo="${index}"] [role=listbox]`)
  await list.evaluate(e => e.scrollIntoView({ block: 'center' }))
  await list.click()
  const selector = `[data-labo="${index}"] [role=option][data-value="${value.replace(/["\\]/g, '\\$&')}"]`
  let previous
  for (const end = Date.now() + 1500; Date.now() < end; await delay(60)) {
    const box = await page.$eval(selector, e => { const r = e.getBoundingClientRect(); return r.height ? `${r.x},${r.y}` : null }).catch(() => null)
    if (box && box === previous) break
    previous = box
  }
  await (await page.$(selector)).click()
}

// Clavier : focus sur la liste, ouverture, flèches jusqu'à l'option voulue, Entrée.
async function clavier(index, value) {
  const list = await page.$(`[data-labo="${index}"] [role=listbox]`)
  await list.evaluate(e => { e.scrollIntoView({ block: 'center' }); e.focus() })
  await page.keyboard.press('Enter')
  await page.waitForFunction(i => document.querySelector(`[data-labo="${i}"] [role=listbox]`).getAttribute('aria-expanded') === 'true', { timeout: 2000 }, index)
  await delay(250)
  for (let step = 0; step < 40; step++) {
    const active = await page.evaluate(i => {
      const root = document.querySelector(`[data-labo="${i}"]`)
      const focused = root.querySelector('[role=option][tabindex="0"]') ?? root.querySelector('[role=option].isSelected') ?? document.activeElement
      return focused?.dataset?.value ?? null
    }, index)
    if (active === value) break
    await page.keyboard.press('ArrowDown')
    await delay(40)
  }
  await page.keyboard.press('Enter')
}

// Correctif proposé : ne rien cliquer si la bonne option est déjà retenue ;
// après le clic, refermer avec Échap une liste restée ouverte sur la bonne valeur.
async function corrige(index, value) {
  const before = await state(index)
  if (!before.open && before.selected.length === 1 && before.selected[0] === value) return
  await souris(index, value)
  await delay(400)
  const after = await state(index)
  if (after.open && after.selected.length === 1 && after.selected[0] === value) await page.keyboard.press('Escape')
}

const all = await lists()
if (!all.length) { console.log('Aucune liste déroulante sur la page affichée.'); process.exit(1) }
console.log(`Onglet : ${page.url().slice(0, 80)}\nListes trouvées : ${all.map(l => `« ${l.label} » (${l.options.length} options)`).join(', ')}\n`)

const results = {}
for (const method of methods) {
  results[method] = { ok: 0, total: 0, errors: [] }
  for (let round = 0; round < rounds; round++) {
    for (const list of all) {
      if (!list.options.length) continue
      // « deja » reclique l'option déjà retenue ; sinon on tire une option différente de l'actuelle.
      const current = (await state(list.index)).selected[0]
      const others = list.options.filter(o => o !== current)
      const value = method.endsWith('deja') ? current : others[Math.floor(Math.random() * others.length)]
      if (!value) continue
      const started = Date.now()
      let error = ''
      try {
        await (method === 'clavier' ? clavier : method.startsWith('corrige') ? corrige : souris)(list.index, value)
        await delay(700)
      } catch (e) { error = e.message.split('\n')[0] }
      const after = await state(list.index)
      const ok = !error && !after.open && after.selected.length === 1 && after.selected[0] === value
      results[method].total++
      if (ok) results[method].ok++
      else results[method].errors.push(`« ${list.label} » voulu ${value} → ${error || (after.open ? 'liste restée ouverte' : 'retenu ' + (after.selected.join(', ') || 'rien'))}`)
      console.log(`${method.padEnd(8)} ${ok ? 'OK  ' : 'RATÉ'} ${String(Date.now() - started).padStart(5)} ms  « ${list.label} » → ${value}${ok ? '' : '  (' + (error || JSON.stringify(after)) + ')'}`)
      await close(list.index)
    }
  }
}

console.log('\nBilan')
for (const [method, r] of Object.entries(results)) {
  console.log(`  ${method} : ${r.ok}/${r.total}`)
  for (const e of r.errors) console.log('    - ' + e)
}
browser.disconnect()
