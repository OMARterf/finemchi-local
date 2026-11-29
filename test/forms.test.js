import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import puppeteer from 'puppeteer'
import { assertDocument, pdfCandidates } from '../documents.js'
import { formBlockQuestions, formOpenState, isFormSubmitted, LocalFormAnswerError, prepareLocalForm } from '../forms.js'
import { matchRankedDestination, rankedCountryIsUsed, rankedDestinationIndex, sameChoice } from '../ranked-destinations.js'

const url = 'https://docs.google.com/forms/d/e/local-test/viewform'
const item = (label, content) => `<div role="listitem"><div role="heading">${label} *</div>${content}</div>`
const answerEach = getAnswer => async (questions, apply) => {
  for (const question of questions) await apply(question, await getAnswer(question))
}

test('Chrome distingue le formulaire ouvert, les fermetures Google et les autres pages', async t => {
  const browser = await puppeteer.launch({ channel: 'chrome', headless: true, args: ['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let body
  page.on('request', request => request.isNavigationRequest()
    ? request.respond({ contentType: 'text/html; charset=utf-8', body }) : request.abort())
  const cases = [
    [url, '<form action="./formResponse"><input></form>', 'open'],
    [url.replace('viewform', 'closedform'), '<p>Inscription</p>', 'closed'],
    [url, '<p>Le formulaire n’accepte plus de réponses.</p>', 'closed'],
    [url, '<p>Le formulaire N\'ACCEPTE PLUS DE REPONSES.</p>', 'closed'],
    [url, '<p>This form is no longer accepting responses.</p>', 'closed'],
    [url, '<p>Cette page est indisponible.</p>', 'unknown'],
    ['https://accounts.google.com/signin', '<p>Connexion</p>', 'unknown']
  ]
  for (const [address, html, status] of cases) {
    body = html
    await page.goto(address)
    const result = await formOpenState(page)
    assert.equal(result.status, status, html)
    if (status === 'unknown') assert.ok(result.error)
  }
})

test('PDF : le contrôle du dossier refuse aussi un lien vers un fichier externe', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'local-pdf-'))
  const elsewhere = await mkdtemp(join(tmpdir(), 'local-outside-'))
  t.after(() => Promise.all([rm(folder, { recursive:true, force:true }), rm(elsewhere, { recursive:true, force:true })]))
  const pdf = join(folder, 'dossier.pdf')
  const outside = join(elsewhere, 'secret.pdf')
  await writeFile(pdf, '%PDF-1.4')
  await writeFile(outside, '%PDF-1.4')
  let linked = false
  try { await symlink(outside, join(folder, 'lien.pdf')); linked = true } catch (error) { if (error.code !== 'EPERM') throw error }
  assert.equal(await assertDocument(pdf, folder), pdf)
  await assert.rejects(assertDocument(outside, folder), /dossier choisi/)
  if (linked) await assert.rejects(assertDocument(join(folder, 'lien.pdf'), folder), /dossier choisi/)
})

test('PDF : les libellés normalisés reconnaissent les cinq cases sans confondre les mots', () => {
  const labels = {
    scolarite: 'Scan de la carte d’étudiant (recto verso)',
    cin: 'Carte d’identité nationale (recto/verso)',
    anglais: 'Certificat de langue anglaise (TOEFL/IELTS)',
    honneur: 'Engagement sur l’honneur signé',
    charte: 'Dépose la charte signée'
  }
  const documents = Object.fromEntries(Object.keys(labels).map(id => [id, { file: id + '.pdf' }]))
  for (const [id, label] of Object.entries(labels)) {
    assert.equal(pdfCandidates({ label }, documents).selected, documents[id].file)
  }
  for (const label of ['Charte et engagement sur l’honneur', 'Charte (engagement sur l’honneur)', 'Carnet de vaccin', 'Document complémentaire']) {
    assert.equal(pdfCandidates({ label }, documents).selected, null)
  }
  assert.equal(pdfCandidates({ label: labels.cin }, { charte: documents.charte }).selected, null)
})

test('documents : le passeport nommé l’emporte sur la pièce d’identité, le format demandé choisit la version', () => {
  const documents = { cin:{ file:'cin.pdf' }, passeport:{ file:'passeport.pdf' } }
  const images = { passeport:{ file:'passeport.png' } }
  assert.equal(pdfCandidates({ label:'Pièce d’identité (passeport)' }, documents).selected, 'passeport.pdf')
  assert.equal(pdfCandidates({ label:'Copie du passport' }, documents).selected, 'passeport.pdf')
  assert.equal(pdfCandidates({ label:'Pièce d’identité' }, documents).selected, 'cin.pdf')
  assert.equal(pdfCandidates({ label:'CIN ou passeport' }, documents).selected, null)
  const passport = formats => pdfCandidates({ label:'Passeport', formats }, documents, images)
  assert.equal(passport(null).selected, 'passeport.pdf')
  assert.equal(passport(['pdf', 'image']).selected, 'passeport.pdf')
  assert.equal(passport(['image']).selected, 'passeport.png')
  assert.deepEqual(passport(['image']).candidates, [{ value:'passeport.png', label:'Passeport (image)' }])
  assert.equal(pdfCandidates({ label:'Passeport', formats:['image'] }, documents).selected, null)
  assert.match(pdfCandidates({ label:'Passeport', formats:['image'] }, documents).missing, /une image \(PNG ou JPG\) pour « Passeport »/)
  // Un mauvais format n'est jamais proposé.
  assert.deepEqual(pdfCandidates({ label:'CIN', formats:['image'] }, documents).candidates, [])
})

