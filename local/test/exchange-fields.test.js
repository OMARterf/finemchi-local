import test from 'node:test'
import assert from 'node:assert/strict'
import { matchExchangeField } from '../exchange-fields.js'

const field = (labels, value) => [{ labels, value }]
const choice = (label, options) => ({ label, kind:'choice', options })
const text = label => ({ label, kind:'text', options:[] })

test('champs d’échange : nettoie les intitulés et rapproche les choix préfixés sans lever une ambiguïté', () => {
  assert.equal(matchExchangeField(text('Veuillez indiquer votre comité local (ville)'), field(['Comité local'], 'Casablanca')), 'Casablanca')
  assert.equal(matchExchangeField(text('Année d’études (2025-2026)'), field(['Année d’études'], '4A')), '4A')
  assert.equal(matchExchangeField(text('Type de programme (tout choix)'), field(['Type de programme'], 'SCOPE')), 'SCOPE')
  const fields = field(['Université (d’origine)'], 'FMPR')
  assert.equal(matchExchangeField(choice('Faculté (sigle)', ['MA – FMPR']), fields), 'MA – FMPR')
  assert.equal(matchExchangeField(choice('Faculté (sigle)', ['FMPR', 'MA – FMPR']), fields), null)
})

test('comité local : distingue ville, association et choix combiné', () => {
  const fields = field(['Comité local'], 'Medcine Casa')
  assert.equal(matchExchangeField(text('Ville'), fields), 'Casablanca')
  assert.equal(matchExchangeField(text('Association'), fields), "Medec'In-Casa")
  assert.equal(matchExchangeField(text('Comité local'), fields), "Medec'In-Casa")
  assert.equal(matchExchangeField(choice('Comité local', ['Rabat - Med’Ociation', "Casablanca - Medec'In-Casa"]), fields), "Casablanca - Medec'In-Casa")
  assert.equal(matchExchangeField(choice('Comité local', ['Casablanca', 'Rabat']), fields), 'Casablanca')
  assert.equal(matchExchangeField(choice('Comité local', ['Casablanca', "Medec'In-Casa"]), fields), null)
  assert.equal(matchExchangeField(choice('Comité local (ville)', ['Casablanca', 'Rabat']), fields), 'Casablanca')
  assert.equal(matchExchangeField(text('Comité locale (ville)'), fields), 'Casablanca')
  assert.equal(matchExchangeField(text('Ville de destination'), fields), undefined)
  assert.equal(matchExchangeField(text('Association partenaire'), fields), undefined)
})

test('comité local : priorité aux libellés explicites et arrêt si inconnu ou ambigu', () => {
  const fields = [
    { labels:['Ville'], value:'Rabat' },
    { labels:['Association'], value:'Medcine Casa' }
  ]
  assert.equal(matchExchangeField(text('Ville'), fields), 'Rabat')
  assert.equal(matchExchangeField(text('Association'), fields), "Medec'In-Casa")
  assert.equal(matchExchangeField(text('Association'), [
    { labels:['Comité local'], value:'Rabat' }, { labels:['Association'], value:'Medcine Casa' }
  ]), "Medec'In-Casa")
  assert.equal(matchExchangeField(text('Comité local'), field(['Comité local'], 'FEMM')), null)
  assert.equal(matchExchangeField(choice('Association', ["Medec'In-Casa", "Medec'In-Casa"]), field(['Association'], 'Casablanca')), null)
  assert.equal(matchExchangeField(text('Ville'), [
    { labels:['Ville'], value:'Rabat' }, { labels:['Ville'], value:'Casablanca' }
  ]), null)
})

test('faculté : valeur saisie conservée et campus UM6SS demandé si ambigu', () => {
  assert.equal(matchExchangeField(text('Université'), field(['Université'], 'Faculté hors liste')), 'Faculté hors liste')
  assert.equal(matchExchangeField(choice('Faculté', ['FMPC', 'FMPR']), field(['Université'], 'FMPR')), 'FMPR')
  assert.equal(matchExchangeField(choice('Université', ['UM6SS (Casablanca)', 'UM6SS (Rabat)']), field(['Université'], 'UM6SS')), null)
  assert.equal(matchExchangeField(choice('Université', ['UM6SS (Casablanca)', 'UM6SS (Rabat)']), field(['Université'], 'UM6SS (Rabat)')), 'UM6SS (Rabat)')
  assert.equal(matchExchangeField(choice('Faculté', ['FMPR', 'FMPR']), field(['Faculté'], 'FMPR')), null)
  assert.equal(matchExchangeField(text('Université d’accueil'), field(['Université'], 'FMPR')), undefined)
})

test('année d’études : variantes médicales et doublons de première année', () => {
  const fields = field(['Année universitaire'], '2A')
  assert.equal(matchExchangeField(choice('Année d’étude 25/26', ['1ère année Médecine Générale', '2ème année Médecine Générale', '7ème année Médecine Générale et plus']), fields), '2ème année Médecine Générale')
  assert.equal(matchExchangeField(choice('Année d’études', ['7ème année Médecine Générale et plus']), field(['Année d’études'], '7A')), '7ème année Médecine Générale et plus')
  assert.equal(matchExchangeField(choice('Année d’études', ['Première année de médecine générale', 'Deuxième année de médecine générale']), fields), 'Deuxième année de médecine générale')
  assert.equal(matchExchangeField(choice('Année d’études', ['1A', '1ère année Médecine Générale']), field(['Année d’études'], '1A')), null)
  assert.equal(matchExchangeField(text('Année universitaire'), fields), null)
  assert.equal(matchExchangeField(text('Année universitaire'), field(['Année universitaire'], '2025–2026')), '2025–2026')
})

