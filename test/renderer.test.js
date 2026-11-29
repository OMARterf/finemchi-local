import test from 'node:test'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer'
import { documentSlots } from '../documents.js'
import { regions } from '../regions.js'

const pageUrl = new URL('../renderer/index.html', import.meta.url).href
const regionOptions = regions.map(({ id, label }) => ({ id, label }))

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
    const state = { profile: { fields: [{ value: 'Salma' }] }, schedule: null }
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
  await page.goto(pageUrl)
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
  assert.equal(await page.$eval('[data-action=open-link-scheduled]', el => el.closest('section').querySelector('h2').textContent), 'Formulaire programmé')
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
    activeJob: { id: 'programme', url: link, status: 'ready', timing: { total: 83400, waiting: 41000 } }
  }), url)
  assert.equal(await page.$eval('.run-time', el => el.textContent), 'Rempli en 1 min 23 s, dont 41 s à répondre aux questions.')
  assert.equal(await page.$('.readiness'), null)
  assert.match(await page.$eval('.schedule-info', el => el.textContent), /Ouvert à\s+20:30:04/)
  assert.match(await page.$eval('.steps [aria-current=step]', el => el.textContent), /Prêt/)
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

test('accueil : affiche quatre boutons carrés pour vérifier les réglages avant le lancement', async t => {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setViewport({ width: 1080, height: 760 })
  await page.evaluateOnNewDocument((slots, options) => {
    let onState
    const labels = ['Last name', 'Prénom', 'Téléphone', 'Vous êtes', 'Année d’études', 'Comité local', 'Faculté', 'Type de programme', 'Email', 'Matricule']
    const state = {
      profile: { fields: labels.map(label => ({ labels: [label], value: 'x' })) },
      destinations: ['Espagne', 'Italie', ' '],
      regions: ['europe-ouest', 'asie-est'],
      regionOptions: options,
      ai: { mode: 'assisted', provider: 'cerebras', keyPresent: true },
      aiStatus: 'http 401',
      documentSlots: slots,
      documents: { cin: { name: 'Identité.pdf' } }
    }
    window.publish = changes => onState(structuredClone(Object.assign(state, changes)))
    window.finemchi = {
      getState: async () => structuredClone(state),
      onState: callback => { onState = callback }
    }
  }, documentSlots, regionOptions)
  await page.goto(pageUrl)
  await page.waitForSelector('#home-side > .readiness:first-child', { visible: true })
  const heading = () => page.$eval('.readiness h2', el => el.textContent)
  const doctorState = () => page.$eval('.readiness-doctor', el => el.dataset.state)
  assert.equal(await heading(), 'Tout est prêt ?')
  assert.equal(await doctorState(), 'incomplete')
  assert.deepEqual(await page.$$eval('.readiness .pill', pills => pills.map(pill => [
    pill.dataset.section, pill.className, pill.querySelector('b').textContent, pill.lastElementChild.textContent
  ])), [
    ['profile', 'pill ok', 'Fiche', 'Remplie'],
    ['destinations', 'pill ok', 'Pays', '2 pays · 2 régions'],
    ['ai', 'pill bad', 'Cerebras', 'Clé API refusée'],
    ['documents', 'pill warn', 'PDF', '1/6 prêts']
  ])
  assert.deepEqual(await page.$$eval('.readiness .pill, .readiness .dot', elements =>
    [...new Set(elements.map(el => getComputedStyle(el).borderRadius))]), ['0px'])

  for (const [width, columns] of [[600, 2], [480, 1]]) {
    await page.setViewport({ width, height: 760 })
    assert.deepEqual(await page.$eval('.readiness .pills', grid => [
      getComputedStyle(grid).gridTemplateColumns.split(' ').length, grid.scrollWidth <= grid.clientWidth
    ]), [columns, true])
  }
  await page.setViewport({ width: 1080, height: 760 })

  for (const section of ['profile', 'destinations', 'ai', 'documents']) {
    await page.click(`.readiness [data-section=${section}]`)
    await page.waitForSelector(`#settings-panel[data-section=${section}]`, { visible: true })
    await page.click('[data-view=home]')
  }

  const aiStatus = () => page.$eval('.readiness [data-section=ai]', el => el.className)
  await page.evaluate(() => window.publish({ aiStatus: 'timeout' }))
  assert.equal(await aiStatus(), 'pill warn')
  await page.evaluate(documents => window.publish({ aiStatus: 'ok', documents }),
    Object.fromEntries(documentSlots.map(({ id }) => [id, { name: `${id}.pdf` }])))
  assert.equal(await aiStatus(), 'pill ok')
  assert.equal(await heading(), 'Tout est prêt')
  assert.equal(await doctorState(), 'ready')
  await page.evaluate(() => window.publish({ ai: { mode: 'off', provider: 'cerebras' }, aiStatus: 'no-key' }))
  assert.equal(await aiStatus(), 'pill off')
  assert.equal(await heading(), 'Tout est prêt')

  const destinationsStatus = () => page.$eval('.readiness [data-section=destinations]', el => [el.className, el.lastElementChild.textContent])
  await page.evaluate(() => window.publish({ destinations: [' '] }))
  assert.deepEqual(await destinationsStatus(), ['pill ok', '0 pays · 2 régions'])
  assert.equal(await heading(), 'Tout est prêt')
  await page.evaluate(() => window.publish({ regions: [] }))
  assert.deepEqual(await destinationsStatus(), ['pill warn', '0 pays · 0 région'])
  assert.equal(await doctorState(), 'incomplete')
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }])
  assert.equal(await page.$eval('.readiness-doctor', el => getComputedStyle(el).animationName), 'none')
})

