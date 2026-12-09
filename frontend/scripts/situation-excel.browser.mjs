// Administración v2 · Situación actual, importación de Excel SISA (Iteración C, pantallas C1–C5): recorrido en navegador.
// Mismo entorno que situation.browser.mjs y situation-cargar.browser.mjs: Vite (5175) + la API SQLite descartable de
// backend/tests/situation_browser_fixture.py con --sisa (administrador, casos y libros ficticios; sin .env, sin
// PostgreSQL, sin Docker). Los tiles de OSM están apagados (VITE_SIGARD_BASEMAP=off): sin peticiones externas.
// La API se llama directamente en un puerto libre elegido aquí (sin proxy), porque el proxy no conserva los bytes
// binarios del multipart. Los libros .xlsx se crean en la página como File en memoria: nunca se escriben en disco.
// Las descargas se capturan como Blob en la página (sin disco ni diálogo de descarga) y se leen allí mismo.
//   pasos: C1 (plantilla, ayuda, identidad fuera del texto), C2 (CSV, archivo de 10 MB+1, corrupto y sin columnas),
//   C3 (conteos del fixture, cambio de mapeo que revalida, pestañas con teclado, tarjeta del archivo a 390 px, revertir),
//   C4 (progreso indeterminado) y C5
//   (resultado, reporte de errores neutralizado y sin identidad, «Ver en el mapa»), «Subir otro archivo», reimportar
//   sin duplicar, confirmación repetida por la API y móvil 390. Capturas a 1440, 1024 y 390 px.
//   Paso 8 (borrar una carga importada): tacho con mouse y teclado, diálogo C7 (Escape, X, «Cancelar», 375 px) y C8.
// Capturas privadas (ignoradas por Git): data/interim/situacion_actual/capturas/<label>/
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { auditAccessibility, tabReaches } from './browser-a11y.mjs'
import { portAvailable, spawnOwned } from './dev.mjs'
import { newRunDirectory, runLabel } from './private-output.mjs'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.SIGARD_BROWSER_MODULE || 'puppeteer')
const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined
const label = runLabel(argument('--label'))
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputBase = resolve(root, 'data/interim/situacion_actual/capturas')
const origin = 'http://127.0.0.1:5175'
const ADMIN_EMAIL = 'situacion-admin@example.test'
const ADMIN_PASSWORD = 'fictitious-situation-password'
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const SHOTS = [['desktop', 1440], ['tablet', 1024], ['mobile', 390]]
const TEN_MB_PLUS_ONE = 10 * 1024 * 1024 + 1
// Texto que muestra la pantalla para la regla de la fecha de referencia (FIS).
const FIS_NOTE = 'En la importación, la ventana y la SE se cuentan desde la fecha de inicio de síntomas (FIS). Si una fila no la tiene, se usa la fecha de toma de muestra.'
// Etiqueta del botón de importar (mismo texto que situation.mjs).
const importButtonLabel = count => (count === 1 ? 'Importar 1 caso' : `Importar ${count} casos`)
assert.ok(await portAvailable(5175), 'Port 5175 must be free; no existing service will be stopped')

async function freePort() {
  const server = createServer()
  await new Promise(done => server.listen({ host: '127.0.0.1', port: 0 }, done))
  const { port } = server.address()
  await new Promise(done => server.close(done))
  return port
}
const apiPort = await freePort()

