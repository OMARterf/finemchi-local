import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalRuntime, formLinks } from '../runtime.js'
import { cleanPhone } from '../runtime-whatsapp.js'

const groupId = '12345@g.us'
const personalId = '67890@c.us'
const formUrl = 'https://docs.google.com/forms/d/e/FORM123/viewform'

async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('État attendu non atteint')
}

function mockDependencies(prepareForm, checkSubmitted = async () => false) {
  const sessions = []
  const pages = []
  const createSession = () => {
    const session = new EventEmitter()
    session.initialize = async () => { queueMicrotask(() => session.emit('ready')) }
    session.destroy = async () => {}
    session.getChats = async () => [
      { id: { _serialized: groupId }, name: 'Groupe' },
      { id: { _serialized: personalId }, name: 'Privé' }
    ]
    session.getChatById = async id => ({ id: { _serialized: id }, fetchMessages: async () => [] })
    sessions.push(session)
    return session
  }
  const browserDriver = {
    launch: async () => {
      const browser = new EventEmitter()
      browser.connected = true
      browser.newPage = async () => {
        const page = {
          closed: false,
          url: () => formUrl,
          isClosed() { return this.closed },
          async close() { this.closed = true },
          async bringToFront() {}
        }
        pages.push(page)
        return page
      }
      browser.close = async () => { browser.connected = false; browser.emit('disconnected') }
      browser.pages = async () => pages
      return browser
    }
  }
  return { sessions, pages, createSession, browserDriver, prepareForm, checkSubmitted }
}

function message(chatId, url, id = 'msg-1') {
  return { from: chatId, id: { _serialized: id }, timestamp: Math.ceil(Date.now() / 1000), body: url }
}

test('accepte seulement les liens Google Forms et valide le numéro de liaison', () => {
  assert.deepEqual(formLinks('Voir https://forms.gle/abc. et https://docs.google.com/forms/d/e/FORM123/viewform?x=1'),
    ['https://forms.gle/abc', 'https://docs.google.com/forms/d/e/FORM123/viewform?x=1'])
  assert.deepEqual(formLinks('https://example.com/forms/d/e/FORM123/viewform https://docs.google.com.evil.test/forms/d/e/X/viewform'), [])
  assert.equal(cleanPhone('+212 600 000 000'), '212600000000')
  assert.throws(() => cleanPhone('0600000000'), /numéro international/)
})

