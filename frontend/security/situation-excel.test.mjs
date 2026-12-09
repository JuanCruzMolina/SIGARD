// Situación actual (admin, Iteración C): importación de Excel SISA. Validación previa en el cliente, etiquetas y
// contadores, mapeo permitido por la API, transporte (multipart y descargas) y reglas de privacidad de la pantalla.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  BATCH_STATUS_LABELS, batchBadgeLabel, batchTone, coordsText, createSituationApi, errorsFileName, epiWeekNumber, filterRows, IMPORT_MAX_BYTES,
  importButtonLabel, importCounts, importMapPath, importProblem, ignoredLabels, ignoredText, IMPORT_TABS, mappingChoice, mappingPatch,
  mappingStatus, rowsCaption, saveBlob, tabCount, TEMPLATE_FILE_NAME, validateImportFile, withdrawalDoneText, withdrawalWeeksText,
  withdrawnText,
} from '../src/services/situation.mjs'

const source = path => readFile(new URL(path, import.meta.url), 'utf8')
const TOKEN = 'token-ficticio'

test('validación previa: sólo extensión, vacío y tamaño (los mismos textos que la API)', () => {
  const file = (name, size) => ({ name, size })
  assert.equal(validateImportFile(file('SISA_SE46_ficticio.xlsx', 1024)), '')
  assert.equal(validateImportFile(file('SISA_SE46_ficticio.XLSX', 1024)), '', 'la extensión no distingue mayúsculas')
  assert.equal(validateImportFile(file('casos_noviembre.csv', 1024)), 'Formato no admitido: subí un archivo .xlsx.')
  assert.equal(validateImportFile(file('sin_extension', 1024)), 'Formato no admitido: subí un archivo .xlsx.')
  assert.equal(validateImportFile(undefined), 'Formato no admitido: subí un archivo .xlsx.')
  assert.equal(validateImportFile(file('vacio.xlsx', 0)), 'El archivo está vacío.')
  assert.equal(validateImportFile(file('limite.xlsx', IMPORT_MAX_BYTES)), '', 'exactamente 10 MB se admite')
  assert.equal(validateImportFile(file('grande.xlsx', IMPORT_MAX_BYTES + 1)), 'El archivo supera 10 MB; dividilo en archivos más chicos.')
  assert.equal(TEMPLATE_FILE_NAME, 'sigard-plantilla-sisa.xlsx')
})

test('C2: el mensaje del servidor con su forma de resolverlo, sin valores del archivo', () => {
  const problem = (status, message) => importProblem({ status, message })
  assert.deepEqual(problem(422, 'El archivo supera 10 MB; dividilo en archivos más chicos.').hint, 'Dividí el archivo en partes de hasta 10 MB.')
  assert.deepEqual(problem(422, 'Formato no admitido: subí un archivo .xlsx.').hint, 'Exportá el reporte de SISA como .xlsx o usá la plantilla.')
  assert.deepEqual(problem(422, 'El archivo no es un .xlsx válido.').hint, 'Abrilo en Excel y guardalo de nuevo como .xlsx.')
  assert.deepEqual(problem(422, 'El archivo está vacío.').hint, 'Elegí un archivo con datos.')
  assert.equal(problem(422, 'El archivo no tiene columnas de coordenadas (latitud y longitud) ni de domicilio.').title, 'No se puede leer el archivo')
  assert.match(problem(422, 'El archivo no tiene columnas de coordenadas (latitud y longitud) ni de domicilio.').hint, /encabezados y las columnas de SISA/)
  assert.equal(problem(409, 'La importación ya está en curso').title, 'No se puede continuar con este lote')
  assert.match(problem(409, 'La importación ya está en curso').hint, /Esperá/)
  assert.equal(problem(500, 'La importación falló y no se guardó ningún caso. Subí el archivo nuevamente.').title, 'La importación no se completó')
  assert.equal(problem(undefined, '').message, 'No se pudo completar la operación.')
  assert.equal(problem(422, 'Algo raro').hint, 'Revisá el archivo y subilo nuevamente.')
})

