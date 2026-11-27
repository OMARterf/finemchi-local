import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createLocalRuntime, formLinks } from '../runtime.js'
import { LocalFormAnswerError } from '../forms.js'
import { cleanPhone } from '../runtime-whatsapp.js'
import { matchRankedDestination } from '../ranked-destinations.js'

const groupId = '12345@g.us'
const otherGroupId = '54321@g.us'
const personalId = '67890@c.us'
const formUrl = 'https://docs.google.com/forms/d/e/FORM123/viewform'

async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('État attendu non atteint')
}

const acknowledge = async (_question, answer) => ({ answer, applied: true })

function mockDependencies(prepareForm, checkSubmitted = async () => false) {
  const sessions = []
  const pages = []
  const createSession = () => {
    const session = new EventEmitter()
    session.initialize = async () => { queueMicrotask(() => session.emit('ready')) }
    session.destroy = async () => {}
    session.getChats = async () => [
      { id: { _serialized: groupId }, name: 'Groupe' },
      { id: { _serialized: otherGroupId }, name: 'Autre groupe' },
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
  return { sessions, pages, createSession, browserDriver, prepareForm, checkSubmitted, aiFetch: async () => new Response('{}') }
}

async function connectWhatsApp(runtime) {
  await runtime.dispatch({ type: 'whatsapp.setEnabled', enabled: true })
  await runtime.dispatch({ type: 'whatsapp.start' })
  await waitFor(() => runtime.getState().whatsapp.chats.length > 0)
}

function message(chatId, url, id = 'msg-1') {
  return { from: chatId, id: { _serialized: id }, timestamp: Math.ceil(Date.now() / 1000), body: url }
}

function fakeScheduleClock() {
  let now = Date.UTC(2026, 10, 26, 20)
  const timers = new Map()
  const next = () => timers.entries().next().value
  const fire = at => {
    const [id, timer] = next()
    assert.ok(at >= timer.due)
    now = at
    timers.delete(id)
    return timer.run()
  }
  return {
    now: () => now,
    setTimeout(run, delay) {
      assert.equal(timers.size, 0)
      const id = Symbol()
      timers.set(id, { run, due: now + delay })
      return id
    },
    clearTimeout: id => timers.delete(id),
    get pending() { return timers.size },
    fire,
    async advanceTo(at) {
      assert.ok(at >= now)
      while (next()?.[1].due <= at) await fire(next()[1].due)
      now = at
    }
  }
}

async function scheduleFixture(t, { saved = {}, detectForm = async () => ({ status: 'closed' }), prepareForm, secrets, aiFetch } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-programmation-'))
  const file = join(dataDir, 'state.json')
  await writeFile(file, JSON.stringify({ version: 1, ...saved }))
  const deps = mockDependencies(prepareForm)
  const launch = deps.browserDriver.launch
  const clock = fakeScheduleClock()
  const launches = []
  const navigations = []
  const notifications = []
  const states = []
  deps.browserDriver.launch = async () => {
    launches.push(clock.now())
    const browser = await launch()
    const newPage = browser.newPage
    browser.newPage = async () => {
      const tab = await newPage()
      tab.currentUrl = 'about:blank'
      tab.url = () => tab.currentUrl
      tab.goto = async url => { tab.currentUrl = url; navigations.push({ method: 'goto', url, at: clock.now(), tab }) }
      tab.reload = async () => { navigations.push({ method: 'reload', url: tab.url(), at: clock.now(), tab }) }
      return tab
    }
    return browser
  }
  const newRuntime = () => createLocalRuntime({
    dataDir, ...deps, detectForm, scheduleClock: clock, secrets, aiFetch: aiFetch ?? deps.aiFetch,
    onState: state => states.push(state), onNotify: notice => notifications.push(notice)
  })
  let runtime = newRuntime()
  t.after(async () => { await runtime.stop(); await rm(dataDir, { recursive: true, force: true }) })
  await runtime.start()
  return {
    deps, file, clock, launches, navigations, notifications, states,
    get runtime() { return runtime },
    set: (url, at) => runtime.dispatch({ type: 'schedule.set', url, at }),
    async restart() { await runtime.stop(); runtime = newRuntime(); await runtime.start() }
  }
}

test('programmation : valide le lien et l’heure, remplace les formulaires et garde les envois connus', async t => {
  const sent = 'form:ENVOYE'
  const cancelled = { id: 'annulé', key: 'short:ancien', url: 'https://forms.gle/ancien', status: 'cancelled' }
  const fixture = await scheduleFixture(t, {
    saved: { doneKeys: [sent], cancelled: [cancelled] },
    prepareForm: async (_tab, job, _profile, { ask }) => {
      if (job.url !== formUrl) await ask([{ label: 'Nom', type: 'text' }], acknowledge)
      return { title: 'Formulaire', answers: [] }
    }
  })
  const { runtime, clock, deps, file, set } = fixture
  await connectWhatsApp(runtime)
  await runtime.dispatch({ type: 'chat.select', chatId: groupId })
  await runtime.dispatch({ type: 'monitor.start' })
  deps.sessions[0].emit('message_create', message(groupId, `${formUrl}\nhttps://forms.gle/autre\nhttps://forms.gle/suivant`))
  await waitFor(() => runtime.getState().activeJob?.status === 'question')
  const now = clock.now()
  for (const url of ['https://example.com/viewform', formUrl.replace('viewform', 'edit'), null]) {
    await assert.rejects(set(url, now), { message: 'Colle un lien Google Forms (forms.gle/… ou docs.google.com/forms/…).' })
  }
  for (const at of [NaN, Infinity, String(now)]) await assert.rejects(set(formUrl, at), /heure d’ouverture valide/)
  await assert.rejects(set(formUrl, now + 7 * 86400000 + 1), /7 prochains jours/)
  await assert.rejects(set(formUrl, now - 3600001), /depuis plus d’une heure/)
  await assert.rejects(set(formUrl.replace('FORM123', 'ENVOYE'), now), { message: 'Ce formulaire a déjà été envoyé.' })
  assert.equal(runtime.getState().activeJob.status, 'question')
  assert.equal(runtime.getState().parked.length, 1)
  assert.equal(runtime.getState().queue.length, 1)
  const at = now - 1000
  const state = await set('  ' + formUrl + '  ', at)
  assert.deepEqual(state.schedule, { url: formUrl, at, status: 'waiting', reloads: 0, openedAt: null, error: null })
  assert.equal(state.activeJob, null)
  assert.deepEqual(state.questions, [])
  assert.deepEqual([state.queue, state.parked, state.cancelled], [[], [], []])
  assert.equal(deps.pages.length, 2)
  assert.ok(deps.pages.every(tab => tab.closed))
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).doneKeys, [sent])
  await clock.advanceTo(now)
  assert.equal(fixture.navigations[0].at, now)
})

