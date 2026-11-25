import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer'
import { committees, faculties, programs } from '../exchange-options.js'

const pageUrl = pathToFileURL(fileURLToPath(new URL('../renderer/index.html', import.meta.url))).href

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
      }
    }
  }, { profile: { fields }, destinations, exchangeOptions: { committees, faculties, programs }, whatsapp: { status: 'disconnected' }, selectedChatIds: [], queue: [] })
  await page.goto(pageUrl)
  await page.click('[data-view=profile]')
  await page.waitForSelector('#profile-value')
  return page
}

test('fiche : anciennes valeurs reprises, ville canonique, année et matricule conservés', async t => {
  const fields = [
    ['Nom', 'Dupont'], ['Prénom', 'Leïla'], ['Téléphone', '0600000000'],
    ['Statut de membre', 'Nouveau'], ['Année d’études', '3ème année'],
    ['Association', "Med'Ociation"], ['Université', 'FMPR'], ['Type de programme', 'SCOPE'],
    ['Email', 'test@example.com'], ['Matricule', '00AB17'], ['CNE', 'CNE-123']
  ].map(([label, value]) => ({ labels: [label], value }))
  fields[4].ranked = ['2A']
  const page = await profilePage(t, fields, ['France', 'Espagne', 'Belgique', 'Portugal', 'Italie', 'Suisse'])
  for (let index = 0; index < 3; index++) await page.click('#profile-step button[type=submit]')
  assert.deepEqual(await page.$$eval('#profile-value option', options => options.map(option => option.value)), ['', 'Nouveau', 'Nouveau membre', 'Ancien membre'])
  await page.select('#profile-value', 'Ancien membre')
  await page.click('#profile-step button[type=submit]')
  assert.deepEqual(await page.$$eval('#profile-value option', options => options.map(option => option.value)), ['', '3ème année', '1A', '2A', '3A', '4A', '5A', '6A', '7A'])
  assert.equal(await page.$eval('#profile-value option[value="7A"]', element => element.textContent), '7e année et plus')
  await page.select('#profile-value', '3A')
  await page.click('#profile-step button[type=submit]')
  assert.equal(await page.$eval('#profile-value', element => element.value), 'Rabat')
  assert.equal(await page.$$eval('#profile-value option', options => options.length), 8)
  await page.click('#profile-step button[type=submit]')
  assert.equal(await page.$eval('#profile-value', element => element.value), 'FMPR')
  await page.click('#profile-step button[type=submit]')
  assert.equal(await page.$eval('#profile-value', element => element.value), 'SCOPE')
  assert.deepEqual(await page.$$eval('#profile-value option', options => options.map(option => option.value)), ['', ...programs])
  for (let index = 0; index < 3; index++) await page.click('#profile-step button[type=submit]')
  const saved = await page.evaluate(() => window.finemchi.getState())
  assert.equal(saved.profile.fields.find(field => field.labels.includes('CNE')).value, 'CNE-123')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Statut de membre')).value, 'Ancien membre')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Année d’études')).value, '3A')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Année d’études')).ranked, undefined)
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Comité local')).value, 'Rabat')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Faculté')).value, 'FMPR')
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Matricule')).value, '00AB17')
  assert.equal(saved.destinations.length, 6)
  await page.$eval('#destinations', element => {
    element.value = element.value.replace('France\nEspagne', 'France\n\nFrance\nEspagne') + '\nAutre pays (contrat libre)'
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await page.click('#destinations-form button[type=submit]')
  assert.deepEqual((await page.evaluate(() => window.finemchi.getState())).destinations, ['France', '', 'France', 'Espagne', 'Belgique', 'Portugal', 'Italie', 'Suisse', 'Autre pays (contrat libre)'])
  await page.reload()
  await page.click('[data-view=profile]')
  assert.match(await page.$eval('#destinations', element => element.value), /Autre pays \(contrat libre\)/)
})

test('faculté : choix unique, campus UM6SS et texte libre demandent confirmation', async t => {
  const page = await profilePage(t, [])
  for (let index = 0; index < 6; index++) await page.click('#profile-step button[type=submit]')
  await page.type('#profile-value', 'FMPC')
  assert.deepEqual(await page.$$eval('[data-faculty-value]', buttons => buttons.map(button => button.dataset.facultyValue)), ['FMPC'])
  await page.click('#profile-step button[type=submit]')
  assert.match(await page.$eval('#notice', element => element.textContent), /confirmez explicitement/)
  await page.click('[data-faculty-value="FMPC"]')
  await page.click('[data-action=faculty-change]')
  await page.click('#profile-value', { clickCount: 3 })
  await page.type('#profile-value', 'UM6SS')
  assert.deepEqual(await page.$$eval('[data-faculty-value]', buttons => buttons.map(button => button.dataset.facultyValue)), faculties.filter(value => value.startsWith('UM6SS')))
  await page.click('#profile-step button[type=submit]')
  assert.equal(await page.$eval('#profile-value', element => element.value), 'UM6SS')
  await page.click('#profile-value', { clickCount: 3 })
  await page.type('#profile-value', 'UM6SS Rabat')
  assert.deepEqual(await page.$$eval('[data-faculty-value]', buttons => buttons.map(button => button.dataset.facultyValue)), ['UM6SS (Rabat)'])
  assert.equal(await page.$('[data-action=faculty-confirm-custom]'), null)
  await page.click('[data-faculty-value="UM6SS (Rabat)"]')
  await page.click('#profile-step button[type=submit]')
  for (let index = 0; index < 3; index++) await page.click('#profile-step button[type=submit]')
  let saved = await page.evaluate(() => window.finemchi.getState())
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Faculté')).value, 'UM6SS (Rabat)')
  await page.reload()
  await page.click('[data-view=profile]')
  for (let index = 0; index < 6; index++) await page.click('#profile-step button[type=submit]')
  assert.equal(await page.$eval('#profile-value', element => element.value), 'UM6SS (Rabat)')
  await page.click('[data-action=faculty-change]')
  await page.click('#profile-value', { clickCount: 3 })
  await page.type('#profile-value', 'École libre')
  await page.click('#profile-step button[type=submit]')
  assert.equal(await page.$eval('#profile-value', element => element.value), 'École libre')
  await page.click('[data-action=faculty-confirm-custom]')
  await page.click('#profile-step button[type=submit]')
  for (let index = 0; index < 3; index++) await page.click('#profile-step button[type=submit]')
  saved = await page.evaluate(() => window.finemchi.getState())
  assert.equal(saved.profile.fields.find(field => field.labels.includes('Faculté')).value, 'École libre')
})
