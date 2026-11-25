function createScenarioDemo({ screen, state, years, countries, allZones, escapeHtml: e, options, render: renderApp }) {
  const nav = document.querySelector('.app-shell nav')
  const discussions = ['Stages été · FMPR', 'Stages été · UIR', 'Mobilité internationale', 'Coordination des stages']
  const deliveries = {
    prefill: 'Lien prérempli dans Finemchi',
    simulation: 'Simulation dans Chrome',
    real: 'Envoi réel'
  }
  const profileQuestions = [
    ['lastName', 'Quel est ton nom de famille ?', 'El Amrani'],
    ['firstName', 'Quel est ton prénom ?', 'Lina'],
    ['email', 'Quelle est ton adresse e-mail ?', 'lina@example.com', 'email'],
    ['phone', 'Quel est ton numéro de téléphone ?', '+212 600 000 000', 'tel'],
    ['status', 'Quel est ton statut de membre ?', 'Nouveau membre', ['Nouveau membre', 'Ancien membre']],
    ['year', 'En quelle année étudies-tu ?', '3e année', years],
    ['university', 'Dans quelle université étudies-tu ?', 'FMPR']
  ]
  const catalog = [
    ['first', '↗', 'Première connexion', 'Lier Telegram et WhatsApp, choisir tes groupes et compléter ta fiche.'],
    ['returning', '↻', 'Reprendre un profil', 'Réutiliser une session et conserver ou modifier les discussions.'],
    ['forms', '≡', 'Recevoir un formulaire', 'Répondre à une question et comparer les trois modes d’envoi.'],
    ['recovery', '∿', 'Gérer une coupure', 'Voir la reprise automatique ou relier une session expirée.'],
    ['trial', '✓', 'Faire un essai', 'Confirmer l’e-mail, rejoindre le groupe privé et vérifier les réponses.']
  ]
  let scene
  let run
  let timer

  const action = (label, target, style = 'primary') => `<button type="button" class="${style}" data-scene="${target}">${label}</button>`
  const submit = label => `<button class="primary" type="submit">${label}</button>`
  const bot = message => `<div class="tour-message"><img src="logo.png" alt=""><p>${message}</p></div>`
  const choices = (name, values, checked) => values.map(([value, label]) =>
    `<label class="radio-choice"><input type="radio" name="${name}" value="${e(value)}" ${checked === value ? 'checked' : ''} required>${e(label)}</label>`
  ).join('')
  const list = values => `<ul class="tour-list">${values.map(value => `<li>${e(value)}</li>`).join('')}</ul>`
  const form = (fields, label) => `<form id="tour-form">${fields}${submit(label)}<p class="tour-error" role="alert"></p></form>`
  const field = (name, label, value = '', type = 'text') =>
    `<label class="modal-field">${label}<input name="${name}" type="${type}" value="${e(value)}" maxlength="120" required></label>`
  const select = (name, label, values, selected) =>
    `<label class="modal-field">${label}<select name="${name}">${options(values, selected)}</select></label>`
  const setupSteps = ['Telegram', 'Mode', 'WhatsApp', 'Discussions', 'Fiche', 'Destinations']
  const sampleCodes = ['F7K2-9Q4M', 'M3Q8-6F2K', 'Q9F6-M4K3']

  function go(next, focus = true) {
    clearTimeout(timer)
    scene = next
    render()
    if (focus) {
      screen.querySelector('h2').focus({ preventScroll: true })
      screen.scrollTop = 0
    }
  }

  function start(next) {
    const fresh = next === 'first'
    run = {
      fresh,
      profile: fresh ? {} : { ...state.profile },
      groups: fresh ? [] : [...state.groups],
      countries: fresh ? [] : [...state.countries],
      zones: fresh ? [] : [...state.zones],
      mode: fresh ? 'Manuel' : state.mode,
      question: 0,
      codeIndex: 0,
      delivery: 'prefill'
    }
    go(({ first: 'invite', returning: 'mode' })[next] ?? next)
  }

  function exit() {
    clearTimeout(timer)
    scene = null
    nav.hidden = false
    renderApp()
    screen.focus({ preventScroll: true })
  }

  function finishSetup() {
    for (const key of ['profile', 'groups', 'countries', 'zones', 'mode']) state[key] = run[key]
    if (run.fresh) state.prefilledForm = null
    state.tab = 'accueil'
    state.listening = true
    go('ready')
  }

  function render() {
    nav.hidden = true
    const [title, content, step] = views[scene]()
    const journey = step >= 0
      ? `<ol class="tour-progress" aria-label="Étapes de configuration">${setupSteps.map((label, i) =>
        `<li class="${i < step ? 'done' : ''}" ${i === step ? 'aria-current="step"' : ''}>${label}</li>`).join('')}</ol>`
      : ''
    const back = ['savedPrefill', 'homeYear', 'homeGroup'].includes(scene) ? action('‹ Retour à l’accueil', 'home', 'text-button')
      : scene === 'catalog' ? action('‹ Retour à Finemchi', 'exit', 'text-button') : action('‹ Scénarios', 'catalog', 'text-button')
    screen.innerHTML = `<section class="tour"><div class="tour-header">${back}<span class="tour-tag">Démo · Données fictives</span></div>
      ${journey}<h2 tabindex="-1">${title}</h2>${content}</section>`
  }

  const views = {
    homeYear: () => ['Quelle est ton année d’études ?', form(choices('year', years.map(year => [year, year]), state.profile.year), 'Envoyer la réponse')],
    homeGroup: () => {
      const available = discussions.filter(group => !state.groups.includes(group))
      return ['Discussion à surveiller sur WhatsApp', (available.length ? form(choices('group', available.map(group => [group, group])), 'Envoyer la réponse') : '<p class="muted">Toutes les discussions de la démo sont déjà suivies.</p>') + action('Annuler', 'home', 'secondary')]
    },
    catalog: () => ['Explore Finemchi',
      '<p class="muted">Choisis une situation et joue le rôle de l’étudiant.</p>' +
      `<div class="tour-catalog">${catalog.map(([target, icon, title, description]) =>
        `<button type="button" data-start="${target}"><span class="tour-launch-icon" aria-hidden="true">${icon}</span><span><strong>${title}</strong><small>${description}</small></span><span aria-hidden="true">›</span></button>`).join('')}</div>`],
    invite: () => ['Ton invitation Telegram', bot('Salam ! Un profil a été préparé pour toi depuis le tableau de bord.') +
      '<div class="tour-panel"><strong>Invitation privée · compte étudiant</strong><p class="muted">Appuie sur Démarrer pour associer cette discussion à ton profil.</p></div>' +
      action('Démarrer', 'mode') + action('Essayer avec un lien expiré', 'inviteExpired', 'secondary'), 0],
    inviteExpired: () => ['Ce lien a expiré', bot('Il te faut un nouveau lien depuis le tableau de bord pour lier ton profil.') +
      action('Simuler un nouveau lien', 'invite'), 0],
    mode: () => ['Comment veux-tu remplir les formulaires ?', bot(run.fresh
      ? 'Telegram est lié. Tu peux choisir ton mode de remplissage.'
      : 'Demande /connecter reçue. Ta discussion Telegram est déjà liée.') +
      form(choices('mode', [['Manuel', 'Manuel · je réponds aux questions manquantes'],
        ['Automatique (IA)', 'Automatique (IA) · le bot utilise ma fiche']], run.mode), 'Continuer'), 1],
    whatsapp: () => ['Associer WhatsApp', bot('Pour écouter tes discussions, il faut une session WhatsApp connectée.') +
      action('Connecter WhatsApp', 'phone') + action('Utiliser une session déjà connectée', 'session'), 2],
    phone: () => ['Ton numéro WhatsApp', bot('Indique ton numéro au format international. Tu peux garder le numéro fictif proposé.') +
      form(field('phone', 'Numéro WhatsApp', run.phone ?? '+212 600 000 000', 'tel'), 'Recevoir le code d’association'), 2],
    pairing: () => ['Associe ton appareil', bot('Dans WhatsApp, ouvre Appareils connectés, puis choisis la connexion avec un numéro de téléphone.') +
      `<div class="tour-code"><small>Code fictif</small><strong>${sampleCodes[run.codeIndex]}</strong><button type="button" class="secondary" data-action="copy-code" data-code="${e(sampleCodes[run.codeIndex])}">Copier</button></div>` +
      action('Simuler le code saisi dans WhatsApp', 'linked') + action('Simuler un code expiré', 'codeExpired', 'secondary'), 2],
    codeExpired: () => ['Code expiré', bot('WhatsApp attend un nouveau code d’association.') +
      action('Demander un nouveau code', 'newCode') + action('Corriger le numéro', 'phone', 'secondary'), 2],
    session: () => ['Session WhatsApp disponible', bot(run.groups.length
      ? 'La session est reconnue. Tu peux reprendre tes discussions enregistrées.'
      : 'La session est reconnue. Choisis maintenant les discussions à suivre.') +
      action('Continuer', 'linked') + action('Simuler une session expirée', 'phone', 'secondary'), 2],
    savedGroups: () => ['Discussions enregistrées', bot('Conserver cette liste ou la modifier ?') + list(run.groups) +
      action('Conserver', 'afterGroups') + action('Modifier', 'replaceGroups', 'secondary'), 3],
    allGroups: () => ['Choisis une discussion',
      form(choices('group', discussions.filter(group => !run.groups.includes(group)).map(group => [group, group])), 'Envoyer la réponse') +
      action('Annuler', run.groups.length ? 'groups' : 'catalog', 'secondary'), 3],
    groups: () => ['Tes discussions', list(run.groups) +
      action('Terminer', 'afterGroups') +
      (run.groups.length < discussions.length ? action('Ajouter une discussion', 'allGroups', 'secondary') : ''), 3],
    profile: () => {
      const [key, question, example, type = 'text'] = profileQuestions[run.question]
      const value = run.profile[key] ?? (key === 'phone' ? run.phone ?? example : example)
      const input = Array.isArray(type) ? choices('answer', type.map(item => [item, item]), value) : field('answer', 'Ta réponse fictive', value, type)
      return [question, `<p class="tour-question-progress">Question ${run.question + 1} sur ${profileQuestions.length}</p>` +
        `<progress class="tour-question-bar" value="${run.question + 1}" max="${profileQuestions.length}" aria-label="Progression de la fiche étudiant"></progress>` +
        form(input, 'Envoyer la réponse') + (run.question ? action('Question précédente', 'previousQuestion', 'secondary') : '') +
        action('Annuler', 'catalog', 'secondary'), 4]
    },
    countries: () => ['Quels pays préfères-tu ?', bot('Ajoute tes pays dans l’ordre. Le premier disponible sera prioritaire.') +
      list(run.countries) + (run.countries.length < countries.length
        ? form(select('country', 'Prochain pays', countries.filter(country => !run.countries.includes(country))), 'Choisir ce pays')
        : '') + action('Passer aux zones', 'zones', 'secondary'), 5],
    confirmCountry: () => ['Confirmer ce pays', bot(`Confirmer ${e(run.country)} en position ${run.countries.length + 1} ?`) +
      action('Confirmer', 'addCountry') + action('Corriger', 'countries', 'secondary'), 5],
    zones: () => ['Et si tes pays manquent ?', bot('Indique dans quel ordre essayer les zones de repli.') +
      list(run.zones) + (run.zones.length < allZones.length
        ? form(select('zone', 'Prochaine zone', allZones.filter(zone => !run.zones.includes(zone))), 'Ajouter cette zone')
        : '') + action('Terminer le classement', 'finishSetup', 'secondary'), 5],
    ready: () => ['Écoute active', bot('Ta fiche est prête. Les nouveaux liens des discussions suivantes seront surveillés.') +
      list(run.groups) + '<div class="tour-panel"><strong>Destinations</strong>' +
      `<p class="muted">${e([...run.countries, ...run.zones].join(' → ') || 'Premier pays reconnu dans le formulaire.')}</p></div>` +
      action('Recevoir un formulaire fictif', 'forms') + action('Ouvrir mon accueil', 'exit', 'secondary')],
    forms: () => ['Un lien arrive sur WhatsApp', bot(`« ${e(run.groups[0] ?? 'Mobilité internationale')} » a reçu un Google Forms pour un stage d’été.`) +
      form(select('mode', 'Remplissage', ['Manuel', 'Automatique (IA)'], run.mode) +
        select('delivery', 'Mode d’envoi du scénario', Object.values(deliveries), deliveries[run.delivery]) +
        choices('case', [['normal', 'Une réponse obligatoire manque'], ['known', 'Toutes les réponses sont dans la fiche'],
          ['blocked', 'Pièce jointe obligatoire'],
          ['uncertain', 'Confirmation Google indisponible']], 'normal'), 'Lancer le traitement')],
    processing: () => ['Formulaire en cours', `<ol class="tour-timeline" aria-live="polite">${[
      'Lien détecté dans WhatsApp', 'Formulaire ouvert', 'Fiche et destinations vérifiées'
    ].map((label, index) => `<li class="${index < run.progress ? 'done' : ''}">${label}</li>`).join('')}</ol>`],
    availability: () => ['Quel créneau te convient ?', bot('Cette réponse est requise pour cette inscription. Elle ne sera pas ajoutée à ta fiche.') +
      form(choices('slot', [['Juillet', 'Juillet'], ['Août', 'Août']]), 'Envoyer la réponse') + action('Annuler', 'forms', 'secondary')],
    optional: () => ['Un commentaire à ajouter ?', bot('Ce champ du formulaire est facultatif.') +
      form('<label class="modal-field">Commentaire fictif<input name="comment" maxlength="120"></label>', 'Envoyer la réponse') +
      action('Passer cette question', 'completeForm', 'secondary') + action('Annuler', 'forms', 'secondary')],
    blocked: () => ['Intervention requise', bot(run.case === 'blocked'
      ? 'Le formulaire demande une pièce jointe obligatoire. Une intervention est nécessaire.'
      : 'Il manque une réponse obligatoire que la fiche ne permet pas de déduire en mode automatique.') +
      (run.case === 'blocked' ? action('Essayer un autre formulaire', 'forms') : action('Retester en mode manuel', 'manualRetry')) +
      action('Revenir aux scénarios', 'catalog', 'secondary')],
    result: () => resultView(),
    review: () => reviewForm(run.review, run.delivery === 'prefill'),
    savedPrefill: () => reviewForm(state.prefilledForm, true),
    manualSend: () => ['Envoi manuel simulé', bot('Après un envoi depuis ton navigateur, le bot ne peut pas confirmer à ta place que Google a enregistré la réponse.') +
      action('Retour à l’accueil', 'home') + action('Retour aux scénarios', 'catalog', 'secondary')],
    duplicate: () => ['Formulaire déjà traité', bot('Le même formulaire a été republié. Le bot évite une nouvelle tentative automatique pour cet envoi.') +
      action('Voir le résultat précédent', 'result')],
    recovery: () => ['Connexion WhatsApp interrompue', bot('L’écoute est suspendue le temps de rétablir la connexion.') +
      action('Simuler la reprise automatique', 'resume') + action('Simuler une session expirée', 'sessionExpired', 'secondary')],
    resume: () => ['Retour en écoute', bot('La session est disponible. Le bot reprend les discussions enregistrées et vérifie les messages récents.') +
      action('Recevoir un formulaire fictif', 'forms') + action('Simuler un historique incomplet', 'historyGap', 'secondary')],
    historyGap: () => ['Historique à vérifier', bot('L’écoute a repris. Une partie des messages reçus pendant la coupure n’a pas pu être relue.') +
      action('Retour aux scénarios', 'catalog')],
    sessionExpired: () => ['Reconnecte WhatsApp', bot('La session a expiré. Une nouvelle association est nécessaire pour reprendre l’écoute.') +
      action('Reconnecter WhatsApp', 'phone')],
    trial: () => ['Vérifie ton profil avec un essai', bot('Où veux-tu recevoir le récapitulatif des réponses ?') +
      form(field('email', 'Adresse e-mail fictive', run.profile.email, 'email'), 'Confirmer l’adresse')],
    trialGroup: () => ['Rejoins le groupe privé', bot('Le lien d’essai sera publié dans le groupe privé prévu pour ce profil.') +
      action('J’ai rejoint le groupe fictif', 'trialResult') + action('Annuler l’essai', 'catalog', 'secondary')],
    trialResult: () => ['Consulte les réponses reçues', bot(`Voici l’aperçu de l’e-mail d’essai destiné à ${e(run.trialEmail)}.`) +
      `<div class="tour-panel"><strong>Récapitulatif de l’essai</strong>${list([run.profile.firstName + ' ' + run.profile.lastName, run.profile.university, run.countries[0] ?? 'Espagne'])}</div>` +
      action('Valider les réponses', 'trialVerified') + action('À corriger', 'editProfile', 'secondary')],
    trialVerified: () => ['Essai validé', bot('Les réponses du profil ont été vérifiées dans cet essai fictif.') + action('Retour aux scénarios', 'catalog')]
  }

  function reviewForm({ student, destination, slot, comment }, prefilled) {
    return ['Vérifie le formulaire', `<div class="tour-panel"><strong>Stage d’été</strong>
      <dl class="tour-summary"><dt>Étudiant</dt><dd>${e(student)}</dd><dt>Destination</dt><dd>${e(destination)}</dd>
      ${slot ? `<dt>Créneau</dt><dd>${e(slot)}</dd>` : ''}${comment ? `<dt>Commentaire</dt><dd>${e(comment)}</dd>` : ''}</dl></div>` +
      (prefilled ? action('Simuler l’envoi manuel', 'manualSend') : action('Retour au résultat', 'result'))]
  }

  function resultView() {
    const details = {
      prefill: ['Lien prérempli prêt', 'Ton lien privé apparaît sur l’accueil de Finemchi. Vérifie les réponses avant de les envoyer.'],
      simulation: ['Formulaire rempli dans Chrome', 'En mode simulation, le formulaire reste ouvert pour vérification.'],
      real: run.case === 'uncertain'
        ? ['Envoi à vérifier', 'La confirmation Google n’est pas parvenue. Vérifie le résultat avant toute nouvelle tentative.']
        : ['Réponse confirmée par Google', 'Dans ce scénario, Google a confirmé l’enregistrement de la réponse. L’attribution du stage dépend des organisateurs.']
    }
    const [title, message] = details[run.delivery]
    return [title, bot(message) + `<div class="tour-panel"><strong>Destination retenue · ${e(run.destination)}</strong>
      <p class="muted">${run.destinationReason}</p></div>` +
      (run.delivery === 'prefill' || run.delivery === 'simulation'
        ? action('Voir les réponses fictives', 'review')
        : action('Republier le même lien', 'duplicate')) +
      (run.delivery === 'prefill' ? action('Retrouver le lien sur l’accueil', 'home', 'secondary') : '') +
      action('Essayer un autre mode', 'forms', 'secondary')]
  }

  function completeForm() {
    const destinations = { Italie: 'Europe de l’Ouest', Japon: 'Asie', 'Afrique du Sud': 'Afrique' }
    const available = Object.keys(destinations)
    const preferred = run.countries.find(country => available.includes(country))
    const zone = run.zones.find(item => Object.values(destinations).includes(item))
    run.destination = preferred ?? available.find(country => destinations[country] === zone) ?? available[0]
    run.destinationReason = preferred ? 'Premier pays disponible dans ton classement.'
      : zone ? `Premier pays du formulaire dans ta zone de repli · ${e(zone)}.` : 'Premier pays reconnu dans le formulaire.'
    run.review = {
      student: `${run.profile.firstName} ${run.profile.lastName}`,
      destination: run.destination,
      slot: run.slot,
      comment: run.comment
    }
    if (run.delivery === 'prefill') state.prefilledForm = run.review
    go('result')
  }

  function processForm() {
    run.progress = 0
    go('processing')
    function tick() {
      if (run.progress < 3) {
        run.progress += 1
        render()
        timer = setTimeout(tick, 400)
      } else if (run.case === 'blocked' || (run.mode !== 'Manuel' && run.case === 'normal')) {
        go('blocked')
      } else if (run.mode === 'Manuel' && run.case === 'normal') {
        go('availability')
      } else {
        completeForm()
      }
    }
    timer = setTimeout(tick, 320)
  }

  const commands = {
    exit,
    home: () => { state.tab = 'accueil'; exit() },
    newCode: () => { run.codeIndex = (run.codeIndex + 1) % sampleCodes.length; go('pairing') },
    linked: () => go(run.groups.length ? 'savedGroups' : 'allGroups'),
    replaceGroups: () => { run.groups = []; go('allGroups') },
    afterGroups: () => run.fresh ? go('profile') : finishSetup(),
    previousQuestion: () => { run.question -= 1; go('profile') },
    addCountry: () => { run.countries.push(run.country); go('countries') },
    finishSetup,
    completeForm,
    manualRetry: () => { run.mode = 'Manuel'; go('forms') },
    editProfile: () => { state.tab = 'profil'; exit() }
  }
  const answers = {
    homeYear: data => { state.profile.year = data.get('year'); state.answered = true; exit() },
    homeGroup: data => { state.groups.push(data.get('group')); exit() },
    mode: data => { run.mode = data.get('mode'); go(run.fresh ? 'whatsapp' : 'session') },
    phone: data => {
      const phone = data.get('phone').trim()
      if (!/^\+[1-9]\d{7,14}$/.test(phone.replace(/[ ()-]/g, ''))) return 'Utilise un numéro international, par exemple +212 600 000 000.'
      run.phone = phone
      go('pairing')
    },
    allGroups: data => { run.groups.push(data.get('group')); go('groups') },
    profile: data => {
      const answer = data.get('answer').trim()
      if (!answer) return 'Indique une réponse avant de continuer.'
      run.profile[profileQuestions[run.question][0]] = answer
      run.question += 1
      go(run.question === profileQuestions.length ? 'countries' : 'profile')
    },
    countries: data => { run.country = data.get('country'); go('confirmCountry') },
    zones: data => { run.zones.push(data.get('zone')); go('zones') },
    forms: data => {
      run.mode = data.get('mode')
      run.delivery = Object.keys(deliveries).find(key => deliveries[key] === data.get('delivery'))
      run.case = data.get('case')
      if (run.case === 'uncertain' && run.delivery !== 'real') return 'Choisis Envoi réel pour simuler une confirmation Google indisponible.'
      run.slot = ''
      run.comment = ''
      processForm()
    },
    availability: data => { run.slot = data.get('slot'); go('optional') },
    optional: data => { run.comment = data.get('comment').trim(); completeForm() },
    trial: data => { run.trialEmail = data.get('email'); go('trialGroup') }
  }

  screen.addEventListener('click', event => {
    const button = event.target.closest('[data-scene], [data-start]')
    if (!button) return
    if (button.dataset.start) return start(button.dataset.start)
    const target = button.dataset.scene
    if (commands[target]) commands[target]()
    else go(target)
  })
  screen.addEventListener('submit', event => {
    if (event.target.id !== 'tour-form') return
    event.preventDefault()
    const error = answers[scene](new FormData(event.target))
    if (error) screen.querySelector('.tour-error').textContent = error
  })

  return { get active() { return Boolean(scene) }, open: () => go('catalog'), askYear: () => go('homeYear'), addGroup: () => go('homeGroup'), render }
}
