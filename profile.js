import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'

import { isEmailAddress, isEmailLabel, normalize } from './text.js'
import { continents, countryCode, countryName, findContinent, parseContinents, validateDestination } from './destinations.js'
export { normalize }

export function isProfileEmail(value) {
  return isEmailAddress(value) && value.toLowerCase() !== 'camille@example.org'
}

function hasText(value) {
  return typeof value === 'string' && normalize(value).length > 0
}

function isTextList(values) {
  return Array.isArray(values) && values.length > 0 && values.every(hasText)
}

export function isGroupId(value) {
  return typeof value === 'string' && /^\d+(?:-\d+)?@g\.us$/.test(value)
}

export function isChatId(value) {
  return isGroupId(value) || (typeof value === 'string' && /^\d+@(?:c\.us|lid)$/.test(value))
}

export function normalizeGroupIds(profile) {
  if (profile.groupIds === undefined) return isChatId(profile.groupId) ? [profile.groupId] : []
  if (!Array.isArray(profile.groupIds) || profile.groupIds.some(id => !isChatId(id))) {
    throw Error('groupIds invalide dans profile.json.')
  }
  return [...new Set(profile.groupIds)]
}

export function validate(profile, { requireGroup = true } = {}) {
  const ids = normalizeGroupIds(profile)
  if (requireGroup && !ids.length) {
    throw Error('groupId invalide dans profile.json. Choisis une discussion dans Telegram ou copie son identifiant WhatsApp complet.')
  }
  if (profile.formTitle != null && typeof profile.formTitle !== 'string') {
    throw Error('formTitle doit être un texte dans profile.json. Pour accepter tous les titres, utiliser "" ou supprimer ce champ.')
  }

  const invalidModel = profile.model !== undefined && typeof profile.model !== 'string'
  if (!Array.isArray(profile.fields) || profile.fields.length === 0 || invalidModel) {
    throw Error('Vérifier fields et model dans profile.json.')
  }

  const knownLabels = new Set()
  if (profile.destination !== undefined) validateDestination(profile.destination)
  for (const field of profile.fields) {
    const fixedAnswer = (field.value === '' || hasText(field.value)) && field.ranked === undefined
    const rankedAnswers = isTextList(field.ranked) && field.value === undefined
    const validFallback = field.ifUnavailable === undefined || (rankedAnswers && hasText(field.ifUnavailable))
    if (!isTextList(field.labels) || !(fixedAnswer || rankedAnswers) || !validFallback) {
      throw Error('Chaque champ exige des libellés et une valeur ou un classement.')
    }
    for (const alias of field.labels) {
      const label = normalize(alias)
      if (knownLabels.has(label)) {
        throw Error('Libellé en double dans la fiche : ' + label)
      }
      knownLabels.add(label)
    }
  }
  return profile
}
const familyName = { key:'lastName', labels: ['Nom', 'Nom de famille', 'Last name'], label: 'Nom de famille' }
const givenName = { key:'firstName', labels: ['Prénom', 'First name'] }
const emailQuestion = { key:'email', labels: ['Adresse e-mail', 'Email'] }

function emailValue(field) {
  const value = field?.value ?? field?.ranked?.[0]
  return isProfileEmail(value) ? value : null
}

function emailField(fields) {
  const matches = fields.filter(field => field.labels.some(isEmailLabel))
  return matches.find(field => emailValue(field)) ?? matches[0]
}

export function profileEmail(fields) {
  return emailValue(emailField(fields))
}

function fieldForLabels(fields, labels) {
  const aliases = labels.map(normalize)
  return fields.find(field => field.labels.some(alias => aliases.includes(normalize(alias))))
}

export function profileNameFields(fields) {
  const family = fieldForLabels(fields, familyName.labels)
  const given = fieldForLabels(fields, givenName.labels)
  const fromExample = family?.value === 'Exemple' && given?.value === 'Camille' &&
    family.confirmed !== true && given.confirmed !== true
  return { family, given, fromExample }
}

function clearExampleNames(profile) {
  const { family, given, fromExample } = profileNameFields(profile.fields)
  if (!fromExample) return profile
  // Effacer les deux exemples ensemble pour pouvoir reprendre après la première réponse.
  return { ...profile, fields: profile.fields.map(field =>
    field === family || field === given ? { ...field, value: '' } : field) }
}

const setupQuestions = [
  familyName,
  givenName,
  emailQuestion,
  { key:'phone', labels: ['Numéro de téléphone', 'Téléphone', 'N° de téléphone'] },
  { key:'status', labels: ['Vous êtes', 'Statut de membre', 'Type de membre'], label: 'Statut de membre', options: ['Nouveau membre', 'Ancien membre'] },
  { key:'year', labels: ['Année universitaire', 'Année d’études', 'Année d’étude'], options: ['1A', '2A', '3A', '4A', '5A', '6A', '7A'] },
  { key:'university', labels: ['Université', 'Université d’origine'], label: 'Dans quelle université étudies-tu ?\nIndique par exemple FMPR, UM6SS, UIR ou UIASS.' }
]

