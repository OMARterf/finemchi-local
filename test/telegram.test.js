import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { askTelegram, linkTelegram, notifyTelegram, setupTelegram, telegramChat } from '../telegram.js'
import { WhatsAppClient, PhoneNumberAuth, askWhatsAppNumber, sendWhatsAppCode, selectWhatsAppGroup } from '../whatsapp-client.js'

test('lie uniquement le chat privé avec le code local puis lui adresse une alerte', async t => {
  const cwd = process.cwd()
  const directory = await mkdtemp(join(tmpdir(), 'telegram-test-'))
  process.chdir(directory)
  t.after(async () => {
    process.chdir(cwd)
    await rm(directory, { recursive: true, force: true })
  })
  let code
  t.mock.method(console, 'log', (format, ...args) => {
    if (format.includes('?start=')) code = args[1]
  })
  const token = '123:test'
  const alertes = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    let result
    switch (url.split('/').pop()) {
      case 'getMe':
        result = { username: 'test_bot' }
        break
      case 'getUpdates':
        assert.ok(code)
        result = [
          { update_id: 1, message: { text: '/start', chat: { type: 'private', id: 111 } } },
          { update_id: 2, message: { text: '/start ' + code, chat: { type: 'group', id: -22 } } },
          { update_id: 3, message: { text: '/start ' + code, chat: { type: 'private', id: 333 } } }
        ]
        break
      case 'sendMessage':
        alertes.push(JSON.parse(options.body))
        break
      default:
        assert.fail('Méthode Telegram inconnue')
    }
    return Response.json({ ok: true, result })
  })
  assert.equal(await telegramChat(token), undefined)
  await linkTelegram(token)
  const chat = await telegramChat(token)
  assert.equal(chat, '333')
  await notifyTelegram(token, chat)
  assert.deepEqual(alertes, [{ chat_id: '333', text: 'Formulaire Google reçu ✅' }])
})

test('la création guidée vérifie et réutilise le token propre au profil', async t => {
  const cwd = process.cwd()
  const directory = await mkdtemp(join(tmpdir(), 'user-add-test-'))
  process.chdir(directory)
  t.after(async () => {
    process.chdir(cwd)
    await rm(directory, { recursive: true, force: true })
  })
  const token = '333:new_test_bot'
  const original = process.env.TELEGRAM_BOT_TOKEN
  process.env.TELEGRAM_BOT_TOKEN = '111:another_profile'
  t.after(() => {
    if (original === undefined) delete process.env.TELEGRAM_BOT_TOKEN
    else process.env.TELEGRAM_BOT_TOKEN = original
  })
  await writeFile('.env', '# Configuration locale\nOTHER_SETTING=conserver\n')
  let code
  t.mock.method(console, 'log', (format, ...args) => {
    if (format.includes('?start=')) code = args[1]
  })
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.endsWith('/bot333:invalid/getMe')) return new Response('', { status: 401 })
    assert.ok(url.includes('/bot' + token + '/'))
    const method = url.split('/').pop()
    calls.push(method)
    const result = method === 'getMe'
      ? { username: 'alice_test_bot' }
      : [{ update_id: 1, message: { chat: { type: 'private', id: 404 }, text: '/start ' + code } }]
    return Response.json({ ok: true, result })
  })
  await assert.rejects(setupTelegram(async () => '333:invalid'), /HTTP 401/)
  assert.doesNotMatch(await readFile('.env', 'utf8'), /TELEGRAM_BOT_TOKEN/)
  assert.deepEqual(await setupTelegram(async () => token), { token, chatId: '404' })
  const config = await readFile('.env', 'utf8')
  assert.ok(config.includes('OTHER_SETTING=conserver'))
  assert.ok(config.includes('TELEGRAM_BOT_TOKEN=' + token))
  assert.deepEqual(await setupTelegram(() => assert.fail('Token déjà enregistré')), { token, chatId: '404' })
  assert.deepEqual(calls, ['getMe', 'getUpdates'])
})

test('la question Telegram attend une réponse privée à la demande courante et redemande un choix invalide', async t => {
  const chat = { id: 333, type: 'private' }
  let prompt = 70
  const prompts = []
  const reply = (id, text, target = prompt, source = chat) => ({
    update_id: id, message: { chat: source, text, reply_to_message: { message_id: target } }
  })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    let result
    if (url.endsWith('/sendMessage')) {
      assert.equal(body.chat_id, '333')
      assert.ok(body.reply_markup.force_reply)
      prompts.push(body.text)
      result = { message_id: ++prompt }
    } else if (prompt === 71) {
      result = [reply(1, '1', 70), reply(2, '1', 71, { ...chat, id: 444 }), reply(3, '9')]
    } else if (prompt === 72) {
      assert.equal(body.offset, 4)
      result = [reply(4, '1', 71), reply(5, '2')]
    } else {
      result = [reply(6, '/passer')]
    }
    return Response.json({ ok: true, result })
  })
  const q = { label: 'Créneau ?', required: true, options: ['Matin', 'Soir'], selected: [] }
  const ask = question => askTelegram('123:test', '333', question, 'Stage', new AbortController().signal)
  assert.equal(await ask(q), 'Soir')
  assert.match(prompts[0], /Créneau \?[\s\S]*2\. Soir/)
  assert.match(prompts[1], /invalide/)
  assert.equal(await ask({ ...q, options: [], required: false }), null)
})

