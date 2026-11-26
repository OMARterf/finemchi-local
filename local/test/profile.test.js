import test from 'node:test'
import assert from 'node:assert/strict'
import puppeteer from 'puppeteer'
import { committees, faculties, programs } from '../exchange-options.js'

const pageUrl = new URL('../renderer/index.html', import.meta.url).href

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
        localStorage.setItem('profile-test-state', JSON.stringify(state))
        return state
      }
    }
  }, { profile: { fields }, destinations, exchangeOptions: { committees, faculties, programs }, whatsapp: { status: 'disconnected' }, selectedChatIds: [], queue: [] })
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

test('fiche : anciennes valeurs reprises, ville canonique, année et matricule conservés', async t => {
  const fields = [
    ['Nom', 'Dupont'], ['Prénom', 'Leïla'], ['Téléphone', '0600000000'],
    ['Statut de membre', 'Nouveau'], ['Année d’études', '3ème année'],
    ['Association', "Med'Ociation"], ['Université', 'FMPR'], ['Type de programme', 'SCOPE'],
    ['Email', 'test@example.com'], ['Matricule', '00AB17'], ['CNE', 'CNE-123']
  ].map(([label, value]) => ({ labels: [label], value }))
  fields[4].ranked = ['2A']
  const page = await profilePage(t, fields, ['France', 'Espagne', 'Belgique', 'Portugal', 'Italie', 'Suisse'])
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
  await submitProfile(page)
  const saved = await savedState(page)
  assert.equal(saved.profile.fields.find(field => field.labels.includes('CNE')).value, 'CNE-123')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Statut de membre')).value, 'Ancien membre')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Année d’études')).value, '3A')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Année d’études')).ranked, undefined)
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Comité local')).value, 'Rabat')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Faculté')).value, 'FMPR')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Matricule')).value, '00AB17')
  assert.equal(saved.destinations.length, 6)

  await openSection(page, 'destinations')
  await page.$eval('#destinations', element => {
    element.value = element.value.replace('France\nEspagne', 'France\n\nFrance\nEspagne') + '\nAutre pays (contrat libre)\n\n'
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.click('#destinations-form button[type=submit]')
  assert.deepEqual((await savedState(page)).destinations, ['France', '', 'France', 'Espagne', 'Belgique', 'Portugal', 'Italie', 'Suisse', 'Autre pays (contrat libre)'])
  await page.reload()
  await openSection(page, 'destinations')
  assert.match(await valueOf(page, '#destinations'), /Autre pays \(contrat libre\)/)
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
