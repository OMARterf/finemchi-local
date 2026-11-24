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
  const sdk = t.mock.method(whatsapp.Client.prototype, 'inject', async () => {
    assert.ok(await page.$('#pane-side'), 'Attendre les discussions avant de lancer le client WhatsApp')
  })
  const askNumber = t.mock.fn(async () => '212600000000')
  const codes = []
  function createSession() {
    const auth = new PhoneNumberAuth({}, askNumber, AbortSignal.timeout(10000))
    const client = new WhatsAppClient({ authStrategy: auth })
    client.pupPage = page
    client.on('pairing_error', error => assert.fail(error.message))
    client.on('code', async code => {
      codes.push(code)
      await page.setContent('<div id="pane-side">Discussions</div>')
    })
    return client
  }
  for (const url of [loginUrl, homeUrl]) {
    await page.goto(url)
    const client = createSession()
    await Promise.all([client.inject(), client.inject()])
  }
  assert.equal(askNumber.mock.callCount(), 2)
  await createSession().inject()
  assert.equal(askNumber.mock.callCount(), 2)
  assert.equal(sdk.mock.callCount(), 3)
  assert.deepEqual(codes, ['ABCD1234', 'ABCD1234'])

  // WhatsApp peut afficher son refus dans une alerte, sans marquer le champ aria-invalid.
  for (const [notice, expected] of [
    ['Trop de tentatives. Réessayez plus tard.', /demande de patienter/],
    ['Numéro de téléphone invalide.', /numéro invalide/],
    ['Vérifiez votre connexion Internet.', /problème de connexion/],
    ['Saisissez le code sur le téléphone', /n’a pas pu lire le code de liaison après 45 secondes/],
    ['', /resté sur l’écran de saisie du numéro/]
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
      const diagnostics = []
      const auth = new PhoneNumberAuth({}, async () => '212600000000', AbortSignal.timeout(10000), line => diagnostics.push(line))
      await assert.rejects(auth.linkInLoginPage(page), expected)
      if (notice === 'Saisissez le code sur le téléphone') {
        assert.match(diagnostics.at(-1), /noCode.*"écranCode":true.*"longueurAttribut":0/)
        assert.doesNotMatch(diagnostics.join('\n'), /212600000000/)
      }
    } finally {
      timer.mock.restore()
    }
  }

  await page.goto(loginUrl)
  await page.evaluate(() => {
    document.querySelector('form > button:last-of-type').onclick = () => {
      document.querySelector('[data-link-code]').textContent = 'Saisissez le code sur le téléphone'
    }
  })
  const wait = page.waitForFunction.bind(page)
  t.mock.method(page, 'waitForFunction', (fn, options, ...args) =>
    wait(fn, { ...options, timeout: options.timeout === 45000 ? 150 : options.timeout }, ...args))
  const diagnostics = []
  let update
  const auth = new PhoneNumberAuth({}, async () => '212600000000', AbortSignal.timeout(5000), message => {
    diagnostics.push(message)
    if (message.startsWith('Code non lu après 45 s')) {
      update = page.evaluate(() => { document.querySelector('[data-link-code]').dataset.linkCode = 'ABCD1234' })
    }
  })
  const visibleClient = new WhatsAppClient({ authStrategy:auth, puppeteer:{headless:false} })
  let lateCode
  visibleClient.on('code', code => { lateCode = code })
  await auth.linkInLoginPage(page)
  await update
  assert.equal(lateCode, 'ABCD1234')
  assert.ok(diagnostics.some(message => /Fenêtre laissée ouverte/.test(message)))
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