test('programmation : ouvre à 20 s, recharge à 3 s puis à 1 s et garde la cause des erreurs', async t => {
  let probes = 0
  const { runtime, clock, launches, navigations, states, set } = await scheduleFixture(t, {
    detectForm: async () => ++probes === 2 ? { status: 'unknown', error: 'Connexion Google requise.' } : { status: 'closed' }
  })
  const at = clock.now() + 30000
  await set(formUrl, at)
  const count = states.length
  await clock.advanceTo(at - 20001)
  assert.deepEqual(launches, [])
  assert.equal(states.length, count)
  await clock.advanceTo(at - 20000)
  assert.deepEqual(launches, [at - 20000])
  assert.equal(runtime.getState().schedule.status, 'waiting')
  assert.equal(runtime.getState().schedule.reloads, 0)
  await clock.advanceTo(at - 17000)
  assert.equal(runtime.getState().schedule.error, 'Connexion Google requise.')
  await clock.advanceTo(at - 14000)
  assert.equal(runtime.getState().schedule.error, null)
  await clock.advanceTo(at + 2000)
  assert.deepEqual(navigations.map(nav => nav.at - at), [-20000, -17000, -14000, -11000, -8000, -5000, -2000, 0, 1000, 2000])
  assert.deepEqual(navigations.map(nav => nav.method), ['goto', ...Array(9).fill('reload')])
  assert.equal(runtime.getState().schedule.status, 'reloading')
  assert.equal(runtime.getState().schedule.reloads, 9)
  assert.equal(clock.pending, 1)
})

test('programmation : le lien ouvert passe par la file et réutilise l’onglet, en priorité sur WhatsApp', async t => {
  const url = 'https://forms.gle/programme'
  let probe = 0
  const prepared = []
  const { runtime, clock, deps, navigations, states, set } = await scheduleFixture(t, {
    detectForm: async tab => {
      if (++probe === 1) {
        tab.currentUrl = formUrl.replace('viewform', 'closedform')
        return { status: 'closed' }
      }
      tab.currentUrl = formUrl
      return { status: 'open' }
    },
    prepareForm: async (tab, job, _profile, { resume, opened, onOpened }) => {
      prepared.push({ tab, job, resume, opened })
      await onOpened(tab.url())
      return { title: 'Formulaire programmé', answers: [] }
    }
  })
  const at = clock.now() + 20000
  await set(url, at)
  await connectWhatsApp(runtime)
  await runtime.dispatch({ type: 'chat.select', chatId: groupId })
  await runtime.dispatch({ type: 'monitor.start' })
  deps.sessions[0].emit('message_create', message(groupId, `${url}\n${formUrl}\nhttps://forms.gle/whatsapp`))
  await waitFor(() => runtime.getState().queue.length === 2)
  assert.equal(runtime.getState().activeJob, null)
  await clock.advanceTo(at - 17000)
  await waitFor(() => runtime.getState().activeJob?.status === 'ready')
  const state = runtime.getState()
  assert.deepEqual(state.schedule, { url, at, status: 'open', reloads: 1, openedAt: at - 17000, error: null })
  assert.ok(states.some(({ schedule, queue }) => schedule?.status === 'open' && queue[0]?.url === url))
  assert.deepEqual(state.activeJob.aliases, ['form:FORM123'])
  assert.deepEqual(state.queue.map(job => job.url), ['https://forms.gle/whatsapp'])
  assert.equal(prepared.length, 1)
  assert.equal(prepared[0].tab, deps.pages[0])
  assert.ok(!prepared[0].resume)
  assert.equal(prepared[0].opened, true)
  assert.equal(deps.pages.length, 1)
  assert.deepEqual(navigations.map(nav => [nav.method, nav.url]), [['goto', url], ['goto', url]])
  assert.equal(clock.pending, 0)
})

test('programmation : le lien court redirigé vers un formulaire envoyé est écarté avant le remplissage', async t => {
  const { runtime, clock, deps, file, set } = await scheduleFixture(t, {
    saved: { doneKeys: ['form:FORM123'] },
    detectForm: async tab => { tab.currentUrl = formUrl; return { status: 'open' } },
    prepareForm: () => assert.fail('Un formulaire envoyé ne doit jamais être repris')
  })
  const url = 'https://forms.gle/deja-envoye'
  await set(url, clock.now() + 20000)
  await clock.advanceTo(clock.now())
  assert.equal(runtime.getState().schedule, null)
  assert.equal(runtime.getState().activeJob, null)
  assert.equal(runtime.getState().notice, 'Ce formulaire a déjà été envoyé.')
  assert.equal(clock.pending, 0)
  assert.equal(deps.pages[0].closed, true)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).doneKeys, ['form:FORM123', 'short:/deja-envoye'])
  await assert.rejects(set(url, clock.now()), { message: 'Ce formulaire a déjà été envoyé.' })
})

test('programmation : rechargement immédiat, pas de chevauchement et annulation pendant la navigation', async t => {
  const { runtime, clock, deps, navigations, set } = await scheduleFixture(t)
  const at = clock.now() + 120000
  await set(formUrl, at)
  await runtime.dispatch({ type: 'schedule.reloadNow' })
  await waitFor(() => navigations.length === 1)
  assert.equal(navigations[0].at, at - 120000)
  assert.equal(runtime.getState().schedule.reloads, 1)
  await clock.advanceTo(at - 20001)
  assert.equal(navigations.length, 1)
  let release
  deps.pages[0].reload = () => new Promise(resolve => { release = resolve })
  const inFlight = clock.fire(at - 20000)
  assert.equal(runtime.getState().schedule.reloads, 2)
  await runtime.dispatch({ type: 'schedule.reloadNow' })
  assert.equal(runtime.getState().schedule.reloads, 2)
  await runtime.dispatch({ type: 'schedule.cancel' })
  assert.equal(clock.pending, 0)
  assert.equal(deps.pages[0].closed, true)
  release()
  await inFlight
  await clock.advanceTo(at + 3600000)
  assert.equal(clock.pending, 0)
  assert.equal(runtime.getState().schedule, null)
})

