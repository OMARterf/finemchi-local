export function normalize(value) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function isEmailLabel(label) {
  const text = normalize(label)
    .replace(/^(?:veuillez |merci de )/, '')
    .replace(/^(?:quelle est|quel est|saisis|saisissez|saisir|indique|indiquez|indiquer|renseigne|renseignez|renseigner|entre|entrez|confirme|confirmez|confirmation de|retape|retapez|enter|confirm) /, '')
    .replace(/^(?:ton|ta|votre|your|l) /, '')
  return /^(?:(?:adresse (?:de )?)?(?:e mails?|emails?|mails?|g mail|gmail|courriel)|adresse electronique)(?: address)?(?: (?:personnel|personnelle|de contact))?$/.test(text)
}

export function isEmailAddress(value) {
  return typeof value === 'string' && value.length <= 254 && /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value)
}

export function isEmailQuestion({ kind, label, collectsEmail }) {
  return kind === 'text' && (collectsEmail || isEmailLabel(label))
}
