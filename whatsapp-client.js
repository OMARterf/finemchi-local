import whatsapp from 'whatsapp-web.js'
import { createInterface } from 'node:readline'
import { isChatId, isGroupId, normalize } from './profile.js'

const phoneLink = '[data-testid="link_device_qr_phone_number_link"]'
const chatList = '#pane-side, [data-testid="chat-list"]'
const phoneInput = 'input[data-testid="phone-number-input"]'
const countrySelector = '[data-testid="phone-number-country-selector"]'
const countrySearch = '[data-testid="search-input"]'
const loginUrl = 'https://web.whatsapp.com/login/'
const phoneLoginStarted = Symbol()

// Cette fonction s’exécute dans Chrome. Les deux variantes du bouton existent dans WhatsApp Web.
function findPhoneButton() {
  const candidates = document.querySelectorAll('button, [role="button"], a, [data-testid="link_device_qr_phone_number_link"]')
  const visible = Array.from(candidates).filter(element => {
    const rect = element.getBoundingClientRect()
    return rect.width > 1 && rect.height > 1 && getComputedStyle(element).visibility === 'visible'
  })
  return visible.find(element => element.dataset.testid === 'link_device_qr_phone_number_link') ??
    visible.find(element => /(?:connecter|associer).*numéro de téléphone|(?:log in|link).*phone number/i.test(element.innerText))
}

// WhatsApp peut afficher le titre de l’écran avant d’avoir rempli les huit caractères.
function readLinkResult({ local, phoneInput, finalCheck }) {
  const visible = element => element && element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible'
  if (location.origin !== 'https://web.whatsapp.com') return { state: 'unavailable' }
  if (local && visible(document.querySelector('#pane-side, [data-testid="chat-list"]'))) return { state: 'connected' }
  const codeBox = [...document.querySelectorAll('[data-link-code]')].find(visible)
  const code = codeBox?.getAttribute('data-link-code')?.replace(/,/g, '')
  if (/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i.test(code ?? '')) return { state: 'accepted', code }

  const field = document.querySelector(phoneInput)
  const text = document.body.innerText.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ')
  if (/trop de tentatives|trop de demandes|réessayez (?:plus tard|dans)|réessaie (?:plus tard|dans)|too many (?:attempts|requests)|try again (?:later|in )/.test(text)) {
    return { state: 'wait' }
  }
  if (field?.getAttribute('aria-invalid') === 'true' || /numéro (?:de téléphone )?(?:invalide|non valide)|(?:invalid|not a valid) phone number/.test(text)) {
    return { state: 'invalid' }
  }
  if (/vérifi(?:e|ez) (?:ta|votre) connexion|check your internet connection|couldn.t (?:link|connect)|impossible de (?:connecter|lier|associer)/.test(text)) {
    return { state: 'unavailable' }
  }

  const onCodeScreen = visible(document.querySelector('[data-testid="link_device_phone_code_edit_number_link"]')) ||
    /saisissez le code sur le téléphone|enter (?:the )?code on (?:your )?phone/.test(text)
  if (!finalCheck) return false
  if (onCodeScreen) return { state: 'noCode' }
  return { state: visible(field) ? 'stillOnNumber' : 'unknown' }
}

function isLoginPage(rawUrl) {
  const url = new URL(rawUrl)
  return url.origin + url.pathname.replace(/\/?$/, '/') === loginUrl
}

export class WhatsAppClient extends whatsapp.Client {
  #localStartup
  #localStarted = false

  async initWebVersionCache() {
    // En 1.34.8, même le cache « none » lit la réponse HTML après la fermeture possible de Chrome.
    if (this.options.webVersionCache.type !== 'none') return super.initWebVersionCache()
  }

