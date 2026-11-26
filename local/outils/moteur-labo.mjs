// Lance le vrai moteur (prepareLocalForm) sur un formulaire, avec la fiche enregistrée de l'app, sans l'app ni l'IA.
// Les questions sans réponse reçoivent la suggestion, sinon la 1re option ou « test ». N'envoie jamais le formulaire.
// L'app doit être fermée (même profil Chrome). Usage : node outils/moteur-labo.mjs <lien> [--tours 3]
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import chrome from '../chrome-launch.js'
import { prepareLocalForm } from '../forms.js'

const args = process.argv.slice(2)
const url = args.find(arg => arg.startsWith('https://'))
const rounds = Number(args[args.indexOf('--tours') + 1]) || 1
const dataDir = join(process.env.APPDATA, 'finemchi-local', 'data')
const saved = JSON.parse(readFileSync(join(dataDir, 'state.json'), 'utf8'))
const profile = { ...saved.profile, destinations: saved.destinations }

const browser = await chrome.launch({ userDataDir: join(dataDir, 'chrome'), defaultViewport: null })
const page = await browser.newPage()
// --trace : journal horodaté des listes (ouverture, option retenue) et des touches envoyées.
if (args.includes('--trace')) {
  const t0 = Date.now()
  const log = text => console.log(`    [${String(Date.now() - t0).padStart(6)}] ${text}`)
  page.on('console', message => message.text().startsWith('LISTE') && log(message.text()))
  const press = page.keyboard.press.bind(page.keyboard)
  page.keyboard.press = (key, options) => { log('TOUCHE ' + key); return press(key, options) }
  await page.evaluateOnNewDocument(() => addEventListener('DOMContentLoaded', () => {
    new MutationObserver(changes => {
      for (const change of changes) {
        const item = change.target.closest('[role=listitem]')
        const list = item?.querySelector('[role=listbox]')
        if (!list) continue
        const label = item.querySelector('[role=heading]')?.textContent.trim().replace(/\s+/g, ' ').slice(0, 20)
        const selected = [...item.querySelectorAll('[role=option][aria-selected=true]')].map(o => o.dataset.value || '(vide)').join('|')
        console.log(`LISTE ${label} ${change.attributeName}: ouverte=${list.getAttribute('aria-expanded')} retenu=${selected}`)
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-expanded', 'aria-selected'] })
  }))
}
const lists = () => page.evaluate(() => [...document.querySelectorAll('form [role=listitem]')]
  .filter(item => item.querySelector('[role=listbox]') && item.getClientRects().length)
  .map(item => `${item.querySelector('[role=heading]')?.textContent.trim().replace(/\s*\*$/, '')} = ${
    [...item.querySelectorAll('[role=option][aria-selected=true]')].map(o => o.dataset.value || '(vide)').join('|')}`))

for (let round = 1; round <= rounds; round++) {
  // --vider : efface le brouillon Google avant chaque tour, pour repartir de listes vides.
  if (args.includes('--vider')) {
    await page.goto(url, { waitUntil: 'networkidle2' })
    const clicked = await page.evaluate(() => {
      const button = [...document.querySelectorAll('[role=button]')].find(b => /^(clear form|effacer le formulaire)$/i.test(b.innerText.trim()))
      button?.click()
      return !!button
    })
    if (clicked) {
      await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] [role=button]')].some(b => /^(clear form|effacer le formulaire)$/i.test(b.innerText.trim()) && b.getClientRects().length), { timeout: 5000 })
      await page.evaluate(() => [...document.querySelectorAll('[role=dialog] [role=button]')].find(b => /^(clear form|effacer le formulaire)$/i.test(b.innerText.trim()) && b.getClientRects().length).click())
      await new Promise(resolve => setTimeout(resolve, 2000))
    }
    console.log('  brouillon effacé : ' + clicked)
  }
  const started = Date.now()
  try {
    const result = await prepareLocalForm(page, { url }, profile, {
      ask: async (questions, apply) => {
        for (const q of questions) {
          const answer = q.suggestedAnswer ?? (q.kind === 'choice' ? (q.checkbox ? [q.options[0]] : q.options[0]) : q.kind === 'file' ? null : 'test')
          console.log(`  question posée : « ${q.label} » → ${JSON.stringify(answer)}`)
          await apply(q, answer).catch(error => console.log('    refus : ' + error.message))
        }
      }
    })
    console.log(`Tour ${round} : ${result.status} en ${Date.now() - started} ms`)
  } catch (error) {
    console.log(`Tour ${round} : ERREUR « ${error.message} » après ${Date.now() - started} ms`)
  }
  console.log('  listes : ' + (await lists()).join(' ; '))
}
await browser.close()
