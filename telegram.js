import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { boundChat, profilesForChat, withInbox } from './telegram-inbox.js'

export const tokenInstructions = 'Renseigne TELEGRAM_BOT_TOKEN dans .secrets/telegram.env à la racine du projet.'

export async function sharedTelegram(root, user) {
  let contents
  try { contents = await readFile(join(root, '.secrets', 'telegram.env'), 'utf8') }
  catch (error) { if (error.code === 'ENOENT') return; throw error }
  const token = /^TELEGRAM_BOT_TOKEN=([^\r\n]*)$/m.exec(contents.replace(/^\uFEFF/, ''))?.[1]?.trim()
  if (!token) return
  if (!/^\d+:[\w-]+$/.test(token)) throw Error(tokenInstructions)
  return { token, account:user ?? '@main', directory:join(root, '.secrets', 'bot-' + token.split(':')[0]) }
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

export async function listenForProfileCommands(bot, signal, startProfile) {
  await inbox(bot, 'commands', signal, async next => {
    while (true) {
      for (const { message } of await next()) {
        if (message?.chat.type !== 'private' || message.from?.id !== message.chat.id ||
            !(message.date >= Date.now() / 1000 - 120)) continue
        const chatId = String(message.chat.id)
        const profiles = await profilesForChat(bot, chatId)
        if (!profiles.length) continue
        const command = /^\/connecter(?:\s+(@main|[a-z0-9][a-z0-9_-]{0,39}))?$/.exec(message.text?.trim())
        let reply = 'Pour démarrer le profil lié à cette discussion, envoie /connecter.'
        if (profiles.length !== 1) reply = 'Plusieurs profils sont liés à cette discussion.\n\nDepuis le tableau de bord, associe chaque profil à une discussion privée distincte.'
        else if (command && (!command[1] || command[1] === profiles[0])) {
          try { reply = await startProfile(profiles[0]) }
          catch { reply = 'Le profil n’a pas démarré. Vérifie son état dans le tableau de bord.' }
        }
        if (reply) await notifyTelegram(bot, chatId, reply, signal)
          .catch(() => signal.throwIfAborted())
      }
    }
  })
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

export function notifyTelegram(bot, chatId, text = 'Nouveau formulaire Google détecté sur WhatsApp.', signal) {
  return callTelegram(bot, 'sendMessage', { chat_id: chatId, text }, signal)
}

export async function askTelegram(bot, chatId, question, title, signal) {
  return inbox(bot, 'chat-' + chatId, signal, next => askInChat(bot, chatId, question, title, signal, next))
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
