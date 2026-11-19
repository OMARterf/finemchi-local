import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import puppeteer from 'puppeteer'
import { decide, formId, linksFromMessage, validate } from '../decisions.js'
import { processForm } from '../forms.js'
import { WhatsAppClient } from '../whatsapp-client.js'

test('fermer la page WhatsApp avec le cache désactivé ne laisse aucune lecture HTML en attente', async () => {
  const client = new WhatsAppClient({ webVersionCache: { type: 'none' } })
  client.pupPage = new EventEmitter()
  await client.initWebVersionCache()
  assert.equal(client.pupPage.listenerCount('response'), 0)
  await client.destroy()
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
  assert.equal(posts, 0)
  assert.match(await run(profile, true), /Réponse confirmée/)
  assert.match(await run(profile, true, link), /déjà traité/)
  assert.equal(posts, 1)
})
