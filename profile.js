export function normalize(value) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function hasText(value) {
  return typeof value === 'string' && normalize(value).length > 0
}

function isTextList(values) {
  return Array.isArray(values) && values.length > 0 && values.every(hasText)
}

export function validate(profile) {
  const filters = [profile.formTitle, profile.messagePhrase]
  const invalidFilter = filters.some(value => value != null && typeof value !== 'string')
  const validGroup = /^\d+(?:-\d+)?@g\.us$/.test(profile.groupId)
  if (!validGroup || invalidFilter || !filters.some(hasText)) {
    throw Error('Configurer groupId et au moins un filtre (formTitle ou messagePhrase) dans profile.json.')
  }

  const invalidModel = profile.model !== undefined && typeof profile.model !== 'string'
  if (!Array.isArray(profile.fields) || profile.fields.length === 0 || invalidModel) {
    throw Error('Vérifier fields et model dans profile.json.')
  }

  const knownLabels = new Set()
  for (const field of profile.fields) {
    const fixedAnswer = hasText(field.value) && field.ranked === undefined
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
