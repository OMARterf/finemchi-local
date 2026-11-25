import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import puppeteer from 'puppeteer'
import { assertPdf, pdfCandidates } from '../documents.js'
import { isFormSubmitted, prepareLocalForm } from '../forms.js'
import { matchRankedDestination } from '../ranked-destinations.js'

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

test('classement : conserve chaque rang, exige un choix pour les contrats ambigus', () => {
  const question = (label, options) => ({ label, kind:'choice', options })
  const destinations = ['République tchèque', 'Italy*: 1 (juillet)', 'Égypte', 'France', 'Allemagne']
  assert.equal(matchRankedDestination(question('Quel est votre pays de 1er choix ?', ['Czech Republic : 2']), destinations), 'Czech Republic : 2')
  assert.equal(matchRankedDestination(question('Quel est votre pays de 2eme choix ?', ['Italy*: 1 (mars)', 'Italy*: 1 (juillet)']), destinations), 'Italy*: 1 (juillet)')
  assert.equal(matchRankedDestination(question('Quel est votre pays de 3ème choix ?', ['Egypt : 1 GAP', 'Egypt : 1']), destinations), null)
  assert.equal(matchRankedDestination(question('Quel est votre pays de 4ème choix ?', ['France : 1']), destinations), 'France : 1')
  assert.equal(matchRankedDestination(question('Quel est votre pays de 5eme choix ?', ['Germany : 1']), destinations), 'Germany : 1')
  assert.equal(matchRankedDestination(question('Quel est votre pays de 5eme choix ?', ['France : 1']), destinations), null)
  assert.equal(matchRankedDestination(question('Quel est votre pays de 3ème choix ?', ['Egypt : 1']), destinations.slice(0, 2)), null)
  assert.equal(matchRankedDestination(question('Quel est votre pays de 2ème choix ?', ['Italy*: 1 (mars)']), destinations), null)
  assert.equal(matchRankedDestination(question('Quel est votre pays de deuxième choix ?', ['Italy*: 1 (juillet)']), destinations), 'Italy*: 1 (juillet)')
  assert.equal(matchRankedDestination(question('Quel est votre pays de 3ème choix ?', ['Egypt : 1']), ['France', '', 'Égypte']), 'Egypt : 1')
})

test('liste Google : ouvre les options différées et ignore le choix provisoire', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  const body = `<html><meta charset="utf-8"><h1>Test</h1><form action="./formResponse">
    ${item('Quel est votre pays de 1er choix ?', `<div role="listbox" aria-controls="popup" aria-expanded="false" onclick="const popup=document.getElementById('popup'); const open=this.getAttribute('aria-expanded')!=='true'; this.setAttribute('aria-expanded',open); popup.hidden=!open; if(open) setTimeout(()=>popup.firstElementChild.setAttribute('aria-disabled','false'),100)">Sélectionnez une réponse</div>`)}
    <div id="popup" hidden><div role="option" data-value="Czech Republic : 2" aria-disabled="true" onclick="document.querySelector('[role=listbox]').dataset.value=this.dataset.value; document.querySelector('[role=listbox]').setAttribute('aria-expanded','false'); this.parentNode.hidden=true">Czech Republic : 2</div></div>
    <button type="submit">Envoyer</button></form></html>`
  page.on('request', request => {
    if (request.method() === 'POST') { posts++; return request.abort() }
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body })
    return request.abort()
  })
  const result = await prepareLocalForm(page, { url }, { destinations:['République tchèque'] }, { ask:() => assert.fail('La liste contient un pays unique') })
  assert.equal(result.status, 'ready')
  assert.equal(await page.$eval('[role=listbox]', element => element.dataset.value), 'Czech Republic : 2')
  assert.equal(posts, 0)
})

