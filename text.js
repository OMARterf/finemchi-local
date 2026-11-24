export function normalize(value) {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export function isEmailLabel(label) {
  return /^(?:(?:adresse )?(?:e mail|email|mail)|courriel)$/.test(normalize(label))
}
