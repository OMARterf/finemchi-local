import { cleanLabel, normalizeLabel, pastDestination } from './label-match.js'
import { countryKey, regionOf, withoutChoiceCode } from './regions.js'

const noDestination = new Set(['aucun', 'aucune', 'none', 'n/a'].map(normalizeLabel))
const rankWords = ['premier premiere', 'deuxieme second seconde', 'troisieme', 'quatrieme', 'cinquieme', 'sixieme', 'septieme']
const ranksByWord = new Map(rankWords.flatMap((words, index) => words.split(' ').map(word => [word, index])))
const rankPattern = new RegExp(`\\b(?:([1-7])(?:er|ere|re|e|em|eme|st|nd|rd|th)?|(${[...ranksByWord.keys()].join('|')}))\\b`, 'g')

export function sameChoice(option, value) {
  if (normalizeLabel(option) === normalizeLabel(value)) return true
  const saved = withoutChoiceCode(value)
  if (normalizeLabel(withoutChoiceCode(option)) === normalizeLabel(saved)) return true
  // Un contrat enregistré avec ses détails doit conserver sa période.
  if (saved.includes(':')) return false
  const country = countryKey(saved)
  return country !== undefined && countryKey(option) === country
}

export function rankedDestinationIndex(label, options = []) {
  const words = cleanLabel(label)
  if (pastDestination.test(normalizeLabel(label)) || !/\b(?:choix|v(?:œ|oe)u|preference|choice)\b/.test(words)) return
  if (!/\b(?:pays|country)\b/.test(words) && (!options.length || options.filter(countryKey).length * 2 < options.length)) return
  const ranks = [...words.matchAll(rankPattern)]
  const distinct = new Set(ranks.map(([, number, word]) => number ? Number(number) - 1 : ranksByWord.get(word)))
  if (distinct.size === 1) return [...distinct][0]
}

export function rankedCountryIsUsed(option, index, destinations, usedCountries) {
  const code = countryKey(option)
  return code !== undefined && (usedCountries.some(country => countryKey(country) === code) ||
    destinations.slice(0, 3).some((country, rank) => rank !== index && countryKey(country) === code))
}

export function matchRankedDestination(question, destinations = [], { regionIds = [], usedCountries = [] } = {}) {
  const options = question.options ?? []
  const index = rankedDestinationIndex(question.label, options)
  if (index === undefined) return undefined
  const saved = index < 3 ? destinations[index]?.trim() : ''
  if (saved && question.kind === 'text') return saved
  // Les pays des rangs précédents leur restent réservés ; ceux des rangs suivants peuvent monter.
  const taken = [...usedCountries, ...destinations.slice(0, Math.min(index, 3))]
  const free = option => !rankedCountryIsUsed(option, index, [], taken)
  // Un pays enregistré absent cède sa place au suivant du classement, puis aux régions, sans laisser de trou.
  for (const country of destinations.slice(index, 3).map(value => value?.trim()).filter(Boolean)) {
    const matches = options.filter(option => sameChoice(option, country) && free(option))
    if (matches.length) return matches.length === 1 ? matches[0] : null
  }
  for (const region of regionIds) {
    const option = options.find(option => regionOf(option) === region && free(option))
    if (option !== undefined) return option
  }
  if (saved) return null
  const matches = options.filter(option => noDestination.has(normalizeLabel(option)))
  return matches.length === 1 ? matches[0] : null
}
