import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdtemp, mkdir, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { EventEmitter } from 'node:events'
import puppeteer from 'puppeteer'
import whatsapp from 'whatsapp-web.js'
import { PhoneNumberAuth, WhatsAppClient } from '../whatsapp-client.js'
import { createAdmin } from '../admin.js'
import { lockAccount } from '../account-lock.js'
import { runBot } from '../bot.js'

test('le dashboard supprime un profil confirmé et libère ses liaisons Telegram', { timeout:30000 }, async t => {
  const root = process.cwd(), temp = await mkdtemp(join(tmpdir(), 'dashboard-suppression-'))
  const admin = createAdmin()
  let browser
  t.after(async () => {
    await browser?.close()
    await admin.close()
    process.chdir(root)
    await rm(temp, { recursive:true, force:true, maxRetries:5 })
  })
  process.chdir(temp)
  const bindings = '.secrets/bot-123/bindings/accounts.json'
  await mkdir('.secrets/bot-123/bindings', { recursive:true })
  await writeFile(bindings, '{"@main":"333","alice":"444","bob":"555"}')
  await mkdir('users/alice/.sessions', { recursive:true })
  await mkdir('users/bob', { recursive:true })
  await writeFile('profile.json', '{}')
  await writeFile('users/alice/.sessions/session.txt', 'session de test')
  await writeFile('users/bob/profile.json', '{}')
  await new Promise(resolve => admin.server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + admin.server.address().port
  const removeRequest = (id, origin = base) => fetch(base + '/api/accounts/' + id + '/delete', {
    method:'POST', headers:{ Origin:origin, 'X-Admin-Action':'1' }
  })
  assert.equal((await removeRequest('alice', 'http://example.test')).status, 403)
  assert.equal((await removeRequest('@main')).status, 400)
  const release = await lockAccount('users/alice')
  try { assert.equal((await removeRequest('alice')).status, 409) }
  finally { await release() }

  browser = await puppeteer.launch({ channel:'chrome', headless:true })
  const page = await browser.newPage()
  await page.goto(base)
  const remove = '[aria-label="Supprimer · alice"]'
  await page.waitForSelector(remove + ':enabled')
  assert.equal(await page.$('[aria-label="Supprimer · Compte principal"]'), null)
  async function respond(accept) {
    const handled = new Promise(resolve => page.once('dialog', dialog => {
      resolve((accept ? dialog.accept() : dialog.dismiss()).then(() => dialog.message()))
    }))
    const [message] = await Promise.all([handled, page.click(remove)])
    assert.match(message, /alice.*[\s\S]*liaison Telegram/)
  }
  await respond(false)
  await access('users/alice/.sessions/session.txt')
  await respond(true)
  await page.waitForSelector(remove, { hidden:true })
  assert.match(await page.$eval('#notice', note => note.textContent), /alice supprimé/)
  assert.deepEqual(await readdir('users'), ['bob'])
  assert.deepEqual(JSON.parse(await readFile(bindings, 'utf8')), { '@main':'333', bob:'555' })
  await access('profile.json')
  await access('users/bob/profile.json')
})

test('le worker personnel remet le code au chat propriétaire puis actualise le dashboard', async t => {
  const root = process.cwd(), temp = await mkdtemp(join(tmpdir(), 'dashboard-perso-'))
  const stop = new AbortController()
  try {
    process.chdir(temp)
    await mkdir('.secrets/bot-123/bindings', { recursive:true })
    await writeFile('.secrets/telegram.env', 'TELEGRAM_BOT_TOKEN=123:test')
    await writeFile('.secrets/bot-123/bindings/accounts.json', '{"@main":"333"}')
    await writeFile('profile.json', '{"fields":[{"labels":["Nom"],"value":"Exemple"}]}')
    const browser = new EventEmitter(), page = new EventEmitter()
    browser.pages = () => [page]
    browser.close = async () => browser.emit('disconnected')
    Object.assign(page, { evaluateOnNewDocument() {}, setRequestInterception() {}, setContent() {} })
    t.mock.method(puppeteer, 'launch', async () => browser)
    t.mock.method(WhatsAppClient.prototype, 'destroy', async () => {})
    t.mock.method(WhatsAppClient.prototype, 'initialize', async function () {
      assert.equal(this.options.puppeteer.headless, false)
      assert.ok(this.authStrategy instanceof PhoneNumberAuth)
      assert.equal(await this.authStrategy.askNumber(), '212600000001')
      this.emit('code', 'ABCD1234')
    })
    const sent = [], events = []
    let updateId = 0
    const chat = { id:333, type:'private' }
    t.mock.method(globalThis, 'fetch', async (url, {body}) => {
      let result = {}
      if (url.endsWith('/sendMessage')) {
        const message = JSON.parse(body)
        assert.equal(message.chat_id, '333')
        sent.push(message.text)
        result = { message_id:sent.length }
      } else if (url.endsWith('/getUpdates')) {
        const id = sent.length
        const message = { chat, message_id:id }
        const button = id === 1 ? 'choice-0' : id === 3 ? 'connect-whatsapp' : undefined
        result = [button
          ? { update_id:++updateId, callback_query:{ from:{id:333}, message, data:button, id:'ok' } }
          : { update_id:++updateId, message:{chat, reply_to_message:message, text:'+212600000001'} }]
      }
      return Response.json({ ok:true, result })
    })
    await runBot(['--remote','--choose-filling'], { showWhatsApp:true, signal:AbortSignal.any([stop.signal, AbortSignal.timeout(8000)]),
      report(event, value) {
        events.push([event, value])
        if (event === 'codeSent') stop.abort()
      }
    })
    assert.match(sent[0], /Mode de remplissage · Simulation/)
    assert.match(sent[1], /Mode : Simulation\nRemplissage : Manuel/)
    assert.match(sent.at(-2), /ABCD1234[\s\S]*Appareils connectés/)
    assert.equal(sent.at(-1), 'ABCD1234')
    assert.ok(events.some(([event, value]) => event === 'fillingSelected' && value === 'manual'))
    assert.ok(events.some(([event]) => event === 'codeSent'))
    assert.doesNotMatch(JSON.stringify(events), /ABCD1234|212600000001/)
  } finally {
    stop.abort()
    process.chdir(root)
    await rm(temp, { recursive:true, force:true, maxRetries:5 })
  }
})

test('une iframe fermée pendant l’enregistrement des événements ne bloque pas l’écoute si la page principale est prête', async t => {
  t.mock.method(whatsapp.Client.prototype, 'attachEventListeners', async function () {
    await this.pupPage.exposeFunction('onReaction', () => {})
    await this.pupPage.exposeFunction('onAddMessageEvent', () => {})
  })
  const client = new WhatsAppClient()
  const registered = []
  const failures = []
  const closedFrame = Error('Protocol error (Runtime.addBinding): Target closed')
  let available = true
  const expose = async name => {
    registered.push(name)
    if (name === 'onReaction') throw closedFrame
  }
  client.pupPage = { exposeFunction: expose, evaluate: async () => available }
  client.on('startup_error', error => failures.push(error))
  await client.attachEventListeners()
  assert.deepEqual(registered, ['onReaction', 'onAddMessageEvent'])
  assert.deepEqual(failures, [])
  assert.equal(client.pupPage.exposeFunction, expose)

  available = false
  await assert.rejects(client.attachEventListeners(), closedFrame)
  assert.deepEqual(failures, [closedFrame])
  assert.equal(client.pupPage.exposeFunction, expose)
})

test('liaison visible du dashboard depuis le QR, le code, la saisie ou une session connectée', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:process.platform !== 'win32' })
  t.after(() => browser.close())
  const inject = t.mock.method(whatsapp.Client.prototype, 'inject', async () => {})
  const form = '<input data-testid="phone-number-input" value="+212"><button>Suivant</button>'
  for (const html of [
    '<button>Se connecter avec un numéro de téléphone</button>',
    '<div data-link-code>Ancienne liaison</div><button data-testid="link_device_phone_code_edit_number_link">Changer de numéro</button>',
    form,
    '<div id="pane-side"></div>'
  ]) {
    const page = await browser.newPage()
    await page.setRequestInterception(true)
    page.on('request', req => req.respond({ contentType:'text/html; charset=utf-8', body:html }))
    await page.goto('https://web.whatsapp.com/')
    let reply, asked
    const requested = new Promise(resolve => { asked = resolve })
    const answer = new Promise(resolve => { reply = resolve })
    const askNumber = t.mock.fn(() => { asked(); return answer })
    const diagnostics = []
    const strategy = new PhoneNumberAuth({}, askNumber, AbortSignal.timeout(8000), line => diagnostics.push(line))
    const session = new WhatsAppClient({ authStrategy:strategy })
    session.pupPage = page
    const notice = t.mock.fn()
    session.on('code', notice)
    session.on('pairing_error', error => { throw error })
    await page.evaluate(form => {
      document.addEventListener('click', event => {
        if (event.target.textContent !== 'Suivant') { document.body.innerHTML = form; return }
        if (document.querySelector('input').value !== '+212600000001') return
        document.body.innerHTML = '<p id="pending" data-link-code="">Validation en cours</p>'
      })
    }, form)
    const startup = session.inject()
    if (!html.includes('pane-side')) {
      await requested
      assert.equal(notice.mock.callCount(), 0)
      reply('212600000001')
      await page.waitForSelector('#pending')
      assert.equal(notice.mock.callCount(), 0)
      const shown = new Promise(resolve => session.once('code', resolve))
      await page.evaluate(fromLabel => {
        document.body.innerHTML = fromLabel
          ? '<div data-link-code="">En attente</div><div style="display:contents" data-link-code="" aria-label="ABCD 1234"><span>Code</span></div>'
          : '<div data-link-code="A,B,C,D,1,2,3,4">Code de test</div>'
      }, html === form)
      assert.equal(await shown, 'ABCD1234')
      assert.match(diagnostics.at(-1), html === form ? /libellé accessible/ : /attribut/)
      assert.doesNotMatch(diagnostics.join('\n'), /ABCD|212600000001/)
      await page.evaluate(() => { document.body.id = 'pane-side' })
    }
    await startup
    assert.equal(askNumber.mock.callCount(), html.includes('pane-side') ? 0 : 1)
    assert.equal(notice.mock.callCount(), askNumber.mock.callCount())
    await page.close()
  }
  assert.equal(inject.mock.callCount(), 4)
})

