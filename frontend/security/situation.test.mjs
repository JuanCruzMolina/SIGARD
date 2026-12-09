// Situación actual (admin, Iteración A): servicio de /api/v1/admin/situation y helpers puros de la pantalla.
// El navegador (A1–A4, fixture SQLite) está en scripts/situation.browser.mjs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  addDays, argentinaToday, calendarNoticeText, clampWindowDays, createSituationApi, decimalText, epiLabel, formatArgentinaDateTime, formatDate, formatRange,
  formatShortDate, inWindowOn, isSessionError, meanOf, originText, parseDecimal, pinStyle, recentEpiWeeks, situationQuery,
  validateWeather, WEEK_OUTSIDE_CALENDAR, weatherFormFrom, weatherFormPayload,
  casesInNeighborhood, casesText, epiWeekBounds, weekSummary, wholeYearLabel, YEAR_CASE_LABEL, yearIndicators, yearOptions, yearWeekOptions,
  neighborhoodAt,
} from '../src/services/situation.mjs'

const source = path => readFile(new URL(path, import.meta.url), 'utf8')
const TOKEN = 'token-ficticio'

test('barrio de un punto: polígono, multipolígono, hueco, superposición, geometría nula y punto exterior', () => {
  // Anillos en orden GeoJSON [lng, lat]; el punto se pide como (lat, lng).
  const square = (west, south, size) => [[west, south], [west + size, south], [west + size, south + size], [west, south + size], [west, south]]
  const feature = (id, geometry) => ({ type: 'Feature', properties: { id }, geometry })
  const geojson = { type: 'FeatureCollection', features: [
    feature(9, null),
    feature(1, { type: 'Polygon', coordinates: [square(-67, -30, 0.4), square(-66.9, -29.9, 0.2)] }),
    feature(2, { type: 'MultiPolygon', coordinates: [[square(-66, -29, 0.1)], [square(-65, -28, 0.1), square(-64.97, -27.97, 0.04)]] }),
    feature(3, { type: 'Polygon', coordinates: [square(-66.7, -29.7, 0.2)] }),
  ] }
  assert.equal(neighborhoodAt(geojson, -29.95, -66.95), 1, 'polígono')
  assert.equal(neighborhoodAt(geojson, -28.95, -65.95), 2, 'primera parte del multipolígono')
  assert.equal(neighborhoodAt(geojson, -27.99, -64.99), 2, 'segunda parte del multipolígono')
  assert.equal(neighborhoodAt(geojson, -29.8, -66.8), null, 'hueco del polígono')
  assert.equal(neighborhoodAt(geojson, -27.95, -64.95), null, 'hueco del multipolígono')
  assert.equal(neighborhoodAt(geojson, -29.65, -66.65), 3, 'superposición: gana el último de la lista')
  assert.equal(neighborhoodAt(geojson, -31, -66.95), null, 'punto exterior')
  assert.equal(neighborhoodAt(geojson, -66.95, -29.95), null, 'lat y lng invertidas no caen en ningún barrio')
  assert.equal(neighborhoodAt({ type: 'FeatureCollection', features: [feature(9, null)] }, -29.95, -66.95), null, 'geometría nula')
  assert.equal(neighborhoodAt(null, -29.95, -66.95), null, 'sin capa')
})

// Transporte falso: anota cada llamada y responde con lo que el test indica.
function fakeRequest(answer = () => ({ ok: true })) {
  const calls = []
  const request = async (path, options = {}) => {
    calls.push({ path, options })
    return answer(path, options)
  }
  return { request, calls }
}

test('window: 8 a 12 días, por defecto 10, valores fuera de rango se llevan al límite', () => {
  assert.equal(clampWindowDays(7), 8)
  assert.equal(clampWindowDays(8), 8)
  assert.equal(clampWindowDays('12'), 12)
  assert.equal(clampWindowDays(13), 12)
  assert.equal(clampWindowDays(99), 12)
  assert.equal(clampWindowDays('abc'), 10)
  assert.equal(clampWindowDays(undefined), 10)
})

