import { basename } from 'node:path'
import { assertPdf, normalizeLabel, pdfCandidates } from './documents.js'
import { matchExchangeField } from './exchange-fields.js'
import { matchRankedDestination, rankedDestinationIndex } from './ranked-destinations.js'

export class LocalFormError extends Error {}

const formSelector = 'form[action*="/formResponse"]'
const textSelector = 'textarea, input:not([type]), input[type=text], input[type=email], input[type=number], input[type=tel]'
const formIdentity = url => /^https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?([^/]+)\/(?:viewform|formResponse)(?:[/?#]|$)/.exec(url)?.[1]
const responseUrl = url => (formIdentity(url) && /\/viewform(?:[?#]|$)/.test(url)) || /^https:\/\/forms\.gle\/[^/?#]+(?:[?#]|$)/.test(url)

function inspect() {
  const form = document.querySelector('form[action*="/formResponse"]')
  if (!form) return { error: 'Le formulaire Google est inaccessible.' }
  const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden' && !element.closest('[hidden], [aria-hidden="true"]')
  const value = element => element.dataset.value ?? element.dataset.answerValue ?? element.getAttribute('aria-label') ?? element.innerText.trim()
  const questions = [...form.querySelectorAll('[role=listitem]')].map((item, index) => ({ item, index })).filter(({ item }) => visible(item)).map(({ item, index }) => {
    const heading = item.querySelector('[role=heading], legend')?.innerText ?? ''
    const input = item.querySelector('textarea, input:not([type=hidden])')
    const label = (heading || input?.getAttribute('aria-label') || '').replace(/\s*\*\s*$/, '').trim()
    const required = heading.includes('*') || item.querySelector('[aria-required=true], [required]') !== null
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
    const options = choices.filter(validChoice).map(value)
    const text = item.querySelector('textarea, input:not([type]), input[type=text], input[type=email], input[type=number], input[type=tel]')
    const kind = file ? 'file' : list || options.length ? 'choice' : text ? 'text' : 'unsupported'
    const selectedChoices = choices.filter(element => validChoice(element) && (element.getAttribute('aria-checked') === 'true' || element.getAttribute('aria-selected') === 'true')).map(value)
    const displayed = list?.dataset.value ?? list?.dataset.answerValue ?? list?.getAttribute('aria-valuetext')
    const selected = kind === 'text' ? (text.value ? [text.value] : []) :
      kind === 'file' ? [item, ...item.querySelectorAll('[data-uploaded-file], [data-file-name], [title], [aria-label]')].map(element =>
        element.getAttribute('data-file-name') || element.getAttribute('data-uploaded-file') || element.getAttribute('title') || element.getAttribute('aria-label')).filter(name => /\.pdf$/i.test(name ?? ''))
        .concat([...item.querySelectorAll('input[type=file]')].flatMap(input => [...input.files].map(file => file.name)))
        .concat(item.innerText.split(/\n+/).map(line => line.trim()).filter(line => /^[^\n]+\.pdf$/i.test(line))) :
      selectedChoices.length ? selectedChoices : displayed && !placeholder(displayed) ? [displayed] : []
    return { index, label, required, kind, options, selected, dropdown: !!list, checkbox: selector === '[role=checkbox]', email: text?.name === 'emailAddress' || text?.type === 'email' }
  })
  const buttons = [...form.querySelectorAll('button, [role=button]')].filter(button => visible(button) && !button.disabled && button.getAttribute('aria-disabled') !== 'true')
  const next = buttons.find(button => /^(next|suivant|continuer)$/i.test(button.innerText.trim()))
  const submit = buttons.find(button => /^(submit|envoyer)$/i.test(button.innerText.trim()))
  const title = document.querySelector('h1, [role=heading][aria-level="1"]')?.innerText.trim() ?? ''
  return { title, action:form.action, questions, next: !!next, submit: !!submit, signature: questions.map(question => question.label).join('\u241f') }
}

function memberStatus(value) {
  return /^(nouveau|ancien)(?: membre)?$/.exec(normalizeLabel(value))?.[1] ?? null
}

function matchSaved(question, profile) {
  const fields = profile.fields ?? []
  const label = normalizeLabel(question.label)
  const field = fields.find(field => field.labels?.some(alias => normalizeLabel(alias) === label))
  const values = field ? (field.ranked?.length ? field.ranked : [field.value]).filter(Boolean) : []
  if (question.email && !values.length) {
    const email = fields.find(field => field.labels?.some(alias => /^(email|e mail|adresse e mail|courriel|adresse electronique)$/.test(normalizeLabel(alias))))
    if (email?.value) values.push(email.value)
  }
  if ((profile.destinations?.length || profile.destination) && /^(pays|destination|destination souhaitee|choix du pays|country)$/.test(label)) {
    const countries = profile.destination?.countries ?? []
    const continents = profile.destination?.continents ?? []
    const preferred = (profile.destinations ?? []).map(name => [name]).concat(countries.map(code => {
      try { return [code, new Intl.DisplayNames(['fr'], { type:'region' }).of(code), new Intl.DisplayNames(['en'], { type:'region' }).of(code)] } catch { return [code] }
    }), continents.map(name => [name]))
    if (question.kind === 'text') return preferred[0]?.[0] ?? null
    for (const names of preferred) {
      const matches = question.options.filter(option => names.some(name => normalizeLabel(name) === normalizeLabel(option)))
      if (matches.length === 1) return matches[0]
    }
    return null
  }
  const statusQuestion = /^(vous etes|statut de membre|type de membre)$/.test(label)
  const statusField = statusQuestion && field?.labels?.some(alias => /^(vous etes|statut de membre|type de membre)$/.test(normalizeLabel(alias)))
  if (question.kind === 'text') return values[0] ?? null
  for (const value of values) {
    const matches = question.options.filter(option => normalizeLabel(option) === normalizeLabel(value))
    if (matches.length === 1) return matches[0]
    if (statusField && memberStatus(value)) {
      const equivalents = question.options.filter(option => memberStatus(option) === memberStatus(value))
      if (equivalents.length === 1) return equivalents[0]
    }
  }
  return null
}

async function inspectPage(page, state) {
  if (state.error) return state
  for (const question of state.questions.filter(question => question.dropdown && !question.options.length && !question.selected.length)) {
    const item = (await page.$$(formSelector + ' [role=listitem]'))[question.index]
    const list = await item?.$('[role=listbox]')
    if (!list) continue
    await list.click()
    await page.waitForFunction(root => {
      const list = root.querySelector('[role=listbox]')
      const popup = list?.getAttribute('aria-controls') ? document.getElementById(list.getAttribute('aria-controls')) : null
      const options = list?.getAttribute('aria-controls') ? popup?.querySelectorAll('[role=option]') ?? [] : root.querySelectorAll('[role=option]')
      return [...options].some(option => option.getAttribute('aria-disabled') !== 'true' && (option.dataset.value || option.dataset.answerValue))
    }, { timeout:3000 }, item).catch(() => {})
    const opened = await page.evaluate(inspect)
    const options = opened.questions.find(current => current.index === question.index)?.options ?? []
    question.options = options
    question.kind = options.length ? 'choice' : question.kind
    await list.click().catch(() => {})
  }
  return state
}

async function answerQuestion(page, question, answer, pdfDirectory) {
  const item = (await page.$$(formSelector + ' [role=listitem]')).filter(Boolean)[question.index]
  if (!item) throw new LocalFormError('La question a changé pendant la préparation.')
  if (question.kind === 'text') {
    await item.$eval(textSelector, (input, value) => {
      input.focus()
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles:true }))
      input.dispatchEvent(new Event('change', { bubbles:true }))
      input.blur()
    }, answer)
  } else if (question.kind === 'choice') {
    if (!question.options.includes(answer)) throw new LocalFormError('Choix indisponible : ' + question.label)
    if (question.options.filter(option => option === answer).length !== 1) {
      throw new LocalFormError('Plusieurs choix identiques pour « ' + question.label + ' ». Sélectionne le bon choix directement dans Chrome, puis reprends le formulaire.')
    }
    if (question.dropdown) await (await item.$('[role=listbox]')).click()
    const handle = await page.waitForFunction((root, expected) => {
      const list = root.querySelector('[role=listbox]')
      const popup = list?.getAttribute('aria-controls') ? document.getElementById(list.getAttribute('aria-controls')) : null
      const options = list?.getAttribute('aria-controls') ? [...(popup?.querySelectorAll('[role=option]') ?? [])] : root.querySelectorAll('[role=option], [role=radio], [role=checkbox]')
      for (const element of options) {
        const value = element.dataset.value ?? element.dataset.answerValue ?? element.getAttribute('aria-label') ?? element.innerText.trim()
        if (value === expected && element.getAttribute('aria-disabled') !== 'true' && element.getClientRects().length) return element
      }
    }, { timeout:3000 }, item, answer)
    try { await handle.asElement().click() } finally { await handle.dispose() }
  } else if (question.kind === 'file') {
    await uploadPdf(page, item, answer, pdfDirectory)
  }
}

async function uploadPdf(page, item, path, pdfDirectory) {
  await assertPdf(path, pdfDirectory)
  let input = await item.$('input[type=file]')
  let pickerFrame
  if (!input) {
    const button = await item.evaluateHandle(root => [...root.querySelectorAll('button, [role=button]')].find(element =>
      element.hasAttribute('data-upload') || /^(add file|ajouter un fichier|upload file|importer un fichier)$/i.test(element.innerText.trim()) ||
      /^(add file|ajouter un fichier)$/i.test(element.getAttribute('aria-label') ?? '')))
    try {
      if (!button.asElement()) throw new LocalFormError('Impossible d’ouvrir le sélecteur de fichier Google.')
      await button.asElement().click()
    } finally { await button.dispose() }
    const deadline = Date.now() + 5000
    while (!input && Date.now() < deadline) {
      for (const frame of page.frames()) {
        if (!/^https:\/\/(?:docs|drive)\.google\.com\/picker(?:[/?#]|$)/.test(frame.url())) continue
        input = await frame.$('input[type=file]')
        if (input) { pickerFrame = frame; break }
        await frame.evaluate(() => {
          const tab = [...document.querySelectorAll('[role=tab], button')].find(element => /^(upload|importer|téléverser)$/i.test(element.innerText.trim()))
          tab?.click()
        }).catch(() => {})
      }
      if (!input) await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  if (!input) throw new LocalFormError('Le sélecteur Google ne propose pas de dépôt de fichier local.')
  await input.uploadFile(path)
  const filename = basename(path)
  if (pickerFrame) {
    const deadline = Date.now() + 4000
    while (Date.now() < deadline) {
      if (await item.evaluate((root, name) => root.innerText.includes(name), filename)) break
      const button = await pickerFrame.evaluateHandle(() => [...document.querySelectorAll('button, [role=button]')].find(element =>
        /^(upload|importer|téléverser|select|sélectionner|insérer)$/i.test(element.innerText.trim()) &&
        element.getAttribute('aria-disabled') !== 'true' && element.getClientRects().length))
      try {
        if (button.asElement()) { await button.asElement().click(); break }
      } finally { await button.dispose() }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  await page.waitForFunction((root, name) => {
    const input = root.querySelector('input[type=file]')
    return root.innerText.includes(name) || [...(input?.files ?? [])].some(file => file.name === name)
  }, { timeout:8000 }, item, filename).catch(() => {
    throw new LocalFormError('Google Forms ne confirme pas la pièce jointe « ' + filename + ' ».')
  })
}

async function verify(page, question, answer) {
  const item = (await page.$$(formSelector + ' [role=listitem]'))[question.index]
  if (question.dropdown) {
    await page.waitForFunction((root, expected) => {
      const list = root.querySelector('[role=listbox]')
      if (!list || list.getAttribute('aria-expanded') === 'true') return false
      if (list.dataset.value === expected || list.dataset.answerValue === expected || list.getAttribute('aria-valuetext') === expected) return true
      return [...root.querySelectorAll('[role=option][aria-selected="true"]')].some(option =>
        (option.dataset.value ?? option.dataset.answerValue ?? option.getAttribute('aria-label') ?? option.innerText.trim()) === expected)
    }, { timeout:3000 }, item, answer).catch(() => { throw new LocalFormError('Google Forms n’a pas retenu le choix pour cette liste : ' + question.label) })
  }
  const current = await page.evaluate(inspect)
  const after = current.questions.find(item => item.index === question.index && item.label === question.label)
  if (!after) throw new LocalFormError('La question a changé après la saisie : ' + question.label)
  if (question.kind !== 'file' && (after.selected.length !== 1 || after.selected[0] !== answer)) {
    throw new LocalFormError('Google Forms n’a pas retenu la réponse : ' + question.label)
  }
  if (await item.$('[aria-invalid=true], input:invalid, textarea:invalid')) {
    throw new LocalFormError('Google Forms signale une réponse invalide : ' + question.label)
  }
}

export async function prepareLocalForm(page, job, profile, { ask, pdfDirectory = profile?.pdfDirectory, pdfMappings = profile?.pdfMappings ?? {}, signal, resume = false, onOpened } = {}) {
  if (!responseUrl(job?.url)) throw new LocalFormError('Seul un lien de réponse Google Forms est accepté.')
  signal?.throwIfAborted()
  const requestedId = formIdentity(job.url)
  if (!resume) await page.goto(job.url, { waitUntil:'domcontentloaded', timeout:20000 })
  if (resume && !formIdentity(page.url())) {
    throw new LocalFormError('Termine la connexion ou la vérification Google dans Chrome, puis réessaie.')
  }
  const id = formIdentity(page.url())
  if (!id && /^https:\/\/accounts\.google\.com\//.test(page.url())) {
    throw new LocalFormError('Termine la connexion ou la vérification Google dans Chrome, puis réessaie.')
  }
  if (!id || (requestedId && requestedId !== id)) throw new LocalFormError('Le formulaire ouvert ne correspond pas au lien reçu.')
  await onOpened?.(page.url())
  let section = 0
  const answers = []
  while (section++ < 30) {
    signal?.throwIfAborted()
    const initial = await page.evaluate(inspect)
    if (initial.error) throw new LocalFormError(initial.error)
    if (formIdentity(page.url()) !== id || formIdentity(initial.action) !== id || !/\/formResponse(?:[/?#]|$)/.test(initial.action)) {
      throw new LocalFormError('L’adresse d’envoi Google ne correspond pas au formulaire ouvert.')
    }
    const state = await inspectPage(page, initial)
    if (state.error) throw new LocalFormError(state.error)
    if (formIdentity(page.url()) !== id) throw new LocalFormError('Le formulaire a changé pendant la préparation.')
    if (profile.formTitle && normalizeLabel(state.title) !== normalizeLabel(profile.formTitle)) throw new LocalFormError('Le titre du formulaire diffère de celui du profil.')
    if (!state.questions.length && !state.next && !state.submit) throw new LocalFormError('Aucune question visible dans cette section.')
    for (const question of state.questions) {
      signal?.throwIfAborted()
      if (question.kind === 'unsupported') throw new LocalFormError('Question à remplir manuellement : ' + question.label)
      if (question.selected.length) {
        answers.push({ label:question.label, value:question.selected[0] })
        continue
      }
      if (question.dropdown && !question.options.length) throw new LocalFormError('Les choix de cette liste ne sont pas disponibles dans Google Forms : ' + question.label)
      const ranked = matchRankedDestination(question, profile.destinations)
      const exchange = ranked === undefined ? matchExchangeField(question, profile.fields ?? []) : undefined
      let answer = question.kind === 'file' ? (await pdfCandidates(question, pdfDirectory, pdfMappings)).selected :
        ranked !== undefined ? ranked : exchange !== undefined ? exchange : matchSaved(question, profile)
      if (answer === null && (question.required || question.kind === 'file' || question.kind === 'choice' || rankedDestinationIndex(question.label) !== null)) {
        if (!ask) throw new LocalFormError('Réponse requise : ' + question.label)
        const candidates = question.kind === 'file' ? (await pdfCandidates(question, pdfDirectory, pdfMappings)).candidates : []
        answer = await ask({ ...question, type:question.kind, options:question.kind === 'file' ? candidates : question.options, title:state.title })
      }
      if (answer === null || answer === undefined || answer === '') {
        if (question.required) throw new LocalFormError('Réponse requise : ' + question.label)
        continue
      }
      await answerQuestion(page, question, answer, pdfDirectory)
      await verify(page, question, answer)
      answers.push({ label:question.label, value:question.kind === 'file' ? basename(answer) : answer })
    }
    if (await page.evaluate(() => [...document.querySelectorAll('form[action*="/formResponse"] [aria-invalid=true], form[action*="/formResponse"] input:invalid, form[action*="/formResponse"] textarea:invalid')]
      .some(element => element.getClientRects().length && !element.closest('[hidden], [aria-hidden="true"]')))) {
      throw new LocalFormError('Google Forms signale une réponse invalide dans cette section.')
    }
    if (state.submit) return { status:'ready', title:state.title, answers }
    if (!state.next) throw new LocalFormError('Section suivante introuvable.')
    const marker = await page.evaluate(() => {
      const marker = Math.random().toString(36).slice(2)
      for (const item of document.querySelectorAll('form[action*="/formResponse"] [role=listitem], form[action*="/formResponse"] button, form[action*="/formResponse"] [role=button]')) {
        if (item.getClientRects().length && !item.closest('[hidden], [aria-hidden="true"]')) item.dataset.finemchiPage = marker
      }
      return marker
    })
    await page.evaluate(() => {
      const form = document.querySelector('form[action*="/formResponse"]')
      const button = [...form.querySelectorAll('button, [role=button]')].find(button => /^(next|suivant|continuer)$/i.test(button.innerText.trim()) && button.getClientRects().length && !button.closest('[hidden], [aria-hidden="true"]') && !button.disabled && button.getAttribute('aria-disabled') !== 'true')
      if (button) {
        button.addEventListener('click', event => event.preventDefault(), { once:true })
        button.click()
      }
    })
    await page.waitForFunction(previous => {
      const form = document.querySelector('form[action*="/formResponse"]')
      if (!form) return false
      const first = [...form.querySelectorAll('[role=listitem], button, [role=button]')].find(item => item.getClientRects().length && !item.closest('[hidden], [aria-hidden="true"]'))
      return first && first.dataset.finemchiPage !== previous
    }, { timeout:5000 }, marker).catch(() => { throw new LocalFormError('La section suivante ne s’est pas ouverte. Vérifie les champs dans Chrome.') })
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
    return document.querySelector('.vHW8K') !== null || /your response has been recorded|votre réponse a (bien )?été enregistrée/i.test(document.body.innerText)
  }).catch(() => false)
}
