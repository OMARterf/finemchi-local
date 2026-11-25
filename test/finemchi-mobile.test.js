import test from 'node:test'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

test('la Mini App guide la connexion, les discussions et la fiche sur mobile', { timeout:45000 }, async () => {
  const browser = await puppeteer.launch({ headless:true, channel:'chrome' })
  try {
    const page = await browser.newPage()
    await page.setViewport({ width:320, height:568, isMobile:true, hasTouch:true })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.evaluateOnNewDocument(() => {
      window.mockState = {
        revision:1, active:true, editable:false, listening:false, status:'Connexion', delivery:'Simulation',
        filling:'manual', groupCount:0, groups:[], countries:[], zones:[], canAddGroup:true,
        profile:{ firstName:'', lastName:'Test', email:'lina@example.com', phone:'+212600000000', university:'FMPR', year:'3A', status:'Nouveau membre' },
        pairingCode:'', notice:'', testConfigured:true,
        question:{ id:'q1', title:'Connexion WhatsApp', label:'Quel numéro utilises-tu ?', notice:'Vérifie ton numéro.', type:'tel', required:true }
      }
      window.calls = []
      Object.defineProperty(navigator, 'clipboard', { configurable:true, value:{ async writeText(value) { window.copied = value } } })
      window.chatQuestion = {
        id:'chats', type:'whatsapp-chat', title:'Discussion à surveiller sur WhatsApp',
        label:'Choisis une discussion.', options:Array.from({ length:120 }, (_, i) => 'Groupe ' + (i + 1)), required:true
      }
      window.finemchi = { ready() {}, setTheme() {}, openForm() {}, async request(data) {
        if (data) {
          window.calls.push(data)
          if (data.action === 'answer') {
            window.mockState.question = null
            if (data.id === 'q1') window.mockState.pairingCode = 'ABCD1234'
            if (data.id === 'chats') window.mockState.listening = true
          }
          if (data.action === 'add-group') window.mockState.question = { ...window.chatQuestion, id:'add' }
          if (data.action === 'profile') {
            window.mockState.profile = { ...data.values }
            window.mockState.revision++
            window.mockState.question = { id:'gate2', type:'destinations', required:true }
          }
          if (data.action === 'destinations') window.mockState.question = null
        }
        return structuredClone(window.mockState)
      } }
    })
    await page.setRequestInterception(true)
    page.on('request', request => request.url().startsWith('file:') ? request.continue() : request.abort())
    await page.goto(pathToFileURL(resolve('admin/finemchi-demo/index.html')).href)
    await page.$eval('html', el => { el.dataset.live = '' })
    const refresh = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    const displayed = selector => page.waitForSelector(selector, { visible:true })
    await displayed('#answer-form input[name="answer"]')
    assert.equal(await page.$eval('#answer-form input', el => el.type), 'tel')
    assert.match(await page.$eval('#answer-form', el => el.textContent), /Vérifie ton numéro/)
    assert.equal(await page.$eval('nav', el => el.hidden), true)
    await page.type('#answer-form input', '+212 600')
    await page.evaluate(() => { window.mockState.status = 'En cours' })
    await refresh()
    assert.equal(await page.$eval('#answer-form input', el => el.value), '+212 600')
    assert.equal(await page.evaluate(() => document.activeElement.name), 'answer')
    await page.click('#answer-form button[type="submit"]')

    await displayed('.pairing-code')
    assert.match(await page.$eval('.pairing-card', el => el.textContent), /Appareils connectés.*numéro de téléphone/s)
    assert.equal(await page.$eval('.pairing-code', row => Math.abs(row.children[0].getBoundingClientRect().y - row.children[1].getBoundingClientRect().y) < 22), true)
    await page.click('[data-action="copy-code"]')
    assert.equal(await page.evaluate(() => window.copied), 'ABCD1234')
    assert.equal(await page.$eval('#toast', el => el.textContent), 'Code copié')
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => { throw Error() }
      document.execCommand = command => { window.fallback = document.activeElement.value; return command === 'copy' }
    })
    await page.click('[data-action="copy-code"]')
    assert.equal(await page.evaluate(() => window.fallback), 'ABCD1234')
    await page.click('[data-action="defer-workflow"]')
    await page.click('[data-tab="destinations"]')
    await page.evaluate(() => { window.mockState.pairingCode = ''; window.mockState.question = window.chatQuestion })
    await refresh()
    await displayed('.chat-search input')
    await page.type('.chat-search input', 'Groupe 12')
    assert.equal(await page.$$('.chat-choice:not([hidden])').then(list => list.length), 2)
    await page.click('.chat-choice:not([hidden]) input[value="120"]')
    await page.click('#answer-form button[type="submit"]')
    await displayed('nav')
    await page.click('[data-tab="accueil"]')
    await page.click('[data-action="add-group"]')
    await displayed('[data-action="cancel-chat"]')
    await page.click('[data-action="cancel-chat"]')
    await displayed('nav')
    assert.deepEqual(await page.evaluate(() => window.calls.filter(c => c.action === 'answer').map(c => [c.id, c.answer])), [
      ['q1', '+212 600'], ['chats', '120'], ['add', '/annuler']
    ])

    await page.evaluate(() => {
      window.mockState.question = { id:'gate1', type:'profile', required:true }
    })
    await refresh()
    await displayed('#wizard-input')
    assert.equal(await page.$eval('progress', el => el.value), 1)
    await page.type('#wizard-input', 'Lina')
    await page.click('.wizard-next')
    await page.click('.wizard-close')
    await displayed('[data-action="resume-workflow"]')
    await page.click('[data-tab="profil"]')
    assert.equal(await page.$eval('progress', el => el.value), 2)
    await page.click('.wizard-back')
    assert.equal(await page.$eval('#wizard-input', el => el.value), 'Lina')
    for (let i = 0; i < 7; i++) await page.click('.wizard-next')
    await displayed('#workflow [data-action="save-destinations"]')
    await page.click('#workflow [data-action="save-destinations"]')
    await displayed('nav')
    const calls = await page.evaluate(() => window.calls)
    assert.deepEqual(calls.filter(c => c.action === 'profile').map(c => [c.id, c.values.firstName, c.revision]), [['gate1', 'Lina', 1]])
    assert.equal(calls.find(c => c.action === 'destinations').id, 'gate2')

    await page.evaluate(() => {
      window.mockState.testing = true
      window.mockState.notice = 'Invitation https://chat.whatsapp.com/AbCd123'
      window.mockState.question = { id:'confirm', title:'Essai', label:'Continuer ?', buttons:['Oui', 'Non'], required:true }
    })
    await refresh()
    await displayed('#answer-form [data-answer="Oui"]')
    assert.equal(await page.$eval('#workflow .live-notice a', el => el.href), 'https://chat.whatsapp.com/AbCd123')
    await page.click('#answer-form [data-answer="Oui"]')
    await displayed('nav')
    await page.evaluate(() => { window.mockState.active = false; window.mockState.external = true })
    await refresh()
    await page.waitForFunction(() => !document.querySelector('[data-action="pause"]'))
    assert.equal(await page.$('[data-action="start-test"]'), null)
    await page.evaluate(() => { window.mockState.external = false })
    await refresh()
    await displayed('[data-action="start-test"]')
    await page.click('[data-action="start-test"]')
    assert.match(await page.$eval('#modal', el => el.textContent), /envoie réellement un formulaire/)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})
