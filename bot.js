import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'
import whatsapp from 'whatsapp-web.js'
import { WhatsAppClient, WhatsAppError, PhoneNumberAuth, askWhatsAppNumber, sendWhatsAppCode, validateWhatsAppCode, selectWhatsAppChat, alternateChatId, askGroupInTerminal } from './whatsapp-client.js'
import { launchOptions, prepareUserDirectory, tabScript } from './users.js'
import { lockAccount } from './account-lock.js'
import { completeProfile, studentProfile, isChatId, normalizeGroupIds, saveProfile, validate } from './profile.js'
import { readDeepSeekConfig } from './decisions.js'
import { linksFromMessage } from './messages.js'
import { createLinkJournal } from './link-journal.js'
import { FormError, processForm } from './forms.js'
import { sharedTelegram, tokenInstructions, linkTelegram, notifyTelegram, notifyPrefilledForm, inviteFinemchi, askTelegram, telegramChat, listenForGroupRequests } from './telegram.js'
import { isProfileTestMessage, ProfileTestError, runProfileTest } from './profile-test-flow.js'
import { readProfileTestConfig, readProfileTestEmail } from './profile-test-settings.js'
import { saveFinemchiPrefill } from './finemchi.js'

const chrome = { channel: 'chrome', headless: false }
const submissionDirectory = '.sessions/submissions'
const profileFile = 'profile.json'

class ResumeError extends Error {}
const expiredSession = () => new ResumeError('Session WhatsApp à reconnecter. Relance le profil manuellement pour le lier.')
const journalFailure = () => new ResumeError('Journal de rattrapage inaccessible. Vérifie les fichiers locaux avant de relancer.')

function whatsappStartupError(cause) {
  return Object.assign(new WhatsAppError('WhatsApp Web n’a pas fini de se connecter. Vérifie la fenêtre WhatsApp Web sur le PC, puis relance le compte.', { cause }),
    { whatsAppState: 'startupIncomplete' })
}

async function loadProfile(profileOptions) {
  try {
    const json = await readFile(profileFile, 'utf8')
    return validate(JSON.parse(json), profileOptions)
  } catch (error) {
    if (error.code === 'ENOENT') {
      throw Error('Copier profile.example.json vers profile.json et remplir la fiche.')
    }
    throw error
  }
}

async function prepareFormPage(page) {
  await mkdir(submissionDirectory, { recursive: true })
  const allowedOrigins = ['https://forms.gle', 'https://docs.google.com', 'https://accounts.google.com']
  await page.setRequestInterception(true)
  page.on('request', async request => {
    const mainNavigation = request.isNavigationRequest() && request.frame() === page.mainFrame()
    const origin = new URL(request.url()).origin
    try {
      if (mainNavigation && !allowedOrigins.includes(origin)) {
        await request.abort()
      } else {
        await request.continue()
      }
    } catch {
      // L'onglet peut se fermer alors qu'une requête est encore en cours.
    }
  })
}

async function reconcileHistory(chat, alternateId, receive, report, historyState, signal) {
  if (historyState.scanning || signal.aborted) return
  historyState.scanning = true
  const checkpoint = Date.now()
  const previous = historyState.checkpoint
  let ordered = [], complete = false
  try {
    try {
      const messages = await chat.fetchMessages({ limit:50 })
      ordered = [...messages].sort((a, b) => Number(a.timestamp) - Number(b.timestamp))
      complete = ordered.length < 50 || !previous || ordered[0].timestamp * 1000 <= previous + 1000
    } catch {
      if (!signal.aborted) console.error('Historique récent indisponible. Écoute directe active.')
    }
    if (signal.aborted) return
    if (!complete && previous) report('historyGap', { checkpoint:previous, conversationId:chat.id._serialized })
    const overlap = previous ? previous - 5 * 60 * 1000 : 0
    await receive(ordered.filter(message => Number(message.timestamp) * 1000 >= overlap), alternateId,
      { history:true, complete, checkpoint, conversationId:chat.id._serialized })
    historyState.incomplete = !complete
  } finally {
    historyState.scanning = false
  }
}

