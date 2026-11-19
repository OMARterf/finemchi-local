import { readFile, mkdir } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import puppeteer from 'puppeteer'
import whatsapp from 'whatsapp-web.js'
import { validate } from './profile.js'
import { linksFromMessage } from './messages.js'
import { processForm } from './forms.js'

const chrome = { channel: 'chrome', headless: false }
const submissionDirectory = '.sessions/submissions'
const args = process.argv.slice(2)
const [mode = 'simulation'] = args
if (args.length > 1 || (args.length === 1 && !['--groups', '--submit', '--google'].includes(mode))) {
  throw Error('Options disponibles : --groups, --google ou --submit.')
}

async function loadProfile() {
  try {
    const json = await readFile('profile.json', 'utf8')
    return validate(JSON.parse(json))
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

async function listenToSession(session, browser, profile, receive) {
  let finish
  const ended = new Promise(resolve => { finish = resolve })
  const onStop = () => finish('arrêt')
  process.once('SIGINT', onStop)
  process.once('SIGTERM', onStop)
  browser?.once('disconnected', onStop)

  session.on('qr', () => console.log('Scannez le QR dans la fenêtre WhatsApp Web.'))
  session.on('disconnected', () => finish('déconnexion WhatsApp'))
  session.on('auth_failure', () => finish('échec de l’authentification'))
  session.on('message_create', receive)
  session.on('ready', async () => {
    try {
      if (mode === '--groups') {
        for (const chat of await session.getChats()) {
          if (chat.isGroup) console.log(chat.id._serialized, chat.name)
        }
        finish('groupes affichés')
        return
      }

      const group = await session.getChatById(profile.groupId)
      if (!group?.isGroup) throw Error('Groupe introuvable')
      const modeName = mode === '--submit' ? 'envoi automatique' : 'simulation'
      console.log('Écoute active dans « %s » (%s).', group.name, modeName)
      try {
        const messages = await group.fetchMessages({ limit: 50 })
        messages.forEach(receive)
      } catch {
        console.error('Historique récent indisponible. Écoute directe active.')
      }
    } catch {
      finish('groupe inaccessible')
    }
  })

  session.initialize().then(() => {
    const whatsappBrowser = session.pupBrowser
    if (!whatsappBrowser) return
    const onDisconnect = () => finish('fermeture de WhatsApp Web')
    whatsappBrowser.once('disconnected', onDisconnect)
    if (!whatsappBrowser.connected) onDisconnect()
  }).catch(error => finish('WhatsApp indisponible : ' + error.message))

  try {
    return await ended
  } finally {
    process.off('SIGINT', onStop)
    process.off('SIGTERM', onStop)
    browser?.off('disconnected', onStop)
    await session.destroy().catch(() => {})
  }
}

async function main() {
  let profile
  if (mode === 'simulation' || mode === '--submit') {
    profile = await loadProfile()
  }

  let browser
  let page
  if (mode !== '--groups') {
    browser = await puppeteer.launch({ ...chrome, userDataDir: '.sessions/google' })
  }
  let session
  let stopping = false
  async function stop() {
    if (stopping) return
    stopping = true
    await Promise.allSettled([session?.destroy(), browser?.close()])
  }

  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    if (browser) {
      const pages = await browser.pages()
      page = pages[0]
      if (mode === '--google') {
        await page.goto('https://accounts.google.com/')
        console.log('Connectez le compte étudiant puis fermez cette fenêtre Chrome.')
        await new Promise(resolve => browser.once('disconnected', resolve))
        return
      }
      await prepareFormPage(page)
    }

    const startedAtMs = Date.now()
    const run = { submit: mode === '--submit', directory: submissionDirectory }
    const seenMessages = new Set()
    let queue = Promise.resolve()

    function receive(message) {
      if (!profile || stopping) return
      const receivedAtMs = Date.now()
      const links = linksFromMessage(message, profile, startedAtMs)
      const messageId = message.id._serialized
      if (links.length === 0 || seenMessages.has(messageId)) return
      seenMessages.add(messageId)

      // Les liens partagent un onglet. Le suivant attend la fin du formulaire en cours.
      for (const url of links) {
        queue = queue.then(async () => {
          if (stopping) return
          const result = await processForm(page, url, profile, run, receivedAtMs)
          console.log(result)
        }).catch(error => console.error(error.message))
      }
    }

    while (!stopping) {
      session = new whatsapp.Client({
        authStrategy: new whatsapp.LocalAuth({ dataPath: '.sessions/whatsapp' }),
        puppeteer: chrome
      })
      const reason = await listenToSession(session, browser, profile, receive)
      const groupListingFailed = mode === '--groups' && reason !== 'groupes affichés'
      if (groupListingFailed || reason === 'groupe inaccessible') throw Error(reason)
      if (mode === '--groups' || stopping || reason === 'arrêt') break
      console.error('%s. Reconnexion dans 5 s.', reason)
      await delay(5000)
    }
    await queue
  } finally {
    await stop()
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