test('query: sólo parámetros permitidos, vacíos omitidos, ventana clampeada', () => {
  assert.equal(
    situationQuery({ epi_year: 2026, epi_week: 47, window_days: 12, status: 'activo', include_outside_window: false, neighborhood_id: '', confirmed_from: '' }),
    'epi_year=2026&epi_week=47&window_days=12&status=activo',
  )
  assert.equal(situationQuery({ epi_year: 2026, epi_week: 47, window_days: 40 }), 'epi_year=2026&epi_week=47&window_days=12')
  assert.equal(situationQuery({ epi_year: 2026, epi_week: 47, include_outside_window: true }), 'epi_year=2026&epi_week=47&include_outside_window=true')
  assert.equal(situationQuery({ confirmed_from: '2026-11-13', confirmed_to: '2026-11-22', neighborhood_id: 4 }), 'confirmed_from=2026-11-13&confirmed_to=2026-11-22&neighborhood_id=4')
  assert.equal(situationQuery({}), '')
})

test('query: rechaza parámetros no permitidos y valores inválidos antes de pedir nada', () => {
  assert.throws(() => situationQuery({ dni: '1' }), /Filtro no permitido: dni/)
  assert.throws(() => situationQuery({ epi_year: 2026, epi_week: 47, confirmed_to: 'x' }), /Fecha/)
  assert.throws(() => situationQuery({ q: 'x' }), /no permitido/)
  assert.throws(() => situationQuery({ status: 'todos' }), /Estado inválido/)
  assert.throws(() => situationQuery({ epi_year: 2026 }), /juntos/)
  assert.throws(() => situationQuery({ epi_week: 47 }), /juntos/)
  assert.throws(() => situationQuery({ epi_year: '2026', epi_week: 47 }), /epi_year/)
  assert.throws(() => situationQuery({ confirmed_from: '13/11/2026' }), /Fecha inválida/)
  assert.throws(() => situationQuery({ neighborhood_id: 0 }), /neighborhood_id/)
  assert.throws(() => situationQuery({ include_outside_window: 'si' }), /include_outside_window/)
  assert.throws(() => situationQuery({ epi_year: 2026, epi_week: 47 }, ['epi_year']), /epi_week/)
})

test('servicio: rutas, Bearer y query por cada endpoint de la Iteración A', async () => {
  const { request, calls } = fakeRequest()
  const api = createSituationApi(request)
  await api.neighborhoods(TOKEN)
  await api.summary(TOKEN, { epi_year: 2026, epi_week: 47, window_days: 10 })
  await api.cases(TOKEN, { epi_year: 2026, epi_week: 47, window_days: 12, neighborhood_id: 3, include_outside_window: true })
  await api.caseDetail(TOKEN, 1041)
  await api.withdrawCase(TOKEN, 1041)
  await api.saveWeather(TOKEN, { epi_year: 2026, epi_week: 47, temp_max: 34.2, temp_min: 19.8, rain: true, humidity_mean: 48 })
  assert.deepEqual(calls.map(c => c.path), [
    '/api/v1/admin/situation/neighborhoods',
    '/api/v1/admin/situation/summary?epi_year=2026&epi_week=47&window_days=10',
    '/api/v1/admin/situation/cases?epi_year=2026&epi_week=47&window_days=12&neighborhood_id=3&include_outside_window=true',
    '/api/v1/admin/situation/cases/1041',
    '/api/v1/admin/situation/cases/1041',
    '/api/v1/admin/situation/weather',
  ])
  for (const call of calls) assert.equal(call.options.headers.Authorization, `Bearer ${TOKEN}`)
  assert.equal(calls[4].options.method, 'PATCH')
  assert.deepEqual(JSON.parse(calls[4].options.body), { status: 'retirado' }, 'quitar del mapa = estado retirado, sin otros campos')
  assert.equal(calls[5].options.method, 'POST')
  assert.equal(JSON.parse(calls[5].options.body).temp_max, 34.2)
})

