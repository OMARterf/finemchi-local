import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import puppeteer from 'puppeteer'
import whatsapp from 'whatsapp-web.js'
import { decide, formId, linksFromMessage, normalize, validate } from '../decisions.js'
import { processForm } from '../forms.js'
import { completeProfile } from '../profile.js'
import { PhoneNumberAuth, WhatsAppClient } from '../whatsapp-client.js'

test('fermer la page WhatsApp avec le cache désactivé ne laisse aucune lecture HTML en attente', async () => {
  const client = new WhatsAppClient({ webVersionCache: { type: 'none' } })
  client.pupPage = new EventEmitter()
  await client.initWebVersionCache()
  assert.equal(client.pupPage.listenerCount('response'), 0)
  await client.destroy()
})

test('un champ de numéro inaccessible signale un échec avant la demande de code', async () => {
  const auth = new PhoneNumberAuth({}, async () => '212600000000', new AbortController().signal)
  const page = {
    url: () => 'https://web.whatsapp.com/login/',
    waitForNetworkIdle: async () => {},
    locator: () => ({ setTimeout: () => ({ click: async () => {} }) }),
    waitForSelector: async () => { throw Error('Waiting for selector failed') }
  }
  await assert.rejects(auth.linkInLoginPage(page), {
    whatsAppState:'phoneInputUnavailable', message:/demande de code n’a pas été envoyée/
  })
})