test('le bouton de classement accepte le choix du compte sur le récapitulatif courant', async t => {
  const chat = { type: 'private', id: 333 }
  const clicks = (target, choice) => ({
    callback_query: { id: 'clic', data: 'choice-' + choice, from: { id: 333 }, message: { chat, message_id: target } }
  })
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    if (url.endsWith('/sendMessage')) {
      const buttons = JSON.parse(request.body).reply_markup.inline_keyboard.flat()
      assert.deepEqual(buttons.map(button => button.text), ['OK · Ajouter un pays', 'Terminer'])
      return Response.json({ ok: true, result: { message_id: 22 } })
    }
    const result = url.endsWith('/getUpdates') ? [clicks(21, 0), clicks(22, 1)] : true
    return Response.json({ ok: true, result })
  })
  const q = { label: 'As-tu un autre pays ?', buttons: ['OK · Ajouter un pays', 'Terminer'], options: [], selected: [], required: true }
  assert.equal(await askTelegram('123:test', '333', q, 'Cinquième pays enregistré', AbortSignal.timeout(2000)), 'Terminer')
})

test('WhatsApp Web réutilise la session et passe directement au code Telegram quand une liaison est nécessaire', async t => {
  const prompts = []
  const notices = []
  const chat = { id: 333, type: 'private' }
  let messageId = 100
  let acknowledged
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    const parameters = JSON.parse(body)
    let result
    if (url.endsWith('/sendMessage')) {
      assert.equal(parameters.chat_id, '333')
      if (parameters.reply_markup) {
        prompts.push(parameters)
        result = { message_id: ++messageId }
      } else {
        notices.push(parameters.text)
      }
    } else if (url.endsWith('/answerCallbackQuery')) {
      acknowledged = parameters.callback_query_id
      result = true
    } else {
      assert.ok(url.endsWith('/getUpdates'))
      if (messageId === 101) {
        assert.deepEqual(prompts[0].reply_markup.inline_keyboard, [[{ text: 'Connecter WhatsApp', callback_data: 'connect-whatsapp' }]])
        assert.ok(parameters.allowed_updates.includes('callback_query'))
        const click = (id, sender, target) => ({
          update_id: id,
          callback_query: { id: String(id), data: 'connect-whatsapp', from: { id: sender }, message: { chat, message_id: target } }
        })
        result = [click(1, 555, 101), click(2, 333, 100), click(3, 333, 101)]
      } else {
        const text = { 102: '0612345678', 103: '+212 6 12 34 56 78', 104: '2' }[messageId]
        assert.ok(text)
        result = [{ update_id: messageId, message: { chat, text, reply_to_message: { message_id: messageId } } }]
      }
    }
    return Response.json({ ok: true, result })
  })
  const group = id => ({ isGroup: true, name: 'Stages', id: { _serialized: id + '@g.us' } })
  const expected = group('456')
  const signal = new AbortController().signal
  const ask = (question, title) => askTelegram('123:test', '333', question, title, signal)
  const notify = text => notifyTelegram('123:test', '333', text)
  const auth = new PhoneNumberAuth({}, () => askWhatsAppNumber('alice', ask, signal))
  const session = new WhatsAppClient({ authStrategy: auth })
  let needsAuthentication = false
  session.pupPage = {
    url: () => 'https://web.whatsapp.com/',
    async waitForFunction() { return { jsonValue: async () => ({ need: needsAuthentication }) } },
    async evaluate(_fn, name) {
      assert.notEqual(name, 'onQRChangedEvent')
      return true
    }
  }
  t.mock.method(session, 'setDeviceName', async () => {})
  t.mock.method(session, 'getWWebVersion', async () => '')
  t.mock.method(auth, 'linkInLoginPage', async () => {
    const number = await auth.askNumber()
    assert.equal(acknowledged, '3')
    assert.equal(number, '212612345678')
    session.emit('code', 'ABCD1234')
  })
  t.mock.method(session, 'getChats', async () => [{ isGroup: false }, group('123'), expected])
  t.mock.method(session, 'getChatById', async id => id === '456@g.us' ? expected : undefined)
  let notified
  session.on('code', code => { notified = sendWhatsAppCode(code, 'alice', notify, signal) })
  session.on('pairing_error', error => assert.fail(error.message))

  await session.inject()
  assert.equal(prompts.length, 0)
  needsAuthentication = true
  await session.inject()
  await notified
  assert.match(notices[0], /ABCD1234[\s\S]*Android[\s\S]*iPhone[\s\S]*Appareils connectés[\s\S]*Connecter plutôt avec un numéro de téléphone/)
  assert.match(prompts[2].text, /Numéro invalide/)
  assert.equal(await selectWhatsAppGroup(session, '', ask, signal), expected)
  assert.match(prompts[3].text, /2\. Stages \(456@g.us\)/)
  assert.equal(await selectWhatsAppGroup(session, '456@g.us', () => assert.fail('Groupe déjà enregistré'), signal), expected)
})
