// Situación actual (admin, Iteración B): carga manual y edición de un caso. Lógica pura de situation.mjs
// (validación, cambios, errores 422, SE de la fecha, payloads) y pruebas estáticas de rutas y campos.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  caseChanges, caseCreatePayload, caseMapPath, caseUpdatePayload, createSituationApi, epiWeekKey, hasPersonalData, keyLabel, mapSelectionFrom,
  NO_BARRIO, serverFieldErrors, validateCase, visibleUntil,
} from '../src/services/situation.mjs'

const source = path => readFile(new URL(path, import.meta.url), 'utf8')
const TOKEN = 'token-ficticio'
const TODAY = '2026-12-01'
const LIMIT = '2027-01-02'
const valid = {
  latitude: '-29.4200', longitude: '-66.8500', address: 'Calle Ficticia 1234', neighborhoodId: '7',
  confirmedOn: '2026-11-19', weekKey: '2026-46', weekEdited: false,
}
const create = (patch = {}) => validateCase({ ...valid, ...patch }, { today: TODAY, verifiedUntil: LIMIT })

function fakeRequest() {
  const calls = []
  return { calls, request: async (path, options = {}) => { calls.push({ path, options }); return { ok: true } } }
}

test('SE de una fecha: calendario ar-snvs-2020-2026-v1 (límites anuales de la API)', () => {
  assert.equal(epiWeekKey('2025-12-28'), '2025-53', 'SE53/2025 empieza el domingo 28/12/2025')
  assert.equal(epiWeekKey('2026-01-03'), '2025-53', 'SE53/2025 termina el sábado 03/01/2026')
  assert.equal(epiWeekKey('2026-01-04'), '2026-1', 'SE1/2026 empieza el domingo 04/01/2026')
  assert.equal(epiWeekKey('2026-11-19'), '2026-46')
  assert.equal(epiWeekKey(''), '')
  assert.equal(keyLabel('2026-46'), 'SE 46 · 2026')
  assert.equal(keyLabel(''), '')
})

test('ventana y semana del caso: visible hasta confirmación + 10 días; ruta del mapa con la SE', () => {
  assert.equal(visibleUntil('2026-11-19'), '2026-11-29', 'como en la pantalla B3: 19/11 → 29/11')
  assert.equal(visibleUntil(''), '')
  assert.equal(caseMapPath(1042, '2026-46'), '/admin/situacion?caso=1042&se=2026-46')
  assert.equal(caseMapPath(1042, ''), '/admin/situacion?caso=1042')
  assert.deepEqual(mapSelectionFrom(new URLSearchParams('caso=1042&se=2026-46')), { caseId: 1042, epiKey: '2026-46', year: null })
  assert.deepEqual(mapSelectionFrom(new URLSearchParams('caso=x&se=2026;46')), { caseId: null, epiKey: '', year: null }, 'lo inválido se ignora')
  assert.deepEqual(mapSelectionFrom(new URLSearchParams('')), { caseId: null, epiKey: '', year: null })
  assert.deepEqual(mapSelectionFrom(new URLSearchParams('anio=2024')), { caseId: null, epiKey: '', year: 2024 })
  assert.deepEqual(mapSelectionFrom(new URLSearchParams('anio=2024&se=2026-46')), { caseId: null, epiKey: '2026-46', year: null }, 'con se válido manda la semana')
  assert.deepEqual(mapSelectionFrom(new URLSearchParams('anio=2024&se=x')), { caseId: null, epiKey: '', year: 2024 })
  for (const anio of ['2019', '2027', 'abc', '2024.0', ' 2024', '']) assert.equal(mapSelectionFrom(new URLSearchParams({ anio })).year, null, `anio=${anio}`)
})

test('validación de la carga: un formulario con datos ficticios válidos no tiene errores', () => {
  assert.deepEqual(create(), {})
})