test('surveille plusieurs discussions, persiste les alias et évite les doublons après redémarrage', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async (_page, _job, _profile, { onOpened }) => {
      await onOpened(formUrl)
      return { title: 'Essai', answers: [] }
    }, async (_page, expected) => {
      assert.equal(expected, 'form:FORM123')
      return false
    })
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    await runtime.dispatch({ type: 'whatsapp.start' })
    await waitFor(() => runtime.getState().whatsapp.status === 'ready')
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'chat.select', chatId: personalId })
    await runtime.dispatch({ type: 'monitor.start' })
    deps.sessions[0].emit('message_create', message(groupId, 'https://forms.gle/abc'))
    deps.sessions[0].emit('message_create', message(personalId, formUrl, 'msg-2'))
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.equal(runtime.getState().queue.length, 0)
    assert.equal(runtime.getState().activeJob.url, 'https://forms.gle/abc')
    await assert.rejects(runtime.dispatch({ type: 'form.resume' }), /confirmation/)
    assert.equal(runtime.getState().activeJob.status, 'ready')
    await runtime.stop()

    const resumed = createLocalRuntime({ dataDir, ...deps })
    await resumed.start()
    assert.equal(resumed.getState().activeJob.status, 'uncertain')
    await waitFor(() => resumed.getState().whatsapp.status === 'ready')
    deps.sessions.at(-1).emit('message_create', message(personalId, formUrl, 'msg-3'))
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(resumed.getState().queue.length, 0)
    await resumed.dispatch({ type: 'form.cancel' })
    deps.sessions.at(-1).emit('message_create', message(groupId, 'https://forms.gle/abc', 'msg-4'))
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(resumed.getState().activeJob, null)
    assert.equal(resumed.getState().queue.length, 0)
    await resumed.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('annuler une question libère le formulaire suivant', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async (_page, job, _profile, { ask }) => {
      if (job.url.includes('FORM1')) await ask({ type: 'text', label: 'Nom ?', required: true, options: [], selected: [] })
      return { title: job.url, answers: [] }
    })
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    await runtime.dispatch({ type: 'whatsapp.start' })
    await waitFor(() => runtime.getState().whatsapp.status === 'ready')
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM1/viewform', 'first'))
    await waitFor(() => runtime.getState().question?.label === 'Nom ?')
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM2/viewform', 'second'))
    await waitFor(() => runtime.getState().queue.length === 1)
    await runtime.dispatch({ type: 'question.cancel' })
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.match(runtime.getState().activeJob.url, /FORM2/)
    await runtime.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('reprend un formulaire en pause dans le même onglet', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const calls = []
    const deps = mockDependencies(async (page, _job, _profile, { resume }) => {
      calls.push({ page, resume })
      if (!resume) throw Error('Connecte-toi dans Chrome.')
      return { title: 'Prêt', answers: [] }
    })
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    await runtime.dispatch({ type: 'whatsapp.start' })
    await waitFor(() => runtime.getState().whatsapp.status === 'ready')
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    deps.sessions[0].emit('message_create', message(groupId, formUrl))
    await waitFor(() => runtime.getState().activeJob?.status === 'paused')
    await runtime.dispatch({ type: 'form.resume' })
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.equal(calls[0].page, calls[1].page)
    assert.equal(calls[1].resume, true)
    await runtime.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('annuler pendant le lancement de Chrome laisse avancer la file', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async (_page, job) => ({ title: job.url, answers: [] }))
    const launch = deps.browserDriver.launch
    let releaseLaunch
    deps.browserDriver.launch = async () => {
      await new Promise(resolve => { releaseLaunch = resolve })
      return launch()
    }
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    await runtime.dispatch({ type: 'whatsapp.start' })
    await waitFor(() => runtime.getState().whatsapp.status === 'ready')
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM1/viewform', 'first'))
    await waitFor(() => typeof releaseLaunch === 'function')
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM2/viewform', 'second'))
    await waitFor(() => runtime.getState().queue.length === 1)
    await runtime.dispatch({ type: 'form.cancel' })
    releaseLaunch()
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.match(runtime.getState().activeJob.url, /FORM2/)
    await runtime.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('le rattrapage conserve les anciens messages reçus pendant un événement direct', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async (_page, job) => ({ title: job.url, answers: [] }))
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    await runtime.dispatch({ type: 'whatsapp.start' })
    await waitFor(() => runtime.getState().whatsapp.status === 'ready')
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    let releaseHistory
    deps.sessions[0].getChatById = async id => ({
      id: { _serialized: id },
      fetchMessages: () => new Promise(resolve => { releaseHistory = resolve })
    })
    await runtime.dispatch({ type: 'monitor.start' })
    await waitFor(() => typeof releaseHistory === 'function')
    const timestamp = Math.ceil(Date.now() / 1000) + 1
    deps.sessions[0].emit('message_create', { ...message(groupId, 'https://docs.google.com/forms/d/e/LIVE/viewform', 'live'), timestamp: timestamp + 1 })
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    releaseHistory([{ ...message(groupId, 'https://docs.google.com/forms/d/e/OFFLINE/viewform', 'older'), timestamp }])
    await waitFor(() => runtime.getState().queue.length === 1)
    assert.match(runtime.getState().queue[0].url, /OFFLINE/)
    await runtime.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('un onglet fermé garde le formulaire incertain jusqu’à confirmation manuelle', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async () => ({ title: 'Essai', answers: [] }), async () => assert.fail('Un onglet fermé ne doit pas être vérifié'))
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    await runtime.dispatch({ type: 'whatsapp.start' })
    await waitFor(() => runtime.getState().whatsapp.status === 'ready')
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    deps.sessions[0].emit('message_create', message(groupId, formUrl))
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    await deps.pages[0].close()
    await runtime.dispatch({ type: 'form.resume' })
    assert.equal(runtime.getState().activeJob.status, 'uncertain')
    await assert.rejects(runtime.dispatch({ type: 'form.resume' }), /Vérifie dans Google Forms/)
    await runtime.stop()
    const restored = createLocalRuntime({ dataDir, ...deps })
    await restored.start()
    assert.equal(restored.getState().activeJob.status, 'uncertain')
    await restored.dispatch({ type: 'form.confirmManual' })
    assert.equal(restored.getState().activeJob, null)
    await restored.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
