import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createFinemchiBridge } from '../finemchi-worker.js'

const tick = () => new Promise(resolve => setImmediate(resolve))

test('Finemchi sérialise les questions et refuse les réponses expirées ou invalides', async () => {
  const events = []
  const bridge = createFinemchiBridge((event, value) => events.push({ event, value }))
  const signal = new AbortController()
  const first = bridge.ask({ label:'Choix', options:['A', 'B'], selected:[], required:true, returnIndex:true }, 'Titre', signal.signal)
  const second = bridge.ask({ label:'Texte', options:[], selected:[], required:false }, 'Titre', signal.signal)
  await tick()
  const question = events.find(item => item.event === 'finemchiQuestion').value
  bridge.receive({ action:'finemchiAnswer', id:question.id, answer:'3', requestId:'invalid' })
  assert.equal(events.at(-1).value.ok, false)
  bridge.receive({ action:'finemchiAnswer', id:question.id, answer:'2', requestId:'one' })
  assert.equal(await first, 1)
  await tick()
  const next = events.filter(item => item.event === 'finemchiQuestion' && item.value).at(-1).value
  bridge.receive({ action:'finemchiAnswer', id:question.id, answer:'1', requestId:'old' })
  assert.equal(events.at(-1).value.ok, false)
  bridge.receive({ action:'finemchiAnswer', id:next.id, answer:'/passer', requestId:'two' })
  assert.equal(await second, null)
  assert.equal(events.filter(item => item.event === 'finemchiQuestion').at(-1).value, null)
})

test('Finemchi annule les questions et arbitre les ajouts de groupes', async () => {
  const events = []
  const bridge = createFinemchiBridge((event, value) => events.push({ event, value }))
  const lifecycle = new AbortController()
  let done
  const groups = bridge.groups(lifecycle.signal, async signal => {
    await bridge.ask({ label:'Groupe', options:[], selected:[], required:true }, 'Groupe', signal)
    done = true
  })
  bridge.receive({ action:'finemchiAddGroup', requestId:'group' })
  bridge.receive({ action:'finemchiAddGroup', requestId:'duplicate' })
  assert.equal(events.at(-1).value.ok, false)
  await tick()
  lifecycle.abort()
  await groups
  await tick()
  assert.equal(done, undefined)
  assert.equal(events.filter(item => item.event === 'finemchiQuestion').at(-1).value, null)
  assert.equal(events.filter(item => item.event === 'finemchiCanAddGroup').at(-1).value, false)
})

test('Finemchi accepte uniquement une fiche enregistrée et refuse de passer une réponse obligatoire', async () => {
  const events = []
  const bridge = createFinemchiBridge((event, value) => events.push({ event, value }))
  const signal = new AbortController().signal
  const gate = bridge.ask({ type:'profile', label:'Fiche', options:[], selected:[], required:true }, 'Fiche', signal)
  await tick()
  let id = events.find(item => item.event === 'finemchiQuestion').value.id
  bridge.receive({ action:'finemchiAnswer', id, answer:'texte', requestId:'a' })
  assert.equal(events.at(-1).value.ok, false)
  bridge.receive({ action:'finemchiAnswer', id, answer:'saved', requestId:'b' })
  assert.equal(await gate, 'saved')
  const required = bridge.ask({ label:'Texte', options:[], selected:[], required:true }, 'Titre', signal)
  await tick()
  id = events.filter(item => item.event === 'finemchiQuestion' && item.value).at(-1).value.id
  bridge.receive({ action:'finemchiAnswer', id, answer:'/passer', requestId:'c' })
  assert.equal(events.at(-1).value.ok, false)
  bridge.receive({ action:'finemchiAnswer', id, answer:'OK', requestId:'d' })
  assert.equal(await required, 'OK')
})

test('une sélection WhatsApp accepte une annulation explicite sans accepter un choix invalide', async () => {
  const events = []
  const bridge = createFinemchiBridge((event, value) => events.push({ event, value }))
  const selection = bridge.ask({ type:'whatsapp-chat', label:'Discussion', options:['Groupe · A'], required:true, returnIndex:true }, 'Discussion', new AbortController().signal)
  const question = events.find(item => item.event === 'finemchiQuestion').value
  assert.equal(question.type, 'whatsapp-chat')
  bridge.receive({ action:'finemchiAnswer', id:question.id, answer:'2', requestId:'invalid' })
  assert.equal(events.at(-1).value.ok, false)
  bridge.receive({ action:'finemchiAnswer', id:question.id, answer:'/annuler', requestId:'cancel' })
  assert.equal(await selection, null)
  assert.equal(events.at(-1).value.ok, true)
})

test('une question en attente est annulée sans attendre la question active', async () => {
  const events = []
  const bridge = createFinemchiBridge((event, value) => events.push({ event, value }))
  const firstSignal = new AbortController()
  const queuedSignal = new AbortController()
  const first = bridge.ask({ label:'Première', options:[], selected:[], required:true }, 'Titre', firstSignal.signal)
  const firstId = events.find(item => item.event === 'finemchiQuestion').value.id
  const queued = bridge.ask({ label:'En attente', options:[], selected:[], required:true }, 'Titre', queuedSignal.signal)
  queuedSignal.abort()
  await assert.rejects(queued, { name:'AbortError' })
  assert.equal(events.filter(item => item.event === 'finemchiQuestion' && item.value).length, 1)
  bridge.receive({ action:'finemchiAnswer', id:firstId, answer:'OK', requestId:'first' })
  assert.equal(await first, 'OK')
})
