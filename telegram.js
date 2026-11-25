import { createHash, randomBytes } from 'node:crypto'
import { readFile, mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { lockAccount } from './account-lock.js'
import { boundChat, profilesForChat, withInbox } from './telegram-inbox.js'

export const tokenInstructions = 'Renseigne TELEGRAM_BOT_TOKEN dans .secrets/telegram.env à la racine du projet.'

export async function sharedTelegram(root, user) {
  let contents
  try { contents = await readFile(join(root, '.secrets', 'telegram.env'), 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return; throw error }
  contents = contents.replace(/^\uFEFF/, '')
  const token = /^TELEGRAM_BOT_TOKEN=([^\r\n]*)$/m.exec(contents)?.[1]?.trim()
  const masterChatId = /^TELEGRAM_MASTER_CHAT_ID=([1-9]\d{0,15})[ \t]*$/m.exec(contents)?.[1]
  if (!token) return
  if (!/^\d+:[\w-]+$/.test(token)) throw Error(tokenInstructions)
  return { token, masterChatId, account:user ?? '@main', directory:join(root, '.secrets', 'bot-' + token.split(':')[0]) }
}

async function callTelegram({ token }, method, parameters, signal) {
  const timeout = AbortSignal.timeout(method === 'getUpdates' ? 30000 : 10000)
  const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    body: JSON.stringify(parameters)
  })
  if (!response.ok) {
    const error = Error('Telegram indisponible (HTTP ' + response.status + ').')
    error.status = response.status
    throw error
  }
  const reply = await response.json()
  if (!reply.ok) throw Error('Requête refusée par Telegram.')
  return reply.result
}

export function telegramChat(bot) {
  return boundChat(bot)
}

function inbox(bot, key, signal, work) {
  return withInbox(bot, key, (params, abort) => callTelegram(bot, 'getUpdates', params, abort), signal, work)
}

async function sendTelegramText(bot, chatId, text, signal) {
  while (text.length > 4096) {
    const split = text.lastIndexOf('\n', 4095)
    const end = split > 0 ? split : 4095
    await callTelegram(bot, 'sendMessage', { chat_id:chatId, text:text.slice(0, end) }, signal)
    text = text.slice(end).trimStart()
  }
  if (text) await callTelegram(bot, 'sendMessage', { chat_id:chatId, text }, signal)
}

export async function listenForProfileCommands(bot, signal, startProfile, testProfile, editProfile, miniAppUrl) {
  const edits = new Set()
  await inbox(bot, 'commands', signal, async next => {
    while (true) {
      for (const { message } of await next()) {
        const now = Date.now() / 1000
        if (message?.chat?.type !== 'private' || message.from?.id !== message.chat.id ||
            !(message.date >= now - 120 && message.date <= now + 120)) continue
        const chatId = String(message.chat.id)
        const profiles = await profilesForChat(bot, chatId)
        if (!profiles.length) {
          if (miniAppUrl && message.text?.trim() === '/finemchi') {
            await notifyTelegram(bot, chatId, 'Associe d’abord ton profil à cette discussion depuis le tableau de bord.', signal)
              .catch(() => signal.throwIfAborted())
          }
          continue
        }
        const command = /^\/connecter(?:\s+(@main|[a-z0-9][a-z0-9_-]{0,39}))?$/.exec(message.text?.trim())
        if (message.text?.trim() === '/ajoutergroupe' && !miniAppUrl) continue
        const requestTest = message.text?.trim() === '/essai' && testProfile && !miniAppUrl
        let reply = 'Pour démarrer le profil lié à cette discussion, envoie /connecter.'
        if (profiles.length !== 1) reply = 'Plusieurs profils sont liés à cette discussion.\n\nDepuis le tableau de bord, associe chaque profil à une discussion privée distincte.'
        else if (command && (!command[1] || command[1] === profiles[0])) {
          try { reply = await startProfile(profiles[0]) }
          catch { reply = 'Le profil n’a pas démarré. Vérifie son état dans le tableau de bord.' }
        }
        else if (requestTest) {
          try { reply = await testProfile(profiles[0]) }
          catch { reply = 'L’essai n’a pas démarré. Vérifie son état dans le tableau de bord.' }
        }
        else if (['/finemchi', '/profil', '/ajoutergroupe', '/essai'].includes(message.text?.trim()) && miniAppUrl) {
          await inviteFinemchi(bot, chatId, miniAppUrl, signal).catch(() => signal.throwIfAborted())
          continue
        }
        else if (message.text?.trim() === '/profil' && editProfile) {
          const edit = Promise.resolve().then(() => editProfile(profiles[0], chatId))
            .catch(() => 'Impossible d’ouvrir la fiche. Vérifie le profil dans le tableau de bord.')
            .then(text => text && notifyTelegram(bot, chatId, text, signal)).catch(() => {})
          edits.add(edit)
          void edit.then(() => edits.delete(edit))
          continue
        }
        if (reply) await notifyTelegram(bot, chatId, reply, signal)
          .catch(() => signal.throwIfAborted())
      }
    }
  }).finally(() => Promise.all(edits))
}

