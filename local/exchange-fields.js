import { committees, englishLevels } from './exchange-options.js'
import { cleanLabel, formatAnswer, isExcludedLabel, normalizeLabel } from './label-match.js'
import { sameChoice } from './ranked-destinations.js'

const committeeLabels = {
  city:['ville', 'comite local ville', 'comite locale ville'],
  association:['association', 'comite local', 'comite locale', 'comite', 'local committee', 'lc']
}
const facultyLabels = ['universite', 'universite d origine', 'faculte', 'faculte de medecine', 'faculte d origine', 'etablissement', 'faculty', 'university', 'faculte universite']
const yearLabel = /^(?:annee universitaire|annee d etudes?|niveau d etudes?|annee de medecine|year of study|study year|en quelle annee etes vous)(?: (?:20)?\d{2} (?:20)?\d{2})?$/
const programLabel = /^(?:(?:type de )?programme(?: s|s)?(?: (?:auquel(?: s)?|auxquels) vous souhaitez participer| souhaite(?: s)?| d echange)?|type d echange|exchange program(?:me)?)$/
const englishLabels = ['niveau d anglais', 'niveau en anglais', 'english level', 'anglais', 'level of english', 'english proficiency', 'niveau de langue anglaise']
const exchangeLabel = label => cleanLabel(String(label ?? '').replace(/\(\s*(ville)\s*\)/gi, ' $1 '))

function savedValue(fields, labelGroups) {
  for (const labels of labelGroups) {
    const matches = fields.filter(field => field.labels?.some(alias => labels.includes(exchangeLabel(alias))))
    if (!matches.length) continue
    const values = matches.map(field => (field.ranked?.length ? field.ranked[0] : field.value) ?? '').filter(Boolean)
    return values.length && values.every(value => normalizeLabel(value) === normalizeLabel(values[0])) ? values[0] : null
  }
  return null
}

function uniqueChoice(options, predicate, onAmbiguous) {
  const matches = options.filter(predicate)
  if (matches.length > 1) onAmbiguous?.()
  return matches.length === 1 ? matches[0] : null
}

function committeeFor(value) {
  const key = normalizeLabel(value)
  if (!key) return null
  const matches = committees.filter(item => [item.city, item.association, ...(item.aliases ?? [])].some(name => normalizeLabel(name) === key))
  return matches.length === 1 ? matches[0] : null
}

function committeeChoice(option, committee, answerKind) {
  const cities = [committee.city]
  const associations = [committee.association, ...(committee.aliases ?? [])]
  const allowed = answerKind === 'city' ? cities : answerKind === 'association' ? associations : [...cities, ...associations]
  if (allowed.some(name => sameChoice(option, name))) return true
  return cities.some(city => associations.some(association =>
    sameChoice(option, `${city} ${association}`) || sameChoice(option, `${association} ${city}`)))
}

function studyYear(value) {
  // le suffixe « 2025 2026 » (parenthèses normalisées en espaces) est ignoré
  const label = normalizeLabel(value).replace(/ (?:20)?\d{2} (?:20)?\d{2}$/, '')
  const tail = '(?: (?:annee|year))?(?: (?:de )?medecine(?: generale)?)?(?: et plus)?'
  const numeric = new RegExp(`^([1-7]) ?(?:a|e|eme|re|ere|er|st|nd|rd|th)?${tail}$`).exec(label)?.[1] ?? /^year ([1-7])$/.exec(label)?.[1]
  if (numeric) return numeric
  const ordinals = ['premiere', 'deuxieme', 'troisieme', 'quatrieme', 'cinquieme', 'sixieme', 'septieme']
  const english = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh']
  const word = /^([a-z]+) (?:annee|year)(?: (?:de )?medecine(?: generale)?)?(?: et plus)?$/.exec(label)?.[1]
  const index = Math.max(ordinals.indexOf(word), english.indexOf(word))
  return index < 0 ? null : String(index + 1)
}

function programSet(value) {
  const label = normalizeLabel(value)
  const words = label.split(' ')
  if (words.some(word => !['score', 'scope', 'gap', 'inclut', 'inclus', 'et'].includes(word))) return null
  const names = ['SCORE', 'SCOPE'].filter(name => words.includes(name.toLowerCase()))
  return names.length ? names.join('+') : null
}

export function matchExchangeField(question, fields = [], onAmbiguous) {
  if (isExcludedLabel(question.label)) return undefined
  const label = exchangeLabel(question.label)
  const kind = question.kind
  const options = question.options ?? []

  if (Object.values(committeeLabels).flat().includes(label)) {
    const answerKind = committeeLabels.city.includes(label) ? 'city' : 'association'
    const groups = answerKind === 'city'
      ? [[label], committeeLabels.city, committeeLabels.association]
      : [[label], committeeLabels.association, committeeLabels.city]
    const committee = committeeFor(savedValue(fields, groups))
    if (!committee) return null
    if (kind === 'text') return answerKind === 'city' ? committee.city : committee.association
    if (kind === 'choice') {
      const choiceKind = answerKind === 'association' && label !== 'association' ? 'either' : answerKind
      return uniqueChoice(options, option => committeeChoice(option, committee, choiceKind), onAmbiguous)
    }
    return null
  }

  if (facultyLabels.includes(label)) {
    const value = savedValue(fields, [[label], facultyLabels])
    if (!value) return null
    if (kind === 'text') return value
    if (kind !== 'choice') return null
    const normalized = normalizeLabel(value)
    if (normalized === 'um6ss' && options.some(option => /^(?:[a-z]{2} )?um6ss /.test(normalizeLabel(option)))) {
      onAmbiguous?.()
      return null
    }
    return uniqueChoice(options, option => sameChoice(option, value) || normalizeLabel(option).split(' ').includes(normalized), onAmbiguous)
  }

  if (yearLabel.test(label) || label === 'annee') {
    if (label === 'annee' && kind !== 'choice') return null
    const value = savedValue(fields, [[label], ['annee universitaire', 'annee d etudes', 'annee d etude']])
    if (!value) return null
    if (kind === 'text') return label.startsWith('annee universitaire') && studyYear(value) ? null : value
    if (kind !== 'choice') return null
    const year = studyYear(value)
    return uniqueChoice(options, option => sameChoice(option, value) || (year && studyYear(option) === year), onAmbiguous)
  }

  if (programLabel.test(label)) {
    const value = savedValue(fields, [[label], ['type de programme', 'type de programme s auquel s vous souhaitez participer']])
    const selected = programSet(value)
    if (!selected) return null
    if (kind === 'text') return value
    if (kind === 'choice') return uniqueChoice(options, option => sameChoice(option, value) || programSet(option) === selected, onAmbiguous)
    return null
  }

  if (englishLabels.includes(label)) {
    const value = savedValue(fields, [[label], englishLabels])
    if (kind === 'text') return formatAnswer(question, value)
    const level = normalizeLabel(value)
    if (kind !== 'choice' || !englishLevels.includes(level.toUpperCase())) return null
    return uniqueChoice(options, option => sameChoice(option, value) || normalizeLabel(option).split(' ')[0] === level, onAmbiguous)
  }

  return undefined
}
