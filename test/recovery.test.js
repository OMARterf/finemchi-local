import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'
import { WhatsAppClient } from '../whatsapp-client.js'
import { runBot } from '../bot.js'
import { createLinkJournal } from '../link-journal.js'

test('la reprise rattrape plusieurs groupes et permet un nouvel ajout par Telegram pendant l’écoute', async t => {
  const originalDirectory = process.cwd()
  const root = await mkdtemp(join(tmpdir(), 'stages-recovery-'))
  t.after(async () => { process.chdir(originalDirectory); await rm(root, { recursive:true, force:true, maxRetries:5 }) })
  process.chdir(root)
  await mkdir(join(root, 'users', 'alice', '.sessions'), { recursive:true })
  const accountDirectory = join(root, 'users', 'alice')
  const groupId = '123@g.us'
  const secondGroup = '124@g.us'
  const addedGroup = '125@g.us'
  const groupIds = [groupId, secondGroup]
  const formUrl = 'https://docs.google.com/forms/d/e/recovery-test/viewform'
  const secondUrl = 'https://docs.google.com/forms/d/e/recovery-test-2/viewform'
  const addedUrl = 'https://docs.google.com/forms/d/e/recovery-test-3/viewform'
  const period = 'recovery-period'
  const startedAt = Date.now() - 60000
  const profile = {
    groupId, formTitle:'', model:'',
    fields:[
      { labels:['Prénom'], value:'Alice' },
      { labels:['Email'], value:'alice@example.org' },
      { labels:['Numéro de téléphone', 'Téléphone', 'N° de téléphone'], value:'0600000000' },
      { labels:['Vous êtes', 'Statut de membre', 'Type de membre'], value:'Ancien membre' },
      { labels:['Année universitaire', 'Année d’études', 'Année d’étude'], value:'4A' },
      { labels:['Université', 'Université d’origine'], value:'UIR' },
      { labels:['Nom'], value:'Exemple' }
    ],
    destination:{ countries:['PT'], continents:['Europe de l’Ouest'], confirmed:true }
  }
  await writeFile(join(accountDirectory, 'profile.json'), JSON.stringify({ ...profile, groupIds }))
  const telegramDirectory = join(root, '.secrets', 'bot-123')
  await mkdir(join(telegramDirectory, 'bindings'), { recursive:true })
  await writeFile(join(root, '.secrets', 'telegram.env'), 'TELEGRAM_BOT_TOKEN=123:local-test-token\n')
  await writeFile(join(telegramDirectory, 'bindings', 'accounts.json'), JSON.stringify({ alice:'456789' }))

  const linkMessage = {
    id:{ _serialized:'true_123@g.us_message-1' }, from:groupId, fromMe:false,
    timestamp:Math.floor(Date.now() / 1000), body:formUrl
  }
  const secondMessage = { ...linkMessage, id:{ _serialized:'message-2' }, from:secondGroup, body:secondUrl }
  const unrelated = { ...linkMessage, id:{ _serialized:'unrelated' }, from:'300@g.us', body:formUrl }
  const testPublication = { ...linkMessage, id:{ _serialized:'publication-essai' }, from:secondGroup,
    body:'Essai du profil 123e4567-e89b-42d3-a456-426614174000\n' + formUrl }
  const journal = createLinkJournal(accountDirectory)
  await journal.begin({ period, startedAt, conversationId:groupId, conversationIds:groupIds, mode:'simulation', resume:false })
  await journal.observe(period, [{ messageId:linkMessage.id._serialized, urls:[formUrl], observedAt:Date.now() }], startedAt + 1000)

  let client
  const pageLoads = []
  let simulationCount = 0
  let postCount = 0
  const telegramPrompts = []
  const updates = []
  const privateChat = { id:456789, type:'private' }
  const pushUpdate = update => updates.push({ update_id:updates.length + 1, ...update })
  let finished
  let failAuthentication = false
  const simulated = new Promise(resolve => { finished = resolve })
  const chat = {
    id:{ _serialized:groupId }, name:'Groupe d’essai',
    async fetchMessages() {
      client.emit('message_create', linkMessage)
      client.emit('message_create', unrelated)
      return [linkMessage]
    }
  }
  const otherChat = { id:{ _serialized:secondGroup }, name:'Deuxième groupe', async fetchMessages() {
    return [secondMessage, testPublication, unrelated]
  } }
  const thirdChat = { id:{ _serialized:addedGroup }, name:'Troisième groupe', async fetchMessages() {
    return [{ ...linkMessage, from:addedGroup, id:{ _serialized:'ancien-lien' }, timestamp:linkMessage.timestamp - 30 },
      { ...linkMessage, from:addedGroup, id:{ _serialized:'nouveau-lien' }, timestamp:Math.floor(Date.now() / 1000), body:addedUrl }]
  } }
  t.mock.method(WhatsAppClient.prototype, 'initialize', async function () {
    client = this
    this.getChatById = async id => [chat, otherChat, thirdChat].find(item => item.id._serialized === id)
    this.getChats = async () => [chat, otherChat, thirdChat]
    if (failAuthentication) {
      setImmediate(() => this.emit('auth_failure', Error('session expired')))
      return
    }
    setImmediate(() => this.emit('ready'))
  })
  t.mock.method(WhatsAppClient.prototype, 'destroy', async function () {})
  let startupNotices = 0
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    const url = String(input)
    const args = JSON.parse(options.body)
    if (url.endsWith('/getUpdates')) {
      await delay(15)
      return Response.json({ ok:true, result:updates.filter(({ update_id }) => update_id >= (args.offset ?? 1)) })
    }
    if (url.endsWith('/answerCallbackQuery')) return Response.json({ ok:true, result:true })
    assert.ok(url.endsWith('/sendMessage'))
    const { text, reply_markup:markup } = args
    if (markup) telegramPrompts.push(text)
    if (text.startsWith('Surveillance WhatsApp active')) {
      assert.match(text, /Mode : simulation\. Aucune réponse ne sera envoyée\.[\s\S]*\/ajoutergroupe/)
      if (!startupNotices++) {
        const command = { chat:privateChat, from:{ id:privateChat.id }, date:Math.floor(Date.now() / 1000), text:'/ajoutergroupe' }
        pushUpdate({ message:{ ...command, from:{ id:1 } } })
        pushUpdate({ message:{ ...command, date:command.date - 300 } })
        pushUpdate({ message:command })
      }
    }
    if (text.includes('Quel groupe veux-tu ajouter')) {
      pushUpdate({ message:{ chat:privateChat, reply_to_message:{ message_id:10 }, text:'Troisième groupe' } })
      return Response.json({ ok:true, result:{ message_id:10 } })
    }
    if (text.includes('Sélectionne « Oui »')) {
      pushUpdate({ callback_query:{ id:'choix', from:{ id:privateChat.id }, message:{ chat:privateChat, message_id:11 }, data:'choice-0' } })
      return Response.json({ ok:true, result:{ message_id:11 } })
    }
    return Response.json({ ok:true, result:{ message_id:12 } })
  })

  const launch = puppeteer.launch.bind(puppeteer)
  t.mock.method(puppeteer, 'launch', async options => {
    const browser = await launch({ ...options, headless:true, args:[...(options.args ?? []), '--disable-background-networking'] })
    const [page] = await browser.pages()
    const originalOn = page.on.bind(page)
    page.on = (event, handler) => originalOn(event, event === 'request' ? async request => {
      const currentUrl = request.url()
      if ([formUrl, secondUrl, addedUrl].includes(currentUrl)) {
        pageLoads.push(currentUrl)
        return request.respond({ contentType:'text/html; charset=utf-8', body:
          '<html><h1>Stages été</h1><form method="post" action="./formResponse">' +
          '<div role="listitem"><div role="heading">Nom *</div><input name="nom" required></div>' +
          '<button>Envoyer</button></form></html>' })
      }
      if (request.method() === 'POST') postCount++
      return handler(request)
    } : handler)
    return browser
  })

  const abort = new AbortController()
  let liveSelection
  const running = runBot(['--user', 'alice', '--remote'], {
    signal:abort.signal,
    dashboard:{ period, startedAt, resume:true, groupId, groupIds },
    report(event, value) {
      if (event === 'groupsChanged') liveSelection = value
      if (event === 'simulated' && ++simulationCount === 3) setTimeout(() => { finished(); abort.abort() }, 100)
    }
  })
  const timeout = setTimeout(() => abort.abort(), 20000)
  let failTimer
  try {
    await Promise.race([simulated, new Promise((_, reject) => { failTimer = setTimeout(() => reject(Error('simulation not completed')), 25000) })])
    clearTimeout(failTimer)
    await running
    clearTimeout(timeout)
  } finally {
    abort.abort()
    clearTimeout(failTimer)
    clearTimeout(timeout)
  }
  const state = await journal.snapshot(period)
  assert.deepEqual(pageLoads.sort(), [secondUrl, formUrl, addedUrl].sort(), 'seuls les liens admissibles de chaque groupe sont ouverts')
  assert.equal(postCount, 0, 'la reprise reste en simulation')
  assert.equal(telegramPrompts.length, 2, 'seul l’ajout du groupe demande des réponses sur Telegram')
  assert.equal(startupNotices, 2, 'la confirmation de l’ajout affiche la liste mise à jour')
  assert.equal(state.pending.length, 0)
  assert.deepEqual(Object.keys(state.checkpoints), [...groupIds, addedGroup])
  assert.deepEqual(liveSelection, [...groupIds, addedGroup])
  assert.ok(state.conversationStarts[addedGroup] > startedAt)
  assert.deepEqual(JSON.parse(await readFile(join(accountDirectory, 'profile.json'), 'utf8')).groupIds, liveSelection)

  failAuthentication = true
  const secondAccount = join(root, 'users', 'bob')
  await mkdir(join(secondAccount, '.sessions'), { recursive:true })
  await writeFile(join(secondAccount, 'profile.json'), JSON.stringify(profile))
  await writeFile(join(telegramDirectory, 'bindings', 'accounts.json'), JSON.stringify({ alice:'456789', bob:'456788' }))
  await createLinkJournal(secondAccount).begin({ period:'expired-period', startedAt, conversationId:groupId, mode:'simulation', resume:false })
  const incidents = []
  await assert.rejects(runBot(['--user', 'bob', '--remote'], {
    dashboard:{ period:'expired-period', startedAt, resume:true, groupId },
    report(event, detail) { incidents.push({ event, detail }) }
  }), /session expired|WhatsApp|connexion/i)
  assert.ok(incidents.some(item => item.event === 'intervention'))
  assert.equal(telegramPrompts.length, 2, 'une session WhatsApp expirée ne déclenche aucune nouvelle demande Telegram')
})