export async function listenForMasterCommands(bot, signal, getStatuses) {
  await inbox(bot, 'master-status', signal, async next => {
    while (true) {
      for (const { message } of await next()) {
        const now = Date.now() / 1000
        if (message?.chat?.type !== 'private' || message.from?.id !== message.chat.id ||
            !Number.isSafeInteger(message.chat.id) || message.chat.id <= 0 ||
            !(message.date >= now - 120 && message.date <= now + 120)) continue
        if (message.text?.trim() === '/monid') {
          await notifyTelegram(bot, String(message.chat.id), 'Identifiant de cette discussion privée : ' + message.chat.id, signal)
            .catch(() => signal.throwIfAborted())
          continue
        }
        if (String(message.chat.id) !== bot.masterChatId) continue
        const command = /^\/etat(?:\s+(@main|[a-z0-9][a-z0-9_-]{0,39}))?$/.exec(message.text?.trim())
        if (!command) continue
        let rows
        try { rows = await getStatuses() }
        catch {
          await notifyTelegram(bot, bot.masterChatId, 'État des profils temporairement indisponible.', signal)
            .catch(() => signal.throwIfAborted())
          continue
        }
        rows = Array.isArray(rows) ? rows.filter(row => row && typeof row.account === 'string' &&
          typeof row.status === 'string' && (row.details === undefined || typeof row.details === 'string')) : []
        const selected = command[1] ? rows.filter(row => row.account === command[1]) : rows
        const text = selected.length
          ? selected.map(row => [row.account, row.status, row.details].filter(Boolean).join(' · ')).join('\n')
          : command[1] ? 'Profil inconnu.' : 'Aucun profil.'
        await sendTelegramText(bot, bot.masterChatId, text, signal).catch(() => signal.throwIfAborted())
      }
    }
  })
}

export async function notifyTelegramMaster(bot, text, key, signal) {
  if (!bot?.masterChatId) return
  const directory = join(bot.directory, 'master-notifications')
  const file = join(directory, 'sent.json')
  await mkdir(directory, { recursive:true, mode:0o700 })
  let release
  while (!release) {
    try { release = await lockAccount(directory) }
    catch (error) {
      if (error.cause?.code !== 'EADDRINUSE') throw error
      await delay(50, undefined, { signal })
    }
  }
  try {
    let state = {}
    try { state = JSON.parse(await readFile(file, 'utf8')) }
    catch (error) { if (error.code !== 'ENOENT') throw error }
    const marker = createHash('sha256').update(bot.masterChatId + '\n' + key + '\n' + text).digest('hex')
    if (key && state[marker]) return
    await sendTelegramText(bot, bot.masterChatId, text, signal)
    if (key) {
      state[marker] = Date.now()
      const entries = Object.entries(state).sort((a, b) => a[1] - b[1]).slice(-200)
      await writeFile(file + '.tmp', JSON.stringify(Object.fromEntries(entries)), { mode:0o600 })
      await rename(file + '.tmp', file)
    }
  } finally { await release() }
}

export async function linkTelegram(bot, { showLink, signal } = {}) {
  if (!bot) throw Error(tokenInstructions)
  const linkedChat = await telegramChat(bot)
  if (linkedChat) {
    console.log('Discussion Telegram déjà liée. Identifiant privé : %s', linkedChat)
    return linkedChat
  }
  const code = randomBytes(12).toString('hex')
  const identity = await callTelegram(bot, 'getMe', {}, signal)
  const timeout = AbortSignal.timeout(180000)
  const waiting = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    return await inbox(bot, 'link-' + code, waiting, async next => {
      if (showLink) showLink('https://t.me/' + identity.username + '?start=' + code)
      else console.log('Lien privé à transmettre : https://t.me/%s?start=%s', identity.username, code)
      while (true) {
        for (const { message } of await next()) {
          if (message?.chat.type !== 'private' || message.text !== '/start ' + code) continue
          const chatId = await boundChat(bot, String(message.chat.id), waiting)
          console.log('Discussion privée Telegram liée. Identifiant privé : %s', chatId)
          return chatId
        }
      }
    })
  } catch (error) {
    if (timeout.aborted) throw Error('Lien Telegram expiré. Relance le compte pour obtenir un nouveau lien.')
    throw error
  }
}

export function inviteFinemchi(bot, chatId, url, signal) {
  return callTelegram(bot, 'sendMessage', { chat_id:chatId, text:'Ouvre ton espace Finemchi.',
    reply_markup:{ inline_keyboard:[[{ text:'Ouvrir Finemchi', web_app:{ url } }]] } }, signal)
}

