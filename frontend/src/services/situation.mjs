// Situación actual (admin, Iteración A): cliente y helpers puros de /api/v1/admin/situation.
// El transporte (apiRequest de citizenReports.js) se inyecta en createSituationApi: así este módulo no
// importa la app (demoMode, import.meta.env) y sus pruebas corren con node:test.
// Sólo se envían los parámetros que la API admite; cualquier otro se rechaza antes de pedirlo.
import { epiWeekOf } from './adminShell.mjs'
import { parseCoordinateValue } from './coordinates.mjs'
import { REPORT_BOUNDS } from './citizenReportValidation.mjs'
import { periodLabel, updatedText } from './publicNeighborhoods.mjs'

export const SITUATION_BASE = '/api/v1/admin/situation'
export const WINDOW_DAYS = { min: 8, max: 12, default: 10 }
// Años epidemiológicos del calendario validado (backend/app/epi_calendar.py).
export const CALENDAR_YEARS = { min: 2020, max: 2026 }
export const PERIOD_FILTERS = ['epi_year', 'epi_week', 'confirmed_from', 'confirmed_to', 'window_days']
export const CASE_FILTERS = [...PERIOD_FILTERS, 'neighborhood_id', 'status', 'include_outside_window']
const WEATHER_FIELDS = ['epi_year', 'epi_week', 'temp_max', 'temp_min', 'temp_mean', 'rain', 'rain_days', 'humidity_mean', 'source']
// Campos de la carga manual (POST /cases) y de la edición (PATCH /cases/{id}): ninguno más, como en la API.
export const CASE_CREATE_FIELDS = ['latitude', 'longitude', 'address', 'neighborhood_id', 'confirmed_on', 'symptoms_on', 'notified_on', 'epi_year', 'epi_week', 'classification']
export const CASE_UPDATE_FIELDS = ['address', 'neighborhood_id', 'confirmed_on', 'symptoms_on', 'epi_year', 'epi_week']
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
// Colores de los pines (tokens de App.css). La forma distingue los estados; el color no es el único canal.
const TEAL = '#087b75', NAVY = '#123a3d', PAPER = '#fffefa', GOLD_DEEP = '#8a6515'

export function clampWindowDays(value) {
  const number = Number(value)
  if (!Number.isInteger(number)) return WINDOW_DAYS.default
  return Math.min(WINDOW_DAYS.max, Math.max(WINDOW_DAYS.min, number))
}

// Query string con allowlist. Valores vacíos o «false» se omiten; los inválidos lanzan error.
export function situationQuery(filters = {}, allowed = CASE_FILTERS) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (!allowed.includes(key)) throw new Error(`Filtro no permitido: ${key}`)
    if (value === undefined || value === null || value === '' || value === false) continue
    if (key === 'epi_year' || key === 'epi_week' || key === 'neighborhood_id') {
      if (!Number.isInteger(value) || value < 1) throw new Error(`Valor inválido para ${key}`)
      query.set(key, String(value))
    } else if (key === 'confirmed_from' || key === 'confirmed_to') {
      if (!ISO_DATE.test(value)) throw new Error(`Fecha inválida para ${key}`)
      query.set(key, value)
    } else if (key === 'window_days') {
      query.set(key, String(clampWindowDays(value)))
    } else if (key === 'status') {
      if (!['activo', 'retirado'].includes(value)) throw new Error('Estado inválido')
      query.set(key, value)
    } else if (key === 'include_outside_window') {
      if (value !== true) throw new Error('include_outside_window sólo admite true')
      query.set(key, 'true')
    }
  }
  const hasYear = query.has('epi_year'), hasWeek = query.has('epi_week')
  if (hasYear !== hasWeek) throw new Error('Año y semana epidemiológica deben indicarse juntos')
  return query.toString()
}

function calendarYear(year) {
  return Number.isInteger(year) && year >= CALENDAR_YEARS.min && year <= CALENDAR_YEARS.max
}

// Bloque de 4 semanas publicable: año del calendario validado y bloque de 1 a 13.
function publicationBlock(epiYear, block) {
  if (!calendarYear(epiYear)) throw new Error('Año epidemiológico inválido')
  if (!Number.isInteger(block) || block < 1 || block > 13) throw new Error('Bloque inválido')
}

function caseId(id) {
  if (!Number.isInteger(id) || id < 1) throw new Error('Identificador de caso inválido')
  return id
}

// Campos que la API de clima acepta; cualquier otro se rechaza.
export function weatherPayload(values) {
  for (const key of Object.keys(values)) if (!WEATHER_FIELDS.includes(key)) throw new Error(`Campo de clima no permitido: ${key}`)
  return { ...values }
}

// Payload de POST /cases. Sólo los campos de la API; la SE va completa o no va.
export function caseCreatePayload(values) {
  for (const key of Object.keys(values)) if (!CASE_CREATE_FIELDS.includes(key)) throw new Error(`Campo de caso no permitido: ${key}`)
  if ((values.epi_year === undefined) !== (values.epi_week === undefined)) throw new Error('Año y semana epidemiológica deben indicarse juntos')
  return { ...values }
}

// Payload de PATCH /cases/{id}: sólo los cambios (la API exige al menos uno y la SE completa).
export function caseUpdatePayload(changes) {
  for (const key of Object.keys(changes)) if (!CASE_UPDATE_FIELDS.includes(key)) throw new Error(`Campo de caso no permitido: ${key}`)
  if (Object.keys(changes).length === 0) throw new Error('No hay cambios para guardar')
  if (('epi_year' in changes) !== ('epi_week' in changes)) throw new Error('Año y semana epidemiológica deben enviarse juntos')
  return { ...changes }
}