test('destinations : classe cinq régions, bloque les doublons et enregistre dans l’ordre des rangs', async t => {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(options => {
    const state = { regions: ['asie-est'], regionOptions: options }
    window.regionSaves = []
    window.finemchi = {
      getState: async () => structuredClone(state),
      onState: () => {},
      setRegions: async ids => {
        window.regionSaves.push(ids)
        state.regions = ids
        return structuredClone(state)
      }
    }
  }, regionOptions)
  await page.goto(pageUrl)
  await page.waitForSelector('#sections [data-section=destinations]', { visible: true })
  await page.click('#sections [data-section=destinations]')
  await page.waitForSelector('#regions-form', { visible: true })
  const slots = '#regions-form select'
  const values = () => page.$$eval(slots, selects => selects.map(select => select.value))
  const disabled = id => page.$$eval(`${slots} option[value="${id}"]`, options => options.map(option => option.disabled))

  assert.equal(await page.$eval('#regions-title', heading => heading.textContent), 'Régions préférées')
  assert.deepEqual(await page.$$eval(slots, selects => selects.map(select => select.labels[0].textContent)),
    ['1re région', '2e région', '3e région', '4e région', '5e région'])
  const expectedOptions = [['', 'Aucune'], ...regionOptions.map(({ id, label }) => [id, label])]
  assert.deepEqual(await page.$$eval(slots, selects => selects.map(select => [...select.options].map(option => [option.value, option.text]))),
    Array(5).fill(expectedOptions))
  assert.deepEqual(await values(), ['asie-est', '', '', '', ''])
  assert.deepEqual(await disabled('asie-est'), [false, true, true, true, true])

  await page.select('#region-4', 'europe-ouest')
  assert.deepEqual(await disabled('europe-ouest'), [true, true, true, true, false])
  await page.select('#region-3', 'europe-ouest')
  assert.deepEqual(await values(), ['asie-est', '', '', '', 'europe-ouest'])
  await page.select('#region-0', '')
  assert.deepEqual(await disabled('asie-est'), [false, false, false, false, false])
  await page.select('#region-1', 'asie-est')
  await page.click('#regions-form button[type=submit]')
  await page.waitForFunction(() => document.querySelector('#region-0').value === 'asie-est')
  assert.deepEqual(await page.evaluate(() => window.regionSaves), [['asie-est', 'europe-ouest']])
  assert.deepEqual(await values(), ['asie-est', 'europe-ouest', '', '', ''])
})

