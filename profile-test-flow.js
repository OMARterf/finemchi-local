import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { formId } from './messages.js'
import { exampleProfileEmail, isGroupId } from './profile.js'
import { isEmailLabel } from './text.js'
import { processForm } from './forms.js'

export class ProfileTestError extends Error {}

export function normalizeProfileTestConfig(config) {
  const groupId = String(config?.groupId ?? '').trim()
  if (!isGroupId(groupId)) throw Error('Identifiant du groupe d’essai invalide.')
  let invite, form
  try { invite = new URL(config.inviteUrl); form = new URL(config.formUrl) } catch { throw Error('Liens d’essai invalides.') }
  if (invite.origin !== 'https://chat.whatsapp.com' || invite.username || invite.password || invite.search || invite.hash || !/^\/[A-Za-z0-9]{20,24}\/?$/.test(invite.pathname)) throw Error('Lien d’invitation WhatsApp invalide.')
  if (!formId(form.href) || form.username || form.password || form.hash || [...form.searchParams.keys()].some(key => key !== 'usp')) {
    throw Error('Le formulaire d’essai doit être un lien Google Forms direct sans paramètres de réponse.')
  }
  form.search = ''
  return { groupId, inviteUrl: invite.href.replace(/\/$/, ''), formUrl: form.href.replace(/\/$/, '') }
}

export function isProfileTestMessage(message) {
  return typeof message?.body === 'string' && /^Essai du profil [0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\nhttps:\/\/docs\.google\.com\/forms\/[^\s]+$/i.test(message.body)
}

function serialized(id) { return typeof id === 'string' ? id : id?._serialized ?? id?.$1 }
function isEmail(value) { return typeof value === 'string' && value !== exampleProfileEmail && /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value) && value.length <= 254 }
function prompt(label, buttons) {
  return { label, ...(buttons?.length && { buttons }), options:[], selected:[], required:true, showSkipHint:false }
}

async function detectPost(session, groupId, body, signal) {
  signal?.throwIfAborted()
  let detect, interrupt
  const observed = new Promise(resolve => { detect = resolve })
  const interrupted = new Promise((_, reject) => { interrupt = reject })
  const listener = message => {
    if (message?.fromMe && message.to === groupId && message.body === body) detect()
  }
  const abort = () => interrupt(signal.reason)
  const timer = setTimeout(() => interrupt(new ProfileTestError('Message d’essai non détecté dans le groupe.')), 20000)
  session.on('message_create', listener)
  signal?.addEventListener('abort', abort, { once:true })
  try {
    await Promise.race([interrupted, Promise.all([
      Promise.resolve().then(() => {
        signal?.throwIfAborted()
        return session.sendMessage(groupId, body, { waitUntilMsgSent:true })
      }), observed
    ])])
  } finally {
    clearTimeout(timer)
    session.removeListener('message_create', listener)
    signal?.removeEventListener('abort', abort)
  }
}

