import test from 'node:test'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer'
import { committees, englishLevels, faculties, programs } from '../exchange-options.js'

const pageUrl = new URL(process.env.FINEMCHI_UI === 'v2' ? '../renderer-v2/index.html' : '../renderer/index.html', import.meta.url).href

async function profilePage(t, fields, destinations = []) {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.evaluateOnNewDocument(initial => {
    let state = JSON.parse(localStorage.getItem('profile-test-state') || 'null') || initial
    window.finemchi = {
      getState: async () => state,
      onState: () => {},
      dispatch: async action => {
        if (action.type === 'profile.save') state = { ...state, profile: action.profile }
        if (action.type === 'destinations.save') state = { ...state, destinations: action.destinations }
        if (action.type === 'whatsapp.setEnabled') state.whatsappEnabled = action.enabled
        if (action.type === 'whatsapp.start') state.whatsapp = { status: 'ready', chats: [
          { id: '123@g.us', name: '<b>Premier</b>' }, { id: '456@g.us', name: 'Deuxième' }
        ] }
        if (action.type === 'chat.select') state.selectedChatIds = [action.chatId]
        localStorage.setItem('profile-test-state', JSON.stringify(state))
        return state
      }
    }
  }, { profile: { fields }, destinations, exchangeOptions: { committees, englishLevels, faculties, programs }, whatsappEnabled: false, whatsapp: { status: 'idle' }, selectedChatIds: [], queue: [] })
  await page.goto(pageUrl)
  await openSection(page, 'profile')
  return page
}

async function openSection(page, section) {
  await page.click('[data-view=settings]')
  await page.waitForSelector(`#sections [data-section=${section}]`, { visible: true })
  await page.click(`#sections [data-section=${section}]`)
}

const valueOf = (page, id) => page.$eval(id, element => element.value)
const optionValues = (page, id) => page.$$eval(`${id} option`, options => options.map(option => option.value))
const submitProfile = page => page.click('#profile-form button[type=submit]')
const savedState = page => page.evaluate(() => window.finemchi.getState())

test('WhatsApp facultatif : masque l’écoute sur l’accueil, conserve Chrome et choisit un seul groupe', async t => {
  const page = await profilePage(t, [])
  await openSection(page, 'whatsapp')
  assert.equal(await page.$eval('#wa-enabled', input => input.checked), false)
  await page.waitForSelector('#phone', { hidden: true })
  await page.waitForSelector('#browser-form', { visible: true })
  await page.click('#wa-enabled')
  await page.waitForSelector('#phone', { visible: true })
  await page.click('[data-action="whatsapp.start"]')
  const radios = 'input[type=radio][name=wa-group]'
  await page.waitForSelector(radios, { visible: true })
  assert.equal(await page.$('#whatsapp-chats b'), null)
  await page.click('[data-chat-id="123@g.us"]')
  await page.click('[data-chat-id="456@g.us"]')
  assert.deepEqual(await page.$$eval(radios, inputs => inputs.map(input => input.checked)), [false, true])
  await page.click('[data-view=home]')
  await page.waitForSelector('#monitor', { visible: true })
  assert.match(await page.$eval('#monitor', el => el.innerText), /Deuxième/)
  await openSection(page, 'whatsapp')
  await page.click('#wa-enabled')
  await page.waitForSelector('#whatsapp-chats', { hidden: true })
  await page.waitForSelector('#browser-form', { visible: true })
  await page.click('[data-view=home]')
  assert.doesNotMatch(await page.$eval('#home-view', el => el.innerText), /WhatsApp|écoute|Deuxième/)
})

