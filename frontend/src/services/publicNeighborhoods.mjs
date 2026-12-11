// Mapa público por barrio: funciones puras y lectura de la API pública (SPEC publicacion-mapa-barrios).
// La delimitación es un recurso estático ya aprobado (frontend/public/data, con hash en public-assets.json).
// Los casos llegan sólo por la API, como la foto que publicó el admin para un bloque de 4 SE: responde 404 con la
// publicación apagada o sin bloques publicados, y sin ella la UI muestra únicamente la delimitación. Cada barrio trae
// su cantidad desde el umbral, 0 sin casos o null por debajo del umbral («Menos de N»). Nunca hay coordenadas,
// cantidades por debajo del umbral ni total de la ciudad en estas respuestas.
import { discardBody, fetchRead } from './readRetry.mjs'

export const BOUNDARIES_URL = '/data/barrios_la_rioja_2025.geojson'
export const BOUNDARY_ATTRIBUTION = 'DGEyC 2025 · límites aproximados'
export const COUNTS_PATH = '/api/v1/public/neighborhood-counts'
export const COUNTS_TIMEOUT_MS = 5000
export const NOT_PUBLISHED_TEXT = 'La capa de casos por barrio no está publicada.'
export const FICTITIOUS_TEXT = 'Datos ficticios de demostración'
export const RANKING_TITLE = 'Barrios con más casos registrados'
export const RANKING_NOTE = 'Un número alto indica dónde reforzar la prevención y la eliminación de criaderos, no la responsabilidad de sus vecinos.'
export const RANKING_LIMIT = 10
export const RANKING_SUBTITLE = 'ordenados por cantidad de casos'
export const WITHDRAWN_TEXT = 'Ese período ya no está publicado.'
export const PERIOD_ERROR_TEXT = 'No fue posible cargar ese período. Se mantiene el anterior.'
export const SIN_CASOS = 'sin_casos'
export const MENOS_DEL_UMBRAL = 'menos_del_umbral'
// Escala secuencial de claro a oscuro para las bandas por encima del umbral: la más alta es siempre la más oscura.
export const RAMP = ['#f5c978', '#eb9a4f', '#c9553a', '#8e2a22']
export const NO_CASE_FILL = '#e6ebe9'
export const BELOW_THRESHOLD_FILL = '#fdf0cf'
const UNCLASSIFIED = { fill: '#cfd8d5', pattern: 'none' }
const API_URL = ((import.meta.env && import.meta.env.VITE_API_URL) || 'http://localhost:8000').replace(/\/$/, '')
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

// ---------------------------------------------------------------- textos y fechas

export function formatDay(iso) {
  if (typeof iso !== 'string' || !ISO_DATE.test(iso)) return ''
  const [year, month, day] = iso.split('-')
  return `${day}/${month}/${year}`
}

// Bloque n = SE 4n−3 a 4n (el 13 llega hasta el cierre del año, con la SE 53 si el año la tiene).
export function periodLabel(period) {
  const first = period.block * 4 - 3
  const range = period.block === 13 ? `SE ${first} al cierre del año` : `SE ${first}–${period.block * 4}`
  return `${range} · ${period.epi_year}`
}

export function periodText(period) {
  return `${periodLabel(period)} (${formatDay(period.start)} – ${formatDay(period.end)})`
}

// Fecha de actualización en horario de Argentina (el backend responde en UTC).
export function updatedText(iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric' })
}

// «Datos parciales hasta DD/MM/AAAA» cuando el bloque se publicó antes de su cierre; vacío si está completo.
export function partialText(period) {
  return period?.partial && formatDay(period.through) ? `Datos parciales hasta ${formatDay(period.through)}` : ''
}

// Cantidad en texto: «12 casos registrados», «1 caso registrado», «Sin casos registrados» o, por debajo del umbral,
// el rótulo de la clase («Menos de 5 casos registrados»). Sin `cases` usa sólo la clase.
export function casesText(code, label, cases) {
  if (code === SIN_CASOS || cases === 0) return 'Sin casos registrados'
  if (Number.isInteger(cases)) return cases === 1 ? '1 caso registrado' : `${cases} casos registrados`
  return `${label} casos registrados`
}

export function itemCasesText(item, classes) {
  return casesText(item.class, classLabel(classes, item.class), item.cases)
}

export function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])
}

// ---------------------------------------------------------------- clases y colores

export function classLabel(classes, code) {
  return classes.find(item => item.code === code)?.label ?? ''
}