test('Chrome suit tous les rangs et deux sections homonymes, puis attend Envoyer sans POST', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  const radio = values => values.map(value => `<div role="radio" data-value="${value}" aria-checked="false" onclick="this.parentNode.querySelectorAll('[role=radio]').forEach(x=>x.setAttribute('aria-checked',x===this))">${value}</div>`).join('')
  const dropdown = values => `<div role="listbox" onclick="this.querySelector('.menu').hidden=!this.querySelector('.menu').hidden"><div role="option" data-value="" aria-selected="true">Choisir</div><div class="menu" hidden>${values.map(value => `<div role="option" data-value="${value}" aria-selected="false" onclick="event.stopPropagation(); this.parentNode.parentNode.querySelectorAll('[role=option]').forEach(x=>x.setAttribute('aria-selected',x===this)); this.parentNode.hidden=true">${value}</div>`).join('')}</div></div>`
  const section = (index, content, last = false) => `<section id="page-${index}" ${index !== -1 ? 'hidden' : ''}>${content}<button type="submit" ${last ? '' : `onclick="advance(${index})"`}>${last ? 'Envoyer' : 'Suivant'}</button></section>`
  const body = `<html><meta charset="utf-8"><h1>Échange local</h1><form action="./formResponse" method="post">
    ${section(-1, '<p>Instructions du formulaire</p>')}
    ${section(0, item('Quel est votre pays de 1er choix ?', radio(['Czech Republic : 2', 'France : 1'])))}
    ${section(1, item('Quel est votre pays de 2eme choix ?', dropdown(['Italy*: 1 (mars)', 'Italy*: 1 (juillet)'])))}
    ${section(2, item('Quel est votre pays de 3ème choix ?', radio(['Egypt : 1 GAP', 'Egypt : 1'])))}
    ${section(3, item('Quel est votre pays de 4eme choix ?', radio(['France : 1', 'Germany : 1'])))}
    ${section(4, item('Quel est votre pays de 5eme choix ?', radio(['Germany : 1', 'France : 1'])))}
    ${section(5, item('Programme', radio(['SCORE', 'SCOPE', 'SCORE et SCOPE'])))}
    ${section(6, item('Programme', radio(['SCORE', 'SCOPE', 'SCORE et SCOPE'])))}
    ${section(7, item('Nom', '<input required>'), true)}
    </form><script>function advance(index) { document.getElementById('page-'+index).hidden=true; document.getElementById('page-'+(index+1)).hidden=false }</script></html>`
  page.on('request', request => {
    if (request.method() === 'POST') { posts++; return request.abort() }
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body })
    return request.abort()
  })
  const asked = []
  const result = await prepareLocalForm(page, { url }, {
    destinations:['République tchèque', 'Italy*: 1 (juillet)', 'Égypte', 'France', 'Allemagne'],
    fields:[{ labels:['Type de programme'], value:'SCORE et SCOPE' }, { labels:['Nom'], value:'Essai' }]
  }, { ask:async question => { asked.push(question.label); return 'Egypt : 1 GAP' } })
  assert.equal(result.status, 'ready')
  assert.deepEqual(asked, ['Quel est votre pays de 3ème choix ?'])
  assert.deepEqual(result.answers.map(answer => answer.value), ['Czech Republic : 2', 'Italy*: 1 (juillet)', 'Egypt : 1 GAP', 'France : 1', 'Germany : 1', 'SCORE et SCOPE', 'SCORE et SCOPE', 'Essai'])
  assert.equal(await page.$eval('#page-7', element => element.hidden), false)
  assert.equal(posts, 0)
})

test('choix identiques : demande de sélectionner directement dans Chrome', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  page.on('request', request => {
    if (request.method() === 'POST') { posts++; return request.abort() }
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body:`<html><h1>Test</h1><form action="./formResponse">${item('Année d’études', '<div role="radio" data-value="1ère année Médecine Générale">1ère année Médecine Générale</div><div role="radio" data-value="1ère année Médecine Générale">1ère année Médecine Générale</div>')}<button type="submit">Envoyer</button></form></html>` })
    return request.abort()
  })
  await assert.rejects(prepareLocalForm(page, { url }, { fields:[{ labels:['Année d’études'], value:'1ère année Médecine Générale' }] }, { ask:async () => '1ère année Médecine Générale' }), /Plusieurs choix identiques.*Chrome/)
  assert.equal(posts, 0)
})

test('années et statut : équivalence unique, question ambiguë demandée et année civile préservée', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let body = ''
  let posts = 0
  page.on('request', request => {
    if (request.method() === 'POST') { posts++; return request.abort() }
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body })
    return request.abort()
  })
  const choice = value => `<div role="radio" data-value="${value}" aria-checked="false" onclick="this.setAttribute('aria-checked','true')">${value}</div>`
  const optional = (label, content) => `<div role="listitem"><div role="heading">${label}</div>${content}</div>`
  const form = questions => `<html><meta charset="utf-8"><h1>Test</h1><form action="./formResponse">${questions}<button type="submit">Envoyer</button></form></html>`
  body = form(
    item('Année d’études', choice('3e année') + choice('4e année')) +
    item('Statut de membre', choice('Nouveau') + choice('Ancien')) +
    optional('Année universitaire', '<input>') +
    item('Matricule', '<input>') +
    optional('CNE', '<input>'))
  const fields = [
    { labels:['Année universitaire', 'Année d’études'], value:'3A' },
    { labels:['Statut de membre'], value:'Nouveau membre' },
    { labels:['Matricule'], value:'00AB17' }
  ]
  const result = await prepareLocalForm(page, { url }, { fields }, { ask:() => assert.fail('Choix non ambigu') })
  assert.equal(result.status, 'ready')
  assert.equal(await page.$eval('[data-value="3e année"]', element => element.getAttribute('aria-checked')), 'true')
  assert.equal(await page.$eval('[data-value="Nouveau"]', element => element.getAttribute('aria-checked')), 'true')
  assert.equal(await page.$eval('[role=listitem]:nth-child(3) input', element => element.value), '')
  assert.equal(await page.$eval('[role=listitem]:nth-child(4) input', element => element.value), '00AB17')
  assert.equal(await page.$eval('[role=listitem]:nth-child(5) input', element => element.value), '')

  body = form(item('Année d’études', choice('3e année') + choice('3ème année')))
  const asked = []
  await prepareLocalForm(page, { url }, { fields }, { ask:async question => { asked.push(question.label); return '3ème année' } })
  assert.deepEqual(asked, ['Année d’études'])

  body = form(item('Année universitaire', '<input>'))
  const calendar = await prepareLocalForm(page, { url }, { fields:[{ labels:['Année universitaire'], value:'2025–2026' }] })
  assert.equal(calendar.status, 'ready')
  assert.equal(await page.$eval('[role=listitem] input', element => element.value), '2025–2026')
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