test('contadores, pestañas y aviso de filas: la API devuelve sólo las primeras 200', () => {
  const counts = importCounts({ rows_read: 24, rows_valid: 18, rows_error: 4, rows_duplicate: 2 })
  assert.deepEqual(counts, { read: 24, valid: 18, error: 4, duplicate: 2, rejected: 6 })
  assert.deepEqual(importCounts(undefined), { read: 0, valid: 0, error: 0, duplicate: 0, rejected: 0 })
  assert.deepEqual(IMPORT_TABS.map(tab => `${tab.label} (${tabCount(tab.key, counts)})`),
    ['Todas (24)', 'Válidas (18)', 'Con error (4)', 'Duplicadas (2)'])
  const rows = [{ status: 'valida' }, { status: 'error' }, { status: 'duplicada' }, { status: 'valida' }]
  assert.equal(filterRows(rows, 'todas').length, 4)
  assert.equal(filterRows(rows, 'valida').length, 2)
  assert.deepEqual(filterRows(rows, 'error'), [{ status: 'error' }])
  assert.equal(filterRows(undefined, 'todas').length, 0)
  assert.equal(rowsCaption(24, 24), 'Mostrando 24 de 24 filas.')
  assert.equal(rowsCaption(200, 1234), 'Mostrando las primeras 200 de 1234 filas.')
  assert.equal(importButtonLabel(0), 'Importar 0 casos')
  assert.equal(importButtonLabel(1), 'Importar 1 caso')
  assert.equal(importButtonLabel(18), 'Importar 18 casos')
})

test('estados de lote y de columnas: texto además del color, columnas ignoradas sin valores', () => {
  assert.equal(batchBadgeLabel({ status: 'importado', rows_valid: 21 }), '21 importadas')
  assert.equal(batchBadgeLabel({ status: 'validado', rows_valid: 3 }), 'Sin importar')
  assert.equal(batchBadgeLabel({ status: 'fallido' }), 'Fallido')
  assert.equal(batchTone('importado'), 'ok')
  assert.equal(batchTone('fallido'), 'alert')
  assert.equal(batchTone('validado'), 'neutral')
  assert.equal(ignoredText(0), 'Ninguna columna de identidad en el archivo')
  assert.equal(ignoredText(1), '1 columna descartada sin leer')
  assert.equal(ignoredText(5), '5 columnas descartadas sin leer')
  assert.deepEqual(ignoredLabels(['apellido', 'dni', 'fecha de nacimiento', 'telefono', 'nombre']),
    ['Apellido', 'DNI / documento', 'Fecha de nacimiento', 'Teléfono', 'Nombre'])
  assert.equal(errorsFileName('SISA-2026-11-20-01'), 'sigard-importacion-SISA-2026-11-20-01-errores.csv')
})

test('filas y mapa: coordenadas con signo menos, SE de la fecha y ruta del mapa tras importar (año)', () => {
  assert.equal(coordsText(-29.41023, -66.86114), '−29.4102, −66.8611')
  assert.equal(coordsText(null, -66.8), '—')
  assert.equal(epiWeekNumber('2026-11-19'), 46)
  assert.equal(epiWeekNumber(null), '—')
  assert.equal(importMapPath(2026), '/admin/situacion?anio=2026')
  assert.equal(importMapPath(2024), '/admin/situacion?anio=2024')
  assert.equal(importMapPath(null), '/admin/situacion', 'sin casos activos en el lote')
  assert.equal(importMapPath(undefined), '/admin/situacion')
})

test('mapeo: sólo se cambia la columna que provee un campo del caso, con la forma que acepta la API', () => {
  const used = { column: 9, source: 'Fecha inicio síntomas', target: 'symptoms_on', status: 'usada' }
  const available = { column: 17, source: 'FIS alternativa', target: 'symptoms_on', status: 'disponible' }
  assert.deepEqual(mappingChoice(used), {
    value: 'si',
    options: [{ value: 'si', label: 'Fecha de inicio de síntomas (FIS)' }, { value: 'no', label: 'No usar esta columna' }],
  })
  assert.equal(mappingChoice(available).value, 'no')
  assert.equal(mappingChoice({ column: 1, source: 'Apellido', target: null, status: 'identidad' }), null, 'identidad: no hay selector')
  assert.equal(mappingChoice({ column: 2, source: 'Evento', target: null, status: 'ignorada' }), null)
  assert.deepEqual(mappingPatch(available, 'si'), { target: 'symptoms_on', column: 17 })
  assert.deepEqual(mappingPatch(used, 'no'), { target: 'symptoms_on', column: null })
  assert.throws(() => mappingPatch({ target: null, column: 1 }, 'si'), /no provee ningún campo/)
  assert.throws(() => mappingPatch(used, 'quizás'), /inválida/)
  assert.deepEqual(mappingStatus(used), { label: 'Reconocida', tone: 'ok' })
  assert.equal(mappingStatus(available).label, 'Disponible')
  assert.equal(mappingStatus({ status: 'identidad' }).label, 'Identidad · no se lee')
})

