import test from 'node:test'
import assert from 'node:assert/strict'
import { auditFormAnswers, checkAiKey, suggestFormAnswers } from '../form-ai.js'

const decision = (changes = {}) => ({ id:'q', action:'field', fieldId:'f', optionIds:[], text:null, categoryId:null, question:null, sources:['f'], ...changes })
const input = { apiKey:'secret', title:'Form', section:1, fields:[{ id:'f', label:'Nom', value:'Alice', secret:'hidden' }], documents:[{ id:'cv', label:'CV', filename:'hidden.pdf' }], questions:[{ id:'q', label:'Nom', kind:'text', options:[], extra:'hidden' }] }
const reply = decisions => ({ ok:true, json:async () => ({ status:'completed', output:[{ content:[{ type:'output_text', text:JSON.stringify({ decisions }) }] }] }) })

test('vérifie la clé avec une requête minimale au modèle du fournisseur', async () => {
  const cases = [
    ['deepseek', 'https://api.deepseek.com/responses', { model:'deepseek-flash', input:'Réponds OK', max_output_tokens:16, reasoning:{ effort:'none' } }],
    ['cerebras', 'https://api.cerebras.ai/v1/chat/completions', { model:'gpt-oss-120b', messages:[{ role:'user', content:'Réponds OK' }], max_completion_tokens:16, reasoning_effort:'low' }]
  ]
  for (const [provider, endpoint, body] of cases) {
    const calls = []
    const fetchImpl = async (url, options) => {
      calls.push([url, options.method, options.redirect, options.headers.Authorization, JSON.parse(options.body)])
      return new Response('{"status":"incomplete"}')
    }
    assert.equal(await checkAiKey({ ...input, provider }, { fetchImpl }), 'ok')
    assert.deepEqual(calls, [[endpoint, 'POST', 'error', 'Bearer secret', body]])
  }
})

test('la vérification distingue le refus, le crédit épuisé et les réponses illisibles', async () => {
  for (const status of [401, 402]) {
    assert.equal(await checkAiKey(input, { fetchImpl:async () => new Response(null, { status }) }), `http ${status}`)
  }
  assert.equal(await checkAiKey(input, { fetchImpl:async () => new Response('illisible') }), 'invalid')
  assert.equal(await checkAiKey(input, { fetchImpl:async () => { throw Error('Connexion interrompue') } }), 'network')
  assert.equal(await checkAiKey({ apiKey:'' }, { fetchImpl:async () => assert.fail('Appel sans clé') }), 'no-key')
})

test('la vérification expire aussi pendant la lecture du corps', async () => {
  let signal
  const fetchImpl = async (_url, options) => {
    signal = options.signal
    return { ok:true, json:() => new Promise(() => {}) }
  }
  assert.equal(await checkAiKey(input, { fetchImpl, timeoutMs:20 }), 'timeout')
  assert.equal(signal.aborted, true)
})

test('envoie uniquement les données autorisées à DeepSeek et valide une réponse', async () => {
  let call
  const result = await suggestFormAnswers(input, { fetchImpl:async (url, options) => { call = { url, ...options }; return reply([decision()]) } })
  const body = JSON.parse(call.body)
  assert.equal(call.url, 'https://api.deepseek.com/responses')
  assert.equal(call.redirect, 'error')
  assert.match(body.instructions, /exactly one schema-compliant decision/)
  assert.equal(body.model, 'deepseek-flash')
  assert.equal(body.reasoning.effort, 'none')
  assert.equal(body.text.format.type, 'json_schema')
  assert.equal('store' in body, false)
  assert.equal('strict' in body.text.format, false)
  assert.equal(body.input.includes('hidden'), false)
  assert.deepEqual(result.get('q'), decision())
})

test('Cerebras utilise son propre format et aucune alternative automatique', async () => {
  let calls = 0
  const result = await suggestFormAnswers({ ...input, provider:'cerebras' }, { fetchImpl:async (url, options) => {
    calls++
    const body = JSON.parse(options.body)
    assert.equal(url, 'https://api.cerebras.ai/v1/chat/completions')
    assert.equal(body.model, 'gpt-oss-120b')
    assert.equal(body.reasoning_effort, 'low')
    assert.equal(body.response_format.json_schema.strict, true)
    return { ok:true, json:async () => ({ choices:[{ message:{ content:JSON.stringify({ decisions:[decision()] }) } }] }) }
  } })
  assert.equal(calls, 1)
  assert.equal(result.size, 1)
})