test('la page de connexion WhatsApp demande un numéro puis lit le code dans Chrome', async t => {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const [page] = await browser.pages()
  await page.setRequestInterception(true)
  const loginUrl = 'https://web.whatsapp.com/login/'
  const homeUrl = 'https://web.whatsapp.com/'
  page.on('request', request => [loginUrl, homeUrl].includes(request.url())
    ? request.respond({ contentType: 'text/html; charset=utf-8', body: `
      <button style="width:1px;height:1px;padding:0;border:0;overflow:hidden">Connecter plutôt avec un numéro de téléphone</button>
      <button ${request.url() === loginUrl ? 'data-testid="link_device_qr_phone_number_link"' : ''} onclick="this.hidden = true; document.querySelector('form').hidden = false">Se connecter avec un numéro de téléphone</button>
      <form hidden>
        <button type="button" data-testid="phone-number-country-selector" onclick="document.querySelector('#countries').hidden = false">Pays</button>
        <div id="countries" hidden>
          <div data-testid="search-input" contenteditable></div>
          <button type="button" role="option" hidden>Maroc +212</button>
        </div>
        <input data-testid="phone-number-input" value="+1 ">
        <button type="button">Suivant</button>
        <span data-link-code=""></span>
      </form>
      <script>
        const field = document.querySelector('input')
        const country = document.querySelector('[role=option]')
        document.querySelector('[contenteditable]').oninput = event => {
          country.hidden = event.target.innerText !== '212'
        }
        country.onclick = () => {
          field.value = '+212 '
          document.querySelector('#countries').hidden = true
        }
        document.querySelector('form > button:last-of-type').onclick = () => {
          if (field.value === '+212 600000000') {
            const box = document.querySelector('[data-link-code]')
            box.textContent = 'Saisissez le code sur le téléphone'
            box.dataset.linkCode = 'A,B,C,D'
            setTimeout(() => { box.dataset.linkCode = 'A,B,C,D,1,2,3,4' }, 50)
          }
        }
      </script>` })
    : request.abort())
  await page.goto(loginUrl)
  const signal = AbortSignal.timeout(6000)
  const ask = t.mock.fn(async () => '212600000000')
  const session = new WhatsAppClient({ authStrategy: new PhoneNumberAuth({}, ask, signal) })
  session.pupPage = page
  const codes = []
  session.on('code', code => codes.push(code))
  session.on('pairing_error', error => assert.fail(error.message))
  await Promise.all([session.inject(), session.inject()])
  assert.equal(ask.mock.callCount(), 1)
  assert.deepEqual(codes, ['ABCD1234'])

  await page.goto(homeUrl)
  const sdk = t.mock.method(whatsapp.Client.prototype, 'inject', async () => {
    assert.ok(await page.$('#pane-side'), 'Attendre les discussions avant de lancer le client WhatsApp')
  })
  const localNumber = t.mock.fn(async () => '212600000000')
  const localCodes = []
  function localSession() {
    const auth = new PhoneNumberAuth({}, localNumber, AbortSignal.timeout(10000), { local: true })
    const client = new WhatsAppClient({ authStrategy: auth })
    client.pupPage = page
    client.on('pairing_error', error => assert.fail(error.message))
    client.on('code', async code => {
      localCodes.push(code)
      await page.setContent('<div id="pane-side">Discussions</div>')
    })
    return client
  }
  const local = localSession()
  await Promise.all([local.inject(), local.inject()])
  assert.equal(localNumber.mock.callCount(), 1)
  assert.equal(sdk.mock.callCount(), 1)
  await localSession().inject()
  assert.equal(localNumber.mock.callCount(), 1)
  assert.equal(sdk.mock.callCount(), 2)
  assert.deepEqual(localCodes, ['ABCD1234'])

  // WhatsApp peut afficher son refus dans une alerte, sans marquer le champ aria-invalid.
  for (const [notice, expected] of [
    ['Trop de tentatives. Réessayez plus tard.', /demande de patienter/],
    ['Numéro de téléphone invalide.', /numéro invalide/],
    ['Vérifiez votre connexion Internet.', /problème de connexion/],
    ['Saisissez le code sur le téléphone', /écran de liaison est affiché/],
    ['', /champ du numéro est toujours affiché/]
  ]) {
    await page.goto(loginUrl)
    await page.evaluate(text => {
      const next = document.querySelector('form > button:last-of-type')
      next.onclick = () => {
        const alert = document.createElement('div')
        alert.setAttribute('role', 'alert')
        alert.textContent = text
        next.after(alert)
      }
    }, notice)
    const wait = page.waitForFunction.bind(page)
    const timer = t.mock.method(page, 'waitForFunction', (fn, options, ...args) =>
      wait(fn, { ...options, timeout: options.timeout === 45000 ? 150 : options.timeout }, ...args))
    try {
      const auth = new PhoneNumberAuth({}, async () => '212600000000', AbortSignal.timeout(10000))
      await assert.rejects(auth.linkInLoginPage(page), expected)
    } finally {
      timer.mock.restore()
    }
  }
})

const profile = validate({
  groupId: '123@g.us', formTitle: 'Stages été',
  fields: [
    { labels: ['Nom'], value: 'Exemple' },
    { labels: ['Pays'], ranked: ['Italie', 'Portugal'] },
    { labels: ['Ville'], ranked: ['Porto'] },
    { labels: ['Période'], value: 'Août' }
  ]
})
const url = 'https://docs.google.com/forms/d/e/test/viewform'
const short = 'https://forms.gle/Exemple'
const message = { from: profile.groupId, timestamp: 100, body: short }

test('un lien seul suffit dans le bon groupe, même avec une ancienne fiche', () => {
  const filtered = validate({ ...profile, formTitle: undefined, messagePhrase: 'troisieme manche' })
  assert.equal(validate({ ...profile, formTitle: undefined }).groupId, profile.groupId)
  assert.throws(() => validate({ ...profile, groupId: '123@g.usNom@g.us' }), /groupId invalide/)
  assert.throws(() => validate({ ...profile, formTitle: false }), /formTitle doit être un texte/)
  assert.equal(validate({ ...profile, formTitle: '' }).formTitle, '')
  assert.deepEqual(linksFromMessage(message, filtered, 100000), [short])
  assert.deepEqual(linksFromMessage({ ...message, body: url }, filtered, 100000), [url])
  for (const change of [{ from: '456@g.us' }, { timestamp: 98 }, { body: 'bonjour' },
    { body: 'Troisième manche https://forms.gle.evil.example/x' }]) {
    assert.deepEqual(linksFromMessage({ ...message, ...change }, filtered, 100000), [])
  }
  assert.equal(formId(url + '?usp=sharing'), formId(url))
  assert.equal(formId(url.replace('viewform', 'edit')), null)
  assert.throws(() => validate({ ...profile, fields: [...profile.fields, profile.fields[0]] }))
})