async function listenToSession(options, profile, receive, prepareProfileForChat, telegram, report, stopSignal, historyState) {
  stopSignal.throwIfAborted()
  const { user, mode, manual, remote, showWhatsApp, dashboard, runTest, addGroup } = options
  const userLabel = user ?? 'Compte principal'
  let finish
  const ended = new Promise(resolve => { finish = resolve })
  const lifecycle = new AbortController()
  const pairingAbort = new AbortController()
  let pairing = false, pairingTimeout, startupTimeout, connectionTimeout
  let active = false, clientReady = false
  let alternateIds = [], chats = [], historyNeeded = false
  let testWork, groupRequests
  let historyScan = Promise.resolve()
  function scanHistory(targets = [...chats]) {
    historyScan = historyScan.then(async () => {
      for (const chat of targets) await reconcileHistory(chat, alternateIds, receive, report, historyState.groups[chat.id._serialized], lifecycle.signal)
    })
    return historyScan
  }
  const authOptions = { dataPath: '.sessions/whatsapp' }
  const phoneLogin = Boolean(telegram)
  const diagnostic = message => report('diagnostic', message)
  const watchStartup = () => {
    clearTimeout(startupTimeout)
    startupTimeout = setTimeout(() => finish(whatsappStartupError()), 60000)
  }
  const headless = remote && !showWhatsApp
  const askNumber = async () => {
    if (dashboard?.resume) throw expiredSession()
    clearTimeout(startupTimeout)
    pairing = true
    report('pairing')
    pairingTimeout = setTimeout(() => finish(new WhatsAppError('Le délai de connexion a expiré. Relance le compte pour obtenir un nouveau code.')), 300000)
    console.log('En attente de la liaison WhatsApp par numéro sur Telegram.')
    const number = await askWhatsAppNumber(userLabel, telegram.ask, pairingAbort.signal)
    report('readingCode')
    return number
  }
  const authStrategy = phoneLogin
    ? new PhoneNumberAuth(authOptions, askNumber, pairingAbort.signal, diagnostic)
    : new whatsapp.LocalAuth(authOptions)
  const session = new WhatsAppClient({
    evalOnNewDoc: tabScript(userLabel, 'WhatsApp'),
    authStrategy,
    webVersionCache: { type: 'none' },
    puppeteer: { ...chrome, headless, defaultViewport: headless ? { width: 1366, height: 900 } : null },
    ...(phoneLogin && { userAgent: false })
  })
  const onStop = () => finish('arrêt')
  stopSignal.addEventListener('abort', onStop, { once:true })

  session.on('pairing_error', error => {
    if (pairingAbort.signal.aborted) return
    diagnostic(error.name === 'TimeoutError' ? 'Une étape de liaison a dépassé son délai.' :
      'Liaison interrompue' + (error.whatsAppState ? ' · ' + error.whatsAppState : '') + '.')
    finish(error)
  })
  if (phoneLogin) {
    session.on('code', code => {
      if (!pairing || pairingAbort.signal.aborted) return
      const deliverCode = async () => {
        if (dashboard?.finemchi) { validateWhatsAppCode(code); report('finemchiPairingCode', code) }
        else await sendWhatsAppCode(code, userLabel, telegram.notify, pairingAbort.signal)
      }
      deliverCode()
        .then(() => { if (!pairingAbort.signal.aborted) report('codeSent') })
        .catch(error => {
          if (pairingAbort.signal.aborted) return
          const status = Number.isInteger(error.status) ? ' (HTTP ' + error.status + ')' : ''
          diagnostic('Envoi du code dans Telegram échoué' + status + '.')
          finish(error)
        })
    })
  }
  session.on('qr', () => {
    if (dashboard?.resume) finish(expiredSession())
    else if (!phoneLogin) console.log('Scannez le QR dans WhatsApp Web et gardez la fenêtre ouverte pendant la connexion.')
  })
  session.on('authenticated', () => {
    if (dashboard?.finemchi) report('finemchiPairingCode', '')
    if (clientReady || lifecycle.signal.aborted) return
    watchStartup()
    diagnostic('WhatsApp a accepté la liaison. Synchronisation des discussions.')
  })
  session.on('startup_error', error => finish(whatsappStartupError(error)))
  session.on('disconnected', reason => {
    const loggedOut = ['LOGOUT', 'UNPAIRED', 'UNPAIRED_IDLE'].includes(reason)
    finish(loggedOut && dashboard && (active || dashboard.resume) ? expiredSession() : 'déconnexion WhatsApp')
  })
  session.on('auth_failure', error => finish(dashboard && (active || dashboard.resume) ? expiredSession() :
    telegram && error instanceof Error ? error : 'échec de l’authentification'))
  session.on('change_state', state => {
    if (!dashboard || !active) return
    if (state === 'CONNECTED') {
      clearTimeout(connectionTimeout)
      connectionTimeout = undefined
      if (!historyNeeded) return
      historyNeeded = false
      historyState.offline = false
      for (const state of Object.values(historyState.groups)) state.incomplete = true
      report('listening', chats.map(chat => chat.id._serialized))
      void scanHistory().catch(finish)
    } else if (['OPENING', 'PAIRING', 'TIMEOUT'].includes(state) && !connectionTimeout) {
      historyNeeded = true
      historyState.offline = true
      for (const state of Object.values(historyState.groups)) state.incomplete = true
      report('reconnecting')
      connectionTimeout = setTimeout(() => finish('connexion WhatsApp interrompue'), 30000)
    }
  })
  session.on('message_create', message => { if (active) void receive(message, alternateIds).catch(finish) })
  session.once('ready', async () => {
    clientReady = true
    clearTimeout(startupTimeout)
    try {
      if (mode === '--groups') {
        for (const chat of await session.getChats()) {
          if (chat.isGroup) console.log(chat.id._serialized, chat.name)
        }
        finish('groupes affichés')
        return
      }

      clearTimeout(pairingTimeout)
      pairingAbort.abort()
      if (dashboard?.finemchi) report('finemchiPairingCode', '')
      lifecycle.signal.throwIfAborted()
      if (runTest) {
        testWork = runTest(session, lifecycle.signal)
        await testWork
        finish('essai terminé')
        return
      }
      if (telegram && (pairing || options.chooseChat)) await delay(2000, undefined, { signal:lifecycle.signal })
      const savedIds = normalizeGroupIds(dashboard?.resume ? dashboard : profile)
      let useSaved = dashboard?.resume || (!pairing && !options.chooseChat && savedIds.length)
      const confirmSaved = !useSaved && savedIds.length && telegram && !pairing
      const savedChats = useSaved || confirmSaved
        ? await Promise.all(savedIds.map(id => session.getChatById(id).catch(() => null))) : []
      if (confirmSaved) {
        const names = savedChats.map(chat => !chat ? 'Discussion indisponible' :
          chat.name?.replace(/\s+/g, ' ').trim() || 'Discussion sans nom')
        const choice = await telegram.ask({ label:'Discussions enregistrées\n' + names.map(name => '• ' + name).join('\n') +
          '\n\nConserver cette liste ou la modifier ?', options:[], selected:[], required:true,
          buttons:['Conserver', 'Modifier'] }, 'Discussions WhatsApp', lifecycle.signal)
        useSaved = choice === 'Conserver'
      }
      if (useSaved) {
        chats = savedChats
        const available = chats.every((chat, i) => isChatId(chat?.id?._serialized) &&
          (!dashboard?.resume || chat.id._serialized === savedIds[i]))
        if (!available && dashboard?.resume) {
          throw new ResumeError('Discussion WhatsApp enregistrée introuvable. Relance le profil pour la choisir de nouveau.')
        }
        useSaved = available
        if (available) chats = [...new Map(chats.map(chat => [chat.id._serialized, chat])).values()]
      }
      if (!useSaved) {
        const ask = telegram?.ask ?? askGroupInTerminal
        const first = await selectWhatsAppChat(session, undefined, ask, lifecycle.signal, { byName:phoneLogin, finemchi:Boolean(dashboard?.finemchi) })
        if (!first) {
          report('selectionCancelled')
          finish('arrêt')
          return
        }
        chats = [first]
        if (telegram) {
          while (true) {
            const choice = await ask({ label:'Discussions choisies : ' + chats.map(chat => chat.name || chat.id._serialized).join(', ') + '\n\nAjouter une discussion ou terminer ?', options:[], selected:[], required:true, buttons:['Ajouter', 'Terminer'] }, 'Discussions WhatsApp', lifecycle.signal)
            if (choice !== 'Ajouter') break
            const next = await selectWhatsAppChat(session, undefined, ask, lifecycle.signal, { byName:true, finemchi:Boolean(dashboard?.finemchi) })
            if (next && !chats.some(chat => chat.id._serialized === next.id._serialized)) chats.push(next)
          }
        }
      }
      if (!chats.length || chats.some(chat => !isChatId(chat?.id?._serialized))) throw Error('Discussion WhatsApp introuvable')
      alternateIds = await Promise.all(chats.map(chat => alternateChatId(session, chat.id._serialized)))
      lifecycle.signal.throwIfAborted()
      await prepareProfileForChat(chats.map(chat => chat.id._serialized), lifecycle.signal)
      lifecycle.signal.throwIfAborted()
      active = true
      report('listening', chats.map(chat => chat.id._serialized))
      if (dashboard?.finemchi) report('finemchiGroups', chats.map(chat => [chat.id._serialized, chat.name ?? '']))
      const modeName = options.prefill ? 'lien prérempli sur Telegram' : mode === '--submit' ? 'envoi automatique' : 'simulation'
      const names = () => chats.map(chat => '« ' + (chat.name || chat.id._serialized.split('@')[0]) + ' »').join(', ')
      console.log('Écoute active dans %s (%s%s).', names(), modeName, manual ? ', réponses manuelles sur Telegram' : '')
      if (telegram) {
        const notifyListening = () => telegram.notify(['Surveillance WhatsApp active · ' + userLabel,
          'Le bot cherche les formulaires dans ' + names() + '.\n' +
            (options.prefill ? 'Mode : lien prérempli ' + (dashboard?.finemchi ? 'dans Finemchi' : 'sur Telegram') + '. Tu effectues l’envoi dans ton navigateur.' : mode === '--submit' ? 'Mode : envoi réel.' : 'Mode : simulation. Aucune réponse ne sera envoyée.'),
          dashboard?.finemchi ? 'Ajoute un groupe WhatsApp depuis Finemchi.' : 'Pour ajouter un groupe WhatsApp, envoie /ajoutergroupe dans cette discussion.'].join('\n\n'), lifecycle.signal)
        groupRequests = telegram.groups(lifecycle.signal, async signal => {
          try {
            const chat = await selectWhatsAppChat(session, undefined, telegram.ask, signal, { byName:true, groupsOnly:true, finemchi:Boolean(dashboard?.finemchi) })
            if (!chat) { await telegram.notify('Ajout de groupe annulé. L’écoute continue.', signal); return }
            const id = chat.id._serialized
            if (chats.some(existing => existing.id._serialized === id)) {
              await telegram.notify('Ce groupe est déjà en écoute.', signal)
              return
            }
            await addGroup(id, signal)
            chats.push(chat)
            alternateIds.push(undefined)
            report('groupsChanged', chats.map(chat => chat.id._serialized))
            if (dashboard?.finemchi) report('finemchiGroups', chats.map(chat => [chat.id._serialized, chat.name ?? '']))
            void scanHistory([chat]).catch(finish)
            if (dashboard?.finemchi) await telegram.notify('Groupe ajouté à tes discussions suivies.', signal)
            else await notifyListening()
          } catch (error) {
            if (lifecycle.signal.aborted) return
            const detail = signal.aborted ? (dashboard?.finemchi ? 'La demande a expiré. Réessaie dans Finemchi.' : 'La demande a expiré. Renvoie /ajoutergroupe pour recommencer.') :
              error instanceof WhatsAppError ? error.message : 'Impossible d’ajouter le groupe. Vérifie WhatsApp et réessaie.'
            await telegram.notify(detail, lifecycle.signal).catch(() => {})
          }
        }).catch(() => {
          if (!lifecycle.signal.aborted) console.error('Commande Telegram /ajoutergroupe indisponible.')
        })
        if (!dashboard?.finemchi) notifyListening().catch(() => console.error('Impossible de confirmer la connexion WhatsApp sur Telegram.'))
      }
      await scanHistory()
    } catch (error) {
      finish(error)
    }
  })

  diagnostic(headless ? 'Ouverture de WhatsApp Web en arrière-plan.' : 'Ouverture de la fenêtre Chrome WhatsApp Web.')
  watchStartup()
  session.initialize().then(() => {
    if (lifecycle.signal.aborted) return session.destroy().catch(() => {})
    const whatsappBrowser = session.pupBrowser
    if (!whatsappBrowser) return
    const onDisconnect = () => finish('fermeture de WhatsApp Web')
    whatsappBrowser.once('disconnected', onDisconnect)
    if (!whatsappBrowser.connected) onDisconnect()
  }).catch(error => finish(new WhatsAppError('Impossible d’ouvrir WhatsApp Web. Vérifie Chrome et la connexion Internet sur le PC.', { cause:error })))

  try {
    return await ended
  } finally {
    active = false
    clearTimeout(startupTimeout)
    clearTimeout(pairingTimeout)
    clearTimeout(connectionTimeout)
    lifecycle.abort()
    pairingAbort.abort()
    if (dashboard?.finemchi) report('finemchiPairingCode', '')
    stopSignal.removeEventListener('abort', onStop)
    await session.destroy().catch(() => {})
    await testWork?.catch(() => {})
    await groupRequests
  }
}