export function bandsOf(classes) {
  return classes.filter(item => item.code !== SIN_CASOS && item.code !== MENOS_DEL_UMBRAL)
}

// Relleno y trama de una clase. «Sin casos» lleva trama diagonal y «Menos de U» puntos: la forma distingue
// las clases además del color. Las bandas usan la escala secuencial según su posición entre las bandas.
export function classStyle(code, classes) {
  if (code === SIN_CASOS) return { fill: NO_CASE_FILL, pattern: 'hatch' }
  if (code === MENOS_DEL_UMBRAL) return { fill: BELOW_THRESHOLD_FILL, pattern: 'dots' }
  const bands = bandsOf(classes)
  const index = bands.findIndex(item => item.code === code)
  if (index < 0) return UNCLASSIFIED
  const color = RAMP[Math.max(0, Math.min(index + RAMP.length - bands.length, RAMP.length - 1))]
  return { fill: color, pattern: 'none' }
}

export function legendEntries(classes) {
  return classes.map(item => ({ code: item.code, label: item.label, style: classStyle(item.code, classes) }))
}

function hasCases(item) {
  return item.class !== SIN_CASOS && item.cases !== 0
}

// Ranking por cantidad: sólo barrios con casos, en el orden que da la API (cantidad descendente; después los de
// «Menos de N» por nombre). `share` es el ancho de la barra, proporcional a los casos (el mayor = 100 %). Los de
// «Menos de N» no llevan posición, barra ni número: su lugar no debe delatar su cantidad.
export function rankingEntries(items, classes, limit = RANKING_LIMIT) {
  const shown = items.filter(hasCases)
  const top = Math.max(0, ...shown.map(item => (Number.isInteger(item.cases) ? item.cases : 0)))
  return shown.slice(0, limit).map(item => {
    const counted = Number.isInteger(item.cases)
    return {
      rank: counted ? item.rank : null,
      code: item.code,
      name: item.name,
      cases: counted ? item.cases : null,
      label: counted ? `${item.cases} ${item.cases === 1 ? 'caso' : 'casos'}` : classLabel(classes, item.class),
      share: counted && top ? Math.round((item.cases / top) * 100) : null,
    }
  })
}

export function casesWithCount(items) {
  return items.filter(hasCases).length
}

// Hay barrios por debajo del umbral entre los que tienen casos (el ranking aclara que van por orden alfabético).
export function hasBelowThreshold(items) {
  return items.some(item => hasCases(item) && item.cases === null)
}

// Los límites con review_status «dudoso» se muestran igual, con una nota discreta: el límite aproximado está en revisión.
export const REVIEW_NOTE = 'Límite aproximado en revisión'

// Tabla accesible: orden alfabético por barrio, con su cantidad en texto y la nota de revisión si corresponde.
export function tableRows(items, classes, review = new Set()) {
  return [...items]
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
    .map(item => ({ code: item.code, name: item.name, label: itemCasesText(item, classes), review: review.has(item.code) }))
}

export function tooltipHtml(name, item, classes, period, review = false) {
  const head = `<strong>${escapeHtml(name)}</strong>`
  const note = review ? `<br/><small class="nb-review">${REVIEW_NOTE}</small>` : ''
  if (!item) return `${head}${note}`
  const detail = `${escapeHtml(itemCasesText(item, classes))}<br/><small>${escapeHtml(periodLabel(period))}</small>`
  return `${head}<br/>${detail}${note}`
}

// ---------------------------------------------------------------- validación

export function validateBoundaries(body) {
  const valid = body && body.type === 'FeatureCollection' && Array.isArray(body.features) && body.features.length > 0
    && body.features.every(feature => typeof feature?.properties?.code === 'string' && typeof feature.properties.name === 'string')
  if (!valid) throw new Error('Delimitación de barrios inválida')
  return body
}

// `cases` es un entero >= 0 o null, y null sólo con la clase «Menos de N». `published_blocks` es opcional (la vista
// previa del admin no lo trae); si viene, se valida.
function validCases(item) {
  return item.cases === null ? item.class === MENOS_DEL_UMBRAL : Number.isInteger(item.cases) && item.cases >= 0
}

function validBlocks(blocks) {
  return blocks === undefined || (Array.isArray(blocks) && blocks.every(entry => Number.isInteger(entry?.epi_year)
    && Number.isInteger(entry.block) && entry.block >= 1 && entry.block <= 13))
}