test('les cinq questions génériques utilisent uniquement la réponse personnelle configurée', async () => {
  const template = JSON.parse(await readFile(new URL('../profile.example.json', import.meta.url), 'utf8'))
  const configured = validate({ ...template, groupId: '123@g.us', model: 'test' })
  const questions = [
    ['Nom et Prénom :', 'Camille Test'],
    ['Numéro de téléphone :', '0600000000'],
    ['Vous êtes :', 'Ancien membre', ['Nouveau membre', 'Ancien membre']],
    ['Année universitaire :', '4A', ['1A', '4A']],
    ['Université :', 'UIR', ['FMPR', 'UIR']]
  ]
  for (const [label, answer, options] of questions) {
    const question = { label, options, kind: options ? 'choice' : 'text' }
    const noAI = () => assert.fail('Une question connue doit être traitée sans IA')
    assert.equal(await decide(question, configured, noAI), null)
    const field = configured.fields.find(field => field.labels.some(alias => normalize(alias) === normalize(label)))
    field.value = answer
    assert.equal(await decide(question, configured, noAI), answer)
  }
})

test('le modèle intervient seulement si une décision reste à prendre', async () => {
  const field = { ...profile.fields[1], ifUnavailable: 'Privilégier un pays francophone.' }
  const configured = { ...profile, fields: [field], model: 'test' }
  let calls = 0
  const choose = async () => { calls++; return 0 }
  const q = { kind: 'choice', label: 'Pays', options: ['Portugal'] }
  assert.equal(await decide(q, configured, choose), 'Portugal')
  assert.equal(calls, 0)
  assert.equal(await decide({ ...q, label: 'Destination', options: ['France'] }, configured, choose), 'France')
  assert.equal(calls, 2)
  assert.equal(await decide({ ...q, options: ['France'] }, configured, async () => -1), null)
})

