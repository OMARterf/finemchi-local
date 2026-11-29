const fields = [
  ['Nom', ['Nom', 'Nom de famille', 'Last name']],
  ['Prénom', ['Prénom', 'First name']],
  ['Téléphone', ['Numéro de téléphone', 'Téléphone', 'N° de téléphone']],
  ['Statut', ['Vous êtes', 'Statut de membre', 'Type de membre']],
  ['Année d’études', ['Année universitaire', 'Année d’études', 'Année d’étude']],
  ['Comité local', ['Comité local', 'Comité local (ville)', 'Ville', 'Association']],
  ['Faculté', ['Faculté', 'Université', 'Université d’origine']],
  ['Programme', ['Type de programme', 'Type de programme(s) auquel(s) vous souhaitez participer', 'Programme']],
  ['Adresse e-mail', ['Adresse e-mail', 'Email']],
  ['Numéro étudiant', ['Numéro étudiant', 'Matricule']],
  ['Niveau d’anglais', ['Niveau d’anglais', 'Niveau d\'anglais', 'Niveau en anglais', 'English level']],
  ['Numéro de CIN', ['Numéro de CIN', 'N° CIN', 'CIN', 'Numéro de carte d’identité nationale']],
  ['Ville de résidence', ['Ville de résidence', 'Lieu de résidence', 'Ville d’habitation', 'Ville actuelle', 'City of residence']],
  ['Date de naissance', ['Date de naissance', 'Né(e) le', 'Date of birth', 'Birth date', 'DOB']],
  ['Engagement', ['Engagement', 'Charte']],
  ['Numéro de passeport', ['Numéro de passeport', 'N° de passeport', 'N° passeport', 'Passport number', 'Passport No']]
]
const statusChoices = ['Nouveau membre', 'Ancien membre']
const yearChoices = Array.from({ length: 7 }, (_, index) => [`${index + 1}A`, index === 6 ? '7e année et plus' : `${index + 1}${index === 0 ? 're' : 'e'} année`])
const committeeStep = 5
const facultyStep = 6
const programStep = 7
const englishStep = 10
const birthStep = 13
const engagementStep = 14
const engagementChoice = 'J’accepte les chartes et engagements des formulaires d’échange'

const bridge = window.finemchi
const $ = selector => document.querySelector(selector)
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const icon = name => `<svg class="ico" aria-hidden="true"><use href="#i-${name}"></use></svg>`
const optionsFor = question => (question.options ?? []).map(option => typeof option === 'string'
  ? [option, option]
  : [option.value || option.label, option.label || option.value])
const basename = path => String(path).split(/[\\/]/).pop()
const showValue = value => Array.isArray(value) ? value.join(', ') : value
const questionTitle = question => question.prompt || question.label || question.title || 'Ta réponse'
const checkboxQuestion = question => question.checkbox === true || question.type === 'checkbox'

const modes = {
  off: ['Manuel', 'Ta fiche répond. S’il manque une réponse, tu la saisis.'],
  assisted: ['Assisté', 'L’IA propose. Tu valides ou corriges avec OK.'],
  auto: ['IA', 'L’IA remplit. Tu vérifies et tu envoies dans Chrome.']
}
const providers = { deepseek: 'DeepSeek', cerebras: 'Cerebras' }
const jobStatuses = {
  queued: 'En attente',
  preparing: 'En préparation',
  question: 'Réponse nécessaire',
  ready: 'Prêt à envoyer dans Chrome',
  paused: 'En pause',
  uncertain: 'Envoi à vérifier',
  cancelled: 'Annulé'
}
const browserStatuses = { idle: 'Non ouvert', ready: 'Ouvert', disconnected: 'Fermé' }
const browserModes = { dedicated: 'Chrome dédié', existing: 'Chrome existant' }
const sections = {
  profile: 'Ma fiche',
  destinations: 'Destinations',
  documents: 'Documents',
  ai: 'Assistant IA',
  chrome: 'Chrome'
}

let state
let theme = 'dark'
let view = 'home'
let section = 'profile'
let journalOpen = false
let stateVersion = 0
let activeJobId
let questions = []
let pdfQuestionId
let facultyConfirmed = true
const profileDraft = new Map()
let destinationsDraft
let regionsDraft
let scheduleDraft = { url: '', time: '' }
let scheduleError = ''
let countdownTimer