function setupField(fields, question) {
  return question === emailQuestion ? emailField(fields) : fieldForLabels(fields, question.labels)
}

function setSetupAnswer(profile, question, current, value) {
  const { ranked, ifUnavailable, ...field } = current ?? { labels:question.labels }
  field.value = value
  if (question === familyName || question === givenName) field.confirmed = true
  if (current) profile.fields[profile.fields.indexOf(current)] = field
  else profile.fields.push(field)
}

export function studentProfile(profile) {
  const { family, given, fromExample } = profileNameFields(profile.fields)
  return Object.fromEntries(setupQuestions.map(question => {
    const field = setupField(profile.fields, question)
    const value = question === emailQuestion ? emailValue(field) :
      fromExample && (field === family || field === given) ? '' : field?.value ?? field?.ranked?.[0]
    return [question.key, value ?? '']
  }))
}

export function updateStudentProfile(profile, values) {
  const previous = studentProfile(profile)
  for (const question of setupQuestions) {
    const { key } = question
    const value = typeof values?.[key] === 'string' ? values[key].trim() : ''
    if (!hasText(value) || value.length > 120 ||
        (question === emailQuestion && !isProfileEmail(value)) ||
        (question.options && value !== previous[key] && !question.options.includes(value))) {
      throw Error('Vérifie le champ « ' + question.labels[0] + ' ».')
    }
    if (value === previous[key]) continue
    setSetupAnswer(profile, question, setupField(profile.fields, question), value)
  }
}

const countryRanks = [
  'premier', 'deuxième', 'troisième', 'quatrième', 'cinquième',
  'sixième', 'septième', 'huitième', 'neuvième', 'dixième'
]
const countryInstructions = [
  'Pour passer au classement des continents, écris « continent » ou le nom d’une zone, par exemple « Asie ».',
  'Pour terminer avec les pays déjà choisis, écris « passer ».'
].join('\n')

function rankingLine(label, values) {
  return label + ' : ' + (values.join(' > ') || 'aucun choix')
}

export async function saveProfile(filename, profile) {
  const temp = filename + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(profile, null, 2) + '\n', { flag: 'wx', mode:0o600 })
    await rename(temp, filename)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