export function notifyTelegram(bot, chatId, text = 'Nouveau formulaire Google détecté sur WhatsApp.', signal) {
  return callTelegram(bot, 'sendMessage', { chat_id: chatId, text }, signal)
}

export function notifyPrefilledForm(bot, chatId, url, signal) {
  const text = 'Formulaire prérempli · à envoyer manuellement\n\nOuvre ce lien dans Opera ou ton navigateur habituel, vérifie les réponses puis clique sur « Envoyer ».\n\nCe lien contient tes réponses : garde-le privé.\n\n' + url
  if (text.length > 4096) throw Error('Le lien prérempli est trop long pour Telegram. Aucune réponse n’a été envoyée.')
  return callTelegram(bot, 'sendMessage', { chat_id:chatId, text, link_preview_options:{ is_disabled:true } }, signal)
}

export async function askTelegram(bot, chatId, question, title, signal) {
  return inbox(bot, 'chat-' + chatId, signal, next => askInChat(bot, chatId, question, title, signal, next))
}

export async function listenForGroupRequests(bot, chatId, signal, addGroup) {
  await inbox(bot, 'groups-' + chatId, signal, async next => {
    while (true) {
      for (const { message } of await next()) {
        const now = Date.now() / 1000
        if (message?.chat?.type !== 'private' || String(message.chat.id) !== chatId || message.from?.id !== message.chat.id ||
            message.text?.trim() !== '/ajoutergroupe' || !(message.date >= now - 120 && message.date <= now + 120)) continue
        await addGroup(AbortSignal.any([signal, AbortSignal.timeout(180000)]))
      }
    }
  })
}

async function askInChat(bot, chatId, question, title, signal, next) {
  const options = question.options.map((label, i) => (i + 1) + '. ' + label).join('\n')
  const canSkip = !question.required && !question.selected.length
  const buttons = question.button
    ? [{ text: question.button, callback_data: 'connect-whatsapp' }]
    : question.buttons?.map((text, i) => ({ text, callback_data: 'choice-' + i }))
  const instructions = [
    !buttons && (options ? 'Réponds à ce message avec le numéro de ton choix.' : question.replyHint ?? 'Réponds à ce message.'),
    canSkip && question.showSkipHint !== false && 'Pour passer cette question, réponds /passer.'
  ].filter(Boolean).join('\n')
  const replyMarkup = buttons ? { inline_keyboard: buttons.map(button => [button]) } : { force_reply: true }
  let promptId, notice
  while (true) {
    if (promptId === undefined) {
      let text = [title, notice ?? question.notice, question.label, options, instructions].filter(Boolean).join('\n\n')
      // Telegram limite chaque message à 4096 caractères. La réponse est attendue sur le dernier.
      while (text.length > 4096) {
        const split = text.lastIndexOf('\n', 4095)
        const end = split > 0 ? split : 4095
        await callTelegram(bot, 'sendMessage', { chat_id: chatId, text: text.slice(0, end) }, signal)
        text = text.slice(end).trimStart()
      }
      const prompt = await callTelegram(bot, 'sendMessage', {
        chat_id: chatId, text, reply_markup: replyMarkup
      }, signal)
      promptId = prompt.message_id
    }
    for (const { message, callback_query: callback } of await next()) {
      if (buttons) {
        if (question.acceptButtonReply && message?.chat.type === 'private' &&
            String(message.chat.id) === chatId && message.reply_to_message?.message_id === promptId) {
          const answer = message.text?.trim().toLowerCase()
          const match = buttons.find(button => button.text.toLowerCase() === answer)
          if (match) return match.text
        }
        const source = callback?.message
        const button = buttons.find(item => item.callback_data === callback?.data)
        if (button && String(callback.from.id) === chatId &&
            source?.chat.type === 'private' && String(source.chat.id) === chatId &&
            source.message_id === promptId) {
          await callTelegram(bot, 'answerCallbackQuery', { callback_query_id: callback.id }, signal).catch(() => {})
          signal.throwIfAborted()
          return question.button ? true : button.text
        }
        continue
      }
      if (message?.chat.type !== 'private' || String(message.chat.id) !== chatId ||
          message.reply_to_message?.message_id !== promptId) continue
      const answer = message.text?.trim()
      if (answer === '/passer') {
        if (canSkip) return null
        notice = 'Une réponse est nécessaire pour continuer.'
      } else if (answer) {
        if (!question.options.length) return answer
        if (/^[1-9]\d*$/.test(answer) && Number(answer) <= question.options.length) {
          const index = Number(answer) - 1
          return question.returnIndex ? index : question.options[index]
        }
        notice = 'Choix invalide.'
      } else {
        notice = 'Ta réponse doit contenir du texte.'
      }
      promptId = undefined
      break
    }
  }
}
