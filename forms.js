import { basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { assertDocument, documentFor, documentSlots, pdfCandidates } from './documents.js'
import { matchExchangeField } from './exchange-fields.js'
import { cleanLabel, engagementOption, findProfileField, formatAnswer, fullNameOrder, isEngagementField, isExcludedLabel, normalizeLabel, pastDestination } from './label-match.js'
import { matchRankedDestination, rankedCountryIsUsed, rankedDestinationIndex, sameChoice } from './ranked-destinations.js'
import { normalizeRegions, regions } from './regions.js'

export class LocalFormError extends Error {}
export class LocalFormAnswerError extends LocalFormError {}
class AnswerNotRetainedError extends LocalFormAnswerError {}

const formSelector = 'form[action*="/formResponse"]'
const textSelector = 'textarea, input:not([type]), input[type=text], input[type=email], input[type=number], input[type=tel]'
const formIdentity = url => /^https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?([^/]+)\/(?:viewform|formResponse)(?:[/?#]|$)/.exec(url)?.[1]
const responseUrl = url => (formIdentity(url) && /\/viewform\/?(?:[?#]|$)/.test(url)) || /^https:\/\/forms\.gle\/[^/?#]+\/?(?:[?#]|$)/.test(url)

export async function formOpenState(page) {
  const url = new URL(page.url())
  if (url.hostname === 'accounts.google.com') {
    return { status: 'unknown', error: 'Connecte-toi à Google dans Chrome.' }
  }
  if (url.protocol === 'chrome-error:') {
    return { status: 'unknown', error: 'Chrome n’a pas pu charger le formulaire.' }
  }
  return page.evaluate((selector, path) => {
    if (document.querySelector(selector)) return { status: 'open' }
    const body = (document.body?.innerText ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]+/g, ' ')
    if (path.includes('/closedform') || /\bn accepte (?:actuellement )?(?:plus|pas) (?:(?:de|les) )?reponses\b|\bno longer accept(?:ing|s)? responses\b|\bnot (?:currently )?accepting responses\b/.test(body)) {
      return { status: 'closed' }
    }
    return { status: 'unknown', error: 'La page ouverte ne contient pas le formulaire de réponse.' }
  }, formSelector, url.pathname.toLowerCase())
}

function inspect() {
  const form = document.querySelector('form[action*="/formResponse"]')
  if (!form) return { error: 'Le formulaire Google est inaccessible.' }
  const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden' && !element.closest('[hidden], [aria-hidden="true"]')
  const value = element => element.dataset.value ?? element.dataset.answerValue ?? element.getAttribute('aria-label') ?? element.innerText.trim()
  const questions = [...form.querySelectorAll('[role=listitem]')].map((item, index) => ({ item, index })).filter(({ item }) => visible(item) && item.getBoundingClientRect().height > 0).flatMap(({ item: listitem, index }) => { // Google garde l'e-mail des pages précédentes dans un bloc de hauteur nulle
    // Grille Google : une question par ligne (« Titre — 1er choix »), chacune avec ses seules colonnes.
    const rows = [...listitem.querySelectorAll('[role=radiogroup], [role=group]')].filter(row => visible(row) && row.getAttribute('aria-label'))
    return (rows.length > 1 ? rows.map((row, position) => ({ item:row, row, index:index + '_' + position })) : [{ item:listitem, index }]).map(({ item, row, index }) => {
    const token = item.dataset.finemchiQuestion ??= crypto.randomUUID()
    const heading = listitem.querySelector('[role=heading], legend')?.innerText ?? ''
    const input = item.querySelector('textarea, input:not([type=hidden])')
    const title = (heading || input?.getAttribute('aria-label') || '').replace(/\s*\*\s*$/, '').trim()
    const label = row ? title + ' — ' + row.getAttribute('aria-label').trim() : title
    const description = listitem.querySelector('[data-description], .z12JJ, .gubaDc')?.innerText.trim() ?? ''
    const required = row ? row.getAttribute('aria-required') === 'true' || heading.includes('*') : heading.includes('*') || item.querySelector('[aria-required=true], [required]') !== null
    const file = !!item.querySelector('input[type=file], [data-upload], [aria-label*="Add file"], [aria-label*="Ajouter un fichier"]') || /^(add file|ajouter un fichier|upload file|importer un fichier)$/i.test(item.querySelector('[role=button], button')?.innerText.trim() ?? '')
    const list = item.querySelector('[role=listbox]')
    const selector = list ? '[role=option]' : item.querySelector('[role=radio]') ? '[role=radio]' : '[role=checkbox]'
    const popup = list?.getAttribute('aria-controls') ? document.getElementById(list.getAttribute('aria-controls')) : null
    const choices = (list?.getAttribute('aria-controls') ? [...(popup?.querySelectorAll('[role=option]') ?? [])] : [...item.querySelectorAll(selector)])
      .filter(element => element.getAttribute('aria-disabled') !== 'true')
    const placeholder = option => /^(choose|select|choisir|choisissez|selectionner|selectionnez)(?: une reponse| an option)?$/.test(String(option).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase())
    const validChoice = element => {
      const option = value(element)
      return option && option !== '__other_option__' && !(list && placeholder(option))
    }
    // Une option écrite deux fois par l'auteur du formulaire (« Espagne, Espagne ») compte une seule fois.
    const options = [...new Set(choices.filter(validChoice).map(value))]
    const text = item.querySelector('textarea, input:not([type]), input[type=text], input[type=email], input[type=number], input[type=tel]')
    const hour = [...item.querySelectorAll('input')].find(input => /^(hour|heure|ساعة|الساعة)$/i.test(input.getAttribute('aria-label') ?? ''))
    const minute = [...item.querySelectorAll('input')].find(input => /^(minutes?|دقيقة|الدقيقة)$/i.test(input.getAttribute('aria-label') ?? ''))
    const time = item.querySelector('input[type=time]') ?? (hour && minute ? hour : null)
    const date = item.querySelector('input[type=date]')
    const pad = number => String(number).padStart(2, '0')
    const timeValue = item.querySelector('input[type=time]')?.value || (hour?.value && minute?.value ? pad(hour.value) + ':' + pad(minute.value) : '')
    const kind = file ? 'file' : list || options.length ? 'choice' : time ? 'time' : date ? 'date' : text ? 'text' : 'unsupported'
    const selectedChoices = [...new Set(choices.filter(element => validChoice(element) && (element.getAttribute('aria-checked') === 'true' || element.getAttribute('aria-selected') === 'true')).map(value))]
    const displayed = list?.dataset.value ?? list?.dataset.answerValue ?? list?.getAttribute('aria-valuetext')
    const selected = kind === 'text' ? (text.value ? [text.value] : []) :
      kind === 'date' ? (date.value ? [date.value] : []) :
      kind === 'time' ? (timeValue ? [timeValue] : []) :
      kind === 'file' ? [item, ...item.querySelectorAll('[data-uploaded-file], [data-file-name], [title], [aria-label]')].map(element =>
        element.getAttribute('data-file-name') || element.getAttribute('data-uploaded-file') || element.getAttribute('title') || element.getAttribute('aria-label')).filter(name => /\.(?:pdf|png|jpe?g)$/i.test(name ?? ''))
        .concat([...item.querySelectorAll('input[type=file]')].flatMap(input => [...input.files].map(file => file.name)))
        .concat(item.innerText.split(/\n+/).map(line => line.trim()).filter(line => /^[^\n]+\.(?:pdf|png|jpe?g)$/i.test(line))) :
      selectedChoices.length ? selectedChoices : displayed && !placeholder(displayed) ? [displayed] : []
    // Google écrit les formats permis sous la question fichier (« fichier compatible : PDF, image ») ; sans ce texte, tout est permis.
    const accepted = kind === 'file' ? /(?:compatibles?|supported|types? de fichiers?|file types?)[^:：\n]*[:：]\s*([^\n]+)/i.exec(listitem.innerText)?.[1] : undefined
    const formats = accepted ? ['pdf', 'image'].filter(format => (format === 'pdf' ? /\bpdf\b/i : /\b(?:images?|png|jpe?g)\b/i).test(accepted)) : null
    return { token, index, label, description, required, kind, options, selected, formats, dropdown: !!list, dropdownOpen: list?.getAttribute('aria-expanded') === 'true', checkbox: kind === 'choice' && selector === '[role=checkbox]', email: text?.name === 'emailAddress' || text?.type === 'email' }
  })
  })
  const buttons = [...form.querySelectorAll('button, [role=button]')].filter(button => visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true')
  form.querySelectorAll('[data-finemchi-role]').forEach(element => delete element.dataset.finemchiRole)
  const label = button => (button.innerText.trim() || button.getAttribute('aria-label') || '').trim()
  // Structure d'abord (jsname Google, type=submit), puis libellés fr/en/ar. Un bouton inconnu n'est jamais cliqué : il compte comme « envoyer » (arrêt).
  const navigation = buttons.filter(button => !button.closest('[role=listitem]'))
  const known = button => /^(back|retour|précédent|precedent|previous|السابق|clear form|effacer le formulaire|مسح النموذج)$/i.test(label(button))
  const next = navigation.find(button => button.getAttribute('jsname') === 'OCpkoe' || /^(next|suivant|continuer|continue|التالي)$/i.test(label(button)))
  const explicit = navigation.find(button => button !== next && (button.getAttribute('jsname') === 'M2UYVd' || button.type === 'submit' || /^(submit|envoyer|إرسال|ارسال)$/i.test(label(button))))
  const guessed = explicit || next ? undefined : navigation.find(button => !known(button) && label(button))
  const submit = explicit ?? guessed
  if (next) next.dataset.finemchiRole = 'next'
  const title = document.querySelector('h1, [role=heading][aria-level="1"]')?.innerText.trim() ?? ''
  const sectionTitle = [...form.querySelectorAll('h2, h3, [role=heading][aria-level="2"], [role=heading][aria-level="3"]')].find(element => visible(element) && !element.closest('[role=listitem]') && element.innerText.trim() !== title)?.innerText.trim().slice(0, 200) ?? ''
  return { title, sectionTitle, action:form.action, questions, next: !!next, submit: !!submit, unknownButton: !!guessed, signature: questions.map(question => question.label).join('\u241f') }
}

async function settledState(page) {
  const start = Date.now()
  let state = await page.evaluate(inspect)
  let stable = false
  while (Date.now() - start < 4000) {
    await delay(250)
    const next = await page.evaluate(inspect)
    stable = JSON.stringify(next) === JSON.stringify(state)
    state = next
    // Deux lectures identiques peuvent précéder le rendu différé d’un bloc ou de ses options.
    if (stable && Date.now() - start >= 750 && !state.error &&
        !state.questions.some(question => question.required && question.kind === 'unsupported')) return state
  }
  if (stable) return state
  throw new LocalFormError('Le formulaire Google est toujours en cours de chargement.')
}

async function clickElement(handle) {
  await handle.evaluate(element => element.scrollIntoView({ block:'center' }))
  const deadline = Date.now() + 3000
  let previous
  while (Date.now() < deadline) {
    const box = await handle.evaluate(element => {
      const { x, y, width, height } = element.getBoundingClientRect()
      return width > 0 && height > 0 ? [x, y, width, height].join(',') : null
    })
    if (box && box === previous) {
      try {
        await handle.click()
        return
      } catch (error) {
        if (!/not clickable|zero (?:size|area)/i.test(error.message)) throw error
        await delay(100)
        break
      }
    }
    previous = box
    await delay(60)
  }
  await handle.evaluate(element => {
    if (!element.isConnected || element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') return
    const event = { bubbles:true, cancelable:true, composed:true, button:0 }
    for (const [phase, buttons] of [['down', 1], ['up', 0]]) {
      element.dispatchEvent(new PointerEvent('pointer' + phase, { ...event, buttons, pointerType:'mouse', pointerId:1, isPrimary:true }))
      element.dispatchEvent(new MouseEvent('mouse' + phase, { ...event, buttons }))
    }
    element.click()
  })
}

// La liste porte-t-elle déjà ce choix ? (fermée, sauf si open vaut true)
function listChoice(root, expected, open = false) {
  const list = root.querySelector('[role=listbox]')
  if (!list || (list.getAttribute('aria-expanded') === 'true') !== open) return false
  if (list.dataset.value === expected || list.dataset.answerValue === expected) return true
  const selected = [...root.querySelectorAll('[role=option][aria-selected="true"]')].map(option =>
    option.dataset.value ?? option.dataset.answerValue ?? option.getAttribute('aria-label') ?? option.innerText.trim())
  return selected.length === 1 && selected[0] === expected
}

// Un onglet caché (fenêtre réduite) n'est plus dessiné : Google Forms ignore alors les clics.
async function ensureVisible(page) {
  if (await page.evaluate(() => document.visibilityState) === 'visible') return
  try {
    const session = await page.createCDPSession()
    const { windowId } = await session.send('Browser.getWindowForTarget')
    const { bounds } = await session.send('Browser.getWindowBounds', { windowId })
    if (bounds.windowState === 'minimized') await session.send('Browser.setWindowBounds', { windowId, bounds:{ windowState:'normal' } })
    await session.detach()
  } catch {}
  await page.bringToFront()
  await delay(500)
  if (await page.evaluate(() => document.visibilityState) !== 'visible') {
    throw new LocalFormAnswerError('Chrome est réduit ou caché : affiche la fenêtre du formulaire, puis reprends.')
  }
}

async function questionItem(page, question) {
  const changed = 'La question a changé pendant la préparation : ' + question.label
  if (!/^[a-f\d-]{36}$/i.test(question.token)) throw new LocalFormError(changed)
  const items = await page.$$(`${formSelector} [data-finemchi-question="${question.token}"]`)
  const [item] = items
  if (items.length !== 1 || !await item.evaluate((root, expected) => {
    // Une ligne de grille porte son propre repère : son libellé est « Titre — ligne ».
    const row = root.matches('[role=radiogroup], [role=group]') ? root.getAttribute('aria-label').trim() : null
    const heading = (row ? root.closest('[role=listitem]') : root).querySelector('[role=heading], legend')?.innerText ?? ''
    const input = root.querySelector('textarea, input:not([type=hidden])')
    const title = (heading || input?.getAttribute('aria-label') || '').replace(/\s*\*\s*$/, '').trim()
    const label = row ? title + ' — ' + row : title
    return root.isConnected && root.getBoundingClientRect().height > 0 && !root.closest('[hidden], [aria-hidden="true"]') && label === expected
  }, question.label)) throw new LocalFormError(changed)
  return item
}

// Valeur normalisée (date AAAA-MM-JJ, heure HH:MM) ou null si illisible.
function canon(question, value) {
  const text = String(value ?? '').trim()
  if (question.kind === 'date') {
    const parts = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)?.slice(1) ?? /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text)?.slice(1).reverse()
    if (!parts) return null
    const [year, month, day] = parts.map(Number)
    const date = new Date(Date.UTC(year, month - 1, day))
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
      ? [year, month, day].map((number, index) => String(number).padStart(index ? 2 : 4, '0')).join('-') : null
  }
  const parts = /^(\d{1,2})[:hH](\d{2})$/.exec(text)
  return parts && Number(parts[1]) < 24 && Number(parts[2]) < 60 ? parts[1].padStart(2, '0') + ':' + parts[2] : null
}

function memberStatus(value) {
  const status = /^(nouveau|nouvel|new|ancien|old)(?: (?:membre|adherent|member))?$/.exec(cleanLabel(value))?.[1]
  if (!status) return null
  return status === 'ancien' || status === 'old' ? 'ancien' : 'nouveau'
}

function matchSaved(question, profile, onAmbiguous) {
  const fields = profile.fields ?? []
  const order = question.kind === 'text' && fullNameOrder(question.label)
  if (order) {
    if (isExcludedLabel(question.label)) return null
    const names = order.map(label => String(findProfileField({ label }, fields)?.value ?? '').trim())
    return names.every(Boolean) ? formatAnswer(question, names.join(' ')) : null
  }
  const label = cleanLabel(question.label)
  const field = findProfileField(question, fields)
  const values = field ? (field.ranked?.length ? field.ranked : [field.value]).filter(Boolean) : []
  if (question.email && !values.length && !isExcludedLabel(question.label)) {
    const email = fields.find(field => field.labels?.some(alias => /^(email|e mail|adresse e mail|courriel|adresse electronique)$/.test(cleanLabel(alias))))
    if (email?.value) values.push(email.value)
  }
  if ((profile.destinations?.length || profile.destination) && !pastDestination.test(normalizeLabel(question.label)) &&
      /^(pays|destination|pays de destination|destination souhaitee|pays souhaite|choix du pays|country)$/.test(label)) {
    const countries = profile.destination?.countries ?? []
    const continents = profile.destination?.continents ?? []
    const preferred = (profile.destinations ?? []).map(name => [name]).concat(countries.map(code => {
      try { return [code, new Intl.DisplayNames(['fr'], { type:'region' }).of(code), new Intl.DisplayNames(['en'], { type:'region' }).of(code)] } catch { return [code] }
    }), continents.map(name => [name]))
    if (question.kind === 'text') return preferred[0]?.[0] ?? null
    for (const names of preferred) {
      const matches = question.options.filter(option => names.some(name => sameChoice(option, name)))
      if (matches.length > 1) onAmbiguous()
      if (matches.length) return matches.length === 1 ? matches[0] : null
    }
    return null
  }
  const statusLabel = /^(?:vous etes|statut de membre|type de membre|statut|membre)$/
  const statusQuestion = statusLabel.test(label)
  const statusField = statusQuestion && field?.labels?.some(alias => statusLabel.test(cleanLabel(alias)))
  if (question.kind === 'text') return formatAnswer(question, values[0] ?? null)
  if (question.kind === 'date' || question.kind === 'time') return canon(question, values[0])
  if (question.kind === 'choice' && values.length && isEngagementField(field) && question.options.length === 1 && engagementOption(question.options[0])) return question.options[0]
  if (question.checkbox) {
    const parts = values.flatMap(value => String(value).split(/\s*[;|]\s*/)).filter(Boolean)
    const matches = parts.map(part => question.options.filter(option => sameChoice(option, part)))
    if (matches.some(options => options.length > 1)) { onAmbiguous(); return null }
    const picked = matches.flat()
    if (picked.length > 1 && picked.length === parts.length && new Set(picked).size === picked.length) return picked
  }
  for (const value of values) {
    const status = statusField && memberStatus(value)
    const matches = question.options.filter(option => sameChoice(option, value) || (status && memberStatus(option) === status))
    if (matches.length > 1) onAmbiguous()
    if (matches.length) return matches.length === 1 ? matches[0] : null
  }
  return null
}

// Case Google « Record <adresse> as the email… » : hors des questions, mais obligatoire pour passer « Suivant ».
async function recordEmail(page) {
  for (const box of await page.$$('form[action*="/formResponse"] [role=checkbox][aria-checked=false]')) {
    if (await box.evaluate(element => !element.closest('[role=listitem]') && /@/.test(element.getAttribute('aria-label') ?? '') && element.getClientRects().length > 0)) await clickElement(box)
  }
}

async function inspectPage(page, state, resume) {
  if (state.error) return state
  for (const question of state.questions.filter(question => question.dropdown && !question.options.length && (!resume || !question.selected.length))) {
    const item = await questionItem(page, question)
    const list = await item.$('[role=listbox]')
    if (!list) continue
    const open = await list.evaluate(element => element.getAttribute('aria-expanded') === 'true')
    if (!open) await clickElement(list)
    await page.waitForFunction(root => {
      const list = root.querySelector('[role=listbox]')
      const popup = list?.getAttribute('aria-controls') ? document.getElementById(list.getAttribute('aria-controls')) : null
      const options = list?.getAttribute('aria-controls') ? popup?.querySelectorAll('[role=option]') ?? [] : root.querySelectorAll('[role=option]')
      return [...options].some(option => option.getAttribute('aria-disabled') !== 'true' && (option.dataset.value || option.dataset.answerValue))
    }, { timeout:3000 }, item).catch(() => {})
    const opened = await page.evaluate(inspect)
    const options = opened.questions?.find(current => current.token === question.token && current.label === question.label)?.options ?? []
    question.options = options
    question.kind = options.length ? 'choice' : question.kind
    if (!open) await clickElement(list).catch(() => {})
  }
  return state
}

async function answerQuestion(page, question, answer, pdfDirectory) {
  const item = await questionItem(page, question)
  if (question.kind === 'text') {
    await item.$eval(textSelector, (input, value) => {
      input.focus()
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles:true }))
      input.dispatchEvent(new Event('change', { bubbles:true }))
      input.blur()
    }, answer ?? '')
  } else if (question.kind === 'date' || question.kind === 'time') {
    const value = answer == null ? '' : canon(question, answer)
    if (value === null) throw new LocalFormAnswerError('Valeur illisible (' + (question.kind === 'date' ? 'AAAA-MM-JJ ou JJ/MM/AAAA' : 'HH:MM') + ') : ' + question.label)
    await item.evaluate((root, kind, value) => {
      const set = (input, text) => {
        input.focus()
        input.value = text
        input.dispatchEvent(new Event('input', { bubbles:true }))
        input.dispatchEvent(new Event('change', { bubbles:true }))
        input.blur()
      }
      const single = root.querySelector(kind === 'date' ? 'input[type=date]' : 'input[type=time]')
      if (single) return set(single, value)
      const inputs = [...root.querySelectorAll('input')]
      set(inputs.find(input => /^(hour|heure|ساعة|الساعة)$/i.test(input.getAttribute('aria-label') ?? '')), value.slice(0, 2))
      set(inputs.find(input => /^(minutes?|دقيقة|الدقيقة)$/i.test(input.getAttribute('aria-label') ?? '')), value.slice(3))
    }, question.kind, value)
  } else if (question.kind === 'choice') {
    const values = answer == null ? [] : [].concat(answer)
    if (values.some(value => !question.options.includes(value))) throw new LocalFormAnswerError('Choix indisponible : ' + question.label)
    if (question.checkbox) {
      for (const checkbox of await item.$$('[role=checkbox]')) {
        const toggle = await checkbox.evaluate((element, values) => {
          const value = element.dataset.value ?? element.dataset.answerValue ?? element.getAttribute('aria-label') ?? element.innerText.trim()
          return element.getAttribute('aria-disabled') !== 'true' &&
            (element.getAttribute('aria-checked') === 'true') !== values.includes(value)
        }, values)
        if (toggle) await clickElement(checkbox)
      }
      return
    }
    const listbox = question.dropdown && await item.$('[role=listbox]')
    if (answer == null) {
      const cleared = await item.evaluate(root => {
        const controls = [...root.querySelectorAll('button, [role=button]')].filter(element =>
          !element.matches(':disabled, [aria-disabled=true]') && element.getClientRects().length &&
          /^(clear (selection|answer)|effacer (la sélection|la réponse))$/i.test((element.getAttribute('aria-label') || element.innerText).trim()))
        if (controls.length !== 1) return false
        controls[0].addEventListener('click', event => event.preventDefault(), { once:true })
        controls[0].click()
        return true
      })
      if (cleared) return
      if (!listbox) throw new LocalFormAnswerError('Efface la réponse du brouillon dans Chrome : ' + question.label)
    }
    // Recliquer l'option déjà retenue laisse la liste Google ouverte : on la garde telle quelle.
    if (listbox && values.length === 1 && await item.evaluate(listChoice, values[0])) return
    await ensureVisible(page)
    // Un clic pendant la fermeture de la liste précédente peut être ignoré : on vérifie l'ouverture, 3 essais.
    for (let attempt = 0; listbox && attempt < 3; attempt++) {
      const expanded = await listbox.evaluate(element => element.getAttribute('aria-expanded'))
      if (expanded === 'true' || (attempt && expanded !== 'false')) break
      await clickElement(listbox)
      if (expanded === 'false') await page.waitForFunction(element => element.getAttribute('aria-expanded') === 'true', { timeout:1000 }, listbox).catch(() => {})
    }
    const started = Date.now()
    const handle = await page.waitForFunction((root, expected, started) => {
      const list = root.querySelector('[role=listbox]')
      const popup = list?.getAttribute('aria-controls') ? document.getElementById(list.getAttribute('aria-controls')) : null
      const options = list?.getAttribute('aria-controls') ? [...(popup?.querySelectorAll('[role=option]') ?? [])] : root.querySelectorAll('[role=option], [role=radio]')
      const matches = [...options].filter(element => {
        const value = element.dataset.value ?? element.dataset.answerValue ?? element.getAttribute('aria-label') ?? element.innerText.trim()
        const placeholder = /^(choose|select|choisir|choisissez|selectionner|selectionnez)(?: une reponse| an option)?$/
        return element.getAttribute('aria-disabled') !== 'true' && (expected === null
          ? !value || placeholder.test(value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()) : value === expected)
      })
      // Google remplace les options à l'ouverture : on attend la liste ouverte et l'option affichée ;
      // une option sans hauteur n'est retenue qu'après 600 ms (le clic de secours s'en charge).
      // Options identiques : la première suffit.
      return list?.getAttribute('aria-expanded') !== 'false' && matches.length && matches[0].getClientRects().length &&
        (matches[0].getBoundingClientRect().height > 0 || Date.now() - started > 600) && matches[0]
    }, { timeout:3000 }, item, values[0] ?? null, started).catch(async error => {
      if (error.name !== 'TimeoutError') throw error
      if (listbox && await listbox.evaluate(element => element.getAttribute('aria-expanded') === 'true')) await clickElement(listbox)
      throw new LocalFormAnswerError((answer == null ? 'Efface la réponse du brouillon dans Chrome : ' : 'Choix indisponible : ') + question.label)
    })
    try {
      await clickElement(handle.asElement())
    } finally { await handle.dispose() }
    if (listbox && values.length === 1) {
      await delay(300)
      if (await listbox.evaluate(element => element.getAttribute('aria-expanded') === 'true') && await item.evaluate(listChoice, values[0], true)) {
        await page.keyboard.press('Escape')
      }
    }
  } else if (question.kind === 'file') {
    if (answer != null) await assertDocument(answer, pdfDirectory).catch(error => { throw new LocalFormAnswerError(error.message) })
    if (question.selected.length) {
      await item.evaluate(root => {
        const input = root.querySelector('input[type=file]')
        if (input?.files.length) {
          input.value = ''
          input.dispatchEvent(new Event('change', { bubbles:true }))
        }
        const controls = [...root.querySelectorAll('button, [role=button]')].filter(element =>
          !element.matches(':disabled, [aria-disabled=true]') && element.getClientRects().length &&
          /^(remove|supprimer|retirer)(?:\s|$)/i.test(element.getAttribute('aria-label') || element.innerText.trim()))
        for (const remove of controls) {
          if (!remove.isConnected) continue
          remove.addEventListener('click', event => event.preventDefault(), { once:true })
          remove.click()
        }
      })
      const current = (await page.evaluate(inspect)).questions?.find(item => item.token === question.token)
      if (!current) throw new LocalFormError('La question a changé après la saisie : ' + question.label)
      if (current.selected.length) throw new LocalFormAnswerError('Google Forms n’a pas retiré le PDF : ' + question.label)
    }
    if (answer != null) await uploadPdf(page, item, answer)
  }
}

async function uploadPdf(page, item, path) {
  let input = await item.$('input[type=file]')
  let pickerFrame
  if (!input) {
    const button = await item.evaluateHandle(root => [...root.querySelectorAll('button, [role=button]')].find(element =>
      element.hasAttribute('data-upload') || /^(add file|ajouter un fichier|upload file|importer un fichier)$/i.test(element.innerText.trim()) ||
      /^(add file|ajouter un fichier)$/i.test(element.getAttribute('aria-label') ?? '')))
    try {
      if (!button.asElement()) throw new LocalFormError('Impossible d’ouvrir le sélecteur de fichier Google.')
      await clickElement(button.asElement())
    } finally { await button.dispose() }
    const deadline = Date.now() + 5000
    while (!input && Date.now() < deadline) {
      for (const frame of page.frames()) {
        if (!/^https:\/\/(?:docs|drive)\.google\.com\/picker(?:[/?#]|$)/.test(frame.url())) continue
        // Le sélecteur fermé d'une autre question peut rester dans la page : seul celui affiché reçoit le PDF.
        const element = await frame.frameElement().catch(() => null)
        const shown = await element?.evaluate(element => element.getClientRects().length > 0).catch(() => false)
        await element?.dispose()
        if (!shown) continue
        input = await frame.$('input[type=file]:not([webkitdirectory])')
        if (input) { pickerFrame = frame; break }
        const tab = await frame.evaluateHandle(() => [...document.querySelectorAll('[role=tab], button')].find(element => /^(upload|importer|téléverser)$/i.test(element.innerText.trim())))
          .catch(() => null)
        try {
          if (tab?.asElement()) await clickElement(tab.asElement()).catch(() => {})
        } finally { await tab?.dispose() }
      }
      if (!input) await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  if (!input) throw new LocalFormError('Le sélecteur Google ne propose pas de dépôt de fichier local.')
  // Le sélecteur Google ignore un fichier posé sur son champ ou choisi par la boîte de dialogue :
  // on le glisse-dépose sur sa zone « Browse or drag a file », comme à la souris.
  // Le dépôt se fait au-dessus du bouton (le nuage), une fois la fenêtre prête ; 3 essais tant que Google n'affiche pas le fichier.
  const zone = async () => pickerFrame.evaluate(() => {
    const browse = [...document.querySelectorAll('button, [role=button]')].find(element => /^(browse|parcourir)$/i.test(element.innerText.trim()) && element.getClientRects().length)
    const box = browse?.getBoundingClientRect()
    return box && { x:box.x + box.width / 2, y:box.y - 60 }
  }).catch(() => null)
  if (pickerFrame && await zone()) {
    const session = await page.createCDPSession()
    try {
      for (let attempt = 0; attempt < 3 && !await item.evaluate((root, name) => root.innerText.includes(name), basename(path)); attempt++) {
        await delay(1500)
        const point = await zone()
        if (!point) break
        const frame = await pickerFrame.frameElement()
        const offset = await frame.evaluate(element => { const box = element.getBoundingClientRect(); return { x:box.x, y:box.y } })
        await frame.dispose()
        const data = { items:[], files:[path], dragOperationsMask:1 }
        for (const type of ['dragEnter', 'dragOver', 'drop']) {
          await session.send('Input.dispatchDragEvent', { type, x:offset.x + point.x, y:offset.y + point.y, data })
          await delay(300)
        }
        await item.evaluate((root, name) => new Promise(resolve => {
          const end = Date.now() + 4000
          const check = () => root.innerText.includes(name) || Date.now() > end ? resolve() : setTimeout(check, 200)
          check()
        }), basename(path))
      }
    } finally { await session.detach().catch(() => {}) }
  } else await input.uploadFile(path)
  const filename = basename(path)
  if (pickerFrame) {
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      if (await item.evaluate((root, name) => root.innerText.includes(name), filename)) break
      // L'onglet « Importer » porte le même nom que le bouton de validation : on l'exclut.
      const button = await pickerFrame.evaluateHandle(() => [...document.querySelectorAll('button:not([role=tab]), [role=button]')].find(element =>
        /^(upload|importer|téléverser|select|sélectionner|insérer)$/i.test(element.innerText.trim()) &&
        element.getAttribute('aria-disabled') !== 'true' && element.getClientRects().length))
      try {
        if (button.asElement()) { await clickElement(button.asElement()); break }
      } finally { await button.dispose() }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  await page.waitForFunction((root, name) => {
    const input = root.querySelector('input[type=file]')
    return root.innerText.includes(name) || [...(input?.files ?? [])].some(file => file.name === name)
  }, { timeout:8000 }, item, filename).catch(error => {
    if (error.name !== 'TimeoutError') throw error
    throw new LocalFormAnswerError('Google Forms ne confirme pas la pièce jointe « ' + filename + ' ».')
  })
}

function expectedSelection(question, answer) {
  return answer == null ? [] : question.kind === 'file' ? [basename(answer)] :
    question.kind === 'date' || question.kind === 'time' ? [canon(question, answer)] : [].concat(answer)
}

function selectionMatches(question, expected) {
  const selected = question.kind === 'file' ? [...new Set(question.selected)] : question.selected
  return !(question.dropdownOpen && expected.length) && selected.length === expected.length && expected.every(value => selected.includes(value))
}

async function verify(page, question, answer) {
  const expected = expectedSelection(question, answer)
  const deadline = Date.now() + 3000
  let matched
  for (;;) {
    const current = await page.evaluate(inspect)
    const after = current.questions?.find(item => item.token === question.token && item.label === question.label && item.kind === question.kind)
    if (!after) throw new LocalFormError('La question a changé après la saisie : ' + question.label)
    matched = selectionMatches(after, expected)
    if (matched || Date.now() >= deadline) break
    await delay(Math.min(150, deadline - Date.now()))
  }
  const item = await questionItem(page, question)
  if (!matched) {
    // Grille limitée à une réponse par colonne : Google refuse un choix déjà coché sur une autre ligne.
    if (question.kind === 'choice' && await item.evaluate((root, values) => root.matches('[role=radiogroup], [role=group]') &&
      [...root.closest('[role=listitem]').querySelectorAll('[role=radiogroup], [role=group]')].some(row => row !== root &&
        [...row.querySelectorAll('[aria-checked=true]')].some(choice => values.includes(choice.dataset.value))), expected)) {
      throw new LocalFormAnswerError(`« ${expected.join(', ')} » est déjà choisi sur une autre ligne : cette grille n’accepte qu’une réponse par colonne (${question.label}).`)
    }
    const message = (question.dropdown && answer != null ? 'Google Forms n’a pas retenu le choix pour cette liste : ' :
      'Google Forms n’a pas retenu la réponse : ') + question.label
    if (question.kind === 'file') throw new LocalFormAnswerError(message)
    throw new AnswerNotRetainedError(message)
  }
  if (answer != null || !question.required) {
    const invalid = '[aria-invalid=true], input:invalid, textarea:invalid'
    const valid = await page.waitForFunction((root, selector) => !root.querySelector(selector), { polling:150, timeout:3000 }, item, invalid)
      .catch(error => {
        if (error.name !== 'TimeoutError') throw error
        throw new LocalFormAnswerError('Google Forms signale une réponse invalide : ' + question.label)
      })
    await valid.dispose()
  }
}

// Google place tout le formulaire (pages suivantes comprises) dans FB_PUBLIC_LOAD_DATA_ dès l'ouverture : [id, libellé, description, type, [[id, options, obligatoire]]].
const blockKinds = { 0:'text', 1:'text', 2:'choice', 3:'choice', 4:'choice', 5:'choice', 9:'date', 10:'time', 13:'file' }
export function formBlockQuestions(items) {
  if (!Array.isArray(items)) return []
  return items.flatMap(item => {
    const kind = Array.isArray(item) ? blockKinds[item[3]] : undefined
    const field = Array.isArray(item?.[4]?.[0]) ? item[4][0] : null
    if (!kind || !field || typeof item[1] !== 'string' || !item[1].trim()) return []
    // L'option « Autre » a un libellé vide : elle n'est jamais proposée à l'IA.
    const options = [...new Set((Array.isArray(field[1]) ? field[1] : []).map(option => Array.isArray(option) ? option[0] : null).filter(option => typeof option === 'string' && option.trim()))]
    if (kind === 'choice' && !options.length) return []
    return [{ label:item[1].trim(), kind, options:kind === 'choice' ? options : [], required:field[2] === 1, checkbox:item[3] === 4 }]
  })
}
const questionKey = question => [normalizeLabel(question.label), question.kind, ...question.options.map(normalizeLabel)].join('␟')

function aiContext(profile, availableDocuments, regionIds) {
  const vocabulary = new Map([
    ['nom', 'Nom'], ['prenom', 'Prénom'], ['email', 'Email'], ['e mail', 'Email'], ['telephone', 'Téléphone'], ['matricule', 'Matricule'],
    ['annee d etudes', 'Année d’études'], ['annee d etude', 'Année d’études'], ['annee universitaire', 'Année d’études'], ['type de programme', 'Type de programme'],
    ['statut de membre', 'Statut de membre'], ['ville', 'Ville'], ['comite local', 'Comité local'], ['universite', 'Université'], ['faculte', 'Faculté']
  ])
  // Toutes les valeurs de la fiche partent chez le fournisseur IA (accepté par le propriétaire) ; les noms de fichiers restent exclus.
  const fields = (profile.fields ?? []).flatMap((field, index) => {
    const label = field.labels?.map(alias => vocabulary.get(cleanLabel(alias))).find(Boolean) ?? field.labels?.find(alias => typeof alias === 'string' && alias.trim())
    const value = typeof field.value === 'string' ? field.value.trim() : ''
    return label && value ? [{ id:`f${index}`, label, value }] : []
  })
  const destinations = (profile.destinations ?? []).map(item => typeof item === 'string' ? item.trim() : '')
  const documents = documentSlots.flatMap(({ id, label }) => availableDocuments[id] ? [{ id, label }] : [])
  return { fields, documents, destinations, regions:regionIds.map(id => regions.find(region => region.id === id).label) }
}

export async function prepareLocalForm(page, job, profile, { ask, pdfDirectory, documents = {}, images = {}, signal, resume = false, opened = false, onOpened, onNextSection, onLog, ai } = {}) {
  const note = (kind, text) => { try { onLog?.(kind, text) } catch {} }
  const count = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`
  const shown = value => value == null ? '—' : [].concat(value).map(item => String(item)).join(', ').slice(0, 120)
  if (!responseUrl(job?.url)) throw new LocalFormError('Seul un lien de réponse Google Forms est accepté.')
  signal?.throwIfAborted()
  await page.bringToFront()
  await ensureVisible(page).catch(() => {})
  const requestedId = formIdentity(job.url)
  const skipNavigation = resume || opened
  if (!skipNavigation) await page.goto(job.url, { waitUntil:'domcontentloaded', timeout:20000 })
  const id = formIdentity(page.url())
  if (!id && (skipNavigation || /^https:\/\/accounts\.google\.com\//.test(page.url()))) {
    throw new LocalFormError('Termine la connexion ou la vérification Google dans Chrome, puis réessaie.')
  }
  if (!id || (requestedId && requestedId !== id)) throw new LocalFormError('Le formulaire ouvert ne correspond pas au lien reçu.')
  await onOpened?.(page.url())
  let section = 0
  const answers = []
  const inventedLabels = []
  const empty = []
  const given = new Map()
  const regionIds = normalizeRegions(profile.regions)
  const context = aiContext(profile, Object.fromEntries(documentSlots.map(({ id }) => [id, documents[id] ?? images[id] ?? null])), regionIds)
  async function readPage(settle = false) {
    signal?.throwIfAborted()
    const state = settle ? await settledState(page) : await page.evaluate(inspect)
    signal?.throwIfAborted()
    if (state.error) throw new LocalFormError(state.error)
    if (formIdentity(page.url()) !== id || formIdentity(state.action) !== id || !/\/formResponse(?:[/?#]|$)/.test(state.action)) {
      throw new LocalFormError('L’adresse d’envoi Google ne correspond pas au formulaire ouvert.')
    }
    return state
  }
  let state = await readPage(true)
  note('formulaire', `Ouvert : « ${state.title} »`)
  // Réponse IA en clair (valeur, option, document) pour l'audit : l'auditeur ne voit jamais d'identifiant.
  const plainAnswer = (question, decision) => {
    if (decision.action === 'field') { const field = context.fields.find(item => item.id === decision.fieldId); return field ? { answer:field.value, source:field.label } : null }
    if (decision.action === 'document') { const document = context.documents.find(item => item.id === decision.categoryId); return document ? { answer:document.label } : null }
    if (decision.optionIds?.length) { const picks = decision.optionIds.map(id => question.options[Number(/^o(\d+)$/.exec(id)?.[1] ?? -1)]); return picks.every(Boolean) ? { answer:picks.join(' | ') } : null }
    return typeof decision.text === 'string' && decision.text.trim() ? { answer:decision.text.trim() } : null
  }
  // Second avis DeepSeek à verdicts fixes. null : pas d'auditeur, tout est accepté comme avant ; Map vide : audit échoué, rien n'est confirmé.
  const auditDecisions = entries => {
    if (typeof ai?.audit !== 'function') return Promise.resolve(null)
    // Rangs de pays exclus : l'auditeur ignore les pays déjà pris (faux rejets au banc et sur formulaire réel) ; Finemchi les contrôle lui-même.
    const answers = entries.flatMap(({ id, question, decision }) => {
      const plain = decision.action === 'ask' || rankedDestinationIndex(question.label, question.options) !== undefined ? null : plainAnswer(question, decision)
      return plain ? [{ id, question:question.label, kind:question.kind, ...(question.options.length ? { options:question.options } : {}), ...plain }] : []
    })
    const unaudited = entries.filter(({ id }) => !answers.some(answer => answer.id === id)).map(({ id }) => [id, 'correct'])
    if (!answers.length) return Promise.resolve(new Map(unaudited))
    return ai.audit({ fields:context.fields.map(({ label, value }) => ({ label, value })), documents:context.documents, destinations:context.destinations, regions:context.regions, answers, signal })
      .then(result => result instanceof Map ? result : new Map(), () => new Map())
      .then(result => new Map([...unaudited, ...result]))
  }
  const verdictOf = (audit, id) => audit.then(result => result === null ? 'correct' : result.get(id))
  const localGuess = question => {
    if (question.kind === 'file') return pdfCandidates(question, documents, images).selected
    const ranked = matchRankedDestination(question, profile.destinations, { regionIds, usedCountries:[] })
    if (ranked !== undefined) return ranked
    const exchange = matchExchangeField(question, profile.fields ?? [], () => {})
    return exchange !== undefined ? exchange : matchSaved(question, profile, () => {})
  }
  // Un seul appel IA pour tout le formulaire, lancé dès l'ouverture pendant que la fiche remplit la page 1 ; l'appel par page reste le secours.
  let early = null
  const occurrences = new Map()
  if (ai?.mode !== 'off' && typeof ai?.suggest === 'function') {
    const block = formBlockQuestions(await page.evaluate(() => window.FB_PUBLIC_LOAD_DATA_?.[1]?.[1] ?? null).catch(() => null))
    // Les rangs de pays partent toujours : leur réponse locale dépend des pays déjà pris plus tôt dans le formulaire.
    const wanted = block.filter(question => { try { return rankedDestinationIndex(question.label, question.options) !== undefined || localGuess(question) == null } catch { return true } })
    if (wanted.length) {
      const promise = Promise.resolve().then(() => ai.suggest({ title:state.title, section:'Formulaire entier', ...context, given:[], signal,
        questions:wanted.map((question, index) => ({ id:`p${index}`, label:question.label, kind:question.kind, required:question.required,
          options:question.options.map((label, n) => ({ id:`o${n}`, label })), multiple:question.checkbox })) }))
        .then(result => {
          const entries = wanted.flatMap((question, index) => result instanceof Map && result.has(`p${index}`) ? [{ id:`p${index}`, question, decision:result.get(`p${index}`) }] : [])
          const audit = auditDecisions(entries)
          const byKey = new Map()
          for (const entry of entries) {
            const key = questionKey(entry.question)
            byKey.set(key, [...(byKey.get(key) ?? []), { decision:entry.decision, verdict:verdictOf(audit, entry.id) }])
          }
          return byKey
        }, () => new Map())
      note('ia', `Appel unique lancé pour ${count(wanted.length, 'question')} du formulaire entier`)
      early = { promise, done:false }
      promise.then(() => { early.done = true })
    }
  }
  while (section++ < 30) {
    if (profile.formTitle && normalizeLabel(state.title) !== normalizeLabel(profile.formTitle)) throw new LocalFormError('Le titre du formulaire diffère de celui du profil.')
    if (!state.questions.length && !state.next && !state.submit) throw new LocalFormError('Aucune question visible dans cette section.')
    const sectionTitle = state.sectionTitle
    note('section', `Section ${section}${sectionTitle ? ` « ${sectionTitle} »` : ''}  : ${count(state.questions.length, 'question')} visible${state.questions.length > 1 ? 's' : ''}`)
    await recordEmail(page)
    const sectionAnswers = new Map()
    const seen = new Set()
    const attempted = new Set()
    const rankedSuggestions = new Map()
    let pending = []
    const answersFrom = answers.length
    const sectionList = () => [...sectionAnswers.values()].filter(Boolean)
    let writes = Promise.resolve()
    let writeError
    const recordAnswer = (question, value) => {
      sectionAnswers.set(question.token, value == null ? null : { label:question.label, value:question.kind === 'file' ? basename(value) : value })
      // Les noms de fichiers ne partent jamais chez l'IA.
      if (value == null || question.kind === 'file') given.delete(question.token)
      else given.set(question.token, { label:question.label, value, rank:rankedDestinationIndex(question.label, question.options) })
    }
    const findQuestion = async question => {
      const current = await readPage()
      const match = current.questions.find(item => item.token === question.token && item.label === question.label && item.kind === question.kind)
      if (!match || current.sectionTitle !== sectionTitle) throw new LocalFormError('La question a changé pendant la préparation : ' + question.label)
      return match
    }
    const writeAnswer = async (question, current, answer) => {
      const fill = async current => {
        await answerQuestion(page, { ...current, options:current.options.length ? current.options : question.options }, answer, pdfDirectory)
        await verify(page, current, answer)
      }
      try {
        await fill(current)
      } catch (error) {
        if (!(error instanceof LocalFormAnswerError)) throw error
        const latest = await findQuestion(question)
        if (!(error instanceof AnswerNotRetainedError)) throw error
        if (selectionMatches(latest, expectedSelection(latest, answer))) await verify(page, latest, answer)
        else await fill(latest)
      }
    }
    const applyAnswer = (question, answer) => {
      const write = writes.then(async () => {
        if (writeError) throw writeError
        const current = await findQuestion(question)
        if (resume && current.selected.length && !attempted.has(question.token)) {
          const value = current.checkbox ? current.selected : current.selected[0]
          attempted.add(question.token)
          recordAnswer(question, value)
          return { answer:value, applied:false }
        }
        const blank = answer == null || answer === '' || Array.isArray(answer) && !answer.length
        if (blank && current.required) throw new LocalFormAnswerError('Réponse requise : ' + question.label)
        if (blank && resume && current.selected.length && current.kind === 'choice' && !current.checkbox) {
          throw new LocalFormAnswerError('Choisis une réponse : ' + question.label)
        }
        if (!blank || current.selected.length) {
          attempted.add(question.token)
          await writeAnswer(question, current, blank ? null : answer)
        }
        signal?.throwIfAborted()
        const value = blank ? null : ['date', 'time'].includes(current.kind) ? canon(current, answer) : answer
        recordAnswer(question, value)
        return { answer:value, applied:true }
      })
      writes = write.catch(error => { if (!(error instanceof LocalFormAnswerError)) writeError = error })
      return write
    }
    const toProposal = async (question, decision) => {
      let proposal = null
      let sources = []
      const text = typeof decision.text === 'string' ? decision.text.trim() : ''
      const choiceIds = Array.isArray(decision.optionIds) && decision.optionIds.length && (question.checkbox || decision.optionIds.length === 1)
      if (decision.action === 'field' && question.kind === 'text') {
        const field = context.fields.find(field => field.id === decision.fieldId)
        const saved = field && profile.fields[Number(field.id.slice(1))]
        if (typeof saved?.value === 'string' && saved.value) { proposal = formatAnswer(question, saved.value); sources = [field.label] }
      } else if ((decision.action === 'choice' || decision.action === 'propose') && question.kind === 'choice' && choiceIds) {
        const values = decision.optionIds.map(id => { const match = /^o(\d+)$/.exec(id); return match && question.options[Number(match[1])] })
        if (values.every(value => value && question.options.filter(option => option === value).length === 1) && new Set(values).size === values.length) proposal = question.checkbox ? values : values[0]
      } else if ((decision.action === 'draft' && question.kind === 'text') || (decision.action === 'propose' && ['text', 'date', 'time'].includes(question.kind))) {
        const value = question.kind === 'text' ? formatAnswer(question, text) : canon(question, text)
        if (value && value.length <= 2000) proposal = value
      } else if (decision.action === 'document' && question.kind === 'file') {
        const document = context.documents.find(document => document.id === decision.categoryId)
        const file = document && documentFor(question, document.id, documents, images)
        if (file) proposal = await assertDocument(file, pdfDirectory).catch(() => null)
      }
      if (Array.isArray(decision.sources)) sources = decision.sources.flatMap(id => context.fields.find(field => field.id === id)?.label ?? [])
      return { proposal, sources }
    }
    const aiQuestion = (question, extra = {}) => ({ id:`q${question.index}`, label:question.label, kind:question.kind, required:question.required,
      options:question.options.map((label, index) => ({ id:`o${index}`, label })), multiple:question.checkbox, ...extra })
    const givenAnswers = () => [...given.values()].map(({ label, value }) => ({ label, value }))
    const usedRankedCountries = rank => {
      const resumed = resume ? state.questions.filter(question => question.selected.length)
        .map(question => ({ rank:rankedDestinationIndex(question.label, question.options), value:question.selected })) : []
      return [...given.values(), ...rankedSuggestions.values(), ...resumed]
        .filter(answer => answer.rank !== undefined && answer.rank !== rank).flatMap(answer => answer.value)
    }
    // Google refuse « Suivant » avec un message sous la question : l'IA propose une valeur corrigée, l'utilisateur la valide.
    const repairInvalid = async () => {
      if (!ask || ai?.mode === 'off' || typeof ai?.suggest !== 'function') return false
      const errors = await page.evaluate(() => [...document.querySelectorAll('form[action*="/formResponse"] [role=listitem]')].flatMap((item, index) => {
        if (!item.getClientRects().length || item.closest('[hidden], [aria-hidden="true"]')) return []
        const message = [...item.querySelectorAll('[role=alert], .RHiWt')].map(element => element.innerText.trim()).find(Boolean)
        return message ? [{ index, message:message.slice(0, 300) }] : []
      }))
      if (!errors.length) return false
      const current = await readPage(true)
      const invalid = current.questions.flatMap(question => {
        const error = errors.find(item => String(question.index).split('_')[0] === String(item.index))
        return error && question.kind !== 'file' && question.kind !== 'unsupported' ? [{ question, error:error.message }] : []
      })
      if (!invalid.length) return false
      const valueOf = question => question.selected.length ? (question.checkbox ? question.selected : question.selected[0]) : null
      let result = new Map()
      try {
        result = await ai.suggest({ title:current.title, section:current.sectionTitle || section, ...context, given:givenAnswers(),
          questions:invalid.map(({ question, error }) => aiQuestion(question, { ...(valueOf(question) !== null ? { current:valueOf(question) } : {}), error })), signal })
      } catch (error) { signal?.throwIfAborted() }
      signal?.throwIfAborted()
      const repairs = []
      for (const { question, error } of invalid) {
        const decision = result instanceof Map ? result.get(`q${question.index}`) : undefined
        const { proposal, sources } = decision ? await toProposal(question, decision) : { proposal:null, sources:[] }
        const suggestion = proposal ?? valueOf(question)
        attempted.add(question.token)
        repairs.push({ ...question, type:question.kind, title:current.title,
          description:[question.description, 'Erreur Google : ' + error].filter(Boolean).join('\n'),
          ...(suggestion !== null ? { suggestedAnswer:suggestion } : {}), ...(sources.length ? { suggestionSources:sources } : {}) })
      }
      note('question', `Google refuse « Suivant » : ${count(repairs.length, 'réponse')} à corriger posée${repairs.length > 1 ? 's' : ''} dans Finemchi`)
      await ask(repairs, applyAnswer, section)
      answers.splice(answersFrom, Infinity, ...sectionList())
      state = await readPage(true)
      return true
    }
    const emptyBefore = empty.length
    let blocked = false
    for (;;) {
      const fresh = state.questions.filter(question => !seen.has(question.token))
      if (!fresh.length) {
        if (!pending.length) break
        if (!ask) throw new LocalFormError('Réponse requise : ' + pending[0].label)
        note('question', `${count(pending.length, 'question')} posée${pending.length > 1 ? 's' : ''} dans Finemchi : ${pending.map(question => question.label).join(' | ').slice(0, 300)}`)
        await ask(pending, applyAnswer, section)
        pending = []
        rankedSuggestions.clear()
        state = await readPage(true)
        continue
      }
      await inspectPage(page, { ...state, questions:fresh }, resume)
      const unresolved = []
      const ambiguous = new Set()
      // Mode IA : une correspondance ambiguë de la fiche part quand même chez l'IA.
      const maySuggest = question => (ai?.mode === 'auto' || !ambiguous.has(question.token)) && !rankedSuggestions.has(question.token)
      for (const question of fresh) {
        signal?.throwIfAborted()
        seen.add(question.token)
        if (question.kind === 'unsupported') {
          if (question.required) throw new LocalFormError('Question à remplir manuellement : ' + question.label)
          continue
        }
        const current = await findQuestion(question)
        if (resume && current.selected.length) {
          recordAnswer(question, current.checkbox ? current.selected : current.selected[0])
          continue
        }
        if (question.dropdown && !question.options.length) throw new LocalFormError('Les choix de cette liste ne sont pas disponibles dans Google Forms : ' + question.label)
        const rank = rankedDestinationIndex(question.label, question.options)
        const usedCountries = rank !== undefined ? usedRankedCountries(rank) : []
        const ranked = matchRankedDestination(question, profile.destinations, { regionIds, usedCountries,
          onSkip:(option, country) => note('pays', `« ${option} » écarté : tu veux « ${country} »`) })
        const markAmbiguous = () => ambiguous.add(question.token)
        const exchange = ranked === undefined ? matchExchangeField(question, profile.fields ?? [], markAmbiguous) : undefined
        // Formats lus sous la question : le Journal montre si la détection marche sur un vrai formulaire.
        if (question.kind === 'file') note('pdf', `Formats lus pour « ${question.label} » : ${question.formats ? question.formats.join(', ') || 'ni PDF ni image' : 'aucun format affiché'}`)
        const answer = question.kind === 'file' ? pdfCandidates(question, documents, images).selected :
          ranked !== undefined ? ranked : exchange !== undefined ? exchange : matchSaved(question, profile, markAmbiguous)
        if (answer === null || answer === undefined || answer === '') {
          if (question.kind === 'file') { const { missing } = pdfCandidates(question, documents, images); if (missing) note('pdf', missing) }
          unresolved.push({ ...question, selected:current.selected })
          continue
        }
        await writeAnswer(question, current, answer)
        recordAnswer(question, answer)
        note('fiche', `${question.kind === 'file' ? 'PDF' : ranked !== undefined ? 'Pays' : 'Fiche'} → ${question.label} = ${question.kind === 'file' ? basename(answer) : shown(answer)}`)
      }
      if (unresolved.length) note('section', `${count(unresolved.length, 'question')} sans réponse dans la fiche : ${unresolved.map(question => question.label).join(' | ').slice(0, 300)}`)
      let decisions = new Map()
      const sectionId = state.sectionTitle || section
      const memoryKey = question => `${normalizeLabel(state.title) || id}:${normalizeLabel(sectionId) || section}:${normalizeLabel(question.label)}:${question.kind}`
      if (ai?.remembered) {
        for (const question of unresolved.filter(question => question.kind === 'text' && maySuggest(question))) {
          const key = memoryKey(question)
          const label = ai.remembered instanceof Map ? ai.remembered.get(key) : ai.remembered[key]
          const matches = context.fields.filter(field => normalizeLabel(field.label) === normalizeLabel(label))
          if (label && matches.length === 1) {
            decisions.set(`q${question.index}`, { action:'field', fieldId:matches[0].id, remembered:true })
            note('ia', `Mémoire → ${question.label} = champ « ${label} »`)
          }
        }
      }
      const toSuggest = unresolved.filter(question => maySuggest(question) && !decisions.has(`q${question.index}`))
      const verdicts = new Map()
      if (ai?.mode !== 'off' && typeof ai?.suggest === 'function' && toSuggest.length) {
        const use = (question, decision, verdict) => {
          if (decisions.has(`q${question.index}`)) return
          decisions.set(`q${question.index}`, decision)
          verdicts.set(`q${question.index}`, verdict)
        }
        const askPage = list => {
          const call = ai.suggest({ title:state.title, section:sectionId, ...context, given:givenAnswers(),
            questions:list.map(question => aiQuestion(question, question.selected.length ? { current:question.checkbox ? question.selected : question.selected[0] } : {})), signal })
            .then(result => {
              const map = result instanceof Map ? result : new Map()
              return { map, audit:auditDecisions(list.flatMap(question => map.has(`q${question.index}`) ? [{ id:`q${question.index}`, question, decision:map.get(`q${question.index}`) }] : [])) }
            })
          call.catch(() => {})
          return call
        }
        const fromPage = ({ map, audit }, list) => {
          for (const question of list) if (map.has(`q${question.index}`)) use(question, map.get(`q${question.index}`), verdictOf(audit, `q${question.index}`))
        }
        // Les questions identiques (quatre « Faculté ») sont reliées dans l'ordre où elles apparaissent.
        const places = toSuggest.map(question => {
          const key = questionKey(question)
          const rank = occurrences.get(key) ?? 0
          occurrences.set(key, rank + 1)
          return [key, rank]
        })
        try {
          // Appel unique pas encore revenu : l'appel de la page part aussi, le premier arrivé sert.
          const pageCall = early && !early.done ? askPage(toSuggest) : null
          const winner = pageCall ? await Promise.race([early.promise.then(() => 'early'), pageCall.then(() => 'page')]) : early ? 'early' : 'page'
          note('ia', winner === 'early' ? (pageCall ? 'L’appel unique est revenu avant l’appel de la page : il sert' : 'Réponses prises dans l’appel unique, déjà revenu') : `Appel de la page pour ${count(toSuggest.length, 'question')}${pageCall ? ', arrivé avant l’appel unique' : ''}`)
          if (winner === 'page' && pageCall) fromPage(await pageCall, toSuggest)
          else {
            if (early) {
              const byKey = await early.promise
              toSuggest.forEach((question, index) => {
                const entry = byKey.get(places[index][0])?.[places[index][1]]
                if (entry) use(question, entry.decision, entry.verdict)
              })
            }
            const missing = toSuggest.filter(question => !decisions.has(`q${question.index}`))
            if (missing.length) fromPage(await (pageCall ?? askPage(missing)), missing)
          }
        } catch (error) { signal?.throwIfAborted() }
        signal?.throwIfAborted()
      }
      for (const question of unresolved) {
        signal?.throwIfAborted()
        const current = await findQuestion(question)
        if (resume && current.selected.length) { recordAnswer(question, current.checkbox ? current.selected : current.selected[0]); continue }
        const selected = current.selected.length ? current.selected : question.selected
        const draft = selected.length ? (question.checkbox ? selected : selected[0]) : null
        const decision = decisions.get(`q${question.index}`)
        const rank = rankedDestinationIndex(question.label, question.options)
        const ranked = rank !== undefined
        let proposal = rankedSuggestions.get(question.token)?.value ?? null
        let sources = []
        let doubted = false
        if (decision && maySuggest(question)) {
          ({ proposal, sources } = await toProposal(question, decision))
          // Audit : seule une réponse confirmée « correct » peut être remplie sans toi ; une erreur nette retire même la suggestion.
          // On n'attend le verdict que si la réponse peut être remplie sans toi ; pour une simple carte, on prend le verdict s'il est déjà arrivé.
          const pending = Symbol('pending')
          const mayApply = ai?.mode === 'auto' || decision.action === 'field' || decision.action === 'choice'
          const audit = decision.remembered || !verdicts.has(`q${question.index}`) ? 'correct' : verdicts.get(`q${question.index}`)
          const verdict = mayApply ? await audit : await Promise.race([audit, pending])
          doubted = verdict !== 'correct' && verdict !== pending
          if (doubted && verdict !== undefined && verdict !== 'incertain') {
            proposal = null
            sources = []
          }
          if (ranked && proposal !== null) {
            const used = usedRankedCountries(rank)
            if ([].concat(proposal).some(option => rankedCountryIsUsed(option, rank, profile.destinations ?? [], used))) {
              proposal = null
              sources = []
            } else if (ai?.mode === 'assisted') rankedSuggestions.set(question.token, { rank, value:proposal })
          }
        }
        // Les motifs arabes sont écrits sans signes combinants : normalizeLabel retire le hamza (أ devient ا).
        const consent = /\b(consent|agree|accept|declare|declaration|certif|autorise|authorize|permission|engage|terms|conditions|confirm)\w*|(?:^| )(?:اوافق|موافق|اقر|اتعهد|اصرح|اشهد)/i.test(normalizeLabel(question.label))
        const grounded = Array.isArray(decision?.sources) && decision.sources.length && decision.sources.every(id => context.fields.some(field => field.id === id && field.value))
        const sourceValues = grounded ? decision.sources.map(id => normalizeLabel(context.fields.find(field => field.id === id).value)).filter(Boolean) : []
        const groundedChoice = decision?.action === 'choice' && question.kind === 'choice' && sourceValues.length > 0 && [].concat(proposal ?? []).every(pick => sourceValues.some(value => normalizeLabel(pick).includes(value)))
        const invented = proposal !== null && ['propose', 'draft', 'choice'].includes(decision?.action) && !groundedChoice
        const auto = ai?.mode === 'auto'
        // Une question à rang (« 1er choix ») reste une suggestion : l'utilisateur valide toujours le pays.
        // Mode IA : toute proposition est remplie (consentement et PDF compris), l'utilisateur relit dans Chrome.
        const apply = proposal !== null && (auto || !consent && !doubted && question.kind !== 'file' &&
          ((decision?.remembered && !(ranked && ai?.mode === 'assisted')) ||
            (ai?.mode === 'assisted' && draft === null && !ranked && (decision?.action === 'field' || groundedChoice))))
        const answer = apply ? proposal : null
        const suggestion = proposal ?? draft
        // Mode IA : seule une question obligatoire restée sans réponse est posée dans Finemchi.
        if (answer === null && (auto ? question.required : suggestion !== null || decision?.action === 'ask' || question.required || question.kind === 'file' || question.kind === 'choice' || ranked)) {
          const files = question.kind === 'file' ? pdfCandidates(question, documents, images) : null
          const options = files ? files.candidates : question.options
          pending.push({ ...question, type:question.kind, options, title:state.title,
            ...(suggestion !== null ? { suggestedAnswer:suggestion } : {}),
            ...(draft !== null ? { description:[question.description, 'Brouillon Google : ' + [].concat(draft).join(', ')].filter(Boolean).join('\n') } : {}),
            ...(files?.missing ? { description:[question.description, files.missing].filter(Boolean).join('\n') } : {}),
            ...(invented ? { suggestionInvented:true } : {}),
            ...(proposal !== null && decision?.action === 'field' && question.kind === 'text' ? { rememberSuggestion:{ key:memoryKey(question), fieldLabel:context.fields.find(field => field.id === decision.fieldId)?.label, value:proposal } } : {}),
            ...(typeof decision?.question === 'string' && decision.question.trim() ? { suggestedQuestion:decision.question.trim() } : {}),
            ...(sources.length ? { suggestionSources:sources } : {}) })
          recordAnswer(question, null)
          note('question', `Posée → ${question.label}${suggestion !== null ? ` (suggestion : ${question.kind === 'file' ? basename(String(suggestion)) : shown(suggestion)})` : ''}${decision ? ` [IA : ${decision.action}${doubted ? ', audit en doute' : ''}]` : ''}`)
          continue
        }
        if (answer === null && !auto) { note('question', `Laissée vide (facultative) → ${question.label}`); continue }
        if (answer !== null || current.selected.length) {
          await writeAnswer(question, current, answer)
        }
        if (answer === null) {
          note('question', `Laissée vide → ${question.label}`)
          empty.push(question.label)
          blocked ||= question.required
          continue
        }
        if (apply && invented) inventedLabels.push(question.label)
        recordAnswer(question, answer)
        note('ia', `IA → ${question.label} = ${question.kind === 'file' ? basename(String(answer)) : shown(answer)} [${decision?.remembered ? 'mémoire' : decision?.action ?? 'brouillon'}${invented ? ', inventée' : ''}${doubted ? ', audit en doute' : ''}]`)
      }
      state = await readPage(true)
    }
    answers.splice(answersFrom, Infinity, ...sectionList())
    // Mode IA : les champs laissés vides volontairement rendent la section « invalide » pour Chrome.
    if (empty.length === emptyBefore && await page.evaluate(() => [...document.querySelectorAll('form[action*="/formResponse"] [aria-invalid=true], form[action*="/formResponse"] input:invalid, form[action*="/formResponse"] textarea:invalid')]
      .some(element => element.getClientRects().length && !element.closest('[hidden], [aria-hidden="true"]')))) {
      throw new LocalFormError('Google Forms signale une réponse invalide dans cette section.')
    }
    // Google bloque « Suivant » tant qu'une question obligatoire est vide : on s'arrête sur cette page.
    if (state.submit || (blocked && state.next)) return { status:'ready', title:state.title, answers, ...(ai?.mode === 'auto' ? { invented:inventedLabels, empty } : {}),
      ...(blocked && state.next ? { notice:'Question obligatoire sans réponse : complète-la dans Chrome, puis continue le formulaire.' } :
        state.unknownButton ? { notice:'Bouton non reconnu : continue le formulaire dans Chrome.' } : {}) }
    if (!state.next) throw new LocalFormError('Section suivante introuvable.')
    const advance = async () => {
      const marker = await page.evaluate(() => {
        const marker = Math.random().toString(36).slice(2)
        for (const item of document.querySelectorAll('form[action*="/formResponse"] [role=listitem], form[action*="/formResponse"] button, form[action*="/formResponse"] [role=button]')) {
          if (item.getClientRects().length && !item.closest('[hidden], [aria-hidden="true"]')) item.dataset.finemchiPage = marker
        }
        return marker
      })
      await page.evaluate(inspect)
      await page.evaluate(() => {
        const button = document.querySelector('form[action*="/formResponse"] [data-finemchi-role=next]')
        if (button) {
          button.addEventListener('click', event => event.preventDefault(), { once:true })
          button.click()
        }
      })
      const opened = await page.waitForFunction(previous => {
        const form = document.querySelector('form[action*="/formResponse"]')
        if (!form) return false
        const first = [...form.querySelectorAll('[role=listitem], button, [role=button]')].find(item => item.getClientRects().length && !item.closest('[hidden], [aria-hidden="true"]'))
        return first && first.dataset.finemchiPage !== previous
      }, { timeout:10000 }, marker).then(() => true, () => false)
      if (!opened) return null
      const after = await readPage(true)
      return after.signature && after.signature === state.signature && after.sectionTitle && after.sectionTitle === state.sectionTitle ? null : after
    }
    let after = await advance()
    if (!after && await repairInvalid()) after = await advance()
    if (!after) throw new LocalFormError('La section suivante ne s’est pas ouverte. Vérifie les champs dans Chrome.')
    state = after
    note('section', 'Section suivante ouverte')
    onNextSection?.()
  }
  throw new LocalFormError('Trop de sections dans le formulaire.')
}

export async function isFormSubmitted(page, expectedFormId) {
  if (!expectedFormId || page.isClosed?.()) return false
  const expected = expectedFormId.startsWith('form:') ? expectedFormId.slice(5) : formIdentity(expectedFormId) ?? expectedFormId
  if (formIdentity(page.url()) !== expected) return false
  return page.evaluate(() => {
    if (location.origin !== 'https://docs.google.com' || !/\/formResponse\/?$/.test(location.pathname)) return false
    if (document.querySelector('form[action*="/formResponse"]')) return false
    return document.querySelector('.vHW8K, a[href*="usp=form_confirm"]') !== null || /your response has been recorded|votre réponse a (bien )?été enregistrée|تم تسجيل ردك/i.test(document.body.innerText)
  }).catch(() => false)
}
