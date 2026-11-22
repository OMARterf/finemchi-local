import { createServer, createConnection } from 'node:net'
import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

async function endpoint(directory) {
  const path = await realpath(directory)
  const key = process.platform === 'win32' ? path.toLowerCase() : path
  const name = 'stages-' + createHash('sha256').update(key).digest('hex').slice(0, 32)
  return process.platform === 'win32' ? '\\\\.\\pipe\\' + name : join(tmpdir(), name + '.sock')
}

export async function accountInUse(directory) {
  const path = await endpoint(directory)
  return new Promise((resolve, reject) => {
    const socket = createConnection(path)
    socket.once('connect', () => { socket.destroy(); resolve(true) })
    socket.once('error', error => {
      if (['ENOENT', 'ECONNREFUSED'].includes(error.code)) resolve(false)
      else reject(error)
    })
  })
}

export async function lockAccount(directory) {
  const path = await endpoint(directory)
  const server = createServer(socket => socket.destroy())
  await new Promise((resolve, reject) => {
    server.once('error', error => reject(error.code === 'EADDRINUSE'
      ? Error('Ce compte est déjà démarré.', { cause: error }) : error))
    server.listen(path, resolve)
  })
  server.unref()
  return () => new Promise(resolve => server.close(resolve))
}
