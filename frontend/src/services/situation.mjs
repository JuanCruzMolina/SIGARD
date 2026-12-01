// Situación actual (admin, Iteración A): cliente y helpers puros de /api/v1/admin/situation.
// El transporte (apiRequest de citizenReports.js) se inyecta en createSituationApi: así este módulo no
// importa la app (demoMode, import.meta.env) y sus pruebas corren con node:test.
// Sólo se envían los parámetros que la API admite; cualquier otro se rechaza antes de pedirlo.
import { epiWeekOf } from './adminShell.mjs'

export const SITUATION_BASE = '/api/v1/admin/situation'
export const WINDOW_DAYS = { min: 8, max: 12, default: 10 }
export const PERIOD_FILTERS = ['epi_year', 'epi_week', 'confirmed_from', 'confirmed_to', 'window_days']
export const CASE_FILTERS = [...PERIOD_FILTERS, 'neighborhood_id', 'status', 'include_outside_window']
const WEATHER_FIELDS = ['epi_year', 'epi_week', 'temp_max', 'temp_min', 'temp_mean', 'rain', 'rain_days', 'humidity_mean', 'source']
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

function caseId(id) {
  if (!Number.isInteger(id) || id < 1) throw new Error('Identificador de caso inválido')
  return id
}

// Campos que la API de clima acepta; cualquier otro se rechaza.
export function weatherPayload(values) {
  for (const key of Object.keys(values)) if (!WEATHER_FIELDS.includes(key)) throw new Error(`Campo de clima no permitido: ${key}`)
  return { ...values }
}

// Cliente de rutas. `request(path, options)` debe devolver la respuesta JSON o lanzar con `status`.
export function createSituationApi(request) {
  const call = async (token, path, options = {}) => request(`${SITUATION_BASE}${path}`, {
    ...options, headers: { Authorization: `Bearer ${token}`, ...options.headers },
  })
  const withQuery = query => (query ? `?${query}` : '')
  return {
    neighborhoods: async (token, options) => call(token, '/neighborhoods', options),
    summary: async (token, filters = {}, options) => call(token, `/summary${withQuery(situationQuery(filters, PERIOD_FILTERS))}`, options),
    cases: async (token, filters = {}, options) => call(token, `/cases${withQuery(situationQuery(filters))}`, options),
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
  }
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

// ---------------------------------------------------------------- pines

// Activo: relleno sólido. Fuera de ventana: hueco con trazo punteado. Seleccionado: más grande con halo.
export function pinStyle({ inWindow, selected = false }) {
  const base = inWindow
    ? { kind: 'activo', radius: 7, fillColor: TEAL, fillOpacity: 1, color: PAPER, weight: 2, dashArray: null }
    : { kind: 'fuera_de_ventana', radius: 6, fillColor: PAPER, fillOpacity: 1, color: NAVY, weight: 2, dashArray: '3 3' }
  const label = inWindow ? 'Caso en ventana de transmisión' : 'Fuera de ventana (oculto por defecto)'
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
