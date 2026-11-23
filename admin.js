import { fork } from 'node:child_process'
import { createServer } from 'node:http'
import { lstat, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { listUsers, validUserId } from './users.js'
import { isChatId, validate } from './profile.js'
import { sharedTelegram, tokenInstructions, listenForProfileCommands, telegramChat, notifyTelegram } from './telegram.js'
import { accountInUse } from './account-lock.js'

const events = {
  starting: 'Démarrage demandé', connecting: 'Connexion en cours', pairing: 'Numéro WhatsApp demandé sur Telegram',
  codeSent: 'Code de liaison envoyé sur Telegram',
  readingCode: 'Demande du code dans WhatsApp Web',
  whatsAppFailure: 'Liaison WhatsApp interrompue.',
  telegramLink: 'Transmettre le lien Telegram', telegramReady: 'Telegram lié',
  fillingSelected: 'Mode de remplissage choisi sur Telegram',
  startupNoticeFailed: 'Message de démarrage Telegram non envoyé',
  listening: 'En écoute', reconnecting: 'Reconnexion WhatsApp', detected: 'Lien de formulaire détecté',
  opening: 'Ouverture du formulaire', opened: 'Formulaire ouvert', waiting: 'Réponse attendue sur Telegram',
  waitEnded: 'Fin de l’attente Telegram', simulated: 'Simulation terminée', confirmed: 'Réponse confirmée par Google',
  reserved: 'Envoi déjà réservé ou traité', uncertain: 'Envoi à vérifier dans Google',
  formError: 'Formulaire interrompu · vérifier Chrome', setup: tokenInstructions,
  occupied: 'Compte déjà ouvert ailleurs', stopping: 'Arrêt demandé', stopped: 'Arrêté',
  failed: 'Démarrage ou connexion interrompus · vérifier le profil et les connexions'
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

function record(run, event, value) {
  if (!Object.hasOwn(events, event)) return
  let label = events[event]
  if (event === 'whatsAppFailure') label = whatsAppFailures.get(value) ?? label
  if (event === 'fillingSelected') {
    if (value !== 'auto' && value !== 'manual') return
    run.filling = value === 'auto' ? 'Automatique (IA)' : 'Manuel'
    label += ' · ' + run.filling
  }
  run.history.push({ label: event === 'starting' ? [label, run.mode].join(' · ') : label, at: Date.now() })
  if (run.history.length > 80) run.history.shift()
  switch (event) {
    case 'listening':
      run.group = isChatId(value) ? value : ''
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
    case 'simulated': case 'confirmed': case 'reserved': run.form = ''; break
    case 'setup': case 'uncertain': case 'formError': case 'failed': case 'occupied':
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
  if (typeof groupId !== 'string' || (groupId && !isChatId(groupId))) throw problem(400, 'ID de discussion WhatsApp invalide.')
  const target = join('users', id)
  const exists = await lstat(target).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (exists) throw problem(409, 'Cet identifiant existe déjà.')
  const profile = JSON.parse(await readFile('profile.example.json', 'utf8'))
  profile.groupId = groupId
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

export function createAdmin() {
  const runs = new Map()
  const endingNotices = new Set()
  let closing = false
  let configuring = false
  const commandListener = new AbortController()
  const ids = async () => ['@main', ...await listUsers()]
  const directory = id => id === '@main' ? '.' : join('users', id)

  async function snapshot(id) {
    const run = runs.get(id)
    const external = !run?.child && await accountInUse(directory(id))
    let group = run?.group
    if (!group) {
      try {
        const profile = JSON.parse(await readFile(join(directory(id), 'profile.json'), 'utf8'))
        group = isChatId(profile.groupId) ? profile.groupId : ''
      } catch { /* Le compte peut encore nécessiter sa première configuration. */ }
    }
    const active = Boolean(run?.child)
    let state = 'Arrêté'
    if (external) state = 'Ouvert ailleurs'
    else if (run?.stopping && active) state = 'Arrêt en cours'
    else if (active) state = run.waits ? events.waiting : run.form || (run.issue ? 'Intervention requise' : run.connection)
    else if (run?.issue) state = 'Intervention requise'
    return { id, name: id === '@main' ? 'Compte principal' : id, state, group,
      active, external, connection: active ? run.connection : '', stopping: active && run.stopping, issue: run?.issue || '',
      mode: active ? run.mode : external ? 'Externe' : '—', filling: active ? run.filling : '',
      link: active && !run.stopping ? run.link : '', history: run?.history ?? [] }
  }

  async function start(id, mode) {
    if (await accountInUse(directory(id))) return false
    const prior = runs.get(id)
    if (prior?.child || closing) return false
    const run = { history: prior?.history ?? [], waits: 0, group: '', stopping: false,
      mode: mode === 'real' ? 'Envoi réel' : 'Simulation', filling: 'À choisir sur Telegram' }
    const log = message => console.log('[%s] [%s] %s', new Date().toISOString(), id, message)
    log('Démarrage · ' + run.mode)
    record(run, 'starting')
    const args = ['--remote', '--choose-filling']
    if (id !== '@main') args.push('--user', id)
    if (mode === 'real') args.push('--submit')
    const child = fork(new URL('./admin-worker.js', import.meta.url), args, {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true
    })
    run.child = child
    runs.set(id, run)
    child.on('message', ({ event, value }) => {
      if (event === 'diagnostic') {
        log(value)
        return
      }
      record(run, event, value)
      if (event === 'occupied') run.occupied = true
      if (event === 'sessionEndNotified') run.endNotified = true
      if (['connecting', 'pairing', 'codeSent', 'telegramLink', 'telegramReady', 'startupNoticeFailed', 'listening',
        'reconnecting', 'occupied', 'setup'].includes(event)) log(events[event])
      if (event === 'whatsAppFailure') log(whatsAppFailures.get(value) ?? events.whatsAppFailure)
    })
    child.on('error', () => {
      log('Échec du lancement du processus.')
      record(run, 'failed')
    })
    child.once('close', (code, signal) => {
      log('Processus terminé · ' + (signal ?? 'code ' + code))
      run.child = null
      const stopped = code === 0 || run.stopping
      if (stopped) record(run, 'stopped')
      else if (!run.issue) record(run, 'failed')
      if (!child.pid || run.occupied || run.endNotified) return
      const profile = id === '@main' ? 'Compte principal' : id
      const text = stopped ? 'Bot arrêté · ' + profile + '\n\nLa surveillance WhatsApp est arrêtée.' :
        'Session interrompue · ' + profile + '\n\nConsulte le tableau de bord pour voir l’état du profil.'
      const notice = sharedTelegram(process.cwd(), id).then(async bot => {
        if (!bot) return
        const chatId = await telegramChat(bot)
        if (chatId) await notifyTelegram(bot, chatId, text)
      }).catch(() => log('Notification de fin non envoyée. Vérifie la liaison Telegram du profil.'))
      endingNotices.add(notice)
      void notice.finally(() => endingNotices.delete(notice))
    })
    return true
  }

  function stop(run) {
    if (!run?.child || run.stopping) return false
    run.stopping = true
    record(run, 'stopping')
    if (run.child.connected) run.child.send('stop', () => {})
    return true
  }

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
      if (req.method === 'GET' && req.url === '/api/accounts') return reply(200, await Promise.all((await ids()).map(snapshot)))
      const match = /^\/api\/accounts\/(@main|[a-z0-9_-]+)\/(start|stop)$/.exec(req.url)
      if (req.method !== 'POST' || (!match && req.url !== '/api/accounts')) return reply(404, 'Commande inconnue.')
      if (req.headers.origin !== 'http://' + host || req.headers['x-admin-action'] !== '1') return reply(403, 'Origine refusée.')
      const data = await parameters(req)
      if (!match) {
        if (configuring) return reply(409, 'Une création est déjà en cours.')
        configuring = true
        try { await createAccount(data) } finally { configuring = false }
        return reply(201, true)
      }
      const [, id, action] = match
      if (!(await ids()).includes(id)) return reply(404, 'Compte introuvable.')
      if (action === 'start') {
        const { mode = 'simulation' } = data
        if (!['simulation', 'real'].includes(mode)) return reply(400, 'Mode de lancement invalide.')
        let bot
        try { bot = await sharedTelegram(process.cwd(), id) } catch { return reply(400, tokenInstructions) }
        if (!bot) return reply(400, tokenInstructions)
        if (!(await start(id, mode))) return reply(409, 'Ce compte est déjà occupé.')
      } else if (!stop(runs.get(id))) return reply(409, 'Aucun compte à arrêter ici.')
      reply(202, true)
    } catch (error) {
      reply(error.status || 500, error.status ? error.message : 'Impossible de lire les comptes ou de lancer la commande.')
    }
  })
  let commands
  async function acceptCommands() {
    try {
      const bot = await sharedTelegram(process.cwd())
      if (!bot) return
      await listenForProfileCommands(bot, commandListener.signal, async id => {
        if (!(await ids()).includes(id)) {
          return 'Associe d’abord ton profil à cette discussion depuis le tableau de bord.'
        }
        if (!(await start(id, 'simulation'))) return 'Le bot est déjà démarré pour ce profil.'
      })
    } catch {
      if (!commandListener.signal.aborted) console.error('Commandes Telegram indisponibles. Vérifie .secrets/telegram.env et la connexion.')
    }
  }
  server.once('listening', () => { commands = acceptCommands() })
  return { server, async close() {
    closing = true
    commandListener.abort()
    const stopped = [commands]
    for (const run of runs.values()) {
      if (run.child) stopped.push(new Promise(resolve => run.child.once('close', resolve)))
      stop(run)
    }
    stopped.push(new Promise(resolve => server.close(resolve)))
    await Promise.all(stopped)
    await Promise.all(endingNotices)
  } }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  if (args.length) {
    try {
      const { runBot } = await import('./bot.js')
      await runBot(args)
    } catch (error) {
      console.error(error.message)
      process.exitCode = 1
    }
  } else {
    const admin = createAdmin()
    admin.server.on('error', error => {
      console.error(error.code === 'EADDRINUSE' ? 'Port 4317 occupé. Vérifie si le dashboard est déjà ouvert.' : error.message)
      process.exitCode = 1
    })
    admin.server.listen(4317, '127.0.0.1', () => console.log('Dashboard administrateur · http://127.0.0.1:4317'))
    process.once('SIGINT', admin.close)
    process.once('SIGTERM', admin.close)
  }
}
