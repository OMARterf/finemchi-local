import whatsapp from 'whatsapp-web.js'
import { createInterface } from 'node:readline'
import { isChatId, isGroupId, normalize } from './profile.js'

const phoneLink = '[data-testid="link_device_qr_phone_number_link"]'
const chatList = '#pane-side, [data-testid="chat-list"]'
const phoneInput = 'input[data-testid="phone-number-input"]'
const countrySelector = '[data-testid="phone-number-country-selector"]'
const countrySearch = '[data-testid="search-input"]'
const editNumber = '[data-testid="link_device_phone_code_edit_number_link"]'

export class WhatsAppError extends Error {}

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
function readLinkResult({ phoneInput, chatList, finalCheck }) {
  const visible = element => element?.checkVisibility({ visibilityProperty: true })
  if (location.origin !== 'https://web.whatsapp.com') return { state: 'unavailable' }
  if (visible(document.querySelector(chatList))) return { state: 'connected' }
  const boxes = [...document.querySelectorAll('[data-link-code]')]
  const codeBoxVisible = box => visible(box) ||
    (getComputedStyle(box).display === 'contents' && [...box.children].some(visible))
  for (const box of boxes.filter(codeBoxVisible)) {
    for (const [source, raw] of [
      ['attribut', box.getAttribute('data-link-code')], ['libellé accessible', box.getAttribute('aria-label')],
      ['texte affiché', box.innerText]
    ]) {
      const code = raw?.trim().replace(/[,\s-]/g, '')
      const pattern = source === 'attribut' ? /^[A-Z0-9]{8}$/i : /^[A-Z0-9]{8}$/
      if (pattern.test(code ?? '')) return { state: 'accepted', source, code }
    }
  }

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
  return {
    state: onCodeScreen ? 'noCode' : visible(field) ? 'stillOnNumber' : 'unknown',
    diagnostics: {
      écranCode: Boolean(onCodeScreen),
      champNuméroVisible: Boolean(visible(field)),
      blocsCode: boxes.slice(0, 10).map(box => ({
        visible: codeBoxVisible(box),
        longueurAttribut: box.getAttribute('data-link-code').length,
        longueurLibellé: box.getAttribute('aria-label')?.length ?? 0,
        longueurTexte: box.innerText?.trim().length ?? 0
      }))
    }
  }
}

export class WhatsAppClient extends whatsapp.Client {
  #startup
  #injected = false

  async initWebVersionCache() {
    // En 1.34.8, même le cache « none » lit la réponse HTML après la fermeture possible de Chrome.
    if (this.options.webVersionCache.type !== 'none') return super.initWebVersionCache()
  }

  async attachEventListeners() {
    const page = this.pupPage
    const expose = page.exposeFunction
    page.exposeFunction = async (name, handler) => {
      try {
        await expose.call(page, name, handler)
      } catch (error) {
        // Une iframe peut disparaître après l’installation de la fonction dans la page principale.
        if (!/target closed|session closed|detached frame|execution context was destroyed/i.test(error.message)) throw error
        const available = await page.evaluate(name => typeof window[name] === 'function', name).catch(() => false)
        if (!available) throw error
      }
    }
    try {
      await super.attachEventListeners()
    } catch (error) {
      this.emit('startup_error', error)
      throw error
    } finally {
      page.exposeFunction = expose
    }
  }

