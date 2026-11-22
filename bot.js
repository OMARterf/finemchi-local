import { readFile, mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'
import whatsapp from 'whatsapp-web.js'
import { WhatsAppClient, DashboardPhoneAuth, PhoneNumberAuth, askWhatsAppNumber, sendWhatsAppCode, selectWhatsAppChat, alternateChatId, askGroupInTerminal } from './whatsapp-client.js'
import { launchOptions, prepareUserDirectory, tabScript } from './users.js'
import { lockAccount } from './account-lock.js'
import { completeProfile, isChatId, saveProfile, validate } from './profile.js'
import { readDeepSeekConfig } from './decisions.js'
import { linksFromMessage } from './messages.js'
import { processForm } from './forms.js'
import { sharedTelegram, tokenInstructions, telegramChat, linkTelegram, notifyTelegram, askTelegram } from './telegram.js'

const chrome = { channel: 'chrome', headless: false }
const submissionDirectory = '.sessions/submissions'
const profileFile = 'profile.json'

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

async function listenToSession(options, browser, profile, receive, prepareProfileForGroup, telegram, report) {
  const { user, mode, manual, remote, managed } = options
  const userLabel = user ?? 'Compte principal'
  let finish
  const ended = new Promise(resolve => { finish = resolve })
  const lifecycle = new AbortController()
  const pairingAbort = new AbortController()
  let pairing = false, pairingTimeout
  let active = false
  let alternateId
  const authOptions = { dataPath: '.sessions/whatsapp' }
  const localPhone = !remote && mode === 'simulation'
  const phoneLogin = remote || localPhone
  let authStrategy
  const askNumber = () => {
    if (!telegram) {
      throw Error('Pour recevoir la demande de numéro, lie la discussion privée Telegram de ' + userLabel + ' avec npm.cmd run telegram:lier' + (user ? ' -- --user ' + user : '') + '.')
    }
    pairing = true
    report('pairing')
    pairingTimeout = setTimeout(() => finish(Error('Délai de liaison WhatsApp dépassé. Relancer le bot pour réessayer.')), 300000)
    console.log('En attente de la liaison WhatsApp par numéro sur Telegram.')
    return askWhatsAppNumber(userLabel, telegram.ask, pairingAbort.signal)
  }
  if (managed) authStrategy = new DashboardPhoneAuth(authOptions, askNumber, pairingAbort.signal)
  else if (phoneLogin) authStrategy = new PhoneNumberAuth(authOptions, askNumber, pairingAbort.signal, { local: localPhone })
  else authStrategy = new whatsapp.LocalAuth(authOptions)
  const session = new WhatsAppClient({
    evalOnNewDoc: tabScript(userLabel, 'WhatsApp'),
    authStrategy,
    webVersionCache: { type: 'none' },
    puppeteer: remote ? { ...chrome, headless: true, defaultViewport: { width: 1366, height: 900 } } : chrome,
    ...((managed || phoneLogin) && { userAgent: false })
  })
  const onStop = () => finish('arrêt')
  process.once('SIGINT', onStop)
  process.once('SIGTERM', onStop)
  browser?.once('disconnected', onStop)

  session.on('pairing_error', error => {
    if (!pairingAbort.signal.aborted) finish(error)
  })
  if (phoneLogin && telegram) {
    session.on('code', code => {
      if (!pairing || pairingAbort.signal.aborted) return
      sendWhatsAppCode(code, userLabel, telegram.notify, pairingAbort.signal)
        .then(() => { if (managed && !pairingAbort.signal.aborted) report('codeSent') })
        .catch(error => { if (!pairingAbort.signal.aborted) finish(error) })
    })
  }
  if (localPhone) {
    console.log('Ouverture de WhatsApp Web pour %s. Si une liaison est nécessaire, ouvre le bot Telegram de ce profil.', userLabel)
  } else if (!phoneLogin) {
    session.on('qr', () => console.log('Scannez le QR dans WhatsApp Web et gardez la fenêtre ouverte pendant la connexion.'))
  }
  session.on('authenticated', () => console.log('WhatsApp connecté. Synchronisation des discussions…'))
  session.on('disconnected', () => finish('déconnexion WhatsApp'))
  session.on('auth_failure', error => finish(telegram && error instanceof Error ? error : 'échec de l’authentification'))
  session.on('message_create', message => { if (active) receive(message, alternateId) })
  session.once('ready', async () => {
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
      if (remote) await delay(2000, undefined, { signal:lifecycle.signal })
      const canSelectChat = remote || mode === 'simulation'
      const chat = canSelectChat
        ? await selectWhatsAppChat(session, pairing || options.chooseChat ? undefined : profile.groupId,
          remote ? telegram.ask : askGroupInTerminal, lifecycle.signal, { byName:remote })
        : await session.getChatById(profile.groupId)
      if (!isChatId(chat?.id?._serialized)) throw Error('Discussion WhatsApp introuvable')
      alternateId = await alternateChatId(session, chat.id._serialized)
      lifecycle.signal.throwIfAborted()
      await prepareProfileForGroup(chat.id._serialized, lifecycle.signal)
      lifecycle.signal.throwIfAborted()
      active = true
      report('listening', chat.id._serialized)
      const modeName = mode === '--submit' ? 'envoi automatique' : 'simulation'
      const chatName = chat.name || chat.id._serialized.split('@')[0]
      console.log('Écoute active dans « %s » (%s%s).', chatName, modeName, manual ? ', réponses manuelles sur Telegram' : '')
      if (remote) {
        telegram.notify('Écoute active dans « ' + chatName + ' » (' + userLabel + ', ' + modeName + ').')
          .catch(() => console.error('Impossible de confirmer la connexion WhatsApp sur Telegram.'))
      }
      try {
        const messages = await chat.fetchMessages({ limit: 50 })
        messages.forEach(message => receive(message, alternateId))
      } catch {
        console.error('Historique récent indisponible. Écoute directe active.')
      }
    } catch (error) {
      if (remote || mode === 'simulation') return finish(error)
      finish(mode === '--groups' ? 'Lecture de la liste des groupes impossible.' : 'groupe inaccessible')
    }
  })

  session.initialize().then(() => {
    const whatsappBrowser = session.pupBrowser
    if (!whatsappBrowser) return
    const onDisconnect = () => finish('fermeture de WhatsApp Web')
    whatsappBrowser.once('disconnected', onDisconnect)
    if (!whatsappBrowser.connected) onDisconnect()
  }).catch(error => finish('WhatsApp indisponible : ' + (error.message ?? String(error))))

  try {
    return await ended
  } finally {
    active = false
    clearTimeout(pairingTimeout)
    lifecycle.abort()
    pairingAbort.abort()
    process.off('SIGINT', onStop)
    process.off('SIGTERM', onStop)
    browser?.off('disconnected', onStop)
    await session.destroy().catch(() => {})
  }
}

