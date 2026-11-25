import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import puppeteer from 'puppeteer'
import { assertPdf, pdfCandidates } from '../documents.js'
import { isFormSubmitted, prepareLocalForm } from '../forms.js'

const url = 'https://docs.google.com/forms/d/e/local-test/viewform'
const item = (label, content) => `<div role="listitem"><div role="heading">${label} *</div>${content}</div>`

test('PDF : seul le mapping explicite est automatique et le dossier contient les fichiers', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'local-pdf-'))
  const elsewhere = await mkdtemp(join(tmpdir(), 'local-outside-'))
  t.after(() => Promise.all([rm(folder, { recursive:true, force:true }), rm(elsewhere, { recursive:true, force:true })]))
  const pdf = join(folder, 'dossier.pdf')
  const outside = join(elsewhere, 'secret.pdf')
  await writeFile(pdf, '%PDF-1.4')
  await writeFile(outside, '%PDF-1.4')
  let linked = false
  try { await symlink(outside, join(folder, 'lien.pdf')); linked = true } catch (error) { if (error.code !== 'EPERM') throw error }
  assert.deepEqual((await pdfCandidates({ label:'CV' }, folder)).selected, null)
  assert.equal((await pdfCandidates({ label:'CV' }, folder, { CV:'dossier.pdf' })).selected, pdf)
  await assert.rejects(assertPdf(outside, folder), /dossier choisi/)
  if (linked) await assert.rejects(assertPdf(join(folder, 'lien.pdf'), folder), /dossier choisi/)
  await assert.rejects(pdfCandidates({ label:'CV' }, folder, { CV:'../secret.pdf' }), /PDF existant|dossier choisi/)
})

test('Chrome prépare plusieurs sections avec choix et PDF sans jamais envoyer', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'local-form-'))
  t.after(() => rm(folder, { recursive:true, force:true }))
  const pdf = join(folder, 'cv.pdf')
  await writeFile(pdf, '%PDF-1.4')
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  page.on('request', request => {
    if (request.method() === 'POST') { posts++; return request.respond({ status:200, body:'recorded' }) }
    if (request.url() !== url) return request.abort()
    return request.respond({ contentType:'text/html; charset=utf-8', body:`
      <html><meta charset="utf-8"><h1>Stage local</h1>
      <form action="./formResponse" method="post">
        <section id="one">
          ${item('Nom', '<input required>')}
          ${item('Téléphone', '<input required>')}
          ${item('Pays', '<div role="radio" data-value="France" aria-checked="false" onclick="this.parentNode.querySelectorAll(\'[role=radio]\').forEach(x=>x.setAttribute(\'aria-checked\',x===this))">France</div><div role="radio" data-value="Italie" aria-checked="false" onclick="this.parentNode.querySelectorAll(\'[role=radio]\').forEach(x=>x.setAttribute(\'aria-checked\',x===this))">Italie</div>')}
          <button type="button" onclick="document.querySelector(\'#one\').hidden=true; document.querySelector(\'#two\').hidden=false">Suivant</button>
        </section>
        <section id="two" hidden>
          ${item('Créneau', '<div role="radio" data-value="Matin" aria-checked="false" onclick="this.setAttribute(\'aria-checked\',\'true\')">Matin</div><div role="radio" data-value="Soir" aria-checked="false" onclick="this.setAttribute(\'aria-checked\',\'true\')">Soir</div>')}
          ${item('CV', '<input type="file" accept="application/pdf" onchange="this.parentNode.dataset.fileName=this.files[0].name">')}
          <button type="submit">Envoyer</button>
        </section>
      </form></html>` })
  })
  const asked = []
  const result = await prepareLocalForm(page, { url }, {
    formTitle:'Stage local', fields:[{ labels:['Nom'], value:'Exemple' }, { labels:['Téléphone'], value:'0600000000' }],
    destinations:['Italie', 'France'], pdfDirectory:folder, pdfMappings:{ CV:'cv.pdf' }
  }, { ask:async question => { asked.push(question.label); return 'Soir' } })
  assert.equal(result.status, 'ready')
  assert.deepEqual(asked, ['Créneau'])
  assert.equal(await page.$eval('[data-value="Italie"]', element => element.getAttribute('aria-checked')), 'true')
  assert.equal(await page.$eval('#two', section => section.hidden), false)
  assert.equal(await page.$eval('#two input[type=file]', input => input.files[0].name), 'cv.pdf')
  assert.equal(posts, 0)
  assert.equal(await isFormSubmitted(page), false)
  let opened
  const resumed = await prepareLocalForm(page, { url }, {
    formTitle:'Stage local', fields:[], destinations:[], pdfDirectory:folder
  }, { resume:true, onOpened:async current => { opened = current }, ask:() => assert.fail('Les réponses existantes doivent être conservées') })
  assert.equal(opened, url)
  assert.equal(resumed.status, 'ready')
  assert.equal(posts, 0)
})