test('programmation : abandonne exactement après une heure même pendant un rechargement', async t => {
  const { runtime, clock, deps, notifications, file, set } = await scheduleFixture(t)
  const at = clock.now()
  await set(formUrl, at)
  await clock.advanceTo(at)
  let release
  deps.pages[0].reload = () => new Promise(resolve => { release = resolve })
  const inFlight = clock.fire(at + 3599999)
  assert.equal(runtime.getState().schedule.status, 'reloading')
  assert.deepEqual(notifications, [])
  await clock.advanceTo(at + 3600000)
  assert.equal(runtime.getState().schedule.status, 'abandoned')
  assert.equal(deps.pages[0].closed, true)
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0].title, 'Finemchi : formulaire abandonné')
  assert.equal(JSON.parse(await readFile(file, 'utf8')).schedule.status, 'abandoned')
  release()
  await inFlight
  assert.equal(clock.pending, 0)
})

test('programmation : stop efface le minuteur, le redémarrage reprend, une échéance dépassée abandonne', async t => {
  const fixture = await scheduleFixture(t)
  const { clock, launches, deps, notifications, set } = fixture
  const at = clock.now() + 30000
  await set(formUrl, at)
  await fixture.runtime.stop()
  assert.equal(clock.pending, 0)
  await clock.advanceTo(at - 20000)
  assert.deepEqual(launches, [])
  await fixture.restart()
  assert.equal(fixture.runtime.getState().schedule.status, 'waiting')
  await clock.advanceTo(at - 20000)
  assert.deepEqual(launches, [at - 20000])
  await clock.advanceTo(at - 17000)
  await fixture.runtime.stop()
  assert.equal(clock.pending, 0)
  assert.equal(deps.pages[0].closed, true)
  await clock.advanceTo(at + 3600000)
  await fixture.restart()
  assert.equal(fixture.runtime.getState().schedule.status, 'abandoned')
  assert.equal(fixture.runtime.getState().schedule.reloads, 1)
  assert.equal(clock.pending, 0)
  assert.equal(notifications.length, 1)
})

test('documents : valide les cases, le format, la signature et la taille avant de remplacer', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-documents-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const profile = { fields: [], pdfDirectory: 'Ancien dossier', pdfMappings: { CV: 'cv.pdf' } }
  await writeFile(join(dataDir, 'state.json'), JSON.stringify({ version: 1, profile }))
  const runtime = createLocalRuntime({ dataDir })
  await runtime.start()
  assert.deepEqual(runtime.getState().documents, { scolarite: null, cin: null, anglais: null, honneur: null, charte: null })
  assert.deepEqual(runtime.getState().documentSlots.map(({ id }) => id), ['scolarite', 'cin', 'anglais', 'honneur', 'charte'])
  const set = (name, slot = 'cin') => runtime.dispatch({ type: 'documents.set', slot, path: join(dataDir, name) })
  const remove = slot => runtime.dispatch({ type: 'documents.remove', slot })
  await writeFile(join(dataDir, 'Carte nationale.PDF'), '%PDF-1.4\noriginal')
  await writeFile(join(dataDir, 'texte.txt'), '%PDF-1.4')
  await writeFile(join(dataDir, 'faux.pdf'), 'Ce fichier est du texte.')
  await writeFile(join(dataDir, 'grand.pdf'), '%PDF-1.4')
  await truncate(join(dataDir, 'grand.pdf'), 20 * 1024 * 1024 + 1)
  await mkdir(join(dataDir, 'dossier.pdf'))
  await assert.rejects(set('Carte nationale.PDF', 'inconnue'), { message: 'Case de document inconnue.' })
  await assert.rejects(remove('../cin'), { message: 'Case de document inconnue.' })
  const file = join(dataDir, 'documents', 'cin', 'Carte nationale.PDF')
  assert.deepEqual((await set('Carte nationale.PDF')).documents.cin, { name: 'Carte nationale.PDF', file })
  for (const name of ['texte.txt', 'faux.pdf', 'absent.pdf', 'dossier.pdf']) {
    await assert.rejects(set(name), { message: 'Choisis un fichier PDF.' })
  }
  await assert.rejects(set('grand.pdf'), { message: 'Ce PDF dépasse 20 Mo.' })
  assert.equal(await readFile(file, 'utf8'), '%PDF-1.4\noriginal')
  await writeFile(join(dataDir, 'Nouvelle carte.pdf'), '%PDF-1.7\nremplacement')
  await set('Nouvelle carte.pdf')
  const replaced = join(dataDir, 'documents', 'cin', 'Nouvelle carte.pdf')
  assert.equal(await readFile(replaced, 'utf8'), '%PDF-1.7\nremplacement')
  await assert.rejects(readFile(file), { code: 'ENOENT' })
  await runtime.stop()

  const restored = createLocalRuntime({ dataDir })
  await restored.start()
  assert.deepEqual(restored.getState().profile, profile)
  assert.deepEqual(restored.getState().documents.cin, { name: 'Nouvelle carte.pdf', file: replaced })
  assert.equal((await restored.dispatch({ type: 'documents.remove', slot: 'cin' })).documents.cin, null)
  await assert.rejects(readFile(replaced), { code: 'ENOENT' })
  await restored.stop()
  assert.equal(JSON.parse(await readFile(join(dataDir, 'state.json'), 'utf8')).documents.cin, null)
})

test('documents : l’ancienne copie (documents/anglais.pdf) reprend son nom d’origine', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-documents-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  await mkdir(join(dataDir, 'documents'))
  await writeFile(join(dataDir, 'documents', 'anglais.pdf'), '%PDF-1.4\nielts')
  await writeFile(join(dataDir, 'state.json'), JSON.stringify({ version: 1, documents: { anglais: { name: 'Certificat anglais.pdf', file: 'ancien' } } }))
  const runtime = createLocalRuntime({ dataDir })
  await runtime.start()
  const file = join(dataDir, 'documents', 'anglais', 'Certificat anglais.pdf')
  assert.deepEqual(runtime.getState().documents.anglais, { name: 'Certificat anglais.pdf', file })
  assert.equal(await readFile(file, 'utf8'), '%PDF-1.4\nielts')
  await assert.rejects(readFile(join(dataDir, 'documents', 'anglais.pdf')), { code: 'ENOENT' })
  await runtime.stop()
})

