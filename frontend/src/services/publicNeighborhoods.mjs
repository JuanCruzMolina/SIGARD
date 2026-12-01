// Mapa público por barrio (Situación actual, Iteración D): funciones puras y lectura de la API pública.
// La delimitación es un recurso estático ya aprobado (frontend/public/data, con hash en public-assets.json).
// Los conteos llegan sólo por la API: responde 404 mientras el flag está apagado, y sin ella la UI muestra
// únicamente la delimitación. Nunca hay coordenadas ni conteos exactos en estas respuestas.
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
  if (period.type === 'week') return `SE ${period.epi_week} · ${period.epi_year}`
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

export function casesText(code, label) {
  return code === SIN_CASOS ? 'Sin casos registrados' : `${label} casos registrados`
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

// Ranking por clase: sólo barrios con casos, en el orden que da la API (clase descendente, luego nombre).
// `share` es el ancho de la barra: posición de la clase en la escala, no un conteo.
export function rankingEntries(items, classes, limit = RANKING_LIMIT) {
  const scale = classes.filter(item => item.code !== SIN_CASOS)
  return items
    .filter(item => item.class !== SIN_CASOS)
    .slice(0, limit)
    .map(item => {
      const index = scale.findIndex(entry => entry.code === item.class)
      return {
        rank: item.rank,
        code: item.code,
        name: item.name,
        label: classLabel(classes, item.class),
        share: scale.length && index >= 0 ? Math.round(((index + 1) / scale.length) * 100) : 0,
      }
    })
}

export function casesWithCount(items) {
  return items.filter(item => item.class !== SIN_CASOS).length
}

// Los límites con review_status «dudoso» se muestran igual, con una nota discreta: el límite aproximado está en revisión.
export const REVIEW_NOTE = 'Límite aproximado en revisión'

// Tabla accesible: orden alfabético por barrio, con su clase en texto y la nota de revisión si corresponde.
export function tableRows(items, classes, review = new Set()) {
  return [...items]
    .sort((a, b) => a.name.localeCompare(b.name, 'es'))
    .map(item => ({
      code: item.code, name: item.name, label: casesText(item.class, classLabel(classes, item.class)), review: review.has(item.code),
    }))
}

export function tooltipHtml(name, item, classes, period, review = false) {
  const head = `<strong>${escapeHtml(name)}</strong>`
  const note = review ? `<br/><small class="nb-review">${REVIEW_NOTE}</small>` : ''
  if (!item) return `${head}${note}`
  const detail = `${escapeHtml(casesText(item.class, classLabel(classes, item.class)))}<br/><small>${escapeHtml(periodLabel(period))}</small>`
  return `${head}<br/>${detail}${note}`
}

// ---------------------------------------------------------------- validación

export function validateBoundaries(body) {
  const valid = body && body.type === 'FeatureCollection' && Array.isArray(body.features) && body.features.length > 0
    && body.features.every(feature => typeof feature?.properties?.code === 'string' && typeof feature.properties.name === 'string')
  if (!valid) throw new Error('Delimitación de barrios inválida')
  return body
}

export function validateCounts(body) {
  const valid = body && body.period && typeof body.period.start === 'string' && typeof body.period.end === 'string'
    && Array.isArray(body.classes) && body.classes.every(item => typeof item.code === 'string' && typeof item.label === 'string')
    && Array.isArray(body.items) && body.items.every(item => typeof item.code === 'string' && typeof item.name === 'string'
      && typeof item.class === 'string' && Number.isInteger(item.rank))
  if (!valid) throw new Error('Conteos por barrio inválidos')
  return body
}

// ---------------------------------------------------------------- lectura

export async function loadBoundaries(fetcher = fetch) {
  const response = await fetcher(BOUNDARIES_URL)
  if (!response.ok) throw new Error('No fue posible cargar la delimitación de barrios')
  return validateBoundaries(await response.json())
}

// Público: {status:'published', counts} con la API activa; {status:'off'} con 404 (flag apagado) y
// {status:'unavailable'} si no responde (por ejemplo, en Vercel sin backend). Nunca lanza.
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

// Período explícito de bloque (sin parámetros, la API usa el último bloque cerrado).
export function blockQuery(epiYear, block) {
  return new URLSearchParams({ period: 'block', epi_year: String(epiYear), block: String(block) }).toString()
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