// Cliente de rutas. `request(path, options)` debe devolver la respuesta JSON o lanzar con `status`.
// `upload(path, options)` (multipart, JSON) y `download(path, options)` (Blob) sólo hacen falta en la importación
// SISA (Iteración C); se inyectan igual que `request`.
export function createSituationApi(request, { upload, download } = {}) {
  const call = async (token, path, options = {}) => request(`${SITUATION_BASE}${path}`, {
    ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers },
  })
  const withQuery = query => (query ? `?${query}` : '')
  return {
    neighborhoods: async (token, options) => call(token, '/neighborhoods', options),
    // Barrio sugerido para un punto (punto-en-polígono en el servidor). Sin red externa.
    locateNeighborhood: async (token, lat, lng, options) => {
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('Coordenadas inválidas')
      return call(token, `/neighborhoods/locate?${new URLSearchParams({ lat: String(lat), lng: String(lng) })}`, options)
    },
    // Alta manual: POST con origen manual; la SE sólo se envía si el usuario la cambió.
    createCase: async (token, values, options) => call(token, '/cases', {
      ...options, method: 'POST', body: JSON.stringify(caseCreatePayload(values)),
    }),
    // Vista previa del mapa público por barrio: lo que vería el público al publicar ahora, más las cantidades
    // exactas sólo para el equipo. `query` es blockQuery(año, bloque); sin query, el bloque en curso.
    neighborhoodPreview: async (token, query = '', options) => call(token, `/public-preview${query ? `?${query}` : ''}`, options),
    // Publicación del mapa por barrio: bloques con su estado, publicar o actualizar la foto y despublicarla.
    publications: async (token, options) => call(token, '/publications', options),
    publishBlock: async (token, { epi_year, block, show_ranking }, options) => {
      publicationBlock(epi_year, block)
      if (typeof show_ranking !== 'boolean') throw new Error('Indicá si se muestra el ranking')
      return call(token, '/publications', { ...options, method: 'POST', body: JSON.stringify({ epi_year, block, show_ranking }) })
    },
    withdrawBlock: async (token, epiYear, block, options) => {
      publicationBlock(epiYear, block)
      return call(token, `/publications/${epiYear}/${block}`, { ...options, method: 'DELETE' })
    },
    // Edición: PATCH con los cambios. No cambia coordenadas ni clasificación.
    updateCase: async (token, id, changes, options) => call(token, `/cases/${caseId(id)}`, {
      ...options, method: 'PATCH', body: JSON.stringify(caseUpdatePayload(changes)),
    }),
    summary: async (token, filters = {}, options) => call(token, `/summary${withQuery(situationQuery(filters, PERIOD_FILTERS))}`, options),
    cases: async (token, filters = {}, options) => call(token, `/cases${withQuery(situationQuery(filters))}`, options),
    // Semanas con casos activos y casos de un año completo (sin dirección ni campos de ventana).
    weeks: async (token, options) => call(token, '/weeks', options),
    yearCases: async (token, year, options) => {
      if (!calendarYear(year)) throw new Error('Año epidemiológico inválido')
      return call(token, `/years/${year}/cases`, options)
    },
    caseDetail: async (token, id, options) => call(token, `/cases/${caseId(id)}`, options),
    // «Quitar del mapa»: cambio de estado por PATCH (CORS no admite DELETE).
    withdrawCase: async (token, id, options) => call(token, `/cases/${caseId(id)}`, {
      ...options, method: 'PATCH', body: JSON.stringify({ status: 'retirado' }),
    }),
    // 404 significa «no hay clima para esa SE»: no es un error de la pantalla.
    weather: async (token, epiYear, epiWeek, options) => {
      if (!Number.isInteger(epiYear) || !Number.isInteger(epiWeek) || epiWeek < 1 || epiWeek > 53) throw new Error('Semana epidemiológica inválida')
      try {
        return await call(token, `/weather/${epiYear}/${epiWeek}`, options)
      } catch (error) {
        if (error.status === 404) return null
        throw error
      }
    },
    saveWeather: async (token, values, options) => call(token, '/weather', {
      ...options, method: 'POST', body: JSON.stringify(weatherPayload(values)),
    }),
    // Importación Excel SISA (Iteración C). El archivo viaja en multipart; nunca se guarda ni se lee en el cliente.
    // `sheet` (opcional) elige la hoja del libro; sin él, la API usa la primera con columnas de coordenadas.
    previewImport: async (token, file, options = {}) => {
      if (!upload) throw new Error('Falta el transporte de carga de archivos')
      const { sheet, ...rest } = options
      const body = new FormData()
      body.append('file', file, file.name)
      if (sheet) body.append('sheet', sheet)
      return upload(`${SITUATION_BASE}/imports/preview`, { ...rest, method: 'POST', body, headers: authHeaders(token, rest) })
    },
    // Remapeo: `column` es la columna que provee `target`, o null para quitarla.
    updateImportMapping: async (token, batchId, { target, column }, options) => {
      if (!IMPORT_TARGETS.includes(target)) throw new Error('Campo del caso desconocido')
      if (column !== null && !Number.isInteger(column)) throw new Error('Columna inválida')
      return call(token, `/imports/${importId(batchId)}/mapping`, {
        ...options, method: 'PATCH', body: JSON.stringify({ target, column }),
      })
    },
    confirmImport: async (token, batchId, options) => call(token, `/imports/${importId(batchId)}/confirm`, { ...options, method: 'POST' }),
    getImport: async (token, batchId, options) => call(token, `/imports/${importId(batchId)}`, options),
    // Borrar una carga importada: el resumen de lo que se retira, y el DELETE que la retira (sus casos quedan retirados).
    importWithdrawal: async (token, batchId, options) => call(token, `/imports/${importId(batchId)}/withdrawal`, options),
    deleteImport: async (token, batchId, options) => call(token, `/imports/${importId(batchId)}`, { ...options, method: 'DELETE' }),
    listImports: async (token, options) => call(token, '/imports', options),
    downloadTemplate: async (token, options) => {
      if (!download) throw new Error('Falta el transporte de descargas')
      return download(`${SITUATION_BASE}/imports/template.xlsx`, { ...options, headers: authHeaders(token, options) })
    },
    downloadErrorsCsv: async (token, batchId, options) => {
      if (!download) throw new Error('Falta el transporte de descargas')
      return download(`${SITUATION_BASE}/imports/${importId(batchId)}/errors.csv`, { ...options, headers: authHeaders(token, options) })
    },
  }
}

