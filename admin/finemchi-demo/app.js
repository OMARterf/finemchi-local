const screen = document.querySelector('#screen')
const workflow = document.querySelector('#workflow')
const navigation = document.querySelector('nav')
const modal = document.querySelector('#modal')
const modalBody = document.querySelector('#modal-body')
const modalForm = document.querySelector('#modal-form')
const live = window.finemchi
const state = {
  tab: 'accueil', mode: 'Manuel', listening: true, answered: false, prefilledForm: null,
  countries: ['Espagne', 'Italie', 'Turquie'], zones: ['Europe de l’Ouest', 'Asie'],
  groups: ['Stages été · FMPR', 'Mobilité internationale'],
  profile: { firstName: 'Lina', lastName: 'El Amrani', email: 'lina@example.com', phone: '+212 600 000 000', university: 'FMPR', year: '3e année', status: 'Nouveau membre' }
}
const allZones = ['Europe de l’Ouest', 'Europe de l’Est', 'Asie', 'Afrique', 'Amérique du Nord', 'Amérique du Sud', 'Océanie', 'Antarctique']
const years = ['1re année', '2e année', '3e année', '4e année', '5e année', '6e année', '7e année']
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])
const options = (values, selected) => values.map(value => `<option${value === selected ? ' selected' : ''}>${escapeHtml(value)}</option>`).join('')
const demo = live ? null : createScenarioDemo({ screen, state, years, countries, allZones, escapeHtml, options, render })
const icons = {
  file: '<path d="M6 3h8l4 4v14H6z M14 3v5h4 M9 12h6m-6 4h4"/>',
  send: '<path d="m22 2-7 20-4-9-9-4 20-7ZM22 2 11 13"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
  flask: '<path d="M9 3h6m-5 0v6L5 18a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M8 14h8"/>',
  link: '<path d="m10 13 4-4m-6 7-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m2 0 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0" transform="translate(1 1)"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  person: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-1a8 8 0 0 1 16 0v1"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
  phone: '<path d="M8 3H5a2 2 0 0 0-2 2c0 8.8 7.2 16 16 16a2 2 0 0 0 2-2v-3l-5-2-2 3a13 13 0 0 1-7-7l3-2-2-5Z"/>',
  school: '<path d="m2 9 10-5 10 5-10 5-10-5Zm4 2v6a12 12 0 0 0 12 0v-6m4-2v7"/>',
  layers: '<path d="m3 7 9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4"/>',
  badge: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M6 16a3 3 0 0 1 6 0m3-6h3m-3 4h3"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  remove: '<path d="m7 7 10 10M7 17 17 7"/>'
}
const icon = name => `<svg class="ui-icon" viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>`
const brandMark = '<svg class="brand-mark" aria-hidden="true"><use href="#finemchi-mark"/></svg>'
const themeButton = document.querySelector('[data-action="theme"]')
const themeKey = 'finemchi-theme'
let toastTimer
let submitModal
let liveData
let liveError
let changing = false
let refreshing = false
let changeSequence = 0
let selectedMode
let destinationsRevision
let answerDraft = { id: null, value: '' }
let workflowKey
let deferredKey
let wizard
let wizardPage
let wizardKey
let wizardRevision

function pendingKey(data) {
  if (data?.question) return data.question.id
  if (data?.pairingCode) return 'pairing-' + data.pairingCode
  if (data?.active && !data.listening && !data.stopping && !data.external) return 'connecting'
}