export async function completeProfile(profile, filename, ask, { notify, review = false, ...validationOptions } = {}) {
  profile = clearExampleNames(profile)
  const load = async () => clearExampleNames(validate(JSON.parse(await readFile(filename, 'utf8')), validationOptions))
  async function saveAnswer(setup, editing = false) {
    const { labels, label = labels[0], options = [] } = setup
    const isEmail = setup === emailQuestion
    const find = fields => setupField(fields, setup)
    const answered = field => isEmail ? Boolean(emailValue(field)) : Boolean(field && field.value !== '')
    const field = find(profile.fields)
    if (!editing && answered(field)) return

    const previous = editing ? field?.value ?? field?.ranked?.join(' > ') : undefined
    const question = { label: [label, previous && 'Réponse enregistrée · ' + previous,
      'Ta réponse sera enregistrée dans ton profil pour les prochains formulaires.'].filter(Boolean).join('\n\n'),
      options, required: !editing, selected: [] }
    const title = editing ? 'Corriger ton profil' : 'Compléter ton profil'
    let notice
    let answer
    while (true) {
      answer = (await ask({ ...question, notice }, title))?.trim()
      if (answer === undefined && editing) return
      if (isEmail ? isProfileEmail(answer) : hasText(answer) && (!options.length || options.includes(answer))) break
      notice = isEmail ? 'Adresse invalide. Saisis une adresse e-mail valide.' : 'Réponse invalide. Réessaie.'
    }

    // Relire la fiche après l’attente pour conserver les modifications faites pendant la question.
    profile = await load()
    const current = find(profile.fields)
    if (!editing && answered(current)) return
    if (editing && JSON.stringify(current) !== JSON.stringify(field)) {
      throw Error('La réponse a été modifiée ailleurs. Rouvre la fiche pour la corriger.')
    }
    setSetupAnswer(profile, setup, current, answer)
    await saveProfile(filename, profile)
  }
  for (const question of setupQuestions) await saveAnswer(question)
  async function saveDestination(destination) {
    const latest = validate(JSON.parse(await readFile(filename, 'utf8')), validationOptions)
    if (JSON.stringify(profile.destination) !== JSON.stringify(latest.destination)) {
      throw Error('Le classement a été modifié ailleurs. Relance le profil pour reprendre avec la fiche enregistrée.')
    }
    latest.destination = destination
    await saveProfile(filename, latest)
    profile = latest
  }
  const prompt = (label, title, buttons) => ask({
    label, options: [], selected: [], required: Boolean(buttons), buttons, showSkipHint: false
  }, title)

  if (review) {
    const buttons = setupQuestions.map(({ labels, label = labels[0] }) => label.split('\n')[0])
    while (true) {
      const selection = await prompt('Choisis une réponse à corriger ou ferme la fiche.', 'Ta fiche Telegram', [...buttons, 'Fermer'])
      const question = setupQuestions[buttons.indexOf(selection)]
      if (!question) break
      await saveAnswer(question, true)
    }
    return profile
  }

  const destinationNeedsSetup = !profile.destination?.confirmed ||
    !profile.destination.continents || profile.destination.continents.includes('Europe')
  let continentNotice
  if (!profile.destination?.confirmed) {
    let draft = [...(profile.destination?.draft ?? profile.destination?.countries ?? [])]
    async function confirmCountries(action, firstContinent) {
      const destination = { ...profile.destination, countries: draft, confirmed: true }
      delete destination.draft
      if (action === 'passer') {
        destination.continents = []
        delete destination.continentDraft
      }
      if (action === 'continent') {
        if (!destination.continents?.includes('Europe')) delete destination.continents
        if (firstContinent) destination.continentDraft = [...new Set([...(destination.continentDraft ?? []), firstContinent])]
      }
      await saveDestination(destination)
    }
    const title = 'Classement des pays'
    if (profile.destination?.countries && !profile.destination.draft) {
      const action = await prompt(rankingLine('Pays enregistrés', draft.map(countryName)) +
        '\n\nTu peux confirmer cet ordre, ajouter un pays ou reprendre depuis le début.',
        title, ['Confirmer', 'Ajouter un pays', 'Recommencer'])
      if (action === 'Confirmer') await confirmCountries()
      else {
        if (action === 'Recommencer') draft = []
        await saveDestination({ ...profile.destination, draft })
      }
    }
    let notice
    while (!profile.destination?.confirmed) {
      const rank = countryRanks[draft.length] ?? (draft.length + 1) + 'e'
      const answer = await prompt([
        notice,
        'Quel est ton ' + rank + ' choix de pays ?',
        rankingLine('Pays ajoutés', draft.map(countryName)),
        countryInstructions
      ].filter(Boolean).join('\n\n'), title)
      const action = answer === null ? 'passer' : normalize(answer)
      if (action === 'passer') {
        await confirmCountries(action)
        break
      }
      const firstContinent = findContinent(action)
      if (firstContinent || ['continent', 'continents', 'continenet', 'europe'].includes(action)) {
        if (action === 'europe') continentNotice = 'Pour l’Europe, choisis « Europe de l’Est » ou « Europe de l’Ouest ».'
        await confirmCountries('continent', firstContinent)
        break
      }
      const code = countryCode(answer)
      if (!code || draft.includes(code)) {
        notice = code ? countryName(code) + ' figure déjà dans ton classement. Choisis un autre pays.' :
          'Pays non reconnu. Vérifie l’orthographe et écris un seul nom de pays.'
        continue
      }
      const confirmed = await prompt('Confirmer « ' + countryName(code) + ' » en position ' + (draft.length + 1) + ' ?',
        title, ['Confirmer', 'Corriger'])
      if (confirmed !== 'Confirmer') {
        notice = undefined
        continue
      }
      draft = [...draft, code]
      await saveDestination({ ...profile.destination, draft })
      notice = undefined
    }
  }
  const previous = profile.destination.continents
  if (!previous || previous.includes('Europe')) {
    const title = 'Classement des continents'
    let draft = profile.destination.continentDraft ?? []
    let notice = continentNotice
    while (draft.length < continents.length) {
      const available = continents.flatMap((continent, index) =>
        draft.includes(continent) ? [] : [(index + 1) + '. ' + continent])
      const answer = await prompt([
        notice,
        [
          rankingLine('Pays ajoutés', (profile.destination.countries ?? []).map(countryName)),
          rankingLine('Continents ajoutés', draft),
          previous?.length && rankingLine('Ancien classement', previous)
        ].filter(Boolean).join('\n'),
        'Zones disponibles\n' + available.join('\n'),
        'Indique le nom ou le numéro de ta prochaine zone. Pour classer plusieurs zones en une fois, écris leurs numéros dans l’ordre, par exemple « 3 > 2 > 1 ».\nPour terminer, écris « passer ».'
      ].filter(Boolean).join('\n\n'), title)
      let choices
      try {
        choices = parseContinents(answer)
        const duplicate = choices.find(choice => draft.includes(choice))
        if (duplicate) throw Error(duplicate + ' figure déjà dans ton classement. Choisis une zone encore disponible.')
      } catch (error) {
        notice = error.message
        continue
      }
      if (!choices.length) break
      draft = [...draft, ...choices]
      if (draft.length < continents.length) await saveDestination({ ...profile.destination, continentDraft: draft })
      notice = undefined
    }
    const destination = { ...profile.destination, continents: draft }
    delete destination.continentDraft
    await saveDestination(destination)
  }
  if (destinationNeedsSetup && notify) {
    await notify([
      'Classement des destinations enregistré\n',
      rankingLine('Pays', (profile.destination.countries ?? []).map(countryName)),
      rankingLine('Continents', profile.destination.continents)
    ].join('\n'))
  }
  return profile
}
