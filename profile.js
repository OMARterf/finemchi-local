import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'

import { normalize } from './text.js'
import { continents, countryCode, countryDirectory, countryName, isDestinationLabel, parseContinents, validateDestination } from './destinations.js'
export { normalize }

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

export function validate(profile, { requireGroup = true } = {}) {
  if (requireGroup && !isChatId(profile.groupId)) {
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
const setupQuestions = [
  { labels: ['Nom et prénom', 'Nom complet'] },
  { labels: ['Numéro de téléphone', 'Téléphone', 'N° de téléphone'] },
  { labels: ['Vous êtes', 'Statut de membre', 'Type de membre'], label: 'Statut de membre', options: ['Nouveau membre', 'Ancien membre'] },
  { labels: ['Année universitaire', 'Année d’études', 'Année d’étude'], options: ['1A', '2A', '3A', '4A', '5A', '6A', '7A'] },
  { labels: ['Université', 'Université d’origine'], label: 'Université (par exemple FMPR, UM6SS, UIR ou UIASS)' }
]


export async function saveProfile(filename, profile) {
  const temp = filename + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(profile, null, 2) + '\n', { flag: 'wx' })
    await rename(temp, filename)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

export async function completeProfile(profile, filename, ask, validationOptions) {
  for (const { labels, label = labels[0], options = [] } of setupQuestions) {
    const aliases = labels.map(normalize)
    const matches = field => field.labels.some(alias => aliases.includes(normalize(alias)))
    const field = profile.fields.find(matches)
    if (field && field.value !== '') continue

    const question = { label, options, required: true, selected: [] }
    const title = 'Préparation du profil · réponse enregistrée pour les prochains formulaires'
    let answer = await ask(question, title)
    while (!hasText(answer) || (options.length && !options.includes(answer))) {
      answer = await ask(question, title + '\nRéponse invalide. Réessaie.')
    }

    // Relire la fiche après l’attente pour conserver les modifications faites pendant la question.
    profile = validate(JSON.parse(await readFile(filename, 'utf8')), validationOptions)
    const current = profile.fields.find(matches)
    if (current && current.value !== '') continue
    if (current) current.value = answer
    else profile.fields.push({ labels, value: answer })

    await saveProfile(filename, profile)
  }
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
    label, options: [], selected: [], required: Boolean(buttons), buttons
  }, title)

  if (!profile.destination?.confirmed) {
    let draft = [...(profile.destination?.draft ?? profile.destination?.countries ?? [])]
    let review = Boolean(profile.destination?.countries && !profile.destination.draft)
    let title = countryDirectory()
    const old = profile.fields.find(field => field.labels.some(isDestinationLabel))
    if (old?.ranked && !draft.length) title += '\n\nAncien classement : ' + old.ranked.join(' > ')
    while (true) {
      if (review) {
        const list = draft.map((code, i) => (i + 1) + '. ' + countryName(code)).join('\n') || 'Aucun pays prioritaire'
        const action = await prompt('Confirme ton classement des pays :\n' + list, title,
          ['Confirmer', 'Ajouter un pays', 'Recommencer'])
        if (action === 'Confirmer') {
          const destination = { ...profile.destination, countries: draft, confirmed: true }
          delete destination.draft
          await saveDestination(destination)
          break
        }
        if (action === 'Recommencer') {
          draft = []
          await saveDestination({ ...profile.destination, draft })
        }
        review = false
        title = 'Classement des pays'
      } else if (draft.length >= 5) {
        const action = await prompt('As-tu un autre pays à ajouter ?', title, ['OK · Ajouter un pays', 'Terminer'])
        if (action === 'Terminer') {
          review = true
          title = 'Classement des pays'
          continue
        }
      }
      let code
      while (!code) {
        const rank = draft.length + 1
        const answer = await prompt('Pays n° ' + rank + ' : écris le nom du pays que tu vises à ce rang, puis envoie ton message. Utilise /passer pour terminer la liste.', title)
        if (answer === null) {
          review = true
          break
        }
        code = countryCode(answer)
        if (!code || draft.includes(code)) {
          title = code ? 'Ce pays figure déjà dans ton classement.' : 'Pays non reconnu. Écris un seul nom de pays.'
          code = undefined
        }
      }
      if (code) {
        draft = [...draft, code]
        await saveDestination({ ...profile.destination, draft })
        title = 'Choix ' + draft.length + ' enregistré : ' + countryName(code) + '.'
      } else title = 'Classement des pays'
    }
  }
  const previous = profile.destination.continents
  if (!previous || previous.includes('Europe')) {
    let title = 'Pays confirmés. Classe maintenant tes zones. L’Ouest inclut ici le nord et le sud de l’Europe.'
    if (previous?.length) title += '\nAncien ordre : ' + previous.join(' > ')
    const label = continents.map((c, i) => (i + 1) + '. ' + c).join('\n') +
      '\nEnvoie les noms ou numéros dans ton ordre de préférence, par exemple 3 > 2 > 1. Tu peux classer une partie des zones.'
    while (true) {
      const answer = await prompt(label, title)
      let ranking
      try {
        ranking = parseContinents(answer)
      } catch (error) {
        title = error.message
        continue
      }
      await saveDestination({ ...profile.destination, continents: ranking })
      break
    }
  }
  return profile
}
