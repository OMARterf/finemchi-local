import { cleanLabel, normalizeLabel, pastDestination } from './label-match.js'
import { choiceType, countryKey, regionOf, withoutChoiceCode, withoutType } from './regions.js'

const noDestination = new Set(['aucun', 'aucune', 'none', 'n/a'].map(normalizeLabel))
const rankWords = ['premier premiere', 'deuxieme second seconde', 'troisieme', 'quatrieme', 'cinquieme', 'sixieme', 'septieme']
const ranksByWord = new Map(rankWords.flatMap((words, index) => words.split(' ').map(word => [word, index])))
const rankPattern = new RegExp(`\\b(?:([1-7])(?:er|ere|re|e|em|eme|st|nd|rd|th)?|(${[...ranksByWord.keys()].join('|')}))\\b`, 'g')

export function sameChoice(option, value) {
  // Le type d'échange se compare à part : « Italy*: 1 (juillet) (bilatéral) » reste le contrat « Italy*: 1 (juillet) ».
  const types = [choiceType(option), choiceType(value)]
  if (types[0] && types[1] && types[0] !== types[1]) return false
  const [plain, kept] = [withoutType(option), withoutType(value)]
  if (normalizeLabel(plain) === normalizeLabel(kept)) return true
  const saved = withoutChoiceCode(kept)
  if (normalizeLabel(withoutChoiceCode(plain)) === normalizeLabel(saved)) return true
  // Un contrat enregistré avec ses détails doit conserver sa période.
  if (saved.includes(':')) return false
  return sameCountry(plain, saved)
}

// « France (bilatéral) » et « France (unilatéral) » sont deux choix distincts ; une option sans type vaut pour les deux.
function sameCountry(a, b) {
  const country = countryKey(a)
  if (country === undefined || countryKey(b) !== country) return false
  const types = [choiceType(a), choiceType(b)]
  return !types[0] || !types[1] || types[0] === types[1]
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
  // Le pays de ce rang avec l'autre type d'échange est refusé aussi (proposition IA « France (unilatéral) » pour « France (bilatéral) »).
  const own = destinations[index]
  return usedCountries.some(country => sameCountry(option, country)) ||
    destinations.slice(0, 3).some((country, rank) => rank !== index && sameCountry(option, country)) ||
    (index < 3 && !!own && countryKey(option) !== undefined && countryKey(option) === countryKey(own) && !sameCountry(option, own))
}

export function matchRankedDestination(question, destinations = [], { regionIds = [], usedCountries = [], onSkip } = {}) {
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
    for (const option of options) if (countryKey(option) === countryKey(country) && !sameChoice(option, country)) onSkip?.(option, country)
    // Formulaire avec « France » et « France (bilatéral) » : le type enregistré départage.
    const typed = matches.filter(option => choiceType(option) === choiceType(country))
    if (matches.length) return matches.length === 1 ? matches[0] : typed.length === 1 ? typed[0] : null
  }
  // Par région, le type est libre, mais un pays déjà classé n'est jamais repris, même avec l'autre type.
  const placed = taken.map(countryKey).filter(Boolean)
  for (const region of regionIds) {
    const option = options.find(option => regionOf(option) === region && !placed.includes(countryKey(option)) && free(option))
    if (option !== undefined) return option
  }
  if (saved) return null
  const matches = options.filter(option => noDestination.has(normalizeLabel(option)))
  return matches.length === 1 ? matches[0] : null
}