test('année d’études : formes courtes, ordinaux, suffixe d’année et anglais', () => {
  const fields = field(['Année universitaire'], '3A')
  assert.equal(matchExchangeField(choice('Année d’études', ['1', '2', '3', '4']), fields), '3')
  assert.equal(matchExchangeField(choice('Année d’études', ['1er', '2e', '3e', '4e']), fields), '3e')
  assert.equal(matchExchangeField(choice('Année d’études', ['1re', '3e année de médecine']), fields), '3e année de médecine')
  assert.equal(matchExchangeField(choice('Année d’études', ['2ème année (2025-2026)', '3ème année (2025-2026)']), fields), '3ème année (2025-2026)')
  assert.equal(matchExchangeField(choice('Année d’études', ['1st year', '2nd year', '3rd year']), fields), '3rd year')
  assert.equal(matchExchangeField(choice('Année d’études', ['Year 1', 'Year 3']), fields), 'Year 3')
  assert.equal(matchExchangeField(choice('Année d’études', ['First year', 'Second year', 'Third year']), fields), 'Third year')
  assert.equal(matchExchangeField(choice('Année d’études', ['1ere année', '1re année']), field(['Année universitaire'], '1')), null)
})

test('programme : SCORE seul et SCORE avec SCOPE restent distincts', () => {
  const options = ['SCOPE', 'SCORE (GAP inclus)', 'SCORE (GAP inclut) et SCOPE']
  assert.equal(matchExchangeField(choice('Type de programme', options), field(['Type de programme'], 'SCORE (GAP inclut)')), 'SCORE (GAP inclus)')
  assert.equal(matchExchangeField(choice('Type de programme(s) auquel(s) vous souhaitez participer', options), field(['Type de programme'], 'SCORE et SCOPE')), 'SCORE (GAP inclut) et SCOPE')
  assert.equal(matchExchangeField(choice('Type de programmes auxquels vous souhaitez participer', options), field(['Type de programme'], 'SCOPE')), 'SCOPE')
  assert.equal(matchExchangeField(choice('Type de programme', options), field(['Type de programme'], 'GAP')), null)
  assert.equal(matchExchangeField(choice('Type de programme', ['SCOPE', 'SCOPE']), field(['Type de programme'], 'SCOPE')), null)
  assert.equal(matchExchangeField(text('Programme de destination'), field(['Type de programme'], 'SCOPE')), undefined)
})

test('les variantes du comité et de la faculté reconnaissent un choix unique', () => {
  const committee = field(['Comité local'], 'Medcine Casa')
  for (const label of ['Comité', 'Local committee', 'LC']) {
    assert.equal(matchExchangeField(choice(label, ['Casablanca', 'Rabat']), committee), 'Casablanca', label)
    assert.equal(matchExchangeField(choice(label, ['Casablanca', "Medec'In-Casa"]), committee), null, label)
  }

  const faculty = field(['Faculté'], 'FMPR')
  const option = 'Faculté de Médecine et de Pharmacie de Rabat (FMPR)'
  for (const label of ['Établissement', 'Faculty', 'University', 'Faculté / Université']) {
    assert.equal(matchExchangeField(choice(label, [option, 'FMPC']), faculty), option, label)
  }
  assert.equal(matchExchangeField(choice('Faculté', ['FMPR - Rabat']), faculty), 'FMPR - Rabat')
  assert.equal(matchExchangeField(choice('Faculté', ['FMPR - Rabat', option]), faculty), null)
  assert.equal(matchExchangeField(choice('Faculté', ['Autre faculté (FMPR2)']), faculty), null)
})

test('les variantes de l’année et du programme réutilisent les valeurs existantes', () => {
  const year = field(['Année universitaire'], '2A')
  for (const label of ['Niveau d’étude', 'Niveau d’études', 'Année de médecine', 'Year of study', 'Study year',
    'En quelle année êtes-vous ?', 'Année']) {
    assert.equal(matchExchangeField(choice(label, ['Première année', 'Deuxième année']), year), 'Deuxième année', label)
  }
  assert.equal(matchExchangeField(text('Année'), year), null)
  assert.equal(matchExchangeField(text('Année de médecine'), year), '2A')

  const program = field(['Type de programme'], 'SCORE')
  for (const label of ['Type d’échange', 'Exchange program', 'Exchange programme']) {
    assert.equal(matchExchangeField(choice(label, ['SCOPE', 'SCORE (GAP inclus)']), program), 'SCORE (GAP inclus)', label)
  }
})

test('le niveau d’anglais reconnaît les codes CECR placés en tête du choix', () => {
  const fields = field(['Niveau d’anglais'], 'B2')
  const option = 'B2 - Intermédiaire avancé'
  for (const label of ['Anglais', 'Level of English', 'English proficiency', 'Niveau de langue anglaise', 'English level']) {
    assert.equal(matchExchangeField(choice(label, ['B1', option]), fields), option, label)
    assert.equal(matchExchangeField(text(label), fields), 'B2', label)
  }
  assert.equal(matchExchangeField(choice('Anglais', ['Débutant', 'Intermédiaire', 'Avancé']), fields), null)
  assert.equal(matchExchangeField(choice('Anglais', ['B2', option]), fields), null)
  assert.equal(matchExchangeField(text('Anglais (du père)'), fields), undefined)
})
