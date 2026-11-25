import { readdir, realpath, stat } from 'node:fs/promises'
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const normalizeLabel = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

export async function pdfCandidates(question, pdfDirectory, pdfMappings = {}) {
  const label = normalizeLabel(question.label)
  const mapped = Object.entries(pdfMappings ?? {}).find(([key]) => normalizeLabel(key) === label)?.[1]
  let files = []
  if (pdfDirectory) {
    const entries = await readdir(pdfDirectory, { withFileTypes: true })
    files = entries.filter(entry => entry.isFile() && extname(entry.name).toLowerCase() === '.pdf')
      .map(entry => join(pdfDirectory, entry.name))
  }
  if (mapped) {
    const path = isAbsolute(mapped) ? mapped : resolve(pdfDirectory ?? '.', mapped)
    await assertPdf(path, pdfDirectory)
    return { selected: path, candidates: [path] }
  }
  return { selected: null, candidates: files }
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
