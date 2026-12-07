// Situación actual (Iteración D): funciones puras del mapa público por barrio y lectura de la API pública
// con respuestas falsas. El render SSR de NeighborhoodMap está en public-map.test.mjs; el navegador, en
// scripts/situation-public.browser.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  BELOW_THRESHOLD_FILL, NO_CASE_FILL, RAMP, blockOptions, blockQuery, casesText, classStyle, escapeHtml, formatDay, legendEntries,
  REVIEW_NOTE, loadBoundaries, loadNeighborhoodCounts, periodLabel, periodText, rankingEntries, tableRows, tooltipHtml, updatedText, validateBoundaries, validateCounts,
} from '../src/services/publicNeighborhoods.mjs'

// Clases tal como las devuelve la API con umbral U (count_classes en backend/app/neighborhood_counts.py).
const classesFor = threshold => {
  const classes = [{ code: 'sin_casos', label: 'Sin casos', min: 0, max: 0 }, { code: 'menos_del_umbral', label: `Menos de ${threshold}`, min: 1, max: threshold - 1 }]
  const bands = threshold <= 10 ? [[threshold, 10], [11, 20], [21, null]] : threshold <= 20 ? [[threshold, 20], [21, null]] : [[threshold, null]]
  for (const [low, high] of bands) classes.push({ code: high === null ? `${low}+` : `${low}-${high}`, label: high === null ? `${low}+` : `${low}–${high}`, min: low, max: high })
  return classes
}
const item = (code, name, cls, rank) => ({ code, name, class: cls, rank })
const PERIOD = { type: 'block', epi_year: 2026, block: 11, start: '2026-10-26', end: '2026-11-22' }

test('clases con U=5: sin casos con trama, menos de U con puntos y las bandas en escala de claro a oscuro', () => {
  const classes = classesFor(5)
  assert.deepEqual(classes.map(c => c.code), ['sin_casos', 'menos_del_umbral', '5-10', '11-20', '21+'])
  assert.deepEqual(classStyle('sin_casos', classes), { fill: NO_CASE_FILL, pattern: 'hatch' })
  assert.deepEqual(classStyle('menos_del_umbral', classes), { fill: BELOW_THRESHOLD_FILL, pattern: 'dots' })
  const bands = ['5-10', '11-20', '21+'].map(code => classStyle(code, classes))
  assert.deepEqual(bands.map(b => b.pattern), ['none', 'none', 'none'])
  assert.deepEqual(bands.map(b => b.fill), RAMP.slice(1))
  assert.equal(bands.at(-1).fill, RAMP.at(-1), 'la banda más alta es la más oscura')
})

test('las bandas se ajustan al umbral sin hardcodear: U=8, U=12 y U=25', () => {
  assert.deepEqual(classesFor(8).map(c => c.label), ['Sin casos', 'Menos de 8', '8–10', '11–20', '21+'])
  assert.deepEqual(classesFor(12).map(c => c.label), ['Sin casos', 'Menos de 12', '12–20', '21+'])
  assert.deepEqual(classesFor(25).map(c => c.label), ['Sin casos', 'Menos de 25', '25+'])
  // Con 2 bandas o una sola, la más alta sigue siendo la más oscura y no sale de la escala.
  assert.equal(classStyle('25+', classesFor(25)).fill, RAMP.at(-1))
  assert.equal(classStyle('12-20', classesFor(12)).fill, RAMP[2])
  assert.equal(classStyle('21+', classesFor(12)).fill, RAMP.at(-1))
})

test('clase desconocida no rompe el mapa: relleno neutro sin trama', () => {
  assert.deepEqual(classStyle('clase-nueva', classesFor(5)), { fill: '#cfd8d5', pattern: 'none' })
})

test('leyenda sale de las clases de la API, en su orden y con sus rótulos', () => {
  const entries = legendEntries(classesFor(5))
  assert.deepEqual(entries.map(e => e.label), ['Sin casos', 'Menos de 5', '5–10', '11–20', '21+'])
  assert.equal(entries[0].style.pattern, 'hatch')
})