function renderWorkflow() {
  const question = liveData?.question
  const pending = pendingKey(liveData)
  const needsProfile = liveData?.editable && Object.values(state.profile).some(value => !value)
  const key = pending && pending !== deferredKey ? pending : state.tab === 'profil' && needsProfile ? 'edit-profile' : undefined
  const entering = workflowKey !== key
  if (wizard && ((!key && wizardRevision !== liveData?.revision) || (wizardKey === 'edit-profile' ? !needsProfile || pending : pending !== wizardKey))) {
    wizard.destroy()
    wizard = undefined
    wizardPage = undefined
  }
  if (entering) {
    if (modal.open) modal.close()
    workflowKey = key
    workflow.replaceChildren()
    workflow.scrollTop = 0
    if (key) answerDraft = { id:question?.id, value:'' }
  }
  workflow.hidden = !key
  navigation.hidden = screen.hidden = Boolean(key)
  if (!key) return false
  if (question?.type === 'profile' || key === 'edit-profile') {
    if (!wizard) {
      const revision = liveData.revision
      const id = question?.type === 'profile' ? question.id : undefined
      wizardKey = key
      wizardRevision = revision
      wizardPage = document.createElement('div')
      wizard = createProfileWizard({ container:wizardPage, profile:state.profile, onCancel:deferWorkflow,
        onSave:values => changeLive('profile', { values, id, revision:wizardRevision }, 'Fiche enregistrée', true) })
    }
    if (!workflow.contains(wizardPage)) {
      workflow.replaceChildren(wizardPage)
      wizard.focus()
    }
  } else if (question?.type === 'destinations') {
    renderDestinations(workflow)
  } else if (question) workflow.innerHTML = liveQuestion(question)
  else if (liveData.pairingCode) workflow.innerHTML = pairingStep(liveData.pairingCode)
  else workflow.innerHTML = `<section class="question-step"><div class="step-body">${brandMark}<h2>Connexion en cours</h2><p class="step-description" role="status">${escapeHtml(liveData.status || 'Préparation de ton espace…')}</p>${liveData.notice ? `<p class="info live-notice">${noticeHtml(liveData.notice)}</p>` : ''}</div><div class="step-footer"><button class="secondary" data-action="defer-workflow">Retour à l’accueil</button></div></section>`
  if (entering && !wizard) {
    const heading = workflow.querySelector('h2')
    heading.tabIndex = -1
    heading.focus({ preventScroll:true })
  }
  return true
}

function deferWorkflow() {
  deferredKey = pendingKey(liveData)
  state.tab = 'accueil'
  render()
  screen.focus({ preventScroll:true })
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme
  themeButton.setAttribute('aria-pressed', String(theme === 'dark'))
  document.querySelector('meta[name="theme-color"]').content = theme === 'dark' ? '#111620' : '#ffffff'
  live?.setTheme(theme)
}

function toast(message) {
  const element = document.querySelector('#toast')
  element.textContent = message
  element.classList.add('visible')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => element.classList.remove('visible'), 3000)
}

function showModal(content, onSubmit) {
  modalBody.innerHTML = content
  submitModal = onSubmit
  modal.showModal()
}

function render() {
  if (demo?.active) return demo.render()
  if (live && renderWorkflow()) return
  navigation.querySelectorAll('[data-tab]').forEach(button => {
    const active = button.dataset.tab === state.tab
    button.classList.toggle('active', active)
    if (active) button.setAttribute('aria-current', 'page')
    else button.removeAttribute('aria-current')
    if (live) button.disabled = !liveData
  })
  if (live && !liveData) {
    screen.innerHTML = `<div class="page-head"><div class="branded-title">${brandMark}<h2>Finemchi</h2></div><p class="muted" role="status">${escapeHtml(liveError ?? 'Chargement de ton espace…')}</p></div>${liveError ? '<button class="primary" data-action="reload">Réessayer</button>' : ''}`
    return
  }
  if (state.tab === 'accueil') renderHome()
  else if (state.tab === 'destinations') renderDestinations()
  else renderProfile()
}

function renderHome() {
  if (live) return renderLiveHome()
  const prefilled = state.prefilledForm
  screen.innerHTML = `<div class="page-head"><div class="branded-title">${brandMark}<p class="greeting">Salam ${escapeHtml(state.profile.firstName)} 👋</p></div><h2>On garde l’œil sur tes stages.</h2></div>
    <div class="status-card ${state.listening ? '' : 'paused'}"><span class="status-dot"></span><div><strong>${state.listening ? 'Écoute active' : 'Écoute en pause'}</strong><small>${state.groups.length} discussions WhatsApp surveillées · Démo</small></div></div>
    <div class="simulation">${icon('flask')}<div><strong>Simulation</strong><p>Les formulaires sont remplis sans être envoyés.</p></div></div>
    <h3>Mode de remplissage</h3><div class="segments" role="group" aria-label="Mode de remplissage">${['Manuel', 'Automatique (IA)'].map(mode => `<button data-mode="${mode}" aria-pressed="${state.mode === mode}" class="${state.mode === mode ? 'active' : ''}">${mode}</button>`).join('')}</div>
    ${prefilled ? '' : state.answered
      ? `<div class="card success-card">${icon('check')}<div><h3>Réponse enregistrée</h3><button class="text-button" data-action="replay">Rejouer la question</button></div></div>`
      : `<div class="card question-card"><div class="question-heading"><span class="file-icon">${icon('file')}</span><div><span class="badge">À compléter</span><h3>Une réponse manque</h3><p>Stage d’été · Mobilité internationale</p></div></div><button class="primary" data-action="question">${icon('send')} Répondre à la question</button></div>`}
    <section class="card prefill-card" aria-labelledby="prefill-title">
      <div class="prefill-heading">${icon('link')}<h3 id="prefill-title">Lien prérempli</h3>${prefilled ? '<span class="badge">Prêt</span>' : ''}</div>
      ${prefilled
        ? '<p class="muted">Stage d’été · Vérifie tes réponses avant l’envoi manuel.</p><button class="primary" data-scene="savedPrefill">Ouvrir le formulaire fictif</button>'
        : '<p class="muted">En mode lien prérempli, ton lien privé apparaîtra ici une fois le formulaire prêt.</p>'}
    </section>
    <div class="section-title"><h3>Discussions suivies</h3><button class="text-button" data-action="add-group">+ Ajouter</button></div>
    <div class="group-list">${state.groups.map((group, index) => `<button class="group-row" data-group="${index}" aria-label="Gérer ${escapeHtml(group)}"><img src="whatsapp.svg" alt="" width="24" height="24"><span>${escapeHtml(group)}</span>${icon('chevron')}</button>`).join('')}</div>
    <button class="pause-button text-button" data-action="pause">${state.listening ? 'Mettre en pause' : 'Reprendre l’écoute'}</button>
    <button class="tour-launch" data-action="scenarios"><span><strong>Essayer le parcours complet</strong><small>Connexion, formulaires et reprises</small></span>${icon('chevron')}</button>`
}