  async inject() {
    if (this.#injected || !(this.authStrategy instanceof PhoneNumberAuth)) return super.inject()
    // Une navigation pendant la liaison ne doit ni redemander le numéro ni renvoyer le code.
    this.#startup ??= this.#connect().catch(error => {
      if (!this.authStrategy.signal.aborted) this.emit('pairing_error', error instanceof Error ? error : Error(String(error)))
    })
    return this.#startup
  }

  async #connect() {
    const page = this.pupPage
    const { signal, diagnostic } = this.authStrategy
    diagnostic('Recherche de l’écran de connexion ou des discussions WhatsApp Web.')
    const screen = await page.waitForFunction(({ login, chats, input, edit }) => {
      const visible = selector => document.querySelector(selector)?.checkVisibility()
      if (visible(chats)) return 'connected'
      if (visible(input)) return 'number'
      if (visible(edit)) return 'edit'
      if (visible(login) || [...document.querySelectorAll('button, [role=button], a')].some(
        element => element.checkVisibility() &&
        /(?:connecter|associer).*numéro de téléphone|(?:log in|link).*phone number/i.test(element.innerText))) return 'login'
    }, { timeout: 60000, signal }, { login:phoneLink, chats:chatList, input:phoneInput, edit:editNumber }).catch(error => {
      if (error.name !== 'TimeoutError') throw error
      throw new WhatsAppError('WhatsApp Web n’a pas chargé l’écran de connexion ou les discussions. Vérifie la fenêtre WhatsApp Web et la connexion Internet sur le PC.')
    })
    const state = await screen.jsonValue()
    const screens = { connected:'discussions', number:'saisie du numéro', edit:'modification du numéro', login:'choix du mode de connexion' }
    diagnostic('Écran initial détecté · ' + screens[state] + '.')
    if (state !== 'connected') {
      await this.authStrategy.linkInLoginPage(page, state)
      diagnostic('Attente de la confirmation de liaison dans WhatsApp.')
      await page.waitForSelector(chatList, { visible: true, timeout: 300000, signal })
    }
    await super.inject()
    this.#injected = true
  }
}

export class PhoneNumberAuth extends whatsapp.LocalAuth {
  constructor(options, askNumber, signal, diagnostic = () => {}) {
    super(options)
    this.askNumber = askNumber
    this.signal = signal
    this.diagnostic = diagnostic
  }

  async linkInLoginPage(page, state = 'login') {
    if (new URL(page.url()).origin !== 'https://web.whatsapp.com') throw Error('La connexion doit se faire sur WhatsApp Web.')
    const phoneNumber = await this.askNumber()
    this.diagnostic('Numéro international reçu et validé dans Telegram.')
    const options = { timeout: 30000, signal: this.signal }
    this.signal.throwIfAborted()
    if (state !== 'number') {
      this.diagnostic(state === 'edit' ? 'Réouverture du formulaire de numéro.' : 'Ouverture de la connexion par numéro.')
      const button = state === 'edit' ? editNumber : findPhoneButton
      await page.locator(button).setTimeout(options.timeout).click({ signal: this.signal })
    }
    this.diagnostic('Recherche du champ WhatsApp Web et saisie du numéro.')
    await submitPhoneNumber(page, phoneNumber, options)
    this.diagnostic('Numéro vérifié dans le champ WhatsApp Web et bouton Suivant cliqué. Attente du code pendant 45 s.')
    await confirmPhoneLink(this.client, page, options, this.diagnostic)
  }
}

