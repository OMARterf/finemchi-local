import test from 'node:test'
import assert from 'node:assert/strict'
import whatsapp from 'whatsapp-web.js'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { askTelegram, linkTelegram, listenForMasterCommands, listenForProfileCommands, notifyTelegram, notifyTelegramMaster, sharedTelegram, telegramChat } from '../telegram.js'
import { boundChat } from '../telegram-inbox.js'
import { validate } from '../profile.js'
import { linksFromMessage } from '../messages.js'
import { WhatsAppClient, PhoneNumberAuth, askWhatsAppNumber, sendWhatsAppCode, selectWhatsAppChat } from '../whatsapp-client.js'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(),'shared-bot-'))
  t.after(() => rm(root,{recursive:true,force:true}))
  await mkdir(join(root,'.secrets'))
  await writeFile(join(root,'.secrets/telegram.env'),'TELEGRAM_BOT_TOKEN=123:test')
  return sharedTelegram(root, 'alice')
}

test('sélection par nom, confirmation et liste des discussions du numéro connecté', async () => {
  const chat = (id, name) => ({ id:{ _serialized:id }, name })
  const team = chat('123@g.us', 'Équipe — Été'), other = chat('456@g.us', 'Équipe Été 2026')
  const alice = chat('777@lid', 'Alice'), bob = chat('212600000000@c.us', 'Bob')
  const session = { getChats:async () => [team, other, alice, bob, chat('status@broadcast', 'Statut')] }
  const signal = new AbortController().signal
  for (const [query, decision, index, expected] of [
    [' EQUIPE ete ', 'Oui', null, team], ['2026', 'Oui', null, other],
    ['alice', 'Non', 3, bob], ['équipe', null, 2, alice], ['absente', null, 1, other]
  ]) {
    const steps = []
    const chosen = await selectWhatsAppChat(session, undefined, async question => {
      if (question.buttons) {
        steps.push('confirmation')
        assert.deepEqual(question.buttons, ['Oui', 'Non'])
        return decision
      }
      if (question.returnIndex) {
        steps.push('liste')
        assert.deepEqual(question.options, ['Groupe · Équipe — Été', 'Groupe · Équipe Été 2026', 'Conversation · Alice', 'Conversation · Bob'])
        return index
      }
      steps.push('nom')
      return query
    }, signal, { byName:true })
    assert.equal(chosen, expected)
    assert.deepEqual(steps, ['nom', ...(decision ? ['confirmation'] : []), ...(index == null ? [] : ['liste'])])
  }
  for (const target of [alice, bob]) {
    const profile = validate({ groupId:target.id._serialized, fields:[{labels:['Nom'],value:'Test'}] })
    const body = 'https://forms.gle/exemple'
    for (const message of [{from:profile.groupId}, {fromMe:true,to:profile.groupId}]) {
      assert.deepEqual(linksFromMessage({ ...message, timestamp:1, body }, profile, 1000), [body])
    }
    assert.deepEqual(linksFromMessage({ from:team.id._serialized, timestamp:1, body }, profile, 1000), [])
  }
})

test('Finemchi propose directement les discussions et respecte une annulation', async () => {
  const group = { id:{ _serialized:'123@g.us' }, name:'Stages' }
  const person = { id:{ _serialized:'777@lid' }, name:'Alice' }
  const session = { getChats:async () => [group, person] }
  let questions = 0
  const selected = await selectWhatsAppChat(session, undefined, async question => {
    questions++
    assert.equal(question.type, 'whatsapp-chat')
    assert.deepEqual(question.options, ['Groupe · Stages'])
    return null
  }, new AbortController().signal, { byName:true, groupsOnly:true, finemchi:true })
  assert.equal(selected, null)
  assert.equal(questions, 1)
})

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
  const token = await fixture(t)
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
  assert.deepEqual(alertes, [{ chat_id: '333', text: 'Nouveau formulaire Google détecté sur WhatsApp.' }])
})