test('servicio: el resumen no acepta filtros de caso (barrio, estado, sin ventana)', async () => {
  const { request, calls } = fakeRequest()
  const api = createSituationApi(request)
  await assert.rejects(api.summary(TOKEN, { neighborhood_id: 3 }), /Filtro no permitido: neighborhood_id/)
  await assert.rejects(api.summary(TOKEN, { status: 'retirado' }), /no permitido/)
  assert.equal(calls.length, 0, 'nada se envía si el filtro es inválido')
})

test('servicio: identificadores de caso y semana validados antes de pedir', async () => {
  const { request, calls } = fakeRequest()
  const api = createSituationApi(request)
  for (const id of [0, -1, 1.5, '12', null]) await assert.rejects(api.caseDetail(TOKEN, id), /inválido/)
  await assert.rejects(api.withdrawCase(TOKEN, 'x'), /inválido/)
  await assert.rejects(api.weather(TOKEN, 2026, 0), /inválida/)
  await assert.rejects(api.weather(TOKEN, 2026, 54), /inválida/)
  await assert.rejects(api.weather(TOKEN, undefined, 47), /inválida/)
  assert.equal(calls.length, 0)
})

test('servicio: 404 de clima es «sin datos», cualquier otro error se propaga', async () => {
  const notFound = Object.assign(new Error('No hay clima'), { status: 404 })
  const down = Object.assign(new Error('caído'), { status: 503 })
  assert.equal(await createSituationApi(fakeRequest(() => { throw notFound }).request).weather(TOKEN, 2026, 47), null)
  await assert.rejects(createSituationApi(fakeRequest(() => { throw down }).request).weather(TOKEN, 2026, 47), /caído/)
  const { request, calls } = fakeRequest()
  assert.deepEqual(await createSituationApi(request).weather(TOKEN, 2026, 47), { ok: true })
  assert.equal(calls[0].path, '/api/v1/admin/situation/weather/2026/47')
})

test('servicio: el clima sólo envía campos de la API', async () => {
  const { request, calls } = fakeRequest()
  const api = createSituationApi(request)
  await assert.rejects(api.saveWeather(TOKEN, { epi_year: 2026, epi_week: 47, dni: '1' }), /no permitido/)
  await api.saveWeather(TOKEN, { epi_year: 2026, epi_week: 47, temp_max: 30, temp_min: 20, temp_mean: 25, rain: false, rain_days: null, humidity_mean: 50, source: 'Pendiente de definir' })
  assert.equal(calls.length, 1)
})

test('fechas: formato dd/mm/aaaa y rangos de semana', () => {
  assert.equal(formatDate('2026-11-16'), '16/11/2026')
  assert.equal(formatShortDate('2026-11-13'), '13/11')
  assert.equal(formatRange('2026-11-16', '2026-11-22'), '16/11 – 22/11/2026')
  assert.equal(formatDate('16/11/2026'), '—')
  assert.equal(formatDate(undefined), '—')
  assert.equal(formatRange('', '2026-11-22'), '')
  assert.equal(epiLabel(2026, 47), 'SE 47 · 2026')
})

test('semanas recientes: la primera es la SE actual y las siguientes retroceden una semana', () => {
  const weeks = recentEpiWeeks('2026-11-15', 8)
  assert.equal(weeks.length, 8)
  assert.equal(new Set(weeks.map(w => w.key)).size, 8, 'sin repetidas')
  for (let index = 1; index < weeks.length; index++) {
    const newer = weeks[index - 1], older = weeks[index]
    if (newer.epi_week === 1) {
      assert.equal(older.epi_year, newer.epi_year - 1, 'cruce de año')
      assert.ok(older.epi_week >= 52)
    } else {
      assert.equal(older.epi_year, newer.epi_year)
      assert.equal(older.epi_week, newer.epi_week - 1)
    }
  }
  assert.equal(weeks[0].label, epiLabel(weeks[0].epi_year, weeks[0].epi_week))
  assert.deepEqual(recentEpiWeeks(undefined), [])
})

