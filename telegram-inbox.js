import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { join, basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { lockAccount } from './account-lock.js'

async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')) }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error }
}

async function writeJson(file, value) {
  await writeFile(file + '.tmp', JSON.stringify(value), { mode:0o600 })
  await rename(file + '.tmp', file)
}

async function tryLock(directory) {
  try { return await lockAccount(directory) }
  catch (error) { if (error.cause?.code !== 'EADDRINUSE') throw error }
}

const bindingsFile = bot => join(bot.directory, 'bindings', 'accounts.json')

async function withBindingsLock(directory, work, signal) {
  let release
  while (!(release = await tryLock(directory))) await delay(60, undefined, { signal })
  try { return await work() } finally { await release() }
}

export async function removeTelegramBindings(root, account) {
  const secrets = join(root, '.secrets')
  let entries
  try { entries = await readdir(secrets, { withFileTypes:true }) }
  catch (error) { if (error.code === 'ENOENT') return; throw error }
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^bot-\d+$/.test(entry.name)) continue
    const directory = join(secrets, entry.name, 'bindings')
    const file = bindingsFile({ directory:join(secrets, entry.name) })
    try {
      await withBindingsLock(directory, async () => {
        const bindings = await readJson(file, {})
        if (!Object.hasOwn(bindings, account)) return
        delete bindings[account]
        await writeJson(file, bindings)
      })
    } catch (error) { if (error.code !== 'ENOENT') throw error }
  }
}

export async function profilesForChat(bot, chatId) {
  const bindings = await readJson(bindingsFile(bot), {})
  return Object.keys(bindings).filter(account => bindings[account] === chatId)
}

export async function boundChat(bot, chatId, signal) {
  const directory = join(bot.directory, 'bindings')
  const file = bindingsFile(bot)
  if (chatId === undefined) {
    const bindings = await readJson(file, {})
    if (!Object.hasOwn(bindings, bot.account)) return
    const chat = bindings[bot.account]
    if (Object.entries(bindings).some(([id, value]) => id !== bot.account && value === chat)) {
      throw Error('Plusieurs profils partagent cette ancienne discussion. Attribue une discussion privée distincte à chaque profil.')
    }
    return chat
  }
  await mkdir(directory, { recursive:true, mode:0o700 })
  return withBindingsLock(directory, async () => {
    const bindings = await readJson(file, {})
    if (Object.entries(bindings).some(([id, chat]) => id !== bot.account && chat === chatId)) {
      throw Error('Cette discussion Telegram est déjà liée à un autre compte.')
    }
    if (Object.hasOwn(bindings, bot.account) && bindings[bot.account] !== chatId) throw Error('Ce profil est déjà lié.')
    bindings[bot.account] = chatId
    await writeJson(file, bindings)
    return chatId
  }, signal)
}

function route(update) {
  const message = update.message
  if (message?.chat?.type === 'private') {
    if (message.from?.id === message.chat.id && /^\/(?:connecter|essai|profil|finemchi)(?:\s|$)/.test(message.text)) return 'commands'
    if (message.from?.id === message.chat.id && /^\d+$/.test(message.chat.id) && message.text?.trim() === '/ajoutergroupe') {
      return 'groups-' + message.chat.id
    }
    if (/^\/(?:etat|monid)(?:\s|$)/.test(message.text ?? '')) return 'master-status'
    const start = /^\/start ([a-f0-9]{24})$/.exec(message.text)
    if (start) return 'link-' + start[1]
    if (message.reply_to_message && /^\d+$/.test(message.chat.id)) return 'chat-' + message.chat.id
  }
  const callback = update.callback_query
  const chat = callback?.message?.chat
  if (chat?.type === 'private' && chat.id === callback.from?.id && /^\d+$/.test(chat.id)) return 'chat-' + chat.id
}

// Le verrou couvre la distribution complète du lot avant l’acquittement par offset.
async function distribute(directory, poll, signal) {
  const cursor = join(directory, 'cursor.json')
  const saved = await readJson(cursor, {})
  const offset = Date.now() - saved.at < 86400000 ? saved.offset : undefined
  const updates = await poll({ offset, timeout:3, allowed_updates:['message', 'callback_query'] }, signal)
  if (!updates.length) return
  const entries = await readdir(directory)
  for (const update of updates) {
    if (!Number.isSafeInteger(update.update_id)) throw Error('Identifiant de mise à jour Telegram invalide.')
    const key = route(update)
    if (!key) continue
    const groupCommand = key.startsWith('groups-')
    for (const name of entries.filter(n => n.startsWith(key + '_') || (groupCommand && n.startsWith('commands_')))) {
      try { await writeJson(join(directory, name, update.update_id + '.json'), update) }
      catch (error) { if (error.code !== 'ENOENT') throw error }
    }
  }
  await writeJson(cursor, { offset:updates.at(-1).update_id + 1, at:Date.now() })
}

export async function withInbox(bot, key, poll, signal, work) {
  const directory = join(bot.directory, 'inbox')
  await mkdir(directory, { recursive:true, mode:0o700 })
  for (const name of await readdir(directory)) {
    const match = /^(?:commands|master-status|(?:owner|chat|groups)-\d+|link-[a-f0-9]{24})_(\d+)_\w+$/.exec(name)
    if (!match) continue
    try { process.kill(Number(match[1]), 0) } catch (error) {
      if (error.code === 'ESRCH') await rm(join(directory, name), { recursive:true, force:true })
    }
  }
  const inbox = await mkdtemp(join(directory, key + '_' + process.pid + '_'))
  let last = -1
  async function next() {
    while (true) {
      signal?.throwIfAborted()
      const ids = (await readdir(inbox)).filter(file => /^\d+\.json$/.test(file))
        .map(file => Number(basename(file, '.json'))).filter(id => id > last).sort((a, b) => a-b)
      if (ids.length) {
        const updates = await Promise.all(ids.map(async id => {
          const path = join(inbox, id + '.json')
          const update = await readJson(path)
          await rm(path)
          return update
        }))
        last = ids.at(-1)
        return updates
      }
      const release = await tryLock(directory)
      if (!release) { await delay(80, undefined, { signal }); continue }
      try { await distribute(directory, poll, signal) }
      catch (error) {
        signal?.throwIfAborted()
        if (!(error instanceof TypeError || error.name === 'TimeoutError' || error.status >= 500 || error.status === 429)) throw error
        await delay(1500, undefined, { signal })
      } finally { await release() }
    }
  }
  try { return await work(next) }
  finally { await rm(inbox, { recursive:true, force:true, maxRetries:5 }) }
}
