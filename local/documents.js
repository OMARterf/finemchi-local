import { randomUUID } from 'node:crypto'
import { mkdir, open, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, isAbsolute, relative, sep } from 'node:path'
import { cleanLabel, normalizeLabel } from './label-match.js'

export { normalizeLabel } from './label-match.js'

export const documentSlots = [
  { id: 'scolarite', label: 'Scolarité ou carte étudiant', keywords: ['scolarite', 'carte etudiant', 'carte d etudiant', 'inscription', 'certificat de scolarite'] },
  { id: 'cin', label: 'CIN', keywords: ['cin', 'carte d identite', 'carte nationale', 'cni', 'piece d identite'] },
  { id: 'anglais', label: 'Certificat d\'anglais', keywords: ['anglais', 'english', 'toefl', 'ielts', 'toeic', 'cambridge', 'certificat de langue'] },
  { id: 'honneur', label: 'Engagement sur l\'honneur', keywords: ['honneur'] },
  { id: 'charte', label: 'Charte', keywords: ['charte'] }
]

export function pdfCandidates(question, documents) {
  const label = ' ' + cleanLabel(question.label) + ' '
  const raw = ' ' + normalizeLabel(question.label) + ' '
  const matches = documentSlots.filter(slot => slot.keywords.some(keyword => label.includes(' ' + keyword + ' ') || raw.includes(' ' + keyword + ' ')))
  const selected = matches.length === 1 ? documents[matches[0].id]?.file ?? null : null
  const candidates = documentSlots.flatMap(({ id, label }) => documents[id] ? [{ value: documents[id].file, label }] : [])
  return { selected, candidates }
}

const maxPdfSize = 20 * 1024 * 1024

export async function savePdf(source, file) {
  const invalid = 'Choisis un fichier PDF.'
  const tooLarge = 'Ce PDF dépasse 20 Mo.'
  if (typeof source !== 'string' || extname(source).toLowerCase() !== '.pdf') throw Error(invalid)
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
    if (offset !== info.size || buffer.toString('latin1', 0, 5) !== '%PDF-') throw Error(invalid)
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
    throw Error('Impossible de copier ce PDF. Réessaie.', { cause: error })
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

export async function assertPdf(path, pdfDirectory) {
  if (typeof path !== 'string' || extname(path).toLowerCase() !== '.pdf' || !(await stat(path).catch(() => null))?.isFile()) {
    throw new Error('Choisis un fichier PDF existant.')
  }
  if (!pdfDirectory) throw new Error('Choisis d’abord un dossier PDF.')
  const folder = await realpath(pdfDirectory)
  const target = await realpath(path)
  const within = relative(folder, target)
  if (!within || within === '..' || within.startsWith('..' + sep) || isAbsolute(within)) {
    throw new Error('Le PDF doit se trouver dans le dossier choisi.')
  }
  return path
}