test('hora de la última carga en Córdoba (UTC−3): 13:42 UTC son las 10:42', () => {
  assert.equal(formatArgentinaDateTime('2026-11-20T13:42:00Z'), '20/11 10:42')
  assert.equal(formatArgentinaDateTime('no es fecha'), '—')
})

test('ventana: fin = confirmación + días; día 0 y día N incluidos, N+1 fuera (como el backend)', () => {
  assert.equal(addDays('2026-11-22', 10), '2026-12-02')
  assert.equal(addDays('2026-12-28', 8), '2027-01-05', 'cruza el año')
  assert.equal(inWindowOn('2026-11-20', '2026-11-20', 10), true, 'día 0')
  assert.equal(inWindowOn('2026-11-20', '2026-11-30', 10), true, 'día N')
  assert.equal(inWindowOn('2026-11-20', '2026-12-01', 10), false, 'día N+1')
  assert.equal(inWindowOn('2026-11-22', '2026-11-19', 10), false, 'antes de la confirmación')
  assert.equal(decimalText(34.2), '34,2')
  assert.equal(decimalText(null), '—')
  assert.equal(isSessionError({ status: 401 }), true)
  assert.equal(isSessionError({ status: 403 }), true)
  assert.equal(isSessionError({ status: 503 }), false)
})

test('origen del caso: Excel SISA con fila, carga manual sin datos personales', () => {
  assert.equal(originText({ origin: 'excel_sisa', source_row: 18 }), 'Excel SISA · fila 18')
  assert.equal(originText({ origin: 'excel_sisa', source_row: null }), 'Excel SISA')
  assert.equal(originText({ origin: 'manual', source_row: null }), 'Carga manual')
})

test('pines: activo sólido, fuera de ventana punteado y hueco, seleccionado más grande con halo', () => {
  const active = pinStyle({ inWindow: true })
  const outside = pinStyle({ inWindow: false })
  const selected = pinStyle({ inWindow: true, selected: true })
  assert.equal(active.kind, 'activo')
  assert.equal(active.dashArray, null, 'activo: trazo continuo')
  assert.equal(active.fillOpacity, 1, 'activo: relleno sólido')
  assert.equal(outside.kind, 'fuera_de_ventana')
  assert.ok(outside.dashArray, 'fuera de ventana: trazo punteado (no sólo color)')
  assert.notEqual(outside.fillColor, active.fillColor)
  assert.ok(selected.radius > active.radius && selected.halo && !active.halo)
  assert.match(selected.label, /seleccionado/)
  assert.notEqual(active.label, outside.label)
  assert.equal(pinStyle({ inWindow: false, selected: true }).halo.radius > outside.radius, true)
})

test('servicio: semanas con casos y casos de un año; el año se valida antes de pedir', async () => {
  const { request, calls } = fakeRequest()
  const api = createSituationApi(request)
  for (const year of [2019, 2027, 2024.5, '2024', undefined, null]) await assert.rejects(api.yearCases(TOKEN, year), /Año epidemiológico inválido/)
  assert.equal(calls.length, 0)
  await api.weeks(TOKEN)
  await api.yearCases(TOKEN, 2024)
  assert.deepEqual(calls.map(c => c.path), ['/api/v1/admin/situation/weeks', '/api/v1/admin/situation/years/2024/cases'])
  for (const call of calls) assert.equal(call.options.headers.Authorization, `Bearer ${TOKEN}`)
})

const WEEKS = [
  { epi_year: 2026, epi_week: 47, cases: 1 },
  { epi_year: 2024, epi_week: 20, cases: 1200 },
  { epi_year: 2024, epi_week: 5, cases: 34 },
]

test('selectores: años con casos más el actual y el elegido, del más reciente al más antiguo', () => {
  assert.deepEqual(yearOptions(WEEKS, 2026, 2022), [2026, 2024, 2022])
  assert.deepEqual(yearOptions(null, 2026, 2024), [2026, 2024], 'sin la lista de la API quedan el actual y el elegido')
  assert.deepEqual(yearOptions([], null, null), [])
})

