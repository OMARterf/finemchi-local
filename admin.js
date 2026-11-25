import { fork } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listUsers, validUserId } from './users.js'
import { completeProfile, isChatId, normalizeGroupIds, saveProfile, studentProfile, updateStudentProfile, validate } from './profile.js'
import { askTelegram, sharedTelegram, tokenInstructions, listenForMasterCommands, listenForProfileCommands, telegramChat, notifyTelegram, notifyTelegramMaster } from './telegram.js'
import { masterAlerts } from './master-alerts.js'
import { accountInUse, lockAccount } from './account-lock.js'
import { removeTelegramBindings } from './telegram-inbox.js'
import { readDashboardState, writeDashboardState } from './dashboard-state.js'
import { normalizeProfileTestConfig } from './profile-test-flow.js'
import { readProfileTestConfig, writeProfileTestConfig, readProfileTestEmail, emailTestInstructions } from './profile-test-settings.js'
import { createFinemchiServer, finemchiUrl, readFinemchiPrefill } from './finemchi.js'
import { startFinemchiTunnel } from './finemchi-tunnel.js'
import { validateDestination } from './destinations.js'

const testStages = {
  checking:'Vérification du groupe d’essai', invitation:'Invitation WhatsApp envoyée sur Telegram',
  joining:'Vérification de l’adhésion au groupe', publishing:'Publication du lien dans le groupe d’essai',
  detected:'Lien d’essai détecté sur WhatsApp', opened:'Formulaire d’essai ouvert',
  confirmed:'Réponse d’essai confirmée par Google', emailing:'Envoi du récapitulatif par e-mail',
  review:'Validation attendue sur Telegram', validated:'Essai validé', correction:'Essai à corriger',
  cancelled:'Essai annulé', email_failed:'Formulaire envoyé · e-mail à vérifier',
  uncertain:'Envoi du formulaire d’essai à vérifier', failed:'Essai interrompu · vérifier Telegram et les réglages'
}

const events = {
  starting: 'Démarrage demandé', connecting: 'Connexion en cours', pairing: 'Numéro WhatsApp demandé sur Telegram',
  codeSent: 'Code de liaison envoyé sur Telegram',
  readingCode: 'Demande du code dans WhatsApp Web',
  whatsAppFailure: 'Liaison WhatsApp interrompue.',
  telegramLink: 'Transmettre le lien Telegram', telegramReady: 'Telegram lié',
  fillingSelected: 'Mode de remplissage choisi sur Telegram',
  startupNoticeFailed: 'Message de démarrage Telegram non envoyé',
  listening: 'En écoute', reconnecting: 'Reconnexion WhatsApp', detected: 'Lien de formulaire détecté',
  groupsChanged: 'Groupe WhatsApp ajouté',
  opening: 'Ouverture du formulaire', opened: 'Formulaire ouvert', waiting: 'Réponse attendue sur Telegram',
  waitEnded: 'Fin de l’attente Telegram', simulated: 'Simulation terminée', prefilled: 'Lien prérempli transmis sur Telegram · envoi manuel', confirmed: 'Réponse confirmée par Google',
  reserved: 'Envoi déjà réservé ou traité', uncertain: 'Envoi à vérifier dans Google',
  formError: 'Formulaire interrompu · vérifier Chrome', setup: tokenInstructions,
  occupied: 'Compte déjà ouvert ailleurs', stopping: 'Arrêt demandé', stopped: 'Arrêté',
  failed: 'Démarrage ou connexion interrompus · vérifier le profil et les connexions',
  retrying: 'Reprise automatique', intervention: 'Intervention requise', historyGap: 'Historique à vérifier',
  submissionUncertain: 'Envoi à vérifier dans Google'
}

const whatsAppFailures = new Map([
  ['phoneInputUnavailable', 'Champ du numéro inaccessible dans WhatsApp Web. Aucune demande de code envoyée.'],
  ['invalid', 'WhatsApp a refusé le numéro.'],
  ['wait', 'WhatsApp demande de patienter avant une nouvelle liaison.'],
  ['unavailable', 'WhatsApp signale un problème de connexion ou de liaison.'],
  ['noCode', 'Aucun code confirmé sur l’écran de liaison après 45 secondes.'],
  ['stillOnNumber', 'WhatsApp Web est resté sur la saisie du numéro.'],
  ['unknown', 'Écran WhatsApp Web non reconnu après 45 secondes.'],
  ['startupIncomplete', 'WhatsApp Web n’a pas terminé l’initialisation de l’écoute après un nouvel essai.']
])

const appEvents = {
  pairing:'Numéro WhatsApp demandé dans Finemchi', codeSent:'Code de liaison disponible dans Finemchi',
  fillingSelected:'Mode de remplissage choisi dans Finemchi', waiting:'Réponse attendue dans Finemchi',
  waitEnded:'Réponse reçue dans Finemchi', prefilled:'Lien prérempli disponible dans Finemchi'
}
const eventLabel = (run, event) => (run.app && appEvents[event]) || events[event]
const testLabel = (run, stage) => run.app && stage === 'invitation' ? 'Invitation WhatsApp disponible dans Finemchi'
  : run.app && stage === 'review' ? 'Validation attendue dans Finemchi'
  : run.app && stage === 'failed' ? 'Essai interrompu · vérifier Finemchi et les réglages' : testStages[stage]
const deliveryLabel = (mode, app) => mode === 'real' ? 'Envoi réel' : mode === 'prefill'
  ? (app ? 'Lien prérempli dans Finemchi' : 'Lien prérempli sur Telegram') : 'Simulation'
const deliveryMode = label => label === 'Envoi réel' ? 'real' : label.startsWith('Lien prérempli') ? 'prefill' : 'simulation'

