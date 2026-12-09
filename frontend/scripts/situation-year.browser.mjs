// Administración v2 · Situación actual: año completo y semanas históricas, recorrido en navegador.
// Same environment as test:situation:browser: Vite (5175) + the disposable SQLite API of
// backend/tests/situation_browser_fixture.py with `--history` (1.200 fictitious cases of 2024, SE 5–20; no .env,
// no PostgreSQL, no Docker, no street tiles). Expected numbers come from the fixture and from the same API.
// The failures of /weeks and of the year, and «today outside the calendar», are simulated by answering those
// requests from the interception.
// Screenshots (private, ignored by Git): data/interim/situacion_actual/capturas/<label>/
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { auditAccessibility, tabReaches } from './browser-a11y.mjs'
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
const fixture = spawn(resolve(root, 'backend/.venv/Scripts/python.exe'), ['-B', 'backend/tests/situation_browser_fixture.py', '--history'], { cwd: root, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
const closed = new Promise(done => fixture.once('exit', done))
let serverError = ''
fixture.stderr.on('data', chunk => { serverError += chunk.toString() })
let browser, vite
const errors = [], external = [], checks = [], requested = []
const simulate = { weeksFail: false, yearFail: false, noCurrentWeek: false }
const checkpoint = text => { checks.push(text); console.log(`✔ ${text}`) }
const thousands = value => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const casesText = count => `${thousands(count)} ${count === 1 ? 'caso' : 'casos'}`

try {
  const ready = await new Promise((done, reject) => {
    let buffer = ''
    const timer = setTimeout(() => reject(new Error('Disposable API did not start')), 60000)
    fixture.once('exit', () => reject(new Error(`Disposable API exited: ${serverError}`)))
    fixture.stdout.on('data', chunk => { buffer += chunk.toString(); if (buffer.includes('\n')) { clearTimeout(timer); done(JSON.parse(buffer.split('\n')[0])) } })
  })
  assert.equal(ready.postgis, false)
  const history = ready.history
  assert.equal(history.total, 1200)
  assert.deepEqual(Object.keys(history.weeks).map(Number), Array.from({ length: 16 }, (_, i) => i + 5), 'la fixture usa las SE 5 a 20')
  const api = `http://127.0.0.1:${ready.port}`
  vite = spawnOwned(process.execPath, ['frontend/node_modules/vite/bin/vite.js', 'frontend', '--host', '127.0.0.1', '--port', '5175', '--strictPort'], { cwd: root, env: { ...env, VITE_API_URL: 'http://localhost:8000' } })
  for (let attempt = 0; attempt < 100; attempt++) { try { if ((await fetch(origin)).ok) break } catch { /* owned Vite starting */ } await delay(100) }

  const output = await newRunDirectory(outputBase, label)
  browser = await puppeteer.launch({ headless: true })
  const page = await browser.newPage(); page.setDefaultTimeout(15000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()) })
  await page.setRequestInterception(true)
  const cors = { 'access-control-allow-origin': origin }
  const unavailable = request => request.respond({ status: 503, headers: cors, contentType: 'application/json', body: JSON.stringify({ detail: 'Servicio ficticio caído' }) })
  page.on('request', async request => {
    const url = new URL(request.url())
    try {
      if (!['http:', 'https:'].includes(url.protocol)) return request.continue()
      if (url.port === '8000' && url.pathname.startsWith('/api/v1/')) {
        const path = url.pathname.replace('/api/v1/admin/situation', '')
        if (request.method() === 'GET') {
          requested.push(path + url.search)
          if (simulate.weeksFail && path === '/weeks') return unavailable(request)
          if (simulate.yearFail && path.startsWith('/years/')) return unavailable(request)
          if (simulate.noCurrentWeek && path === '/summary' && !url.search) {
            const response = await fetch(api + url.pathname, { headers: { Authorization: request.headers().authorization } })
            const body = { ...await response.json(), current_epi_week: null, calendar_limit: { verified_until: '2027-01-02', version: 'ar-snvs-2020-2026-v1' } }
            return request.respond({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(body) })
          }
        }
        return proxyRequest(request, api + url.pathname + url.search)
      }
      if (url.hostname === '127.0.0.1' && url.port === '5175') return request.continue()
      external.push(url.origin)
      return request.abort()
    } catch (error) { if (!request.isInterceptResolutionHandled()) await request.abort().catch(() => {}); errors.push(error.message) }
  })

  let token = ''
  const call = async path => (await fetch(`${api}/api/v1/admin/situation${path}`, { headers: { Authorization: `Bearer ${token}` } })).json()

  const settled = () => page.waitForFunction(() => document.querySelector('#situation-week')?.options.length > 0
    && !document.querySelector('.situation-map-card[aria-busy="true"]')
    && ![...document.querySelectorAll('[role="status"]')].some(e => /^Cargando/.test(e.textContent))
    && ![...document.querySelectorAll('.situation-kpi-value')].some(e => e.textContent === '…'))
  const text = selector => page.$eval(selector, e => e.textContent)
  const value = selector => page.$eval(selector, e => e.value)
  const disabled = selector => page.$eval(selector, e => e.disabled)
  const options = selector => page.$$eval(`${selector} option`, nodes => nodes.map(n => n.textContent))
  const kpis = () => page.$$eval('.situation-kpi', nodes => nodes.map(n => [n.querySelector('.situation-kpi-label').textContent, n.querySelector('.situation-kpi-value').textContent]))
  const waitMapCount = count => page.waitForFunction(t => document.querySelector('.situation-map-count')?.textContent === t, {}, `${casesText(count)} en el mapa`)
  const summaryRows = () => page.$$eval('.situation-weeks .situation-case-item', nodes => nodes.map(n => [
    n.querySelector('.situation-case-title').textContent, n.querySelector('.situation-case-meta').textContent, n.querySelector('.situation-case-badges').textContent]))
  const clickButton = (label, scope = 'main') => page.evaluate((label, scope) => {
    const button = [...document.querySelectorAll(`${scope} button`)].find(b => b.textContent.trim() === label && !b.disabled && b.checkVisibility())
    if (!button) throw new Error(`Botón visible no encontrado: ${label}`)
    button.click()
  }, label, scope)
  const setDate = (index, date) => page.evaluate((index, date) => {
    const input = document.querySelectorAll('.situation-dates input[type="date"]')[index]
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, date)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, index, date)
  const selectNeighborhood = id => page.evaluate(id => {
    const selects = document.querySelectorAll('.situation-filters select')
    const select = selects[selects.length - 1]
    select.value = id
    select.dispatchEvent(new Event('change', { bubbles: true }))
  }, String(id))
  const noHorizontalScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
  const mapIdle = async () => { await page.waitForFunction(() => !document.querySelector('.leaflet-zoom-anim, .leaflet-pan-anim')); await delay(400) }
  const yearCanvas = '.leaflet-situation-year-points-pane canvas'
  // Recorre el mapa con el mouse hasta que el canvas marca un punto bajo el cursor, y lo toca.
  const clickCanvasPoint = async (skip = () => false) => {
    await page.$eval('.situation-map', e => e.scrollIntoView({ block: 'center' }))
    await mapIdle()
    const box = await page.$eval('.situation-map', e => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })
    for (let y = box.y + box.h * 0.25; y < box.y + box.h * 0.8; y += 9) {
      for (let x = box.x + box.w * 0.2; x < box.x + box.w * 0.6; x += 9) {
        if (skip(x, y)) continue
        await page.mouse.move(x, y); await delay(40)
        if (await page.$eval(yearCanvas, e => e.classList.contains('leaflet-interactive'))) {
          const tooltip = await page.$eval('.leaflet-tooltip', e => e.textContent)
          await page.mouse.click(x, y)
          return { x, y, tooltip }
        }
      }
    }
    throw new Error('No se encontró ningún punto del canvas bajo el cursor')
  }
  const expectedYearOptions = weeks => [`Todas las semanas · ${casesText(Object.values(weeks).reduce((a, b) => a + b, 0))}`,
    ...Object.keys(weeks).map(Number).sort((a, b) => b - a).map(week => `SE ${week} · ${casesText(weeks[week])}`)]

  // La tarjeta de filtros no pasa de 260 px a 1440 px y la opción elegida de la semana se lee completa (también con
  // cinco cifras). En un select scrollWidth no sirve: se mide el texto con la fuente calculada contra el ancho útil.
  const SELECT_ARROW = 24
  const LONGEST_OPTION = 'Todas las semanas · 12.345 casos'
  const assertFilters = async view => {
    for (const width of [1440, 1280, 1024, 375]) {
      await page.setViewport({ width, height: 900 }); await delay(300)
      const measured = await page.$eval('#situation-week', (select, longest) => {
        const style = getComputedStyle(select)
        const context = document.createElement('canvas').getContext('2d')
        context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
        return {
          selected: context.measureText(select.selectedOptions[0].textContent).width,
          longest: context.measureText(longest).width,
          usable: select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
          card: select.closest('.situation-filters').getBoundingClientRect().height,
        }
      }, LONGEST_OPTION)
      const usable = measured.usable - SELECT_ARROW
      assert.ok(measured.selected <= usable, `${view} ${width} px: la opción elegida entra (${Math.round(measured.selected)} de ${Math.round(usable)} px)`)
      assert.ok(measured.longest <= usable, `${view} ${width} px: entra «${LONGEST_OPTION}» (${Math.round(measured.longest)} de ${Math.round(usable)} px)`)
      if (width === 1440) assert.ok(measured.card <= 260, `${view} 1440 px: filtros de hasta 260 px de alto (${Math.round(measured.card)})`)
      assert.ok(await noHorizontalScroll(), `${view} ${width} px: sin scroll horizontal`)
      await (await page.$('.situation-filters')).screenshot({ path: resolve(output, `situacion-filtros-${view}-${width}.private.png`) })
    }
    await page.setViewport({ width: 1440, height: 1000 }); await delay(300)
  }

  await page.setViewport({ width: 1440, height: 1000 })

  // 1. ?anio=2024 abre el año completo (con el ingreso de por medio).
  await page.goto(`${origin}/admin/situacion?anio=2024`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.admin-login')
  await page.type('.admin-login input[type="email"]', ADMIN_EMAIL)
  await page.type('.admin-login input[type="password"]', ADMIN_PASSWORD)
  await page.click('.admin-login button')
  await page.waitForSelector('.situation-kpis')
  await waitMapCount(1200)
  await settled()
  token = await page.evaluate(() => sessionStorage.getItem('sigard_admin_token'))
  const current = (await call('/summary')).current_epi_week
  assert.ok(current, 'la fecha del equipo cae dentro del calendario validado')
  assert.equal(await value('#situation-year'), '2024')
  assert.equal(await value('#situation-week'), 'todas')
  assert.deepEqual(await options('#situation-week'), expectedYearOptions(history.weeks), '16 semanas con sus cantidades, de la más reciente a la más antigua')
  assert.deepEqual(await options('#situation-year'), [...new Set([current.epi_year, ...(await call('/weeks')).items.map(w => w.epi_year)])].sort((a, b) => b - a).map(String))
  const yearData = await call('/years/2024/cases')
  const barrios = new Set(yearData.items.map(item => item.neighborhood?.id).filter(Boolean)).size
  assert.deepEqual((await kpis()).slice(0, 3), [['Casos del año', '1.200'], ['Semanas con casos', '16'], ['Barrios con casos', String(barrios)]])
  assert.equal((await kpis())[3][0], 'Última carga')
  assert.ok(await page.$$eval('.ui-badge', b => b.some(x => x.textContent === 'Datos ficticios')))
  assert.deepEqual(await page.$$eval('.situation-dates input, .situation-window button', nodes => nodes.map(n => n.disabled)), Array(7).fill(true), 'fechas y ventana deshabilitadas')
  assert.deepEqual(await page.$$eval('.situation-dates small, .situation-window small', nodes => nodes.map(n => n.textContent)), Array(2).fill('Se aplica al elegir una semana'))
  assert.ok((await text('.situation-weather')).includes('Elegí una semana para ver su clima'))
  assert.equal(await page.$('.situation-weather button'), null, 'sin botón de carga de clima')
  assert.equal(await page.$$eval('.situation-switch', nodes => nodes.length), 2, 'sin el interruptor «Fuera de ventana»')
  assert.ok((await text('.situation-legend')).includes('Caso confirmado del año'))
  assert.ok(!(await text('.situation-legend')).includes('ventana'))
  assert.ok(await page.$(yearCanvas), 'puntos en canvas')
  assert.equal(await page.$$eval('path.situation-pin', n => n.length), 0, 'sin un pin SVG por caso')
  const rows = await summaryRows()
  assert.equal(rows.length, 16)
  assert.deepEqual(rows.map(([week, , count]) => [week, count]), Array.from({ length: 16 }, (_, i) => [`SE ${20 - i}`, casesText(history.weeks[20 - i])]))
  assert.equal(rows.at(-1)[1], '28/01 – 03/02/2024', 'rango de fechas de la SE 5')
  assert.deepEqual(requested.filter(path => /^\/(cases\?|summary\?|weather\/)/.test(path)), [], 'en año completo no se piden casos del período, resumen ni clima')
  await page.screenshot({ path: resolve(output, 'situacion-anio-desktop.private.png') })
  await (await page.$('.situation-map-card')).screenshot({ path: resolve(output, 'situacion-anio-mapa.private.png') })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.situation-kpis')
  await waitMapCount(1200)
  assert.equal(await value('#situation-year'), '2024')
  checkpoint('?anio=2024 al abrir y al recargar: 1.200 casos, 16 semanas con cantidades, indicadores, filtros y panel del año')
  await settled()
  await assertFilters('anual')
  checkpoint('filtros en la vista anual: alto a 1440 px y opción completa a 1440, 1280, 1024 y 375 px')

  // 2. Tocar un punto del canvas abre su detalle, sin textos de ventana; elegir no rearma los puntos ni mueve el mapa.
  await settled()
  await mapIdle()
  await page.$eval(yearCanvas, e => { e.dataset.marca = 'original' })
  // Vista del mapa: posición y tamaño de los barrios dibujados respecto del contenedor.
  const mapView = () => page.$$eval('.leaflet-situation-neighborhoods-pane path', nodes => {
    const m = document.querySelector('.situation-map').getBoundingClientRect()
    return JSON.stringify(nodes.map(n => { const r = n.getBoundingClientRect(); return [Math.round(r.left - m.left), Math.round(r.top - m.top), Math.round(r.width)] }))
  })
  const framed = await mapView()
  const first = await clickCanvasPoint()
  assert.match(first.tooltip, /^Caso #\d+ · .*Caso confirmado del año$|^Caso #\d+ · Caso confirmado del año$/)
  await page.waitForSelector('.situation-facts')
  const selected = Number((await text('.situation-detail h2')).replace('Caso #', ''))
  assert.ok(yearData.items.some(item => item.id === selected), 'el caso elegido es de 2024')
  assert.ok(!(await text('.situation-detail')).includes('ventana'), 'detalle sin textos de ventana')
  assert.ok(!(await text('.situation-detail')).includes('Fin de ventana'))
  assert.equal(await page.$$eval('path.situation-pin', n => n.length), 1, 'pin del caso elegido')
  assert.equal(await page.$$eval('path.situation-halo', n => n.length), 1, 'halo del caso elegido')
  assert.equal(await page.$eval(yearCanvas, e => e.dataset.marca), 'original', 'elegir no rearma el grupo de puntos')
  assert.equal(await mapView(), framed, 'elegir no reencuadra el mapa')
  // Con un caso elegido, los demás puntos se siguen pudiendo tocar.
  await clickCanvasPoint((x, y) => Math.hypot(x - first.x, y - first.y) < 60)
  await page.waitForFunction(id => document.querySelector('.situation-detail h2')?.textContent !== `Caso #${id}`, {}, selected)
  await page.waitForSelector('.situation-facts')
  checkpoint('canvas: tocar un punto abre su detalle sin ventana, con halo; no se rearman los puntos ni se reencuadra')

  // 2b. Marca de barrio en el año completo: el canvas cubre los polígonos, así que el clic llega por el mapa.
  const BOUNDARIES = '.situation-map .leaflet-situation-neighborhoods-pane path.leaflet-interactive'
  const PLAIN = '#123a3d|1.5|6 4|#123a3d|0.03', MARKED = '#0b4f4b|4||#0b4f4b|0.15'
  const barrioStyles = () => page.$$eval(BOUNDARIES, nodes => nodes.map(n => ['stroke', 'stroke-width', 'stroke-dasharray', 'fill', 'fill-opacity'].map(a => n.getAttribute(a)).join('|')))
  const total = (await barrioStyles()).length
  const marks = index => Array.from({ length: total }, (_, i) => (i === index ? MARKED : PLAIN))
  const barrioRects = () => page.$$eval(BOUNDARIES, nodes => nodes.map(n => { const r = n.getBoundingClientRect(); return { left: r.left + 8, right: r.right - 8, top: r.top + 8, bottom: r.bottom - 8 } }))
  const inside = (r, x, y) => x > r.left && x < r.right && y > r.top && y < r.bottom
  // Un lugar del mapa sin punto bajo el cursor, dentro del barrio `index` o (con -1) fuera de todos.
  const emptySpot = async index => {
    const candidates = await page.evaluate((selector, index) => {
      const map = document.querySelector('.situation-map'), box = map.getBoundingClientRect()
      const rects = [...document.querySelectorAll(selector)].map(p => p.getBoundingClientRect())
      const found = []
      for (let y = box.top + 12; y < box.bottom - 12; y += 7) {
        for (let x = box.left + 12; x < box.right - 12; x += 7) {
          const hit = document.elementFromPoint(x, y)
          if (!map.contains(hit) || hit.closest('.leaflet-control, path')) continue
          const r = rects[index]
          const wanted = index < 0
            ? rects.every(b => x < b.left - 3 || x > b.right + 3 || y < b.top - 3 || y > b.bottom + 3)
            : x > r.left + 8 && x < r.right - 8 && y > r.top + 8 && y < r.bottom - 8
          if (wanted) found.push({ x, y })
        }
      }
      return found
    }, BOUNDARIES, index)
    for (const spot of candidates) {
      await page.mouse.move(spot.x, spot.y); await delay(60)
      if (!await page.$eval(yearCanvas, e => e.classList.contains('leaflet-interactive'))) return spot
    }
    return null
  }
  const clickMap = async spot => { await page.mouse.click(spot.x, spot.y); await delay(250) }
  const focused = () => page.evaluate(() => ({ tag: document.activeElement.tagName, outline: getComputedStyle(document.activeElement).outlineStyle }))
  await page.$eval('.situation-map', e => e.scrollIntoView({ block: 'center' }))
  await mapIdle()
  const spots = []
  for (let index = 0; index < total && spots.length < 2; index++) {
    const spot = await emptySpot(index)
    if (spot) spots.push({ ...spot, index })
  }
  const outside = await emptySpot(-1)
  assert.ok(spots.length === 2 && outside, 'hay dos barrios y un punto exterior sin casos debajo')
  const [one, two] = spots
  const unmarked = { view: await mapView(), url: page.url(), detail: await text('.situation-detail h2') }
  await clickMap(one)
  assert.deepEqual(await barrioStyles(), marks(one.index), 'año: el clic marca sólo ese barrio')
  assert.equal((await focused()).outline, 'none', 'año: el elemento con foco no muestra contorno')
  await page.screenshot({ path: resolve(output, 'situacion-barrio-marcado-anio.private.png') })
  await clickMap(two)
  assert.deepEqual(await barrioStyles(), marks(two.index), 'año: otro barrio reemplaza la marca')
  await clickMap(two)
  assert.deepEqual(await barrioStyles(), marks(-1), 'año: el mismo barrio quita la marca')
  await clickMap(one)
  await clickMap(outside)
  assert.deepEqual(await barrioStyles(), marks(-1), 'año: un clic afuera quita la marca')
  assert.deepEqual({ view: await mapView(), url: page.url(), detail: await text('.situation-detail h2') }, unmarked, 'año: marcar no cambia el encuadre, la URL ni el caso elegido')
  assert.equal(await page.$eval(yearCanvas, e => e.dataset.marca), 'original', 'marcar no rearma los puntos')

  // Un punto del canvas en otro barrio abre su detalle y conserva la marca; el pin elegido tampoco muestra recuadro.
  await clickMap(one)
  await page.click('button[aria-label="Cerrar detalle"]')
  await page.waitForFunction(() => !document.querySelector('.situation-detail'))
  const others = (await barrioRects()).filter((_, index) => index !== one.index)
  await clickCanvasPoint((x, y) => !others.some(r => inside(r, x, y)))
  await page.waitForSelector('.situation-facts')
  assert.deepEqual(await barrioStyles(), marks(one.index), 'año: tocar un punto conserva la marca')
  await page.$eval('.situation-map', e => e.scrollIntoView({ block: 'center' }))
  await mapIdle()
  const pin = await page.$eval('.situation-map path.situation-pin', n => { const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
  await clickMap(pin)
  assert.deepEqual(await focused(), { tag: 'path', outline: 'none' }, 'año: el pin elegido no muestra contorno')
  assert.deepEqual(await barrioStyles(), marks(one.index), 'año: tocar el pin elegido conserva la marca')
  assert.ok(await page.$$eval('.situation-map path.leaflet-interactive', nodes => nodes.every(n => getComputedStyle(n).outlineStyle === 'none' && n.getAttribute('tabindex') === '-1')), 'año: ningún path con contorno ni como parada de Tab')
  await page.focus('.situation-map')
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.className), 'leaflet-control-zoom-in', 'año: Tab salta las formas y llega al zoom')
  assert.notEqual((await focused()).outline, 'none', 'año: foco visible en el zoom')
  await page.keyboard.down('Shift'); await page.keyboard.press('Tab'); await page.keyboard.up('Shift')
  assert.ok(await page.evaluate(() => document.activeElement.classList.contains('situation-map')), 'año: Shift+Tab vuelve al mapa')
  assert.notEqual((await focused()).outline, 'none', 'año: con el teclado el mapa conserva su foco visible')
  checkpoint('año completo: marca de un solo barrio sobre el canvas, sin recuadro; el punto y el pin conservan la marca')

  // 3. Quitar un caso desde la vista anual recarga el año, las semanas y los indicadores.
  const victim = Number((await text('.situation-detail h2')).replace('Caso #', ''))
  const victimWeek = yearData.items.find(item => item.id === victim).epi_week
  await clickButton('Quitar del mapa', '.situation-detail')
  assert.ok(!(await text('.situation-confirm')).includes('ventana'), 'la confirmación no menciona la ventana')
  await clickButton('Sí, quitar del mapa', '.situation-confirm')
  await page.waitForFunction(() => !document.querySelector('.situation-detail'))
  await waitMapCount(1199)
  const weeksAfter = { ...history.weeks, [victimWeek]: history.weeks[victimWeek] - 1 }
  await page.waitForFunction(() => document.querySelector('#situation-week option').textContent === 'Todas las semanas · 1.199 casos')
  assert.deepEqual(await options('#situation-week'), expectedYearOptions(weeksAfter))
  assert.deepEqual((await kpis())[0], ['Casos del año', '1.199'])
  assert.equal((await call(`/cases/${victim}`)).status, 'retirado')
  checkpoint(`quitar del mapa en el año: caso #${victim} retirado; mapa, indicadores y semanas pasan a 1.199`)

  // 4. Barrio filtra el mapa y el resumen por semana; los indicadores siguen siendo de toda la ciudad.
  const items = (await call('/years/2024/cases')).items
  const target = items.find(item => item.neighborhood).neighborhood
  const inTarget = items.filter(item => item.neighborhood?.id === target.id)
  const before = await mapView()
  await selectNeighborhood(target.id)
  await waitMapCount(inTarget.length)
  await mapIdle()
  assert.notEqual(await mapView(), before, 'cambiar el barrio reencuadra')
  assert.equal((await summaryRows()).reduce((sum, row) => sum + Number(row[2].replace(/\D/g, '')), 0), inTarget.length)
  assert.deepEqual((await kpis())[0], ['Casos del año', '1.199'])
  await selectNeighborhood('')
  await waitMapCount(1199)
  checkpoint(`barrio «${target.name}»: ${inTarget.length} casos en mapa y resumen; indicadores sin cambios`)

  // 5. Elegir una semana en el resumen (con teclado) o en el selector abre la misma vista, con ventana y clima.
  await page.evaluate(() => [...document.querySelectorAll('.situation-weeks .situation-case-item')].find(b => b.textContent.startsWith('SE 12')).focus())
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => document.querySelector('.situation-weather h2')?.textContent === 'Clima · SE 12')
  await settled()
  assert.equal(await value('#situation-week'), '2024-12')
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'situation-week', 'el foco pasa al selector de semana')
  const week12 = (await call('/cases?epi_year=2024&epi_week=12&window_days=10')).items.filter(item => item.in_window)
  await page.waitForFunction(n => document.querySelectorAll('path.situation-pin').length === n, {}, week12.length)
  assert.equal(await text('.situation-cases h2'), `Casos en la ventana (${week12.length})`)
  assert.equal(await page.$(yearCanvas), null, 'al salir del año se quita el canvas')
  assert.equal(await page.$('.leaflet-situation-year-selected-pane'), null, 'y el pane del caso elegido')
  assert.equal(await page.$('.situation-map-count'), null)
  assert.equal(await page.$$eval('.situation-switch', nodes => nodes.length), 3)
  assert.ok(await page.$('.situation-weather button'), 'con semana se puede cargar el clima')
  assert.equal(await disabled('.situation-window button'), false)
  const bySummary = [await kpis(), await text('.situation-cases h2')]
  await page.select('#situation-week', 'todas')
  await waitMapCount(1199)
  await page.select('#situation-week', '2024-12')
  await page.waitForFunction(() => document.querySelector('.situation-weather h2')?.textContent === 'Clima · SE 12')
  await settled()
  assert.deepEqual([await kpis(), await text('.situation-cases h2')], bySummary, 'misma vista desde el selector')
  await assertFilters('semanal')
  checkpoint('filtros en la vista semanal: alto a 1440 px y opción completa en los cuatro anchos')
  checkpoint(`SE 12 de 2024 desde el resumen (teclado) y desde el selector: ${week12.length} casos en ventana y clima`)

  // 6. «Hasta» fija los dos selectores; elegir un año borra las fechas; «Limpiar filtros» vuelve a la SE actual.
  await setDate(1, '2024-03-20')
  await page.waitForFunction(() => document.querySelector('#situation-week')?.value === '2024-12')
  await settled()
  assert.deepEqual([await disabled('#situation-year'), await disabled('#situation-week'), await value('#situation-year')], [true, true, '2024'])
  await clickButton('Limpiar filtros')
  await settled()
  assert.deepEqual([await value('#situation-year'), await value('#situation-week')], [String(current.epi_year), `${current.epi_year}-${current.epi_week}`])
  await setDate(0, '2024-01-01')
  await settled()
  await page.select('#situation-year', '2024')
  await waitMapCount(1199)
  assert.deepEqual(await page.$$eval('.situation-dates input', nodes => nodes.map(n => n.value)), ['', ''], 'al entrar al año se borran «Desde» y «Hasta»')
  await clickButton('Limpiar filtros')
  await settled()
  assert.equal(await value('#situation-week'), `${current.epi_year}-${current.epi_week}`)
  checkpoint('«Hasta» fija año y semana; elegir un año borra las fechas; «Limpiar filtros» vuelve a la SE actual')

  // 7. Valores inválidos de ?anio abren la SE actual; un año válido sin casos lo dice.
  for (const anio of ['2019', 'abc']) {
    await page.goto(`${origin}/admin/situacion?anio=${anio}`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.situation-kpis')
    await settled()
    assert.equal(await value('#situation-week'), `${current.epi_year}-${current.epi_week}`, `anio=${anio}`)
  }
  await page.goto(`${origin}/admin/situacion?anio=2022`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.situation-weeks .situation-empty h3')
  assert.equal(await text('.situation-weeks .situation-empty h3'), 'No hay casos confirmados en 2022.')
  await waitMapCount(0)
  const emptyBarrio = (await call('/neighborhoods')).items[0].id
  await page.waitForFunction(id => [...document.querySelectorAll('.situation-filters option')].some(o => o.value === id), {}, String(emptyBarrio))
  await selectNeighborhood(emptyBarrio)
  await page.waitForFunction(() => document.querySelector('.situation-weeks .situation-empty h3')?.textContent === 'No hay casos confirmados en 2022 en este barrio.')
  await selectNeighborhood('')
  await page.waitForFunction(() => document.querySelector('.situation-weeks .situation-empty h3')?.textContent === 'No hay casos confirmados en 2022.')
  checkpoint('?anio=2019 y ?anio=abc abren la SE actual; ?anio=2022 (sin casos) muestra el estado vacío, con y sin barrio')

  // 8. Si falla /weeks quedan la SE actual y la elegida, con aviso y «Reintentar».
  simulate.weeksFail = true
  await page.goto(`${origin}/admin/situacion?se=${current.epi_year}-3`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => document.querySelector('.situation-error[role="alert"]')?.textContent.includes('No pudimos cargar las semanas con casos'))
  await settled()
  assert.deepEqual(await options('#situation-week'), ['Todas las semanas', `SE ${current.epi_week}`, 'SE 3'])
  simulate.weeksFail = false
  await clickButton('Reintentar', '.situation-error[role="alert"]')
  await page.waitForFunction(() => !document.querySelector('.situation-error[role="alert"]') && document.querySelector('#situation-week option').textContent.includes('·'))
  assert.ok((await options('#situation-week')).includes('SE 3 · 0 casos'))
  checkpoint('fallo de /weeks: quedan la SE actual y la elegida, con aviso; «Reintentar» recupera las cantidades')

  // 9. Si falla el año, error con «Reintentar».
  simulate.yearFail = true
  await page.select('#situation-year', '2024')
  await page.waitForFunction(() => document.querySelector('.situation-error[role="alert"]')?.textContent.includes('No pudimos cargar los casos de 2024'))
  simulate.yearFail = false
  await clickButton('Reintentar', '.situation-error[role="alert"]')
  await waitMapCount(1199)
  assert.equal(await page.$('.situation-error[role="alert"]'), null)
  checkpoint('fallo del año: aviso con «Reintentar», que carga los casos')

  // 10. Con la fecha de hoy fuera del calendario (resumen inicial simulado) se puede elegir un año con casos.
  simulate.noCurrentWeek = true
  await page.goto(`${origin}/admin/situacion`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.situation-kpis')
  await settled()
  await page.waitForFunction(() => [...document.querySelectorAll('#situation-year option')].some(o => o.value === '2024'))
  assert.equal(await value('#situation-year'), '')
  assert.equal(await page.$eval('#situation-year', s => s.selectedOptions[0].textContent), 'Elegí un año')
  assert.equal(await disabled('#situation-year'), false)
  assert.ok(await page.$('.situation-cases h2'), 'sigue mostrando casos por fecha')
  await page.select('#situation-year', '2024')
  await waitMapCount(1199)
  await page.select('#situation-week', '2024-12')
  await page.waitForFunction(() => document.querySelector('.situation-weather h2')?.textContent === 'Clima · SE 12')
  simulate.noCurrentWeek = false
  checkpoint('fecha actual fuera del calendario: «Elegí un año», casos por fecha y después año y semana elegibles')

  // 11. Teclado, foco visible, 375 px sin desborde, controles de 44 px y auditoría.
  await page.goto(`${origin}/admin/situacion?anio=2024`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.situation-kpis')
  await waitMapCount(1199)
  await settled()
  for (const id of ['situation-year', 'situation-week']) {
    assert.ok(await tabReaches(page, `#${id}`), `Tab llega a #${id}`)
    assert.notEqual(await page.$eval(`#${id}`, e => getComputedStyle(e).outlineStyle), 'none', `foco visible en #${id}`)
    assert.ok(await page.$eval(`#${id}`, e => e.labels.length === 1), `#${id} tiene etiqueta`)
  }
  for (const width of [375, 1440]) {
    await page.setViewport({ width, height: 900 }); await delay(400)
    if (width === 375) await page.waitForFunction(() => document.querySelector('.situation-overlay-panel')?.hidden === true)
    assert.ok(await noHorizontalScroll(), `${width} px: sin scroll horizontal`)
    if (width === 375) {
      const small = await page.$$eval('main button, main a[href], main select, main input', nodes => nodes
        .filter(node => node.checkVisibility() && !node.closest('.leaflet-container'))
        .map(node => { const box = ['radio', 'checkbox'].includes(node.type) ? node.closest('label') : node; const r = box.getBoundingClientRect(); return [node.textContent.trim().slice(0, 30) || node.type, Math.round(r.width), Math.round(r.height)] })
        .filter(([, w, h]) => w < 44 || h < 44))
      assert.deepEqual(small, [], `áreas táctiles de 44 px: ${JSON.stringify(small)}`)
    }
    const audit = await auditAccessibility(page, 'main')
    assert.deepEqual(audit.unnamed, [], `controles con nombre (${width})`)
    assert.deepEqual(audit.lowContrast, [], `contraste AA (${width})`)
    await page.screenshot({ path: resolve(output, `situacion-anio-${width}.private.png`), fullPage: width === 375 })
  }
  checkpoint('teclado y foco en los selectores; 375 px sin desborde y con controles de 44 px; auditoría en 375 y 1440 px')

  // 12. Listas del panel con barra propia (año y semana): alto máximo y todas las filas; rueda y Tab llegan a la última;
  // al volver de un caso se conserva la posición; cambiar de semana, de barrio o la capa «Fuera de ventana» empieza arriba;
  // una lista corta no tiene barra; sin desborde horizontal a 375, 1024 y 1440 px.
  await page.goto(`${origin}/admin/situacion?anio=2024`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.situation-kpis')
  await waitMapCount(1199)
  await settled()
  const expectedMaxHeight = async () => `${Math.min(360, await page.evaluate(() => innerHeight) * 0.6)}px`
  const panelList = scope => page.$eval(`${scope} .situation-list-scroll`, e => {
    const style = getComputedStyle(e)
    return { top: e.scrollTop, client: e.clientHeight, scroll: e.scrollHeight, maxHeight: style.maxHeight, overflowY: style.overflowY,
      rows: e.querySelectorAll('.situation-case-item').length, horizontal: e.scrollWidth > e.clientWidth + 1 }
  })
  const scrollPanel = async (scope, deltaY) => {
    await page.$eval(`${scope} .situation-list-scroll`, e => e.scrollIntoView({ block: 'center' }))
    const center = await page.$eval(`${scope} .situation-list-scroll`, e => { const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } })
    await page.mouse.move(center.x, center.y); await page.mouse.wheel({ deltaY }); await delay(600)
  }
  const lastRowInside = scope => page.$eval(`${scope} .situation-list-scroll`, e => {
    const row = [...e.querySelectorAll('.situation-case-item')].at(-1).getBoundingClientRect(), box = e.getBoundingClientRect()
    return row.top >= box.top - 1 && row.bottom <= box.bottom + 1 && e.scrollTop + e.clientHeight >= e.scrollHeight - 1
  })
  // Tab desde la primera fila hasta la última: la lista debe desplazarse para mostrarla dentro de su contenedor.
  const tabToLast = async (scope, rows) => {
    await page.evaluate(scope => { const list = document.querySelector(`${scope} .situation-list-scroll`); list.scrollTop = 0; list.querySelector('.situation-case-item').focus() }, scope)
    for (let i = 1; i < rows; i++) await page.keyboard.press('Tab')
    assert.ok(await page.evaluate(scope => document.activeElement === [...document.querySelectorAll(`${scope} .situation-case-item`)].at(-1), scope), `Tab llega a la última fila de ${scope}`)
    assert.ok(await lastRowInside(scope), `la última fila de ${scope} queda visible dentro de la lista`)
  }

  // Año: «Casos por semana» (16 filas) con barra propia; rueda y Tab; sin desborde a 375, 1024 y 1440 px.
  const weeksList = await panelList('.situation-weeks')
  assert.equal(weeksList.overflowY, 'auto')
  assert.equal(weeksList.maxHeight, await expectedMaxHeight())
  assert.equal(weeksList.rows, 16, 'todas las semanas en la lista')
  assert.ok(weeksList.scroll > weeksList.client && weeksList.client <= 360, 'la lista de semanas tiene barra propia de hasta 360 px')
  await scrollPanel('.situation-weeks', 2000)
  assert.ok(await lastRowInside('.situation-weeks'), 'la rueda lleva a la última semana, visible dentro de la lista')
  await tabToLast('.situation-weeks', 16)
  for (const width of [375, 1024, 1440]) {
    await page.setViewport({ width, height: 900 }); await delay(300)
    assert.equal((await panelList('.situation-weeks')).horizontal, false, `${width} px: la lista de semanas no desborda`)
    assert.ok(await noHorizontalScroll(), `${width} px: sin scroll horizontal`)
  }
  // Barrio con más semanas: sigue con barra y, al cambiarlo, la lista vuelve arriba (estaba al final).
  const weeksByNeighborhood = new Map()
  for (const item of (await call('/years/2024/cases')).items) {
    if (item.neighborhood) weeksByNeighborhood.set(item.neighborhood.id, new Set([...(weeksByNeighborhood.get(item.neighborhood.id) ?? []), item.epi_week]))
  }
  const [widestId, widest] = [...weeksByNeighborhood].sort((a, b) => b[1].size - a[1].size)[0]
  await selectNeighborhood(widestId)
  await page.waitForFunction(n => document.querySelectorAll('.situation-weeks .situation-case-item').length === n, {}, widest.size)
  const widestList = await panelList('.situation-weeks')
  assert.equal(widestList.top, 0, 'cambiar de barrio empieza arriba')
  assert.ok(widestList.scroll > widestList.client, `barrio con ${widest.size} semanas: la lista sigue con barra`)
  await selectNeighborhood('')
  await page.waitForFunction(() => document.querySelectorAll('.situation-weeks .situation-case-item').length === 16)
  checkpoint('«Casos por semana»: 16 filas con barra de hasta 360 px; rueda y Tab llegan a la última; cambiar de barrio vuelve arriba')

  // Semana con más casos en ventana: lista con barra propia, todas las filas, rueda y Tab.
  const inWindowBySE = {}
  for (const week of Object.keys(history.weeks).map(Number)) {
    inWindowBySE[week] = (await call(`/cases?epi_year=2024&epi_week=${week}&window_days=10`)).items.filter(item => item.in_window).length
  }
  const [[busiestWeek, busiestCount], [otherWeek]] = Object.entries(inWindowBySE).sort((a, b) => b[1] - a[1])
  assert.ok(busiestCount >= 8, 'hay una semana con muchos casos en ventana')
  await page.select('#situation-week', `2024-${busiestWeek}`)
  await page.waitForFunction(n => document.querySelectorAll('.situation-cases .situation-case-item').length === n, {}, busiestCount)
  await settled()
  const week = await panelList('.situation-cases')
  assert.equal(week.rows, busiestCount, 'todas las filas de la semana')
  assert.equal(week.overflowY, 'auto')
  assert.equal(week.maxHeight, await expectedMaxHeight())
  assert.ok(week.scroll > week.client && week.client <= 360, `SE ${busiestWeek}: lista con barra propia de hasta 360 px`)
  await scrollPanel('.situation-cases', 20000)
  assert.ok(await lastRowInside('.situation-cases'), 'la rueda lleva a la última fila, visible dentro de la lista')
  await tabToLast('.situation-cases', busiestCount)

  // Al abrir un caso y cerrar su detalle, la lista vuelve a la misma posición.
  await scrollPanel('.situation-cases', -20000)
  await scrollPanel('.situation-cases', 150)
  const listBefore = (await panelList('.situation-cases')).top
  assert.ok(listBefore > 0, 'la lista quedó desplazada')
  await page.evaluate(() => document.querySelectorAll('.situation-cases .situation-list-scroll .situation-case-item')[3].click())
  await page.waitForSelector('.situation-facts')
  assert.equal(await page.$('.situation-cases .situation-list-scroll'), null, 'con el detalle abierto la lista no está montada')
  await page.click('button[aria-label="Cerrar detalle"]')
  await page.waitForSelector('.situation-cases .situation-list-scroll')
  assert.ok(Math.abs((await panelList('.situation-cases')).top - listBefore) <= 1, 'cerrar el detalle conserva la posición')
  checkpoint(`SE ${busiestWeek}: ${busiestCount} filas con barra; al cerrar el detalle la lista queda en ${Math.round(listBefore)} px`)

  // Cambiar de semana, de barrio o mostrar «Fuera de ventana» empieza arriba.
  await page.select('#situation-week', `2024-${otherWeek}`)
  await settled()
  assert.equal((await panelList('.situation-cases')).top, 0, 'cambiar de semana empieza arriba')
  await page.select('#situation-week', `2024-${busiestWeek}`)
  await settled()
  await scrollPanel('.situation-cases', 150)
  assert.ok((await panelList('.situation-cases')).top > 0)
  const busiestItems = (await call(`/cases?epi_year=2024&epi_week=${busiestWeek}&window_days=10`)).items.filter(item => item.in_window && item.neighborhood)
  await selectNeighborhood(busiestItems[0].neighborhood.id)
  await settled()
  assert.equal((await panelList('.situation-cases')).top, 0, 'cambiar de barrio empieza arriba')
  await selectNeighborhood('')
  await settled()
  // Un día con pocos casos (Desde = Hasta): su lista es corta y no muestra barra.
  const perDay = {}
  for (const item of (await call('/years/2024/cases')).items) perDay[item.confirmed_on] = (perDay[item.confirmed_on] ?? 0) + 1
  const [shortDay, shortCount] = Object.entries(perDay).sort((a, b) => a[1] - b[1])[0]
  assert.ok(shortCount <= 5, 'hay un día con pocos casos')
  await setDate(0, shortDay)
  await setDate(1, shortDay)
  await page.waitForFunction(n => document.querySelectorAll('.situation-cases .situation-case-item').length === n, {}, shortCount)
  await settled()
  const short = await panelList('.situation-cases')
  assert.ok(short.scroll <= short.client && short.client < 360, 'una lista corta no muestra barra')
  checkpoint(`día ${shortDay} (Desde = Hasta) con ${shortCount} casos: lista corta sin barra`)
  await clickButton('Limpiar filtros')
  await settled()
  await page.select('#situation-year', '2024')
  await settled()
  await page.select('#situation-week', `2024-${busiestWeek}`)
  await page.waitForFunction(n => document.querySelectorAll('.situation-cases .situation-case-item').length === n, {}, busiestCount)
  await settled()
  await scrollPanel('.situation-cases', 150)
  assert.ok((await panelList('.situation-cases')).top > 0, `la lista de la SE ${busiestWeek} se desplaza ${JSON.stringify(await panelList('.situation-cases'))}`)
  const toggleOutside = () => page.evaluate(() => [...document.querySelectorAll('.situation-switch')].find(l => l.textContent.trim() === 'Fuera de ventana').querySelector('input').click())
  await toggleOutside()
  await page.waitForSelector('.situation-cases .situation-outside')
  assert.equal((await panelList('.situation-cases')).top, 0, 'mostrar «Fuera de ventana» empieza arriba')
  await toggleOutside()
  await page.waitForFunction(() => !document.querySelector('.situation-cases .situation-outside'))
  checkpoint('cambiar de semana, de barrio o la capa «Fuera de ventana» empieza arriba en la lista de la semana')

  // Sin desborde horizontal a 1024, 375 y 1440 px; capturas privadas del panel lateral a 375 y 1440 px.
  for (const width of [1024, 375, 1440]) {
    await page.setViewport({ width, height: 900 }); await delay(300)
    assert.equal((await panelList('.situation-cases')).horizontal, false, `${width} px: la lista no desborda`)
    assert.ok(await noHorizontalScroll(), `${width} px: sin scroll horizontal`)
    if (width !== 1024) await (await page.$('.situation-side')).screenshot({ path: resolve(output, `situacion-panel-${width}.private.png`) })
  }
  checkpoint('listas sin desborde horizontal a 1024, 375 y 1440 px; capturas del panel lateral a 375 y 1440 px')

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