test('transporte: subida multipart con el archivo y el token, mapeo PATCH con {target, column}, confirmación y lista', async () => {
  const uploads = [], requests = [], downloads = []
  const api = createSituationApi(
    async (path, options = {}) => { requests.push({ path, options }); return { ok: true } },
    {
      upload: async (path, options) => { uploads.push({ path, options }); return { batch: { id: 3 } } },
      download: async (path, options) => { downloads.push({ path, options }); return new Blob(['x']) },
    },
  )
  const file = new File(['zip-ficticio'], 'SISA_SE46_ficticio.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })

  await api.previewImport(TOKEN, file)
  assert.equal(uploads[0].path, '/api/v1/admin/situation/imports/preview')
  assert.equal(uploads[0].options.method, 'POST')
  assert.equal(uploads[0].options.headers.Authorization, `Bearer ${TOKEN}`)
  assert.ok(uploads[0].options.body instanceof FormData, 'el archivo viaja como multipart')
  const sent = uploads[0].options.body.get('file')
  assert.equal(sent.name, 'SISA_SE46_ficticio.xlsx')
  assert.equal([...uploads[0].options.body.keys()].join(','), 'file', 'sólo el campo file')

  await api.updateImportMapping(TOKEN, 3, { target: 'symptoms_on', column: 17 })
  const patch = requests.at(-1)
  assert.equal(patch.path, '/api/v1/admin/situation/imports/3/mapping')
  assert.equal(patch.options.method, 'PATCH')
  assert.deepEqual(JSON.parse(patch.options.body), { target: 'symptoms_on', column: 17 })
  await assert.rejects(api.updateImportMapping(TOKEN, 3, { target: 'apellido', column: 4 }), /desconocido/)
  await assert.rejects(api.updateImportMapping(TOKEN, 3, { target: 'address', column: 'A' }), /inválida/)
  await assert.rejects(api.updateImportMapping(TOKEN, 0, { target: 'address', column: 1 }), /lote inválido/)

  await api.confirmImport(TOKEN, 3)
  assert.equal(requests.at(-1).path, '/api/v1/admin/situation/imports/3/confirm')
  assert.equal(requests.at(-1).options.method, 'POST')
  await api.getImport(TOKEN, 3)
  assert.equal(requests.at(-1).path, '/api/v1/admin/situation/imports/3')
  await api.listImports(TOKEN)
  assert.equal(requests.at(-1).path, '/api/v1/admin/situation/imports')
  assert.equal(requests.at(-1).options.headers.Authorization, `Bearer ${TOKEN}`)
})

test('descargas: plantilla y reporte de errores con autenticación, sin token en la URL', async () => {
  const downloads = []
  const api = createSituationApi(async () => ({}), {
    upload: async () => ({}),
    download: async (path, options) => { downloads.push({ path, options }); return new Blob(['x']) },
  })
  const blob = await api.downloadTemplate(TOKEN)
  assert.ok(blob instanceof Blob)
  assert.equal(downloads[0].path, '/api/v1/admin/situation/imports/template.xlsx')
  assert.equal(downloads[0].options.headers.Authorization, `Bearer ${TOKEN}`)
  await api.downloadErrorsCsv(TOKEN, 7)
  assert.equal(downloads[1].path, '/api/v1/admin/situation/imports/7/errors.csv')
  assert.equal(downloads[1].options.headers.Authorization, `Bearer ${TOKEN}`)
  for (const entry of downloads) assert.doesNotMatch(entry.path, /token|Bearer/i, 'ninguna URL lleva credenciales')
  // Sin transporte de descargas, la llamada falla con un mensaje claro en vez de pedir la red.
  const bare = createSituationApi(async () => ({}))
  await assert.rejects(bare.downloadTemplate(TOKEN), /transporte de descargas/)
  await assert.rejects(bare.previewImport(TOKEN, new File(['x'], 'a.xlsx')), /carga de archivos/)
})

test('saveBlob: enlace temporal con el nombre, clic y revocación; no deja el Blob en el documento', () => {
  const log = []
  const anchor = { click() { log.push(['click', this.download, this.href]) } }
  const env = {
    URL: { createObjectURL: blob => { log.push(['create', blob.size]); return 'blob:ficticio' }, revokeObjectURL: url => log.push(['revoke', url]) },
    document: { createElement: tag => { log.push(['element', tag]); return anchor } },
  }
  saveBlob(new Blob(['abc']), 'sigard-plantilla-sisa.xlsx', env)
  assert.deepEqual(log, [
    ['create', 3], ['element', 'a'], ['click', 'sigard-plantilla-sisa.xlsx', 'blob:ficticio'], ['revoke', 'blob:ficticio'],
  ])
})

test('pantalla de importación: rutas, sin lectura del archivo en el navegador ni almacenamiento local, sin identidad en el estado', async () => {
  const page = await source('../src/pages/AdminSituacionExcel.jsx')
  const service = await source('../src/services/situation.mjs')
  // El archivo sube tal cual: no se parsea ni se lee en el cliente, ni se guarda en estado o en almacenamiento local.
  assert.doesNotMatch(page, /FileReader|arrayBuffer|\.text\(\)|from 'xlsx'|sheetjs|openpyxl/i)
  assert.doesNotMatch(page, /localStorage/)
  assert.doesNotMatch(service, /localStorage/)
  assert.doesNotMatch(page, /\bfetch\(/, 'la pantalla pasa por el servicio')
  // Ningún estado guarda datos de identidad (el backend no los devuelve, y la pantalla no los pide).
  const stateLines = page.split('\n').filter(line => /useState\(/.test(line))
  assert.ok(stateLines.length >= 8)
  assert.doesNotMatch(stateLines.join('\n'), /apellido|nombre|dni|telefono|nacimiento|correo/i)
  assert.doesNotMatch(page, /<input(?![^>]*type="file")[^>]*>/, 'el único campo de entrada es el archivo')
  // Carga por teclado: el botón «Elegir archivo» abre el selector, y el input oculto no recibe foco.
  assert.match(page, /accept="\.xlsx"/)
  assert.match(page, /<UiButton variant="primary" onClick=\{\(\) => inputRef\.current\?\.click\(\)\}/)
  assert.match(page, /Elegir archivo/)
  // Pasos y estado: aria-current en el paso actual y texto de estado.
  assert.match(page, /aria-current=\{state === 'current' \? 'step' : undefined\}/)
  assert.match(page, /'Paso actual'/)
  // Progreso indeterminado durante la importación.
  assert.match(page, /role="progressbar"/)
  assert.match(page, /aria-busy="true"/)
  assert.match(page, /No cierres esta pantalla mientras se importa\./)
  // Textos de C1–C5.
  for (const text of [
    'Cargar casos desde Excel SISA', 'Arrastrá el archivo .xlsx acá', 'Descargar plantilla .xlsx', 'Columnas que se usan',
    'Se ignoran al importar', 'Últimas cargas', 'Mapeo de columnas', 'Validación de filas', 'Volver', 'Importando casos…',
    'Descargar reporte de errores (.csv)', 'Ver en el mapa', 'Subir otro archivo', 'Cargar un caso a mano', 'Datos ficticios',
  ]) assert.ok(page.includes(text) || service.includes(text), `texto del diseño: ${text}`)
  assert.match(page, /importButtonLabel\(counts\.valid\)/)
  assert.match(page, /disabled=\{counts\.valid === 0 \|\| busy !== ''\}/, 'Importar deshabilitado con 0 válidas')
  // Descargas y rutas de la API.
  assert.match(page, /api\.downloadTemplate\(token\)/)
  assert.match(page, /api\.downloadErrorsCsv\(token, result\.batch\.id\)/)
  assert.match(page, /createSituationApi\(apiRequest, \{ upload: apiUpload, download: apiDownload \}\)/)
  assert.match(page, /api\.updateImportMapping\(token, preview\.batch\.id, mappingPatch\(entry, value\)\)/)
  assert.match(page, /api\.confirmImport\(token, preview\.batch\.id\)/)
  assert.match(page, /api\.listImports\(token/)
  assert.match(page, /include_outside_window: true/)
  // Rutas y enlaces.
  const area = await source('../src/pages/AdminArea.jsx')
  assert.match(area, /<Route path="situacion\/excel" element=\{<AdminSituacionExcel\/>\}\/>/)
  const situation = await source('../src/pages/AdminSituacion.jsx')
  assert.match(situation, /<UiButton to="\/admin\/situacion\/excel">Subir Excel SISA<\/UiButton>/)
  assert.doesNotMatch(situation, /próxima iteración|title=\{SOON\}/)
  const cargar = await source('../src/pages/AdminSituacionCargar.jsx')
  assert.match(cargar, /<UiButton to="\/admin\/situacion\/excel">Subir Excel SISA<\/UiButton>/)
})

test('identidad: la pantalla y el servicio sólo nombran las columnas que se descartan, nunca leen sus valores', async () => {
  const page = await source('../src/pages/AdminSituacionExcel.jsx')
  const service = await source('../src/services/situation.mjs')
  // Sólo nombres canónicos de identidad (etiquetas), sin valores de ejemplo.
  for (const label of Object.values({ apellido: 'Apellido', nombre: 'Nombre', dni: 'DNI / documento' })) {
    assert.ok(service.includes(`'${label}'`) || service.includes(`: '${label}'`), `etiqueta de identidad: ${label}`)
  }
  assert.doesNotMatch(page, /\.value\b.*(dni|apellido|nombre)/i)
  assert.doesNotMatch(service, /DNI\d|99999|APELLIDOFICTICIO|NOMBREFICTICIO/i)
})

test('secciones C del paquete de pruebas: el script de navegador y el comando están declarados', async () => {
  const pkg = JSON.parse(await source('../package.json'))
  assert.equal(pkg.scripts['test:situation:excel:browser'], 'node scripts/situation-excel.browser.mjs')
  assert.match(pkg.scripts['test:situation'], /situation\*\.test\.mjs/, 'el test de importación entra en test:situation por el patrón')
})

// Contrato v2 (FIS como fecha de referencia, hojas, columnas combinadas y columnas no usadas). Tolerante: los campos
// nuevos son opcionales y la pantalla sigue funcionando con el contrato anterior.
test('contrato v2: hoja elegida reenvía el campo sheet, FIS como referencia, columnas no usadas y targets nuevos', async () => {
  const m = await import('../src/services/situation.mjs')
  const uploads = []
  const api = m.createSituationApi(async () => ({}), {
    upload: async (path, options) => { uploads.push({ path, options }); return {} },
    download: async () => new Blob(['x']),
  })
  const file = new File(['zip-ficticio'], 'SISA_ficticio.xlsx')
  await api.previewImport(TOKEN, file, { sheet: 'Casos SE46' })
  assert.equal(uploads[0].options.body.get('sheet'), 'Casos SE46', 'la hoja viaja como campo sheet')
  assert.deepEqual([...uploads[0].options.body.keys()], ['file', 'sheet'])
  assert.equal(uploads[0].options.headers.Authorization, `Bearer ${TOKEN}`, 'la hoja no reemplaza el token')
  assert.equal(uploads[0].options.sheet, undefined, 'sheet no viaja como opción de transporte')

  assert.deepEqual(m.sheetOptions([{ name: 'Casos', has_coordinates: true }, { name: 'Resumen', has_coordinates: false }]), [
    { value: 'Casos', label: 'Casos' },
    { value: 'Resumen', label: 'Resumen (sin coordenadas)' },
  ])
  assert.deepEqual(m.sheetOptions(undefined), [])
  assert.deepEqual(m.unusedLabels(['Evento', { source: 'Observaciones' }, { name: 'Sexo' }, '', null]), ['Evento', 'Observaciones', 'Sexo'])
  assert.deepEqual(m.unusedLabels(undefined), [])

  // Fecha de referencia: la que informa la API (`reference_date`); la SE sale de esa fecha (03/11 es SE 44).
  assert.equal(m.referenceDateOf({ reference_date: '2026-11-03', reference_source: 'fis', symptoms_on: '2026-11-03', confirmed_on: '2026-11-10' }), '2026-11-03')
  assert.equal(m.referenceDateOf({ symptoms_on: '2026-11-03' }), '', 'sin reference_date no hay fecha de referencia')
  assert.equal(m.referenceDateOf({}), '')
  assert.equal(m.epiWeekKey(m.referenceDateOf({ status: 'valida', reference_date: '2026-11-03', reference_source: 'fis' })), '2026-44', 'la SE sale de la fecha de referencia')
  assert.match(m.FIS_NOTE, /fecha de inicio de síntomas \(FIS\)/)
  assert.equal(m.fileMetaText({ rows_read: 16, created_at: '2026-12-01T13:12:00Z' }, 'Casos SE46'), '16 filas · se lee la hoja «Casos SE46» · subido 01/12 10:12')
  assert.match(m.fileMetaText({ rows_read: 3, created_at: '2026-12-01T13:12:00Z' }), /se lee la primera hoja/)

  // Targets nuevos: se pueden remapear; los de identidad y los inventados siguen fuera.
  for (const target of ['coordinates', 'street', 'street_number', 'classification', 'symptoms_on', 'epi_week_fis']) {
    assert.ok(m.mappingPatch({ target, column: 4, status: 'disponible' }, 'si'), `target ${target}`)
    assert.ok(m.mappingChoice({ target, column: 4, status: 'usada' }), `selector de ${target}`)
  }
  assert.equal(m.mappingChoice({ target: 'coordinates', column: 4, status: 'usada' }).options[0].label, 'Coordenadas (lat, lng)')
  await assert.rejects(api.updateImportMapping(TOKEN, 3, { target: 'telefono', column: 4 }), /desconocido/)
  const patched = []
  const bare = m.createSituationApi(async (path, options) => { patched.push({ path, options }); return {} })
  await bare.updateImportMapping(TOKEN, 3, { target: 'coordinates', column: 6 })
  assert.deepEqual(JSON.parse(patched[0].options.body), { target: 'coordinates', column: 6 })

  // La pantalla: selector de hoja que reenvía el mismo File guardado en memoria, bloque «No se usan» y nota FIS.
  const page = await source('../src/pages/AdminSituacionExcel.jsx')
  assert.match(page, /const fileRef = useRef\(null\)/)
  assert.match(page, /previewFile\(fileRef\.current, name, true\)|previewFile\(fileRef\.current, name, true\)/)
  assert.match(page, /aria-label="Hoja del libro"/)
  assert.match(page, /title="No se usan"/)
  assert.match(page, /<p className="excel-note">\{FIS_NOTE\}<\/p>/)
  assert.doesNotMatch(page, /localStorage|sessionStorage\.setItem/, 'el archivo no se guarda en almacenamiento')
  assert.match(page, /Fecha de inicio de síntomas \(FIS\)/)
})

// Fecha de toma de muestra como respaldo por fila: origen visible, SE de la fecha usada y aviso sólo si hay filas.
test('fecha de toma de muestra: fecha de referencia, insignia, aviso de filas y textos de la importación', async () => {
  const m = await import('../src/services/situation.mjs')
  const sampled = { status: 'valida', reference_date: '2026-11-20', reference_source: 'muestra', symptoms_on: null }
  assert.equal(m.referenceDateOf(sampled), '2026-11-20', 'con muestra, la fecha de referencia es la de muestra')
  assert.equal(m.epiWeekNumber(m.referenceDateOf(sampled)), 46, 'la SE sale de la fecha de muestra (20/11 es SE 46)')
  assert.equal(m.referenceDateOf({ ...sampled, reference_date: null, reference_source: null }), '', 'sin fecha no se inventa una FIS')

  assert.equal(m.sampleRowsText(0), '', 'sin filas con muestra no hay aviso')
  assert.equal(m.sampleRowsText(undefined), '')
  assert.equal(m.sampleRowsText(1), '1 fila usa la fecha de toma de muestra.')
  assert.equal(m.sampleRowsText(3), '3 filas usan la fecha de toma de muestra.')
  assert.match(m.FIS_NOTE, /Si una fila no la tiene, se usa la fecha de toma de muestra\.$/)
  assert.equal(m.IMPORT_FIELD_LABELS.sampled_on, 'Fecha de toma de muestra')
  assert.equal(m.IMPORT_FIELD_LABELS.epi_week_sample, 'Semana epidemiológica (muestra)')

  const page = await source('../src/pages/AdminSituacionExcel.jsx')
  assert.match(page, /<th scope="col">Fecha<\/th>/, 'la columna pasa de FIS a Fecha')
  assert.doesNotMatch(page, /<th scope="col">FIS<\/th>/)
  assert.match(page, /row\.reference_source === 'muestra' && <div className="excel-date-source"><Badge tone="neutral">Toma de muestra<\/Badge><\/div>/)
  assert.match(page, /sampleRowsText\(preview\.batch\.rows_sample\)/)
  assert.match(page, /FIS o toma de muestra/, 'la lista de columnas dice FIS o toma de muestra')
})

// B5: etiquetas de identidad nuevas y pestañas con teclado (roving tabindex, flechas, Inicio y Fin, aria-controls).
test('B5: etiquetas de identidad y pestañas accesibles de C3', async () => {
  assert.deepEqual(ignoredLabels(['id evento caso', 'grupo etario diagnostico']), ['Id Evento caso', 'Grupo etario diagnóstico'])
  const page = await source('../src/pages/AdminSituacionExcel.jsx')
  assert.match(page, /role="tablist"/)
  assert.match(page, /tabIndex=\{tab === item\.key \? 0 : -1\}/, 'roving tabindex: sólo la pestaña elegida recibe Tab')
  assert.match(page, /aria-selected=\{tab === item\.key\}/)
  assert.match(page, /aria-controls=\{`\$\{base\}-rows`\}/)
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) assert.ok(page.includes(`${key}:`), `tecla ${key} en moveTab`)
  assert.match(page, /tabRefs\.current\[key\]\?\.focus\(\)/, 'la pestaña elegida con las flechas recibe el foco')
})

// M2 y stepper: el nombre del archivo tiene su bloque, los controles van en su propio envoltorio y los pasos llevan línea.
test('M2 y stepper: nombre del archivo con bloque propio, controles envueltos y líneas entre pasos', async () => {
  const page = await source('../src/pages/AdminSituacionExcel.jsx')
  const css = await source('../src/pages/AdminSituacionExcel.css')
  assert.match(page, /className="excel-file-actions"/, 'la acción de la tarjeta va en un envoltorio que puede pasar de línea')
  assert.match(page, /<wbr\/>/, 'punto de corte antes de la extensión del nombre')
  assert.doesNotMatch(css, /\.excel-file > div/, 'el bloque del nombre tiene clase propia, no depende de un div genérico')
  assert.match(css, /\.excel-file \{[^}]*flex-wrap: wrap/)
  assert.match(css, /\.excel-file-name \{[^}]*min-width: 0[^}]*overflow-wrap: anywhere/)
  assert.match(css, /\.excel-sheet \.excel-select \{[^}]*min-width: min\(200px, 100%\)/)
  assert.match(css, /\.excel-step:not\(:last-child\)::after \{[^}]*height: 2px/, 'línea entre pasos')
  assert.match(css, /@media \(max-width: 560px\) \{[\s\S]*\.excel-file-actions \{ width: 100%/, 'bajo 560 px, hoja y botón en su propia fila')
})

// Borrar una carga (C7 y C8): llamadas con token, etiquetas, semanas del resumen y aviso de éxito.
test('borrar una carga: resumen (GET) y borrado (DELETE) con token; los ids inválidos no llegan a la red', async () => {
  const requests = []
  const api = createSituationApi(async (path, options = {}) => { requests.push({ path, options }); return { ok: true } })
  await api.importWithdrawal(TOKEN, 4)
  assert.equal(requests[0].path, '/api/v1/admin/situation/imports/4/withdrawal')
  assert.equal(requests[0].options.method, undefined, 'el resumen es un GET')
  assert.equal(requests[0].options.headers.Authorization, `Bearer ${TOKEN}`)
  await api.deleteImport(TOKEN, 4)
  assert.equal(requests[1].path, '/api/v1/admin/situation/imports/4')
  assert.equal(requests[1].options.method, 'DELETE')
  assert.equal(requests[1].options.headers.Authorization, `Bearer ${TOKEN}`)
  assert.doesNotMatch(requests[1].path, /token|Bearer/i, 'ninguna URL lleva credenciales')
  await assert.rejects(api.importWithdrawal(TOKEN, 0), /lote inválido/)
  await assert.rejects(api.deleteImport(TOKEN, 'x'), /lote inválido/)
  assert.equal(requests.length, 2)
})

test('carga borrada: etiqueta «Borrada», insignia con los casos retirados (singular y plural) y tono neutral', () => {
  assert.equal(BATCH_STATUS_LABELS.borrado, 'Borrada')
  assert.equal(batchBadgeLabel({ status: 'borrado', deleted_cases: 1 }), 'Borrada · 1 caso retirado')
  assert.equal(batchBadgeLabel({ status: 'borrado', deleted_cases: 12 }), 'Borrada · 12 casos retirados')
  assert.equal(batchBadgeLabel({ status: 'borrado', deleted_cases: 1200 }), 'Borrada · 1.200 casos retirados')
  assert.equal(batchBadgeLabel({ status: 'borrado', deleted_cases: 0 }), 'Borrada · 0 casos retirados')
  assert.equal(batchTone('borrado'), 'neutral')
  assert.equal(withdrawnText(1), '1 caso retirado')
})

test('resumen de la carga: semanas con casos en la forma del diseño (mismo año, año cambiado, una sola, sin casos)', () => {
  const se = (year, week) => ({ epi_year: year, epi_week: week })
  assert.equal(withdrawalWeeksText(se(2026, 45), se(2026, 46)), 'SE 45 a SE 46 · 2026')
  assert.equal(withdrawalWeeksText(se(2026, 46), se(2026, 46)), 'SE 46 · 2026', 'una sola semana')
  assert.equal(withdrawalWeeksText(se(2025, 52), se(2026, 2)), 'SE 52 · 2025 a SE 2 · 2026')
  assert.equal(withdrawalWeeksText(null, null), '—', 'sin casos activos')
})

test('aviso de éxito: «Se borró <archivo>» con los casos retirados del mapa (singular y plural)', () => {
  assert.equal(withdrawalDoneText({ file_name: 'SISA_SE46_ficticio.xlsx', deleted_cases: 16 }),
    'Se borró SISA_SE46_ficticio.xlsx: se retiraron 16 casos del mapa.')
  assert.equal(withdrawalDoneText({ file_name: 'SISA_SE46_ficticio.xlsx', deleted_cases: 1 }),
    'Se borró SISA_SE46_ficticio.xlsx: se retiró 1 caso del mapa.')
  assert.equal(withdrawalDoneText({ file_name: 'a.xlsx', deleted_cases: 0 }), 'Se borró a.xlsx: se retiraron 0 casos del mapa.')
})

test('botón de peligro: blanco sobre --red-deep y su hover cumplen AA (4.5:1)', async () => {
  const tokens = await source('../src/App.css')
  const red = tokens.match(/--red-deep:\s*(#[0-9a-f]{6})/i)[1]
  const luminance = hex => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = hex => {
    const [light, dark] = [luminance('#ffffff'), luminance(hex)].sort((a, b) => b - a)
    return (light + 0.05) / (dark + 0.05)
  }
  assert.ok(ratio(red) >= 4.5, `blanco sobre ${red}: ${ratio(red).toFixed(2)}:1`)
  const ui = await source('../src/components/AdminUI.css')
  assert.match(ui, /\.ui-button-danger \{ border-color: var\(--red-deep\); background: var\(--red-deep\); color: #fff; \}/)
  assert.ok(ratio('#843029') >= 4.5, 'el hover también cumple AA')
})

test('pantalla y diálogo de borrar: tacho sólo en las importadas, fila borrada en su lugar, foco y aviso de éxito', async () => {
  const page = await source('../src/pages/AdminSituacionExcel.jsx')
  const dialog = await source('../src/components/ImportDeleteDialog.jsx')
  const service = await source('../src/services/situation.mjs')
  const css = await source('../src/pages/AdminSituacionExcel.css')
  // Fila: el tacho sólo en las importadas; las demás reservan el ancho; la borrada conserva su lugar y su nombre en --muted.
  assert.match(page, /item\.status === 'importado' && <UiButton className="excel-load-delete" aria-label=\{`Borrar \$\{item\.file_name\}`\}/)
  assert.match(page, /title=\{`Borrar \$\{item\.file_name\}`\}/)
  assert.match(page, /<span className="excel-load-action">/, 'las filas sin botón reservan el ancho del tacho')
  assert.match(page, /item\.status === 'borrado' \? 'excel-load excel-load-withdrawn' : 'excel-load'/)
  assert.match(css, /\.excel-loads \.excel-load-withdrawn \.excel-load-name \{ color: var\(--muted\); \}/)
  assert.match(css, /\.excel-load-action \{ width: 44px; height: 44px;/)
  assert.match(css, /\.excel-loads \.excel-load-delete:hover, \.excel-loads \.excel-load-delete:focus-visible \{ border-color: var\(--red-deep\); background: #fbedeb;/)
  // Aviso de éxito: role status, entre la zona de arrastre y la tarjeta, con el foco al aparecer.
  assert.match(page, /role="status" tabIndex=\{-1\} ref=\{withdrawnRef\}/)
  assert.match(page, /withdrawalDoneText\(withdrawn\)/)
  assert.match(service, /Se borró \$\{batch\.file_name\}/)
  assert.match(page, /useEffect\(\(\) => \{ if \(withdrawn\) withdrawnRef\.current\?\.focus\(\) \}, \[withdrawn\]\)/)
  // Flujo: el diálogo pide el resumen y confirma el DELETE; éxito recarga la lista; 409 recarga; sesión vencida, flujo de la página.
  assert.match(page, /onLoad=\{\(\) => api\.importWithdrawal\(token, withdrawing\.id\)\.catch\(withdrawalFailed\)\}/)
  assert.match(page, /onConfirm=\{\(\) => api\.deleteImport\(token, withdrawing\.id\)\.catch\(withdrawalFailed\)\}/)
  assert.match(page, /onDone=\{deleted => \{ setWithdrawing\(null\); setWithdrawn\(deleted\); latest\.reload\(\) \}\}/)
  assert.match(page, /else if \(error\.status === 409\) latest\.reload\(\)/)
  assert.match(page, /if \(isSessionError\(error\)\) onSessionError\(REVOKED\)/)
  // Diálogo: rol y modal, foco inicial en «Cancelar», Escape y X cierran, el foco vuelve al botón, texto del diseño.
  assert.match(dialog, /role="dialog" aria-modal="true"/)
  assert.match(dialog, /data-initial-focus>Cancelar</)
  assert.match(dialog, /if \(event\.key === 'Escape'\)/)
  assert.match(dialog, /aria-label="Cerrar" onClick=\{onClose\}/)
  assert.match(dialog, /opener\?\.focus\?\.\(\)/)
  assert.match(dialog, /¿Borrar esta carga\?/)
  for (const text of ['Casos que se retiran', 'Semanas con casos', 'Editados a mano', 'No se puede deshacer', 'Borrando…', 'Borrar carga']) {
    assert.ok(dialog.includes(text), `texto del diseño C7: ${text}`)
  }
  assert.match(dialog, /summary\.edited_cases > 0 &&/, 'la fila de editados sólo aparece si hay')
  assert.match(dialog, /disabled=\{!summary \|\| deleting\}/, '«Borrar carga» deshabilitado mientras carga')
  assert.match(dialog, /variant="danger"/)
  assert.match(dialog, /onDone\(await onConfirm\(\)\)/)
  assert.match(dialog, /role="alert"/)
  assert.doesNotMatch(dialog, /fetch\(|localStorage/, 'el diálogo no hace red ni guarda datos')
})
