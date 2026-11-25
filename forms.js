import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { decide } from './decisions.js'
import { formId } from './messages.js'
import { normalize } from './profile.js'
import { isEmailAddress, isEmailQuestion } from './text.js'

const formSelector = 'form[action*="/formResponse"]'
const textSelector = 'textarea, input:not([type]), input[type=text], input[type=email], input[type=number], input[type=tel]'

export class FormError extends Error {}

// Puppeteer exécute cette fonction dans Chrome. Les sélecteurs de Node lui sont passés en arguments.
function readForm(formSelector, textSelector, waitForOptions = false) {
  const form = document.querySelector(formSelector)
  if (!form) return { error: 'Le formulaire est inaccessible. Ouvre-le dans Chrome pour vérifier qu’il accepte les réponses et que ton compte Google est connecté.' }

  const controls = form.querySelectorAll('input:not([type=hidden]), textarea, [role=checkbox], [role=radio], [role=listbox]')
  for (const control of controls) {
    if (!control.closest('[role=listitem]') && control.getClientRects().length > 0) {
      return { error: 'Le formulaire contient un champ que le bot ne sait pas traiter. Vérifie-le dans Chrome.' }
    }
  }

  function optionValue(element) {
    return element.dataset.value ?? element.dataset.answerValue ?? element.getAttribute('aria-label')
  }

  const questions = []
  for (const item of form.querySelectorAll('[role=listitem]')) {
    const heading = item.querySelector('[role=heading], legend')?.innerText ?? ''
    const inputLabel = item.querySelector('input,textarea')?.getAttribute('aria-label') ?? ''
    const label = (heading || inputLabel).replace(/\s*\*\s*$/, '').trim()
    const required = heading.includes('*') || item.querySelector('[aria-required=true], [required]') !== null

    let selector = '[role=checkbox]'
    if (item.querySelector('[role=listbox]')) {
      selector = '[role=option]'
    } else if (item.querySelector('[role=radio]')) {
      selector = '[role=radio]'
    }
    const options = new Set()
    let hasDisabledOptions = false
    for (const element of item.querySelectorAll(selector)) {
      const value = optionValue(element)
      if (!value || value === '__other_option__') continue
      if (element.getAttribute('aria-disabled') === 'true') hasDisabledOptions = true
      else options.add(value)
    }

    const textFields = item.querySelectorAll(textSelector)
    const isGrid = item.querySelectorAll('[role=radiogroup]').length > 1 || item.querySelector('[role=table], [role=grid]') !== null
    const optionsDisabled = !isGrid && hasDisabledOptions && options.size === 0
    if (waitForOptions && optionsDisabled) return null
    let kind = 'unsupported'
    if (!isGrid && options.size > 0) {
      kind = selector === '[role=option]' ? 'dropdown' : 'choice'
    } else if (!isGrid && textFields.length === 1 && !item.querySelector('[role=radio], [role=checkbox], [role=listbox]')) {
      kind = 'text'
    }

    const selected = new Set()
    if (kind === 'text') {
      if (textFields[0].value) selected.add(textFields[0].value)
    } else {
      for (const element of item.querySelectorAll('[aria-checked=true], [aria-selected=true]')) {
        const value = optionValue(element)
        if (value) selected.add(value)
      }
    }
    const collectsEmail = kind === 'text' &&
      (textFields[0].name === 'emailAddress' || (!label && textFields[0].type === 'email'))
    questions.push({ label, required, kind, selector, options: Array.from(options), selected: Array.from(selected), optionsDisabled, collectsEmail })
  }
  const title = document.querySelector('[role=heading][aria-level="1"], h1')?.innerText ?? ''
  return { title, questions }
}

