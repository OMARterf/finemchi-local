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
  ['Numéro étudiant', ['Numéro étudiant', 'Matricule']]
]
const statusChoices = ['Nouveau membre', 'Ancien membre']
const yearChoices = Array.from({ length: 7 }, (_, index) => [`${index + 1}A`, index === 6 ? '7e année et plus' : `${index + 1}${index === 0 ? 're' : 'e'} année`])
const committeeStep = 5
const facultyStep = 6
const programStep = 7
const matriculeStep = 9

const titles = { home: 'Tableau de bord', profile: 'Ma fiche', chats: 'Discussions WhatsApp', documents: 'Documents PDF', ai: 'Assistant IA', questions: 'Questions' }
const content = document.getElementById('content')
let state = {}
let view = 'home'
let step = 0
let draft = []
let destinationsDraft = ''
let mappingDraft = []
let pdfDirectory = ''
let pdfFiles = []
let initialized = false
let renderedQuestion = ''
let facultyConfirmed = false

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const profileFields = () => Array.isArray(state.profile?.fields) ? state.profile.fields : []
const selected = () => Array.isArray(state.selectedChatIds) ? state.selectedChatIds : []
const chats = () => Array.isArray(state.whatsapp?.chats) ? state.whatsapp.chats : []
const jobs = () => Array.isArray(state.queue) ? state.queue : []
const completeCount = () => draft.filter(value => value.trim()).length
const profileReady = () => profileFields().length > 0
const destinationList = () => Array.isArray(state.destinations) ? state.destinations : []
const destinationCount = () => destinationList().filter(value => value.trim()).length
const active = () => state.activeJob || null
const savedField = (current, labels) => current.find(field => field.labels?.some(label => labels.includes(label)))
const exchangeOptions = () => state.exchangeOptions || { committees: [], faculties: [], programs: [] }
const committeeCity = value => exchangeOptions().committees.find(item => [item.city, item.association, ...(item.aliases || [])].some(name => name.toLocaleLowerCase('fr') === value.toLocaleLowerCase('fr')))?.city || value
const searchKey = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr').replace(/[^a-z0-9]+/g, ' ').trim()

function initializeDraft() {
  if (initialized) return
  const current = profileFields()
  draft = fields.map(([, labels]) => savedField(current, labels)?.value ?? '')
  draft[committeeStep] = committeeCity(draft[committeeStep])
  facultyConfirmed = Boolean(draft[facultyStep].trim())
  destinationsDraft = destinationList().join('\n')
  pdfDirectory = state.profile?.pdfDirectory || ''
  mappingDraft = Object.entries(state.profile?.pdfMappings || {}).map(([label, file]) => ({ label, file }))
  step = Math.max(0, draft.findIndex(value => !String(value).trim()))
  initialized = true
  if (!profileReady()) view = 'profile'
  if (pdfDirectory) loadPdfs()
}

function notice(message, error = false) {
  const box = document.getElementById('notice')
  box.textContent = message
  box.className = error ? 'notice error' : 'notice'
  box.hidden = false
  clearTimeout(notice.timer)
  notice.timer = setTimeout(() => { box.hidden = true }, 6500)
}

async function dispatch(action) {
  try {
    await window.finemchi.dispatch(action)
    state = await window.finemchi.getState()
    render()
    return true
  } catch (error) {
    notice(error.message || 'Une erreur est survenue.', true)
  }
}

function card(title, body, extra = '') { return `<section class="card ${extra}"><h2>${title}</h2>${body}</section>` }
function stepBar() { return `<div class="stepbar" aria-label="Étape ${step + 1} sur ${fields.length}">${fields.map((_, i) => `<i class="${i <= step ? 'done' : ''}"></i>`).join('')}</div>` }