export async function runProfileTest({ config, accountDirectory, session, page, profile, notify, ask, report = () => {}, signal, emailConfig = {} }) {
  const test = normalizeProfileTestConfig(config)
  const apiKey = emailConfig.apiKey || process.env.PROFILE_TEST_RESEND_API_KEY
  const from = emailConfig.from || process.env.PROFILE_TEST_EMAIL_FROM
  if (!apiKey || !from) throw Error('Configure PROFILE_TEST_RESEND_API_KEY et PROFILE_TEST_EMAIL_FROM avant l’essai.')
  signal?.throwIfAborted()
  report('checking')
  const info = await session.getInviteInfo(new URL(test.inviteUrl).pathname.slice(1))
  if (![serialized(info?.id), serialized(info?.gid)].includes(test.groupId)) {
    throw new ProfileTestError('L’invitation ne correspond pas au groupe d’essai configuré.')
  }
  const emailField = profile.fields.find(field => field.labels.some(isEmailLabel))
  let email = emailField?.value ?? ''
  const question = prompt('Indique ou confirme l’adresse e-mail où recevoir les réponses de cet essai.' + (isEmail(email) ? '\n\nAdresse de la fiche : ' + email : ''), isEmail(email) ? ['Confirmer cette adresse', 'Saisir une autre adresse'] : [])
  let answer = await ask(question, 'Adresse e-mail de l’essai', signal)
  if (answer === 'Confirmer cette adresse' && isEmail(email)) answer = email
  else if (answer === 'Saisir une autre adresse') answer = await ask(prompt('Saisis l’adresse e-mail pour cet essai.'), 'Adresse e-mail de l’essai', signal)
  while (!isEmail(answer)) {
    signal?.throwIfAborted()
    answer = await ask(prompt('Adresse invalide. Saisis une adresse e-mail valide.'), 'Adresse e-mail de l’essai', signal)
  }
  email = answer.trim()
  const fields = profile.fields.map(field => {
    if (!field.labels.some(isEmailLabel)) return field
    const { ranked, ifUnavailable, ...fixedField } = field
    return { ...fixedField, value: email }
  })
  if (!emailField) fields.push({ labels: ['Adresse e-mail', 'Email'], value: email })
  report('invitation')
  await notify('Rejoins le groupe WhatsApp privé pour ton essai :\n' + test.inviteUrl, signal)
  const joined = await ask(prompt('As-tu rejoint le groupe privé ?', ['J’ai rejoint', 'Annuler']), 'Essai du profil', signal)
  if (joined !== 'J’ai rejoint') return { status: 'cancelled' }
  signal?.throwIfAborted()
  report('joining')
  const group = await session.getChatById(test.groupId)
  if (!group?.isGroup || serialized(group.id) !== test.groupId || group.isReadOnly) {
    throw new ProfileTestError('Le groupe d’essai est inaccessible en écriture. Vérifie que le compte WhatsApp l’a rejoint et peut y publier.')
  }
  const ownId = serialized(session.info?.wid)
  const contains = ids => group.participants.some(p => ids.includes(serialized(p.id)))
  if (ownId && group.participants?.length && !contains([ownId])) {
    const [alternate = {}] = await session.getContactLidAndPhone([ownId]).catch(() => [])
    if (!contains([alternate.lid, alternate.pn].filter(Boolean))) {
      throw new ProfileTestError('Le compte WhatsApp ne figure pas dans le groupe d’essai.')
    }
  }
  const attempt = randomUUID()
  const body = 'Essai du profil ' + attempt + '\n' + test.formUrl
  report('publishing')
  await detectPost(session, test.groupId, body, signal)
  report('detected')
  const directory = join(accountDirectory, 'profile-tests', attempt)
  await mkdir(directory, { recursive: true })
  let answers
  await processForm(page, test.formUrl, { ...profile, fields, model: '', formTitle: '' }, {
    submit: true, directory, signal, expectedFormId: formId(test.formUrl),
    ask: (q, title) => ask(q, title, signal), report,
    onConfirmedAnswers: value => { answers = value }
  }, Date.now())
  if (!answers) throw Error('Envoi non confirmé ; vérifie Google Forms avant de réessayer.')
  report('emailing')
  try {
    const requestSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000)
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', redirect: 'error', signal: requestSignal,
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': attempt },
      body: JSON.stringify({ from, to: [email], subject: 'Réponses de ton essai Google Forms', text: 'Formulaire : ' + test.formUrl + '\n\n' + answers.map(a => a.label + ' : ' + (a.values.join(', ') || '(sans réponse)')).join('\n') })
    })
    if (!response.ok) throw Error('HTTP ' + response.status)
  } catch {
    report('email_failed')
    return { status: 'email_failed', submitted: true }
  }
  report('review')
  const review = await ask(prompt('Consulte les réponses reçues par e-mail.', ['Valider les réponses', 'À corriger']), 'Résultat de l’essai', signal)
  const status = review === 'Valider les réponses' ? 'validated' : review === 'À corriger' ? 'correction' : 'cancelled'
  report(status)
  return { status, submitted: true }
}
