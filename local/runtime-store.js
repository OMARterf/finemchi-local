import { randomUUID } from 'node:crypto'
import * as nodeFs from 'node:fs/promises'
import { dirname, join } from 'node:path'

const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// fs et délai injectables pour les tests.
export function createRuntimeStore(dataDir, { fs = {}, retryDelayMs = 50, retries = 5 } = {}) {
  const { mkdir, readFile, rename, unlink, writeFile, copyFile } = { ...nodeFs, ...fs }
  const filename = join(dataDir, 'state.json')
  const backup = filename + '.bak'
  let writes = Promise.resolve()

  async function parse(file) {
    const state = JSON.parse(await readFile(file, 'utf8'))
    if (!state || state.version !== 1) throw Error('État local incompatible.')
    return state
  }

  async function renameWithRetry(from, to) {
    for (let attempt = 0; ; attempt++) {
      try { return await rename(from, to) } catch (error) {
        if (!RETRY_CODES.has(error.code) || attempt >= retries) throw error
        await sleep(retryDelayMs * (attempt + 1))
      }
    }
  }

  return {
    async read() {
      let primary
      try { return await parse(filename) } catch (error) { primary = error }
      try { return await parse(backup) } catch (error) {
        // Fichier principal absent (et pas de copie lisible) : état vide normal.
        if (primary.code === 'ENOENT' && error.code === 'ENOENT') return null
        const failure = Error('Le fichier d’état local est illisible (' + filename + ') : ' + primary.message)
        failure.code = 'STATE_UNREADABLE'
        throw failure
      }
    },
    // Met le fichier corrompu de côté (jamais supprimé) pour repartir d'un état vide.
    async quarantine() {
      const suffix = '.corrompu-' + new Date().toISOString().replace(/[:.]/g, '-')
      for (const file of [filename, backup]) {
        await rename(file, file + suffix).catch(error => { if (error.code !== 'ENOENT') throw error })
      }
    },
    write(state) {
      const snapshot = JSON.stringify(state, null, 2) + '\n'
      const write = writes.then(async () => {
        await mkdir(dirname(filename), { recursive: true })
        const temp = filename + '.' + randomUUID() + '.tmp'
        try {
          await writeFile(temp, snapshot, { flag: 'wx', mode: 0o600 })
          // On ne garde en .bak que la version précédente valide.
          if (await parse(filename).then(() => true, () => false)) await copyFile(filename, backup)
          await renameWithRetry(temp, filename)
        } finally {
          await unlink(temp).catch(() => {})
        }
      })
      writes = write.catch(() => {})
      return write
    },
    settled: () => writes
  }
}