test('validación de la carga: ciudad, fecha futura, fecha fuera del calendario y coordenadas mal escritas', () => {
  assert.equal(create({ latitude: '-31.2' }).latitude, 'Fuera de la ciudad: la latitud debe estar entre −29,53 y −29,34.')
  assert.equal(create({ longitude: '-66.5' }).longitude, 'Fuera de la ciudad: la longitud debe estar entre −66,98 y −66,76.')
  assert.equal(create({ latitude: '' }).latitude, 'Ingresá la latitud.')
  assert.equal(create({ latitude: 'abc' }).latitude, 'Ingresá un número, por ejemplo −29,4126.')
  assert.equal(create({ latitude: '-29,4200' }).latitude, undefined, 'la coma decimal se acepta en el campo')
  assert.equal(create({ confirmedOn: '' }).confirmed_on, 'Ingresá la fecha de confirmación.')
  assert.equal(create({ confirmedOn: '2026-12-02' }).confirmed_on, 'La fecha no puede ser futura.')
  assert.equal(validateCase({ ...valid, confirmedOn: '2027-01-05' }, { today: '2027-01-06', verifiedUntil: LIMIT }).confirmed_on,
    'Fuera del calendario validado: llega hasta el 02/01/2027.')
})

test('validación de la carga: barrio obligatorio, dirección sin datos personales y de largo acotado', () => {
  assert.equal(create({ neighborhoodId: '' }).neighborhood_id, 'Elegí el barrio del domicilio.')
  assert.equal(create({ neighborhoodId: NO_BARRIO }).neighborhood_id, 'Elegí el barrio del domicilio.', '«Sin barrio» no se admite al cargar')
  assert.equal(create({ address: '   ' }).address, 'Ingresá la dirección.')
  assert.equal(create({ address: 'Calle Ficticia 1234 DNI 12345678' }).address, 'No incluyas DNI, teléfonos ni correos en la dirección.')
  assert.equal(create({ address: 'Calle Ficticia, tel 351 555 1234' }).address, 'No incluyas DNI, teléfonos ni correos en la dirección.')
  assert.equal(create({ address: 'ficticia@example.test' }).address, 'No incluyas DNI, teléfonos ni correos en la dirección.')
  assert.match(create({ address: 'x'.repeat(161) }).address, /hasta 160 caracteres/)
  assert.equal(create({ address: 'x'.repeat(160) }).address, undefined)
})

test('datos personales: DNI, teléfono y correo se detectan; una calle y número no', () => {
  assert.equal(hasPersonalData('Calle Ficticia 1234'), false)
  assert.equal(hasPersonalData('DNI 30123456'), true)
  assert.equal(hasPersonalData('Tel +54 351 555 1234'), true)
  assert.equal(hasPersonalData('nombre@ejemplo.test'), true)
})

test('SE editada a mano: debe contener la fecha de confirmación; sin editar no se valida ni se envía', () => {
  const other = create({ weekEdited: true, weekKey: '2026-45' })
  assert.match(other.epi_week, /no contiene la fecha de confirmación: corresponde SE 46 · 2026/)
  assert.equal(create({ weekEdited: true, weekKey: '2026-46' }).epi_week, undefined)
  assert.equal(create({ weekEdited: false, weekKey: '2026-45' }).epi_week, undefined, 'sin edición la SE no se valida')
})

test('edición: no valida coordenadas ni barrio, sólo los campos editables', () => {
  const edit = { ...valid, latitude: '', longitude: '', neighborhoodId: '' }
  assert.deepEqual(validateCase(edit, { today: TODAY, verifiedUntil: LIMIT, mode: 'edit' }), {})
  assert.match(validateCase({ ...edit, address: '' }, { today: TODAY, verifiedUntil: LIMIT, mode: 'edit' }).address, /Ingresá la dirección/)
})

