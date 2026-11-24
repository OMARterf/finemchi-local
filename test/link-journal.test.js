import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLinkJournal } from '../link-journal.js'

test('le journal persiste les liens avant traitement, déduplique et réarme une réclamation après reprise', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'link-journal-'))
  t.after(() => rm(directory, { recursive:true, force:true }))
  const journal = createLinkJournal(directory)
  await journal.begin({ period:'p1', startedAt:100, conversationId:'group@g.us', mode:'simulation', resume:false })
  await journal.observe('p1', [
    { messageId:'m1', urls:['https://docs.google.com/forms/d/e/form/viewform', 'https://docs.google.com/forms/d/e/form/viewform'], observedAt:110 },
    { messageId:'m1', urls:['https://forms.gle/other'], observedAt:110 }
  ], 120)
  assert.equal((await journal.snapshot('p1')).pending.length, 2)
  assert.equal(await journal.claim('p1', 'm1', 'https://docs.google.com/forms/d/e/form/viewform'), true)
  assert.equal(await journal.claim('p1', 'm1', 'https://docs.google.com/forms/d/e/form/viewform'), false)

  const restarted = createLinkJournal(directory)
  await restarted.begin({ period:'p1', startedAt:100, conversationId:'group@g.us', mode:'simulation', resume:true })
  assert.equal((await restarted.snapshot('p1')).pending[0].status, 'queued')
  assert.equal(await restarted.claim('p1', 'm1', 'https://docs.google.com/forms/d/e/form/viewform'), true)
  await restarted.complete('p1', 'm1', 'https://docs.google.com/forms/d/e/form/viewform')
  assert.equal((await restarted.snapshot('p1')).pending.length, 1)
  await restarted.observe('p1', [{ messageId:'m1', urls:['https://docs.google.com/forms/d/e/form/viewform'], observedAt:111 }], 121)
  assert.equal((await restarted.snapshot('p1')).pending.length, 1, 'un lien terminé reste dédupliqué après redémarrage')
})

test('une nouvelle période ne reprend pas la file précédente et une reprise doit correspondre au périmètre', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'link-journal-'))
  t.after(() => rm(directory, { recursive:true, force:true }))
  const journal = createLinkJournal(directory)
  await journal.begin({ period:'p1', startedAt:100, conversationId:'group@g.us', mode:'simulation', resume:false })
  await journal.observe('p1', [{ messageId:'m1', urls:['https://forms.gle/a'], observedAt:110 }], 120)
  await journal.begin({ period:'p2', startedAt:200, conversationId:'group@g.us', mode:'simulation', resume:false })
  assert.deepEqual((await journal.snapshot('p2')).pending, [])
  await assert.rejects(journal.begin({ period:'p1', startedAt:100, conversationId:'other@g.us', mode:'simulation', resume:true }))
})


test('les points de reprise de chaque discussion restent indépendants', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'journal-groupes-'))
  try {
    const journal = createLinkJournal(directory)
    await journal.begin({ period:'p', startedAt:100, conversationId:'1@g.us', conversationIds:['1@g.us', '2@g.us'], mode:'simulation' })
    await journal.observe('p', [], 200, '1@g.us')
    const state = await journal.observe('p', [], 100, '2@g.us')
    assert.equal(state.checkpoints['1@g.us'], 200)
    assert.equal(state.checkpoints['2@g.us'], 100)
    assert.equal(state.checkpoint, 100)
    const resumed = await journal.begin({ period:'p', startedAt:100, conversationId:'1@g.us', conversationIds:['1@g.us', '2@g.us'], mode:'simulation', resume:true })
    assert.equal(resumed.checkpoints['2@g.us'], 100)
    await assert.rejects(journal.begin({ period:'p', startedAt:100, conversationId:'1@g.us', conversationIds:['1@g.us'], mode:'simulation', resume:true }))
  } finally { await rm(directory, { recursive:true, force:true }) }
})
