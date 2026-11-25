import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import puppeteer from 'puppeteer'
import { processForm, prefilledUrl } from '../forms.js'
import { launchOptions } from '../users.js'
import { notifyPrefilledForm } from '../telegram.js'

const url = 'https://docs.google.com/forms/d/e/prefill-test/viewform'

test('le mode lien prérempli interdit tout mode d’envoi réel', () => {
  assert.equal(launchOptions(['--prefill', '--manual', '--remote', '--user', 'alice']).prefill, true)
  for (const mode of ['--submit', '--google', '--groups', '--telegram']) {
    assert.throws(() => launchOptions(['--prefill', mode]))
  }
})

test('le lien privé Telegram conserve son URL et désactive l’aperçu', async t => {
  const sent = []
  t.mock.method(globalThis, 'fetch', async (endpoint, options) => {
    assert.equal(endpoint, 'https://api.telegram.org/bot123:test/sendMessage')
    sent.push(JSON.parse(options.body))
    return Response.json({ ok:true, result:{ message_id:1 } })
  })
  await notifyPrefilledForm({ token:'123:test' }, '456', url)
  assert.equal(sent[0].chat_id, '456')
  assert.ok(sent[0].text.endsWith(url))
  assert.deepEqual(sent[0].link_preview_options, { is_disabled:true })
  assert.throws(() => notifyPrefilledForm({ token:'123:test' }, '456', url + 'x'.repeat(4096)), /trop long/)
  assert.equal(sent.length, 1)
})

test('Chrome rouvre le lien, vérifie les réponses puis le transmet sans soumission', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'prefill-'))
  t.after(() => rm(directory, { recursive:true, force:true }))
  const browser = await puppeteer.launch({ channel:'chrome', headless:true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0, broken = false
  page.on('request', request => {
    if (request.method() !== 'GET') { posts++; return request.abort() }
    if (!request.url().startsWith(url)) return request.abort()
    const params = new URL(request.url()).searchParams
    const name = broken ? '' : params.get('entry.101') ?? ''
    const country = params.get('entry.202') === 'Portugal'
    const email = params.get('emailAddress') ?? ''
    const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')
    return request.respond({ contentType:'text/html; charset=utf-8', body:`
      <h1>Essai</h1><form action="./formResponse" method="post">
      <div role="listitem"><div role="heading">Adresse e-mail *</div><input type="email" autocomplete="email" required value="${escape(email)}"></div>
      <div role="listitem"><div role="heading">Nom *</div><div data-params='%.@.[555,"Nom",null,0,[[101,null,true]]],"texte"]'>
      <input required data-answer="${escape(name)}"></div></div>
      <div role="listitem" data-params='%.@.[999,"Pays",null,2,[[202,[],true]]]]'>
      <div role="heading">Pays *</div><div role="radio" data-value="Portugal" aria-checked="${country}" onclick="this.setAttribute('aria-checked','true')">Portugal</div></div>
      <button>Envoyer</button></form>
      <script>
        const nameInput = document.querySelector('[data-answer]')
        if (nameInput.dataset.answer) setTimeout(() => { nameInput.value = nameInput.dataset.answer }, 300)
      </script>` })
  })
  const profile = { fields:[{ labels:['Nom'], value:'Léa & Omar + test' }, { labels:['Pays'], value:'Portugal' },
    { labels:['Adresse e-mail'], value:'exemple@example.org' }] }
  const links = [], events = []
  const run = extra => processForm(page, url, profile, { directory, submit:false,
    deliverPrefill:async link => { links.push(link) }, report:event => events.push(event), ...extra }, Date.now())
  assert.match(await run(), /Envoi manuel/)
  assert.equal(await run({ deliverPrefill:async () => 'Disponible dans Finemchi.' }), 'Disponible dans Finemchi.')
  const link = new URL(links[0])
  assert.equal(link.searchParams.get('entry.101'), 'Léa & Omar + test')
  assert.equal(link.searchParams.get('entry.202'), 'Portugal')
  assert.equal(link.searchParams.get('emailAddress'), 'exemple@example.org')
  assert.equal(await page.$eval('input:not([type=email])', input => input.value), 'Léa & Omar + test')
  assert.equal(posts, 0)
  assert.ok(events.includes('prefilled'))
  assert.ok(!events.includes('confirmed'))
  assert.deepEqual(await readdir(directory), [])
  await assert.rejects(run({ submit:true }), /incompatible/)
  broken = true
  await assert.rejects(run(), /ne restitue pas toutes les réponses/)
  assert.equal(links.length, 1)
  broken = false
  await assert.rejects(run({ deliverPrefill:async () => { throw Error('Telegram indisponible') } }), /Telegram indisponible/)
  assert.deepEqual(await readdir(directory), [])
  const marker = createHash('sha256').update('e/prefill-test').digest('hex') + '.json'
  await writeFile(join(directory, marker), JSON.stringify({ status:'confirmé' }))
  assert.match(await run(), /déjà envoyé/)
  assert.equal(links.length, 1)
  assert.equal(posts, 0)
  await page.goto(url)
  await page.$eval('input:not([type=email])', input => {
    input.closest('[data-params]').removeAttribute('data-params')
    input.value = 'Test'
  })
  await assert.rejects(prefilledUrl(page), /pour le champ « Nom »/)
})
