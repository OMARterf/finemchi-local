import { randomUUID } from 'node:crypto'
import { mkdir, open, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, relative, sep } from 'node:path'
import { cleanLabel, normalizeLabel } from './label-match.js'

export { normalizeLabel } from './label-match.js'

export const documentSlots = [
  { id: 'scolarite', label: 'Scolarité ou carte étudiant', keywords: ['scolarite', 'carte etudiant', 'carte d etudiant', 'inscription', 'certificat de scolarite'] },
  { id: 'cin', label: 'CIN', keywords: ['cin', 'carte d identite', 'carte nationale', 'cni', 'piece d identite'] },
  { id: 'passeport', label: 'Passeport', keywords: ['passeport', 'passport'] },
  { id: 'anglais', label: 'Certificat d\'anglais', keywords: ['anglais', 'english', 'toefl', 'ielts', 'toeic', 'cambridge', 'certificat de langue'] },
  { id: 'honneur', label: 'Engagement sur l\'honneur', keywords: ['honneur'] },
  { id: 'charte', label: 'Charte', keywords: ['charte'] }
]

// Chaque case garde au plus un PDF (documents) et une image PNG ou JPG (images).
// question.formats vient du texte Google sous la question : null s'il n'y en a pas, sinon ['pdf'], ['image'] ou les deux.
export const documentFormat = path => ({ '.pdf': 'pdf', '.png': 'image', '.jpg': 'image', '.jpeg': 'image' })[extname(String(path ?? '')).toLowerCase()]

export function documentFor(question, id, documents, images = {}) {
  const pdf = documents[id]?.file, image = images[id]?.file
  const formats = question.formats
  if (!formats) return pdf ?? image ?? null
  return (formats.includes('pdf') && pdf) || (formats.includes('image') && image) || null
}

export function pdfCandidates(question, documents, images = {}) {
  const label = ' ' + cleanLabel(question.label) + ' '
  const raw = ' ' + normalizeLabel(question.label) + ' '
  const hits = slot => slot.keywords.filter(keyword => label.includes(' ' + keyword + ' ') || raw.includes(' ' + keyword + ' '))
  // « Pièce d'identité (passeport) » : le passeport nommé l'emporte sur la pièce d'identité générique, pas sur « CIN ou passeport ».
  const passport = hits(documentSlots.find(({ id }) => id === 'passeport')).length
  const matches = documentSlots.filter(slot => hits(slot).length &&
    !(passport && slot.id === 'cin' && hits(slot).every(keyword => ['piece d identite', 'carte d identite'].includes(keyword))))
  const selected = matches.length === 1 ? documentFor(question, matches[0].id, documents, images) : null
  // La case est remplie dans l'autre format : on dit lequel ajouter plutôt que d'envoyer un fichier refusé.
  const missing = matches.length === 1 && !selected && (documents[matches[0].id] || images[matches[0].id]) ?
    (question.formats.includes('image') ? `Ce formulaire demande une image (PNG ou JPG) pour « ${matches[0].label} » : ajoute cette version dans Documents.` :
      question.formats.includes('pdf') ? `Ce formulaire demande un PDF pour « ${matches[0].label} » : ajoute cette version dans Documents.` :
      `Ce formulaire n’accepte ni PDF ni image pour « ${matches[0].label} » : dépose le fichier toi-même dans Chrome.`) : null
  const candidates = documentSlots.flatMap(({ id, label }) => {
    const value = documentFor(question, id, documents, images)
    return value ? [{ value, label: documentFormat(value) === 'image' ? label + ' (image)' : label }] : []
  })
  return { selected, candidates, missing }
}

const maxPdfSize = 20 * 1024 * 1024
// Signature du contenu : un .png renommé en .pdf (ou l'inverse) est refusé.
const signatures = [['%PDF-', '.pdf'], ['\x89PNG\r\n\x1a\n', '.png'], ['\xff\xd8\xff', '.jpg .jpeg']]

export async function saveDocument(source, file) {
  const invalid = 'Choisis un fichier PDF, PNG ou JPG.'
  const tooLarge = 'Ce fichier dépasse 20 Mo.'
  if (typeof source !== 'string' || !documentFormat(source)) throw Error(invalid)
  const input = await open(source, 'r').catch(() => null)
  if (!input) throw Error(invalid)
  let pdf
  try {
    const info = await input.stat()
    if (!info.isFile()) throw Error(invalid)
    if (info.size > maxPdfSize) throw Error(tooLarge)
    const buffer = Buffer.alloc(info.size + 1)
    let offset = 0
    while (offset < buffer.length) {
      const { bytesRead } = await input.read(buffer, offset, buffer.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset > maxPdfSize) throw Error(tooLarge)
    const extension = extname(source).toLowerCase()
    if (offset !== info.size || !signatures.some(([magic, extensions]) => extensions.split(' ').includes(extension) &&
      buffer.toString('latin1', 0, magic.length) === magic)) throw Error(invalid)
    pdf = buffer.subarray(0, offset)
  } finally {
    await input.close()
  }

  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(temp, pdf, { flag: 'wx', mode: 0o600 })
    await rename(temp, file)
  } catch (error) {
    throw Error('Impossible de copier ce fichier. Réessaie.', { cause: error })
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

export async function assertDocument(path, pdfDirectory) {
  if (typeof path !== 'string' || !documentFormat(path) || !(await stat(path).catch(() => null))?.isFile()) {
    throw new Error('Choisis un fichier PDF ou image existant.')
  }
  if (!pdfDirectory) throw new Error('Choisis d’abord un dossier PDF.')
  const folder = await realpath(pdfDirectory)
  const target = await realpath(path)
  const within = relative(folder, target)
  if (!within || within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) {
    throw new Error('Le fichier doit se trouver dans le dossier choisi.')
  }
  return path
}