function noticeHtml(value) {
  return escapeHtml(value).replace(/https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+/g, url => `<a href="${url}" target="_blank" rel="noopener noreferrer">Ouvrir le groupe dans WhatsApp</a>`)
}

function pairingStep(code) {
  return `<section class="question-step pairing-card" aria-labelledby="step-title">
    <div class="step-body"><div class="step-heading"><img src="whatsapp.svg" class="step-mark" width="36" height="36" alt="">
    <h2 id="step-title">Connecte WhatsApp</h2></div>
    <p class="step-description">Copie ce code pour associer ton compte.</p>
    <div class="pairing-code"><strong>${escapeHtml(code)}</strong><button type="button" class="copy-button" data-action="copy-code" data-code="${escapeHtml(code)}">${icon('copy')} Copier</button></div>
    <ol class="pairing-instructions"><li>Dans WhatsApp, ouvre <strong>Appareils connectés</strong>.</li><li>Touche <strong>Connecter un appareil</strong>, puis choisis la connexion avec un numéro de téléphone.</li><li>Colle le code et reviens ici.</li></ol></div>
    <div class="step-footer"><button class="secondary" data-action="defer-workflow">Retour à l’accueil</button></div></section>`
}

async function copyCode(button) {
  const code = button.dataset.code
  let copied = false
  try {
    await navigator.clipboard.writeText(code)
    copied = true
  } catch {
    const field = document.createElement('textarea')
    field.className = 'clipboard-field'
    field.value = code
    field.readOnly = true
    document.body.append(field)
    field.focus({ preventScroll:true })
    field.select()
    field.setSelectionRange(0, code.length)
    try { copied = document.execCommand('copy') } catch {}
    field.remove()
    if (button.isConnected) button.focus({ preventScroll:true })
  }
  if (button.isConnected) toast(copied ? 'Code copié' : 'Maintiens le doigt sur le code pour le copier.')
}

