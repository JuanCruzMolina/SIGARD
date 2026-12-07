// Situación actual · Mapa público por barrio (Iteración D): D1 con flag `fixture`, D2 con flag `off` y D3 (admin).
// Owns its environment: Vite (5175) and two disposable SQLite APIs of backend/tests/situation_browser_fixture.py,
// one with `--public-counts fixture` and one with `--public-counts off`, plus a fictitious admin. No .env, no
// PostgreSQL, no Docker, no external requests (VITE_SIGARD_BASEMAP=off). Expected values come from the same APIs
// the screens use (asked directly, not read from the page). Screenshots (private, ignored by Git):
// data/interim/situacion_actual/capturas/<label>/*.private.png
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { auditAccessibility, tabReaches } from './browser-a11y.mjs'
import { ADMIN_API_PORTS, proxyRequest } from './browser-proxy.mjs'
import { portAvailable, spawnOwned } from './dev.mjs'
import { newRunDirectory, runLabel } from './private-output.mjs'
import { NOT_PUBLISHED_TEXT, RANKING_TITLE, periodText, rankingEntries, tableRows } from '../src/services/publicNeighborhoods.mjs'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.SIGARD_BROWSER_MODULE || 'puppeteer')
const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined
const label = runLabel(argument('--label'))
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputBase = resolve(root, 'data/interim/situacion_actual/capturas')
const origin = 'http://127.0.0.1:5175'
const ADMIN_EMAIL = 'situacion-admin@example.test'
const ADMIN_PASSWORD = 'fictitious-situation-password'
const EXTRA_PENDING = 'Redacción no estigmatizante del ranking revisada con el área de comunicación.'
assert.ok(await portAvailable(5175), 'Port 5175 must be free; no existing service will be stopped')

const env = { ...process.env, SIGARD_BROWSER_FRONTEND_URL: origin, VITE_SIGARD_BASEMAP: 'off' }
for (const key of Object.keys(env)) if (key.startsWith('PG') || key.startsWith('SIGARD_POSTGIS') || key === 'SIGARD_TEST_POSTGRES_URL') delete env[key]

