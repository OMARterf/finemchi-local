import { normalizeLabel } from './label-match.js'

// Découpage géographique adapté aux 18 régions proposées aux étudiants.
const regionCodes = [
  ['europe-ouest', 'Europe de l’Ouest', 'AT BE CH DE FR LI LU MC NL'],
  ['europe-nord', 'Europe du Nord', 'AX DK EE FI FO GB GG IE IM IS JE LT LV NO SE SJ'],
  ['europe-sud', 'Europe du Sud', 'AD AL BA ES GI GR HR IT ME MK MT PT RS SI SM VA XK'],
  ['europe-est', 'Europe de l’Est', 'BG BY CZ HU MD PL RO RU SK UA'],
  ['afrique-nord', 'Afrique du Nord', 'DZ EG EH LY MA SD TN'],
  ['afrique-ouest', 'Afrique de l’Ouest', 'BF BJ CI CV GH GM GN GW LR ML MR NE NG SH SL SN TG'],
  ['afrique-centrale', 'Afrique centrale', 'AO CD CF CG CM GA GQ ST TD'],
  ['afrique-est', 'Afrique de l’Est', 'BI DJ ER ET IO KE KM MG MU MW MZ RE RW SC SO SS TF TZ UG YT ZM ZW'],
  ['afrique-australe', 'Afrique australe', 'BW LS NA SZ ZA'],
  ['moyen-orient', 'Moyen-Orient', 'AE AM AZ BH CY GE IL IQ IR JO KW LB OM PS QA SA SY TR YE'],
  ['asie-centrale', 'Asie centrale', 'KG KZ TJ TM UZ'],
  ['asie-sud', 'Asie du Sud', 'AF BD BT IN LK MV NP PK'],
  ['asie-est', 'Asie de l’Est', 'CN HK JP KP KR MN MO TW'],
  ['asie-sud-est', 'Asie du Sud-Est', 'BN ID KH LA MM MY PH SG TH TL VN'],
  ['amerique-nord', 'Amérique du Nord', 'BM CA GL MX PM US'],
  ['amerique-centrale-caraibes', 'Amérique centrale et Caraïbes', 'AG AI AW BB BL BQ BS BZ CR CU CW DM DO GD GP GT HN HT JM KN KY LC MF MQ MS NI PA PR SV SX TC TT VC VG VI'],
  ['amerique-sud', 'Amérique du Sud', 'AR BO BR BV CL CO EC FK GF GS GY PE PY SR UY VE'],
  ['oceanie', 'Océanie', 'AS AU CC CK CX FJ FM GU HM KI MH MP NC NF NR NU NZ PF PG PN PW SB TK TO TV UM VU WF WS']
]

const aliases = {
  AE: ['UAE', 'Émirats arabes'],
  BA: ['Bosnie Herzégovine'],
  BN: ['Brunéi', 'Brunei Darussalam'],
  CD: ['RDC', 'DR Congo', 'DRC', 'République démocratique du Congo', 'Democratic Republic of the Congo'],
  CG: ['Congo', 'République du Congo', 'Republic of the Congo'],
  CI: ['Ivory Coast', 'Côte dIvoire'],
  CV: ['Cape Verde'],
  CZ: ['Czech Republic', 'République tchèque', 'Czechia', 'Tchéquie'],
  FM: ['Federated States of Micronesia'],
  GB: ['UK', 'U.K.', 'Great Britain', 'Grande-Bretagne', 'United Kingdom of Great Britain and Northern Ireland'],
  HK: ['Hong Kong SAR', 'Hong Kong SAR China'],
  KR: ['Republic of Korea', 'Korea, South', 'République de Corée'],
  KP: ['DPRK', 'Korea, North', 'Democratic People’s Republic of Korea'],
  LA: ['Lao PDR', 'Lao People’s Democratic Republic'],
  MM: ['Birmanie', 'Burma'],
  MO: ['Macau', 'Macao SAR China'],
  MK: ['Macédoine', 'Macedonia'],
  NL: ['Hollande', 'Holland'],
  PS: ['Palestine', 'Palestinian Territories', 'État de Palestine', 'State of Palestine'],
  RU: ['Fédération de Russie', 'Russian Federation'],
  SZ: ['Swaziland'],
  TL: ['East Timor', 'Timor oriental'],
  TR: ['Turkey', 'Turquie', 'Türkiye'],
  TZ: ['United Republic of Tanzania'],
  US: ['USA', 'U.S.', 'U.S.A.', 'United States of America', 'États-Unis d’Amérique'],
  VA: ['Vatican City', 'Cité du Vatican', 'Holy See', 'Saint-Siège'],
  VN: ['Viet Nam']
}

const displayNames = ['fr', 'en'].map(language => new Intl.DisplayNames([language], { type:'region', fallback:'none' }))
const codeByName = new Map()
const regionByCode = new Map()

export const regions = regionCodes.map(([id, label, codes]) => ({
  id,
  label,
  countries: [...new Set(codes.split(' ').flatMap(code => {
    regionByCode.set(code, id)
    codeByName.set(code, code)
    const names = [...displayNames.map(display => display.of(code)), ...(aliases[code] ?? [])].filter(Boolean)
    for (const name of names) codeByName.set(normalizeLabel(name), code)
    return [code, ...names]
  }))]
}))

export const withoutChoiceCode = value => String(value ?? '').replace(/^\s*[a-z]{2}\s*[-–—:]\s*(?=\p{L})/iu, '')

// « France (bilatéral) », « France - Unilateral », « Bilat. : France » : le type d'échange n'est pas une partie du nom du pays.
const typeTag = /[([]?\s*\b(?:bi|uni)\s*-?\s*lat[\p{L}.]*\s*[)\]]?/giu
export const choiceType = value => ({ bi: 'bilateral', uni: 'unilateral' })[/\b(bi|uni) ?lat/.exec(normalizeLabel(value))?.[1]] ?? null

export const withoutType = value => String(value ?? '').replace(typeTag, ' ').replace(/^[\s\-–—:,]+|[\s\-–—:,]+$/g, '').trim()

export function countryKey(value) {
  const name = withoutChoiceCode(withoutType(value)).split(':')[0].replace(/\*/g, '')
    .replace(/\s*\(\d+\s+(?:places?|spots?)\)\s*$/i, '').replace(/[\s\-–—:,]+$/, '').trim()
  return codeByName.get(name) ?? codeByName.get(normalizeLabel(name))
}

export const regionOf = optionLabel => regionByCode.get(countryKey(optionLabel))

const regionIds = new Set(regions.map(({ id }) => id))

export function normalizeRegions(values) {
  return Array.isArray(values) ? [...new Set(values.filter(id => regionIds.has(id)))].slice(0, 5) : []
}
