import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanLabel, engagementOption, findProfileField, formatAnswer, fullNameOrder } from '../label-match.js'

const f = (...labels) => ({ labels, value: labels[0] })
const q = label => ({ label })

test('cleanLabel : retire parenthèses, politesse et format', () => {
  assert.equal(cleanLabel('Veuillez indiquer votre nom'), 'nom')
  assert.equal(cleanLabel('Quel est votre nom complet ?'), 'nom complet')
  assert.equal(cleanLabel('Prénom (en majuscules)'), 'prenom')
  assert.equal(cleanLabel('Nom en majuscules'), 'nom')
  assert.equal(cleanLabel('Téléphone [WhatsApp]'), 'telephone')
})

test('findProfileField : exact, nettoyé, puis comparaison par mots', () => {
  const nom = f('Nom'), tel = f('Téléphone'), mail = f('Email')
  const fields = [nom, tel, mail]
  assert.equal(findProfileField(q('Téléphone'), fields), tel)
  assert.equal(findProfileField(q('Veuillez indiquer votre nom'), fields), nom)
  assert.equal(findProfileField(q('Nom de famille'), fields), nom)
  assert.equal(findProfileField(q('Téléphone (WhatsApp)'), fields), tel)
  assert.equal(findProfileField(q('Ville'), fields), null)
})

test('findProfileField : exclusions et ambiguïté donnent null', () => {
  const nom = f('Nom'), tel = f('Téléphone')
  assert.equal(findProfileField(q('Nom du père'), [nom]), null)
  assert.equal(findProfileField(q('Téléphone du contact d’urgence'), [tel]), null)
  assert.equal(findProfileField(q('Nom du père'), [nom, f('Nom du père')]).labels[0], 'Nom du père')
  assert.equal(findProfileField(q('Nom et prénom'), [nom, f('Prénom')]), null)
})

test('les précisions entre parenthèses ne masquent pas un contact d’urgence ou un échange passé', () => {
  assert.equal(findProfileField(q('Nom et prénom du contact d’urgence'), [f('Nom et prénom')]), null)
  assert.equal(findProfileField(q('Nom et prénom (contact d’urgence)'), [f('Nom et prénom')]), null)
  assert.equal(findProfileField(q('Pays (déjà visité)'), [f('Pays')]), null)
})

test('formatAnswer : majuscules, minuscules et +212', () => {
  assert.equal(formatAnswer({ label: 'Nom (en MAJUSCULES)' }, 'Alami'), 'ALAMI')
  assert.equal(formatAnswer({ label: 'Prénom', description: 'Écrire en minuscules' }, 'Omar'), 'omar')
  assert.equal(formatAnswer({ label: 'Capital letters only' }, 'ali'), 'ALI')
  assert.equal(formatAnswer({ label: 'Téléphone +212' }, '06 12 34 56 78'), '+212612345678')
  assert.equal(formatAnswer({ label: 'Téléphone' }, '06 12 34 56 78'), '06 12 34 56 78')
  assert.equal(formatAnswer({ label: 'Nom' }, 5), 5)
})

test('un mot en plus inconnu empêche le rapprochement par mots', () => {
  const fields = [{ labels:['Nom'], value:'Alaoui' }]
  assert.equal(findProfileField({ label:'Nom du projet' }, fields), null)
  assert.equal(findProfileField({ label:'Autre nom' }, fields), null)
  assert.equal(findProfileField({ label:'Nom de famille' }, fields), fields[0])
})