async function pollFixture(replies, opts) {
  await new Promise(resolve => setTimeout(resolve, 60))
  opts.signal.throwIfAborted()
  const result = []
  for (const name of (await readdir(replies)).filter(name => name.endsWith('.json'))) {
    const path = join(replies, name)
    result.push(...JSON.parse(await readFile(path, 'utf8')))
    await unlink(path)
  }
  const offset = JSON.parse(opts.body).offset ?? 1
  return Response.json({ok:true,result:result.map((u, i) => ({ ...u, update_id:offset+i }))})
}

test('dashboard : liens préremplis privés par défaut, isolation et modes de lancement', { timeout: 90000 }, async t => {
  const root = process.cwd()
  const temp = await mkdtemp(join(tmpdir(), 'stages-dashboard-'))
  const admin = createAdmin()
  const previousArgs = process.execArgv.slice()
  let browser
  try {
    process.chdir(temp)
    const profile = { groupId: '123@g.us', destination: { countries: [], continents: ['Afrique'], confirmed: true },
      fields: [...['Nom', 'Prénom', 'Téléphone', 'Vous êtes', 'Année universitaire', 'Université']
        .map(label => ({ labels: [label], value: 'Donnée privée de test' })),
        { labels:['Gmail'], value:'initial@example.org' }] }
    for (const [directory, token] of [['.', '111'], ['users/alice', '222']]) {
      await mkdir(join(directory, '.sessions'), { recursive: true })
      await writeFile(join(directory, 'profile.json'), JSON.stringify(profile))
      await writeFile(join(directory, '.env'), 'TELEGRAM_BOT_TOKEN=' + token + ':test')
      await writeFile(join(directory, '.sessions/telegram-' + token + '.txt'), '333')
    }
    await writeFile('profile.example.json', JSON.stringify(profile))
    await mkdir('users/vide')
    await writeFile('users/vide/profile.json', JSON.stringify(profile))
    await writeFile('users/vide/.env', 'OTHER_SETTING=conserver\n')
    const secure = join(temp, '.secrets')
    await mkdir(join(secure,'bot-999/bindings'), {recursive:true})
    await writeFile(join(secure,'telegram.env'), 'TELEGRAM_BOT_TOKEN=999:shared')
    await writeFile(join(secure,'bot-999/bindings/accounts.json'), JSON.stringify({'@main':'333',alice:'444',vide:'666'}))
    const replies = join(temp, 'replies')
    await mkdir(replies)
    const serviceMocks = `
      import puppeteer from ${JSON.stringify(import.meta.resolve('puppeteer'))}
      import { appendFile, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
      import { randomUUID } from 'node:crypto'
      import { join } from 'node:path'
      const replies = ${JSON.stringify(replies)}
      let filling
      ${pollFixture.toString()}
      import { PhoneNumberAuth, WhatsAppClient } from ${JSON.stringify(new URL('../whatsapp-client.js', import.meta.url).href)}
      const launch = puppeteer.launch.bind(puppeteer)
      puppeteer.launch = async options => {
        const browser = await launch({ ...options, headless:true, args:['--disable-background-networking'] })
        const [page] = await browser.pages()
        browser.pages = async () => [page]
        const on = page.on.bind(page)
        page.on = (event, fn) => on(event, event === 'request' ? async request => {
          if (request.url().endsWith('/formResponse') && request.method() === 'POST') {
            await appendFile('posts.txt', 'POST\\n')
            return request.respond({contentType:'text/html', body:'<div class="vHW8K">Confirmation</div>'})
          }
          if (!new URL(request.url()).pathname.endsWith('/viewform')) return request.abort()
          const value = new URL(request.url()).searchParams.get('entry.101') ?? ''
          const label = process.argv.includes('alice') || process.argv.includes('vide') ? 'Créneau préféré' : 'Nom complet'
          return request.respond({contentType:'text/html; charset=utf-8', body:
            '<h1>Essai</h1><form method="post" action="./formResponse"><div role="listitem"><div role="heading">' +
            label + ' *</div><input required type="text" name="entry.101" value="' + value.replaceAll('&', '&amp;').replaceAll(String.fromCharCode(34), '&quot;') + '"></div><button>Envoyer</button></form>'})
        } : fn)
        return browser
      }
      Object.assign(WhatsAppClient.prototype, {
        async initialize() {
          const headless = process.platform !== 'win32' || process.env.WHATSAPP_HEADLESS === '1'
          if (this.options.puppeteer.headless !== headless || !(this.authStrategy instanceof PhoneNumberAuth) || !this.listenerCount('code')) throw Error('Parcours dashboard incorrect')
          if (process.argv.includes('incident')) {
            this.emit('pairing_error', Object.assign(Error('Détail privé de test'), {whatsAppState:'unknown'}))
          } else this.emit('ready')
        }, async destroy() {},
        async getChats() { return [await this.getChatById(process.argv.includes('alice') ? '456@lid' : '123@g.us')] },
        async getContactLidAndPhone() { return [{lid:'456@lid',pn:'212600000001@c.us'}] },
        async getChatById(id) { return { id:{_serialized:id}, isGroup:id.endsWith('@g.us'), name:'Discussion de test',
          fetchMessages:async () => [{id:{_serialized:'m1'},from:id === '456@lid' ? '212600000001@c.us' : id,timestamp:Math.floor(Date.now()/1000),
            body:'https://docs.google.com/forms/d/' + filling + '/viewform'}] } }
      })
      globalThis.fetch = async (url, opts) => {
        if (url.endsWith('/getMe')) return Response.json({ok:true,result:{username:'test_bot'}})
        if (!url.startsWith('https://api.telegram.org/bot999:shared/')) throw Error('Bot inattendu')
        if (url.endsWith('/getUpdates')) return pollFixture(replies, opts)
        if (url.endsWith('/answerCallbackQuery')) return Response.json({ok:true,result:true})
        if (!url.endsWith('/sendMessage')) throw Error('Service inattendu')
        const message = JSON.parse(opts.body)
        if (message.text.startsWith('Formulaire prérempli')) await appendFile('prefills.jsonl', JSON.stringify(message) + '\\n')
        if (message.text.startsWith('Bot démarré')) await appendFile('demarrages.jsonl', JSON.stringify(message) + '\\n')
        const chat = { type:'private', id:Number(message.chat_id) }
        let update
        if (message.text.startsWith('Mode de remplissage')) {
          filling = await readFile('filling.txt', 'utf8').catch(() => 'manual')
          if (process.argv.includes('sara')) return Response.json({ok:true,result:{message_id:4}})
          update = { callback_query:{ id:'filling', from:{id:chat.id}, message:{chat,message_id:4}, data:filling === 'auto' ? 'choice-1' : 'choice-0' } }
        }
        if (message.text.includes('Conserver cette liste')) {
          await writeFile('discussions.txt', message.text)
          update = { callback_query:{ id:'groups', from:{id:chat.id},
            message:{chat,message_id:5}, data:process.argv.includes('alice') ? 'choice-1' : 'choice-0' } }
        }
        if (message.text.includes('Ajouter une discussion ou terminer')) update = { callback_query:{ id:'groups-done', from:{id:chat.id},
          message:{chat,message_id:6}, data:'choice-1' } }
        if (message.text.includes('Réponds à ce message avec le nom d’un groupe')) update = { message:{ chat, text:'discussion de test', reply_to_message:{message_id:2} } }
        if (message.text.includes('Sélectionne « Oui » pour confirmer')) update = { callback_query:{ id:'confirm', from:{id:chat.id}, message:{chat,message_id:3}, data:'choice-0' } }
        if (update) {
          const file = join(replies, randomUUID())
          await writeFile(file, JSON.stringify([update]))
          await rename(file, file + '.json')
          return Response.json({ok:true,result:{message_id:update.message ? 2 : update.callback_query.message.message_id}})
        }
        if (message.text.includes('Créneau préféré')) await writeFile('question-formulaire.txt', '')
        return Response.json({ok:true,result:{message_id:1}})
      }
    `
    process.execArgv.push('--import', 'data:text/javascript,' + encodeURIComponent(serviceMocks))
    await new Promise(resolve => admin.server.listen(0, '127.0.0.1', resolve))
    const base = 'http://127.0.0.1:' + admin.server.address().port
    const nativeFetch = globalThis.fetch
    const endingNotices = [], reviewPrompts = []
    t.mock.method(globalThis, 'fetch', async (url, opts) => {
      if (url === 'https://api.telegram.org/bot999:shared/getUpdates') return pollFixture(replies, opts)
      if (url === 'https://api.telegram.org/bot999:shared/sendMessage') {
        const outgoing = JSON.parse(opts.body)
        if (!outgoing.reply_markup) {
          endingNotices.push(outgoing)
          return Response.json({ ok:true, result:{} })
        }
        const chat = { type:'private', id:Number(outgoing.chat_id) }
        const message_id = 20 + reviewPrompts.push(outgoing)
        const menu = outgoing.reply_markup.inline_keyboard?.flat()
        const answer = menu?.find(button => button.text === (message_id === 21 ? 'Adresse e-mail' : 'Fermer'))
        const update = answer ? { callback_query:{ id:'review-' + message_id, from:{id:chat.id},
          message:{chat,message_id}, data:answer.callback_data } } :
          { message:{ chat, reply_to_message:{message_id}, text:'corrige@example.org' } }
        const filename = join(replies, 'review-' + message_id)
        await writeFile(filename, JSON.stringify([update]))
        await rename(filename, filename + '.json')
        return Response.json({ ok:true, result:{message_id} })
      }
      if (url === 'https://api.telegram.org/bot999:shared/answerCallbackQuery') return Response.json({ ok:true, result:true })
      assert.ok(url.startsWith(base))
      return nativeFetch(url, opts)
    })
    const accounts = async () => (await fetch(base + '/api/accounts')).json()
    const configure = (id, data) => fetch(base + '/api/accounts/' + id + '/configure', {
      method:'POST', headers:{ Origin:base, 'X-Admin-Action':'1', 'Content-Type':'application/json' }, body:JSON.stringify(data)
    })
    const start = (id, origin = base) => fetch(base + '/api/accounts/' + id + '/start', {
      method:'POST', headers:{ Origin:origin, 'X-Admin-Action':'1' }
    })
    assert.equal((await start('alice', 'https://example.org')).status, 403)
    assert.equal((await start('absent')).status, 404)
    const release = await lockAccount('users/alice')
    try {
      assert.equal((await accounts()).find(a => a.id === 'alice').state, 'Ouvert ailleurs')
      assert.equal((await start('alice')).status, 409)
    } finally {
      await release()
    }
    assert.equal((await configure('alice', {enabled:true, allowReal:false})).status, 202)
    browser = await puppeteer.launch({ channel:'chrome', headless:true })
    const page = await browser.newPage()
    await page.goto(base)
    await page.locator('[aria-label="Démarrer · Compte principal"]').click()
    await page.locator('[aria-label="Démarrer · alice"]').click()
    await page.exposeFunction('aliceFormWaiting', () => access('users/alice/question-formulaire.txt').then(() => true, () => false))
    await page.waitForFunction(() => document.querySelector('#rows').textContent.includes('Lien prérempli transmis sur Telegram') &&
      document.querySelector('#rows').textContent.includes('Réponse attendue sur Telegram'))
    await page.waitForFunction(() => window.aliceFormWaiting(), { polling:100 })
    const names = await readFile('users/alice/discussions.txt', 'utf8')
    assert.match(names, /Discussions enregistrées\s+• Discussion de test/)
    assert.doesNotMatch(names, /@g\.us/)
    const intendedAlice = (await accounts()).find(account => account.id === 'alice')
    assert.equal(intendedAlice.resumeEnabled, true)
    assert.equal(intendedAlice.intended, true)
    assert.equal((await start('alice')).status, 409)
    assert.throws(() => execFileSync(process.execPath, [
      fileURLToPath(new URL('../bot.js', import.meta.url)), '--user', 'alice'
    ], { stdio:'pipe', timeout:5000 }), /déjà démarré/)
    await page.reload()
    await page.waitForFunction(() => document.querySelector('#running').textContent === '2')
    await page.click('.name')
    await page.waitForSelector('dialog[open]')
    const log = await page.$eval('#timeline', node => node.textContent)
    for (const event of ['En écoute', 'Lien de formulaire détecté', 'Formulaire ouvert', 'Lien prérempli transmis sur Telegram']) assert.ok(log.includes(event), event)
    assert.doesNotMatch(JSON.stringify(await accounts()), /Donnée privée|111:test|222:test|https:\/\/docs.google/)
    await page.click('#close')
    await assert.rejects(access('posts.txt'), { code:'ENOENT' })
    await writeFile(join(replies,'cmd.tmp'), JSON.stringify([{ message:{from:{id:666},chat:{id:666,type:'private'},
      date:Math.floor(Date.now()/1000),text:'/connecter'} }]))
    await rename(join(replies,'cmd.tmp'), join(replies,'cmd.json'))
    await page.waitForFunction(() => [...document.querySelectorAll('#rows .state')]
      .filter(state => state.textContent === 'Réponse attendue sur Telegram').length === 2)
    await page.exposeFunction('formsWaiting', () => Promise.all(['alice','vide']
      .map(id => access(join('users', id, 'question-formulaire.txt')))).then(() => true, () => false))
    await page.waitForFunction(() => window.formsWaiting(), { polling:100 })
    assert.equal((await accounts()).find(account => account.id === 'alice').group, '456@lid')
    assert.equal(JSON.parse(await readFile('users/alice/profile.json','utf8')).groupId, '456@lid')
    await writeFile(join(replies,'form.tmp'), JSON.stringify([666,444].map((id, i) => ({
      update_id:i+1, message:{chat:{type:'private',id},reply_to_message:{message_id:1},text:'Créneau '+id}
    }))))
    await rename(join(replies,'form.tmp'), join(replies,'form.json'))
    await page.waitForFunction(() => [...document.querySelectorAll('#rows tr')]
      .filter(row => row.cells[5].textContent.includes('Lien prérempli transmis sur Telegram')).length === 3)
    await page.screenshot({ path:join(tmpdir(), 'whatsapp-dashboard-prefill.png'), fullPage:true })
    for (const [directory, chatId, answer] of [['.', '333', 'Donnée privée de test Donnée privée de test'], ['users/alice', '444', 'Créneau 444'], ['users/vide', '666', 'Créneau 666']]) {
      const delivered = JSON.parse((await readFile(join(directory, 'prefills.jsonl'), 'utf8')).trim())
      assert.equal(delivered.chat_id, chatId)
      const link = delivered.text.split('\n').at(-1)
      assert.equal(new URL(link).searchParams.get('entry.101'), answer)
      assert.equal(delivered.link_preview_options.is_disabled, true)
    }
    assert.equal((await readFile('users/alice/.dashboard-state.json', 'utf8')).includes('"mode": "prefill"'), true)
    await page.click('[aria-label="Arrêter · vide"]')
    await page.click('[aria-label="Arrêter · alice"]')
    await page.waitForFunction(() => document.querySelector('#running').textContent === '1')
    assert.equal((await accounts()).find(account => account.id === 'alice').intended, false)
    await page.exposeFunction('endNoticeCount', () => endingNotices.length)
    await page.waitForFunction(() => window.endNoticeCount().then(count => count === 2), { polling:100 })
    assert.deepEqual(endingNotices.slice().sort((a, b) => a.chat_id.localeCompare(b.chat_id)), [
      { chat_id:'444', text:'Bot arrêté · alice\n\nLa surveillance WhatsApp est arrêtée.' },
      { chat_id:'666', text:'Bot arrêté · vide\n\nLa surveillance WhatsApp est arrêtée.' }
    ])
    await writeFile(join(replies,'review.tmp'), JSON.stringify([{ message:{from:{id:444},chat:{id:444,type:'private'},
      date:Math.floor(Date.now()/1000),text:'/profil'} }]))
    await rename(join(replies,'review.tmp'), join(replies,'review.json'))
    await page.waitForFunction(() => window.endNoticeCount().then(count => count === 3), { polling:100 })
    assert.match(endingNotices.at(-1).text, /Fiche enregistrée/)
    assert.deepEqual(reviewPrompts.map(item => item.chat_id), ['444', '444', '444'])
    assert.match(reviewPrompts[1].text, /Adresse e-mail[\s\S]*initial@example.org/)
    assert.equal(JSON.parse(await readFile('users/alice/profile.json','utf8')).fields.at(-1).value, 'corrige@example.org')
    assert.equal(JSON.parse(await readFile('users/vide/profile.json','utf8')).fields.at(-1).value, 'initial@example.org')
    assert.equal((await accounts())[0].state, 'En écoute')
    await page.click('#add')
    await page.type('[name=id]', 'sara')
    assert.equal(await page.$('#create-form [name=token]'), null)
    await page.type('[name=groupId]', '321@g.us')
    await page.click('#create-form button[type=submit]')
    await page.waitForFunction(() => !document.querySelector('#create').open && document.querySelector('#total').textContent === '4')
    const created = JSON.parse(await readFile('users/sara/profile.json', 'utf8'))
    assert.equal(created.groupId, '321@g.us')
    assert.ok(created.fields.every(field => field.value === ''))
    await page.click('[aria-label="Démarrer · sara"]')
    const copyButton = '[aria-label="Copier le lien Telegram · sara"]'
    await page.waitForSelector(copyButton, {visible:true})
    await assert.rejects(access('users/sara/demarrages.jsonl'), {code:'ENOENT'})
    const invitation = (await accounts()).find(a => a.id === 'sara')
    assert.doesNotMatch(JSON.stringify(invitation.history), /start=/)
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value:{
      writeText: async value => { window.copiedInvite = value }
    }}))
    await page.click(copyButton)
    assert.equal(await page.evaluate(() => window.copiedInvite), invitation.link)
    await writeFile(join(replies,'start.tmp'), JSON.stringify([{ update_id:7, message:{chat:{id:555,type:'private'},
      text:'/start ' + new URL(invitation.link).searchParams.get('start')} }]))
    await rename(join(replies,'start.tmp'), join(replies,'start.json'))
    await page.waitForFunction(() => document.querySelector('#rows').textContent.includes('Réponse attendue sur Telegram'))
    await page.waitForSelector(copyButton, {hidden:true})
    assert.equal((await accounts()).find(a => a.id === 'sara').filling, 'À choisir sur Telegram')
    await assert.rejects(access('users/sara/demarrages.jsonl'), {code:'ENOENT'})
    await writeFile(join(replies,'filling.tmp'), JSON.stringify([{callback_query:{
      id:'sara-mode', from:{id:555}, message:{chat:{id:555,type:'private'},message_id:4}, data:'choice-0'
    }}]))
    await rename(join(replies,'filling.tmp'), join(replies,'filling.json'))
    await page.waitForFunction(() => Array.from(document.querySelectorAll('#rows tr'))
      .some(row => row.cells[0].textContent === 'sara' && row.cells[3].textContent === 'Manuel'))
    assert.deepEqual(JSON.parse(await readFile('users/sara/demarrages.jsonl','utf8')), {
      chat_id:'555', text:'Bot démarré · sara\n\nMode : Lien prérempli sur Telegram · envoi manuel\nRemplissage : Manuel\n\nConnexion à WhatsApp en cours.'
    })
    assert.equal(JSON.parse(await readFile('users/alice/demarrages.jsonl','utf8')).chat_id, '444')
    const bindings = JSON.parse(await readFile(join(secure,'bot-999/bindings/accounts.json'),'utf8'))
    assert.deepEqual(bindings, {'@main':'333',alice:'444',vide:'666',sara:'555'})
    await assert.rejects(access('users/sara/.env'), {code:'ENOENT'})
    assert.doesNotMatch(JSON.stringify(await accounts()), /999:shared/)
    const create = data => fetch(base + '/api/accounts', {method:'POST', headers:{ Origin:base, 'X-Admin-Action':'1' },body:JSON.stringify(data)})
    assert.equal((await create({id:'sara'})).status, 409)
    assert.equal((await create({id:'../autre'})).status, 400)
    assert.equal((await create({id:'incident'})).status, 201)
    await writeFile(join(secure,'bot-999/bindings/accounts.json'), JSON.stringify({...bindings,incident:'777'}))
    await start('incident')
    await page.waitForFunction(() => document.querySelector('#rows').textContent.includes('Écran WhatsApp Web non reconnu'))
    const incident = (await accounts()).find(a => a.id === 'incident')
    assert.equal(incident.issue, 'Écran WhatsApp Web non reconnu après 45 secondes.')
    assert.doesNotMatch(JSON.stringify(incident), /Détail privé/)

    const mainRow = '#rows tr:first-child'
    assert.equal((await configure('@main', {enabled:false, allowReal:true})).status, 202)
    for (const [mode, filling] of [['simulation','auto'], ['real','manual'], ['real','auto']]) {
      await page.click('[aria-label="Arrêter · Compte principal"]')
      await page.waitForSelector('[aria-label="Démarrer · Compte principal"]:enabled')
      await page.select(mainRow + ' select:first-of-type', mode)
      await writeFile('filling.txt', filling)
      await page.click(mainRow + ' td:last-child .action')
      const expected = mode === 'real' ? 'Réponse confirmée par Google' : 'Simulation terminée'
      await page.waitForFunction((selector, result) => document.querySelector(selector).cells[5].textContent.includes(result),
        {}, mainRow, expected)
      const main = (await accounts())[0]
      assert.equal(main.group, '123@g.us')
      assert.equal(main.mode, mode === 'real' ? 'Envoi réel' : 'Simulation')
      assert.equal(main.filling, filling === 'auto' ? 'Automatique (IA)' : 'Manuel')
      if (mode === 'simulation') await assert.rejects(access('posts.txt'), {code:'ENOENT'})
    }
    assert.equal(await readFile('posts.txt', 'utf8'), 'POST\nPOST\n')
    await page.select('[aria-label="Envoi · alice"]', 'real')
    await configure('alice', {enabled:false, allowReal:true})
    await writeFile('users/alice/filling.txt', 'auto')
    await page.click('[aria-label="Démarrer en réel · alice"]')
    await page.waitForFunction(() => document.querySelector('#rows').textContent.includes('Formulaire interrompu'))
    await assert.rejects(access('users/alice/posts.txt'), {code:'ENOENT'})
    assert.ok(endingNotices.every(message => message.chat_id !== '777'), 'Le worker a déjà signalé l’erreur dans Telegram')
  } finally {
    await browser?.close()
    await admin.close()
    process.execArgv.splice(0, process.execArgv.length, ...previousArgs)
    process.chdir(root)
    await rm(temp, { recursive:true, force:true, maxRetries:5 })
  }
})