test('ranking: sin «Sin casos», orden de la API, tope de 10 y barra según la escala', () => {
  const classes = classesFor(5)
  const items = [
    item('a', 'Barrio A', '21+', 1), item('b', 'Barrio B', '11-20', 2), item('c', 'Barrio C', '5-10', 3),
    item('d', 'Barrio D', 'menos_del_umbral', 4), item('e', 'Barrio E', 'sin_casos', 5),
  ]
  const ranking = rankingEntries(items, classes)
  assert.deepEqual(ranking.map(r => r.name), ['Barrio A', 'Barrio B', 'Barrio C', 'Barrio D'])
  assert.deepEqual(ranking.map(r => r.label), ['21+', '11–20', '5–10', 'Menos de 5'])
  assert.deepEqual(ranking.map(r => r.share), [100, 75, 50, 25])
  const many = Array.from({ length: 14 }, (_, i) => item(`x${i}`, `Barrio ${i}`, '5-10', i + 1))
  assert.equal(rankingEntries(many, classes).length, 10)
  assert.equal(rankingEntries(many, classes, 3).length, 3)
  assert.deepEqual(rankingEntries([item('e', 'E', 'sin_casos', 1)], classes), [])
})

test('tabla accesible: orden alfabético en español y texto de casos, sin números exactos', () => {
  const classes = classesFor(5)
  const rows = tableRows([item('b', 'Barrio B', '21+', 1), item('a', 'Árbol', 'sin_casos', 2)], classes)
  assert.deepEqual(rows.map(r => r.name), ['Árbol', 'Barrio B'])
  assert.deepEqual(rows.map(r => r.label), ['Sin casos registrados', '21+ casos registrados'])
  // Límites «dudoso»: se muestran igual y llevan la nota de revisión (sin cambiar el texto de la clase).
  const reviewed = tableRows([item('a', 'Barrio A', '21+', 1), item('b', 'Barrio B', 'sin_casos', 2)], classes, new Set(['a']))
  assert.deepEqual(reviewed.map(r => [r.name, r.review]), [['Barrio A', true], ['Barrio B', false]])
  assert.equal(reviewed[0].label, '21+ casos registrados')
})

test('tooltip: la nota de revisión aparece sólo en los límites dudoso y sin escalar el texto', () => {
  const classes = classesFor(5)
  assert.ok(tooltipHtml('Barrio A', item('a', 'Barrio A', '21+', 1), classes, PERIOD, true).includes(REVIEW_NOTE))
  assert.ok(!tooltipHtml('Barrio A', item('a', 'Barrio A', '21+', 1), classes, PERIOD).includes(REVIEW_NOTE))
  assert.ok(tooltipHtml('Barrio A', undefined, classes, PERIOD, true).includes(REVIEW_NOTE))
})

test('textos del período: bloques de 4 SE, bloque 13 hasta el cierre del año y fechas dd/mm/aaaa', () => {
  assert.equal(periodLabel(PERIOD), 'SE 41–44 · 2026')
  assert.equal(periodLabel({ type: 'block', epi_year: 2026, block: 13 }), 'SE 49 al cierre del año · 2026')
  assert.equal(periodLabel({ type: 'week', epi_year: 2026, epi_week: 47 }), 'SE 47 · 2026')
  assert.equal(periodText(PERIOD), 'SE 41–44 · 2026 (26/10/2026 – 22/11/2026)')
  assert.equal(formatDay('2026-11-22'), '22/11/2026')
  assert.equal(formatDay('22/11/2026'), '')
  assert.equal(updatedText('2026-11-20T12:00:00+00:00'), '20/11/2026')
  assert.equal(updatedText('no es fecha'), '')
})

test('texto de clase: sin casos y umbral, sin lenguaje de peligro', () => {
  assert.equal(casesText('sin_casos', 'Sin casos'), 'Sin casos registrados')
  assert.equal(casesText('menos_del_umbral', 'Menos de 5'), 'Menos de 5 casos registrados')
})

test('tooltip escapa el nombre y no muestra cifras cuando no hay conteo', () => {
  const classes = classesFor(5)
  assert.equal(escapeHtml('<b>"A&B"</b>'), '&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;')
  const html = tooltipHtml('<img>', item('x', 'x', '11-20', 1), classes, PERIOD)
  assert.ok(html.includes('&lt;img&gt;') && html.includes('11–20 casos registrados') && html.includes('SE 41–44'))
  assert.equal(tooltipHtml('Barrio J', undefined, classes, PERIOD), '<strong>Barrio J</strong>')
})