const fillingLabel = mode => mode === 'manual' ? 'Manuel' : 'Automatique (IA)'

function record(run, event, value) {
  if (event === 'profileTest') {
    if (!run.profileTest || !Object.hasOwn(testStages, value)) return
    run.profileTestStatus = value
    run.history.push({ label:testLabel(run, value), at:Date.now() })
    if (run.history.length > 80) run.history.shift()
    return
  }
  if (!Object.hasOwn(events, event)) return
  let label = eventLabel(run, event)
  if (event === 'whatsAppFailure') label = whatsAppFailures.get(value) ?? label
  if (event === 'fillingSelected') {
    if (value !== 'auto' && value !== 'manual') return
    run.filling = fillingLabel(value)
    label += ' · ' + run.filling
  }
  run.history.push({ label: event === 'starting' ? [label, run.mode].join(' · ') : label, at: Date.now() })
  if (run.history.length > 80) run.history.shift()
  switch (event) {
    case 'groupsChanged':
    case 'listening':
      run.groupIds = Array.isArray(value) && value.every(isChatId) ? [...new Set(value)] : isChatId(value) ? [value] : []
      run.group = run.groupIds[0] ?? ''
      if (event === 'groupsChanged') break
      // fall through
    case 'connecting': case 'pairing': case 'readingCode': case 'codeSent': case 'reconnecting': case 'starting':
      run.connection = label
      break
    case 'telegramLink':
      run.link = /^https:\/\/t\.me\/\w+\?start=[a-f0-9]{24}$/.test(value) ? value : ''
      run.connection = label
      break
    case 'telegramReady': run.link = ''; break
    case 'whatsAppFailure': run.issue = label; break
    case 'waiting': run.waits++; break
    case 'waitEnded': run.waits = Math.max(0, run.waits - 1); break
    case 'opening':
      if (run.issue === events.formError) run.issue = ''
      run.form = label
      break
    case 'opened': run.form = label; break
    case 'simulated': case 'prefilled': case 'confirmed': case 'reserved': run.form = ''; break
    case 'setup': case 'uncertain': case 'submissionUncertain': case 'formError': case 'failed': case 'occupied': case 'intervention':
      if (event === 'uncertain' || !run.issue) run.issue = label
      run.form = ''
      break
  }
}

const assets = new Map([
  ['/', ['admin.html', 'text/html']], ['/admin.css', ['admin.css', 'text/css']],
  ['/admin-ui.js', ['admin-ui.js', 'text/javascript']]
])

const problem = (status, message) => Object.assign(Error(message), { status })

function sendToFinemchiWorker(run, command) {
  if (!run?.child?.connected || run.stopping) throw problem(409, 'La session est terminée. Actualise Finemchi.')
  const requestId = randomUUID()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(problem(503, 'La session tarde à répondre. Actualise Finemchi.')), 5000)
    function finish(error) {
      clearTimeout(timer)
      run.requests.delete(requestId)
      if (error) reject(error)
      else resolve()
    }
    run.requests.set(requestId, finish)
    try { run.child.send({ ...command, requestId }, error => { if (error) finish(problem(409, 'La session est interrompue.')) }) }
    catch { finish(problem(409, 'La session est interrompue.')) }
  })
}

async function parameters(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 4096) throw problem(413, 'Données trop longues.')
    chunks.push(chunk)
  }
  if (!size) return {}
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {}
  throw problem(400, 'Données du formulaire invalides.')
}

async function createAccount({ id, groupId = '' }) {
  if (!validUserId(id)) throw problem(400, 'Identifiant invalide. Utilise 1 à 40 caractères minuscules, chiffres, tirets ou tirets bas.')
  if (typeof groupId !== 'string' || groupId.split(/[\s,;]+/).filter(Boolean).some(id => !isChatId(id))) throw problem(400, 'ID de discussion WhatsApp invalide.')
  const target = join('users', id)
  const exists = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (exists) throw problem(409, 'Cet identifiant existe déjà.')
  const profile = JSON.parse(await readFile('profile.example.json', 'utf8'))
  profile.groupIds = [...new Set(groupId.split(/[\s,;]+/).filter(Boolean))]
  profile.groupId = profile.groupIds[0] ?? ''
  profile.fields = profile.fields.map(({ labels }) => ({ labels, value: '' }))
  delete profile.destination
  validate(profile, { requireGroup:false })
  await mkdir('users', { recursive:true })
  const staging = await mkdtemp(join('users', '.creation-'))
  try {
    await writeFile(join(staging, 'profile.json'), JSON.stringify(profile, null, 2) + '\n')
    await rename(staging, target)
  } finally {
    await rm(staging, { recursive:true, force:true })
  }
}