const rendered = new WeakMap()
const active = () => state.activeJob
const ai = () => state.ai ?? { mode: 'off', provider: 'deepseek' }
const profileFields = () => state.profile?.fields ?? []
const savedField = (current, labels) => current.find(field => field.labels?.some(label => labels.includes(label)))
const exchangeOptions = () => state.exchangeOptions ?? { committees: [], faculties: [], programs: [], englishLevels: [] }
const documentSlots = () => state.documentSlots ?? []
const readyDocuments = () => documentSlots().filter(({ id }) => state.documents?.[id] || state.images?.[id]).length
const searchKey = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const regionNames = new Intl.DisplayNames(['fr'], { type: 'region', fallback: 'none' })
// Codes ISO réservés qui ne désignent pas un pays.
const nonCountries = new Set(['EU', 'EZ', 'QO', 'UN', 'XA', 'XB', 'ZZ'])
const countryNames = [...new Set(Array.from({ length: 676 }, (_, i) => String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26))
  .filter(code => !nonCountries.has(code)).map(code => regionNames.of(code)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'))
const countryByKey = new Map(countryNames.map(name => [searchKey(name), name]))
// Saisies hors liste confirmées par l'utilisateur (contrat libre, détails de période...).
const keptDestinations = new Set()
// Un pays enregistré porte son type d'échange : « France (bilatéral) ».
const exchangeTypes = ['bilatéral', 'unilatéral']
const splitDestination = value => {
  const match = /\s*\((bilatéral|unilatéral)\)$/.exec(value ?? '')
  return match ? [value.slice(0, match.index), match[1]] : [value ?? '', '']
}
const destinationValues = form => {
  const types = new FormData(form).getAll('destinationType')
  return new FormData(form).getAll('destination').map((country, index) => types[index] ? `${country} (${types[index]})` : country)
}

function update(selector, html) {
  const element = $(selector)
  if (rendered.get(element) !== html) {
    const openDetails = [...element.querySelectorAll('details[id][open]')].map(details => details.id)
    element.innerHTML = html
    for (const id of openDetails) {
      const details = document.getElementById(id)
      if (details) details.open = true
    }
    rendered.set(element, html)
  }
}

function notice(message, kind = '') {
  const box = $('#notice')
  box.textContent = message
  box.className = `notice ${kind}`
  box.hidden = false
  clearTimeout(notice.timer)
  notice.timer = setTimeout(() => { box.hidden = true }, 6500)
}

async function run(work, success) {
  try {
    await work()
    if (success) notice(success)
    return true
  } catch (error) {
    notice(error.message || 'Une erreur est survenue.', 'error')
    return false
  }
}

async function receiveResult(work) {
  const version = stateVersion
  const next = await work()
  if (version === stateVersion && next) receiveState(next)
}

function sendAction(action) {
  return receiveResult(() => bridge.dispatch(action))
}

function dispatch(action, success) {
  return run(() => sendAction(action), success)
}

const button = (type, label, classes = '', id) => `<button type="button" class="btn${classes ? ` ${classes}` : ''}" data-action="${type}"${id === undefined ? '' : ` data-job-id="${esc(id)}"`}>${label}</button>`

function setTheme(next) {
  theme = ['dark', 'gray', 'light'].includes(next) ? next : 'dark'
  document.body.dataset.theme = theme
  document.querySelectorAll('[data-theme-set]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.themeSet === theme)))
  syncSegs()
}

// Curseur des sélecteurs : --i = option choisie. Un sélecteur recréé par render() repart de son ancienne place pour glisser.
const segIndex = new Map()
function syncSegs() {
  document.querySelectorAll('.seg').forEach(seg => {
    const buttons = [...seg.querySelectorAll('button')]
    const index = buttons.findIndex(button => button.getAttribute('aria-pressed') === 'true')
    const key = seg.getAttribute('aria-label')
    const before = segIndex.get(key)
    segIndex.set(key, index)
    if (index < 0) return delete seg.dataset.thumb
    seg.style.setProperty('--n', buttons.length)
    if (!('thumb' in seg.dataset) && before >= 0 && before !== index) {
      seg.style.setProperty('--i', before)
      seg.dataset.thumb = ''
      getComputedStyle(seg, '::before').transform // fige la position de départ avant de bouger
    }
    seg.dataset.thumb = ''
    seg.style.setProperty('--i', index)
  })
}

function switchTheme(next) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  if (next === theme || still || !document.startViewTransition) return setTheme(next)
  document.startViewTransition(() => setTheme(next))
}

function setBackground(next) {
  const background = next === 'plain' ? 'plain' : 'dots'
  document.body.dataset.bg = background
  document.querySelectorAll('[data-bg-set]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.bgSet === background)))
  syncSegs()
}

const eventTime = t => { const date = new Date(t); return date.toLocaleTimeString('fr-FR') + '.' + String(date.getMilliseconds()).padStart(3, '0') }
const eventsText = () => (state?.events ?? []).map(event => `${eventTime(event.t)} [${event.kind}] ${event.text}${event.n > 1 ? ` ×${event.n}` : ''}`).join('\n')

function setJournal(open) {
  journalOpen = open
  const journal = $('#journal')
  journal.classList.toggle('open', open)
  journal.inert = !open
  journal.setAttribute('aria-hidden', String(!open))
  const toggle = $('[aria-controls="journal"]')
  toggle.setAttribute('aria-expanded', String(open))
  if (open) $('#journal button').focus()
  else toggle.focus()
}

function aiStatusText(code) {
  if (!code) return ''
  if (code === 'ok') return 'Clé IA vérifiée'
  const http = /^http (\d+)$/.exec(code)
  if (http) {
    if (http[1] === '402') return 'Crédit du fournisseur épuisé'
    if (['400', '404'].includes(http[1])) return `Modèle ou requête refusé par le fournisseur (HTTP ${http[1]})`
    return ['401', '403'].includes(http[1]) ? 'Clé API refusée' : `Erreur du fournisseur (HTTP ${http[1]})`
  }
  return { timeout: 'Délai dépassé', invalid: 'Réponse illisible', network: 'Fournisseur injoignable', 'no-key': 'Aucune clé API' }[code] || ''
}

function aiReadiness() {
  if (ai().mode === 'off') return ['off', 'Mode Manuel']
  const code = state.aiStatus
  const text = aiStatusText(code)
  if (code === 'ok') return ['ok', text]
  if (['http 401', 'http 403', 'no-key'].includes(code)) return ['bad', text]
  return ['warn', text || 'Clé pas encore testée']
}

function steps(status) {
  const current = { preparing: 1, question: 2, ready: 3, paused: 1, uncertain: 3 }[status] ?? 0
  const labels = ['Lien reçu', 'Remplissage', 'Questions', 'Prêt']
  return formSteps(labels, current, ['question', 'paused', 'uncertain'].includes(status) ? 'now attention' : 'now')
}

function formSteps(labels, current, currentClass = 'now') {
  return `<ol class="steps" aria-label="Étapes du formulaire">${labels.map((label, index) => {
    const classes = index < current ? 'done' : index === current ? currentClass : ''
    return `<li class="${classes}"${index === current ? ' aria-current="step"' : ''}>${index < current ? `<span class="tick">${icon('ok')}</span>` : ''}<span class="step-label">${index + 1} ${esc(label)}</span></li>`
  }).join('')}</ol>`
}

const plannedTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' })
const openedTime = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })

function scheduleTimestamp(time) {
  if (!time) return null
  const [hours, minutes] = time.split(':').map(Number)
  const now = Date.now()
  const at = new Date(now)
  at.setHours(hours, minutes, 0, 0)
  if (at.getTime() < now - 3600000) {
    at.setDate(at.getDate() + 1)
    at.setHours(hours, minutes, 0, 0)
  }
  return at.getTime()
}

function scheduleSteps(schedule, status) {
  const abandoned = schedule.status === 'abandoned'
  const current = abandoned ? 1 : schedule.status === 'open' ? (status === 'ready' || status === 'uncertain' ? 3 : 2) : Number(schedule.reloads > 0)
  const labels = ['Ouverture', abandoned ? 'Abandon après 1 h' : 'Rechargement', 'Remplissage', 'Prêt']
  return formSteps(labels, current, abandoned ? 'stopped' : 'now')
}

function scheduleInfo(schedule) {
  return `<div class="schedule-info">
    <span>Ouverture prévue <b class="mono">${esc(plannedTime.format(schedule.at))}</b></span>
    <span>Rechargements <b class="mono">${esc(schedule.reloads)}</b></span>
    ${schedule.openedAt != null ? `<span>Ouvert à <b class="mono">${esc(openedTime.format(schedule.openedAt))}</b></span>` : ''}
  </div>`
}

function scheduleCard(schedule) {
  if (!schedule) return `<h1>Programmer un formulaire</h1>
    <p class="lede">Colle le lien et l’heure d’ouverture. Finemchi recharge le lien jusqu’à ce que le formulaire s’ouvre, puis le remplit.</p>
    <form id="schedule-form" class="schedule-plan" novalidate>
      <div class="field">
        <label for="schedule-url">Lien du formulaire</label>
        <input id="schedule-url" name="url" type="url" value="${esc(scheduleDraft.url)}" placeholder="https://forms.gle/…" spellcheck="false" aria-describedby="schedule-error"${scheduleError ? ' aria-invalid="true"' : ''}>
        <p id="schedule-error" class="error-text" role="alert"${scheduleError ? '' : ' hidden'}>${esc(scheduleError)}</p>
      </div>
      <div class="field">
        <label for="schedule-time">Heure d’ouverture</label>
        <input id="schedule-time" name="time" type="time" value="${esc(scheduleDraft.time)}" class="mono">
      </div>
      <div class="schedule-submit"><button type="submit" class="btn go">Programmer</button><p class="note">Si le formulaire ne s’ouvre pas dans l’heure, Finemchi abandonne.</p></div>
    </form>`
  if (schedule.status === 'open') return scheduleInfo(schedule) + currentForm(schedule)
  const abandoned = schedule.status === 'abandoned'
  return `${scheduleInfo(schedule)}
    <h1 id="schedule-heading">${abandoned ? 'Formulaire abandonné' : 'En attente de l’ouverture'}</h1>
    ${scheduleSteps(schedule)}
    <div class="schedule-wait${abandoned ? ' stopped' : ''}">
      ${abandoned ? '<p>Aucune ouverture en 1 h.</p>' : `<div id="schedule-countdown">
        <div class="note">Ouverture dans</div>
        <div class="schedule-count mono" id="schedule-count"></div>
      </div><span id="schedule-state" class="schedule-state mono"></span>`}
      ${schedule.error ? `<p class="error-text">${esc(schedule.error)}</p>` : ''}
      <div class="actions">${abandoned ? button('schedule.reprogram', 'Reprogrammer', 'go') : button('schedule.reloadNow', 'Recharger maintenant') + button('schedule.cancel', 'Annuler', 'quiet danger')}</div>
    </div>`
}

// État affiché par le personnage pixel (pixel.js).
function mascotState() {
  const schedule = state.schedule
  const job = active()
  if (schedule?.status === 'abandoned') return 'sad'
  if (job) return { preparing: 'fill', question: 'ask', paused: 'ask', uncertain: 'ask', ready: 'ready' }[job.status] ?? 'idle'
  if (schedule?.status === 'open') return 'fill'
  if (schedule) return schedule.status === 'reloading' || schedule.at <= Date.now() ? 'reload' : 'wait'
  return 'idle'
}

// Pose le personnage sur la ligne de l'étape en cours (centre de l'étape, pieds sur la ligne).
function placeMascot() {
  const stage = $('.mascot-stage')
  const step = view === 'home' && $('#current-form .steps [aria-current]')
  if (!stage) return
  if (!step) return delete stage.dataset.on
  stage.dataset.on = ''
  const frame = $('.work')
  const work = frame.getBoundingClientRect()
  const box = step.getBoundingClientRect()
  // left/top se comptent depuis l'intérieur de la bordure du cadre (clientLeft/clientTop).
  stage.style.left = `${box.left - work.left - frame.clientLeft + box.width / 2}px`
  stage.style.top = `${box.top - work.top - frame.clientTop}px`
}
addEventListener('resize', () => placeMascot())

function updateCountdown() {
  if (state) window.pixel?.mascot(mascotState())
  const count = $('#schedule-count')
  if (!count) return
  const { at, reloads, status } = state.schedule
  const seconds = Math.max(0, Math.ceil((at - Date.now()) / 1000))
  const before = seconds > 0
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600))
  count.textContent = parts.map(part => String(part).padStart(2, '0')).join(':')
  $('#schedule-countdown').hidden = !before
  $('#schedule-heading').textContent = before ? 'En attente de l’ouverture' : 'Le formulaire n’est pas encore ouvert'
  const badge = $('#schedule-state')
  const reloading = !before || status === 'reloading'
  badge.textContent = reloading ? `Rechargement n° ${reloads}` : 'En attente'
  badge.classList.toggle('reloading', reloading)
}