test('destinations : migre cinq rangs, refuse les doublons et garde la ligne vide', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-destinations-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const path = join(dataDir, 'state.json')
  const previous = ['France', '', 'Italie', 'Espagne', 'Portugal']
  await writeFile(path, JSON.stringify({ version: 1, destinations: previous }))
  const runtime = createLocalRuntime({ dataDir })
  await runtime.start()
  assert.deepEqual(runtime.getState().destinations, previous.slice(0, 3))
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).destinations, previous.slice(0, 3))
  const save = destinations => runtime.dispatch({ type: 'destinations.save', destinations })
  await assert.rejects(save(['Portugal', '', 'Brésil', '']), { message: 'Trois destinations au plus.' })
  await assert.rejects(save(['Portugal', 'portugal']), { message: 'Un pays apparaît deux fois.' })
  await assert.rejects(save(['Brésil', '', ' BRESIL ']), { message: 'Un pays apparaît deux fois.' })
  assert.deepEqual(runtime.getState().destinations, previous.slice(0, 3))
  assert.deepEqual((await save(['', '', ''])).destinations, ['', '', ''])
  const ranking = ['Portugal', '', 'Brésil']
  assert.deepEqual((await save(ranking)).destinations, ranking)
  await runtime.stop()
})

test('un rang vide ou au-delà du troisième choisit l’option Aucun disponible', () => {
  const destinations = ['Portugal', '', 'Brésil']
  for (const label of ['2e choix de pays', '4e choix de pays', '5e choix de pays']) {
    for (const none of ['Aucun', 'AUCUNE', 'None', 'N/A']) {
      assert.equal(matchRankedDestination({ label, kind: 'choice', options: ['Portugal', none] }, destinations), none)
    }
    assert.equal(matchRankedDestination({ label, kind: 'choice', options: ['Portugal'] }, destinations), null)
    assert.equal(matchRankedDestination({ label, kind: 'text' }, destinations), null)
  }
})

test('la fiche limite le programme et le niveau d’anglais aux valeurs proposées', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-fiche-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const runtime = createLocalRuntime({ dataDir })
  await runtime.start()
  const save = (label, value) => runtime.dispatch({ type: 'profile.save', profile: { fields: [{ labels: [label], value }] } })
  await assert.rejects(save('Type de programme', 'Autre'), /programme/)
  await assert.rejects(save('English level', 'C3'), /anglais/)
  for (const value of ['', ...runtime.getState().exchangeOptions.programs]) await save('Programme', value)
  for (const value of ['', 'A1', 'A2', 'B1', 'B2', 'C1', 'C2']) await save('Niveau en anglais', value)
  await runtime.stop()
})

test('WhatsApp désactivé refuse les démarrages, ferme la session et efface les points de reprise', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-whatsapp-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const deps = mockDependencies()
  const runtime = createLocalRuntime({ dataDir, ...deps })
  await runtime.start()
  assert.equal(runtime.getState().whatsappEnabled, false)
  assert.equal(deps.sessions.length, 0)
  const enabled = value => runtime.dispatch({ type: 'whatsapp.setEnabled', enabled: value })
  for (const value of [null, undefined, 'false', 1]) await assert.rejects(enabled(value), /invalide/)
  for (const type of ['monitor.start', 'whatsapp.start', 'whatsapp.pair']) {
    await assert.rejects(runtime.dispatch({ type }), { message: 'Active WhatsApp dans les réglages.' })
  }
  await connectWhatsApp(runtime)
  await runtime.dispatch({ type: 'chat.select', chatId: groupId })
  await runtime.dispatch({ type: 'monitor.start' })
  const client = deps.sessions[0]
  let destroyed = false
  client.destroy = async () => {
    destroyed = true
    client.emit('disconnected', 'NAVIGATION')
  }
  client.emit('message_create', message(groupId, 'Message sans lien'))
  const off = await enabled(false)
  assert.equal(destroyed, true)
  assert.equal(off.monitoring, false)
  assert.deepEqual(off.whatsapp, { status: 'idle', pairingCode: '', chats: [] })
  const saved = JSON.parse(await readFile(join(dataDir, 'state.json'), 'utf8'))
  assert.equal(saved.monitorSince, null)
  assert.deepEqual(saved.checkpoints, {})
  client.emit('message_create', message(groupId, formUrl))
  assert.equal(runtime.getState().activeJob, null)
  await assert.rejects(runtime.dispatch({ type: 'monitor.start' }), /Active WhatsApp/)
  await runtime.stop()
  const restored = createLocalRuntime({ dataDir, ...deps })
  await restored.start()
  assert.equal(restored.getState().whatsappEnabled, false)
  assert.equal(deps.sessions.length, 1)
  await restored.stop()
})

test('la migration WhatsApp tient compte de l’écoute et des discussions déjà sélectionnées', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-migration-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const cases = [
    [{}, false, [], 0],
    [{ selectedChatIds: [personalId] }, true, [], 0],
    [{ selectedChatIds: [personalId, otherGroupId, groupId] }, true, [otherGroupId], 0],
    [{ monitoring: true }, true, [], 1],
    [{ whatsappEnabled: false, monitoring: true, selectedChatIds: [groupId] }, false, [groupId], 0]
  ]
  for (const [previous, enabled, selection, sessions] of cases) {
    await writeFile(join(dataDir, 'state.json'), JSON.stringify({ version: 1, ...previous }))
    const deps = mockDependencies()
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    assert.equal(runtime.getState().whatsappEnabled, enabled)
    assert.deepEqual(runtime.getState().selectedChatIds, selection)
    assert.equal(deps.sessions.length, sessions)
    await runtime.stop()
  }
})

