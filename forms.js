import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { decide } from './decisions.js'
import { formId } from './messages.js'
import { normalize } from './profile.js'

const formSelector = 'form[action*="/formResponse"]'
const textSelector = 'textarea, input:not([type]), input[type=text], input[type=email], input[type=number], input[type=tel]'

// Puppeteer exécute cette fonction dans Chrome. Les sélecteurs de Node lui sont passés en arguments.
function readForm(formSelector, textSelector, waitForOptions = false) {
  const form = document.querySelector(formSelector)
  if (!form) throw Error('Formulaire fermé, inaccessible ou connexion Google nécessaire.')

  const controls = form.querySelectorAll('input:not([type=hidden]), textarea, [role=checkbox], [role=radio], [role=listbox]')
  for (const control of controls) {
    if (!control.closest('[role=listitem]') && control.getClientRects().length > 0) {
      throw Error('Un champ hors des questions reconnues doit être vérifié dans Chrome.')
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
    questions.push({ label, required, kind, selector, options: Array.from(options), selected: Array.from(selected), optionsDisabled })
  }
  const title = document.querySelector('[role=heading][aria-level="1"], h1')?.innerText ?? ''
  return { title, questions }
}

async function applyAnswer(item, question, answer) {
  if (answer === null) {
    if (question.required || question.selected.length > 0) {
      if (question.optionsDisabled) throw Error('Choix désactivés dans Google Forms · ' + question.label)
      throw Error('Réponse à préciser dans la fiche : ' + question.label)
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
    throw Error('Cases précochées à vérifier : ' + question.label)
  }
  if (question.kind === 'dropdown') {
    const dropdown = await item.$('[role=listbox]')
    await dropdown.click()
  }
  const handle = await item.evaluateHandle((root, selector, answer) => {
    for (const element of root.querySelectorAll(selector)) {
      const value = element.dataset.value ?? element.dataset.answerValue ?? element.getAttribute('aria-label')
      const available = element.getAttribute('aria-disabled') !== 'true' && element.getClientRects().length > 0
      if (available && value === answer) return element
    }
  }, question.selector, answer)
  const option = handle.asElement()
  if (!option) throw Error('Option indisponible : ' + question.label)
  await option.click()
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

export async function fill(page, profile, ask, deepseek) {
  const id = formId(page.url())
  if (!id) throw Error('Le lien ne conduit pas à un formulaire répondant.')
  const action = await page.$eval(formSelector, form => form.action)
    .catch(() => { throw Error('Formulaire fermé ou connexion Google nécessaire.') })
  const respondentUrl = action.replace(/\/formResponse(?=[/?#]|$)/, '/viewform')
  if (formId(respondentUrl) !== id) throw Error('Destination d’envoi différente du formulaire attendu.')

  let before = await page.evaluate(readForm, formSelector, textSelector)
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
  }
  if (profile.formTitle && normalize(before.title) !== normalize(profile.formTitle)) {
    throw Error('Titre différent du formulaire attendu.')
  }
  if (before.questions.length === 0) throw Error('Aucune question reconnue.')

  const handle = await page.evaluateHandle(() => {
    for (const button of document.querySelectorAll('form [role=button], form button')) {
      const isSubmit = /^(envoyer|submit)$/i.test(button.innerText.trim())
      const available = button.getAttribute('aria-disabled') !== 'true' && button.getClientRects().length > 0
      if (isSubmit && available) return button
    }
  })
  const submitButton = handle.asElement()
  if (!submitButton) throw Error('Bouton Envoyer absent (sections multiples ou langue non prise en charge).')

  const decisionProfile = ask ? { ...profile, model: '' } : profile
  const answers = await Promise.all(before.questions.map(question =>
    decide(question, decisionProfile, undefined, ask ? undefined : deepseek)))
  const items = await page.$$(formSelector + ' [role=listitem]')
  for (const [index, question] of before.questions.entries()) {
    const item = items[index]
    if (!ask || answers[index] !== null || question.kind === 'unsupported') {
      await applyAnswer(item, question, answers[index])
      continue
    }
    let heading = before.title
    do {
      const answer = await ask(question, heading)
      if (answer === null && answers[index] !== null && question.kind === 'text') {
        await applyAnswer(item, question, '')
      }
      answers[index] = answer
      await applyAnswer(item, question, answers[index])
      heading = before.title + '\nGoogle Forms demande de corriger cette réponse.'
    } while (answers[index] !== null && await item.$('[aria-invalid=true], input:invalid, textarea:invalid'))
  }

  const after = await page.evaluate(readForm, formSelector, textSelector)
  if (formId(page.url()) !== id || !answersMatch(before, after, answers)) {
    throw Error('Les valeurs affichées ne correspondent pas à la fiche.')
  }
  if (await page.$('form [aria-invalid=true], form input:invalid, form textarea:invalid')) {
    throw Error('Google Forms signale une réponse invalide.')
  }
  return submitButton
}

function showsConfirmation(formSelector) {
  if (location.origin !== 'https://docs.google.com') return false
  if (!/\/formResponse\/?$/.test(location.pathname) || document.querySelector(formSelector)) return false
  const recorded = /your response has been recorded|votre réponse a (bien )?été enregistrée/i
  return document.querySelector('.vHW8K') !== null || recorded.test(document.body.innerText)
}

export async function processForm(page, url, profile, { submit, directory, ask, deepseek, signal, report = () => {} }, receivedAtMs) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 })
  const id = formId(page.url())
  if (!id) throw Error('Formulaire fermé ou connexion nécessaire. Vérifier la fenêtre Google.')
  report('opened')
  const filename = createHash('sha256').update(id).digest('hex') + '.json'
  const marker = join(directory, filename)
  try {
    const saved = await readFile(marker, 'utf8')
    let confirmed = false
    try { confirmed = JSON.parse(saved)?.status === 'confirmé' } catch {}
    report(confirmed ? 'reserved' : 'uncertain')
    return 'Formulaire déjà traité ou envoi à vérifier.'
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }

  const button = await fill(page, profile, ask, deepseek)
  console.log('Formulaire rempli en %d ms depuis la réception locale.', Date.now() - receivedAtMs)
  if (!submit) {
    report('simulated')
    return 'Simulation terminée, formulaire visible dans Chrome.'
  }

  // Réserver avant le clic empêche un second envoi si la connexion tombe après le premier.
  signal?.throwIfAborted()
  try {
    const pending = { status: 'à vérifier', at: new Date() }
    await writeFile(marker, JSON.stringify(pending), { flag: 'wx' })
  } catch (error) {
    if (error.code === 'EEXIST') {
      report('reserved')
      return 'Envoi déjà réservé.'
    }
    throw error
  }
  try {
    signal?.throwIfAborted()
    await button.click()
    await page.waitForFunction(showsConfirmation, { timeout: 15000, polling: 'mutation' }, formSelector)
  } catch {
    report('uncertain')
    throw Error('Envoi incertain. Vérifier Google avant toute nouvelle tentative.')
  }
  const confirmed = { status: 'confirmé', at: new Date() }
  await writeFile(marker, JSON.stringify(confirmed))
  report('confirmed')
  return 'Réponse confirmée en ' + (Date.now() - receivedAtMs) + ' ms depuis la réception locale.'
}
