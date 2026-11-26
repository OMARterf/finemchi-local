import whatsapp from 'whatsapp-web.js'
import { join } from 'node:path'

const chatIdPattern = /^(?:\d+(?:-\d+)?@g\.us|\d+@(?:c\.us|lid))$/

export function isChatId(value) {
  return typeof value === 'string' && chatIdPattern.test(value)
}

export function cleanPhone(value) {
  const digits = String(value ?? '').replace(/[\s.()-]/g, '').replace(/^(?:\+|00)/, '')
  if (!/^[1-9]\d{6,14}$/.test(digits)) throw Error('Saisis un numéro international avec son indicatif, par exemple +212600000000.')
  return digits
}

export function createWhatsAppSession(dataDir, phone, signal) {
  return new whatsapp.Client({
    authStrategy: new whatsapp.LocalAuth({ dataPath: join(dataDir, 'whatsapp') }),
    pairWithPhoneNumber: phone ? { phoneNumber: phone, showNotification: true } : undefined,
    webVersionCache: { type: 'none' },
    puppeteer: { channel: 'chrome', headless: false, defaultViewport: null, signal },
    userAgent: false
  })
}

export function chatSummary(chat) {
  const id = chat?.id?._serialized
  if (!isChatId(id)) return null
  return { id, name: String(chat.name || id.split('@')[0]).trim(), kind: id.endsWith('@g.us') ? 'group' : 'personal' }
}