test('destinations : chaque pays demande bilatéral ou unilatéral et s’enregistre avec son type', async t => {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(options => {
    const state = { destinations: ['France (bilatéral)', 'Italie', ''], regions: [], regionOptions: options }
    window.actions = []
    window.finemchi = {
      getState: async () => structuredClone(state),
      onState: () => {},
      dispatch: async action => {
        window.actions.push(action)
        if (action.type === 'destinations.save') state.destinations = action.destinations
        return structuredClone(state)
      }
    }
  }, regionOptions)
  await page.goto(pageUrl)
  await page.waitForSelector('#sections [data-section=destinations]', { visible: true })
  await page.click('#sections [data-section=destinations]')
  await page.waitForSelector('#destinations-form', { visible: true })
  const values = () => page.$$eval('#destinations-form input, #destinations-form select', fields => fields.map(field => field.value))
  const error = () => page.$eval('#dest-error', element => element.textContent)
  const blocked = () => page.$eval('#destinations-form [type=submit]', button => button.disabled)
  assert.deepEqual(await values(), ['France', 'bilatéral', 'Italie', '', '', ''])
  assert.equal(await error(), 'Choisis bilatéral ou unilatéral pour chaque pays.')
  assert.equal(await blocked(), true)
  await page.select('#dest-type-1', 'unilatéral')
  assert.equal(await blocked(), false)
  await page.type('#dest-2', 'France')
  await page.select('#dest-type-2', 'bilatéral')
  assert.equal(await error(), 'Un pays apparaît deux fois avec le même type.')
  await page.select('#dest-type-2', 'unilatéral')
  assert.equal(await error(), '')
  await page.click('#destinations-form [type=submit]')
  await page.waitForFunction(() => window.actions.length)
  assert.deepEqual(await page.evaluate(() => window.actions[0]),
    { type: 'destinations.save', destinations: ['France (bilatéral)', 'Italie (unilatéral)', 'France (unilatéral)'] })
})

test('accueil : affiche le lot, permet de modifier une réponse et ouvre un PDF à la fois', async t => {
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
    const state = {
      activeJob: { id: 'first', url: 'https://forms.gle/test', status: 'question' },
      questions: [
        { id: 'name', status: 'open', label: '<img src=x>', type: 'text', suggestedAnswer: 'École', rememberSuggestion: { value: 'École' }, required: true },
        { id: 'code', status: 'open', label: 'Code', description: 'Ton code', type: 'text', required: true },
        { id: 'town', status: 'open', label: 'Ville', type: 'text', required: true }
      ],
      ai: { mode: 'assisted', provider: 'cerebras', keyPresent: true }
    }
    window.actions = []
    window.publish = changes => {
      Object.assign(state, changes)
      onState(structuredClone(state))
    }
    window.addQuestions = (...questions) => window.publish({ questions: [...state.questions, ...questions] })
    window.finemchi = {
      getState: async () => structuredClone(state),
      onState: callback => { onState = callback },
      dispatch: async action => {
        window.actions.push(action)
        const question = state.questions.find(item => item.id === action.id)
        if (action.type === 'question.answer') {
          question.status = 'applying'
          question.error = ''
          window.publish({})
          if (action.id === 'name' && !question.answer) await new Promise(resolve => { window.completeAnswer = resolve })
          if (action.answer === 'invalide') {
            question.status = 'open'
            question.error = 'Code refusé <img src=x>'
          } else {
            question.status = 'done'
            question.answer = action.answer
          }
          window.publish({})
        }
        if (action.type === 'question.edit') {
          question.status = 'open'
          window.publish({})
        }
        if (action.type === 'ai.save') window.publish({ ai: { ...state.ai, mode: action.mode } })
        return structuredClone(state)
      }
    }
  })
  await page.goto(pageUrl)
  const name = '[data-question=name]'
  const code = '[data-question=code]'
  const town = '[data-question=town]'
  await page.waitForSelector(name, { visible: true })
  assert.equal(await page.$$eval('.qcard', cards => cards.length), 3)
  assert.equal(await page.$eval('#current-form h1', element => element.textContent), '3 questions à répondre')
  assert.equal(await page.$eval(name + ' .q', element => element.textContent), '<img src=x>')
  assert.equal(await page.$('.qcard img'), null)
  assert.equal(await page.$eval(name + ' .question-input', element => element.value), 'École')
  assert.ok(await page.$(name + ' .ai'))
  await page.type(town + ' .question-input', 'Rabat')
  await page.click(name + ' [name=saveAnswer]')
  await page.click(name + ' [name=remember]')
  await page.click(name + ' button[type=submit]')
  assert.equal(await page.$eval(name + ' button', element => element.disabled), true)
  assert.equal(await page.$eval(code + ' button', element => element.disabled), false)
  await page.evaluate(() => window.completeAnswer())
  await page.waitForSelector('.done-row')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
    type: 'question.answer', id: 'name', answer: 'École', saveAnswer: true, remember: true
  })
  assert.equal(await page.$eval('.done-row b', element => element.textContent), 'École')
  assert.equal(await page.$eval('.done-row button', element => element.textContent), 'Modifier')
  await page.click('.done-row button')
  await page.waitForSelector(name, { visible: true })
  assert.equal(await page.$eval(name + ' .question-input', element => element.value), 'École')
  assert.equal(await page.$eval(town + ' .question-input', element => element.value), 'Rabat')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), { type: 'question.edit', id: 'name' })

  await page.type(code + ' .question-input', 'invalide')
  await page.click(code + ' button[type=submit]')
  await page.waitForSelector(code + ' .question-error:not([hidden])')
  assert.equal(await page.$eval(code + ' .question-error', element => element.textContent), 'Code refusé <img src=x>')
  assert.equal(await page.$('.qcard img'), null)
  assert.equal(await page.$eval(name + ' .question-error', element => element.hidden), true)
  assert.equal(await page.$eval(code + ' .question-input', element => element.value), 'invalide')

  await page.click('[data-view=settings]')
  await page.evaluate(() => window.publish({ notice: 'État mis à jour.' }))
  assert.equal(await page.$eval('#settings-view', element => element.hidden), false)
  await page.click('[data-view=home]')
  assert.equal(await page.$eval(town + ' .question-input', element => element.value), 'Rabat')

  const pdf = 'C:\\Donnees\\documents\\anglais.pdf'
  await page.evaluate(path => window.addQuestions(
    { id: 'pdf', status: 'open', label: 'Joindre le certificat', type: 'file', options: [{ value: path, label: 'Certificat d\'anglais' }] },
    { id: 'another', status: 'open', label: 'Autre PDF', type: 'file', options: [] }
  ), pdf)
  await page.waitForSelector('#pdf-dialog[open]', { visible: true })
  assert.equal(await page.$eval('#pdf-opts .pdf-name', element => element.textContent), 'Certificat d\'anglais')
  assert.equal(await page.$$eval('.qcard', cards => cards.length), 5)
  await page.click('#pdf-ok')
  await page.waitForFunction(() => document.querySelector('#pdf-question').textContent.includes('Autre PDF'))
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
    type: 'question.answer', id: 'pdf', answer: pdf, saveAnswer: false, remember: false
  })
  assert.equal(await page.$eval('#pdf-ok', element => element.disabled), true)
  await page.click('[data-action=skip-pdf]')
  await page.waitForFunction(() => !document.querySelector('#pdf-dialog').open)
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
    type: 'question.answer', id: 'another', answer: null, saveAnswer: false, remember: false
  })

  await page.evaluate(() => window.publish({
    activeJob: { id: 'second', url: 'https://forms.gle/next', status: 'ready' },
    questions: []
  }))
  assert.equal(await page.$('.done-row'), null)
  assert.match(await page.$eval('#current-form', element => element.textContent), /Tout est rempli[\s\S]*cliquer sur Envoyer dans Chrome/)
  await page.click('[data-mode=auto]')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), {
    type: 'ai.save', mode: 'auto', provider: 'cerebras', key: ''
  })
  assert.deepEqual(errors, [])
})