test('le compte maître reçoit seulement les états récents de son chat privé et déduplique les alertes', async t => {
  const bot = await fixture(t)
  const root = dirname(dirname(bot.directory))
  await writeFile(join(root, '.secrets/telegram.env'), 'TELEGRAM_BOT_TOKEN=123:test\r\nTELEGRAM_MASTER_CHAT_ID=777\r\n')
  const master = await sharedTelegram(root, 'alice')
  assert.equal(master.masterChatId, '777')
  const date = Math.floor(Date.now() / 1000)
  const msg = (chat, from, text, id, offset = 0, type = 'private') => ({
    update_id: id,
    message: { chat:{ id:chat, type }, from:{ id:from }, date:date + offset, text }
  })
  const updates = [
    msg(777, 778, '/etat', 1), msg(778, 778, '/etat', 2), msg(777, 777, '/etat', 3, -300),
    msg(777, 777, '/etat', 4), msg(777, 777, '/etat alice', 5), msg(777, 777, '/etat inconnu', 6),
    msg(778, 778, '/monid', 7), msg(777, 777, '/etat', 8, 300),
    msg(777, 777, '/etat', 9, 0, 'group')
  ]
  const replies = []
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    if (url.endsWith('/sendMessage')) {
      replies.push(JSON.parse(body))
      return Response.json({ ok:true, result:{} })
    }
    if (updates.length) return Response.json({ ok:true, result:updates.splice(0) })
    stop.abort()
    return Response.json({ ok:true, result:[] })
  })
  const stop = new AbortController()
  await assert.rejects(listenForMasterCommands(master, stop.signal, async () =>
    [{ account:'alice', status:'Écoute active', details:'Simulation' }]), { name:'AbortError' })
  assert.equal(replies.length, 4)
  assert.equal(replies[0].chat_id, '777')
  assert.match(replies[0].text, /alice · Écoute active · Simulation/)
  assert.match(replies[1].text, /alice · Écoute active/)
  assert.equal(replies[2].text, 'Profil inconnu.')
  assert.equal(replies[3].text, 'Identifiant de cette discussion privée : 778')

  const sent = []
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    sent.push(JSON.parse(body))
    return Response.json({ ok:true, result:{} })
  })
  await notifyTelegramMaster(master, 'Profil alice interrompu.', 'alice:incident-1')
  await notifyTelegramMaster(master, 'Profil alice interrompu.', 'alice:incident-1')
  assert.equal(sent.length, 1)
})

test('le bot donne son identifiant privé à l’opérateur avant la configuration du compte maître', async t => {
  const bot = await fixture(t)
  const stop = new AbortController()
  const replies = []
  const chat = { id:777, type:'private' }
  const updates = ['/monid', '/etat'].map((text, update_id) => ({
    update_id, message: { chat, text, from:{ id:chat.id }, date:Math.floor(Date.now() / 1000) }
  }))
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    if (url.endsWith('/sendMessage')) replies.push(JSON.parse(body))
    else if (updates.length) return Response.json({ ok:true, result:updates.splice(0) })
    else stop.abort()
    return Response.json({ ok:true, result:[] })
  })
  await assert.rejects(listenForMasterCommands(bot, stop.signal, () => assert.fail('Demande d’état non autorisée')), { name:'AbortError' })
  assert.deepEqual(replies, [{ chat_id:'777', text:'Identifiant de cette discussion privée : 777' }])
})

test('un lot simultané est distribué aux bons comptes avec un seul lecteur', async t => {
  const alice = await fixture(t), bob = {...alice,account:'bob'}
  const prompts = new Set()
  let readers = 0, maxReaders = 0
  t.mock.method(globalThis,'fetch', async (url, {body}) => {
    const data = JSON.parse(body)
    if (url.endsWith('/sendMessage')) {
      prompts.add(data.chat_id)
      return Response.json({ok:true,result:{message_id:10}})
    }
    readers++
    maxReaders = Math.max(readers,maxReaders)
    await new Promise(resolve => setTimeout(resolve, 30))
    const result = prompts.size !== 2 || data.offset ? [] : ['222','111'].map((chat,i) => ({
      update_id:i+1, message:{chat:{type:'private',id:Number(chat)},reply_to_message:{message_id:10},text:'choix '+chat}
    }))
    readers--
    return Response.json({ok:true,result})
  })
  const q = {label:'Choix',options:[],selected:[],required:true}
  const signal = AbortSignal.timeout(5000)
  assert.deepEqual(await Promise.all([askTelegram(alice,'111',q,'Stage',signal),askTelegram(bob,'222',q,'Stage',signal)]),
    ['choix 111','choix 222'])
  assert.equal(maxReaders,1)
  await boundChat(alice, '111')
  await assert.rejects(boundChat(bob, '111'), /déjà liée/)
})