function authHeaders(token, options = {}) {
  return { Authorization: `Bearer ${token}`, ...options.headers }
}

function importId(id) {
  if (!Number.isInteger(id) || id < 1) throw new Error('Identificador de lote inválido')
  return id
}

// ---------------------------------------------------------------- fechas y semanas

function parts(iso) {
  const [year, month, day] = iso.split('-').map(Number)
  return { year, month, day }
}
const two = value => String(value).padStart(2, '0')

export function formatDate(iso) {
  if (!ISO_DATE.test(iso || '')) return '—'
  const { year, month, day } = parts(iso)
  return `${two(day)}/${two(month)}/${year}`
}

export function formatShortDate(iso) {
  if (!ISO_DATE.test(iso || '')) return '—'
  const { month, day } = parts(iso)
  return `${two(day)}/${two(month)}`
}

export function formatRange(startIso, endIso) {
  if (!ISO_DATE.test(startIso || '') || !ISO_DATE.test(endIso || '')) return ''
  return `${formatShortDate(startIso)} – ${formatDate(endIso)}`
}

export function epiLabel(year, week) {
  return `SE ${week} · ${year}`
}

// Últimas `count` semanas desde la SE actual (la primera es la actual). Cada fecha de la SE se toma
// del miércoles para no depender de si la semana empieza en domingo o lunes.
export function recentEpiWeeks(currentStartIso, count = 8) {
  if (!ISO_DATE.test(currentStartIso || '')) return []
  const { year, month, day } = parts(currentStartIso)
  const base = Date.UTC(year, month - 1, day)
  const dayMs = 86400000
  return Array.from({ length: count }, (_, index) => {
    const midweek = new Date(base - index * 7 * dayMs + 3 * dayMs).toISOString().slice(0, 10)
    const { year: epiYear, week } = epiWeekOf(midweek)
    return { epi_year: epiYear, epi_week: week, key: `${epiYear}-${week}`, label: epiLabel(epiYear, week) }
  })
}

// Inicio (domingo) y fin (sábado) de una SE: la SE1 es la que contiene el 4 de enero, como en epiWeekOf.
export function epiWeekBounds(year, week) {
  const jan4 = new Date(Date.UTC(year, 0, 4))
  const start = addDays(`${year}-01-04`, (week - 1) * 7 - jan4.getUTCDay())
  return { start, end: addDays(start, 6) }
}

// ---------------------------------------------------------------- años y semanas con casos

// «1 caso», «34 casos», «1.200 casos» (punto de miles fijo, sin depender del locale del navegador).
export function countText(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
}
export function casesText(count) {
  return `${countText(count)} ${count === 1 ? 'caso' : 'casos'}`
}

// Años del selector: los que tienen casos, el actual y el elegido, del más reciente al más antiguo.
export function yearOptions(weeks, currentYear, selectedYear) {
  const years = [...(weeks ?? []).map(week => week.epi_year), currentYear, selectedYear].filter(Boolean)
  return [...new Set(years)].sort((a, b) => b - a)
}

// Semanas del selector para un año: las que tienen casos, más la actual (en su año) y la elegida.
// Sin la lista de la API (`weeks` null: cargando o con error) quedan la actual y la elegida, sin cantidades.
export function yearWeekOptions(weeks, year, current, selectedWeek) {
  const counts = new Map((weeks ?? []).filter(week => week.epi_year === year).map(week => [week.epi_week, week.cases]))
  const numbers = new Set(counts.keys())
  if (current && current.epi_year === year) numbers.add(current.epi_week)
  if (selectedWeek) numbers.add(selectedWeek)
  return [...numbers].sort((a, b) => b - a).map(number => {
    const cases = weeks ? counts.get(number) ?? 0 : null
    return { key: `${year}-${number}`, epi_week: number, cases, label: cases === null ? `SE ${number}` : `SE ${number} · ${casesText(cases)}` }
  })
}

export function wholeYearLabel(weeks, year) {
  if (!weeks) return 'Todas las semanas'
  const total = weeks.filter(week => week.epi_year === year).reduce((sum, week) => sum + week.cases, 0)
  return `Todas las semanas · ${casesText(total)}`
}

export function casesInNeighborhood(cases, neighborhoodId) {
  return neighborhoodId ? cases.filter(item => item.neighborhood?.id === Number(neighborhoodId)) : cases
}

// Resumen de la vista anual: una fila por SE con casos, de la más reciente a la más antigua.
export function weekSummary(cases) {
  const rows = new Map()
  for (const { epi_year: year, epi_week: week } of cases) {
    const key = `${year}-${week}`
    const row = rows.get(key) ?? { key, epi_year: year, epi_week: week, ...epiWeekBounds(year, week), cases: 0 }
    row.cases += 1
    rows.set(key, row)
  }
  return [...rows.values()].sort((a, b) => b.epi_year - a.epi_year || b.epi_week - a.epi_week)
}

export function yearIndicators(cases) {
  return {
    cases: cases.length,
    weeks: weekSummary(cases).length,
    neighborhoods: new Set(cases.map(item => item.neighborhood?.id).filter(Boolean)).size,
  }
}

// Fecha y hora de la última carga en la zona de Córdoba (UTC−3 fijo, como en el backend).
export function formatArgentinaDateTime(iso) {
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return '—'
  const local = new Date(time - 3 * 3600000)
  return `${two(local.getUTCDate())}/${two(local.getUTCMonth() + 1)} ${two(local.getUTCHours())}:${two(local.getUTCMinutes())}`
}

