import { randomUUID } from 'node:crypto'
import { mkdir, readdir, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import chromeDriver from './chrome-launch.js'
import { createRuntimeStore } from './runtime-store.js'
import { formOpenState, prepareLocalForm, isFormSubmitted, LocalFormAnswerError } from './forms.js'
import { checkAiKey, suggestFormAnswers } from './form-ai.js'
import { assertDocument, documentFormat, documentSlots, normalizeLabel, saveDocument } from './documents.js'
import { committees, englishLevels, faculties, programs } from './exchange-options.js'
import { normalizeRegions, regions } from './regions.js'

const formPath = /^\/forms\/(?:u\/\d+\/)?d\/((?:e\/)?[\w-]+)\/viewform\/?$/i
const shortPath = /^\/[\w-]+\/?$/
const scheduleLead = 20000
const scheduleHour = 60 * 60 * 1000
const eventLimit = 500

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

const initial = () => ({
  version: 1,
  profile: { fields: [] },
  documents: Object.fromEntries(documentSlots.map(({ id }) => [id, null])),
  images: Object.fromEntries(documentSlots.map(({ id }) => [id, null])),
  destinations: [],
  regions: [],
  queue: [],
  activeJob: null,
  parked: [],
  cancelled: [],
  doneKeys: [],
  schedule: null,
  browser: { mode: 'dedicated', status: 'idle' },
  questions: [],
  notice: '',
  ai: { mode: 'off', provider: 'deepseek' },
  aiRemembered: {},
  aiStatus: ''
})

const regionOptions = regions.map(({ id, label }) => ({ id, label }))

function view(state) {
  const { version, doneKeys, ...publicState } = state
  return structuredClone({ ...publicState, documentSlots, regionOptions, exchangeOptions: { committees, englishLevels, faculties, programs } })
}

function validateProfileChoice({ labels, value, ranked = [] }) {
  const keys = labels.map(normalizeLabel)
  const check = (options, message) => {
    if (!Array.isArray(ranked) || [value, ...ranked].some(choice => choice !== '' && !options.includes(choice))) throw Error(message)
  }
  if (keys.some(key => ['programme', 'type de programme', 'type de programme s auquel s vous souhaitez participer'].includes(key))) {
    check(programs, 'Choisis un programme dans la liste.')
  }
  if (keys.some(key => ['niveau d anglais', 'niveau en anglais', 'english level'].includes(key))) {
    check(englishLevels, 'Choisis un niveau d’anglais dans la liste.')
  }
}

class DuplicateForm extends Error {}

function keysFor(job) { return job ? [job.key, ...(job.aliases ?? [])] : [] }

export function createLocalRuntime({
  dataDir,
  onState = () => {},
  prepareForm = prepareLocalForm,
  checkSubmitted = isFormSubmitted,
  detectForm = formOpenState,
  browserDriver = chromeDriver,
  secrets = { get: async provider => process.env[provider === 'deepseek' ? 'DEEPSEEK_API_KEY' : 'CEREBRAS_API_KEY'] || '', set: async () => { throw Error('Stockage sécurisé indisponible.') }, clear: async () => {} },
  suggest = suggestFormAnswers,
  aiFetch,
  onNotify = () => {},
  scheduleClock = { now: Date.now, setTimeout, clearTimeout }
} = {}) {
  if (!dataDir) throw Error('Dossier de données locales requis.')
  const store = createRuntimeStore(dataDir)
  const documentsDir = join(dataDir, 'documents')
  // Chaque case garde son PDF sous le nom d'origine : c'est ce nom que Google affiche après le dépôt.
  // L'image d'une case (PNG ou JPG) a son propre dossier : remplacer le PDF ne l'efface pas.
  const documentFolder = (slot, format = 'pdf') => join(documentsDir, format === 'image' ? slot + '-image' : slot)
  const documentFile = (slot, name, format) => join(documentFolder(slot, format), basename(name))
  const legacyDocument = slot => join(documentsDir, slot + '.pdf')
  let documentWrites = Promise.resolve()
  let state = initial()
  let browser, browserOpening, page, currentRun, questionBatch, preparing = false, pendingResume = false, stopped = false, closed = false
  let aiKeyPresent = false
  // Appel unique et appels par page peuvent tourner ensemble : un changement de réglage les coupe tous.
  const aiRequests = new Set()
  let aiRevision = 0
  let aiCheck
  let aiStatusRevision = 0
  let scheduleTimer, schedulePage, scheduleRun
  const tasks = new Set()
  const pages = new Map()
  const readKey = async provider => { try { return await secrets.get(provider) } catch { return '' } }

  // Journal dev : gardé hors de `state` pour ne jamais finir dans state.json.
  const events = []
  let logQueued = false
  function log(kind, text, key) {
    try {
      const last = events.at(-1)
      const entry = { t: scheduleClock.now(), kind, text: String(text).slice(0, 400) }
      if (key && last?.key === key) Object.assign(last, entry, { n: last.n + 1 })
      else {
        events.push({ ...entry, ...(key ? { key, n: 1 } : {}) })
        if (events.length > eventLimit) events.splice(0, events.length - eventLimit)
      }
      // Une seule publication par rafale d'événements du même tour.
      if (!logQueued && !closed) {
        logQueued = true
        queueMicrotask(() => { logQueued = false; if (!closed) publish() })
      }
    } catch {}
  }

  function publish() { onState(getState()) }
  async function save() { if (closed) return; publish(); await store.write(state) }
  function background(work) {
    const task = Promise.resolve(work).catch(async error => {
      log('erreur', error.message || String(error))
      state.notice = error.message || String(error)
      await save()
    }).finally(() => tasks.delete(task))
    tasks.add(task)
    return task
  }

  function verifyAiKey() {
    if (stopped || state.ai.mode === 'off') return
    aiCheck?.abort()
    const controller = new AbortController()
    aiCheck = controller
    const { signal } = controller
    const revision = ++aiStatusRevision
    const { provider } = state.ai
    background((async () => {
      try {
        const apiKey = await readKey(provider)
        if (signal.aborted) return
        const code = await checkAiKey({ provider, apiKey, signal }, { fetchImpl: aiFetch })
        if (!signal.aborted) log('ia', `Vérification de la clé ${provider} : ${code}`)
        if (signal.aborted || revision !== aiStatusRevision || code === state.aiStatus) return
        state.aiStatus = code
        if (code !== 'ok') {
          const name = provider === 'deepseek' ? 'DeepSeek' : 'Cerebras'
          const issue = {
            'http 401': `Clé ${name} refusée`, 'http 403': `Clé ${name} refusée`,
            'http 402': `Crédit ${name} épuisé`, 'no-key': `Clé ${name} manquante`,
            timeout: `Délai dépassé chez ${name}`, network: `${name} est injoignable`,
            invalid: `Réponse de ${name} illisible`
          }[code] ?? `Erreur de ${name} (${code.toUpperCase()})`
          try { onNotify({ title: 'Finemchi : vérification de la clé IA', body: `${issue} : l’IA ne pourra pas proposer de réponses.` }) } catch {}
        }
        await save()
      } catch (error) {
        if (!signal.aborted) throw error
      } finally {
        if (aiCheck === controller) aiCheck = null
      }
    })())
  }

  async function ensureBrowser() {
    if (browser?.connected) return browser
    if (browserOpening) return browserOpening
    if (state.browser.mode === 'existing') throw Error('Reconnecte la session Chrome existante avant de reprendre.')
    browserOpening = (async () => {
      await mkdir(join(dataDir, 'chrome'), { recursive: true })
      const started = Date.now()
      log('chrome', 'Ouverture de Chrome…')
      const launched = await browserDriver.launch({ channel: 'chrome', headless: false, userDataDir: join(dataDir, 'chrome'), defaultViewport: null })
      log('chrome', `Chrome prêt en ${Date.now() - started} ms`)
      browser = launched
      launched.on('disconnected', () => {
        if (browser !== launched) return
        log('chrome', 'Chrome déconnecté')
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

  function schedulePending(schedule = state.schedule) {
    return !stopped && schedule === state.schedule && ['waiting', 'reloading'].includes(schedule?.status)
  }

  function takeSchedulePage() {
    scheduleClock.clearTimeout(scheduleTimer)
    scheduleTimer = null
    const tab = schedulePage
    schedulePage = null
    return tab
  }

  function armSchedule(schedule, due, reload = false) {
    if (!schedulePending(schedule)) return
    scheduleClock.clearTimeout(scheduleTimer)
    const deadline = schedule.at + scheduleHour
    scheduleTimer = scheduleClock.setTimeout(() => {
      scheduleTimer = null
      if (!schedulePending(schedule)) return
      return background(scheduleClock.now() >= deadline ? abandonSchedule(schedule) : pollSchedule(schedule, reload))
    }, Math.max(0, Math.min(due, deadline) - scheduleClock.now()))
  }

  async function abandonSchedule(schedule) {
    schedule.status = 'abandoned'
    log('programme', `Abandon : formulaire toujours fermé une heure après l’heure prévue (${schedule.reloads} rechargement(s))`)
    const tab = takeSchedulePage()
    try { onNotify({ title: 'Finemchi : formulaire abandonné', body: 'Le formulaire ne s’est pas ouvert dans l’heure.' }) } catch {}
    await Promise.all([save(), tab?.close().catch(() => {})])
    background(pump())
  }

  async function pollSchedule(schedule, reloadNow = false) {
    if (!schedulePending(schedule)) return
    const startedAt = scheduleClock.now()
    const deadline = schedule.at + scheduleHour
    if (startedAt >= deadline) return abandonSchedule(schedule)
    if (scheduleRun?.schedule === schedule) {
      if (reloadNow && !scheduleRun.reload) scheduleRun.reloadNow = true
      return
    }
    const reload = reloadNow || Boolean(schedulePage || schedule.error || schedule.reloads)
    const run = { schedule, reload, reloadNow: false }
    scheduleRun = run
    // Pendant la navigation, seul le délai d’abandon reste armé.
    armSchedule(schedule, deadline)
    if (reload) {
      schedule.status = 'reloading'
      schedule.reloads++
      background(save())
    }
    let tab = schedulePage
    let result
    let http
    const loadStarted = Date.now()
    try {
      if (!tab || tab.isClosed?.()) {
        const connected = await ensureBrowser()
        if (!schedulePending(schedule)) return
        tab = await connected.newPage()
        if (!schedulePending(schedule)) {
          await tab.close().catch(() => {})
          return
        }
        schedulePage = tab
      }
      const options = { waitUntil: 'domcontentloaded', timeout: 20000 }
      // Une redirection vers closedform ou la connexion doit repasser par le lien d’origine.
      const response = reload && tab.url() === schedule.url ? await tab.reload(options) : await tab.goto(schedule.url, options)
      if (!schedulePending(schedule)) return
      result = await detectForm(tab)
      http = response?.status?.()
      if (result.status === 'unknown' && http >= 400) result.error = `Google Forms a répondu avec le code HTTP ${http}.`
    } catch (error) {
      result = { status: 'unknown', error: 'Impossible de charger le formulaire : ' + (error.message || String(error)) }
    } finally {
      if (scheduleRun === run) scheduleRun = null
    }
    if (!schedulePending(schedule)) return
    // Les essais au même résultat (fermé, même erreur) se regroupent sur une seule ligne qui se met à jour.
    const outcome = { open: 'ouvert', closed: 'fermé' }[result.status] ?? (http >= 400 ? `HTTP ${http}` : result.error ?? 'inconnu')
    log('programme', `${reload ? `Rechargement n° ${schedule.reloads}` : 'Premier chargement'} : ${outcome} en ${Date.now() - loadStarted} ms`,
      result.status === 'open' ? undefined : 'poll:' + outcome)
    if (result.status === 'open') {
      const late = Math.round((scheduleClock.now() - schedule.at) / 100) / 10
      log('programme', `Formulaire ouvert, ${late >= 0 ? `${late} s après` : `${-late} s avant`} l’heure prévue`)
    }
    if (scheduleClock.now() >= deadline) return abandonSchedule(schedule)
    if (result.status === 'open') {
      const key = formKey(schedule.url)
      const canonical = formKey(tab.url())
      const keys = new Set([key, canonical].filter(Boolean))
      if (state.doneKeys.some(done => keys.has(done))) {
        if (!state.doneKeys.includes(key)) state.doneKeys.push(key)
        log('programme', 'Formulaire déjà envoyé : programme annulé (anti-doublon)')
        state.notice = 'Ce formulaire a déjà été envoyé.'
        return clearSchedule()
      }
      schedule.status = 'open'
      schedule.openedAt = scheduleClock.now()
      schedule.error = null
      state.queue = state.queue.filter(job => !keysFor(job).some(known => keys.has(known)))
      state.queue.unshift({ id: randomUUID(), key, aliases: [], url: schedule.url, receivedAt: schedule.openedAt, status: 'queued' })
      scheduleClock.clearTimeout(scheduleTimer)
      scheduleTimer = null
      await save()
      background(pump())
      return
    }
    const first = schedule.at - scheduleLead
    const cadence = startedAt < schedule.at ? 3000 : 1000
    const anchor = startedAt < schedule.at ? first : schedule.at
    const next = startedAt < first ? first : startedAt + cadence - (startedAt - anchor) % cadence
    armSchedule(schedule, run.reloadNow ? scheduleClock.now() : Math.min(next, startedAt < schedule.at ? schedule.at : deadline), run.reloadNow)
    const error = result.error ?? null
    if (schedule.error !== error) {
      schedule.error = error
      await save()
    }
  }

  function isScheduledJob(job) {
    return job && state.schedule?.status === 'open' && job.key === formKey(state.schedule.url)
  }

  async function clearSchedule() {
    const activeScheduled = isScheduledJob(state.activeJob)
    state.queue = state.queue.filter(job => !isScheduledJob(job))
    state.schedule = null
    const tab = takeSchedulePage()
    if (activeScheduled) return cancelActive()
    await Promise.all([save(), tab?.close().catch(() => {})])
    background(pump())
  }

  async function prepareActive(resume = false, opened = false) {
    if (preparing || !state.activeJob || stopped) return
    preparing = true
    const job = state.activeJob
    const run = { id: job.id, abort: new AbortController(), startedAt: Date.now(), waiting: 0 }
    currentRun = run
    // Durée cumulée sur les reprises : temps passé à préparer, dont l'attente de tes réponses.
    const addTiming = () => {
      const timing = state.activeJob.timing ?? { total: 0, waiting: 0 }
      state.activeJob.timing = { total: timing.total + Date.now() - run.startedAt, waiting: timing.waiting + run.waiting }
    }
    const aborted = new Promise((_, reject) => {
      run.abort.signal.addEventListener('abort', () => reject(run.abort.signal.reason), { once: true })
    })
    const withAbort = promise => Promise.race([promise, aborted])
    const tabClosed = () => rejectQuestions(Error('L’onglet du formulaire a été fermé dans Chrome.'))
    state.activeJob.status = 'preparing'
    log('formulaire', `${resume ? 'Reprise' : 'Préparation'} : ${job.url} (mode ${state.ai.mode}, ${state.ai.provider})`)
    verifyAiKey()
    try {
      await withAbort(save())
      if (!page || page.isClosed?.()) {
        opened = false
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
      run.page.once?.('close', tabClosed)
      const profile = { ...state.profile, destinations: state.destinations, regions: state.regions }
      const aiSettings = { ...state.ai }
      const revision = aiRevision
      const aiKey = aiSettings.mode === 'off' ? '' : await readKey(aiSettings.provider)
      if (run.abort.signal.aborted) return
      const remembered = { ...state.aiRemembered }
      const request = call => async args => {
        if (revision !== aiRevision || run.abort.signal.aborted) return new Map()
        const statusRevision = aiStatusRevision
        const controller = new AbortController()
        aiRequests.add(controller)
        const abort = () => controller.abort()
        run.abort.signal.addEventListener('abort', abort, { once: true })
        const onStatus = code => {
          if (revision !== aiRevision || statusRevision !== aiStatusRevision || controller.signal.aborted) return
          aiStatusRevision++
          state.aiStatus = String(code || '')
          background(save())
        }
        const started = Date.now()
        const label = `${aiSettings.provider} · ${args.section} · ${args.questions?.length ?? 0} question(s)`
        log('ia', `Appel ${label}`)
        try {
          const result = await call({ ...args, provider: aiSettings.provider, apiKey: aiKey, signal: controller.signal, onStatus })
          log('ia', `Réponse ${label} : ${result instanceof Map ? result.size : 0} décision(s) en ${Date.now() - started} ms`)
          return result
        } catch (error) {
          log('ia', `Échec ${label} après ${Date.now() - started} ms : ${error.message || error}`)
          throw error
        } finally { run.abort.signal.removeEventListener('abort', abort); aiRequests.delete(controller) }
      }
      const ai = aiKey ? { mode: aiSettings.mode, remembered, suggest: request(suggest) } : { mode: 'off', remembered }
      const result = await withAbort(prepareForm(run.page, job, profile, {
        ai,
        ask: (questions, apply, section) => {
          run.abort.signal.throwIfAborted()
          if (run.section !== section) state.questions = []
          run.section = section
          const batch = { apply }
          batch.promise = new Promise((resolve, reject) => Object.assign(batch, { resolve, reject }))
          const askedAt = Date.now()
          batch.promise.finally(() => { run.waiting += Date.now() - askedAt }).catch(() => {})
          questionBatch = batch
          state.questions.push(...questions.map(question => ({ ...question, id: randomUUID(), status: 'open', answer: null, error: '' })))
          state.activeJob.status = 'question'
          publish()
          return batch.promise
        },
        onNextSection: () => {
          if (!run.abort.signal.aborted) { state.questions = []; publish() }
        },
        onLog: (kind, text) => { if (!run.abort.signal.aborted) log(kind, text) },
        pdfDirectory: documentsDir,
        documents: state.documents,
        images: state.images,
        signal: run.abort.signal,
        resume,
        opened,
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
      addTiming()
      state.activeJob = { ...state.activeJob, status: 'ready', title: result.title, answers: result.answers, invented: result.invented ?? [], empty: result.empty ?? [], notice: result.notice ?? '' }
      const { total, waiting } = state.activeJob.timing
      log('formulaire', `Prêt à envoyer : ${result.answers.length} réponse(s) en ${total} ms, dont ${waiting} ms à attendre tes réponses${result.notice ? ' — ' + result.notice : ''}`)
      await save()
    } catch (error) {
      if (run.abort.signal.aborted || state.activeJob?.id !== run.id) return
      log('erreur', error instanceof DuplicateForm ? 'Formulaire déjà traité : abandonné (anti-doublon)' : 'Pause : ' + (error.message || String(error)))
      if (error instanceof DuplicateForm) {
        state.doneKeys.push(...keysFor(state.activeJob))
        if (isScheduledJob(state.activeJob)) state.schedule = null
        state.activeJob = null
        const tab = page
        page = null
        await tab?.close().catch(() => {})
        await save()
        return
      }
      addTiming()
      state.activeJob.status = 'paused'
      state.activeJob.error = error.message || String(error)
      rejectQuestions(error)
      await save()
    } finally {
      run.page?.off?.('close', tabClosed)
      preparing = false
      if (currentRun === run) currentRun = null
      if (pendingResume && state.activeJob?.status === 'paused' && !stopped) {
        pendingResume = false
        background(prepareActive(true))
      }
      if (!stopped) background(pump())
    }
  }

  // Un formulaire prêt ou en pause attend l'utilisateur : on le range (avec son onglet) pour préparer le suivant.
  function park() {
    const job = state.activeJob
    if (!job) return
    if (page) pages.set(job.id, page)
    page = null
    state.parked.push(job)
    state.activeJob = null
    state.questions = []
  }

  // Remet au premier plan un formulaire rangé (même onglet) pour agir dessus.
  function focus(id) {
    if (!id || state.activeJob?.id === id) return
    const index = state.parked.findIndex(job => job.id === id)
    if (index < 0) throw Error('Formulaire introuvable.')
    if (preparing || ['preparing', 'question'].includes(state.activeJob?.status)) throw Error('Un autre formulaire est en préparation.')
    const [job] = state.parked.splice(index, 1)
    park()
    state.activeJob = job
    page = pages.get(job.id) ?? null
    pages.delete(job.id)
  }

  async function pump() {
    if (preparing || !state.queue.length || stopped || schedulePending() || isScheduledJob(state.activeJob)) return
    const scheduled = state.schedule?.status === 'open'
    const index = scheduled ? state.queue.findIndex(isScheduledJob) : 0
    if (index < 0) return
    if (state.activeJob) {
      if (!['ready', 'paused'].includes(state.activeJob.status)) return
      park()
    }
    const [job] = state.queue.splice(index, 1)
    state.activeJob = { ...job, status: 'preparing' }
    if (scheduled) page = takeSchedulePage()
    await prepareActive(false, Boolean(page && !page.isClosed?.()))
  }

  function detachActive() {
    pendingResume = false
    const error = Error('Préparation annulée.')
    currentRun?.abort.abort(error)
    rejectQuestions(error)
    state.activeJob = null
    const tab = page
    page = null
    return tab
  }

  async function cancelActive(id) {
    focus(id)
    if (!state.activeJob) return
    if (isScheduledJob(state.activeJob)) state.schedule = null
    const { answers, error, ...cancelledJob } = state.activeJob
    state.cancelled.push({ ...cancelledJob, status: 'cancelled' })
    await detachActive()?.close().catch(() => {})
    await save()
    if (!preparing) background(pump())
  }

  function rejectQuestions(error) {
    questionBatch?.reject(error)
    questionBatch = null
    state.questions = []
  }

  function pendingQuestion(id) {
    const question = typeof id === 'string' && state.questions.find(question => question.id === id)
    if (!questionBatch || !question || question.status === 'applying') throw Error('Aucune question en attente ou réponse invalide.')
    return question
  }

  async function applyQuestion(action) {
    const question = pendingQuestion(action.id)
    const { answer } = action
    if (answer !== null && typeof answer !== 'string' && !(Array.isArray(answer) && answer.every(value => typeof value === 'string'))) {
      throw Error('Aucune question en attente ou réponse invalide.')
    }
    if (question.type === 'file' && answer !== null && (!question.options.some(option => option.value === answer) ||
      !documentSlots.some(({ id }) => state.documents[id]?.file === answer || state.images[id]?.file === answer))) throw Error('Choisis un document disponible.')

    const saveAnswer = action.saveAnswer === true && typeof answer === 'string' && answer.trim() &&
      typeof question.label === 'string' && question.type !== 'file' && !question.checkbox
    const fieldForQuestion = () => state.profile.fields.find(field => field.labels.some(label => normalizeLabel(label) === normalizeLabel(question.label)))
    if (saveAnswer) {
      const field = fieldForQuestion()
      if (!String(field?.value ?? '').trim()) validateProfileChoice({ labels: field?.labels ?? [question.label], value: answer })
    }
    const batch = questionBatch
    question.status = 'applying'
    question.error = ''
    publish()
    let result
    try {
      result = await Promise.race([batch.apply(question, answer), batch.promise])
    } catch (error) {
      if (questionBatch !== batch) throw error
      if (!(error instanceof LocalFormAnswerError)) {
        rejectQuestions(error)
        throw error
      }
      question.status = 'open'
      question.error = error.message
      return
    }
    if (questionBatch !== batch) throw Error('Le formulaire a changé pendant la préparation.')
    if (result.applied) {
      const suggestion = question.rememberSuggestion
      if (action.remember === true && suggestion && answer === suggestion.value) {
        const { key, fieldLabel } = suggestion
        if (typeof key === 'string' && typeof fieldLabel === 'string' && state.profile.fields.some(field => field.labels.some(label => normalizeLabel(label) === normalizeLabel(fieldLabel)))) state.aiRemembered[key] = fieldLabel
      }
      if (saveAnswer) {
        const field = fieldForQuestion()
        if (!field) state.profile.fields.push({ labels: [question.label], value: answer })
        else if (!String(field.value ?? '').trim()) field.value = answer
      }
    }
    question.answer = result.answer
    question.status = 'done'
    if (state.questions.every(question => question.status === 'done')) {
      questionBatch = null
      state.activeJob.status = 'preparing'
      batch.resolve()
    }
  }

  async function dispatch(action) {
    if (!action || typeof action.type !== 'string') throw Error('Action invalide.')
    switch (action.type) {
      case 'schedule.set': {
        const url = typeof action.url === 'string' ? action.url.trim() : ''
        const key = formKey(url)
        if (!key) throw Error('Colle un lien Google Forms (forms.gle/… ou docs.google.com/forms/…).')
        const { at } = action
        if (!Number.isFinite(at)) throw Error('Choisis une heure d’ouverture valide.')
        const now = scheduleClock.now()
        if (at > now + 7 * 24 * scheduleHour) throw Error('Choisis une ouverture dans les 7 prochains jours.')
        if (at < now - scheduleHour) throw Error('L’heure d’ouverture est passée depuis plus d’une heure.')
        if (state.doneKeys.includes(key)) throw Error('Ce formulaire a déjà été envoyé.')
        const tabs = [takeSchedulePage(), detachActive(), ...pages.values()]
        pages.clear()
        state.queue = []
        state.parked = []
        state.cancelled = []
        const schedule = { url, at, status: 'waiting', reloads: 0, openedAt: null, error: null }
        state.schedule = schedule
        log('programme', `Programmé pour ${new Date(at).toLocaleString('fr-FR')} ; premier chargement ${scheduleLead / 1000} s avant`)
        await Promise.all([save(), ...tabs.map(tab => tab?.close().catch(() => {}))])
        if (schedulePending(schedule) && scheduleTimer == null && scheduleRun?.schedule !== schedule) {
          armSchedule(schedule, at - scheduleLead)
          verifyAiKey()
        }
        return getState()
      }
      case 'schedule.reloadNow':
        if (!schedulePending()) throw Error('Aucun formulaire en attente à recharger.')
        background(pollSchedule(state.schedule, true))
        return getState()
      case 'schedule.cancel':
        await clearSchedule()
        return getState()
      case 'ai.save': {
        if (!['off', 'assisted', 'auto'].includes(action.mode) || !['deepseek', 'cerebras'].includes(action.provider) || typeof action.key !== 'string' || action.key.length > 4096) throw Error('Paramètres IA invalides.')
        const key = action.key.trim()
        if (key) await secrets.set(action.provider, key)
        const revision = ++aiRevision
        for (const request of aiRequests) request.abort()
        aiCheck?.abort()
        if (key || action.provider !== state.ai.provider || action.mode === 'off') state.aiStatus = ''
        state.ai = { mode: action.mode, provider: action.provider }
        const savedKey = await readKey(action.provider)
        if (revision !== aiRevision) return getState()
        aiKeyPresent = Boolean(savedKey)
        verifyAiKey()
        break
      }
      case 'ai.clearKey':
        if (!['deepseek', 'cerebras'].includes(action.provider)) throw Error('Fournisseur IA invalide.')
        await secrets.clear(action.provider)
        const revision = ++aiRevision
        for (const request of aiRequests) request.abort()
        const isCurrent = action.provider === state.ai.provider
        if (isCurrent) aiCheck?.abort()
        const savedKey = await readKey(state.ai.provider)
        if (revision !== aiRevision) return getState()
        aiKeyPresent = Boolean(savedKey)
        if (isCurrent && !aiKeyPresent) state.aiStatus = state.ai.mode === 'off' ? '' : 'no-key'
        break
      case 'profile.save':
        if (!action.profile || !Array.isArray(action.profile.fields) ||
            action.profile.fields.some(field => !Array.isArray(field.labels) || !field.labels.every(label => typeof label === 'string') || typeof field.value !== 'string')) {
          throw Error('Fiche de profil invalide.')
        }
        action.profile.fields.forEach(validateProfileChoice)
        state.profile = structuredClone(action.profile)
        break
      case 'documents.set':
      case 'documents.remove': {
        const { slot, path } = action
        if (!documentSlots.some(({ id }) => id === slot)) throw Error('Case de document inconnue.')
        const write = documentWrites.then(async () => {
          const format = action.type === 'documents.set' ? documentFormat(path) : action.format === 'image' ? 'image' : 'pdf'
          if (!format) throw Error('Choisis un fichier PDF, PNG ou JPG.')
          const folder = documentFolder(slot, format)
          const saved = format === 'image' ? state.images : state.documents
          const legacy = format === 'pdf' ? legacyDocument(slot) : null
          if (action.type === 'documents.set') {
            const file = documentFile(slot, path, format)
            await saveDocument(path, file)
            for (const entry of await readdir(folder)) if (join(folder, entry) !== file) await rm(join(folder, entry), { force: true }).catch(() => {})
            if (legacy) await rm(legacy, { force: true }).catch(() => {})
            saved[slot] = { name: basename(path), file }
          } else {
            await Promise.all([rm(folder, { recursive: true, force: true }), legacy && rm(legacy, { force: true })])
              .catch(error => { throw Error('Impossible de retirer ce fichier. Réessaie.', { cause: error }) })
            saved[slot] = null
          }
          await save()
        })
        documentWrites = write.catch(() => {})
        await write
        return getState()
      }
      case 'destinations.save': {
        if (!Array.isArray(action.destinations) || !action.destinations.every(value => typeof value === 'string')) throw Error('Destinations invalides.')
        if (action.destinations.length > 3) throw Error('Trois destinations au plus.')
        const countries = action.destinations.filter(value => value.trim()).map(normalizeLabel)
        if (new Set(countries).size !== countries.length) throw Error('Un pays apparaît deux fois.')
        state.destinations = [...action.destinations]
        break
      }
      case 'regions.save':
        state.regions = normalizeRegions(action.regions)
        break
      case 'question.answer':
        await applyQuestion(action)
        break
      case 'question.edit':
        pendingQuestion(action.id).status = 'open'
        break
      case 'question.cancel':
      case 'form.cancel':
        await cancelActive(action.id)
        return getState()
      case 'form.relaunch': {
        const job = state.cancelled.find(item => item.id === action.id)
        if (!job) throw Error('Formulaire annulé introuvable.')
        state.cancelled = state.cancelled.filter(item => item !== job)
        if (!keysFor(job).some(key => state.doneKeys.includes(key))) state.queue.push({ ...job, status: 'queued' })
        await save()
        background(pump())
        return getState()
      }
      case 'form.retry': {
        focus(action.id)
        const job = state.activeJob
        if (job?.status !== 'uncertain') throw Error('Aucun envoi incertain à préparer à nouveau.')
        const { answers, error, title, ...fresh } = job
        state.queue.unshift({ ...fresh, status: 'queued' })
        await detachActive()?.close().catch(() => {})
        await save()
        background(pump())
        return getState()
      }
      case 'form.resume':
        focus(action.id)
        if (!state.activeJob) throw Error('Aucun formulaire à reprendre.')
        if (state.activeJob.status === 'ready') {
          const job = state.activeJob
          const tab = page
          if (!tab || tab.isClosed?.()) {
            state.activeJob.status = 'uncertain'
            state.activeJob.error = 'L’onglet du formulaire a été fermé. Vérifie l’envoi dans Google Forms avant de confirmer ou d’ignorer ce formulaire.'
            await save()
            return getState()
          }
          const expected = keysFor(job).find(key => key?.startsWith('form:'))
          let submitted = false
          try { submitted = await checkSubmitted(tab, expected) } catch (error) {
            if (state.activeJob !== job) return getState()
            if (!tab.isClosed?.()) throw error
            job.status = 'uncertain'
            job.error = 'L’onglet du formulaire a été fermé. Vérifie l’envoi dans Google Forms avant de confirmer ou d’ignorer ce formulaire.'
            await save()
            return getState()
          }
          if (state.activeJob !== job) return getState()
          if (!submitted) throw Error('La confirmation de ce formulaire Google Forms n’est pas visible. Termine l’envoi dans Chrome ou annule.')
          state.doneKeys.push(...keysFor(job))
          if (isScheduledJob(job)) state.schedule = null
          await detachActive()?.close().catch(() => {})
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
        focus(action.id)
        if (state.activeJob?.status !== 'uncertain') throw Error('Aucun envoi incertain à confirmer.')
        state.doneKeys.push(...keysFor(state.activeJob))
        if (isScheduledJob(state.activeJob)) state.schedule = null
        await detachActive()?.close().catch(() => {})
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
        if (state.activeJob || state.parked.length || schedulePage || scheduleRun?.schedule === state.schedule) throw Error('Termine le formulaire ouvert avant de changer de session Chrome.')
        if (browser) {
          const old = browser
          browser = null
          state.browser.mode === 'dedicated' ? await old.close() : old.disconnect()
        }
        try {
          browser = await browserDriver.connect({ browserURL: endpoint.origin })
        } catch {
          throw Error('Aucun Chrome trouvé à cette adresse. Inutile en temps normal : Finemchi ouvre son propre Chrome.')
        }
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
        if (state.activeJob || state.parked.length || schedulePage || scheduleRun?.schedule === state.schedule) throw Error('Termine le formulaire ouvert avant de changer de session Chrome.')
        if (browser) {
          const old = browser
          browser = null
          state.browser.mode === 'dedicated' ? await old.close() : old.disconnect()
        }
        state.browser = { mode: 'dedicated', status: 'idle' }
        break
      case 'app.reset': {
        // Comme un premier lancement : fiche, PDF, clés, historique anti-doublon et session Google du Chrome dédié.
        const tabs = [takeSchedulePage(), detachActive(), ...pages.values()]
        pages.clear()
        events.length = 0
        await Promise.all(tabs.map(tab => tab?.close().catch(() => {})))
        for (const request of aiRequests) request.abort()
        aiCheck?.abort()
        aiRevision++
        aiStatusRevision++
        if (browser) {
          const old = browser
          browser = null
          state.browser.mode === 'dedicated' ? await old.close().catch(() => {}) : old.disconnect()
        }
        await documentWrites
        const wipe = folder => rm(join(dataDir, folder), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
        await wipe('chrome').catch(error => { throw Error('Impossible d’effacer la session Chrome. Ferme la fenêtre Chrome de Finemchi, puis réessaie.', { cause: error }) })
        await wipe('documents')
        await Promise.all(['deepseek', 'cerebras'].map(provider => secrets.clear(provider)))
        state = initial()
        aiKeyPresent = Boolean(await readKey(state.ai.provider))
        break
      }
      default:
        throw Error('Action inconnue : ' + action.type)
    }
    await save()
    return getState()
  }

  function getState() { const result = view(state); result.ai = { ...state.ai, keyPresent: aiKeyPresent }; result.events = events.map(({ key, ...event }) => event); return result }

  async function start() {
    stopped = false
    closed = false
    const saved = await store.read()
    if (saved) {
      // Les sauvegardes d'avant le retrait de WhatsApp gardent ces clés : on les ignore.
      const { whatsapp, whatsappEnabled, selectedChatIds, monitoring, monitorSince, checkpoints, ...kept } = saved
      state = { ...initial(), ...kept, browser: { mode: 'dedicated', status: 'idle' }, questions: [] }
      delete state.question
    }
    state.documents = initial().documents
    for (const { id } of documentSlots) {
      const name = saved?.documents?.[id]?.name
      if (typeof name !== 'string' || !name) continue
      const file = documentFile(id, name)
      // Ancien rangement (documents/anglais.pdf) : la copie reprend son nom d'origine.
      if (!await assertDocument(file, documentsDir).catch(() => null) && await assertDocument(legacyDocument(id), documentsDir).catch(() => null)) {
        await mkdir(join(documentsDir, id), { recursive: true }).then(() => rename(legacyDocument(id), file)).catch(() => {})
      }
      if (await assertDocument(file, documentsDir).catch(() => null)) {
        state.documents[id] = { name, file }
      }
    }
    state.images = initial().images
    for (const { id } of documentSlots) {
      const name = saved?.images?.[id]?.name
      const file = typeof name === 'string' && name && documentFile(id, name, 'image')
      if (file && documentFormat(file) === 'image' && await assertDocument(file, documentsDir).catch(() => null)) state.images[id] = { name, file }
    }
    state.destinations = state.destinations.slice(0, 3)
    state.regions = normalizeRegions(state.regions)
    if (!['off', 'assisted', 'auto'].includes(state.ai?.mode) || !['deepseek', 'cerebras'].includes(state.ai?.provider)) state.ai = initial().ai
    else state.ai = { mode: state.ai.mode, provider: state.ai.provider }
    if (typeof state.aiStatus !== 'string' || state.aiStatus.length > 40) state.aiStatus = ''
    if (!state.aiRemembered || typeof state.aiRemembered !== 'object' || Array.isArray(state.aiRemembered)) state.aiRemembered = {}
    aiKeyPresent = Boolean(await readKey(state.ai.provider))
    for (const job of [state.activeJob, ...state.parked]) {
      if (!job) continue
      if (job.status === 'ready') {
        job.status = 'uncertain'
        job.error = 'L’application a été fermée avant la vérification de l’envoi. Vérifie ce formulaire dans Google Forms avant de confirmer ou de l’ignorer.'
      } else if (job.status !== 'uncertain') job.status = 'paused'
    }
    await save()
    const schedule = state.schedule
    const armReload = schedulePending(schedule) && scheduleClock.now() < schedule.at + scheduleHour
    if (aiKeyPresent || armReload) verifyAiKey()
    if (armReload) armSchedule(schedule, schedule.at - scheduleLead)
    else if (schedulePending(schedule)) await abandonSchedule(schedule)
    if (state.queue.length) background(pump())
  }

  const hasPreparedForm = () => [state.activeJob, ...state.parked].some(job => ['ready', 'paused'].includes(job?.status))

  async function stop({ keepBrowser = false } = {}) {
    stopped = true
    aiCheck?.abort()
    const scheduleTab = takeSchedulePage()
    const error = Error('Application fermée.')
    currentRun?.abort.abort(error)
    rejectQuestions(error)
    for (const job of [state.activeJob, ...state.parked]) if (job && !['ready', 'uncertain'].includes(job.status)) job.status = 'paused'
    await scheduleTab?.close().catch(() => {})
    await documentWrites
    await save()
    if (browserOpening) await browserOpening.catch(() => {})
    if (browser) state.browser.mode === 'dedicated' && !keepBrowser ? await browser.close().catch(() => {}) : await browser.disconnect()
    await Promise.allSettled([...tasks])
    closed = true
    await store.settled()
  }

  return { start, stop, getState, dispatch, hasPreparedForm }
}