function liveQuestion(question) {
  const choices = question.options || []
  const buttons = question.buttons || []
  const chat = question.type === 'whatsapp-chat'
  const filling = question.type === 'filling'
  const canSkip = !question.required && !question.selected?.length && !chat
  const directQuestion = !chat && !buttons.length && question.label && question.label.length <= 140
  const title = directQuestion ? question.label : filling ? 'Mode de remplissage' : question.title || 'Une réponse manque'
  const notice = liveData.testing && liveData.notice
  let control = ''
  if (chat) {
    control = `${choices.length > 8 ? '<label class="chat-search"><span class="visually-hidden">Rechercher une discussion</span><input type="search" name="filter" autocomplete="off" placeholder="Rechercher une discussion"></label>' : ''}
      <fieldset class="chat-choices"><legend class="visually-hidden">Discussions WhatsApp</legend>${choices.map((name, index) =>
        `<label class="chat-choice"><input type="radio" name="answer" value="${index + 1}" ${answerDraft.value === String(index + 1) ? 'checked' : ''} required><span>${escapeHtml(name)}</span></label>`).join('')}</fieldset>
      <p class="muted" data-empty-search hidden>Aucune discussion trouvée.</p>`
  } else if (!buttons.length) {
    control = choices.length
      ? `<label class="modal-field">Ton choix<select name="answer" required><option value="">Choisir</option>${choices.map((choice, index) => `<option value="${index + 1}" ${answerDraft.value === String(index + 1) ? 'selected' : ''}>${escapeHtml(choice)}</option>`).join('')}</select></label>`
      : `<label class="modal-field">Ta réponse<input name="answer" type="${['email', 'tel'].includes(question.type) ? question.type : 'text'}" value="${escapeHtml(answerDraft.value)}" ${canSkip ? '' : 'required'} autocomplete="off"></label>`
  }
  return `<form id="answer-form" class="question-step${chat ? ' chat-step' : ''}" aria-labelledby="step-title" data-question-id="${escapeHtml(question.id)}">
    <div class="step-body"><div class="step-heading">${chat ? '<img src="whatsapp.svg" class="step-mark" width="36" height="36" alt="">' : `<span class="file-icon step-mark">${icon(filling ? 'layers' : 'file')}</span>`}
    ${directQuestion && question.title ? `<p class="step-context">${escapeHtml(question.title)}</p>` : ''}
    <h2 id="step-title">${escapeHtml(title)}</h2></div>
    ${!chat && !directQuestion && question.label ? `<p class="step-description">${escapeHtml(question.label)}</p>` : ''}
    ${question.notice ? `<p class="answer-error" role="status">${escapeHtml(question.notice)}</p>` : ''}
    ${notice ? `<p class="info live-notice">${noticeHtml(notice)}</p>` : ''}
    ${question.selected?.length ? `<p class="muted">Sélection actuelle · ${question.selected.map(escapeHtml).join(', ')}</p>` : ''}
    ${control}</div>
    <div class="step-footer"><p class="answer-error" role="alert"></p>
    ${buttons.length ? buttons.map((choice, index) => `<button class="${index ? 'secondary' : 'primary'}" type="button" data-answer="${escapeHtml(choice)}">${escapeHtml(choice)}</button>`).join('') : `<button class="primary" type="submit" ${chat && !answerDraft.value ? 'disabled' : ''}>Envoyer la réponse</button>`}
    ${chat ? '<button class="secondary" type="button" data-action="cancel-chat">Annuler</button>' : ''}
    ${canSkip ? '<button class="text-button skip-answer" type="button" data-action="skip-answer">Passer cette question</button>' : ''}</div></form>`
}

function renderLiveHome() {
  const { active, canAddGroup, delivery, editable, external, filling, groupCount, groups, listening, notice, pairingCode, prefilledForm, question, status, stopping, testConfigured } = liveData
  const mode = active ? filling : selectedMode ?? (filling || 'manual')
  const formattedDate = prefilledForm && new Date(prefilledForm.at).toLocaleString('fr', { dateStyle:'short', timeStyle:'short' })
  screen.innerHTML = `<div class="page-head"><div class="branded-title">${brandMark}<p class="greeting">Salam${state.profile.firstName ? ' ' + escapeHtml(state.profile.firstName) : ''} 👋</p></div><h2>On garde l’œil sur tes stages.</h2></div>
    ${pendingKey(liveData) ? `<button class="primary resume-step" data-action="resume-workflow">${pairingCode && !question ? 'Afficher le code WhatsApp' : question?.type === 'profile' ? 'Reprendre ma fiche' : question ? 'Reprendre la question' : 'Suivre la connexion'}</button>` : ''}
    ${notice ? `<div class="info live-notice" role="status">${icon('info')}<span>${noticeHtml(notice)}</span></div>` : ''}
    <div class="status-card ${listening ? '' : 'paused'}"><span class="status-dot"></span><div><strong>${escapeHtml(status)}</strong>${listening ? `<small>${groupCount} discussion${groupCount === 1 ? '' : 's'} WhatsApp en écoute</small>` : ''}</div></div>
    <div class="simulation">${icon(delivery === 'Simulation' ? 'flask' : 'file')}<div><strong>${escapeHtml(delivery || 'Lien prérempli')}</strong><p>${delivery === 'Envoi réel' ? 'Le bot envoie les formulaires après vérification.' : delivery === 'Simulation' ? 'Les formulaires sont remplis sans être envoyés.' : delivery === 'Essai' ? 'Le bot envoie une réponse au formulaire d’essai.' : 'Tu vérifies et envoies le formulaire depuis ton navigateur.'}</p></div></div>
    ${question ? '' : `<h3>Mode de remplissage</h3><div class="segments" role="group" aria-label="Mode de remplissage">${[['manual', 'Manuel'], ['auto', 'Automatique (IA)']].map(([key, label]) => `<button data-mode="${key}" aria-pressed="${mode === key}" class="${mode === key ? 'active' : ''}" ${editable ? '' : 'disabled'}>${label}</button>`).join('')}</div>`}
    <section class="card prefill-card" aria-labelledby="prefill-title">
      <div class="prefill-heading">${icon('link')}<h3 id="prefill-title">Lien prérempli</h3>${prefilledForm ? '<span class="badge">Prêt</span>' : ''}</div>
      ${prefilledForm ? `<p class="muted">Dernier lien reçu le ${escapeHtml(formattedDate)}. Vérifie tes réponses avant l’envoi.</p><button class="primary" data-action="open-form">Ouvrir le formulaire</button>` : '<p class="muted">Ton lien privé apparaîtra ici une fois le formulaire prêt.</p>'}
    </section>
    <div class="section-title"><h3>Discussions suivies</h3><button class="text-button" data-action="add-group" ${canAddGroup ? '' : 'disabled'}>+ Ajouter</button></div>
    <div class="group-list">${groups.map((group, index) => `<button class="group-row" data-group="${index}" aria-label="Gérer ${escapeHtml(group)}"><img src="whatsapp.svg" alt="" width="24" height="24"><span>${escapeHtml(group)}</span>${icon('chevron')}</button>`).join('')}</div>
    ${groups.length ? '' : '<p class="muted">Aucune discussion suivie pour le moment.</p>'}
    ${external ? '' : `<button class="pause-button text-button" data-action="pause" ${stopping ? 'disabled' : ''}>${stopping ? 'Arrêt en cours…' : active ? 'Arrêter l’écoute' : 'Démarrer l’écoute'}</button>`}
    ${testConfigured && !active && !external ? '<button class="secondary" data-action="start-test">Lancer l’essai</button>' : ''}`
}