export async function runBot(args, { report = () => {}, showTelegramLink, showWhatsApp = false, signal, dashboard, bridge } = {}) {
  const options = { ...launchOptions(args), showWhatsApp }
  const root = process.cwd()
  let directory = root
  if (options.user) {
    directory = dashboard?.resume ? join(root, 'users', options.user) : await prepareUserDirectory(options.user)
  }
  const release = await lockAccount(directory)
  try {
    await runAccount(options, directory, { report, showTelegramLink, signal, dashboard, bridge })
  } catch (error) {
    if (error instanceof ResumeError && !signal?.aborted) report('intervention', error.message)
    throw error
  } finally {
    if (options.user) process.chdir(root)
    await release()
  }
}

async function runAccount(options, directory, { report, showTelegramLink, signal, dashboard, bridge }) {
  const { user, mode, remote, chooseFilling } = options
  let { manual } = options
  const resume = dashboard?.resume === true
  const profileTest = dashboard?.profileTest
  const emailConfig = profileTest ? await readProfileTestEmail(process.cwd()) : undefined
  const userLabel = user ?? 'Compte principal'
  const profileOptions = { requireGroup:false }
  const deepseek = !profileTest && (mode === 'simulation' || mode === '--submit') ? await readDeepSeekConfig() : undefined
  const usesTelegram = !['--google', '--groups'].includes(mode)
  let sharedBot
  try { if (usesTelegram) sharedBot = await sharedTelegram(process.cwd(), user) }
  catch (error) { if (resume) throw new ResumeError(tokenInstructions); throw error }
  if (user) {
    // Chaque instance est un processus distinct. Tous ses chemins locaux partent de ce dossier.
    process.chdir(directory)
    console.log('Utilisateur %s · dossier %s', user, process.cwd())
  }
  const link = () => linkTelegram(sharedBot, { signal, showLink:showTelegramLink })
  if (mode === '--telegram') return link()
  let profile, chatId
  const shutdown = new AbortController()
  const ask = async (question, title, signal = shutdown.signal) => {
    report('waiting')
    try {
      const heading = title.endsWith(' · ' + userLabel) ? title : title + ' · ' + userLabel
      return dashboard?.finemchi ? await bridge.ask(question, heading, signal) : await askTelegram(sharedBot, chatId, question, heading, signal)
    } finally {
      report('waitEnded')
    }
  }
  if (mode === 'simulation' || mode === '--submit') {
    try { profile = await loadProfile(profileOptions) }
    catch (error) {
      if (resume) throw new ResumeError('Fiche du profil absente ou invalide. Vérifie la fiche et relance le profil.')
      throw error
    }
    if (resume && (!normalizeGroupIds(dashboard).length || JSON.stringify(normalizeGroupIds(profile)) !== JSON.stringify(normalizeGroupIds(dashboard)))) {
      throw new ResumeError('La discussion enregistrée a changé. Relance le profil pour confirmer la discussion.')
    }
    if (profileTest && normalizeGroupIds(profile).includes(profileTest.groupId)) {
      throw new ProfileTestError('Retire le groupe d’essai des discussions en écoute.')
    }
    if (!sharedBot && (resume || remote || manual || chooseFilling || options.prefill)) {
      if (resume) throw new ResumeError(tokenInstructions)
      report('setup')
      throw Error(tokenInstructions)
    }
    if (sharedBot) {
      if (resume) {
        chatId = await telegramChat(sharedBot).catch(() => undefined)
        if (typeof chatId !== 'string' || !/^[1-9]\d*$/.test(chatId)) {
          throw new ResumeError('Liaison Telegram du profil absente ou invalide. Relance le profil pour la vérifier.')
        }
      } else chatId = await link()
      report('telegramReady')
      if (dashboard?.finemchi && !resume && !dashboard.fromMiniApp) {
        try { await inviteFinemchi(sharedBot, chatId, dashboard.finemchi, signal) }
        catch (error) { report('intervention', 'Impossible d’ouvrir Finemchi dans Telegram. Vérifie la liaison et relance le profil.'); throw error }
      }
      const delivery = options.prefill ? 'Lien prérempli ' + (dashboard?.finemchi ? 'dans Finemchi' : 'sur Telegram') + ' · envoi manuel' : mode === '--submit' ? 'Envoi réel' : 'Simulation'
      if (chooseFilling && !resume) {
        const filling = await ask({
          type:'filling', label: [
            mode === '--submit' ? 'Les réponses pourront être envoyées à Google Forms.' : 'Aucune réponse ne sera envoyée à Google Forms.',
            'Manuel : le bot utilise ta fiche et te pose les questions restantes ' + (dashboard?.finemchi ? 'dans Finemchi.' : 'sur Telegram.'),
            'Automatique (IA) : le bot utilise ta fiche et peut faire appel à l’IA pour compléter les réponses.'
          ].join('\n\n'),
          options: [], selected: [], required: true, buttons: ['Manuel', 'Automatique (IA)']
        }, 'Mode de remplissage · ' + delivery, signal)
        manual = filling === 'Manuel'
        report('fillingSelected', manual ? 'manual' : 'auto')
      }
      const filling = manual ? 'Manuel' : 'Automatique (IA)'
      if (!resume && !dashboard?.finemchi) await notifyTelegram(sharedBot, chatId, [
        (profileTest ? 'Essai demandé · ' : 'Bot démarré · ') + userLabel,
        profileTest ? 'Préparation de la fiche et du groupe d’essai.' : 'Mode : ' + delivery + '\nRemplissage : ' + filling,
        'Connexion à WhatsApp en cours.'
      ].join('\n\n'), signal)
        .catch(() => {
          if (signal?.aborted) return
          report('startupNoticeFailed')
          console.error('Impossible d’envoyer le message de démarrage sur Telegram.')
        })
    } else console.log('Alertes Telegram désactivées. Pour les activer : npm.cmd run telegram:lier.')
  }

  let browser
  let page
  signal?.throwIfAborted()
  report('connecting')
  if (mode !== '--groups') {
    browser = await puppeteer.launch({ ...chrome, userDataDir: '.sessions/google' })
  }
  let stopping
  function stop() {
    stopping ??= Promise.resolve().then(async () => {
      shutdown.abort()
      await browser?.close().catch(() => {})
    })
    return stopping
  }

  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  signal?.addEventListener('abort', stop, { once: true })
  if (signal?.aborted) await stop()
  const startedAtMs = Date.now()
  const journal = dashboard && !profileTest ? createLinkJournal(process.cwd()) : undefined
  const period = dashboard?.period
  let journalState
  const historyState = { groups:{}, offline:false }
  const notify = (text, signal = shutdown.signal) => {
    if (dashboard?.finemchi) { report('finemchiNotice', text); return Promise.resolve() }
    return notifyTelegram(sharedBot, chatId, text, signal)
  }
  const ownTestGroup = profileTest ? undefined : (await readProfileTestConfig(directory).catch(() => undefined))?.groupId
  let chooseChat = !resume && Boolean(chatId)
  async function saveGroupSelection(current, groupIds) {
    const updated = validate({ ...current, groupId:groupIds[0],
      ...((groupIds.length > 1 || current.groupIds !== undefined) && { groupIds }) })
    await saveProfile(profileFile, updated)
    return updated
  }
  async function prepareProfileForChat(groupIds, signal) {
    if (ownTestGroup && groupIds.includes(ownTestGroup)) {
      throw new ResumeError('Le groupe d’essai est réservé aux vérifications. Choisis une autre discussion à écouter.')
    }
    if (groupIds && JSON.stringify(groupIds) !== JSON.stringify(normalizeGroupIds(profile))) {
      profile = await saveGroupSelection(await loadProfile(profileOptions), groupIds)
    }
    chooseChat = false
    if (chatId) {
      let prompted = false
      if (dashboard?.finemchi) {
        const missingProfile = () => Object.values(studentProfile(profile)).some(value => !value)
        const missingDestinations = () => !profile.destination?.confirmed || !profile.destination.continents || profile.destination.continents.includes('Europe')
        for (const [type, missing, label] of [['profile', missingProfile, 'Complète ta fiche.'], ['destinations', missingDestinations, 'Confirme tes destinations.']]) {
          while (missing()) {
            if (resume) throw new ResumeError('Fiche du profil à compléter. Relance le profil pour la compléter.')
            await ask({ type, label, options:[], selected:[], required:true }, 'Compléter ton profil', signal)
            profile = await loadProfile(profileOptions)
          }
        }
      } else profile = await completeProfile(profile, profileFile, (question, title) => {
        if (resume) throw new ResumeError('Fiche du profil à compléter. Relance le profil pour répondre sur Telegram.')
        if (!prompted) console.log('Complète ton profil sur Telegram avant le début de l’écoute.')
        prompted = true
        return ask(question, title, signal)
      }, { ...profileOptions, notify: text => notify(text, signal) })
      if (prompted) console.log('Profil enregistré.')
    }
    if (journal && !journalState) {
      try {
        journalState = await journal.begin({
          period, startedAt:dashboard.startedAt, conversationId:groupIds[0], conversationIds:groupIds,
          mode:options.prefill ? 'prefill' : mode === '--submit' ? 'submit' : 'simulation', resume
        })
      } catch { throw journalFailure() }
      for (const id of groupIds) historyState.groups[id] = { startedAt:journalState.conversationStarts?.[id],
        checkpoint:journalState.checkpoints?.[id] ?? journalState.checkpoint, incomplete:true, scanning:false }
      if (journalState.previousPendingCount) report('historyGap', { previousPending:true })
    }
    for (const id of groupIds ?? []) historyState.groups[id] ??= { checkpoint:0, incomplete:true, scanning:false }
  }
  async function addGroup(id, signal) {
    if (id === ownTestGroup) throw new WhatsAppError('Ce groupe est réservé à l’essai du profil.')
    const current = await loadProfile(profileOptions)
    const ids = normalizeGroupIds(current)
    if (JSON.stringify(ids) !== JSON.stringify(normalizeGroupIds(profile))) {
      throw new WhatsAppError('La liste WhatsApp a été modifiée dans la fiche. Relance le profil pour la charger.')
    }
    signal.throwIfAborted()
    const startedAt = Date.now()
    const updated = await saveGroupSelection(current, [...ids, id])
    try {
      await journal?.addConversation(period, id, startedAt)
    } catch (error) {
      await saveProfile(profileFile, current)
      throw error
    }
    historyState.groups[id] = { startedAt, checkpoint:startedAt, incomplete:true, scanning:false }
    profile = updated
  }
  const telegram = chatId ? { ask, notify, groups:(signal, handler) => dashboard?.finemchi ? bridge.groups(signal, handler) : listenForGroupRequests(sharedBot, chatId, signal, handler) } : undefined
  let queue = Promise.resolve()
  try {
    if (stopping) return
    if (browser) {
      browser.once('disconnected', stop)
      const pages = await browser.pages()
      page = pages[0]
      page.once('close', stop)
      await page.evaluateOnNewDocument(tabScript(userLabel, 'Google'))
      if (mode === '--google') {
        await page.goto('https://accounts.google.com/')
        console.log('Connectez le compte étudiant puis fermez cette fenêtre Chrome.')
        await new Promise(resolve => browser.once('disconnected', resolve))
        return
      }
      await prepareFormPage(page)
      await page.setContent('<title>[' + userLabel + ' · Google] En attente</title><main><h1>Google Forms · ' + userLabel + '</h1><p>Le formulaire s’ouvrira ici à la détection d’un lien dans la discussion WhatsApp.</p></main>')
    }

    if (profileTest) {
      const runTest = async (session, testSignal) => {
        let stage
        try {
          await prepareProfileForChat(null, testSignal)
          const result = await runProfileTest({ config:profileTest,
            accountDirectory:join(directory, '.sessions'), session, page, profile, notify, ask, emailConfig,
            signal:testSignal, report(value) { stage = value; report('profileTest', value) } })
          if (stage !== result.status) report('profileTest', result.status)
          if (result.status === 'email_failed') await notify('Google Forms a enregistré la réponse d’essai. Le récapitulatif par e-mail est à vérifier avec l’administrateur.', testSignal)
        } catch (error) {
          if (testSignal.aborted) return
          if (stage === 'email_failed') return
          if (stage !== 'uncertain') report('profileTest', 'failed')
          const detail = stage === 'uncertain' ? 'Vérifie les réponses dans le formulaire d’essai avant de relancer.' :
            error instanceof ProfileTestError || error instanceof FormError ? error.message : 'Vérifie le groupe et la configuration d’essai avec l’administrateur.'
          await notify('Essai interrompu.\n\n' + detail, testSignal).catch(() => {})
        }
      }
      const reason = await listenToSession({ ...options, dashboard, runTest }, profile, undefined, undefined, telegram, report, shutdown.signal)
      if (reason !== 'essai terminé' && !stopping) {
        if (reason !== 'arrêt') report('profileTest', 'failed')
        const detail = reason instanceof WhatsAppError ? reason.message : 'Vérifie la connexion WhatsApp avant de relancer l’essai.'
        await notify(detail).catch(() => {})
      }
      return
    }

    const run = { submit: mode === '--submit', directory: submissionDirectory, deepseek, report, signal: shutdown.signal }
    if (options.prefill) run.deliverPrefill = async url => {
      if (dashboard?.finemchi) {
        await saveFinemchiPrefill(directory, chatId, url)
        return 'Lien prérempli disponible dans Finemchi. Envoi manuel à effectuer dans ton navigateur. Le bot ne peut pas confirmer cet envoi.'
      }
      await notifyPrefilledForm(sharedBot, chatId, url, shutdown.signal)
    }
    if (manual) run.ask = ask
    const seenLinks = new Set()

    async function receive(input, alternateId, { history = false, complete = true, checkpoint, conversationId } = {}) {
      if (!profile || stopping) return
      const received = Array.isArray(input) ? input : [input]
      const observations = []
      if (!conversationId && !Array.isArray(input)) {
        const id = input.fromMe ? input.to : input.from
        conversationId = normalizeGroupIds(profile).find(group => group === id)
        if (!conversationId && alternateId.includes(id)) conversationId = normalizeGroupIds(profile).find((_, index) => alternateId[index] === id)
      }
      if (!conversationId || !historyState.groups[conversationId]) return
      const groupState = historyState.groups[conversationId]
      const alternate = alternateId[normalizeGroupIds(profile).indexOf(conversationId)]
      let observedThrough = 0
      const observedAt = Date.now()
      for (const message of received) {
        if (isProfileTestMessage(message)) continue
        const messageChatId = message.fromMe ? message.to : message.from
        if (!messageChatId || (messageChatId !== conversationId && messageChatId !== alternate)) continue
        observedThrough = Math.max(observedThrough, Math.min(Number(message.timestamp) * 1000 || 0, observedAt))
        const links = linksFromMessage(message, profile, Math.max(groupState.startedAt ?? 0, dashboard?.startedAt ?? startedAtMs), alternateId)
        const messageId = message.id?._serialized
        if (!messageId || links.length === 0) continue
        observations.push({ messageId, urls:links, observedAt })
      }
      let queued = observations.flatMap(({ messageId, urls, observedAt }) => urls.map(url => ({ messageId, url, observedAt })))
      if (journal) {
        const oldCheckpoint = groupState.checkpoint
        const nextCheckpoint = history
          ? (complete ? checkpoint : oldCheckpoint)
          : (!historyState.offline && !groupState.incomplete && !groupState.scanning ? Math.max(oldCheckpoint, observedThrough) : oldCheckpoint)
        if (!history && !queued.length && nextCheckpoint === oldCheckpoint) return
        try {
          const current = await journal.observe(period, observations, nextCheckpoint, conversationId)
          groupState.checkpoint = Math.max(groupState.checkpoint, current.checkpoints[conversationId])
          const observed = new Set(queued.map(item => item.messageId + '\0' + item.url))
          queued = current.pending.filter(item => item.status === 'queued' && (history || observed.has(item.messageId + '\0' + item.url)))
        } catch { throw journalFailure() }
      }
      if (stopping) return
      for (const { messageId, url, observedAt } of queued) {
        const key = messageId + '\0' + url
        if (seenLinks.has(key)) continue
        seenLinks.add(key)
        report('detected')
        if (chatId && !dashboard?.finemchi) notifyTelegram(sharedBot, chatId).catch(() => console.error('Échec de l’alerte Telegram. Vérifier la connexion et le bot.'))
        queue = queue.then(async () => {
          if (stopping || (journal && !await journal.claim(period, messageId, url))) return
          let result, finished = false, uncertain = false
          report('opening')
          try {
            result = await processForm(page, url, profile, { ...run, report(event, value) {
              if (event === 'uncertain') uncertain = true
              report(event, value)
            } }, observedAt)
            finished = true
          } catch (error) {
            if (stopping) return
            report('formError')
            if (!(error instanceof FormError)) console.error(error.message)
            const detail = error instanceof FormError ? error.message :
              'Une erreur est survenue pendant le traitement. Vérifie dans Chrome si la réponse a été envoyée avant de réessayer.'
            result = 'Formulaire interrompu.\n\n' + detail
          }
          if (journal) {
            if (finished || uncertain) await journal.complete(period, messageId, url)
            else await journal.release(period, messageId, url)
          }
          console.log(result)
          if (chatId) await notify(result).catch(() => {
            if (!stopping) console.error('Résultat du formulaire non transmis sur Telegram.')
          })
        }).catch(error => {
          console.error(error.message)
          if (journal) report('historyGap', { checkpoint:groupState.checkpoint, conversationId })
        }).finally(() => { if (journal) seenLinks.delete(key) })
      }
    }

    let retryingStartup = false
    while (!stopping) {
      const reason = await listenToSession({ ...options, manual, chooseChat, dashboard, addGroup }, profile, receive, prepareProfileForChat, telegram, report, shutdown.signal, historyState)
      if (stopping || reason === 'arrêt') break
      if (reason instanceof ResumeError) throw reason
      if (dashboard && (!reason?.whatsAppState || reason.whatsAppState === 'startupIncomplete')) {
        throw reason instanceof Error ? reason : new WhatsAppError(reason)
      }
      if (reason instanceof Error) {
        if (reason.whatsAppState !== 'startupIncomplete' || retryingStartup) {
          if (telegram) {
            const detail = reason instanceof WhatsAppError ? reason.message :
              'Consulte le tableau de bord pour voir l’état du profil et vérifie WhatsApp Web sur le PC.'
            await notify('Session interrompue · ' + userLabel + '\n\n' + detail)
              .then(() => report('sessionEndNotified'))
              .catch(() => {})
          }
          throw reason
        }
        retryingStartup = true
      } else retryingStartup = false
      if (mode === '--groups' && !(reason instanceof Error)) {
        if (reason !== 'groupes affichés') throw Error(reason)
        break
      }
      report('reconnecting')
      console.error('%s. Reconnexion dans 5 s.', reason instanceof Error ? reason.message : reason)
      await delay(5000, undefined, { signal:shutdown.signal }).catch(error => {
        if (!shutdown.signal.aborted) throw error
      })
    }
    await queue
  } finally {
    await stop()
    await queue
    await journal?.settled()
    signal?.removeEventListener('abort', stop)
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBot(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
