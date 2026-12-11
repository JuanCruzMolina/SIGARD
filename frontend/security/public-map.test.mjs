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
const replacements = {
  react: reactUrl,
  'react/jsx-runtime': new URL('../node_modules/react/jsx-runtime.js', import.meta.url).href,
  'react-leaflet': url(`import React from ${JSON.stringify(reactUrl)};
    export const MapContainer=({children})=>React.createElement('div',{},children);
    export const GeoJSON=({data,interactive=true})=>React.createElement('div',{'data-layer-count':data.features?.length || 1,'data-interactive':String(interactive)});
    export const useMap=()=>({fitBounds(){},setView(){}});`),
  leaflet: url("export default {geoJSON(data){return {getBounds(){return {isValid(){return Boolean(data?.features?.length || data?.type==='Feature')}}}}}}"),
  'leaflet/dist/leaflet.css': url(''),
  '../services/sigardData': new URL('../src/services/sigardData.js', import.meta.url).href,
  '../services/experimentalContract.mjs': new URL('../src/services/experimentalContract.mjs', import.meta.url).href,
  '../services/predictivePresentation.mjs': new URL('../src/services/predictivePresentation.mjs', import.meta.url).href,
}
const source = await readFile(new URL('../src/components/SigardComponents.jsx', import.meta.url), 'utf8')
const transformed = await transformWithOxc(source, 'SigardComponents.jsx', { jsx: { runtime: 'automatic' } })
const code = transformed.code.replace(/(['"])([^'"]+)\1/g, (original, quote, value) => replacements[value] ? JSON.stringify(replacements[value]) : original)
const { TerritorialMap } = await import(url(code))

// Fictional counts for the views TerritorialMap still serves (predictive viewer and demo).
function collection(count = 1.25) {
  return { type: 'FeatureCollection', features: Array.from({ length: 263 }, (_, i) => ({
    type: 'Feature', geometry: { type: 'Polygon', coordinates: [] },
    properties: { radio_id: String(i + 1).padStart(9, '0'), expected_count: count, estimate_status: 'available' },
  })).reverse() }
}
const render = props => {
  const geojson = props?.geojson || collection()
  const selected = geojson.features.find(feature => feature.properties.radio_id === props?.selectedRadio)?.properties
  const snapshotDetails = selected && React.createElement('p', {}, `Estimación ficticia: ${selected.expected_count}`)
  return renderToStaticMarkup(React.createElement(TerritorialMap, { geojson, view: 'snapshot_counts', snapshotDetails, ...props }))
}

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
  assert.ok(!html.includes('Estimación ficticia') && !html.includes('radio-details'))
})

test('selected code shows its detail from the current collection and outlines the radio', () => {
  const selectedRadio = '000000001'
  const html = render({ selectedRadio })
  assert.ok(html.includes(`value="${selectedRadio}" selected=""`))
  assert.ok(html.includes('<h2>Radio 000000001</h2>') && html.includes('Estimación ficticia: 1.25'))
  const changed = render({ selectedRadio, geojson: collection(3.5) })
  assert.ok(changed.includes('Estimación ficticia: 3.5') && !changed.includes('1.25'))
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
  assert.ok(!loading.includes('Estimación ficticia') && !loading.includes('data-layer-count'))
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

test('/mapa no longer requests the per-radio public data', async () => {
  // Mapa, App and the neighborhood components are the whole /mapa route; none of them asks for radio layers.
  const files = ['pages/Mapa.jsx', 'App.jsx', 'components/PublicNeighborhoods.jsx', 'components/NeighborhoodMap.jsx',
    'services/publicNeighborhoods.mjs', 'services/sigardData.js', 'components/SigardComponents.jsx']
  for (const file of files) {
    const source = await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /territorial_context\.geojson|experimental_spatial_history\.geojson|\/weeks\b|loadSigardData/, file)
  }
  const mapa = await readFile(new URL('../src/pages/Mapa.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(mapa, /Contexto territorial|Simulación espacial|Semana de corte|TemporalControls|TerritorialMap/)
  assert.match(mapa, /Casos de dengue por barrio/)
})

// Mapa por barrio (SPEC publicacion-mapa-barrios): NeighborhoodMap y PublicNeighborhoods con el mismo render SSR.
// Sólo cambian Leaflet (stubs), el import.meta.env del componente y el router (MemoryRouter real). Fixtures ficticias.
const neighborhoodSource = await readFile(new URL('../src/components/NeighborhoodMap.jsx', import.meta.url), 'utf8')
const neighborhoodTransformed = await transformWithOxc(neighborhoodSource.replace('import.meta.env.VITE_SIGARD_BASEMAP', 'undefined'), 'NeighborhoodMap.jsx', { jsx: { runtime: 'automatic' } })
const routerUrl = new URL('../node_modules/react-router-dom/dist/index.mjs', import.meta.url).href
const { MemoryRouter } = await import(routerUrl)
// El buscador es un módulo aparte del mapa: se transforma igual y se importa desde él.
const searchTransformed = await transformWithOxc(await readFile(new URL('../src/components/NeighborhoodSearch.jsx', import.meta.url), 'utf8'), 'NeighborhoodSearch.jsx', { jsx: { runtime: 'automatic' } })
const searchReplacements = { react: reactUrl, 'react/jsx-runtime': replacements['react/jsx-runtime'], '../services/publicNeighborhoods.mjs': new URL('../src/services/publicNeighborhoods.mjs', import.meta.url).href }
const searchUrl = url(searchTransformed.code.replace(/(['"])([^'"]+)\1/g, (original, quote, value) => searchReplacements[value] ? JSON.stringify(searchReplacements[value]) : original))
const neighborhoodReplacements = {
  react: reactUrl,
  './NeighborhoodSearch': searchUrl,
  'react/jsx-runtime': replacements['react/jsx-runtime'],
  'react-router-dom': routerUrl,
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

// Copia del mapa cuyo primer useState (el barrio elegido) arranca con el valor indicado: lo que dejaría un clic.
globalThis.__nbSelected = null
const selectedReact = url(`import * as React from ${JSON.stringify(reactUrl)};
  export * from ${JSON.stringify(reactUrl)};
  export function useState(initial) {
    const forced = globalThis.__nbSelected;
    const real = React.useState(initial);
    if (forced && !forced.used) { forced.used = true; return [forced.value, real[1]]; }
    return real;
  }`)
const selectedCode = neighborhoodCode.split(JSON.stringify(reactUrl)).join(JSON.stringify(selectedReact))
const { NeighborhoodMap: SelectedMap } = await import(url(selectedCode))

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

// Clases tal como las devuelve la API (count_classes en backend/app/neighborhood_counts.py): con rango min y max.
const NB_CLASSES = threshold => [
  { code: 'sin_casos', label: 'Sin casos', min: 0, max: 0 }, { code: 'menos_del_umbral', label: `Menos de ${threshold}`, min: 1, max: threshold - 1 },
  ...(threshold === 5 ? [{ code: '5-10', label: '5–10', min: 5, max: 10 }, { code: '11-20', label: '11–20', min: 11, max: 20 }, { code: '21+', label: '21+', min: 21, max: null }]
    : [{ code: '8-10', label: '8–10', min: 8, max: 10 }, { code: '11-20', label: '11–20', min: 11, max: 20 }, { code: '21+', label: '21+', min: 21, max: null }]),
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
    { code: 'barrio-a', name: 'BARRIO A', class: '21+', cases: 37, rank: 1, latitude: -29.4123 },
    { code: 'barrio-b', name: 'BARRIO B', class: 'menos_del_umbral', cases: null, rank: 2, longitude: -66.8567 },
    { code: 'barrio-c', name: 'BARRIO C', class: 'sin_casos', cases: 0, rank: 3 },
  ],
  published_blocks: [{ epi_year: 2026, block: 11 }],
  ...extra,
})
const inRouter = element => renderToStaticMarkup(React.createElement(MemoryRouter, null, element))
const renderNeighborhoods = props => inRouter(React.createElement(NeighborhoodMap, { boundaries: NB_BOUNDARIES, ...props }))
// Barrio elegido desde el arranque: el HTML de la tarjeta y la fila resaltada.
const renderSelected = (code, props) => {
  globalThis.__nbSelected = { value: code, used: false }
  try { return inRouter(React.createElement(SelectedMap, { boundaries: NB_BOUNDARIES, ...props })) } finally { globalThis.__nbSelected = null }
}
const card = html => html.slice(html.indexOf('class="nb-card-zone"'), html.indexOf('class="nb-map-frame"'))
const text = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

for (const threshold of [5, 8]) {
  test(`mapa por barrio con U=${threshold}: cantidad desde el umbral y «Menos de ${threshold}» por debajo en tabla y ranking`, () => {
    const html = renderNeighborhoods({ counts: NB_COUNTS(threshold), fictitious: true })
    const plain = text(html)
    assert.ok(html.includes(`Menos de ${threshold}`) && html.includes('21 o más') && html.includes('Sin casos'), 'la leyenda sale de los rangos')
    assert.ok(plain.includes(`Menos de ${threshold} Sin casos`) && html.indexOf('21 o más') < html.indexOf(`Menos de ${threshold}`), 'de mayor a menor, «Sin casos» al final')
    assert.ok(!html.includes('Capas del mapa') && !html.includes('role="switch"') && !html.includes('Límite de barrio'), 'sin capas ni línea de límite')
    assert.ok(html.includes('Barrios con más casos') && !html.includes('ordenados por cantidad'))
    assert.ok(html.includes('Ver como tabla') && html.includes('<table') && html.includes('scope="col"') && html.includes('scope="row"'))
    assert.ok(plain.includes('Barrio A 37 casos registrados'), 'la tabla muestra la cantidad')
    assert.ok(plain.includes(`Barrio B · Límite aproximado en revisión Menos de ${threshold} casos registrados`), 'por debajo del umbral, el rótulo')
    assert.ok(plain.includes('Barrio C Sin casos registrados'))
    assert.ok(plain.includes('1 Barrio A 37 casos'), 'el ranking numera y muestra la cantidad')
    assert.match(html, /<span style="width:100%;background:#8e2a22"><\/span>/, 'el mayor ocupa toda la barra, en el color de su clase')
    assert.ok(plain.includes(`Barrio B Menos de ${threshold}`) && !/\d+\s+Barrio B/.test(plain), '«Menos de N» sin posición')
    assert.ok(html.includes(`Los barrios con menos de ${threshold} casos van al final, por orden alfabético.`))
    assert.ok(plain.includes('Del 26/10/2026 al 22/11/2026') && plain.includes('Actualizado el 20/11/2026') && plain.includes('DGEyC 2025'))
    assert.ok(html.includes('Datos ficticios de demostración'))
    assert.ok(html.includes('<pattern') && html.includes('nb-swatch-dots') && !html.includes('nb-swatch-hatch'), 'sin trama diagonal: «Sin casos» es liso')
    assert.ok(!html.includes('latitude') && !/-29\.\d|-66\.\d/.test(html), 'sin coordenadas en el HTML')
    assert.ok(!html.includes(`Menos de ${threshold === 5 ? 8 : 5}`))
    assert.ok(!html.includes('Datos parciales'), 'sin aviso parcial en un bloque completo')
    assert.ok(!/total/i.test(plain), 'nunca muestra el total de la ciudad')
    assert.ok(!/(^|\D)[1-4] casos? registrados?/.test(plain), 'nunca una cantidad de 1 a 4')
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
  assert.ok(html.includes('13 de 13 barrios tienen casos registrados'))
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

test('sin publicación: encabezado del estado, límites, enlace a Ayuda y reportes y sin calor, ranking ni tabla', () => {
  const html = renderNeighborhoods({ counts: null })
  assert.ok(html.includes('Todavía no hay datos publicados'))
  assert.ok(text(html).includes('Cuando el equipo de salud publique un período, acá vas a ver los casos por barrio. Mientras tanto podés buscar tu barrio en el mapa.'))
  assert.ok(html.includes('href="/prevencion"') && html.includes('class="nb-empty-link"') && html.includes('Ver ayuda y reportes'), 'enlace a Ayuda y reportes')
  assert.ok(html.indexOf('nb-empty') < html.indexOf('role="combobox"'), 'en una columna, el mensaje va arriba del buscador')
  assert.ok(!html.includes('Barrios con más casos') && !html.includes('<table') && !html.includes('Ver como tabla') && !html.includes('nb-legend'))
  assert.ok(!html.includes('role="alert"') && !html.includes('Menos de') && !html.includes('Capas del mapa'))
  assert.ok(renderNeighborhoods({ counts: null, countsLoading: true }).includes('Consultando casos por barrio…'))
  assert.ok(!renderNeighborhoods({ counts: null, countsLoading: true }).includes('Todavía no hay datos publicados'), 'mientras carga, sin el mensaje de «no publicado»')
})

test('vista previa del admin: sin conmutadores públicos, ranking opcional, nota y leyenda de la vista previa', () => {
  const withRanking = renderNeighborhoods({ counts: NB_COUNTS(5), preview: true, showRanking: true, caption: 'Vista previa interna' })
  assert.ok(!withRanking.includes('role="switch"') && withRanking.includes('Vista previa interna'))
  assert.ok(withRanking.includes('Barrios con más casos') && withRanking.includes('class="nb nb-preview"'))
  const withoutRanking = renderNeighborhoods({ counts: NB_COUNTS(5), preview: true, showRanking: false })
  assert.ok(!withoutRanking.includes('Barrios con más casos') && withoutRanking.includes('Ver como tabla'))
})

test('sin delimitación todavía, el componente informa la carga en vez de fallar', () => {
  const html = renderToStaticMarkup(React.createElement(NeighborhoodMap, { boundaries: null, counts: null }))
  assert.ok(html.includes('Cargando delimitación de barrios') && !html.includes('role="alert"'))
})

test('tarjeta del barrio elegido: cantidad, «Menos de N», «Sin casos» y sin publicaciones; la nota de revisión sólo si aplica', () => {
  const counts = NB_COUNTS(5)
  const count = card(renderSelected('barrio-a', { counts }))
  assert.ok(count.includes('<strong>37</strong>') && text(count).includes('37 casos registrados') && text(count).includes('SE 41–44 · 2026'))
  assert.ok(!count.includes('Límite aproximado'))
  const below = card(renderSelected('barrio-b', { counts }))
  assert.ok(text(below).includes('Menos de 5 casos registrados') && below.includes('Límite aproximado en revisión') && !below.includes('<strong>'))
  const none = card(renderSelected('barrio-c', { counts }))
  assert.ok(text(none).includes('Sin casos registrados') && !none.includes('Límite aproximado'))
  const unpublished = card(renderSelected('barrio-a', { counts: null }))
  assert.ok(unpublished.includes('Sin datos publicados') && unpublished.includes('Todavía no hay un período publicado.'))
  assert.ok(renderSelected('barrio-a', { counts }).includes('aria-live="polite"'), 'la zona de la tarjeta existe siempre')
  assert.ok(!card(renderNeighborhoods({ counts })).includes('nb-card-name'), 'sin barrio elegido no hay tarjeta')
})

test('aviso del ranking solo con barrios debajo del umbral; títulos h2 en /mapa y h3 en la vista previa', () => {
  const onlyCases = NB_COUNTS(5, { items: [{ code: 'barrio-a', name: 'BARRIO A', class: '21+', cases: 37, rank: 1 }] })
  assert.ok(!renderNeighborhoods({ counts: onlyCases }).includes('van al final'), 'sin «Menos de N» en la lista no hay aviso')
  assert.match(renderNeighborhoods({ counts: NB_COUNTS(5) }), /<h2 id="[^"]+" class="nb-title">Barrios con más casos<\/h2>/)
  const preview = renderNeighborhoods({ counts: NB_COUNTS(5), preview: true })
  assert.match(preview, /<h3 id="[^"]+" class="nb-title">Barrios con más casos<\/h3>/)
  assert.match(preview, /<h4 class="nb-sub">Qué muestra<\/h4>/)
})

test('fila resaltada: el barrio elegido en el ranking tiene su clase, sin marcar a los demás', () => {
  const html = renderSelected('barrio-a', { counts: NB_COUNTS(5) })
  assert.ok(html.includes('<button type="button" class="nb-rank-row is-selected" aria-current="true">'), 'el botón elegido lleva aria-current')
  assert.equal((html.match(/is-selected/g) || []).length, 1)
  assert.equal((html.match(/aria-current/g) || []).length, 1)
  assert.ok(!renderNeighborhoods({ counts: NB_COUNTS(5) }).includes('is-selected'))
})

test('el nombre del barrio se muestra con mayúscula inicial (displayName) en el buscador, la tarjeta y el ranking', () => {
  const html = renderSelected('barrio-a', { counts: NB_COUNTS(5) })
  assert.ok(html.includes('value="Barrio A"') && !html.includes('BARRIO A'))
  assert.ok(card(html).includes('Barrio A') && !card(html).includes('BARRIO A'))
  assert.ok(html.includes('<span class="nb-rank-name">Barrio A</span>'))
})

// ---------------------------------------------------------------- /mapa · «Barrios»: PublicNeighborhoods

const TWO_BLOCKS = [{ epi_year: 2026, block: 11 }, { epi_year: 2026, block: 7 }]
const publicState = (counts, extra = {}) => ({ boundaries: NB_BOUNDARIES, boundaryError: false, status: counts ? 'published' : 'off', counts, pending: null, notice: '', failedKey: null, ...extra })
function renderPublic(value, intro) {
  globalThis.__nbPublicState = { value, used: false }
  try { return inRouter(React.createElement(PublicNeighborhoods, { intro })) } finally { globalThis.__nbPublicState = null }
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

test('/mapa · Barrios: el encabezado (intro) se muestra también mientras carga y si falla la delimitación', () => {
  const intro = React.createElement('h1', null, 'Encabezado fijo')
  const loading = renderPublic({ ...publicState(null), boundaries: null, status: 'loading' }, intro)
  assert.ok(loading.includes('Encabezado fijo') && loading.includes('Cargando delimitación de barrios'))
  const failed = renderPublic({ ...publicState(null), boundaries: null, boundaryError: true }, intro)
  assert.ok(failed.includes('Encabezado fijo') && failed.includes('role="alert"'))
  assert.ok(renderPublic(publicState(NB_COUNTS(5)), intro).indexOf('Encabezado fijo') < renderPublic(publicState(NB_COUNTS(5)), intro).indexOf('<section class="nb"'))
})

test('/mapa · Barrios: con un solo bloque publicado el período se muestra como texto', () => {
  const html = renderPublic(publicState(NB_COUNTS(5)))
  assert.ok(text(html).includes('Período: SE 41–44 · 2026'))
  assert.ok(!html.includes('>Período</label>'))
})

test('/mapa · Barrios: show_ranking de la foto decide el ranking; ficticio mantiene su aviso', () => {
  assert.ok(renderPublic(publicState(NB_COUNTS(5))).includes('Barrios con más casos'))
  const hidden = renderPublic(publicState(NB_COUNTS(5, { show_ranking: false })))
  assert.ok(!hidden.includes('Barrios con más casos') && hidden.includes('Ver como tabla'))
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
  assert.ok(html.includes('Cargando el período elegido…') && text(html).includes('Del 26/10/2026 al 22/11/2026'))
})

test('/mapa · Barrios: período despublicado avisa; sin ninguno queda sólo la delimitación', () => {
  const withdrawn = renderPublic(publicState(NB_COUNTS(5), { notice: 'Ese período ya no está publicado.' }))
  assert.ok(withdrawn.includes('Ese período ya no está publicado.') && text(withdrawn).includes('Período: SE 41–44 · 2026'))
  const empty = renderPublic(publicState(null, { notice: 'Ese período ya no está publicado.' }))
  assert.ok(empty.includes('Ese período ya no está publicado.') && empty.includes('Todavía no hay datos publicados'))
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
    assert.ok(!html.includes('nb-period') && html.includes('Todavía no hay datos publicados'))
  }
})

test('controles de la capa «Barrios»: 44 px como mínimo, foco visible y sin desborde a 375 px', async () => {
  const css = await readFile(new URL('../src/components/NeighborhoodMap.css', import.meta.url), 'utf8')
  const rule = selector => css.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? ''
  for (const selector of ['.nb-ranking-toggle', '.nb-period-error button', '.nb-table-toggle', '.nb-empty-link', '.nb-rank-row', '.nb-search-clear', '.nb-copy', '.nb-search-pop li'])
    assert.match(rule(selector), /min-height: 44px/, selector)
  assert.match(rule('.nb-period select'), /min-height: 48px; width: 100%/, '.nb-period select a 48 px como en el diseño')
  assert.match(rule('.nb-search input'), /height: 48px/, 'el buscador mide 48 px como el select que reemplaza')
  assert.match(rule('.nb-search-clear'), /width: 44px; height: 44px/)
  for (const selector of ['.nb-ranking-toggle:focus-visible', '.nb-period select:focus-visible', '.nb-period button:focus-visible', '.nb-empty-link:focus-visible', '.nb-search input:focus-visible', '.nb-rank-row:focus-visible', '.nb-copy:focus-visible'])
    assert.ok(css.includes(selector), selector)
  assert.match(rule('.nb-period select'), /width: 100%/)
  assert.match(rule('.nb-period'), /min-width: 0/)
  assert.match(rule('.nb-period-error'), /flex-wrap: wrap/)
  assert.match(rule('.nb-map .leaflet-bar a'), /width: 44px; height: 44px/, 'botones de zoom de 44 px')
  assert.match(css, /\.nb-map \.leaflet-tile-pane \{ ?filter: saturate/, 'calles atenuadas sólo sobre la capa de calles')
  assert.ok(!/\.leaflet-control-attribution \{[^}]*display: none/.test(css), 'la atribución sigue visible')
})

// ---------------------------------------------------------------- buscador, ranking conectado y enlace compartible

const nbModule = await import(new URL('../src/services/publicNeighborhoods.mjs', import.meta.url).href)
const { searchNeighborhoods, readMapParams, writeMapParams } = nbModule
const NAMES = [
  { code: 'villa-nueva', name: 'VILLA NUEVA' }, { code: 'nueva-esperanza', name: 'NUEVA ESPERANZA' }, { code: 'alberdi', name: 'ALBERDI' },
  { code: 'barrio-norte', name: 'BARRIO NORTE' }, { code: 'ñandú', name: 'ÑANDÚ' }, { code: 'la-nueva', name: 'LA NUEVA ERA' },
  { code: 'san-nicolas', name: 'SAN NICOLÁS' }, { code: 'nicolas-avellaneda', name: 'NICOLÁS AVELLANEDA' },
]

test('searchNeighborhoods: sin mayúsculas ni tildes, vacío da [], con el nombre para mostrar', () => {
  assert.deepEqual(searchNeighborhoods(NAMES, ''), [])
  assert.deepEqual(searchNeighborhoods(NAMES, '   '), [])
  assert.deepEqual(searchNeighborhoods(NAMES, 'nicolas').map(r => r.code), ['nicolas-avellaneda', 'san-nicolas'])
  assert.deepEqual(searchNeighborhoods(NAMES, 'NICOLÁS').map(r => r.code), ['nicolas-avellaneda', 'san-nicolas'])
  assert.deepEqual(searchNeighborhoods(NAMES, '  alber '), [{ code: 'alberdi', name: 'Alberdi' }])
  assert.deepEqual(searchNeighborhoods(NAMES, 'nandu'), [{ code: 'ñandú', name: 'Ñandú' }], 'ñ y tildes se comparan sin marcas')
  assert.deepEqual(searchNeighborhoods(NAMES, 'zzz'), [])
})

test('searchNeighborhoods: primero empiezan con el texto, luego una palabra, al final lo contienen; alfabético y con límite', () => {
  // «nueva»: empieza → NUEVA ESPERANZA; palabra → LA NUEVA ERA, VILLA NUEVA (alfabético por nombre original).
  assert.deepEqual(searchNeighborhoods(NAMES, 'nueva').map(r => r.code), ['nueva-esperanza', 'la-nueva', 'villa-nueva'])
  // «ar»: nadie empieza ni tiene una palabra que empiece; lo contienen BARRIO NORTE... y NICOLÁS no (no tiene «ar»).
  assert.deepEqual(searchNeighborhoods(NAMES, 'ar').map(r => r.code), ['barrio-norte'])
  const many = Array.from({ length: 20 }, (_, i) => ({ code: `b${i}`, name: `BARRIO ${String(i).padStart(2, '0')}` }))
  assert.equal(searchNeighborhoods(many, 'barrio').length, 6, 'límite por defecto de 6')
  assert.equal(searchNeighborhoods(many, 'barrio', 2).length, 2)
  assert.deepEqual(searchNeighborhoods(many, 'barrio', 2).map(r => r.code), ['b0', 'b1'])
})

test('readMapParams: sólo valores con la forma esperada; el resto es null', () => {
  assert.deepEqual(readMapParams('?periodo=2026-3&barrio=10-de-junio'), { periodo: '2026-3', barrio: '10-de-junio' })
  assert.deepEqual(readMapParams(''), { periodo: null, barrio: null })
  for (const bad of ['2026-0', '2026-14', '26-3', '2026-03', '2026-3x', 'abc', '2026-'])
    assert.equal(readMapParams(`?periodo=${bad}`).periodo, null, bad)
  for (const bad of ['BARRIO', 'a b', 'a_b', 'a'.repeat(61), '%3Cscript%3E', ''])
    assert.equal(readMapParams(`?barrio=${bad}`).barrio, null, bad)
  assert.equal(readMapParams(`?barrio=${'a'.repeat(60)}`).barrio, 'a'.repeat(60))
  assert.equal(readMapParams('?periodo=2026-13').periodo, '2026-13')
})

test('writeMapParams: conserva los demás parámetros, quita los vacíos y no agrega los del visor', () => {
  assert.equal(writeMapParams('', { periodo: '2026-3', barrio: 'alberdi' }), '?periodo=2026-3&barrio=alberdi')
  assert.equal(writeMapParams('?ver=barrios', { periodo: '2026-3', barrio: null }), '?ver=barrios&periodo=2026-3')
  assert.equal(writeMapParams('?periodo=2026-3&barrio=a&ver=barrios', { periodo: null, barrio: '' }), '?ver=barrios')
  assert.equal(writeMapParams('?periodo=2026-3&barrio=a', { periodo: '2026-4', barrio: 'b' }), '?periodo=2026-4&barrio=b')
  assert.equal(writeMapParams('?periodo=2026-3', { periodo: null, barrio: null }), '')
  assert.equal(writeMapParams('', {}), '')
  for (const written of [writeMapParams('', { periodo: '2026-3', barrio: 'x' }), writeMapParams('?ver=barrios', { periodo: '2026-3', barrio: 'x' })])
    assert.doesNotMatch(written, /anio|se=|vista|metodo|capa|radio|modelo/)
})

test('buscador: combobox ARIA, un solo punto de Tab y sin select de barrios', () => {
  const html = renderNeighborhoods({ counts: NB_COUNTS(5) })
  assert.match(html, /<label for="(nb-search-[^"]+)">Buscá tu barrio<\/label>/)
  const input = html.match(/<input [^>]*role="combobox"[^>]*>/)[0]
  assert.ok(input.includes('aria-expanded="false"') && /aria-controls="nb-search-list-[^"]+"/.test(input) && input.includes('aria-autocomplete="list"'))
  assert.ok(input.includes('placeholder="Escribí el nombre del barrio"') && input.includes('autoComplete="off"'))
  assert.equal((html.match(/role="combobox"/g) || []).length, 1)
  assert.ok(!html.includes('aria-activedescendant'), 'sin lista abierta no hay opción activa')
  assert.ok(html.includes('<svg class="nb-search-icon"') && html.includes('aria-hidden="true"'))
  assert.ok(!html.includes('<select id="nb-select') && !html.includes('Seleccioná un barrio'))
  assert.ok(!html.includes('Limpiar búsqueda'), 'sin barrio elegido no hay botón de limpiar')
  assert.ok(html.includes('role="status" aria-live="polite"'), 'anuncia resultados')
  // En la vista previa del admin también reemplaza al select, y sin publicaciones sigue activo.
  assert.equal((renderNeighborhoods({ counts: NB_COUNTS(5), preview: true }).match(/role="combobox"/g) || []).length, 1)
  assert.equal((renderNeighborhoods({ counts: null }).match(/role="combobox"/g) || []).length, 1)
})

test('barrio elegido: el campo muestra su nombre, hay botón de limpiar y las filas del ranking son botones', () => {
  const html = renderSelected('barrio-a', { counts: NB_COUNTS(5) })
  assert.ok(html.includes('value="Barrio A"') && html.includes('aria-label="Limpiar búsqueda"'))
  const rows = html.match(/<button type="button" class="nb-rank-row[^"]*"[^>]*>/g) || []
  assert.equal(rows.length, 2, 'Barrio A (con cantidad) y Barrio B («Menos de 5») son botones; Sin casos no está en el ranking')
  assert.equal(rows.filter(row => row.includes('aria-current="true"')).length, 1)
  assert.ok(!html.includes('<li class="nb-rank-row'), 'la fila entera es el botón, dentro de su li')
})

test('«Copiar enlace a este barrio»: sólo con shareUrl, dentro de la tarjeta y nunca en la vista previa del admin', () => {
  const share = code => 'https://sigard.example/mapa?periodo=2026-11&barrio=' + code
  const withLink = renderSelected('barrio-a', { counts: NB_COUNTS(5), shareUrl: share })
  assert.ok(card(withLink).includes('Copiar enlace a este barrio') && card(withLink).includes('class="nb-copy"'))
  assert.ok(!withLink.includes('nb-copy-manual'), 'el campo de respaldo aparece sólo si falla la copia')
  assert.ok(!renderSelected('barrio-a', { counts: NB_COUNTS(5) }).includes('Copiar enlace'), 'sin shareUrl no hay botón')
  assert.ok(!renderNeighborhoods({ counts: NB_COUNTS(5), shareUrl: share }).includes('Copiar enlace'), 'sin barrio elegido no hay botón')
  assert.ok(!renderSelected('barrio-a', { counts: NB_COUNTS(5), preview: true }).includes('Copiar enlace'), 'la vista previa no pasa shareUrl')
  assert.ok(card(renderSelected('barrio-a', { counts: null, shareUrl: share })).includes('Copiar enlace'), 'también sin publicaciones')
})

test('un barrio que no está en la delimitación no se muestra como elegido', () => {
  const html = renderSelected('barrio-inexistente', { counts: NB_COUNTS(5), shareUrl: code => 'https://sigard.example/' + code })
  assert.ok(!html.includes('is-selected') && !html.includes('aria-current') && !html.includes('Limpiar búsqueda') && !html.includes('Copiar enlace'))
})

test('el buscador nunca ofrece una cantidad de 1 a 4 ni un total', async () => {
  const { shortCasesText } = nbModule
  const classes = NB_CLASSES(5)
  assert.equal(shortCasesText({ class: '21+', cases: 37 }, classes), '37 casos')
  assert.equal(shortCasesText({ class: '5-10', cases: 5 }, classes), '5 casos')
  assert.equal(shortCasesText({ class: 'menos_del_umbral', cases: null }, classes), 'Menos de 5')
  assert.equal(shortCasesText({ class: 'sin_casos', cases: 0 }, classes), 'Sin casos')
  assert.equal(shortCasesText(undefined, classes), '')
  const source = await readFile(new URL('../src/components/NeighborhoodSearch.jsx', import.meta.url), 'utf8')
  assert.ok(!/total/i.test(source))
})