export async function runBot(args, { report = () => {}, managed = false, signal } = {}) {
  const options = launchOptions(args)
  const directory = options.user ? await prepareUserDirectory(options.user) : process.cwd()
  const release = await lockAccount(directory)
  try {
    await runAccount(options, directory, report, managed, signal)
  } finally {
    await release()
  }
}

async function runAccount(options, directory, report, managed, signal) {
  const { user, mode, manual, remote, onboard } = options
  const userLabel = user ?? 'Compte principal'
  const profileOptions = { requireGroup: !remote && mode === '--submit' }
  const deepseek = (mode === 'simulation' || mode === '--submit') ? await readDeepSeekConfig() : undefined
  const usesTelegram = !['--google', '--groups'].includes(mode)
  const sharedBot = usesTelegram ? await sharedTelegram(process.cwd(), user) : undefined
  if (user) {
    // Chaque instance est un processus distinct. Tous ses chemins locaux partent de ce dossier.
    process.chdir(directory)
    console.log('Utilisateur %s · dossier %s', user, process.cwd())
  }
  if (mode === '--telegram') return linkTelegram(sharedBot, { signal })
  let profile, chatId
  if (mode === 'simulation' || mode === '--submit') {
    profile = await loadProfile(profileOptions)
    if (!sharedBot && (managed || remote || manual || onboard)) {
      report('setup')
      throw Error(tokenInstructions)
    }
    if (managed || onboard || (remote && manual && mode === 'simulation')) {
      chatId = await linkTelegram(sharedBot, { signal, showLink: managed ? url => report('telegramLink', url) : undefined })
      report('telegramReady')
    } else if (sharedBot) chatId = await telegramChat(sharedBot)
    if (remote && !chatId) throw Error('La connexion WhatsApp à distance exige une discussion Telegram liée. Lancer npm.cmd run telegram:lier' + (user ? ' -- --user ' + user : '') + '.')
    if (manual && !chatId) throw Error('Le mode manuel exige une discussion Telegram liée. Lancer npm.cmd run telegram:lier' + (user ? ' -- --user ' + user : '') + '.')
    if (chatId) {
      const delivery = mode === '--submit' ? 'Envoi réel' : 'Simulation'
      const filling = manual ? 'manuel' : 'automatique'
      await notifyTelegram(sharedBot, chatId, 'Bot démarré pour ' + userLabel + '. ' + delivery + ' · remplissage ' + filling + '.', signal)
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
  let stopping = false
  const shutdown = new AbortController()
  async function stop() {
    if (stopping) return
    stopping = true
    shutdown.abort()
    await browser?.close().catch(() => {})
  }

  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  signal?.addEventListener('abort', stop, { once: true })
  if (signal?.aborted) await stop()
  const startedAtMs = Date.now()
  const ask = async (question, title, signal = shutdown.signal) => {
    report('waiting')
    try {
      const heading = title.endsWith(' · ' + userLabel) ? title : title + ' · ' + userLabel
      return await askTelegram(sharedBot, chatId, question, heading, signal)
    } finally {
      report('waitEnded')
    }
  }
  const notify = (text, signal = shutdown.signal) => notifyTelegram(sharedBot, chatId, text, signal)
  let chooseChat = remote
  async function prepareProfileForGroup(groupId, signal) {
    if (groupId !== profile.groupId) {
      const updated = validate({ ...await loadProfile(profileOptions), groupId })
      await saveProfile(profileFile, updated)
      profile = updated
    }
    chooseChat = false
    if (chatId) {
      let prompted = false
      profile = await completeProfile(profile, profileFile, (question, title) => {
        if (!prompted) console.log('Complète ton profil sur Telegram avant le début de l’écoute.')
        prompted = true
        return ask(question, title, signal)
      }, profileOptions)
      if (prompted) console.log('Profil enregistré.')
    }
  }
  const telegram = chatId ? { ask, notify } : undefined
  try {
    if (stopping) return
    if (browser) {
      browser.once('disconnected', stop)
      const pages = await browser.pages()
      page = pages[0]
      if (manual || managed) page.once('close', stop)
      await page.evaluateOnNewDocument(tabScript(userLabel, 'Google'))
      if (mode === '--google') {
        await page.goto('https://accounts.google.com/')
        console.log('Connectez le compte étudiant puis fermez cette fenêtre Chrome.')
        await new Promise(resolve => browser.once('disconnected', resolve))
        return
      }
      await prepareFormPage(page)
      await page.setContent('<title>[' + userLabel + ' · Google] En attente</title><main><h1>Google Forms · ' + userLabel + '</h1><p>Le formulaire s’ouvrira ici à la détection d’un lien dans le groupe WhatsApp.</p></main>')
    }

    const run = { submit: mode === '--submit', directory: submissionDirectory, deepseek, report, signal: shutdown.signal }
    if (manual) run.ask = ask
    const seenMessages = new Set()
    let queue = Promise.resolve()

    function receive(message, alternateId) {
      if (!profile || stopping) return
      const receivedAtMs = Date.now()
      const links = linksFromMessage(message, profile, startedAtMs, alternateId)
      const messageId = message.id._serialized
      if (links.length === 0 || seenMessages.has(messageId)) return
      seenMessages.add(messageId)
      report('detected')
      if (chatId) {
        notifyTelegram(sharedBot, chatId).catch(() => console.error('Échec de l’alerte Telegram. Vérifier la connexion et le bot.'))
      }

      // Les liens partagent un onglet. Le suivant attend la fin du formulaire en cours.
      for (const url of links) {
        queue = queue.then(async () => {
          if (stopping) return
          let result
          report('opening')
          try {
            result = await processForm(page, url, profile, run, receivedAtMs)
          } catch (error) {
            if (stopping) return
            report('formError')
            if (!manual && !managed) throw error
            result = 'Formulaire interrompu. ' + error.message
          }
          console.log(result)
          if (manual || managed) await notifyTelegram(sharedBot, chatId, result)
        }).catch(error => console.error(error.message))
      }
    }

    while (!stopping) {
      const reason = await listenToSession({ ...options, managed, chooseChat }, browser, profile, receive, prepareProfileForGroup, telegram, report)
      if (stopping || reason === 'arrêt') break
      if (reason instanceof Error) {
        if (telegram && (remote || mode === 'simulation')) await notify('Connexion WhatsApp interrompue. ' + reason.message).catch(() => {})
        throw reason
      }
      const groupListingFailed = mode === '--groups' && reason !== 'groupes affichés'
      if (groupListingFailed || reason === 'groupe inaccessible') throw Error(reason)
      if (mode === '--groups') break
      report('reconnecting')
      console.error('%s. Reconnexion dans 5 s.', reason)
      await delay(5000)
    }
    await queue
  } finally {
    await stop()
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