  async inject() {
    const dashboard = this.authStrategy instanceof DashboardPhoneAuth
    if (dashboard ? this.#localStarted : !(this.authStrategy instanceof PhoneNumberAuth)) return super.inject()
    const page = this.pupPage
    try {
      if ((dashboard || this.authStrategy.local) && !this.#localStarted) {
        // La liaison peut provoquer une seconde navigation alors que la première attend encore.
        this.#localStartup ??= this.#startLocal(page)
        await this.#localStartup
      } else if (isLoginPage(page.url())) {
        await this.authStrategy.linkInLoginPage(page)
      } else {
        await super.inject()
      }
    } catch (error) {
      if (error !== phoneLoginStarted) this.emit('pairing_error', error instanceof Error ? error : Error(String(error)))
    }
  }

  async #startLocal(page) {
    const { signal } = this.authStrategy
    const screen = await page.waitForFunction((login, chats, dashboard, input) => {
      if (document.querySelector(chats)) return 'connected'
      if (dashboard && document.querySelector(input)?.getClientRects().length) return 'number'
      if (dashboard && document.querySelector('[data-testid="link_device_phone_code_edit_number_link"]')?.getClientRects().length) return 'edit'
      if (document.querySelector(login) || [...document.querySelectorAll('button, [role=button], a')].some(
        element => /(?:connecter|associer).*numéro de téléphone|(?:log in|link).*phone number/i.test(element.innerText))) return 'login'
    }, { timeout: 60000, signal }, phoneLink, chatList, this.authStrategy instanceof DashboardPhoneAuth, phoneInput).catch(error => {
      if (error.name !== 'TimeoutError') throw error
      throw Error('La fenêtre WhatsApp Web n’a affiché ni la connexion ni les discussions en une minute. Vérifie son contenu et la connexion Internet.')
    })
    const state = await screen.jsonValue()
    if (state !== 'connected') {
      await this.authStrategy.linkInLoginPage(page, state)
      await page.waitForSelector(chatList, { visible: true, timeout: 300000, signal })
    }
    await super.inject()
    this.#localStarted = true
  }
}

export class DashboardPhoneAuth extends whatsapp.LocalAuth {
  constructor(options, askNumber, signal) {
    super(options)
    this.askNumber = askNumber
    this.signal = signal
  }

  async linkInLoginPage(page, state) {
    if (new URL(page.url()).origin !== 'https://web.whatsapp.com') throw Error('La connexion doit se faire sur WhatsApp Web.')
    const phoneNumber = await this.askNumber()
    const options = { timeout: 30000, signal: this.signal }
    this.signal.throwIfAborted()
    if (state !== 'number') {
      const button = state === 'edit' ? '[data-testid="link_device_phone_code_edit_number_link"]' : findPhoneButton
      await page.locator(button).setTimeout(options.timeout).click({ signal: this.signal })
    }
    await submitPhoneNumber(page, phoneNumber, options)
    await confirmPhoneLink(this.client, page, options, { detectChats:true })
  }
}

export class PhoneNumberAuth extends whatsapp.LocalAuth {
  #loginPage

  constructor(options, askNumber, signal, { local = false } = {}) {
    super(options)
    this.askNumber = askNumber
    this.signal = signal
    this.local = local
  }

  linkInLoginPage(page) {
    this.#loginPage ??= this.#openPhoneForm(page)
    return this.#loginPage
  }

  async #openPhoneForm(page) {
    const options = { timeout: 30000, signal: this.signal }
    if (new URL(page.url()).origin !== 'https://web.whatsapp.com') throw Error('La connexion doit se faire sur WhatsApp Web.')
    if (!this.local && !isLoginPage(page.url())) {
      await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: options.timeout })
    }
    const phoneNumber = await this.askNumber()
    this.signal.throwIfAborted()

    // Le bouton peut être visible avant que React ait branché son événement.
    await page.waitForNetworkIdle({ timeout: 6000, concurrency: 2, signal: this.signal }).catch(error => {
      if (error.name !== 'TimeoutError') throw error
    })
    await page.locator(findPhoneButton).setTimeout(options.timeout).click({ signal: this.signal })
    await submitPhoneNumber(page, phoneNumber, options)
    await confirmPhoneLink(this.client, page, options, { detectChats:this.local, manualCorrection:this.local })
  }

  async onAuthenticationNeeded() {
    await this.linkInLoginPage(this.client.pupPage)
    // Reprendre l’injection normale sur la prochaine navigation, après la liaison.
    throw phoneLoginStarted
  }
}

async function confirmPhoneLink(client, page, options, { detectChats, manualCorrection }) {
  const settings = { local: detectChats, phoneInput, finalCheck: false }
  let result
  try {
    const handle = await page.waitForFunction(readLinkResult, { ...options, timeout: 45000 }, settings)
    result = await handle.jsonValue()
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error
    result = await page.evaluate(readLinkResult, { ...settings, finalCheck: true })
  }
  const inconclusive = ['noCode', 'stillOnNumber', 'unknown'].includes(result.state)
  if (manualCorrection && inconclusive) {
    console.log('Aucun code confirmé. Vérifie la fenêtre WhatsApp Web ouverte sur ce PC.')
    // Une correction manuelle dans Chrome peut encore faire apparaître le code pendant la liaison.
    const handle = await page.waitForFunction(readLinkResult, { timeout: 0, signal: options.signal }, settings)
    result = await handle.jsonValue()
  }
  if (result.state === 'connected') return
  const messages = {
    invalid: 'WhatsApp signale un numéro invalide. Vérifie le numéro et son indicatif.',
    wait: 'WhatsApp demande de patienter. Respecte le délai indiqué avant de demander un autre code.',
    unavailable: 'WhatsApp signale un problème de connexion ou d’association. Vérifie la connexion et les appareils connectés sur ton téléphone.',
    noCode: 'L’écran de liaison est affiché, mais le bot n’a pas pu confirmer le code après 45 secondes.',
    stillOnNumber: 'Après le clic sur Suivant, le champ du numéro est toujours affiché et le bot n’a reconnu aucune réponse de WhatsApp.',
    unknown: 'Après le clic sur Suivant, le bot n’a pas reconnu l’écran affiché par WhatsApp dans les 45 secondes.'
  }
  if (result.state !== 'accepted') {
    const error = Error(messages[result.state])
    error.whatsAppState = result.state
    throw error
  }
  client.emit('code', result.code)
}

