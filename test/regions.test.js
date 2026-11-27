import test from 'node:test'
import assert from 'node:assert/strict'
import { countryKey, normalizeRegions, regionOf, regions } from '../regions.js'

test('régions : chaque région contient des pays et chaque pays appartient à une seule région', () => {
  assert.ok(regions.length > 0)
  const regionByCountry = new Map()
  for (const { id, countries } of regions) {
    assert.ok(countries.length > 0, id)
    for (const country of countries) {
      const code = countryKey(country)
      assert.ok(code, country)
      if (regionByCountry.has(code)) assert.equal(regionByCountry.get(code), id, country)
      regionByCountry.set(code, id)
    }
  }
})

test('régions : les libellés codés et les alias français et anglais donnent la même région', () => {
  for (const [country, id] of [
    ['MA – Maroc', 'afrique-nord'],
    ['Ivory Coast', 'afrique-ouest'], ["Côte d'Ivoire", 'afrique-ouest'],
    ['Tchéquie', 'europe-est'], ['Czech Republic', 'europe-est'],
    ['États-Unis', 'amerique-nord'], ['USA', 'amerique-nord'],
    ['Espagne', 'europe-sud']
  ]) assert.equal(regionOf(country), id, country)
})

test('régions : la normalisation conserve les cinq premiers identifiants valides et distincts', () => {
  assert.deepEqual(normalizeRegions([
    'europe-ouest', 'inconnue', 'europe-ouest', 'afrique-nord', 'europe-sud',
    'asie-est', 'amerique-nord', 'oceanie'
  ]), ['europe-ouest', 'afrique-nord', 'europe-sud', 'asie-est', 'amerique-nord'])
})