function receiveLive(data, force = false) {
  if (pendingKey(data) !== pendingKey(liveData)) deferredKey = undefined
  if (force || liveData?.revision !== data.revision) {
    if (wizard && liveData?.revision === wizardRevision && JSON.stringify(liveData.profile) === JSON.stringify(data.profile)) wizardRevision = data.revision
    state.profile = data.profile
    if (!destinationsRevision) {
      state.countries = data.countries.map(code => countryLabels.of(code))
      state.zones = data.zones
    }
  }
  liveData = data
}

async function refreshLive() {
  if (changing || refreshing || document.hidden) return
  const sequence = changeSequence
  try {
    refreshing = true
    const data = await live.request()
    if (sequence !== changeSequence) return
    const previous = liveData
    const changed = JSON.stringify(previous) !== JSON.stringify(data)
    receiveLive(data)
    if (changed) {
      const newStep = pendingKey(previous) !== pendingKey(data)
      if (!newStep && modal.open) return
      if (!newStep && previous?.revision === data.revision && data.question && JSON.stringify(previous?.question) === JSON.stringify(data.question)
        && (!data.testing || previous?.notice === data.notice)) return
      if (newStep || workflowKey || state.tab === 'accueil' || previous?.editable !== data.editable) render()
    }
  } catch (error) {
    if (sequence !== changeSequence) return
    if (!liveData || error.status === 401 || error.status === 403) {
      liveData = undefined
      destinationsRevision = undefined
      deferredKey = undefined
      liveError = error.message
      state.tab = 'accueil'
      render()
    }
  } finally { refreshing = false }
}

async function changeLive(action, values, message, fromWizard = false) {
  if (changing) return
  changing = true
  changeSequence++
  try {
    const data = await live.request({ action, revision:liveData.revision, ...values })
    if (action === 'destinations') destinationsRevision = undefined
    const gated = ['profile', 'destinations'].includes(action) && liveData.question?.type === action
    receiveLive(data, action === 'profile' || action === 'destinations')
    if (gated || fromWizard) state.tab = 'accueil'
    if (modal.open) modal.close()
    render()
    if (message) toast(message)
  } catch (error) {
    if (fromWizard) {
      if (error.status === 409) {
        const latest = await live.request().catch(() => null)
        if (latest) {
          receiveLive(latest)
          render()
        }
        throw Error('Ta fiche a changé. Ferme puis rouvre le questionnaire pour charger la version actuelle.')
      }
      throw error
    }
    if (modal.open) {
      const feedback = modalBody.querySelector('[role="alert"]')
      if (feedback) feedback.textContent = error.message
      else toast(error.message)
    } else toast(error.message)
  } finally { changing = false }
}

