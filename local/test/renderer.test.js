import test from 'node:test'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer'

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

  const pdf = 'C:\\Dossiers\\Certificat.pdf'
  await page.evaluate(path => window.publish({
    activeJob: { id: 'first', url: 'https://forms.gle/test', status: 'question' },
    question: { label: 'Joindre le certificat', type: 'file', options: [path] }
  }), pdf)
  await page.waitForSelector('#pdf-dialog[open]', { visible: true })
  assert.equal(await page.$eval('#pdf-opts .pdf-name', element => element.textContent), 'Certificat.pdf')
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