function home() {
  const wa = state.whatsapp || {}
  const running = Boolean(state.monitoring)
  const ready = selected().length > 0 && wa.status === 'ready'
  const checks = [
    [profileReady(), 'Créer ma fiche', 'profile'],
    [destinationCount() > 0, 'Classer mes destinations', 'profile'],
    [wa.status === 'ready', 'Connecter WhatsApp', 'chats'],
    [selected().length > 0, 'Choisir les discussions', 'chats']
  ]
  const job = active()
  return `<div class="grid">
    ${card('Prêt à suivre vos inscriptions', `<p>Choisissez vos discussions. Les liens Google Forms détectés apparaissent ici avant que vous décidiez de leur envoi.</p><div class="checklist">${checks.map(([done, label, target]) => `<button class="check ${done ? 'done' : ''}" data-view="${target}"><b>${done ? '✓' : '○'}</b>${esc(label)}</button>`).join('')}</div><div class="row top-gap"><button class="button" data-action="${running ? 'monitor-stop' : 'monitor-start'}" ${!running && !ready ? 'disabled' : ''}>${running ? 'Arrêter l’écoute' : 'Démarrer l’écoute'}</button><span class="pill ${running ? '' : 'gray'}">${running ? 'En écoute' : 'À l’arrêt'}</span></div>`, 'wide')}
    ${card('Formulaire en cours', job ? `<p><strong>${esc(job.title || job.url || 'Formulaire détecté')}</strong></p><p>${esc(job.status || 'En préparation')}</p>${job.error ? `<p class="notice error">${esc(job.error)}</p>` : ''}${job.notice ? `<p class="notice">${esc(job.notice)}</p>` : ''}${job.invented?.length ? `<p class="notice">Réponses proposées par l’IA (à vérifier) : ${job.invented.map(esc).join(', ')}</p>` : ''}${job.empty?.length ? `<p class="notice">Questions laissées vides : ${job.empty.map(esc).join(', ')}</p>` : ''}<div class="row"><button class="button secondary" data-action="browser-show">Afficher dans Chrome</button>${job.status === 'uncertain' ? `<button class="button secondary" data-action="form-confirm">J’ai vérifié l’envoi dans Google Forms</button><button class="button secondary" data-action="form-retry">Préparer à nouveau</button>` : `<button class="button secondary" data-action="form-resume">${job.status === 'ready' ? 'Vérifier l’envoi' : 'Reprendre'}</button>`}<button class="button danger" data-action="form-cancel">Ignorer</button></div><p class="helper">L’envoi final se fait dans la fenêtre Chrome. L’application ne clique jamais sur « Envoyer ».</p>` : `<p class="empty">Aucun formulaire en cours.</p>`)}
    ${(state.parked || []).length ? card('Formulaires en attente', `<div class="list">${state.parked.map(item => `<div class="list-item job"><div><strong>${esc(item.title || item.url || 'Formulaire')}</strong><small>${esc(item.status)}</small></div><div class="row">${item.status === 'uncertain' ? `<button class="button secondary" data-action="form-confirm" data-job-id="${esc(item.id)}">J’ai vérifié l’envoi</button><button class="button secondary" data-action="form-retry" data-job-id="${esc(item.id)}">Préparer à nouveau</button>` : `<button class="button secondary" data-action="form-resume" data-job-id="${esc(item.id)}">${item.status === 'ready' ? 'Vérifier l’envoi' : 'Reprendre'}</button>`}<button class="button danger" data-action="form-cancel" data-job-id="${esc(item.id)}">Ignorer</button></div></div>`).join('')}</div>`) : ''}
    ${(state.cancelled || []).length ? card('Formulaires annulés', `<div class="list">${state.cancelled.map(item => `<div class="list-item job"><div><strong>${esc(item.title || item.url || 'Formulaire')}</strong></div><button class="button secondary" data-action="form-relaunch" data-job-id="${esc(item.id)}">Relancer</button></div>`).join('')}</div>`) : ''}
    ${card('File d’attente', jobs().length ? `<div class="list">${jobs().map(item => `<div class="list-item job"><div><strong>${esc(item.title || item.url || 'Formulaire')}</strong><small>${esc(item.chatName || item.source || '')}</small></div><span class="pill gray">${esc(item.status || 'En attente')}</span></div>`).join('')}</div>` : `<p class="empty">Les formulaires détectés apparaîtront ici.</p>`)}
  </div>`
}