function rankList(key) {
  const items = state[key]
  const locked = live && !liveData.editable && liveData.question?.type !== 'destinations'
  return `<ol class="rank-list">${items.map((name, index) => {
    const flag = key === 'countries' ? countryFlags.get(name) : name.startsWith('Europe') ? 'eu' : null
    const label = escapeHtml(name)
    return `<li class="rank-row"><span class="rank-number">${index + 1}</span><span class="rank-picture">${flag ? `<img src="flags/${flag}.svg" alt="" width="28" height="21">` : icon('globe')}</span>
      <span class="rank-name">${label}</span><span class="rank-controls">
      <button data-rank="${key}" data-index="${index}" data-step="-1" aria-label="Monter ${label}" ${locked || index === 0 ? 'disabled' : ''}>${icon('up')}</button>
      <button data-rank="${key}" data-index="${index}" data-step="1" aria-label="Descendre ${label}" ${locked || index === items.length - 1 ? 'disabled' : ''}>${icon('down')}</button>
      <button data-remove="${key}" data-index="${index}" aria-label="Retirer ${label}" ${locked ? 'disabled' : ''}>${icon('remove')}</button></span></li>`
  }).join('')}</ol>`
}

function renderDestinations(container = screen) {
  const locked = live && !liveData.editable && liveData.question?.type !== 'destinations' ? 'disabled' : ''
  const migration = live && state.zones.includes('Europe') && !locked
  container.innerHTML = `<div class="page-head"><div class="branded-title">${brandMark}<div><h2>Fin nemchi ?</h2><p class="arabic-heading" lang="ar" dir="rtl">فين نمشي؟</p></div></div><p class="muted">Tes pays, dans ton ordre de préférence.</p></div><section class="card"><h3>Mes pays prioritaires</h3>${rankList('countries')}<button class="text-button" data-action="add-country" ${locked}>+ Ajouter un pays</button></section><section class="card"><h3>Sinon, quelles zones ?</h3><p class="muted">Si tes pays ne sont pas proposés.</p>${rankList('zones')}<button class="text-button" data-action="add-zone" ${locked}>+ Ajouter une zone</button></section><div class="info">${icon('info')}<span>${locked ? 'Arrête l’écoute pour modifier tes préférences.' : migration ? 'Remplace « Europe » par Europe de l’Est, Europe de l’Ouest ou les deux.' : 'Le bot choisit le premier pays disponible de ton classement, puis essaie tes zones.'}</span></div><button class="primary" data-action="save-destinations" ${locked || (migration ? 'disabled' : '')}>Enregistrer mes préférences</button>`
}

function field(key, label, pictogram, type = 'text', values) {
  const value = state.profile[key]
  const choices = live && values ? ['', ...new Set([...values, ...(value ? [value] : [])])].map(choice =>
    `<option value="${escapeHtml(choice)}"${choice === value ? ' selected' : ''}>${escapeHtml((key === 'year' && /^[1-7]A$/.test(choice) ? years[Number(choice[0]) - 1] : choice) || 'Choisir')}</option>`
  ).join('') : values && options(values, value)
  return `<label class="field">${icon(pictogram)}<span>${label}</span>${values ? `<select name="${key}" required>${choices}</select>` : `<input name="${key}" type="${type}" value="${escapeHtml(value)}" required maxlength="120">`}${icon('chevron')}</label>`
}

function renderProfile() {
  const complete = Object.values(state.profile).every(Boolean)
  const locked = live && !liveData.editable && liveData.question?.type !== 'profile'
  const academicYears = live ? years.map((_, index) => (index + 1) + 'A') : years
  screen.innerHTML = `<div class="page-head"><div class="branded-title">${brandMark}<h2>Ta fiche étudiant</h2></div><p class="muted">Renseignée une fois, réutilisée pour tes formulaires.</p></div><div class="profile-complete ${complete ? '' : 'incomplete'}">${icon(complete ? 'check' : 'info')} ${complete ? 'Fiche complète' : 'Fiche à compléter'}</div><form id="profile-form"><fieldset class="student-fields" ${locked ? 'disabled' : ''}><section class="card form-card"><h3>Informations personnelles</h3>${field('firstName', 'Prénom', 'person')}${field('lastName', 'Nom', 'person')}${field('email', 'E-mail', 'email', 'email')}${field('phone', 'Téléphone', 'phone', 'tel')}</section><section class="card form-card"><h3>Mes études</h3>${field('university', 'Université', 'school')}${field('year', 'Année d’études', 'layers', 'text', academicYears)}${field('status', 'Statut', 'badge', 'text', ['Nouveau membre', 'Ancien membre'])}</section><p class="profile-note">${icon('info')} <span>${locked ? 'Arrête l’écoute pour modifier ta fiche.' : live ? 'Ces réponses servent à remplir tes prochains formulaires.' : 'Tu peux corriger tes réponses à tout moment.'}</span></p><div class="save-footer"><button class="primary" type="submit">Enregistrer ma fiche</button></div></fieldset></form>`
  const profileRevision = liveData?.revision
  document.querySelector('#profile-form').addEventListener('submit', event => {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.target))
    if (Object.values(values).some(value => !value.trim())) return toast('Complète les champs de ta fiche.')
    if (live) return changeLive('profile', { values, revision:profileRevision }, 'Fiche enregistrée')
    state.profile = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]))
    toast('Fiche enregistrée dans la démo')
  })
}