test('selectores: semanas con su cantidad, más la actual (en su año) y la elegida', () => {
  assert.equal(casesText(1), '1 caso')
  assert.equal(casesText(0), '0 casos')
  assert.equal(casesText(1200), '1.200 casos')
  const current = { epi_year: 2026, epi_week: 49 }
  assert.deepEqual(yearWeekOptions(WEEKS, 2024, current, null).map(o => o.label), ['SE 20 · 1.200 casos', 'SE 5 · 34 casos'], 'la SE actual no entra en otro año')
  assert.deepEqual(yearWeekOptions(WEEKS, 2026, current, 10).map(o => o.label), ['SE 49 · 0 casos', 'SE 47 · 1 caso', 'SE 10 · 0 casos'])
  assert.deepEqual(yearWeekOptions(null, 2026, current, 10).map(o => [o.key, o.label]), [['2026-49', 'SE 49'], ['2026-10', 'SE 10']])
  assert.equal(wholeYearLabel(WEEKS, 2024), 'Todas las semanas · 1.234 casos')
  assert.equal(wholeYearLabel(WEEKS, 2026), 'Todas las semanas · 1 caso')
  assert.equal(wholeYearLabel(null, 2026), 'Todas las semanas')
})

test('vista anual: rango de cada SE, resumen por semana, barrio e indicadores', () => {
  assert.deepEqual(epiWeekBounds(2024, 1), { start: '2023-12-31', end: '2024-01-06' })
  assert.deepEqual(epiWeekBounds(2025, 53), { start: '2025-12-28', end: '2026-01-03' })
  assert.deepEqual(epiWeekBounds(2020, 1), { start: '2019-12-29', end: '2020-01-04' })
  const items = [
    { epi_year: 2024, epi_week: 5, neighborhood: { id: 1 } },
    { epi_year: 2024, epi_week: 20, neighborhood: { id: 2 } },
    { epi_year: 2024, epi_week: 5, neighborhood: null },
  ]
  assert.deepEqual(weekSummary(items).map(row => [row.key, row.cases, row.start]), [['2024-20', 1, '2024-05-12'], ['2024-5', 2, '2024-01-28']])
  assert.deepEqual(casesInNeighborhood(items, '1'), [items[0]])
  assert.equal(casesInNeighborhood(items, ''), items, 'sin barrio elegido se conserva la misma lista (el mapa no se rearma)')
  assert.deepEqual(yearIndicators(items), { cases: 3, weeks: 2, neighborhoods: 2 })
})

test('pin elegido en la vista anual: sólido, con halo y sin mencionar la ventana', () => {
  const style = pinStyle({ selected: true, year: true })
  assert.equal(style.kind, 'activo')
  assert.ok(style.halo)
  assert.equal(style.label, `${YEAR_CASE_LABEL}, seleccionado`)
  assert.doesNotMatch(style.label, /ventana/)
})

test('clima: parseo con coma o punto y media calculada', () => {
  assert.equal(parseDecimal('34,2'), 34.2)
  assert.equal(parseDecimal(' -3.5 '), -3.5)
  assert.equal(parseDecimal('26'), 26)
  assert.equal(parseDecimal(''), null)
  assert.equal(parseDecimal('abc'), null)
  assert.equal(parseDecimal('1,2,3'), null)
  assert.equal(meanOf(34.2, 19.8), 27)
  assert.equal(meanOf(30, 20), 25)
})

const valid = { tempMax: '34,2', tempMin: '19,8', tempMean: '27', rain: true, rainDays: '3', humidity: '48', source: 'Pendiente de definir' }

test('clima: un formulario con los valores del diseño es válido', () => {
  assert.deepEqual(validateWeather(valid), {})
  assert.deepEqual(validateWeather({ ...valid, rain: false, rainDays: 'x' }), {}, 'días de lluvia sólo si llovió')
  assert.deepEqual(validateWeather({ ...valid, rainDays: '' }), {}, 'días de lluvia opcionales')
})

