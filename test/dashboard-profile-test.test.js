import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAdmin } from '../admin.js'
import { readDashboardState } from '../dashboard-state.js'

test('le tableau de bord lance un essai isolé pour le compte configuré', async t => {
  const original = process.cwd()
  const root = await mkdtemp(join(tmpdir(), 'dashboard-profile-test-'))
  process.chdir(root)
  const launches = []
  const admin = createAdmin({
    telegramForProfile:async () => ({}),
    forkWorker(_path, args, options) {
      const worker = Object.assign(new EventEmitter(), { connected:true, args,
        selection:JSON.parse(options.env.BOT_DASHBOARD_RUN),
        send() { queueMicrotask(() => worker.emit('close', 0)) } })
      launches.push(worker)
      return worker
    }
  })
  t.after(async () => {
    await admin.close()
    process.chdir(original)
    await rm(root, { recursive:true, force:true })
  })
  for (const user of ['alice', 'bob']) {
    await mkdir(join('users', user), { recursive:true })
    await writeFile(join('users', user, 'profile.json'), JSON.stringify({ groupId:'123@g.us',
      fields:[{ labels:['Nom'], value:'Test' }] }))
  }
  await mkdir('.secrets')
  await writeFile(join('.secrets', 'test-email.env'), 'PROFILE_TEST_RESEND_API_KEY=re_mock\nPROFILE_TEST_EMAIL_FROM=essai@example.org\n')
  admin.server.listen(0, '127.0.0.1')
  await once(admin.server, 'listening')
  const base = 'http://127.0.0.1:' + admin.server.address().port
  const accountPath = (id, action) => base + '/api/accounts/' + id + '/' + action
  const post = (id, action, data = {}, origin = base) => fetch(accountPath(id, action), { method:'POST',
    headers:{ Origin:origin, 'X-Admin-Action':'1', 'Content-Type':'application/json' }, body:JSON.stringify(data) })
  const config = { groupId:'222@g.us', inviteUrl:'https://chat.whatsapp.com/AbcDEfGhIjKlMNopQrStUv',
    formUrl:'https://docs.google.com/forms/d/e/test-form/viewform' }
  assert.equal((await post('alice', 'test')).status, 400)
  assert.equal((await post('alice', 'test-config', config, 'https://example.org')).status, 403)
  assert.equal((await post('alice', 'test-config', { ...config, groupId:'123@g.us' })).status, 400)
  assert.equal((await post('alice', 'test-config', config)).status, 202)
  const persisted = await (await fetch(accountPath('alice', 'test-config'))).json()
  assert.equal(persisted.groupId, config.groupId)
  assert.equal(persisted.formUrl, config.formUrl)
  assert.equal((await post('bob', 'test-config', config)).status, 409)

  assert.equal((await post('alice', 'test')).status, 202)
  assert.equal((await post('alice', 'test')).status, 409)
  assert.equal((await post('bob', 'test')).status, 400)
  const [worker] = launches
  assert.equal(launches.length, 1)
  assert.deepEqual(worker.args, ['--remote', '--user', 'alice'])
  assert.equal(worker.selection.profileTest.groupId, config.groupId)
  assert.equal(worker.selection.resume, false)
  assert.equal((await readDashboardState(join('users', 'alice'))).intended, false)

  worker.emit('message', { event:'profileTest', value:'validated' })
  worker.emit('close', 0)
  const accounts = await (await fetch(base + '/api/accounts')).json()
  const alice = accounts.find(account => account.id === 'alice')
  assert.equal(alice.profileTestStatus, 'validated')
  assert.equal(alice.testConfigured, true)
  assert.equal(alice.active, false)
  assert.doesNotMatch(JSON.stringify(accounts), /chat\.whatsapp\.com|re_mock/)
})