test('Chrome prépare plusieurs sections avec choix et PDF sans jamais envoyer', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'local-form-'))
  t.after(() => rm(folder, { recursive:true, force:true }))
  const pdf = join(folder, 'charte.pdf')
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
          ${item('Charte signée', '<input type="file" accept="application/pdf" onchange="this.parentNode.dataset.fileName=this.files[0].name">')}
          <button type="submit">Envoyer</button>
        </section>
      </form></html>` })
  })
  const asked = []
  const logs = []
  const result = await prepareLocalForm(page, { url }, {
    formTitle:'Stage local', fields:[{ labels:['Nom'], value:'Exemple' }, { labels:['Téléphone'], value:'0600000000' }],
    destinations:['Italie', 'France']
  }, { pdfDirectory:folder, documents:{ charte:{ name:'Charte signée.pdf', file:pdf } }, onLog:(kind, text) => logs.push(`${kind} ${text}`),
    ask:answerEach(question => { asked.push(question.label); return 'Soir' }) })
  assert.equal(result.status, 'ready')
  assert.deepEqual(asked, ['Créneau'])
  // Journal dev : l'origine de chaque réponse est visible (fiche, pays, PDF, question posée).
  assert.ok(logs.includes('fiche Fiche → Nom = Exemple'), logs.join('\n'))
  assert.ok(logs.includes('fiche Fiche → Pays = Italie'), logs.join('\n'))
  assert.ok(logs.includes('fiche PDF → Charte signée = charte.pdf'), logs.join('\n'))
  assert.ok(logs.some(line => line.startsWith('question Posée → Créneau')), logs.join('\n'))
  assert.ok(logs.some(line => line.startsWith('section Section 2')), logs.join('\n'))
  assert.equal(await page.$eval('[data-value="Italie"]', element => element.getAttribute('aria-checked')), 'true')
  assert.equal(await page.$eval('#two', section => section.hidden), false)
  assert.equal(await page.$eval('#two input[type=file]', input => input.files[0].name), 'charte.pdf')
  assert.equal(posts, 0)
  assert.equal(await isFormSubmitted(page), false)
  let opened
  const resumed = await prepareLocalForm(page, { url }, {
    formTitle:'Stage local', fields:[], destinations:[]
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
  assert.equal(matchRankedDestination(question('Quel est votre pays de 4ème choix ?', ['France : 1']), destinations), null)
  assert.equal(matchRankedDestination(question('Quel est votre pays de 5eme choix ?', ['Germany : 1', 'NONE']), destinations), 'NONE')
  assert.equal(matchRankedDestination(question('Quel est votre pays de 5eme choix ?', ['France : 1']), destinations), null)
  assert.equal(matchRankedDestination(question('Quel est votre pays de 3ème choix ?', ['Egypt : 1']), destinations.slice(0, 2)), null)
  assert.equal(matchRankedDestination(question('Quel est votre pays de 2ème choix ?', ['Italy*: 1 (mars)']), destinations), null)
  assert.equal(matchRankedDestination(question('Quel est votre pays de deuxième choix ?', ['Italy*: 1 (juillet)']), destinations), 'Italy*: 1 (juillet)')
  assert.equal(matchRankedDestination(question('Quel est votre pays de 3ème choix ?', ['Egypt : 1']), ['France', '', 'Égypte']), 'Egypt : 1')
})

test('classement : respecte le type bilatéral ou unilatéral choisi pour chaque pays', () => {
  const question = (label, options, kind = 'choice') => ({ label, kind, options })
  const first = 'Pays 1er choix'
  const saved = ['France (bilatéral)', 'Espagne (unilatéral)', '']
  // Pays sans type sur le formulaire : il est pris.
  assert.equal(matchRankedDestination(question(first, ['Italie', 'France']), saved), 'France')
  // Seul l'autre type est proposé : jamais choisi, le pays suivant monte.
  const skipped = []
  assert.equal(matchRankedDestination(question(first, ['France (unilatéral)', 'Espagne - Unilateral']), saved,
    { onSkip:option => skipped.push(option) }), 'Espagne - Unilateral')
  assert.deepEqual(skipped, ['France (unilatéral)'])
  assert.equal(matchRankedDestination(question(first, ['France (unilatéral)', 'Aucun']), ['France (bilatéral)']), null)
  // Les deux types sont proposés : celui de la personne.
  assert.equal(matchRankedDestination(question(first, ['France (unilatéral)', 'France (bilatéral)']), saved), 'France (bilatéral)')
  assert.equal(matchRankedDestination(question(first, ['France', 'France : bilateral']), saved), 'France : bilateral')
  assert.equal(matchRankedDestination(question('Pays 2e choix', ['Spain (bilateral)', 'Spain (unilateral)']), saved), 'Spain (unilateral)')
  // Le même pays peut revenir avec l'autre type à un autre rang.
  assert.equal(matchRankedDestination(question('Pays 2e choix', ['France (unilatéral)', 'France (bilatéral)']), ['France (bilatéral)', 'France (unilatéral)'],
    { usedCountries:['France (bilatéral)'] }), 'France (unilatéral)')
  // Par région, le type est libre mais un pays déjà classé n'est jamais repris.
  assert.equal(matchRankedDestination(question('Pays 2e choix', ['France (unilatéral)', 'Belgique (bilatéral)']), ['France (bilatéral)'],
    { regionIds:['europe-ouest'], usedCountries:['France (bilatéral)'] }), 'Belgique (bilatéral)')
  // Question écrite : le pays et son type.
  assert.equal(matchRankedDestination(question(first, [], 'text'), saved), 'France (bilatéral)')
  // Ancien pays sans type, deux types proposés : la question est posée.
  assert.equal(matchRankedDestination(question(first, ['France (unilatéral)', 'France (bilatéral)']), ['France']), null)
  // Un contrat gardé tel quel puis typé garde sa période.
  assert.equal(sameChoice('Italy*: 1 (juillet)', 'Italy*: 1 (juillet) (bilatéral)'), true)
  assert.equal(sameChoice('Italy*: 1 (juillet) (unilatéral)', 'Italy*: 1 (juillet) (bilatéral)'), false)
  assert.equal(sameChoice('Italy*: 1 (mars)', 'Italy*: 1 (juillet) (bilatéral)'), false)
  // Une proposition IA du pays de ce rang avec l'autre type est refusée.
  assert.equal(rankedCountryIsUsed('France (unilatéral)', 0, saved, []), true)
  assert.equal(rankedCountryIsUsed('France', 0, saved, []), false)
  // Les options typées comptent comme des pays pour reconnaître le classement.
  assert.equal(rankedDestinationIndex('1er choix', ['France (bilatéral)', 'Italie (unilatéral)', 'Japon (bilatéral)']), 0)
})

test('classement : reconnaît les rangs sans mention de pays si la liste contient assez de pays', () => {
  const options = ['France', 'MA – Maroc', 'Autre activité']
  for (const [label, rank] of [
    ['Premier choix', 0], ['1er choix', 0], ['2em choix', 1], ['Choix n°3', 2],
    ['Choix 3°', 2], ['Vœu 1', 0], ['1st preference', 0], ['2nd preference', 1]
  ]) assert.equal(rankedDestinationIndex(label, options), rank, label)
  assert.equal(rankedDestinationIndex('Premier choix', ['Matin', 'Soir']), undefined)
  assert.equal(rankedDestinationIndex('Premier choix', ['Oui', 'No']), undefined)
  assert.equal(rankedDestinationIndex('Premier choix', ['France', 'Matin']), 0)
  assert.equal(matchRankedDestination({ label:'Premier choix', kind:'choice', options }, ['Maroc']), 'MA – Maroc')
  assert.equal(matchRankedDestination({ label:'Pays déjà visité (ancien échange), premier choix', kind:'choice', options }, ['France']), undefined)
})

test('classement : reconnaît les codes et alias de pays, demande en cas de doublon', () => {
  const match = (saved, options) => matchRankedDestination({ label:'Pays de premier choix', kind:'choice', options }, [saved])
  for (const option of ['MA – Maroc', 'MA - Maroc', 'MA: Maroc']) assert.equal(match('Maroc', [option]), option)
  assert.equal(match('Côte d’Ivoire', ['Ivory Coast']), 'Ivory Coast')
  assert.equal(match('Espagne', ['Espagne', 'ES – Espagne']), null)
})

test('classement : un pays enregistré absent laisse place au premier pays de la région dans le formulaire', () => {
  const question = { label:'Pays de premier choix', kind:'choice', options:['Italie', 'Germany : 2', 'France'] }
  assert.equal(matchRankedDestination(question, ['Espagne'], { regionIds:['europe-ouest'] }), 'Germany : 2')
})

test('classement : un pays enregistré absent cède sa place au suivant de la fiche, puis aux régions, sans pays déjà utilisé', () => {
  const question = { label:'Pays de premier choix', kind:'choice', options:['Germany : 2', 'CH – Suisse', 'France'] }
  const destinations = ['Espagne', 'Switzerland']
  assert.equal(matchRankedDestination(question, destinations, { regionIds:['europe-ouest'], usedCountries:['DE – Allemagne'] }), 'CH – Suisse')
  assert.equal(matchRankedDestination(question, destinations, { regionIds:['europe-ouest'], usedCountries:['DE – Allemagne', 'Suisse'] }), 'France')
})

test('classement : France, Italie absentes, Espagne monte au 1er rang puis les régions suivent dans l’ordre', () => {
  const options = ['MA – Maroc', 'Ivory Coast', 'Tchéquie', 'États-Unis', 'Espagne', 'Portugal']
  const regionIds = ['europe-nord', 'europe-sud', 'europe-ouest', 'europe-est', 'afrique-nord']
  const used = []
  const picks = ['1er', '2eme', '3eme', '4eme', '5eme'].map(rank => {
    const pick = matchRankedDestination({ label:`Quelle est votre pays de ${rank} choix ?`, kind:'choice', options }, ['France', 'Italie', 'Espagne'], { regionIds, usedCountries:used })
    if (pick) used.push(pick)
    return pick
  })
  assert.deepEqual(picks, ['Espagne', 'Portugal', 'Tchéquie', 'MA – Maroc', null])
})

test('classement : essaie la région suivante et renvoie null si le pays enregistré reste sans repli', () => {
  const question = { label:'Pays de premier choix', kind:'choice', options:['Maroc', 'Grèce', 'NONE'] }
  assert.equal(matchRankedDestination(question, ['Espagne'], { regionIds:['europe-ouest', 'europe-sud'] }), 'Grèce')
  assert.equal(matchRankedDestination(question, ['Espagne'], { regionIds:['europe-ouest'] }), null)
})

test('classement : les rangs 4 à 7 sans pays enregistré utilisent la région préférée', () => {
  for (const label of ['4ème choix', 'cinquième choix', '6ème choix', 'septième choix']) {
    const question = { label, kind:'choice', options:['NONE', 'France', 'Maroc'] }
    assert.equal(matchRankedDestination(question, ['Espagne', 'Italie', 'Égypte'], { regionIds:['afrique-nord'] }), 'Maroc', label)
  }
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

test('liste Google : une option déjà retenue n’est pas recliquée, la liste reste fermée', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  // Comme Google : cliquer l'option déjà choisie ne referme pas la liste.
  const option = (value, selected) => `<div role="option" data-value="${value}" aria-selected="${selected}" onclick="event.stopPropagation(); if(this.getAttribute('aria-selected')==='true') return; this.parentNode.querySelectorAll('[role=option]').forEach(x=>x.setAttribute('aria-selected',x===this)); const l=this.closest('[role=listbox]'); l.setAttribute('aria-expanded','false'); this.parentNode.hidden=true">${value}</div>`
  const body = `<html><meta charset="utf-8"><h1>Test</h1><form action="./formResponse">
    ${item('Quel est votre pays de 1er choix ?', `<div role="listbox" aria-expanded="false" onclick="const m=this.querySelector('.menu'); m.hidden=!m.hidden; this.setAttribute('aria-expanded', !m.hidden)"><div class="menu" hidden>${option('Portugal', false)}${option('Espagne', true)}</div></div>`)}
    <button type="submit">Envoyer</button></form></html>`
  page.on('request', request => {
    if (request.method() === 'POST') return request.abort()
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body })
    return request.abort()
  })
  const result = await prepareLocalForm(page, { url }, { destinations:['Espagne'] }, { ask:() => assert.fail('Espagne est dans la liste') })
  assert.equal(result.status, 'ready')
  assert.equal(await page.$eval('[role=listbox]', element => element.getAttribute('aria-expanded')), 'false')
})

test('liste Google : premier clic ignoré et options remplacées à l’ouverture', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  // Comme Google : les options d'origine sont présentes mais sans hauteur et inertes ; à l'ouverture,
  // des copies cliquables les remplacent. Un clic pendant la fermeture précédente est ignoré.
  const body = `<html><meta charset="utf-8"><h1>Test</h1><form action="./formResponse">
    ${item('Quel est votre pays de 1er choix ?', `<div role="listbox" aria-expanded="false" data-clicks="0" onclick="
      if (this.dataset.clicks++ === 0 || this.getAttribute('aria-expanded') === 'true') return
      const list = this; setTimeout(() => {
        list.setAttribute('aria-expanded', 'true'); list.querySelector('.menu').style.height = 'auto'
        list.querySelector('.menu').innerHTML = ['Portugal', 'Espagne'].map(v => '<div role=option data-value=' + v + ' aria-selected=false style=height:30px>' + v + '</div>').join('')
        list.querySelectorAll('.menu [role=option]').forEach(o => o.onclick = e => { e.stopPropagation(); o.setAttribute('aria-selected', 'true'); list.setAttribute('aria-expanded', 'false') })
      }, 150)">
      <div class="menu" style="height:0;overflow:hidden"><div role="option" data-value="Portugal" aria-selected="false">Portugal</div><div role="option" data-value="Espagne" aria-selected="false">Espagne</div></div></div>`)}
    <button type="submit">Envoyer</button></form></html>`
  page.on('request', request => {
    if (request.method() === 'POST') return request.abort()
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body })
    return request.abort()
  })
  const result = await prepareLocalForm(page, { url }, { destinations:['Espagne'] }, { ask:() => assert.fail('Espagne est dans la liste') })
  assert.equal(result.status, 'ready')
  assert.equal(await page.$eval('[role=option][aria-selected=true]', element => element.dataset.value), 'Espagne')
})

test('grille Google : chaque ligne de classement reçoit sa destination', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  const countries = ['Espagne', 'Portugal', 'Tchéquie', 'Aucun']
  // Comme Google : un radiogroup par ligne, plus une copie mobile masquée aux boutons désactivés.
  const row = rank => `<div role="radiogroup" aria-label="${rank}" aria-required="true"><span>${rank}</span>${countries.map(country =>
    `<div role="radio" data-value="${country}" aria-label="${country}, response for ${rank}" aria-checked="false" onclick="this.parentNode.querySelectorAll('[role=radio]').forEach(x=>x.setAttribute('aria-checked',x===this))">○</div>`).join('')}</div>`
  const body = `<html><meta charset="utf-8"><h1>Test</h1><form action="./formResponse">
    ${item('Classez vos destinations', `${['1er choix', '2e choix', '3e choix'].map(row).join('')}
      <div aria-hidden="true">${countries.map(() => '<div role="radio" data-value="" aria-disabled="true" aria-checked="false"></div>').join('')}</div>`)}
    <button type="submit">Envoyer</button></form></html>`
  page.on('request', request => {
    if (request.method() === 'POST') return request.abort()
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body })
    return request.abort()
  })
  const result = await prepareLocalForm(page, { url }, { destinations:['Portugal', 'Espagne'] }, { ask:() => assert.fail('Chaque rang a une réponse') })
  assert.equal(result.status, 'ready')
  assert.deepEqual(result.answers.map(answer => [answer.label, answer.value]), [
    ['Classez vos destinations — 1er choix', 'Portugal'], ['Classez vos destinations — 2e choix', 'Espagne'], ['Classez vos destinations — 3e choix', 'Aucun']])
  assert.deepEqual(await page.$$eval('[role=radiogroup]', rows => rows.map(row => row.querySelector('[aria-checked=true]')?.dataset.value)), ['Portugal', 'Espagne', 'Aucun'])
})

test('grille Google : un choix déjà pris sur une autre ligne est signalé clairement', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  // Grille limitée à une réponse par colonne : Google ignore le clic si la colonne est prise ailleurs.
  const row = rank => `<div role="radiogroup" aria-label="${rank}">${['Espagne', 'Portugal'].map(country =>
    `<div role="radio" data-value="${country}" aria-checked="false" onclick="if ([...this.closest('[role=listitem]').querySelectorAll('[aria-checked=true]')].some(x => x.dataset.value === this.dataset.value)) return; this.parentNode.querySelectorAll('[role=radio]').forEach(x=>x.setAttribute('aria-checked',x===this))">○</div>`).join('')}</div>`
  const body = `<html><meta charset="utf-8"><h1>Test</h1><form action="./formResponse">
    ${item('Classez vos destinations', row('1er choix') + row('2e choix'))}<button type="submit">Envoyer</button></form></html>`
  page.on('request', request => request.url() === url && request.method() === 'GET'
    ? request.respond({ contentType:'text/html; charset=utf-8', body }) : request.abort())
  // La fiche ne répète jamais un pays : le doublon vient ici d'une réponse donnée sur la carte.
  await assert.rejects(prepareLocalForm(page, { url }, { destinations:['Espagne'] }, { ask:answerEach(() => 'Espagne') }), /« Espagne » est déjà choisi sur une autre ligne/)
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
    ${section(3, item('Quel est votre pays de 4eme choix ?', radio(['France : 1', 'Aucun'])))}
    ${section(4, item('Quel est votre pays de 5eme choix ?', radio(['Germany : 1', 'N/A'])))}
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
    destinations:['République tchèque', 'Italy*: 1 (juillet)', 'Égypte'],
    fields:[{ labels:['Type de programme'], value:'SCORE et SCOPE' }, { labels:['Nom'], value:'Essai' }]
  }, { ask:answerEach(question => { asked.push(question.label); return 'Egypt : 1 GAP' }) })
  assert.equal(result.status, 'ready')
  assert.deepEqual(asked, ['Quel est votre pays de 3ème choix ?'])
  assert.deepEqual(result.answers.map(answer => answer.value), ['Czech Republic : 2', 'Italy*: 1 (juillet)', 'Egypt : 1 GAP', 'Aucun', 'N/A', 'SCORE et SCOPE', 'SCORE et SCOPE', 'Essai'])
  assert.equal(await page.$eval('#page-7', element => element.hidden), false)
  assert.equal(posts, 0)
})

test('case Google « Record … as the email » hors des questions : cochée', async t => {
  const { page, stats } = await localPage(t, `<div><div role="checkbox" aria-checked="false" aria-label="Record test@example.com as the email to be included with my response" onclick="this.setAttribute('aria-checked', 'true')"></div></div>
    ${item('Premier choix', radios(['Espagne', 'France']))}<button type="submit">Envoyer</button>`)
  await prepareLocalForm(page, { url }, { destinations:['Espagne'] }, { ask:() => assert.fail('Tout est connu') })
  assert.equal(await page.$eval('[aria-label^=Record]', box => box.getAttribute('aria-checked')), 'true')
  assert.equal(stats.posts, 0)
})

test('pays écrit deux fois dans les options : le 1er choix est rempli sans blocage', async t => {
  const { page, stats } = await localPage(t, `${item('1er choix', radios(['Espagne', 'Espagne', 'France', 'Japon']))}<button type="submit">Envoyer</button>`)
  const result = await prepareLocalForm(page, { url }, { destinations:['Espagne'] }, { ask:() => assert.fail('Espagne est dans la liste') })
  assert.deepEqual(result.answers, [{ label:'1er choix', value:'Espagne' }])
  assert.deepEqual(await page.$$eval('[role=radio]', radios => radios.map(radio => radio.getAttribute('aria-checked'))), ['true', 'false', 'false', 'false'])
  assert.equal(stats.posts, 0)
})

test('choix identiques : la première option est cochée', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  page.on('request', request => {
    if (request.method() === 'POST') { posts++; return request.abort() }
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body:`<html><h1>Test</h1><form action="./formResponse">${item('Année d’études', radios(['1ère année Médecine Générale', '1ère année Médecine Générale']))}<button type="submit">Envoyer</button></form></html>` })
    return request.abort()
  })
  const result = await prepareLocalForm(page, { url }, { fields:[{ labels:['Année d’études'], value:'1ère année Médecine Générale' }] }, { ask:() => assert.fail('Les deux options sont identiques') })
  assert.deepEqual(result.answers.map(({ value }) => value), ['1ère année Médecine Générale'])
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
  await prepareLocalForm(page, { url }, { fields }, { ask:answerEach(question => { asked.push(question.label); return '3ème année' }) })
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
  const pdf = join(folder, 'honneur.pdf')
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
      ${item('Engagement sur l’honneur', '<button type="button" data-upload onclick="document.querySelector(\'#picker\').hidden=false">Ajouter un fichier</button><iframe src="https://evil.example/picker" hidden></iframe><iframe id="picker" src="https://docs.google.com/picker" hidden></iframe><div id="attached"></div>')}
      <button type="submit">Envoyer</button></form>
      <script>addEventListener('message', event => { if (${JSON.stringify(confirm)} && event.origin === 'https://docs.google.com') { document.querySelector('#attached').textContent=event.data.name; document.querySelector('[role=listitem]').dataset.fileName=event.data.name } })</script></html>` })
    return request.abort()
  })
  const profile = { fields:[] }
  const options = { pdfDirectory:folder, documents:{ honneur:{ name:'Engagement signé.pdf', file:pdf } } }
  const result = await prepareLocalForm(page, { url }, profile, options)
  assert.equal(result.status, 'ready')
  assert.equal(await page.$eval('#attached', element => element.textContent), 'honneur.pdf')
  assert.equal(await page.frames()[1].$('input[type=file]') !== null, true)
  assert.equal(await page.frames()[1].$eval('input[type=file]', element => element.files.length), 0)
  await page.$eval('[role=listitem]', element => element.removeAttribute('data-file-name'))
  const resumed = await prepareLocalForm(page, { url }, profile,
    { resume:true, ask:() => assert.fail('La pièce jointe visible doit être conservée') })
  assert.equal(resumed.status, 'ready')
  assert.equal(posts, 0)
  confirm = false
  await assert.rejects(prepareLocalForm(page, { url }, profile, options), /ne confirme pas la pièce jointe/)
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

