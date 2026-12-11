// Mapa público por barrio (SPEC publicacion-mapa-barrios): funciones puras, lectura de la API pública y cambio de
// período con respuestas falsas. El render SSR de NeighborhoodMap está en public-map.test.mjs; el navegador, en
// scripts/situation-public.browser.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  BELOW_THRESHOLD_FILL, NO_CASE_FILL, RAMP, WITHDRAWN_TEXT, applyPeriodOutcome, blockQuery, casesText, casesWithCount, classStyle,
  displayName, escapeHtml, formatDay, periodDates, hasBelowThreshold, itemCasesText, latestOnly, legendEntries, partialText, periodKey, publishedOptions, resolvePeriodChange,
  REVIEW_NOTE, loadBoundaries, loadNeighborhoodCounts, periodLabel, periodText, rankingEntries, tableRows, tooltipHtml, updatedText, validateBoundaries, validateCounts,
} from '../src/services/publicNeighborhoods.mjs'
import {
  blockKey, createSituationApi, initialBlockKey, isSessionError, publicationBlockLabel, publicationState, replaceBlock,
} from '../src/services/situation.mjs'

// Clases tal como las devuelve la API con umbral U (count_classes en backend/app/neighborhood_counts.py).
const classesFor = threshold => {
  const classes = [{ code: 'sin_casos', label: 'Sin casos', min: 0, max: 0 }, { code: 'menos_del_umbral', label: `Menos de ${threshold}`, min: 1, max: threshold - 1 }]
  const bands = threshold <= 10 ? [[threshold, 10], [11, 20], [21, null]] : threshold <= 20 ? [[threshold, 20], [21, null]] : [[threshold, null]]
  for (const [low, high] of bands) classes.push({ code: high === null ? `${low}+` : `${low}-${high}`, label: high === null ? `${low}+` : `${low}–${high}`, min: low, max: high })
  return classes
}
// Ítem público: `cases` entero desde el umbral, 0 sin casos y null por debajo del umbral.
const CASES_BY_CLASS = { sin_casos: 0, menos_del_umbral: null, '5-10': 7, '8-10': 9, '11-20': 14, '21+': 30 }
const item = (code, name, cls, rank, cases = CASES_BY_CLASS[cls]) => ({ code, name, class: cls, cases, rank })
const PERIOD = { type: 'block', epi_year: 2026, block: 11, start: '2026-10-26', end: '2026-11-22', through: '2026-11-22', partial: false }