test('fiche : anciennes valeurs reprises, ville canonique, année et matricule conservés', async t => {
  const fields = [
    ['Nom', 'Dupont'], ['Prénom', 'Leïla'], ['Téléphone', '0600000000'],
    ['Statut de membre', 'Nouveau'], ['Année d’études', '3ème année'],
    ['Association', "Med'Ociation"], ['Université', 'FMPR'], ['Type de programme', 'SCOPE'],
    ['Email', 'test@example.com'], ['Matricule', '00AB17'], ['CNE', 'CNE-123']
  ].map(([label, value]) => ({ labels: [label], value }))
  fields[4].ranked = ['2A']
  const page = await profilePage(t, fields, ['France', 'Espagne', 'Belgique'])
  assert.deepEqual(await optionValues(page, '#profile-3'), ['', 'Nouveau', 'Nouveau membre', 'Ancien membre'])
  await page.select('#profile-3', 'Ancien membre')
  assert.deepEqual(await optionValues(page, '#profile-4'), ['', '3ème année', '1A', '2A', '3A', '4A', '5A', '6A', '7A'])
  assert.equal(await page.$eval('#profile-4 option[value="7A"]', element => element.textContent), '7e année et plus')
  await page.select('#profile-4', '3A')
  assert.equal(await valueOf(page, '#profile-5'), 'Rabat')
  assert.equal((await optionValues(page, '#profile-5')).length, 8)
  assert.equal(await valueOf(page, '#profile-6'), 'FMPR')
  assert.equal(await valueOf(page, '#profile-7'), 'SCOPE')
  assert.deepEqual(await optionValues(page, '#profile-7'), ['', ...programs])
  assert.deepEqual(await optionValues(page, '#profile-10'), ['', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2'])
  await page.select('#profile-10', 'B2')
  await page.type('#profile-11', 'AB0017')
  await submitProfile(page)
  const saved = await savedState(page)
  assert.equal(saved.profile.fields.find(field => field.labels.includes('CNE')).value, 'CNE-123')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Statut de membre')).value, 'Ancien membre')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Année d’études')).value, '3A')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Année d’études')).ranked, undefined)
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Comité local')).value, 'Rabat')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Faculté')).value, 'FMPR')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Matricule')).value, '00AB17')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('English level')).value, 'B2')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('CIN')).value, 'AB0017')
  assert.deepEqual(saved.destinations, ['France', 'Espagne', 'Belgique'])

  await openSection(page, 'destinations')
  const setDestination = (index, value) => page.$eval(`#dest-${index}`, (element, value) => {
    element.value = value
    element.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
  const submit = '#destinations-form button[type=submit]'
  assert.equal((await page.$$('[name=destination]')).length, 3)
  await setDestination(0, 'Brésil')
  await setDestination(1, ' bresil ')
  assert.equal(await page.$eval(submit, button => button.disabled), true)
  assert.equal(await page.$eval('#dest-error', element => element.textContent), 'Un pays apparaît deux fois.')
  await setDestination(1, 'japon')
  await setDestination(2, 'Autre pays (contrat libre)')
  assert.equal(await page.$eval(submit, button => button.disabled), true)
  assert.equal(await page.$eval('#dest-error', element => element.textContent), 'Choisis un pays dans la liste ou confirme ta saisie.')
  assert.deepEqual(await page.$$eval('[data-dest-keep]', buttons => buttons.map(button => button.dataset.destKeep)), ['2'])
  await page.click('[data-dest-keep="2"]')
  assert.equal(await page.$eval(submit, button => button.disabled), false)
  assert.equal(await page.$eval('#dest-error', element => element.textContent), '')
  assert.ok(await page.$eval('#country-list', list => [...list.options].some(option => option.value === 'France')))
  await page.click(submit)
  const ranking = ['Brésil', 'Japon', 'Autre pays (contrat libre)']
  assert.deepEqual((await savedState(page)).destinations, ranking)
  await page.reload()
  await openSection(page, 'destinations')
  assert.deepEqual(await page.$$eval('[name=destination]', inputs => inputs.map(input => input.value)), ranking)
  await openSection(page, 'profile')
  assert.equal(await valueOf(page, '#profile-10'), 'B2')
  assert.equal(await valueOf(page, '#profile-11'), 'AB0017')
})

test('faculté : choix unique, campus UM6SS et texte libre demandent confirmation', async t => {
  const page = await profilePage(t, [])
  await page.type('#profile-6', 'FMPC')
  assert.deepEqual(await page.$$eval('[data-faculty-value]', buttons => buttons.map(button => button.dataset.facultyValue)), ['FMPC'])
  await submitProfile(page)
  assert.match(await page.$eval('#notice', element => element.textContent), /confirme explicitement/)
  assert.deepEqual((await savedState(page)).profile.fields, [])
  await page.click('[data-faculty-value="FMPC"]')
  await page.click('[data-action=faculty-change]')
  await page.click('#profile-6', { clickCount: 3 })
  await page.type('#profile-6', 'UM6SS')
  assert.deepEqual(await page.$$eval('[data-faculty-value]', buttons => buttons.map(button => button.dataset.facultyValue)), faculties.filter(value => value.startsWith('UM6SS')))
  await submitProfile(page)
  assert.equal(await valueOf(page, '#profile-6'), 'UM6SS')
  await page.click('#profile-6', { clickCount: 3 })
  await page.type('#profile-6', 'UM6SS Rabat')
  assert.deepEqual(await page.$$eval('[data-faculty-value]', buttons => buttons.map(button => button.dataset.facultyValue)), ['UM6SS (Rabat)'])
  assert.equal(await page.$('[data-action=faculty-confirm-custom]'), null)
  await page.click('[data-faculty-value="UM6SS (Rabat)"]')
  await submitProfile(page)
  assert.equal((await savedState(page)).profile.fields.find(field => field.labels.includes('Faculté')).value, 'UM6SS (Rabat)')

  await page.reload()
  await openSection(page, 'profile')
  assert.equal(await valueOf(page, '#profile-6'), 'UM6SS (Rabat)')
  await page.click('[data-action=faculty-change]')
  await page.click('#profile-6', { clickCount: 3 })
  await page.type('#profile-6', 'École libre')
  await submitProfile(page)
  assert.equal(await valueOf(page, '#profile-6'), 'École libre')
  await page.click('[data-action=faculty-confirm-custom]')
  await submitProfile(page)
  assert.equal((await savedState(page)).profile.fields.find(field => field.labels.includes('Faculté')).value, 'École libre')
})

test('fiche : date de naissance en champ date, engagement en choix unique, tous deux sauvés', async t => {
  const page = await profilePage(t, [])
  assert.equal(await page.$eval('#profile-13', input => input.type), 'date')
  await page.$eval('#profile-13', input => {
    input.value = '2000-03-14'
    input.dispatchEvent(new Event('input', { bubbles:true }))
  })
  const engagement = 'J’accepte les chartes et engagements des formulaires d’échange'
  assert.deepEqual(await optionValues(page, '#profile-14'), ['', engagement])
  await page.select('#profile-14', engagement)
  await submitProfile(page)
  const saved = await savedState(page)
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Date de naissance')).value, '2000-03-14')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Engagement')).value, engagement)
})
