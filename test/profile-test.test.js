import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { normalizeProfileTestConfig, isProfileTestMessage, runProfileTest } from '../profile-test-flow.js'

const config = { groupId: '12345@g.us', inviteUrl: 'https://chat.whatsapp.com/abcdefghijklmnopqrstuv', formUrl: 'https://docs.google.com/forms/d/e/abc/viewform' }

test('valide les liens directs du groupe et du formulaire d’essai', () => {
  assert.deepEqual(normalizeProfileTestConfig(config), config)
  assert.deepEqual(normalizeProfileTestConfig({ ...config, formUrl: config.formUrl + '?usp=dialog' }), config)
  for (const formUrl of ['https://forms.gle/abc', config.formUrl + '?x=1', 'https://evil.test/forms/d/e/abc/viewform']) {
    assert.throws(() => normalizeProfileTestConfig({ ...config, formUrl }))
  }
  assert.throws(() => normalizeProfileTestConfig({ ...config, inviteUrl: 'https://chat.whatsapp.com.evil.test/abcdefghijklmnopqrstuv' }))
})

test('reconnaît uniquement une publication d’essai marquée', () => {
  assert.equal(isProfileTestMessage({ body: 'Essai du profil 123e4567-e89b-42d3-a456-426614174000\n' + config.formUrl }), true)
  assert.equal(isProfileTestMessage({ body: config.formUrl }), false)
})

test('une invitation vers un autre groupe ne provoque aucune publication ni notification', async () => {
  const session = new EventEmitter()
  session.getInviteInfo = async () => ({ id: { _serialized: '999@g.us' } })
  session.sendMessage = () => assert.fail('publication interdite')
  await assert.rejects(runProfileTest({ config, session, emailConfig: { apiKey: 'test', from: 'test@example.org' }, notify: () => assert.fail('notification interdite') }), /invitation ne correspond pas/)
})

test('envoie les réponses vérifiées et permet un nouvel essai isolé', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { default: puppeteer } = await import('puppeteer')
  const directory = await mkdtemp(join(tmpdir(), 'profil-essai-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  page.on('request', req => {
    if (req.url() === config.formUrl) return req.respond({ contentType: 'text/html', body: `<meta charset="utf-8">
      <h1>Essai</h1><form method="post" action="./formResponse">
      <div role="listitem"><div role="heading">Adresse e-mail *</div><input type="email" name="emailAddress" required></div>
      <div role="listitem"><div role="heading">Email *</div><input name="email" required></div>
      <div role="listitem"><div role="heading">Mail *</div><input name="mail" required></div>
      <div role="listitem"><div role="heading">Adresse Gmail *</div><input name="gmail" required></div>
      <button>Envoyer</button></form>` })
    if (req.method() === 'POST') { posts++; return req.respond({ contentType: 'text/html', body: '<div class="vHW8K">Confirmation</div>' }) }
    return req.abort()
  })
  const session = new EventEmitter()
  session.getInviteInfo = async () => ({ id: { _serialized: config.groupId } })
  session.getChatById = async () => ({ id: { _serialized: config.groupId }, isGroup: true })
  session.sendMessage = async (to, body, options) => {
    assert.equal(to, config.groupId)
    assert.equal(options.waitUntilMsgSent, true)
    session.emit('message_create', { fromMe:true, to:'999@g.us', body })
    session.emit('message_create', { fromMe:false, to, body })
    session.emit('message_create', { fromMe:true, to, body:config.formUrl })
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(posts, messages.length)
    session.emit('message_create', { fromMe:true, to, body })
  }
  const messages = []
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(url, 'https://api.resend.com/emails')
    assert.ok(posts > messages.length, 'la confirmation précède l’e-mail')
    messages.push(JSON.parse(request.body))
    return new Response('{}', { status: messages.length === 3 ? 503 : 200 })
  })
  let typed = 0
  const ask = async (question, title) => {
    if (title === 'Essai du profil') return 'J’ai rejoint'
    if (title === 'Résultat de l’essai') return 'Valider les réponses'
    if (question.buttons?.includes('Saisir une autre adresse')) {
      assert.match(question.label, /Adresse de la fiche : old@example.org/)
      return posts === 1 ? 'Confirmer cette adresse' : 'Saisir une autre adresse'
    }
    assert.equal(question.buttons, undefined, 'Telegram doit ouvrir une saisie de texte')
    typed++
    return 'new@example.org'
  }
  const args = { config, accountDirectory: directory, session, page, profile: { fields: [
    { labels: ['Email'], value: 'old@example.org' }, { labels: ['Mail'], ranked: ['other@example.org'] }
  ] }, notify: async () => {}, ask, emailConfig: { apiKey: 'test', from: 'sender@example.org' } }
  assert.equal((await runProfileTest(args)).status, 'validated')
  assert.equal((await runProfileTest(args)).status, 'validated')
  assert.equal(posts, 2)
  assert.equal(typed, 1, 'la deuxième tentative reprend directement la fiche')
  assert.deepEqual(messages.map(message => message.to), [['new@example.org'], ['old@example.org']])
  assert.match(messages[0].text, /Email : new@example.org/)
  assert.match(messages[0].text, /Adresse e-mail : new@example.org/)
  assert.match(messages[0].text, /Mail : new@example.org/)
  assert.match(messages[0].text, /Adresse Gmail : new@example.org/)
  assert.doesNotMatch(messages[0].text, /old@example.org/)
  assert.doesNotMatch(messages[0].text, /other@example.org/)
  assert.deepEqual(await runProfileTest(args), { status: 'email_failed', submitted: true })
  assert.equal(posts, 3)
  assert.equal(session.listenerCount('message_create'), 0)
})

test('refuse une redirection vers un autre formulaire avant le remplissage', async t => {
  const { processForm } = await import('../forms.js')
  let filled = false
  const page = { goto: async () => {}, url: () => 'https://docs.google.com/forms/d/e/other/viewform', $eval: () => { filled = true } }
  await assert.rejects(processForm(page, config.formUrl, {}, { submit: true, directory: '.', expectedFormId: 'e/abc' }, Date.now()), /ne correspond pas/)
  assert.equal(filled, false)
})
