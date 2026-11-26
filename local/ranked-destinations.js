import { cleanLabel, normalizeLabel, pastDestination } from './label-match.js'

const countries = new Map()
const noDestination = new Set(['aucun', 'aucune', 'none', 'n/a'].map(normalizeLabel))
const displayNames = ['fr', 'en'].map(language => new Intl.DisplayNames([language], { type:'region', fallback:'none' }))
const nonCountries = new Set(['EU', 'EZ', 'QO', 'UN', 'XA', 'XB', 'ZZ'])
for (let first = 65; first <= 90; first++) {
  for (let second = 65; second <= 90; second++) {
    const code = String.fromCharCode(first, second)
    if (nonCountries.has(code)) continue
    for (const display of displayNames) {
      const name = display.of(code)
      if (name) {
        countries.set(code, code)
        countries.set(normalizeLabel(name), code)
      }
    }
  }
}
for (const [name, code] of Object.entries({ 'czech republic':'CZ', 'republique tcheque':'CZ', 'czechia':'CZ', 'tchequie':'CZ', 'ivory coast':'CI' })) {
  countries.set(normalizeLabel(name), code)
}

const withoutChoiceCode = value => String(value ?? '').replace(/^\s*[a-z]{2}\s*[-–—:]\s+(?=\p{L})/iu, '')

function countryKey(value) {
  const name = withoutChoiceCode(value).split(':')[0].replace(/\*/g, '').trim()
  return countries.get(name) ?? countries.get(normalizeLabel(name))
}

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
  const names = ['premier', 'premiere', 'deuxieme', 'second', 'seconde', 'troisieme', 'quatrieme', 'cinquieme']
  const ranks = [...words.matchAll(/\b(?:([1-5])(?:er|ere|re|e|em|eme|st|nd|rd|th)?|(premier|premiere|deuxieme|second|seconde|troisieme|quatrieme|cinquieme))\b/g)]
  const distinct = new Set(ranks.map(([, number, word]) => number ? Number(number) - 1 : [0, 0, 1, 1, 1, 2, 3, 4][names.indexOf(word)]))
  if (distinct.size === 1) return [...distinct][0]
}

export function matchRankedDestination(question, destinations = []) {
  const index = rankedDestinationIndex(question.label, question.options)
  if (index === undefined) return undefined
  const saved = index < 3 ? destinations[index]?.trim() : ''
  if (saved && question.kind === 'text') return saved
  const matches = (question.options ?? []).filter(option => saved ? sameChoice(option, saved) : noDestination.has(normalizeLabel(option)))
  return matches.length === 1 ? matches[0] : null
}
