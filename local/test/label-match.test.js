import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanLabel, findProfileField, formatAnswer } from '../label-match.js'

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