async function confirmPhoneLink(client, page, options, diagnostic) {
  const settings = { phoneInput, chatList, finalCheck: false }
  let result
  try {
    const handle = await page.waitForFunction(readLinkResult, { ...options, timeout: 45000 }, settings)
    result = await handle.jsonValue()
  } catch (error) {
    if (error.name !== 'TimeoutError') throw error
    result = await page.evaluate(readLinkResult, { ...settings, finalCheck: true })
    if (result.state === 'noCode' && client?.options.puppeteer?.headless === false) {
      diagnostic('Code non lu après 45 s · ' + JSON.stringify(result.diagnostics) +
        ' · Fenêtre laissée ouverte jusqu’à la fin du délai de liaison.')
      const handle = await page.waitForFunction(readLinkResult, { ...options, timeout: 0 }, settings)
      result = await handle.jsonValue()
    }
  }
  if (result.state === 'connected') return
  const messages = {
    invalid: 'WhatsApp signale un numéro invalide. Vérifie le numéro et son indicatif.',
    wait: 'WhatsApp demande de patienter. Respecte le délai indiqué avant de demander un autre code.',
    unavailable: 'WhatsApp signale un problème de connexion ou d’association. Vérifie la connexion et les appareils connectés sur ton téléphone.',
    noCode: 'Le bot n’a pas pu lire le code de liaison après 45 secondes. Vérifie la fenêtre WhatsApp Web, puis relance le compte.',
    stillOnNumber: 'WhatsApp Web est resté sur l’écran de saisie du numéro. Vérifie le numéro et son indicatif, puis relance le compte.',
    unknown: 'Le bot n’a pas pu lire l’écran de liaison WhatsApp. Vérifie la fenêtre WhatsApp Web sur le PC.'
  }
  if (result.state !== 'accepted') {
    diagnostic('Lecture du code interrompue · ' + result.state +
      (result.diagnostics ? ' · ' + JSON.stringify(result.diagnostics) : '.'))
    const error = new WhatsAppError(messages[result.state])
    error.whatsAppState = result.state
    throw error
  }
  diagnostic('Code complet lu dans WhatsApp Web · ' + result.source + '.')
  client.emit('code', result.code)
}

