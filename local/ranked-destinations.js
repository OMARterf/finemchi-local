import { normalizeLabel } from './documents.js'

const countries = new Map()
const noDestination = new Set(['aucun', 'aucune', 'none', 'n/a'].map(normalizeLabel))
const displayNames = ['fr', 'en'].map(language => new Intl.DisplayNames([language], { type:'region' }))
for (let first = 65; first <= 90; first++) {
  for (let second = 65; second <= 90; second++) {
    const code = String.fromCharCode(first, second)
    countries.set(normalizeLabel(code), code)
    for (const display of displayNames) {
      const name = display.of(code)
      if (name !== code) countries.set(normalizeLabel(name), code)
    }
  }
}
for (const [name, code] of Object.entries({ 'czech republic':'CZ', 'republique tcheque':'CZ', 'czechia':'CZ', 'tchequie':'CZ' })) {
  countries.set(normalizeLabel(name), code)
}

function countryKey(value) {
  const name = normalizeLabel(String(value).split(':')[0].replace(/\*/g, ''))
  return countries.get(name) ?? name
}

export function rankedDestinationIndex(label) {
  const words = normalizeLabel(label)
  if (!/\b(pays|country)\b/.test(words) || !/\b(choix|choice)\b/.test(words)) return null
  const rank = /\b([1-5])(?:er|ere|e|eme|st|nd|rd|th)?\b/.exec(words)?.[1]
  if (rank) return Number(rank) - 1
  const names = ['premier', 'premiere', 'deuxieme', 'second', 'seconde', 'troisieme', 'quatrieme', 'cinquieme']
  const word = words.split(' ').find(part => names.includes(part))
  return word ? [0, 0, 1, 1, 1, 2, 3, 4][names.indexOf(word)] : null
}

export function matchRankedDestination(question, destinations = []) {
  const index = rankedDestinationIndex(question.label)
  if (index === null) return undefined
  const saved = index < 3 ? destinations[index]?.trim() : ''
  if (!saved) return question.options?.find(option => noDestination.has(normalizeLabel(option))) ?? null
  if (question.kind === 'text') return saved
  const exact = question.options.filter(option => normalizeLabel(option) === normalizeLabel(saved))
  if (exact.length === 1) return exact[0]
  if (exact.length > 1) return null
  if (saved.includes(':')) return null
  const alias = question.options.filter(option => countryKey(option) === countryKey(saved))
  return alias.length === 1 ? alias[0] : null
}
