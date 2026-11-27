import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import puppeteer from 'puppeteer'
import { createLocalRuntime } from '../runtime.js'

const groupId = '12345@g.us'
const shortUrl = 'https://forms.gle/localruntime'
const firstUrl = 'https://docs.google.com/forms/d/e/local-runtime-one/viewform'
const secondUrl = 'https://docs.google.com/forms/d/e/local-runtime-two/viewform'
const item = (label, content) => `<div role="listitem"><div role="heading">${label} *</div>${content}</div>`
const choice = (name, values) => values.map(value =>
  `<div role="radio" data-value="${value}" aria-checked="false" onclick="this.parentNode.querySelectorAll('[role=radio]').forEach(x=>x.setAttribute('aria-checked',x===this))">${value}</div>`).join('')

async function waitFor(predicate) {
  for (let i = 0; i < 400; i++) {
    if (predicate()) return
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  assert.fail('État attendu non atteint')
}

test('WhatsApp simulé → Chrome réel → PDF et envoi manuel, avec reprise sans POST', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'finemchi-integration-'))
  t.after(() => rm(dataDir, { recursive:true, force:true, maxRetries:10, retryDelay:100 }))
  const source = join(dataDir, 'Charte signée.pdf')
  const managed = join(dataDir, 'documents', 'charte', 'Charte signée.pdf')
  await writeFile(source, '%PDF-1.4')
  const sessions = []
  const pages = []
  let posts = 0
  const createSession = () => {
    const session = new EventEmitter()
    session.initialize = async () => { queueMicrotask(() => session.emit('ready')) }
    session.destroy = async () => {}
    session.getChats = async () => [{ id:{ _serialized:groupId }, name:'Groupe contrôlé' }]
    session.getChatById = async id => ({ id:{ _serialized:id }, fetchMessages:async () => [] })
    sessions.push(session)
    return session
  }
  const browserDriver = {
    launch: async () => {
      const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
      const newPage = browser.newPage.bind(browser)
      browser.newPage = async () => {
        const page = await newPage()
        pages.push(page)
        await page.setRequestInterception(true)
        page.on('request', request => {
          if (request.method() === 'POST') {
            posts++
            return request.respond({ status:200, body:'Aucun envoi autorisé dans cet essai.' })
          }
          if (request.url() === shortUrl) return request.respond({ status:302, headers:{ location:firstUrl } })
          if (request.url() === firstUrl) return request.respond({ contentType:'text/html; charset=utf-8', body:`
            <html><meta charset="utf-8"><h1>Stage contrôlé</h1><form action="./formResponse" method="post">
              ${item('Nom', '<input required>')}
              ${item('Pays', choice('Pays', ['France', 'Italie']))}
              ${item('Créneau', choice('Créneau', ['Matin', 'Soir']))}
              ${item('Charte signée', '<input type="file" accept="application/pdf" onchange="this.parentNode.dataset.fileName=this.files[0].name">')}
              ${item('Pièce complémentaire', '<input type="file" accept="application/pdf">')}
              <button type="submit">Envoyer</button>
            </form></html>` })
          if (request.url() === secondUrl) return request.respond({ contentType:'text/html; charset=utf-8', body:`
            <html><meta charset="utf-8"><h1>Deuxième formulaire</h1><form action="./formResponse" method="post">
              ${item('Nom', '<input required>')}
              <button type="submit">Envoyer</button>
            </form></html>` })
          return request.abort()
        })
        return page
      }
      return browser
    }
  }
  const options = { dataDir, createSession, browserDriver }
  const runtime = createLocalRuntime(options)
  await runtime.start()
  await runtime.dispatch({ type:'profile.save', profile:{
    fields:[{ labels:['Nom'], value:'Essai' }]
  } })
  await runtime.dispatch({ type: 'documents.set', slot: 'charte', path: source })
  await runtime.dispatch({ type:'destinations.save', destinations:['Italie', 'France'] })
  await runtime.dispatch({ type: 'whatsapp.setEnabled', enabled: true })
  await runtime.dispatch({ type:'whatsapp.start' })
  await waitFor(() => runtime.getState().whatsapp.status === 'ready')
  await runtime.dispatch({ type:'chat.select', chatId:groupId })
  await runtime.dispatch({ type:'monitor.start' })
  const timestamp = Math.ceil(Date.now() / 1000)
  sessions[0].emit('message_create', { from:groupId, id:{ _serialized:'one' }, timestamp, body:shortUrl })
  await waitFor(() => runtime.getState().questions.length === 2)
  const [slot, attachment] = runtime.getState().questions
  assert.equal(slot.label, 'Créneau')
  assert.equal(attachment.type, 'file')
  sessions[0].emit('message_create', { from:groupId, id:{ _serialized:'two' }, timestamp, body:secondUrl })
  await waitFor(() => runtime.getState().queue.length === 1)
  assert.deepEqual(attachment.options, [{ value: managed, label: 'Charte' }])
  await assert.rejects(runtime.dispatch({ type: 'question.answer', id:attachment.id, answer: source }), { message: 'Choisis un PDF disponible.' })
  await runtime.dispatch({ type: 'question.answer', id:attachment.id, answer: managed })
  assert.equal(runtime.getState().activeJob.status, 'question')
  assert.deepEqual(runtime.getState().questions.map(question => question.status), ['open', 'done'])
  await runtime.dispatch({ type:'question.answer', id:slot.id, answer:'Soir' })
  // Le premier formulaire prêt est rangé, le second est préparé dans un nouvel onglet.
  await waitFor(() => runtime.getState().parked.length === 1 && runtime.getState().activeJob?.status === 'ready')
  assert.equal(runtime.getState().activeJob.url, secondUrl)
  const first = runtime.getState().parked[0]
  assert.equal(await pages[0].$eval('[data-value="Italie"]', el => el.getAttribute('aria-checked')), 'true')
  assert.deepEqual(await pages[0].$$eval('input[type=file]', inputs => inputs.map(input => input.files[0].name)), ['Charte signée.pdf', 'Charte signée.pdf'])
  assert.equal(posts, 0)
  await pages[0].close()
  await runtime.dispatch({ type:'form.resume', id:first.id })
  assert.equal(runtime.getState().activeJob.status, 'uncertain')
  assert.equal(runtime.getState().parked[0].url, secondUrl)
  await runtime.stop()

  const restored = createLocalRuntime(options)
  await restored.start()
  assert.equal(restored.getState().activeJob.status, 'uncertain')
  assert.equal(restored.getState().parked[0].status, 'uncertain')
  await restored.dispatch({ type:'form.confirmManual' })
  assert.equal(restored.getState().activeJob, null)
  assert.equal(restored.getState().parked[0].url, secondUrl)
  assert.equal(posts, 0)
  await restored.stop()
})
