// Administración v2 · Situación actual (Iteración A, pantallas A1–A4): recorrido en navegador.
// Owns its environment like test:reports:layout:browser: Vite (5175) + the disposable SQLite API of
// backend/tests/situation_browser_fixture.py (fictitious admin and fictitious data; no .env, no PostgreSQL,
// no Docker). Street tiles are off (VITE_SIGARD_BASEMAP=off), so the run makes no external requests.
// Expected numbers come from the same API the screen uses (asked directly, not from the page).
//   steps: login and default week; empty state and invalid dates; week 47 with pins and detail; window 12;
//   layers and neighbourhood filter; weather dialog (validation, Tab trap, Escape, focus return, save);
//   «Hasta» sets the week from its date (fixed selector, same KPI and weather); a week without weather;
//   pins never under the open layers panel (1440) and the panel collapsing on resize to 390; withdrawal «Quitar del mapa»;
//   desktop 1440 and mobile 390 checks, plus screenshots of the A4 modal.
// Screenshots (private, ignored by Git): data/interim/situacion_actual/capturas/<label>/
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
      if (url.port === '8000' && url.pathname.startsWith('/api/v1/')) return proxyRequest(request, api + url.pathname + url.search)
      if (url.hostname === '127.0.0.1' && url.port === '5175') return request.continue()
      external.push(url.origin)
      return request.abort()
    } catch (error) { if (!request.isInterceptResolutionHandled()) await request.abort().catch(() => {}); errors.push(error.message) }
  })

  // Expected numbers from the API the screen uses (direct calls with the same session token).
  let token = ''
  const call = async (path, options = {}) => {
    const response = await fetch(`${api}/api/v1/admin/situation${path}`, {
      ...options, headers: { Authorization: `Bearer ${token}`, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    })
    const body = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null
    return { status: response.status, body }
  }
  const expectedSummary = (query = '') => call(`/summary?${query}`).then(r => r.body)
  const expectedCases = (query = '') => call(`/cases?${query}`).then(r => r.body)
  const period = (week, window = 10) => `epi_year=2026&epi_week=${week}&window_days=${window}`

  // The week select (#situation-week) has options once the current week is known; then the period loads start in the same render.
  const settled = () => page.waitForFunction(() => document.querySelector('#situation-week')?.options.length > 0
    && !document.querySelector('.situation-map-card[aria-busy="true"]')
    && ![...document.querySelectorAll('[role="status"]')].some(e => /^Cargando/.test(e.textContent))
    && ![...document.querySelectorAll('.situation-kpi-value')].some(e => e.textContent === '…'))
  // Un pin cuenta sólo si su caja está dentro del contenedor del mapa (visible), no por estar en el DOM.
  const countVisiblePins = () => {
    const box = document.querySelector('.situation-map')?.getBoundingClientRect()
    if (!box) return -1
    return [...document.querySelectorAll('path.situation-pin')].filter(node => {
      const r = node.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom
    }).length
  }
  const waitForPins = async count => {
    try { await page.waitForFunction(`(${countVisiblePins.toString()})() === ${count}`, {}) }
    catch { throw new Error(`Pines: se esperaban ${count} visibles en el mapa; hay ${await page.evaluate(countVisiblePins)} visibles y ${await page.$$eval('path.situation-pin', nodes => nodes.length)} nodos`) }
  }
  // Pines visibles cuyo rectángulo corta el del panel de capas abierto (0 esperado en escritorio).
  const pinsUnderPanel = () => {
    const panel = document.querySelector('.situation-overlay-panel')
    if (!panel || panel.hidden) return -1
    const p = panel.getBoundingClientRect()
    return [...document.querySelectorAll('path.situation-pin')].filter(node => {
      const r = node.getBoundingClientRect()
      return r.width > 0 && r.height > 0 && r.left < p.right && r.right > p.left && r.top < p.bottom && r.bottom > p.top
    }).length
  }
  const mapIdle = async () => { await page.waitForFunction(() => !document.querySelector('.leaflet-zoom-anim, .leaflet-pan-anim')); await delay(300) }
  const waitForKpi = value => page.waitForFunction(v => document.querySelector('.situation-kpi-value')?.textContent === v, {}, String(value))
  const kpiValues = () => page.$$eval('.situation-kpi-value', nodes => nodes.map(n => n.textContent))
  const pinCount = () => page.$$eval('path.situation-pin', nodes => nodes.length)
  const pinCountOf = kind => page.$$eval(`path.situation-pin-${kind}`, nodes => nodes.length)
  const clickButton = (text, scope = 'main') => page.evaluate((text, scope) => {
    const button = [...document.querySelectorAll(`${scope} button`)].find(b => b.textContent.trim() === text && !b.disabled && b.checkVisibility())
    if (!button) throw new Error(`Botón visible no encontrado: ${text}`)
    button.focus()
    button.click()
  }, text, scope)
  // Neighbourhood select: the last select of the filter bar (year and week selects come first).
  const selectNeighborhood = id => page.evaluate(value => {
    const selects = document.querySelectorAll('.situation-filters select')
    const select = selects[selects.length - 1]
    select.value = value
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }, String(id))
  const setInput = (selector, value) => page.$eval(selector, (element, text) => {
    const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, text)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
  const dialogField = labelText => page.evaluate(text => {
    const label = [...document.querySelectorAll('[role="dialog"] label')].find(l => l.textContent.trim() === text)
    if (!label) throw new Error(`Campo no encontrado: ${text}`)
    return `#${CSS.escape(label.htmlFor)}`
  }, labelText)
  const selectWeek = key => page.select('#situation-week', key)
  // La SE 47 no tiene casos ficticios propios (sí en su ventana): el selector sólo la ofrece si es la actual o la
  // elegida, así que se abre por URL; `caso` conserva el seleccionado.
  const openWeek47 = async caso => {
    await page.goto(`${origin}/admin/situacion?${caso ? `caso=${caso}&` : ''}se=2026-47`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.situation-kpis')
    await settled()
  }
  const selectedCase = () => page.$eval('.situation-detail h2', e => Number(e.textContent.replace('Caso #', '')))
  const listedCases = () => page.$$eval('.situation-case-title', nodes => nodes.map(n => Number(n.textContent.match(/#(\d+)/)[1])))
  const noHorizontalScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
  const shoot = async (name, widths = [['desktop', 1440], ['mobile', 390]]) => {
    for (const [kind, width] of widths) {
      await page.setViewport({ width, height: 900 }); await delay(300)
      assert.ok(await noHorizontalScroll(), `${name} ${kind}: sin scroll horizontal`)
      // Página completa sin cambiar el tamaño durante la captura: la ventana se ajusta antes, así el mapa
      // reencuadra con su tamaño final y la captura muestra lo que ve el admin.
      const height = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.setViewport({ width, height: Math.max(900, height) }); await delay(300)
      if (kind === 'desktop') { await mapIdle(); assert.ok(await page.evaluate(pinsUnderPanel) <= 0, `${name}: ningún pin queda debajo del panel de capas (1440 px)`) }
      await page.screenshot({ path: resolve(output, `situacion-${name}-${kind}.private.png`) })
    }
    await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  }

  await page.setViewport({ width: 1440, height: 1000 })

  // 1. Login, default week (the current SE of the server clock) and the empty state (A3).
  await page.goto(`${origin}/admin/situacion`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.admin-login')
  await page.type('.admin-login input[type="email"]', ADMIN_EMAIL)
  await page.type('.admin-login input[type="password"]', ADMIN_PASSWORD)
  await page.click('.admin-login button')
  await page.waitForSelector('.situation-kpis')
  await settled()
  token = await page.evaluate(() => sessionStorage.getItem('sigard_admin_token'))
  assert.ok(token, 'sesión guardada en sessionStorage')
  assert.equal(await page.$eval('.admin-nav-item[href="/admin/situacion"]', a => a.getAttribute('aria-current')), 'page')
  assert.deepEqual(await page.$$eval('.ui-breadcrumb > span', s => s.map(x => x.textContent.replace(/\s*\/\s*/g, '').trim())), ['Operación', 'Situación actual'])
  assert.equal(await page.$eval('.admin-header h1', e => e.textContent), 'Mapa de situación actual')
  assert.equal(await page.$eval('.admin-header > div > p', e => e.textContent), 'Casos confirmados cargados por el equipo, visibles durante su ventana de transmisión. Uso interno: la ubicación de casos nunca se publica.')
  const headerBox = await page.evaluate(() => ({
    aside: document.querySelector('.situation-header > .ui-screen-aside').getBoundingClientRect().top,
    subtitleBottom: document.querySelector('.admin-header > div > p').getBoundingClientRect().bottom,
  }))
  assert.ok(headerBox.aside < headerBox.subtitleBottom, 'en 1440 px las acciones están a la derecha del título, no debajo del subtítulo')
  // Anchos intermedios: el título no se comprime (columna ≥ 300 px, h1 en ≤ 2 líneas) y el encabezado no crece de más.
  for (const width of [1024, 1280]) {
    await page.setViewport({ width, height: 900 }); await delay(300)
    const head = await page.evaluate(() => {
      const header = document.querySelector('.situation-header')
      const title = header.querySelector(':scope > div:first-child')
      const h1 = header.querySelector('h1')
      const aside = header.querySelector(':scope > .ui-screen-aside').getBoundingClientRect()
      const lineHeight = parseFloat(getComputedStyle(h1).lineHeight) || parseFloat(getComputedStyle(h1).fontSize) * 1.2
      return {
        titleWidth: title.getBoundingClientRect().width, headerHeight: header.getBoundingClientRect().height,
        h1Lines: Math.round(h1.getBoundingClientRect().height / lineHeight), asideTop: aside.top,
        subtitleBottom: header.querySelector(':scope > div > p').getBoundingClientRect().bottom,
      }
    })
    await page.screenshot({ path: resolve(output, `situacion-encabezado-${width}.private.png`) })
    assert.ok(head.titleWidth >= 300, `${width} px: la columna del título mide ≥ 300 px (${Math.round(head.titleWidth)})`)
    assert.ok(head.h1Lines <= 2, `${width} px: el título ocupa ≤ 2 líneas (${head.h1Lines})`)
    assert.ok(head.headerHeight <= 260, `${width} px: encabezado de alto razonable (${Math.round(head.headerHeight)} px)`)
    assert.ok(head.asideTop < head.subtitleBottom, `${width} px: las acciones quedan a la derecha del título (SPEC §6, ≥ 1024 px)`)
    checkpoint(`encabezado ${width} px: título ${Math.round(head.titleWidth)} px en ${head.h1Lines} línea(s), alto ${Math.round(head.headerHeight)} px, acciones ${head.asideTop < head.subtitleBottom ? 'a la derecha' : 'debajo'}`)
  }
  await page.setViewport({ width: 1440, height: 1000 }); await delay(300)
  const headerActions = await page.$$eval('.situation-actions a', a => a.map(x => [x.textContent, x.getAttribute('href')]))
  // «Cargar caso» (B) y «Subir Excel SISA» (C) son enlaces habilitados en el encabezado; «Así lo verá el público» (D) también.
  assert.deepEqual(headerActions, [['Así lo verá el público', '/admin/situacion/publico'], ['Subir Excel SISA', '/admin/situacion/excel'], ['Cargar caso', '/admin/situacion/cargar']], 'acciones del encabezado')
  const defaultSummary = await expectedSummary('')
  // «Hoy» de la API (zona de Córdoba) es el tope de «Desde» y «Hasta».
  assert.deepEqual(await page.$$eval('.situation-dates input[type="date"]', nodes => nodes.map(n => n.max)), [defaultSummary.reference_date, defaultSummary.reference_date], 'Desde y Hasta no admiten fechas futuras')
  assert.equal(await page.$eval('#situation-week', s => s.value), `${defaultSummary.current_epi_week.epi_year}-${defaultSummary.current_epi_week.epi_week}`, 'semana por defecto = SE actual')
  const defaultCases = await expectedCases(period(defaultSummary.current_epi_week.epi_week))
  const inDefault = defaultCases.items.filter(item => item.in_window).length
  assert.equal(await page.$eval('.situation-cases h2', e => e.textContent), `Casos en la ventana (${inDefault})`)
  if (inDefault === 0) {
    assert.equal(await page.$eval('.situation-empty h3', e => e.textContent), 'No hay casos confirmados en los últimos 10 días.', 'A3 con el texto del diseño')
    assert.equal(await page.$eval('.situation-empty p', e => e.textContent), 'Cargá un caso o subí un Excel SISA. Si esperabas ver casos, revisá la semana y la ventana elegidas.')
  }
  await shoot('semana-actual', [['desktop', 1440]])
  checkpoint(`semana por defecto (SE ${defaultSummary.current_epi_week.epi_week}): ${inDefault} casos en ventana, texto de A3 cuando no hay casos`)

  // 2. Invalid dates and an empty range. «Limpiar filtros» restores the default week.
  await page.evaluate(() => {
    const [from, to] = document.querySelectorAll('.situation-dates input[type="date"]')
    const set = (el, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })) }
    set(from, '2026-03-05'); set(to, '2026-03-01')
  })
  await page.waitForFunction(() => document.querySelector('.situation-dates small')?.textContent === 'La fecha Desde no puede ser posterior a Hasta.')
  assert.ok(await page.$eval('.situation-error[role="alert"]', e => e.textContent.includes('Revisá las fechas')), 'aviso de fechas invertidas')
  await page.evaluate(() => {
    const [from, to] = document.querySelectorAll('.situation-dates input[type="date"]')
    const set = (el, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })) }
    set(from, '2026-01-01'); set(to, '2026-01-02')
  })
  await page.waitForFunction(() => document.querySelector('.situation-empty h3')?.textContent === 'No hay casos confirmados en los últimos 10 días.')
  await waitForKpi(0)
  assert.equal(await page.$eval('.situation-kpi-value', e => e.textContent), '0', 'KPI en cero sin casos')
  await clickButton('Limpiar filtros')
  await settled()
  assert.equal(await page.$eval('#situation-week', s => s.value), `${defaultSummary.current_epi_week.epi_year}-${defaultSummary.current_epi_week.epi_week}`)
  assert.equal(await page.$eval('.situation-dates small', e => e.textContent), 'Vacío: se usa la SE elegida.')
  checkpoint('fechas: aviso con «Desde» posterior a «Hasta», rango vacío y «Limpiar filtros» devuelve la SE actual')

  // 3. Week 47 (the fixture week): KPIs and pins equal the API; detail of the first case (A2).
  await openWeek47()
  const s47 = await expectedSummary(period(47))
  await waitForKpi(s47.active_in_window)
  const [kpiActive, kpiWeek, kpiNeighborhoods] = await kpiValues()
  assert.deepEqual([kpiActive, kpiWeek, kpiNeighborhoods], [String(s47.active_in_window), 'SE 47', String(s47.neighborhoods_with_cases)])
  assert.equal(await page.$eval('.situation-kpi:nth-child(3) .situation-muted', e => e.textContent), `de ${s47.neighborhoods_total} barrios de la capa`)
  const cases47 = await expectedCases(period(47))
  const active47 = cases47.items.filter(item => item.in_window)
  await waitForPins(active47.length)
  await mapIdle()
  assert.equal(await page.$eval('.situation-overlay-panel', e => e.hidden), false, 'panel de capas abierto en escritorio')
  assert.equal(await page.evaluate(pinsUnderPanel), 0, 'ningún pin visible queda debajo del panel de capas (1440 px)')
  assert.equal(await pinCountOf('fuera_de_ventana'), 0, 'fuera de ventana oculto por defecto')
  // La SE 47 tiene casos ficticios (la SE actual puede no tenerlos, según la fecha): la insignia va en la línea de migas.
  assert.ok(await page.$$eval('.ui-breadcrumb-line .ui-badge', b => b.some(x => x.textContent === 'Datos ficticios')), 'badge «Datos ficticios» en la línea de migas, con casos ficticios')
  assert.equal(await page.$eval('.situation-weather h2', e => e.textContent), 'Clima · SE 47')
  assert.ok(active47.length >= 5, `el fixture deja casos en la ventana (${active47.length})`)
  assert.deepEqual(await listedCases(), active47.map(item => item.id), 'lista A1 en el orden de la API')
  const first = active47[0]
  await page.evaluate(id => [...document.querySelectorAll('.situation-case-item')].find(b => b.textContent.includes(`Caso #${id} `)).click(), first.id)
  await page.waitForSelector('.situation-facts')
  await settled()
  assert.equal(await selectedCase(), first.id)
  assert.ok((await page.$eval('.situation-facts', e => e.textContent)).includes(first.address), 'dirección del caso')
  const facts = await page.$$eval('.situation-facts > div', nodes => Object.fromEntries(nodes.map(n => [n.querySelector('dt').textContent, n.querySelector('dd').textContent])))
  assert.equal(facts['Confirmación'], `${formatDate(first.confirmed_on)} · SE ${first.epi_week}`)
  assert.equal(facts['Fin de ventana'], `${formatDate(addDays(first.confirmed_on, 10))} (10 días)`)
  assert.equal(facts['Clasificación'], 'Confirmado')
  assert.equal(facts['Coordenadas'], `${first.latitude.toFixed(4)}, ${first.longitude.toFixed(4)}`)
  assert.equal(await pinCountOf('activo'), active47.length, 'pines activos')
  assert.equal(await page.$$eval('path.situation-halo', n => n.length), 1, 'halo sobre el caso seleccionado')
  checkpoint(`SE 47: ${active47.length} casos en ventana iguales a la API; detalle A2 de #${first.id} con fin de ventana y halo`)
  await shoot('caso-seleccionado')

  // 4. Window 12 keeps the selection; the window changes the pins and the detail.
  await clickButton('12', '.situation-window')
  assert.equal(await page.$eval('.situation-window button[aria-pressed="true"]', b => b.textContent), '12')
  await settled()
  const s47w12 = await expectedSummary(period(47, 12))
  await waitForKpi(s47w12.active_in_window)
  const cases47w12 = (await expectedCases(period(47, 12))).items
  await waitForPins(cases47w12.filter(item => item.in_window).length)
  assert.equal(await page.$eval('.situation-detail h2', e => e.textContent), `Caso #${first.id}`, 'la selección se conserva al cambiar la ventana')
  assert.equal((await page.$$eval('.situation-facts > div', nodes => nodes.map(n => n.textContent))).find(t => t.startsWith('Fin de ventana')), `Fin de ventana${formatDate(addDays(first.confirmed_on, 12))} (12 días)`)
  checkpoint(`ventana 12: KPI ${s47w12.active_in_window} y pines iguales a la API; la selección se conserva`)

  // 5. Layers and the neighbourhood filter (API numbers).
  await page.click('.situation-layers label:nth-of-type(3) input')
  await waitForPins((await expectedCases(period(47, 12) + '&include_outside_window=true')).items.length)
  const outsideCount = (await expectedCases(period(47, 12) + '&include_outside_window=true')).items.filter(item => !item.in_window).length
  assert.equal(await pinCountOf('fuera_de_ventana'), outsideCount, 'casos fuera de ventana visibles con el interruptor')
  assert.ok(outsideCount > 0, 'el fixture tiene casos fuera de ventana para probar el estilo')
  // Con un caso seleccionado la lista lateral se reemplaza por el detalle: se cierra, se verifica la sección
  // «Fuera de ventana» y se vuelve a elegir el mismo caso para los pasos siguientes.
  await page.click('button[aria-label="Cerrar detalle"]')
  await page.waitForFunction(() => !document.querySelector('.situation-detail'))
  assert.equal(await page.$$eval('.situation-outside .situation-case-item', nodes => nodes.length), outsideCount, 'fuera de ventana también en la lista lateral')
  await page.evaluate(id => [...document.querySelectorAll('.situation-case-item')].find(b => b.textContent.includes(`Caso #${id} `)).click(), first.id)
  await page.waitForSelector('.situation-facts')
  await page.click('.situation-layers label:nth-of-type(3) input')
  await waitForPins(cases47w12.filter(item => item.in_window).length)
  await page.click('.situation-layers label:nth-of-type(1) input')
  await waitForPins(0)
  await page.click('.situation-layers label:nth-of-type(1) input')
  await waitForPins(cases47w12.filter(item => item.in_window).length)
  const neighborhoods = (await call('/neighborhoods')).body
  const withCases = cases47w12.filter(item => item.in_window && item.neighborhood)
  assert.ok(withCases.length > 0, 'hay casos con barrio en el fixture')
  const target = withCases[0].neighborhood.id
  await selectNeighborhood(target)
  const byNeighborhood = (await expectedCases(period(47, 12) + `&neighborhood_id=${target}`)).items.filter(item => item.in_window)
  await waitForPins(byNeighborhood.length)
  assert.ok(neighborhoods.items.some(item => item.id === target), 'barrio del selector en la API')
  // «Limpiar filtros» vuelve a la SE actual y a la ventana por defecto: los pines son los de esa semana.
  await clickButton('Limpiar filtros')
  await settled()
  await waitForPins(inDefault)
  assert.equal(await page.$eval('.situation-window button[aria-pressed="true"]', b => b.textContent), '10', 'limpiar devuelve la ventana a 10')
  checkpoint('capas: fuera de ventana (punteado), casos y barrios apagables; filtro por barrio igual a la API; limpiar filtros')

  // 5b. Con «Hasta» la SE sale de esa fecha (la referencia del backend): selector fijo, KPI y clima muestran la misma SE.
  const untilDate = '2026-11-10'
  await page.evaluate(value => {
    const to = document.querySelectorAll('.situation-dates input[type="date"]')[1]
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(to, value)
    to.dispatchEvent(new Event('input', { bubbles: true }))
  }, untilDate)
  const byUntil = (await expectedSummary(`confirmed_to=${untilDate}`)).current_epi_week
  assert.ok(byUntil, 'la fecha de «Hasta» cae en el calendario del fixture')
  await page.waitForFunction(key => document.querySelector('#situation-week')?.value === key, {}, `${byUntil.epi_year}-${byUntil.epi_week}`)
  assert.equal(await page.$eval('#situation-week', s => s.disabled), true, 'con «Hasta» el selector queda fijo')
  assert.equal(await page.$eval('#situation-week', s => s.selectedOptions[0].textContent), `SE ${byUntil.epi_week} · ${byUntil.epi_year}`)
  assert.equal(await page.$eval('.situation-kpi:nth-child(2) .situation-kpi-value', e => e.textContent), `SE ${byUntil.epi_week}`, 'KPI con la SE de «Hasta»')
  await page.waitForFunction(week => document.querySelector('.situation-weather h2')?.textContent === `Clima · SE ${week}`, {}, byUntil.epi_week)
  assert.ok((await page.$eval('.situation-field small', e => e.textContent)).startsWith('Según «Hasta»'), 'la ayuda del selector explica la SE de «Hasta»')
  await clickButton('Limpiar filtros')
  await settled()
  assert.equal(await page.$eval('#situation-week', s => s.disabled), false, 'sin «Hasta» el selector vuelve a estar disponible')
  checkpoint(`«Hasta» ${untilDate}: SE ${byUntil.epi_week} en selector, KPI y clima; sin «Hasta» vuelve el selector`)

  // 6. Weather dialog A4 on week 47 (weather from the fixture): validation, Tab trap, Escape, save.
  await openWeek47()
  const weather47 = (await call('/weather/2026/47')).body
  await clickButton('Cargar clima', '.situation-weather')
  await page.waitForSelector('[role="dialog"]')
  assert.equal(await page.$eval('[role="dialog"] h2', e => e.textContent), 'Cargar clima · SE 47 · 2026')
  for (const [kind, width] of [['desktop', 1440], ['mobile', 390]]) {
    await page.setViewport({ width, height: 900 }); await delay(300)
    assert.ok(await noHorizontalScroll(), `modal ${kind}: sin scroll horizontal`)
    await page.screenshot({ path: resolve(output, `situacion-modal-clima-${kind}.private.png`) })
  }
  await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  // Con «Sí» aparece el campo de días: su ayuda es «1 a 7 días si hubo lluvia».
  await page.evaluate(() => document.querySelector('[role="dialog"] input[type="radio"][value="si"]').click())
  assert.equal(await page.$eval('[role="dialog"] small[id$="-rainDays-hint"]', e => e.textContent), '1 a 7 días si hubo lluvia', 'ayuda de días con lluvia')
  assert.equal(await page.$eval('#root', e => e.hasAttribute('inert')), true, 'el fondo queda inerte con el diálogo abierto')
  assert.equal(await page.$eval(await dialogField('Temp. máxima (°C)'), e => e.value), decimal(weather47.temp_max), 'valores previos del clima')
  assert.equal(await page.evaluate(() => document.activeElement?.tagName), 'INPUT', 'el foco entra al diálogo')
  await setInput(await dialogField('Humedad relativa media (%)'), '')
  await clickButton('Guardar clima', '[role="dialog"]')
  await page.waitForSelector('[role="dialog"] .situation-field-error')
  assert.ok(await page.$eval('[role="dialog"] .situation-form-summary', e => e.textContent.includes('Revisá los campos marcados')))
  assert.equal(await page.$eval(await dialogField('Humedad relativa media (%)'), e => e.getAttribute('aria-invalid')), 'true')
  assert.equal(await page.evaluate(() => document.activeElement?.labels?.[0]?.textContent.trim()), 'Humedad relativa media (%)', 'el foco va al primer campo con error')
  for (let press = 0; press < 14; press++) {
    await page.keyboard.press('Tab')
    assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), `Tab ${press + 1} queda dentro del diálogo`)
  }
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('Tab')
  assert.ok(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]'))), 'con el foco en body, Tab vuelve al diálogo')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'))
  assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), 'Cargar clima', 'Escape cierra y devuelve el foco')
  assert.equal(await page.$eval('#root', e => e.hasAttribute('inert')), false, 'al cerrar, el fondo vuelve a ser interactivo')
  checkpoint('clima: validación con error junto al campo, foco atrapado con Tab, Escape cierra y devuelve el foco')

  await clickButton('Cargar clima', '.situation-weather')
  await page.waitForSelector('[role="dialog"]')
  await setInput(await dialogField('Humedad relativa media (%)'), '55')
  await clickButton('Guardar clima', '[role="dialog"]')
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'))
  await page.waitForFunction(() => document.querySelector('.situation-weather-values')?.textContent.includes('55 %'))
  assert.equal((await call('/weather/2026/47')).body.humidity_mean, 55, 'la API guarda la humedad nueva (upsert por SE)')
  checkpoint('clima SE 47: se guarda con upsert y la tarjeta muestra la humedad nueva')

  // 7. A week without weather: empty state, then a new record with a comma decimal.
  await selectWeek('2026-45')
  await settled()
  await page.waitForFunction(() => document.querySelector('.situation-weather')?.textContent.includes('Sin datos de clima para esta SE.'))
  assert.equal(await call('/weather/2026/45').then(r => r.status), 404)
  await clickButton('Cargar clima', '.situation-weather')
  await page.waitForSelector('[role="dialog"]')
  await setInput(await dialogField('Temp. máxima (°C)'), '30,1')
  await setInput(await dialogField('Temp. mínima (°C)'), '18,4')
  await setInput(await dialogField('Humedad relativa media (%)'), '62')
  await setInput(await dialogField('Días con lluvia (opcional)'), '2')
  await clickButton('Guardar clima', '[role="dialog"]')
  await page.waitForFunction(() => !document.querySelector('[role="dialog"]'))
  await page.waitForFunction(() => document.querySelector('.situation-weather-values')?.textContent.includes('30,1° / 18,4°'))
  const weather45 = (await call('/weather/2026/45')).body
  assert.equal(weather45.temp_max, 30.1); assert.equal(weather45.rain_days, 2)
  assert.ok(await page.$eval('.situation-weather', e => e.textContent.includes('Sí · 2 días')))
  checkpoint('clima SE 45: estado vacío, alta con coma decimal y resultado igual a la API')

  // 8. Withdrawal: «Quitar del mapa» with confirmation (PATCH status retirado).
  await openWeek47(first.id)
  await clickButton('12', '.situation-window')
  await settled()
  await waitForPins(cases47w12.filter(item => item.in_window).length)
  const victim = cases47w12.find(item => item.in_window)
  // With a case selected the list is replaced by its detail: close it first to list the cases again.
  await page.click('button[aria-label="Cerrar detalle"]')
  await page.waitForFunction(() => !document.querySelector('.situation-detail'))
  await page.evaluate(id => [...document.querySelectorAll('.situation-case-item')].find(b => b.textContent.includes(`Caso #${id} `)).click(), victim.id)
  await page.waitForSelector('.situation-facts')
  await clickButton('Quitar del mapa', '.situation-detail')
  const question = `¿Quitar el caso #${victim.id} del mapa?`
  assert.ok(await page.$eval('.situation-confirm', (e, text) => e.textContent.includes(text), question), 'pide confirmación')
  await clickButton('Cancelar', '.situation-confirm')
  assert.equal(await page.$('.situation-confirm'), null)
  await clickButton('Quitar del mapa', '.situation-detail')
  await clickButton('Sí, quitar del mapa', '.situation-confirm')
  await page.waitForFunction(() => !document.querySelector('.situation-detail'))
  await settled()
  const afterWithdraw = (await call(`/cases/${victim.id}`)).body
  assert.equal(afterWithdraw.status, 'retirado', 'la API guarda el caso como retirado')
  const remaining = (await expectedCases(period(47, 12))).items.filter(item => item.in_window)
  await waitForPins(remaining.length)
  await waitForKpi((await expectedSummary(period(47, 12))).active_in_window)
  assert.ok(!(await listedCases()).includes(victim.id), 'el caso retirado sale de la lista')
  checkpoint(`quitar del mapa: confirmación, estado retirado en la API y ${remaining.length} casos en ventana tras la baja`)
  await shoot('tras-quitar')

  // 8a. Marca de barrio con clics reales: uno solo, sin recuadro de foco, sin mover el mapa ni tocar los casos.
  const BOUNDARIES = '.situation-map .leaflet-situation-neighborhoods-pane path.leaflet-interactive'
  const PLAIN = '#123a3d|1.5|6 4|#123a3d|0.03', MARKED = '#0b4f4b|4||#0b4f4b|0.15'
  const barrioStyles = () => page.$$eval(BOUNDARIES, nodes => nodes.map(n => ['stroke', 'stroke-width', 'stroke-dasharray', 'fill', 'fill-opacity'].map(a => n.getAttribute(a)).join('|')))
  // Un punto interior de cada barrio al que llega el mouse (sin pines, controles ni panel encima) y uno fuera de todos.
  const mapSpots = () => page.evaluate(selector => {
    const map = document.querySelector('.situation-map'), box = map.getBoundingClientRect()
    const paths = [...document.querySelectorAll(selector)], rects = paths.map(p => p.getBoundingClientRect())
    const barrios = paths.map(() => null)
    let outside = null
    for (let y = box.top + 12; y < box.bottom - 12; y += 6) {
      for (let x = box.left + 12; x < box.right - 12; x += 6) {
        const hit = document.elementFromPoint(x, y)
        const index = paths.indexOf(hit)
        if (index >= 0) {
          const r = rects[index]
          if (x > r.left + 8 && x < r.right - 8 && y > r.top + 8 && y < r.bottom - 8) barrios[index] ??= { index, x, y }
        } else if (!outside && map.contains(hit) && !hit.closest('.leaflet-control, path')
          && rects.every(r => x < r.left - 3 || x > r.right + 3 || y < r.top - 3 || y > r.bottom + 3)) outside = { x, y }
      }
    }
    return { barrios: barrios.filter(Boolean), outside }
  }, BOUNDARIES)
  const focused = () => page.evaluate(() => ({ tag: document.activeElement.tagName, outline: getComputedStyle(document.activeElement).outlineStyle }))
  const clickMap = async spot => { await page.mouse.click(spot.x, spot.y); await delay(250) }
  await page.$eval('.situation-map', e => e.scrollIntoView({ block: 'center' }))
  await mapIdle()
  const spots = await mapSpots()
  assert.ok(spots.barrios.length >= 2 && spots.outside, `hay dos barrios y un punto exterior para tocar: ${JSON.stringify(spots)}`)
  const [one, two] = spots.barrios
  const total = (await barrioStyles()).length
  const marks = index => Array.from({ length: total }, (_, i) => (i === index ? MARKED : PLAIN))
  const view = () => page.evaluate(() => {
    const box = document.querySelector('.situation-map').getBoundingClientRect()
    return [...document.querySelectorAll('.situation-map path.leaflet-interactive')]
      .map(n => { const r = n.getBoundingClientRect(); return [Math.round(r.left - box.left), Math.round(r.top - box.top), Math.round(r.width)] })
  })
  const untouched = { view: await view(), url: page.url(), cases: await listedCases() }
  assert.deepEqual(await barrioStyles(), marks(-1), 'sin marca al abrir')
  await clickMap(one)
  assert.deepEqual(await barrioStyles(), marks(one.index), 'el clic marca sólo ese barrio')
  assert.deepEqual(await focused(), { tag: 'path', outline: 'none' }, 'el barrio con foco no muestra contorno')
  assert.ok(await page.$$eval('.situation-map path.leaflet-interactive', nodes => nodes.every(n => getComputedStyle(n).outlineStyle === 'none' && n.getAttribute('tabindex') === '-1')), 'ningún path con contorno ni como parada de Tab')
  await page.screenshot({ path: resolve(output, 'situacion-barrio-marcado-semana.private.png') })
  await clickMap(two)
  assert.deepEqual(await barrioStyles(), marks(two.index), 'otro barrio reemplaza la marca')
  await clickMap(two)
  assert.deepEqual(await barrioStyles(), marks(-1), 'el mismo barrio quita la marca')
  await clickMap(one)
  await clickMap(spots.outside)
  assert.deepEqual(await barrioStyles(), marks(-1), 'un clic fuera de todo barrio quita la marca')
  assert.deepEqual({ view: await view(), url: page.url(), cases: await listedCases() }, untouched, 'marcar no cambia el encuadre, la URL ni los casos')
  assert.equal(await page.$('.situation-detail'), null)

  await clickMap(one)
  // Un caso dentro de otro barrio: si su clic llegara al mapa, la marca cambiaría.
  const pin = await page.evaluate((selector, marked) => {
    const rects = [...document.querySelectorAll(selector)].map(p => p.getBoundingClientRect())
    for (const node of document.querySelectorAll('.situation-map path.situation-pin')) {
      const r = node.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
      const inside = rects.findIndex(b => x > b.left && x < b.right && y > b.top && y < b.bottom)
      if (inside >= 0 && inside !== marked && document.elementFromPoint(x, y) === node) return { x, y }
    }
    return null
  }, BOUNDARIES, one.index)
  assert.ok(pin, 'hay un caso fuera del barrio marcado')
  await clickMap(pin)
  await page.waitForSelector('.situation-facts')
  assert.deepEqual(await barrioStyles(), marks(one.index), 'tocar un caso conserva la marca')
  assert.deepEqual(await focused(), { tag: 'path', outline: 'none' }, 'el caso tocado no muestra contorno')
  await page.click('button[aria-label="Cerrar detalle"]')
  await page.waitForFunction(() => !document.querySelector('.situation-detail'))

  // Teclado: Tab pasa del mapa al zoom sin detenerse en barrios ni casos, y ambos conservan el foco visible.
  await page.focus('.situation-map')
  for (const control of ['leaflet-control-zoom-in', 'leaflet-control-zoom-out']) {
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement.className), control, `Tab llega a ${control}`)
    assert.notEqual((await focused()).outline, 'none', `foco visible en ${control}`)
  }
  await page.keyboard.down('Shift')
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab')
  await page.keyboard.up('Shift')
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('situation-map')), 'Shift+Tab vuelve al mapa')
  assert.notEqual((await focused()).outline, 'none', 'foco visible en el mapa')

  // Con la capa de barrios apagada, el clic no marca nada.
  await page.$eval('.situation-map', e => e.scrollIntoView({ block: 'center' }))
  await clickMap(spots.outside)
  await page.click('.situation-layers label:nth-of-type(2) input')
  await page.waitForFunction(selector => !document.querySelector(selector), {}, BOUNDARIES)
  await page.$eval('.situation-map', e => e.scrollIntoView({ block: 'center' }))
  await mapIdle()
  await clickMap(one)
  await page.click('.situation-layers label:nth-of-type(2) input')
  await page.waitForSelector(BOUNDARIES)
  assert.deepEqual(await barrioStyles(), marks(-1), 'sin capa de barrios no se marca nada')
  // Al volver a encender la capa, los barrios siguen debajo: el mouse llega a cada pin y un clic abre su detalle.
  await page.$eval('.situation-map', e => e.scrollIntoView({ block: 'center' }))
  await mapIdle()
  const pinHits = await page.$$eval('.situation-map path.situation-pin', nodes => nodes.map(n => {
    const r = n.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
    return { x, y, onPin: document.elementFromPoint(x, y)?.matches('path.situation-pin') === true }
  }))
  assert.ok(pinHits.length > 0 && pinHits.every(hit => hit.onPin), `ningún barrio tapa un caso: ${JSON.stringify(pinHits)}`)
  await clickMap(pinHits[0])
  await page.waitForSelector('.situation-facts')
  assert.deepEqual(await barrioStyles(), marks(-1), 'el clic en el caso no marca un barrio')
  await page.click('button[aria-label="Cerrar detalle"]')
  await page.waitForFunction(() => !document.querySelector('.situation-detail'))
  checkpoint('capa de barrios reencendida: los casos quedan encima y se pueden tocar')
  checkpoint('barrios: un clic marca uno solo y sin recuadro; otro lo reemplaza; el mismo o afuera lo quita; un caso conserva la marca; Tab salta las formas')

  // 8b. Vista del usuario: tras arrastrar el mapa, un cambio de alto de la ventana (p. ej. la barra de direcciones
  // móvil) no reencuadra; sólo el breakpoint de 768 px o nuevos datos/filtros vuelven a encuadrar.
  await mapIdle()
  // Posición de cada pin relativa al mapa (independiente del desplazamiento de la página).
  const pinBoxes = () => page.$$eval('path.situation-pin', nodes => {
    const m = document.querySelector('.situation-map').getBoundingClientRect()
    return nodes.map(n => { const r = n.getBoundingClientRect(); return [Math.round(r.left - m.left), Math.round(r.top - m.top)] })
  })
  const framed = await pinBoxes()
  await page.$eval('.situation-map', e => e.scrollIntoView({ block: 'start' }))
  const mapBox = await page.$eval('.situation-map', e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, h: r.height } })
  const grab = { x: mapBox.x + 60, y: mapBox.y + mapBox.h / 2 }
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(grab.x + step * 15, grab.y - step * 5)
  await page.mouse.up()
  await delay(800); await mapIdle()
  const dragged = await pinBoxes()
  assert.notDeepEqual(dragged, framed, 'el arrastre desplaza el mapa')
  await page.setViewport({ width: 1440, height: 820 }); await delay(400); await mapIdle()
  assert.deepEqual(await pinBoxes(), dragged, 'un cambio de alto de la ventana conserva la vista elegida por el usuario')
  await page.setViewport({ width: 1440, height: 1000 }); await delay(400); await mapIdle()
  assert.deepEqual(await pinBoxes(), dragged, 'volver al alto anterior tampoco reencuadra')
  checkpoint('vista del usuario: tras arrastrar el mapa, cambiar el alto de la ventana no reencuadra')

  // 9. Mobile 390 px: el panel abierto en escritorio se colapsa al cruzar 768 px sin recargar; luego no hay scroll
  // horizontal, objetivos táctiles de 44 px y auditoría de nombres y contraste.
  assert.equal(await page.$eval('.situation-overlay-panel', e => e.hidden), false, 'panel abierto antes de redimensionar')
  await page.setViewport({ width: 390, height: 900 })
  await page.waitForFunction(() => document.querySelector('.situation-overlay-panel')?.hidden === true)
  checkpoint('redimensionar a 390 px sin recargar: el panel de capas se colapsa')
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.situation-kpis')
  await settled()
  await delay(300)
  assert.ok(await noHorizontalScroll(), 'móvil: sin scroll horizontal')
  assert.equal(await page.$eval('.situation-overlay-panel', e => e.hidden), true, 'capas y leyenda cerradas por defecto en 390 px')
  await clickButton('Capas y leyenda', '.situation-overlay')
  assert.equal(await page.$eval('.situation-overlay-panel', e => e.hidden), false, 'el botón despliega capas y leyenda')
  await clickButton('Capas y leyenda', '.situation-overlay')
  const small = await page.$$eval('main button, main a[href], main select, main input, main textarea', nodes => nodes
    .filter(node => node.checkVisibility() && !node.closest('.leaflet-container'))
    .map(node => {
      const box = (node.type === 'radio' || node.type === 'checkbox') ? node.closest('label') : node
      const rect = box.getBoundingClientRect()
      return [node.textContent.trim().slice(0, 30) || node.getAttribute('aria-label') || node.type || node.tagName, Math.round(rect.width), Math.round(rect.height)]
    })
    .filter(([, w, h]) => w < 44 || h < 44))
  assert.deepEqual(small, [], `áreas táctiles de 44 px: ${JSON.stringify(small)}`)
  await shoot('movil-390', [['mobile', 390]])
  const mobileAudit = await auditAccessibility(page, 'main')
  assert.deepEqual(mobileAudit.unnamed, [], 'controles con nombre (390)')
  assert.deepEqual(mobileAudit.lowContrast, [], 'contraste AA (390)')
  await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  const desktopAudit = await auditAccessibility(page, 'main')
  assert.deepEqual(desktopAudit.unnamed, [], 'controles con nombre (1440)')
  assert.deepEqual(desktopAudit.lowContrast, [], 'contraste AA (1440)')
  checkpoint('móvil 390 px: sin scroll horizontal, objetivos de 44 px y auditoría de nombres y contraste en 390 y 1440 px')

  assert.deepEqual(errors, [], 'sin errores de consola ni de página')
  assert.deepEqual([...new Set(external)], [], 'sin peticiones externas')
  const receipt = { status: 'passed', label, source: 'generated_fictional_only', sqlite: true, postgis: false, checks, browser_errors: errors }
  await writeFile(resolve(output, 'receipt.private.json'), JSON.stringify(receipt, null, 2))
  console.log(JSON.stringify(receipt, null, 2))
} finally {
  await browser?.close()
  fixture.stdin.end('stop\n')
  const stopped = await Promise.race([closed.then(() => true), delay(5000).then(() => false)])
  if (!stopped) fixture.kill()
  await vite?.stop().catch(error => { console.error('Owned Vite cleanup:', error.message) })
}