test('IA locale : regroupe les questions, protège les données et ne soumet jamais', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  let posts = 0
  page.on('request', request => {
    if (request.method() === 'POST') { posts++; return request.abort() }
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body:`<html><h1>Test</h1><form action="./formResponse"><h2>Vos informations</h2>
      ${item('Nom', '<input required>')}${item('Question privée', '<input required>')}${item('Motivation', '<textarea required></textarea>')}
      <button type="submit">Envoyer</button></form></html>` })
    return request.abort()
  })
  const profile = { fields:[{ labels:['Nom'], value:'Secret personnel' }, { labels:['Réponse privée'], value:'Texte privé' }] }
  let calls = 0
  const asked = []
  const result = await prepareLocalForm(page, { url }, profile, { ai:{ mode:'auto', suggest:async payload => {
    calls++
    assert.equal(payload.section, 'Vos informations')
    assert.equal(payload.questions.length, 2)
    // Toutes les valeurs de la fiche partent chez le fournisseur (décision du propriétaire).
    assert.deepEqual(payload.fields, [{ id:'f0', label:'Nom', value:'Secret personnel' }, { id:'f1', label:'Réponse privée', value:'Texte privé' }])
    return new Map([[payload.questions[0].id, { action:'field', fieldId:'f0' }], [payload.questions[1].id, { action:'draft', text:'Ma proposition' }]])
  } }, ask:answerEach(question => { asked.push(question); return question.suggestedAnswer }) })
  assert.equal(calls, 1)
  assert.equal(asked.length, 0)
  assert.deepEqual(result.invented, ['Motivation'])
  assert.deepEqual(result.empty, [])
  assert.equal(result.status, 'ready')
  assert.equal(posts, 0)
  assert.equal(await page.$eval('textarea', element => element.value), 'Ma proposition')
})

test('IA locale : mode désactivé et réponse invalide utilisent la question normale', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request', request => request.url() === url ? request.respond({ contentType:'text/html; charset=utf-8', body:`<html><h1>Test</h1><form action="./formResponse">${item('Question', '<input required>')}<button type="submit">Envoyer</button></form></html>` }) : request.abort())
  for (const mode of ['off', 'assisted']) {
    let called = false
    await prepareLocalForm(page, { url }, { fields:[] }, { ai:{ mode, suggest:async () => { called = true; return new Map([['q0', { action:'field', fieldId:'f999' }]]) } }, ask:answerEach(question => {
      assert.equal(question.suggestedAnswer, undefined)
      return 'Réponse manuelle'
    }) })
    assert.equal(called, mode !== 'off')
  }
})

test('IA locale : valeurs du profil et association mémorisée utilisent la valeur actuelle', async t => {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request', request => request.url() === url ? request.respond({ contentType:'text/html; charset=utf-8', body:`<html><h1>Test</h1><form action="./formResponse">${item('Identité', '<input required>')}${item('Autre question', '<input required>')}<button type="submit">Envoyer</button></form></html>` }) : request.abort())
  const fields = [
    { labels:['Nom'], value:'Nouvelle valeur' },
    { labels:['Année universitaire', 'Année d’études'], value:'4A' },
    { labels:['Type de programme'], value:'SCORE (GAP inclut) et SCOPE' },
    { labels:['Comité local', 'Ville'], value:'Casablanca' },
    { labels:['Faculté', 'Université'], value:'FMPC' }
  ]
  let calls = 0
  await prepareLocalForm(page, { url }, { fields }, { ai:{ mode:'assisted', remembered:{ 'test:1:identite:text':'Nom' }, suggest:async payload => {
    calls++
    assert.deepEqual(payload.fields.slice(1).map(field => [field.label, field.value]), [
      ['Année d’études', '4A'], ['Type de programme', 'SCORE (GAP inclut) et SCOPE'], ['Comité local', 'Casablanca'], ['Faculté', 'FMPC']
    ])
    assert.deepEqual(payload.questions.map(question => question.label), ['Autre question'])
    return new Map()
  } }, ask:answerEach(() => 'Manuelle') })
  assert.equal(calls, 1)
  assert.equal(await page.$eval('[role=listitem] input', input => input.value), 'Nouvelle valeur')
  await page.reload({ waitUntil:'domcontentloaded' })
  await page.$eval('[role=listitem]:nth-child(2) input', input => { input.value = 'Déjà rempli' })
  await prepareLocalForm(page, { url }, { fields }, { resume:true, ai:{ mode:'assisted', remembered:{ 'test:1:identite:text':'Nom' }, suggest:() => assert.fail('Aucun appel nécessaire') }, ask:() => assert.fail('Association mémorisée') })
  assert.equal(await page.$eval('[role=listitem] input', input => input.value), 'Nouvelle valeur')
})

