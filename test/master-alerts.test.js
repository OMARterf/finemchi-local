import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createAdmin } from '../admin.js'
import { masterAlerts } from '../master-alerts.js'

test('le compte maître reçoit une alerte par interruption persistante, puis le retour en écoute', async () => {
  const alerts = new Map()
  const master = masterAlerts((text, key) => alerts.set(key, text.split('\n')[0]))
  const report = (id, event, at, details) => master.report({ id, event, at, period:'periode', ...details })
  report('alice', 'retrying', 1, { attempt:1 })
  report('alice', 'retrying', 2, { attempt:2 })
  report('alice', 'retrying', 3, { attempt:3 })
  report('bob', 'retrying', 4, { attempt:1 })
  report('bob', 'listening', 5)
  report('alice', 'listening', 6)
  report('alice', 'listening', 7)
  report('alice', 'retrying', 8, { attempt:2 })
  report('alice', 'stopped', 9)
  report('alice', 'listening', 10)
  await master.settled()
  assert.deepEqual([...alerts.values()], [
    'Écoute interrompue · alice', 'Retour en écoute · alice',
    'Écoute interrompue · alice', 'Écoute arrêtée manuellement · alice'
  ])
})

test('les alertes de rattrapage identifient le profil sans divulguer le lien ou le marqueur', async () => {
  const alerts = new Map()
  const master = masterAlerts((text, key) => alerts.set(key, text))
  const report = (event, details) => master.report({ id:'@main', event, at:1, period:'periode', ...details })
  report('historyGap', { key:'premier', issue:'https://forms.gle/un-lien-prive' })
  report('submissionUncertain', { key:'identifiant-du-formulaire' })
  report('submissionUncertain', { key:'identifiant-du-formulaire' })
  await master.settled()
  assert.equal(alerts.size, 2)
  const [gap, submission] = alerts.values()
  assert.match(gap, /Historique WhatsApp incomplet · Compte principal/)
  assert.match(submission, /Envoi Google Forms à vérifier · Compte principal/)
  assert.doesNotMatch(gap + submission, /forms\.gle|identifiant-du-formulaire/)
})

test('le tableau de bord répond au compte maître avec les seuls états publics des profils', { timeout:5000 }, async t => {
  const root = process.cwd()
  const directory = await mkdtemp(join(tmpdir(), 'dashboard-maitre-'))
  process.chdir(directory)
  const dashboard = createAdmin()
  t.after(async () => {
    if (dashboard.server.listening) await dashboard.close()
    process.chdir(root)
    await rm(directory, { recursive:true, force:true, maxRetries:5 })
  })
  await mkdir('.secrets')
  await mkdir('users/alice', { recursive:true })
  await writeFile('.secrets/telegram.env', 'TELEGRAM_BOT_TOKEN=123:test\nTELEGRAM_MASTER_CHAT_ID=777')
  await writeFile('users/alice/profile.json', JSON.stringify({ groupId:'123456789@g.us' }))
  let sent = false
  let received
  const reply = new Promise(resolve => { received = resolve })
  t.mock.method(globalThis, 'fetch', async (url, { body, signal }) => {
    if (url.endsWith('/sendMessage')) {
      received(JSON.parse(body))
      return Response.json({ ok:true, result:{} })
    }
    assert.match(url, /\/getUpdates$/)
    const listeners = await readdir('.secrets/bot-123/inbox')
    if (!sent && listeners.some(name => name.startsWith('master-status_'))) {
      sent = true
      return Response.json({ ok:true, result:[{ update_id:1, message:{ text:'/etat', from:{ id:777 },
        chat:{ id:777, type:'private' }, date:Math.floor(Date.now() / 1000) } }] })
    }
    await delay(20, undefined, { signal })
    return Response.json({ ok:true, result:[] })
  })
  await new Promise(resolve => dashboard.server.listen(0, '127.0.0.1', resolve))
  const message = await reply
  assert.equal(message.chat_id, '777')
  assert.match(message.text, /^@main · Arrêté\nalice · Arrêté$/)
  assert.doesNotMatch(message.text, /123456789|test/)
})
