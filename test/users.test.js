import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import puppeteer from 'puppeteer'
import { launchOptions, prepareUserDirectory, tabScript } from '../users.js'
import { chooseProfile } from '../profile-manager.js'

test('la simulation locale répare un ancien groupId puis reprend le même groupe', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'stages-groupe-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const template = { groupId: '123@g.usREMPLACER@g.us', fields: [{ labels: ['Nom'], value: 'Test' }] }
  await writeFile(join(directory, 'profile.example.json'), JSON.stringify(template))
  // Le vrai point d’entrée lit stdin et écrit la fiche. Seuls Chrome et WhatsApp sont simulés.
  const mockServices = `
    import puppeteer from ${JSON.stringify(import.meta.resolve('puppeteer'))}
    import { WhatsAppClient } from ${JSON.stringify(new URL('../whatsapp-client.js', import.meta.url).href)}
    import { EventEmitter } from 'node:events'
    const page = { setRequestInterception() {}, on() {}, evaluateOnNewDocument() {}, setContent() {} }
    puppeteer.launch = async () => Object.assign(new EventEmitter(), { pages: () => [page], async close() {} })
    const groups = ['Stages A', 'Stages B'].map((name, index) => ({
      name, isGroup: true, id: { _serialized: (index + 1) + '@g.us' },
      fetchMessages() { setImmediate(() => process.emit('SIGTERM')); return [] }
    }))
    Object.assign(WhatsAppClient.prototype, {
      async initialize() {
        if (!this.authStrategy.local) throw Error('La simulation doit proposer la liaison locale par numéro')
        if (process.env.TEST_PAIRING === '1') {
          try {
            const number = await this.authStrategy.askNumber()
            if (number !== '212600000000') throw Error('Réponse Telegram inattendue')
            this.emit('code', 'ABCD1234')
            setImmediate(() => process.emit('SIGTERM'))
          } catch (error) { this.emit('pairing_error', error) }
          return
        }
        this.emit('ready')
      }, async destroy() {},
      async getChatById(id) { return groups.find(group => group.id._serialized === id) },
      async getChats() { return groups }
    })
  `
  function simulate(input, extraMock = '', env = {}, expectedStatus = 0) {
    const bot = fileURLToPath(new URL('../bot.js', import.meta.url))
    const result = spawnSync(process.execPath, [
      '--import', 'data:text/javascript,' + encodeURIComponent(mockServices + extraMock), bot, '--user', 'omar'
    ], { cwd: directory, input, encoding: 'utf8', timeout: 20000, env: { ...process.env, TELEGRAM_BOT_TOKEN: '', ...env } })
    assert.ifError(result.error)
    assert.equal(result.status, expectedStatus, result.stderr)
    return result.stdout + result.stderr
  }
  const first = simulate('99\n2\n')
  assert.match(first, /Choisis un numéro entre 1 et 2/)
  assert.match(first, /Écoute active dans « Stages B » \(simulation\)/)
  const saved = JSON.parse(await readFile(join(directory, 'users', 'omar', 'profile.json'), 'utf8'))
  assert.deepEqual(saved, { ...template, groupId: '2@g.us' })
  const next = simulate('')
  assert.doesNotMatch(next, /Numéro du groupe/)
  assert.match(next, /Écoute active dans « Stages B »/)
  assert.match(simulate('', '', { TEST_PAIRING: '1' }, 1), /discussion privée Telegram de omar/)
  await writeFile(join(directory, 'users', 'omar', '.sessions', 'telegram-123.txt'), '333')
  await mkdir(join(directory,'.secrets/bot-123/bindings'), {recursive:true})
  await writeFile(join(directory,'.secrets/telegram.env'), 'TELEGRAM_BOT_TOKEN=123:test')
  await writeFile(join(directory,'.secrets/bot-123/bindings/accounts.json'), '{"omar":"333"}')
  const telegramApi = `
    let promptId = 0
    const chat = { type: 'private', id: 333 }
    globalThis.fetch = async (url, request) => {
      const body = JSON.parse(request.body)
      let result = true
      if (url.endsWith('/sendMessage')) {
        if (body.chat_id !== '333') throw Error('Mauvais destinataire')
        if (promptId === 3 && !['ABCD1234', 'Android', 'iPhone', 'Appareils connectés', 'saisis le code'].every(part => body.text.includes(part))) {
          throw Error('Le message du code doit contenir les instructions')
        }
        console.log(body.text)
        result = { message_id: ++promptId }
      } else if (url.endsWith('/getUpdates')) {
        const message = { chat, message_id: promptId }
        result = promptId === 2
          ? [{ update_id: 1, callback_query: { id: 'click', data: 'connect-whatsapp', from: { id: 333 }, message } }]
          : [{ update_id: 2, message: { chat, reply_to_message: message, text: '+212 600000000' } }]
      }
      return Response.json({ ok: true, result })
    }
  `
  const pairing = simulate('', telegramApi, { TEST_PAIRING: '1', TELEGRAM_BOT_TOKEN: '123:test' })
  assert.match(pairing, /Connexion WhatsApp · omar[\s\S]*Quel est le numéro de ton compte WhatsApp/)
  assert.match(pairing, /Code de liaison WhatsApp pour « omar » : ABCD1234/)
})