test('cambios de la edición: sólo lo que difiere, la SE sólo si el usuario la eligió, «Sin barrio» como null', () => {
  const original = { address: 'Calle Ficticia 1234', neighborhood: { id: 7, name: 'Barrio Norte Este ficticio' }, confirmed_on: '2026-11-19', epi_year: 2026, epi_week: 46 }
  const same = { address: 'Calle Ficticia 1234', neighborhoodId: '7', confirmedOn: '2026-11-19', weekKey: '2026-46', weekEdited: false }
  assert.deepEqual(caseChanges(original, same), {}, 'sin cambios no se envía nada')
  assert.deepEqual(caseChanges(original, { ...same, address: '  Calle   Ficticia 999 ' }), { address: 'Calle Ficticia 999' })
  assert.deepEqual(caseChanges(original, { ...same, neighborhoodId: NO_BARRIO }), { neighborhood_id: null })
  assert.deepEqual(caseChanges(original, { ...same, neighborhoodId: '9' }), { neighborhood_id: 9 })
  assert.deepEqual(caseChanges(original, { ...same, confirmedOn: '2026-11-20' }), { confirmed_on: '2026-11-20' }, 'sin SE: el servidor la recalcula')
  assert.deepEqual(caseChanges(original, { ...same, weekEdited: true, weekKey: '2026-46' }), {}, 'una SE igual a la original no se envía')
  assert.deepEqual(caseChanges(original, { ...same, confirmedOn: '2026-11-22', weekEdited: true, weekKey: '2026-47' }),
    { confirmed_on: '2026-11-22', epi_year: 2026, epi_week: 47 })
  assert.deepEqual(caseChanges({ ...original, neighborhood: null }, { ...same, neighborhoodId: NO_BARRIO }), {}, 'sin barrio en origen y destino')
})

test('payloads: sólo los campos de la API; SE completa o ninguna; la edición exige al menos un cambio', () => {
  assert.deepEqual(caseCreatePayload({ latitude: -29.42, longitude: -66.85, address: 'x', neighborhood_id: 7, confirmed_on: '2026-11-19', classification: 'confirmado' }).classification, 'confirmado')
  assert.throws(() => caseCreatePayload({ latitude: 1, dni: '30123456' }), /Campo de caso no permitido: dni/)
  assert.throws(() => caseCreatePayload({ patient_name: 'x' }), /no permitido/)
  assert.throws(() => caseCreatePayload({ epi_year: 2026 }), /juntos/)
  assert.throws(() => caseCreatePayload({ epi_week: 46 }), /juntos/)
  assert.deepEqual(caseUpdatePayload({ address: 'Calle Ficticia 999' }), { address: 'Calle Ficticia 999' })
  assert.throws(() => caseUpdatePayload({}), /No hay cambios/)
  assert.throws(() => caseUpdatePayload({ latitude: -29.4 }), /no permitido/, 'la edición no cambia coordenadas')
  assert.throws(() => caseUpdatePayload({ epi_year: 2026 }), /juntos/)
  assert.throws(() => caseUpdatePayload({ status: 'retirado' }), /no permitido/, 'retirar tiene su propia acción')
})

test('errores 422 por campo: cada error llega a su campo; los sin campo van al mensaje general', () => {
  const detail = [
    { loc: ['body', 'latitude'], msg: 'Fuera de la ciudad', type: 'value_error' },
    { loc: ['body', 'longitude'], msg: 'Fuera de la ciudad', type: 'value_error' },
    { loc: ['body', 'confirmed_on'], msg: 'La fecha no puede ser futura', type: 'value_error' },
    { loc: ['body', 'epi_week'], msg: 'La semana epidemiológica indicada no contiene la fecha de confirmación', type: 'value_error' },
    { loc: ['body', 'epi_year'], msg: 'Año fuera del calendario', type: 'value_error' },
    { loc: ['body', 'notified_on'], msg: 'La fecha no puede ser futura', type: 'value_error' },
  ]
  const found = serverFieldErrors(detail)
  assert.deepEqual(Object.keys(found.fields).sort(), ['confirmed_on', 'epi_week', 'latitude', 'longitude'], 'epi_year cae en la SE; el resto en general')
  assert.equal(found.fields.latitude, 'Fuera de la ciudad')
  assert.equal(found.fields.epi_week, 'La semana epidemiológica indicada no contiene la fecha de confirmación', 'el primer error del campo gana')
  assert.equal(found.general, 'Año fuera del calendario · La fecha no puede ser futura')
})