async function submitPhoneNumber(page, phoneNumber, options) {
  const waitForPhoneInput = async () => {
    try {
      return await page.waitForSelector(phoneInput, { ...options, visible: true })
    } catch (cause) {
      options.signal.throwIfAborted()
      if (cause.name === 'AbortError') throw cause
      const error = Error('WhatsApp Web : impossible d’accéder au champ du numéro. La demande de code n’a pas été envoyée.', { cause })
      error.whatsAppState = 'phoneInputUnavailable'
      throw error
    }
  }
  let input = await waitForPhoneInput()
  let prefix = await input.evaluate(field => /^\+(\d{1,3})\s*$/.exec(field.value)?.[1])
  if (!prefix || !phoneNumber.startsWith(prefix)) {
    prefix = await selectWhatsAppCountry(page, phoneNumber, options)
    input = await waitForPhoneInput()
  }
  await input.focus()
  await input.press('End')
  await input.type(phoneNumber.slice(prefix.length))
  const exactNumber = await input.evaluate(field => field.value.replace(/\D/g, ''))
  if (exactNumber !== phoneNumber) throw Error('Vérifie le format international du numéro WhatsApp indiqué.')

  options.signal.throwIfAborted()
  await page.locator(() => [...document.querySelectorAll('button, [role="button"]')].find(button => {
    const rect = button.getBoundingClientRect()
    return /^(Suivant|Next|Continue)$/i.test(button.innerText.trim()) && rect.width > 1 && rect.height > 1 &&
      getComputedStyle(button).visibility === 'visible' && !button.disabled && button.getAttribute('aria-disabled') !== 'true'
  })).setTimeout(options.timeout).click({ signal: options.signal })
}

async function selectWhatsAppCountry(page, phoneNumber, options) {
  await page.locator(countrySelector).setTimeout(options.timeout).click({ signal: options.signal })
  const search = await page.waitForSelector(countrySearch, { ...options, visible: true })
  for (const length of [3, 2, 1]) {
    const prefix = phoneNumber.slice(0, length)
    options.signal.throwIfAborted()
    await search.focus()
    await search.evaluate(field => {
      const range = document.createRange()
      range.selectNodeContents(field)
      window.getSelection().removeAllRanges()
      window.getSelection().addRange(range)
    })
    await search.type(prefix)
    const option = await page.waitForFunction(code => [...document.querySelectorAll('[role="option"]')].find(button =>
      button.getClientRects().length && button.innerText.match(/\+\d{1,3}(?!\d)/g)?.includes('+' + code)),
    { ...options, timeout: 2500 }, prefix).catch(error => {
      if (error.name !== 'TimeoutError') throw error
    })
    if (!option) continue
    await option.asElement().click()
    await page.waitForFunction((selector, code) => document.querySelector(selector)?.value.trim() === '+' + code,
      options, phoneInput, prefix)
    return prefix
  }
  throw Error('WhatsApp Web n’a pas reconnu l’indicatif du numéro.')
}

export async function askWhatsAppNumber(userLabel, ask, signal) {
  const title = 'Connexion WhatsApp · ' + userLabel
  await ask({
    label: 'Connecter ce profil ouvrira une session de ton compte WhatsApp sur le PC qui héberge le bot. Ce PC pourra accéder à tes discussions. Appuie si tu veux associer ce PC à ton compte.',
    button: 'Connecter WhatsApp', options: [], required: true, selected: []
  }, title, signal)
  const question = {
    label: 'Quel est le numéro de ton compte WhatsApp au format international ? Exemple pour le Maroc : +212…',
    options: [], required: true, selected: []
  }
  let number
  while (!number) {
    const answer = await ask(question, title, signal)
    number = internationalNumber(answer)
    if (!number) question.label = 'Numéro invalide. Réponds avec l’indicatif du pays suivi du numéro WhatsApp.'
  }

  signal.throwIfAborted()
  return number
}

