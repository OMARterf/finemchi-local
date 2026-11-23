import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'
import whatsapp from 'whatsapp-web.js'
import { WhatsAppClient, WhatsAppError, PhoneNumberAuth, askWhatsAppNumber, sendWhatsAppCode, selectWhatsAppChat, alternateChatId, askGroupInTerminal } from './whatsapp-client.js'
import { launchOptions, prepareUserDirectory, tabScript } from './users.js'
import { lockAccount } from './account-lock.js'
import { completeProfile, isChatId, saveProfile, validate } from './profile.js'
import { readDeepSeekConfig } from './decisions.js'
import { linksFromMessage } from './messages.js'
import { createLinkJournal } from './link-journal.js'
import { FormError, processForm } from './forms.js'
import { sharedTelegram, tokenInstructions, linkTelegram, notifyTelegram, askTelegram, telegramChat } from './telegram.js'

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
    if (!complete && previous) report('historyGap', { checkpoint:previous })
    const overlap = previous ? previous - 5 * 60 * 1000 : 0
    await receive(ordered.filter(message => Number(message.timestamp) * 1000 >= overlap), alternateId,
      { history:true, complete, checkpoint })
    historyState.incomplete = !complete
  } finally {
    historyState.scanning = false
  }
}

async function listenToSession(options, profile, receive, prepareProfileForChat, telegram, report, stopSignal, historyState) {
  stopSignal.throwIfAborted()
  const { user, mode, manual, remote, showWhatsApp, dashboard } = options
  const userLabel = user ?? 'Compte principal'
  let finish
  const ended = new Promise(resolve => { finish = resolve })
  const lifecycle = new AbortController()
  const pairingAbort = new AbortController()
  let pairing = false, pairingTimeout, startupTimeout, connectionTimeout
  let active = false, clientReady = false
  let alternateId, chat, historyNeeded = false
  let historyScan = Promise.resolve()
  function scanHistory() {
    historyScan = historyScan.then(() => reconcileHistory(chat, alternateId, receive, report, historyState, lifecycle.signal))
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
      sendWhatsAppCode(code, userLabel, telegram.notify, pairingAbort.signal)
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
      historyState.incomplete = true
      report('listening', chat.id._serialized)
      void scanHistory().catch(finish)
    } else if (['OPENING', 'PAIRING', 'TIMEOUT'].includes(state) && !connectionTimeout) {
      historyNeeded = true
      historyState.offline = true
      historyState.incomplete = true
      report('reconnecting')
      connectionTimeout = setTimeout(() => finish('connexion WhatsApp interrompue'), 30000)
    }
  })
  session.on('message_create', message => { if (active) void receive(message, alternateId).catch(finish) })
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
      lifecycle.signal.throwIfAborted()
      if (telegram && (pairing || options.chooseChat)) await delay(2000, undefined, { signal:lifecycle.signal })
      const saved = pairing || options.chooseChat ? undefined : profile.groupId
      chat = dashboard?.resume ? await session.getChatById(dashboard.groupId) :
        await selectWhatsAppChat(session, saved, telegram?.ask ?? askGroupInTerminal, lifecycle.signal, { byName:phoneLogin })
      if (dashboard?.resume && chat?.id?._serialized !== dashboard.groupId) {
        throw new ResumeError('Discussion WhatsApp enregistrée introuvable. Relance le profil pour la choisir de nouveau.')
      }
      if (!isChatId(chat?.id?._serialized)) throw Error('Discussion WhatsApp introuvable')
      alternateId = await alternateChatId(session, chat.id._serialized)
      lifecycle.signal.throwIfAborted()
      await prepareProfileForChat(chat.id._serialized, lifecycle.signal)
      lifecycle.signal.throwIfAborted()
      active = true
      report('listening', chat.id._serialized)
      const modeName = mode === '--submit' ? 'envoi automatique' : 'simulation'
      const chatName = chat.name || chat.id._serialized.split('@')[0]
      console.log('Écoute active dans « %s » (%s%s).', chatName, modeName, manual ? ', réponses manuelles sur Telegram' : '')
      if (telegram) {
        telegram.notify([
          'Surveillance WhatsApp active · ' + userLabel,
          'Le bot cherche les formulaires dans « ' + chatName + ' ».\n' +
            (mode === '--submit' ? 'Mode : envoi réel.' : 'Mode : simulation. Aucune réponse ne sera envoyée.')
        ].join('\n\n'))
          .catch(() => console.error('Impossible de confirmer la connexion WhatsApp sur Telegram.'))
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
    stopSignal.removeEventListener('abort', onStop)
    await session.destroy().catch(() => {})
  }
}

export async function runBot(args, { report = () => {}, showTelegramLink, showWhatsApp = false, signal, dashboard } = {}) {
  const options = { ...launchOptions(args), showWhatsApp }
  const root = process.cwd()
  let directory = root
  if (options.user) {
    directory = dashboard?.resume ? join(root, 'users', options.user) : await prepareUserDirectory(options.user)
  }
  const release = await lockAccount(directory)
  try {
    await runAccount(options, directory, { report, showTelegramLink, signal, dashboard })
  } catch (error) {
    if (error instanceof ResumeError && !signal?.aborted) report('intervention', error.message)
    throw error
  } finally {
    if (options.user) process.chdir(root)
    await release()
  }
}