export function createAdmin({ onLifecycle = () => {}, forkWorker = fork, telegramForProfile = sharedTelegram, miniAppUrl, automaticTunnel = false } = {}) {
  miniAppUrl = finemchiUrl(miniAppUrl)
  const runs = new Map()
  const deleting = new Set()
  const operations = new Map()
  const endingNotices = new Set()
  let closing = false
  let configuring = false
  const commandListener = new AbortController()
  const master = masterAlerts(async (text, key) =>
    notifyTelegramMaster(await sharedTelegram(process.cwd()), text, key, AbortSignal.timeout(15000)))
  const ids = async () => ['@main', ...await listUsers()]
  const directory = id => id === '@main' ? '.' : join('users', id)
  async function profileGroups(id) {
    try { return normalizeGroupIds(JSON.parse(await readFile(join(directory(id), 'profile.json'), 'utf8'))) }
    catch (error) { if (error.code === 'ENOENT' || error instanceof SyntaxError) return []; throw error }
  }
  async function serialize(id, operation) {
    const previous = operations.get(id) ?? Promise.resolve()
    const current = previous.then(operation, operation)
    const settled = current.catch(() => {})
    operations.set(id, settled)
    try { return await current }
    finally { if (operations.get(id) === settled) operations.delete(id) }
  }
  function lifecycle(id, run, event, extra = {}) {
    const update = { id, period:run.period, event, at:Date.now(), mode:run.mode, groupId:run.group, issue:run.issue, ...extra }
    master.report(update)
    try { onLifecycle(update) }
    catch (error) { console.error('Événement de suivi non transmis · ' + id, error) }
  }
  async function saveRun(id, run) {
    if (run.stopping || !run.child || !run.listening || !isChatId(run.group) ||
        !['Automatique (IA)', 'Manuel'].includes(run.filling)) return
    const state = await readDashboardState(directory(id))
    await writeDashboardState(directory(id), { ...state,
      intended:state.enabled && (run.mode !== 'Envoi réel' || state.allowReal || (state.intended && state.period === run.period)),
      mode:deliveryMode(run.mode), filling:run.filling === 'Manuel' ? 'manual' : 'auto',
      groupId:run.group, groupIds:run.groupIds ?? [run.group], period:run.period, startedAt:run.startedAt })
  }

  async function snapshot(id) {
    const run = runs.get(id)
    const external = !run?.child && await accountInUse(directory(id)).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return null
    })
    if (external === null) return null
    let group = run?.groupIds?.join(', ') || run?.group
    if (!group) {
      try {
        const profile = JSON.parse(await readFile(join(directory(id), 'profile.json'), 'utf8'))
        group = normalizeGroupIds(profile).join(', ')
      } catch { /* Le compte peut encore nécessiter sa première configuration. */ }
    }
    const active = Boolean(run?.child || run?.retrying)
    const saved = await readDashboardState(directory(id)).catch(() => ({ enabled:false, intended:false, allowReal:false }))
    let state = 'Arrêté'
    const testInfo = await readProfileTestConfig(directory(id)).catch(() => undefined)
    const testStatus = run?.profileTestStatus
    if (external) state = 'Ouvert ailleurs'
    else if (run?.stopping && active) state = 'Arrêt en cours'
    else if (run?.profileTest && testStatus) state = testLabel(run, testStatus)
    else if (active) state = run.retrying ? events.retrying : run.waits ? eventLabel(run, 'waiting') : run.form || (run.issue ? 'Intervention requise' : run.connection)
    else if (run?.issue) state = 'Intervention requise'
    return { id, name: id === '@main' ? 'Compte principal' : id, state, group,
      active, external, connection: active ? run.connection : '', stopping: active && run.stopping, issue: run?.issue || '',
      mode: active ? run.mode : external ? 'Externe' : '—', filling: active ? run.filling : '',
      resumeEnabled:saved.enabled, intended:saved.intended, allowReal:saved.allowReal,
      miniAppEnabled:Boolean(miniAppUrl), testConfigured:Boolean(testInfo), testing:Boolean(active && run?.profileTest), profileTestStatus:testStatus,
      retry:run?.retrying ? { attempt:run.retryAttempt, nextAt:run.retryAt } : null,
      link: active && !run.stopping ? run.link : '', history: run?.history ?? [] }
  }

  async function start(id, mode, resumeState, profileTest, filling = resumeState?.filling, fromMiniApp = false) {
    if (deleting.has(id)) return false
    if (await accountInUse(directory(id)).catch(error => {
      if (error.code !== 'ENOENT') throw error
      return true
    })) return false
    const prior = runs.get(id)
    if (prior?.child || prior?.retrying || deleting.has(id) || closing) return false
    const resuming = Boolean(resumeState)
    if (!resuming && !profileTest) {
      const state = await readDashboardState(directory(id))
      if (state.intended) await writeDashboardState(directory(id), { ...state, intended:false })
      if (closing || deleting.has(id)) return false
    }
    const run = { history: prior?.history ?? [], waits: 0, group: resumeState?.groupId ?? '', groupIds:resumeState?.groupIds ?? [], stopping: false,
      profileTest:Boolean(profileTest), profileTestStatus:profileTest ? undefined : prior?.profileTestStatus,
      app:Boolean(miniAppUrl), requests:new Map(),
      mode: profileTest ? 'Essai' : deliveryLabel(mode, miniAppUrl),
      filling: profileTest ? 'Fiche du profil' : filling ? fillingLabel(filling) : miniAppUrl ? 'À choisir dans Finemchi' : 'À choisir sur Telegram',
      period:resumeState?.period || randomUUID(), startedAt:resumeState?.startedAt || Date.now(), retryAttempt:resumeState?.attempt || 0 }
    const log = message => console.log('[%s] [%s] %s', new Date().toISOString(), id, message)
    log('Démarrage · ' + run.mode)
    record(run, 'starting')
    if (!profileTest) lifecycle(id, run, 'starting')
    const args = ['--remote']
    if (!filling && !profileTest) args.push('--choose-filling')
    if (filling === 'manual') args.push('--manual')
    if (id !== '@main') args.push('--user', id)
    if (mode === 'real') args.push('--submit')
    else if (mode === 'prefill' && !profileTest) args.push('--prefill')
    const dashboardRun = { period:run.period, startedAt:run.startedAt, resume:resuming, ...(miniAppUrl && { finemchi:miniAppUrl, fromMiniApp }),
      ...(resuming && { groupId:run.group, groupIds:run.groupIds }), ...(profileTest && { profileTest }) }
    const child = forkWorker(new URL('./admin-worker.js', import.meta.url), args, {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true,
      env:{ ...process.env, BOT_DASHBOARD_RUN:JSON.stringify(dashboardRun) }
    })
    run.child = child
    runs.set(id, run)
    child.on('message', ({ event, value }) => {
      if (event === 'finemchiGroups' && miniAppUrl && Array.isArray(value)) {
        run.groupNames = new Map(value.filter(entry => Array.isArray(entry) && isChatId(entry[0]) && typeof entry[1] === 'string'))
        return
      }
      if (miniAppUrl && event === 'finemchiAck') {
        run.requests.get(value?.requestId)?.(value.ok ? undefined : problem(409, value.error || 'Cette demande a expiré.'))
        return
      }
      if (miniAppUrl && event === 'finemchiQuestion') { run.question = value?.id ? value : null; return }
      if (miniAppUrl && event === 'finemchiCanAddGroup') { run.canAddGroup = value === true; return }
      if (miniAppUrl && event === 'finemchiNotice') { run.notice = typeof value === 'string' ? value : ''; return }
      if (miniAppUrl && event === 'selectionCancelled') {
        run.selectionCancelled = true
        run.notice = 'Sélection annulée. L’écoute n’a pas démarré.'
        return
      }
      if (miniAppUrl && event === 'finemchiPairingCode') { run.pairingCode = typeof value === 'string' ? value : ''; return }
      if (event === 'diagnostic') {
        log(value)
        return
      }
      record(run, event, value)
      if (profileTest && event !== 'intervention') return
      if (event === 'groupsChanged') void serialize(id, () => saveRun(id, run)).catch(() => {})
      if (event === 'intervention') {
        run.intervention = true
        run.issue = typeof value === 'string' ? value : 'Intervention requise.'
      }
      if (event === 'listening') {
        run.issue = ''
        run.intervention = false
        run.listening = true
        run.listeningAt = Date.now()
        void serialize(id, () => saveRun(id, run)).catch(() => {})
        lifecycle(id, run, 'listening')
      }
      if (event === 'historyGap') lifecycle(id, run, event, {
        key:value?.conversationId ? value.conversationId + ':' + value.checkpoint :
          value?.checkpoint ?? (value?.previousPending ? 'pending-journal' : 'history'), detail:value
      })
      if (event === 'uncertain' || event === 'submissionUncertain') lifecycle(id, run, 'submissionUncertain', { key:value })
      if (event === 'intervention') lifecycle(id, run, 'intervention')
      if (event === 'sessionEndNotified') run.endNotified = true
      if (['connecting', 'pairing', 'codeSent', 'telegramLink', 'telegramReady', 'startupNoticeFailed', 'listening', 'historyGap', 'submissionUncertain',
        'reconnecting', 'occupied', 'setup'].includes(event)) log(eventLabel(run, event))
      if (event === 'whatsAppFailure') {
        log(whatsAppFailures.get(value) ?? events.whatsAppFailure)
        if (value === 'startupIncomplete') run.issue = ''
        else { run.intervention = true; run.issue = whatsAppFailures.get(value) ?? events.whatsAppFailure; lifecycle(id, run, 'intervention') }
      }
    })
    child.on('error', () => {
      log('Échec du lancement du processus.')
      record(run, 'failed')
    })
    const clearInteraction = () => {
      run.question = null
      run.pairingCode = ''
      run.canAddGroup = false
      for (const finish of run.requests.values()) finish(problem(409, 'La session est terminée.'))
    }
    child.once('disconnect', clearInteraction)
    child.once('close', (code, signal) => {
      clearInteraction()
      void serialize(id, async () => {
        log('Processus terminé · ' + (signal ?? 'code ' + code))
        run.child = null
        const stopped = run.stopping || run.selectionCancelled
        if (profileTest) {
          if (!['validated', 'correction', 'cancelled', 'email_failed', 'uncertain', 'failed'].includes(run.profileTestStatus)) {
            record(run, 'profileTest', stopped ? 'cancelled' : 'failed')
          }
          if (['validated', 'correction', 'cancelled'].includes(run.profileTestStatus)) run.notice = ''
          return
        }
        if (run.selectionCancelled) {
          const state = await readDashboardState(directory(id))
          await writeDashboardState(directory(id), { ...state, intended:false })
          lifecycle(id, run, 'stopped')
        }
        if (stopped) record(run, 'stopped')
        if (!stopped && !closing) {
          const state = await readDashboardState(directory(id)).catch(() => null)
          if (run.intervention) lifecycle(id, run, 'intervention')
          else if (state?.enabled && state.intended) {
            const stable = run.listeningAt && Date.now() - run.listeningAt >= 30000
            scheduleResume(id, state, stable ? 1 : run.retryAttempt + 1)
          }
          else {
            run.issue ||= 'Le processus s’est arrêté. Démarre le profil ou active sa reprise automatique.'
            lifecycle(id, run, 'intervention')
          }
        }
        if (run.app || closing || run.endNotified || run.retrying) return
        const profile = id === '@main' ? 'Compte principal' : id
        const notice = sharedTelegram(process.cwd(), id).then(async bot => {
          if (!bot) return
          const chatId = await telegramChat(bot)
          if (chatId) await notifyTelegram(bot, chatId, stopped
            ? 'Bot arrêté · ' + profile + '\n\nLa surveillance WhatsApp est arrêtée.'
            : 'Session interrompue · ' + profile + '\n\nConsulte le tableau de bord pour voir l’état du profil.')
        }).catch(() => log('Notification de fin non envoyée. Vérifie la liaison Telegram du profil.'))
        endingNotices.add(notice)
        void notice.finally(() => endingNotices.delete(notice))
      }).catch(() => {})
    })
    run.finished = new Promise(resolve => child.once('close', resolve))
    return true
  }

  function cancelRetry(run) {
    clearTimeout(run.retryTimer)
    run.retryTimer = undefined
    run.retrying = false
  }

  async function stop(id, { clearIntent = true } = {}) {
    const run = runs.get(id)
    if ((!run?.child && !run?.retrying) || run.stopping) return false
    if (clearIntent && !run.profileTest) {
      const state = await readDashboardState(directory(id))
      await writeDashboardState(directory(id), { ...state, intended:false })
      lifecycle(id, run, 'stopped')
    }
    run.stopping = true
    run.notice = ''
    cancelRetry(run)
    record(run, run.child ? 'stopping' : 'stopped')
    if (run.child?.connected) run.child.send('stop', () => {})
    return true
  }

  async function configureTest(id, data) {
    let config
    try { config = normalizeProfileTestConfig(data) }
    catch (error) { throw problem(400, error.message) }
    return serialize('@test-config', () => serialize(id, async () => {
      if (runs.get(id)?.child || runs.get(id)?.retrying || deleting.has(id)) {
        throw problem(409, 'Arrête le compte avant de modifier son groupe d’essai.')
      }
      if (!(await ids()).includes(id)) throw problem(404, 'Compte introuvable.')
      for (const other of await ids()) {
        if ((await profileGroups(other)).includes(config.groupId)) {
          throw problem(400, 'Utilise un groupe dédié, distinct des discussions en écoute.')
        }
        if (other !== id && (await readProfileTestConfig(directory(other)).catch(() => undefined))?.groupId === config.groupId) {
          throw problem(409, 'Ce groupe d’essai est déjà associé à un autre profil.')
        }
      }
      await writeProfileTestConfig(directory(id), config)
    }))
  }

  async function startTest(id, fromMiniApp = false) {
    const config = await readProfileTestConfig(directory(id)).catch(() => undefined)
    if (!config) throw problem(400, 'Configure le groupe, l’invitation et le formulaire d’essai dans le tableau de bord.')
    if ((await profileGroups(id)).includes(config.groupId)) {
      throw problem(400, 'Retire le groupe d’essai des discussions en écoute.')
    }
    await readProfileTestEmail(process.cwd()).catch(() => { throw problem(400, emailTestInstructions) })
    if (!await telegramForProfile(process.cwd(), id).catch(() => null)) throw problem(400, tokenInstructions)
    if (!await start(id, 'simulation', undefined, config, undefined, fromMiniApp)) {
      throw problem(409, 'Arrête l’écoute du compte avant de lancer un essai.')
    }
  }

  function savedRun(id, state) {
    if (!runs.has(id)) {
      runs.set(id, { app:Boolean(miniAppUrl), history:[], waits:0, group:state.groupId, groupIds:state.groupIds, mode:deliveryLabel(state.mode, miniAppUrl),
        filling:fillingLabel(state.filling), period:state.period, startedAt:state.startedAt })
    }
    return runs.get(id)
  }

  function markIntervention(id, run, issue) {
    run.intervention = true
    run.issue = issue
    record(run, 'intervention')
    lifecycle(id, run, 'intervention')
  }

  function scheduleResume(id, state, attempt = 1) {
    const run = savedRun(id, state)
    if (attempt > 5) {
      cancelRetry(run)
      markIntervention(id, run, 'Reprise interrompue après plusieurs tentatives. Vérifie WhatsApp et le profil.')
      return
    }
    run.retrying = true
    run.retryAttempt = attempt
    const delay = 1000 * 2 ** (attempt - 1)
    run.retryAt = Date.now() + delay
    record(run, 'retrying')
    lifecycle(id, run, 'retrying', { attempt, nextAt:run.retryAt })
    run.retryTimer = setTimeout(() => {
      void serialize(id, async () => {
        if (!run.retrying || runs.get(id) !== run) return
        cancelRetry(run)
        const latest = await readDashboardState(directory(id)).catch(() => null)
        if (!latest?.enabled || !latest.intended || run.stopping || closing) return
        if (latest.mode === 'real' && !latest.allowReal) {
          markIntervention(id, run, 'Autorisation de reprise en envoi réel désactivée.')
          return
        }
        if (!await start(id, latest.mode, { ...latest, attempt })) scheduleResume(id, latest, attempt + 1)
      }).catch(() => markIntervention(id, run, 'Impossible de reprendre le profil. Vérifie les fichiers locaux.'))
    }, delay)
  }

  async function deleteAccount(id) {
    if (!validUserId(id)) throw problem(400, 'Le compte principal ne peut pas être supprimé.')
    if (runs.get(id)?.child || runs.get(id)?.retrying || deleting.has(id)) throw problem(409, 'Arrête ce compte avant de le supprimer.')
    deleting.add(id)
    let release
    const users = resolve('users')
    const target = join(users, id)
    const staged = join(users, '.suppression-' + randomUUID())
    try {
      if (!(await lstat(users)).isDirectory() || !(await lstat(target)).isDirectory()) {
        throw problem(404, 'Compte introuvable.')
      }
      try { release = await lockAccount(target) }
      catch (error) {
        if (error.cause?.code === 'EADDRINUSE') throw problem(409, 'Arrête ce compte dans son autre fenêtre avant de le supprimer.')
        throw error
      }
      await rename(target, staged)
      try { await removeTelegramBindings(process.cwd(), id) }
      catch (error) {
        await rename(staged, target)
        throw error
      }
      runs.delete(id)
      try { await rm(staged, { recursive:true, maxRetries:5 }) }
      catch { throw problem(500, 'Compte retiré. Certains fichiers restent dans ' + staged + '.') }
    } finally {
      if (release) await release()
      deleting.delete(id)
    }
  }

  async function loadStudent(id) {
    const filename = join(directory(id), 'profile.json')
    const raw = await readFile(filename, 'utf8')
    return { filename, profile:validate(JSON.parse(raw), { requireGroup:false }),
      revision:createHash('sha256').update(raw).digest('hex') }
  }

  const miniApp = (miniAppUrl || automaticTunnel) && createFinemchiServer({
    botForApp:() => telegramForProfile(process.cwd()),
    parameters,
    accessProfile:(id, chatId, data) => serialize(id, async () => {
      if (closing || deleting.has(id) || !(await ids()).includes(id)) throw problem(404, 'Profil introuvable dans le tableau de bord.')
      if (data) {
        const run = runs.get(id)
        const question = run?.question
        if (data.action === 'start') {
          if (!['manual', 'auto'].includes(data.filling)) throw problem(400, 'Choisis un mode de remplissage.')
          await loadStudent(id)
          if (!await start(id, 'prefill', undefined, undefined, data.filling, true)) throw problem(409, 'Le profil est déjà occupé.')
        } else if (data.action === 'start-test') {
          await startTest(id, true)
        } else if (data.action === 'answer') {
          if (!question || question.id !== data.id || ['profile', 'destinations'].includes(question.type)) {
            throw problem(409, 'Cette question a changé. Actualise Finemchi.')
          }
          if (typeof data.answer !== 'string' || !data.answer.trim()) throw problem(400, 'Saisis une réponse.')
          await sendToFinemchiWorker(run, { action:'finemchiAnswer', id:question.id, answer:data.answer })
        } else if (data.action === 'add-group') {
          if (!run?.canAddGroup || question) throw problem(409, 'Termine l’étape en cours avant d’ajouter un groupe.')
          await sendToFinemchiWorker(run, { action:'finemchiAddGroup' })
        } else if (data.action === 'stop') {
          if (!await stop(id)) throw problem(409, 'Ce profil est déjà arrêté ou ouvert ailleurs.')
        } else {
          if (!['profile', 'destinations', 'remove-group'].includes(data.action)) throw problem(400, 'Action inconnue.')
          // Pendant cette étape le worker détient le verrou du compte et attend la sauvegarde avant de relire la fiche.
          const waitingForSave = question && question.type === data.action && question.id === data.id && !run.stopping
          if (!waitingForSave && (data.id !== undefined || run?.child || run?.retrying)) {
            throw problem(409, 'La fiche a changé ou l’écoute est en cours. Actualise Finemchi.')
          }
          const release = !waitingForSave && await lockAccount(directory(id)).catch(error => {
            if (error.cause?.code === 'EADDRINUSE') throw problem(409, 'Ferme la fiche ou le profil ouvert ailleurs, puis réessaie.')
            throw error
          })
          try {
            const { filename, profile, revision } = await loadStudent(id)
            if (revision !== data.revision) throw problem(409, 'La fiche a changé. Actualise Finemchi avant de réessayer.')
            if (data.action === 'profile') {
              try { updateStudentProfile(profile, data.values) }
              catch (error) { throw problem(400, error.message) }
            } else if (data.action === 'destinations') {
              const { countries, zones } = data
              if (![countries, zones].every(values => Array.isArray(values) && new Set(values).size === values.length) || zones.includes('Europe')) {
                throw problem(400, 'Vérifie le classement des pays et des zones.')
              }
              const destination = { countries, continents:zones, confirmed:true }
              try { validateDestination(destination) }
              catch (error) { throw problem(400, error.message) }
              profile.destination = destination
            } else {
              const groups = normalizeGroupIds(profile)
              if (!Number.isInteger(data.index) || !groups[data.index]) throw problem(400, 'Discussion introuvable.')
              groups.splice(data.index, 1)
              profile.groupId = groups[0] ?? ''
              profile.groupIds = groups
            }
            if (waitingForSave && run.question !== question) throw problem(409, 'Cette étape est terminée.')
            await saveProfile(filename, validate(profile, { requireGroup:false }))
            if (waitingForSave) await sendToFinemchiWorker(run, { action:'finemchiAnswer', id:question.id, answer:'saved' })
          } finally { if (release) await release() }
        }
      }
      const account = await snapshot(id)
      const { profile, revision } = await loadStudent(id)
      const run = runs.get(id)
      const active = Boolean(account?.active)
      const interactive = Boolean(run?.child?.connected && !account?.stopping)
      const editable = !active && !account?.external
      const connection = active && !account.stopping && !account.retry && run.connection === events.listening
      const groupIds = normalizeGroupIds(profile)
      const groups = groupIds.map((groupId, index) => run?.groupNames?.get(groupId) || 'Discussion ' + (index + 1))
      const saved = await readDashboardState(directory(id))
      return {
        revision, profile:studentProfile(profile), editable, active, external:Boolean(account?.external), stopping:Boolean(account?.stopping),
        listening:connection, groupCount:connection ? run.groupIds?.length ?? 0 : 0, groups,
        status:connection ? 'Écoute active' : account?.connection === events.listening ? account.state : account?.state ?? 'Arrêté',
        filling:run?.filling === fillingLabel('manual') ? 'manual' : run?.filling === fillingLabel('auto') ? 'auto' : saved.filling,
        delivery:active ? run.mode : '', question:interactive ? run.question ?? null : null,
        pairingCode:interactive ? run.pairingCode ?? '' : '', canAddGroup:interactive && Boolean(run.canAddGroup) && !run.question,
        notice:account?.issue && account.issue !== events.formError ? account.issue : run?.notice || account?.issue || '',
        testConfigured:Boolean(account?.testConfigured), testing:Boolean(account?.testing),
        countries:profile.destination?.draft ?? profile.destination?.countries ?? [],
        zones:profile.destination?.continentDraft ?? profile.destination?.continents ?? [],
        prefilledForm:await readFinemchiPrefill(directory(id), chatId)
      }
    })
  })

  const server = createServer(async (req, res) => {
    function reply(code, data, type = 'application/json') {
      res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" })
      res.end(type === 'application/json' ? JSON.stringify(data) : data)
    }
    try {
      const host = '127.0.0.1:' + server.address().port
      if (req.headers.host !== host) return reply(403, 'Accès local uniquement.')
      if (req.method === 'GET' && assets.has(req.url)) {
        const [name, type] = assets.get(req.url)
        return reply(200, await readFile(new URL('./admin/' + name, import.meta.url)), type)
      }
      if (req.method === 'GET' && req.url === '/api/accounts') {
        const accounts = await Promise.all((await ids()).map(snapshot))
        return reply(200, accounts.filter(Boolean))
      }
      const match = /^\/api\/accounts\/(@main|[a-z0-9_-]+)\/(start|stop|delete|configure|test|test-config)$/.exec(req.url)
      if (req.method === 'GET' && match?.[2] === 'test-config') {
        if (!(await ids()).includes(match[1])) return reply(404, 'Compte introuvable.')
        return reply(200, await readProfileTestConfig(directory(match[1])) ?? null)
      }
      if (req.method !== 'POST' || (!match && req.url !== '/api/accounts')) return reply(404, 'Commande inconnue.')
      if (req.headers.origin !== 'http://' + host || req.headers['x-admin-action'] !== '1') return reply(403, 'Origine refusée.')
      const data = await parameters(req)
      if (!match) {
        if (configuring || deleting.has(data.id)) return reply(409, 'Une modification est déjà en cours.')
        configuring = true
        try { await createAccount(data) } finally { configuring = false }
        return reply(201, true)
      }
      const [, id, action] = match
      if (!(await ids()).includes(id)) return reply(404, 'Compte introuvable.')
      if (action === 'delete') {
        await serialize(id, () => deleteAccount(id))
        return reply(200, true)
      }
      if (action === 'test') await serialize(id, () => startTest(id))
      else if (action === 'test-config') await configureTest(id, data)
      else if (action === 'start') {
        const { mode = 'prefill' } = data
        if (!['prefill', 'simulation', 'real'].includes(mode)) return reply(400, 'Mode de lancement invalide.')
        let bot
        try { bot = await telegramForProfile(process.cwd(), id) } catch { return reply(400, tokenInstructions) }
        if (!bot) return reply(400, tokenInstructions)
        if (!(await serialize(id, () => start(id, mode)))) return reply(409, 'Ce compte est déjà occupé.')
      } else if (action === 'configure') {
        if (typeof data.enabled !== 'boolean' || typeof data.allowReal !== 'boolean') return reply(400, 'Réglages invalides.')
        await serialize(id, async () => {
          const state = await readDashboardState(directory(id))
          const run = runs.get(id)
          const ready = run?.child && run.listening && !run.stopping && isChatId(run.group) &&
            ['Automatique (IA)', 'Manuel'].includes(run.filling)
          const intended = data.enabled && (state.intended || (ready && (run.mode !== 'Envoi réel' || data.allowReal)))
          await writeDashboardState(directory(id), { ...state, enabled:data.enabled, allowReal:data.allowReal,
            ...(ready && { mode:deliveryMode(run.mode),
              filling:run.filling === 'Manuel' ? 'manual' : 'auto', groupId:run.group, groupIds:run.groupIds ?? [run.group],
              period:run.period, startedAt:run.startedAt }), intended:Boolean(intended) })
          if (!data.enabled && run?.retrying) cancelRetry(run)
        })
      } else if (!await serialize(id, () => stop(id))) return reply(409, 'Aucun compte à arrêter ici.')
      reply(202, true)
    } catch (error) {
      reply(error.status || 500, error.status ? error.message : 'Impossible de lire les comptes ou de lancer la commande.')
    }
  })
  let commands, startup, closed
  async function acceptCommands() {
    try {
      const bot = await sharedTelegram(process.cwd())
      if (!bot) return
      const owners = listenForProfileCommands(bot, commandListener.signal, async id => {
        if (!(await ids()).includes(id)) {
          return 'Associe d’abord ton profil à cette discussion depuis le tableau de bord.'
        }
        if (!(await serialize(id, () => start(id, 'prefill')))) return 'Le bot est déjà démarré pour ce profil.'
      }, async id => {
        if (!(await ids()).includes(id)) return 'Associe d’abord ton profil depuis le tableau de bord.'
        try { await serialize(id, () => startTest(id)) }
        catch (error) { if (error.status) return error.message; throw error }
      }, async (id, chatId) => {
        if (!(await ids()).includes(id)) return 'Associe d’abord ton profil depuis le tableau de bord.'
        const release = await serialize(id, async () => {
          if (runs.get(id)?.child || runs.get(id)?.retrying || deleting.has(id) || closing) return
          try { return await lockAccount(directory(id)) }
          catch (error) { if (error.cause?.code !== 'EADDRINUSE') throw error }
        })
        if (!release) return 'Arrête l’écoute du compte ou ferme la fiche déjà ouverte, puis renvoie /profil.'
        const deadline = AbortSignal.timeout(300000)
        const signal = AbortSignal.any([commandListener.signal, deadline])
        try {
          const filename = join(directory(id), 'profile.json')
          const options = { requireGroup:false }
          const profile = validate(JSON.parse(await readFile(filename, 'utf8')), options)
          const name = id === '@main' ? 'Compte principal' : id
          await completeProfile(profile, filename, (question, title) =>
            askTelegram(bot, chatId, question, title + ' · ' + name, signal), { ...options, review:true })
          return 'Fiche enregistrée. Envoie /connecter pour reprendre l’écoute.'
        } catch (error) {
          if (deadline.aborted) return 'La fiche a expiré. Les réponses déjà enregistrées sont conservées. Envoie /profil pour continuer.'
          throw error
        } finally { await release() }
      }, miniAppUrl)
      const supervisor = listenForMasterCommands(bot, commandListener.signal, async () => {
        const states = await Promise.all((await ids()).map(async id => {
          const account = await snapshot(id).catch(() => ({ id, state:'État temporairement indisponible' }))
          if (!account) return null
          return { account:account.id, status:account.state, details:account.active ? account.mode : undefined }
        }))
        return states.filter(Boolean)
      })
      const commandFailed = () => {
        if (!commandListener.signal.aborted) console.error('Écoute Telegram interrompue. Vérifie le bot et la connexion.')
      }
      await Promise.all([owners.catch(commandFailed), supervisor.catch(commandFailed)])
    } catch {
      if (!commandListener.signal.aborted) console.error('Commandes Telegram indisponibles. Vérifie .secrets/telegram.env et la connexion.')
    }
  }
  async function resumeSaved() {
    for (const id of await ids()) {
      if (closing) break
      await serialize(id, async () => {
        if (runs.has(id) || closing) return
        const state = await readDashboardState(directory(id))
        if (!state.enabled || !state.intended) return
        if (state.mode === 'real' && !state.allowReal) {
          markIntervention(id, savedRun(id, state), 'La reprise en envoi réel doit être autorisée à nouveau.')
          return
        }
        if (!state.groupId || !state.groupIds.length || !state.filling || !state.period || state.startedAt <= 0) {
          markIntervention(id, savedRun(id, state), 'Configuration de reprise incomplète. Démarre le profil depuis le tableau de bord.')
          return
        }
        const bot = await telegramForProfile(process.cwd(), id).catch(() => null)
        if (closing) return
        if (!bot) markIntervention(id, savedRun(id, state), tokenInstructions)
        else if (!await start(id, state.mode, state) && !closing) scheduleResume(id, state)
      }).catch(() => {
        if (!closing) console.error('Reprise indisponible · ' + id)
      })
    }
  }
  server.once('listening', () => {
    commands = acceptCommands()
    startup = resumeSaved().catch(() => { if (!closing) console.error('Impossible de charger les reprises enregistrées.') })
  })
  return { server, miniApp, activateMiniApp(url) { miniAppUrl = finemchiUrl(url) }, close() {
    closed ??= (async () => {
      closing = true
      commandListener.abort()
      const stopped = [commands, startup, new Promise(resolve => server.close(resolve))]
      if (miniApp) stopped.push(new Promise(resolve => miniApp.close(resolve)))
      for (const [id, run] of runs) {
        stopped.push(run.finished, serialize(id, () => stop(id, { clearIntent:false })))
      }
      await Promise.all(stopped)
      await Promise.all(operations.values())
      await Promise.all(endingNotices)
      await master.settled()
    })()
    return closed
  } }
}