test('chaque discussion ne peut démarrer que son propre profil', async t => {
  const bot = await fixture(t)
  await boundChat(bot, '333')
  await assert.rejects(boundChat({ ...bot, account:'perso' }, '333'), /déjà liée/)
  await boundChat({ ...bot, account:'perso' }, '555')
  await assert.rejects(boundChat(bot, '444'), /profil est déjà lié/)
  const date = Math.floor(Date.now() / 1000)
  const message = (id, text, extra) => ({ chat:{ type:'private', id }, from:{ id }, date, text, ...extra })
  const messages = [
    message(444, '/connecter autre'), message(333, '/connecter ancien', { date:date-300 }),
    message(333, '/connecter groupe', { chat:{ type:'group', id:333 } }),
    message(333, '/connecter intrus', { from:{ id:444 } }), message(333, '/connecter alice --submit'),
    message(444, '/essai'), message(333, '/essai', { from:{ id:444 } }),
    message(333, '/essai', { chat:{ type:'group', id:333 } }), message(333, '/essai', { date:date+300 }),
    message(333, '/finemchi'), message(333, '/profil'), message(333, '/ajoutergroupe'), message(444, '/finemchi'),
    message(333, '/finemchi', { chat:{ type:'group', id:333 } }),
    message(333, '/connecter'), message(333, '/connecter perso'), message(333, '/essai'), message(555, '/connecter')
  ]
  const replies = [], started = [], tested = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/sendMessage')) {
      replies.push(JSON.parse(options.body))
      return Response.json({ ok:true, result:{} })
    }
    assert.ok(url.endsWith('/getUpdates'))
    return Response.json({ ok:true, result:messages.map((message, i) => ({ update_id:i+1, message })) })
  })
  const stop = new AbortController()
  await assert.rejects(listenForProfileCommands(bot, stop.signal, async id => {
    started.push(id)
    if (id === 'perso') stop.abort()
  }, async id => { tested.push(id) }, undefined, 'https://finemchi.example.test/'), {name:'AbortError'})
  assert.deepEqual(started, ['alice', 'perso'])
  assert.deepEqual(tested, [])
  assert.equal(replies.length, 7)
  assert.equal(replies[0].chat_id, '333')
  assert.match(replies[0].text, /envoie \/connecter/)
  assert.equal(replies.filter(reply => reply.reply_markup).length, 4)
  assert.deepEqual(replies.find(reply => reply.reply_markup), {
    chat_id:'333', text:'Ouvre ton espace Finemchi.',
    reply_markup:{ inline_keyboard:[[{ text:'Ouvrir Finemchi', web_app:{ url:'https://finemchi.example.test/' } }]] }
  })
  assert.match(replies.find(reply => reply.chat_id === '444').text, /Associe d’abord ton profil/)
})

test('la question Telegram attend une réponse privée à la demande courante et redemande un choix invalide', async t => {
  const token = await fixture(t)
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
    } else if (prompt === 73) {
      result = [reply(6, '/passer')]
    } else {
      result = [reply(7, 'passer')]
    }
    return Response.json({ ok: true, result })
  })
  const q = { label: 'Créneau ?', required: true, options: ['Matin', 'Soir'], selected: [] }
  const ask = question => askTelegram(token, '333', question, 'Stage', new AbortController().signal)
  assert.equal(await ask(q), 'Soir')
  assert.equal(prompts[0], 'Stage\n\nCréneau ?\n\n1. Matin\n2. Soir\n\nRéponds à ce message avec le numéro de ton choix.')
  assert.match(prompts[1], /Choix invalide[\s\S]*Créneau \?\n\n1\. Matin\n2\. Soir/)
  assert.equal(await ask({ ...q, options: [], required: false }), null)
  assert.equal(await ask({
    label:'Quel est ton premier choix de pays ?\nTape « continent » ou « passer ».',
    options:[], selected:[], required:false, showSkipHint:false
  }), 'passer')
  assert.doesNotMatch(prompts.at(-1), /\/passer/)
})

test('un non écrit en réponse à la proposition ouvre la liste sur Telegram', async t => {
  const bot = await fixture(t)
  const first = { id:{ _serialized:'123@g.us' }, name:'Gardes' }
  const other = { id:{ _serialized:'321@lid' }, name:'Contact' }
  const prompts = []
  const chat = { id:333, type:'private' }
  t.mock.method(globalThis, 'fetch', async (url, {body}) => {
    if (url.endsWith('/sendMessage')) {
      prompts.push(JSON.parse(body))
      return Response.json({ ok:true, result:{message_id:prompts.length} })
    }
    const id = prompts.length
    const result = [{ update_id:id*10, message:{chat, text:['gardes',' NON ','2'][id-1], reply_to_message:{message_id:id}} }]
    if (id === 2) result.unshift({update_id:19, message:{chat, text:'Oui', reply_to_message:{message_id:1}}})
    return Response.json({ ok:true, result })
  })
  const signal = AbortSignal.timeout(5000)
  const ask = (question, title) => askTelegram(bot, '333', question, title, signal)
  assert.equal(await selectWhatsAppChat({getChats:async () => [first, other]}, '', ask, signal, {byName:true}), other)
  assert.match(prompts[2].text, /2\. Conversation · Contact/)
})