test('sélecteur Google en iframe : ignore un cadre étranger et exige la pièce visible', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'local-picker-'))
  t.after(() => rm(folder, { recursive:true, force:true }))
  const pdf = join(folder, 'lettre.pdf')
  await writeFile(pdf, '%PDF-1.4')
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  let confirm = true
  page.on('request', request => {
    if (request.method() === 'POST') { posts++; return request.abort() }
    if (request.url().startsWith('https://evil.example/picker')) {
      return request.respond({ contentType:'text/html', body:'<input type="file">' })
    }
    if (request.url().startsWith('https://docs.google.com/picker')) {
      return request.respond({ contentType:'text/html', body:`<input type="file" onchange="parent.postMessage({ name:this.files[0].name }, '*')">` })
    }
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body:`
      <html><meta charset="utf-8"><h1>Dépôt</h1><form action="./formResponse">
      ${item('Lettre', '<button type="button" data-upload onclick="document.querySelector(\'#picker\').hidden=false">Ajouter un fichier</button><iframe src="https://evil.example/picker" hidden></iframe><iframe id="picker" src="https://docs.google.com/picker" hidden></iframe><div id="attached"></div>')}
      <button type="submit">Envoyer</button></form>
      <script>addEventListener('message', event => { if (${JSON.stringify(confirm)} && event.origin === 'https://docs.google.com') { document.querySelector('#attached').textContent=event.data.name; document.querySelector('[role=listitem]').dataset.fileName=event.data.name } })</script></html>` })
    return request.abort()
  })
  const profile = { fields:[], pdfDirectory:folder, pdfMappings:{ Lettre:'lettre.pdf' } }
  const result = await prepareLocalForm(page, { url }, profile)
  assert.equal(result.status, 'ready')
  assert.equal(await page.$eval('#attached', element => element.textContent), 'lettre.pdf')
  assert.equal(await page.frames()[1].$('input[type=file]') !== null, true)
  assert.equal(await page.frames()[1].$eval('input[type=file]', element => element.files.length), 0)
  await page.$eval('[role=listitem]', element => element.removeAttribute('data-file-name'))
  const resumed = await prepareLocalForm(page, { url }, { fields:[], pdfDirectory:folder },
    { resume:true, ask:() => assert.fail('La pièce jointe visible doit être conservée') })
  assert.equal(resumed.status, 'ready')
  assert.equal(posts, 0)
  confirm = false
  await assert.rejects(prepareLocalForm(page, { url }, profile), /ne confirme pas la pièce jointe/)
  assert.equal(posts, 0)
})

test('lien forms.gle : valide la destination finale avant de notifier le runtime', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  page.on('request', request => {
    if (request.method() === 'POST') { posts++; return request.abort() }
    if (request.url() === 'https://forms.gle/localtest') return request.respond({ status:302, headers:{ location:url } })
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body:
      `<html><meta charset="utf-8"><h1>Test</h1><form action="./formResponse">${item('Nom', '<input required>')}<button type="submit">Envoyer</button></form></html>` })
    return request.abort()
  })
  let opened
  const result = await prepareLocalForm(page, { url:'https://forms.gle/localtest' }, { fields:[{ labels:['Nom'], value:'Exemple' }] },
    { onOpened:async current => { opened = current } })
  assert.equal(result.status, 'ready')
  assert.equal(opened, url)
  assert.equal(posts, 0)
})

test('confirmation manuelle : exige le même formulaire et un onglet ouvert', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request', request => request.url() === 'https://docs.google.com/forms/d/e/local-test/formResponse'
    ? request.respond({ contentType:'text/html; charset=utf-8', body:'<div class="vHW8K">Votre réponse a été enregistrée</div>' })
    : request.abort())
  await page.goto('https://docs.google.com/forms/d/e/local-test/formResponse')
  assert.equal(await isFormSubmitted(page, 'form:local-test'), true)
  assert.equal(await isFormSubmitted(page, 'form:another-test'), false)
  await page.close()
  assert.equal(await isFormSubmitted(page, 'form:local-test'), false)
})
