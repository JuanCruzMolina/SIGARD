import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Render the real component; only the browser-only Leaflet surface is replaced.
// Fixtures are fictional. Browser interaction is checked separately with the dev app.
const url = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
const reactUrl = new URL('../node_modules/react/index.js', import.meta.url).href
const dataSource = await readFile(new URL('../src/services/sigardData.js', import.meta.url), 'utf8')
const replacements = {
  react: reactUrl,
  'react/jsx-runtime': new URL('../node_modules/react/jsx-runtime.js', import.meta.url).href,
  'react-leaflet': url(`import React from ${JSON.stringify(reactUrl)};
    export const MapContainer=({children})=>React.createElement('div',{},children);
    export const GeoJSON=({data,interactive=true})=>React.createElement('div',{'data-layer-count':data.features?.length || 1,'data-interactive':String(interactive)});
    export const useMap=()=>({fitBounds(){},setView(){}});`),
  leaflet: url("export default {geoJSON(data){return {getBounds(){return {isValid(){return Boolean(data?.features?.length || data?.type==='Feature')}}}}}}"),
  'leaflet/dist/leaflet.css': url(''),
  '../services/sigardData': url(dataSource.replace('import.meta.env.VITE_API_URL', 'undefined').replace("import { demoMode } from './demoMode'", 'const demoMode = false')),
  '../services/experimentalContract.mjs': new URL('../src/services/experimentalContract.mjs', import.meta.url).href,
  '../services/predictivePresentation.mjs': new URL('../src/services/predictivePresentation.mjs', import.meta.url).href,
}
const source = await readFile(new URL('../src/components/SigardComponents.jsx', import.meta.url), 'utf8')
const transformed = await transformWithOxc(source, 'SigardComponents.jsx', { jsx: { runtime: 'automatic' } })
const code = transformed.code.replace(/(['"])([^'"]+)\1/g, (original, quote, value) => replacements[value] ? JSON.stringify(replacements[value]) : original)
const { TerritorialMap } = await import(url(code))

function collection(score = .123456) {
  return { type: 'FeatureCollection', features: Array.from({ length: 263 }, (_, i) => ({
    type: 'Feature', geometry: { type: 'Polygon', coordinates: [] },
    properties: { radio_id: String(i + 1).padStart(9, '0'), population: 123, households: 45, dwellings: 50,
      population_density: 10, area_km2: 12.3, percentile: 50, relative_level: 'medium',
      experimental_spatial_score: score, synthetic_scenario: 'spatial_clusters',
      target_week_start: '2024-06-23', target_week_end: '2024-06-29' },
  })).reverse() }
}
const render = props => renderToStaticMarkup(React.createElement(TerritorialMap, {
  geojson: collection(), view: 'context', disclaimer: 'Simulación: no representa casos observados.', ...props,
}))

test('public selector exposes all 263 textual codes in order with an associated label and live detail', () => {
  const html = render()
  assert.equal((html.match(/<option /g) || []).length, 264)
  assert.ok(html.indexOf('value="000000001"') < html.indexOf('value="000000263"'))
  const selectId = html.match(/<select id="([^"]+)"/)[1]
  assert.ok(html.includes(`for="${selectId}"`))
  const detailId = html.match(/aria-controls="([^"]+)"/)[1]
  assert.ok(html.includes(`id="${detailId}" aria-live="polite" aria-atomic="true"`))
  assert.ok(html.includes('263 radios disponibles') && html.includes('con el teclado'))
  assert.ok(html.includes('data-layer-count="263"'))
})

test('empty selection explains how to consult the aggregate detail without inventing values', () => {
  const html = render()
  assert.ok(html.includes('Elegí un código en el selector'))
  assert.ok(!html.includes('Densidad poblacional') && !html.includes('radio-details'))
})

test('selected code resolves against the current layer and week, keeping synthetic labels', () => {
  const selectedRadio = '000000001'
  const context = render({ selectedRadio })
  assert.ok(context.includes(`value="${selectedRadio}" selected=""`))
  assert.ok(context.includes('Densidad poblacional') && context.includes('123'))
  const simulation = render({ selectedRadio, view: 'simulation' })
  assert.ok(simulation.includes('Índice espacial experimental') && simulation.includes('0,123456'))
  assert.ok(simulation.includes('Escenario espacial agrupado') && simulation.includes('no representa casos observados'))
  const next = collection(.654321)
  next.features.forEach(f => { f.properties.target_week_start = '2024-06-30'; f.properties.target_week_end = '2024-07-06' })
  const changed = render({ selectedRadio, view: 'simulation', geojson: next })
  assert.ok(changed.includes('0,654321') && changed.includes('30/06/2024'))
  assert.ok(!changed.includes('0,123456') && !changed.includes('23/06/2024'))
  assert.ok(changed.includes('data-interactive="false"'))
})

test('compact preview and research keep their existing controls without a public selector', () => {
  for (const props of [{ compact: true }, { view: 'research' }]) {
    const html = render(props)
    assert.ok(!html.includes('Consultar un radio censal') && !html.includes('<select'))
    assert.ok(html.includes('data-layer-count="263"'))
  }
})

test('loading hides stale details and disables selection; missing geometry reports an error', () => {
  const loading = render({ selectedRadio: '000000001', showData: false, statusMessage: 'Cargando capa pública…' })
  assert.ok(loading.includes('disabled=""') && loading.includes('Cargando capa pública…'))
  assert.ok(!loading.includes('Densidad poblacional') && !loading.includes('data-layer-count'))
  const error = render({ geojson: { type: 'FeatureCollection', features: [] } })
  assert.ok(error.includes('role="alert"') && error.includes('No fue posible cargar'))
  assert.ok(!error.includes('<select'))
})

test('OSM tile layers send only the page origin as Referer (tile usage policy)', async () => {
  // Global Referrer-Policy is no-referrer; OSM answers "Access blocked" (403) without Referer.
  for (const name of ['BacktestMaps', 'PublicActivity', 'CitizenReportForm', 'HealthFacilitiesMap']) {
    const source = await readFile(new URL(`../src/components/${name}.jsx`, import.meta.url), 'utf8')
    const layers = source.match(/<TileLayer\b[\s\S]*?\/>\s*\}/g) || []
    assert.ok(layers.length > 0, `${name} declares a tile layer`)
    for (const layer of layers) assert.match(layer, /referrerPolicy="strict-origin"/, `${name} tile Referer limited to origin`)
  }
})

