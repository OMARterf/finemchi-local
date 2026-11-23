import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import puppeteer from 'puppeteer'
import { WhatsAppClient } from '../whatsapp-client.js'
import { runBot } from '../bot.js'
import { createLinkJournal } from '../link-journal.js'

test('la reprise rattrape le lien WhatsApp sans relier Telegram ni envoyer le formulaire', async t => {
  const originalDirectory = process.cwd()
  const root = await mkdtemp(join(tmpdir(), 'stages-recovery-'))
  t.after(async () => { process.chdir(originalDirectory); await rm(root, { recursive:true, force:true }) })
  process.chdir(root)
  await mkdir(join(root, 'users', 'alice', '.sessions'), { recursive:true })
  const accountDirectory = join(root, 'users', 'alice')
  const groupId = '123@g.us'
  const formUrl = 'https://docs.google.com/forms/d/e/recovery-test/viewform'
  const period = 'recovery-period'
  const startedAt = Date.now() - 60000
  const profile = {
    groupId, formTitle:'', model:'',
    fields:[
      { labels:['Nom et prénom', 'Nom complet'], value:'Camille Exemple' },
      { labels:['Numéro de téléphone', 'Téléphone', 'N° de téléphone'], value:'0600000000' },
      { labels:['Vous êtes', 'Statut de membre', 'Type de membre'], value:'Ancien membre' },
      { labels:['Année universitaire', 'Année d’études', 'Année d’étude'], value:'4A' },
      { labels:['Université', 'Université d’origine'], value:'UIR' },
      { labels:['Nom'], value:'Exemple' }
    ],
    destination:{ countries:['PT'], continents:['Europe de l’Ouest'], confirmed:true }
  }
  await writeFile(join(accountDirectory, 'profile.json'), JSON.stringify(profile))
  const telegramDirectory = join(root, '.secrets', 'bot-123')
  await mkdir(join(telegramDirectory, 'bindings'), { recursive:true })
  await writeFile(join(root, '.secrets', 'telegram.env'), 'TELEGRAM_BOT_TOKEN=123:local-test-token\n')
  await writeFile(join(telegramDirectory, 'bindings', 'accounts.json'), JSON.stringify({ alice:'456789' }))

  const linkMessage = {
    id:{ _serialized:'true_123@g.us_message-1' }, from:groupId, fromMe:false,
    timestamp:Math.floor(Date.now() / 1000), body:formUrl
  }
  const journal = createLinkJournal(accountDirectory)
  await journal.begin({ period, startedAt, conversationId:groupId, mode:'simulation', resume:false })
  await journal.observe(period, [{ messageId:linkMessage.id._serialized, urls:[formUrl], observedAt:Date.now() }], startedAt + 1000)

  let client
  let pageLoads = 0
  let postCount = 0
  let telegramPrompts = 0
  let finished
  let failAuthentication = false
  const simulated = new Promise(resolve => { finished = resolve })
  const chat = {
    id:{ _serialized:groupId }, name:'Groupe d’essai',
    async fetchMessages() {
      client.emit('message_create', linkMessage)
      return [linkMessage]
    }
  }
  t.mock.method(WhatsAppClient.prototype, 'initialize', async function () {
    client = this
    this.getChatById = async id => id === groupId ? chat : null
    if (failAuthentication) {
      setImmediate(() => this.emit('auth_failure', Error('session expired')))
      return
    }
    setImmediate(() => this.emit('ready'))
  })
  t.mock.method(WhatsAppClient.prototype, 'destroy', async function () {})
  t.mock.method(globalThis, 'fetch', async (input, options = {}) => {
    if (String(input).includes('/getUpdates')) telegramPrompts++
    return new Response(JSON.stringify({ ok:true, result:[] }), { status:200, headers:{ 'content-type':'application/json' } })
  })

  const launch = puppeteer.launch.bind(puppeteer)
  t.mock.method(puppeteer, 'launch', async options => {
    const browser = await launch({ ...options, headless:true, args:[...(options.args ?? []), '--disable-background-networking'] })
    const [page] = await browser.pages()
    const originalOn = page.on.bind(page)
    page.on = (event, handler) => originalOn(event, event === 'request' ? async request => {
      const currentUrl = request.url()
      if (currentUrl === formUrl) {
        pageLoads++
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
  const running = runBot(['--user', 'alice', '--remote'], {
    signal:abort.signal,
    dashboard:{ period, startedAt, resume:true, groupId },
    report(event) {
      if (event === 'simulated') setTimeout(() => { finished(); abort.abort() }, 100)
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
  assert.equal(pageLoads, 1, 'le même lien reçu en direct et dans l’historique ouvre une seule page')
  assert.equal(postCount, 0, 'la reprise reste en simulation')
  assert.equal(telegramPrompts, 0, 'la reprise ne demande pas de nouvelle liaison Telegram')
  assert.equal(state.pending.length, 0)
  assert.equal((await readFile(join(accountDirectory, 'profile.json'), 'utf8')).includes(groupId), true)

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
  assert.equal(telegramPrompts, 0, 'une session WhatsApp expirée ne déclenche aucune demande Telegram')
})