async function localPage(t, body, confirmation) {
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  const stats = { posts:0 }
  page.on('request', request => {
    if (request.method() === 'POST') { stats.posts++; return request.abort() }
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body:`<html><meta charset="utf-8"><h1>Test</h1><form action="./formResponse" method="post">${body}</form></html>` })
    if (confirmation && request.url() === url.replace('viewform', 'formResponse')) return request.respond({ contentType:'text/html; charset=utf-8', body:confirmation })
    return request.abort()
  })
  return { page, stats }
}

test('une fiche existante remplit les nouveaux intitulés et demande les questions exclues', async t => {
  const fields = [
    { labels:['Nom'], value:'El Amrani' },
    { labels:['Prénom'], value:'Salma' },
    { labels:['Numéro de téléphone'], value:'06 12 34 56 78' },
    { labels:['Adresse e-mail'], value:'salma@example.com' },
    { labels:['Numéro de CIN'], value:'AB123456' },
    { labels:['Numéro étudiant'], value:'12345' },
    { labels:['Vous êtes'], value:'Nouveau membre (1ère adhésion)' },
    { labels:['Faculté'], value:'FMPR' },
    { labels:['Niveau d’anglais'], value:'B2' },
    { labels:['Comité local'], value:'Casablanca' },
    { labels:['Année universitaire'], value:'3A' }
  ]
  const texts = [
    ['Nom Prénom', 'El Amrani Salma'], ['Prénom Nom', 'Salma El Amrani'], ['NOM ET PRENOM', 'El Amrani Salma'],
    ['Nom complet', 'Salma El Amrani'], ['Nom et prénom (en majuscules)', 'EL AMRANI SALMA'],
    ['Mail', 'salma@example.com'], ['E-mail', 'salma@example.com'], ['Gmail', 'salma@example.com'],
    ['Tel', '06 12 34 56 78'], ['GSM', '06 12 34 56 78'], ['WhatsApp', '06 12 34 56 78'],
    ['Numéro (+212)', '+212612345678'], ['CNI', 'AB123456']
  ]
  const choices = [
    ['Statut', 'Nouvel adhérent', 'Ancien adhérent'],
    ['Membre', 'New member', 'Old member'],
    ['Faculté', 'Faculté de Médecine et de Pharmacie de Rabat (FMPR)', 'FMPC'],
    ['Anglais', 'B2 - Intermédiaire avancé', 'C1 - Avancé'],
    ['LC', 'Casablanca', 'Rabat']
  ]
  const excluded = ['Nom et prénom du contact d’urgence', 'Nom et prénom (contact d’urgence)', 'Nom du père',
    'Numéro', 'CNE', 'Code Massar', 'Téléphone d’un parent', 'Email du responsable', 'Année']
  const { page, stats } = await localPage(t, [
    ...texts.map(([label]) => item(label, '<input>')),
    ...choices.map(([label, ...options]) => item(label, radios(options))),
    ...excluded.map(label => item(label, label.startsWith('Email') ? '<input type="email">' : '<input>')),
    '<button type="submit">Envoyer</button>'
  ].join(''))
  const asked = []
  const result = await prepareLocalForm(page, { url }, { fields }, {
    ask:questions => asked.push(...questions.map(question => question.label))
  })
  assert.equal(result.status, 'ready')
  assert.deepEqual(asked, excluded)
  assert.deepEqual(result.answers, [...texts, ...choices].map(([label, value]) => ({ label, value })))
  assert.deepEqual(await page.$$eval('[role=listitem] input', inputs => inputs.map(input => input.value)),
    [...texts.map(([, value]) => value), ...excluded.map(() => '')])
  assert.equal(stats.posts, 0)
})

test('une fiche sans prénom laisse le nom complet à demander et reconnaît le statut ancien', async t => {
  const { page, stats } = await localPage(t, [
    item('Nom complet', '<input>'),
    item('Membre', radios(['Nouvel adhérent', 'Ancien adhérent'])),
    item('English proficiency', radios(['Débutant', 'Intermédiaire', 'Avancé'])),
    '<button type="submit">Envoyer</button>'
  ].join(''))
  const fields = [
    { labels:['Nom'], value:'El Amrani' },
    { labels:['Membre'], value:'Old member' },
    { labels:['English level'], value:'B2' }
  ]
  const asked = []
  const result = await prepareLocalForm(page, { url }, { fields }, {
    ask:questions => asked.push(...questions.map(question => question.label))
  })
  assert.deepEqual(asked, ['Nom complet', 'English proficiency'])
  assert.deepEqual(result.answers, [{ label:'Membre', value:'Ancien adhérent' }])
  assert.equal(await page.$eval('input', input => input.value), '')
  assert.equal(stats.posts, 0)
})

test('questions par page : applique le lot en série, accepte les corrections et relit les champs révélés', async t => {
  const { page, stats } = await localPage(t, `
    <section id="one">
      <template>${item('Précision', '<input id="revealed" required>')}</template>
      ${item('Nom', '<input id="nom" required>')}
      ${item('Code', '<input id="code" required pattern="[A-Z]+">')}
      ${item('Cases', ['A', 'B', 'C'].map(value => `<div role="checkbox" data-value="${value}" aria-checked="false"
        onclick="this.setAttribute('aria-checked', this.getAttribute('aria-checked') !== 'true')">${value}</div>`).join(''))}
      ${item('Date', '<input id="date" type="date" required onchange="document.querySelector(\'template\')?.replaceWith(document.querySelector(\'template\').content)">')}
      <button type="button" onclick="document.querySelector('#one').hidden=true; document.querySelector('#two').hidden=false">Suivant</button>
    </section>
    <section id="two" hidden><h2>Dernière section</h2><button type="submit">Envoyer</button></section>`)
  const original = page.$$.bind(page)
  let inProgress = 0
  let maxInProgress = 0
  let tracking = false
  page.$$ = async (...args) => {
    if (!tracking) return original(...args)
    inProgress++
    maxInProgress = Math.max(maxInProgress, inProgress)
    try {
      await new Promise(resolve => setTimeout(resolve, 30))
      return await original(...args)
    } finally { inProgress-- }
  }
  const values = () => page.$$eval('[role=checkbox][aria-checked=true]', elements => elements.map(element => element.dataset.value))
  const beforeNext = () => page.$eval('#two', element => element.hidden)
  const lots = []
  let first
  const result = await prepareLocalForm(page, { url }, { fields:[{ labels:['Nom'], value:'Exemple' }] }, {
    ask: async (questions, apply, section) => {
      assert.equal(section, 1)
      lots.push(questions.map(question => question.label))
      assert.equal(await beforeNext(), true)
      if (lots.length === 1) {
        assert.deepEqual(lots[0], ['Code', 'Cases', 'Date'])
        assert.equal(await page.$eval('#nom', input => input.value), 'Exemple')
        first = questions
        const [code, cases, date] = questions
        tracking = true
        await Promise.all([
          apply(cases, ['A', 'C']),
          assert.rejects(apply(code, 'invalide'), /Google Forms signale une réponse invalide : Code/)
        ])
        assert.deepEqual(await values(), ['A', 'C'])
        assert.equal(await page.$eval('#code', input => input.value), 'invalide')
        await apply(code, 'VALIDE')
        await apply(cases, ['B'])
        assert.deepEqual(await values(), ['B'])
        await assert.rejects(apply(date, '2031-02-30'), /Valeur illisible.*Date/)
        assert.equal(await beforeNext(), true)
        await apply(date, '28/02/2031')
        tracking = false
        assert.equal(await page.$eval('#date', input => input.value), '2031-02-28')
      } else {
        assert.deepEqual(lots[1], ['Précision'])
        await apply(first[1], ['C'])
        await apply(questions[0], 'Révélé')
      }
    }
  })
  assert.deepEqual(lots, [['Code', 'Cases', 'Date'], ['Précision']])
  assert.equal(maxInProgress, 1)
  assert.equal(await beforeNext(), false)
  assert.deepEqual(result.answers.map(({ value }) => value), ['Exemple', 'VALIDE', ['C'], '2031-02-28', 'Révélé'])
  assert.equal(stats.posts, 0)
})

const optional = label => `<div role="listitem"><div role="heading">${label}</div><div>Zone inconnue</div></div>`

test('brouillon Google : remplace le texte, le rang et le PDF au premier passage, les préserve en reprise', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'finemchi-brouillon-'))
  t.after(() => rm(folder, { recursive:true, force:true }))
  const pdf = join(folder, 'charte.pdf')
  await writeFile(pdf, '%PDF-1.4')
  const { page, stats } = await localPage(t, `
    <input type="hidden" name="partialResponse" value="brouillon">
    ${item('Pays', '<input value="ancien@exemple.com">')}
    ${item('2em choix', `<div role="listbox" data-value="Maroc" aria-controls="pays" aria-expanded="false" onclick="
      const menu = document.querySelector('#pays'); const open = menu.hidden;
      if (!menu.childElementCount) menu.append(document.querySelector('template').content);
      this.setAttribute('aria-expanded', open); menu.hidden = !open">Maroc</div>`)}
    <div id="pays" hidden></div>
    <template><div role="option" data-value="Espagne" onclick="
      const list = document.querySelector('[role=listbox]'); list.dataset.value = this.dataset.value;
      list.setAttribute('aria-expanded', 'false'); this.parentNode.hidden = true">Espagne</div></template>
    ${item('Charte signée', '<input type="file" onchange="(window.depots ??= []).push(this.files[0]?.name ?? \'\')">')}
    <script>
      const files = new DataTransfer(); files.items.add(new File([], 'ancienne.pdf'));
      document.querySelector('input[type=file]').files = files.files;
    </script>
    <button type="button" onclick="window.efface = true">Effacer le formulaire</button>
    <button type="submit">Envoyer</button>`)
  const profile = { fields:[{ labels:['Pays'], value:'France' }], destinations:['France', 'Espagne'] }
  const options = { pdfDirectory:folder, documents:{ charte:{ file:pdf } }, ask:() => assert.fail('Tout est connu') }
  await page.goto(url)
  const resumed = await prepareLocalForm(page, { url }, profile, { ...options, resume:true })
  assert.deepEqual(resumed.answers.map(({ value }) => value), ['ancien@exemple.com', 'Maroc', 'ancienne.pdf'])
  const fresh = await prepareLocalForm(page, { url }, profile, options)
  assert.deepEqual(fresh.answers.map(({ value }) => value), ['France', 'Espagne', 'charte.pdf'])
  assert.deepEqual(await page.evaluate(() => window.depots), ['', 'charte.pdf'])
  assert.equal(await page.evaluate(() => window.efface), undefined)
  assert.equal(stats.posts, 0)
})

test('onglet déjà ouvert : applique la fiche et propose le brouillon Google pour la question inconnue', async t => {
  const contact = 'Contact d\'urgence'
  const rank = '1er choix'
  const radio = (value, selected) => `<div role="radio" data-value="${value}" aria-checked="${selected}" onclick="
    this.parentNode.querySelectorAll('[role=radio]').forEach(option => option.setAttribute('aria-checked', option === this))">${value}</div>`
  const { page } = await localPage(t, `
    ${item('Nom', '<input id="nom" value="test">')}
    ${item(contact, '<input value="test">')}
    ${item(rank, radio('Italie', false) + radio('MA – Maroc', true))}
    <button type="submit">Envoyer</button>`)
  await page.goto(url)
  const goto = t.mock.method(page, 'goto')
  const asked = []
  const result = await prepareLocalForm(page, { url }, {
    fields:[{ labels:['Nom'], value:'Exemple' }], destinations:['Italie', 'Maroc']
  }, { opened:true, ask:answerEach(question => {
    asked.push(question.label)
    assert.equal(question.suggestedAnswer, 'test')
    assert.match(question.description, /Brouillon Google : test/)
    return 'Contact confirmé'
  }) })
  assert.equal(goto.mock.callCount(), 0)
  assert.equal(await page.$eval('#nom', input => input.value), 'Exemple')
  assert.equal(await page.$eval('[role=radio][aria-checked=true]', option => option.dataset.value), 'Italie')
  assert.deepEqual(asked, [contact])
  assert.deepEqual(result.answers, [
    { label:'Nom', value:'Exemple' },
    { label:rank, value:'Italie' },
    { label:contact, value:'Contact confirmé' }
  ])
})