test('en mode Assisté, ai.save lance la vérification et publie son résultat sans attendre la réponse', async t => {
  let key = ''
  const secrets = { get: async () => key, set: async (_provider, value) => { key = value } }
  let respond
  const { runtime, states, file } = await scheduleFixture(t, { secrets, aiFetch: () => new Promise(resolve => { respond = resolve }) })
  await runtime.dispatch({ type: 'ai.save', mode: 'assisted', provider: 'deepseek', key: 'essai' })
  assert.equal(typeof respond, 'function')
  assert.equal(runtime.getState().aiStatus, '')
  respond(new Response('{}'))
  await waitFor(() => states.at(-1)?.aiStatus === 'ok')
  assert.equal(runtime.getState().aiStatus, 'ok')
  await waitFor(async () => JSON.parse(await readFile(file, 'utf8')).aiStatus === 'ok')
})

test('en mode désactivé, ai.save ne lance aucun appel et une ancienne vérification ne remplace pas la plus récente', async t => {
  const calls = []
  const { runtime, notifications } = await scheduleFixture(t, {
    secrets: { get: async () => 'essai' },
    aiFetch: (_url, { signal }) => new Promise(resolve => { calls.push({ resolve, signal }) })
  })
  const saveAi = mode => runtime.dispatch({ type: 'ai.save', mode, provider: 'deepseek', key: '' })
  await saveAi('off')
  assert.equal(calls.length, 0)
  await saveAi('assisted')
  await saveAi('assisted')
  assert.equal(calls.length, 2)
  calls[1].resolve(new Response('{}'))
  await waitFor(() => runtime.getState().aiStatus === 'ok')
  calls[0].resolve(new Response(null, { status: 401 }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(runtime.getState().aiStatus, 'ok')
  assert.deepEqual(notifications, [])
})

test('vérifie au démarrage, à l’armement et pendant la préparation, avec une notification par changement', async t => {
  const calls = []
  const { runtime, clock, navigations, notifications, set } = await scheduleFixture(t, {
    saved: { ai: { mode: 'auto', provider: 'deepseek' } },
    secrets: { get: async () => 'essai' },
    aiFetch: () => new Promise(resolve => { calls.push(resolve) }),
    detectForm: async () => ({ status: 'open' }),
    prepareForm: async () => ({ title: 'Essai', answers: [] })
  })
  await waitFor(() => calls.length === 1)
  calls[0](new Response(null, { status: 401 }))
  await waitFor(() => runtime.getState().aiStatus === 'http 401')
  assert.equal(notifications[0].body, 'Clé DeepSeek refusée : l’IA ne pourra pas proposer de réponses.')

  const at = clock.now() + 120000
  await set(formUrl, at)
  await waitFor(() => calls.length === 2)
  assert.deepEqual(navigations, [])
  calls[1](new Response(null, { status: 401 }))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(notifications.length, 1)

  await clock.advanceTo(at - 20000)
  await waitFor(() => runtime.getState().activeJob?.status === 'ready')
  assert.equal(calls.length, 3)
  calls[2](new Response(null, { status: 402 }))
  await waitFor(() => runtime.getState().aiStatus === 'http 402')
  assert.equal(notifications.length, 2)
  assert.match(notifications[1].body, /Crédit DeepSeek épuisé/)
})

test('les clés IA restent hors de l’état et une correspondance ne se mémorise que sur confirmation inchangée', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-ai-'))
  const keys = {}
  const secrets = { get: async provider => keys[provider] || '', set: async (provider, key) => { keys[provider] = key }, clear: async provider => { delete keys[provider] } }
  const seen = []
  try {
    const deps = mockDependencies(async (_page, _job, _profile, { ask, ai }) => {
      seen.push(ai)
      await ask([{ type: 'text', label: 'Question', suggestedAnswer: 'Alice', rememberSuggestion: { key: 'form:question', fieldLabel: 'Nom', value: 'Alice' } }], acknowledge)
      return { title: 'Essai', answers: [] }
    })
    const runtime = createLocalRuntime({ dataDir, ...deps, secrets })
    await runtime.start()
    await runtime.dispatch({ type: 'profile.save', profile: { fields: [{ labels: ['Nom'], value: 'Alice' }] } })
    await runtime.dispatch({ type: 'ai.save', mode: 'assisted', provider: 'deepseek', key: 'secret-test' })
    assert.equal(runtime.getState().ai.keyPresent, true)
    assert.doesNotMatch(JSON.stringify(runtime.getState()), /secret-test/)
    assert.doesNotMatch(await readFile(join(dataDir, 'state.json'), 'utf8'), /secret-test/)
    await connectWhatsApp(runtime)
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM1/viewform', 'first'))
    await waitFor(() => runtime.getState().questions[0])
    await runtime.dispatch({ type: 'question.answer', id: runtime.getState().questions[0].id, answer: 'Autre', remember: true })
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.deepEqual(runtime.getState().aiRemembered, {})
    await runtime.dispatch({ type: 'form.cancel' })
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM2/viewform', 'second'))
    await waitFor(() => runtime.getState().questions[0])
    await runtime.dispatch({ type: 'question.answer', id: runtime.getState().questions[0].id, answer: 'Alice', remember: true })
    assert.equal(runtime.getState().aiRemembered['form:question'], 'Nom')
    assert.equal(seen[0].mode, 'assisted')
    await runtime.stop()
    const restored = createLocalRuntime({ dataDir, ...deps, secrets })
    await restored.start()
    assert.equal(restored.getState().aiRemembered['form:question'], 'Nom')
    await restored.dispatch({ type: 'ai.clearKey', provider: 'deepseek' })
    assert.equal(restored.getState().ai.keyPresent, false)
    await restored.stop()
  } finally { await rm(dataDir, { recursive: true, force: true }) }
})

test('statut IA stocké, associations transmises sans clé, réponse retenue sans doublon et résultats copiés', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-save-'))
  const seen = []
  let n = 0
  try {
    const deps = mockDependencies(async (_page, _job, _profile, { ask, ai }) => {
      seen.push(ai)
      if (n++ === 0) { await ai.suggest?.({}); await ask([{ type: 'text', label: 'Ville' }], acknowledge) }
      else await ask([{ type: 'text', label: 'ville' }], acknowledge)
      return { title: 'Essai', answers: [], invented: ['Pays'], empty: ['Âge'], notice: 'Bouton inconnu' }
    })
    const secrets = { get: async () => 'k', set: async () => {}, clear: async () => {} }
    const runtime = createLocalRuntime({ dataDir, ...deps, secrets, suggest: async ({ onStatus }) => { onStatus('http 401'); return new Map() } })
    await runtime.start()
    await runtime.dispatch({ type: 'profile.save', profile: { fields: [] } })
    await runtime.dispatch({ type: 'ai.save', mode: 'assisted', provider: 'deepseek', key: '' })
    await connectWhatsApp(runtime)
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM1/viewform', 'a'))
    await waitFor(() => runtime.getState().questions[0])
    assert.equal(runtime.getState().aiStatus, 'http 401')
    await runtime.dispatch({ type: 'question.answer', id: runtime.getState().questions[0].id, answer: 'Tunis', saveAnswer: true })
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    const job = runtime.getState().activeJob
    assert.deepEqual([job.invented, job.empty, job.notice], [['Pays'], ['Âge'], 'Bouton inconnu'])
    assert.deepEqual(runtime.getState().profile.fields, [{ labels: ['Ville'], value: 'Tunis' }])
    await runtime.dispatch({ type: 'form.cancel' })
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM2/viewform', 'b'))
    await waitFor(() => runtime.getState().questions[0])
    await runtime.dispatch({ type: 'question.answer', id: runtime.getState().questions[0].id, answer: 'Sfax', saveAnswer: true })
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.deepEqual(runtime.getState().profile.fields, [{ labels: ['Ville'], value: 'Tunis' }])
    await runtime.dispatch({ type: 'form.cancel' })
    await runtime.dispatch({ type: 'ai.save', mode: 'off', provider: 'deepseek', key: '' })
    n = 1
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM3/viewform', 'c'))
    await waitFor(() => runtime.getState().questions[0])
    assert.equal(seen.at(-1).mode, 'off')
    assert.deepEqual(seen.at(-1).remembered, {})
    await runtime.stop()
  } finally { await rm(dataDir, { recursive: true, force: true }) }
})