async function submitPhoneNumber(page, phoneNumber, options) {
  const waitForPhoneInput = async () => {
    try {
      return await page.waitForSelector(phoneInput, { ...options, visible: true })
    } catch (cause) {
      options.signal.throwIfAborted()
      if (cause.name === 'AbortError') throw cause
      const error = new WhatsAppError('Le champ du numéro est inaccessible dans WhatsApp Web. La demande de code n’a pas été envoyée. Vérifie la fenêtre WhatsApp Web sur le PC.', { cause })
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
  if (exactNumber !== phoneNumber) throw new WhatsAppError('Le numéro saisi dans WhatsApp Web a changé. Vérifie ton numéro et son indicatif avant de relancer le compte.')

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
  throw new WhatsAppError('WhatsApp Web n’a pas reconnu l’indicatif du numéro. Vérifie l’indicatif du pays, puis relance le compte.')
}

export async function askWhatsAppNumber(userLabel, ask, signal) {
  const title = 'Connexion WhatsApp · ' + userLabel
  await ask({
    label: 'La session WhatsApp sera ouverte dans un espace isolé et sécurisé. Le bot surveillera uniquement les groupes WhatsApp sélectionnés.',
    button: 'Connecter WhatsApp', options: [], required: true, selected: []
  }, title, signal)
  const question = {
    type:'tel', label: 'Quel numéro utilises-tu sur WhatsApp ?',
    replyHint: 'Réponds à ce message avec l’indicatif du pays et ton numéro, par exemple +212 6 XX XX XX XX.',
    options: [], required: true, selected: []
  }
  let number
  while (!number) {
    const answer = await ask(question, title, signal)
    number = internationalNumber(answer)
    if (!number) question.label = 'Numéro invalide. Vérifie le numéro et son indicatif.'
  }

  signal.throwIfAborted()
  return number
}

function internationalNumber(answer) {
  const digits = answer.replace(/[\s.-]/g, '').replace(/^(?:\+|00)/, '')
  return /^[1-9]\d{6,14}$/.test(digits) ? digits : null
}

export function validateWhatsAppCode(code) {
  if (!/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i.test(code)) {
    throw new WhatsAppError('Le code fourni par WhatsApp Web est invalide. Relance le compte pour obtenir un nouveau code.')
  }
}

export async function sendWhatsAppCode(code, userLabel, notify, signal) {
  validateWhatsAppCode(code)
  await notify([
    'Code de liaison WhatsApp · ' + userLabel,
    code,
    [
      '1. Ouvre WhatsApp sur ton téléphone.',
      '2. Sur Android, ouvre le menu en haut à droite. Sur iPhone, ouvre « Paramètres ».',
      '3. Ouvre « Appareils connectés », puis « Connecter un appareil ».',
      '4. Appuie sur « Connecter plutôt avec un numéro de téléphone », puis saisis le code dans WhatsApp.'
    ].join('\n')
  ].join('\n\n'), signal)
  await notify(code, signal)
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

export async function selectWhatsAppChat(session, savedId, ask, signal, { byName = false, groupsOnly = false, finemchi = false } = {}) {
  const allowed = groupsOnly ? isGroupId : isChatId
  if (allowed(savedId)) {
    const saved = await session.getChatById(savedId).catch(() => null)
    if (allowed(saved?.id?._serialized)) return saved
  }
  const title = groupsOnly ? 'Groupe à ajouter à l’écoute WhatsApp' : 'Discussion à surveiller sur WhatsApp'
  const question = { options: [], required: true, selected: [] }
  const query = byName && !finemchi ? await ask({ ...question,
    label: groupsOnly ? 'Quel groupe veux-tu ajouter ?' : 'Dans quelle discussion le bot doit-il chercher les formulaires ?',
    replyHint: groupsOnly ? 'Réponds à ce message avec le nom du groupe WhatsApp.' : 'Réponds à ce message avec le nom d’un groupe ou d’une conversation privée.'
  }, title, signal) : ''
  signal.throwIfAborted()
  const chats = (await session.getChats()).filter(chat => allowed(chat.id?._serialized))
  if (!chats.length) throw new WhatsAppError(groupsOnly ? 'Aucun groupe WhatsApp disponible. Rejoins d’abord le groupe dans WhatsApp.' :
    'Aucune discussion disponible sur ce compte WhatsApp. Vérifie que tes discussions apparaissent dans WhatsApp Web.')
  const names = chats.map(chat => chat.name?.replace(/\s+/g, ' ').trim() || chat.id._serialized.split('@')[0])
  const keys = names.map(normalize)
  const counts = new Map()
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  const labels = names.map((name, i) => {
    const kind = isGroupId(chats[i].id._serialized) ? 'Groupe' : 'Conversation'
    const suffix = counts.get(keys[i]) > 1 ? ' (' + chats[i].id._serialized + ')' : ''
    return kind + ' · ' + name + suffix
  })
  let label = 'Choisis la discussion où le bot cherchera les formulaires.'
  if (byName && !finemchi) {
    const key = normalize(query)
    const exact = chats.filter((_, i) => key ? keys[i] === key : names[i] === query.trim())
    const matches = exact.length || !key ? exact : chats.filter((_, i) => keys[i].includes(key))
    if (matches.length === 1) {
      const choice = await ask({ ...question, label: 'Surveiller « ' + labels[chats.indexOf(matches[0])] +
        ' » ?\n\nSélectionne « Oui » pour confirmer ou « Non » pour afficher la liste. Tu peux aussi répondre par oui ou non.',
        buttons: ['Oui', 'Non'], acceptButtonReply: true }, title, signal)
      if (choice === 'Oui') return matches[0]
    } else {
      label = matches.length ? 'Plusieurs discussions correspondent à ce nom. Choisis-en une dans la liste.' :
        'Je n’ai trouvé aucune discussion avec ce nom. Choisis-en une dans la liste.'
    }
  }
  const index = await ask({ ...question, label:finemchi && groupsOnly ? 'Choisis le groupe à ajouter.' : label,
    options: labels, returnIndex: true, ...(finemchi && { type:'whatsapp-chat' }) }, title, signal)
  if (index === null && finemchi) return null
  return chats[index]
}

// WhatsApp peut identifier la même conversation privée par son numéro ou par son LID.
export async function alternateChatId(session, id) {
  if (isGroupId(id)) return
  const [contact] = await session.getContactLidAndPhone([id]).catch(() => [])
  const other = id === contact?.lid ? contact.pn : id === contact?.pn ? contact.lid : undefined
  if (isChatId(other) && !isGroupId(other)) return other
}