test('la préparation enregistre les réponses au fur et à mesure et reprend après une interruption', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'stages-profile-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const filename = join(directory, 'profile.json')
  const load = async () => validate(JSON.parse(await readFile(filename, 'utf8')))
  const initial = { ...profile, fields: [
    { labels: ['Nom complet'], value: 'Camille Test' },
    { labels: ['Téléphone'], value: '' },
    ...profile.fields
  ] }
  await writeFile(filename, JSON.stringify(initial))
  const interrupted = Error('Arrêt du listener')
  await assert.rejects(completeProfile(initial, filename, async ({ label }) => {
    if (label === 'Numéro de téléphone') return '0600000000'
    throw interrupted
  }), interrupted)
  const saved = await load()
  assert.equal(saved.fields[1].value, '0600000000')

  const prompts = []
  const countries = ['Japon', 'Espagne', 'Portugal', 'France', 'Italie', 'Maroc', 'Chili']
  const actions = ['OK · Ajouter un pays', 'OK · Ajouter un pays', 'Terminer']
  const completed = await completeProfile(saved, filename, async ({ label, options, buttons }, title) => {
    prompts.push(label)
    if (label.startsWith('Pays n°')) {
      if (label.startsWith('Pays n° 1 ')) assert.match(title, /Europe de l’Est — .*Pologne/)
      return countries.shift()
    }
    if (buttons?.includes('Terminer')) return actions.shift()
    if (buttons?.includes('Confirmer')) {
      assert.match(label, /1\. Japon[\s\S]*7\. Chili/)
      return 'Confirmer'
    }
    if (label.includes('tes zones') || label.includes('Europe de l’Est')) return 'Europe de l’Ouest > Asie'
    return options.at(-1) ?? 'FMPR'
  })
  assert.deepEqual(prompts.slice(0, 3), ['Statut de membre', 'Année universitaire', 'Université (par exemple FMPR, UM6SS, UIR ou UIASS)'])
  assert.equal(prompts.length, 15)
  assert.deepEqual(completed.destination, { confirmed: true, countries: ['JP', 'ES', 'PT', 'FR', 'IT', 'MA', 'CL'], continents: ['Europe de l’Ouest', 'Asie'] })
  assert.deepEqual(completed, await load())
  assert.equal(await decide({ label: 'Vous êtes', kind: 'choice', options: ['Ancien membre'] }, completed), 'Ancien membre')
  assert.equal(await completeProfile(completed, filename, () => assert.fail('Fiche déjà complète')), completed)

  const legacy = { ...completed, destination: { countries: ['JP'], continents: ['Europe', 'Asie'] } }
  await writeFile(filename, JSON.stringify(legacy))
  const replies = ['Recommencer', 'Italie', 'Italie', '???', 'Maroc']
  await assert.rejects(completeProfile(legacy, filename, async () => {
    if (!replies.length) throw interrupted
    return replies.shift()
  }), interrupted)
  assert.deepEqual((await load()).destination.draft, ['IT', 'MA'])
  const resume = [null, 'Confirmer', '2 > 3']
  const migrated = await completeProfile(await load(), filename, async () => {
    assert.ok(resume.length)
    return resume.shift()
  })
  assert.deepEqual(migrated.destination, { confirmed: true, countries: ['IT', 'MA'], continents: ['Europe de l’Est', 'Europe de l’Ouest'] })
})

test('le remplissage automatique rapproche les libellés avec DeepSeek et reprend uniquement une valeur du profil', async t => {
  const question = { kind:'text', label:'Établissement fréquenté', options:[] }
  const profile = { fields:[{ labels:['Université'], value:'Faculté privée de test' }] }
  const config = { apiKey:'test', model:'test' }
  const answers = ['{"index":0}', '{"index":12}', '{"index":"0"}']
  const api = t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const body = JSON.parse(request.body)
    assert.deepEqual(JSON.parse(body.messages[1].content), { question:question.label, champs:[['Université']] })
    return Response.json({ choices:[{message:{content:answers.shift()}}] })
  })
  assert.equal(await decide(question, profile, undefined, config), profile.fields[0].value)
  assert.equal(await decide(question, profile, undefined, config), null)
  assert.equal(await decide(question, profile, undefined, config), null)
  assert.equal(await decide(question, profile), null)
  assert.equal(api.mock.callCount(), 3)
})

test('les pays priment, puis la première option de la meilleure zone ; DeepSeek décode les libellés inhabituels', async t => {
  const destination = { countries: ['JP', 'ES'], continents: ['Europe de l’Est', 'Europe de l’Ouest', 'Afrique'], confirmed: true }
  const options = ['Portugal', 'Stage PL (Pologne)', 'Italie']
  const api = t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions')
    assert.equal(request.headers.Authorization, 'Bearer test')
    const body = JSON.parse(request.body)
    assert.equal(body.model, 'deepseek-flash')
    assert.equal(body.thinking.type, 'disabled')
    assert.deepEqual(JSON.parse(body.messages[1].content), { countries: destination.countries, continents: destination.continents, options })
    return Response.json({ choices: [{ message: { content: '{"choice":1,"codes":["ES","PL","JP"]}' } }] })
  })
  const configured = { ...profile, destination }
  const pick = (options, label = 'Pays de destination') =>
    decide({ label, kind: 'dropdown', options }, configured, undefined, { apiKey: 'test', model: 'deepseek-flash' })
  assert.equal(await pick(['Italy', 'Spain', '🇯🇵 Japan']), '🇯🇵 Japan')
  assert.equal(await pick(['Brazil', 'Maroc', 'France', 'Italie (2 places)']), 'France')
  assert.equal(await pick(['France', 'Pologne', 'Roumanie']), 'Pologne')
  assert.equal(await pick(['Tunisie', 'Brazil']), 'Tunisie')
  assert.equal(await pick(['Canada', 'Brazil']), 'Canada')
  assert.equal(api.mock.callCount(), 0)
  assert.equal(await pick(options), 'Stage PL (Pologne)')
  assert.equal(api.mock.callCount(), 1)
  api.mock.mockImplementation(async () => Response.json({ choices: [{ message: { content: '{"choice":2,"codes":["PT","PL","IT"]}' } }] }))
  assert.equal(await pick(options), 'Portugal')
  api.mock.mockImplementation(async () => { throw Error('API indisponible') })
  assert.equal(await pick(options), 'Portugal')
  assert.equal(await pick(['Autre', 'Aucune place']), null)
  assert.equal(await pick(['France', 'Italie'], 'Pays de résidence'), null)
})

