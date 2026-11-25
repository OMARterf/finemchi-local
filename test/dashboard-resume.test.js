import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAdmin } from '../admin.js'
import { readDashboardState, writeDashboardState } from '../dashboard-state.js'

class Worker extends EventEmitter {
  connected = true
  pid = 1
  constructor(args, options) {
    super()
    this.args = args
    this.dashboard = JSON.parse(options.env.BOT_DASHBOARD_RUN)
  }
  send(message, callback) {
    if (message === 'stop') setImmediate(() => this.emit('close', 1, null))
    callback?.()
  }
}

test('le dashboard reprend seulement une intention validée et l’arrêt manuel l’efface', { timeout:15000 }, async t => {
  const original = process.cwd()
  const directory = await mkdtemp(join(tmpdir(), 'dashboard-resume-'))
  t.after(async () => { process.chdir(original); await rm(directory, { recursive:true, force:true }) })
  process.chdir(directory)
  const userDirectory = join(directory, 'users', 'alice')
  await mkdir(userDirectory, { recursive:true })
  await writeFile(join(userDirectory, 'profile.json'), JSON.stringify({ groupId:'123@g.us', fields:[{ labels:['Nom'], value:'Test' }] }))
  const state = { enabled:true, intended:true, allowReal:false, mode:'prefill', filling:'manual', groupId:'456@lid',
    period:'saved-period', startedAt:12345 }
  await writeDashboardState(userDirectory, state)
  const launched = []
  const admin = createAdmin({ forkWorker(_path, args, options) {
    const worker = new Worker(args, options)
    launched.push(worker)
    return worker
  }, telegramForProfile:async () => ({}) })
  await new Promise(resolve => admin.server.listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + admin.server.address().port
  try {
    for (let i = 0; i < 50 && launched.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(launched.length, 1)
    assert.deepEqual(launched[0].args, ['--remote', '--manual', '--user', 'alice', '--prefill'])
    assert.deepEqual(launched[0].dashboard, { period:'saved-period', startedAt:12345, resume:true, groupId:'456@lid', groupIds:['456@lid'] })
    const account = (await (await fetch(base + '/api/accounts')).json()).find(item => item.id === 'alice')
    assert.equal(account.mode, 'Lien prérempli sur Telegram')
    assert.equal(account.filling, 'Manuel')

    launched[0].emit('close', 1, null)
    for (let i = 0; i < 120 && launched.length === 1; i++) await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(launched.length, 2)
    assert.deepEqual(launched[1].dashboard, launched[0].dashboard)
    assert.deepEqual(launched[1].args, launched[0].args)

    launched[1].emit('message', { event:'listening', value:['456@lid'] })
    launched[1].emit('message', { event:'groupsChanged', value:['456@lid', '789@g.us'] })
    const changed = (await (await fetch(base + '/api/accounts')).json()).find(item => item.id === 'alice')
    assert.equal(changed.group, '456@lid, 789@g.us')
    assert.equal(changed.state, 'En écoute')

    const stop = await fetch(base + '/api/accounts/alice/stop', { method:'POST',
      headers:{ Origin:base, 'X-Admin-Action':'1' } })
    assert.equal(stop.status, 202)
    for (let i = 0; i < 50 && (await (await fetch(base + '/api/accounts')).json()).find(item => item.id === 'alice').active; i++) {
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    const stopped = (await (await fetch(base + '/api/accounts')).json()).find(item => item.id === 'alice')
    assert.equal(stopped.resumeEnabled, true)
    assert.equal(stopped.intended, false)
    assert.deepEqual((await readDashboardState(userDirectory)).groupIds, ['456@lid', '789@g.us'])
  } finally { await admin.close() }

  const launchesAfterStop = []
  const second = createAdmin({ forkWorker(_path, args, options) {
    const worker = new Worker(args, options)
    launchesAfterStop.push(worker)
    return worker
  }, telegramForProfile:async () => ({}) })
  await new Promise(resolve => second.server.listen(0, '127.0.0.1', resolve))
  try {
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(launchesAfterStop.length, 0)
  } finally { await second.close() }

  await writeDashboardState(userDirectory, { ...state, mode:'real', allowReal:false })
  const unauthorized = []
  const third = createAdmin({ forkWorker(_path, args, options) {
    const worker = new Worker(args, options)
    unauthorized.push(worker)
    return worker
  }, telegramForProfile:async () => ({}) })
  await new Promise(resolve => third.server.listen(0, '127.0.0.1', resolve))
  try {
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(unauthorized.length, 0)
    const base = 'http://127.0.0.1:' + third.server.address().port
    let account
    for (let i = 0; i < 100; i++) {
      account = (await (await fetch(base + '/api/accounts')).json()).find(item => item.id === 'alice')
      if (account.issue) break
      await new Promise(resolve => setTimeout(resolve, 20))
    }
    assert.match(account.issue, /autorisée à nouveau/)
    const manual = await fetch(base + '/api/accounts/alice/start', { method:'POST',
      headers:{ Origin:base, 'X-Admin-Action':'1' }, body:JSON.stringify({ mode:'simulation' }) })
    assert.equal(manual.status, 202)
    assert.equal(unauthorized.length, 1)
    assert.deepEqual(unauthorized[0].args, ['--remote', '--choose-filling', '--user', 'alice'])
    assert.equal(unauthorized[0].dashboard.resume, false)
    assert.equal((await readDashboardState(userDirectory)).intended, false,
      'le nouveau démarrage désarme la période précédente avant le lancement du worker')
  } finally { await third.close() }
})
