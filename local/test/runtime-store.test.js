import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import * as nodeFs from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRuntimeStore } from '../runtime-store.js'

async function withDir(run) {
  const dir = await mkdtemp(join(tmpdir(), 'finemchi-store-'))
  try { await run(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

test('état absent : état vide', async () => {
  await withDir(async dir => {
    assert.equal(await createRuntimeStore(dir).read(), null)
  })
})

test('la sauvegarde garde la version précédente valide en .bak', async () => {
  await withDir(async dir => {
    const store = createRuntimeStore(dir)
    await store.write({ version: 1, doneKeys: ['a'] })
    await store.write({ version: 1, doneKeys: ['a', 'b'] })
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'state.json.bak'), 'utf8')).doneKeys, ['a'])
    assert.deepEqual((await store.read()).doneKeys, ['a', 'b'])
  })
})

test('un state.json corrompu ne remplace pas le .bak valide', async () => {
  await withDir(async dir => {
    const store = createRuntimeStore(dir)
    await store.write({ version: 1, doneKeys: ['a'] })
    await store.write({ version: 1, doneKeys: ['a', 'b'] })
    await writeFile(join(dir, 'state.json'), '{"version":1,"done')
    await store.write({ version: 1, doneKeys: ['a', 'b', 'c'] })
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'state.json.bak'), 'utf8')).doneKeys, ['a'])
  })
})

test('JSON corrompu : repli sur state.json.bak', async () => {
  await withDir(async dir => {
    const store = createRuntimeStore(dir)
    await store.write({ version: 1, doneKeys: ['a'] })
    await store.write({ version: 1, doneKeys: ['a', 'b'] })
    await writeFile(join(dir, 'state.json'), '{"version":1,"done')
    assert.deepEqual((await store.read()).doneKeys, ['a'])
  })
})

test('tout illisible : erreur claire, puis mise à l’écart sans suppression', async () => {
  await withDir(async dir => {
    const store = createRuntimeStore(dir)
    await writeFile(join(dir, 'state.json'), 'pas du json')
    await writeFile(join(dir, 'state.json.bak'), '{')
    await assert.rejects(store.read(), error => error.code === 'STATE_UNREADABLE' && /illisible/.test(error.message))
    await store.quarantine()
    const files = await readdir(dir)
    assert.equal(files.filter(name => name.includes('.corrompu-')).length, 2)
    assert.ok(!files.includes('state.json'))
    assert.equal(await store.read(), null)
  })
})

test('renommage : nouvelles tentatives sur EPERM/EBUSY puis succès', async () => {
  await withDir(async dir => {
    let calls = 0
    const rename = async (from, to) => {
      if (++calls <= 2) throw Object.assign(Error('verrouillé'), { code: calls === 1 ? 'EPERM' : 'EBUSY' })
      return nodeFs.rename(from, to)
    }
    const store = createRuntimeStore(dir, { fs: { rename }, retryDelayMs: 1 })
    await store.write({ version: 1, doneKeys: ['a'] })
    assert.equal(calls, 3)
    assert.deepEqual((await store.read()).doneKeys, ['a'])
    assert.deepEqual((await readdir(dir)).filter(name => name.endsWith('.tmp')), [])
  })
})

test('renommage : échec après les tentatives, et erreur non transitoire immédiate', async () => {
  await withDir(async dir => {
    let calls = 0
    const locked = createRuntimeStore(dir, {
      fs: { rename: async () => { calls++; throw Object.assign(Error('x'), { code: 'EPERM' }) } },
      retryDelayMs: 1,
      retries: 2
    })
    await assert.rejects(locked.write({ version: 1 }), { code: 'EPERM' })
    assert.equal(calls, 3)
    calls = 0
    const other = createRuntimeStore(dir, {
      fs: { rename: async () => { calls++; throw Object.assign(Error('x'), { code: 'ENOSPC' }) } },
      retryDelayMs: 1
    })
    await assert.rejects(other.write({ version: 1 }), { code: 'ENOSPC' })
    assert.equal(calls, 1)
  })
})