test('clima: mínimo ≤ media ≤ máximo, rangos de temperatura y humedad, fuente obligatoria', () => {
  assert.match(validateWeather({ ...valid, tempMin: '35' }).tempMean, /entre la mínima y la máxima/)
  assert.match(validateWeather({ ...valid, tempMean: '40' }).tempMean, /entre la mínima y la máxima/)
  assert.match(validateWeather({ ...valid, tempMean: 'x' }).tempMean, /número/)
  assert.deepEqual(validateWeather({ ...valid, tempMean: '' }), {}, 'media vacía se calcula en el envío')
  assert.match(validateWeather({ ...valid, tempMax: '' }).tempMax, /máxima/)
  assert.match(validateWeather({ ...valid, tempMax: '60' }).tempMax, /entre -20 y 55/)
  assert.match(validateWeather({ ...valid, tempMin: '-25' }).tempMin, /entre -20 y 55/)
  assert.match(validateWeather({ ...valid, humidity: '101' }).humidity, /entre 0 y 100/)
  assert.match(validateWeather({ ...valid, humidity: '' }).humidity, /humedad/)
  assert.match(validateWeather({ ...valid, rainDays: '8' }).rainDays, /entre 1 y 7/)
  assert.match(validateWeather({ ...valid, rainDays: '2,5' }).rainDays, /entero/)
  assert.match(validateWeather({ ...valid, source: '   ' }).source, /fuente/)
  assert.match(validateWeather({ ...valid, source: 'x'.repeat(121) }).source, /120/)
})

test('clima: el payload calcula la media si falta, sin días de lluvia cuando no llovió', () => {
  assert.deepEqual(weatherFormPayload({ ...valid, tempMean: '' }, 2026, 47), {
    epi_year: 2026, epi_week: 47, temp_max: 34.2, temp_min: 19.8, temp_mean: 27, rain: true, rain_days: 3, humidity_mean: 48, source: 'Pendiente de definir',
  })
  const dry = weatherFormPayload({ ...valid, rain: false }, 2026, 47)
  assert.equal(dry.rain, false)
  assert.equal(dry.rain_days, null)
})

test('clima: el formulario se llena con el registro existente y con valores vacíos si no hay', () => {
  assert.deepEqual(weatherFormFrom(null), { tempMax: '', tempMin: '', tempMean: '', rain: true, rainDays: '', humidity: '', source: 'Pendiente de definir' })
  const filled = weatherFormFrom({ temp_max: 34.2, temp_min: 19.8, temp_mean: 27, rain: true, rain_days: 3, humidity_mean: 48, source: 'Fuente ficticia' })
  assert.deepEqual(filled, { tempMax: '34,2', tempMin: '19,8', tempMean: '27', rain: true, rainDays: '3', humidity: '48', source: 'Fuente ficticia' })
  assert.equal(weatherFormFrom({ temp_max: 1, temp_min: 0, temp_mean: 0.5, rain: false, rain_days: null, humidity_mean: 10, source: '' }).rainDays, '')
})

