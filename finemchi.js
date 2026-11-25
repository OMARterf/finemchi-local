import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { formId } from './messages.js'
import { saveProfile } from './profile.js'
import { profilesForChat } from './telegram-inbox.js'

const prefillFile = directory => join(directory, '.sessions', 'finemchi-prefill.json')

export async function saveFinemchiPrefill(directory, chatId, url) {
  await mkdir(join(directory, '.sessions'), { recursive:true, mode:0o700 })
  await saveProfile(prefillFile(directory), { chatId, url, at:Date.now() })
}

export async function readFinemchiPrefill(directory, chatId) {
  try {
    const { chatId:owner, url, at } = JSON.parse(await readFile(prefillFile(directory), 'utf8'))
    if (owner === chatId && typeof url === 'string' && formId(url) && Number.isSafeInteger(at) && at > 0) return { url, at }
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error
  }
  return null
}

export function finemchiUrl(value) {
  if (!value) return
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (url?.protocol !== 'https:' || url.username || url.password || url.href !== url.origin + '/') {
    throw Error('FINEMCHI_URL doit être une adresse HTTPS à la racine d’un domaine.')
  }
  return url.href
}

function telegramUser(initData, token) {
  if (typeof initData !== 'string' || initData.length > 8192) return
  const fields = new URLSearchParams(initData)
  if (new Set(fields.keys()).size !== Array.from(fields).length) return
  const hash = fields.get('hash')
  const authDate = fields.get('auth_date')
  const age = Math.floor(Date.now() / 1000) - Number(authDate)
  if (!/^[a-f0-9]{64}$/.test(hash ?? '') || !/^\d{1,12}$/.test(authDate ?? '') || age < -60 || age > 43200) return
  fields.delete('hash')
  fields.sort()
  const key = createHmac('sha256', 'WebAppData').update(token).digest()
  const expected = createHmac('sha256', key).update([...fields].map(([name, value]) => name + '=' + value).join('\n')).digest()
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return
  try {
    const { id } = JSON.parse(fields.get('user'))
    if (Number.isSafeInteger(id) && id > 0) return String(id)
  } catch {}
}

const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/profile-wizard.css', ['profile-wizard.css', 'text/css']],
  ['/profile-wizard.js', ['profile-wizard.js', 'text/javascript']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/countries.js', ['countries.js', 'text/javascript']],
  ['/whatsapp.svg', ['whatsapp.svg', 'image/svg+xml']],
  ['/live.js', ['../finemchi-live.js', 'text/javascript']]
])

export function createFinemchiServer({ botForApp, parameters, accessProfile }) {
  return createServer(async (req, res) => {
    function reply(status, data, type = 'application/json') {
      res.writeHead(status, {
        'Content-Type':type + '; charset=utf-8', 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer',
        'X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"default-src 'self'; script-src 'self' https://telegram.org; frame-ancestors https://web.telegram.org; base-uri 'none'; form-action 'none'"
      }).end(type === 'application/json' ? JSON.stringify(data) : data)
    }
    try {
      const path = req.url.split('?')[0]
      const file = files.get(path) ?? (/^\/flags\/[a-z]{2}\.svg$/.test(path) && [path.slice(1), 'image/svg+xml'])
      if (req.method === 'GET' && file) {
        let content = await readFile(new URL('./admin/finemchi-demo/' + file[0], import.meta.url), 'utf8')
        if (path === '/') {
          content = content.replace('<html lang="fr">', '<html lang="fr" data-live>')
            .replace('Finemchi · Démo', 'Finemchi')
            .replace(/  <link rel="stylesheet" href="scenarios.css">\r?\n/, '')
            .replace('  <script src="countries.js" defer></script>', '  <script src="https://telegram.org/js/telegram-web-app.js"></script>\n  <script src="countries.js" defer></script>')
            .replace('  <script src="scenarios.js" defer></script>', '  <script src="live.js" defer></script>')
        }
        if (path === '/style.css') content = content.replace(/^@import[^\r\n]+\r?\n/, '')
        return reply(200, content, file[1])
      }
      if (path !== '/api/finemchi' || !['GET', 'POST'].includes(req.method)) return reply(404, 'Page introuvable.')
      const bot = await botForApp()
      if (!bot) return reply(503, 'Bot Telegram indisponible.')
      const chatId = telegramUser(req.headers['x-telegram-init-data'], bot.token)
      if (!chatId) return reply(401, 'Ouvre ou relance Finemchi depuis la discussion privée du bot.')
      const profiles = await profilesForChat(bot, chatId)
      if (profiles.length !== 1) return reply(403, 'Associe un seul profil à cette discussion privée Telegram.')
      const data = req.method === 'POST' ? await parameters(req) : undefined
      reply(200, await accessProfile(profiles[0], chatId, data))
    } catch (error) {
      const status = error.status ?? (error.code === 'ENOENT' ? 404 : 500)
      reply(status, error.status ? error.message : status === 404 ? 'Page ou fiche introuvable.' : 'Finemchi est momentanément indisponible.')
    }
  })
}