test('brouillon obligatoire sans réponse de la fiche : suggéré dans les trois modes', async t => {
  const { page, stats } = await localPage(t, `
    ${item('Commentaire', '<input required value="Ancien commentaire">')}
    ${item('Créneau', `<div role="listbox" data-value="Matin" aria-expanded="false" onclick="
      const menu = this.querySelector('#menu'); this.setAttribute('aria-expanded', menu.hidden); menu.hidden = !menu.hidden">Matin
      <div id="menu" hidden>${['', 'Matin', 'Soir'].map(value => `<div role="option" data-value="${value}" onclick="
        event.stopPropagation(); const list = this.closest('[role=listbox]'); list.dataset.value = this.dataset.value;
        list.setAttribute('aria-expanded', 'false'); this.parentNode.hidden = true">${value || 'Choisir'}</div>`).join('')}</div>
    </div>`)}
    <button type="submit">Envoyer</button>`)
  const profile = { fields:[] }
  let suggestions = 0
  for (const mode of ['off', 'assisted', 'auto']) {
    const asked = []
    const result = await prepareLocalForm(page, { url }, profile, {
      ai:{ mode, suggest:async () => { suggestions++; return new Map() } },
      ask:answerEach(question => {
        asked.push(question.suggestedAnswer)
        return question.label === 'Créneau' ? 'Soir' : 'Nouveau commentaire'
      })
    })
    assert.deepEqual(asked, ['Ancien commentaire', 'Matin'])
    assert.deepEqual(result.answers.map(({ value }) => value), ['Nouveau commentaire', 'Soir'])
    assert.equal(await page.$eval('input', input => input.value), 'Nouveau commentaire')
    assert.equal(await page.$eval('[role=listbox]', list => list.dataset.value), 'Soir')
  }
  assert.equal(suggestions, 2)
  assert.equal(stats.posts, 0)
})

test('PDF : dépose le CIN reconnu et demande les cases remplies pour les autres dépôts', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'finemchi-cin-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const pdf = join(folder, 'cin.pdf')
  const charter = join(folder, 'charte.pdf')
  await writeFile(pdf, '%PDF-1.4')
  await writeFile(charter, '%PDF-1.4')
  const unresolved = ['Pièce complémentaire', 'CIN ou charte', 'Justificatif de scolarité']
  const { page, stats } = await localPage(t, [
    item('CIN', '<input type="text">'),
    item('CIN', '<input type="file" accept="application/pdf">'),
    ...unresolved.map(label => item(label, '<input type="file" accept="application/pdf">')),
    '<button type="submit">Envoyer</button>'
  ].join(''))
  const profile = { fields: [{ labels: ['Numéro de CIN', 'CIN'], value: 'AB0017' }],
    pdfDirectory: folder, pdfMappings: { 'Pièce complémentaire': 'cin.pdf' } }
  const documents = { cin: { name: 'Identité.pdf', file: pdf }, charte: { name: 'Charte signée.pdf', file: charter } }
  const asked = []
  await prepareLocalForm(page, { url }, profile, { pdfDirectory: folder, documents, ask: answerEach(question => {
    asked.push([question.type, question.label, question.options])
    return charter
  }) })
  const options = [{ value: pdf, label: 'CIN' }, { value: charter, label: 'Charte' }]
  assert.deepEqual(asked, unresolved.map(label => ['file', label, options]))
  assert.equal(await page.$eval('input[type=text]', input => input.value), 'AB0017')
  assert.deepEqual(await page.$$eval('input[type=file]', inputs => inputs.map(input => input.files[0].name)),
    ['cin.pdf', 'charte.pdf', 'charte.pdf', 'charte.pdf'])
  assert.equal(stats.posts, 0)

  let payload
  const askedAi = []
  const result = await prepareLocalForm(page, { url }, profile, {
    pdfDirectory: folder, documents, ai: { mode: 'auto', suggest: async input => {
      payload = input
      return new Map(input.questions.map(({ id }) => [id, { action: 'document', categoryId: 'charte' }]))
    } }, ask: answerEach(question => { askedAi.push(question.label); return charter })
  })
  assert.deepEqual(payload.documents, [{ id: 'cin', label: 'CIN' }, { id: 'charte', label: 'Charte' }])
  // Mode IA : le PDF choisi par l'IA est déposé sans carte.
  assert.deepEqual(askedAi, [])
  assert.deepEqual(result.empty, [])
  assert.deepEqual(await page.$$eval('input[type=file]', inputs => inputs.map(input => input.files.length)), [1, 1, 1, 1])
  assert.equal(stats.posts, 0)
})
const toggle = (value, checked = false) => `<div role="checkbox" data-value="${value}" aria-checked="${checked}" onclick="this.setAttribute('aria-checked', this.getAttribute('aria-checked') !== 'true')">${value}</div>`

test('question facultative inconnue ignorée, obligatoire inconnue toujours en erreur', async t => {
  const ok = await localPage(t, `${item('Nom', '<input required>')}${optional('Signature')}<button type="submit">Envoyer</button>`)
  const result = await prepareLocalForm(ok.page, { url }, { fields:[{ labels:['Nom'], value:'Exemple' }] }, { ask:() => assert.fail('Aucune question à poser') })
  assert.equal(result.status, 'ready')
  assert.deepEqual(result.answers, [{ label:'Nom', value:'Exemple' }])
  const bad = await localPage(t, `${item('Signature', '<div>Zone inconnue</div>')}<button type="submit">Envoyer</button>`)
  await assert.rejects(prepareLocalForm(bad.page, { url }, { fields:[] }, {}), /remplir manuellement : Signature/)
  assert.equal(ok.stats.posts + bad.stats.posts, 0)
})

test('page suivante : le bloc e-mail repris par Google, de hauteur nulle, est ignoré', async t => {
  const carried = '<div role="listitem" style="height:0;overflow:hidden"><div role="heading">Email *</div><input type="hidden" value="test@example.com"></div>'
  const { page, stats } = await localPage(t, `${carried}${item('Nom', '<input required>')}<button type="submit">Envoyer</button>`)
  const result = await prepareLocalForm(page, { url }, { fields:[{ labels:['Nom'], value:'Exemple' }] }, { ask:() => assert.fail('Aucune question à poser') })
  assert.equal(result.status, 'ready')
  assert.deepEqual(result.answers, [{ label:'Nom', value:'Exemple' }])
  assert.equal(stats.posts, 0)
})

test('date, heure et cases à cocher multiples reprennent les valeurs du profil', async t => {
  const { page, stats } = await localPage(t, [
    item('Date de naissance', '<input type="date">'),
    item('Heure', '<input type="text" aria-label="Hour"><input type="text" aria-label="Minute">'),
    item('Langues', toggle('Français') + toggle('Anglais') + toggle('Arabe')),
    '<button type="submit">Envoyer</button>'].join(''))
  const result = await prepareLocalForm(page, { url }, { fields:[
    { labels:['Date de naissance'], value:'14/03/2000' }, { labels:['Heure'], value:'9h30' }, { labels:['Langues'], value:'Français; Arabe' }
  ] }, { ask:() => assert.fail('Tout vient du profil') })
  assert.equal(result.status, 'ready')
  assert.equal(await page.$eval('input[type=date]', input => input.value), '2000-03-14')
  assert.deepEqual(await page.$$eval('input[aria-label]', inputs => inputs.map(input => input.value)), ['09', '30'])
  assert.deepEqual(await page.$$eval('[role=checkbox]', boxes => boxes.map(box => box.getAttribute('aria-checked'))), ['true', 'false', 'true'])
  assert.equal(stats.posts, 0)
})

for (const [description, onClick, clicks, manual, retained] of [
  ['une case cochée avec 800 ms de retard prépare le formulaire', `setTimeout(() => this.setAttribute('aria-checked', 'true'), 800)`, 1, false, true],
  ['un choix ignoré au premier clic est retenu au second', `if (this.dataset.clicks === '2') this.setAttribute('aria-checked', 'true')`, 2, true, true],
  ['un choix jamais retenu échoue après une seule relance', '', 2, false, false]
]) {
  test(description, async t => {
    const { page, stats } = await localPage(t, item('Préférence', `
      <div role="checkbox" data-value="Oui" aria-checked="false" data-clicks="0"
        onclick="this.dataset.clicks++; ${onClick}">Oui</div>`) + '<button type="submit">Envoyer</button>')
    const profile = { fields:manual ? [] : [{ labels:['Préférence'], value:'Oui' }] }
    const ask = manual ? answerEach(() => ['Oui']) : () => assert.fail('La réponse vient de la fiche')
    const preparation = prepareLocalForm(page, { url }, profile, { ask })
    if (retained) assert.equal((await preparation).status, 'ready')
    else await assert.rejects(preparation, { message:'Google Forms n’a pas retenu la réponse : Préférence' })
    const state = await page.$eval('[role=checkbox]', box => [box.getAttribute('aria-checked'), Number(box.dataset.clicks)])
    assert.deepEqual(state, [String(retained), clicks])
    assert.equal(stats.posts, 0)
  })
}

test('date de naissance et engagement viennent de la fiche sans être redemandés', async t => {
  const { page, stats } = await localPage(t, [
    item('Date de naissance', '<input type="date">'),
    item('Engagement', toggle('J’accepte la charte des échanges')),
    item('Lieu de naissance', '<input>'),
    '<button type="submit">Envoyer</button>'].join(''))
  const asked = []
  const result = await prepareLocalForm(page, { url }, { fields:[
    { labels:['Date de naissance', 'Né(e) le'], value:'2000-03-14' },
    { labels:['Engagement', 'Charte'], value:'J’accepte les chartes et engagements des formulaires d’échange' }
  ] }, { ask:questions => asked.push(...questions.map(question => question.label)) })
  assert.equal(result.status, 'ready')
  assert.deepEqual(asked, ['Lieu de naissance'])
  assert.equal(await page.$eval('input[type=date]', input => input.value), '2000-03-14')
  assert.deepEqual(await page.$$eval('[role=checkbox]', boxes => boxes.map(box => box.getAttribute('aria-checked'))), ['true'])
  assert.equal(stats.posts, 0)
})