function addRanked(key, title, values) {
  const available = values.filter(value => !state[key].includes(value))
  if (!available.length) return toast(live ? 'Toutes les options sont déjà ajoutées.' : 'Toutes les options de démonstration sont déjà ajoutées.')
  showModal(`<h2>${title}</h2><p class="muted">Ajouté à la fin de ton classement. Tu peux ensuite le déplacer.</p><label class="modal-field">Ton choix<select name="choice">${options(available)}</select></label><button class="primary">Ajouter au classement</button>`, data => {
    state[key].push(data.get('choice'))
    if (live) destinationsRevision ??= liveData.revision
    render()
    toast('Classement mis à jour')
  })
}

const actions = {
  about: () => showModal('<h2>Bienvenue dans la démo</h2><p class="muted">Explore Finemchi avec un profil fictif. Aucun service n’est connecté et aucun formulaire n’est envoyé. Les modifications disparaissent au rechargement.</p><button class="primary">C’est parti</button>'),
  menu: () => { if (modal.open) modal.close(); demo.open() },
  scenarios: () => demo.open(),
  theme: () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
    setTheme(theme)
    try { localStorage.setItem(themeKey, theme) } catch {}
  },
  close: () => modal.close(),
  reload: () => refreshLive(),
  telegram: () => live.close(),
  'open-form': () => live.openForm(liveData.prefilledForm.url),
  'resume-workflow': () => { deferredKey = undefined; render() },
  'defer-workflow': deferWorkflow,
  'copy-code': copyCode,
  pause: () => {
    if (live) {
      if (liveData.active) return changeLive('stop', {}, 'Arrêt demandé')
      return changeLive('start', { filling:selectedMode ?? (liveData.filling || 'manual') }, 'Démarrage demandé')
    }
    state.listening = !state.listening
    render()
    toast(state.listening ? 'Écoute fictive reprise' : 'Écoute fictive mise en pause')
  },
  replay: () => { state.answered = false; render() },
  'save-destinations': () => live ? changeLive('destinations', {
    revision:destinationsRevision ?? liveData.revision,
    ...(liveData.question?.type === 'destinations' && { id:liveData.question.id }),
    countries:state.countries.map(name => countryFlags.get(name).toUpperCase()),
    zones:state.zones
  }, 'Préférences enregistrées') : toast('Préférences enregistrées dans la démo'),
  'add-country': () => addRanked('countries', 'Ajouter un pays', countries),
  'add-zone': () => addRanked('zones', 'Ajouter une zone', allZones),
  'add-group': () => live ? changeLive('add-group', {}) : demo.addGroup(),
  'skip-answer': () => submitAnswer('/passer'),
  'cancel-chat': () => submitAnswer('/annuler'),
  'start-test': () => showModal('<h2>Lancer l’essai ?</h2><p class="muted">Cet essai publie un message dans le groupe WhatsApp de test, envoie réellement un formulaire Google Forms et utilise ton adresse e-mail.</p><p class="muted" role="alert"></p><button class="primary">Confirmer et lancer l’essai</button>', () => {
    void changeLive('start-test', {}, 'Essai démarré')
    return false
  }),
  question: () => demo.askYear()
}

async function submitAnswer(answer) {
  const form = document.querySelector('#answer-form')
  if (!form || changing) return
  const feedback = form.querySelector('[role="alert"]')
  const id = form.dataset.questionId
  if (!answer) { feedback.textContent = 'Choisis ou saisis une réponse.'; return }
  changing = true
  changeSequence++
  form.querySelectorAll('button, input, select').forEach(element => { element.disabled = true })
  try {
    const data = await live.request({ action:'answer', id, answer })
    answerDraft = { id:null, value:'' }
    receiveLive(data)
    render()
  } catch (error) {
    feedback.textContent = error.message
    form.querySelectorAll('button, input, select').forEach(element => { element.disabled = false })
    if (form.classList.contains('chat-step')) form.querySelector('[type="submit"]').disabled = !answerDraft.value
  } finally { changing = false }
}

