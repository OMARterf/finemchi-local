import whatsapp from 'whatsapp-web.js'
import { createInterface } from 'node:readline'
import { isGroupId } from './profile.js'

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
  const codeBox = document.querySelector('[data-link-code]')
  const code = codeBox?.getAttribute('data-link-code')?.replace(/,/g, '')
  if (/^[A-Z0-9]{4}-?[A-Z0-9]{4}$/i.test(code ?? '')) return { state: 'accepted', code }
  if (local && visible(document.querySelector('#pane-side, [data-testid="chat-list"]'))) return { state: 'connected' }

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
    if (!(this.authStrategy instanceof PhoneNumberAuth)) return super.inject()
    const page = this.pupPage
    try {
      if (this.authStrategy.local && !this.#localStarted) {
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
    const screen = await page.waitForFunction((login, chats) => {
      if (document.querySelector(chats)) return 'connected'
      if (document.querySelector(login) || [...document.querySelectorAll('button, [role=button], a')].some(
        element => /(?:connecter|associer).*numéro de téléphone|(?:log in|link).*phone number/i.test(element.innerText))) return 'login'
    }, { timeout: 60000, signal }, phoneLink, chatList).catch(error => {
      if (error.name !== 'TimeoutError') throw error
      throw Error('La fenêtre WhatsApp Web n’a affiché ni la connexion ni les discussions en une minute. Vérifie son contenu et la connexion Internet.')
    })
    if (await screen.jsonValue() === 'login') {
      await this.authStrategy.linkInLoginPage(page)
      await page.waitForSelector(chatList, { visible: true, timeout: 300000, signal })
    }
    await super.inject()
    this.#localStarted = true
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
    let input = await page.waitForSelector(phoneInput, { ...options, visible: true })
    let prefix = await input.evaluate(field => /^\+(\d{1,3})\s*$/.exec(field.value)?.[1])
    if (!prefix || !phoneNumber.startsWith(prefix)) {
      prefix = await selectWhatsAppCountry(page, phoneNumber, options)
      input = await page.waitForSelector(phoneInput, { ...options, visible: true })
    }
    await input.focus()
    await input.press('End')
    await input.type(phoneNumber.slice(prefix.length))
    const exactNumber = await input.evaluate(field => field.value.replace(/\D/g, ''))
    if (exactNumber !== phoneNumber) throw Error('Vérifie le format international du numéro WhatsApp indiqué.')

    this.signal.throwIfAborted()
    await page.locator(() => [...document.querySelectorAll('button, [role="button"]')].find(button => {
      const rect = button.getBoundingClientRect()
      return /^(Suivant|Next|Continue)$/i.test(button.innerText.trim()) && rect.width > 1 && rect.height > 1 &&
        getComputedStyle(button).visibility === 'visible' && !button.disabled && button.getAttribute('aria-disabled') !== 'true'
    })).setTimeout(options.timeout).click({ signal: this.signal })

    const settings = { local: this.local, phoneInput, finalCheck: false }
    let result
    try {
      const handle = await page.waitForFunction(readLinkResult, { ...options, timeout: 45000 }, settings)
      result = await handle.jsonValue()
    } catch (error) {
      if (error.name !== 'TimeoutError') throw error
      result = await page.evaluate(readLinkResult, { ...settings, finalCheck: true })
    }
    const inconclusive = ['noCode', 'stillOnNumber', 'unknown'].includes(result.state)
    if (this.local && inconclusive) {
      console.log('Aucun code confirmé. Vérifie la fenêtre WhatsApp Web ouverte sur ce PC.')
      // Une correction manuelle dans Chrome peut encore faire apparaître le code pendant la liaison.
      const handle = await page.waitForFunction(readLinkResult, { timeout: 0, signal: this.signal }, settings)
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
    if (result.state !== 'accepted') throw Error(messages[result.state])
    this.client.emit('code', result.code)
  }

  async onAuthenticationNeeded() {
    await this.linkInLoginPage(this.client.pupPage)
    // Reprendre l’injection normale sur la prochaine navigation, après la liaison.
    throw phoneLoginStarted
  }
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
    label: 'Autorise la liaison de ton compte à la session WhatsApp Web du bot sur le PC qui héberge le projet.',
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
    output.write('Numéro du groupe : ')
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

export async function selectWhatsAppGroup(session, groupId, ask, signal) {
  if (isGroupId(groupId)) {
    const group = await session.getChatById(groupId).catch(() => null)
    if (group?.isGroup) return group
  }
  const groups = (await session.getChats()).filter(chat => chat.isGroup && isGroupId(chat.id._serialized))
  if (groups.length === 0) throw Error('Aucun groupe WhatsApp disponible sur ce compte.')
  const names = groups.map(group => group.name)
  const options = names.map((name, index) => names.includes(name, index + 1) || names.indexOf(name) !== index
    ? name + ' (' + groups[index].id._serialized + ')'
    : name)
  const index = await ask({
    label: 'Quel groupe veux-tu écouter ?', options, required: true, selected: [], returnIndex: true
  }, 'WhatsApp connecté', signal)
  return groups[index]
}