test('les autres questions génériques utilisent uniquement la réponse personnelle configurée', async () => {
  const template = JSON.parse(await readFile(new URL('../profile.example.json', import.meta.url), 'utf8'))
  const configured = validate({ ...template, groupId: '123@g.us', model: 'test' })
  const questions = [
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

test('associe les variantes du formulaire à la fiche en conservant les formats demandés', async () => {
  const configured = { fields: [
    { labels: ['Nom'], value: 'El Mansouri' },
    { labels: ['Prénom'], value: 'Léa-Marie' },
    { labels: ['Nom complet', 'Nom et prénom'], value: 'Ancienne valeur' },
    { labels: ['Numéro de téléphone'], value: '06 00 00 00 00' },
    { labels: ['Adresse e-mail'], value: 'test@example.org' },
    { labels: ['Vous êtes'], value: 'Nouveau membre' }
  ], destination: { countries: ['MA', 'CI'], continents: [] } }
  const cases = [
    ['Nom Prénom', 'El Mansouri Léa-Marie'],
    ['Nom et\u00a0 Prénom', 'El Mansouri Léa-Marie'],
    ['Prénom Nom', 'Léa-Marie El Mansouri'],
    ['prénom nom', 'léa-marie el mansouri'],
    ['numero telephone', '06 00 00 00 00'],
    ['numero', '06 00 00 00 00'],
    ['numéro +212', '+212600000000'],
    ['Adresse e-mail', 'test@example.org'],
    ['email', 'test@example.org'],
    ['mail', 'test@example.org'],
    ['Gmail', 'test@example.org'],
    ['Adresse Gmail', 'test@example.org'],
    ['Quelle est votre adresse email ?', 'test@example.org'],
    ['Confirmez votre courriel', 'test@example.org'],
    ['Adresse e-mail du responsable', null],
    ['Statut de membre', 'nouveau', ['nouveau', 'ancien membre']],
    ['Pays', 'Maroc'],
    ['Pays de destination (choix unique)', 'Maroc', ['Côte d’Ivoire', 'Maroc']],
    ['Pays de destination (liste déroulante)', 'MA – Maroc', ['Ivory Coast', 'MA – Maroc'], 'dropdown']
  ]
  const questions = cases.map(([label, , options, kind]) => ({ label, options: options ?? [], kind: kind ?? (options ? 'choice' : 'text') }))
  const noAI = () => assert.fail('Les réponses doivent être calculées à partir de la fiche')
  for (const [index, question] of questions.entries()) {
    assert.equal(await decide(question, configured, noAI, undefined, questions), cases[index][1], question.label)
  }
  assert.equal(await decide(questions[5], configured), null, 'un numéro isolé reste ambigu')
  assert.equal(await decide(questions[3], configured), 'Léa-Marie El Mansouri', 'un seul libellé en minuscules ne dicte pas la casse')
  assert.equal(await decide(questions[6], { fields: [{ labels:['Téléphone'], value:'+33600000000' }] }), null)
  assert.equal(await decide(questions[7], { fields: [{ labels:['Email'], value:'camille@example.org' }] }), null)
  const oldEmail = { fields: [{ labels:['Adresse e-mail'], value:'camille@example.org' }, { labels:['Mail'], value:'test@example.org' }] }
  assert.equal(await decide(questions[7], oldEmail), 'test@example.org')
  assert.equal(await decide({ label:'Gmail', kind:'text', options:[] }, {
    fields: [{ labels:['Adresse e-mail'], value:'test@example.org' }, { labels:['Gmail'], value:'old@example.org' }]
  }), 'test@example.org')
  const oldProfile = { fields: [{ labels:['Nom et prénom'], value:'El Mansouri Léa-Marie' }] }
  assert.equal(await decide(questions[0], oldProfile), 'El Mansouri Léa-Marie')
  assert.equal(await decide(questions[2], oldProfile), null, 'un nom composé ne doit pas être scindé au hasard')
  assert.equal(await decide({ label:'Nom complet', kind:'text', options:[] }, configured), 'Léa-Marie El Mansouri')
  const coastFirst = { ...configured, destination: { countries: ['CI', 'MA'], continents: [] } }
  assert.equal(await decide(questions.at(-1), coastFirst), 'Ivory Coast')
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
    { labels: ['Prénom'], value: 'Camille' },
    ...profile.fields
  ] }
  await writeFile(filename, JSON.stringify(initial))
  const interrupted = Error('Arrêt du listener')
  await assert.rejects(completeProfile(initial, filename, async ({ label }) => {
    if (label.startsWith('Nom de famille\n')) return 'El Mansouri'
    assert.match(label, /^Prénom\n/)
    throw interrupted
  }), interrupted)
  const saved = await load()
  assert.equal(saved.fields.find(field => field.labels.includes('Nom')).value, 'El Mansouri')
  assert.equal(saved.fields.find(field => field.labels.includes('Prénom')).value, '')

  const prompts = [], summaries = []
  const countries = ['Japon', 'Espagne', 'Portugal', 'France', 'Italie', 'Maroc', 'Chili', 'continent']
  const continents = ['3', '3', 'Asie', 'passer']
  const completed = await completeProfile(saved, filename, async ({ label, options, buttons, showSkipHint }, title) => {
    prompts.push(label)
    if (label.startsWith('Prénom\n')) return 'Léa-Marie'
    if (label.startsWith('Adresse e-mail\n')) return 'lea@example.org'
    if (label.startsWith('Numéro de téléphone\n')) return '0600000000'
    if (label.startsWith('Quel est ton')) {
      assert.equal(title, 'Classement des pays')
      assert.equal(showSkipHint, false)
      assert.match(label, /« continent »[\s\S]*« passer »/)
      return countries.shift()
    }
    if (buttons) {
      assert.match(label, /Confirmer « .+ » en position \d+ \?/)
      assert.deepEqual(buttons, ['Confirmer', 'Corriger'])
      return 'Confirmer'
    }
    if (title === 'Classement des continents') return continents.shift()
    return options.at(-1) ?? 'FMPR'
  }, { notify: text => summaries.push(text) })
  assert.deepEqual(prompts.slice(0, 6).map(label => label.split('\n')[0]),
    ['Prénom', 'Adresse e-mail', 'Numéro de téléphone', 'Statut de membre', 'Année universitaire', 'Dans quelle université étudies-tu ?'])
  assert.equal(completed.fields[1].value, '0600000000')
  assert.equal(await decide({ label:'Nom complet', kind:'text', options:[] }, completed), 'Léa-Marie El Mansouri')
  const countryPrompts = prompts.filter(label => label.startsWith('Quel est ton'))
  assert.match(countryPrompts[0], /^Quel est ton premier choix de pays/)
  assert.match(countryPrompts[1], /^Quel est ton deuxième choix de pays \?\n\nPays ajoutés : Japon/)
  assert.match(countryPrompts[6], /^Quel est ton septième choix de pays/)
  assert.match(countryPrompts[7], /Pays ajoutés : Japon > Espagne > Portugal > France > Italie > Maroc > Chili/)
  assert.match(prompts.at(-3), /Continents ajoutés : Europe de l’Ouest\n/)
  assert.doesNotMatch(prompts.at(-3), /3\. Europe de l’Ouest/)
  assert.match(prompts.at(-2), /Europe de l’Ouest figure déjà dans ton classement/)
  assert.match(prompts.at(-1), /Continents ajoutés : Europe de l’Ouest > Asie/)
  assert.deepEqual(summaries, ['Classement des destinations enregistré\n\nPays : Japon > Espagne > Portugal > France > Italie > Maroc > Chili\nContinents : Europe de l’Ouest > Asie'])
  assert.deepEqual(completed.destination, { confirmed: true, countries: ['JP', 'ES', 'PT', 'FR', 'IT', 'MA', 'CL'], continents: ['Europe de l’Ouest', 'Asie'] })
  assert.deepEqual(completed, await load())
  assert.equal(await decide({ label: 'Vous êtes', kind: 'choice', options: ['Ancien membre'] }, completed), 'Ancien membre')
  assert.equal(await completeProfile(completed, filename, () => assert.fail('Fiche déjà complète')), completed)

  const invalidEmail = { ...completed, fields: completed.fields.map(field =>
    field.labels.includes('Email') ? { labels: ['Gmail'], value: 'camille@example.org' } : field) }
  await writeFile(filename, JSON.stringify(invalidEmail))
  const reviewReplies = ['adresse incomplète', 'lea@example.org', 'Adresse e-mail', 'nouvelle@example.org', 'Nom de famille', null, 'Fermer']
  const reviewed = await completeProfile(invalidEmail, filename, async ({ label, notice }, title) => {
    if (reviewReplies[0] === 'lea@example.org') assert.match(notice, /Adresse invalide/)
    if (reviewReplies[0] === 'nouvelle@example.org') {
      assert.equal(title, 'Corriger ton profil')
      assert.match(label, /Réponse enregistrée · lea@example.org/)
    }
    assert.ok(reviewReplies.length, 'la fiche doit se fermer')
    return reviewReplies.shift()
  }, { review:true })
  assert.equal(reviewed.fields.find(field => field.labels.includes('Gmail')).value, 'nouvelle@example.org')
  assert.equal(await decide({ label:'Nom complet', kind:'text', options:[] }, reviewed), 'Léa-Marie El Mansouri')
  assert.deepEqual(reviewed, await load())

  const legacy = { ...completed, destination: { countries: ['JP'], continents: ['Europe', 'Asie'] } }
  await writeFile(filename, JSON.stringify(legacy))
  const replies = ['Recommencer', 'PT', 'Corriger', 'Italie', 'Confirmer', 'Italy', '???', 'Maroc', 'Confirmer']
  await assert.rejects(completeProfile(legacy, filename, async ({ label }) => {
    if (replies[0] === 'Corriger') assert.match(label, /« Portugal » en position 1/)
    if (replies[0] === '???') assert.match(label, /Italie figure déjà/)
    if (replies[0] === 'Maroc') assert.match(label, /Pays non reconnu/)
    if (!replies.length) throw interrupted
    return replies.shift()
  }), interrupted)
  assert.deepEqual((await load()).destination.draft, ['IT', 'MA'])
  const resume = ['continent', '2 > 3']
  await assert.rejects(completeProfile(await load(), filename, async () => {
    if (!resume.length) throw interrupted
    return resume.shift()
  }), interrupted)
  assert.deepEqual((await load()).destination.continentDraft, ['Europe de l’Est', 'Europe de l’Ouest'])
  const migrated = await completeProfile(await load(), filename, async () => {
    return 'passer'
  })
  assert.deepEqual(migrated.destination, { confirmed: true, countries: ['IT', 'MA'], continents: ['Europe de l’Est', 'Europe de l’Ouest'] })

  for (const [answers, expected] of [
    [['passer'], []],
    [['Japon', 'Confirmer', 'PASSER'], ['JP']],
    [['Espagne', 'Confirmer', 'continent', 'passer'], ['ES']],
    [['Portugal', 'Confirmer', null], ['PT']]
  ]) {
    const fresh = { ...completed }
    delete fresh.destination
    await writeFile(filename, JSON.stringify(fresh))
    const skipped = await completeProfile(fresh, filename, async () => {
      assert.ok(answers.length, 'Questions supplémentaires après passer')
      return answers.shift()
    })
    assert.deepEqual(skipped.destination, { countries:expected, confirmed:true, continents:[] })
    assert.deepEqual(skipped, await load())
    assert.equal(await completeProfile(skipped, filename, () => assert.fail('Fiche déjà complète')), skipped)
  }

  for (const [firstAnswer, expectedDraft] of [
    ['continenet', []],
    ['europe', []],
    ["europe de l'este", ['Europe de l’Est']]
  ]) {
    const input = { ...completed, destination: { draft: ['MA', 'FR'] } }
    await writeFile(filename, JSON.stringify(input))
    let countryPrompt = true
    await assert.rejects(completeProfile(input, filename, async ({ label }, title) => {
      if (countryPrompt) {
        countryPrompt = false
        assert.equal(title, 'Classement des pays')
        return firstAnswer
      }
      assert.equal(title, 'Classement des continents')
      assert.match(label, /Pays ajoutés : Maroc > France/)
      assert.ok(label.includes('Continents ajoutés : ' + (expectedDraft[0] ?? 'aucun choix')))
      if (firstAnswer === 'europe') assert.match(label, /choisis « Europe de l’Est » ou « Europe de l’Ouest »/)
      throw interrupted
    }), interrupted)
    const saved = await load()
    assert.deepEqual(saved.destination.countries, ['MA', 'FR'])
    assert.deepEqual(saved.destination.continentDraft ?? [], expectedDraft)
  }

  const sampleNames = { ...completed, fields: completed.fields.map(field => {
    if (field.labels.includes('Nom')) return { labels: field.labels, value: '' }
    if (field.labels.includes('Prénom')) return { labels: field.labels, value: '' }
    return field
  }) }
  await writeFile(filename, JSON.stringify(sampleNames))
  const answers = ['Exemple', 'Camille']
  const confirmed = await completeProfile(sampleNames, filename, () => answers.shift())
  assert.equal(await decide({ label:'Prénom Nom', kind:'text', options:[] }, confirmed), 'Camille Exemple')
  await completeProfile(await load(), filename, () => assert.fail('Les noms confirmés restent enregistrés'))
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
  item('Ville', `<div role="listbox" aria-expanded="false" onclick="
    if (event.target === this) setTimeout(() => {
      this.setAttribute('aria-expanded', 'true')
      this.lastElementChild.hidden = false
    }, 60)
    ">Ville
    <div role="option" data-value="Porto" style="height:0;overflow:hidden">Porto</div>
    <div hidden role="option" data-value="Porto" onclick="setTimeout(() => {
      this.setAttribute('aria-selected', 'true')
      this.parentNode.setAttribute('aria-expanded', 'false')
    }, 60)">Porto</div>
  </div>`) +
  item('Période', '<div role="checkbox" data-answer-value="Août" onclick="this.setAttribute(\'aria-checked\',\'true\')">Août</div>') +
  '<button>Envoyer</button></form></html>'

const memberFixture = '<html><meta charset="utf-8"><h1>Stages été</h1><form method="post" action="./formResponse">' +
  item('Vous êtes :', ['Nouveau membre', 'Ancien membre'].map(status =>
    '<div role="radio" aria-disabled="true" aria-checked="false" data-value="' + status +
    '" onclick="if (!this.hasAttribute(\'aria-disabled\')) this.setAttribute(\'aria-checked\',\'true\')">' + status + '</div>'
  ).join('')) + '<button>Envoyer</button></form>'
const enableMemberChoices = '<script>setTimeout(() => document.querySelectorAll("[role=radio]").forEach(' +
  'option => option.removeAttribute("aria-disabled")), 500)</script>'

test('Chrome remplit, simule, confirme et déduplique avec des réponses réseau locales', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'stages-test-'))
  const ambiguousDirectory = await mkdtemp(join(tmpdir(), 'stages-ambiguous-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  t.after(() => rm(ambiguousDirectory, { recursive: true, force: true }))
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  const membershipUrl = url.replace('/test/', '/membership/')
  const emailUrl = url.replace('/test/', '/email/')
  let posts = 0, ambiguous = false
  page.on('request', req => {
    if (req.url() === short)
      return req.respond({ status: 302, headers: { location: url } })
    if (req.url() === url)
      return req.respond({ contentType: 'text/html; charset=utf-8', body: fixture })
    if (req.url() === membershipUrl)
      return req.respond({ contentType: 'text/html; charset=utf-8', body: memberFixture + enableMemberChoices + '</html>' })
    if (req.url() === membershipUrl + '?disabled')
      return req.respond({ contentType: 'text/html; charset=utf-8', body: memberFixture + '</html>' })
    if (req.url() === emailUrl) {
      return req.respond({ contentType:'text/html; charset=utf-8', body:
        '<h1>Courriel</h1><form method="post" action="./formResponse">' +
        '<div role="listitem"><div role="heading">Mail</div><input></div>' +
        '<div role="listitem"><div role="heading">Adresse Gmail *</div><input required></div>' +
        '<div role="listitem"><div role="heading">Contact *</div><input required type="email" name="emailAddress"></div>' +
        '<button>Envoyer</button></form>' })
    }
    if (req.method() === 'POST') {
      posts++
      const body = ambiguous ? '<p id="indisponible">Réponse indisponible</p>' : '<div class="vHW8K">Confirmation</div>'
      return req.respond({ contentType: 'text/html', body })
    }
    return req.abort()
  })
  const run = (p, submit, link = url) => processForm(page, link, p, { directory, submit }, Date.now())
  const [link] = linksFromMessage(message, profile, 100000)
  assert.match(await run(profile, false, link), /Simulation terminée[\s\S]*Aucune réponse n’a été envoyée/)
  assert.equal(await page.$eval('input', el => el.value), 'Exemple')
  await assert.rejects(run({ ...profile, formTitle: 'Autre' }, true), /Le titre du formulaire diffère/)
  await assert.rejects(run({ ...profile, fields: profile.fields.slice(1) }, true), /n’a pas trouvé de réponse utilisable[\s\S]*Nom/)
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
  assert.match(await run(profile, true), /Google Forms a confirmé l’envoi/)
  assert.match(await run(profile, true, link), /Formulaire déjà envoyé/)
  ambiguous = true
  const waitForFunction = page.waitForFunction.bind(page)
  const confirmation = t.mock.method(page, 'waitForFunction', (fn, options, ...args) =>
    waitForFunction(fn, fn.name === 'showsConfirmation' ? { ...options, timeout:1000 } : options, ...args))
  await assert.rejects(processForm(page, url, profile, { directory:ambiguousDirectory, submit:true }, Date.now()), /confirmation de Google Forms n’a pas été reçue/)
  await page.waitForSelector('#indisponible')
  confirmation.mock.restore()
  assert.equal(posts, 2)
  assert.match(await processForm(page, url, profile, { directory:ambiguousDirectory, submit:true }, Date.now()), /Envoi précédent à vérifier[\s\S]*avant de réessayer/)
  assert.equal(posts, 2, 'un marqueur ambigu empêche toute nouvelle requête POST')
  const member = { ...profile, fields: [{ labels: ['Vous êtes'], value: 'Ancien membre' }] }
  assert.match(await run(member, false, membershipUrl), /Simulation terminée/)
  assert.equal(await page.$eval('[role=radio][aria-checked=true]', el => el.dataset.value), 'Ancien membre')
  await assert.rejects(run(member, false, membershipUrl + '?disabled'), /choix sont désactivés dans Google Forms[\s\S]*Vous êtes/)
  const enteredEmail = 'participant@example.org'
  const askEmail = t.mock.fn(({ label, required }) => {
    assert.equal(label, 'Adresse e-mail')
    assert.equal(required, true)
    return enteredEmail
  })
  const formProfile = { ...profile, formTitle: '' }
  await processForm(page, emailUrl, formProfile, { directory, submit:false, ask:askEmail }, Date.now())
  assert.equal(askEmail.mock.callCount(), 1)
  assert.deepEqual(await page.$$eval('input', inputs => inputs.map(input => input.value)), Array(3).fill(enteredEmail))
  const savedEmail = 'fiche@example.org'
  await processForm(page, emailUrl, { ...formProfile, fields:[{ labels:['Courriel'], value:savedEmail }] },
    { directory, submit:false, ask:() => assert.fail('Le courriel de la fiche doit être réutilisé') }, Date.now())
  assert.deepEqual(await page.$$eval('input', inputs => inputs.map(input => input.value)), Array(3).fill(savedEmail))
  assert.equal(posts, 2)
})


test('plusieurs discussions sont filtrées sans accepter une discussion étrangère', () => {
  const multiple = { ...profile, groupIds:['123@g.us', '456@g.us'] }
  assert.deepEqual(linksFromMessage({ ...message, from:'456@g.us' }, multiple, 100000), [short])
  assert.deepEqual(linksFromMessage({ ...message, from:'789@g.us' }, multiple, 100000), [])
  assert.deepEqual(linksFromMessage({ ...message, from:'42@lid' }, multiple, 100000, ['42@lid']), [short])
  assert.throws(() => validate({ ...multiple, groupIds:['incorrect'] }), /groupIds invalide/)
})
