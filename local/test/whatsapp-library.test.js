import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

// Sur la page /login/ de WhatsApp Web, WAWebSocketModel n'est plus chargé : la version 1.34.8 restait bloquée avant de demander le code.
test('la bibliothèque WhatsApp lit l’état de connexion compatible avec la page /login/', async () => {
  const client = await readFile(createRequire(import.meta.url).resolve('whatsapp-web.js/src/Client.js'), 'utf8')
  const authWait = client.slice(client.indexOf('const needAuthHandle'), client.indexOf('const needAuthentication'))
  assert.match(authWait, /BackendEventBus\s*\.socketState/)
  assert.doesNotMatch(authWait, /WAWebSocketModel/)
})
