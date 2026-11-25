import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css']],
  ['/profile-wizard.css', ['profile-wizard.css', 'text/css']],
  ['/profile-wizard.js', ['profile-wizard.js', 'text/javascript']],
  ['/scenarios.css', ['scenarios.css', 'text/css']],
  ['/countries.js', ['countries.js', 'text/javascript']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/scenarios.js', ['scenarios.js', 'text/javascript']],
  ['/logo.png', ['logo.png', 'image/png']],
  ['/whatsapp.svg', ['whatsapp.svg', 'image/svg+xml']]
])
const server = createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost').pathname
  const file = files.get(path) ?? (/^\/flags\/[a-z]{2}\.svg$/.test(path) && [path.slice(1), 'image/svg+xml'])
  if (!file) { response.writeHead(404).end('Introuvable'); return }
  try {
    const body = await readFile(new URL(file[0], import.meta.url))
    response.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-store' }).end(body)
  } catch {
    response.writeHead(500).end('Impossible de charger la démo')
  }
})
server.listen(4320, '127.0.0.1', () => console.log('Finemchi · Démo : http://127.0.0.1:4320'))
server.on('error', error => { console.error(error.message); process.exitCode = 1 })