test('Mapa loads its data without requesting the removed model evaluation', async () => {
  const { loadSigardData } = await import(replacements['../services/sigardData'])
  // Generated fictional contract: one week, 263 fictional radios, no real data.
  const week = { cutoff_date: '2024-06-22', target_week_start: '2024-06-23', target_week_end: '2024-06-29' }
  const weeks = { weeks: [week], default_cutoff_date: week.cutoff_date }
  const prediction = { ...week, predicted_cases: 1 }
  const spatial = { ...collection(), features: collection().features.map(f => ({ ...f, properties: { ...f.properties, cutoff_date: week.cutoff_date } })) }
  const api = { '/weeks': weeks, '/territorial-context': collection(), '/metadata': { temporal_model: { variant: 'fictional' } },
    [`/predictions/${week.cutoff_date}`]: prediction, [`/experimental-spatial-history/${week.cutoff_date}`]: spatial }
  const files = { 'available_weeks.json': weeks, 'temporal_predictions.json': { model: {}, predictions: [prediction] },
    'territorial_context.geojson': collection(), 'experimental_spatial_history.geojson': spatial, 'mvp_metadata.json': {} }
  const original = globalThis.fetch
  try {
    for (const apiUp of [true, false]) {
      const requested = []
      globalThis.fetch = async target => {
        const href = String(target); requested.push(href)
        const body = href.includes('/api/v1/public') ? (apiUp ? api[href.split('/api/v1/public')[1]] : undefined) : files[href.replace('/data/', '')]
        return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body }
      }
      const data = await loadSigardData()
      assert.equal(data.dataSource, apiUp ? 'api' : 'static-fallback')
      assert.equal(data.modelEvaluation, undefined)
      assert.ok(requested.length >= 5)
      assert.ok(!requested.some(href => /model[-_]evaluation/.test(href)), requested.join(' '))
    }
  } finally { globalThis.fetch = original }
})