test('exclut les réponses dupliquées, inconnues et invalides', async () => {
  const questions = [{ id:'q', kind:'text' }, { id:'choice', kind:'choice', options:[{ id:'a', label:'A' }], multiple:false }, { id:'file', kind:'file' }]
  const items = [decision(), decision(), decision({ id:'choice', action:'choice', fieldId:null, optionIds:['a', 'a'] }), decision({ id:'file', action:'document', fieldId:null, categoryId:'other', sources:[] }), decision({ id:'unknown' })]
  const result = await suggestFormAnswers({ ...input, questions }, { fetchImpl:async () => reply(items) })
  assert.equal(result.size, 0)
})

test('les erreurs et JSON inutilisables ne produisent aucune proposition', async () => {
  for (const fetchImpl of [async () => { throw new Error('secret') }, async () => ({ ok:false }), async () => ({ ok:true, json:async () => ({ output:[{ content:[{ type:'output_text', text:'not json' }] }] }) })]) {
    assert.equal((await suggestFormAnswers(input, { fetchImpl })).size, 0)
  }
})

test('une annulation interrompt aussi la lecture du corps', async () => {
  const controller = new AbortController()
  const pending = suggestFormAnswers({ ...input, signal:controller.signal }, { fetchImpl:async () => ({ ok:true, json:() => new Promise(() => {}) }) })
  controller.abort()
  await assert.rejects(pending, { name:'AbortError' })
})

const statusOf = async (args, fetchImpl, options = {}) => {
  const seen = []
  await suggestFormAnswers({ ...input, ...args, onStatus:code => seen.push(code) }, { fetchImpl, ...options })
  return seen
}

test('onStatus est appelé une fois avec le bon code', async () => {
  assert.deepEqual(await statusOf({}, async () => reply([])), ['ok'])
  assert.deepEqual(await statusOf({ apiKey:'' }, async () => { throw new Error('non') }), ['no-key'])
  assert.deepEqual(await statusOf({}, async () => ({ ok:false, status:401 })), ['http 401'])
  assert.deepEqual(await statusOf({}, () => new Promise(() => {}), { timeoutMs:20 }), ['timeout'])
  assert.deepEqual(await statusOf({}, async () => ({ ok:true, json:async () => ({ output:[{ content:[{ type:'output_text', text:'not json' }] }] }) })), ['invalid'])
  assert.deepEqual(await statusOf({}, async () => ({ ok:true, json:async () => ({ status:'incomplete' }) })), ['invalid'])
  assert.deepEqual(await statusOf({}, async () => { throw new Error('secret') }), ['network'])
  assert.deepEqual(await statusOf({ questions:[] }, async () => reply([])), [])
})

test('propose est accepté pour text et choice, refusé pour file ou option inconnue', async () => {
  const questions = [{ id:'t', kind:'text' }, { id:'c', kind:'choice', options:[{ id:'a', label:'A' }] }, { id:'x', kind:'choice', options:[{ id:'a', label:'A' }] }, { id:'file', kind:'file' }]
  const propose = changes => decision({ action:'propose', fieldId:null, sources:[], ...changes })
  const result = await suggestFormAnswers({ ...input, questions }, { fetchImpl:async () => reply([propose({ id:'t', text:'Oui' }), propose({ id:'c', optionIds:['a'] }), propose({ id:'x', optionIds:['zzz'] }), propose({ id:'file', text:'x' })]) })
  assert.deepEqual([...result.keys()], ['t', 'c'])
})

test('délai par défaut de 20 s, destinations et réponses déjà données transmises à l’IA', async t => {
  const delays = []
  const realSetTimeout = globalThis.setTimeout
  t.after(() => { globalThis.setTimeout = realSetTimeout })
  globalThis.setTimeout = (fn, ms, ...args) => { delays.push(ms); return realSetTimeout(fn, ms, ...args) }
  let body
  await suggestFormAnswers({ ...input, destinations:['Maroc', 'Espagne'], given:[{ label:'Premier choix', value:'Maroc', extra:'x' }],
    questions:[{ id:'q', label:'Téléphone', kind:'text', options:[], error:'Format attendu : 06XXXXXXXX', current:'+212612345678' }] },
  { fetchImpl:async (url, options) => { body = JSON.parse(options.body); return reply([]) } })
  assert.ok(delays.includes(20000))
  const sent = JSON.parse(body.input)
  assert.deepEqual(sent.destinations, ['Maroc', 'Espagne'])
  assert.deepEqual(sent.given, [{ label:'Premier choix', value:'Maroc' }])
  assert.equal(sent.questions[0].error, 'Format attendu : 06XXXXXXXX')
  assert.equal(sent.questions[0].current, '+212612345678')
})

