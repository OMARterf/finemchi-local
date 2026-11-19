import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

export function telegramToken() {
  // Les versions antérieures à Node 20.12 peuvent utiliser la variable système.
  try {
    process.loadEnvFile?.('.env')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  const token = process.env.TELEGRAM_BOT_TOKEN?.trim()
  if (token && !/^\d+:[\w-]+$/.test(token)) throw Error('Format de TELEGRAM_BOT_TOKEN invalide.')
  return token
}

async function callTelegram(token, method, parameters) {
  const response = await fetch('https://api.telegram.org/bot' + token + '/' + method, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(method === 'getUpdates' ? 30000 : 10000),
    body: JSON.stringify(parameters)
  })
  if (!response.ok) throw Error('Telegram indisponible (HTTP ' + response.status + ').')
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

export async function linkTelegram(token) {
  if (!token) throw Error('Renseigner TELEGRAM_BOT_TOKEN dans .env (Node 20.12+) ou dans les variables système.')
  if (await telegramChat(token)) return console.log('Discussion Telegram déjà liée.')
  const code = randomBytes(12).toString('hex')
  const bot = await callTelegram(token, 'getMe', {})
  console.log('Ouvre ce lien dans Telegram puis appuie sur Démarrer : https://t.me/%s?start=%s', bot.username, code)
  console.log('Sur téléphone, tu peux aussi envoyer /start %s en privé à @%s.', code, bot.username)
  const deadline = Date.now() + 180000
  let offset
  while (Date.now() < deadline) {
    const updates = await callTelegram(token, 'getUpdates', { offset, timeout: 20, allowed_updates: ['message'] })
    for (const { update_id, message } of updates) {
      offset = update_id + 1
      if (message?.chat.type === 'private' && message.text === '/start ' + code) {
        await mkdir('.sessions', { recursive: true })
        await writeFile(chatFile(token), String(message.chat.id), { flag: 'wx' })
        return console.log('Discussion privée Telegram liée.')
      }
    }
  }
  throw Error('Délai dépassé. Relancer npm.cmd run telegram:lier.')
}

export function notifyTelegram(token, chatId) {
  return callTelegram(token, 'sendMessage', { chat_id: chatId, text: 'Formulaire Google reçu ✅' })
}