test('le bouton de classement accepte le choix du compte sur le récapitulatif courant', async t => {
  const token = await fixture(t)
  const chat = { type: 'private', id: 333 }
  const clicks = (target, choice) => ({
    update_id:target, callback_query: { id: 'clic', data: 'choice-' + choice, from: { id: 333 }, message: { chat, message_id: target } }
  })
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    if (url.endsWith('/sendMessage')) {
      const buttons = JSON.parse(request.body).reply_markup.inline_keyboard.flat()
      assert.deepEqual(buttons.map(button => button.text), ['Confirmer', 'Ajouter un pays', 'Recommencer'])
      return Response.json({ ok: true, result: { message_id: 22 } })
    }
    const result = url.endsWith('/getUpdates') ? [clicks(21, 0), clicks(22, 1)] : true
    return Response.json({ ok: true, result })
  })
  const q = { label: 'Ton classement enregistré', buttons: ['Confirmer', 'Ajouter un pays', 'Recommencer'], options: [], selected: [], required: true }
  assert.equal(await askTelegram(token, '333', q, 'Classement des pays', AbortSignal.timeout(2000)), 'Ajouter un pays')
})

test('WhatsApp Web réutilise la session et passe directement au code Telegram quand une liaison est nécessaire', async t => {
  const token = await fixture(t)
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
  const ask = (question, title) => askTelegram(token, '333', question, title, signal)
  const notify = text => notifyTelegram(token, '333', text)
  t.mock.method(whatsapp.Client.prototype, 'inject', async () => {})
  function createSession(screen) {
    const auth = new PhoneNumberAuth({}, () => askWhatsAppNumber('alice', ask, signal), signal)
    const client = new WhatsAppClient({ authStrategy: auth })
    client.pupPage = {
      async waitForFunction() { return { jsonValue: async () => screen } },
      async waitForSelector() {}
    }
    t.mock.method(auth, 'linkInLoginPage', async () => {
      const number = await auth.askNumber()
      assert.equal(acknowledged, '3')
      assert.equal(number, '212612345678')
      client.emit('code', 'ABCD1234')
    })
    client.on('pairing_error', error => assert.fail(error.message))
    return client
  }
  const session = createSession('login')
  t.mock.method(session, 'getChats', async () => [{ isGroup: false }, group('123'), expected])
  t.mock.method(session, 'getChatById', async id => id === '456@g.us' ? expected : undefined)
  let notified
  session.on('code', code => { notified = sendWhatsAppCode(code, 'alice', notify, signal) })
  await createSession('connected').inject()
  assert.equal(prompts.length, 0)
  await session.inject()
  await notified
  assert.equal(notices.length, 2)
  assert.match(notices[0], /ABCD1234[\s\S]*Android[\s\S]*iPhone[\s\S]*Appareils connectés[\s\S]*Connecter plutôt avec un numéro de téléphone/)
  assert.equal(notices[1], 'ABCD1234')
  assert.match(prompts[2].text, /Numéro invalide/)
  assert.equal(await selectWhatsAppChat(session, '', ask, signal), expected)
  assert.match(prompts[3].text, /2\. Groupe · Stages \(456@g.us\)/)
  assert.equal(await selectWhatsAppChat(session, '456@g.us', () => assert.fail('Groupe déjà enregistré'), signal), expected)
})

test('sans Finemchi, la commande essai conserve le parcours Telegram', async t => {
  const bot = await fixture(t)
  await boundChat(bot, '333')
  const stop = new AbortController()
  let tested
  const date = Math.floor(Date.now() / 1000)
  t.mock.method(globalThis, 'fetch', async url => {
    assert.ok(url.endsWith('/getUpdates'))
    return Response.json({ ok:true, result:[{ update_id:1, message:{ chat:{ type:'private', id:333 }, from:{ id:333 }, date, text:'/essai' } }] })
  })
  await assert.rejects(listenForProfileCommands(bot, stop.signal, async () => {}, async id => {
    tested = id
    stop.abort()
  }), { name:'AbortError' })
  assert.equal(tested, 'alice')
})