test('pantalla: usa el cliente de situación, nunca fetch directo, y el diálogo es accesible', async () => {
  const page = await source('../src/pages/AdminSituacion.jsx')
  assert.match(page, /createSituationApi\(apiRequest\)/)
  assert.doesNotMatch(page, /\bfetch\(/)
  assert.match(page, /<AdminLayout active="situacion"/)
  assert.match(page, /AdminLoginForm/)
  const dialog = await source('../src/components/SituationWeatherDialog.jsx')
  assert.match(dialog, /role="dialog"/)
  assert.match(dialog, /aria-modal="true"/)
  assert.match(dialog, /Escape/)
  assert.match(dialog, /Cargar clima · \{epiLabel\(epiYear, epiWeek\)\}/)
  const area = await source('../src/pages/AdminArea.jsx')
  assert.match(area, /<Route path="situacion" element={<AdminSituacion\/>}\/>/)
})

test('clima: la media calculada queda dentro de [mín, máx] tras redondear; con lluvia, cero días es inconsistente', () => {
  assert.equal(meanOf(20.05, 20.05), 20.05)
  assert.equal(meanOf(30, 20), 25)
  assert.deepEqual(weatherFormPayload({ ...valid, tempMax: '20,05', tempMin: '20,05', tempMean: '' }, 2026, 47).temp_mean, 20.05)
  assert.match(validateWeather({ ...valid, rainDays: '0' }).rainDays, /al menos 1 día/)
  assert.deepEqual(validateWeather({ ...valid, rainDays: '1' }), {})
  assert.equal(weatherFormPayload({ ...valid, rain: false, rainDays: '3' }, 2026, 47).rain_days, null, 'sin lluvia no se envían días')
})

test('calendario: el aviso indica el límite verificado y no inventa semanas posteriores', () => {
  assert.equal(calendarNoticeText({ verified_until: '2027-01-02', version: 'ar-snvs-2020-2026-v1' }),
    'El calendario epidemiológico validado llega hasta el 02/01/2027; falta incorporar el calendario oficial 2027. Se muestran casos por fecha.')
  assert.match(WEEK_OUTSIDE_CALENDAR, /Sin semana epidemiológica validada/)
})

test('pantalla sin SE en curso: casos por fecha, selector deshabilitado con explicación, KPI sin SE', async () => {
  const page = await source('../src/pages/AdminSituacion.jsx')
  assert.match(page, /calendarNoticeText\(boot\.data\.calendar_limit\)/)
  // Los selectores no dependen de la SE de hoy: sin ella se puede elegir un año con casos.
  assert.match(page, /id="situation-year"[^\n]*disabled=\{!boot\.data \|\| byDate\}/)
  assert.match(page, /id="situation-week"[^\n]*disabled=\{!boot\.data \|\| byDate \|\| !yearValue\}/)
  assert.doesNotMatch(page, /disabled=\{!current/)
  assert.match(page, /<option value="">Elegí un año<\/option>/)
  assert.match(page, /WEEK_OUTSIDE_CALENDAR/)
  assert.match(page, /'Sin SE'/)
  assert.match(page, /\.\.\.\(selectedYear && !byDate \? \{ epi_year: selectedYear, epi_week: selectedNumber \} : \{\}\)/)
  assert.match(page, /Fuera de ventana \(\{outside\.length\}\)/)
  assert.match(page, /WeatherIcon name="rain"/)
  assert.match(page, /situation-dot-active/)
})

test('mapa: encuadre por casos, barrios o centro fijo; capas y leyenda colapsables; no reajusta al seleccionar', async () => {
  const map = await source('../src/components/SituationMap.jsx')
  assert.match(map, /const FIT_MAX_ZOOM = 15/)
  assert.match(map, /map\.fitBounds\(bounds, \{ padding: FIT_PADDING, paddingBottomRight: \[FIT_PADDING\[0\] \+ reserved, FIT_PADDING\[1\]\], maxZoom: FIT_MAX_ZOOM \}\)/)
  // Cambio de tamaño: reencuadra sólo si el usuario no movió el mapa; los listeners se limpian.
  assert.match(map, /map\.on\('resize', reframe\)/)
  assert.match(map, /const reframe = \(\) => \{ if \(!motion\.current\.userMoved\) frame\(\) \}/)
  assert.match(map, /map\.on\('movestart zoomstart', onMoveStart\)/)
  assert.match(map, /window\.addEventListener\('resize', onWindowResize\)/)
  for (const off of [/map\.off\('resize', reframe\)/, /map\.off\('movestart zoomstart', onMoveStart\)/, /map\.off\('moveend', onMoveEnd\)/, /window\.removeEventListener\('resize', onWindowResize\)/]) assert.match(map, off)
  assert.match(map, /map\.setView\(SITUATION_CENTER, SITUATION_ZOOM\)/)
  assert.match(map, /const SITUATION_CENTER = \[-29\.418, -66\.856\]/)
  assert.match(map, /map\.panTo\(target\)/)
  assert.match(map, /\}, \[map, panelRef\]\)/)
  assert.match(map, /useEffect\(\(\) => \{ frame\(\) \}, \[frame, fitKey\]\)/)
  assert.match(map, /\}, \[map, selectedId\]\)/)
  assert.match(map, /'\(max-width: 767px\)'/)
  assert.match(map, /query\.addEventListener\('change', onChange\)/)
  assert.match(map, /setPanelOpen\(!query\.matches\)/)
  // El encuadre cambia con los casos visibles (semana) o con el año y el barrio (vista anual), nunca al elegir un caso.
  assert.match(map, /const casesKey = yearKey \? `anio:\$\{yearKey\}:\$\{visiblePins\.length > 0\}` : visiblePins\.map\(item => item\.id\)\.join\(','\)/)
  assert.match(map, /fitKey = `\$\{casesKey\}[^`]*\|\$\{narrow \? 'angosta' : 'ancha'\}`/)
  assert.doesNotMatch(map.match(/const casesKey = .*\r?\n.*fitKey = .*/)[0], /selected/)
  // Vista anual: un solo grupo en canvas, que no se rearma al elegir y se quita al desmontar.
  assert.match(map, /L\.canvas\(/)
  assert.match(map, /\}, \[map, items\]\)/)
  assert.match(map, /group\.remove\(\)\s+renderer\.remove\(\)/)
  assert.match(map, /Capas y leyenda/)
  assert.match(map, /aria-expanded=\{panelOpen\}/)
  assert.match(map, /hidden=\{!panelOpen\}/)
})

test('diálogo: Escape y Tab en document, fondo inerte mientras está abierto, portal a body', async () => {
  const dialog = await source('../src/components/SituationWeatherDialog.jsx')
  assert.match(dialog, /document\.addEventListener\('keydown', onKeyDown\)/)
  assert.match(dialog, /document\.removeEventListener\('keydown', onKeyDown\)/)
  assert.match(dialog, /setAttribute\('inert', ''\)/)
  assert.match(dialog, /removeAttribute\('inert'\)/)
  assert.match(dialog, /createPortal\(/)
  assert.match(dialog, /RAIN_DAYS_HINT = '1 a 7 días si hubo lluvia'/)
  assert.match(dialog, /, document\.body\)/)
  assert.doesNotMatch(dialog, /onKeyDown=\{keyDown\}/)
})

test('fechas: el hoy de Córdoba (UTC−3) es el tope de «Desde» y «Hasta»; 03:30 UTC ya es el día nuevo', () => {
  assert.equal(argentinaToday(Date.parse('2026-12-01T02:30:00Z')), '2026-11-30')
  assert.equal(argentinaToday(Date.parse('2026-12-01T03:30:00Z')), '2026-12-01')
})

test('pantalla: con «Hasta» la SE sale de la referencia del backend y el selector queda fijo; «Desde» y «Hasta» no pasan de hoy', async () => {
  const page = await source('../src/pages/AdminSituacion.jsx')
  assert.match(page, /const today = argentinaToday\(\)/)
  assert.equal([...page.matchAll(/max=\{today\}/g)].length, 2, 'Desde y Hasta con tope hoy')
  assert.match(page, /const byDate = Boolean\(filters\.confirmedTo\) && !invalidDates/)
  assert.match(page, /const shownWeek = byDate \? \(summaryData\?\.current_epi_week \?\? null\)/)
  assert.match(page, /<option value=\{shownKey\}>/)
  assert.match(page, /Según «Hasta»/)
  assert.match(page, /className="situation-header"/)
  assert.match(page, /crumbAside=/)
  const shell = await source('../src/components/AdminUI.jsx')
  assert.match(shell, /crumbAside/)
  assert.match(shell, /ui-breadcrumb-line/)
})