function findClickableOption(root, selector, answer) {
  for (const element of root.querySelectorAll(selector)) {
    const value = element.dataset.value ?? element.dataset.answerValue ?? element.getAttribute('aria-label')
    if (value !== answer || element.getAttribute('aria-disabled') === 'true') continue
    if (selector === '[role=option]' && element.closest('[role=listbox]')?.getAttribute('aria-expanded') === 'false') continue
    const { width, height } = element.getBoundingClientRect()
    if (width > 0 && height > 0 && getComputedStyle(element).visibility === 'visible') return element
  }
  return null
}

async function applyAnswer(page, item, question, answer) {
  if (answer === null) {
    if (question.required || question.selected.length > 0) {
      if (question.optionsDisabled) {
        throw new FormError('Les choix sont désactivés dans Google Forms pour la question suivante. Vérifie-la dans Chrome.\n\n' + question.label)
      }
      if (question.kind === 'unsupported') {
        throw new FormError('Le bot ne sait pas remplir cette question. Vérifie-la dans Chrome.\n\n' + question.label)
      }
      throw new FormError('Le bot n’a pas trouvé de réponse utilisable pour cette question. Vérifie la réponse dans la fiche du profil.\n\n' + question.label)
    }
    return
  }
  if (question.selected.length === 1 && question.selected[0] === answer) return

  if (question.kind === 'text') {
    await item.$eval(textSelector, (input, value) => {
      input.focus()
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.dispatchEvent(new Event('change', { bubbles: true }))
      input.blur()
    }, answer)
    return
  }

  if (question.selector === '[role=checkbox]' && question.selected.length > 0) {
    throw new FormError('Des cases sont déjà cochées pour cette question. Vérifie-les dans Chrome.\n\n' + question.label)
  }
  if (question.kind === 'dropdown') {
    const dropdown = await item.$('[role=listbox]')
    await dropdown.click()
  }
  const handle = question.kind === 'dropdown'
    ? await page.waitForFunction(findClickableOption, { timeout: 3000 }, item, question.selector, answer).catch(error => {
      if (error.name !== 'TimeoutError') throw error
      return null
    })
    : await item.evaluateHandle(findClickableOption, question.selector, answer)
  try {
    const option = handle?.asElement()
    if (!option) throw new FormError('Le choix prévu est indisponible pour cette question. Vérifie les options dans Chrome.\n\n' + question.label)
    await option.click()
    if (question.kind === 'dropdown') {
      // Google applique le choix à la fermeture de la liste, après son animation.
      const selected = await page.waitForFunction((root, value) => {
        const list = root.querySelector('[role=listbox]')
        return list && list.getAttribute('aria-expanded') !== 'true' &&
          [...list.querySelectorAll('[role=option][aria-selected=true]')].some(option =>
            (option.dataset.value ?? option.dataset.answerValue ?? option.getAttribute('aria-label')) === value)
      }, { timeout: 3000 }, item, answer).catch(error => {
        if (error.name !== 'TimeoutError') throw error
        throw new FormError('Google Forms n’a pas retenu le choix pour cette liste. Vérifie-la dans Chrome.\n\n' + question.label)
      })
      await selected.dispose()
    }
  } finally {
    await handle?.dispose()
  }
}

function answersMatch(before, after, answers) {
  if (normalize(after.title) !== normalize(before.title)) return false
  if (after.questions.length !== before.questions.length) return false
  for (const [index, question] of after.questions.entries()) {
    if (question.label !== before.questions[index].label) return false
    const answer = answers[index]
    if (answer === null) {
      if (question.required || question.selected.length > 0) return false
    } else if (question.selected.length !== 1 || question.selected[0] !== answer) {
      return false
    }
  }
  return true
}

