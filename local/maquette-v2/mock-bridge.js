// Faux moteur pour la maquette : remplace window.finemchi (preload.cjs) avec des données fictives.
// Chaque scène reproduit un état que le vrai moteur (runtime.js) publie.
;(() => {
  const LINK = 'https://forms.gle/8kQ2xT7mZ1aBc'
  const TITLE = '3e manche — Exchanges 2026'
  const options = {
    committees: [{ city: 'Casablanca', association: "Medec'In-Casa", aliases: ['Medcine Casa'] }, { city: 'Rabat', association: "Med'Ociation", aliases: ['Med Association'] }, { city: 'Oujda', association: 'UCEMO' }, { city: 'Marrakech', association: 'AEMM' }, { city: 'Fès', association: 'FeMSA', aliases: ['FEMSA'] }, { city: 'Agadir', association: 'MSAA' }, { city: 'Tanger', association: 'MEDKhayr', aliases: ['Med Kair'] }],
    faculties: ['FMPC', 'UM6SS (Casablanca)', 'FMPR', 'UIASS', 'UM6SS (Rabat)', 'UIR', 'FMPM', 'UPM', 'UM6SS (Marrakech)', 'FMPDF', 'FMPO', 'FMPA', 'UPSSA (Agadir)', 'UM6SS (Agadir)', 'FMPT (Tanger)'],
    programs: ['SCOPE', 'SCORE (GAP inclut)', 'SCORE (GAP inclut) et SCOPE'],
    englishLevels: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2']
  }
  const slots = [['scolarite', 'Scolarité ou carte étudiant'], ['cin', 'CIN'], ['anglais', 'Certificat d\'anglais'], ['honneur', 'Engagement sur l\'honneur'], ['charte', 'Charte']]
  const profile = [['Nom', 'Bennani'], ['Prénom', 'Salma'], ['Numéro de téléphone', '+212 6 12 34 56 78'], ['Vous êtes', 'Ancien membre'], ['Année universitaire', '5A'], ['Comité local', 'Rabat'], ['Faculté', 'FMPR'], ['Type de programme', 'SCOPE'], ['Adresse e-mail', 'salma.bennani@etu.um5.ac.ma'], ['Numéro étudiant', '0021457'], ['Niveau d’anglais', 'B2'], ['Numéro de CIN', '']]
  const answers = [['Nom', 'Bennani'], ['Prénom', 'Salma'], ['Numéro de téléphone', '+212 6 12 34 56 78'], ['Adresse e-mail', 'salma.bennani@etu.um5.ac.ma'], ['Type de programme', 'SCOPE'], ['1er choix', 'Portugal'], ['2e choix', 'Brésil'], ['3e choix', 'Aucun'], ['CIN', 'cin_recto_verso.pdf'], ['Charte', 'charte_signee.pdf']].map(([label, value]) => ({ label, value }))
  const docPath = id => `C:\\Users\\salma\\AppData\\Roaming\\finemchi-local\\documents\\${id}.pdf`
  const questions = () => [
    { id: 'langue', status: 'open', label: 'Dans quelle langue souhaites-tu travailler pendant le stage ?', description: 'Une seule réponse.', type: 'choice', options: ['Français', 'Anglais', 'Portugais'], suggestedAnswer: 'Français', required: true },
    { id: 'allergies', status: 'open', label: 'As-tu des allergies connues ?', description: 'Écris « Aucune » si ce n\'est pas le cas.', type: 'text', suggestedAnswer: 'Aucune', suggestionInvented: true, required: true },
    { id: 'honneur', status: 'open', label: 'Je certifie sur l\'honneur l\'exactitude des informations fournies.', description: 'Case obligatoire du formulaire.', type: 'checkbox', options: ['Oui, je certifie'], required: true }
  ]
  const pdfQuestion = () => ({ id: 'justif', status: 'open', label: 'Joindre le justificatif d\'inscription (PDF)', type: 'file', options: slots.map(([id, label]) => ({ value: docPath(id), label })) })

  function base () {
    return {
      profile: { fields: profile.map(([label, value]) => ({ labels: [label], value })) },
      destinations: ['Portugal', 'Brésil', ''],
      documentSlots: slots.map(([id, label]) => ({ id, label })),
      documents: { scolarite: { name: 'attestation_scolarite_2026.pdf', file: docPath('scolarite') }, cin: { name: 'cin_recto_verso.pdf', file: docPath('cin') }, anglais: { name: 'toefl_itp_2025.pdf', file: docPath('anglais') }, honneur: null, charte: { name: 'charte_signee.pdf', file: docPath('charte') } },
      exchangeOptions: options,
      ai: { mode: 'assisted', provider: 'deepseek', keyPresent: true },
      aiStatus: 'ok',
      whatsappEnabled: wa,
      whatsapp: { status: 'ready', pairingCode: '', chats: [{ id: '120363041234567890@g.us', name: 'IFMSA Rabat · Exchanges' }, { id: '120363049876543210@g.us', name: 'Promo 5A · Officiel' }, { id: '212612345678@c.us', name: 'Comité local Rabat' }] },
      selectedChatIds: ['120363041234567890@g.us'],
      monitoring: wa,
      browser: { mode: 'dedicated', status: 'ready' },
      queue: [], parked: [], cancelled: [],
      schedule: null, activeJob: null, questions: [], notice: ''
    }
  }

  const now = () => Date.now()
  const opened = (reloads = 3) => ({ url: LINK, at: now() - 7000, openedAt: now() - 1000, status: 'open', reloads })
  const job = (status, extra = {}) => ({ id: 'job-1', url: LINK, title: TITLE, status, answers, ...extra })
  const scenes = {
    first: () => ({ ...base(), profile: { fields: [] }, documents: Object.fromEntries(slots.map(([id]) => [id, null])), destinations: [], ai: { mode: 'off', provider: 'deepseek', keyPresent: false }, aiStatus: '' }),
    idle: () => base(),
    // Fiche à moitié remplie : l'Accueil pose les infos manquantes en bulles dorées.
    incomplete: () => {
      const state = base()
      state.profile.fields = state.profile.fields.filter(field => !['Prénom', 'Numéro de téléphone', 'Faculté'].includes(field.labels[0]))
      state.destinations = []
      return state
    },
    waiting: () => ({ ...base(), schedule: { url: LINK, at: now() + 180000, status: 'waiting', reloads: 0 } }),
    reloading: () => ({ ...base(), schedule: { url: LINK, at: now() - 9000, status: 'reloading', reloads: 3 } }),
    filling: () => ({ ...base(), schedule: opened(), activeJob: job('preparing') }),
    pdf: () => ({ ...base(), schedule: opened(), activeJob: job('question'), questions: [pdfQuestion()] }),
    questions: () => ({ ...base(), schedule: opened(), activeJob: job('question'), questions: questions() }),
    ready: () => ({ ...base(), schedule: opened(), activeJob: job('ready', { invented: ['As-tu des allergies connues ?'], empty: [] }), questions: [] }),
    abandoned: () => ({ ...base(), schedule: { url: LINK, at: now() - 3600000, status: 'abandoned', reloads: 1200 } })
  }

  let scene = 'idle'
  let wa = false
  try { const saved = JSON.parse(localStorage.getItem('fm-maquette-5') || '{}'); if (saved.scene in scenes) scene = saved.scene; wa = Boolean(saved.wa) } catch {}
  let state = scenes[scene]()
  let listener = () => {}
  let ticker
  const publish = () => listener(structuredClone(state))

  function setScene (next) {
    scene = next
    // La vue « 1er lancement » s'ouvre sur Réglages : un rechargement rejoue le vrai démarrage de l'app.
    if (next === 'first') return save() || location.reload()
    state = scenes[next]()
    save()
    publish()
    tick()
    markBar()
  }
  function save () { try { localStorage.setItem('fm-maquette-5', JSON.stringify({ scene, wa })) } catch {} }
  function tick () {
    clearInterval(ticker)
    if (!['waiting', 'reloading'].includes(state.schedule?.status)) return
    // Après l'heure prévue, le moteur recharge toutes les 3 s.
    ticker = setInterval(() => {
      if (state.schedule?.at > now()) return
      state.schedule = { ...state.schedule, status: 'reloading', reloads: state.schedule.reloads + 1 }
      publish()
    }, 3000)
  }

  async function dispatch (action) {
    await new Promise(resolve => setTimeout(resolve, 120))
    const question = state.questions.find(item => item.id === action.id)
    switch (action.type) {
      case 'schedule.set':
        if (!/^https:\/\/(forms\.gle\/|docs\.google\.com\/forms\/)/.test(action.url)) throw Error('Colle un lien Google Forms (forms.gle/… ou docs.google.com/forms/…).')
        if (!Number.isFinite(action.at)) throw Error('Choisis une heure d’ouverture valide.')
        state.schedule = { url: action.url, at: action.at, status: action.at > now() ? 'waiting' : 'reloading', reloads: 0 }
        tick()
        break
      case 'schedule.cancel': state.schedule = null; break
      case 'schedule.reloadNow': state.schedule = { ...state.schedule, status: 'reloading', reloads: state.schedule.reloads + 1 }; break
      case 'question.answer':
        question.status = 'done'
        question.answer = action.answer
        if (state.questions.every(item => item.status === 'done')) setTimeout(() => { state.activeJob = { ...state.activeJob, status: 'ready' }; state.questions = []; publish() }, 900)
        break
      case 'question.edit': question.status = 'open'; break
      case 'form.cancel': state.activeJob = null; state.questions = []; break
      case 'ai.save': state.ai = { ...state.ai, mode: action.mode, provider: action.provider, keyPresent: state.ai.keyPresent || Boolean(action.key) }; break
      case 'ai.clearKey': state.ai = { ...state.ai, keyPresent: false }; break
      case 'profile.save': state.profile = action.profile; break
      case 'destinations.save': state.destinations = action.destinations; break
      case 'documents.set': {
        if (!/\.pdf$/i.test(action.path)) throw Error('Choisis un fichier PDF.')
        state.documents[action.slot] = { name: action.path.split(/[\\/]/).pop(), file: docPath(action.slot) }
        break
      }
      case 'documents.remove': state.documents[action.slot] = null; break
      case 'whatsapp.setEnabled': wa = action.enabled; save(); state.whatsappEnabled = wa; state.monitoring = wa && state.monitoring; markBar(); break
      case 'chat.select': state.selectedChatIds = [action.chatId]; break
      case 'monitor.start': state.monitoring = true; break
      case 'monitor.stop': state.monitoring = false; break
      case 'whatsapp.pair': state.whatsapp = { ...state.whatsapp, status: 'pairing', pairingCode: 'K7QD-2XMP' }; break
    }
    return structuredClone(state)
  }

  window.finemchi = {
    getState: async () => structuredClone(state),
    onState: callback => { listener = callback },
    dispatch,
    choosePdf: async () => 'C:\\Users\\salma\\Documents\\engagement_honneur.pdf',
    pathForFile: file => file.name,
    openUrl: async url => { window.open(url, '_blank', 'noopener') },
    copyText: async text => { try { await navigator.clipboard.writeText(text) } catch {} }
  }

  function markBar () {
    document.querySelectorAll('.mq [data-scene]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.scene === scene)))
    document.querySelector('.mq [data-wa]')?.setAttribute('aria-pressed', String(wa))
  }
  document.addEventListener('DOMContentLoaded', () => {
    markBar()
    tick()
    document.querySelector('.mq').addEventListener('click', event => {
      const button = event.target.closest('button')
      if (!button) return
      event.stopPropagation()
      if (button.dataset.scene) return setScene(button.dataset.scene)
      wa = !wa
      save()
      state.whatsappEnabled = wa
      state.monitoring = wa
      publish()
      markBar()
    })
  })
})()
