import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export function createRuntimeStore(dataDir) {
  const filename = join(dataDir, 'state.json')
  let writes = Promise.resolve()

  return {
    async read() {
      try {
        const state = JSON.parse(await readFile(filename, 'utf8'))
        if (state.version !== 1) throw Error('État local incompatible.')
        return state
      } catch (error) {
        if (error.code === 'ENOENT') return null
        throw error
      }
    },
    write(state) {
      const snapshot = JSON.stringify(state, null, 2) + '\n'
      const write = writes.then(async () => {
        await mkdir(dirname(filename), { recursive: true })
        const temp = filename + '.' + randomUUID() + '.tmp'
        try {
          await writeFile(temp, snapshot, { flag: 'wx', mode: 0o600 })
          await rename(temp, filename)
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
