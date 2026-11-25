import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import puppeteer from 'puppeteer'
import { createAdmin } from '../admin.js'
import { lockAccount } from '../account-lock.js'
import { saveFinemchiPrefill } from '../finemchi.js'
import { boundChat } from '../telegram-inbox.js'

test('la Mini App authentifie le profil lié et utilise les données et commandes du bot', { timeout:30000 }, async t => {
  const cwd = process.cwd()
  const directory = await mkdtemp(join(tmpdir(), 'finemchi-reel-'))
  const bot = { account:'alice', directory:join(directory, '.secrets', 'bot-123'), token:'123:token-de-test' }
  let browser, child, launch
  const admin = createAdmin({
    miniAppUrl:'https://finemchi.example.test/',
    telegramForProfile:async () => bot,
    forkWorker(url, args, options) {
      launch = { args, dashboard:JSON.parse(options.env.BOT_DASHBOARD_RUN) }
      child = new EventEmitter()
      child.connected = true
      child.send = (message, callback) => {
        callback()
        if (message === 'stop') {
          child.connected = false
          setImmediate(() => child.emit('close', 0))
        } else {
          assert.match(message.action, /^finemchi(?:Answer|AddGroup)$/)
          const ok = message.answer !== 'invalide'
          if (ok) child.emit('message', { event:'finemchiQuestion', value:null })
          child.emit('message', { event:'finemchiAck', value:{ requestId:message.requestId, ok, error:ok ? undefined : 'Choix invalide.' } })
        }
      }
      return child
    }
  })
  t.after(async () => {
    await browser?.close()
    await admin.close()
    process.chdir(cwd)
    await rm(directory, { recursive:true, force:true, maxRetries:5 })
  })
  process.chdir(directory)
  const profile = {
    groupId:'123@g.us', groupIds:['123@g.us', '456@g.us'], model:'modele-test',
    fields:[
      { labels:['Prénom', 'First name'], value:'Yasmine' },
      { labels:['Nom'], value:'Exemple' },
      { labels:['Gmail'], value:'yasmine@example.test' },
      { labels:['Téléphone'], value:'+212600000000' },
      { labels:['Université'], value:'FMPR' },
      { labels:['Année universitaire'], value:'3A' },
      { labels:['Vous êtes'], value:'Nouveau membre' },
      { labels:['Numéro étudiant'], value:'M000' }
    ],
    destination:{ countries:['MA', 'ES'], continents:['Afrique'], confirmed:true }
  }
  for (const account of ['alice', 'bob']) await mkdir(join('users', account), { recursive:true })
  const aliceFile = join('users', 'alice', 'profile.json')
  const bobFile = join('users', 'bob', 'profile.json')
  await writeFile(aliceFile, JSON.stringify(profile))
  await writeFile(bobFile, JSON.stringify({ ...profile, fields:[{ labels:['Prénom'], value:'Amine' }] }))
  await boundChat(bot, '333')
  await boundChat({ ...bot, account:'bob' }, '555')
  const url = 'https://docs.google.com/forms/d/e/stage-test/viewform?usp=pp_url&entry.123=valeur'
  await saveFinemchiPrefill(join('users', 'alice'), '333', url)
  await saveFinemchiPrefill(join('users', 'bob'), '333', url)
  await new Promise(resolve => admin.miniApp.listen(0, '127.0.0.1', resolve))
  await new Promise(resolve => admin.server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + admin.miniApp.address().port
  const now = Math.floor(Date.now() / 1000)
  function sign(id, authDate = now) {
    const values = new URLSearchParams({ auth_date:String(authDate), query_id:'demo', user:JSON.stringify({ id }) })
    const key = createHmac('sha256', 'WebAppData').update(bot.token).digest()
    values.set('hash', createHmac('sha256', key).update([...values].map(pair => pair.join('=')).join('\n')).digest('hex'))
    return values.toString()
  }
  const signedAlice = sign(333)
  async function request(init, data) {
    const res = await fetch(origin + '/api/finemchi', {
      method:data ? 'POST' : 'GET',
      headers:init ? { 'X-Telegram-Init-Data':init, 'Content-Type':'application/json' } : {},
      body:data ? JSON.stringify(data) : undefined
    })
    assert.equal(res.headers.get('cache-control'), 'no-store')
    return { status:res.status, data:await res.json() }
  }
  assert.equal((await request()).status, 401)
  assert.equal((await request(signedAlice.replace('333', '555'))).status, 401)
  assert.equal((await request(signedAlice + '&auth_date=' + now)).status, 401)
  assert.equal((await request(sign(333, now - 43201))).status, 401)
  assert.equal((await request(sign(777))).status, 403)
  assert.equal((await request(sign(555))).data.prefilledForm, null)
  assert.equal((await request(sign(555))).data.profile.firstName, 'Amine')
  assert.equal((await fetch(origin + '/api/accounts')).status, 404)
  assert.equal((await fetch(origin + '/scenarios.js')).status, 404)

  const { data:initial } = await request(signedAlice)
  assert.equal(initial.profile.firstName, 'Yasmine')
  assert.equal(initial.prefilledForm.url, url)
  assert.equal(initial.listening, false)
  assert.equal((await request(signedAlice, { action:'destinations', revision:initial.revision, countries:['MA','MA'], zones:[] })).status, 400)
  const release = await lockAccount(join('users', 'alice'))
  try {
    assert.equal((await request(signedAlice, { action:'remove-group', revision:initial.revision, index:0 })).status, 409)
  } finally { await release() }

  browser = await puppeteer.launch({ channel:'chrome', headless:true })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.setViewport({ width:390, height:844, deviceScaleFactor:1 })
  await page.setRequestInterception(true)
  page.on('request', req => {
    if (req.url().startsWith('https://telegram.org/js/telegram-web-app.js')) return req.respond({
      contentType:'application/javascript',
      body:`window.Telegram={WebApp:{
        initData:${JSON.stringify(signedAlice)},colorScheme:'dark',
        ready(){},expand(){},close(){window.returnedToTelegram=true},isVersionAtLeast(){return true},
        setHeaderColor(){},setBackgroundColor(){},openLink(url){window.formOpened=url}
      }}`
    })
    return req.url().startsWith(origin) ? req.continue() : req.abort()
  })
  await page.goto(origin)
  await page.waitForSelector('.greeting')
  assert.equal(await page.evaluate(() => typeof window.createProfileWizard), 'function')
  assert.match(await page.$eval('.greeting', node => node.textContent), /Yasmine/)
  assert.equal(await page.$eval('html', root => root.dataset.theme), 'dark')
  await page.click('[data-action="open-form"]')
  assert.equal(await page.evaluate(() => window.formOpened), url + '#:~:text=Envoyer&text=Submit')
  await page.click('[data-tab="profil"]')
  assert.equal(await page.$eval('[name="year"]', node => node.value), '3A')
  await page.$eval('[name="firstName"]', node => { node.value = 'Noor' })
  await page.select('[name="year"]', '4A')
  await page.click('#profile-form .primary')
  await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Fiche enregistrée')
  const persisted = JSON.parse(await readFile(aliceFile, 'utf8'))
  assert.equal(persisted.fields[0].value, 'Noor')
  assert.equal(persisted.fields[5].value, '4A')
  assert.deepEqual(persisted.fields[7], profile.fields[7])
  assert.equal(persisted.model, profile.model)

  await page.click('[data-tab="destinations"]')
  await page.waitForFunction(() => [...document.querySelectorAll('.rank-picture img')].every(img => img.naturalWidth > 0))
  await page.click('[data-rank="countries"][data-index="1"][data-step="-1"]')
  await page.click('[data-action="save-destinations"]')
  await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Préférences enregistrées')
  assert.deepEqual(JSON.parse(await readFile(aliceFile, 'utf8')).destination.countries, ['ES', 'MA'])
  assert.equal((await request(signedAlice, { action:'remove-group', revision:initial.revision, index:0 })).status, 409)

  await page.click('[data-tab="accueil"]')
  await page.click('[data-mode="manual"]')
  await page.click('[data-action="pause"]')
  await page.waitForFunction(() => document.querySelector('#toast').textContent === 'Démarrage demandé')
  assert.deepEqual(launch.args, ['--remote', '--manual', '--user', 'alice', '--prefill'])
  assert.equal(launch.dashboard.finemchi, 'https://finemchi.example.test/')
  assert.equal(launch.dashboard.fromMiniApp, true)
  child.emit('message', { event:'listening', value:['123@g.us', '456@g.us'] })
  child.emit('message', { event:'finemchiGroups', value:[['123@g.us', 'Stages FMPR']] })
  const question = { id:'q1', title:'Formulaire', label:'Quelle durée ?', options:[], buttons:[], selected:[], required:true }
  child.emit('message', { event:'finemchiQuestion', value:question })
  child.emit('message', { event:'finemchiPairingCode', value:'ABCD1234' })
  child.emit('message', { event:'finemchiNotice', value:'Notice privée' })
  const { data:running } = await request(signedAlice)
  assert.equal(running.listening, true)
  assert.equal(running.groupCount, 2)
  assert.equal(running.groups[0], 'Stages FMPR')
  assert.deepEqual(running.question, question)
  assert.equal(running.pairingCode, 'ABCD1234')
  assert.equal((await request(signedAlice, { action:'remove-group', revision:running.revision, index:0 })).status, 409)
  const other = (await request(sign(555))).data
  assert.equal(other.listening, false)
  assert.equal(other.pairingCode, '')
  assert.equal(other.notice, '')
  assert.equal(other.question, null)
  const adminState = await (await fetch('http://127.0.0.1:' + admin.server.address().port + '/api/accounts')).text()
  for (const privateText of ['ABCD1234', 'Quelle durée', 'Notice privée']) assert.ok(!adminState.includes(privateText))
  assert.equal((await request(sign(555), { action:'answer', id:'q1', answer:'deux mois' })).status, 409)
  assert.equal((await request(signedAlice, { action:'answer', id:'précédente', answer:'deux mois' })).status, 409)
  assert.equal((await request(signedAlice, { action:'answer', id:'q1', answer:'invalide' })).status, 409)
  child.emit('message', { event:'finemchiPairingCode', value:'' })
  await page.reload()
  await page.waitForSelector('#workflow #answer-form')
  await page.type('#answer-form input[name="answer"]', 'deux mois')
  await page.click('#answer-form button[type="submit"]')
  await page.waitForFunction(() => !document.querySelector('#answer-form'))
  assert.equal(await page.evaluate(() => window.returnedToTelegram), undefined)
  assert.equal((await request(signedAlice, { action:'answer', id:'q1', answer:'une seconde fois' })).status, 409)
  child.emit('message', { event:'finemchiQuestion', value:{ ...question, id:'q2', type:'destinations' } })
  assert.equal((await request(signedAlice, { action:'answer', id:'q2', answer:'saved' })).status, 409)
  assert.equal((await request(signedAlice, { action:'destinations', id:'q1', revision:running.revision, countries:['MA'], zones:[] })).status, 409)
  const gate = await request(signedAlice, { action:'destinations', id:'q2', revision:running.revision, countries:['MA'], zones:[] })
  assert.equal(gate.status, 200)
  assert.deepEqual(gate.data.countries, ['MA'])
  await page.click('[data-action="pause"]')
  await page.waitForFunction(() => document.querySelector('[data-action="pause"]')?.textContent === 'Démarrer l’écoute')
  const { data:stopped } = await request(signedAlice)
  assert.equal(stopped.pairingCode, '')
  const { data:removed } = await request(signedAlice, { action:'remove-group', revision:stopped.revision, index:0 })
  assert.equal(removed.groups.length, 1)
  assert.equal(JSON.parse(await readFile(aliceFile, 'utf8')).groupId, '456@g.us')
  assert.deepEqual(errors, [])
})