function jobNotes(job) {
  return [
    ['error-text', ['paused', 'uncertain'].includes(job.status) ? job.error : ''],
    ['notice-text', job.notice],
    ['note', job.empty?.length ? `Questions laissées vides · ${job.empty.join(', ')}` : '']
  ].filter(([, value]) => value).map(([classes, value]) => `<p class="${classes}">${esc(value)}</p>`).join('') +
    (job.invented?.length ? `<div class="ai-check">${icon('warn')}<div><strong>${job.invented.length === 1 ? 'Réponse proposée' : 'Réponses proposées'} par l’IA à vérifier</strong>${job.invented.map(text => `<p>${esc(text)}</p>`).join('')}</div></div>` : '')
}

function jobActions(job, isActive) {
  return [
    isActive && button('browser.show', `${icon('open')}Afficher dans Chrome`, job.status === 'ready' ? 'go' : ''),
    job.status === 'paused' && button('form.resume', 'Reprendre', 'go', job.id),
    job.status === 'uncertain' && button('form.confirmManual', 'J’ai vérifié l’envoi', 'go', job.id),
    job.status === 'uncertain' && button('form.retry', 'Préparer à nouveau', '', job.id),
    button('form.cancel', 'Annuler', 'quiet danger', job.id)
  ].filter(Boolean).join('')
}

const duration = ms => {
  const seconds = ms / 1000
  if (seconds < 60) return seconds.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' s'
  return `${Math.floor(seconds / 60)} min ${String(Math.round(seconds % 60)).padStart(2, '0')} s`
}
// Durée du run : temps total de préparation, et part passée à attendre les réponses aux questions.
const runTime = timing => timing ? `<p class="run-time">Rempli en <strong>${duration(timing.total)}</strong>${timing.waiting >= 1000 ? `, dont ${duration(timing.waiting)} à répondre aux questions` : ''}.</p>` : ''

function currentForm(schedule) {
  const job = active()
  if (!job) return schedule ? `<h1>Remplissage en cours</h1>${scheduleSteps(schedule, 'preparing')}<div class="progress" role="progressbar" aria-label="Remplissage en cours"><i></i><i></i><i></i><i></i></div>` : ''
  const count = questions.filter(question => question.status === 'open').length
  const heading = {
    queued: jobStatuses.queued,
    preparing: 'Remplissage en cours',
    ready: job.notice || job.empty?.length ? 'Prêt dans Chrome' : 'Tout est rempli',
    question: 'Application des réponses',
    paused: 'Formulaire en pause',
    uncertain: jobStatuses.uncertain
  }[job.status] ?? 'Formulaire en cours'
  const title = count ? `<span class="n">${count}</span> ${count === 1 ? 'question' : 'questions'} à répondre` : heading
  return `<h1>${title}</h1>
    <p class="job-title">${esc(job.title || questions[0]?.title || job.url)}</p>
    ${schedule ? scheduleSteps(schedule, job.status) : steps(job.status)}
    ${job.status === 'preparing' ? '<div class="progress" role="progressbar" aria-label="Remplissage en cours"><i></i><i></i><i></i><i></i></div>' : ''}
    ${jobNotes(job)}
    ${job.status === 'ready' ? `<div class="all-done"><p>${job.notice || job.empty?.length ? 'Vérifie les réponses, puis continue dans Chrome.' : 'Il ne reste qu’à cliquer sur <strong>Envoyer</strong> dans Chrome.'}</p>${runTime(job.timing)}<div class="actions job-actions">${jobActions(job, true)}</div></div>` : ''}`
}

function jobLists() {
  const parked = state.parked ?? []
  const queued = state.queue ?? []
  const cancelled = state.cancelled ?? []
  const count = parked.length + queued.length
  const title = job => esc(job.title || job.url || 'Formulaire')
  const status = job => `<span class="job-status">${esc(jobStatuses[job.status] ?? jobStatuses.queued)}</span>`
  return `${count ? `<details class="more job-list" id="waiting-jobs">
      <summary>${count} formulaire${count === 1 ? '' : 's'} en attente</summary>
      <ul>${parked.map(job => `<li>${title(job)} · ${status(job)}${jobNotes(job)}<div class="actions">${jobActions(job, false)}</div></li>`).join('')}
        ${queued.map(job => `<li>${title(job)} · ${status(job)}</li>`).join('')}</ul>
    </details>` : ''}
    ${cancelled.length ? `<details class="more job-list" id="cancelled-jobs">
      <summary>${cancelled.length} formulaire${cancelled.length === 1 ? ' annulé' : 's annulés'} · <span class="show-details">Afficher</span><span class="hide-details">Masquer</span></summary>
      <ul>${cancelled.map(job => `<li>${title(job)}<div class="actions">${button('form.relaunch', 'Relancer', '', job.id)}</div></li>`).join('')}</ul>
    </details>` : ''}`.trim()
}

function readiness() {
  const required = fields.slice(0, englishStep)
  const filled = required.filter(([, labels]) => savedField(profileFields(), labels)?.value?.trim()).length
  const countries = (state.destinations ?? []).filter(value => value.trim()).length
  const regions = (state.regions ?? []).length
  const ready = readyDocuments()
  const items = [
    ['profile', 'Fiche', filled === required.length ? ['ok', 'Remplie'] : ['warn', `${filled}/${required.length} champs`]],
    ['destinations', 'Pays', [countries || regions ? 'ok' : 'warn', `${countries} pays · ${regions} région${regions > 1 ? 's' : ''}`]],
    ['ai', providers[ai().provider] ?? 'IA', aiReadiness()],
    ['documents', 'PDF', [ready === documentSlots().length ? 'ok' : 'warn', `${ready}/${documentSlots().length} prêts`]]
  ]
  const allGood = items.every(([, , [status]]) => status === 'ok' || status === 'off')
  return `<section class="frame readiness"><h2>${icon(allGood ? 'ok' : 'gear')}${allGood ? 'Tout est prêt' : 'Tout est prêt ?'}<span class="readiness-doctor" data-state="${allGood ? 'ready' : 'incomplete'}" aria-hidden="true"></span></h2>
    <div class="pills">${items.map(([id, label, [status, text]]) => `<button type="button" class="pill ${status}" data-section="${id}">
      <span class="dot" aria-hidden="true"></span><b>${esc(label)}</b><span>${esc(text)}</span></button>`).join('')}</div>
  </section>`
}

