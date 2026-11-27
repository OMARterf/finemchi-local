export const normalizeLabel = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export const pastDestination = /\b(?:deja|precedent(?:e|es|s)?|effectue\w*|visite\w*)\b/

const polite = ['veuillez', 'merci de', 'quel est', 'quelle est', 'quels sont', 'quelles sont', 'indiquez', 'indique', 'indiquer', 'saisissez', 'saisis', 'renseignez', 'entrez', 'precisez', 'votre', 'vos', 'ton', 'ta', 'tes', 'your', 'enter', 'please']
const prefix = new RegExp(`^(?:(?:${polite.join('|')}) )+`)
const suffix = / en (?:majuscules?|minuscules?)$/
const stop = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'l', 'd', 'et', 'a', 'en'])
const neutral = new Set(['famille', 'complet', 'complete', 'usage', 'personnel', 'personnelle', 'portable', 'mobile', 'whatsapp', 'actuel', 'actuelle', 'principal', 'principale', 'etudiant', 'etudiante', 'participant', 'participante', 'candidat', 'candidate', 'numero', 'adresse', 'electronique', 'n', 'number', 'address'])
const exclusions = new Set(['pere', 'mere', 'parent', 'parents', 'tuteur', 'tutrice', 'urgence', 'contact', 'conjoint', 'ami', 'responsable', 'garant', 'frere', 'soeur', 'encadrant', 'referent'])
const synonyms = new Map([
  ['nom', ['Surname', 'Family name']],
  ['prenom', ['Firstname', 'Given name']],
  ['numero de telephone', ['Tel', 'N° de tél', 'Numéro de tél', 'GSM', 'Portable', 'Mobile', 'Phone', 'Phone number', 'WhatsApp', 'Numéro WhatsApp', 'Numéro +212']],
  ['adresse e mail', ['E-mail', 'Mail', 'Adresse mail', 'Gmail', 'Adresse Gmail', 'Courriel', 'Adresse électronique', 'Email address']],
  ['vous etes', ['Statut', 'Membre']],
  ['numero etudiant', ['N° étudiant', 'ID étudiant', 'Student ID']],
  ['numero de cin', ['CNI', 'N° CNI', 'Carte nationale', 'Numéro de carte nationale', 'Carte d’identité nationale', 'National ID', 'ID card number']]
])

export function cleanLabel(label) {
  const raw = String(label ?? '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
  return normalizeLabel(raw).replace(prefix, '').replace(suffix, '').trim()
}

export function fullNameOrder(label) {
  const cleaned = cleanLabel(label)
  if (/^noms? (?:et )?prenoms?$/.test(cleaned)) return ['nom', 'prenom']
  if (/^(?:prenoms? (?:et )?noms?|nom complet|full name|name|name and surname)$/.test(cleaned)) return ['prenom', 'nom']
}

export function isExcludedLabel(label) {
  const normalized = normalizeLabel(label)
  return pastDestination.test(normalized) || normalized.split(' ').some(word => exclusions.has(word))
}

const words = text => cleanLabel(text).split(' ').filter(word => word && !stop.has(word))

export function findProfileField(question, fields = []) {
  const aliases = field => (field.labels ?? []).flatMap(alias => [alias, ...(synonyms.get(cleanLabel(alias)) ?? [])])
  const label = normalizeLabel(question.label)
  const exact = fields.filter(field => field.labels?.some(alias => normalizeLabel(alias) === label))
  if (exact.length) return exact.length === 1 ? exact[0] : null
  if (isExcludedLabel(question.label)) return null
  const cleaned = cleanLabel(question.label)
  const cleanMatches = fields.filter(field => aliases(field).some(alias => normalizeLabel(alias) === label || cleanLabel(alias) === cleaned))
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

// Engagement permanent : une seule case « J’accepte la charte… » est cochée, jamais une autre.
const engagementAliases = ['engagement', 'engagements', 'charte']
export const isEngagementField = field => (field?.labels ?? []).some(alias => engagementAliases.includes(cleanLabel(alias)))
export const engagementOption = option => /\baccept/.test(normalizeLabel(option)) && /\b(?:charte|engagement)/.test(normalizeLabel(option))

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
