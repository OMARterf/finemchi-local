import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import puppeteer from 'puppeteer'
import { createRuntimeStore } from './runtime-store.js'
import { chatSummary, cleanPhone, createWhatsAppSession, isChatId } from './runtime-whatsapp.js'
import { prepareLocalForm, isFormSubmitted } from './forms.js'
import { committees, faculties, programs } from './exchange-options.js'

const formPath = /^\/forms\/(?:u\/\d+\/)?d\/((?:e\/)?[\w-]+)\/viewform\/?$/i
const shortPath = /^\/[\w-]+\/?$/

function formKey(raw) {
  try {
    const url = new URL(raw)
    if (url.username || url.password || url.protocol !== 'https:') return null
    if (url.hostname === 'docs.google.com') {
      const match = url.pathname.match(formPath)
      return match ? 'form:' + match[1].replace(/^e\//, '') : null
    }
    return url.hostname === 'forms.gle' && shortPath.test(url.pathname) ? 'short:' + url.pathname.replace(/\/$/, '') : null
  } catch {
    return null
  }
}

export function formLinks(body) {
  const links = new Set()
  for (const match of String(body ?? '').match(/https:\/\/[^\s<>"']+/gi) ?? []) {
    const url = match.replace(/[.,;!?)\]*]+$/, '')
    if (formKey(url)) links.add(url)
  }
  return [...links]
}

const initial = () => ({
  version: 1,
  profile: { fields: [] },
  destinations: [],
  selectedChatIds: [],
  queue: [],
  activeJob: null,
  doneKeys: [],
  monitoring: false,
  monitorSince: null,
  checkpoints: {},
  whatsapp: { status: 'idle', pairingCode: '', chats: [] },
  browser: { mode: 'dedicated', status: 'idle' },
  question: null,
  notice: ''
})

function view(state) {
  const { version, doneKeys, monitorSince, checkpoints, ...publicState } = state
  return structuredClone({ ...publicState, exchangeOptions: { committees, faculties, programs } })
}

class DuplicateForm extends Error {}

function keysFor(job) { return job ? [job.key, ...(job.aliases ?? [])] : [] }

export function createLocalRuntime({
  dataDir,
  onState = () => {},
  createSession = createWhatsAppSession,
  prepareForm = prepareLocalForm,
  checkSubmitted = isFormSubmitted,
  browserDriver = puppeteer
} = {}) {
  if (!dataDir) throw Error('Dossier de données locales requis.')
  const store = createRuntimeStore(dataDir)
  let state = initial()
  let session, browser, browserOpening, page, currentRun, answerQuestion, preparing = false, pendingResume = false, stopped = false, closed = false, reconnectTimer
  let sessionGeneration = 0
  const tasks = new Set()

  function publish() { onState(view(state)) }
  async function save() { if (closed) return; publish(); await store.write(state) }
  function background(work) {
    const task = Promise.resolve(work).catch(async error => {
      state.notice = error.message || String(error)
      await save()
    }).finally(() => tasks.delete(task))
    tasks.add(task)
    return task
  }

  async function startSession(phone) {
    if (!phone && session && ['connecting', 'syncing', 'ready'].includes(state.whatsapp.status)) return
    const generation = ++sessionGeneration
    if (session) {
      const old = session
      session = null
      await old.destroy().catch(() => {})
    }
    if (stopped || generation !== sessionGeneration) return
    const client = createSession(dataDir, phone)
    session = client
    state.whatsapp = { ...state.whatsapp, status: 'connecting', pairingCode: '' }
    await save()
    if (stopped || generation !== sessionGeneration) return
    client.on('code', code => {
      if (generation !== sessionGeneration || !/^[A-Z0-9]{8}$/i.test(code)) return
      state.whatsapp.pairingCode = code.slice(0, 4) + '-' + code.slice(4)
      state.whatsapp.status = 'pairing'
      background(save())
    })
    client.on('qr', () => {
      if (generation !== sessionGeneration) return
      state.whatsapp.status = 'needsPhone'
      background(save())
    })
    client.on('authenticated', () => {
      if (generation !== sessionGeneration) return
      state.whatsapp.status = 'syncing'
      state.whatsapp.pairingCode = ''
      background(save())
    })
    client.on('ready', () => {
      if (generation !== sessionGeneration) return
      background((async () => {
        if (stopped || generation !== sessionGeneration) return
        state.whatsapp.status = 'ready'
        state.whatsapp.pairingCode = ''
        await refreshChats()
        if (stopped || generation !== sessionGeneration) return
        if (state.monitoring) await scanHistory()
      })())
    })
    client.on('message_create', message => {
      if (generation === sessionGeneration && state.monitoring) background(receiveMessage(message))
    })
    client.on('disconnected', reason => {
      if (generation !== sessionGeneration) return
      state.whatsapp.status = 'disconnected'
      state.whatsapp.pairingCode = ''
      state.notice = 'WhatsApp déconnecté : ' + String(reason)
      background(save())
      if (state.monitoring && !['LOGOUT', 'UNPAIRED', 'UNPAIRED_IDLE'].includes(String(reason))) {
        clearTimeout(reconnectTimer)
        reconnectTimer = setTimeout(() => { if (!stopped && state.monitoring) background(startSession()) }, 5000)
      }
    })
    client.on('auth_failure', reason => {
      if (generation !== sessionGeneration) return
      state.whatsapp.status = 'needsPhone'
      state.notice = 'Liaison WhatsApp à refaire : ' + String(reason)
      background(save())
    })
    try {
      if (stopped || generation !== sessionGeneration) return
      await client.initialize()
    } catch (error) {
      if (generation !== sessionGeneration) return
      state.whatsapp.status = 'error'
      state.notice = error.message
      await save()
    }
  }

  async function refreshChats() {
    if (stopped || !session || state.whatsapp.status !== 'ready') return
    const chats = (await session.getChats()).map(chatSummary).filter(Boolean)
    if (stopped) return
    state.whatsapp.chats = chats.sort((a, b) => a.name.localeCompare(b.name, 'fr'))
    await save()
  }

  async function receiveMessage(message, minimumAt) {
    if (stopped) return
    const chatId = message.fromMe ? message.to : message.from
    const messageId = message.id?._serialized
    const at = Number(message.timestamp) * 1000
    if (!state.monitoring || !state.selectedChatIds.includes(chatId) || !messageId ||
        !Number.isFinite(at) || at < Math.floor((minimumAt ?? Math.max(state.monitorSince ?? 0, state.checkpoints[chatId] ?? 0)) / 1000) * 1000) return
    const known = new Set([...state.doneKeys, ...state.queue.flatMap(keysFor), ...keysFor(state.activeJob)])
    for (const url of formLinks(message.body)) {
      const key = formKey(url)
      if (!key || known.has(key)) continue
      known.add(key)
      state.queue.push({ id: randomUUID(), key, aliases: [], url, chatId, messageId, receivedAt: at, status: 'queued' })
    }
    state.checkpoints[chatId] = Math.max(state.checkpoints[chatId] ?? 0, at)
    await save()
    background(pump())
  }

  async function scanHistory() {
    if (stopped || !session || state.whatsapp.status !== 'ready' || !state.monitoring) return
    for (const id of state.selectedChatIds) {
      if (stopped) return
      try {
        const minimumAt = Math.max(state.monitorSince ?? 0, state.checkpoints[id] ?? 0)
        const chat = await session.getChatById(id)
        const messages = [...await chat.fetchMessages({ limit: 50 })].sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
        if (stopped) return
        if (messages.length === 50 && state.checkpoints[id] && Number(messages[0].timestamp) * 1000 > minimumAt) {
          state.notice = 'Historique incomplet pour ' + (chat.name || id) + '. Vérifie les messages anciens dans WhatsApp.'
          await save()
        }
        for (const message of messages) await receiveMessage(message, minimumAt)
      } catch (error) {
        state.notice = 'Historique WhatsApp indisponible pour ' + id + ' : ' + error.message
        await save()
      }
    }
  }

  async function ensureBrowser() {
    if (browser?.connected) return browser
    if (browserOpening) return browserOpening
    if (state.browser.mode === 'existing') throw Error('Reconnecte la session Chrome existante avant de reprendre.')
    browserOpening = (async () => {
      await mkdir(join(dataDir, 'chrome'), { recursive: true })
      const launched = await browserDriver.launch({ channel: 'chrome', headless: false, userDataDir: join(dataDir, 'chrome'), defaultViewport: null })
      browser = launched
      launched.on('disconnected', () => {
        if (browser !== launched) return
        browser = null
        state.browser.status = 'disconnected'
        background(save())
      })
      state.browser.status = 'ready'
      await save()
      return launched
    })()
    try { return await browserOpening } finally { browserOpening = null }
  }

  async function prepareActive(resume = false) {
    if (preparing || !state.activeJob || stopped) return
    preparing = true
    const job = state.activeJob
    const run = { id: job.id, abort: new AbortController() }
    currentRun = run
    const aborted = new Promise((_, reject) => {
      run.abort.signal.addEventListener('abort', () => reject(run.abort.signal.reason), { once: true })
    })
    const withAbort = promise => Promise.race([promise, aborted])
    state.activeJob.status = 'preparing'
    await save()
    try {
      if (!page || page.isClosed?.()) {
        const connected = await withAbort(ensureBrowser())
        const opening = connected.newPage()
        opening.then(tab => { if (run.abort.signal.aborted) void tab.close().catch(() => {}) }).catch(() => {})
        page = await withAbort(opening)
      }
      run.page = page
      if (run.abort.signal.aborted || state.activeJob?.id !== run.id) {
        await run.page.close().catch(() => {})
        if (page === run.page) page = null
        return
      }
      const profile = { ...state.profile, destinations: state.destinations }
      const result = await withAbort(prepareForm(page, job, profile, {
        ask: question => new Promise((resolve, reject) => {
          if (run.abort.signal.aborted || state.activeJob?.id !== run.id) return reject(run.abort.signal.reason)
          state.question = question
          state.activeJob.status = 'question'
          answerQuestion = { resolve, reject }
          background(save())
        }),
        pdfDirectory: state.profile.pdfDirectory,
        pdfMappings: state.profile.pdfMappings,
        signal: run.abort.signal,
        resume,
        onOpened: async url => {
          if (run.abort.signal.aborted || state.activeJob?.id !== run.id) return
          const canonical = formKey(url)
          if (!canonical?.startsWith('form:')) return
          if (state.doneKeys.includes(canonical)) throw new DuplicateForm('Ce formulaire a déjà été traité.')
          if (job.key !== canonical && !job.aliases.includes(canonical)) job.aliases.push(canonical)
          state.queue = state.queue.filter(queued => !keysFor(queued).includes(canonical))
          await save()
        }
      }))
      if (run.abort.signal.aborted || state.activeJob?.id !== run.id) return
      state.activeJob = { ...state.activeJob, status: 'ready', title: result.title, answers: result.answers }
      state.question = null
      await save()
    } catch (error) {
      if (run.abort.signal.aborted || state.activeJob?.id !== run.id) return
      if (error instanceof DuplicateForm) {
        state.doneKeys.push(...keysFor(state.activeJob))
        state.activeJob = null
        await page?.close().catch(() => {})
        page = null
        await save()
        return
      }
      state.activeJob.status = 'paused'
      state.activeJob.error = error.message || String(error)
      state.question = null
      await save()
    } finally {
      preparing = false
      if (currentRun === run) currentRun = null
      if (pendingResume && state.activeJob?.status === 'paused' && !stopped) {
        pendingResume = false
        background(prepareActive(true))
      }
      if (!state.activeJob && !stopped) background(pump())
    }
  }

  async function pump() {
    if (preparing || state.activeJob || !state.queue.length || stopped) return
    state.activeJob = { ...state.queue.shift(), status: 'preparing' }
    await prepareActive()
  }

  async function cancelActive() {
    if (!state.activeJob) return
    pendingResume = false
    currentRun?.abort.abort(Error('Préparation annulée.'))
    answerQuestion?.reject(Error('Préparation annulée.'))
    answerQuestion = null
    state.question = null
    state.doneKeys.push(...keysFor(state.activeJob))
    state.activeJob = null
    await page?.close().catch(() => {})
    page = null
    await save()
    if (!preparing) background(pump())
  }

  async function dispatch(action) {
    if (!action || typeof action.type !== 'string') throw Error('Action invalide.')
    switch (action.type) {
      case 'profile.save':
        if (!action.profile || !Array.isArray(action.profile.fields) ||
            action.profile.fields.some(field => !Array.isArray(field.labels) || !field.labels.every(label => typeof label === 'string') || typeof field.value !== 'string')) {
          throw Error('Fiche de profil invalide.')
        }
        state.profile = structuredClone(action.profile)
        break
      case 'destinations.save':
        if (!Array.isArray(action.destinations) || !action.destinations.every(value => typeof value === 'string')) throw Error('Destinations invalides.')
        state.destinations = [...action.destinations]
        break
      case 'whatsapp.start':
        background(startSession())
        return getState()
      case 'whatsapp.pair':
        if (state.whatsapp.status === 'ready') throw Error('WhatsApp est déjà connecté.')
        background(startSession(cleanPhone(action.phone)))
        return getState()
      case 'whatsapp.refreshChats':
        await refreshChats()
        return getState()
      case 'chat.select':
        if (!isChatId(action.chatId) || !state.whatsapp.chats.some(chat => chat.id === action.chatId)) throw Error('Discussion WhatsApp inconnue.')
        if (!state.selectedChatIds.includes(action.chatId)) {
          state.selectedChatIds.push(action.chatId)
          if (state.monitoring) state.checkpoints[action.chatId] = Date.now()
        }
        break
      case 'chat.deselect':
        state.selectedChatIds = state.selectedChatIds.filter(id => id !== action.chatId)
        break
      case 'monitor.start':
        if (!state.selectedChatIds.length) throw Error('Choisis au moins une discussion WhatsApp.')
        if (state.whatsapp.status !== 'ready') throw Error('Connecte WhatsApp avant de démarrer la surveillance.')
        state.monitorSince ??= Date.now()
        state.monitoring = true
        await save()
        background(scanHistory())
        return getState()
      case 'monitor.stop':
        state.monitoring = false
        state.monitorSince = null
        state.checkpoints = {}
        break
      case 'question.answer':
        if (!answerQuestion || (action.answer !== null && typeof action.answer !== 'string')) throw Error('Aucune question en attente ou réponse invalide.')
        answerQuestion.resolve(action.answer)
        answerQuestion = null
        state.question = null
        state.activeJob.status = 'preparing'
        break
      case 'question.cancel':
      case 'form.cancel':
        await cancelActive()
        return getState()
      case 'form.resume':
        if (!state.activeJob) throw Error('Aucun formulaire à reprendre.')
        if (state.activeJob.status === 'ready') {
          if (!page || page.isClosed?.()) {
            state.activeJob.status = 'uncertain'
            state.activeJob.error = 'L’onglet du formulaire a été fermé. Vérifie l’envoi dans Google Forms avant de confirmer ou d’ignorer ce formulaire.'
            await save()
            return getState()
          }
          const expected = keysFor(state.activeJob).find(key => key?.startsWith('form:'))
          let submitted = false
          try { submitted = await checkSubmitted(page, expected) } catch (error) {
            if (!page.isClosed?.()) throw error
            state.activeJob.status = 'uncertain'
            state.activeJob.error = 'L’onglet du formulaire a été fermé. Vérifie l’envoi dans Google Forms avant de confirmer ou d’ignorer ce formulaire.'
            await save()
            return getState()
          }
          if (!submitted) throw Error('La confirmation de ce formulaire Google Forms n’est pas visible. Termine l’envoi dans Chrome ou annule.')
          state.doneKeys.push(...keysFor(state.activeJob))
          state.activeJob = null
          await page.close().catch(() => {})
          page = null
          await save()
          background(pump())
          return getState()
        }
        if (state.activeJob.status === 'uncertain') throw Error('Vérifie dans Google Forms si ce formulaire a été envoyé, puis confirme ou ignore-le.')
        if (state.activeJob.status !== 'paused') throw Error('Le formulaire est encore en préparation.')
        if (preparing) pendingResume = true
        else background(prepareActive(true))
        return getState()
      case 'form.confirmManual':
        if (state.activeJob?.status !== 'uncertain') throw Error('Aucun envoi incertain à confirmer.')
        state.doneKeys.push(...keysFor(state.activeJob))
        state.activeJob = null
        await page?.close().catch(() => {})
        page = null
        await save()
        background(pump())
        return getState()
      case 'browser.openGoogle': {
        const tab = await (await ensureBrowser()).newPage()
        await tab.goto('https://accounts.google.com/', { waitUntil: 'domcontentloaded', timeout: 30000 })
        await tab.bringToFront()
        return getState()
      }
      case 'browser.show': {
        if (page && !page.isClosed?.()) await page.bringToFront()
        else {
          const tabs = await (await ensureBrowser()).pages()
          if (tabs.length) await tabs[tabs.length - 1].bringToFront()
          else await (await browser.newPage()).bringToFront()
        }
        return getState()
      }
      case 'browser.connectExisting': {
        const endpoint = new URL(action.url)
        if (endpoint.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) || endpoint.username || endpoint.password) {
          throw Error('La connexion Chrome doit utiliser un port local.')
        }
        if (state.activeJob) throw Error('Termine le formulaire ouvert avant de changer de session Chrome.')
        if (browser) {
          const old = browser
          browser = null
          state.browser.mode === 'dedicated' ? await old.close() : old.disconnect()
        }
        browser = await browserDriver.connect({ browserURL: endpoint.origin })
        const attached = browser
        attached.on('disconnected', () => {
          if (browser !== attached) return
          browser = null
          state.browser.status = 'disconnected'
          background(save())
        })
        state.browser = { mode: 'existing', status: 'ready' }
        break
      }
      case 'browser.useDedicated':
        if (state.activeJob) throw Error('Termine le formulaire ouvert avant de changer de session Chrome.')
        if (browser) {
          const old = browser
          browser = null
          state.browser.mode === 'dedicated' ? await old.close() : old.disconnect()
        }
        state.browser = { mode: 'dedicated', status: 'idle' }
        break
      default:
        throw Error('Action inconnue : ' + action.type)
    }
    await save()
    return getState()
  }

  function getState() { return view(state) }

  async function start() {
    stopped = false
    closed = false
    const saved = await store.read()
    if (saved) state = { ...initial(), ...saved, whatsapp: { ...initial().whatsapp, ...saved.whatsapp, status: 'idle', pairingCode: '', chats: [] }, browser: { mode: 'dedicated', status: 'idle' }, question: null }
    if (state.activeJob) {
      if (state.activeJob.status === 'ready') {
        state.activeJob.status = 'uncertain'
        state.activeJob.error = 'L’application a été fermée avant la vérification de l’envoi. Vérifie ce formulaire dans Google Forms avant de confirmer ou de l’ignorer.'
      } else if (state.activeJob.status !== 'uncertain') state.activeJob.status = 'paused'
    }
    await save()
    if (state.monitoring) background(startSession())
    if (!state.activeJob && state.queue.length) background(pump())
  }

  async function stop() {
    stopped = true
    clearTimeout(reconnectTimer)
    ++sessionGeneration
    currentRun?.abort.abort(Error('Application fermée.'))
    answerQuestion?.reject(Error('Application fermée.'))
    answerQuestion = null
    if (state.activeJob && !['ready', 'uncertain'].includes(state.activeJob.status)) state.activeJob.status = 'paused'
    await save()
    if (session) await session.destroy().catch(() => {})
    if (browserOpening) await browserOpening.catch(() => {})
    if (browser) state.browser.mode === 'dedicated' ? await browser.close().catch(() => {}) : browser.disconnect()
    await Promise.allSettled([...tasks])
    closed = true
    await store.settled()
  }

  return { start, stop, getState, dispatch }
}
