import { randomBytes } from 'node:crypto'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { stdin, stdout } from 'node:process'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import util from 'node:util'

function validateToken(token) {
  if (!/^\d+:[\w-]+$/.test(token)) throw Error('Format de TELEGRAM_BOT_TOKEN invalide.')
  return token
}

export function telegramToken() {
  // Les versions antérieures à Node 20.12 peuvent utiliser la variable système.
  try {
    process.loadEnvFile?.('.env')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim()
  return token ? validateToken(token) : undefined
}

async function callTelegram(token, method, parameters, signal) {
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

function chatFile(token) {
  return '.sessions/telegram-' + token.split(':')[0] + '.txt'
}

export async function telegramChat(token) {
  try {
    const id = (await readFile(chatFile(token), 'utf8')).trim()
    if (!/^[1-9]\d*$/.test(id)) throw Error('Identifiant de discussion Telegram invalide.')
    return id
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

export async function linkTelegram(token, verifiedBot) {
  if (!token) throw Error('Renseigner TELEGRAM_BOT_TOKEN dans .env (Node 20.12+) ou dans les variables système.')
  const linkedChat = await telegramChat(token)
  if (linkedChat) {
    console.log('Discussion Telegram déjà liée.')
    return linkedChat
  }
  const code = randomBytes(12).toString('hex')
  const bot = verifiedBot ?? await callTelegram(token, 'getMe', {})
  console.log('Lien à transmettre à l’utilisateur pour qu’il appuie sur Démarrer dans Telegram : https://t.me/%s?start=%s', bot.username, code)
  console.log('Sur téléphone, tu peux aussi envoyer /start %s en privé à @%s.', code, bot.username)
  const deadline = Date.now() + 180000
  let offset
  while (Date.now() < deadline) {
    const updates = await callTelegram(token, 'getUpdates', { offset, timeout: 20, allowed_updates: ['message'] })
    for (const { update_id, message } of updates) {
      offset = update_id + 1
      if (message?.chat.type === 'private' && message.text === '/start ' + code) {
        const chatId = String(message.chat.id)
        await mkdir('.sessions', { recursive: true })
        await writeFile(chatFile(token), chatId, { flag: 'wx' })
        console.log('Discussion privée Telegram liée.')
        return chatId
      }
    }
  }
  throw Error('Délai de liaison Telegram dépassé. Relancer la commande pour obtenir un nouveau lien.')
}

async function readTokenFromTerminal() {
  if (!stdin.isTTY) throw Error('Ouvrir un terminal interactif ou renseigner TELEGRAM_BOT_TOKEN dans le .env de l’utilisateur.')
  const hidden = new Writable({ write(_chunk, _encoding, done) { done() } })
  const prompt = createInterface({ input: stdin, output: hidden, terminal: true, historySize: 0 })
  stdout.write('Première configuration Telegram. Dans Telegram, ouvre @BotFather et utilise /newbot si tu dois créer le bot de ce compte.\n')
  stdout.write('Colle le token du bot ici, puis appuie sur Entrée (saisie masquée) : ')
  try {
    return await new Promise((resolve, reject) => {
      prompt.once('close', () => reject(Error('Saisie du token annulée.')))
      prompt.question('', answer => {
        resolve(answer)
        prompt.close()
      })
    })
  } finally {
    prompt.close()
    stdout.write('\n')
  }
}

export async function setupTelegram(readToken = readTokenFromTerminal) {
  if (!util.parseEnv) throw Error('La configuration Telegram exige Node.js 20.12 ou plus récent.')
  const contents = await readFile('.env', 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error
    return ''
  })
  let token = util.parseEnv(contents).TELEGRAM_BOT_TOKEN?.trim()
  let bot
  if (!token) {
    token = validateToken((await readToken()).trim())
    bot = await callTelegram(token, 'getMe', {})
    await appendFile('.env', '\nTELEGRAM_BOT_TOKEN=' + token + '\n', { mode: 0o600 })
  } else {
    validateToken(token)
  }
  const chatId = await linkTelegram(token, bot)
  return { token, chatId }
}

export function notifyTelegram(token, chatId, text = 'Formulaire Google reçu ✅', signal) {
  return callTelegram(token, 'sendMessage', { chat_id: chatId, text }, signal)
}

export async function askTelegram(token, chatId, question, title, signal) {
  const lines = [title, question.label, ...question.options.map((label, i) => (i + 1) + '. ' + label)]
  const instruction = question.options.length ? 'Réponds à ce message avec le numéro du choix.' : 'Réponds à ce message avec ton texte.'
  if (!question.button && !question.buttons) lines.push(instruction)
  if (!question.required && !question.selected.length) lines.push('Tu peux aussi répondre /passer.')
  let text = lines.join('\n')
  // Telegram limite chaque message à 4096 caractères. Garder la demande de réponse sur le dernier.
  while (text.length > 4096) {
    const split = text.lastIndexOf('\n', 4095)
    const end = split > 0 ? split : 4095
    await callTelegram(token, 'sendMessage', { chat_id: chatId, text: text.slice(0, end) }, signal)
    text = text.slice(end).trimStart()
  }
  let offset
  let promptId
  const buttons = question.button
    ? [{ text: question.button, callback_data: 'connect-whatsapp' }]
    : question.buttons?.map((text, i) => ({ text, callback_data: 'choice-' + i }))
  const replyMarkup = buttons ? { inline_keyboard: buttons.map(button => [button]) } : { force_reply: true }
  while (true) {
    if (promptId === undefined) {
      const prompt = await callTelegram(token, 'sendMessage', {
        chat_id: chatId, text, reply_markup: replyMarkup
      }, signal)
      promptId = prompt.message_id
    }
    let updates
    try {
      updates = await callTelegram(token, 'getUpdates', { offset, timeout: 20, allowed_updates: ['message', 'callback_query'] }, signal)
    } catch (error) {
      signal.throwIfAborted()
      if (!(error instanceof TypeError || error.name === 'TimeoutError' || error.status >= 500)) throw error
      await delay(2000, undefined, { signal })
      continue
    }
    for (const { update_id, message, callback_query: callback } of updates) {
      offset = update_id + 1
      if (buttons) {
        const source = callback?.message
        const button = buttons.find(item => item.callback_data === callback?.data)
        if (button && String(callback.from.id) === chatId &&
            source?.chat.type === 'private' && String(source.chat.id) === chatId &&
            source.message_id === promptId) {
          await callTelegram(token, 'answerCallbackQuery', { callback_query_id: callback.id }, signal).catch(() => {})
          signal.throwIfAborted()
          return question.button ? true : button.text
        }
        continue
      }
      if (message?.chat.type !== 'private' || String(message.chat.id) !== chatId ||
          message.reply_to_message?.message_id !== promptId) continue
      const answer = message.text?.trim()
      if (answer === '/passer') {
        if (!question.required && !question.selected.length) return null
      } else if (answer) {
        if (!question.options.length) return answer
        if (/^[1-9]\d*$/.test(answer) && Number(answer) <= question.options.length) {
          const index = Number(answer) - 1
          return question.returnIndex ? index : question.options[index]
        }
      }
      text = 'Réponse invalide. ' + instruction
      promptId = undefined
      break
    }
  }
}