// Una API ficticia por flag: `fixture` (D1 y D3) y `off` (D2). Cada una se cierra al soltar su stdin.
function startFixture(counts) {
  const child = spawn(resolve(root, 'backend/.venv/Scripts/python.exe'), ['-B', 'backend/tests/situation_browser_fixture.py', '--public-counts', counts],
    { cwd: root, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  const closed = new Promise(done => child.once('exit', done))
  let stderr = ''
  child.stderr.on('data', chunk => { stderr += chunk.toString() })
  const ready = new Promise((done, reject) => {
    let buffer = ''
    const timer = setTimeout(() => reject(new Error(`La API ficticia (${counts}) no inició`)), 20000)
    child.once('exit', () => reject(new Error(`La API ficticia (${counts}) terminó: ${stderr}`)))
    child.stdout.on('data', chunk => { buffer += chunk.toString(); if (buffer.includes('\n')) { clearTimeout(timer); done(JSON.parse(buffer.split('\n')[0])) } })
  })
  return {
    ready,
    async stop() {
      child.stdin.end('stop\n')
      const stopped = await Promise.race([closed.then(() => true), delay(5000).then(() => false)])
      if (!stopped) child.kill()
    },
  }
}

const errors = [], external = [], checks = [], expectedMisses = []
const checkpoint = text => { checks.push(text); console.log(`✔ ${text}`) }
let browser, vite, fixtureOn, fixtureOff

try {
  fixtureOn = startFixture('fixture')
  fixtureOff = startFixture('off')
  const on = await fixtureOn.ready
  const off = await fixtureOff.ready
  assert.equal(on.public_counts, 'fixture')
  assert.equal(off.public_counts, 'off')
  assert.equal(on.postgis, false)
  const apiOn = `http://127.0.0.1:${on.port}`
  const apiOff = `http://127.0.0.1:${off.port}`

  // Respuestas esperadas: las mismas rutas que usa la pantalla, pedidas directamente.
  const publicCounts = await (await fetch(`${apiOn}/api/v1/public/neighborhood-counts`)).json()
  assert.equal(publicCounts.fictitious, true, 'D1: la fixture sirve sólo conteos ficticios')
  assert.equal((await fetch(`${apiOff}/api/v1/public/neighborhood-counts`)).status, 404, 'D2: flag apagado responde 404')
  let token = ''
  const adminCall = async path => {
    const response = await fetch(`${apiOn}/api/v1/admin/situation${path}`, { headers: { Authorization: `Bearer ${token}` } })
    return { status: response.status, body: await response.json() }
  }

  vite = spawnOwned(process.execPath, ['frontend/node_modules/vite/bin/vite.js', 'frontend', '--host', '127.0.0.1', '--port', '5175', '--strictPort'],
    { cwd: root, env: { ...env, VITE_API_URL: 'http://localhost:8000' } })
  for (let attempt = 0; attempt < 100; attempt++) { try { if ((await fetch(origin)).ok) break } catch { /* owned Vite starting */ } await delay(100) }

  const output = await newRunDirectory(outputBase, label)
  browser = await puppeteer.launch({ headless: true })

  // Página con la API ficticia indicada. Las llamadas a /api/v1 se redirigen a ella; nada sale de loopback.
  async function openPage(port) {
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', message => {
      if (message.type() !== 'error') return
      // Dos 404 son esperados: el de la ruta de conteos con el flag apagado (D2) y los de /api/v1/public/* que
      // /mapa prueba antes de leer los datos estáticos (la fixture no los sirve). Cualquier otro error cuenta.
      const url = message.location().url ?? ''
      if (/Failed to load resource/.test(message.text()) && /\/api\/v1\/public\//.test(url)) { expectedMisses.push(url); return }
      errors.push(message.text())
    })
    await page.setRequestInterception(true)
    page.on('request', request => {
      const url = new URL(request.url())
      try {
        if (!['http:', 'https:'].includes(url.protocol)) return request.continue()
        if (ADMIN_API_PORTS.includes(url.port) && url.pathname.startsWith('/api/v1/')) return proxyRequest(request, `http://127.0.0.1:${port}${url.pathname}${url.search}`)
        if (url.hostname === '127.0.0.1' && url.port === '5175') return request.continue()
        external.push(url.origin)
        return request.abort()
      } catch (error) { if (!request.isInterceptResolutionHandled()) request.abort().catch(() => {}); errors.push(error.message) }
    })
    await page.setViewport({ width: 1440, height: 1000 })
    return page
  }
  const clickButton = (page, text, scope = 'main') => page.evaluate((text, scope) => {
    const button = [...document.querySelectorAll(`${scope} button`)].find(b => b.textContent.trim() === text && !b.disabled && b.checkVisibility())
    if (!button) throw new Error(`Botón visible no encontrado: ${text}`)
    button.focus(); button.click()
  }, text, scope)
  const noHorizontalScroll = page => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
  // Capturas a 1440, 1024 y 390 px: la ventana se ajusta a la altura de la página antes de la captura.
  const shoot = async (page, name) => {
    for (const width of [1440, 1024, 390]) {
      await page.setViewport({ width, height: 900 }); await delay(300)
      assert.ok(await noHorizontalScroll(page), `${name} ${width}: sin scroll horizontal`)
      const height = await page.evaluate(() => document.documentElement.scrollHeight)
      await page.setViewport({ width, height: Math.max(900, height) }); await delay(300)
      await page.screenshot({ path: resolve(output, `${name}-${width}.private.png`) })
    }
    await page.setViewport({ width: 1440, height: 1000 }); await delay(200)
  }
  const boundariesCount = page => page.evaluate(async () => (await (await fetch('/data/barrios_la_rioja_2025.geojson')).json()).features.length)
  const reviewCodes = page => page.evaluate(async () => (await (await fetch('/data/barrios_la_rioja_2025.geojson')).json()).features
    .filter(f => f.properties.review_status === 'dudoso').map(f => f.properties.code))
  const waitForMap = (page, count) => page.waitForFunction(n => document.querySelectorAll('.nb-map path.leaflet-interactive').length === n, {}, count)
  // Estado de Leaflet (zoom, tamaño del contenedor y extensión de la capa) leído de la instancia del MapContainer.
  const mapFrame = page => page.evaluate(() => {
    const container = document.querySelector('.nb-map')
    const key = Object.keys(container).find(k => k.startsWith('__reactFiber'))
    let fiber = container[key]
    let map = null
    const isMap = value => Boolean(value) && typeof value === 'object' && typeof value.getZoom === 'function' && typeof value.getSize === 'function'
    for (let depth = 0; fiber && !map && depth < 60; depth++, fiber = fiber.return) {
      const candidates = [fiber.stateNode, fiber.memoizedProps?.value, fiber.memoizedProps?.map]
      for (let hook = fiber.memoizedState; hook; hook = hook.next) candidates.push(hook.memoizedState, hook.queue?.lastRenderedState)
      for (const value of candidates) {
        if (isMap(value)) { map = value; break }
        if (value && typeof value === 'object' && isMap(value.map)) { map = value.map; break }
        if (value && typeof value === 'object' && isMap(value.current)) { map = value.current; break }
      }
    }
    if (!map) return { error: 'instancia de Leaflet no encontrada' }
    const box = container.getBoundingClientRect()
    const rects = [...container.querySelectorAll('path.leaflet-interactive')].map(p => p.getBoundingClientRect())
    const left = Math.min(...rects.map(r => r.left)), right = Math.max(...rects.map(r => r.right))
    const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom))
    const size = map.getSize()
    return {
      zoom: map.getZoom(), minZoom: map.getMinZoom(), maxZoom: map.getMaxZoom(),
      leafletSize: [size.x, size.y], containerSize: [container.clientWidth, container.clientHeight],
      box: [Math.round(box.width), Math.round(box.height)],
      layer: [Math.round(right - left), Math.round(bottom - top)],
    }
  })
  // Interruptores de «Capas del mapa»: 0 = delimitación, 1 = calor.
  const layerSwitch = async (page, index) => (await page.$$('.nb-layers input[role="switch"]'))[index]

  // ---- D1 · público, flag fixture: calor, leyenda, ranking, tabla y tooltip por teclado.
  const d1 = await openPage(on.port)
  await d1.goto(`${origin}/mapa`, { waitUntil: 'domcontentloaded' })
  await d1.waitForSelector('.view-control .segmented')
  await clickButton(d1, 'Barrios', '.view-control')
  await d1.waitForSelector('.nb-ranking')
  const features = await boundariesCount(d1)
  const boundaryReview = await reviewCodes(d1)
  assert.ok(boundaryReview.length > 0, 'la capa tiene límites en revisión (dudoso)')
  await waitForMap(d1, features)
  checkpoint(`D1: delimitación con los ${features} barrios de la capa pública`)
  // Encuadre a 1440 px: la capa debe ocupar al menos el 60 % del ancho o del alto del mapa (no un recuadro chico).
  const frame = await mapFrame(d1)
  assert.ok(!frame.error, frame.error)
  assert.ok(frame.layer[0] >= 0.6 * frame.containerSize[0] || frame.layer[1] >= 0.6 * frame.containerSize[1],
    `encuadre: la capa ocupa ${JSON.stringify(frame)}`)
  checkpoint(`D1: encuadre a 1440 px: capa ${frame.layer.join('×')} px en un contenedor de ${frame.containerSize.join('×')} px (zoom ${frame.zoom})`)

  const legendTexts = await d1.$$eval('.nb-legend > span', spans => spans.map(s => s.textContent.trim()))
  assert.deepEqual(legendTexts, [...publicCounts.classes.map(c => c.label), 'Límite de barrio (aproximado)'], 'leyenda desde las clases de la API')
  const rankingNames = await d1.$$eval('.nb-ranking ol .nb-rank-name', nodes => nodes.map(n => n.textContent))
  const expectedRanking = rankingEntries(publicCounts.items, publicCounts.classes)
  assert.deepEqual(rankingNames, expectedRanking.map(r => r.name), 'ranking en el orden de la API, sin sin-casos')
  const rankingClasses = await d1.$$eval('.nb-ranking ol .nb-rank-class', nodes => nodes.map(n => n.textContent))
  assert.deepEqual(rankingClasses, expectedRanking.map(r => `${r.label} casos`))
  assert.ok(!(await d1.$eval('.nb-ranking', n => n.textContent)).includes('peligros'), 'ranking sin lenguaje estigmatizante')
  checkpoint(`D1: ranking «${RANKING_TITLE}» con ${expectedRanking.length} barrios, leyenda desde las clases y sin texto estigmatizante`)

  const patterns = await d1.$$eval('.nb-map path.leaflet-interactive', nodes => ({
    hatch: nodes.filter(n => (n.getAttribute('fill') || '').startsWith('url(#nb-hatch')).length,
    dots: nodes.filter(n => (n.getAttribute('fill') || '').startsWith('url(#nb-dots')).length,
  }))
  const byClass = code => publicCounts.items.filter(i => i.class === code).length
  assert.equal(patterns.hatch, byClass('sin_casos'), 'trama para «Sin casos»')
  assert.equal(patterns.dots, byClass('menos_del_umbral'), 'puntos para «Menos de U»')
  checkpoint('D1: «Sin casos» con trama y «Menos de U» con puntos (la forma no depende del color)')

  await clickButton(d1, 'Ver como tabla', '.nb-table-block')
  assert.equal(await d1.$eval('.nb-table-toggle', b => b.getAttribute('aria-expanded')), 'true')
  // El nombre es el primer nodo de la celda; la nota de revisión va después, sólo en los límites «dudoso».
  const rows = await d1.$$eval('.nb-table tbody tr', nodes => nodes.map(n => [n.querySelector('th').childNodes[0].textContent, n.querySelector('td').textContent, Boolean(n.querySelector('th .nb-review'))]))
  const expectedRows = tableRows(publicCounts.items, publicCounts.classes, new Set(boundaryReview))
  assert.deepEqual(rows.map(([name, label]) => [name, label]), expectedRows.map(r => [r.name, r.label]), 'tabla accesible con barrio y clase')
  assert.deepEqual(rows.map(([, , review]) => review), expectedRows.map(r => r.review), 'nota «Límite aproximado en revisión» en los dudoso')
  assert.ok(rows.some(([, , review]) => review), 'hay límites en revisión en la capa')
  checkpoint(`D1: tabla con ${rows.length} filas (barrio y clase)`)

  // Teclado: el selector de barrio abre el tooltip del polígono elegido, sin ratón.
  const steps = await tabReaches(d1, '.nb-select select', 150)
  assert.ok(steps, 'el selector de barrio se alcanza con Tab')
  const firstName = await d1.$eval('.nb-select select option:nth-child(2)', o => o.textContent)
  await d1.keyboard.press('ArrowDown')
  await d1.waitForFunction(name => document.querySelector('.nb-detail')?.textContent.startsWith(name), {}, firstName)
  await d1.waitForSelector('.leaflet-tooltip')
  const tooltip = await d1.$eval('.leaflet-tooltip', t => t.textContent)
  assert.ok(tooltip.includes(firstName), `tooltip por teclado: ${tooltip}`)
  checkpoint('D1: el selector de barrio con teclado abre el tooltip con nombre y clase')

  // Capas: el calor se puede apagar (deja sólo la delimitación) y volver a encenderse; son interruptores accesibles.
  const heat = await layerSwitch(d1, 1)
  await heat.click()
  await d1.waitForFunction(() => document.querySelectorAll('.nb-swatch-hatch').length === 0)
  assert.equal(await d1.$$eval('.nb-layers input[role="switch"]', nodes => nodes[1].checked), false)
  await (await layerSwitch(d1, 1)).click()
  await d1.waitForSelector('.nb-swatch-hatch')
  checkpoint('D1: conmutador de calor apagado y encendido')

  assert.ok(await tabReaches(d1, '.nb-table-toggle', 150), 'el botón «Ver como tabla» se alcanza con Tab')
  await shoot(d1, 'd1-public')
  // Diseño y legibilidad a 390, 1024 y 1440 px: aviso de ficticio visible, encabezados ≥ 13 px sin versalitas, tabla sin
  // recorte horizontal (la celda de clase envuelve), caja dentro de los márgenes y el tooltip sin tapar el zoom.
  const layoutChecks = async width => {
    await d1.setViewport({ width, height: 900 }); await delay(300)
    const result = await d1.evaluate(() => {
      const rect = el => el?.getBoundingClientRect()
      const overlap = (a, b) => Boolean(a && b) && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)
      const scroll = document.querySelector('.nb-table-scroll')
      const headers = [...document.querySelectorAll('.nb-table th')]
      const tooltip = rect(document.querySelector('.leaflet-tooltip'))
      return {
        viewport: innerWidth,
        scrollBox: [Math.round(rect(scroll).left), Math.round(rect(scroll).right)],
        clipped: scroll.scrollWidth > scroll.clientWidth + 1,
        minHeaderFont: Math.min(...headers.map(n => parseFloat(getComputedStyle(n).fontSize))),
        uppercase: headers.some(n => getComputedStyle(n).textTransform === 'uppercase'),
        hasTooltip: Boolean(tooltip),
        zoomUnderTooltip: overlap(tooltip, rect(document.querySelector('.nb-map .leaflet-control-zoom'))),
        fictitious: [...document.querySelectorAll('.nb-fictitious, .nb-fictitious-note')].map(n => { const b = n.getBoundingClientRect(); return b.width > 0 && b.height > 0 }),
      }
    })
    assert.ok(result.scrollBox[0] >= 0 && result.scrollBox[1] <= result.viewport - 16 + 1, `caja de tabla fuera de los márgenes a ${width} px: ${JSON.stringify(result)}`)
    assert.equal(result.clipped, false, `tabla recortada horizontalmente a ${width} px`)
    assert.ok(result.minHeaderFont >= 13, `encabezados de ${result.minHeaderFont}px a ${width} px`)
    assert.equal(result.uppercase, false, `encabezados en versalitas a ${width} px`)
    assert.equal(result.hasTooltip, true, 'tooltip abierto desde el selector')
    assert.equal(result.zoomUnderTooltip, false, `el tooltip tapa el control de zoom a ${width} px`)
    assert.ok(result.fictitious.length >= 2 && result.fictitious.every(Boolean), `aviso de datos ficticios visible a ${width} px`)
    return result
  }
  for (const width of [390, 1024, 1440]) await layoutChecks(width)
  assert.equal(await d1.$eval('.nb-fictitious', e => e.textContent.includes('Datos ficticios de demostración')), true, 'aviso visible junto al aviso metodológico')
  checkpoint('D1: aviso de ficticio visible; encabezados ≥ 13 px sin versalitas; tabla sin recorte; tooltip sin tapar el zoom (390, 1024 y 1440 px)')
  await d1.setViewport({ width: 1440, height: 1000 }); await delay(200)
  const a11yD1 = await auditAccessibility(d1, 'main')
  assert.deepEqual(a11yD1.unnamed, [], 'D1: controles con nombre')
  assert.deepEqual(a11yD1.lowContrast, [], 'D1: contraste AA')
  checkpoint('D1: capturas 1440/1024/390 px, sin scroll horizontal y auditoría de nombres y contraste')

  // ---- D2 · público, flag off: sólo delimitación, sin calor, ranking ni tabla.
  const d2 = await openPage(off.port)
  await d2.goto(`${origin}/mapa`, { waitUntil: 'domcontentloaded' })
  await d2.waitForSelector('.view-control .segmented')
  await clickButton(d2, 'Barrios', '.view-control')
  await d2.waitForSelector('.nb-neutral')
  assert.equal(await d2.$eval('.nb-neutral', e => e.textContent), NOT_PUBLISHED_TEXT)
  await waitForMap(d2, features)
  const d2Text = await d2.$eval('.nb', e => e.textContent)
  for (const hidden of ['Calor por barrio', RANKING_TITLE, 'Ver como tabla', 'Capas del mapa']) assert.ok(!d2Text.includes(hidden), `D2 no muestra «${hidden}»`)
  assert.equal(await d2.$$eval('.nb-swatch-hatch, .nb-swatch-dots', n => n.length), 0)
  assert.equal(await d2.$$eval('.nb-map path.leaflet-interactive', nodes => nodes.filter(n => (n.getAttribute('fill') || '').startsWith('url(')).length), 0)
  assert.ok(await d2.$('.nb-select select'), 'D2 conserva el selector de barrio (teclado)')
  assert.ok(expectedMisses.some(url => url.includes('/neighborhood-counts')), 'D2: el 404 de la ruta pública se produjo y se trató como esperado')
  checkpoint('D2: flag apagado: sólo delimitación y texto neutro, sin calor, ranking ni tabla, sin errores de consola')
  await shoot(d2, 'd2-public')
  const a11yD2 = await auditAccessibility(d2, 'main')
  assert.deepEqual(a11yD2.unnamed, [], 'D2: controles con nombre')
  assert.deepEqual(a11yD2.lowContrast, [], 'D2: contraste AA')

  // ---- D3 · admin «Así lo verá el público» (fixture on: la vista previa usa los casos internos).
  const d3 = await openPage(on.port)
  await d3.goto(`${origin}/admin/situacion/publico`, { waitUntil: 'domcontentloaded' })
  await d3.waitForSelector('.admin-login')
  await d3.type('.admin-login input[type="email"]', ADMIN_EMAIL)
  await d3.type('.admin-login input[type="password"]', ADMIN_PASSWORD)
  await d3.click('.admin-login button')
  await d3.waitForSelector('.publico-layout')
  await d3.waitForSelector('.nb-map')
  await waitForMap(d3, features)
  token = await d3.evaluate(() => sessionStorage.getItem('sigard_admin_token'))
  assert.ok(token, 'sesión guardada en sessionStorage')
  const preview = await adminCall('/public-preview')
  assert.equal(preview.status, 200)
  assert.equal(preview.body.published, false)
  // Badge «Datos ficticios de demostración» con el mismo criterio que A–C: sólo si hay casos ficticios contados.
  assert.equal(typeof preview.body.fictitious, 'boolean')
  const banners = await d3.$$eval('.nb-notice .nb-fictitious', nodes => nodes.map(n => n.textContent))
  assert.equal(banners.some(text => text.includes('Datos ficticios de demostración')), preview.body.fictitious, 'aviso según el campo fictitious de la API')
  checkpoint('D3: login y vista previa desde el admin')

  assert.equal(await d3.$eval('.admin-header h1', e => e.textContent), 'Así lo verá el público')
  assert.deepEqual(await d3.$$eval('.ui-breadcrumb > span', s => s.map(x => x.textContent.replace(/\s*\/\s*/g, '').trim())), ['Operación', 'Situación actual', 'Vista pública'])
  assert.equal(await d3.$eval('.publico-status .ui-badge', b => b.textContent), 'No publicado')
  const publish = await d3.$eval('.publico-publish', b => ({ disabled: b.disabled, describedBy: b.getAttribute('aria-describedby') }))
  assert.equal(publish.disabled, true, '«Publicar» deshabilitado')
  assert.ok((await d3.$eval(`#${publish.describedBy}`, p => p.textContent)).includes('Se habilita cuando estén resueltos los pendientes'), 'explicación del botón')
  const pendingTexts = await d3.$$eval('.publico-pending-list li', nodes => nodes.map(n => n.textContent))
  assert.deepEqual(pendingTexts, [...preview.body.pending.map(p => p.label), EXTRA_PENDING], 'pendientes desde la API y el de comunicación')
  const unassignedText = await d3.$eval('.publico-unassigned p', p => p.textContent)
  const n = preview.body.unassigned_cases
  assert.equal(unassignedText, n === 0 ? 'Todos los casos del período tienen barrio asignado.' : `${n} ${n === 1 ? 'caso sin barrio no se incluye' : 'casos sin barrio no se incluyen'} en el mapa.`)
  checkpoint(`D3: «No publicado», «Publicar» deshabilitado con explicación, ${pendingTexts.length} pendientes y ${n} casos sin barrio`)

  const rankingOn = await d3.$eval('.publico-ranking-card input', i => i.checked)
  assert.equal(rankingOn, true)
  assert.ok(await d3.$('.nb-ranking'), 'ranking visible en la vista previa')
  await d3.click('.publico-ranking-card .publico-switch span')
  await d3.waitForFunction(() => !document.querySelector('.nb-ranking'))
  await d3.click('.publico-ranking-card .publico-switch span')
  await d3.waitForSelector('.nb-ranking')
  checkpoint('D3: el interruptor de ranking sólo cambia la vista previa')

  const blocks = await d3.$$eval('.publico-field select option', o => o.map(x => ({ value: x.value, label: x.textContent })))
  assert.equal(blocks.length, 6, 'seis bloques anteriores para elegir')
  const second = blocks[1]
  await d3.select('.publico-field select', second.value)
  await d3.waitForFunction(text => document.querySelector('.nb-notice')?.textContent.includes(text), {}, second.label)
  const secondExpected = await adminCall(`/public-preview?period=block&epi_year=${second.value.split('-')[0]}&block=${second.value.split('-')[1]}`)
  assert.equal(secondExpected.status, 200)
  assert.ok((await d3.$eval('.nb-notice', e => e.textContent)).includes(periodText(secondExpected.body.period)), 'la vista previa usa el bloque elegido')
  await d3.select('.publico-field select', blocks[0].value)
  await d3.waitForFunction(text => document.querySelector('.nb-notice')?.textContent.includes(text), {}, periodText(preview.body.period))
  checkpoint('D3: el selector de bloque actualiza la vista previa con el período de la API')

  assert.equal(await d3.$$eval('.nb-table-toggle', nodes => nodes.length), 1, 'la tabla accesible también está en la vista previa')
  assert.equal(await d3.$$eval('.nb-map input, .nb-map button', nodes => nodes.length), 0, 'la vista previa no lleva controles dentro del mapa')
  await shoot(d3, 'd3-admin-preview')
  const a11yD3 = await auditAccessibility(d3, 'main')
  assert.deepEqual(a11yD3.unnamed, [], 'D3: controles con nombre')
  assert.deepEqual(a11yD3.lowContrast, [], 'D3: contraste AA')
  checkpoint('D3: capturas 1440/1024/390 px y auditoría de nombres y contraste')

  // Enlace desde la pantalla A (encabezado).
  await d3.goto(`${origin}/admin/situacion`, { waitUntil: 'domcontentloaded' })
  await d3.waitForSelector('.situation-actions')
  assert.equal(await d3.$eval('.situation-actions a[href="/admin/situacion/publico"]', a => a.textContent), 'Así lo verá el público')
  checkpoint('A: el encabezado enlaza a «Así lo verá el público»')

  assert.deepEqual(errors, [], 'sin errores de consola ni de página')
  assert.deepEqual([...new Set(external)], [], 'sin peticiones externas')
  const receipt = {
    status: 'passed', label, source: 'generated_fictional_only', sqlite: true, postgis: false,
    flags: { d1: 'fixture', d2: 'off', d3: 'fixture (vista previa interna)' }, checks, expected_misses: expectedMisses.length, browser_errors: errors,
  }
  await writeFile(resolve(output, 'receipt.private.json'), JSON.stringify(receipt, null, 2))
  console.log(JSON.stringify(receipt, null, 2))
} finally {
  await browser?.close()
  await fixtureOn?.stop()
  await fixtureOff?.stop()
  await vite?.stop().catch(error => { console.error('Owned Vite cleanup:', error.message) })
}