function homeSide() {
  const job = active()
  const schedule = state.schedule
  const answers = job?.answers ?? []
  const mode = modes[ai().mode] ?? modes.off
  const ready = readyDocuments()
  const scheduledJob = schedule?.status === 'open' && schedule.url === job?.url
  const link = (url, suffix = '') => `<div class="linkbox">${icon('link')}<span class="u mono" title="${esc(url)}">${esc(url.replace(/^https?:\/\//, ''))}</span></div>
    <div class="link-actions">${button('open-link' + suffix, `${icon('open')}Ouvrir`)}${button('copy-link' + suffix, `${icon('copy')}Copier`)}</div>`
  const filled = `<details class="more" id="filled-answers">
        <summary>${answers.length} champ${answers.length === 1 ? ' rempli' : 's remplis'} depuis ta fiche</summary>
        ${answers.length ? `<div class="filled">${answers.map(({ label, value }) => `<div><span>${esc(label)}</span><span title="${esc(showValue(value))}">${esc(showValue(value))}</span></div>`).join('')}</div>` : ''}
      </details>`
  return `${job ? '' : readiness()}<section class="frame"><h2>${icon('cal')}Formulaire programmé</h2>
    ${schedule ? link(schedule.url, '-scheduled') : '<div class="empty">Aucun formulaire programmé.</div>'}
    ${scheduledJob ? filled : ''}</section>
    ${job && !scheduledJob ? `<section class="frame"><h2>${icon('link')}Lien reçu</h2>${link(job.url)}${filled}</section>` : ''}
    <section class="kvs frame"><h2>${icon('gear')}Réglages actifs</h2>
      <div><div class="k">Mode</div><div class="perch"><div class="student" data-student aria-hidden="true"></div></div><div class="seg wide" role="group" aria-label="Mode">
        ${Object.entries(modes).map(([value, [label]]) => `<button data-mode="${value}" aria-pressed="${value === ai().mode}">${label}</button>`).join('')}
      </div><p class="mode-help">${mode[1]}</p>
      ${ai().mode !== 'off' && ai().keyPresent === false ? '<p class="note notice-text">Sans clé API, Finemchi utilise le mode Manuel.</p>' : ''}</div>
      <div class="docs"><div class="k">${icon('file')}Documents</div><div class="line" id="documents-status">
        <span class="dot${ready < documentSlots().length ? ' warn' : ''}" aria-hidden="true"></span><span><span class="mono">${ready}/${documentSlots().length}</span> documents prêts</span>
        <span class="cells" aria-hidden="true">${Array.from({ length: 5 }, (_, index) => `<i${index < ready ? ' class="on"' : ''}></i>`).join('')}</span>
        <button class="linkish ${ready < 5 ? 'warn' : 'ok'}" data-section="documents">${ready < 5 ? 'à compléter' : 'ok'}</button>
      </div></div>
      <button class="linkish" data-view="settings">Tous les réglages</button>
    </section>`
}

const aiIcon = `<span class="ai" role="img" aria-label="Proposé par l’IA" title="Proposé par l’IA">${icon('ai')}</span>`
const suggestionFor = question => question.suggestedAnswer
const suggestedValues = question => {
  const value = question.answer ?? suggestionFor(question) ?? ''
  return Array.isArray(value) ? value : [value]
}

function questionOptions(question, name, isPdf = false) {
  const values = suggestedValues(question)
  const checkbox = checkboxQuestion(question)
  const options = optionsFor(question)
  const preferred = values.find(value => options.some(([option]) => option === value))
  return options.map(([value, label], index) => {
    const selected = checkbox ? values.includes(value) : value === preferred || (isPdf && preferred === undefined && index === 0)
    return `<label class="opt"><input type="${checkbox ? 'checkbox' : 'radio'}" name="${name}" value="${esc(value)}"${selected ? ' checked' : ''}${!checkbox && question.required && !isPdf ? ' required' : ''}>
      <span${isPdf ? ' class="pdf-name"' : ''}>${esc(isPdf && label === value ? basename(value) : label)}</span>
      ${selected && question.answer == null && suggestionFor(question) != null ? aiIcon : ''}</label>`
  }).join('')
}

function questionCard(question) {
  const title = questionTitle(question)
  const id = esc(question.id)
  const labelId = `question-title-${id}`
  const helpId = `question-help-${id}`
  const description = question.description ? `<p class="help" id="${helpId}">${esc(question.description)}</p>` : ''
  const heading = `<h2 class="q" id="${labelId}">${esc(title)}</h2>${description}`
  const error = '<p class="error-text question-error" role="alert" hidden></p>'
  if (question.type === 'file') return `<div class="qcard file-q" data-question="${id}">${icon('file')}<div>${heading}${error}</div>
    <div class="qfoot">${button('choose-question-pdf', 'Choisir un PDF', 'go', question.id)}</div></div>`
  const optionGroup = checkboxQuestion(question) || question.type === 'choice' || question.options?.length
  const type = ['date', 'time'].includes(question.type) ? question.type : 'text'
  const hasSuggestion = suggestionFor(question) != null
  const labelled = `aria-labelledby="${labelId}"${description ? ` aria-describedby="${helpId}"` : ''}`
  const control = optionGroup
    ? `<div class="opts" role="${checkboxQuestion(question) ? 'group' : 'radiogroup'}" ${labelled}>${questionOptions(question, 'answer')}</div>`
    : `<input class="question-input" type="${type}" name="answer" ${labelled} value="${esc(showValue(suggestedValues(question)))}" placeholder="Ta réponse" autocomplete="off"${question.required ? ' required' : ''}>${hasSuggestion && question.answer == null ? aiIcon : ''}`
  return `<form class="qcard" data-question="${id}">
    ${heading}
    ${question.suggestedQuestion ? `<p class="help">${esc(question.suggestedQuestion)}</p>` : ''}
    <div class="answer">${control}</div>
    ${error}
    ${hasSuggestion && question.suggestionInvented ? '<p class="help">Proposition de l’IA à vérifier.</p>' : ''}
    ${hasSuggestion && question.suggestionSources?.length ? `<p class="help">Champs utilisés · ${esc(question.suggestionSources.join(', '))}</p>` : ''}
    <div class="qfoot">
      ${!checkboxQuestion(question) || question.rememberSuggestion ? `<div class="question-flags">
        ${!checkboxQuestion(question) ? '<label><input type="checkbox" name="saveAnswer"> Retenir cette réponse pour les prochains formulaires</label>' : ''}
        ${question.rememberSuggestion ? '<label><input type="checkbox" name="remember"> Mémoriser cette correspondance si tu gardes la réponse proposée</label>' : ''}
      </div>` : ''}
      <button class="btn go" type="submit">OK</button>
    </div>
  </form>`
}

function answeredRows() {
  return questions.filter(question => question.status === 'done').map(question => {
    const { answer } = question
    const title = questionTitle(question)
    const value = question.type === 'file' && answer ? basename(answer) : showValue(answer)
    const edit = active()?.status === 'question' ? button('question.edit', 'Modifier', 'quiet', question.id) : ''
    return `<div class="done-row"><span class="ok">${icon('ok')}</span><span title="${esc(title)}">${esc(title)}</span><b title="${esc(value || 'Laissé vide')}">${esc(value || 'Laissé vide')}</b>${edit}</div>`
  }).join('')
}

function renderQuestions() {
  const list = $('#questions')
  const pending = questions.filter(question => question.status !== 'done')
  const cards = new Map([...list.children].map(card => [card.dataset.question, card]))
  for (const [id, card] of cards) if (!pending.some(question => question.id === id)) card.remove()
  let next = list.firstElementChild
  for (const question of pending) {
    let card = cards.get(question.id)
    if (!card) {
      const template = document.createElement('template')
      template.innerHTML = questionCard(question)
      card = template.content.firstElementChild
    }
    if (card !== next) list.insertBefore(card, next)
    next = card.nextElementSibling
    const error = card.querySelector('.question-error')
    error.textContent = question.error || ''
    error.hidden = !question.error
    card.querySelector('button').disabled = question.status === 'applying'
  }
  update('#answered', answeredRows())
}