test('garde une réponse DeepSeek sans sources : field complété, choice et date deviennent des propositions', async () => {
  const questions = [{ id:'t', label:'Identifiant (CIN)', kind:'text', options:[] }, { id:'c', label:'Premier choix', kind:'choice', options:[{ id:'a', label:'Espagne' }] }, { id:'d', label:'Date de naissance', kind:'date', options:[] }]
  const result = await suggestFormAnswers({ ...input, questions }, { fetchImpl:async () => reply([
    decision({ id:'t', sources:[] }), decision({ id:'c', action:'choice', fieldId:null, optionIds:['a'], sources:[] }), decision({ id:'d' })]) })
  assert.deepEqual(result.get('t').sources, ['f'])
  assert.equal(result.get('c').action, 'propose')
  assert.deepEqual([result.get('d').action, result.get('d').text], ['propose', 'Alice'])
})

test('garde une réponse DeepSeek qui cite une source inconnue : la source est retirée', async () => {
  const questions = [{ id:'t', label:'Identifiant (CIN)', kind:'text', options:[] }, { id:'m', label:'Motivation', kind:'text', options:[] }]
  const result = await suggestFormAnswers({ ...input, questions }, { fetchImpl:async () => reply([
    decision({ id:'t', sources:['zz'] }), decision({ id:'m', action:'draft', fieldId:null, text:'Je souhaite partir.', sources:['zz'] })]) })
  assert.deepEqual(result.get('t').sources, ['f'])
  assert.deepEqual([result.get('m').action, result.get('m').text], ['propose', 'Je souhaite partir.'])
})

test('garde un PDF choisi par DeepSeek même quand il cite un champ en justification', async () => {
  const questions = [{ id:'p', label:'Attestation de niveau linguistique', kind:'file', options:[] }]
  const result = await suggestFormAnswers({ ...input, questions }, { fetchImpl:async () => reply([
    decision({ id:'p', action:'document', fieldId:null, categoryId:'cv', sources:['f'] })]) })
  assert.deepEqual([result.get('p').action, result.get('p').categoryId, result.get('p').sources], ['document', 'cv', []])
})

test('audit : envoie les réponses en clair et ne garde qu’un verdict connu par réponse connue', async () => {
  let sent
  const fetchImpl = async (_, init) => {
    sent = JSON.parse(init.body)
    return { ok:true, json:async () => ({ status:'completed', output:[{ content:[{ type:'output_text', text:JSON.stringify({ verdicts:[
      { id:'a', verdict:'correct' }, { id:'a', verdict:'invente' }, { id:'b', verdict:'peut-etre' }, { id:'c', verdict:'mauvais_document' }, { id:'zz', verdict:'correct' }] }) }] }] }) }
  }
  const statuses = []
  const result = await auditFormAnswers({ apiKey:'secret', fields:[{ id:'f', label:'Nom', value:'Alice' }], documents:[{ id:'cv', label:'CV', file:'secret.pdf' }],
    answers:[{ id:'a', question:'Nom', kind:'text', answer:'Alice', source:'Nom' }, { id:'b', question:'Lieu', kind:'text', answer:'Rabat' }, { id:'c', question:'Photo', kind:'file', answer:'CV', path:'C:/x.pdf' }],
    onStatus:code => statuses.push(code) }, { fetchImpl })
  assert.deepEqual([...result], [['a', 'correct'], ['c', 'mauvais_document']])
  assert.deepEqual(statuses, ['ok'])
  const input = JSON.parse(sent.input)
  assert.deepEqual(input.fields, [{ label:'Nom', value:'Alice' }])
  assert.deepEqual(input.documents, [{ label:'CV' }])
  assert.equal(JSON.stringify(input).includes('x.pdf'), false)
  assert.equal(sent.reasoning.effort, 'none')
})
