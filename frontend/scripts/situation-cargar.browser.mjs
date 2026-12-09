// Administración v2 · Situación actual, carga manual y edición (Iteración B, pantallas B1–B3): recorrido en navegador.
// Mismo entorno que situation.browser.mjs: Vite (5175) + la API SQLite descartable de
// backend/tests/situation_browser_fixture.py (administrador y datos ficticios; sin .env, sin PostgreSQL, sin Docker).
// Los tiles de OSM están apagados (VITE_SIGARD_BASEMAP=off): la prueba no hace peticiones externas.
// Los números esperados salen de la misma API que usa la pantalla (llamadas directas con el token de sesión).
//   pasos: login y ayuda de la pantalla; pegar coordenadas y barrio sugerido (B1); completar y guardar (B3); «Ver en el mapa»
//   y «Cargar otro caso»; errores por campo (B2) con resumen enfocado y datos personales en la dirección; editar un caso
//   (sin cambios, con cambios y vuelta al mapa). Capturas a 1440 y 390 px.
// Capturas privadas (ignoradas por Git): data/interim/situacion_actual/capturas/<label>/
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { auditAccessibility } from './browser-a11y.mjs'
import { proxyRequest } from './browser-proxy.mjs'
import { portAvailable, spawnOwned } from './dev.mjs'
import { epiWeekOf } from '../src/services/adminShell.mjs'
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
// Datos ficticios: el punto cae en «Barrio Norte Este ficticio» y el otro, en «Barrio Sur Oeste ficticio» (fixture).
const NORTE_ESTE = { lat: -29.42, lng: -66.85 }
const SUR_OESTE = { lat: -29.44, lng: -66.9 }
// Fecha relativa a hoy (ayer, acotada al límite del calendario validado): el caso queda en la ventana y B3 muestra
// «Ya aparece en el mapa», como en el diseño. El segundo caso usa una fecha vieja fija para cubrir «Queda fuera».
const CALENDAR_LIMIT = '2027-01-02'
assert.ok(await portAvailable(5175), 'Port 5175 must be free; no existing service will be stopped')