test('errores 422 generales: el mensaje de texto de la API va al mensaje general sin campos', () => {
  assert.deepEqual(serverFieldErrors('Datos administrativos inválidos. Revisá los campos y sus límites.'),
    { fields: {}, general: 'Datos administrativos inválidos. Revisá los campos y sus límites.' })
  assert.deepEqual(serverFieldErrors(undefined), { fields: {}, general: '' })
})

test('cliente: alta, locate y edición usan las rutas y verbos de la API, sin campos extra', async () => {
  const { request, calls } = fakeRequest()
  const api = createSituationApi(request)
  await api.createCase(TOKEN, { latitude: -29.42, longitude: -66.85, address: 'Calle Ficticia 1234', neighborhood_id: 7, confirmed_on: '2026-11-19', classification: 'confirmado' })
  await api.locateNeighborhood(TOKEN, -29.42, -66.85)
  await api.updateCase(TOKEN, 1042, { address: 'Calle Ficticia 999' })
  assert.deepEqual(calls.map(call => [call.options.method ?? 'GET', call.path]), [
    ['POST', '/api/v1/admin/situation/cases'],
    ['GET', '/api/v1/admin/situation/neighborhoods/locate?lat=-29.42&lng=-66.85'],
    ['PATCH', '/api/v1/admin/situation/cases/1042'],
  ])
  for (const call of calls) assert.equal(call.options.headers.Authorization, `Bearer ${TOKEN}`)
  assert.deepEqual(JSON.parse(calls[0].options.body), { latitude: -29.42, longitude: -66.85, address: 'Calle Ficticia 1234', neighborhood_id: 7, confirmed_on: '2026-11-19', classification: 'confirmado' })
  assert.deepEqual(JSON.parse(calls[2].options.body), { address: 'Calle Ficticia 999' })
  await assert.rejects(api.createCase(TOKEN, { latitude: 1, dni: '30123456' }), /no permitido/)
  await assert.rejects(api.locateNeighborhood(TOKEN, Number.NaN, -66.8), /inválidas/)
  await assert.rejects(api.updateCase(TOKEN, 0, { address: 'x' }), /inválido/)
  assert.equal(calls.length, 3, 'lo inválido no llega a la red')
})