test('date illisible dans le profil : question posée, jamais devinée', async t => {
  const { page } = await localPage(t, item('Date', '<input type="date">') + '<button type="submit">Envoyer</button>')
  const asked = []
  await prepareLocalForm(page, { url }, { fields:[{ labels:['Date'], value:'bientôt' }] }, { ask:answerEach(question => { asked.push(question.type); return '2031-02-30' }) })
    .then(() => assert.fail('31 février doit être refusé'), error => assert.match(error.message, /Valeur illisible/))
  assert.deepEqual(asked, ['date'])
})

test('boutons repérés par structure ou libellé arabe, jamais cliqués si inconnus', async t => {
  const go = `onclick="document.querySelector('#one').hidden=true; document.querySelector('#two').hidden=false"`
  const arabic = await localPage(t, `<section id="one">${item('Nom', '<input required>')}<div role="button" ${go}>التالي</div></section>
    <section id="two" hidden>${item('Code postal', '<input required>')}<div role="button">إرسال</div></section>`)
  const result = await prepareLocalForm(arabic.page, { url }, { fields:[{ labels:['Nom'], value:'A' }, { labels:['Code postal'], value:'B' }] }, {})
  assert.equal(result.status, 'ready')
  assert.equal(await arabic.page.$eval('#two', section => section.hidden), false)
  const structural = await localPage(t, `<section id="one">${item('Nom', '<input required>')}<div role="button" jsname="OCpkoe" ${go}><span>Zzz</span></div></section>
    <section id="two" hidden>${item('Code postal', '<input required>')}<div role="button" jsname="M2UYVd"><span>Zzz</span></div></section>`)
  assert.equal((await prepareLocalForm(structural.page, { url }, { fields:[{ labels:['Nom'], value:'A' }, { labels:['Code postal'], value:'B' }] }, {})).status, 'ready')
  const unknown = await localPage(t, `${item('Nom', '<input required>')}<div role="button" onclick="window.clicked=true">Zzz</div>`)
  assert.equal((await prepareLocalForm(unknown.page, { url }, { fields:[{ labels:['Nom'], value:'A' }] }, {})).status, 'ready')
  assert.equal(await unknown.page.evaluate(() => window.clicked), undefined)
  assert.equal(arabic.stats.posts + structural.stats.posts + unknown.stats.posts, 0)
})

test('confirmation d’envoi : arabe ou lien structurel acceptés, page quelconque refusée', async t => {
  const arabic = await localPage(t, '', '<p>تم تسجيل ردك</p>')
  await arabic.page.goto(url.replace('viewform', 'formResponse'))
  assert.equal(await isFormSubmitted(arabic.page, 'form:local-test'), true)
  const link = await localPage(t, '', '<a href="/forms/d/e/local-test/viewform?usp=form_confirm">Zzz</a>')
  await link.page.goto(url.replace('viewform', 'formResponse'))
  assert.equal(await isFormSubmitted(link.page, 'form:local-test'), true)
  const other = await localPage(t, '', '<p>Erreur</p>')
  await other.page.goto(url.replace('viewform', 'formResponse'))
  assert.equal(await isFormSubmitted(other.page, 'form:local-test'), false)
})

const radios = values => values.map(value => `<div role="radio" data-value="${value}" aria-checked="false" onclick="this.parentNode.querySelectorAll('[role=radio]').forEach(x=>x.setAttribute('aria-checked',x===this))">${value}</div>`).join('')
const decisions = (...pairs) => async payload => new Map(pairs.map(([label, decision]) => [payload.questions.find(question => question.label === label)?.id, decision]))

test('section suivante : attend les options rendues avec 600 ms de retard', async t => {
  const { page, stats } = await localPage(t, `
    <section id="one"><button type="button" onclick="
      this.parentNode.hidden=true; document.querySelector('#two').hidden=false;
      setTimeout(() => document.querySelector('template').replaceWith(document.querySelector('template').content), 600)">Suivant</button></section>
    <section id="two" hidden>
      ${item('Pays', `<template>${radios(['Maroc', 'Espagne'])}</template>`)}
      <button type="submit">Envoyer</button>
    </section>`)
  const result = await prepareLocalForm(page, { url }, { destinations:['Maroc'] }, { ask:() => assert.fail('La destination figure dans la fiche') })
  assert.deepEqual(result.answers, [{ label:'Pays', value:'Maroc' }])
  assert.equal(stats.posts, 0)
})

test('liste : le clic de secours sélectionne une option initialement sans surface et reste vérifié', async t => {
  const { page, stats } = await localPage(t, `
    ${item('Pays', `<div role="listbox" aria-expanded="false" onclick="
      const option = this.querySelector('[role=option]');
      this.setAttribute('aria-expanded', 'true'); option.hidden = false;
      setTimeout(() => option.style.width = 'auto', 150)">Choisir
      <div role="option" data-value="Espagne" hidden style="width:0;height:0;overflow:hidden"
        onpointerdown="this.style.height='auto'"
        onclick="event.stopPropagation(); if (this.dataset.ignore) return; this.setAttribute('aria-selected', 'true');
          this.parentNode.setAttribute('aria-expanded', 'false'); this.hidden = true">Espagne</div>
    </div>`)}
    <button type="submit">Envoyer</button>`)
  const profile = { destinations:['Espagne'] }
  const result = await prepareLocalForm(page, { url }, profile)
  assert.deepEqual(result.answers, [{ label:'Pays', value:'Espagne' }])
  await page.reload({ waitUntil:'domcontentloaded' })
  await page.$eval('[role=option]', option => { option.dataset.ignore = 'true' })
  await assert.rejects(prepareLocalForm(page, { url }, profile, { resume:true }), LocalFormAnswerError)
  assert.equal(stats.posts, 0)
})

test('liste animée : attend la fin du déplacement et refuse une option voisine', async t => {
  const { page, stats } = await localPage(t, `
    <style>
      #menu { position:relative; height:56px }
      #espagne { position:absolute; top:0; height:0; overflow:hidden; transition:top 120ms linear }
      #menu.ouvert #espagne { top:36px; height:18px }
    </style>
    ${item('Pays', `<div role="listbox" aria-expanded="false" onclick="
      this.setAttribute('aria-expanded', 'true'); const menu = this.querySelector('#menu');
      menu.hidden = false; setTimeout(() => menu.classList.add('ouvert'), 150)">Choisir
      <div id="menu" hidden onclick="
        event.stopPropagation(); const option = event.target; if (!option.matches('[role=option]')) return;
        if (option.id === 'espagne' && (!event.isTrusted || option.offsetTop !== 36)) return;
        this.parentNode.dataset.value = option.dataset.voisine || option.dataset.value;
        this.parentNode.setAttribute('aria-expanded', 'false'); this.hidden = true">
        <div role="option" data-value="Maroc">Maroc</div>
        <div id="espagne" role="option" data-value="Espagne">Espagne</div>
      </div></div>`)}
    <button type="submit">Envoyer</button>`)
  const profile = { destinations:['Espagne'] }
  const result = await prepareLocalForm(page, { url }, profile)
  assert.deepEqual(result.answers, [{ label:'Pays', value:'Espagne' }])
  await page.reload({ waitUntil:'domcontentloaded' })
  await page.$eval('#espagne', option => { option.dataset.voisine = 'Maroc' })
  await assert.rejects(prepareLocalForm(page, { url }, profile, { resume:true }), LocalFormAnswerError)
  assert.equal(stats.posts, 0)
})

test('question déplacée entre la lecture et la saisie : seul le bloc identifié est rempli', async t => {
  const { page, stats } = await localPage(t, item('Nom', '<input id="target" required>') + '<button type="submit">Envoyer</button>')
  const select = page.$$.bind(page)
  let inserted = false
  page.$$ = async (...args) => {
    if (!inserted) {
      inserted = true
      await page.$eval('#target', input => {
        input.parentNode.insertAdjacentHTML('beforebegin', '<div role="listitem"><div role="heading">Pays</div><input id="new"></div>')
      })
    }
    return select(...args)
  }
  const result = await prepareLocalForm(page, { url }, { fields:[{ labels:['Nom'], value:'Exemple' }] })
  assert.deepEqual(result.answers, [{ label:'Nom', value:'Exemple' }])
  assert.equal(await page.$eval('#target', input => input.value), 'Exemple')
  assert.equal(await page.$eval('#new', input => input.value), '')
  assert.equal(stats.posts, 0)
})

test('destination unique : nettoie le libellé, prend le premier pays disponible et ignore les échanges passés', async t => {
  const previous = 'Pays où vous avez déjà effectué un échange'
  const { page, stats } = await localPage(t, `
    ${item('Pays de destination (choix unique)', radios(['Espagne', 'MA – Maroc']))}
    ${item(previous, radios(['Maroc', 'Aucun']))}
    <button type="submit">Envoyer</button>`)
  const asked = []
  const result = await prepareLocalForm(page, { url }, { destinations:['France', 'Maroc', 'Espagne'] }, {
    ask:answerEach(question => { asked.push(question.label); return 'Aucun' })
  })
  assert.deepEqual(asked, [previous])
  assert.deepEqual(result.answers.map(answer => answer.value), ['MA – Maroc', 'Aucun'])
  assert.equal(stats.posts, 0)
})

test('choix de la fiche : demande en cas de doublon avec un code même si un autre pays conviendrait', async t => {
  const { page, stats } = await localPage(t, `
    ${item('Pays', radios(['Espagne', 'ES – Espagne', 'Maroc']))}
    ${item('Origine', radios(['Ivory Coast', 'France']))}
    ${item('Langues', toggle('Français') + toggle('FR – Français') + toggle('Arabe'))}
    <button type="submit">Envoyer</button>`)
  const asked = []
  let suggestions = 0
  const result = await prepareLocalForm(page, { url }, {
    destinations:['Espagne', 'Maroc'], fields:[{ labels:['Origine'], value:'Côte d’Ivoire' }, { labels:['Langues'], value:'Français; Arabe' }]
  }, {
    ai:{ mode:'assisted', suggest:async () => { suggestions++; return new Map() } },
    ask:answerEach(question => {
      asked.push(question.label)
      return question.label === 'Pays' ? 'ES – Espagne' : ['FR – Français', 'Arabe']
    })
  })
  assert.equal(suggestions, 0)
  assert.deepEqual(asked, ['Pays', 'Langues'])
  assert.deepEqual(result.answers.map(answer => answer.value), ['Ivory Coast', 'ES – Espagne', ['FR – Français', 'Arabe']])
  assert.equal(stats.posts, 0)
})

