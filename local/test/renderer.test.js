import test from 'node:test'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer'
import { documentSlots } from '../documents.js'

test('accueil : programme un lien, actualise le compte à rebours et permet de reprogrammer après l’abandon', async t => {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setViewport({ width: 840, height: 600 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && /Content Security Policy/.test(message.text())) errors.push(message.text())
  })
  await page.evaluateOnNewDocument(() => {
    let onState
    const state = { profile: { fields: [{ value: 'Salma' }] }, schedule: null, whatsappEnabled: true }
    window.scheduleNow = new Date(2026, 10, 26, 20, 30).getTime()
    Date.now = () => window.scheduleNow
    window.actions = []
    window.publish = changes => {
      Object.assign(state, changes)
      onState(structuredClone(state))
    }
    window.finemchi = {
      getState: async () => structuredClone(state),
      onState: callback => { onState = callback },
      openUrl: async url => window.actions.push({ type: 'open', url }),
      copyText: async url => window.actions.push({ type: 'copy', url }),
      dispatch: async action => {
        window.actions.push(action)
        if (action.type === 'schedule.set') {
          if (!action.url.startsWith('https://forms.gle/')) throw Error('Colle un lien valide. <img src=x>')
          state.schedule = { url: action.url, at: action.at, status: 'waiting', reloads: 0, openedAt: null, error: null }
        }
        if (action.type === 'schedule.reloadNow') {
          state.schedule.status = 'reloading'
          state.schedule.reloads++
        }
        if (action.type === 'schedule.cancel') state.schedule = null
        return structuredClone(state)
      }
    }
  })
  await page.goto(new URL('../renderer/index.html', import.meta.url).href)
  await page.waitForSelector('#schedule-form', { visible: true })
  assert.equal(await page.$eval('#current-form h1', el => el.textContent), 'Programmer un formulaire')
  assert.equal(await page.$eval('#schedule-time', el => el.type), 'time')
  await page.$eval('#schedule-time', el => { el.value = '18:00' })
  await page.type('#schedule-url', 'lien invalide')
  await page.click('#schedule-form button')
  await page.waitForSelector('#schedule-error:not([hidden])')
  assert.equal(await page.$eval('#schedule-error', el => el.textContent), 'Colle un lien valide. <img src=x>')
  assert.equal(await page.$('#schedule-error img'), null)
  assert.equal(await page.$eval('#schedule-time', el => el.value), '18:00')

  const url = 'https://forms.gle/exchange'
  await page.$eval('#schedule-url', (el, link) => { el.value = link }, url)
  await page.click('#schedule-form button')
  await page.waitForSelector('#schedule-count')
  assert.equal(await page.evaluate(() => window.actions.at(-1).at === new Date(2026, 10, 27, 18).getTime()), true)
  assert.equal(await page.$eval('#home-side h2', el => el.textContent), 'Formulaire programmé')
  await page.click('[data-action=open-link-scheduled]')
  await page.click('[data-action=copy-link-scheduled]')
  assert.deepEqual(await page.evaluate(() => window.actions.slice(-2)), [{ type: 'open', url }, { type: 'copy', url }])

  await page.evaluate(link => window.publish({ schedule: {
    url: link, at: window.scheduleNow + 3500, status: 'waiting', reloads: 0, openedAt: null, error: null
  } }), url)
  assert.equal(await page.$eval('#schedule-count', el => el.textContent), '00:04')
  await page.evaluate(() => { window.scheduleNow += 2000 })
  await page.waitForFunction(() => document.querySelector('#schedule-count').textContent === '00:02')
  await page.click('[data-action="schedule.reloadNow"]')
  await page.waitForFunction(() => document.querySelector('#schedule-state').textContent === 'Rechargement n° 1')
  await page.evaluate(() => { window.scheduleNow += 2000 })
  await page.waitForSelector('#schedule-countdown[hidden]')

  await page.evaluate(link => window.publish({
    schedule: { url: link, at: window.scheduleNow - 500, openedAt: window.scheduleNow, status: 'open', reloads: 2 },
    activeJob: { id: 'programme', url: link, status: 'ready' }
  }), url)
  assert.match(await page.$eval('.schedule-info', el => el.textContent), /Ouvert à\s+20:30:04/)
  assert.match(await page.$eval('.steps [aria-current=step]', el => el.textContent), /Prêt, clique sur Envoyer dans Chrome/)
  await page.click('[data-action=open-link-scheduled]')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), { type: 'browser.show' })

  await page.evaluate(link => window.publish({
    schedule: { url: link, at: window.scheduleNow - 3600000, status: 'abandoned', reloads: 12 }, activeJob: null
  }), url)
  assert.equal(await page.$eval('#current-form h1', el => el.textContent), 'Formulaire abandonné')
  assert.match(await page.$eval('.steps .stopped', el => el.textContent), /Abandon après 1 h/)
  await page.click('[data-action="schedule.reprogram"]')
  await page.waitForSelector('#schedule-form', { visible: true })
  assert.equal(await page.$eval('#schedule-url', el => el.value), url)
  assert.equal(await page.$eval('#schedule-time', el => el.value), '')
  assert.deepEqual(errors, [])
})