export async function fill(page, profile, ask, deepseek, capture) {
  const id = formId(page.url())
  if (!id) throw new FormError('Le lien ne permet pas d’ouvrir une page de réponse Google Forms.')
  const action = await page.$eval(formSelector, form => form.action)
    .catch(() => {
      throw new FormError('Le formulaire est inaccessible. Ouvre-le dans Chrome pour vérifier qu’il accepte les réponses et que ton compte Google est connecté.')
    })
  const respondentUrl = action.replace(/\/formResponse(?=[/?#]|$)/, '/viewform')
  if (formId(respondentUrl) !== id) throw new FormError('Google Forms indique une adresse d’envoi différente du formulaire ouvert. Vérifie le lien reçu sur WhatsApp.')

  let before = await page.evaluate(readForm, formSelector, textSelector)
  if (before.error) throw new FormError(before.error)
  if (before.questions.some(question => question.optionsDisabled)) {
    // Google Forms peut activer les choix après DOMContentLoaded.
    const ready = await page.waitForFunction(readForm, { polling: 'mutation', timeout: 3000 }, formSelector, textSelector, true)
      .catch(error => {
        if (error.name !== 'TimeoutError') throw error
        return null
      })
    if (ready) {
      try { before = await ready.jsonValue() }
      finally { await ready.dispose() }
    } else {
      before = await page.evaluate(readForm, formSelector, textSelector)
    }
    if (before.error) throw new FormError(before.error)
  }
  if (profile.formTitle && normalize(before.title) !== normalize(profile.formTitle)) {
    throw new FormError('Le titre du formulaire diffère de celui de la fiche du profil. Vérifie le lien et le titre configuré dans la fiche.')
  }
  if (before.questions.length === 0) throw new FormError('Le bot n’a reconnu aucune question. Vérifie le formulaire dans Chrome.')

  const handle = await page.evaluateHandle(() => {
    for (const button of document.querySelectorAll('form [role=button], form button')) {
      const isSubmit = /^(envoyer|submit)$/i.test(button.innerText.trim())
      const available = button.getAttribute('aria-disabled') !== 'true' && button.getClientRects().length > 0
      if (isSubmit && available) return button
    }
  })
  const submitButton = handle.asElement()
  if (!submitButton) throw new FormError('Le bot n’a pas trouvé le bouton « Envoyer ». Vérifie dans Chrome s’il reste une section à remplir.')

  const decisionProfile = ask ? { ...profile, model: '' } : profile
  const answers = await Promise.all(before.questions.map(question =>
    decide(question, decisionProfile, undefined, ask ? undefined : deepseek, before.questions)))
  const items = await page.$$(formSelector + ' [role=listitem]')
  const emailRequired = before.questions.some(question => isEmailQuestion(question) && (question.required || question.selected.length))
  let emailAnswer
  for (const [index, question] of before.questions.entries()) {
    const item = items[index]
    const email = isEmailQuestion(question)
    if (email && emailAnswer !== undefined) {
      answers[index] = emailAnswer
      await applyAnswer(page, item, question, emailAnswer)
      continue
    }
    if (!ask || answers[index] !== null || question.kind === 'unsupported') {
      await applyAnswer(page, item, question, answers[index])
      continue
    }
    let prompt = email ? { ...question, type:'email', label: 'Adresse e-mail', required: emailRequired } : question
    do {
      let answer = await ask(prompt, before.title || 'Formulaire Google')
      while (email && (answer === null ? emailRequired : !isEmailAddress(answer))) {
        answer = await ask({ ...prompt, notice: 'Saisis une adresse e-mail valide.' }, before.title || 'Formulaire Google')
      }
      if (answer === null && answers[index] !== null && question.kind === 'text') {
        await applyAnswer(page, item, question, '')
      }
      answers[index] = answer
      await applyAnswer(page, item, question, answers[index])
      prompt = { ...prompt, notice: 'Google Forms signale que ta réponse est invalide. Vérifie le format demandé et réessaie.' }
    } while (answers[index] !== null && await item.$('[aria-invalid=true], input:invalid, textarea:invalid'))
    if (email) emailAnswer = answers[index]
  }

  const after = await page.evaluate(readForm, formSelector, textSelector)
  if (after.error || formId(page.url()) !== id || !answersMatch(before, after, answers)) {
    throw new FormError('Les réponses affichées ne correspondent pas aux réponses prévues. Vérifie le formulaire dans Chrome.')
  }
  if (await page.$('form [aria-invalid=true], form input:invalid, form textarea:invalid')) {
    throw new FormError('Google Forms signale une réponse invalide. Vérifie les champs signalés dans Chrome.')
  }
  if (capture) capture(after.questions.map(question => ({ label: question.label, values: question.selected })))
  return submitButton
}

function showsConfirmation(formSelector) {
  if (location.origin !== 'https://docs.google.com') return false
  if (!/\/formResponse\/?$/.test(location.pathname) || document.querySelector(formSelector)) return false
  const recorded = /your response has been recorded|votre réponse a (bien )?été enregistrée/i
  return document.querySelector('.vHW8K') !== null || recorded.test(document.body.innerText)
}

export async function prefilledUrl(page) {
  const result = await page.evaluate((formSelector, textSelector) => {
    const form = document.querySelector(formSelector)
    const url = new URL(form.action)
    url.pathname = url.pathname.replace(/\/formResponse\/?$/, '/viewform')
    url.search = ''
    url.hash = ''
    url.searchParams.set('usp', 'pp_url')
    function entryKey(element) {
      const raw = element.getAttribute('data-params')
      if (!raw) return
      try {
        const data = JSON.parse(raw.startsWith('%.@.') ? '[' + raw.slice(4) : raw)
        const entries = data?.[0]?.[4]
        if (entries?.length === 1 && Number.isSafeInteger(entries[0]?.[0])) return 'entry.' + entries[0][0]
      } catch {}
    }

    for (const item of form.querySelectorAll('[role=listitem]')) {
      const text = item.querySelector(textSelector)
      const values = text ? (text.value ? [text.value] : []) :
        [...item.querySelectorAll('[aria-checked=true], [aria-selected=true]')].map(option =>
          option.dataset.value ?? option.dataset.answerValue ?? option.getAttribute('aria-label'))
      if (!values.length) continue
      const names = [...item.querySelectorAll('[name]')].map(input => input.name)
      let key = names.map(name => /^(entry\.\d+)(?:_sentinel)?$/.exec(name)?.[1]).find(Boolean)
      if (!key) {
        // Google peut mettre les métadonnées sur le contrôle sous le bloc de la question.
        const keys = new Set([item, ...item.querySelectorAll('[data-params]')].map(entryKey).filter(Boolean))
        if (keys.size === 1) [key] = keys
        if (keys.size === 0 && (text?.name === 'emailAddress' || text?.matches('input[type=email][autocomplete=email]'))) {
          key = 'emailAddress'
        }
      }
      if (!key || url.searchParams.has(key) || values.some(value => typeof value !== 'string')) {
        const label = item.querySelector('[role=heading], legend')?.innerText ?? text?.getAttribute('aria-label') ?? ''
        return { error:true, label:label.replace(/\s*\*\s*$/, '').trim() }
      }
      for (const value of values) url.searchParams.append(key, value)
    }
    return { url:url.href }
  }, formSelector, textSelector)
  if (result.error) {
    const field = result.label ? ' pour le champ « ' + result.label + ' »' : ' pour un champ du formulaire'
    throw new FormError('Impossible de créer un lien prérempli fiable' + field + '. Aucune réponse n’a été envoyée.')
  }
  if (formId(result.url) !== formId(page.url())) {
    throw new FormError('L’adresse du lien prérempli ne correspond pas au formulaire ouvert. Aucune réponse n’a été envoyée.')
  }
  return result.url
}

export async function processForm(page, url, profile, { submit, directory, ask, deepseek, signal, expectedFormId, onConfirmedAnswers, deliverPrefill, report = () => {} }, receivedAtMs) {
  if (deliverPrefill && submit) throw new FormError('Le lien prérempli est incompatible avec l’envoi automatique.')
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
  const id = formId(page.url())
  if (!id) throw new FormError('Le formulaire est inaccessible. Ouvre-le dans Chrome pour vérifier le lien et la connexion à ton compte Google.')
  if (expectedFormId && id !== expectedFormId) throw new FormError('Le formulaire ouvert ne correspond pas au formulaire d’essai configuré.')
  report('opened')
  const filename = createHash('sha256').update(id).digest('hex') + '.json'
  const marker = join(directory, filename)
  try {
    const saved = await readFile(marker, 'utf8')
    let confirmed = false
    try { confirmed = JSON.parse(saved)?.status === 'confirmé' } catch {}
    if (confirmed) report('reserved')
    else report('uncertain', filename)
    return confirmed ? 'Formulaire déjà envoyé. Google Forms a confirmé l’envoi précédent.' :
      'Envoi précédent à vérifier.\n\nVérifie dans Google Forms si la réponse a été enregistrée avant de réessayer.'
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  let capturedAnswers
  const button = await fill(page, profile, ask, deepseek, answers => { capturedAnswers = answers })
  console.log('Formulaire rempli en %d ms depuis la réception locale.', Date.now() - receivedAtMs)
  if (deliverPrefill) {
    signal?.throwIfAborted()
    const link = await prefilledUrl(page)
    const expected = await page.evaluate(readForm, formSelector, textSelector)
    const answers = expected.questions.map(question => question.selected[0] ?? null)
    await page.goto(link, { waitUntil:'domcontentloaded', timeout:20000 }).catch(() => {
      throw new FormError('Impossible de rouvrir le lien prérempli dans Chrome. Aucune réponse n’a été envoyée.')
    })
    // Google applique certaines réponses après le premier chargement du document.
    const deadline = Date.now() + 5000
    let verified = false
    while (formId(page.url()) === id) {
      signal?.throwIfAborted()
      const reopened = await page.evaluate(readForm, formSelector, textSelector)
      if (!reopened.error && answersMatch(expected, reopened, answers)) {
        verified = true
        break
      }
      if (Date.now() >= deadline) break
      await delay(100, undefined, { signal })
    }
    if (!verified) {
      throw new FormError('Le lien prérempli ne restitue pas toutes les réponses. Aucun lien n’a été transmis et aucune réponse n’a été envoyée.')
    }
    signal?.throwIfAborted()
    const deliveryNotice = await deliverPrefill(link)
    report('prefilled')
    return deliveryNotice ?? 'Lien prérempli transmis sur Telegram. Envoi manuel à effectuer dans ton navigateur. Le bot ne peut pas confirmer cet envoi.'
  }
  if (!submit) {
    report('simulated')
    return 'Simulation terminée.\n\nLe formulaire est rempli dans Chrome. Aucune réponse n’a été envoyée.'
  }

  // Réserver avant le clic empêche un second envoi si la connexion tombe après le premier.
  signal?.throwIfAborted()
  try {
    const pending = { status: 'à vérifier', at: new Date() }
    await writeFile(marker, JSON.stringify(pending), { flag: 'wx' })
  } catch (error) {
    if (error.code === 'EEXIST') {
      report('uncertain', filename)
      return 'Une tentative d’envoi existe déjà pour ce formulaire.\n\nVérifie dans Google Forms si la réponse a été enregistrée avant de réessayer.'
    }
    throw error
  }
  try {
    signal?.throwIfAborted()
    await button.click()
    await page.waitForFunction(showsConfirmation, { timeout: 15000, polling: 'mutation' }, formSelector)
  } catch {
    report('uncertain', filename)
    throw new FormError('La confirmation de Google Forms n’a pas été reçue. Vérifie si la réponse a été enregistrée avant de réessayer.')
  }
  const confirmed = { status: 'confirmé', at: new Date() }
  await writeFile(marker, JSON.stringify(confirmed))
  report('confirmed')
  if (onConfirmedAnswers) await onConfirmedAnswers(capturedAnswers)
  return 'Google Forms a confirmé l’envoi.\n\nDélai entre la détection du lien et la confirmation : ' + (Date.now() - receivedAtMs) + ' ms.'
}