test('mode Assisté : applique fiche et choix fondé sans demander, demande pour une réponse inventée', async t => {
  const { page, stats } = await localPage(t, `${item('Identité', '<input required>')}${item('Où habitez-vous', radios(['Casablanca centre', 'Rabat']))}${item('Loisir', '<input required>')}<button type="submit">Envoyer</button>`)
  const asked = []
  const fields = [{ labels:['Nom'], value:'Exemple' }, { labels:['Ville'], value:'Casablanca' }]
  const result = await prepareLocalForm(page, { url }, { fields }, { ai:{ mode:'assisted', suggest:decisions(
    ['Identité', { action:'field', fieldId:'f0' }], ['Où habitez-vous', { action:'choice', optionIds:['o0'], sources:['f1'] }], ['Loisir', { action:'propose', text:'Lecture' }]) },
  ask:answerEach(question => { asked.push(question); return question.suggestedAnswer }) })
  assert.equal(result.status, 'ready')
  assert.deepEqual(asked.map(question => question.label), ['Loisir'])
  assert.equal(asked[0].suggestedAnswer, 'Lecture')
  assert.equal(asked[0].suggestionInvented, true)
  assert.equal(await page.$eval('[role=listitem] input', input => input.value), 'Exemple')
  assert.equal(await page.$eval('[data-value="Casablanca centre"]', element => element.getAttribute('aria-checked')), 'true')
  assert.equal(stats.posts, 0)
})

test('mode IA : remplit les propositions et le consentement, pose dans Finemchi l’inconnue obligatoire', async t => {
  const { page, stats } = await localPage(t, `${item('Loisir', '<input required>')}${item('أوافق على الشروط', toggle('Oui'))}${item('Autre', '<input required>')}<button type="submit">Envoyer</button>`)
  const asked = []
  const result = await prepareLocalForm(page, { url }, { fields:[] }, { ai:{ mode:'auto', suggest:decisions(
    ['Loisir', { action:'propose', text:'Lecture' }], ['أوافق على الشروط', { action:'choice', optionIds:['o0'] }]) },
  ask:answerEach(question => { asked.push([question.label, question.suggestedAnswer]); return question.label === 'Autre' ? 'Réponse' : question.suggestedAnswer }) })
  assert.equal(result.status, 'ready')
  assert.deepEqual(result.invented, ['Loisir', 'أوافق على الشروط'])
  assert.deepEqual(result.empty, [])
  assert.deepEqual(asked, [['Autre', undefined]])
  assert.equal(await page.$eval('[role=checkbox]', element => element.getAttribute('aria-checked')), 'true')
  assert.equal(await page.$eval('input', input => input.value), 'Lecture')
  assert.equal(await page.$$eval('input', inputs => inputs[1].value), 'Réponse')
  assert.equal(stats.posts, 0)
})

test('mode Manuel : association mémorisée appliquée sans IA, « Nom de famille » rempli via l’alias « Nom »', async t => {
  const { page } = await localPage(t, `${item('Identité', '<input required>')}${item('Nom de famille', '<input required>')}<button type="submit">Envoyer</button>`)
  await prepareLocalForm(page, { url }, { fields:[{ labels:['Nom'], value:'Exemple' }] }, { ai:{ mode:'off', remembered:{ 'test:1:identite:text':'Nom' }, suggest:() => assert.fail('Mode manuel') }, ask:() => assert.fail('Tout est connu') })
  assert.deepEqual(await page.$$eval('input', inputs => inputs.map(input => input.value)), ['Exemple', 'Exemple'])
})

test('plusieurs pages : section identique après Suivant refusée, bouton inconnu signalé', async t => {
  const same = await localPage(t, `<section id="one"><h2>Partie</h2>${item('Nom', '<input required>')}<div role="button" jsname="OCpkoe" onclick="document.querySelector('#one').hidden=true; document.querySelector('#two').hidden=false">Suivant</div></section>
    <section id="two" hidden><h2>Partie</h2>${item('Nom', '<input required>')}<div role="button" jsname="M2UYVd">Envoyer</div></section>`)
  await assert.rejects(prepareLocalForm(same.page, { url }, { fields:[{ labels:['Nom'], value:'A' }] }, {}), /section suivante ne s’est pas ouverte/)
  const unknown = await localPage(t, `${item('Nom', '<input required>')}<div role="button">Zzz</div>`)
  const result = await prepareLocalForm(unknown.page, { url }, { fields:[{ labels:['Nom'], value:'A' }] }, {})
  assert.equal(result.notice, 'Bouton non reconnu : continue le formulaire dans Chrome.')
})

test('bloc FB_PUBLIC_LOAD_DATA_ : garde texte, choix, date et fichier, ignore grilles, sections et option « Autre »', () => {
  const items = [[1, 'Nom', null, 0, [[11, null, 1]]], [2, 'Page 2', null, 8], [3, 'Faculté', null, 3, [[13, [['FMPR'], ['FMPC'], ['', null, null, null, 1]], 0]]],
    [4, 'Langues', null, 4, [[14, [['Anglais'], ['Espagnol']], 1]]], [5, 'Classement', null, 7, [[15, [['1']], 1]]], [6, 'Né le', null, 9, [[16, null, 1]]], [7, 'CIN', null, 13, [[17, null, 1]]], 'bruit']
  assert.deepEqual(formBlockQuestions(items), [
    { label:'Nom', kind:'text', options:[], required:true, checkbox:false },
    { label:'Faculté', kind:'choice', options:['FMPR', 'FMPC'], required:false, checkbox:false },
    { label:'Langues', kind:'choice', options:['Anglais', 'Espagnol'], required:true, checkbox:true },
    { label:'Né le', kind:'date', options:[], required:true, checkbox:false },
    { label:'CIN', kind:'file', options:[], required:true, checkbox:false }])
  assert.deepEqual(formBlockQuestions(null), [])
})

test('appel unique : toutes les pages en un appel dès l’ouverture, l’audit bloque la réponse inventée', async t => {
  const block = [null, [null, [[1, 'Loisir', null, 0, [[11, null, 1]]], [2, 'Page 2', null, 8], [3, 'Sport', null, 0, [[13, null, 1]]]]]]
  const { page, stats } = await localPage(t, `<script>window.FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(block)}</script>
    <section id="one">${item('Loisir', '<input required>')}<div role="button" jsname="OCpkoe" onclick="document.querySelector('#one').hidden=true; document.querySelector('#two').hidden=false">Suivant</div></section>
    <section id="two" hidden>${item('Sport', '<input required>')}<div role="button" jsname="M2UYVd">Envoyer</div></section>`)
  const calls = []
  const audited = []
  const asked = []
  const result = await prepareLocalForm(page, { url }, { fields:[] }, { ai:{ mode:'auto',
    suggest:async payload => { calls.push(payload.questions.map(question => question.label)); return decisions(['Loisir', { action:'propose', text:'Lecture' }], ['Sport', { action:'propose', text:'Tennis' }])(payload) },
    audit:async payload => { audited.push(...payload.answers.map(({ question, answer }) => [question, answer])); return new Map(payload.answers.map(({ id, question }) => [id, question === 'Sport' ? 'invente' : 'correct'])) } },
  ask:answerEach(question => { asked.push([question.label, question.suggestedAnswer]); return 'Natation' }) })
  assert.deepEqual(calls, [['Loisir', 'Sport']])
  assert.deepEqual(audited, [['Loisir', 'Lecture'], ['Sport', 'Tennis']])
  assert.equal(await page.$eval('#one input', input => input.value), 'Lecture')
  // La réponse jugée inventée n'est même pas proposée : la question est posée vide.
  assert.deepEqual(asked, [['Sport', undefined]])
  assert.equal(await page.$eval('#two input', input => input.value), 'Natation')
  assert.deepEqual(result.empty, [])
  assert.equal(stats.posts, 0)
})

test('appel unique sans réponse pour une question : l’appel de la page prend le relais', async t => {
  const block = [null, [null, [[1, 'Loisir', null, 0, [[11, null, 1]]]]]]
  const { page } = await localPage(t, `<script>window.FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(block)}</script>${item('Loisir', '<input required>')}<div role="button" jsname="M2UYVd">Envoyer</div>`)
  const sections = []
  await prepareLocalForm(page, { url }, { fields:[] }, { ai:{ mode:'auto', suggest:async payload => {
    sections.push(payload.section)
    return payload.section === 'Formulaire entier' ? new Map() : decisions(['Loisir', { action:'propose', text:'Lecture' }])(payload)
  } }, ask:() => assert.fail('Le mode IA ne pose jamais de question') })
  assert.deepEqual(sections, ['Formulaire entier', 1])
  assert.equal(await page.$eval('input', input => input.value), 'Lecture')
})

test('mode IA : une question obligatoire sans réponse de DeepSeek est posée dans Finemchi', async t => {
  const { page } = await localPage(t, `${item('Inconnue', '<input required>')}<div role="button" jsname="M2UYVd">Envoyer</div>`)
  const asked = []
  const result = await prepareLocalForm(page, { url }, { fields:[] }, { ai:{ mode:'auto', suggest:async () => new Map() }, ask:answerEach(question => { asked.push(question.label); return 'Réponse' }) })
  assert.deepEqual(asked, ['Inconnue'])
  assert.deepEqual(result.empty, [])
  assert.equal(result.notice, undefined)
  assert.equal(await page.$eval('input', input => input.value), 'Réponse')
})

test('sélecteur Google : valide avec le bouton « Importer », pas avec l’onglet du même nom', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'local-picker-onglet-'))
  t.after(() => rm(folder, { recursive:true, force:true }))
  const pdf = join(folder, 'charte.pdf')
  await writeFile(pdf, '%PDF-1.4')
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (request.method() === 'POST') return request.abort()
    if (request.url().startsWith('https://docs.google.com/picker')) return request.respond({ contentType:'text/html', body:`
      <button role="tab">Importer</button><input type="file" onchange="document.querySelector('#ok').setAttribute('aria-disabled', 'false')">
      <div role="button" id="ok" aria-disabled="true" onclick="parent.postMessage({ name:document.querySelector('input').files[0].name }, '*')">Importer</div>` })
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body:`
      <html><meta charset="utf-8"><h1>Dépôt</h1><form action="./formResponse">
      ${item('Charte signée', '<button type="button" data-upload onclick="document.querySelector(\'#picker\').hidden=false">Ajouter un fichier</button><iframe id="picker" src="https://docs.google.com/picker" hidden></iframe><div id="attached"></div>')}
      <button type="submit">Envoyer</button></form>
      <script>addEventListener('message', event => { document.querySelector('#attached').textContent = event.data.name; document.querySelector('[role=listitem]').dataset.fileName = event.data.name })</script></html>` })
    return request.abort()
  })
  const result = await prepareLocalForm(page, { url }, { fields:[] }, { pdfDirectory:folder, documents:{ charte:{ name:'Charte signée.pdf', file:pdf } } })
  assert.equal(result.status, 'ready')
  assert.equal(await page.$eval('#attached', element => element.textContent), 'charte.pdf')
})