// Bilan avant lancement : chaque champ de la fiche encore vide, posé comme une question.
function checkupItems() {
  if (active()) return []
  const items = fields.flatMap(([label, labels], index) =>
    savedField(profileFields(), labels)?.value?.trim() ? [] : [{ id: String(index), label, index }])
  if (!(state.destinations ?? []).some(value => value.trim())) items.push({ id: 'destinations', label: 'Destinations' })
  if (!(state.regions ?? []).length) items.push({ id: 'regions', label: 'Régions préférées' })
  return items
}

function checkupCard({ id, label, index }) {
  const labelId = `checkup-title-${id}`
  const heading = `<p class="q" id="${labelId}">${esc(label)}</p><p class="help">Info du compte à compléter avant le lancement.</p>`
  // La faculté demande une confirmation et les destinations un classement : on renvoie vers leur réglage.
  if (index === undefined || index === facultyStep) return `<div class="qcard checkup" data-checkup="${id}">${heading}
    <div class="qfoot"><button type="button" class="btn go" data-section="${index === undefined ? 'destinations' : 'profile'}">Compléter</button></div></div>`
  const { committees, programs, englishLevels } = exchangeOptions()
  const choices = {
    3: statusChoices.map(value => [value, value]),
    4: yearChoices,
    [committeeStep]: committees.map(item => [item.city, `${item.city} — ${item.association}`]),
    [programStep]: programs.map(value => [value, value]),
    [englishStep]: englishLevels.map(value => [value, value]),
    [engagementStep]: [[engagementChoice, engagementChoice]]
  }[index]
  const attrs = `name="answer" aria-labelledby="${labelId}"`
  const control = choices ? `<select ${attrs}>${optionsMarkup(choices, '')}</select>`
    : `<input class="question-input" ${attrs} type="${index === birthStep ? 'date' : 'text'}" placeholder="Ta réponse" autocomplete="off">`
  return `<form class="qcard checkup" data-checkup="${id}">${heading}<div class="answer">${control}</div>
    <div class="qfoot"><button class="btn go" type="submit">OK</button></div></form>`
}

function renderCheckup() {
  const list = $('#checkup')
  const items = checkupItems()
  const cards = new Map([...list.children].map(card => [card.dataset.checkup, card]))
  // Les cartes déjà affichées restent en place pour ne pas effacer une saisie en cours.
  for (const [id, card] of cards) if (!items.some(item => item.id === id)) card.remove()
  for (const item of items) {
    if (cards.has(item.id)) continue
    const template = document.createElement('template')
    template.innerHTML = checkupCard(item)
    list.append(template.content.firstElementChild)
  }
}

async function saveCheckup(form) {
  const index = Number(form.dataset.checkup)
  const value = String(new FormData(form).get('answer') ?? '').trim()
  if (!value) return notice('Réponds avant de valider.', 'error')
  const [label, labels] = fields[index]
  const saved = profileFields().map(field => ({ ...field }))
  const field = savedField(saved, labels)
  if (field) {
    delete field.ranked
    field.value = value
    field.labels = [...new Set([...field.labels, ...labels])]
  } else saved.push({ labels, value })
  await dispatch({ type: 'profile.save', profile: { ...state.profile, fields: saved } }, `${label} enregistré.`)
}

function openPdfDialog(question) {
  if (!question || question.status !== 'open' || $('#pdf-dialog').open) return
  pdfQuestionId = question.id
  update('#pdf-question', `<small>Question du formulaire</small>${esc(questionTitle(question))}
    ${question.description ? `<small>${esc(question.description)}</small>` : ''}`)
  $('#pdf-opts').innerHTML = questionOptions(question, 'pdf', true) || '<p class="empty">Aucun PDF disponible dans tes documents.</p>'
  $('#pdf-dialog').showModal()
  renderPdfDialog()
}

function renderPdfDialog() {
  if (!$('#pdf-dialog').open) return
  const question = questions.find(question => question.id === pdfQuestionId)
  if (!question || question.status === 'done' || view !== 'home') return $('#pdf-dialog').close()
  $('#pdf-error').textContent = question.error || ''
  $('#pdf-error').hidden = !question.error
  $('#pdf-ok').disabled = question.status === 'applying' || !question.options?.length
  $('[data-action=skip-pdf]').disabled = question.status === 'applying'
}

async function answerQuestion(id, answer, saveAnswer = false, remember = false) {
  const question = questions.find(question => question.id === id)
  if (question?.status !== 'open') return
  try {
    await sendAction({ type: 'question.answer', id, answer, saveAnswer, remember })
  } catch (error) {
    if (question.type === 'file' && $('#pdf-dialog').open && pdfQuestionId === id) {
      $('#pdf-error').textContent = error.message
      $('#pdf-error').hidden = false
    } else {
      notice(error.message || 'Une erreur est survenue.', 'error')
    }
  }
}

function optionsMarkup(options, current, placeholder = 'Choisir…') {
  const choices = current && !options.some(([value]) => value === current)
    ? [[current, `Valeur enregistrée · ${current}`], ...options]
    : options
  return `<option value="">${placeholder}</option>${choices.map(([value, label]) =>
    `<option value="${esc(value)}"${value === current ? ' selected' : ''}>${esc(label)}</option>`).join('')}`
}

function profileValues() {
  return fields.map(([, labels], index) => {
    if (profileDraft.has(index)) return profileDraft.get(index)
    const saved = savedField(profileFields(), labels)?.value ?? ''
    if (index === programStep && !exchangeOptions().programs.includes(saved)) return ''
    if (index === englishStep && !exchangeOptions().englishLevels.includes(saved)) return ''
    if (index !== committeeStep) return saved
    const committee = exchangeOptions().committees.find(item =>
      [item.city, item.association, ...(item.aliases ?? [])].some(name => name.toLocaleLowerCase('fr') === saved.toLocaleLowerCase('fr')))
    return committee?.city ?? saved
  })
}

function profileView() {
  const { committees, programs, englishLevels } = exchangeOptions()
  const choices = {
    3: statusChoices.map(value => [value, value]),
    4: yearChoices,
    [committeeStep]: committees.map(item => [item.city, `${item.city} — ${item.association}`]),
    [programStep]: programs.map(value => [value, value]),
    [englishStep]: englishLevels.map(value => [value, value]),
    [engagementStep]: [[engagementChoice, engagementChoice]]
  }
  const values = profileValues()
  const rows = fields.map(([label], index) => {
    const id = `profile-${index}`
    const attrs = `id="${id}" data-profile-field="${index}"`
    const value = values[index]
    return `<label for="${id}">${esc(label)}</label>
      ${choices[index] ? `<select ${attrs}>${optionsMarkup(choices[index], value)}</select>`
        : `<input ${attrs} type="${index === birthStep ? 'date' : 'text'}" value="${esc(value)}" autocomplete="off"${index === facultyStep ? ' aria-describedby="faculty-options"' : ''}>`}
      ${index === facultyStep ? '<div id="faculty-options" class="faculty-options" aria-live="polite"></div>' : ''}`
  })
  return `<h1>Ma fiche</h1><p>Tes réponses de base, reprises dans chaque formulaire.</p>
    <form id="profile-form">
      <div class="kv">${rows.slice(0, englishStep).join('')}</div>
      <h3>Facultatif</h3><div class="kv">${rows.slice(englishStep).join('')}</div>
      <div class="actions"><button class="btn go" type="submit">Enregistrer ma fiche</button></div>
    </form>`
}

function renderFacultyOptions() {
  const input = $(`#profile-${facultyStep}`)
  const value = input.value.trim()
  if (facultyConfirmed && value) {
    update('#faculty-options', `<p class="note">Faculté confirmée · <strong>${esc(value)}</strong></p>${button('faculty-change', 'Choisir une autre faculté', 'quiet')}`)
    return
  }
  if (!value) {
    update('#faculty-options', '<p class="note">Saisis le nom ou le sigle de ta faculté.</p>')
    return
  }
  const query = searchKey(value)
  const matches = exchangeOptions().faculties.filter(name => searchKey(name).includes(query))
  const exact = matches.some(name => searchKey(name) === query)
  update('#faculty-options', `<div class="faculty-suggestions">${matches.map(name => `<button type="button" class="btn" data-faculty-value="${esc(name)}">${esc(name)}</button>`).join('')}</div>
    ${value && !exact ? button('faculty-confirm-custom', `Garder « ${esc(value)} » comme faculté`) : ''}`)
}

