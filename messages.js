import { normalize } from './profile.js'

const respondentPath = /^\/forms\/(?:u\/\d+\/)?d\/((?:e\/)?[\w-]+)\/viewform\/?$/i
const shortFormLink = /^https:\/\/forms\.gle\/[\w-]+(?:\?[^\s]*)?$/i

export function formId(raw) {
  let url
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.origin !== 'https://docs.google.com' || url.username || url.password) {
    return null
  }
  const match = url.pathname.match(respondentPath)
  return match ? match[1] : null
}

export function formLinks(body) {
  const links = new Set()
  const candidates = String(body).match(/https:\/\/[^\s<>"']+/gi) ?? []
  for (const candidate of candidates) {
    const url = candidate.replace(/[.,;!?)\]*]+$/, '')
    if (formId(url) || shortFormLink.test(url)) {
      links.add(url)
    }
  }
  return Array.from(links)
}

export function linksFromMessage(message, profile, startedAtMs) {
  const groupId = message.fromMe ? message.to : message.from
  const startedAtSeconds = Math.floor(startedAtMs / 1000)
  if (groupId !== profile.groupId || message.timestamp < startedAtSeconds) {
    return []
  }
  const body = message.body ?? ''
  if (profile.messagePhrase) {
    // Les espaces autour de l'expression évitent une correspondance au milieu d'un mot.
    const words = ' ' + normalize(body) + ' '
    const phrase = ' ' + normalize(profile.messagePhrase) + ' '
    if (!words.includes(phrase)) return []
  }
  return formLinks(body)
}