test('les synonymes complètent les libellés des fiches existantes', () => {
  const cases = [
    [f('Nom'), ['Surname', 'Family name']],
    [f('Prénom'), ['Firstname', 'Given name']],
    [f('Numéro de téléphone'), ['Tel', 'Tél', 'N° de tél', 'Numéro de tél', 'GSM', 'Portable', 'Mobile', 'Phone', 'Phone number',
      'WhatsApp', 'Numéro WhatsApp', 'Numéro (+212)', 'numéro +212', 'GSM number']],
    [f('Adresse e-mail'), ['E-mail', 'Mail', 'Adresse mail', 'Gmail', 'Adresse Gmail', 'Courriel', 'Adresse électronique', 'Email address', 'Gmail address']],
    [f('Vous êtes'), ['Statut', 'Membre']],
    [f('Numéro étudiant', 'Matricule'), ['N° étudiant', 'ID étudiant', 'Student ID', 'N° de matricule']],
    [f('Numéro de CIN'), ['CNI', 'N° CNI', 'Carte nationale', 'Numéro de carte nationale', 'Carte d’identité nationale', 'National ID', 'ID card number']]
  ]
  const fields = cases.map(([field]) => field)
  for (const [field, labels] of cases) {
    for (const label of labels) assert.equal(findProfileField(q(label), fields), field, label)
  }
  const explicit = f('Mail')
  assert.equal(findProfileField(q('Mail'), [...fields, explicit]), explicit)
  assert.equal(findProfileField(q('Mail'), [...fields, f('Mail (professionnel)')]), null)
  for (const label of ['Numéro', 'CNE', 'Code Massar', 'Apogée', 'Code', 'ID', 'Contact',
    'Téléphone d’un parent', 'WhatsApp (urgence)', 'Email du responsable', 'Mail (responsable)', 'Nom du père']) {
    assert.equal(findProfileField(q(label), fields), null, label)
  }
})

test('le nom complet suit l’ordre indiqué malgré la ponctuation et la casse', () => {
  for (const label of ['Nom Prénom', 'NOM ET PRENOM', 'Nom et prénom (en majuscules)', 'Noms & Prénoms',
    'Nom / Prénom', 'Nom - Prénom', 'Nom, Prénom']) {
    assert.deepEqual(fullNameOrder(label), ['nom', 'prenom'], label)
  }
  for (const label of ['Prénom Nom', 'Prénoms et Noms', 'Nom complet', 'Full name', 'Name', 'Name and surname']) {
    assert.deepEqual(fullNameOrder(label), ['prenom', 'nom'], label)
  }
  assert.equal(fullNameOrder('Nom du père'), undefined)
  assert.equal(fullNameOrder('Nom et prénom du contact d’urgence'), undefined)
})

test('ville de résidence : champ à part, distinct du comité local et d’un tiers', () => {
  const committee = { labels: ['Comité local', 'Comité local (ville)', 'Ville', 'Association'], value: 'Rabat' }
  const residence = { labels: ['Ville de résidence', 'Lieu de résidence', 'Ville d’habitation', 'Ville actuelle', 'City of residence'], value: 'Salé' }
  const match = label => findProfileField({ label }, [committee, residence])?.value ?? null
  for (const label of ['Ville de résidence', 'Quelle est votre ville de résidence ?', 'Lieu de résidence']) assert.equal(match(label), 'Salé', label)
  for (const label of ['Ville', 'Comité local (ville)']) assert.equal(match(label), 'Rabat', label)
  for (const label of ['Ville de résidence du contact d’urgence', 'Ville de naissance']) assert.equal(match(label), null, label)
})

test('date de naissance : aliases reconnus, lieu et ville de naissance jamais confondus', () => {
  const birth = { labels: ['Date de naissance', 'Né(e) le', 'Date of birth', 'Birth date', 'DOB'], value: '2000-03-14' }
  const city = { labels: ['Ville de résidence', 'Lieu de résidence'], value: 'Salé' }
  const match = label => findProfileField({ label }, [birth, city])?.value ?? null
  for (const label of ['Date de naissance', 'Date de naissance (JJ/MM/AAAA)', 'Né(e) le', 'Date of birth', 'Birth date', 'DOB']) assert.equal(match(label), '2000-03-14', label)
  for (const label of ['Lieu de naissance', 'Ville de naissance', 'Date de naissance du contact d’urgence']) assert.equal(match(label), null, label)
})

test('engagement : une seule option « J’accepte… » suffit, une autre case ne l’est pas', () => {
  const engagement = { labels: ['Engagement', 'Charte'], value: 'J’accepte les chartes et engagements des formulaires d’échange' }
  for (const label of ['Engagement', 'Charte']) assert.equal(findProfileField({ label }, [engagement])?.value, engagement.value, label)
  assert.equal(findProfileField({ label: 'Engagement sur l’honneur' }, [engagement]), null)
  assert.equal(engagementOption('J’accepte la charte des échanges'), true)
  assert.equal(engagementOption('Je m’engage à respecter les règles'), false)
  assert.equal(engagementOption('Je refuse la charte'), false)
})
