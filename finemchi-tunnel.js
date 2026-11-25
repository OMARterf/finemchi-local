import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const release = '2026.11.2'
const files = {
  'win32-x64':['windows-amd64.exe', '555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113'],
  'linux-x64':['linux-amd64', '56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf'],
  'linux-arm64':['linux-arm64', '04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281']
}
const cache = fileURLToPath(new URL('./node_modules/.cache/finemchi/', import.meta.url))

async function checksum(filename) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filename)) hash.update(chunk)
  return hash.digest('hex')
}

export async function installCloudflared(signal) {
  const file = files[process.platform + '-' + process.arch]
  if (!file) throw Error('Tunnel automatique indisponible sur cette plateforme. Configure une adresse avec FINEMCHI_URL.')
  const [asset, expected] = file
  const filename = join(cache, release + '-cloudflared-' + asset)
  if (await checksum(filename).catch(() => '') === expected) return filename
  await mkdir(cache, { recursive:true })
  const temporary = filename + '.' + randomUUID() + '.tmp'
  const download = AbortSignal.any([signal, AbortSignal.timeout(180000)])
  console.log('Installation de cloudflared dans le projet…')
  try {
    const response = await fetch('https://github.com/cloudflare/cloudflared/releases/download/' + release + '/cloudflared-' + asset, { signal:download })
    if (!response.ok || !response.body) throw Error('Téléchargement de cloudflared indisponible (HTTP ' + response.status + ').')
    const binary = Buffer.from(await response.arrayBuffer())
    if (createHash('sha256').update(binary).digest('hex') !== expected) throw Error('Le fichier cloudflared téléchargé a une empreinte SHA-256 inattendue.')
    await writeFile(temporary, binary, { flag:'wx', mode:0o755, signal:download })
    await rename(temporary, filename).catch(async error => {
      if (await checksum(filename).catch(() => '') !== expected) throw error
    })
    return filename
  } finally { await rm(temporary, { force:true }) }
}

export async function startFinemchiTunnel(origin, signal, onDisconnect) {
  const binary = await installCloudflared(signal)
  console.log('Ouverture du tunnel Finemchi…')
  // Une configuration isolée empêche cloudflared de reprendre un tunnel personnel.
  const config = join(cache, 'quick-tunnel.yml')
  await writeFile(config, '{}\n')
  const startup = AbortSignal.any([signal, AbortSignal.timeout(60000)])
  startup.throwIfAborted()
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^TUNNEL_/i.test(name)))
  const child = spawn(binary, ['tunnel', '--config', config, '--no-autoupdate', '--metrics', '127.0.0.1:0', '--url', origin], {
    windowsHide:true, env, stdio:['ignore', 'ignore', 'pipe']
  })
  let stopped = false
  let lastError = ''
  const stop = () => { stopped = true; child.kill() }
  signal.addEventListener('abort', stop, { once:true })
  process.once('exit', stop)
  let ready = false
  const connected = new Promise((resolve, reject) => {
    let address
    let registered = false
    startup.addEventListener('abort', () => reject(Error('Délai dépassé pendant l’ouverture du tunnel Finemchi. ' + lastError)), { once:true })
    child.once('error', reject)
    child.once('close', code => {
      signal.removeEventListener('abort', stop)
      process.removeListener('exit', stop)
      const error = Error('Tunnel Finemchi arrêté (code ' + code + '). ' + lastError)
      if (ready && !stopped) onDisconnect(error)
      else reject(error)
    })
    createInterface({ input:child.stderr }).on('line', line => {
      if (/\bERR\b/.test(line)) lastError = line.trim()
      address ??= line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/)?.[0]
      if (line.includes('Registered tunnel connection')) registered = true
      // La résolution du nouveau domaine peut prendre plus longtemps que la connexion.
      if (address && registered) {
        ready = true
        resolve(address)
      }
    })
  })
  try { return await connected }
  catch (error) { stop(); throw error }
}