test('accepte seulement les liens Google Forms et valide le numéro de liaison', () => {
  assert.deepEqual(formLinks('Voir https://forms.gle/abc. et https://docs.google.com/forms/d/e/FORM123/viewform?x=1'),
    ['https://forms.gle/abc', 'https://docs.google.com/forms/d/e/FORM123/viewform?x=1'])
  assert.deepEqual(formLinks('https://example.com/forms/d/e/FORM123/viewform https://docs.google.com.evil.test/forms/d/e/X/viewform'), [])
  assert.equal(cleanPhone('+212 600 000 000'), '212600000000')
  assert.throws(() => cleanPhone('0600000000'), /numéro international/)
})

test('remplace le groupe écouté, persiste les alias et évite les doublons après redémarrage', async () => {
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
    await connectWhatsApp(runtime)
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    await assert.rejects(runtime.dispatch({ type: 'chat.select', chatId: personalId }), /inconnue/)
    const earliest = Date.now() - 5 * 60 * 1000
    await runtime.dispatch({ type: 'chat.select', chatId: otherGroupId })
    assert.deepEqual(runtime.getState().selectedChatIds, [otherGroupId])
    const saved = JSON.parse(await readFile(join(dataDir, 'state.json'), 'utf8'))
    assert.ok(saved.checkpoints[otherGroupId] >= earliest && saved.checkpoints[otherGroupId] <= Date.now() - 5 * 60 * 1000)
    deps.sessions[0].emit('message_create', message(groupId, 'https://forms.gle/ancien'))
    deps.sessions[0].emit('message_create', message(otherGroupId, 'https://forms.gle/abc'))
    deps.sessions[0].emit('message_create', message(otherGroupId, formUrl, 'msg-2'))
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
    assert.deepEqual(resumed.getState().selectedChatIds, [otherGroupId])
    deps.sessions.at(-1).emit('message_create', message(otherGroupId, formUrl, 'msg-3'))
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(resumed.getState().queue.length, 0)
    await resumed.dispatch({ type: 'form.cancel' })
    deps.sessions.at(-1).emit('message_create', message(otherGroupId, 'https://forms.gle/abc', 'msg-4'))
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.equal(resumed.getState().activeJob, null)
    assert.equal(resumed.getState().queue.length, 0)
    await resumed.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('un lot a des identifiants stables et ne retient que la réponse de la carte validée', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-lot-'))
  const labels = ['Première question', 'Deuxième question', 'Troisième question']
  const deps = mockDependencies(async (_page, _job, _profile, { ask }) => {
    await ask(labels.map(label => ({ label, type: 'text', suggestedAnswer: 'Alice',
      rememberSuggestion: { key: label, fieldLabel: 'Nom', value: 'Alice' }
    })), async (question, answer) => {
      if (answer === 'Invalide') throw new LocalFormAnswerError('Google Forms a refusé la réponse.')
      return acknowledge(question, answer)
    })
    return { title: 'Essai', answers: [] }
  })
  const runtime = createLocalRuntime({ dataDir, ...deps })
  t.after(async () => {
    await runtime.stop()
    await rm(dataDir, { recursive: true, force: true })
  })
  await runtime.start()
  await runtime.dispatch({ type: 'profile.save', profile: { fields: [{ labels: ['Nom'], value: 'Alice' }] } })
  await connectWhatsApp(runtime)
  await runtime.dispatch({ type: 'chat.select', chatId: groupId })
  await runtime.dispatch({ type: 'monitor.start' })
  deps.sessions[0].emit('message_create', message(groupId, formUrl))
  await waitFor(() => runtime.getState().questions.length === 3)
  const ids = runtime.getState().questions.map(question => question.id)
  assert.equal(ids.every(id => typeof id === 'string' && id.length > 0), true)
  assert.equal(new Set(ids).size, 3)
  await assert.rejects(runtime.dispatch({ type: 'question.answer', answer: 'Alice' }), /Aucune question/)
  await assert.rejects(runtime.dispatch({ type: 'question.answer', id: 'inconnue', answer: 'Alice' }), /Aucune question/)

  const answer = (id, answer, flags = {}) => runtime.dispatch({ type: 'question.answer', id, answer, ...flags })
  await answer(ids[1], 'Invalide', { saveAnswer: true, remember: true })
  assert.deepEqual(runtime.getState().questions.map(question => question.error), ['', 'Google Forms a refusé la réponse.', ''])
  assert.deepEqual(runtime.getState().questions.map(question => question.status), ['open', 'open', 'open'])
  assert.equal(runtime.getState().profile.fields.length, 1)
  await answer(ids[1], 'Alice', { saveAnswer: true, remember: true })
  assert.deepEqual(runtime.getState().aiRemembered, { [labels[1]]: 'Nom' })
  assert.deepEqual(runtime.getState().profile.fields, [
    { labels: ['Nom'], value: 'Alice' },
    { labels: [labels[1]], value: 'Alice' }
  ])
  assert.equal(runtime.getState().activeJob.status, 'question')
  assert.deepEqual(runtime.getState().questions.map(question => question.id), ids)
  assert.deepEqual(runtime.getState().questions.map(question => question.status), ['open', 'done', 'open'])
  await runtime.dispatch({ type: 'question.edit', id: ids[1] })
  await Promise.all([answer(ids[0], 'Première'), answer(ids[2], 'Troisième')])
  assert.equal(runtime.getState().activeJob.status, 'question')
  assert.equal(runtime.getState().questions[1].answer, 'Alice')
  await answer(ids[1], 'Modifiée')
  await waitFor(() => runtime.getState().activeJob.status === 'ready')
  assert.deepEqual(runtime.getState().questions.map(question => question.answer), ['Première', 'Modifiée', 'Troisième'])
})

for (const close of [false, true]) {
  test(close ? 'stop rejette toutes les réponses du lot en attente' : 'annuler rejette toutes les réponses du lot en attente', async t => {
    const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-annulation-lot-'))
    let rejection
    const deps = mockDependencies(async (_page, _job, _profile, { ask }) => {
      try {
        await ask(['A', 'B', 'C'].map(label => ({ label, type: 'text' })), () => new Promise(() => {}))
      } catch (error) {
        rejection = error
        throw error
      }
    })
    const runtime = createLocalRuntime({ dataDir, ...deps })
    t.after(async () => {
      if (!close || !rejection) await runtime.stop()
      await rm(dataDir, { recursive: true, force: true })
    })
    await runtime.start()
    await connectWhatsApp(runtime)
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    deps.sessions[0].emit('message_create', message(groupId, formUrl))
    await waitFor(() => runtime.getState().questions.length === 3)
    const [first, second, third] = runtime.getState().questions
    const messageText = close ? /Application fermée/ : /Préparation annulée/
    const rejected = [first, second].map(({ id }) =>
      assert.rejects(runtime.dispatch({ type: 'question.answer', id, answer: 'Réponse' }), messageText))
    assert.deepEqual(runtime.getState().questions.map(question => question.status), ['applying', 'applying', 'open'])
    if (close) await runtime.stop()
    else await runtime.dispatch({ type: 'question.cancel' })
    await Promise.all(rejected)
    assert.match(rejection?.message, messageText)
    assert.deepEqual(runtime.getState().questions, [])
    await assert.rejects(runtime.dispatch({ type: 'question.answer', id: third.id, answer: 'Réponse' }), /Aucune question/)
  })
}

test('annuler une question libère le formulaire suivant', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async (_page, job, _profile, { ask }) => {
      if (job.url.includes('FORM1')) await ask([{ type: 'text', label: 'Nom ?', required: true, options: [], selected: [] }], acknowledge)
      return { title: job.url, answers: [] }
    })
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    await connectWhatsApp(runtime)
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    deps.sessions[0].emit('message_create', message(groupId, 'https://docs.google.com/forms/d/e/FORM1/viewform', 'first'))
    await waitFor(() => runtime.getState().questions[0]?.label === 'Nom ?')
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
    await connectWhatsApp(runtime)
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
    await connectWhatsApp(runtime)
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
    await connectWhatsApp(runtime)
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
    await waitFor(() => runtime.getState().parked.length === 1 && runtime.getState().activeJob?.status === 'ready')
    assert.match(runtime.getState().parked[0].url, /LIVE/)
    assert.match(runtime.getState().activeJob.url, /OFFLINE/)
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
    await connectWhatsApp(runtime)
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

async function startMonitoring(runtime, deps) {
  await runtime.start()
  await connectWhatsApp(runtime)
  await runtime.dispatch({ type: 'chat.select', chatId: groupId })
  await runtime.dispatch({ type: 'monitor.start' })
}

const formN = n => 'https://docs.google.com/forms/d/e/FORM' + n + '/viewform'

test('un formulaire prêt ou en pause ne bloque plus la file : le suivant s’ouvre dans un nouvel onglet', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    let calls = 0
    const deps = mockDependencies(async () => {
      if (++calls === 1) throw Error('Échec simulé')
      return { title: 'Essai', answers: [] }
    })
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await startMonitoring(runtime, deps)
    deps.sessions[0].emit('message_create', message(groupId, formN(1) + ' ' + formN(2), 'm1'))
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.match(runtime.getState().activeJob.url, /FORM2/)
    assert.equal(runtime.getState().parked.length, 1)
    assert.equal(runtime.getState().parked[0].status, 'paused')
    assert.equal(deps.pages.length, 2)
    assert.equal(deps.pages[0].closed, false)
    await runtime.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('à la fermeture, stop peut laisser Chrome ouvert et signale les formulaires prêts', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async () => ({ title: 'Essai', answers: [] }))
    let closed = 0
    const launch = deps.browserDriver.launch
    deps.browserDriver.launch = async () => {
      const browser = await launch()
      const close = browser.close
      browser.close = async () => { closed++; await close() }
      browser.disconnect = async () => {}
      return browser
    }
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await startMonitoring(runtime, deps)
    assert.equal(runtime.hasPreparedForm(), false)
    deps.sessions[0].emit('message_create', message(groupId, formUrl))
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.equal(runtime.hasPreparedForm(), true)
    await runtime.stop({ keepBrowser: true })
    assert.equal(closed, 0)
    assert.equal(deps.pages[0].closed, false)
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('un envoi incertain peut être préparé à nouveau', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    let calls = 0
    const deps = mockDependencies(async () => ({ title: 'Essai ' + ++calls, answers: [] }))
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await startMonitoring(runtime, deps)
    deps.sessions[0].emit('message_create', message(groupId, formUrl))
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    await deps.pages[0].close()
    await runtime.dispatch({ type: 'form.resume' })
    assert.equal(runtime.getState().activeJob.status, 'uncertain')
    await runtime.dispatch({ type: 'form.retry' })
    await waitFor(() => runtime.getState().activeJob?.title === 'Essai 2')
    assert.equal(runtime.getState().activeJob.status, 'ready')
    await assert.rejects(runtime.dispatch({ type: 'form.retry' }), /Aucun envoi incertain/)
    await runtime.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('un formulaire annulé reste relançable, sans être refait automatiquement ni compté comme envoyé', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async () => ({ title: 'Essai', answers: [] }))
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await startMonitoring(runtime, deps)
    deps.sessions[0].emit('message_create', message(groupId, formUrl, 'a'))
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    await runtime.dispatch({ type: 'form.cancel' })
    assert.equal(runtime.getState().activeJob, null)
    assert.equal(runtime.getState().cancelled.length, 1)
    deps.sessions[0].emit('message_create', message(groupId, formUrl, 'b'))
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(runtime.getState().activeJob, null)
    assert.equal(runtime.getState().queue.length, 0)
    await runtime.stop()
    const restored = createLocalRuntime({ dataDir, ...deps })
    await restored.start()
    assert.equal(restored.getState().cancelled.length, 1)
    await restored.dispatch({ type: 'form.relaunch', id: restored.getState().cancelled[0].id })
    await waitFor(() => restored.getState().activeJob?.status === 'ready')
    assert.equal(restored.getState().cancelled.length, 0)
    await restored.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('accepte les liens sans https et retire la mise en forme WhatsApp collée', () => {
  assert.deepEqual(formLinks('forms.gle/abc _docs.google.com/forms/d/e/FORM1/viewform_ ~https://forms.gle/def~ *forms.gle/ghi*'),
    ['https://forms.gle/abc', 'https://docs.google.com/forms/d/e/FORM1/viewform', 'https://forms.gle/def', 'https://forms.gle/ghi'])
  assert.deepEqual(formLinks('evil.forms.gle/x http://forms.gle/y notforms.gle/z'), [])
})

test('un message modifié contenant un lien est traité sans refaire un lien déjà traité', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async (_page, job) => ({ title: job.url, answers: [] }))
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    await connectWhatsApp(runtime)
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    const edited = message(groupId, 'sans lien', 'edit-1')
    deps.sessions[0].emit('message_edit', edited, 'forms.gle/EDIT1', 'sans lien')
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.match(runtime.getState().activeJob.url, /EDIT1/)
    await runtime.dispatch({ type: 'form.cancel' })
    deps.sessions[0].emit('message_edit', edited, 'forms.gle/EDIT1', 'sans lien')
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(runtime.getState().activeJob, null)
    assert.equal(runtime.getState().queue.length, 0)
    await runtime.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('une marge sur l’heure de départ accepte un message légèrement antérieur mais pas un ancien', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async (_page, job) => ({ title: job.url, answers: [] }))
    const runtime = createLocalRuntime({ dataDir, ...deps })
    await runtime.start()
    await connectWhatsApp(runtime)
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    const ago = minutes => Math.floor(Date.now() / 1000) - minutes * 60
    deps.sessions[0].emit('message_create', { ...message(groupId, 'https://forms.gle/OLD', 'old'), timestamp: ago(30) })
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(runtime.getState().activeJob, null)
    deps.sessions[0].emit('message_create', { ...message(groupId, 'https://forms.gle/RECENT', 'recent'), timestamp: ago(2) })
    await waitFor(() => runtime.getState().activeJob?.status === 'ready')
    assert.match(runtime.getState().activeJob.url, /RECENT/)
    await runtime.stop()
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('reconnexion WhatsApp avec délai croissant, notification, remise à zéro et arrêt sur stop', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-runtime-'))
  try {
    const deps = mockDependencies(async (_page, job) => ({ title: job.url, answers: [] }))
    const base = deps.createSession
    const times = []
    let failures = 0
    deps.createSession = () => {
      const session = base()
      session.pupBrowser = new EventEmitter()
      times.push(Date.now())
      if (times.length > 1 && failures < 2) {
        failures++
        session.initialize = async () => { throw Error('échec de démarrage') }
      }
      return session
    }
    const notices = []
    const runtime = createLocalRuntime({ dataDir, ...deps, reconnectDelays: [40, 120, 300], onNotify: notice => notices.push(notice) })
    await runtime.start()
    await connectWhatsApp(runtime)
    await runtime.dispatch({ type: 'chat.select', chatId: groupId })
    await runtime.dispatch({ type: 'monitor.start' })
    // Fermeture du navigateur + événement disconnected : une seule reconnexion.
    deps.sessions[0].pupBrowser.emit('disconnected')
    deps.sessions[0].emit('disconnected', 'NAVIGATION')
    assert.equal(notices.length, 1)
    assert.match(notices[0].body, /navigateur/)
    await waitFor(() => times.length === 4 && runtime.getState().whatsapp.status === 'ready')
    assert.ok(times[2] - times[1] >= 100, 'le délai augmente après un échec')
    assert.ok(times[3] - times[2] >= 280)
    // Remise à zéro : la prochaine coupure repart du premier délai.
    const before = times.length
    deps.sessions[3].emit('disconnected', 'NAVIGATION')
    await waitFor(() => times.length === before + 1)
    await waitFor(() => runtime.getState().whatsapp.status === 'ready')
    deps.sessions[before].emit('disconnected', 'NAVIGATION')
    await runtime.stop()
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(times.length, before + 1)
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('branchement sur un Chrome absent : message clair au lieu de l’erreur brute', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-chrome-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const runtime = createLocalRuntime({ dataDir, browserDriver: { connect: async () => { throw Error('fetch failed') } } })
  await runtime.start()
  await assert.rejects(
    runtime.dispatch({ type: 'browser.connectExisting', url: 'http://127.0.0.1:9222' }),
    { message: 'Aucun Chrome trouvé à cette adresse. Inutile en temps normal : Finemchi ouvre son propre Chrome.' }
  )
  await runtime.stop()
})
