import test from 'node:test'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer'
import { documentSlots } from '../documents.js'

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
