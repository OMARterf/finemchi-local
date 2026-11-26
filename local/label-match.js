export const normalizeLabel = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export const pastDestination = /\b(?:deja|precedent(?:e|es|s)?|effectue\w*|visite\w*)\b/

const polite = ['veuillez', 'merci de', 'quel est', 'quelle est', 'quels sont', 'quelles sont', 'indiquez', 'indique', 'indiquer', 'saisissez', 'saisis', 'renseignez', 'entrez', 'precisez', 'votre', 'vos', 'ton', 'ta', 'tes', 'your', 'enter', 'please']
const prefix = new RegExp(`^(?:(?:${polite.join('|')}) )+`)
const suffix = / en (?:majuscules?|minuscules?)$/
const stop = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'et', 'a', 'en'])
const neutral = new Set(['famille', 'complet', 'complete', 'usage', 'personnel', 'personnelle', 'portable', 'mobile', 'whatsapp', 'actuel', 'actuelle', 'principal', 'principale', 'etudiant', 'etudiante', 'participant', 'participante', 'candidat', 'candidate', 'numero', 'adresse', 'electronique'])
const exclusions = new Set(['pere', 'mere', 'parent', 'parents', 'tuteur', 'tutrice', 'urgence', 'contact', 'conjoint', 'ami', 'responsable', 'garant', 'frere', 'soeur', 'encadrant', 'referent'])

export function cleanLabel(label) {
  const raw = String(label ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  return normalizeLabel(raw).replace(prefix, '').replace(suffix, '').trim()
}

const words = text => cleanLabel(text).split(' ').filter(word => word && !stop.has(word))

export function findProfileField(question, fields = []) {
  const aliases = field => field.labels ?? []
  const label = normalizeLabel(question.label)
  const exact = fields.filter(field => aliases(field).some(alias => normalizeLabel(alias) === label))
  if (exact.length) return exact.length === 1 ? exact[0] : null
  if (pastDestination.test(label) || label.split(' ').some(word => exclusions.has(word))) return null
  const cleaned = cleanLabel(question.label)
  const cleanMatches = fields.filter(field => aliases(field).some(alias => cleanLabel(alias) === cleaned))
  if (cleanMatches.length) return cleanMatches.length === 1 ? cleanMatches[0] : null
  const labelWords = new Set(words(question.label))
  const matches = fields.filter(field => aliases(field).some(alias => {
    const aliasWords = words(alias)
    // Un mot en plus inconnu (« Nom du projet », « Autre nom ») change le sens : seuls des précisions neutres sont tolérées.
    return aliasWords.length && aliasWords.every(word => labelWords.has(word))
      && [...labelWords].every(word => aliasWords.includes(word) || (!exclusions.has(word) && neutral.has(word)))
  }))
  return matches.length === 1 ? matches[0] : null
}

export function formatAnswer(question, value) {
  if (typeof value !== 'string') return value
  const hint = `${question.label ?? ''} ${question.description ?? ''}`
  if (/majuscule|capital letters|uppercase/i.test(hint)) return value.toLocaleUpperCase('fr')
  if (/minuscule|lowercase/i.test(hint)) return value.toLocaleLowerCase('fr')
  if ((question.label ?? '').includes('+212')) {
    const national = value.replace(/[().\s-]/g, '').match(/^(?:\+212|00212|212|0)([5-8]\d{8})$/)?.[1]
    if (national) return '+212' + national
  }
  return value
}