test('clases con U=5: sin casos liso, menos de U con puntos y las bandas en escala de claro a oscuro', () => {
  const classes = classesFor(5)
  assert.deepEqual(classes.map(c => c.code), ['sin_casos', 'menos_del_umbral', '5-10', '11-20', '21+'])
  assert.deepEqual(classStyle('sin_casos', classes), { fill: NO_CASE_FILL, pattern: 'none' })
  assert.equal(NO_CASE_FILL, '#e3eae7')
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

test('leyenda: de mayor a menor, rótulos desde min y max, «Menos de N» y «Sin casos» al final', () => {
  const entries = legendEntries(classesFor(5))
  assert.deepEqual(entries.map(e => e.label), ['21 o más', '11 a 20', '5 a 10', 'Menos de 5', 'Sin casos'])
  assert.equal(entries[3].style.pattern, 'dots')
  assert.deepEqual(entries.at(-1).style, { fill: NO_CASE_FILL, pattern: 'none' })
  assert.deepEqual(legendEntries(classesFor(8)).map(e => e.label), ['21 o más', '11 a 20', '8 a 10', 'Menos de 8', 'Sin casos'])
  assert.deepEqual(legendEntries(classesFor(25)).map(e => e.label), ['25 o más', 'Menos de 25', 'Sin casos'])
  // Una banda de un solo valor se rotula con ese valor.
  const single = [{ code: 'sin_casos', label: 'Sin casos', min: 0, max: 0 }, { code: '10', label: '10', min: 10, max: 10 }]
  assert.deepEqual(legendEntries(single).map(e => e.label), ['10', 'Sin casos'])
  // El umbral no se escribe a mano: con otro valor, los rótulos cambian con él.
  assert.ok(legendEntries(classesFor(12)).some(e => e.label === 'Menos de 12'))
})

test('nombres de barrio: mayúscula inicial, con romanos, siglas, iniciales y conectivas como se acordó', () => {
  const cases = [
    ['JOAQUIN V. GONZALEZ', 'Joaquin V. Gonzalez'], ['LOTEO ALTOS DEL NOA', 'Loteo Altos del NOA'], ['LA CAÑADA', 'La Cañada'],
    ['RI MEC 15', 'RI MEC 15'], ['COOP. SANTA ROSA II', 'Coop. Santa Rosa II'], ['UNION Y FUERZA', 'Union y Fuerza'],
    ['MONSEÑOR JOSÉ PIO CABRAL', 'Monseñor José Pio Cabral'], ['CONTINUACIÓN VIRGEN DE LOS CERROS', 'Continuación Virgen de los Cerros'],
    ['CEF Nº 12 EL ALTO', 'CEF Nº 12 el Alto'], ['BARRIO SOEM IX', 'Barrio SOEM IX'], ['DE LA ROSA', 'De la Rosa'],
  ]
  for (const [raw, shown] of cases) assert.equal(displayName(raw), shown, raw)
  assert.equal(displayName('Barrio A'), 'Barrio A', 'los nombres ya mixtos no cambian de forma')
  assert.equal(displayName(''), '')
})

test('fechas del período: «Del 24/03/2030 al 20/04/2030»', () => {
  assert.equal(periodDates({ start: '2030-03-24', end: '2030-04-20' }), 'Del 24/03/2030 al 20/04/2030')
  assert.equal(periodDates(PERIOD), 'Del 26/10/2026 al 22/11/2026')
})

test('ranking: sin barrios de 0 casos, orden de la API, tope de 10 y barra proporcional a los casos', () => {
  const classes = classesFor(5)
  const items = [
    item('a', 'Barrio A', '21+', 1, 40), item('b', 'Barrio B', '11-20', 2, 20), item('c', 'Barrio C', '5-10', 3, 5),
    item('z', 'Barrio Z', 'menos_del_umbral', 4), item('d', 'Barrio D', 'menos_del_umbral', 5), item('e', 'Barrio E', 'sin_casos', 6),
  ]
  const ranking = rankingEntries(items, classes)
  assert.deepEqual(ranking.map(r => r.name), ['Barrio A', 'Barrio B', 'Barrio C', 'Barrio Z', 'Barrio D'], 'conserva el orden de la API')
  assert.deepEqual(ranking.map(r => r.label), ['40 casos', '20 casos', '5 casos', 'Menos de 5', 'Menos de 5'])
  assert.deepEqual(ranking.map(r => r.share), [100, 50, 13, null, null])
  assert.deepEqual(ranking.map(r => r.rank), [1, 2, 3, null, null], 'los de «Menos de N» no llevan posición')
  assert.deepEqual(ranking.map(r => r.cases), [40, 20, 5, null, null])
  const many = Array.from({ length: 14 }, (_, i) => item(`x${i}`, `Barrio ${i}`, '5-10', i + 1, 20 - i))
  assert.equal(rankingEntries(many, classes).length, 10)
  assert.equal(rankingEntries(many, classes, 3).length, 3)
  assert.equal(rankingEntries(many, classes, Infinity).length, 14)
  assert.deepEqual(rankingEntries([item('e', 'E', 'sin_casos', 1)], classes), [])
  assert.equal(casesWithCount(items), 5)
  assert.equal(hasBelowThreshold(items), true)
  assert.equal(hasBelowThreshold(items.filter(i => i.cases !== null)), false)
  assert.equal(rankingEntries([item('u', 'Uno', '5-10', 1, 1)], classesFor(5))[0].label, '1 caso')
})

test('textos de cantidad: número desde el umbral, «Menos de N» desde el rótulo, sin casos y singular', () => {
  for (const threshold of [5, 8]) {
    const classes = classesFor(threshold)
    assert.equal(itemCasesText(item('a', 'A', '21+', 1, 12), classes), '12 casos registrados')
    assert.equal(itemCasesText(item('b', 'B', 'menos_del_umbral', 2), classes), `Menos de ${threshold} casos registrados`)
    assert.equal(itemCasesText(item('c', 'C', 'sin_casos', 3), classes), 'Sin casos registrados')
  }
  assert.equal(casesText('5-10', '5–10', 1), '1 caso registrado')
  assert.equal(casesText('21+', '21+', 0), 'Sin casos registrados')
})

test('aviso de datos parciales: sólo con partial y con la fecha de through', () => {
  assert.equal(partialText({ ...PERIOD, partial: true, through: '2026-12-01' }), 'Datos parciales hasta 01/12/2026')
  assert.equal(partialText(PERIOD), '')
  assert.equal(partialText(undefined), '')
})

test('tabla accesible: orden alfabético en español y cantidad en texto, «Menos de N» por debajo del umbral', () => {
  const classes = classesFor(5)
  const rows = tableRows([item('b', 'Barrio B', '21+', 1), item('c', 'Cerro', 'menos_del_umbral', 2), item('a', 'Árbol', 'sin_casos', 3)], classes)
  assert.deepEqual(rows.map(r => r.name), ['Árbol', 'Barrio B', 'Cerro'])
  assert.deepEqual(rows.map(r => r.label), ['Sin casos registrados', '30 casos registrados', 'Menos de 5 casos registrados'])
  // Límites «dudoso»: se muestran igual y llevan la nota de revisión (sin cambiar el texto de la clase).
  const reviewed = tableRows([item('a', 'Barrio A', '21+', 1), item('b', 'Barrio B', 'sin_casos', 2)], classes, new Set(['a']))
  assert.deepEqual(reviewed.map(r => [r.name, r.review]), [['Barrio A', true], ['Barrio B', false]])
  assert.equal(reviewed[0].label, '30 casos registrados')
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

test('tooltip escapa el nombre, muestra la cantidad y no muestra cifras por debajo del umbral', () => {
  const classes = classesFor(5)
  assert.equal(escapeHtml('<b>"A&B"</b>'), '&lt;b&gt;&quot;A&amp;B&quot;&lt;/b&gt;')
  const html = tooltipHtml('<img>', item('x', 'x', '11-20', 1, 14), classes, PERIOD)
  assert.ok(html.includes('&lt;img&gt;') && html.includes('14 casos registrados') && html.includes('SE 41–44'))
  const hidden = tooltipHtml('Barrio H', item('h', 'Barrio H', 'menos_del_umbral', 2), classes, PERIOD)
  assert.ok(hidden.includes('Menos de 5 casos registrados') && !/\d+ casos registrados/.test(hidden.replace('Menos de 5', '')))
  assert.equal(tooltipHtml('Barrio J', undefined, classes, PERIOD), '<strong>Barrio J</strong>')
})

test('query de bloque: sólo epi_year y block; blockOptions ya no existe (el admin usa GET /publications)', async () => {
  assert.equal(blockQuery(2026, 11), 'epi_year=2026&block=11')
  assert.equal('blockOptions' in await import('../src/services/publicNeighborhoods.mjs'), false)
})

// ---------------------------------------------------------------- pantalla admin: publicar, actualizar y despublicar

const ROW = (block, extra = {}) => ({
  epi_year: 2026, block, start: '2026-01-01', end: '2026-01-28', in_progress: false, cases: 0, unassigned_cases: 0, publication: null, ...extra,
})
const PUBLICATION = (extra = {}) => ({ published_at: '2026-11-22T15:00:00+00:00', through: '2026-11-22', show_ranking: true, outdated: false, ...extra })

test('rótulo del bloque: cada parte sólo si corresponde y «1 caso» en singular', () => {
  assert.equal(publicationBlockLabel(ROW(12, { in_progress: true, cases: 12, publication: PUBLICATION() })), 'SE 45–48 · 2026 · en curso · 12 casos · publicado')
  assert.equal(publicationBlockLabel(ROW(3, { cases: 1 })), 'SE 9–12 · 2026 · 1 caso')
  assert.equal(publicationBlockLabel(ROW(5)), 'SE 17–20 · 2026')
  assert.equal(publicationBlockLabel(ROW(13, { cases: 1200 })), 'SE 49 al cierre del año · 2026 · 1.200 casos')
})

test('bloque inicial: el más reciente con casos; si no hay, el actual; sin bloques, ninguno', () => {
  assert.equal(initialBlockKey([ROW(12, { in_progress: true }), ROW(7, { cases: 3 }), ROW(3, { cases: 30 })]), '2026-7')
  assert.equal(initialBlockKey([ROW(12, { in_progress: true }), ROW(7, { publication: PUBLICATION() })]), '2026-12')
  assert.equal(initialBlockKey([ROW(7, { publication: PUBLICATION() })]), '2026-7')
  assert.equal(initialBlockKey([]), '')
  assert.equal(blockKey(ROW(4)), '2026-4')
})

test('estado: no publicado, publicado con fecha y cambios sin publicar (foto vieja o ranking distinto)', () => {
  assert.deepEqual(publicationState(ROW(3), true), { code: 'unpublished', label: 'No publicado', tone: 'neutral', changes: false })
  assert.equal(publicationState(null, true).code, 'unpublished')
  const published = publicationState(ROW(3, { publication: PUBLICATION() }), true)
  assert.equal(published.code, 'published')
  assert.equal(published.label, 'Publicado el 22/11/2026')
  assert.equal(published.changes, false)
  assert.equal(publicationState(ROW(3, { publication: PUBLICATION({ outdated: true }) }), true).label, 'Hay cambios sin publicar')
  assert.equal(publicationState(ROW(3, { publication: PUBLICATION() }), false).code, 'outdated', 'el interruptor difiere de lo publicado')
  assert.equal(publicationState(ROW(3, { publication: PUBLICATION({ show_ranking: false }) }), false).code, 'published')
})

test('replaceBlock reemplaza sólo la fila del mismo bloque', () => {
  const blocks = [ROW(12), ROW(3, { cases: 4 })]
  const updated = replaceBlock(blocks, ROW(3, { cases: 4, publication: PUBLICATION() }))
  assert.equal(updated[0], blocks[0])
  assert.deepEqual(updated[1].publication, PUBLICATION())
  assert.equal(blocks[1].publication, null, 'no muta la lista original')
})

test('cliente: publications, publishBlock y withdrawBlock con token, método y cuerpo; validan año y bloque antes de pedir', async () => {
  const calls = []
  const api = createSituationApi(async (path, options) => { calls.push({ path, options }); return { ok: true } })
  await api.publications('tok')
  await api.publishBlock('tok', { epi_year: 2026, block: 3, show_ranking: false })
  await api.withdrawBlock('tok', 2026, 12)
  assert.deepEqual(calls.map(c => [c.path, c.options.method]), [
    ['/api/v1/admin/situation/publications', undefined],
    ['/api/v1/admin/situation/publications', 'POST'],
    ['/api/v1/admin/situation/publications/2026/12', 'DELETE'],
  ])
  assert.ok(calls.every(c => c.options.headers.Authorization === 'Bearer tok'))
  assert.deepEqual(JSON.parse(calls[1].options.body), { epi_year: 2026, block: 3, show_ranking: false })
  calls.length = 0
  for (const [year, block] of [[2026, 0], [2026, 14], [2026, 1.5], [2019, 3], ['2026', 3]]) {
    await assert.rejects(api.publishBlock('tok', { epi_year: year, block, show_ranking: true }))
    await assert.rejects(api.withdrawBlock('tok', year, block))
  }
  await assert.rejects(api.publishBlock('tok', { epi_year: 2026, block: 3 }), /ranking/)
  assert.equal(calls.length, 0, 'nada inválido llega a la red')
})

test('cliente: los errores de la API (409, 404, 401) llegan con su status a la pantalla', async () => {
  for (const status of [409, 404, 401]) {
    const api = createSituationApi(async () => { throw Object.assign(new Error('falló'), { status }) })
    await assert.rejects(api.withdrawBlock('tok', 2026, 3), error => error.status === status)
  }
  assert.equal(isSessionError({ status: 401 }), true)
  assert.equal(isSessionError({ status: 404 }), false)
})

test('pantalla admin: publica, actualiza y despublica; sin pendientes, Ministerio, window.confirm ni `capa`', async () => {
  const source = await readFile(new URL('../src/pages/AdminSituacionPublico.jsx', import.meta.url), 'utf8')
  for (const gone of ['Pendiente antes de publicar', 'EXTRA_PENDING', 'FLAG_TEXT', 'Se habilita cuando', 'no publica', 'Ministerio', 'window.confirm', 'capa=', 'blockOptions'])
    assert.ok(!source.includes(gone), `no queda «${gone}»`)
  for (const text of ['Publicar en el mapa público', 'Actualizar publicación', 'Despublicar', 'Sí, despublicar', 'Cancelar', 'Ver en el mapa público',
    "const PUBLIC_MAP = '/mapa'", '`${PUBLIC_MAP}?periodo=${currentKey}`', 'Sólo para el equipo', 'La publicación está desactivada en este entorno', 'Mostrar ranking de barrios', 'Reintentar', 'role="status"'])
    assert.ok(source.includes(text), `incluye «${text}»`)
  assert.match(source, /useLoad\(/, 'reutiliza useLoad')
  assert.match(source, /<NeighborhoodMap [^>]*preview/, 'la vista previa usa el mismo NeighborhoodMap de /mapa')
  const map = await readFile(new URL('../src/components/NeighborhoodMap.jsx', import.meta.url), 'utf8')
  assert.ok(map.includes('El período no estaba completo a esa fecha.'))
  assert.ok(!map.includes('El bloque todavía no había terminado'))
})

test('validación: rechaza delimitación y conteos mal formados, y acepta los válidos', () => {
  assert.throws(() => validateBoundaries({ type: 'FeatureCollection', features: [] }))
  assert.throws(() => validateBoundaries({ type: 'FeatureCollection', features: [{ properties: { code: 'a' } }] }))
  assert.equal(validateBoundaries({ type: 'FeatureCollection', features: [{ properties: { code: 'a', name: 'A' } }] }).features.length, 1)
  assert.throws(() => validateCounts({ period: PERIOD, classes: [], items: [{ code: 'a', name: 'A', class: 'sin_casos' }] }))
  const base = { period: PERIOD, classes: classesFor(5) }
  assert.doesNotThrow(() => validateCounts({ ...base, items: [item('a', 'A', 'sin_casos', 1)] }), 'sin published_blocks (vista previa)')
  assert.doesNotThrow(() => validateCounts({ ...base, items: [item('a', 'A', 'menos_del_umbral', 1)], published_blocks: [{ epi_year: 2026, block: 11 }] }))
  for (const bad of [
    item('a', 'A', '5-10', 1, null),            // null fuera de «Menos de N»
    item('a', 'A', '5-10', 1, -1),
    item('a', 'A', '5-10', 1, 6.5),
    item('a', 'A', '5-10', 1, '6'),
    { code: 'a', name: 'A', class: '5-10', rank: 1 }, // sin cases
  ]) assert.throws(() => validateCounts({ ...base, items: [bad] }), JSON.stringify(bad))
  for (const blocks of [null, {}, [{ epi_year: 2026 }], [{ epi_year: 2026, block: 14 }], [{ epi_year: '2026', block: 1 }]])
    assert.throws(() => validateCounts({ ...base, items: [item('a', 'A', 'sin_casos', 1)], published_blocks: blocks }), JSON.stringify(blocks))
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
  assert.match(calls[0].url, /\/api\/v1\/public\/neighborhood-counts\?epi_year=2026&block=11$/)
  assert.equal(calls[0].options.credentials, 'omit')
  assert.equal(calls[0].options.cache, 'no-store')
})

// /mapa · capa «Barrios»: los datos ficticios se marcan como tales y el ranking sigue lo publicado (show_ranking).
test('PublicNeighborhoods pasa ficticio y show_ranking de la foto a NeighborhoodMap, sin key que reinicie el barrio elegido', async () => {
  const source = await readFile(new URL('../src/components/PublicNeighborhoods.jsx', import.meta.url), 'utf8')
  assert.match(source, /<NeighborhoodMap[^>]*fictitious=\{Boolean\(state\.counts\?\.fictitious\)\}/)
  assert.match(source, /<NeighborhoodMap[^>]*showRanking=\{Boolean\(state\.counts\?\.show_ranking\)\}/)
  assert.doesNotMatch(source, /<NeighborhoodMap[^>]*\skey=/)
  assert.doesNotMatch(source, /location\.(reload|assign|href)/, 'cambiar de período no recarga la página')
})

// ---------------------------------------------------------------- cambio de período

const COUNTS = (epiYear, block, blocks = [[2026, 11], [2026, 7]]) => ({
  period: { ...PERIOD, epi_year: epiYear, block }, classes: classesFor(5), items: [item('a', 'A', 'sin_casos', 1)],
  show_ranking: true, fictitious: true, published_blocks: blocks.map(([epi_year, b]) => ({ epi_year, block: b })),
})
// load(query) falso: responde según la query y registra las llamadas.
function fakeLoad(responses) {
  const calls = []
  const load = async query => { calls.push(query); return responses[query] ?? { status: 'unavailable' } }
  return { load, calls }
}

test('selector de período: opciones de published_blocks en el orden de la API y clave por bloque', () => {
  const options = publishedOptions(COUNTS(2026, 11, [[2026, 11], [2026, 7], [2025, 13]]))
  assert.deepEqual(options.map(o => o.key), ['2026-11', '2026-7', '2025-13'])
  assert.deepEqual(options.map(o => o.label), ['SE 41–44 · 2026', 'SE 25–28 · 2026', 'SE 49 al cierre del año · 2025'])
  assert.deepEqual(publishedOptions(null), [])
  assert.deepEqual(publishedOptions({ period: PERIOD }), [], 'la vista previa no trae published_blocks')
  assert.equal(periodKey(PERIOD), '2026-11')
})

test('cambio de período: el bloque elegido se pide con epi_year y block', async () => {
  const { load, calls } = fakeLoad({ 'epi_year=2026&block=7': { status: 'published', counts: COUNTS(2026, 7) } })
  const outcome = await resolvePeriodChange('2026-7', load)
  assert.deepEqual(calls, ['epi_year=2026&block=7'])
  assert.equal(outcome.kind, 'shown')
  assert.equal(outcome.counts.period.block, 7)
  assert.equal(outcome.notice, '')
  const state = applyPeriodOutcome({ counts: COUNTS(2026, 11), status: 'published', pending: '2026-7', notice: '', failedKey: null, boundaries: 'b' }, outcome, '2026-7')
  assert.equal(state.counts.period.block, 7)
  assert.equal(state.pending, null)
  assert.equal(state.boundaries, 'b')
})

test('cambio de período: un bloque despublicado (404) vuelve al más reciente y avisa', async () => {
  const { load, calls } = fakeLoad({ 'epi_year=2026&block=7': { status: 'off' }, '': { status: 'published', counts: COUNTS(2026, 11, [[2026, 11]]) } })
  const outcome = await resolvePeriodChange('2026-7', load)
  assert.deepEqual(calls, ['epi_year=2026&block=7', ''])
  assert.deepEqual([outcome.kind, outcome.notice], ['shown', WITHDRAWN_TEXT])
  assert.equal(WITHDRAWN_TEXT, 'Ese período ya no está publicado.')
  const state = applyPeriodOutcome({ counts: COUNTS(2026, 11), status: 'published', pending: '2026-7' }, outcome, '2026-7')
  assert.equal(state.notice, WITHDRAWN_TEXT)
  assert.deepEqual(publishedOptions(state.counts).map(o => o.key), ['2026-11'])
})

test('cambio de período: sin ningún bloque publicado queda sólo la delimitación', async () => {
  const { load } = fakeLoad({ 'epi_year=2026&block=7': { status: 'off' }, '': { status: 'off' } })
  const outcome = await resolvePeriodChange('2026-7', load)
  assert.deepEqual(outcome, { kind: 'empty', notice: WITHDRAWN_TEXT })
  const state = applyPeriodOutcome({ counts: COUNTS(2026, 11), status: 'published', pending: '2026-7' }, outcome, '2026-7')
  assert.equal(state.counts, null)
  assert.equal(state.status, 'off')
})

test('cambio de período: un error de red conserva el mapa y el período anteriores y permite reintentar', async () => {
  for (const responses of [{}, { 'epi_year=2026&block=7': { status: 'off' } }]) {
    const { load } = fakeLoad(responses)
    const outcome = await resolvePeriodChange('2026-7', load)
    assert.deepEqual(outcome, { kind: 'error' })
    const before = { counts: COUNTS(2026, 11), status: 'published', pending: '2026-7', notice: '' }
    const state = applyPeriodOutcome(before, outcome, '2026-7')
    assert.equal(state.counts, before.counts, 'mantiene el mapa anterior')
    assert.equal(periodKey(state.counts.period), '2026-11', 'mantiene el período anterior')
    assert.equal(state.pending, null)
    assert.equal(state.failedKey, '2026-7', 'Reintentar vuelve a pedir el período elegido')
  }
})

test('cambio de período: una respuesta tardía nunca pisa la última elección', async () => {
  const run = latestOnly()
  const resolvers = []
  const slow = run(() => new Promise(resolve => resolvers.push(resolve)))
  const fast = run(() => Promise.resolve('última'))
  resolvers[0]('tardía')
  assert.equal(await fast, 'última')
  assert.equal(await slow, null, 'la respuesta tardía se descarta')
  // Si la última llega después que la anterior, igual gana la última.
  const run2 = latestOnly()
  const pending = []
  const first = run2(() => new Promise(resolve => pending.push(resolve)))
  const second = run2(() => new Promise(resolve => pending.push(resolve)))
  pending[0]('primera'); pending[1]('segunda')
  assert.deepEqual([await first, await second], [null, 'segunda'])
})

test('delimitación: se lee el recurso estático aprobado; un fallo se informa como error', async () => {
  const collection = { type: 'FeatureCollection', features: [{ properties: { code: 'a', name: 'A' } }] }
  const loaded = await loadBoundaries(async url => { assert.equal(url, '/data/barrios_la_rioja_2025.geojson'); return response(200, collection) })
  assert.equal(loaded.features[0].properties.code, 'a')
  await assert.rejects(loadBoundaries(async () => response(500, {})), /No fue posible cargar la delimitación/)
})