test('query de bloque y selector del admin: bloques hacia atrás, cruzando el año', () => {
  assert.equal(blockQuery(2026, 11), 'period=block&epi_year=2026&block=11')
  const options = blockOptions({ epi_year: 2026, block: 2 }, 4)
  assert.deepEqual(options.map(o => o.key), ['2026-2', '2026-1', '2025-13', '2025-12'])
  assert.equal(options[2].label, 'SE 49 al cierre del año · 2025')
})

test('validación: rechaza delimitación y conteos mal formados, y acepta los válidos', () => {
  assert.throws(() => validateBoundaries({ type: 'FeatureCollection', features: [] }))
  assert.throws(() => validateBoundaries({ type: 'FeatureCollection', features: [{ properties: { code: 'a' } }] }))
  assert.equal(validateBoundaries({ type: 'FeatureCollection', features: [{ properties: { code: 'a', name: 'A' } }] }).features.length, 1)
  assert.throws(() => validateCounts({ period: PERIOD, classes: [], items: [{ code: 'a', name: 'A', class: 'sin_casos' }] }))
  assert.doesNotThrow(() => validateCounts({ period: PERIOD, classes: classesFor(5), items: [item('a', 'A', 'sin_casos', 1)] }))
})

// Respuestas falsas de fetch: nunca se llama a la red.
const response = (status, body) => ({ ok: status >= 200 && status < 300, status, body: null, json: async () => body })

test('conteos: 404 es «apagado»; 200 con forma válida es «publicado»; sin respuesta no rompe la página', async () => {
  const off = await loadNeighborhoodCounts({ fetcher: async () => response(404, {}) })
  assert.deepEqual(off, { status: 'off' })
  const body = { period: PERIOD, classes: classesFor(5), items: [item('a', 'A', 'sin_casos', 1)], fictitious: true }
  const published = await loadNeighborhoodCounts({ fetcher: async () => response(200, body) })
  assert.equal(published.status, 'published')
  assert.equal(published.counts.items.length, 1)
  const broken = await loadNeighborhoodCounts({ fetcher: async () => response(200, { nope: true }) })
  assert.deepEqual(broken, { status: 'unavailable' })
  const down = await loadNeighborhoodCounts({ fetcher: async () => { throw new TypeError('Failed to fetch') } })
  assert.deepEqual(down, { status: 'unavailable' })
  const fail = await loadNeighborhoodCounts({ fetcher: async () => response(422, {}) })
  assert.deepEqual(fail, { status: 'unavailable' })
})

test('la consulta lleva sólo el período y nunca credenciales ni datos de usuario', async () => {
  const calls = []
  await loadNeighborhoodCounts({ query: blockQuery(2026, 11), fetcher: async (url, options) => { calls.push({ url, options }); return response(404, {}) } })
  assert.match(calls[0].url, /\/api\/v1\/public\/neighborhood-counts\?period=block&epi_year=2026&block=11$/)
  assert.equal(calls[0].options.credentials, 'omit')
  assert.equal(calls[0].options.cache, 'no-store')
})

// /mapa · capa «Barrios»: los conteos ficticios deben marcarse como tales (contrato del backend: fictitious).
test('PublicNeighborhoods pasa el flag de datos ficticios a NeighborhoodMap', async () => {
  const source = await readFile(new URL('../src/components/PublicNeighborhoods.jsx', import.meta.url), 'utf8')
  assert.match(source, /<NeighborhoodMap[^>]*fictitious=\{Boolean\(state\.counts\?\.fictitious\)\}/)
})

test('delimitación: se lee el recurso estático aprobado; un fallo se informa como error', async () => {
  const collection = { type: 'FeatureCollection', features: [{ properties: { code: 'a', name: 'A' } }] }
  const loaded = await loadBoundaries(async url => { assert.equal(url, '/data/barrios_la_rioja_2025.geojson'); return response(200, collection) })
  assert.equal(loaded.features[0].properties.code, 'a')
  await assert.rejects(loadBoundaries(async () => response(500, {})), /No fue posible cargar la delimitación/)
})
