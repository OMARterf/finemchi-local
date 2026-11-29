// Lance le vrai moteur (prepareLocalForm) sur un formulaire, avec la fiche enregistrée de l'app, sans l'app ni l'IA.
// Les questions sans réponse reçoivent la suggestion, sinon la 1re option ou « test ». N'envoie jamais le formulaire.
// L'app doit être fermée (même profil Chrome). Usage : node outils/moteur-labo.mjs <lien> [--tours 3]
// --ia auto|assisted : vrai DeepSeek (appel unique et appels par page chronométrés) ; lancer alors via node_modules.binelectron pour lire la clé.
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import chrome from '../chrome-launch.js'
import { prepareLocalForm } from '../forms.js'
import { suggestFormAnswers } from '../form-ai.js'

const args = process.argv.slice(2)
const url = args.find(arg => arg.startsWith('https://'))
const rounds = Number(args[args.indexOf('--tours') + 1]) || 1
const dataDir = join(process.env.APPDATA, 'finemchi-local', 'data')
const saved = JSON.parse(readFileSync(join(dataDir, 'state.json'), 'utf8'))
const profile = { ...saved.profile, destinations: saved.destinations, regions: saved.regions }
let ai
if (args.includes('--ia')) {
  const { app, safeStorage } = (await import('electron')).default
  app.setPath('userData', join(process.env.APPDATA, 'finemchi-local'))
  await app.whenReady()
  const provider = saved.ai?.provider ?? 'deepseek'
  const apiKey = safeStorage.decryptString(readFileSync(join(process.env.APPDATA, 'finemchi-local', 'secrets', provider + '.enc')))
  const t0 = Date.now()
  const at = () => String(Date.now() - t0).padStart(6)
  ai = { mode: args[args.indexOf('--ia') + 1], remembered: {},
    suggest: async input => {
      const started = Date.now()
      let status
      const result = await suggestFormAnswers({ ...input, provider, apiKey, onStatus: value => { status = value } })
      console.log(`  [${at()}] IA « ${input.section} » : ${input.questions.length} questions → ${result.size} décisions en ${Date.now() - started} ms (${status})`)
      if (args.includes('--libelles')) console.log('      ' + input.questions.map(q => `${JSON.stringify(q.label)}:${q.kind}:${q.options?.length ?? 0}${result.has(q.id) ? '=' + result.get(q.id).action : ''}`).join(' · '))
      return result
    } }
}
// --ville X : ajoute en mémoire seulement (pas dans la fiche) une ville de résidence.
// --passeport-test : PDF et PNG fictifs (dossier documents/passeport-test de l'app) en mémoire seulement, pas dans la fiche.
const documents = { ...saved.documents }, images = { ...saved.images }
if (args.includes('--passeport-test')) {
  const folder = join(dataDir, 'documents', 'passeport-test')
  documents.passeport = { name: 'passeport-test.pdf', file: join(folder, 'passeport-test.pdf') }
  images.passeport = { name: 'passeport-test.png', file: join(folder, 'passeport-test.png') }
}
if (args.includes('--ville')) profile.fields = [...(profile.fields ?? []), { labels: ['Ville de résidence', 'Lieu de résidence'], value: args[args.indexOf('--ville') + 1] }]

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
      documents: args.includes('--sans-pdf') ? {} : documents, images, pdfDirectory: join(dataDir, 'documents'), ai,
      ask: async (questions, apply) => {
        for (const q of questions) {
          const answer = q.suggestedAnswer ?? (q.kind === 'choice' ? (q.checkbox ? [q.options[0]] : q.options[0]) : q.kind === 'file' ? (args.includes('--sans-pdf') ? null : q.options[0]?.value ?? null) : q.kind === 'date' ? '2000-01-01' : 'test')
          console.log(`  question posée : « ${q.label} » → ${JSON.stringify(answer)}`)
          await apply(q, answer).catch(error => console.log('    refus : ' + error.message))
        }
      }
    })
    console.log(`Tour ${round} : ${result.status} en ${Date.now() - started} ms${result.notice ? ' · ' + result.notice : ''}`)
    for (const answer of result.answers) console.log(`  rempli : « ${answer.label} » = ${JSON.stringify(answer.value)}`)
    if (result.empty || result.invented) console.log(`  vides : ${(result.empty ?? []).join(' | ') || '—'}
  inventées par l'IA : ${(result.invented ?? []).join(' | ') || '—'}`)
  } catch (error) {
    console.log(`Tour ${round} : ERREUR « ${error.message} » après ${Date.now() - started} ms`)
    // --trace : capture et état des fenêtres « Google Picker » (dépôt de fichiers) au moment de l'erreur.
    if (args.includes('--trace')) {
      await page.screenshot({ path: `erreur-tour-${round}.png` })
      for (const frame of page.frames().filter(frame => /picker/.test(frame.url()))) {
        console.log('  picker :', JSON.stringify(await frame.evaluate(() => ({
          text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 300),
          inputs: [...document.querySelectorAll('input[type=file]')].map(input => input.files.length),
          buttons: [...document.querySelectorAll('button, [role=button], [role=tab]')].filter(b => b.getClientRects().length)
            .map(b => (b.innerText || b.getAttribute('aria-label') || '').trim() + (b.getAttribute('aria-disabled') === 'true' ? ' (inactif)' : '')).filter(Boolean).slice(0, 15)
        })).catch(error => 'illisible : ' + error.message)))
      }
    }
  }
  console.log('  listes : ' + (await lists()).join(' ; '))
}
// --essai : module lancé sur la dernière page avant de fermer Chrome (essais à la main).
if (args.includes('--essai')) await (await import(pathToFileURL(resolve(args[args.indexOf('--essai') + 1])).href)).default(page, dataDir)
await browser.close()
if (ai) (await import('electron')).default.app.exit(0)