const env = { ...process.env, SIGARD_BROWSER_FRONTEND_URL: origin, VITE_SIGARD_BASEMAP: 'off' }
for (const key of Object.keys(env)) if (key.startsWith('PG') || key.startsWith('SIGARD_POSTGIS') || key === 'SIGARD_TEST_POSTGRES_URL') delete env[key]
const fixture = spawn(resolve(root, 'backend/.venv/Scripts/python.exe'), ['-B', 'backend/tests/situation_browser_fixture.py', '--sisa', '--port', String(apiPort)],
  { cwd: root, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
const closed = new Promise(done => fixture.once('exit', done))
let serverError = ''
fixture.stderr.on('data', chunk => { serverError += chunk.toString() })
let browser, vite
const errors = [], external = [], checks = []
const checkpoint = text => { checks.push(text); console.log(`✔ ${text}`) }
// Cuando es true, la confirmación se demora para poder capturar C4 («Importando…») con la respuesta pendiente.
let slowConfirm = false

try {
  const ready = await new Promise((done, reject) => {
    let buffer = ''
    const timer = setTimeout(() => reject(new Error('Disposable API did not start')), 15000)
    fixture.once('exit', () => reject(new Error(`Disposable API exited: ${serverError}`)))
    fixture.stdout.on('data', chunk => { buffer += chunk.toString(); if (buffer.includes('\n')) { clearTimeout(timer); done(JSON.parse(buffer.split('\n')[0])) } })
  })
  assert.equal(ready.postgis, false)
  assert.equal(ready.port, apiPort, 'la API escucha en el puerto elegido')
  const { sisa } = ready
  assert.ok(sisa, 'fixture con datos SISA')
  // Cifras del fixture (no se repiten a mano): leídas, válidas, con error y duplicadas de «Hoja 1».
  const EXPECTED = [sisa.expected_counts.rows_read, sisa.expected_counts.rows_valid, sisa.expected_counts.rows_error, sisa.expected_counts.rows_duplicate]
  const REJECTED = EXPECTED[2] + EXPECTED[3]
  const api = `http://127.0.0.1:${apiPort}`
  vite = spawnOwned(process.execPath, ['frontend/node_modules/vite/bin/vite.js', 'frontend', '--host', '127.0.0.1', '--port', '5175', '--strictPort'],
    { cwd: root, env: { ...env, VITE_API_URL: api } })
  for (let attempt = 0; attempt < 100; attempt++) { try { if ((await fetch(origin)).ok) break } catch { /* owned Vite starting */ } await delay(100) }

  const output = await newRunDirectory(outputBase, label)
  browser = await puppeteer.launch({ headless: true })
  const page = await browser.newPage(); page.setDefaultTimeout(15000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()) })
  // Captura de descargas en la página: el enlace no descarga nada; el Blob queda en window.__last para leerlo allí.
  await page.evaluateOnNewDocument(() => {
    const createObjectURL = URL.createObjectURL.bind(URL)
    URL.createObjectURL = blob => { window.__lastBlob = blob; return createObjectURL(blob) }
    const nativeClick = HTMLAnchorElement.prototype.click
    // Sólo los enlaces de descarga (con atributo download) se interceptan; los de navegación siguen su curso.
    HTMLAnchorElement.prototype.click = function click() {
      if (!this.hasAttribute('download')) return nativeClick.call(this)
      window.__last = { name: this.download, blob: window.__lastBlob }
    }
  })
  await page.setRequestInterception(true)
  page.on('request', async request => {
    const url = new URL(request.url())
    try {
      if (!['http:', 'https:'].includes(url.protocol)) return request.continue()
      if (url.hostname === '127.0.0.1' && (url.port === '5175' || url.port === String(apiPort))) {
        if (slowConfirm && request.method() === 'POST' && /\/imports\/\d+\/confirm$/.test(url.pathname)) await delay(6000)
        return request.continue()
      }
      external.push(url.origin)
      return request.abort()
    } catch (error) { if (!request.isInterceptResolutionHandled()) await request.abort().catch(() => {}); errors.push(error.message) }
  })

  // Números esperados desde la API (llamadas directas con el mismo token que usa la pantalla).
  let token = ''
  const call = async (path, options = {}) => {
    const response = await fetch(`${api}/api/v1/admin/situation${path}`, {
      ...options, headers: { Authorization: `Bearer ${token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    })
    const body = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null
    return { status: response.status, body }
  }
  const clickText = (text, scope = 'main') => page.evaluate((text, scope) => {
    const control = [...document.querySelectorAll(`${scope} button, ${scope} a`)].find(b => b.textContent.trim() === text && !b.disabled && b.checkVisibility())
    if (!control) throw new Error(`Control visible no encontrado: ${text}`)
    control.focus()
    control.click()
  }, text, scope)
  const attachFile = (name, base64, type = XLSX) => page.evaluate((name, base64, type) => {
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0))
    const input = document.querySelector('input[type="file"]')
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], name, { type }))
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, name, base64, type)
  const attachLarge = name => page.evaluate((name, size, type) => {
    const input = document.querySelector('input[type="file"]')
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(size)], name, { type }))
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, name, TEN_MB_PLUS_ONE, XLSX)
  const choose = (selector, value) => page.$eval(selector, (element, text) => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(element, text)
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }, value)
  const counters = () => page.$$eval('.excel-validation .excel-counter strong', nodes => nodes.map(n => Number(n.textContent)))
  const waitCounters = expected => page.waitForFunction(text => [...document.querySelectorAll('.excel-validation .excel-counter strong')]
    .map(n => n.textContent).join(',') === text, {}, expected.join(','))
  const bodyText = () => page.$eval('main', m => m.innerText)
  const batchCode = () => page.$eval('.excel-validation', e => (e.textContent.match(/lote (SISA-[\d-]+)/) || [])[1])
  const lastDownload = () => page.evaluate(async () => {
    const { name, blob } = window.__last
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return { name, size: blob.size, head: String.fromCharCode(...bytes.slice(0, 2)), text: name.endsWith('.csv') ? await blob.text() : '' }
  })
  const noHorizontalScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
  const shoot = async name => {
    for (const [kind, width] of SHOTS) {
      await page.setViewport({ width, height: 900 }); await delay(300)
      assert.ok(await noHorizontalScroll(), `${name} ${kind}: sin scroll horizontal`)
      const height = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.setViewport({ width, height: Math.max(900, height) }); await delay(300)
      await page.screenshot({ path: resolve(output, `situacion-excel-${name}-${kind}.private.png`) })
    }
    await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  }

  await page.setViewport({ width: 1440, height: 1000 })

  // 1. C1: login, migas, paso actual, subir y plantilla.
  await page.goto(`${origin}/admin/situacion/excel`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.admin-login')
  await page.type('.admin-login input[type="email"]', ADMIN_EMAIL)
  await page.type('.admin-login input[type="password"]', ADMIN_PASSWORD)
  await page.click('.admin-login button')
  await page.waitForSelector('.excel-drop')
  token = await page.evaluate(() => sessionStorage.getItem('sigard_admin_token'))
  assert.ok(token, 'sesión guardada en sessionStorage')
  assert.equal(await page.$eval('.admin-nav-item[href="/admin/situacion"]', a => a.getAttribute('aria-current')), 'page', 'Situación actual activa en el menú')
  assert.deepEqual(await page.$$eval('.ui-breadcrumb > span', s => s.map(x => x.textContent.replace(/\s*\/\s*/g, '').trim())), ['Operación', 'Situación actual', 'Subir Excel SISA'])
  assert.equal(await page.$eval('.admin-header h1', e => e.textContent), 'Cargar casos desde Excel SISA')
  assert.equal(await page.$eval('.excel-step[aria-current="step"] strong', e => e.textContent), 'Subir archivo', 'paso actual con aria-current')
  assert.equal(await page.$eval('.excel-step[aria-current="step"] small', e => e.textContent), 'Paso actual', 'el paso actual se dice con texto')
  assert.equal(await page.$$eval('.excel-step', nodes => nodes.length), 3)
  assert.equal(await page.$eval('input[type="file"]', i => i.getAttribute('accept')), '.xlsx')
  // La insignia aparece cuando termina su propia carga, después de la pantalla de subida.
  await page.waitForSelector('.ui-breadcrumb-line .ui-badge')
  assert.ok(await page.$eval('.ui-breadcrumb-line .ui-badge', b => b.textContent.trim() === 'Datos ficticios'), 'insignia «Datos ficticios» (hay un caso ficticio reciente)')
  assert.ok(await tabReaches(page, '.excel-drop .ui-button-primary'), 'Elegir archivo alcanzable con Tab')
  assert.deepEqual(await page.$$eval('.excel-chips li', nodes => nodes.map(n => n.textContent.trim())), ['Apellido', 'Nombre', 'DNI / documento', 'Teléfono', 'Fecha de nacimiento'])
  assert.equal(await page.$$eval('.excel-check-list li', nodes => nodes.length), 5, 'cinco columnas que se usan')
  const c1Text = await bodyText()
  assert.deepEqual(sisa.identity_tokens.filter(value => c1Text.includes(value)), [], 'ningún valor de identidad en la pantalla de subida')
  assert.ok(c1Text.includes('Todavía no hay cargas.'), 'sin cargas previas')
  // Plantilla: descarga autenticada que llega como Blob (sin disco) y es un .xlsx (ZIP).
  await clickText('Descargar plantilla .xlsx')
  await page.waitForFunction(() => window.__last?.name === 'sigard-plantilla-sisa.xlsx')
  const template = await lastDownload()
  assert.equal(template.head, 'PK', 'la plantilla es un .xlsx (ZIP)')
  assert.ok(template.size > 1000, 'plantilla con contenido')
  assert.ok(c1Text.includes(FIS_NOTE), 'C1: nota FIS')
  const c1Audit = await auditAccessibility(page, 'main')
  assert.deepEqual(c1Audit.unnamed, [], 'C1: controles con nombre')
  assert.deepEqual(c1Audit.lowContrast, [], 'C1: contraste AA')
  await shoot('c1-subir')
  checkpoint('C1: migas, paso actual con aria-current, Elegir archivo por teclado, columnas usadas e ignoradas sin valores, plantilla como .xlsx')

  // 2. C2: CSV, archivo de más de 10 MB, archivo corrupto y xlsx sin columnas de coordenadas ni de domicilio.
  await attachFile('casos_noviembre.csv', Buffer.from('Latitud,Longitud\n-29.4,-66.8\n').toString('base64'), 'text/csv')
  await page.waitForSelector('.excel-problem')
  assert.ok((await bodyText()).includes('Formato no admitido: subí un archivo .xlsx.'), 'C2: formato no admitido')
  assert.equal(await page.$eval('.excel-file strong', e => e.textContent), 'casos_noviembre.csv')
  assert.ok(await page.$('.excel-file-error'), 'el archivo con error se marca con texto y color')
  await attachLarge('grande_ficticio.xlsx')
  await page.waitForFunction(() => document.querySelector('.excel-problem')?.textContent.includes('supera 10 MB'))
  assert.ok((await page.$eval('.excel-problem', e => e.textContent)).includes('Dividí el archivo en partes de hasta 10 MB.'), 'C2: más de 10 MB con cómo resolverlo')
  await attachFile('dañado_ficticio.xlsx', Buffer.from('contenido que no es un libro').toString('base64'))
  await page.waitForFunction(() => document.querySelector('.excel-problem')?.textContent.includes('no es un .xlsx válido'))
  assert.ok((await page.$eval('.excel-problem', e => e.textContent)).includes('Abrilo en Excel y guardalo de nuevo como .xlsx.'), 'C2: archivo corrupto')
  await attachFile('SISA_sin_columnas_ficticio.xlsx', sisa.workbooks.missing_columns)
  await page.waitForFunction(() => document.querySelector('.excel-problem')?.textContent.includes('coordenadas'))
  assert.ok((await page.$eval('.excel-problem', e => e.textContent)).includes('No se puede leer el archivo'), 'C2: título del error')
  checkpoint('C2: sin columnas de coordenadas: el mensaje del servidor')
  await attachFile('SISA_sin_FIS_ficticio.xlsx', sisa.workbooks.missing_fis)
  await page.waitForFunction(() => document.querySelector('.excel-problem')?.textContent.includes('Falta la columna Fecha de inicio de síntomas (FIS) o Fecha de toma de muestra.'))
  const problemText = await page.$eval('.excel-problem', e => e.textContent)
  assert.ok(problemText.includes('encabezados y las columnas de SISA'), 'C2: cómo resolverlo')
  assert.equal(await page.$eval('.excel-problem', e => e.getAttribute('role')), 'alert')
  const c2Audit = await auditAccessibility(page, 'main')
  assert.deepEqual(c2Audit.unnamed, [], 'C2: controles con nombre')
  assert.deepEqual(c2Audit.lowContrast, [], 'C2: contraste AA')
  await shoot('c2-errores')
  checkpoint('C2: sin FIS, con el mensaje del servidor y cómo resolverlo (y sin coordenadas, en el paso anterior)')

  // 3. C3: el libro de dos hojas. «Hoja 1» (17 filas) tiene las coordenadas; «Revision», no.
  await attachFile('SISA_ficticio_SE46.xlsx', sisa.workbooks.valid)
  await page.waitForSelector('.excel-validation')
  await waitCounters(EXPECTED)
  assert.deepEqual(await counters(), EXPECTED, `contadores del fixture: ${EXPECTED.join(', ')}`)
  assert.deepEqual(await page.$$eval('select[aria-label="Hoja del libro"] option', nodes => nodes.map(n => n.value)), sisa.sheets, 'selector «Hoja» con las dos hojas')
  assert.equal(await page.$eval('select[aria-label="Hoja del libro"]', s => s.value), 'Hoja 1', 'la hoja con coordenadas viene elegida')
  assert.equal(await page.$eval('.excel-note', e => e.textContent), FIS_NOTE, 'nota FIS en la revisión')
  // Cambiar a «Revision» (sin coordenadas): la API responde 422 y la revisión anterior se conserva; luego volver a «Hoja 1».
  const batchBefore = await batchCode()
  await choose('select[aria-label="Hoja del libro"]', sisa.sheets[0])
  await page.waitForFunction(previous => {
    if (document.querySelector('.excel-problem')) return true
    const match = document.querySelector('.excel-validation')?.textContent.match(/lote (SISA-[\d-]+)/)
    return Boolean(match && match[1] !== previous)
  }, {}, batchBefore)
  if (await page.$('.excel-problem')) {
    assert.ok((await page.$eval('.excel-problem', e => e.textContent)).includes('coordenadas'), 'hoja sin coordenadas: 422 con el mensaje del servidor')
    assert.equal(await batchCode(), batchBefore, 'el lote anterior sigue en revisión')
    checkpoint(`hoja «${sisa.sheets[0]}» sin coordenadas: aviso del servidor y el lote anterior se conserva`)
  } else {
    assert.notEqual(await batchCode(), batchBefore, 'otra hoja crea un lote nuevo')
    // «Revision» no trae coordenadas con valor: ninguna fila es válida.
    assert.equal((await counters())[1], 0, 'la hoja elegida no tiene filas válidas')
    checkpoint(`hoja «${sisa.sheets[0]}»: lote nuevo con 0 válidas`)
  }
  if (await page.$eval('select[aria-label="Hoja del libro"]', s => s.value) !== 'Hoja 1') {
    await choose('select[aria-label="Hoja del libro"]', 'Hoja 1')
    await page.waitForFunction(() => document.querySelector('.excel-validation')?.textContent.includes('hoja: Hoja 1'))
  }
  await waitCounters(EXPECTED)
  // Dato de la API tras la revisión (mapeo, columnas no usadas e identidad del lote que se ve).
  const reviewed = (await call(`/imports/${(await call('/imports')).body.items[0].id}`)).body
  assert.equal(reviewed.batch.status, 'validado')
  assert.equal(await page.$$eval('.excel-mapping tbody tr', nodes => nodes.length), reviewed.mapping.filter(entry => entry.target && ['usada', 'disponible'].includes(entry.status)).length, 'una fila por campo que el archivo provee')
  assert.deepEqual(await page.$$eval('.excel-unused .excel-chips li', nodes => nodes.map(n => n.textContent.trim())), reviewed.unused_columns, 'bloque «No se usan» = columnas no usadas de la API')
  assert.equal(await page.$$eval('.excel-ignored .excel-chips li', nodes => nodes.length), reviewed.batch.ignored_columns.length, 'bloque «Se ignoran» = identidad de la API')
  assert.ok(reviewed.unused_columns.includes('Localidad Residencia'), 'la localidad no se usa')
  assert.equal(await page.$eval('.excel-actions .ui-button-primary', b => b.textContent.trim()), importButtonLabel(EXPECTED[1]))
  assert.equal(await page.$eval('.excel-actions .ui-button-primary', b => b.disabled), false)
  const c3Text = await bodyText()
  assert.deepEqual(sisa.identity_tokens.filter(value => c3Text.includes(value)), [], 'C3: sin valores de identidad')
  assert.ok(c3Text.includes(`hoja: Hoja 1`), 'C3: hoja elegida')
  checkpoint(`C3: ${EXPECTED.join(' / ')} (leídas, válidas, con error, duplicadas), ${reviewed.unused_columns.length} columnas no usadas y ${reviewed.batch.ignored_columns.length} de identidad, cada bloque por separado`)

  // Remapeo de FIS: sin fecha de inicio ninguna fila es válida; volver a elegir la columna restaura los conteos.
  const fisSelect = 'select[aria-label="Variable SIGARD para Fecha de inicio de síntomas"]'
  await choose(fisSelect, 'no')
  await waitCounters([EXPECTED[0], 0, EXPECTED[0], 0])
  assert.equal(await page.$eval('.excel-actions .ui-button-primary', b => b.textContent.trim()), 'Importar 0 casos')
  await choose(fisSelect, 'si')
  await waitCounters(EXPECTED)
  checkpoint('C3: quitar la columna de FIS revalida (0 válidas, «Importar 0 casos»); volver a elegirla restaura los conteos')
  // Pestañas: «Con error» muestra sólo filas con error.
  await clickText(`Con error (${EXPECTED[2]})`, '.excel-tabs')
  await page.waitForFunction(() => [...document.querySelectorAll('.excel-tabs [role="tab"]')].find(b => b.textContent.startsWith('Con error'))?.getAttribute('aria-selected') === 'true')
  const errorTabRows = await page.$$eval('table[aria-label="Filas revisadas"] tbody tr', nodes => nodes.map(n => n.className))
  assert.ok(errorTabRows.length === EXPECTED[2] && errorTabRows.every(name => name.includes('excel-row-error')), 'la pestaña «Con error» filtra')
  await clickText(`Todas (${EXPECTED[0]})`, '.excel-tabs')
  // B5: pestañas con teclado. Sólo la elegida entra con Tab (tabindex 0); las flechas dan la vuelta; Inicio y Fin van al primero y al último.
  const focusedTab = () => page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab' ? document.activeElement.textContent.trim().split(' (')[0] : '')
  const rovingTabindex = () => page.$$eval('.excel-tabs [role="tab"]', nodes => nodes.map(n => n.tabIndex))
  await page.focus('.excel-tabs [role="tab"][aria-selected="true"]')
  assert.deepEqual(await rovingTabindex(), [0, -1, -1, -1], 'tabindex roving: sólo «Todas» recibe Tab')
  await page.keyboard.press('ArrowRight')
  assert.equal(await focusedTab(), 'Válidas', 'flecha derecha: foco en la pestaña siguiente')
  await page.waitForFunction(() => [...document.querySelectorAll('.excel-tabs [role="tab"]')].find(b => b.textContent.startsWith('Válidas'))?.getAttribute('aria-selected') === 'true')
  assert.deepEqual(await rovingTabindex(), [-1, 0, -1, -1], 'tabindex roving sigue a la pestaña elegida')
  await page.keyboard.press('End')
  assert.equal(await focusedTab(), 'Duplicadas', 'Fin: última pestaña')
  await page.keyboard.press('ArrowRight')
  assert.equal(await focusedTab(), 'Todas', 'flecha derecha desde la última da la vuelta')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await focusedTab(), 'Duplicadas', 'flecha izquierda desde la primera da la vuelta')
  await page.keyboard.press('Home')
  assert.equal(await focusedTab(), 'Todas', 'Inicio: primera pestaña')
  await page.waitForFunction(() => [...document.querySelectorAll('.excel-tabs [role="tab"]')].find(b => b.textContent.startsWith('Todas'))?.getAttribute('aria-selected') === 'true')
  checkpoint('B5: pestañas con flechas, Inicio y Fin; tabindex roving y aria-selected')
  // M2: a 390 px la tarjeta del archivo (con selector de hoja) tiene el nombre con al menos 150 px y ningún control recortado.
  await page.setViewport({ width: 390, height: 900 }); await delay(300)
  const fileCard = await page.$eval('.excel-file', node => {
    const box = node.getBoundingClientRect()
    const controls = [...node.querySelectorAll('button, select')].map(control => {
      const rect = control.getBoundingClientRect()
      const fits = rect.width > 0 && rect.left >= box.left - 0.5 && rect.right <= Math.min(box.right, innerWidth) + 0.5
      return { label: control.textContent.trim() || control.getAttribute('aria-label'), fits }
    })
    return {
      nameWidth: Math.round(node.querySelector('.excel-file-name')?.getBoundingClientRect().width ?? 0),
      overflow: node.scrollWidth > node.clientWidth,
      cut: controls.filter(control => !control.fits).map(control => control.label),
    }
  })
  assert.ok(fileCard.nameWidth >= 150, `M2: el nombre del archivo mide ${fileCard.nameWidth} px a 390 px (mínimo 150)`)
  assert.equal(fileCard.overflow, false, 'M2: la tarjeta del archivo no desborda a 390 px')
  assert.deepEqual(fileCard.cut, [], 'M2: ningún control de la tarjeta queda recortado a 390 px')
  checkpoint(`M2: tarjeta del archivo a 390 px con el nombre en ${fileCard.nameWidth} px y sin controles recortados`)
  await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  // Tras los remapeos la hoja y el selector siguen en pantalla (el PATCH no las repite).
  assert.ok(await page.$('select[aria-label="Hoja del libro"]'), 'después de remapear, el selector «Hoja» sigue')
  assert.ok((await bodyText()).includes('hoja: Hoja 1'), 'después de remapear, la hoja sigue en la revisión')
  assert.ok((await page.$eval('.excel-file', e => e.textContent)).includes('se lee la hoja «Hoja 1»'), 'la tarjeta del archivo nombra la hoja')
  await shoot('c3-revisar')
  const c3Audit = await auditAccessibility(page, 'main')
  assert.deepEqual(c3Audit.unnamed, [], 'C3: controles con nombre')
  assert.deepEqual(c3Audit.lowContrast, [], 'C3: contraste AA')

  // 4. C4 y C5: importación síncrona con progreso indeterminado, resultado y reporte de errores.
  slowConfirm = true
  await clickText(importButtonLabel(EXPECTED[1]))
  await page.waitForSelector('.excel-importing')
  slowConfirm = false
  assert.equal(await page.$eval('.excel-importing', s => s.getAttribute('aria-busy')), 'true', 'C4: aria-busy mientras importa')
  assert.ok(await page.$('.excel-importing [role="progressbar"]'), 'C4: barra de progreso indeterminada')
  assert.equal(await page.$eval('.excel-importing .ui-button', b => b.disabled), true, 'C4: sin reenviar')
  await shoot('c4-importando')
  checkpoint('C4: progreso indeterminado con aria-busy mientras la API responde')
  await page.waitForSelector('.excel-result')
  assert.equal(await page.$eval('.excel-result h2', e => e.textContent), `${EXPECTED[1]} casos importados`)
  assert.deepEqual(await page.$$eval('.excel-kpis .excel-counter strong', nodes => nodes.map(n => n.textContent)), [String(EXPECTED[1]), String(REJECTED), String(EXPECTED[0])], 'importados, rechazados y filas leídas')
  const facts = await page.$$eval('.excel-result .situation-facts > div', nodes => Object.fromEntries(nodes.map(n => [n.querySelector('dt').textContent, n.querySelector('dd').textContent])))
  assert.match(facts['Lote'], /^SISA-\d{4}-\d{2}-\d{2}-\d{2}$/, 'código de lote')
  const importedCode = facts['Lote']
  const ignoredCount = reviewed.batch.ignored_columns.length
  assert.equal(facts['Datos identificatorios'], ignoredCount === 0 ? 'Ninguna columna de identidad en el archivo' : `${ignoredCount} ${ignoredCount === 1 ? 'columna descartada' : 'columnas descartadas'} sin leer`)
  // Con el FIS como referencia, la SE del lote es la de la fecha de inicio de síntomas más reciente (12/11/2026 → SE 45).
  assert.equal(await page.$eval('.excel-result a[href="/admin/situacion?anio=2026"]', a => a.textContent.trim()), 'Ver en el mapa', '«Ver en el mapa» con el año más reciente del lote')
  assert.ok((await page.$eval('.excel-result', e => e.textContent)).includes(FIS_NOTE), 'C5: nota FIS')
  const c5Text = await bodyText()
  assert.deepEqual(sisa.identity_tokens.filter(value => c5Text.includes(value)), [], 'C5: sin valores de identidad')
  await shoot('c5-resultado')
  checkpoint(`C5: ${EXPECTED[1]} importados, ${REJECTED} rechazados, lote ${importedCode}, identidad descartada sin leer y «Ver en el mapa» con el año 2026`)

  // Reporte de errores: cabecera con «fis», «toma_muestra» y «origen_fecha», una fila por rechazada, «=» neutralizado y sin identidad.
  await clickText('Descargar reporte de errores (.csv)')
  await page.waitForFunction(() => window.__last?.name?.endsWith('-errores.csv'))
  const report = await lastDownload()
  assert.equal(report.name, `sigard-importacion-${importedCode}-errores.csv`)
  const lines = report.text.split(/\r?\n/).filter(Boolean)
  assert.deepEqual(lines[0].split(','), ['fila', 'estado', 'motivo', 'latitud', 'longitud', 'domicilio', 'fis', 'toma_muestra', 'origen_fecha'], 'cabecera del reporte')
  assert.equal(lines.length - 1, REJECTED, `${EXPECTED[2]} con error y ${EXPECTED[3]} duplicadas`)
  assert.ok(report.text.includes("'=Calle"), 'celda con «=» neutralizada en el reporte')
  assert.equal(/(^|,)=/m.test(report.text), false, 'ninguna celda empieza con «=» sin neutralizar')
  assert.deepEqual(sisa.identity_tokens.filter(value => report.text.includes(value)), [], 'el reporte no tiene valores de identidad')
  checkpoint('reporte de errores: cabecera con «fis», una fila por rechazada, «=» neutralizado y sin identidad')

  // 5. «Ver en el mapa»: el año completo del lote (2026), con todas las semanas. El contador del mapa es el total de la API.
  await clickText('Ver en el mapa')
  await page.waitForFunction(() => location.pathname === '/admin/situacion' && new URL(location.href).searchParams.get('anio') === '2026')
  await page.waitForFunction(() => document.querySelector('#situation-year')?.value === '2026')
  await page.waitForFunction(() => document.querySelector('#situation-week')?.value === 'todas')
  await page.waitForSelector('.situation-map-count')
  const yearTotal = (await call('/years/2026/cases')).body.total
  const mapCount = Number((await page.$eval('.situation-map-count', e => e.textContent)).split(' ')[0].replace(/\./g, ''))
  assert.equal(mapCount, yearTotal, 'el mapa del año muestra el total de GET /years/2026/cases, con los casos de origen excel_sisa')
  checkpoint(`«Ver en el mapa» abre 2026 con todas las semanas y ${yearTotal} casos en el mapa`)
  // Después, la SE 45 del lote: los casos importados aparecen en su semana.
  await page.select('#situation-week', '2026-45')
  await page.waitForFunction(() => document.querySelector('#situation-week')?.value === '2026-45')
  await page.waitForFunction(() => [...document.querySelectorAll('.situation-case-badges')].some(e => e.textContent.includes('Excel SISA')))
  checkpoint('la SE 2026-45 del año muestra casos con origen Excel SISA')

  // 6. Reimportar el mismo libro desde la pantalla de subida: nada se duplica. «Cambiar archivo» vuelve a C1.
  await page.goto(`${origin}/admin/situacion/excel`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.excel-drop')
  await attachFile('SISA_ficticio_SE46.xlsx', sisa.workbooks.valid)
  await page.waitForSelector('.excel-validation')
  // Las válidas ya están en la base: salen como duplicadas (las dos de la base y las dos que se repetían en el archivo).
  await waitCounters([EXPECTED[0], 0, EXPECTED[2], EXPECTED[1] + EXPECTED[3]])
  assert.equal(await page.$eval('.excel-actions .ui-button-primary', b => b.disabled), true, 'sin válidas, «Importar 0 casos» deshabilitado')
  checkpoint(`reimportar: sin válidas (0, ${EXPECTED[2]} con error, ${EXPECTED[1] + EXPECTED[3]} duplicadas)`)
  await clickText('Cambiar archivo', '.excel-file')
  await page.waitForSelector('.excel-drop')
  checkpoint('«Cambiar archivo» vuelve a la subida (C1)')
  const list = (await call('/imports')).body.items
  const imported = list.filter(item => item.status === 'importado')
  assert.equal(imported.length, 1, 'un solo lote importado')
  const again = await call(`/imports/${imported[0].id}/confirm`, { method: 'POST' })
  assert.equal(again.status, 200, 'confirmar otra vez responde 200')
  assert.equal(again.body.batch.status, 'importado')
  assert.equal(again.body.counts.rows_valid, EXPECTED[1])
  // Sólo los casos de este lote (el fixture de A ya trae casos de origen Excel SISA de otros lotes).
  const batchCases = (await call('/cases?include_outside_window=true')).body.items.filter(item => item.batch_code === imported[0].code)
  assert.equal(batchCases.length, EXPECTED[1], 'confirmar de nuevo no crea casos')
  checkpoint(`confirmar un lote ya importado devuelve 200 y el lote conserva ${EXPECTED[1]} casos`)

  // 7. Móvil 390: sin scroll horizontal, objetivos de 44 px y auditoría de nombres y contraste en la revisión.
  await page.setViewport({ width: 390, height: 900 }); await delay(300)
  assert.ok(await noHorizontalScroll(), 'móvil: sin scroll horizontal')
  const small = await page.$$eval('main button, main a[href], main select', nodes => nodes
    .filter(node => node.checkVisibility())
    .map(node => {
      const rect = node.getBoundingClientRect()
      return [node.textContent.trim().slice(0, 30) || node.getAttribute('aria-label') || node.tagName, Math.round(rect.width), Math.round(rect.height)]
    })
    .filter(([, w, h]) => w < 44 || h < 44))
  assert.deepEqual(small, [], `áreas táctiles de 44 px: ${JSON.stringify(small)}`)
  const mobileAudit = await auditAccessibility(page, 'main')
  assert.deepEqual(mobileAudit.unnamed, [], 'móvil: controles con nombre')
  assert.deepEqual(mobileAudit.lowContrast, [], 'móvil: contraste AA')
  await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  checkpoint('móvil 390 px: sin scroll horizontal, objetivos de 44 px y auditoría de nombres y contraste')

  // 8. Borrar la carga importada (C7 y C8): el tacho abre el diálogo (mouse y teclado); Escape, la X y «Cancelar» no cambian
  // nada; «Borrar carga» retira sus casos, la fila pasa a «Borrada» en su lugar y el aviso verde toma el foco.
  const { countText, withdrawalDoneText, withdrawalWeeksText, withdrawnText } = await import('../src/services/situation.mjs')
  const importedFile = imported[0].file_name
  const withdrawButton = `button[aria-label="Borrar ${importedFile}"]`
  const dialogPresent = () => page.waitForSelector('[role="dialog"][aria-modal="true"]')
  const dialogGone = () => page.waitForFunction(() => !document.querySelector('[role="dialog"]'))
  const dialogReady = () => page.waitForFunction(() => [...document.querySelectorAll('[role="dialog"] button')]
    .some(button => button.textContent.trim() === 'Borrar carga' && !button.disabled))
  const clickDialog = text => page.evaluate(text => {
    const control = [...document.querySelectorAll('[role="dialog"] button')].find(button => button.textContent.trim() === text && !button.disabled)
    if (!control) throw new Error(`Control del diálogo no encontrado: ${text}`)
    control.click()
  }, text)
  const withdrawal = (await call(`/imports/${imported[0].id}/withdrawal`)).body
  await page.waitForSelector(withdrawButton)
  await page.click(withdrawButton)
  await dialogPresent()
  await dialogReady()
  const dialogFacts = await page.$$eval('[role="dialog"] .situation-facts > div', nodes => Object.fromEntries(nodes.map(n => [n.querySelector('dt').textContent, n.querySelector('dd').textContent])))
  assert.equal(await page.$eval('[role="dialog"] h2', h => h.textContent), '¿Borrar esta carga?')
  assert.equal(dialogFacts['Casos que se retiran'], countText(withdrawal.active_cases), 'casos que se retiran = resumen de la API')
  assert.equal(dialogFacts['Semanas con casos'], withdrawalWeeksText(withdrawal.first_epi, withdrawal.last_epi), 'semanas con casos en el formato del diseño')
  assert.equal(dialogFacts['Editados a mano'], withdrawal.edited_cases > 0 ? countText(withdrawal.edited_cases) : undefined, 'editados sólo si hay')
  assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), 'Cancelar', 'foco inicial en «Cancelar»')
  assert.ok((await page.$eval('[role="dialog"]', d => d.textContent)).includes('No se puede deshacer'), 'aviso de que no se deshace')
  const dialogAudit = await auditAccessibility(page, '[role="dialog"]')
  assert.deepEqual(dialogAudit.unnamed, [], 'C7: controles con nombre')
  assert.deepEqual(dialogAudit.lowContrast, [], 'C7: contraste AA (botón de peligro incluido)')
  await page.setViewport({ width: 375, height: 800 }); await delay(300)
  assert.ok(await noHorizontalScroll(), 'C7: el diálogo no desborda a 375 px')
  await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  await page.keyboard.press('Escape')
  await dialogGone()
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), `Borrar ${importedFile}`, 'Escape: el foco vuelve al tacho')
  assert.ok(await page.$(withdrawButton), 'Escape: la carga sigue importada')
  checkpoint('C7: Escape cierra sin cambios, foco inicial en «Cancelar» y el foco vuelve al tacho')

  // Teclado: Enter sobre el tacho abre el diálogo; la X lo cierra sin cambios.
  await page.focus(withdrawButton)
  await page.keyboard.press('Enter')
  await dialogPresent()
  await dialogReady()
  await page.click('[role="dialog"] button[aria-label="Cerrar"]')
  await dialogGone()
  assert.ok(await page.$(withdrawButton), 'la X: la carga sigue importada')
  checkpoint('C7: con teclado, Enter abre el diálogo; la X lo cierra sin cambios')

  await page.click(withdrawButton)
  await dialogPresent()
  await dialogReady()
  await clickDialog('Cancelar')
  await dialogGone()
  assert.equal((await call('/imports')).body.items.find(item => item.id === imported[0].id).status, 'importado', 'Cancelar no borra nada')
  checkpoint('C7: «Cancelar» cierra sin cambios en la API')

  // Borrar: el DELETE retira los casos del lote; la fila queda «Borrada» en su lugar y el aviso toma el foco.
  await page.click(withdrawButton)
  await dialogPresent()
  await dialogReady()
  await clickDialog('Borrar carga')
  await dialogGone()
  await page.waitForSelector('.excel-withdrawn[role="status"]')
  assert.equal(await page.$eval('.excel-withdrawn', n => n.textContent.trim()), withdrawalDoneText({ file_name: importedFile, deleted_cases: withdrawal.active_cases }))
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('role')), 'status', 'C8: el aviso recibe el foco')
  // La lista de cargas se vuelve a pedir tras borrar: la fila «Borrada» aparece cuando llega esa respuesta.
  await page.waitForSelector('.excel-load-withdrawn')
  const deletedRow = await page.$eval(`.excel-load-withdrawn`, row => ({ name: row.querySelector('.excel-load-name').textContent, badge: row.querySelector('.ui-badge').textContent, hasButton: Boolean(row.querySelector('button')) }))
  assert.deepEqual(deletedRow, { name: importedFile, badge: `Borrada · ${withdrawnText(withdrawal.active_cases)}`, hasButton: false }, 'C8: fila borrada con su insignia y sin tacho')
  const after = (await call('/imports')).body.items.find(item => item.id === imported[0].id)
  assert.equal(after.status, 'borrado', 'la API marca el lote como borrado')
  assert.equal(after.deleted_cases, withdrawal.active_cases, 'la API cuenta los casos retirados')
  assert.ok(!(await page.$(withdrawButton)), 'la carga borrada ya no tiene tacho')
  checkpoint(`C8: borrar retira ${withdrawal.active_cases} casos; la fila queda «Borrada» en su lugar y el aviso verde toma el foco`)

  assert.deepEqual(errors, [], 'sin errores de consola ni de página')
  assert.deepEqual([...new Set(external)], [], 'sin peticiones externas')
  const receipt = { status: 'passed', label, source: 'generated_fictional_only', sqlite: true, postgis: false, checks, browser_errors: errors }
  await writeFile(resolve(output, 'receipt-excel.private.json'), JSON.stringify(receipt, null, 2))
  console.log(JSON.stringify(receipt, null, 2))
} finally {
  await browser?.close()
  fixture.stdin.end('stop\n')
  const stopped = await Promise.race([closed.then(() => true), delay(5000).then(() => false)])
  if (!stopped) fixture.kill()
  await vite?.stop().catch(error => { console.error('Owned Vite cleanup:', error.message) })
}