test('dépôt : une question qui n’accepte que les images reçoit l’image, jamais le PDF', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'local-image-'))
  t.after(() => rm(folder, { recursive:true, force:true }))
  const pdf = join(folder, 'passeport.pdf'), png = join(folder, 'passeport.png')
  await writeFile(pdf, '%PDF-1.4')
  await writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  page.on('request', request => {
    if (request.method() === 'POST') return request.abort()
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body:`
      <html><meta charset="utf-8"><h1>Dépôt</h1><form action="./formResponse">
      ${item('Copie du passeport', '<div>Importez 1 fichier compatible : image. Taille maximale : 10 Mo.</div><input type="file" id="photo">')}
      ${item('Passeport en PDF', '<div>Importez 1 fichier compatible : PDF.</div><input type="file" id="scan">')}
      <button type="submit">Envoyer</button></form></html>` })
    return request.abort()
  })
  const logs = []
  const result = await prepareLocalForm(page, { url }, { fields:[] }, { pdfDirectory:folder, onLog:(kind, text) => logs.push(text),
    documents:{ passeport:{ name:'passeport.pdf', file:pdf } }, images:{ passeport:{ name:'passeport.png', file:png } } })
  assert.equal(result.status, 'ready')
  assert.equal(await page.$eval('#photo', input => input.files[0]?.name), 'passeport.png')
  assert.equal(await page.$eval('#scan', input => input.files[0]?.name), 'passeport.pdf')
  assert.ok(logs.includes('Formats lus pour « Copie du passeport » : image'), logs.join('\n'))

  // Sans la version image, la case reste vide et l'app dit laquelle ajouter.
  const asked = []
  await page.goto(url)
  await prepareLocalForm(page, { url }, { fields:[] }, { pdfDirectory:folder, onLog:(kind, text) => logs.push(text),
    documents:{ passeport:{ name:'passeport.pdf', file:pdf } }, ask:async questions => { asked.push(...questions) } })
  assert.equal(await page.$eval('#photo', input => input.files.length), 0)
  assert.ok(logs.some(text => text.includes('demande une image (PNG ou JPG) pour « Passeport »')), logs.join('\n'))
  assert.match(asked.find(question => question.label === 'Copie du passeport')?.description ?? '', /ajoute cette version/)
})

test('sélecteur Google : chaque PDF va dans le sélecteur affiché, jamais dans celui fermé d’une autre question ni dans un champ dossier', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'local-picker-deux-'))
  t.after(() => rm(folder, { recursive:true, force:true }))
  const charte = join(folder, 'charte.pdf'), honneur = join(folder, 'honneur.pdf')
  await writeFile(charte, '%PDF-1.4')
  await writeFile(honneur, '%PDF-1.4')
  const browser = await puppeteer.launch({ channel:'chrome', headless:true, args:['--disable-background-networking'] })
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setRequestInterception(true)
  const upload = q => `<div role="listitem" id="${q}"><div role="heading">${q === 'q1' ? 'Charte signée' : 'Engagement sur l’honneur'} *</div>
    <button type="button" data-upload onclick="document.querySelector('#p${q}').hidden=false">Ajouter un fichier</button>
    <iframe id="p${q}" src="https://docs.google.com/picker?q=${q}" hidden></iframe><div class="attached"></div></div>`
  page.on('request', request => {
    if (request.method() === 'POST') return request.abort()
    const q = new URL(request.url()).searchParams.get('q')
    if (request.url().startsWith('https://docs.google.com/picker')) return request.respond({ contentType:'text/html', body:
      `<input type="file" webkitdirectory><input type="file" onchange="parent.postMessage({ q:'${q}', name:this.files[0].name }, '*')">` })
    if (request.url() === url) return request.respond({ contentType:'text/html; charset=utf-8', body:`
      <html><meta charset="utf-8"><h1>Dépôt</h1><form action="./formResponse">${upload('q1')}${upload('q2')}<button type="submit">Envoyer</button></form>
      <script>addEventListener('message', event => { const item = document.getElementById(event.data.q); item.dataset.fileName = event.data.name;
        item.querySelector('.attached').textContent = event.data.name; document.querySelectorAll('iframe').forEach(frame => frame.hidden = true) })</script></html>` })
    return request.abort()
  })
  const result = await prepareLocalForm(page, { url }, { fields:[] }, { pdfDirectory:folder,
    documents:{ charte:{ name:'Charte signée.pdf', file:charte }, honneur:{ name:'Engagement.pdf', file:honneur } } })
  assert.equal(result.status, 'ready')
  assert.deepEqual(await page.$$eval('.attached', list => list.map(element => element.textContent)), ['charte.pdf', 'honneur.pdf'])
})

test('mode Assisté : question à rang sans destination enregistrée reçoit une suggestion, jamais appliquée seule', async t => {
  const { page, stats } = await localPage(t, `${item('Premier choix', radios(['France', 'Maroc', 'Italie']))}<button type="submit">Envoyer</button>`)
  const asked = []
  let payload
  const profile = { destinations:['Espagne'], regions:['asie-est', 'amerique-nord'], fields:[{ labels:['Téléphone'], value:'+212612345678' }] }
  const result = await prepareLocalForm(page, { url }, profile, { ai:{ mode:'assisted', suggest:async input => {
    payload = input
    return decisions(['Premier choix', { action:'propose', optionIds:['o1'], sources:[] }])(input)
  } }, ask:answerEach(question => { asked.push(question); return question.suggestedAnswer }) })
  assert.deepEqual(payload.destinations, ['Espagne'])
  assert.deepEqual(payload.regions, ['Asie de l’Est', 'Amérique du Nord'])
  assert.deepEqual(payload.fields, [{ id:'f0', label:'Téléphone', value:'+212612345678' }])
  assert.deepEqual(asked.map(question => [question.label, question.suggestedAnswer]), [['Premier choix', 'Maroc']])
  assert.deepEqual(result.answers, [{ label:'Premier choix', value:'Maroc' }])
  assert.equal(stats.posts, 0)
})

for (const [mode, name] of [['assisted', 'Assisté'], ['auto', 'IA']]) {
  test(`mode ${name} : le repli régional choisit deux pays différents pour deux rangs`, async t => {
    const { page, stats } = await localPage(t, `
      ${item('Premier choix', radios(['Maroc', 'Germany', 'France']))}
      ${item('Deuxième choix', radios(['DE – Allemagne', 'France']))}
      <button type="submit">Envoyer</button>`)
    const profile = { destinations:['Espagne'], regions:['europe-ouest'] }
    const expected = [{ label:'Premier choix', value:'Germany' }, { label:'Deuxième choix', value:'France' }]
    const asked = []
    const result = await prepareLocalForm(page, { url }, profile, { ai:{ mode }, ask:questions => asked.push(...questions) })
    const selected = await page.$$eval('[role=radio][aria-checked=true]', options => options.map(option => option.dataset.value))
    assert.equal(result.status, 'ready')
    // Le classement est rempli sans carte, même en Assisté : attendre une validation ferait perdre le rang.
    assert.deepEqual(asked, [])
    assert.deepEqual(result.answers, expected)
    assert.deepEqual(selected, expected.map(({ value }) => value))
    assert.equal(stats.posts, 0)
  })
}

test('mode Assisté : un consentement reçoit une suggestion mais n’est jamais appliqué sans validation', async t => {
  const label = 'Je certifie l’exactitude des informations'
  const { page } = await localPage(t, `${item(label, toggle('Oui'))}<button type="submit">Envoyer</button>`)
  const asked = []
  await prepareLocalForm(page, { url }, { fields:[{ labels:['Engagement'], value:'Oui' }] }, { ai:{ mode:'assisted', suggest:decisions([label, { action:'choice', optionIds:['o0'], sources:['f0'] }]) },
    ask:async (questions, apply) => {
      assert.equal(await page.$eval('[role=checkbox]', element => element.getAttribute('aria-checked')), 'false')
      for (const question of questions) { asked.push(question.suggestedAnswer); await apply(question, question.suggestedAnswer) }
    } })
  assert.deepEqual(asked, [['Oui']])
  assert.equal(await page.$eval('[role=checkbox]', element => element.getAttribute('aria-checked')), 'true')
})

test('erreur de validation Google : l’IA propose le bon format, l’utilisateur valide, puis Suivant s’ouvre', async t => {
  const { page } = await localPage(t, `
    <section id="one">${item('Téléphone (format 06XXXXXXXX)', '<input id="tel" required oninput="this.removeAttribute(&quot;aria-invalid&quot;)"><p role="alert" id="err" hidden>Format attendu : 06XXXXXXXX</p>')}
      <div role="button" jsname="OCpkoe" onclick="if (/^06[0-9]{8}$/.test(document.querySelector('#tel').value)) { document.querySelector('#one').hidden = true; document.querySelector('#two').hidden = false } else { document.querySelector('#err').hidden = false; document.querySelector('#tel').setAttribute('aria-invalid', 'true') }">Suivant</div></section>
    <section id="two" hidden><h2>Fin</h2>${item('Remarque', '<input required>')}<div role="button" jsname="M2UYVd">Envoyer</div></section>`)
  const asked = []
  const calls = []
  const result = await prepareLocalForm(page, { url }, { fields:[{ labels:['Remarque'], value:'RAS' }, { labels:['Téléphone'], value:'+212612345678' }] }, { ai:{ mode:'assisted', suggest:async input => {
    calls.push(input)
    return input.questions[0].error ? decisions(['Téléphone (format 06XXXXXXXX)', { action:'propose', text:'0612345678' }])(input) : new Map()
  } }, ask:answerEach(question => { asked.push(question); return question.suggestedAnswer }) })
  assert.equal(result.status, 'ready')
  const repair = calls.find(call => call.questions[0].error)
  assert.equal(repair.questions[0].error, 'Format attendu : 06XXXXXXXX')
  assert.equal(repair.questions[0].current, '+212612345678')
  assert.deepEqual(asked.map(question => question.suggestedAnswer), ['0612345678'])
  assert.match(asked[0].description, /Format attendu : 06XXXXXXXX/)
  assert.equal(await page.$eval('#tel', input => input.value), '0612345678')
  assert.deepEqual(result.answers.slice(0, 1), [{ label:'Téléphone (format 06XXXXXXXX)', value:'0612345678' }])
})

test('erreur de validation Google sans IA : l’erreur d’origine est conservée', async t => {
  const { page } = await localPage(t, `<section id="one">${item('Téléphone', '<input id="tel" required><p role="alert">Format attendu</p>')}
    <div role="button" jsname="OCpkoe">Suivant</div></section>`)
  await assert.rejects(prepareLocalForm(page, { url }, { fields:[{ labels:['Téléphone'], value:'+212612345678' }] }, { ai:{ mode:'off', suggest:() => assert.fail('Mode manuel') }, ask:() => assert.fail('Pas de question') }), /section suivante ne s’est pas ouverte/)
})
