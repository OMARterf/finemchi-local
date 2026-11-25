import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readDashboardState, writeDashboardState } from '../dashboard-state.js'

test('état de reprise isolé et mode lien prérempli conservé', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'dashboard-state-'))
  t.after(() => rm(directory, { recursive:true, force:true }))
  const initial = await readDashboardState(directory)
  assert.equal(initial.enabled, false)
  assert.equal(initial.allowReal, false)
  assert.equal(initial.mode, 'prefill')
  await writeDashboardState(directory, { mode:'prefill' })
  assert.equal((await readDashboardState(directory)).mode, 'prefill')
  await writeDashboardState(directory, { enabled:true, intended:true, allowReal:false, mode:'real', filling:'invalid',
    groupId:'not-a-chat', period:'period-1', startedAt:1 })
  const saved = await readDashboardState(directory)
  assert.equal(saved.enabled, true)
  assert.equal(saved.intended, true)
  assert.equal(saved.mode, 'real')
  assert.equal(saved.filling, '')
  assert.equal(saved.groupId, '')
  assert.deepEqual(await readdir(directory), ['.dashboard-state.json'])
})