function confirmFaculty(value) {
  profileDraft.set(facultyStep, value)
  $(`#profile-${facultyStep}`).value = value
  facultyConfirmed = Boolean(value)
  renderFacultyOptions()
}

async function saveProfile() {
  const draft = profileValues()
  const faculty = $(`#profile-${facultyStep}`)
  if (draft[facultyStep].trim() && !facultyConfirmed) {
    notice('Choisis une suggestion ou confirme explicitement ta faculté.', 'error')
    faculty.focus()
    return
  }
  const saved = profileFields().map(field => ({ ...field }))
  fields.forEach(([, labels], index) => {
    const value = draft[index].trim()
    const field = savedField(saved, labels)
    if (field) {
      if (field.value !== value) delete field.ranked
      field.value = value
      field.labels = [...new Set([...field.labels, ...labels])]
    } else saved.push({ labels, value })
  })
  const profile = { ...state.profile, fields: saved }
  if (await dispatch({ type: 'profile.save', profile }, 'Fiche enregistrée.')) {
    for (const [index, value] of profileDraft) {
      if (value === draft[index]) profileDraft.delete(index)
    }
  }
}

function destinationsView() {
  const values = destinationsDraft ?? state.destinations ?? []
  const regionOptions = (state.regionOptions ?? []).map(({ id, label }) => [id, label])
  for (const value of state.destinations ?? []) if (value.trim()) keptDestinations.add(searchKey(splitDestination(value)[0]))
  return `<h1>Destinations</h1><p>Trois choix, du 1er au 3e, chacun en bilatéral ou en unilatéral. Une ligne vide = Aucun.</p>
    <form id="destinations-form">
      <div class="kv">${['1er', '2e', '3e'].map((rank, index) => `<label for="dest-${index}">${rank} choix</label>
        <div class="dest-row"><input id="dest-${index}" name="destination" value="${esc(splitDestination(values[index])[0])}" placeholder="Aucun" list="country-list" autocomplete="off" aria-describedby="dest-error">
        <select id="dest-type-${index}" name="destinationType" aria-label="Type d’échange du ${rank} choix" aria-describedby="dest-error">${optionsMarkup(exchangeTypes.map(type => [type, type[0].toUpperCase() + type.slice(1)]), splitDestination(values[index])[1], 'Type…')}</select></div>`).join('')}</div>
      <datalist id="country-list">${countryNames.map(name => `<option value="${esc(name)}">`).join('')}</datalist>
      <p id="dest-error" class="error-text" aria-live="polite"></p>
      <div id="dest-keep" class="faculty-suggestions"></div>
      <div class="actions"><button class="btn go" type="submit">Enregistrer le classement</button></div>
    </form>
    <h3 id="regions-title">Régions préférées</h3>
    <form id="regions-form" aria-labelledby="regions-title" aria-describedby="regions-help">
      <p id="regions-help" class="note">Si ton pays est absent ou que le choix est vide, Finemchi parcourt tes régions dans l’ordre et prend le premier pays disponible.</p>
      <div class="kv">${['1re', '2e', '3e', '4e', '5e'].map((rank, index) => `<label for="region-${index}">${rank} région</label>
        <select id="region-${index}" name="region">${optionsMarkup(regionOptions, '', 'Aucune')}</select>`).join('')}</div>
      <div class="actions"><button class="btn go" type="submit">Enregistrer les régions</button></div>
    </form>`
}

function renderRegions(form) {
  const values = regionsDraft ?? state.regions ?? []
  const selects = [...form.elements.namedItem('region')]
  selects.forEach((select, index) => {
    const value = values[index] ?? ''
    if (select.value !== value) select.value = value
    for (const option of select.options) {
      option.disabled = Boolean(option.value && option.value !== value && values.includes(option.value))
    }
  })
}

function validateDestinations(form) {
  const inputs = [...form.elements.namedItem('destination')]
  const types = [...form.elements.namedItem('destinationType')].map(select => select.value)
  const keys = inputs.map(input => input.value.trim() ? searchKey(input.value) : null)
  const pairs = keys.map((key, index) => key === null ? null : key + ':' + types[index])
  const duplicates = keys.filter((key, index) => key !== null && pairs.indexOf(pairs[index]) !== index)
  const untyped = keys.some((key, index) => key !== null && !types[index])
  const unknown = keys.filter(key => key !== null && !countryByKey.has(key) && !keptDestinations.has(key))
  inputs.forEach((input, index) => input.setAttribute('aria-invalid', String(duplicates.includes(keys[index]) || unknown.includes(keys[index]))))
  $('#dest-error').textContent = unknown.length ? 'Choisis un pays dans la liste ou confirme ta saisie.' : duplicates.length ? 'Un pays apparaît deux fois avec le même type.' :
    untyped ? 'Choisis bilatéral ou unilatéral pour chaque pays.' : ''
  update('#dest-keep', inputs.map((input, index) => unknown.includes(keys[index])
    ? `<button type="button" class="btn quiet" data-dest-keep="${index}">Garder « ${esc(input.value.trim())} » tel quel</button>` : '').join(''))
  form.querySelector('[type=submit]').disabled = Boolean(duplicates.length || unknown.length || untyped)
  return !duplicates.length && !unknown.length && !untyped
}

function documentsView() {
  return `<h1>Documents</h1><p>Glisse un PDF ou une image (PNG, JPG) sur sa case, ou clique pour le choisir. Chaque case garde un PDF et une image : Finemchi envoie le format que le formulaire demande. Chaque fichier peut faire jusqu’à 20 Mo.</p>
    <div class="documents">${documentSlots().map(({ id, label }) => {
      // Une case garde un PDF et une image : déposer l'autre format l'ajoute, le même format remplace.
      const versions = [['pdf', 'le PDF', state.documents?.[id]], ['image', 'l’image', state.images?.[id]]].filter(([, , file]) => file)
      if (versions.length) return `<div class="document-row" data-document-drop="${esc(id)}">
        <span class="document-label">${esc(label)}</span>
        <span class="document-versions">${versions.map(([format, name, file]) => `<span class="document-file"><span class="ok">${icon('ok')}</span><span class="mono" title="${esc(file.name)}">${esc(file.name)}</span>
          <button class="btn quiet danger" type="button" data-document-remove="${esc(id)}" data-document-format="${format}" aria-label="Retirer ${name} ${esc(label)}">Retirer</button></span>`).join('')}</span>
        <span class="document-actions">
          <button class="btn quiet" type="button" data-document-pick="${esc(id)}" aria-label="Ajouter ou remplacer un fichier ${esc(label)}">${versions.length > 1 ? 'Remplacer' : versions[0][0] === 'pdf' ? 'Ajouter l’image' : 'Ajouter le PDF'}</button>
        </span>
      </div>`
      return `<button class="document-row document-empty" type="button" data-document-pick="${esc(id)}" data-document-drop="${esc(id)}" aria-label="Ajouter ${esc(label)}">
        <span class="document-label">${esc(label)}</span><span class="document-file">${icon('file')}<span>Glisse le PDF ou l’image ici, ou clique</span></span>
      </button>`
    }).join('')}</div>`
}

function aiView() {
  return `<h1>Assistant IA</h1>
    <p>En mode Assisté ou IA, les questions restantes et les données utiles de ta fiche sont envoyées au fournisseur. Tu changes de mode depuis l’Accueil.</p>
    <form id="ai-form">
      <div class="kv">
        <label for="ai-provider">Fournisseur</label>
        <select id="ai-provider"><option value="deepseek">DeepSeek · Flash</option><option value="cerebras">Cerebras · GPT-OSS 120B</option></select>
        <label for="ai-key">Clé API</label><input id="ai-key" type="password" autocomplete="off" placeholder="Laisse vide pour garder la clé enregistrée">
      </div>
      <div id="ai-feedback"></div>
      <p class="note">Les variables DEEPSEEK_API_KEY et CEREBRAS_API_KEY sont prioritaires. Tes réglages s’appliquent au prochain formulaire.</p>
      <div class="actions"><button class="btn go" type="submit">Enregistrer</button>${button('ai.clearKey', 'Effacer la clé du fournisseur choisi', 'quiet danger')}</div>
    </form>`
}

