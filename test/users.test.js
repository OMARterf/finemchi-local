import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import puppeteer from 'puppeteer'
import { launchOptions, prepareUserDirectory, tabScript } from '../users.js'

test('options compatibles et identifiants utilisables comme dossiers Windows', () => {
  assert.deepEqual(launchOptions([]), { user: undefined, mode: 'simulation' })
  assert.deepEqual(launchOptions(['--groups']), { user: undefined, mode: '--groups' })
  for (const mode of ['--google', '--groups', '--submit', '--telegram']) {
    assert.deepEqual(launchOptions([mode, '--user', 'alice']), launchOptions(['--user', 'alice', mode]))
    assert.deepEqual(launchOptions([mode, '--user', 'alice']), { user: 'alice', mode })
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