function profile() {
  const [label] = fields[step]
  const choices = step === 3 ? statusChoices.map(value => [value, value]) :
    step === 4 ? yearChoices :
    step === committeeStep ? exchangeOptions().committees.map(item => [item.city, `${item.city} — ${item.association}`]) :
    step === programStep ? exchangeOptions().programs.map(value => [value, value]) : []
  const current = draft[step]
  const question = step === 3 ? 'Quel est votre statut de membre ?' : step === 4 ? 'En quelle année étudiez-vous ?' :
    step === committeeStep ? 'Quel est votre comité local ?' :
    step === facultyStep ? 'Dans quelle faculté étudiez-vous ?' :
    step === programStep ? 'À quel programme souhaitez-vous participer ?' : label
  const help = step === 3 ? 'Choisissez Nouveau membre ou Ancien membre selon votre adhésion.' :
    step === 4 ? 'Choisissez votre niveau d’études actuel, de la 1re à la 7e année et plus, et non l’année du calendrier.' :
    step === committeeStep ? 'Choisissez votre ville et son association locale.' :
    step === facultyStep ? 'Recherchez votre faculté, puis confirmez la suggestion. Vous pouvez aussi confirmer un établissement absent de la liste.' :
    step === programStep ? 'Choisissez le programme auquel vous souhaitez participer.' :
    step === matriculeStep ? 'Saisissez le matricule attribué par votre établissement, tel qu’il figure sur votre carte ou certificat de scolarité. Les zéros au début et les lettres sont conservés. Si vous ne le connaissez pas, choisissez Passer.' : ''
  const field = choices.length ? `<select id="profile-value" aria-describedby="profile-help"><option value="">Choisir…</option>${current && !choices.some(([value]) => value === current) ? `<option value="${esc(current)}" selected>Valeur enregistrée : ${esc(current)}</option>` : ''}${choices.map(([value, title]) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(title)}</option>`).join('')}</select>` :
    `<input id="profile-value" type="text" value="${esc(current)}" autocomplete="off" ${help ? 'aria-describedby="profile-help"' : ''} autofocus>${step === facultyStep ? '<div id="faculty-options" class="faculty-options" aria-live="polite"></div>' : ''}`
  return `<div class="grid">
    ${card('Ma fiche, étape par étape', `<p class="muted">Étape ${step + 1} sur ${fields.length} · ${completeCount()} réponses renseignées</p>${stepBar()}<form id="profile-step"><div class="field"><label for="profile-value">${esc(question)}</label>${field}${help ? `<p id="profile-help" class="helper">${help}</p>` : ''}</div><div class="row spread"><button type="button" class="button ghost" data-action="profile-back" ${step === 0 ? 'disabled' : ''}>Retour</button><div class="row"><button type="button" class="button ghost" data-action="profile-skip">Passer</button><button type="submit" class="button">${step === fields.length - 1 ? 'Enregistrer ma fiche' : 'Suivant'}</button></div></div></form><p class="helper">Les champs manquants pourront être demandés lors d’un formulaire. Vous pouvez revenir les compléter ici.</p>`, 'wide')}
    ${card('Destinations, par priorité', `<p>Classez vos destinations de 1 à 5, une par ligne. Pour un classement, chaque ligne garde son rang ; pour un choix unique, la première destination compatible sera proposée.</p><form id="destinations-form"><div class="field"><label for="destinations">Mon classement (priorités 1 à 5)</label><textarea id="destinations" rows="6" placeholder="France\nEspagne\nBelgique">${esc(destinationsDraft)}</textarea></div><button class="button secondary" type="submit">Enregistrer le classement</button></form>`)}
    ${card('Résumé', `<div class="checklist">${fields.map(([name], i) => `<div class="check ${draft[i] ? 'done' : ''}"><b>${draft[i] ? '✓' : '○'}</b>${esc(name)}</div>`).join('')}</div><div class="hr"></div><strong>${destinationCount()} destination${destinationCount() > 1 ? 's' : ''}</strong> enregistrée${destinationCount() > 1 ? 's' : ''}.`)}
  </div>`
}

function renderFacultyOptions() {
  const box = document.getElementById('faculty-options')
  if (!box) return
  const value = draft[facultyStep].trim()
  if (facultyConfirmed && value) {
    box.innerHTML = `<p class="helper">Faculté confirmée : <strong>${esc(value)}</strong></p><button type="button" class="button ghost small" data-action="faculty-change">Choisir une autre faculté</button>`
    return
  }
  const matches = exchangeOptions().faculties.filter(name => searchKey(name).includes(searchKey(value)))
  const exact = matches.some(name => searchKey(name) === searchKey(value))
  box.innerHTML = `<div class="faculty-suggestions">${matches.map(name => `<button type="button" data-faculty-value="${esc(name)}">${esc(name)}</button>`).join('')}</div>${value && !exact ? `<button type="button" class="button secondary small" data-action="faculty-confirm-custom">Garder « ${esc(value)} » comme faculté</button>` : ''}`
}

function chatsView() {
  const wa = state.whatsapp || {}
  const connected = wa.status === 'ready'
  const code = wa.pairingCode
  const browser = state.browser || {}
  return `<div class="grid">
    ${card('Connecter WhatsApp', `<p>${connected ? 'Votre compte WhatsApp est connecté.' : 'Entrez votre numéro au format international. Saisissez ensuite le code dans WhatsApp → Appareils connectés.'}</p>${connected ? '<span class="pill">Connecté</span>' : `<form id="pair-form"><div class="field"><label for="phone">Numéro de téléphone</label><input id="phone" type="tel" placeholder="+212 6..." required></div><div class="row"><button class="button" type="submit">Obtenir un code</button><button class="button ghost" type="button" data-action="whatsapp-start">Utiliser une session existante</button></div></form>`}${code ? `<div class="hr"></div><p>Code d’association</p><div class="row"><strong class="code">${esc(code)}</strong><button class="button secondary" data-action="copy-code">Copier</button></div>` : ''}<p class="helper">Statut : ${esc(wa.status || 'déconnecté')}</p>`)}
    ${card('Chrome pour les formulaires', `<p>Ouvrez Google dans le Chrome dédié pour vous connecter. Pour utiliser une autre instance, lancez Chrome avec un profil distinct et un port de débogage local (voir le guide).</p><div class="row"><button class="button secondary" data-action="browser-google">Ouvrir Google</button><button class="button ghost" data-action="browser-dedicated">Utiliser Chrome dédié</button></div><form id="browser-form"><div class="field"><label for="browser-url">Adresse de cette instance Chrome</label><input id="browser-url" value="${esc(browser.url || '')}" placeholder="http://127.0.0.1:9222"></div><button class="button secondary" type="submit">Utiliser ce Chrome</button></form><p class="helper">${esc(browser.status || '')} ${esc(browser.mode || '')}</p>`)}
    ${card('Discussions à surveiller', `<p>Sélectionnez autant de groupes ou de contacts que nécessaire.</p>${chats().length ? `<div class="list">${chats().map(chat => { const id = chat.id?._serialized || chat.id || chat.chatId || ''; return `<div class="list-item"><label><input type="checkbox" data-chat-id="${esc(id)}" ${selected().includes(id) ? 'checked' : ''}><span><strong>${esc(chat.name || chat.title || id)}</strong><small>${esc(id)}</small></span></label></div>` }).join('')}</div>` : `<div class="empty">${connected ? 'Aucune discussion trouvée. Attendez quelques instants puis actualisez.' : 'Connectez WhatsApp pour afficher vos discussions.'}</div>`}<div class="row top-gap"><button class="button secondary" data-action="refresh-chats">Actualiser</button><span class="helper">${selected().length} sélectionnée${selected().length > 1 ? 's' : ''}</span></div>`, 'wide')}
  </div>`
}

function documentsView() {
  return `<div class="grid">
    ${card('Dossier des PDF', `<p>Choisissez un dossier sur ce PC. Les fichiers PDF qu’il contient pourront être associés aux questions de dépôt.</p><div class="row"><button class="button" data-action="choose-directory">Choisir un dossier</button><span class="helper">${esc(pdfDirectory || 'Aucun dossier choisi')}</span></div><p class="helper">${pdfFiles.length} fichier${pdfFiles.length > 1 ? 's' : ''} PDF trouvé${pdfFiles.length > 1 ? 's' : ''}.</p>`, 'wide')}
    ${card('Associer les questions aux fichiers', `<p>Copiez le libellé exact de la question demandant un PDF, puis choisissez le fichier correspondant.</p><div class="stack">${mappingDraft.map((mapping, i) => `<div class="mapping-row"><div class="field"><label for="map-label-${i}">Libellé de la question</label><input id="map-label-${i}" data-map-label="${i}" value="${esc(mapping.label)}" placeholder="CV (PDF)"></div><div class="field"><label for="map-file-${i}">Fichier PDF</label><select id="map-file-${i}" data-map-file="${i}"><option value="">Choisir…</option>${pdfFiles.map(file => `<option value="${esc(file.path)}" ${file.path === mapping.file ? 'selected' : ''}>${esc(file.name)}</option>`).join('')}</select></div><button class="button danger small" data-remove-map="${i}" aria-label="Supprimer cette association">×</button></div>`).join('')}</div><div class="row top-gap"><button class="button secondary" data-action="add-map">+ Ajouter</button><button class="button" data-action="save-documents">Enregistrer</button></div>`, 'wide')}
  </div>`
}

function aiStatusText(code) {
  if (!code) return ''
  if (code === 'ok') return 'Dernier appel IA réussi'
  const http = /^http (\d+)$/.exec(code)
  if (http) return ['401', '403'].includes(http[1]) ? 'Clé API refusée' : `Erreur du fournisseur (HTTP ${http[1]})`
  return { timeout: 'Délai dépassé', invalid: 'Réponse illisible', network: 'Fournisseur injoignable', 'no-key': 'Aucune clé API' }[code] || ''
}

function aiView() {
  const ai = state.ai || { mode: 'off', provider: 'deepseek' }
  return card('Assistant IA pour les formulaires', `<p><strong>Manuel</strong> : la fiche répond, sinon l’application vous pose la question (aucun appel IA). <strong>Assisté</strong> : la fiche d’abord ; sinon l’IA propose une réponse que vous validez (OK) ou corrigez. <strong>IA</strong> : tout est rempli sans rien demander ; le formulaire reste ouvert dans Chrome, vérifiez-le puis cliquez vous-même sur Envoyer. Hors mode Manuel, les questions non résolues et les données utiles de votre fiche sont envoyées au fournisseur choisi.</p>${aiStatusText(state.aiStatus) ? `<p class="helper">${esc(aiStatusText(state.aiStatus))}</p>` : ''}<form id="ai-form"><div class="field"><label for="ai-mode">Mode</label><select id="ai-mode"><option value="off" ${ai.mode === 'off' ? 'selected' : ''}>Manuel — la fiche, sinon une question</option><option value="assisted" ${ai.mode === 'assisted' ? 'selected' : ''}>Assisté — la fiche, sinon une réponse IA à valider</option><option value="auto" ${ai.mode === 'auto' ? 'selected' : ''}>IA — tout remplir sans rien demander</option></select></div><div class="field"><label for="ai-provider">Fournisseur</label><select id="ai-provider"><option value="deepseek" ${ai.provider === 'deepseek' ? 'selected' : ''}>DeepSeek</option><option value="cerebras" ${ai.provider === 'cerebras' ? 'selected' : ''}>Cerebras</option></select></div><div class="field"><label for="ai-key">Clé API (laisser vide pour conserver la clé enregistrée)</label><input id="ai-key" type="password" autocomplete="off"></div><p class="helper">${ai.keyPresent ? 'Une clé est disponible pour le fournisseur enregistré.' : 'Aucune clé disponible pour le fournisseur enregistré.'} Les variables DEEPSEEK_API_KEY et CEREBRAS_API_KEY sont également prises en charge et prioritaires. Les changements s’appliquent au prochain formulaire.</p><div class="row"><button class="button" type="submit">Enregistrer</button><button class="button danger" type="button" data-action="ai-clear">Effacer la clé enregistrée du fournisseur choisi</button></div></form>`, 'wide')
}

let questionEditing = false

function questionsView() {
  const q = state.question
  if (!q) return card('Aucune question en attente', `<p class="empty">Quand un formulaire nécessite votre réponse, sa question s’affiche ici.</p>`)
  const prompt = q.prompt || q.label || q.title || 'Votre réponse'
  const options = Array.isArray(q.options) ? q.options : []
  const suggested = q.suggestedAnswer ?? q.selected ?? q.defaultValue ?? ''
  const selectedAnswers = Array.isArray(suggested) ? suggested : [suggested]
  const checkbox = q.checkbox === true
  const displayAnswer = value => q.type === 'file' ? String(value).split(/[\\/]/).pop() : value
  const hasSuggestion = q.suggestedAnswer != null
  const suggestionText = Array.isArray(q.suggestedAnswer) ? q.suggestedAnswer.map(displayAnswer).join(', ') : displayAnswer(q.suggestedAnswer ?? '')
  const inputType = q.type === 'date' || q.type === 'time' ? q.type : 'text'
  const control = options.length ? checkbox ? options.map(option => { const value = typeof option === 'string' ? option : option.value || option.label; return `<label><input type="checkbox" name="question-option" value="${esc(value)}" ${selectedAnswers.includes(value) ? 'checked' : ''}> ${esc(typeof option === 'string' ? option : option.label || option.value)}</label>` }).join('') : `<select id="question-answer" ${q.required ? 'required' : ''}><option value="">Choisir…</option>${options.map(option => { const value = typeof option === 'string' ? option : option.value || option.label; return `<option value="${esc(value)}" ${selectedAnswers.includes(value) ? 'selected' : ''}>${esc(displayAnswer(typeof option === 'string' ? option : option.label || option.value))}</option>` }).join('')}</select>` : `<input id="question-answer" type="${inputType}" value="${esc(Array.isArray(suggested) ? suggested.join(', ') : suggested)}" ${q.required ? 'required' : ''} autofocus>`
  const reading = hasSuggestion && !questionEditing
  const canSave = q.type !== 'file' && !checkbox
  return `<div class="question-screen">${card('Une réponse est nécessaire', `<p class="eyebrow">${esc(active()?.title || 'QUESTION DU FORMULAIRE')}</p><h2>${esc(prompt)}</h2>${q.notice ? `<p class="notice">${esc(q.notice)}</p>` : ''}${q.description ? `<p>${esc(q.description)}</p>` : ''}${q.suggestionInvented ? '<p class="notice">Réponse proposée par l’IA, absente de votre fiche</p>' : ''}${hasSuggestion && q.suggestionSources?.length ? `<p class="helper">Champs utilisés : ${esc(q.suggestionSources.join(', '))}</p>` : ''}${q.suggestedQuestion ? `<p class="notice">${esc(q.suggestedQuestion)}</p>` : ''}<form id="question-form">${reading ? `<div class="field"><label>Réponse proposée</label><div class="suggestion-read" id="suggestion-read" title="Double-cliquez pour modifier"><strong>${esc(suggestionText)}</strong></div><p class="helper">Double-cliquez sur la réponse ou utilisez « Modifier » pour la corriger.</p></div>` : `<div class="field"><label for="question-answer">Votre réponse</label>${control}</div>`}${canSave ? '<label><input type="checkbox" id="question-save"> Retenir cette réponse pour les prochains formulaires</label>' : ''}${q.rememberSuggestion ? '<label><input type="checkbox" id="question-remember"> Mémoriser cette correspondance si la réponse proposée est conservée</label>' : ''}<div class="row"><button class="button" type="submit">${hasSuggestion ? 'OK' : 'Envoyer la réponse'}</button>${reading ? '<button class="button secondary" type="button" data-action="question-edit">Modifier</button>' : ''}<button class="button danger" type="button" data-action="question-cancel">Annuler</button></div></form><p class="helper">Annuler interrompt ce formulaire. Aucun envoi automatique ne sera effectué.</p>`)}</div>`
}

function render() {
  const focused = document.activeElement
  const focusId = ['phone', 'browser-url', 'question-answer', 'ai-key', 'ai-mode', 'ai-provider'].includes(focused?.id) ? focused.id : ''
  const focusValue = focusId ? focused.value : ''
  const sameQuestion = renderedQuestion === (state.question?.label || state.question?.prompt || '')
  const answerDraft = sameQuestion ? document.getElementById('question-answer')?.value : undefined
  const questionChecks = sameQuestion ? [...document.querySelectorAll('[name="question-option"]')].map(input => input.checked) : []
  const remember = sameQuestion && document.getElementById('question-remember')?.checked
  const saveAnswer = sameQuestion && document.getElementById('question-save')?.checked
  if (!sameQuestion) questionEditing = false
  const aiDraft = view === 'ai' && document.getElementById('ai-form') ? ['ai-mode', 'ai-provider', 'ai-key'].map(id => document.getElementById(id).value) : null
  initializeDraft()
  if (state.question) view = 'questions'
  document.getElementById('page-title').textContent = titles[view]
  document.querySelectorAll('.nav').forEach(button => button.classList.toggle('active', button.dataset.view === view))
  const status = state.whatsapp?.status || 'déconnecté'
  const connected = status === 'ready'
  document.getElementById('connection-label').textContent = connected ? 'WhatsApp connecté' : 'WhatsApp ' + status
  document.getElementById('connection-dot').classList.toggle('online', connected)
  document.getElementById('question-count').hidden = !state.question
  content.innerHTML = ({ home, profile, chats: chatsView, documents: documentsView, ai: aiView, questions: questionsView })[view]()
  renderFacultyOptions()
  if (aiDraft && view === 'ai') ['ai-mode', 'ai-provider', 'ai-key'].forEach((id, index) => { document.getElementById(id).value = aiDraft[index] })
  if (sameQuestion) {
    if (answerDraft !== undefined && document.getElementById('question-answer')) document.getElementById('question-answer').value = answerDraft
    document.querySelectorAll('[name="question-option"]').forEach((input, index) => { if (index < questionChecks.length) input.checked = questionChecks[index] })
    if (document.getElementById('question-remember')) document.getElementById('question-remember').checked = Boolean(remember)
    if (document.getElementById('question-save')) document.getElementById('question-save').checked = Boolean(saveAnswer)
  }
  if (focusId && (focusId !== 'question-answer' || sameQuestion)) {
    const input = document.getElementById(focusId)
    if (input) { input.value = focusValue; input.focus() }
  }
  renderedQuestion = state.question?.label || state.question?.prompt || ''
}

async function loadPdfs() {
  try { pdfFiles = await window.finemchi.listPdfs(pdfDirectory) }
  catch (error) { pdfFiles = []; notice(error.message, true) }
  render()
}

document.addEventListener('input', event => {
  if (event.target.id === 'profile-value') {
    draft[step] = event.target.value
    if (step === facultyStep) { facultyConfirmed = false; renderFacultyOptions() }
  }
  if (event.target.id === 'destinations') destinationsDraft = event.target.value
  if (event.target.dataset.mapLabel !== undefined) mappingDraft[Number(event.target.dataset.mapLabel)].label = event.target.value
  if (event.target.dataset.mapFile !== undefined) mappingDraft[Number(event.target.dataset.mapFile)].file = event.target.value
})

document.addEventListener('change', event => {
  const id = event.target.dataset.chatId
  if (id) dispatch({ type: event.target.checked ? 'chat.select' : 'chat.deselect', chatId: id })
})

document.addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.target.id
  if (form === 'profile-step') {
    draft[step] = document.getElementById('profile-value').value.trim()
    if (step === facultyStep && draft[step] && !facultyConfirmed) {
      notice('Choisissez une suggestion ou confirmez explicitement votre faculté.', true)
      document.getElementById('profile-value').focus()
      return
    }
    if (step < fields.length - 1) { step++; render(); document.getElementById('profile-value')?.focus(); return }
    const saved = profileFields().map(field => ({ ...field }))
    fields.forEach(([, labels], i) => {
      const field = savedField(saved, labels)
      if (field) {
        if (field.value !== draft[i].trim()) delete field.ranked
        field.value = draft[i].trim()
        field.labels = [...new Set([...field.labels, ...labels])]
      }
      else saved.push({ labels, value: draft[i].trim() })
    })
    const profile = { ...(state.profile || {}), fields: saved }
    if (await dispatch({ type: 'profile.save', profile })) notice('Fiche enregistrée.')
  }
  if (form === 'destinations-form') {
    destinationsDraft = document.getElementById('destinations').value
    const destinations = destinationsDraft.split(/\r?\n/).map(value => value.trim())
    while (destinations.length && !destinations.at(-1)) destinations.pop()
    if (await dispatch({ type: 'destinations.save', destinations })) notice('Classement enregistré.')
  }
  if (form === 'pair-form') await dispatch({ type: 'whatsapp.pair', phone: document.getElementById('phone').value.trim() })
  if (form === 'browser-form') await dispatch({ type: 'browser.connectExisting', url: document.getElementById('browser-url').value.trim() })
  if (form === 'question-form') await dispatch({ type: 'question.answer', answer: state.question?.suggestedAnswer != null && !questionEditing ? state.question.suggestedAnswer : state.question?.checkbox ? [...document.querySelectorAll('[name="question-option"]:checked')].map(input => input.value) : document.getElementById('question-answer').value, remember: Boolean(document.getElementById('question-remember')?.checked), saveAnswer: Boolean(document.getElementById('question-save')?.checked) })
  if (form === 'ai-form') {
    const key = document.getElementById('ai-key').value
    document.getElementById('ai-key').value = ''
    if (await dispatch({ type: 'ai.save', mode: document.getElementById('ai-mode').value, provider: document.getElementById('ai-provider').value, key })) notice('Paramètres IA enregistrés.')
  }
})

document.addEventListener('dblclick', event => {
  if (event.target.closest('#suggestion-read')) { questionEditing = true; render(); document.getElementById('question-answer')?.focus() }
})

document.addEventListener('click', async event => {
  const target = event.target.closest('button')
  if (!target) return
  if (target.dataset.facultyValue) {
    draft[facultyStep] = target.dataset.facultyValue
    facultyConfirmed = true
    document.getElementById('profile-value').value = draft[facultyStep]
    renderFacultyOptions()
    return
  }
  if (target.dataset.view) { view = target.dataset.view; render(); return }
  if (target.id === 'theme-toggle') {
    document.body.classList.toggle('dark')
    localStorage.setItem('theme', document.body.classList.contains('dark') ? 'dark' : 'light')
    return
  }
  if (target.dataset.removeMap !== undefined) { mappingDraft.splice(Number(target.dataset.removeMap), 1); render(); return }
  switch (target.dataset.action) {
    case 'profile-back': step = Math.max(0, step - 1); render(); break
    case 'profile-skip': {
      draft[step] = document.getElementById('profile-value')?.value.trim() || ''
      if (step === facultyStep && !facultyConfirmed) draft[step] = ''
      if (step < fields.length - 1) { step++; render() }
      else document.getElementById('profile-step').requestSubmit()
      break
    }
    case 'faculty-confirm-custom':
      draft[facultyStep] = document.getElementById('profile-value').value.trim()
      facultyConfirmed = Boolean(draft[facultyStep])
      renderFacultyOptions()
      break
    case 'faculty-change':
      facultyConfirmed = false
      document.getElementById('profile-value').focus()
      renderFacultyOptions()
      break
    case 'whatsapp-start': await dispatch({ type: 'whatsapp.start' }); break
    case 'refresh-chats': await dispatch({ type: 'whatsapp.refreshChats' }); break
    case 'copy-code': await window.finemchi.copyText(state.whatsapp.pairingCode); notice('Code copié.'); break
    case 'monitor-start': await dispatch({ type: 'monitor.start' }); break
    case 'monitor-stop': await dispatch({ type: 'monitor.stop' }); break
    case 'question-edit': questionEditing = true; render(); document.getElementById('question-answer')?.focus(); break
    case 'question-cancel': await dispatch({ type: 'question.cancel' }); break
    case 'ai-clear': if (await dispatch({ type: 'ai.clearKey', provider: document.getElementById('ai-provider').value })) notice('Clé enregistrée effacée. Une variable d’environnement reste prioritaire.'); break
    case 'form-resume': await dispatch({ type: 'form.resume', id: target.dataset.jobId }); break
    case 'form-confirm': await dispatch({ type: 'form.confirmManual', id: target.dataset.jobId }); break
    case 'form-retry': await dispatch({ type: 'form.retry', id: target.dataset.jobId }); break
    case 'form-relaunch': await dispatch({ type: 'form.relaunch', id: target.dataset.jobId }); break
    case 'browser-show': await dispatch({ type: 'browser.show' }); break
    case 'browser-google': await dispatch({ type: 'browser.openGoogle' }); break
    case 'browser-dedicated': await dispatch({ type: 'browser.useDedicated' }); break
    case 'form-cancel': await dispatch({ type: 'form.cancel', id: target.dataset.jobId }); break
    case 'choose-directory': {
      const chosen = await window.finemchi.choosePdfDirectory()
      if (chosen) { pdfDirectory = chosen; await loadPdfs() }
      break
    }
    case 'add-map': mappingDraft.push({ label: '', file: '' }); render(); break
    case 'save-documents': {
      const pdfMappings = {}
      for (const item of mappingDraft) {
        if (!item.label.trim() || !item.file) return notice('Chaque association doit avoir un libellé et un fichier PDF.', true)
        pdfMappings[item.label.trim()] = item.file
      }
      if (await dispatch({ type: 'profile.save', profile: { ...(state.profile || {}), pdfDirectory, pdfMappings } })) notice('Documents enregistrés.')
      break
    }
  }
})

document.body.classList.toggle('dark', localStorage.getItem('theme') === 'dark')
window.finemchi.onState(next => { state = next; render() })
window.finemchi.getState().then(next => { state = next; render() }).catch(error => notice(error.message, true))
