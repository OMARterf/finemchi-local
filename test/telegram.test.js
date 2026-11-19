import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { linkTelegram, notifyTelegram, telegramChat } from '../telegram.js'

test('lie uniquement le chat privé avec le code local puis lui adresse une alerte', async t => {
  const cwd = process.cwd()
  const directory = await mkdtemp(join(tmpdir(), 'telegram-test-'))
  process.chdir(directory)
  t.after(async () => {
    process.chdir(cwd)
    await rm(directory, { recursive: true, force: true })
  })
  let code
  t.mock.method(console, 'log', (format, ...args) => {
    if (format.includes('?start=')) code = args[1]
  })
  const token = '123:test'
  const alertes = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    let result
    switch (url.split('/').pop()) {
      case 'getMe':
        result = { username: 'test_bot' }
        break
      case 'getUpdates':
        assert.ok(code)
        result = [
          { update_id: 1, message: { text: '/start', chat: { type: 'private', id: 111 } } },
          { update_id: 2, message: { text: '/start ' + code, chat: { type: 'group', id: -22 } } },
          { update_id: 3, message: { text: '/start ' + code, chat: { type: 'private', id: 333 } } }
        ]
        break
      case 'sendMessage':
        alertes.push(JSON.parse(options.body))
        break
      default:
        assert.fail('Méthode Telegram inconnue')
    }
    return Response.json({ ok: true, result })
  })
  assert.equal(await telegramChat(token), undefined)
  await linkTelegram(token)
  const chat = await telegramChat(token)
  assert.equal(chat, '333')
  await notifyTelegram(token, chat)
  assert.deepEqual(alertes, [{ chat_id: '333', text: 'Formulaire Google reçu ✅' }])
})