// Hoy en la zona de Córdoba (UTC−3 fijo, como en el backend). Tope de los campos de fecha («max»).
export function argentinaToday(now = Date.now()) {
  return new Date(now - 3 * 3600000).toISOString().slice(0, 10)
}

// Suma días a una fecha ISO (UTC, sin zona horaria local).
export function addDays(iso, days) {
  const { year, month, day } = parts(iso)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

// Misma regla que el backend: confirmado ≤ referencia ≤ confirmado + ventana (día 0 y día N incluidos).
export function inWindowOn(confirmedOn, referenceIso, windowDays) {
  return confirmedOn <= referenceIso && referenceIso <= addDays(confirmedOn, windowDays)
}

// Aviso cuando la fecha de hoy queda fuera del calendario verificado (el backend responde current_epi_week null).
export const WEEK_OUTSIDE_CALENDAR = 'Sin semana epidemiológica validada para hoy: el calendario llega hasta esa fecha.'
export function calendarNoticeText(limit) {
  return `El calendario epidemiológico validado llega hasta el ${formatDate(limit?.verified_until)}; falta incorporar el calendario oficial 2027. Se muestran casos por fecha.`
}

// Decimal con coma, como en el diseño («34,2»). Sin valor, guion.
export function decimalText(value) {
  return value === null || value === undefined ? '—' : String(value).replace('.', ',')
}

// 401 o 403: la sesión venció o ya no tiene permisos; la pantalla vuelve al ingreso.
export function isSessionError(error) {
  return error?.status === 401 || error?.status === 403
}

// Texto del origen: «Excel SISA · fila 18» o «Carga manual». Sin datos personales.
export function originText(item) {
  if (item.origin === 'excel_sisa') return `Excel SISA${item.source_row ? ` · fila ${item.source_row}` : ''}`
  if (item.origin === 'manual') return 'Carga manual'
  return 'Origen no informado'
}

// ---------------------------------------------------------------- barrios en el mapa

// Regla par-impar sobre un anillo GeoJSON (pares [lng, lat]).
function inRing(ring, lng, lat) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

// `id` del barrio que contiene el punto, o null. El primer anillo es el contorno y los demás, huecos.
// Con barrios superpuestos gana el último de la lista (el que se dibuja encima).
export function neighborhoodAt(geojson, lat, lng) {
  const contains = ([outer, ...holes]) => inRing(outer, lng, lat) && !holes.some(hole => inRing(hole, lng, lat))
  const found = (geojson?.features ?? []).findLast(({ geometry }) => {
    if (geometry?.type === 'Polygon') return contains(geometry.coordinates)
    return geometry?.type === 'MultiPolygon' && geometry.coordinates.some(contains)
  })
  return found?.properties.id ?? null
}

// ---------------------------------------------------------------- pines

// Vista de año completo: todos los casos con el mismo punto, chico y semitransparente.
export const YEAR_CASE_LABEL = 'Caso confirmado del año'
export const YEAR_POINT_STYLE = { radius: 3, color: TEAL, weight: 0.5, opacity: 0.6, fillColor: TEAL, fillOpacity: 0.35 }

// Activo: relleno sólido. Fuera de ventana: hueco con trazo punteado. Seleccionado: más grande con halo.
// En la vista anual (`year`) no hay ventana: pin sólido y texto sin ella.
export function pinStyle({ inWindow, selected = false, year = false }) {
  if (year) inWindow = true
  const base = inWindow
    ? { kind: 'activo', radius: 7, fillColor: TEAL, fillOpacity: 1, color: PAPER, weight: 2, dashArray: null }
    : { kind: 'fuera_de_ventana', radius: 6, fillColor: PAPER, fillOpacity: 1, color: NAVY, weight: 2, dashArray: '3 3' }
  const label = year ? YEAR_CASE_LABEL : inWindow ? 'Caso en ventana de transmisión' : 'Fuera de ventana (oculto por defecto)'
  if (!selected) return { ...base, selected: false, halo: null, label }
  return {
    ...base, radius: base.radius + 3, weight: 3, selected: true, label: `${label}, seleccionado`,
    halo: { radius: base.radius + 8, color: GOLD_DEEP, weight: 3 },
  }
}

// ---------------------------------------------------------------- clima (formulario A4)

// Acepta coma o punto decimal («34,2» y «34.2»). null si no es un número.
export function parseDecimal(value) {
  const text = String(value ?? '').trim().replace(',', '.')
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : null
}

// Media calculada: redondeada a 1 decimal y acotada a [mín, máx] (como en el backend).
export function meanOf(max, min) {
  const mean = Math.round(((max + min) / 2) * 10) / 10
  return Math.min(Math.max(mean, min), max)
}

export function weatherFormFrom(weather) {
  if (!weather) return { tempMax: '', tempMin: '', tempMean: '', rain: true, rainDays: '', humidity: '', source: 'Pendiente de definir' }
  const text = value => String(value).replace('.', ',')
  return {
    tempMax: text(weather.temp_max), tempMin: text(weather.temp_min), tempMean: text(weather.temp_mean),
    rain: Boolean(weather.rain), rainDays: weather.rain_days == null ? '' : String(weather.rain_days),
    humidity: text(weather.humidity_mean), source: weather.source || 'Pendiente de definir',
  }
}

const RANGE = { min: -20, max: 55 }

// Errores por campo del formulario de clima. Vacío = válido. Las reglas son las del backend.
export function validateWeather(form) {
  const errors = {}
  const max = parseDecimal(form.tempMax), min = parseDecimal(form.tempMin)
  const mean = parseDecimal(form.tempMean), humidity = parseDecimal(form.humidity)
  const inRange = value => value >= RANGE.min && value <= RANGE.max
  if (max === null) errors.tempMax = 'Ingresá la temperatura máxima en °C, por ejemplo 34,2.'
  else if (!inRange(max)) errors.tempMax = `Debe estar entre ${RANGE.min} y ${RANGE.max} °C.`
  if (min === null) errors.tempMin = 'Ingresá la temperatura mínima en °C, por ejemplo 19,8.'
  else if (!inRange(min)) errors.tempMin = `Debe estar entre ${RANGE.min} y ${RANGE.max} °C.`
  if (form.tempMean.trim() !== '' && mean === null) errors.tempMean = 'Ingresá un número, por ejemplo 26,5.'
  else if (mean !== null && !inRange(mean)) errors.tempMean = `Debe estar entre ${RANGE.min} y ${RANGE.max} °C.`
  else if (mean !== null && max !== null && min !== null && !(min <= mean && mean <= max)) errors.tempMean = 'La media debe quedar entre la mínima y la máxima.'
  if (humidity === null) errors.humidity = 'Ingresá la humedad relativa en porcentaje.'
  else if (humidity < 0 || humidity > 100) errors.humidity = 'Debe estar entre 0 y 100.'
  // Sin lluvia el campo no se muestra y el envío no manda días (la API rechaza días con «No llovió»).
  if (form.rain && form.rainDays.trim() !== '') {
    const days = parseDecimal(form.rainDays)
    if (days === null || !Number.isInteger(days) || days < 0 || days > 7) errors.rainDays = 'Debe ser un número entero entre 1 y 7.'
    else if (days === 0) errors.rainDays = 'Si llovió, indicá al menos 1 día o dejá el campo vacío.'
  }
  const source = form.source.trim()
  if (!source) errors.source = 'Indicá la fuente del dato.'
  else if (source.length > 120) errors.source = 'La fuente admite hasta 120 caracteres.'
  return errors
}

// Payload de POST /weather a partir de un formulario válido. Sin días de lluvia cuando no llovió.
export function weatherFormPayload(form, epiYear, epiWeek) {
  const max = parseDecimal(form.tempMax), min = parseDecimal(form.tempMin)
  const mean = parseDecimal(form.tempMean)
  const rainDays = form.rain && form.rainDays.trim() !== '' ? parseDecimal(form.rainDays) : null
  return weatherPayload({
    epi_year: epiYear, epi_week: epiWeek, temp_max: max, temp_min: min,
    temp_mean: mean ?? meanOf(max, min), rain: form.rain, rain_days: rainDays,
    humidity_mean: parseDecimal(form.humidity), source: form.source.trim(),
  })
}

// ---------------------------------------------------------------- carga manual (Iteración B)

export const CASE_ADDRESS_MAX = 160
// Límites de la ciudad: los mismos rectángulos que CITY_BOUNDS (backend/app/reports.py), vía citizenReportValidation.mjs.
export const CITY_LIMITS = { south: REPORT_BOUNDS[0][0], west: REPORT_BOUNDS[0][1], north: REPORT_BOUNDS[1][0], east: REPORT_BOUNDS[1][1] }
// Mismas reglas que clean_anonymous_text (backend/app/schemas.py): correo, teléfono o DNI no van en la dirección.
const PERSONAL_DATA = [/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/, /(?:\+?54[\s-]?)?(?:\d[\s-]?){9,}/, /\b\d{7,8}\b/]
export const NO_BARRIO = 'none'

export function cleanAddress(text) {
  return String(text ?? '').trim().replace(/\s+/g, ' ')
}

export function hasPersonalData(text) {
  const cleaned = cleanAddress(text)
  return PERSONAL_DATA.some(pattern => pattern.test(cleaned))
}

// «−29,53»: signo menos tipográfico y coma decimal, como en los textos del diseño.
export function signedDecimal(value) {
  return String(value).replace('-', '−').replace('.', ',')
}

// Clave «año-semana» de la SE que contiene la fecha, o '' si la fecha no es válida.
export function epiWeekKey(iso) {
  const week = ISO_DATE.test(iso || '') ? epiWeekOf(iso) : null
  return week ? `${week.year}-${week.week}` : ''
}

export function keyLabel(key) {
  const [year, week] = String(key || '').split('-').map(Number)
  return year && week ? epiLabel(year, week) : ''
}

// Fin de la visibilidad de un caso con la ventana por defecto (la que usa la carga manual).
export function visibleUntil(confirmedOn) {
  return ISO_DATE.test(confirmedOn || '') ? addDays(confirmedOn, WINDOW_DAYS.default) : ''
}

// Ruta del mapa con el caso seleccionado y su SE («Ver en el mapa»).
export function caseMapPath(id, epiKey) {
  const query = new URLSearchParams({ caso: String(id) })
  if (epiKey) query.set('se', epiKey)
  return `/admin/situacion?${query}`
}

// Selección que pide la URL del mapa (?caso=ID&se=AAAA-SE, o ?anio=AAAA). Lo inválido se ignora; con `se`, el año no cuenta.
export function mapSelectionFrom(params) {
  const id = Number(params.get('caso'))
  const se = params.get('se') || ''
  const epiKey = /^\d{4}-\d{1,2}$/.test(se) ? se : ''
  const anio = params.get('anio') || ''
  const year = !epiKey && /^\d{4}$/.test(anio) && calendarYear(Number(anio)) ? Number(anio) : null
  return { caseId: Number.isInteger(id) && id > 0 ? id : null, epiKey, year }
}

// Errores por campo del formulario de carga («create») o edición («edit»). Vacío = válido.
// Las coordenadas y el barrio sólo se validan al cargar; en la edición no se cambian las coordenadas.
// Sin barrios en la base (barriosAvailable=false) el barrio no se exige: el caso se guarda sin barrio.
// Claves de error = nombres de campo de la API (epi_week para la SE del formulario).
export function validateCase(form, { today, verifiedUntil = null, mode = 'create', barriosAvailable = true }) {
  const errors = {}
  if (mode === 'create') {
    const lat = parseCoordinateValue(form.latitude), lng = parseCoordinateValue(form.longitude)
    if (String(form.latitude ?? '').trim() === '') errors.latitude = 'Ingresá la latitud.'
    else if (lat === null) errors.latitude = 'Ingresá un número, por ejemplo −29,4126.'
    else if (lat < CITY_LIMITS.south || lat > CITY_LIMITS.north) errors.latitude = `Fuera de la ciudad: la latitud debe estar entre ${signedDecimal(CITY_LIMITS.south)} y ${signedDecimal(CITY_LIMITS.north)}.`
    if (String(form.longitude ?? '').trim() === '') errors.longitude = 'Ingresá la longitud.'
    else if (lng === null) errors.longitude = 'Ingresá un número, por ejemplo −66,8488.'
    else if (lng < CITY_LIMITS.west || lng > CITY_LIMITS.east) errors.longitude = `Fuera de la ciudad: la longitud debe estar entre ${signedDecimal(CITY_LIMITS.west)} y ${signedDecimal(CITY_LIMITS.east)}.`
  }
  const address = cleanAddress(form.address)
  if (!address) errors.address = 'Ingresá la dirección.'
  else if (address.length > CASE_ADDRESS_MAX) errors.address = `La dirección admite hasta ${CASE_ADDRESS_MAX} caracteres.`
  else if (hasPersonalData(address)) errors.address = 'No incluyas DNI, teléfonos ni correos en la dirección.'
  if (mode === 'create' && barriosAvailable && !/^\d+$/.test(form.neighborhoodId || '')) errors.neighborhood_id = 'Elegí el barrio del domicilio.'
  if (!form.confirmedOn) errors.confirmed_on = 'Ingresá la fecha de confirmación.'
  else if (form.confirmedOn > today) errors.confirmed_on = 'La fecha no puede ser futura.'
  else if (verifiedUntil && form.confirmedOn > verifiedUntil) errors.confirmed_on = `Fuera del calendario validado: llega hasta el ${formatDate(verifiedUntil)}.`
  if (form.weekEdited && form.confirmedOn && !errors.confirmed_on && form.weekKey !== epiWeekKey(form.confirmedOn)) {
    errors.epi_week = `La semana no contiene la fecha de confirmación: corresponde ${keyLabel(epiWeekKey(form.confirmedOn))}.`
  }
  return errors
}

// Cambios de una edición: sólo los campos que difieren del caso original. La SE se envía si el usuario la eligió.
export function caseChanges(original, form) {
  const changes = {}
  const address = cleanAddress(form.address)
  if (address !== original.address) changes.address = address
  const neighborhood = form.neighborhoodId && form.neighborhoodId !== NO_BARRIO ? Number(form.neighborhoodId) : null
  if (neighborhood !== (original.neighborhood?.id ?? null)) changes.neighborhood_id = neighborhood
  if (form.confirmedOn !== original.confirmed_on) changes.confirmed_on = form.confirmedOn
  if (form.weekEdited && form.weekKey !== `${original.epi_year}-${original.epi_week}`) {
    const [year, week] = form.weekKey.split('-').map(Number)
    changes.epi_year = year
    changes.epi_week = week
  }
  return changes
}

// Errores de la API al guardar: 422 con un error por campo (`loc: ["body", campo]`) o con un mensaje general.
// Las claves son las del formulario (`epi_year` y `epi_week` caen en la SE). Lo que no tiene campo va a `general`.
const FORM_FIELD = { latitude: 'latitude', longitude: 'longitude', address: 'address', neighborhood_id: 'neighborhood_id', confirmed_on: 'confirmed_on', epi_year: 'epi_week', epi_week: 'epi_week' }
export function serverFieldErrors(detail) {
  if (typeof detail === 'string') return { fields: {}, general: detail }
  const fields = {}, general = []
  for (const item of Array.isArray(detail) ? detail : []) {
    const field = FORM_FIELD[item?.loc?.[1]]
    if (field && !fields[field]) fields[field] = item.msg
    else general.push(item?.msg || 'No se pudo guardar el caso.')
  }
  return { fields, general: general.join(' · ') }
}

// ---------------------------------------------------------------- importación Excel SISA (Iteración C)

export const IMPORT_MAX_BYTES = 10 * 1024 * 1024
export const TEMPLATE_FILE_NAME = 'sigard-plantilla-sisa.xlsx'
// Mismos textos que la API (sisa_workbook.py): el cliente avisa antes de subir lo que el servidor rechazaría.
export const IMPORT_MESSAGES = {
  format: 'Formato no admitido: subí un archivo .xlsx.',
  empty: 'El archivo está vacío.',
  size: 'El archivo supera 10 MB; dividilo en archivos más chicos.',
}
// Campos del caso que el archivo puede proveer (targets de la API). Latitud y longitud pueden venir en columnas
// separadas o en una columna combinada («lat, lng»); el domicilio, en calle y número o en una dirección normalizada.
export const IMPORT_FIELD_LABELS = {
  latitude: 'Latitud',
  longitude: 'Longitud',
  coordinates: 'Coordenadas (lat, lng)',
  street: 'Calle',
  street_number: 'Número de calle',
  address: 'Domicilio',
  symptoms_on: 'Fecha de inicio de síntomas (FIS)',
  sampled_on: 'Fecha de toma de muestra',
  epi_week_fis: 'Semana epidemiológica (FIS)',
  epi_week_sample: 'Semana epidemiológica (muestra)',
  classification: 'Clasificación',
}
const IMPORT_TARGETS = Object.keys(IMPORT_FIELD_LABELS)
// Regla de la importación: la ventana y la SE se cuentan desde el inicio de síntomas (FIS); sin FIS en una fila, desde la muestra.
export const FIS_NOTE = 'En la importación, la ventana y la SE se cuentan desde la fecha de inicio de síntomas (FIS). Si una fila no la tiene, se usa la fecha de toma de muestra.'
export const IDENTITY_LABELS = {
  apellido: 'Apellido',
  nombre: 'Nombre',
  dni: 'DNI / documento',
  telefono: 'Teléfono',
  'fecha de nacimiento': 'Fecha de nacimiento',
  correo: 'Correo',
  'id evento caso': 'Id Evento caso',
  'grupo etario diagnostico': 'Grupo etario diagnóstico',
}
export const ROW_STATUS_LABELS = { valida: 'Válida', error: 'Con error', duplicada: 'Duplicada' }
export const BATCH_STATUS_LABELS = { validado: 'Sin importar', importando: 'En curso', importado: 'Importado', fallido: 'Fallido', borrado: 'Borrada' }
export const IMPORT_TABS = [
  { key: 'todas', label: 'Todas' },
  { key: 'valida', label: 'Válidas' },
  { key: 'error', label: 'Con error' },
  { key: 'duplicada', label: 'Duplicadas' },
]
const FILE_HINTS = [
  [/MB/, 'Dividí el archivo en partes de hasta 10 MB.'],
  [/vacío|sin filas/, 'Elegí un archivo con datos.'],
  [/no es un \.xlsx|dañado/, 'Abrilo en Excel y guardalo de nuevo como .xlsx.'],
  [/Formato|Tipo de archivo/, 'Exportá el reporte de SISA como .xlsx o usá la plantilla.'],
  [/No existe la hoja/, 'Elegí otra hoja del archivo: si hay más de una, aparece el selector «Hoja».'],
  [/encabezado|columna|filas de datos/, 'Revisá que la hoja tenga los encabezados y las columnas de SISA (coordenadas, domicilio y fecha de inicio de síntomas), o usá la plantilla.'],
]

// Error del archivo antes de subirlo: sólo extensión, vacío y tamaño. Vacío = válido.
export function validateImportFile(file) {
  if (!String(file?.name ?? '').toLowerCase().endsWith('.xlsx')) return IMPORT_MESSAGES.format
  if (!file.size) return IMPORT_MESSAGES.empty
  if (file.size > IMPORT_MAX_BYTES) return IMPORT_MESSAGES.size
  return ''
}

// Título, mensaje del servidor (o del cliente) y cómo resolverlo. Nunca incluye valores del archivo.
export function importProblem(error) {
  const message = error?.message || 'No se pudo completar la operación.'
  if (error?.status === 409) {
    return { title: 'No se puede continuar con este lote', message, hint: 'Esperá a que termine la carga en curso y volvé a intentarlo.' }
  }
  if (error?.status === 500) {
    return { title: 'La importación no se completó', message, hint: 'No se guardó ningún caso. Subí el archivo nuevamente.' }
  }
  const hint = FILE_HINTS.find(([pattern]) => pattern.test(message))?.[1] ?? 'Revisá el archivo y subilo nuevamente.'
  return { title: 'No se puede leer el archivo', message, hint }
}

export function importCounts(counts = {}) {
  const read = counts.rows_read ?? 0
  const valid = counts.rows_valid ?? 0
  const error = counts.rows_error ?? 0
  const duplicate = counts.rows_duplicate ?? 0
  return { read, valid, error, duplicate, rejected: error + duplicate }
}

// Cantidad que muestra cada pestaña de filas (la de «Todas» es el total leído).
export function tabCount(key, counts) {
  return { todas: counts.read, valida: counts.valid, error: counts.error, duplicada: counts.duplicate }[key] ?? 0
}

export function filterRows(rows = [], tab = 'todas') {
  return tab === 'todas' ? rows : rows.filter(row => row.status === tab)
}

// La API devuelve sólo las primeras 200 filas: el aviso lo dice cuando hay más.
export function rowsCaption(shown, total) {
  return total > shown ? `Mostrando las primeras ${shown} de ${total} filas.` : `Mostrando ${shown} de ${total} filas.`
}

// Aviso de las filas que usan la fecha de toma de muestra; vacío si no hay ninguna.
export function sampleRowsText(count = 0) {
  if (!count) return ''
  return count === 1 ? '1 fila usa la fecha de toma de muestra.' : `${count} filas usan la fecha de toma de muestra.`
}

export function importButtonLabel(valid) {
  return valid === 1 ? 'Importar 1 caso' : `Importar ${valid} casos`
}

export function batchBadgeLabel(batch) {
  if (batch.status === 'importado') return `${batch.rows_valid} importadas`
  if (batch.status === 'borrado') return `Borrada · ${withdrawnText(batch.deleted_cases ?? 0)}`
  return BATCH_STATUS_LABELS[batch.status] || 'Sin estado'
}

// «1 caso retirado», «12 casos retirados».
export function withdrawnText(count) {
  return `${casesText(count)} ${count === 1 ? 'retirado' : 'retirados'}`
}

// Semanas con casos de la carga que se borra: «SE 45 a SE 46 · 2026», o «SE 52 · 2025 a SE 2 · 2026» si cambia el año.
// Sin casos activos (null), guion.
export function withdrawalWeeksText(first, last) {
  if (!first || !last) return '—'
  if (first.epi_year === last.epi_year && first.epi_week === last.epi_week) return epiLabel(first.epi_year, first.epi_week)
  if (first.epi_year === last.epi_year) return `SE ${first.epi_week} a SE ${last.epi_week} · ${first.epi_year}`
  return `${epiLabel(first.epi_year, first.epi_week)} a ${epiLabel(last.epi_year, last.epi_week)}`
}

// Aviso de éxito tras borrar: «Se borró <archivo>: se retiraron N casos del mapa.» (singular: «se retiró 1 caso»).
export function withdrawalDoneText(batch) {
  const count = batch.deleted_cases ?? 0
  const change = count === 1 ? 'se retiró 1 caso' : `se retiraron ${countText(count)} casos`
  return `Se borró ${batch.file_name}: ${change} del mapa.`
}

// Tono del estado de un lote en la lista (el texto va siempre con el color).
export function batchTone(status) {
  return { importado: 'ok', fallido: 'alert', importando: 'warn' }[status] || 'neutral'
}

export function fileMetaText(batch, sheet) {
  const sheetText = sheet ? `se lee la hoja «${sheet}»` : 'se lee la primera hoja'
  return `${batch.rows_read} filas · ${sheetText} · subido ${formatArgentinaDateTime(batch.created_at)}`
}

export function ignoredText(count) {
  if (!count) return 'Ninguna columna de identidad en el archivo'
  return `${count} ${count === 1 ? 'columna descartada' : 'columnas descartadas'} sin leer`
}

export function ignoredLabels(names = []) {
  return names.map(name => IDENTITY_LABELS[name] || name)
}

export function errorsFileName(code) {
  return `sigard-importacion-${code}-errores.csv`
}

// Coordenadas con signo menos tipográfico, como en el resto de la pantalla.
export function coordsText(latitude, longitude) {
  if (latitude === null || latitude === undefined || longitude === null || longitude === undefined) return '—'
  const text = value => value.toFixed(4).replace('-', '−')
  return `${text(latitude)}, ${text(longitude)}`
}

export function epiWeekNumber(iso) {
  return ISO_DATE.test(iso || '') ? epiWeekOf(iso).week : '—'
}

// Fecha de referencia de una fila: la que informa la API (`reference_date`: FIS, o toma de muestra si falta la FIS).
export function referenceDateOf(row) {
  return row?.reference_date || ''
}

// Hojas del libro para el selector «Hoja»: el nombre y una aclaración cuando no traen coordenadas.
export function sheetOptions(sheets = []) {
  return sheets.map(sheet => ({
    value: sheet.name,
    label: sheet.has_coordinates === false ? `${sheet.name} (sin coordenadas)` : sheet.name,
  }))
}

// Columnas que el archivo trae y la importación no usa (la API puede enviar nombres o objetos con `source`).
export function unusedLabels(columns = []) {
  return columns
    .map(column => (typeof column === 'string' ? column : column?.source ?? column?.name ?? ''))
    .filter(Boolean)
}

// «Ver en el mapa» tras importar: abre el año completo (?anio=AAAA); sin casos activos, la pantalla sin parámetros.
export function importMapPath(epiYear) {
  return epiYear ? `/admin/situacion?${new URLSearchParams({ anio: String(epiYear) })}` : '/admin/situacion'
}

// Opciones válidas de la columna para su campo (la API sólo cambia la columna que provee un campo).
// Devuelve null si la columna no provee ningún campo del caso (identidad, ignorada o no reconocida).
export function mappingChoice(entry) {
  if (!IMPORT_TARGETS.includes(entry?.target)) return null
  return {
    value: entry.status === 'usada' ? 'si' : 'no',
    options: [
      { value: 'si', label: IMPORT_FIELD_LABELS[entry.target] },
      { value: 'no', label: 'No usar esta columna' },
    ],
  }
}

export function mappingPatch(entry, value) {
  if (!IMPORT_TARGETS.includes(entry?.target)) throw new Error('Esa columna no provee ningún campo del caso')
  if (value !== 'si' && value !== 'no') throw new Error('Opción de mapeo inválida')
  return { target: entry.target, column: value === 'si' ? entry.column : null }
}

export function mappingStatus(entry) {
  const states = {
    usada: { label: 'Reconocida', tone: 'ok' },
    disponible: { label: 'Disponible', tone: 'neutral' },
    identidad: { label: 'Identidad · no se lee', tone: 'neutral' },
    ignorada: { label: 'Ignorada', tone: 'neutral' },
  }
  return states[entry?.status] || { label: 'Sin uso', tone: 'neutral' }
}

// Descarga con autenticación: el Blob se guarda con un enlace temporal que se revoca enseguida. Sin tokens en la URL.
export function saveBlob(blob, fileName, env = globalThis) {
  const url = env.URL.createObjectURL(blob)
  const anchor = env.document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  env.URL.revokeObjectURL(url)
}

// ---------------------------------------------------------------- publicación del mapa por barrio

export const blockKey = row => `${row.epi_year}-${row.block}`

// Rótulo del selector «Bloque a publicar»: «SE 45–48 · 2026 · en curso · 12 casos · publicado». Cada parte
// va sólo si corresponde; los casos son los que tienen barrio.
export function publicationBlockLabel(row) {
  return [
    periodLabel(row),
    row.in_progress && 'en curso',
    row.cases > 0 && casesText(row.cases),
    row.publication && 'publicado',
  ].filter(Boolean).join(' · ')
}

// Bloque que abre la pantalla: el más reciente con casos; si no hay, el actual; si tampoco, el primero.
export function initialBlockKey(blocks) {
  const row = blocks.find(item => item.cases > 0) ?? blocks.find(item => item.in_progress) ?? blocks[0]
  return row ? blockKey(row) : ''
}

// Estado de publicación del bloque con la elección actual del ranking:
// «No publicado», «Publicado el DD/MM/AAAA» o «Hay cambios sin publicar» (la foto quedó vieja o cambió el ranking).
export function publicationState(row, showRanking) {
  const publication = row?.publication
  if (!publication) return { code: 'unpublished', label: 'No publicado', tone: 'neutral', changes: false }
  if (publication.outdated || publication.show_ranking !== showRanking) {
    return { code: 'outdated', label: 'Hay cambios sin publicar', tone: 'warn', changes: true }
  }
  return { code: 'published', label: `Publicado el ${updatedText(publication.published_at)}`, tone: 'ok', changes: false }
}

// Lista de bloques con la fila que devolvió la API después de publicar, actualizar o despublicar.
export function replaceBlock(blocks, row) {
  return blocks.map(item => (blockKey(item) === blockKey(row) ? row : item))
}
