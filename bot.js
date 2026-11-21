import { readFile, mkdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'
import whatsapp from 'whatsapp-web.js'
import { WhatsAppClient, PhoneNumberAuth, askWhatsAppNumber, sendWhatsAppCode, selectWhatsAppGroup, askGroupInTerminal } from './whatsapp-client.js'
import { launchOptions, prepareUserDirectory, tabScript } from './users.js'
import { completeProfile, saveProfile, validate } from './profile.js'
import { readDeepSeekConfig } from './decisions.js'
import { linksFromMessage } from './messages.js'
import { processForm } from './forms.js'
import { telegramToken, telegramChat, linkTelegram, setupTelegram, notifyTelegram, askTelegram } from './telegram.js'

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

async function listenToSession(options, browser, profile, receive, prepareProfileForGroup, telegram) {
  const { user, mode, manual, remote } = options
  const userLabel = user ?? 'Compte principal'
  let finish
  const ended = new Promise(resolve => { finish = resolve })
  const lifecycle = new AbortController()
  const pairingAbort = new AbortController()
  let pairing = false, pairingTimeout
  let active = false
  const authOptions = { dataPath: '.sessions/whatsapp' }
  const localPhone = !remote && mode === 'simulation'
  const phoneLogin = remote || localPhone
  const authStrategy = phoneLogin ? new PhoneNumberAuth(authOptions, () => {
    if (!telegram) {
      throw Error('Pour recevoir la demande de numéro, lie la discussion privée Telegram de ' + userLabel + ' avec npm.cmd run telegram:lier' + (user ? ' -- --user ' + user : '') + '.')
    }
    pairing = true
    pairingTimeout = setTimeout(() => finish(Error('Délai de liaison WhatsApp dépassé. Relancer le bot pour réessayer.')), 300000)
    console.log('En attente de la liaison WhatsApp par numéro sur Telegram.')
    return askWhatsAppNumber(userLabel, telegram.ask, pairingAbort.signal)
  }, pairingAbort.signal, { local: localPhone }) : new whatsapp.LocalAuth(authOptions)
  const session = new WhatsAppClient({
    evalOnNewDoc: tabScript(userLabel, 'WhatsApp'),
    authStrategy,
    webVersionCache: { type: 'none' },
    puppeteer: remote ? { ...chrome, headless: true, defaultViewport: { width: 1366, height: 900 } } : chrome,
    ...(phoneLogin && { userAgent: false })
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
  session.on('message_create', message => { if (active) receive(message) })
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
      const canSelectGroup = remote || mode === 'simulation'
      const group = canSelectGroup
        ? await selectWhatsAppGroup(session, pairing ? undefined : profile.groupId, remote ? telegram.ask : askGroupInTerminal, lifecycle.signal)
        : await session.getChatById(profile.groupId)
      if (!group?.isGroup) throw Error('Groupe introuvable')
      lifecycle.signal.throwIfAborted()
      await prepareProfileForGroup(group.id._serialized, lifecycle.signal)
      lifecycle.signal.throwIfAborted()
      active = true
      const modeName = mode === '--submit' ? 'envoi automatique' : 'simulation'
      console.log('Écoute active dans « %s » (%s%s).', group.name, modeName, manual ? ', réponses manuelles sur Telegram' : '')
      if (remote) {
        telegram.notify('Écoute active dans « ' + group.name + ' » (' + modeName + ').')
          .catch(() => console.error('Impossible de confirmer la connexion WhatsApp sur Telegram.'))
      }
      try {
        const messages = await group.fetchMessages({ limit: 50 })
        messages.forEach(receive)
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

export async function runBot(args) {
  const options = launchOptions(args)
  const { user, mode, manual, remote, onboard } = options
  const userLabel = user ?? 'Compte principal'
  const profileOptions = { requireGroup: !remote && mode === '--submit' }
  const deepseek = (mode === 'simulation' || mode === '--submit') ? await readDeepSeekConfig() : undefined
  if (user) {
    // Chaque instance est un processus distinct. Tous ses chemins locaux partent de ce dossier.
    process.chdir(await prepareUserDirectory(user))
    console.log('Utilisateur %s · dossier %s', user, process.cwd())
  }
  if (mode === '--telegram') return linkTelegram(telegramToken())
  let profile
  let token, chatId
  if (mode === 'simulation' || mode === '--submit') {
    profile = await loadProfile(profileOptions)
    if (!onboard) token = telegramToken()
    if (onboard || (remote && manual && mode === 'simulation')) {
      if (token) {
        chatId = await linkTelegram(token)
      } else {
        const linked = await setupTelegram()
        token = linked.token
        chatId = linked.chatId
      }
    } else if (token) {
      chatId = await telegramChat(token)
    }
    if (remote && !token) throw Error('Telegram à configurer pour ' + userLabel + '. ' + (user
      ? 'Lance npm.cmd run user:add -- ' + user + ' pour lier ce compte.'
      : 'Renseigne TELEGRAM_BOT_TOKEN dans le fichier .env du projet puis relance le compte.'))
    if (remote && !chatId) throw Error('La connexion WhatsApp à distance exige une discussion Telegram liée. Lancer npm.cmd run telegram:lier' + (user ? ' -- --user ' + user : '') + '.')
    if (manual && !chatId) throw Error('Le mode manuel exige une discussion Telegram liée. Lancer npm.cmd run telegram:lier' + (user ? ' -- --user ' + user : '') + '.')
    if (!chatId) console.log('Alertes Telegram désactivées. Pour les activer : npm.cmd run telegram:lier.')
  }

  let browser
  let page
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
  const startedAtMs = Date.now()
  const ask = (question, title, signal = shutdown.signal) => askTelegram(token, chatId, question, title, signal)
  const notify = (text, signal = shutdown.signal) => notifyTelegram(token, chatId, text, signal)
  async function prepareProfileForGroup(groupId, signal) {
    if (groupId !== profile.groupId) {
      const updated = validate({ ...await loadProfile(profileOptions), groupId })
      await saveProfile(profileFile, updated)
      profile = updated
    }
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
    if (browser) {
      browser.once('disconnected', stop)
      const pages = await browser.pages()
      page = pages[0]
      if (manual) page.once('close', stop)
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

    const run = { submit: mode === '--submit', directory: submissionDirectory, deepseek }
    if (manual) run.ask = ask
    const seenMessages = new Set()
    let queue = Promise.resolve()

    function receive(message) {
      if (!profile || stopping) return
      const receivedAtMs = Date.now()
      const links = linksFromMessage(message, profile, startedAtMs)
      const messageId = message.id._serialized
      if (links.length === 0 || seenMessages.has(messageId)) return
      seenMessages.add(messageId)
      if (chatId) {
        notifyTelegram(token, chatId).catch(() => console.error('Échec de l’alerte Telegram. Vérifier la connexion et le bot.'))
      }

      // Les liens partagent un onglet. Le suivant attend la fin du formulaire en cours.
      for (const url of links) {
        queue = queue.then(async () => {
          if (stopping) return
          let result
          try {
            result = await processForm(page, url, profile, run, receivedAtMs)
          } catch (error) {
            if (stopping) return
            if (!manual) throw error
            result = 'Formulaire interrompu. ' + error.message
          }
          console.log(result)
          if (manual) await notifyTelegram(token, chatId, result)
        }).catch(error => console.error(error.message))
      }
    }

    while (!stopping) {
      const reason = await listenToSession(options, browser, profile, receive, prepareProfileForGroup, telegram)
      if (stopping || reason === 'arrêt') break
      if (reason instanceof Error) {
        if (telegram && (remote || mode === 'simulation')) await notify('Connexion WhatsApp interrompue. ' + reason.message).catch(() => {})
        throw reason
      }
      const groupListingFailed = mode === '--groups' && reason !== 'groupes affichés'
      if (groupListingFailed || reason === 'groupe inaccessible') throw Error(reason)
      if (mode === '--groups') break
      console.error('%s. Reconnexion dans 5 s.', reason)
      await delay(5000)
    }
    await queue
  } finally {
    await stop()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runBot(process.argv.slice(2)).catch(error => {
    console.error(error.message)
    process.exitCode = 1
  })
}