function chromeView() {
  return `<h1>Chrome</h1>
    <div>
      <h3>Chrome pour les formulaires</h3>
      <p id="browser-status" class="note"></p>
      <p class="note">Finemchi ouvre son propre Chrome. Connecte-toi une fois à Google ici.</p>
      <div class="actions">${button('browser.openGoogle', 'Ouvrir Google')}</div>
      <details class="more">
        <summary>Avancé : utiliser un autre Chrome</summary>
        <form id="browser-form">
          <div class="field"><label for="browser-url">Adresse de cette instance Chrome</label>
            <input id="browser-url" value="http://127.0.0.1:9222" type="url" spellcheck="false" required>
          </div>
          <div class="actions"><button class="btn" type="submit">Utiliser ce Chrome</button>
            ${button('browser.useDedicated', 'Utiliser Chrome dédié')}</div>
        </form>
      </details>
    </div>`
}

function renderChrome() {
  const browser = state.browser ?? {}
  $('#browser-status').textContent = `${browserModes[browser.mode] ?? browserModes.dedicated} · ${browserStatuses[browser.status] ?? browserStatuses.idle}`
}

function renderSettings() {
  const ready = readyDocuments()
  const counts = {
    profile: `${fields.filter(([, labels]) => savedField(profileFields(), labels)?.value.trim()).length}/${fields.length}`,
    destinations: `${(state.destinations ?? []).filter(value => value.trim()).length}`,
    documents: `${ready}/${documentSlots().length}`,
    ai: ai().keyPresent ? 'Clé active' : 'Sans clé'
  }
  update('#sections', Object.entries(sections).map(([id, label]) => `<button class="sec" data-section="${id}"${id === section ? ' aria-current="page"' : ''}>
    <span>${label}</span>${counts[id] ? `<small class="mono${id === 'ai' && !ai().keyPresent ? ' off' : ''}${id === 'documents' && ready < 5 ? ' warn' : ''}">${counts[id]}</small>` : ''}
  </button>`).join('') + '<button class="sec clean-all" type="button" data-action="reset-open"><span>Clean All</span></button>')

  const panel = $('#settings-panel')
  const changed = panel.dataset.section !== section
  if (changed) panel.dataset.section = section
  switch (section) {
    case 'profile': {
      const signature = JSON.stringify([profileFields(), exchangeOptions()])
      if (changed || panel.dataset.profileSignature !== signature) {
        panel.dataset.profileSignature = signature
        update('#settings-panel', profileView())
        renderFacultyOptions()
      }
      break
    }
    case 'destinations':
      if (changed) {
        update('#settings-panel', destinationsView())
        validateDestinations($('#destinations-form'))
      }
      renderRegions($('#regions-form'))
      break
    case 'documents':
      update('#settings-panel', documentsView())
      break
    case 'ai': {
      if (changed) {
        update('#settings-panel', aiView())
        $('#ai-provider').value = ai().provider
      }
      const status = aiStatusText(state.aiStatus)
      update('#ai-feedback', `<p class="note">${ai().keyPresent ? 'Une clé est disponible pour le fournisseur enregistré.' : 'Aucune clé disponible pour le fournisseur enregistré.'}</p>
        ${status ? `<p class="note">${esc(status)}</p>` : ''}`)
      break
    }
    case 'chrome':
      if (changed) update('#settings-panel', chromeView())
      renderChrome()
      break
  }
}

function navigate(nextView, nextSection = section) {
  if (view !== nextView || section !== nextSection) $('#main').scrollTop = 0
  view = nextView
  section = nextSection
  render()
  if (view === 'home') openPdfDialog(questions.find(question => question.type === 'file' && question.status === 'open'))
}

function render() {
  if (!state) return
  $('#home-view').hidden = view !== 'home'
  $('#settings-view').hidden = view !== 'settings'
  document.querySelectorAll('.tab').forEach(tab => {
    if (tab.dataset.view === view) tab.setAttribute('aria-current', 'page')
    else tab.removeAttribute('aria-current')
  })
  if (view === 'settings') renderSettings()
  const job = active()
  const schedule = state.schedule
  const otherForm = job && schedule?.status !== 'open' ? `<div class="other-form">${currentForm()}</div>` : ''
  const scheduleAction = $('#current-form').contains(document.activeElement) ? document.activeElement?.dataset.action : null
  // Un formulaire en cours (et ses questions) passe avant la carte de programmation.
  update('#current-form', otherForm + scheduleCard(schedule))
  if (scheduleAction === 'schedule.reloadNow' || scheduleAction === 'schedule.cancel') {
    $(`#current-form [data-action="${scheduleAction}"]`)?.focus({ preventScroll: true })
  }
  updateCountdown()
  if (view === 'home' && ['waiting', 'reloading'].includes(schedule?.status)) {
    countdownTimer ??= setInterval(updateCountdown, 1000)
  } else {
    clearInterval(countdownTimer)
    countdownTimer = null
  }
  renderQuestions()
  renderCheckup()
  renderPdfDialog()
  update('#form-actions', job && job.status !== 'ready' ? jobActions(job, true) : '')
  update('#job-lists', jobLists())
  update('#home-side', homeSide())
  window.pixel?.student()
  syncSegs()
  placeMascot()
  const messages = [state.notice, aiStatusText(state.aiStatus)].filter(Boolean)
  const events = state.events ?? []
  const log = $('#log')
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 24
  update('#log', messages.length || events.length
    ? messages.map(message => `<div class="ll"><span class="msg">${esc(message)}</span></div>`).join('') +
      events.map(event => `<div class="ll ev ev-${esc(event.kind)}"><span class="ts">${eventTime(event.t)}</span><span class="kind">${esc(event.kind)}</span><span class="msg">${esc(event.text)}${event.n > 1 ? ` <b>×${event.n}</b>` : ''}</span></div>`).join('')
    : '<div class="ll"><span class="msg">Aucun événement à afficher.</span></div>')
  if (atBottom) log.scrollTop = log.scrollHeight
}

function receiveState(next) {
  stateVersion++
  if (next.notice && state?.notice !== next.notice) notice(next.notice, 'engine')
  if (!state && !next.profile?.fields?.some(field => field.value.trim()) && !next.activeJob && !next.schedule) view = 'settings'
  state = next

  const differentJob = active()?.id !== activeJobId
  if (differentJob) {
    activeJobId = active()?.id
    if ($('#filled-answers')) $('#filled-answers').open = false
  }
  const before = questions
  questions = state.questions ?? []
  const previousPdf = $('#pdf-dialog').open && pdfQuestionId
  render()
  if (view === 'home' && !$('#pdf-dialog').open) {
    openPdfDialog(questions.find(question => question.type === 'file' && question.status === 'open' &&
      (previousPdf || !before.some(previous => previous.id === question.id && previous.status !== 'done'))))
  }
}

document.addEventListener('input', ({ target }) => {
  if (target.form?.id === 'schedule-form') scheduleDraft[target.name] = target.value
  const { profileField } = target.dataset
  if (profileField !== undefined) {
    const index = Number(profileField)
    profileDraft.set(index, target.value)
    if (index === facultyStep) {
      facultyConfirmed = false
      renderFacultyOptions()
    }
  }
  if (target.name === 'destination' || target.name === 'destinationType') {
    destinationsDraft = destinationValues(target.form)
    validateDestinations(target.form)
  }
})

document.addEventListener('dragover', event => {
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  const target = event.target.closest('[data-document-drop]')
  event.dataTransfer.dropEffect = target ? 'copy' : 'none'
  target?.classList.add('over')
})