test('documents : affiche les six cases, PDF et image à part, et actualise les compteurs après ajout et retrait', async t => {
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
        passeport: null,
        anglais: null,
        honneur: { name: '<img src=x>.pdf', file: 'documents/honneur.pdf' },
        charte: null
      },
      images: { passeport: { name: 'Passeport.png', file: 'documents/passeport-image/Passeport.png' } }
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
          if (!action.path.endsWith('.pdf')) throw Error('Choisis un fichier PDF, PNG ou JPG.')
          state.documents[action.slot] = { name: action.path.split('/').pop(), file: 'documents/' + action.slot + '.pdf' }
        }
        if (action.type === 'documents.remove') state.documents[action.slot] = null
        return structuredClone(state)
      }
    }
  }, documentSlots)
  await page.goto(pageUrl)
  await page.click('[data-view=home]')
  assert.equal(await page.$eval('#documents-status > span:nth-child(2)', el => el.textContent), '4/6 documents prêts')
  assert.equal(await page.$eval('#documents-status small.warn, #documents-status button.warn', el => el.textContent), 'à compléter')
  await page.click('[data-view=settings].tab')
  await page.click('.sec[data-section=documents]')
  const settingsCount = () => page.$eval('[data-section=documents] small', el => el.textContent)
  assert.equal(await settingsCount(), '4/6')
  assert.deepEqual(await page.$$eval('.document-label', labels => labels.map(el => el.textContent)), [
    'Scolarité ou carte étudiant', 'CIN', 'Passeport', 'Certificat d\'anglais', 'Engagement sur l\'honneur', 'Charte'
  ])
  // Une case avec seulement l'image propose d'ajouter le PDF, et chaque version se retire à part.
  assert.equal(await page.$eval('[data-document-pick=passeport]', el => el.textContent), 'Ajouter le PDF')
  assert.equal(await page.$eval('[data-document-remove=passeport]', el => el.dataset.documentFormat), 'image')
  assert.equal(await page.$('.document-row img'), null)
  assert.equal(await page.$eval('.document-file [title="<img src=x>.pdf"]', el => el.textContent), '<img src=x>.pdf')
  assert.equal(await page.$eval('[data-document-drop=anglais] .document-file', el => el.textContent), 'Glisse le PDF ou l’image ici, ou clique')

  await page.focus('[data-document-pick=anglais]')
  await page.keyboard.press('Enter')
  await page.waitForSelector('[data-document-remove=anglais]')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)),
    { type: 'documents.set', slot: 'anglais', path: '/copies/Certificat IELTS.pdf' })
  assert.equal(await settingsCount(), '5/6')

  const drop = name => page.$eval('[data-document-drop=charte]', (target, filename) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File(['contenu'], filename))
    target.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  }, name)
  await drop('Charte.txt')
  await page.waitForSelector('#notice.error:not([hidden])')
  assert.equal(await page.$eval('#notice', el => el.textContent), 'Choisis un fichier PDF, PNG ou JPG.')
  await drop('Charte signée.pdf')
  await page.waitForSelector('[data-document-remove=charte]')
  assert.equal(await settingsCount(), '6/6')
  await page.click('[data-view=home]')
  assert.equal(await page.$eval('#documents-status > span:nth-child(2)', el => el.textContent), '6/6 documents prêts')
  assert.equal(await page.$('#documents-status .warn'), null)

  await page.click('[data-view=settings].tab')
  await page.evaluate(() => { window.chosenPath = '/copies/Nouvelle charte.pdf' })
  await page.click('[data-document-pick=charte]')
  await page.waitForSelector('.document-file [title="Nouvelle charte.pdf"]')
  assert.equal(await settingsCount(), '6/6')
  await page.click('[data-document-remove=charte]')
  await page.waitForSelector('button[data-document-drop=charte]')
  assert.equal(await settingsCount(), '5/6')
  assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), { type: 'documents.remove', slot: 'charte', format: 'pdf' })
  assert.deepEqual(errors, [])
})