test('accueil : valide les questions et les PDF, puis efface les réponses au changement de formulaire', async t => {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setViewport({ width: 840, height: 600 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluateOnNewDocument(() => {
    let onState
    const state = {
      activeJob: { id: 'first', url: 'https://forms.gle/test', status: 'question' },
      question: {
        label: '<img src=x>',
        type: 'text',
        suggestedAnswer: 'École',
        rememberSuggestion: { value: 'École' },
        required: true
      },
      ai: { mode: 'assisted', provider: 'cerebras', keyPresent: true },
      whatsapp: { status: 'ready' }
    }
    window.actions = []
    window.publish = changes => {
      Object.assign(state, changes)
      onState(structuredClone(state))
    }
    window.finemchi = {
      getState: async () => structuredClone(state),
      onState: callback => { onState = callback },
      dispatch: async action => {
        window.actions.push(action)
        if (action.type === 'question.answer') window.publish({
          activeJob: { ...state.activeJob, status: 'preparing' },
          question: null
        })
        if (action.type === 'ai.save') window.publish({ ai: { ...state.ai, mode: action.mode } })
        return structuredClone(state)
      }
    }
  })
  await page.goto(new URL('../renderer/index.html', import.meta.url).href)
  await page.waitForSelector('.qcard', { visible: true })
  assert.equal(await page.$eval('.qcard .q', element => element.textContent), '<img src=x>')
  assert.equal(await page.$('.qcard img'), null)
  assert.equal(await page.$eval('.question-input', element => element.value), 'École')
  await page.click('[name=saveAnswer]')
  await page.click('[name=remember]')
  await page.click('.qcard button[type=submit]')
  await page.waitForSelector('.done-row')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
    type: 'question.answer', answer: 'École', saveAnswer: true, remember: true
  })

  const pdf = 'C:\\Donnees\\documents\\anglais.pdf'
  await page.evaluate(path => window.publish({
    activeJob: { id: 'first', url: 'https://forms.gle/test', status: 'question' },
    question: { label: 'Joindre le certificat', type: 'file', options: [{ value: path, label: 'Certificat d\'anglais' }] }
  }), pdf)
  await page.waitForSelector('#pdf-dialog[open]', { visible: true })
  assert.equal(await page.$eval('#pdf-opts .pdf-name', element => element.textContent), 'Certificat d\'anglais')
  await page.click('#pdf-ok')
  await page.waitForFunction(() => document.querySelectorAll('.done-row').length === 2)
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
    type: 'question.answer', answer: pdf, saveAnswer: false, remember: false
  })

  await page.evaluate(() => window.publish({
    activeJob: { id: 'second', url: 'https://forms.gle/next', status: 'question' },
    question: { label: 'Autre PDF', type: 'file', options: [] }
  }))
  assert.equal(await page.$('.done-row'), null)
  assert.equal(await page.$eval('#pdf-ok', element => element.disabled), true)
  await page.click('[data-action=skip-pdf]')
  await page.waitForFunction(() => !document.querySelector('#pdf-dialog').open)
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
    type: 'question.answer', answer: null, saveAnswer: false, remember: false
  })

  await page.click('[data-mode=auto]')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
    type: 'ai.save', mode: 'auto', provider: 'cerebras', key: ''
  })
  assert.deepEqual(errors, [])
})