document.addEventListener('dragleave', event => {
  const target = event.target.closest('[data-document-drop]')
  if (target && !target.contains(event.relatedTarget)) target.classList.remove('over')
})

document.addEventListener('drop', event => {
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  const target = event.target.closest('[data-document-drop]')
  if (!target) return
  target.classList.remove('over')
  const file = event.dataTransfer.files[0]
  void run(async () => {
    const path = file ? bridge.pathForFile(file) : ''
    await dispatch({ type: 'documents.set', slot: target.dataset.documentDrop, path })
  })
})

document.addEventListener('change', async ({ target }) => {
  if (target.name === 'region') {
    if (!target.selectedOptions[0]?.disabled) regionsDraft = new FormData(target.form).getAll('region')
    renderRegions(target.form)
    return
  }
})

document.addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.target
  if (form.dataset.checkup !== undefined) return saveCheckup(form)
  if (form.dataset.question !== undefined) {
    const question = questions.find(question => question.id === form.dataset.question)
    if (!question) return
    const data = new FormData(form)
    const values = data.getAll('answer')
    const answer = checkboxQuestion(question) ? values : values[0] ?? ''
    await answerQuestion(question.id, answer, data.has('saveAnswer'), data.has('remember'))
    return
  }
  switch (form.id) {
    case 'schedule-form': {
      const data = new FormData(form)
      scheduleDraft = { url: data.get('url'), time: data.get('time') }
      const submit = form.querySelector('button[type=submit]')
      submit.disabled = true
      try {
        await sendAction({ type: 'schedule.set', url: scheduleDraft.url.trim(), at: scheduleTimestamp(scheduleDraft.time) })
        scheduleError = ''
        scheduleDraft = { url: '', time: '' }
      } catch (error) {
        scheduleError = error.message.replace(/^Error invoking remote method 'dispatch': Error: /, '')
        render()
        $('#schedule-url')?.focus()
      } finally {
        submit.disabled = false
      }
      break
    }
    case 'pdf-form': {
      const path = new FormData(form).get('pdf')
      if (path) await answerQuestion(pdfQuestionId, path)
      break
    }
    case 'profile-form':
      await saveProfile()
      break
    case 'destinations-form': {
      if (!validateDestinations(form)) break
      const types = new FormData(form).getAll('destinationType')
      const destinations = new FormData(form).getAll('destination').map(value => countryByKey.get(searchKey(value)) ?? value.trim())
        .map((country, index) => country && types[index] ? `${country} (${types[index]})` : country)
      await dispatch({ type: 'destinations.save', destinations }, 'Classement enregistré.')
      break
    }
    case 'regions-form': {
      const submit = form.querySelector('[type=submit]')
      if (submit.disabled) break
      const draft = regionsDraft
      const regions = new FormData(form).getAll('region').filter(Boolean)
      submit.disabled = true
      const saved = await run(() => receiveResult(() => bridge.setRegions(regions)), 'Régions enregistrées.')
      submit.disabled = false
      if (saved && regionsDraft === draft) {
        regionsDraft = undefined
        const current = $('#regions-form')
        if (current) renderRegions(current)
      }
      break
    }
    case 'browser-form':
      await dispatch({ type: 'browser.connectExisting', url: $('#browser-url').value.trim() })
      break
    case 'ai-form': {
      const key = $('#ai-key').value
      $('#ai-key').value = ''
      await dispatch({ type: 'ai.save', mode: ai().mode, provider: $('#ai-provider').value, key }, 'Paramètres IA enregistrés.')
      break
    }
  }
})

document.addEventListener('click', async event => {
  const target = event.target.closest('button')
  if (!target) return
  const { action, mode, themeSet, bgSet, jobId, facultyValue, documentPick, documentRemove, documentFormat } = target.dataset
  if (themeSet) {
    switchTheme(themeSet)
    try { localStorage.setItem('theme', themeSet) } catch {}
    return
  }
  if (bgSet) {
    setBackground(bgSet)
    try { localStorage.setItem('background', bgSet) } catch {}
    return
  }
  if (action === 'journal') return setJournal(!journalOpen)
  if (action === 'journal-copy') return run(() => bridge.copyText(eventsText()), 'Journal copié.')
  if (!state) return
  if (target.dataset.view) return navigate(target.dataset.view)
  if (target.dataset.section) return navigate('settings', target.dataset.section)
  if (mode && mode !== ai().mode) return dispatch({ type: 'ai.save', mode, provider: ai().provider, key: '' })
  if (facultyValue) return confirmFaculty(facultyValue)
  if (target.dataset.destKeep) {
    keptDestinations.add(searchKey($(`#dest-${target.dataset.destKeep}`).value))
    return validateDestinations($('#destinations-form'))
  }
  if (documentPick) return run(async () => {
    const path = await bridge.choosePdf()
    if (path) await dispatch({ type: 'documents.set', slot: documentPick, path })
  })
  if (documentRemove) return dispatch({ type: 'documents.remove', slot: documentRemove, format: documentFormat })
  switch (action) {
    case 'faculty-change':
      facultyConfirmed = false
      $(`#profile-${facultyStep}`).focus()
      renderFacultyOptions()
      break
    case 'faculty-confirm-custom':
      confirmFaculty($(`#profile-${facultyStep}`).value.trim())
      break
    case 'choose-question-pdf':
      openPdfDialog(questions.find(question => question.id === jobId))
      break
    case 'skip-pdf':
      await answerQuestion(pdfQuestionId, null)
      break
    case 'close-pdf':
      $('#pdf-dialog').close()
      break
    case 'reset-open':
      $('#reset-dialog').showModal()
      break
    case 'reset-cancel':
      $('#reset-dialog').close()
      break
    case 'reset-confirm':
      target.disabled = true
      if (await dispatch({ type: 'app.reset' }, 'Tout est effacé : Finemchi repart de zéro.')) {
        // Les brouillons de l'écran gardaient l'ancienne fiche : on les oublie aussi.
        profileDraft.clear()
        keptDestinations.clear()
        destinationsDraft = regionsDraft = undefined
        scheduleDraft = { url: '', time: '' }
        scheduleError = ''
        delete $('#settings-panel').dataset.section
        $('#reset-dialog').close()
        navigate('settings', 'profile')
      }
      target.disabled = false
      break
    case 'open-link':
      await run(() => bridge.openUrl(active().url))
      break
    case 'copy-link':
      await run(() => bridge.copyText(active().url), 'Lien copié.')
      break
    case 'open-link-scheduled':
      if (state.schedule.status === 'open' && active()?.url === state.schedule.url) await dispatch({ type: 'browser.show' })
      else await run(() => bridge.openUrl(state.schedule.url))
      break
    case 'copy-link-scheduled':
      await run(() => bridge.copyText(state.schedule.url), 'Lien copié.')
      break
    case 'schedule.reprogram':
      scheduleDraft = { url: state.schedule.url, time: '' }
      scheduleError = ''
      if (await dispatch({ type: 'schedule.cancel' })) $('#schedule-time')?.focus()
      break
    case 'ai.clearKey':
      await dispatch({ type: action, provider: $('#ai-provider').value }, 'Clé enregistrée effacée. Une variable d’environnement reste prioritaire.')
      break
    default:
      if (!action) return
      target.disabled = true
      await dispatch(jobId === undefined ? { type: action } : { type: action, id: jobId })
      target.disabled = false
  }
})

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && journalOpen && !$('#pdf-dialog').open) setJournal(false)
})

try { setTheme(localStorage.getItem('theme')) } catch {}
// Petit portrait fixe à côté du logo (1re image de l'état « à programmer »).
const avatar = $('.avatar')
if (avatar && window.pixel) avatar.innerHTML = window.pixel.sheet('idle')[0]
try { setBackground(localStorage.getItem('background')) } catch { setBackground() }
bridge.onState(receiveState)
void run(async () => {
  const next = await bridge.getState()
  if (!state) receiveState(next)
})
