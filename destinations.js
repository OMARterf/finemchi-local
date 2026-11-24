import { normalize } from './text.js'

// Régions ONU M49, avec TW en Asie et XK en Europe. Amérique centrale et Caraïbes sont rattachées au Nord.
const regions = {
  Afrique: 'DZ EG EH LY MA SD TN BI KM DJ ER ET TF KE MG MW MU YT MZ RE RW SC SO SS UG TZ ZM ZW IO AO CM CF TD CG CD GQ GA ST BW SZ LS NA ZA BJ BF CV CI GM GH GN GW LR ML MR NE NG SH SN SL TG',
  'Europe de l’Est': 'BY BG CZ HU PL MD RO RU SK UA',
  'Europe de l’Ouest': 'AX DK EE FO FI GG IS IE IM JE LV LT NO SJ SE GB AL AD BA HR GI GR VA IT MT ME MK PT SM RS SI ES AT BE FR DE LI LU MC NL CH XK',
  Asie: 'KZ KG TJ TM UZ CN HK MO KP JP MN KR TW BN KH ID LA MY MM PH SG TH TL VN AF BD BT IN IR MV NP PK LK AM AZ BH CY GE IQ IL JO KW LB OM QA SA PS SY TR AE YE',
  'Amérique du Nord': 'AI AG AW BS BB BQ VG KY CU CW DM DO GD GP HT JM MQ MS PR BL KN LC MF VC SX TT TC VI BZ CR SV GT HN MX NI PA BM CA GL PM US',
  'Amérique du Sud': 'AR BO BV BR CL CO EC FK GF GY PY PE GS SR UY VE',
  Océanie: 'AU CX CC HM NZ NF FJ NC PG SB VU GU KI MH FM NR MP PW UM AS CK PF NU PN WS TK TO TV WF',
  Antarctique: 'AQ'
}

export const continents = Object.keys(regions)
const french = new Intl.DisplayNames(['fr'], { type: 'region' })
export const countryName = code => french.of(code)
const english = new Intl.DisplayNames(['en'], { type: 'region' })
const countryNames = new Map()
const continentByCode = new Map()
for (const [continent, codes] of Object.entries(regions)) {
  for (const code of codes.split(' ')) {
    continentByCode.set(code, continent)
    for (const name of [code, french.of(code), english.of(code)]) countryNames.set(normalize(name), code)
  }
}
for (const [name, code] of Object.entries({
  usa: 'US', uk: 'GB', 'grande bretagne': 'GB', uae: 'AE', 'coree du sud': 'KR',
  tchequie: 'CZ', 'republique tcheque': 'CZ', 'ivory coast': 'CI', turquie: 'TR', russie: 'RU', rdc: 'CD'
})) countryNames.set(name, code)

export function countryCode(name) {
  const country = name.replace(/\s*\([1-9]\d*\s+(?:places?|spots?)\)\s*$/i, '')
  const direct = countryNames.get(normalize(country))
  if (direct) return direct
  const prefixed = country.match(/^\s*([A-Z]{2})\s*[-–—:]\s*(.+)$/)
  if (prefixed && countryNames.get(normalize(prefixed[2])) === prefixed[1]) return prefixed[1]
}

const destinationLabels = new Set([
  'pays', 'destination', 'choix du pays', 'choix de pays', 'pays de destination', 'pays souhaite',
  'pays de stage', 'pays du stage', 'pays d accueil', 'destination souhaitee', 'choix de destination', 'destination de stage',
  'quel pays choisis tu', 'dans quel pays souhaites tu faire ton stage',
  'country', 'destination country', 'preferred country', 'host country', 'country of choice'
])

export function isDestinationLabel(label) {
  const text = normalize(label).replace(/ (?:choix unique|liste deroulante|texte libre)$/, '')
  return destinationLabels.has(text) || /^(?:quel pays (?:souhaitez vous|souhaites tu|voulez vous|veux tu) choisir|choisissez (?:votre|le) pays de (?:stage|destination))$/.test(text)
}

export function findContinent(name) {
  const label = normalize(name)
  const expected = label === 'europe de l este' ? 'europe de l est' : label
  return continents.find(continent => normalize(continent) === expected)
}

export function parseContinents(text) {
  if (text === null || normalize(text) === 'passer') return []
  const entries = text.split(/[,;>\n]+/).map(entry => entry.trim()).filter(Boolean)
  if (!entries.length) throw Error('Indique au moins une zone de la liste ou écris « passer ».')
  const result = new Set()
  for (const entry of entries) {
    if (normalize(entry) === 'europe') throw Error('Pour l’Europe, choisis « Europe de l’Est » ou « Europe de l’Ouest ».')
    const value = /^\d+$/.test(entry) ? continents[Number(entry) - 1] : findContinent(entry)
    if (!value) throw Error('Je ne reconnais pas « ' + entry + ' ». Utilise un nom ou un numéro de la liste.')
    if (result.has(value)) throw Error('Tu as indiqué « ' + value + ' » deux fois. Garde chaque zone une seule fois dans ta réponse.')
    result.add(value)
  }
  return [...result]
}

export function validateDestination(destination) {
  if (!destination || typeof destination !== 'object' || Array.isArray(destination)) throw Error('Classement de destination invalide.')
  for (const [key, values] of Object.entries(destination)) {
    if (key === 'confirmed' && typeof values === 'boolean') continue
    const valid = key === 'continents' || key === 'continentDraft'
      ? c => continents.includes(c) || (key === 'continents' && c === 'Europe')
      : code => continentByCode.has(code)
    if (!['countries', 'continents', 'draft', 'continentDraft'].includes(key) || !Array.isArray(values) || !values.every(valid)) {
      throw Error('Vérifier le classement de destination dans la fiche.')
    }
  }
}

export function chooseDestination(question, { countries, continents }, decoded = []) {
  if (question.kind === 'text') return countries.length ? french.of(countries[0]) : null
  const candidates = question.options.map((option, i) => ({ option, code: countryCode(option) ?? decoded[i] }))
    .filter(c => c.code && !/^(?:autre|other|aucun|aucune place|none|choisir|choose|selectionner)$|\b(?:0 places?|0 spots?|complet|indisponible|unavailable|sold out)\b/.test(normalize(c.option)))
  for (const code of countries) {
    const match = candidates.find(c => c.code === code)
    if (match) return match.option
  }
  for (const continent of continents) {
    const match = candidates.find(c => {
      const region = continentByCode.get(c.code)
      return region === continent || (continent === 'Europe' && region?.startsWith('Europe de '))
    })
    if (match) return match.option
  }
  return candidates[0]?.option ?? null
}