test('accueil : bulles dorées pour les infos du compte manquantes, avant le lancement seulement', async t => {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluateOnNewDocument(() => {
    let onState
    const filled = ['Nom', 'Téléphone', 'Vous êtes', 'Année d’études', 'Comité local', 'Faculté', 'Type de programme', 'Email', 'Matricule']
    const state = { profile: { fields: filled.map(label => ({ labels: [label], value: 'x' })).concat({ labels: ['Prénom'], value: ' ' }) }, destinations: [], schedule: null }
    window.actions = []
    window.publish = changes => onState(structuredClone(Object.assign(state, changes)))
    window.finemchi = {
      getState: async () => structuredClone(state),
      onState: callback => { onState = callback },
      dispatch: async action => {
        window.actions.push(action)
        if (action.type === 'profile.save') state.profile = action.profile
        return structuredClone(state)
      }
    }
  })
  await page.goto(pageUrl)
  await page.waitForSelector('#checkup .qcard.checkup')
  const cards = () => page.$$eval('#checkup [data-checkup]', cards => cards.map(card => card.dataset.checkup))
  // Toute la fiche compte, champs facultatifs compris (anglais, CIN, ville, date de naissance, engagement, passeport).
  assert.deepEqual(await cards(), ['1', '10', '11', '12', '13', '14', '15', 'destinations', 'regions'])
  assert.equal(await page.$eval('[data-checkup="13"] input', input => input.type), 'date')
  assert.equal(await page.$eval('[data-checkup="14"] select', select => select.options.length), 2)
  assert.equal(await page.$eval('[data-checkup="destinations"] [data-section]', button => button.dataset.section), 'destinations')

  await page.type('[data-checkup="1"] input', '  Salma ')
  await page.click('[data-checkup="1"] button[type=submit]')
  await page.waitForFunction(() => !document.querySelector('[data-checkup="1"]'))
  const saved = await page.evaluate(() => window.actions.at(-1))
  assert.equal(saved.type, 'profile.save')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Prénom')).value, 'Salma')
  assert.equal(saved.profile.fields.length, 10)

  await page.evaluate(() => window.publish({ activeJob: { id: 'j1', status: 'preparing', url: 'https://forms.gle/x' } }))
  assert.deepEqual(await cards(), [])
  assert.deepEqual(errors, [])
})