// Mapa por barrio (SPEC publicacion-mapa-barrios): NeighborhoodMap y PublicNeighborhoods con el mismo render SSR.
// Sólo cambian Leaflet (stubs) y el import.meta.env del componente; las clases, los textos y el HTML son los de los
// componentes reales. Fixtures ficticias.
const neighborhoodSource = await readFile(new URL('../src/components/NeighborhoodMap.jsx', import.meta.url), 'utf8')
const neighborhoodTransformed = await transformWithOxc(neighborhoodSource.replace('import.meta.env.VITE_SIGARD_BASEMAP', 'undefined'), 'NeighborhoodMap.jsx', { jsx: { runtime: 'automatic' } })
const neighborhoodReplacements = {
  react: reactUrl,
  'react/jsx-runtime': replacements['react/jsx-runtime'],
  'react-leaflet': url(`import React from ${JSON.stringify(reactUrl)};
    export const MapContainer=({children})=>React.createElement('div',{},children);
    export const TileLayer=()=>null;
    export const ZoomControl=()=>null;
    export const useMap=()=>({fitBounds(){},setView(){}});`),
  leaflet: url("export default {geoJSON(data){return {getBounds(){return {isValid(){return Boolean(data?.features?.length)}}}}}}"),
  'leaflet/dist/leaflet.css': url(''),
  './NeighborhoodMap.css': url(''),
  '../services/publicNeighborhoods.mjs': new URL('../src/services/publicNeighborhoods.mjs', import.meta.url).href,
}
const neighborhoodCode = neighborhoodTransformed.code.replace(/(['"])([^'"]+)\1/g, (original, quote, value) => neighborhoodReplacements[value] ? JSON.stringify(neighborhoodReplacements[value]) : original)
const neighborhoodUrl = url(neighborhoodCode)
const { NeighborhoodMap } = await import(neighborhoodUrl)

// PublicNeighborhoods real; su primer useState arranca con el estado indicado (lo que dejaría la carga de la API).
globalThis.__nbPublicState = null
const publicReact = url(`import * as React from ${JSON.stringify(reactUrl)};
  export * from ${JSON.stringify(reactUrl)};
  export function useState(initial) {
    const forced = globalThis.__nbPublicState;
    const real = React.useState(initial);
    if (forced && !forced.used) { forced.used = true; return [forced.value, real[1]]; }
    return real;
  }`)
const publicSource = await readFile(new URL('../src/components/PublicNeighborhoods.jsx', import.meta.url), 'utf8')
const publicTransformed = await transformWithOxc(publicSource, 'PublicNeighborhoods.jsx', { jsx: { runtime: 'automatic' } })
const publicReplacements = { ...neighborhoodReplacements, react: publicReact, './NeighborhoodMap': neighborhoodUrl }
const publicCode = publicTransformed.code.replace(/(['"])([^'"]+)\1/g, (original, quote, value) => publicReplacements[value] ? JSON.stringify(publicReplacements[value]) : original)
const { default: PublicNeighborhoods } = await import(url(publicCode))

const NB_CLASSES = threshold => [
  { code: 'sin_casos', label: 'Sin casos' }, { code: 'menos_del_umbral', label: `Menos de ${threshold}` },
  ...(threshold === 5 ? [{ code: '5-10', label: '5–10' }, { code: '11-20', label: '11–20' }, { code: '21+', label: '21+' }]
    : [{ code: '8-10', label: '8–10' }, { code: '11-20', label: '11–20' }, { code: '21+', label: '21+' }]),
]
const NB_BOUNDARIES = { type: 'FeatureCollection', features: [
  { type: 'Feature', properties: { code: 'barrio-a', name: 'Barrio A', review_status: 'ok' }, geometry: { type: 'Polygon', coordinates: [] } },
  { type: 'Feature', properties: { code: 'barrio-b', name: 'Barrio B', review_status: 'dudoso' }, geometry: { type: 'Polygon', coordinates: [] } },
  { type: 'Feature', properties: { code: 'barrio-c', name: 'Barrio C', review_status: 'ok' }, geometry: { type: 'Polygon', coordinates: [] } },
] }
// Los campos extra (coordenadas) simulan una respuesta que no debe mostrarse: el componente sólo lee el contrato.
const NB_COUNTS = (threshold = 5, extra = {}) => ({
  period: { type: 'block', epi_year: 2026, block: 11, start: '2026-10-26', end: '2026-11-22', through: '2026-11-22', partial: false },
  updated_at: '2026-11-20T12:00:00+00:00', threshold, classes: NB_CLASSES(threshold), fictitious: true, show_ranking: true,
  items: [
    { code: 'barrio-a', name: 'Barrio A', class: '21+', cases: 37, rank: 1, latitude: -29.4123 },
    { code: 'barrio-b', name: 'Barrio B', class: 'menos_del_umbral', cases: null, rank: 2, longitude: -66.8567 },
    { code: 'barrio-c', name: 'Barrio C', class: 'sin_casos', cases: 0, rank: 3 },
  ],
  published_blocks: [{ epi_year: 2026, block: 11 }],
  ...extra,
})
const renderNeighborhoods = props => renderToStaticMarkup(React.createElement(NeighborhoodMap, { boundaries: NB_BOUNDARIES, ...props }))
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

for (const threshold of [5, 8]) {
  test(`mapa por barrio con U=${threshold}: cantidad desde el umbral y «Menos de ${threshold}» por debajo en tabla y ranking`, () => {
    const html = renderNeighborhoods({ counts: NB_COUNTS(threshold), fictitious: true })
    const plain = text(html)
    assert.ok(html.includes(`Menos de ${threshold}`) && html.includes('21+') && html.includes('Sin casos'), 'la leyenda sigue por clase')
    assert.ok(html.includes('Calor por barrio (casos)') && html.includes('role="switch"'))
    assert.ok(html.includes('Barrios con más casos registrados') && html.includes('ordenados por cantidad de casos'))
    assert.ok(html.includes('Ver como tabla') && html.includes('<table') && html.includes('scope="col"') && html.includes('scope="row"'))
    assert.ok(plain.includes('Barrio A 37 casos registrados'), 'la tabla muestra la cantidad')
    assert.ok(plain.includes(`Barrio B · Límite aproximado en revisión Menos de ${threshold} casos registrados`), 'por debajo del umbral, el rótulo')
    assert.ok(plain.includes('Barrio C Sin casos registrados'))
    assert.ok(plain.includes('1. Barrio A 37 casos'), 'el ranking numera y muestra la cantidad')
    assert.match(html, /<span style="width:100%"><\/span>/, 'el mayor ocupa toda la barra')
    assert.ok(plain.includes(`Barrio B Menos de ${threshold}`) && !/\d+\.\s*Barrio B/.test(plain), '«Menos de N» sin posición')
    assert.ok(html.includes(`Los barrios con menos de ${threshold} casos van al final, por orden alfabético.`))
    assert.ok(html.includes('Período SE 41–44 · 2026 (26/10/2026 – 22/11/2026)') && html.includes('DGEyC 2025 · límites aproximados'))
    assert.ok(html.includes('Datos ficticios de demostración'))
    assert.ok(html.includes('<pattern') && html.includes('nb-swatch-hatch') && html.includes('nb-swatch-dots'))
    assert.ok(!html.includes('latitude') && !/-29\.\d|-66\.\d/.test(html), 'sin coordenadas en el HTML')
    assert.ok(!html.includes(`Menos de ${threshold === 5 ? 8 : 5}`))
    assert.ok(!html.includes('Datos parciales'), 'sin aviso parcial en un bloque completo')
    assert.ok(!/total/i.test(plain), 'nunca muestra el total de la ciudad')
    assert.equal(html.split('Límite aproximado en revisión').length - 1, 1)
  })
}

test('ranking: los primeros 10 y un botón accesible para ver el ranking completo', () => {
  const items = Array.from({ length: 13 }, (_, i) => ({ code: `b${i}`, name: `Barrio ${String(i).padStart(2, '0')}`, class: '11-20', cases: 20 - i, rank: i + 1 }))
  const boundaries = { type: 'FeatureCollection', features: items.map(item => ({ type: 'Feature', properties: { code: item.code, name: item.name }, geometry: { type: 'Polygon', coordinates: [] } })) }
  const html = renderToStaticMarkup(React.createElement(NeighborhoodMap, { boundaries, counts: NB_COUNTS(5, { items }) }))
  const ranking = html.slice(html.indexOf('nb-ranking-list'))
  assert.equal((ranking.match(/class="nb-rank-name"/g) || []).length, 10)
  const controlled = html.match(/<button type="button" class="nb-ranking-toggle" aria-expanded="false" aria-controls="(nb-ranking-list-[^"]+)">Ver ranking completo<\/button>/)[1]
  assert.ok(html.includes(`id="${controlled}"`))
  assert.ok(html.includes('Mostrando 10 de 13 barrios con casos registrados.'))
  assert.ok(!renderNeighborhoods({ counts: NB_COUNTS(5) }).includes('Ver ranking completo'), 'con 10 o menos no hay botón')
})

test('aviso de datos parciales con la fecha de corte, también en la vista previa del admin', () => {
  const partial = NB_COUNTS(5, { period: { ...NB_COUNTS().period, through: '2026-11-18', partial: true } })
  for (const props of [{ counts: partial }, { counts: { ...partial, published_blocks: undefined }, preview: true }]) {
    const html = renderNeighborhoods(props)
    assert.ok(html.includes('Datos parciales hasta 18/11/2026'))
    assert.ok(html.includes('El período no estaba completo a esa fecha.'), 'el texto vale también para la vista previa')
  }
})

test('sin publicación (sin conteos): sólo delimitación, con texto neutro y sin calor, ranking ni tabla', () => {
  const html = renderNeighborhoods({ counts: null })
  assert.ok(html.includes('La capa de casos por barrio no está publicada.'))
  assert.ok(html.includes('Barrio A') && html.includes('DGEyC 2025 · límites aproximados'))
  assert.ok(!html.includes('Calor por barrio') && !html.includes('Barrios con más casos') && !html.includes('<table') && !html.includes('Ver como tabla'))
  assert.ok(!html.includes('role="alert"') && !html.includes('Menos de'))
  assert.ok(renderNeighborhoods({ counts: null, countsLoading: true }).includes('Consultando casos por barrio…'))
})

test('vista previa del admin: sin conmutadores públicos, ranking opcional y leyenda de la vista previa', () => {
  const withRanking = renderNeighborhoods({ counts: NB_COUNTS(5), preview: true, showRanking: true, caption: 'Vista previa interna' })
  assert.ok(!withRanking.includes('role="switch"') && withRanking.includes('Vista previa interna'))
  assert.ok(withRanking.includes('Barrios con más casos registrados'))
  const withoutRanking = renderNeighborhoods({ counts: NB_COUNTS(5), preview: true, showRanking: false })
  assert.ok(!withoutRanking.includes('Barrios con más casos registrados') && withoutRanking.includes('Ver como tabla'))
})

test('sin delimitación todavía, el componente informa la carga en vez de fallar', () => {
  const html = renderToStaticMarkup(React.createElement(NeighborhoodMap, { boundaries: null, counts: null }))
  assert.ok(html.includes('Cargando delimitación de barrios') && !html.includes('role="alert"'))
})

// ---------------------------------------------------------------- /mapa · «Barrios»: PublicNeighborhoods

const TWO_BLOCKS = [{ epi_year: 2026, block: 11 }, { epi_year: 2026, block: 7 }]
const publicState = (counts, extra = {}) => ({ boundaries: NB_BOUNDARIES, boundaryError: false, status: counts ? 'published' : 'off', counts, pending: null, notice: '', failedKey: null, ...extra })
function renderPublic(value) {
  globalThis.__nbPublicState = { value, used: false }
  try { return renderToStaticMarkup(React.createElement(PublicNeighborhoods)) } finally { globalThis.__nbPublicState = null }
}

test('/mapa · Barrios: selector «Período» nativo con etiqueta y los bloques publicados, en el orden de la API', () => {
  const counts = NB_COUNTS(5, { published_blocks: [...TWO_BLOCKS, { epi_year: 2025, block: 13 }] })
  const html = renderPublic(publicState(counts))
  const id = html.match(/<label for="([^"]+)">Período<\/label>/)[1]
  assert.ok(html.includes(`<select id="${id}">`))
  const options = [...html.matchAll(/<option value="(\d{4}-\d+)"[^>]*>([^<]+)<\/option>/g)].map(m => [m[1], m[2]])
  assert.deepEqual(options, [['2026-11', 'SE 41–44 · 2026'], ['2026-7', 'SE 25–28 · 2026'], ['2025-13', 'SE 49 al cierre del año · 2025']])
  assert.match(html, /<option value="2026-11" selected="">/)
  assert.ok(html.indexOf('nb-period') >= 0 && html.indexOf('nb-period') < html.indexOf('<section class="nb"'), 'el selector va arriba del mapa')
})

test('/mapa · Barrios: con un solo bloque publicado el período se muestra como texto', () => {
  const html = renderPublic(publicState(NB_COUNTS(5)))
  assert.ok(text(html).includes('Período: SE 41–44 · 2026'))
  assert.ok(!html.includes('>Período</label>'))
})

test('/mapa · Barrios: show_ranking de la foto decide el ranking; ficticio mantiene su aviso', () => {
  assert.ok(renderPublic(publicState(NB_COUNTS(5))).includes('Barrios con más casos registrados'))
  const hidden = renderPublic(publicState(NB_COUNTS(5, { show_ranking: false })))
  assert.ok(!hidden.includes('Barrios con más casos registrados') && hidden.includes('Ver como tabla'))
  assert.ok(hidden.includes('Datos ficticios de demostración'))
  assert.ok(!renderPublic(publicState(NB_COUNTS(5, { fictitious: false }))).includes('Datos ficticios de demostración'))
})

test('/mapa · Barrios: datos parciales muestran su aviso con la fecha de corte', () => {
  const html = renderPublic(publicState(NB_COUNTS(5, { period: { ...NB_COUNTS().period, through: '2026-11-18', partial: true } })))
  assert.ok(html.includes('Datos parciales hasta 18/11/2026'))
})

test('/mapa · Barrios: mientras carga otro período se mantiene el mapa anterior y se anuncia la carga', () => {
  const html = renderPublic(publicState(NB_COUNTS(5, { published_blocks: TWO_BLOCKS }), { pending: '2026-7' }))
  assert.match(html, /<option value="2026-7" selected="">/)
  assert.ok(html.includes('Cargando el período elegido…') && html.includes('Período SE 41–44 · 2026'))
})

test('/mapa · Barrios: período despublicado avisa; sin ninguno queda sólo la delimitación', () => {
  const withdrawn = renderPublic(publicState(NB_COUNTS(5), { notice: 'Ese período ya no está publicado.' }))
  assert.ok(withdrawn.includes('Ese período ya no está publicado.') && withdrawn.includes('Período SE 41–44 · 2026'))
  const empty = renderPublic(publicState(null, { notice: 'Ese período ya no está publicado.' }))
  assert.ok(empty.includes('Ese período ya no está publicado.') && empty.includes('La capa de casos por barrio no está publicada.'))
  assert.ok(!empty.includes('<select id="nb-period') && !empty.includes('Barrios con más casos'))
})

test('/mapa · Barrios: un error de red conserva el período anterior con aviso y «Reintentar»', () => {
  const html = renderPublic(publicState(NB_COUNTS(5, { published_blocks: TWO_BLOCKS }), { failedKey: '2026-7' }))
  assert.ok(html.includes('<div class="nb-period-error" role="alert"><span>No fue posible cargar ese período. Se mantiene el anterior.</span><button type="button">Reintentar</button></div>'))
  assert.match(html, /<option value="2026-11" selected="">/)
})

test('/mapa · Barrios: sin publicaciones, apagada o sin API no hay selector; sólo la delimitación', () => {
  for (const status of ['off', 'unavailable']) {
    const html = renderPublic(publicState(null, { status }))
    assert.ok(!html.includes('nb-period') && html.includes('La capa de casos por barrio no está publicada.'))
  }
})

test('controles de la capa «Barrios»: 44 px como mínimo, foco visible y sin desborde a 375 px', async () => {
  const css = await readFile(new URL('../src/components/NeighborhoodMap.css', import.meta.url), 'utf8')
  const rule = selector => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? ''
  for (const selector of ['.nb-ranking-toggle', '.nb-period select', '.nb-period-error button', '.nb-select select', '.nb-table-toggle'])
    assert.match(rule(selector), /min-height: 44px/, selector)
  for (const selector of ['.nb-ranking-toggle:focus-visible', '.nb-period select:focus-visible', '.nb-period button:focus-visible'])
    assert.ok(css.includes(selector), selector)
  assert.match(rule('.nb-period select'), /width: 100%; max-width: 22rem/)
  assert.match(rule('.nb-period'), /min-width: 0/)
  assert.match(rule('.nb-period-error'), /flex-wrap: wrap/)
})