test('pantalla de carga: rutas, rutas de edición, sin campos de identidad y sin fetch directo', async () => {
  const page = await source('../src/pages/AdminSituacionCargar.jsx')
  assert.match(page, /createSituationApi\(apiRequest\)/)
  assert.doesNotMatch(page, /\bfetch\(/)
  assert.match(page, /<AdminLayout active="situacion"/)
  assert.match(page, /AdminLoginForm/)
  assert.match(page, /Cargar caso confirmado/)
  assert.match(page, /Guardar caso/)
  assert.match(page, /Cancelar/)
  assert.match(page, /No se cargan nombre, DNI, teléfono ni fecha de nacimiento\./)
  assert.match(page, /Subir Excel SISA/)
  assert.match(page, /<UiButton to="\/admin\/situacion\/excel">Subir Excel SISA<\/UiButton>/, 'Excel SISA lleva a la importación (C)')
  assert.doesNotMatch(page, /title=\{SOON\}>Subir Excel SISA/)
  assert.match(page, /Extraer coordenadas/)
  assert.match(page, /Pegar enlace o coordenadas/)
  assert.match(page, /Sugerido por la ubicación · podés cambiarlo/)
  assert.match(page, /Calculada desde la fecha · editable/)
  assert.match(page, /Visible en el mapa de situación actual hasta el/)
  assert.match(page, /Antes de guardar/)
  assert.match(page, /Uso interno/)
  assert.match(page, /aria-invalid/)
  assert.match(page, /aria-describedby/)
  assert.match(page, /summaryRef\.current\?\.focus\(\)/, 'foco al resumen tras un envío fallido')
  assert.match(page, /Ver en el mapa/)
  assert.match(page, /Cargar otro caso/)
  assert.match(page, /Editar caso #/)
  assert.match(page, /Guardar cambios/)
  // Ningún control pide identidad: ni nombre, apellido, DNI, teléfono ni fecha de nacimiento.
  assert.doesNotMatch(page, /label="(Nombre|Apellido|DNI|Teléfono|Fecha de nacimiento)/)
  assert.doesNotMatch(page, /name="(nombre|apellido|dni|telefono|nacimiento|fecha_nacimiento)/i)
  // La pantalla no expone la fecha de síntomas (el diseño no la muestra) ni clasificación distinta de «confirmado».
  assert.doesNotMatch(page, /symptoms_on|Fecha de síntomas/)
  const area = await source('../src/pages/AdminArea.jsx')
  assert.match(area, /<Route path="situacion\/cargar" element=\{<AdminSituacionCargar\/>\}\/>/)
  assert.match(area, /<Route path="situacion\/casos\/:id\/editar" element=\{<AdminSituacionCargar editing\/>\}\/>/)
})

test('mapa de situación: «Cargar caso» habilitado con enlace, «Editar» en el detalle, selección por URL y aviso de guardado', async () => {
  const page = await source('../src/pages/AdminSituacion.jsx')
  assert.match(page, /<UiButton variant="primary" to="\/admin\/situacion\/cargar">Cargar caso<\/UiButton>/)
  assert.match(page, /<UiButton to="\/admin\/situacion\/excel">Subir Excel SISA<\/UiButton>/, 'Excel SISA habilitado desde C')
  assert.doesNotMatch(page, /disabled title=\{SOON\}/)
  assert.match(page, /<UiButton to=\{`\/admin\/situacion\/casos\/\$\{item\.id\}\/editar`\}>Editar<\/UiButton>/)
  assert.match(page, /mapSelectionFrom\(searchParams\)/)
  assert.match(page, /navigationState\?\.saved/)
  assert.doesNotMatch(page, /disabled title=\{SOON\}>Cargar caso/)
  assert.match(page, /import \{ useLoad \} from '\.\.\/components\/useLoad'/)
  assert.doesNotMatch(page, /^function useLoad/m, 'useLoad vive en components/useLoad.js')
})

test('las rutas de la carga y la edición están en el menú de Situación actual', async () => {
  const { sectionForPath } = await import('../src/services/adminShell.mjs')
  assert.equal(sectionForPath('/admin/situacion/cargar').key, 'situacion')
  assert.equal(sectionForPath('/admin/situacion/casos/12/editar').key, 'situacion')
})

test('sin barrios cargados en la base, el barrio no se exige y el caso se guarda sin barrio', async () => {
  assert.match(create({ neighborhoodId: '' }).neighborhood_id, /Elegí el barrio/)
  const noLayer = validateCase({ ...valid, neighborhoodId: '' }, { today: TODAY, verifiedUntil: LIMIT, barriosAvailable: false })
  assert.equal(noLayer.neighborhood_id, undefined)
  assert.deepEqual(noLayer, {})
  const page = await readFile(new URL('../src/pages/AdminSituacionCargar.jsx', import.meta.url), 'utf8')
  assert.ok(page.includes('neighborhood_id: /^\\d+$/.test(neighborhoodId) ? Number(neighborhoodId) : null'), 'sin barrio elegido se envía null')
  assert.match(page, /No hay barrios cargados en esta base/)
})