const item = (label, control) => '<div role="listitem"><div role="heading">' + label + ' *</div>' + control + '</div>'
const fixture = '<html><meta charset="utf-8"><h1>Stages été</h1><form method="post" action="./formResponse">' +
  item('Nom', '<input type="text" required name="nom">') +
  item('Pays', '<div role="radio" data-value="Portugal" aria-checked="false" onclick="this.setAttribute(\'aria-checked\',\'true\')">Portugal</div>') +
  item('Ville', '<div role="listbox" onclick="this.lastElementChild.hidden=false">Ville <div hidden role="option" data-value="Porto" onclick="this.setAttribute(\'aria-selected\',\'true\')">Porto</div></div>') +
  item('Période', '<div role="checkbox" data-answer-value="Août" onclick="this.setAttribute(\'aria-checked\',\'true\')">Août</div>') +
  '<button>Envoyer</button></form></html>'

test('Chrome remplit, simule, confirme et déduplique avec des réponses réseau locales', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'stages-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  page.on('request', req => {
    if (req.url() === short)
      return req.respond({ status: 302, headers: { location: url } })
    if (req.url() === url)
      return req.respond({ contentType: 'text/html; charset=utf-8', body: fixture })
    if (req.url() === url.replace('viewform', 'formResponse') && req.method() === 'POST') {
      posts++
      return req.respond({ contentType: 'text/html', body: '<div class="vHW8K">Confirmation</div>' })
    }
    return req.abort()
  })
  const run = (p, submit, link = url) => processForm(page, link, p, { directory, submit }, Date.now())
  const [link] = linksFromMessage(message, profile, 100000)
  assert.match(await run(profile, false, link), /Simulation terminée/)
  assert.equal(await page.$eval('input', el => el.value), 'Exemple')
  await assert.rejects(run({ ...profile, formTitle: 'Autre' }, true), /Titre différent/)
  await assert.rejects(run({ ...profile, fields: profile.fields.slice(1) }, true), /préciser/)
  const prompts = []
  const ask = async (question, title) => {
    assert.equal(title, 'Stages été')
    prompts.push(question.label)
    return question.options[0] ?? 'Nom saisi dans Telegram'
  }
  const partial = { ...profile, model: 'modèle inutilisé', fields: [profile.fields[2]],
    destination: { countries: ['JP'], continents: ['Europe'] } }
  assert.match(await processForm(page, url, partial, { directory, submit: false, ask }, Date.now()), /Simulation terminée/)
  assert.deepEqual(prompts, ['Nom', 'Période'])
  assert.equal(await page.$eval('input', el => el.value), 'Nom saisi dans Telegram')
  assert.equal(posts, 0)
  assert.match(await run(profile, true), /Réponse confirmée/)
  assert.match(await run(profile, true, link), /déjà traité/)
  assert.equal(posts, 1)
})