const env = { ...process.env, SIGARD_BROWSER_FRONTEND_URL: origin, VITE_SIGARD_BASEMAP: 'off' }
for (const key of Object.keys(env)) if (key.startsWith('PG') || key.startsWith('SIGARD_POSTGIS') || key === 'SIGARD_TEST_POSTGRES_URL') delete env[key]
const fixture = spawn(resolve(root, 'backend/.venv/Scripts/python.exe'), ['-B', 'backend/tests/situation_browser_fixture.py'], { cwd: root, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
const closed = new Promise(done => fixture.once('exit', done))
let serverError = ''
fixture.stderr.on('data', chunk => { serverError += chunk.toString() })
let browser, vite
const errors = [], external = [], checks = []
const checkpoint = text => { checks.push(text); console.log(`✔ ${text}`) }
const decimal = value => String(value).replace('.', ',')
const formatDate = iso => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y}` }
const addDays = (iso, days) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10) }
const argentinaToday = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10)
const signed = value => String(value.toFixed(4)).replace('-', '−')
const yesterday = addDays(argentinaToday(), -1)
const CONFIRMED_ON = yesterday < CALENDAR_LIMIT ? yesterday : CALENDAR_LIMIT
const CONFIRMED_WEEK = epiWeekOf(CONFIRMED_ON)
const CONFIRMED_KEY = `${CONFIRMED_WEEK.year}-${CONFIRMED_WEEK.week}`
const CONFIRMED_LABEL = `SE ${CONFIRMED_WEEK.week} · ${CONFIRMED_WEEK.year}`
// Cuerpos enviados por la pantalla (POST y PATCH de casos), para comprobar que sólo viajan los campos esperados.
const sentBodies = []
let slowLocateLat = null, slowLocateSeen = false

try {
  const ready = await new Promise((done, reject) => {
    let buffer = ''
    const timer = setTimeout(() => reject(new Error('Disposable API did not start')), 15000)
    fixture.once('exit', () => reject(new Error(`Disposable API exited: ${serverError}`)))
    fixture.stdout.on('data', chunk => { buffer += chunk.toString(); if (buffer.includes('\n')) { clearTimeout(timer); done(JSON.parse(buffer.split('\n')[0])) } })
  })
  assert.equal(ready.postgis, false)
  const api = `http://127.0.0.1:${ready.port}`
  vite = spawnOwned(process.execPath, ['frontend/node_modules/vite/bin/vite.js', 'frontend', '--host', '127.0.0.1', '--port', '5175', '--strictPort'], { cwd: root, env: { ...env, VITE_API_URL: 'http://localhost:8000' } })
  for (let attempt = 0; attempt < 100; attempt++) { try { if ((await fetch(origin)).ok) break } catch { /* owned Vite starting */ } await delay(100) }

  const output = await newRunDirectory(outputBase, label)
  browser = await puppeteer.launch({ headless: true })
  const page = await browser.newPage(); page.setDefaultTimeout(15000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()) })
  await page.setRequestInterception(true)
  page.on('request', async request => {
    const url = new URL(request.url())
    try {
      if (!['http:', 'https:'].includes(url.protocol)) return request.continue()
      if (url.port === '8000' && url.pathname.startsWith('/api/v1/')) {
        if (['POST', 'PATCH'].includes(request.method()) && url.pathname.includes('/situation/cases')) sentBodies.push({ method: request.method(), path: url.pathname, body: JSON.parse(request.postData() || '{}') })
        // Respuesta lenta de locate para un punto: si llega tarde, no debe pisar el barrio del punto nuevo.
        if (url.pathname.endsWith('/neighborhoods/locate') && slowLocateLat !== null && url.searchParams.get('lat') === slowLocateLat) { slowLocateSeen = true; await delay(1500) }
        return proxyRequest(request, api + url.pathname + url.search)
      }
      if (url.hostname === '127.0.0.1' && url.port === '5175') return request.continue()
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
  const settledForm = () => page.waitForFunction(() => document.querySelector('.carga-form') && !document.querySelector('.situation-status')
    && document.querySelectorAll('.carga-two select option').length > 1)
  const fieldValue = selector => page.$eval(selector, e => e.value)
  const barrioText = () => page.$eval('.carga-two select', e => e.selectedOptions[0].textContent)
  const waitForBarrio = name => page.waitForFunction(text => document.querySelector('.carga-two select')?.selectedOptions[0]?.textContent === text, {}, name)
  const waitText = (selector, text) => page.waitForFunction((s, t) => [...document.querySelectorAll(s)].some(e => e.textContent.includes(t)), {}, selector, text)
  const setInput = (selector, value) => page.$eval(selector, (element, text) => {
    const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, text)
    element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
  }, value)
  // Sale del campo (blur) como un usuario: el foco se mueve y el error aparece.
  const blurField = async selector => { await page.focus(selector); await page.$eval(selector, e => e.blur()) }
  const clickButton = (text, scope = 'main') => page.evaluate((text, scope) => {
    const button = [...document.querySelectorAll(`${scope} button`)].find(b => b.textContent.trim() === text && !b.disabled && b.checkVisibility())
    if (!button) throw new Error(`Botón visible no encontrado: ${text}`)
    button.focus()
    button.click()
  }, text, scope)
  const noHorizontalScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
  const shoot = async (name, widths = [['desktop', 1440], ['mobile', 390]]) => {
    for (const [kind, width] of widths) {
      await page.setViewport({ width, height: 900 }); await delay(300)
      assert.ok(await noHorizontalScroll(), `${name} ${kind}: sin scroll horizontal`)
      const height = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.setViewport({ width, height: Math.max(900, height) }); await delay(300)
      await page.screenshot({ path: resolve(output, `situacion-cargar-${name}-${kind}.private.png`) })
    }
    await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  }

  await page.setViewport({ width: 1440, height: 1000 })

  // 1. Login y encabezado de B1 (migas, título, subtítulo, Excel SISA deshabilitado, insignia según los datos).
  await page.goto(`${origin}/admin/situacion/cargar`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.admin-login')
  await page.type('.admin-login input[type="email"]', ADMIN_EMAIL)
  await page.type('.admin-login input[type="password"]', ADMIN_PASSWORD)
  await page.click('.admin-login button')
  await page.waitForSelector('.carga-form')
  await settledForm()
  token = await page.evaluate(() => sessionStorage.getItem('sigard_admin_token'))
  assert.ok(token, 'sesión guardada en sessionStorage')
  assert.equal(await page.$eval('.admin-nav-item[href="/admin/situacion"]', a => a.getAttribute('aria-current')), 'page', 'Situación actual activa en el menú')
  assert.deepEqual(await page.$$eval('.ui-breadcrumb > span', s => s.map(x => x.textContent.replace(/\s*\/\s*/g, '').trim())), ['Operación', 'Situación actual', 'Cargar caso'])
  assert.equal(await page.$eval('.admin-header h1', e => e.textContent), 'Cargar caso confirmado')
  assert.equal(await page.$eval('.admin-header > div > p', e => e.textContent), 'Un caso por vez. Para varios casos usá la carga de Excel SISA.')
  const recentFictitious = (await call('/cases?include_outside_window=true')).body.items.some(item => item.is_fictitious)
  assert.equal(Boolean(await page.$('.ui-breadcrumb-line .ui-badge')), recentFictitious, 'insignia «Datos ficticios» sólo si hay casos ficticios recientes')
  assert.equal(await page.$eval('.carga-header .ui-screen-aside a', a => a.getAttribute('href')), '/admin/situacion/excel', 'Subir Excel SISA lleva a la importación (C)')
  assert.deepEqual(await page.$$eval('.carga-section h2', nodes => nodes.map(n => n.textContent)), ['Ubicación del caso', 'Domicilio y barrio', 'Fechas'])
  // Ningún campo pide identidad: sólo se leen las etiquetas visibles del formulario.
  const labels = await page.$$eval('.carga-form label', nodes => nodes.map(n => n.textContent.trim()))
  assert.deepEqual(labels.filter(text => /nombre|apellido|dni|tel[eé]fono|nacimiento/i.test(text)), [], 'sin campos de identidad')
  assert.equal(await page.$eval('.carga-footer', f => f.textContent.includes('No se cargan nombre, DNI, teléfono ni fecha de nacimiento.')), true)
  assert.equal(await page.$eval('.carga-footer a', a => a.getAttribute('href')), '/admin/situacion', 'Cancelar vuelve al mapa')
  checkpoint('B1 con migas, título, Excel SISA deshabilitado, tres secciones y sin campos de identidad')

  // 2. Pegar coordenadas (texto con espacios y coma) y ver el barrio sugerido por la API; los tres formas quedan sincronizadas.
  await setInput('.carga-paste input', '  -29.4200, -66.8500  ')
  await clickButton('Extraer coordenadas', '.carga-paste')
  await page.waitForFunction(() => document.querySelector('.carga-coords input')?.value === '-29.42')
  assert.deepEqual([await fieldValue('.carga-coords > div:nth-child(1) input'), await fieldValue('.carga-coords > div:nth-child(2) input')], ['-29.42', '-66.85'])
  const expectedNorteEste = (await call(`/neighborhoods/locate?lat=${NORTE_ESTE.lat}&lng=${NORTE_ESTE.lng}`)).body
  assert.equal(expectedNorteEste.inside_city, true)
  assert.ok(expectedNorteEste.neighborhood, 'la API ubica el punto en un barrio ficticio')
  await waitForBarrio(expectedNorteEste.neighborhood.name)
  assert.equal(await barrioText(), expectedNorteEste.neighborhood.name, 'barrio sugerido por la ubicación')
  assert.ok((await page.$eval('.carga-two', e => e.textContent)).includes('Sugerido por la ubicación · podés cambiarlo'), 'ayuda del barrio sugerido')
  checkpoint(`enlace o texto «lat, lng» → lat/lng sincronizadas y barrio sugerido «${expectedNorteEste.neighborhood.name}» igual a la API`)

  // Completar dirección y fecha: la SE se calcula, la vista previa indica hasta cuándo se ve el caso.
  await setInput('.carga-two input', 'Calle Ficticia 1234')
  await setInput('.carga-dates input[type="date"]', CONFIRMED_ON)
  await page.waitForFunction(label => document.querySelector('.carga-dates select')?.selectedOptions[0]?.textContent === label, {}, CONFIRMED_LABEL)
  assert.equal(await page.$eval('.carga-dates select', s => s.value), CONFIRMED_KEY, 'SE calculada desde la fecha')
  assert.ok((await page.$eval('.carga-dates', e => e.textContent)).includes('Calculada desde la fecha · editable'))
  assert.ok((await page.$eval('.carga-preview', e => e.textContent)).includes(`hasta el ${formatDate(addDays(CONFIRMED_ON, 10))} (ventana de 10 días)`), 'vista previa de visibilidad')
  assert.equal(await page.$eval('.carga-dates input[type="date"]', i => i.max), argentinaToday(), 'fecha de confirmación sin futuro')
  assert.ok(await page.$$eval('.carga-checklist li', items => items.every(item => item.className.includes('carga-check-ok'))), 'antes de guardar: todo listo')
  await page.evaluate(() => document.querySelector('.carga-checklist')?.scrollIntoView({ block: 'start' }))
  await shoot('b1-completo', [['desktop', 1440], ['tablet', 1024], ['mobile', 390]])
  const b1Audit = await auditAccessibility(page, 'main')
  assert.deepEqual(b1Audit.unnamed, [], 'B1: controles con nombre (1440/390)')
  assert.deepEqual(b1Audit.lowContrast, [], 'B1: contraste AA')
  checkpoint(`B1 completo: ${CONFIRMED_LABEL} calculada, vista previa «hasta el ${formatDate(addDays(CONFIRMED_ON, 10))}», checklist en verde y auditoría de nombres y contraste`)

  // 3. Guardar (B3): el caso queda como manual, con barrio, SE y clasificación confirmada según la API.
  await clickButton('Guardar caso')
  await page.waitForSelector('.carga-result')
  const headingText = await page.$eval('.carga-result h2', e => e.textContent)
  const savedId = Number(headingText.match(/#(\d+)/)[1])
  assert.equal(headingText, `Caso #${savedId} guardado`)
  const saved = (await call(`/cases/${savedId}`)).body
  assert.equal(saved.origin, 'manual')
  assert.equal(saved.neighborhood?.name, expectedNorteEste.neighborhood.name, 'barrio asignado con el punto')
  assert.equal(saved.address, 'Calle Ficticia 1234')
  assert.equal(saved.confirmed_on, CONFIRMED_ON)
  assert.deepEqual([saved.epi_year, saved.epi_week], [CONFIRMED_WEEK.year, CONFIRMED_WEEK.week])
  assert.equal(saved.classification, 'confirmado')
  assert.equal(saved.is_fictitious, false, 'una carga manual no es ficticia')
  assert.equal(saved.status, 'activo')
  assert.equal(Number(saved.latitude.toFixed(2)), -29.42)
  const facts = await page.$$eval('.carga-result .situation-facts > div', nodes => Object.fromEntries(nodes.map(n => [n.querySelector('dt').textContent, n.querySelector('dd').textContent])))
  assert.equal(facts['Barrio'], expectedNorteEste.neighborhood.name)
  assert.equal(facts['Confirmación'], `${formatDate(CONFIRMED_ON)} · SE ${CONFIRMED_WEEK.week}`)
  assert.equal(facts['Visible hasta'], formatDate(addDays(CONFIRMED_ON, 10)))
  assert.ok(facts['Origen'].startsWith('Carga manual'), 'origen manual')
  assert.equal(facts['Coordenadas'], `${signed(saved.latitude)}, ${signed(saved.longitude)}`)
  const endsOn = addDays(CONFIRMED_ON, 10)
  const todayIso = argentinaToday()
  const inWindow = endsOn >= todayIso
  assert.ok(inWindow, 'el primer caso (ayer) está en la ventana de hoy')
  assert.equal(await page.$eval('.carga-result-head p', e => e.textContent), `Ya aparece en el mapa de situación actual y suma al total del ${expectedNorteEste.neighborhood.name}.`, 'B3 como en el diseño')
  // El POST lleva sólo los campos de la API; sin SE porque no se editó (la calcula el servidor).
  const posted = sentBodies.filter(item => item.method === 'POST')
  assert.equal(posted.length, 1)
  assert.deepEqual(Object.keys(posted[0].body).sort(), ['address', 'classification', 'confirmed_on', 'latitude', 'longitude', 'neighborhood_id'])
  assert.equal(await page.$eval('.carga-saved', e => e.getAttribute('role')), 'status')
  assert.equal(await page.$eval('.carga-result-actions button', b => b.textContent.trim()), 'Ver en el mapa')
  await shoot('b3-guardado')
  checkpoint(`B3: caso #${savedId} guardado como manual, con barrio, SE ${CONFIRMED_WEEK.week}, «Ya aparece» y POST sin campos extra`)

  // 4. «Cargar otro caso» deja el formulario limpio y se puede cargar un segundo caso en otro barrio.
  await clickButton('Cargar otro caso')
  await page.waitForSelector('.carga-form')
  assert.equal(await fieldValue('.carga-two input'), '', 'dirección vacía tras «Cargar otro caso»')
  assert.equal(await fieldValue('.carga-coords > div:nth-child(1) input'), '')
  assert.equal(await page.$$eval('.carga-summary', n => n.length), 0, 'sin errores al volver al formulario')
  // Carrera de locate: la respuesta del primer punto se demora; el barrio final debe ser el del segundo punto.
  slowLocateLat = String(NORTE_ESTE.lat)
  await setInput('.carga-paste input', `${NORTE_ESTE.lat}, ${NORTE_ESTE.lng}`)
  await clickButton('Extraer coordenadas', '.carga-paste')
  await delay(800)
  assert.ok(slowLocateSeen, 'la consulta lenta del primer punto salió')
  await setInput('.carga-paste input', `${SUR_OESTE.lat}, ${SUR_OESTE.lng}`)
  await clickButton('Extraer coordenadas', '.carga-paste')
  const expectedSurOeste = (await call(`/neighborhoods/locate?lat=${SUR_OESTE.lat}&lng=${SUR_OESTE.lng}`)).body.neighborhood
  await waitForBarrio(expectedSurOeste.name)
  await delay(1600)
  assert.equal(await barrioText(), expectedSurOeste.name, 'una respuesta vieja de locate no pisa el barrio del punto nuevo')
  slowLocateLat = null
  await setInput('.carga-two input', 'Calle Ficticia 77')
  await setInput('.carga-dates input[type="date"]', '2026-11-12')
  await clickButton('Guardar caso')
  await page.waitForSelector('.carga-result')
  const secondId = Number((await page.$eval('.carga-result h2', e => e.textContent)).match(/#(\d+)/)[1])
  assert.notEqual(secondId, savedId)
  assert.ok((await page.$eval('.carga-result-head p', e => e.textContent)).startsWith('Queda fuera de la ventana de hoy'), 'B3 de un caso viejo: fuera de la ventana')
  assert.equal((await call(`/cases/${secondId}`)).body.neighborhood.name, expectedSurOeste.name, 'segundo caso en su barrio')
  checkpoint(`«Cargar otro caso» limpia el formulario; carrera de locate resuelta; segundo caso #${secondId} en «${expectedSurOeste.name}» y «Queda fuera»`)

  // 5. «Ver en el mapa»: el mapa abre con el caso seleccionado y su SE.
  await clickButton('Ver en el mapa')
  await page.waitForSelector('.situation-detail')
  await page.waitForFunction(id => document.querySelector('.situation-detail h2')?.textContent === `Caso #${id}`, {}, secondId)
  assert.equal(new URL(page.url()).pathname, '/admin/situacion')
  assert.equal(new URL(page.url()).searchParams.get('caso'), String(secondId))
  assert.equal(new URL(page.url()).searchParams.get('se'), '2026-45', 'la SE del caso (SE 45 · 2026)')
  assert.equal(await page.$eval('#situation-week', s => s.value), '2026-45', 'selector de SE del caso')
  assert.equal((await page.$$('.situation-error[role="status"]')).length, 0, 'sin aviso de edición al venir de la carga')
  checkpoint(`«Ver en el mapa» abre el mapa con el caso #${secondId} seleccionado y la SE 45 · 2026`)

  // 6. B2: errores por campo, resumen enfocado y acceso a cada campo.
  await page.goto(`${origin}/admin/situacion/cargar`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.carga-form')
  await settledForm()
  // Enlace corto: sin coordenadas, sin resolverlo por red.
  await setInput('.carga-paste input', 'https://maps.app.goo.gl/ficticio')
  await clickButton('Extraer coordenadas', '.carga-paste')
  await page.waitForSelector('.carga-paste .situation-field-error')
  assert.ok((await page.$eval('.carga-paste .situation-field-error', e => e.textContent)).includes('Sin coordenadas en el enlace'), 'enlace corto sin coordenadas')
  assert.equal(await page.$eval('.carga-paste input', i => i.getAttribute('aria-invalid')), 'true')
  // Fuera de la ciudad, dirección con DNI y fecha futura: cada error junto a su campo al salir del campo.
  await setInput('.carga-coords > div:nth-child(1) input', '-31.2')
  await setInput('.carga-coords > div:nth-child(2) input', '-66.85')
  await blurField('.carga-coords > div:nth-child(1) input')
  await page.waitForSelector('.carga-coords .situation-field-error')
  assert.equal(await page.$eval('.carga-coords > div:nth-child(1) input', i => i.getAttribute('aria-invalid')), 'true')
  assert.ok((await page.$eval('.carga-coords', e => e.textContent)).includes('Fuera de la ciudad: la latitud debe estar entre −29,53 y −29,34.'))
  assert.equal(await page.$eval('.carga-coords > div:nth-child(1) input', i => i.getAttribute('aria-describedby').endsWith('-error')), true, 'el error describe al campo')
  await setInput('.carga-two input', 'Calle Ficticia 1234, DNI 30123456')
  await blurField('.carga-two input')
  await waitText('.carga-two .situation-field-error', 'No incluyas DNI, teléfonos ni correos en la dirección.')
  const tomorrow = addDays(argentinaToday(), 1)
  await setInput('.carga-dates input[type="date"]', tomorrow)
  await blurField('.carga-dates input[type="date"]')
  await waitText('.carga-dates .situation-field-error', 'La fecha no puede ser futura.')
  checkpoint('B2 al salir del campo: fuera de la ciudad, DNI en la dirección y fecha futura con mensaje junto a cada campo')

  // Longitud válida y envío: el resumen con 4 errores recibe el foco; cada enlace lleva a su campo.
  await setInput('.carga-coords > div:nth-child(2) input', '-66.85')
  await clickButton('Guardar caso')
  await page.waitForSelector('.carga-summary')
  assert.equal(await page.$eval('.carga-summary-title', e => e.textContent), 'Revisá 4 campos antes de guardar.')
  assert.equal(await page.$$eval('.carga-summary li', nodes => nodes.length), 4)
  assert.equal(await page.evaluate(() => document.activeElement?.classList.contains('carga-summary')), true, 'el foco va al resumen tras un envío fallido')
  assert.equal(await page.$eval('.carga-form', f => f.getAttribute('aria-busy')), 'false')
  assert.ok((await page.$eval('.carga-checklist', e => e.textContent)).includes('Pendiente:'), 'checklist con estado escrito, no sólo color')
  assert.equal(await page.$$eval('.carga-check-pending', n => n.length), 4, 'cuatro ítems pendientes')
  await page.evaluate(() => { const link = [...document.querySelectorAll('.carga-summary button')].find(b => b.textContent.includes('DNI')); link.click() })
  assert.equal(await page.evaluate(() => document.activeElement?.closest('.carga-two') !== null), true, 'el enlace del resumen lleva a la dirección')
  const b2Audit = await auditAccessibility(page, 'main')
  assert.deepEqual(b2Audit.unnamed, [], 'B2: controles con nombre')
  assert.deepEqual(b2Audit.lowContrast, [], 'B2: contraste AA')
  await page.setViewport({ width: 390, height: 900 }); await delay(300)
  const smallLinks = await page.$$eval('.carga-summary button', nodes => nodes.map(n => Math.round(n.getBoundingClientRect().height)).filter(h => h < 44))
  assert.deepEqual(smallLinks, [], 'B2 390 px: enlaces del resumen de 44 px')
  await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  await shoot('b2-errores', [['desktop', 1440], ['tablet', 1024], ['mobile', 390]])
  checkpoint('B2: resumen con «Revisá 4 campos antes de guardar.», foco al resumen, enlaces a cada campo y checklist con «Pendiente»')

  // 7. Edición (A2 → «Editar»): ubicación de sólo lectura, cambios sólo de lo que difiere, vuelta al mapa con aviso.
  // El caso cargado en esta corrida (ayer): siempre disponible, sin depender de la fecha fija del fixture.
  const target = (await call(`/cases/${savedId}`)).body
  assert.ok(target?.id, 'hay un caso para editar')
  await page.goto(`${origin}/admin/situacion/casos/${target.id}/editar`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.carga-form')
  await settledForm()
  assert.equal(await page.$eval('.admin-header h1', e => e.textContent), `Editar caso #${target.id}`)
  assert.equal(await page.$eval('.carga-coords > div:nth-child(1) input', i => i.readOnly), true, 'la latitud es de sólo lectura')
  assert.equal(await page.$eval('.carga-two input', i => i.value), target.address, 'dirección del caso')
  assert.equal(await page.$eval('.carga-page .ui-breadcrumb', (n, text) => n.textContent.includes(text), `Editar caso #${target.id}`), true)
  assert.equal(await page.$$eval('.carga-map-hint', n => n.length), 0, 'sin pista de arrastre en la edición')
  await clickButton('Guardar cambios')
  await page.waitForFunction(() => document.querySelector('.carga-summary')?.textContent.includes('No hay cambios para guardar'))
  checkpoint('edición sin cambios: no envía nada y lo dice')
  await setInput('.carga-two input', 'Calle Ficticia 999')
  await clickButton('Guardar cambios')
  await page.waitForFunction(id => location.pathname === '/admin/situacion' && new URL(location.href).searchParams.get('caso') === String(id), {}, target.id)
  await page.waitForFunction(() => document.querySelector('.situation-error[role="status"]')?.textContent.includes('actualizado'))
  assert.equal(new URL(page.url()).searchParams.get('se'), `${target.epi_year}-${target.epi_week}`, 'vuelve con la SE del caso')
  await page.waitForFunction(id => document.querySelector('.situation-detail h2')?.textContent === `Caso #${id}`, {}, target.id)
  const edited = (await call(`/cases/${target.id}`)).body
  assert.equal(edited.address, 'Calle Ficticia 999', 'la API guarda la dirección nueva')
  assert.equal(edited.latitude, target.latitude, 'la ubicación no cambia al editar')
  assert.equal(edited.neighborhood?.id ?? null, target.neighborhood?.id ?? null, 'el barrio no cambia si no se edita')
  const patched = sentBodies.filter(item => item.method === 'PATCH')
  assert.deepEqual(patched.map(item => item.body), [{ address: 'Calle Ficticia 999' }], 'PATCH sólo con el campo cambiado')
  checkpoint(`edición de #${target.id}: sin cambios no envía; cambio de dirección guardado; vuelve al mapa con el caso y el aviso`)

  // Cancelar desde la edición vuelve al caso en el mapa, sin cambios.
  await page.goto(`${origin}/admin/situacion/casos/${target.id}/editar`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.carga-form')
  await settledForm()
  assert.equal(await page.$eval('.carga-footer a', a => a.getAttribute('href')), `/admin/situacion?caso=${target.id}`, 'Cancelar en la edición vuelve al caso')
  await shoot('editar-caso', [['desktop', 1440], ['mobile', 390]])

  // 7b. Clic real en un barrio del mini-mapa: ubica el punto sin recuadro; Tab salta los barrios.
  await page.goto(`${origin}/admin/situacion/cargar`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.carga-form')
  await settledForm()
  await page.waitForSelector('.carga-map path.leaflet-interactive')
  await page.$eval('.carga-map', e => e.scrollIntoView({ block: 'center' }))
  await delay(400)
  const spot = await page.$eval('.carga-map', map => {
    const box = map.getBoundingClientRect()
    for (let y = box.top + box.height * 0.3; y < box.bottom - 20; y += 6) {
      for (let x = box.left + box.width * 0.3; x < box.right - 20; x += 6) {
        if (document.elementFromPoint(x, y)?.matches('path.leaflet-interactive')) return { x, y }
      }
    }
    return null
  })
  assert.ok(spot, 'hay un barrio para tocar en el mini-mapa')
  const outline = () => page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle)
  await page.mouse.click(spot.x, spot.y)
  await page.waitForFunction(() => document.querySelector('.carga-coords input')?.value && document.querySelector('.carga-map .leaflet-marker-icon')
    && document.querySelector('.carga-two select')?.value)
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'path', 'el barrio tocado tiene el foco')
  assert.equal(await outline(), 'none', 'sin recuadro en el mini-mapa')
  assert.ok(await page.$$eval('.carga-map path.leaflet-interactive', nodes => nodes.every(n => n.getAttribute('tabindex') === '-1')), 'los barrios no son paradas de Tab')
  await page.screenshot({ path: resolve(output, 'situacion-cargar-clic-barrio.private.png') })
  await page.focus('.carga-map')
  for (const stop of ['leaflet-marker-icon', 'leaflet-control-zoom-in']) {
    await page.keyboard.press('Tab')
    assert.ok(await page.evaluate(name => document.activeElement.classList.contains(name), stop), `Tab llega a ${stop}`)
    assert.notEqual(await outline(), 'none', `foco visible en ${stop}`)
  }
  checkpoint('mini-mapa de carga: clic real en un barrio ubica el punto sin recuadro; Tab va al pin y al zoom con foco visible')

  // 8. Móvil 390 px: sin scroll horizontal y objetivos táctiles de 44 px en los controles visibles.
  await page.goto(`${origin}/admin/situacion/cargar`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.carga-form')
  await settledForm()
  await page.setViewport({ width: 390, height: 900 }); await delay(300)
  assert.ok(await noHorizontalScroll(), 'móvil: sin scroll horizontal')
  const small = await page.$$eval('main button, main a[href], main select, main input, main textarea', nodes => nodes
    .filter(node => node.checkVisibility() && !node.closest('.leaflet-container'))
    .map(node => {
      const rect = node.getBoundingClientRect()
      return [node.textContent.trim().slice(0, 30) || node.getAttribute('aria-label') || node.type || node.tagName, Math.round(rect.width), Math.round(rect.height)]
    })
    .filter(([, w, h]) => w < 44 || h < 44))
  assert.deepEqual(small, [], `áreas táctiles de 44 px: ${JSON.stringify(small)}`)
  const mobileAudit = await auditAccessibility(page, 'main')
  assert.deepEqual(mobileAudit.unnamed, [], 'controles con nombre (390)')
  assert.deepEqual(mobileAudit.lowContrast, [], 'contraste AA (390)')
  await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  checkpoint('móvil 390 px: sin scroll horizontal, objetivos de 44 px y auditoría de nombres y contraste')

  assert.deepEqual(errors, [], 'sin errores de consola ni de página')
  assert.deepEqual([...new Set(external)], [], 'sin peticiones externas')
  const receipt = { status: 'passed', label, source: 'generated_fictional_only', sqlite: true, postgis: false, checks, browser_errors: errors }
  await writeFile(resolve(output, 'receipt-cargar.private.json'), JSON.stringify(receipt, null, 2))
  console.log(JSON.stringify(receipt, null, 2))
} finally {
  await browser?.close()
  fixture.stdin.end('stop\n')
  const stopped = await Promise.race([closed.then(() => true), delay(5000).then(() => false)])
  if (!stopped) fixture.kill()
  await vite?.stop().catch(error => { console.error('Owned Vite cleanup:', error.message) })
}