test('documents : affiche les cinq cases et actualise les compteurs après ajout et retrait', async t => {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setViewport({ width: 840, height: 600 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && /Content Security Policy/.test(message.text())) errors.push(message.text())
  })
  await page.evaluateOnNewDocument(slots => {
    const state = {
      documentSlots: slots,
      documents: {
        scolarite: { name: 'Attestation.pdf', file: 'documents/scolarite.pdf' },
        cin: { name: 'Identité.pdf', file: 'documents/cin.pdf' },
        anglais: null,
        honneur: { name: '<img src=x>.pdf', file: 'documents/honneur.pdf' },
        charte: null
      }
    }
    window.actions = []
    window.chosenPath = '/copies/Certificat IELTS.pdf'
    window.finemchi = {
      getState: async () => structuredClone(state),
      onState: () => {},
      choosePdf: async () => window.chosenPath,
      pathForFile: file => '/copies/' + file.name,
      dispatch: async action => {
        window.actions.push(action)
        if (action.type === 'documents.set') {
          if (!action.path.endsWith('.pdf')) throw Error('Choisis un fichier PDF.')
          state.documents[action.slot] = { name: action.path.split('/').pop(), file: 'documents/' + action.slot + '.pdf' }
        }
        if (action.type === 'documents.remove') state.documents[action.slot] = null
        return structuredClone(state)
      }
    }
  }, documentSlots)
  await page.goto(new URL('../renderer/index.html', import.meta.url).href)
  await page.click('[data-view=home]')
  assert.equal(await page.$eval('#documents-status > span:nth-child(2)', el => el.textContent), '3/5 PDF prêts')
  assert.equal(await page.$eval('#documents-status small.warn', el => el.textContent), 'à compléter')
  await page.click('[data-view=settings].tab')
  await page.click('[data-section=documents]')
  const settingsCount = () => page.$eval('[data-section=documents] small', el => el.textContent)
  assert.equal(await settingsCount(), '3/5')
  assert.deepEqual(await page.$$eval('.document-label', labels => labels.map(el => el.textContent)), [
    'Scolarité ou carte étudiant', 'CIN', 'Certificat d\'anglais', 'Engagement sur l\'honneur', 'Charte'
  ])
  assert.equal(await page.$('.document-row img'), null)
  assert.equal(await page.$eval('.document-file [title="<img src=x>.pdf"]', el => el.textContent), '<img src=x>.pdf')
  assert.equal(await page.$eval('[data-document-drop=anglais] .document-file', el => el.textContent), 'Glisse le PDF ici ou clique')

  await page.focus('[data-document-pick=anglais]')
  await page.keyboard.press('Enter')
  await page.waitForSelector('[data-document-remove=anglais]')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)),
    { type: 'documents.set', slot: 'anglais', path: '/copies/Certificat IELTS.pdf' })
  assert.equal(await settingsCount(), '4/5')

  const drop = name => page.$eval('[data-document-drop=charte]', (target, filename) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['contenu'], filename))
    target.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  }, name)
  await drop('Charte.txt')
  await page.waitForSelector('#notice.error:not([hidden])')
  assert.equal(await page.$eval('#notice', el => el.textContent), 'Choisis un fichier PDF.')
  await drop('Charte signée.pdf')
  await page.waitForSelector('[data-document-remove=charte]')
  assert.equal(await settingsCount(), '5/5')
  await page.click('[data-view=home]')
  assert.equal(await page.$eval('#documents-status > span:nth-child(2)', el => el.textContent), '5/5 PDF prêts')
  assert.equal(await page.$('#documents-status .warn'), null)

  await page.click('[data-view=settings].tab')
  await page.evaluate(() => { window.chosenPath = '/copies/Nouvelle charte.pdf' })
  await page.click('[data-document-pick=charte]')
  await page.waitForSelector('.document-file [title="Nouvelle charte.pdf"]')
  assert.equal(await settingsCount(), '5/5')
  await page.click('[data-document-remove=charte]')
  await page.waitForSelector('[data-document-drop=charte]')
  assert.equal(await settingsCount(), '4/5')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), { type: 'documents.remove', slot: 'charte' })
  assert.deepEqual(errors, [])
})