async function runAccount(options, directory, { report, showTelegramLink, signal, dashboard }) {
  const { user, mode, remote, chooseFilling } = options
  let { manual } = options
  const resume = dashboard?.resume === true
  const userLabel = user ?? 'Compte principal'
  const profileOptions = { requireGroup:false }
  const deepseek = (mode === 'simulation' || mode === '--submit') ? await readDeepSeekConfig() : undefined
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
      return await askTelegram(sharedBot, chatId, question, heading, signal)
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
    if (resume && (!isChatId(dashboard.groupId) || profile.groupId !== dashboard.groupId)) {
      throw new ResumeError('La discussion enregistrée a changé. Relance le profil pour confirmer la discussion.')
    }
    if (!sharedBot && (resume || remote || manual || chooseFilling)) {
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
      const delivery = mode === '--submit' ? 'Envoi réel' : 'Simulation'
      if (chooseFilling && !resume) {
        const filling = await ask({
          label: [
            mode === '--submit' ? 'Les réponses pourront être envoyées à Google Forms.' : 'Aucune réponse ne sera envoyée à Google Forms.',
            'Manuel : le bot utilise ta fiche et te pose les questions restantes sur Telegram.',
            'Automatique (IA) : le bot utilise ta fiche et peut faire appel à l’IA pour compléter les réponses.'
          ].join('\n\n'),
          options: [], selected: [], required: true, buttons: ['Manuel', 'Automatique (IA)']
        }, 'Mode de remplissage · ' + delivery, signal)
        manual = filling === 'Manuel'
        report('fillingSelected', manual ? 'manual' : 'auto')
      }
      const filling = manual ? 'Manuel' : 'Automatique (IA)'
      if (!resume) await notifyTelegram(sharedBot, chatId, [
        'Bot démarré · ' + userLabel,
        'Mode : ' + delivery + '\nRemplissage : ' + filling,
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
  const journal = dashboard ? createLinkJournal(process.cwd()) : undefined
  const period = dashboard?.period
  let journalState
  const historyState = { checkpoint:0, incomplete:false, scanning:false, offline:false }
  const notify = (text, signal = shutdown.signal) => notifyTelegram(sharedBot, chatId, text, signal)
  let chooseChat = !resume && Boolean(chatId)
  async function prepareProfileForChat(groupId, signal) {
    if (groupId !== profile.groupId) {
      const updated = validate({ ...await loadProfile(profileOptions), groupId })
      await saveProfile(profileFile, updated)
      profile = updated
    }
    chooseChat = false
    if (chatId) {
      let prompted = false
      profile = await completeProfile(profile, profileFile, (question, title) => {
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
          period, startedAt:dashboard.startedAt, conversationId:profile.groupId,
          mode:mode === '--submit' ? 'submit' : 'simulation', resume
        })
      } catch { throw journalFailure() }
      historyState.checkpoint = journalState.checkpoint
      if (journalState.previousPendingCount) report('historyGap', { previousPending:true })
    }
  }
  const telegram = chatId ? { ask, notify } : undefined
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

    const run = { submit: mode === '--submit', directory: submissionDirectory, deepseek, report, signal: shutdown.signal }
    if (manual) run.ask = ask
    const seenLinks = new Set()

    async function receive(input, alternateId, { history = false, complete = true, checkpoint } = {}) {
      if (!profile || stopping) return
      const received = Array.isArray(input) ? input : [input]
      const observations = []
      let observedThrough = 0
      const observedAt = Date.now()
      for (const message of received) {
        const messageChatId = message.fromMe ? message.to : message.from
        if (!messageChatId || (messageChatId !== profile.groupId && messageChatId !== alternateId)) continue
        observedThrough = Math.max(observedThrough, Math.min(Number(message.timestamp) * 1000 || 0, observedAt))
        const links = linksFromMessage(message, profile, dashboard?.startedAt ?? startedAtMs, alternateId)
        const messageId = message.id?._serialized
        if (!messageId || links.length === 0) continue
        observations.push({ messageId, urls:links, observedAt })
      }
      let queued = observations.flatMap(({ messageId, urls, observedAt }) => urls.map(url => ({ messageId, url, observedAt })))
      if (journal) {
        const oldCheckpoint = historyState.checkpoint
        const nextCheckpoint = history
          ? (complete ? checkpoint : oldCheckpoint)
          : (!historyState.offline && !historyState.incomplete && !historyState.scanning ? Math.max(oldCheckpoint, observedThrough) : oldCheckpoint)
        if (!history && !queued.length && nextCheckpoint === oldCheckpoint) return
        try {
          const current = await journal.observe(period, observations, nextCheckpoint)
          historyState.checkpoint = Math.max(historyState.checkpoint, current.checkpoint)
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
        if (chatId) notifyTelegram(sharedBot, chatId).catch(() => console.error('Échec de l’alerte Telegram. Vérifier la connexion et le bot.'))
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
          if (journal) report('historyGap', { checkpoint:historyState.checkpoint })
        }).finally(() => { if (journal) seenLinks.delete(key) })
      }
    }

    let retryingStartup = false
    while (!stopping) {
      const reason = await listenToSession({ ...options, manual, chooseChat, dashboard }, profile, receive, prepareProfileForChat, telegram, report, shutdown.signal, historyState)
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