test('le gestionnaire lance le compte choisi en une seule saisie', async () => {
  const cwd = process.cwd()
  const temp = await mkdtemp(join(tmpdir(), 'stages-menu-'))
  const menu = async (...answers) => {
    const messages = []
    const account = await chooseProfile(async () => {
      assert.ok(answers.length, 'Question supplémentaire dans le terminal')
      return answers.shift()
    }, line => messages.push(line))
    return { account, messages: messages.join('\n') }
  }
  try {
    process.chdir(temp)
    await writeFile('profile.example.json', '{"modele":true}')
    await writeFile('profile.json', '{"principal":true}')
    const aliceFile = join(await prepareUserDirectory('alice'), 'profile.json')
    await writeFile(aliceFile, '{"alice":true}')
    assert.deepEqual((await menu('1')).account, { user: undefined })
    assert.deepEqual((await menu('t', '2')).account, { user:'alice', telegram:true })
    const selected = await menu('9', '2')
    assert.match(selected.messages, /Choisis un numéro de la liste/)
    assert.deepEqual(selected.account, { user: 'alice' })
    assert.equal((await menu('q')).account, undefined)
    assert.equal((await menu(null)).account, undefined)
    assert.equal(await readFile(aliceFile, 'utf8'), '{"alice":true}')
    assert.equal(await readFile('profile.json', 'utf8'), '{"principal":true}')

    const manager = fileURLToPath(new URL('../profile-manager.js', import.meta.url))
    const fixture = JSON.stringify({ fields: [{ labels: ['Nom'], value: 'Test' }] })
    for (const [choice, file, label] of [['1', 'profile.json', 'Compte principal'], ['2', aliceFile, 'alice']]) {
      await writeFile(file, fixture)
      const child = spawnSync(process.execPath, [manager], {
        input: choice + '\n', encoding: 'utf8', timeout: 10000,
        env: { ...process.env, TELEGRAM_BOT_TOKEN: choice === '2' ? '111:autre_profil' : '' }
      })
      assert.ifError(child.error)
      assert.equal(child.status, 1)
      assert.ok(child.stdout.includes('Lancement pour ' + label))
      assert.match(child.stderr, /\.secrets\/telegram.env/)
    }
    await mkdir(join(temp, 'users/alice/.sessions'), {recursive:true})
    await writeFile(join(temp, 'users/alice/.env'), 'TELEGRAM_BOT_TOKEN=222:test\n')
    await writeFile(join(temp, 'users/alice/.sessions/telegram-222.txt'), '333')
    await mkdir(join(temp,'.secrets/bot-999/bindings'), {recursive:true})
    await writeFile(join(temp,'.secrets/telegram.env'), 'TELEGRAM_BOT_TOKEN=999:shared')
    await writeFile(join(temp,'.secrets/bot-999/bindings/accounts.json'), '{"alice":"333"}')
    const linked = spawnSync(process.execPath, [manager], {
      input:'T\n2\n', encoding:'utf8', timeout:10000, env:{...process.env, TELEGRAM_BOT_TOKEN:'111:autre_profil'}
    })
    assert.equal(linked.status, 0, linked.stderr)
    assert.match(linked.stdout, /Discussion Telegram déjà liée/)
    assert.doesNotMatch(linked.stdout, /Lancement pour|Écoute active/)
  } finally {
    process.chdir(cwd)
    await rm(temp, { recursive: true, force: true })
  }
})

