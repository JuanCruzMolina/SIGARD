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

// Situación actual, Iteración D: NeighborhoodMap con el mismo render SSR. Sólo cambian Leaflet (stubs) y el
// import.meta.env del componente; las clases, las textos y el HTML son los del componente real. Fixtures ficticias.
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
const { NeighborhoodMap } = await import(url(neighborhoodCode))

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
// Los campos extra (conteo, coordenadas) simulan una respuesta que no debe mostrarse: el componente sólo lee clases.
const NB_COUNTS = (threshold = 5) => ({
  period: { type: 'block', epi_year: 2026, block: 11, start: '2026-10-26', end: '2026-11-22' },
  updated_at: '2026-11-20T12:00:00+00:00', threshold, classes: NB_CLASSES(threshold), fictitious: true,
  notice: 'Datos ficticios de demostración',
  items: [
    { code: 'barrio-a', name: 'Barrio A', class: '21+', rank: 1, count: 37, latitude: -29.4123 },
    { code: 'barrio-b', name: 'Barrio B', class: 'menos_del_umbral', rank: 2, count: 3, longitude: -66.8567 },
    { code: 'barrio-c', name: 'Barrio C', class: 'sin_casos', rank: 3, count: 0 },
  ],
})
const renderNeighborhoods = props => renderToStaticMarkup(React.createElement(NeighborhoodMap, { boundaries: NB_BOUNDARIES, ...props }))

test('mapa por barrio con U=5: clases, ranking, tabla accesible y aviso de período; sin conteos ni coordenadas', () => {
  const html = renderNeighborhoods({ counts: NB_COUNTS(5), fictitious: true })
  assert.ok(html.includes('Menos de 5') && html.includes('5–10') && html.includes('21+') && html.includes('Sin casos'))
  assert.ok(html.includes('Calor por barrio (casos)') && html.includes('role="switch"'))
  assert.ok(html.includes('Barrios con más casos registrados') && html.includes('ordenados por clase'))
  assert.ok(html.includes('Ver como tabla') && html.includes('<table') && html.includes('scope="col"') && html.includes('scope="row"'))
  assert.ok(html.includes('Barrio A') && html.includes('Casos registrados'))
  assert.ok(html.includes('Período SE 41–44 · 2026 (26/10/2026 – 22/11/2026)') && html.includes('DGEyC 2025 · límites aproximados'))
  assert.ok(html.includes('Datos ficticios de demostración'))
  assert.ok(html.includes('<pattern') && html.includes('nb-swatch-hatch') && html.includes('nb-swatch-dots'))
  // Ni conteos exactos, ni coordenadas, ni campos ajenos al contrato en el HTML.
  assert.ok(!/>37</.test(html) && !/>3</.test(html) && !html.includes('count') && !html.includes('latitude'))
  assert.ok(!/-29\.\d|-66\.\d/.test(html), 'sin coordenadas en el HTML')
  assert.ok(!html.includes('Menos de 8'))
  // Un solo límite «dudoso» en la fixture: la nota aparece una vez, en la tabla (en el tooltip, que va por Leaflet).
  assert.equal(html.split('Límite aproximado en revisión').length - 1, 1)
})

test('mapa por barrio con U=8: las clases vienen de la API, sin cifras fijas de U=5', () => {
  const html = renderNeighborhoods({ counts: NB_COUNTS(8) })
  assert.ok(html.includes('Menos de 8') && html.includes('8–10'))
  assert.ok(!html.includes('Menos de 5') && !html.includes('5–10'))
})

test('flag apagado (sin conteos): sólo delimitación, con texto neutro y sin calor, ranking ni tabla', () => {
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