document.addEventListener('input', event => {
  if (event.target.name === 'answer' && event.target.closest('#answer-form')) {
    answerDraft.value = event.target.value
    if (event.target.type === 'radio') event.target.form.querySelector('[type="submit"]').disabled = false
  }
  if (event.target.name === 'filter' && event.target.closest('#answer-form')) {
    const rows = workflow.querySelectorAll('.chat-choice')
    const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase().trim()
    const filter = normalize(event.target.value)
    let matches = 0
    for (const row of rows) {
      row.hidden = !normalize(row.textContent).includes(filter)
      if (!row.hidden) matches++
      else if (row.firstElementChild.checked) {
        row.firstElementChild.checked = false
        answerDraft.value = ''
      }
    }
    workflow.querySelector('[data-empty-search]').hidden = matches > 0
    event.target.form.querySelector('[type="submit"]').disabled = !answerDraft.value
  }
})
document.addEventListener('submit', event => {
  if (event.target.id !== 'answer-form') return
  event.preventDefault()
  void submitAnswer(new FormData(event.target).get('answer')?.trim())
})
document.addEventListener('click', event => {
  const button = event.target.closest('button')
  if (!button) return
  if (button.dataset.answer !== undefined) {
    void submitAnswer(button.dataset.answer)
  } else if (button.dataset.tab) {
    state.tab = button.dataset.tab
    if ((state.tab === 'profil' && liveData?.question?.type === 'profile') ||
        (state.tab === 'destinations' && liveData?.question?.type === 'destinations')) deferredKey = undefined
    render()
    screen.focus({ preventScroll: true })
    screen.scrollTop = 0
    if (live) void refreshLive()
  } else if (button.dataset.mode) {
    if (live) {
      selectedMode = button.dataset.mode
      render()
      return
    }
    state.mode = button.dataset.mode
    render()
    toast(`Mode ${state.mode} sélectionné · Démo`)
  } else if (button.dataset.rank) {
    const list = state[button.dataset.rank]
    const index = Number(button.dataset.index)
    const target = index + Number(button.dataset.step)
    if (target < 0 || target >= list.length) return
    const moved = list[index]
    list[index] = list[target]
    list[target] = moved
    if (live) destinationsRevision ??= liveData.revision
    render()
    const controls = `[data-rank="${button.dataset.rank}"][data-index="${target}"]:enabled`
    const container = workflowKey ? workflow : screen
    const nextControl = container.querySelector(`${controls}[data-step="${button.dataset.step}"]`) ?? container.querySelector(controls)
    nextControl?.focus()
  } else if (button.dataset.remove) {
    state[button.dataset.remove].splice(Number(button.dataset.index), 1)
    if (live) destinationsRevision ??= liveData.revision
    render()
  } else if (button.dataset.group) {
    const index = Number(button.dataset.group)
    if (live) {
      const editable = liveData.editable
      showModal(`<h2>${escapeHtml(liveData.groups[index])}</h2><p class="muted">${editable ? 'Retirer cette discussion de ta liste ?' : 'Arrête l’écoute pour retirer cette discussion.'}</p>${editable ? '<p class="muted" role="alert"></p><button class="secondary">Retirer la discussion</button>' : ''}`, () => {
        if (editable) void changeLive('remove-group', { index }, 'Discussion retirée')
        return false
      })
      return
    }
    showModal(`<h2>${escapeHtml(state.groups[index])}</h2><p class="muted">Discussion fictive surveillée par la démo.</p><button class="secondary">Retirer de la démo</button>`, () => { state.groups.splice(index, 1); render(); toast('Discussion retirée de la démo') })
  } else if (actions[button.dataset.action]) actions[button.dataset.action](button)
})

modalForm.addEventListener('submit', event => {
  event.preventDefault()
  if (submitModal?.(new FormData(modalForm)) !== false) modal.close()
})
modal.addEventListener('click', event => { if (event.target === modal) modal.close() })
let savedTheme
try { savedTheme = localStorage.getItem(themeKey) } catch {}
setTheme(savedTheme ?? live?.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
if (live) {
  render()
  live.ready()
  void refreshLive()
  document.addEventListener('visibilitychange', refreshLive)
  async function poll() {
    await refreshLive()
    setTimeout(poll, liveData?.active && (!liveData.listening || !liveData.canAddGroup) ? 1500 : 5000)
  }
  setTimeout(poll, 1500)
} else if (location.hash === '#parcours') demo.open()
else render()