test('options compatibles et identifiants utilisables comme dossiers Windows', () => {
  assert.deepEqual(launchOptions([]), { user: undefined, mode: 'simulation', manual: false, remote: false })
  assert.deepEqual(launchOptions(['--groups']), { user: undefined, mode: '--groups', manual: false, remote: false })
  assert.deepEqual(launchOptions(['--manual']), { user: undefined, mode: 'simulation', manual: true, remote: false })
  assert.deepEqual(launchOptions(['--manual', '--user', 'alice', '--submit', '--remote']), { user: 'alice', mode: '--submit', manual: true, remote: true })
  assert.throws(() => launchOptions(['--groups', '--manual']))
  assert.throws(() => launchOptions(['--groups', '--remote']))
  assert.deepEqual(launchOptions(['--onboard', 'alice']), {
    user: 'alice', mode: 'simulation', manual: true, remote: true, onboard: true
  })
  assert.throws(() => launchOptions(['--onboard']))
  assert.throws(() => launchOptions(['--onboard', '../alice']))
  assert.throws(() => launchOptions(['--onboard', 'alice', '--submit']))
  for (const mode of ['--google', '--groups', '--submit', '--telegram']) {
    assert.deepEqual(launchOptions([mode, '--user', 'alice']), launchOptions(['--user', 'alice', mode]))
    assert.deepEqual(launchOptions([mode, '--user', 'alice']), { user: 'alice', mode, manual: false, remote: false })
  }
  for (const args of [['--user'], ['--user', '../bob'], ['--user', 'con'], ['--user', 'alice', '--user', 'bob'], ['--groups', '--submit']]) {
    assert.throws(() => launchOptions(args))
  }
})

test('deux utilisateurs simultanés ont des fiches, des cookies et des onglets indépendants', async () => {
  const cwd = process.cwd()
  const temp = await mkdtemp(join(tmpdir(), 'stages-users-'))
  const browsers = []
  try {
    process.chdir(temp)
    await writeFile('profile.example.json', '{}')
    const tabs = []
    for (const user of ['alice', 'bob']) {
      const directory = await prepareUserDirectory(user)
      assert.equal(await readFile(join(directory, 'profile.json'), 'utf8'), '{}')
      await writeFile(join(directory, 'profile.json'), JSON.stringify({ user }))
      await prepareUserDirectory(user)
      assert.deepEqual(JSON.parse(await readFile(join(directory, 'profile.json'))), { user })
      const browser = await puppeteer.launch({
        channel: 'chrome', headless: true, userDataDir: join(directory, '.sessions', 'google'),
        args: ['--disable-background-networking']
      })
      browsers.push(browser)
      const [tab] = await browser.pages()
      await tab.evaluateOnNewDocument(tabScript(user, 'Google'))
      await tab.setRequestInterception(true)
      tab.on('request', req => req.respond({ contentType: 'text/html', body: '<title>Stages</title>' }))
      await tab.goto('https://inscription.test/')
      assert.equal(await tab.title(), '[' + user + ' · Google] Stages')
      assert.equal(await tab.evaluate(() => document.cookie), '')
      await tab.evaluate(name => { document.cookie = 'user=' + name }, user)
      tabs.push(tab)
    }
    assert.equal(await tabs[0].evaluate(() => document.cookie), 'user=alice')
    await browsers[0].close()
    assert.equal(await tabs[1].evaluate(() => document.cookie), 'user=bob')
    await tabs[1].evaluate(() => { document.title = 'Autre formulaire' })
    assert.equal(await tabs[1].title(), '[bob · Google] Autre formulaire')
  } finally {
    for (const browser of browsers) if (browser.connected) await browser.close()
    process.chdir(cwd)
    await rm(temp, { recursive: true, force: true })
  }
})