function internationalNumber(answer) {
  const digits = answer.replace(/[\s.-]/g, '').replace(/^(?:\+|00)/, '')
  return /^[1-9]\d{6,14}$/.test(digits) ? digits : null
}

export async function sendWhatsAppCode(code, userLabel, notify, signal) {
  if (!/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i.test(code)) throw Error('WhatsApp Web a renvoyé un code de liaison invalide.')
  await notify(
    'Code de liaison WhatsApp pour « ' + userLabel + ' » : ' + code +
    '\n\n1. Ouvre WhatsApp sur ton téléphone.' +
    '\n2. Sur Android, appuie sur Menu (⋮). Sur iPhone, appuie sur Paramètres.' +
    '\n3. Ouvre Appareils connectés, puis appuie sur Connecter un appareil.' +
    '\n4. Appuie sur « Connecter plutôt avec un numéro de téléphone » et saisis le code ci-dessus dans WhatsApp.' +
    '\n\nUne fois le code accepté, le PC du bot se connecte à ton compte.',
    signal
  )
}

export async function askGroupInTerminal({ label, options }, _title, signal) {
  signal.throwIfAborted()
  const output = process.stdout
  const terminal = createInterface({ input: process.stdin, output, signal })
  try {
    output.write('\n' + label + '\n')
    options.forEach((name, index) => output.write((index + 1) + '. ' + name + '\n'))
    output.write('Numéro de la discussion : ')
    for await (const line of terminal) {
      const choice = line.trim()
      const index = Number(choice) - 1
      if (/^\d+$/.test(choice) && index >= 0 && index < options.length) return index
      output.write('Choisis un numéro entre 1 et ' + options.length + ' : ')
    }
    throw Error('Sélection du groupe interrompue. Relance la simulation dans un terminal.')
  } finally {
    terminal.close()
  }
}

export async function selectWhatsAppChat(session, savedId, ask, signal, { byName = false } = {}) {
  if (isChatId(savedId)) {
    const saved = await session.getChatById(savedId).catch(() => null)
    if (isChatId(saved?.id?._serialized)) return saved
  }
  const title = 'WhatsApp connecté'
  const question = { options: [], required: true, selected: [] }
  const query = byName ? await ask({ ...question,
    label: 'Quel groupe ou quelle conversation privée veux-tu écouter pour les formulaires ? Réponds avec son nom.'
  }, title, signal) : ''
  signal.throwIfAborted()
  const chats = (await session.getChats()).filter(chat => isChatId(chat.id?._serialized))
  if (!chats.length) throw Error('Aucun groupe ni conversation privée disponible sur ce compte WhatsApp.')
  const names = chats.map(chat => chat.name?.replace(/\s+/g, ' ').trim() || chat.id._serialized.split('@')[0])
  const keys = names.map(normalize)
  const counts = new Map()
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  const labels = names.map((name, i) => {
    const kind = isGroupId(chats[i].id._serialized) ? 'Groupe' : 'Conversation'
    const suffix = counts.get(keys[i]) > 1 ? ' (' + chats[i].id._serialized + ')' : ''
    return kind + ' · ' + name + suffix
  })
  let label = 'Choisis la discussion à écouter.'
  if (byName) {
    const key = normalize(query)
    const exact = chats.filter((_, i) => key ? keys[i] === key : names[i] === query.trim())
    const matches = exact.length || !key ? exact : chats.filter((_, i) => keys[i].includes(key))
    if (matches.length === 1) {
      const choice = await ask({ ...question, label: 'J’ai trouvé « ' + labels[chats.indexOf(matches[0])] +
        ' ». Tu confirmes ? Appuie sur un bouton ou réponds à ce message par oui ou non.',
        buttons: ['Oui', 'Non'], acceptButtonReply: true }, title, signal)
      if (choice === 'Oui') return matches[0]
    } else {
      label = matches.length ? 'Plusieurs discussions correspondent. Choisis dans la liste.' :
        'Aucune correspondance. Choisis dans la liste des discussions du compte.'
    }
  }
  const index = await ask({ ...question, label, options: labels, returnIndex: true }, title, signal)
  return chats[index]
}

// WhatsApp peut identifier la même conversation privée par son numéro ou par son LID.
export async function alternateChatId(session, id) {
  if (isGroupId(id)) return
  const [contact] = await session.getContactLidAndPhone([id]).catch(() => [])
  const other = id === contact?.lid ? contact.pn : id === contact?.pn ? contact.lid : undefined
  if (isChatId(other) && !isGroupId(other)) return other
}