export async function runDashboard(telegramOnly, dashboardPort = 4317, miniAppPort = 4318) {
  const configuredUrl = telegramOnly ? undefined : finemchiUrl(process.env.FINEMCHI_URL)
  const miniAppUrl = configuredUrl && !new URL(configuredUrl).hostname.endsWith('.trycloudflare.com') ? configuredUrl : undefined
  const automaticTunnel = !telegramOnly && !miniAppUrl
  const admin = createAdmin({ miniAppUrl, automaticTunnel })
  const shutdown = new AbortController()
  const stop = () => { shutdown.abort(); return admin.close() }
  function tunnelFailed(error) {
    console.error(error.message)
    process.exitCode = 1
    void stop()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  async function listen(server, port) {
    shutdown.signal.throwIfAborted()
    server.listen(port, '127.0.0.1')
    try { await once(server, 'listening') }
    catch (error) {
      if (error.code !== 'EADDRINUSE') throw error
      throw Error('Port ' + port + ' occupé. Ferme le dashboard déjà ouvert, puis relance npm.cmd start.')
    }
  }
  try {
    if (admin.miniApp) {
      await listen(admin.miniApp, miniAppPort)
      const origin = 'http://127.0.0.1:' + admin.miniApp.address().port
      const address = miniAppUrl || await startFinemchiTunnel(origin, shutdown.signal, tunnelFailed)
      admin.activateMiniApp(address)
      console.log('Mini App Finemchi · ' + address)
    }
    await listen(admin.server, dashboardPort)
    console.log('Dashboard administrateur · http://127.0.0.1:' + admin.server.address().port)
    return { ...admin, close:stop }
  } catch (error) {
    if (!shutdown.signal.aborted) {
      console.error(error.message)
      process.exitCode = 1
    }
    await stop()
  } finally {
    const removeHandlers = () => {
      process.removeListener('SIGINT', stop)
      process.removeListener('SIGTERM', stop)
    }
    if (admin.server.listening) admin.server.once('close', removeHandlers)
    else removeHandlers()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  try {
    if (!args.length || args.length === 1 && args[0] === '--telegram-only') {
      await runDashboard(args[0] === '--telegram-only')
    } else {
      const { runBot } = await import('./bot.js')
      await runBot(args)
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
