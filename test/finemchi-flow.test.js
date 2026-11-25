import test from 'node:test'
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'
import { createAdmin } from '../admin.js'
import { readDashboardState, writeDashboardState } from '../dashboard-state.js'

const token = '123:local-test'
const form = 'https://docs.google.com/forms/d/e/integration-test/viewform'

test('dashboard et Finemchi complètent ensemble le premier démarrage sans envoi réel', { timeout:90000 }, async t => {
  const cwd = process.cwd()
  const temp = await mkdtemp(join(tmpdir(), 'finemchi-flow-'))
  const bot = { account:'alice', directory:join(temp, '.secrets', 'bot-123'), token }
  let browser
  const preload = `
    import puppeteer from ${JSON.stringify(import.meta.resolve('puppeteer'))}
    import { WhatsAppClient } from ${JSON.stringify(new URL('../whatsapp-client.js', import.meta.url).href)}
    import { access, appendFile, writeFile } from 'node:fs/promises'
    const form = ${JSON.stringify(form)}
    const launch = puppeteer.launch.bind(puppeteer)
    puppeteer.launch = async options => {
      const browser = await launch({ ...options, headless:true, args:['--disable-background-networking'] })
      const [page] = await browser.pages()
      const on = page.on.bind(page)
      page.on = (event, fn) => on(event, event === 'request' ? request => {
        if (request.method() !== 'GET') { appendFile('posts.txt', 'POST\\n'); return request.abort() }
        if (!request.url().startsWith(form)) return request.abort()
        const value = new URL(request.url()).searchParams.get('entry.101') ?? ''
        return request.respond({ contentType:'text/html; charset=utf-8', body:
          '<h1>Essai</h1><form action="./formResponse" method="post"><div role="listitem"><div role="heading">Créneau préféré *</div>' +
          '<input required name="entry.101" value="' + value.replaceAll('&','&amp;').replaceAll('"','&quot;') + '"></div><button>Envoyer</button></form>' })
      } : fn)
      return browser
    }
    Object.assign(WhatsAppClient.prototype, {
      async initialize() {
        const number = await this.authStrategy.askNumber()
        await writeFile('number.txt', number)
        this.emit('code', 'ABCD1234')
        while (!await access('authenticate.txt').then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 25))
        this.emit('authenticated')
        while (!await access('ready.txt').then(() => true, () => false)) await new Promise(resolve => setTimeout(resolve, 25))
        this.emit('ready')
      },
      async destroy() {},
      async getChats() { return Promise.all(['123@g.us', '456@g.us'].map(id => this.getChatById(id))) },
      async getChatById(id) { return { id:{_serialized:id}, isGroup:true, name:id === '123@g.us' ? 'Stages test' : 'Mobilité test',
        fetchMessages:async () => id === '123@g.us' ? [{ id:{_serialized:'m1'}, from:id, timestamp:Math.floor(Date.now()/1000), body:form }] : [] } }
    })
    globalThis.fetch = async (url, options = {}) => {
      if (url.endsWith('/getMe')) return Response.json({ok:true,result:{username:'test_bot'}})
      if (url.endsWith('/getUpdates')) { await new Promise(resolve => setTimeout(resolve, 50)); return Response.json({ok:true,result:[]}) }
      if (url.endsWith('/answerCallbackQuery')) return Response.json({ok:true,result:true})
      if (url.endsWith('/sendMessage')) {
        await appendFile('messages.jsonl', options.body + '\\n')
        return Response.json({ok:true,result:{message_id:1}})
      }
      throw Error('Unexpected network request: ' + url)
    }
  `
  const createTestAdmin = () => createAdmin({ automaticTunnel:true, telegramForProfile:async () => bot,
    forkWorker(url, args, options) { return fork(url, args, { ...options, execArgv:['--import', 'data:text/javascript,' + encodeURIComponent(preload)] }) } })
  let admin = createTestAdmin()
  t.after(async () => {
    await browser?.close()
    await admin.close()
    process.chdir(cwd)
    await rm(temp, { recursive:true, force:true, maxRetries:5 })
  })
  process.chdir(temp)
  const nativeFetch = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).startsWith('https://api.telegram.org/')) {
      if (String(url).endsWith('/getUpdates')) await delay(50)
      return Response.json({ ok:true, result:String(url).endsWith('/getUpdates') ? [] : { message_id:1 } })
    }
    return nativeFetch(url, options)
  })
  await mkdir('users/alice', { recursive:true })
  await mkdir('.secrets/bot-123/bindings', { recursive:true })
  await writeFile('profile.example.json', await readFile(join(cwd, 'profile.example.json')))
  await writeFile('users/alice/profile.json', await readFile('profile.example.json'))
  await writeDashboardState('users/alice', { enabled:true, intended:false, allowReal:false })
  await writeFile('.secrets/telegram.env', 'TELEGRAM_BOT_TOKEN=' + token + '\n')
  await writeFile('.secrets/bot-123/bindings/accounts.json', JSON.stringify({ alice:'333' }))
  async function listenWithFinemchi() {
    await new Promise(resolve => admin.miniApp.listen(0, '127.0.0.1', resolve))
    const landing = await fetch('http://127.0.0.1:' + admin.miniApp.address().port)
    assert.match(await landing.text(), /data-live/)
    admin.activateMiniApp('https://finemchi.example.test/')
    await new Promise(resolve => admin.server.listen(0, '127.0.0.1', resolve))
  }
  await listenWithFinemchi()
  let dashboard = 'http://127.0.0.1:' + admin.server.address().port
  let app = 'http://127.0.0.1:' + admin.miniApp.address().port
  const fields = new URLSearchParams({ auth_date:String(Math.floor(Date.now()/1000)), user:JSON.stringify({id:333}) })
  fields.sort()
  const key = createHmac('sha256', 'WebAppData').update(token).digest()
  fields.set('hash', createHmac('sha256', key).update([...fields].map(pair => pair.join('=')).join('\n')).digest('hex'))
  async function request(data) {
    const response = await fetch(app + '/api/finemchi', { method:data ? 'POST' : 'GET',
      headers:{ 'X-Telegram-Init-Data':fields.toString(), 'Content-Type':'application/json' }, body:data ? JSON.stringify(data) : undefined })
    const value = await response.json()
    assert.equal(response.status, 200, JSON.stringify(value))
    return value
  }
  async function until(predicate) {
    for (let i = 0; i < 400; i++) {
      const state = await request()
      if (predicate(state)) return state
      await delay(100)
    }
    assert.fail('Finemchi n’a pas atteint l’étape attendue')
  }
  browser = await puppeteer.launch({ channel:'chrome', headless:true })
  const page = await browser.newPage()
  await page.goto(dashboard)
  await page.locator('[aria-label="Démarrer · alice"]').click()
  let state = await until(s => s.question && typeof s.question === 'object')
  const messages = (await readFile('users/alice/messages.jsonl', 'utf8')).trim().split('\n').map(JSON.parse)
  assert.equal(messages.length, 1)
  assert.match(messages[0].text, /Finemchi/i)
  assert.equal(messages[0].reply_markup.inline_keyboard[0][0].web_app.url, 'https://finemchi.example.test/')
  const answer = async value => { await request({ action:'answer', id:state.question.id, answer:value }); state = await until(s => s.question && s.question.id !== state.question.id) }
  await answer('Manuel')
  assert.match(state.question.label, /session WhatsApp/i)
  await answer('Connecter WhatsApp')
  assert.equal(state.question.type, 'tel')
  await answer('12')
  assert.match(state.question.label, /Numéro invalide/)
  await request({ action:'answer', id:state.question.id, answer:'+212 600 000 001' })
  state = await until(s => s.pairingCode === 'ABCD1234')
  assert.equal(await readFile('users/alice/number.txt', 'utf8'), '212600000001')
  assert.doesNotMatch(await readFile('users/alice/messages.jsonl', 'utf8'), /ABCD1234|212600000001/)
  await writeFile('users/alice/authenticate.txt', '')
  state = await until(s => s.pairingCode === '')
  assert.equal(state.listening, false)
  await writeFile('users/alice/ready.txt', '')
  state = await until(s => s.question && typeof s.question === 'object')
  assert.equal(state.question.type, 'whatsapp-chat')
  assert.deepEqual(state.question.options, ['Groupe · Stages test', 'Groupe · Mobilité test'])
  await request({ action:'answer', id:state.question.id, answer:'/annuler' })
  state = await until(s => !s.active)
  assert.equal(state.listening, false)
  assert.equal(state.status, 'Arrêté')
  assert.match(state.notice, /Sélection annulée/)
  assert.equal((await readDashboardState('users/alice')).intended, false)
  await admin.close()
  admin = createTestAdmin()
  await listenWithFinemchi()
  dashboard = 'http://127.0.0.1:' + admin.server.address().port
  app = 'http://127.0.0.1:' + admin.miniApp.address().port
  await delay(300)
  state = await request()
  assert.equal(state.active, false)
  assert.equal((await readDashboardState('users/alice')).intended, false)
  await page.goto(dashboard)
  await page.locator('[aria-label="Démarrer · alice"]').click()
  state = await until(s => s.question)
  await answer('Manuel')
  await answer('Connecter WhatsApp')
  await answer('+212 600 000 001')
  state = await until(s => s.question?.type === 'whatsapp-chat')
  while (state.question.type !== 'profile') {
    const q = state.question
    const text = String(q.label ?? '')
    if (/nom.*discussion|quelle discussion/i.test(text)) await answer('Stages test')
    else if (q.buttons?.includes('Oui')) await answer('Oui')
    else if (q.buttons?.includes('Terminer')) await answer('Terminer')
    else if (q.options?.length) await answer('1')
    else assert.fail('Question inattendue : ' + JSON.stringify(q))
  }
  state = await request({ action:'profile', id:state.question.id, revision:state.revision, values:{
    lastName:'Exemple', firstName:'Alice', email:'alice@example.org', phone:'0600000000', status:'Ancien membre', year:'4A', university:'FMPR' } })
  state = await until(s => s.question?.type === 'destinations')
  await request({ action:'destinations', id:state.question.id, revision:state.revision, countries:['PT'], zones:['Afrique'] })
  state = await until(s => s.question && /Créneau préféré/i.test(s.question.label ?? ''))
  await request({ action:'answer', id:state.question.id, answer:'Matin' })
  state = await until(s => s.prefilledForm?.url)
  assert.equal(new URL(state.prefilledForm.url).searchParams.get('entry.101'), 'Matin')
  assert.equal(JSON.parse(await readFile('users/alice/.sessions/finemchi-prefill.json', 'utf8')).url, state.prefilledForm.url)
  assert.equal(new URL(state.prefilledForm.url).origin, 'https://docs.google.com')
  await until(s => s.canAddGroup)
  await request({ action:'add-group' })
  state = await until(s => s.question)
  assert.equal(state.question.type, 'whatsapp-chat')
  await request({ action:'answer', id:state.question.id, answer:'/annuler' })
  state = await until(s => s.canAddGroup)
  assert.equal(state.groupCount, 1)
  assert.equal(state.listening, true)
  assert.match(state.notice, /Ajout de groupe annulé/)
  await request({ action:'add-group' })
  state = await until(s => s.question)
  await request({ action:'answer', id:state.question.id, answer:'2' })
  state = await until(s => s.groups.includes('Mobilité test'))
  assert.equal(state.groupCount, 2)
  const appPage = await browser.newPage()
  await appPage.setRequestInterception(true)
  appPage.on('request', req => {
    if (req.url().startsWith('https://telegram.org/js/telegram-web-app.js')) return req.respond({ contentType:'application/javascript',
      body:`window.Telegram={WebApp:{initData:${JSON.stringify(fields.toString())},ready(){},expand(){},isVersionAtLeast(){return true},setHeaderColor(){},setBackgroundColor(){},openLink(url){window.openedForm=url}}}` })
    return req.url().startsWith(app) ? req.continue() : req.abort()
  })
  await appPage.goto(app)
  await appPage.waitForSelector('[data-action="open-form"]')
  await appPage.click('[data-action="open-form"]')
  assert.equal(await appPage.evaluate(() => window.openedForm), state.prefilledForm.url + '#:~:text=Envoyer&text=Submit')
  assert.equal((await readFile('users/alice/messages.jsonl', 'utf8')).trim().split('\n').length, 2)
  await assert.rejects(readFile('users/alice/posts.txt'), { code:'ENOENT' })
})