export function validateCounts(body) {
  const valid = body && body.period && typeof body.period.start === 'string' && typeof body.period.end === 'string'
    && Array.isArray(body.classes) && body.classes.every(item => typeof item.code === 'string' && typeof item.label === 'string')
    && Array.isArray(body.items) && body.items.every(item => typeof item.code === 'string' && typeof item.name === 'string'
      && typeof item.class === 'string' && Number.isInteger(item.rank) && validCases(item))
    && validBlocks(body.published_blocks)
  if (!valid) throw new Error('Conteos por barrio inválidos')
  return body
}

// ---------------------------------------------------------------- lectura

export async function loadBoundaries(fetcher = fetch) {
  const response = await fetcher(BOUNDARIES_URL)
  if (!response.ok) throw new Error('No fue posible cargar la delimitación de barrios')
  return validateBoundaries(await response.json())
}

// Público: {status:'published', counts} con una foto publicada; {status:'off'} con 404 (publicación apagada, nada
// publicado o bloque despublicado) y {status:'unavailable'} si no responde (por ejemplo, en Vercel sin backend).
// Nunca lanza.
export async function loadNeighborhoodCounts({ query = '', fetcher = fetch, timeoutMs = COUNTS_TIMEOUT_MS } = {}) {
  try {
    const url = `${API_URL}${COUNTS_PATH}${query ? `?${query}` : ''}`
    const response = await fetchRead(url, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) }, { fetcher })
    if (response.status === 404) { discardBody(response); return { status: 'off' } }
    if (!response.ok) { discardBody(response); return { status: 'unavailable' } }
    return { status: 'published', counts: validateCounts(await response.json()) }
  } catch {
    return { status: 'unavailable' }
  }
}

// Período explícito de bloque (sin parámetros, la API responde el bloque publicado más reciente).
export function blockQuery(epiYear, block) {
  return new URLSearchParams({ epi_year: String(epiYear), block: String(block) }).toString()
}

// ---------------------------------------------------------------- selector de período (público)

export function periodKey(period) {
  return `${period.epi_year}-${period.block}`
}

// Opciones del selector «Período»: los bloques publicados, del más reciente al más antiguo, como los da la API.
export function publishedOptions(counts) {
  return (counts?.published_blocks ?? []).map(entry => ({
    key: periodKey(entry), epiYear: entry.epi_year, block: entry.block, label: periodLabel({ type: 'block', ...entry }),
  }))
}

// Resultado de elegir un período. `load(query)` es loadNeighborhoodCounts. Si el bloque elegido ya no está publicado
// (404) se pide el más reciente y se avisa; si tampoco hay otro, queda sólo la delimitación. Un fallo de red deja
// el mapa y el período anteriores.
//   {kind:'shown', counts, notice} · {kind:'empty', notice} · {kind:'error'}
export async function resolvePeriodChange(key, load) {
  const [epiYear, block] = key.split('-').map(Number)
  const chosen = await load(blockQuery(epiYear, block))
  if (chosen.status === 'published') return { kind: 'shown', counts: chosen.counts, notice: '' }
  if (chosen.status !== 'off') return { kind: 'error' }
  const latest = await load('')
  if (latest.status === 'published') return { kind: 'shown', counts: latest.counts, notice: WITHDRAWN_TEXT }
  if (latest.status === 'off') return { kind: 'empty', notice: WITHDRAWN_TEXT }
  return { kind: 'error' }
}

// Estado de la capa pública tras un cambio de período: {counts, status, pending, notice, failedKey}.
export function applyPeriodOutcome(state, outcome, key) {
  if (outcome.kind === 'shown') return { ...state, counts: outcome.counts, status: 'published', pending: null, notice: outcome.notice, failedKey: null }
  if (outcome.kind === 'empty') return { ...state, counts: null, status: 'off', pending: null, notice: outcome.notice, failedKey: null }
  return { ...state, pending: null, failedKey: key }
}

// Sólo la última elección aplica su respuesta: una respuesta tardía de una elección anterior se descarta (null).
export function latestOnly() {
  let last = 0
  return async task => {
    const id = ++last
    const result = await task()
    return id === last ? result : null
  }
}

// Bloques desde el de referencia hacia atrás (inclusive), para el selector del admin.
export function blockOptions(period, count = 6) {
  const options = []
  let year = period.epi_year
  let block = period.block
  for (let index = 0; index < count; index++) {
    options.push({ key: `${year}-${block}`, epiYear: year, block, label: periodLabel({ type: 'block', epi_year: year, block }) })
    block -= 1
    if (block < 1) { block = 13; year -= 1 }
  }
  return options
}
