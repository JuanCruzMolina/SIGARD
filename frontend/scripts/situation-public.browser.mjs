// Situación actual · Mapa público por barrio (SPEC publicacion-mapa-barrios): el admin publica, actualiza y
// despublica bloques desde /admin/situacion/publico y el público los ve en /mapa → «Barrios».
// Owns its environment: Vite (5175) and two disposable SQLite APIs of backend/tests/situation_browser_fixture.py,
// one with `--public-counts on` (public neighborhood layer, today fixed at 22/11/2026, fictitious cases in blocks 3
// and 12 of 2026, nothing published beforehand) and one with `--public-counts off`, plus a fictitious admin. No .env,
// no PostgreSQL, no Docker, no external requests (VITE_SIGARD_BASEMAP=off). Expected values come from the same APIs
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
import { NOT_PUBLISHED_TEXT, RANKING_TITLE, displayName, legendEntries, partialText, periodDates, periodLabel, rankingEntries, tableRows } from '../src/services/publicNeighborhoods.mjs'
import { publicationBlockLabel } from '../src/services/situation.mjs'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.SIGARD_BROWSER_MODULE || 'puppeteer')
const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined
const label = runLabel(argument('--label'))
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputBase = resolve(root, 'data/interim/situacion_actual/capturas')
const origin = 'http://127.0.0.1:5175'
const ADMIN_EMAIL = 'situacion-admin@example.test'
const ADMIN_PASSWORD = 'fictitious-situation-password'
const DISABLED_TEXT = 'La publicación está desactivada en este entorno'
const REVOKED = 'La sesión venció, fue revocada o ya no tiene permisos. Ingresá nuevamente.'
assert.ok(await portAvailable(5175), 'Port 5175 must be free; no existing service will be stopped')

const env = { ...process.env, SIGARD_BROWSER_FRONTEND_URL: origin, VITE_SIGARD_BASEMAP: 'off' }
for (const key of Object.keys(env)) if (key.startsWith('PG') || key.startsWith('SIGARD_POSTGIS') || key === 'SIGARD_TEST_POSTGRES_URL') delete env[key]

// Una API ficticia por modo: `on` (recorrido de publicación) y `off` (publicación desactivada). Se cierran al soltar stdin.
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

const errors = [], external = [], checks = [], expectedMisses = [], radioRequests = []
// /mapa sólo muestra barrios: ninguna página de esta prueba debe pedir las capas por radio retiradas.
const RADIO_DATA = /territorial_context\.geojson|experimental_spatial_history\.geojson|\/api\/v1\/public\/weeks/
const checkpoint = text => { checks.push(text); console.log(`✔ ${text}`) }
// El paso 8 revoca la sesión: desde entonces los 401 de /api/v1/admin/ son esperados.
let sessionRevoked = false
let browser, vite, fixtureOn, fixtureOff

try {
  fixtureOn = startFixture('on')
  fixtureOff = startFixture('off')
  const on = await fixtureOn.ready
  const off = await fixtureOff.ready
  assert.equal(on.public_counts, 'on')
  assert.equal(off.public_counts, 'off')
  assert.equal(on.postgis, false)
  const seed = on.public_counts_seed
  assert.ok(seed?.withdraw_case_id, 'la fixture informa el caso a retirar')
  const apiOn = `http://127.0.0.1:${on.port}`
  const apiOff = `http://127.0.0.1:${off.port}`
  const publicCounts = async (api, query = '') => {
    const response = await fetch(`${api}/api/v1/public/neighborhood-counts${query ? `?${query}` : ''}`)
    return { status: response.status, body: response.ok ? await response.json() : null }
  }
  assert.equal((await publicCounts(apiOn)).status, 404, 'sin publicaciones la ruta pública responde 404')
  assert.equal((await publicCounts(apiOff)).status, 404, 'publicación desactivada: 404')

  let token = ''
  const adminCall = async (api, path, { method = 'GET', body } = {}) => {
    const response = await fetch(`${api}/api/v1/admin/situation${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body),
    })
    return { status: response.status, body: response.status === 204 ? null : await response.json() }
  }

  vite = spawnOwned(process.execPath, ['frontend/node_modules/vite/bin/vite.js', 'frontend', '--host', '127.0.0.1', '--port', '5175', '--strictPort'],
    { cwd: root, env: { ...env, VITE_API_URL: 'http://localhost:8000' } })
  for (let attempt = 0; attempt < 100; attempt++) { try { if ((await fetch(origin)).ok) break } catch { /* owned Vite starting */ } await delay(100) }

  const output = await newRunDirectory(outputBase, label)
  browser = await puppeteer.launch({ headless: true })

  // Respuesta de conteos sustituida sólo en la prueba del ranking completo (filas ficticias, nunca datos publicados).
  let overrideCounts = null
  // Página con la API ficticia indicada. Las llamadas a /api/v1 se redirigen a ella; nada sale de loopback.
  async function openPage(port) {
    const page = await browser.newPage()
    page.setDefaultTimeout(15000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', message => {
      if (message.type() !== 'error') return
      // Esperados: los 404 de /api/v1/public/* (sin publicaciones o publicación apagada) y, tras revocar la sesión,
      // los 401 de /api/v1/admin/.
      const url = message.location().url ?? ''
      if (/Failed to load resource/.test(message.text()) && /\/api\/v1\/public\//.test(url)) { expectedMisses.push(url); return }
      if (sessionRevoked && /Failed to load resource/.test(message.text()) && /\/api\/v1\/admin\//.test(url)) { expectedMisses.push(url); return }
      errors.push(message.text())
    })
    await page.setRequestInterception(true)
    page.on('request', request => {
      const url = new URL(request.url())
      if (RADIO_DATA.test(url.pathname)) radioRequests.push(url.pathname)
      if (overrideCounts && url.pathname === '/api/v1/public/neighborhood-counts') {
        return request.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(overrideCounts) })
      }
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
  const audit = async (page, name) => {
    const result = await auditAccessibility(page, 'main')
    assert.deepEqual(result.unnamed, [], `${name}: controles con nombre`)
    assert.deepEqual(result.lowContrast, [], `${name}: contraste AA`)
  }
  const boundariesCount = page => page.evaluate(async () => (await (await fetch('/data/barrios_la_rioja_2025.geojson')).json()).features.length)
  const reviewCodes = page => page.evaluate(async () => (await (await fetch('/data/barrios_la_rioja_2025.geojson')).json()).features
    .filter(f => f.properties.review_status === 'dudoso').map(f => f.properties.code))
  const waitForMap = (page, count) => page.waitForFunction(n => document.querySelectorAll('.nb-map path.leaflet-interactive').length === n, {}, count)
  const waitForText = (page, selector, text) => page.waitForFunction((selector, text) => document.querySelector(selector)?.textContent.includes(text), {}, selector, text)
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
  // Ranking visible: «1 Barrio» en la lista numerada y sólo el nombre en «Menos de U». La cantidad de cada fila es
  // «12 casos» (el texto para lectores de pantalla va incluido); «Menos de U» en las filas sin posición.
  const rankingShown = page => page.$$eval('.nb-ranking-list li', nodes => nodes.map(n => {
    const position = n.querySelector('.nb-rank-pos')?.textContent
    const name = n.querySelector('.nb-rank-name').textContent
    return position ? `${position} ${name}` : name
  }))
  const rankingLabels = page => page.$$eval('.nb-ranking-list li', nodes => nodes.map(n => n.querySelector('.nb-rank-num')?.textContent ?? n.querySelector('.nb-rank-class').textContent))
  const expectedRankingNames = (items, classes) => rankingEntries(items, classes).map(entry => (entry.rank ? `${entry.rank} ${entry.name}` : entry.name))

  // ---- Pantalla admin
  const login = async page => {
    await page.goto(`${origin}/admin/situacion/publico`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.admin-login')
    await page.type('.admin-login input[type="email"]', ADMIN_EMAIL)
    await page.type('.admin-login input[type="password"]', ADMIN_PASSWORD)
    await page.click('.admin-login button[type="submit"]')
    await page.waitForSelector('.publico-layout').catch(async error => {
      throw new Error(`La pantalla admin no cargó: ${(await page.$eval('body', e => e.innerText)).slice(0, 600)} · ${errors.join(' | ')}`, { cause: error })
    })
  }
  const badge = page => page.$eval('.publico-status .ui-badge', b => b.textContent)
  const waitBadge = (page, text) => page.waitForFunction(text => document.querySelector('.publico-status .ui-badge')?.textContent.startsWith(text), {}, text)
  const waitResult = (page, text) => page.waitForFunction(text => document.querySelector('.publico-result')?.textContent === text, {}, text)
  const adminRow = async (api, key) => (await adminCall(api, '/publications')).body.blocks.find(row => `${row.epi_year}-${row.block}` === key)
  // Elige un bloque en el selector y espera su vista previa (el aviso del mapa lleva el período).
  const chooseAdminBlock = async (page, row) => {
    await page.select('.publico-field select', `${row.epi_year}-${row.block}`)
    await waitForText(page, '.publico-preview .nb-meta', periodDates(row))
    await page.waitForSelector('.publico-team')
  }

  // ---- Vista pública
  const openPublic = async (page, features) => {
    await page.goto(`${origin}/mapa?ver=barrios`, { waitUntil: 'domcontentloaded' })
    await page.waitForSelector('.nb-map')
    await waitForMap(page, features)
    // Con casos publicados está la fila de datos (.nb-meta); sin ellos, el aviso «no publicado» (cuando ya no carga).
    await page.waitForFunction(() => Boolean(document.querySelector('.nb-meta')) || (Boolean(document.querySelector('.nb-empty')) && !document.querySelector('.nb-empty-loading')))
  }
  const choosePublicBlock = async (page, row) => {
    await page.select('.nb-period select', `${row.epi_year}-${row.block}`)
    await waitForText(page, '.nb-meta', periodDates(row))
  }

  // ---- 1 · Sin publicaciones, /mapa: sólo la delimitación, sin botones de vista, semana de corte ni datos del pie.
  const d2 = await openPage(on.port)
  await d2.goto(`${origin}/mapa`, { waitUntil: 'domcontentloaded' })
  await d2.waitForSelector('.nb-map')
  assert.equal(await d2.$eval('.page-intro h1', e => e.textContent), 'Casos de dengue por barrio')
  assert.equal(await d2.$$eval('.view-control, .data-controls, #cutoff-week, .public-radio-control, .predictive-moved', n => n.length), 0)
  for (const gone of ['Contexto territorial', 'Simulación espacial', 'Semana de corte', 'Último corte epidemiológico', 'Fuente técnica'])
    assert.ok(!(await d2.$eval('body', e => e.textContent)).includes(gone), `/mapa no muestra «${gone}»`)
  const features = await boundariesCount(d2)
  const boundaryReview = await reviewCodes(d2)
  assert.ok(boundaryReview.length > 0, 'la capa tiene límites en revisión (dudoso)')
  await waitForMap(d2, features)
  await waitForText(d2, '.nb-empty', NOT_PUBLISHED_TEXT)
  assert.equal(await d2.$eval('.nb-empty .nb-title', e => e.tagName), 'H2', 'el aviso sin publicaciones es h2 en /mapa')
  const emptyGap = await d2.evaluate(() => Math.round(document.querySelector('.nb-layout').getBoundingClientRect().top - document.querySelector('.nb-head').getBoundingClientRect().bottom))
  assert.ok(emptyGap >= 21 && emptyGap <= 23, `sin publicaciones, ${emptyGap} px entre .nb-head y el mapa (22 px)`)
  const d2Text = await d2.$eval('.nb', e => e.textContent)
  for (const hidden of ['Calor por barrio', RANKING_TITLE, 'Ver como tabla', 'Capas del mapa', 'Período']) assert.ok(!d2Text.includes(hidden), `sin publicaciones no se muestra «${hidden}»`)
  assert.equal(await d2.$$eval('.nb-swatch-dots, .nb-legend', n => n.length), 0, 'sin publicaciones no hay leyenda ni puntos')
  assert.equal(await d2.$$eval('.nb-map path.leaflet-interactive', nodes => nodes.filter(n => (n.getAttribute('fill') || '').startsWith('url(')).length), 0)
  assert.ok(await d2.$('.nb-search input[role="combobox"]'), 'conserva el buscador de barrio (teclado)')
  assert.equal(await d2.$('.nb-search select, .nb-select'), null, 'ya no hay un select con los barrios')
  // Sin publicaciones el buscador sigue activo y sus opciones sólo traen el nombre.
  await d2.type('.nb-search input', 'villa')
  await d2.waitForSelector('.nb-search [role="option"]')
  assert.equal(await d2.$$eval('.nb-search-hint', n => n.length), 0, 'sin publicaciones, las opciones sólo llevan el nombre')
  await d2.keyboard.press('Escape')
  assert.ok(expectedMisses.some(url => url.includes('/neighborhood-counts')), 'el 404 de la ruta pública se produjo y se trató como esperado')
  checkpoint(`1: sin publicaciones, /mapa → «Barrios» muestra sólo la delimitación de los ${features} barrios`)
  await shoot(d2, 'd2-public-sin-publicar')
  await audit(d2, 'Sin publicaciones')

  // ---- 2 · Pantalla admin: publicar el bloque 3 y el bloque 12 en curso.
  const d3 = await openPage(on.port)
  await login(d3)
  token = await d3.evaluate(() => sessionStorage.getItem('sigard_admin_token'))
  assert.ok(token, 'sesión guardada en sessionStorage')
  const list = await adminCall(apiOn, '/publications')
  assert.equal(list.status, 200)
  assert.equal(list.body.enabled, true)
  const block3 = list.body.blocks.find(row => row.epi_year === 2026 && row.block === 3)
  const block12 = list.body.blocks.find(row => row.epi_year === 2026 && row.block === 12)
  assert.ok(block3 && block12 && block12.in_progress && !block3.in_progress, 'bloques 3 (histórico) y 12 (en curso)')
  assert.equal(block3.cases, Object.values(seed.cases['2026-3']).reduce((a, b) => a + b, 0))
  assert.equal(await d3.$eval('.admin-header h1', e => e.textContent), 'Así lo verá el público')
  assert.deepEqual(await d3.$$eval('.ui-breadcrumb > span', s => s.map(x => x.textContent.replace(/\s*\/\s*/g, '').trim())), ['Operación', 'Situación actual', 'Vista pública'])
  const options = await d3.$$eval('.publico-field select option', o => o.map(x => ({ value: x.value, label: x.textContent })))
  assert.deepEqual(options, list.body.blocks.map(row => ({ value: `${row.epi_year}-${row.block}`, label: publicationBlockLabel(row) })), 'selector con las filas de GET /publications')
  assert.equal(await d3.$eval('.publico-field select', s => s.value), '2026-12', 'abre el más reciente con casos')
  assert.ok(options[0].label.includes('en curso'))
  assert.equal(await badge(d3), 'No publicado')
  assert.equal(await d3.$eval('.publico-publish', b => b.textContent), 'Publicar en el mapa público')
  assert.equal(await d3.$$eval('.publico-withdraw, .publico-link', n => n.length), 0, 'sin «Despublicar» ni enlace al mapa antes de publicar')
  const pageText = await d3.$eval('main', e => e.textContent)
  for (const gone of ['Pendiente antes de publicar', 'Ministerio', 'Se habilita cuando', 'no publica nada']) assert.ok(!pageText.includes(gone), `sin «${gone}»`)
  checkpoint(`2: selector con ${options.length} bloques de GET /publications; abre el bloque 12 en curso; «No publicado»; sin pendientes ni Ministerio`)

  // Bloque 3: vista previa, «Sólo para el equipo» con los números exactos y «Menos de 5» en lo público.
  await chooseAdminBlock(d3, block3)
  const preview3 = (await adminCall(apiOn, '/public-preview?epi_year=2026&block=3')).body
  const names = Object.fromEntries(preview3.internal_counts.map(item => [item.code, item.name]))
  assert.deepEqual(preview3.internal_counts.map(item => item.cases), [12, 7, 5, 3, 1])
  const teamRows = await d3.$$eval('.publico-team tbody tr', rows => rows.map(r => [r.querySelector('th').textContent, r.querySelector('td').textContent]))
  assert.deepEqual(teamRows, preview3.internal_counts.map(item => [item.name, String(item.cases)]), 'tarjeta del equipo con los números exactos')
  assert.ok((await d3.$eval('.publico-team', e => e.textContent)).includes('no se publican'))
  assert.ok((await d3.$eval('.publico-totals', e => e.textContent)).includes(`${preview3.total_cases} casos`))
  assert.equal(await d3.$eval('.publico-preview .nb-notes-head .nb-title', e => e.tagName), 'H3', 'en la vista previa, «Sobre estos datos» es h3')
  // La vista previa usa el mismo buscador, pero no toca la dirección ni ofrece «Copiar enlace».
  const adminAddress = d3.url()
  await d3.type('.publico-preview .nb-search input', 'a')
  await d3.waitForSelector('.publico-preview .nb-search [role="option"]')
  await d3.keyboard.press('Enter')
  await d3.waitForFunction(() => document.querySelector('.publico-preview .nb-card-zone')?.textContent.length > 0)
  assert.equal(await d3.$$eval('.publico-preview .nb-copy', n => n.length), 0, 'sin «Copiar enlace» en la vista previa')
  assert.equal(d3.url(), adminAddress, 'la vista previa no cambia la dirección')
  await d3.click('.publico-preview .nb-search-clear')
  await d3.waitForFunction(() => !document.querySelector('.publico-preview .nb-card-zone')?.textContent)
  await clickButton(d3, 'Ver como tabla', '.publico-preview')
  const previewRows = await d3.$$eval('.publico-preview .nb-table tbody tr', nodes => nodes.map(n => [n.querySelector('th').childNodes[0].textContent, n.querySelector('td').textContent]))
  const belowNames = preview3.internal_counts.filter(item => item.cases < preview3.threshold).map(item => displayName(item.name))
  for (const name of belowNames) assert.equal(previewRows.find(([row]) => row === name)?.[1], `Menos de ${preview3.threshold} casos registrados`, `${name}: «Menos de 5» en la vista previa`)
  const previewText = await d3.$eval('.publico-preview', e => e.textContent)
  assert.ok(!/(^|\D)[1-4] casos? registrados?/.test(previewText), 'la vista previa no muestra cantidades de 1 a 4')
  checkpoint('2: «Sólo para el equipo» con los números exactos (12, 7, 5, 3 y 1); la vista previa muestra «Menos de 5» para 3 y 1')

  await clickButton(d3, 'Publicar en el mapa público', '.publico-status')
  await waitResult(d3, `${periodLabel(block3)} se publicó en el mapa público.`)
  await waitBadge(d3, 'Publicado el ')
  assert.equal(await d3.$eval('.publico-result', e => e.getAttribute('role')), 'status')
  assert.equal(await d3.$eval('.publico-publish', b => b.textContent), 'Actualizar publicación')
  assert.equal(await d3.$eval('.publico-link', a => a.getAttribute('href')), '/mapa?periodo=2026-3', 'el enlace lleva al bloque elegido')
  assert.ok((await d3.$eval('.publico-field select option[value="2026-3"]', o => o.textContent)).endsWith('· publicado'))
  await chooseAdminBlock(d3, block12)
  assert.equal(await badge(d3), 'No publicado')
  await clickButton(d3, 'Publicar en el mapa público', '.publico-status')
  await waitResult(d3, `${periodLabel(block12)} se publicó en el mapa público.`)
  await waitBadge(d3, 'Publicado el ')
  assert.equal(await d3.$eval('.publico-link', a => a.getAttribute('href')), '/mapa?periodo=2026-12', 'el enlace sigue al bloque elegido')
  const published12 = await adminRow(apiOn, '2026-12')
  assert.ok(published12.publication && published12.publication.outdated === false)
  checkpoint('2: publicados el bloque 3 y el bloque 12 en curso desde la pantalla admin (aviso con role="status")')
  await shoot(d3, 'd3-admin-publicado')
  await audit(d3, 'Admin')
  for (const width of [390, 1440]) {
    await d3.setViewport({ width, height: 900 }); await delay(300)
    const small = await d3.$$eval('.publico-field select, .publico-switch, .publico-actions .ui-button, .publico-link',
      nodes => nodes.filter(n => n.getBoundingClientRect().height < 44).map(n => n.className))
    assert.deepEqual(small, [], `controles del admin de 44 px a ${width} px`)
  }
  await d3.setViewport({ width: 1440, height: 1000 }); await delay(200)
  checkpoint('2: pantalla admin sin scroll horizontal, nombres, contraste AA y controles de 44 px (390 y 1440 px)')

  // ---- 3 · /mapa?ver=barrios con la sesión de admin abierta: no redirige, abre el bloque 12 con «Datos parciales».
  const latest = await publicCounts(apiOn)
  assert.equal(latest.status, 200)
  assert.deepEqual(latest.body.published_blocks, [{ epi_year: 2026, block: 12 }, { epi_year: 2026, block: 3 }])
  assert.equal(latest.body.period.partial, true)
  await openPublic(d3, features)
  assert.equal(new URL(d3.url()).pathname, '/mapa', 'con la sesión de admin abierta no redirige')
  assert.ok(await d3.evaluate(() => Boolean(sessionStorage.getItem('sigard_admin_token'))), 'la sesión sigue abierta')
  await waitForText(d3, '.nb-meta', periodDates(latest.body.period))
  assert.ok((await d3.$eval('.nb-partial', e => e.textContent)).startsWith(partialText(latest.body.period)), 'aviso de datos parciales')
  assert.ok(partialText(latest.body.period).startsWith('Datos parciales hasta 22/11/2026'))
  assert.deepEqual(await d3.$$eval('.nb-period select option', o => o.map(x => x.value)), ['2026-12', '2026-3'], 'el selector ofrece los dos bloques')
  checkpoint('3: /mapa?ver=barrios con sesión de admin no redirige; abre el bloque 12 con «Datos parciales hasta 22/11/2026» y el selector ofrece los dos')

  // Comprobaciones vigentes del mapa público sobre el bloque 12: encuadre, leyenda, ranking, trama, tabla, teclado y capas.
  const d1 = d3
  const publicNow = latest.body
  const frame = await mapFrame(d1)
  assert.ok(!frame.error, frame.error)
  assert.ok(frame.layer[0] >= 0.6 * frame.containerSize[0] || frame.layer[1] >= 0.6 * frame.containerSize[1],
    `encuadre: la capa ocupa ${JSON.stringify(frame)}`)
  checkpoint(`3: encuadre a 1440 px: capa ${frame.layer.join('×')} px en un contenedor de ${frame.containerSize.join('×')} px (zoom ${frame.zoom})`)
  const legendTexts = await d1.$$eval('.nb-legend-item', spans => spans.map(s => s.textContent.trim()))
  assert.deepEqual(legendTexts, legendEntries(publicNow.classes).map(e => e.label), 'leyenda de mayor a menor desde min y max de las clases')
  assert.deepEqual(await rankingShown(d1), expectedRankingNames(publicNow.items, publicNow.classes), 'ranking en el orden de la API, sin sin-casos')
  assert.deepEqual(await rankingLabels(d1), rankingEntries(publicNow.items, publicNow.classes).map(r => r.label))
  assert.ok(!(await d1.$eval('.nb-ranking', n => n.textContent)).includes('peligros'), 'ranking sin lenguaje estigmatizante')
  assert.equal(await d1.$eval('.nb-ranking .nb-title', e => e.tagName), 'H2', 'el ranking es h2 en /mapa')
  assert.equal(await d1.$eval('.nb-notes-head .nb-title', e => e.tagName), 'H2', '«Sobre estos datos» es h2 en /mapa')
  const patterns = await d1.$$eval('.nb-map path.leaflet-interactive', nodes => ({
    dots: nodes.filter(n => (n.getAttribute('fill') || '').startsWith('url(#nb-dots')).length,
    hatch: nodes.filter(n => (n.getAttribute('fill') || '').includes('hatch')).length,
  }))
  const byClass = code => publicNow.items.filter(i => i.class === code).length
  assert.equal(patterns.hatch, 0, '«Sin casos» es liso, sin trama')
  assert.equal(patterns.dots, byClass('menos_del_umbral'), 'puntos para «Menos de U»')
  checkpoint('3: leyenda desde las clases, ranking por cantidad, «Sin casos» liso y «Menos de U» con puntos')

  await clickButton(d1, 'Ver como tabla', '.nb-notes')
  assert.equal(await d1.$eval('.nb-table-toggle', b => b.getAttribute('aria-expanded')), 'true')
  const rows = await d1.$$eval('.nb-table tbody tr', nodes => nodes.map(n => [n.querySelector('th').childNodes[0].textContent, n.querySelector('td').textContent, Boolean(n.querySelector('th .nb-review'))]))
  const expectedRows = tableRows(publicNow.items, publicNow.classes, new Set(boundaryReview))
  assert.deepEqual(rows.map(([name, text]) => [name, text]), expectedRows.map(r => [r.name, r.label]), 'tabla accesible con barrio y cantidad')
  assert.deepEqual(rows.map(([, , review]) => review), expectedRows.map(r => r.review), 'nota «Límite aproximado en revisión» en los dudoso')
  checkpoint(`3: tabla con ${rows.length} filas (barrio y cantidad)`)

  await shoot(d1, 'd1-public')
  const steps = await tabReaches(d1, '.nb-search input', 150)
  assert.ok(steps && steps <= 30, `el buscador de barrio se alcanza con Tab en ${steps} pasos (un solo punto de Tab para los barrios)`)
  const firstName = displayName(names[publicNow.items[0].code])
  await d1.keyboard.type(firstName.slice(0, 3))
  await d1.waitForSelector('.nb-search [role="listbox"]')
  await d1.keyboard.press('Enter')
  // El globo sólo aparece al pasar el cursor: al elegir con teclado, la tarjeta del barrio (zona aria-live) lo dice.
  await d1.waitForFunction(() => document.querySelector('.nb-card-zone')?.textContent.length > 0)
  assert.equal(await d1.$('.leaflet-tooltip'), null, 'elegir un barrio no abre el globo')
  checkpoint('3: el buscador de barrio con teclado muestra la tarjeta del barrio; sin globo al elegir')
  assert.ok(await tabReaches(d1, '.nb-table-toggle', 150), 'el botón «Ver como tabla» se alcanza con Tab')
  assert.ok(await tabReaches(d1, '.nb-period select', 150), 'el selector «Período» se alcanza con Tab')
  checkpoint('3: tabla y período alcanzables con Tab')

  await shoot(d1, 'd1-public-barrio-elegido')
  const layoutChecks = async width => {
    await d1.setViewport({ width, height: 900 }); await delay(300)
    const result = await d1.evaluate(() => {
      const rect = el => el?.getBoundingClientRect()
      const overlap = (a, b) => Boolean(a && b) && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom)
      const scroll = document.querySelector('.nb-table-scroll')
      const headers = [...document.querySelectorAll('.nb-table th')]
      return {
        viewport: innerWidth,
        scrollBox: [Math.round(rect(scroll).left), Math.round(rect(scroll).right)],
        clipped: scroll.scrollWidth > scroll.clientWidth + 1,
        minHeaderFont: Math.min(...headers.map(n => parseFloat(getComputedStyle(n).fontSize))),
        uppercase: headers.some(n => getComputedStyle(n).textTransform === 'uppercase'),
        legendOverlapsZoom: overlap(rect(document.querySelector('.nb-legend')), rect(document.querySelector('.nb-map .leaflet-control-zoom'))),
        fictitious: [...document.querySelectorAll('.nb-fictitious')].map(n => { const b = n.getBoundingClientRect(); return b.width > 0 && b.height > 0 }),
        legendGap: innerWidth < 1024 ? Math.round(rect(document.querySelector('.nb-legend')).top - rect(document.querySelector('.nb-map')).bottom) : null,
        introToPeriod: document.querySelector('.nb-period label') ? Math.round(rect(document.querySelector('.nb-period label')).top - rect(document.querySelector('.page-intro')).bottom) : null,
        metaGap: Math.round(rect(document.querySelector('.nb-meta')).top - rect(document.querySelector('.nb-head')).bottom),
        rowMin: Math.min(...[...document.querySelectorAll('.nb-ranking-list li')].map(li => li.getBoundingClientRect().height)),
        rankNameSize: parseFloat(getComputedStyle(document.querySelector('.nb-rank-name')).fontSize),
        smallControls: [...document.querySelectorAll('.nb-period select, .nb-search input, .nb-search-clear, .nb-copy, .nb-rank-row, .nb-table-toggle, .nb-ranking-toggle')].filter(n => n.getBoundingClientRect().height < 44).length,
      }
    })
    assert.ok(result.scrollBox[0] >= 0 && result.scrollBox[1] <= result.viewport - 16 + 1, `caja de tabla fuera de los márgenes a ${width} px: ${JSON.stringify(result)}`)
    assert.equal(result.clipped, false, `tabla recortada horizontalmente a ${width} px`)
    assert.ok(result.minHeaderFont >= 13, `encabezados de ${result.minHeaderFont}px a ${width} px`)
    assert.equal(result.uppercase, false, `encabezados en versalitas a ${width} px`)
    assert.equal(result.legendOverlapsZoom, false, `la leyenda tapa el control de zoom a ${width} px`)
    assert.ok(result.fictitious.length >= 1 && result.fictitious.every(Boolean), `aviso de datos ficticios visible a ${width} px`)
    assert.equal(result.smallControls, 0, `controles de 44 px a ${width} px`)
    if (width < 1024) assert.ok(result.legendGap >= 9 && result.legendGap <= 11, `leyenda a ${result.legendGap} px del mapa a ${width} px (10 px)`)
    if (width === 390) assert.ok(result.introToPeriod >= 15 && result.introToPeriod <= 17, `texto a «Período» a ${result.introToPeriod} px (16 px)`)
    assert.ok(result.metaGap >= 13 && result.metaGap <= 15, `fila de fechas a ${result.metaGap} px de .nb-head (14 px) a ${width} px`)
    assert.ok(result.rowMin >= 43.5, `filas del ranking de ${result.rowMin} px a ${width} px (44 px)`)
    assert.equal(result.rankNameSize, 15, `nombre del ranking de ${result.rankNameSize} px a ${width} px (15 px)`)
  }
  for (const width of [390, 1024, 1440]) await layoutChecks(width)
  checkpoint('3: aviso de ficticio visible; encabezados ≥ 13 px; tabla sin recorte; leyenda sin tapar el zoom; controles de 44 px (390, 1024 y 1440 px)')
  await d1.setViewport({ width: 1440, height: 1000 }); await delay(200)
  await audit(d1, 'Público')

  // Ranking completo a 1440 px: 14 barrios con casos en la respuesta de esta página (filas ficticias, sólo aquí).
  // Con las 10 primeras la lista no se desplaza, y abrir «Ver ranking completo» no cambia la altura del documento.
  const extraRows = (body, count) => {
    const template = body.items.find(item => item.cases > 0)
    const classOf = cases => body.classes.find(c => c.min <= cases && (c.max === null || cases <= c.max)).code
    const added = Array.from({ length: count }, (_, index) => {
      const cases = 40 - index * 2
      return { ...template, code: `prueba-${index + 1}`, name: `BARRIO DE PRUEBA ${index + 1}`, cases, class: classOf(cases) }
    })
    const all = [...body.items, ...added]
    const counted = all.filter(item => Number.isInteger(item.cases)).sort((a, b) => b.cases - a.cases).map((item, index) => ({ ...item, rank: index + 1 }))
    return { ...body, items: [...counted, ...all.filter(item => !Number.isInteger(item.cases))] }
  }
  const longBody = extraRows(publicNow, 14)
  overrideCounts = longBody
  await openPublic(d1, features)
  overrideCounts = null
  await d1.setViewport({ width: 1440, height: 1000 }); await delay(200)
  const listState = () => d1.$eval('.nb-ranking-list', l => ({ scroll: l.scrollHeight, client: l.clientHeight, rows: l.querySelectorAll('li').length }))
  const collapsed = await listState()
  assert.equal(collapsed.rows, rankingEntries(longBody.items, longBody.classes).length, 'la lista cerrada muestra las filas de rankingEntries')
  assert.ok(collapsed.scroll <= collapsed.client + 1, `ranking sin desplazarse a 1440 px: ${JSON.stringify(collapsed)}`)
  const heightBefore = await d1.evaluate(() => document.documentElement.scrollHeight)
  await clickButton(d1, 'Ver ranking completo', '.nb-ranking')
  await waitForText(d1, '.nb-ranking-toggle', 'Ver menos')
  const heightAfter = await d1.evaluate(() => document.documentElement.scrollHeight)
  assert.equal(heightAfter, heightBefore, `«Ver ranking completo» no cambia la altura de la página: ${heightBefore} → ${heightAfter}`)
  assert.equal((await listState()).rows, rankingEntries(longBody.items, longBody.classes, Infinity).length, 'ranking completo con todas las filas')
  checkpoint(`3: a 1440 px, ${collapsed.rows} filas sin desplazarse (${collapsed.scroll}/${collapsed.client} px); «Ver ranking completo» deja la página en ${heightBefore} px`)
  await openPublic(d1, features)

  // El bloque 3 en /mapa: cantidades desde 5 y «Menos de 5» al final, sin números de 1 a 4.
  await choosePublicBlock(d1, block3)
  const public3 = (await publicCounts(apiOn, 'epi_year=2026&block=3')).body
  assert.deepEqual(await rankingShown(d1), expectedRankingNames(public3.items, public3.classes))
  assert.deepEqual(await rankingLabels(d1), ['12 casos', '7 casos', '5 casos', 'Menos de 5', 'Menos de 5'])
  const public3Text = await d1.$eval('.nb', e => e.textContent)
  assert.ok(!/(^|\D)[1-4] casos? registrados?/.test(public3Text) && !/(^|\D)[1-4] casos?(\D|$)/.test(await d1.$eval('.nb-ranking', e => e.textContent)), 'el público no ve cantidades de 1 a 4')
  checkpoint('3: el bloque 3 en /mapa: 12, 7 y 5 casos y «Menos de 5» al final, sin números de 1 a 4')

  // ---- 3b · Buscador, ranking y mapa dan lo mismo; enlace compartible, historial, zoom y teclado (bloque 3: 12, 7, 5 y dos «Menos de 5»).
  const ranked3 = rankingEntries(public3.items, public3.classes)
  const [entryA, entryB] = ranked3
  const entryLow = ranked3.find(entry => entry.rank === null)
  const entryNone = public3.items.find(item => item.class === 'sin_casos')
  assert.ok(entryA && entryB && entryLow && entryNone, 'el bloque 3 trae barrios con cantidad, «Menos de 5» y «Sin casos»')
  const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const addressOf = page => { const url = new URL(page.url()); return { periodo: url.searchParams.get('periodo'), barrio: url.searchParams.get('barrio') } }
  const cardOf = page => page.$eval('.nb-card-zone', e => e.innerHTML)
  const rowsSelected = page => page.$$eval('.nb-rank-row[aria-current="true"] .nb-rank-name', nodes => nodes.map(node => node.textContent))
  const waitBarrio = (page, code) => page.waitForFunction(code => (new URL(location.href).searchParams.get('barrio') ?? '') === code, {}, code)
  const zoomOf = async page => (await mapFrame(page)).zoom
  const waitZoom = async (page, accept, what) => {
    for (let attempt = 0; attempt < 40; attempt++) { const zoom = await zoomOf(page); if (accept(zoom)) return zoom; await delay(100) }
    throw new Error(`el zoom no ${what}: ${await zoomOf(page)}`)
  }
  const emptyInput = async page => {
    await page.click('.nb-search input')
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control')
    await page.keyboard.press('Backspace')
  }
  const chooseBySearch = async (page, entry) => {
    await emptyInput(page)
    await page.keyboard.type(fold(entry.name))
    await page.waitForSelector('.nb-search [role="option"]')
    const options = await page.$$eval('.nb-search [role="option"] .nb-search-name', nodes => nodes.map(node => node.textContent))
    assert.ok(options.includes(entry.name), `el buscador ofrece «${entry.name}» al escribir su nombre sin tildes ni mayúsculas: ${options.join(' | ')}`)
    for (let step = 0; step < options.indexOf(entry.name); step++) await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await waitBarrio(page, entry.code)
    await waitForText(page, '.nb-card-zone', entry.name)
  }
  const chooseByRanking = async (page, entry) => {
    await page.evaluate(name => { const row = [...document.querySelectorAll('.nb-rank-row')].find(b => b.querySelector('.nb-rank-name').textContent === name); row.focus(); row.click() }, entry.name)
    await waitBarrio(page, entry.code)
    await waitForText(page, '.nb-card-zone', entry.name)
  }
  const boundaryOrder = await d1.evaluate(async () => (await (await fetch('/data/barrios_la_rioja_2025.geojson')).json()).features.map(f => f.properties.code))
  const chooseByMap = async (page, entry) => {
    await page.evaluate(index => document.querySelectorAll('.nb-map path.leaflet-interactive')[index].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })), boundaryOrder.indexOf(entry.code))
    await waitBarrio(page, entry.code)
    await waitForText(page, '.nb-card-zone', entry.name)
  }
  const clearByButton = async (page) => {
    await page.click('.nb-search-clear')
    await waitBarrio(page, '')
    await page.waitForFunction(() => !document.querySelector('.nb-card-zone')?.textContent)
  }

  // Enlace con un período anterior: lo abre sin elegir barrio.
  await d1.goto(`${origin}/mapa?periodo=2026-3`, { waitUntil: 'domcontentloaded' })
  await waitForMap(d1, features)
  await waitForText(d1, '.nb-meta', periodDates(public3.period))
  assert.equal(await d1.$eval('.nb-period select', s => s.value), '2026-3', 'el enlace abre el período pedido, no el más reciente')
  assert.equal(await d1.$eval('.nb-card-zone', e => e.textContent), '', 'sin barrio en el enlace no hay tarjeta')
  const historyBefore = await d1.evaluate(() => history.length)
  const zoomCity = await zoomOf(d1)

  await chooseBySearch(d1, entryA)
  const bySearch = { card: await cardOf(d1), rows: await rowsSelected(d1), address: addressOf(d1) }
  assert.deepEqual(bySearch.address, { periodo: '2026-3', barrio: entryA.code }, 'la dirección lleva período y barrio')
  assert.deepEqual(bySearch.rows, [entryA.name], 'la fila elegida del ranking')
  assert.ok(bySearch.card.includes('<strong>12</strong>') && bySearch.card.includes(periodLabel(public3.period)), 'la tarjeta trae cantidad y período')
  const zoomSelected = await waitZoom(d1, zoom => zoom > zoomCity, 'aumentó al elegir')
  assert.equal(await d1.evaluate(() => document.activeElement?.getAttribute('role')), 'combobox', 'el foco queda en el campo')
  assert.equal(await d1.$eval('.nb-search input', i => i.value), entryA.name, 'el campo muestra el nombre del barrio elegido')
  await clearByButton(d1)
  assert.equal(await d1.evaluate(() => document.activeElement?.getAttribute('role')), 'combobox', 'limpiar devuelve el foco al campo')
  assert.equal(await d1.$eval('.nb-search input', i => i.value), '')
  assert.deepEqual(addressOf(d1), { periodo: '2026-3', barrio: null }, 'limpiar quita el barrio de la dirección')
  await waitZoom(d1, zoom => Math.abs(zoom - zoomCity) < 0.01, 'volvió al encuadre de la ciudad al limpiar')

  await chooseByRanking(d1, entryA)
  assert.equal(await d1.evaluate(() => document.activeElement?.classList.contains('nb-rank-row')), true, 'el foco queda en el botón del ranking')
  const byRanking = { card: await cardOf(d1), rows: await rowsSelected(d1), address: addressOf(d1) }
  assert.deepEqual(byRanking, bySearch, 'elegir desde el ranking da lo mismo que desde el buscador')
  await waitZoom(d1, zoom => zoom > zoomCity, 'aumentó al elegir desde el ranking')
  await clearByButton(d1)

  await chooseByMap(d1, entryA)
  const byMap = { card: await cardOf(d1), rows: await rowsSelected(d1), address: addressOf(d1) }
  assert.deepEqual(byMap, bySearch, 'elegir con un clic en el mapa da lo mismo que desde el buscador')
  const zoomByMap = await waitZoom(d1, zoom => zoom > zoomCity, 'aumentó con un clic en el mapa')
  assert.ok(zoomByMap >= zoomSelected - 1, 'el clic en el mapa acerca como el buscador')
  checkpoint('3b: buscador, ranking y clic en el mapa dan la misma tarjeta, fila y dirección (?periodo=…&barrio=…); el zoom aumenta al elegir y vuelve al limpiar')

  // Cambiar de período conserva el barrio y la dirección lo sigue.
  await choosePublicBlock(d1, block12)
  await d1.waitForFunction(() => new URL(location.href).searchParams.get('periodo') === '2026-12')
  assert.deepEqual(addressOf(d1), { periodo: '2026-12', barrio: entryA.code }, 'al cambiar de período la dirección conserva el barrio')
  assert.ok((await d1.$eval('.nb-card-zone', e => e.textContent)).includes(entryA.name), 'el barrio elegido sigue en la tarjeta')
  await choosePublicBlock(d1, block3)
  await d1.waitForFunction(() => new URL(location.href).searchParams.get('periodo') === '2026-3')
  assert.deepEqual(addressOf(d1), { periodo: '2026-3', barrio: entryA.code })
  await chooseByRanking(d1, entryB)
  assert.equal(await d1.evaluate(() => history.length), historyBefore, 'elegir y cambiar de período no suman entradas al historial')
  checkpoint('3b: cambiar de período conserva el barrio; la dirección se reemplaza sin sumar entradas al historial')

  // Barrio de «Menos de 5» y «Sin casos»: la tarjeta nunca muestra un número de 1 a 4.
  await chooseByRanking(d1, entryLow)
  assert.ok((await d1.$eval('.nb-card-zone', e => e.textContent)).includes('Menos de 5 casos registrados'))
  assert.ok(!/(^|\D)[1-4] casos?/.test(await d1.$eval('.nb-card-zone', e => e.textContent)))
  await clearByButton(d1)

  // Copiar enlace: con permiso del portapapeles confirma 3 s; si falla, deja la dirección lista para copiar.
  await browser.defaultBrowserContext().overridePermissions(origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write'])
  await d1.bringToFront()
  await chooseBySearch(d1, entryA)
  const shared = `${origin}/mapa?periodo=2026-3&barrio=${entryA.code}`
  assert.equal(await d1.$eval('.nb-card-zone .nb-copy', b => b.textContent), 'Copiar enlace a este barrio')
  await clickButton(d1, 'Copiar enlace a este barrio', '.nb-card-zone')
  await waitForText(d1, '.nb-copy', 'Enlace copiado')
  assert.equal(await d1.$eval('.nb-card-zone [role="status"]', e => e.textContent), 'Enlace copiado')
  assert.equal(await d1.evaluate(() => navigator.clipboard.readText()), shared, 'copia la dirección del barrio y el período')
  await d1.waitForFunction(() => document.querySelector('.nb-copy')?.textContent === 'Copiar enlace a este barrio', { timeout: 6000 })
  await d1.evaluate(() => { Object.defineProperty(navigator.clipboard, 'writeText', { value: () => Promise.reject(new Error('sin permiso')), configurable: true }) })
  await clickButton(d1, 'Copiar enlace a este barrio', '.nb-card-zone')
  await d1.waitForSelector('.nb-copy-manual input[readonly]')
  const manual = await d1.$eval('.nb-copy-manual input', i => ({ value: i.value, selected: i.selectionStart === 0 && i.selectionEnd === i.value.length, label: i.closest('label').textContent.trim() }))
  assert.deepEqual(manual, { value: shared, selected: true, label: 'Copiá este enlace' })
  checkpoint('3b: «Copiar enlace a este barrio» confirma «Enlace copiado»; sin portapapeles muestra la dirección ya seleccionada')

  // Sólo teclado: Tab llega al campo (un solo punto de Tab), flechas con vuelta, Enter, Escape y Tab.
  await d1.reload({ waitUntil: 'domcontentloaded' })
  await waitForMap(d1, features)
  await waitForText(d1, '.nb-card-zone', entryA.name)
  await emptyInput(d1)
  await d1.keyboard.type('zzzz')
  await waitForText(d1, '.nb-search', 'No encontramos ese barrio')
  assert.ok((await d1.$eval('.nb-search', e => e.textContent)).includes('Probá con otra parte del nombre o elegilo en el mapa.'))
  assert.equal(await d1.$eval('.nb-search [role="status"]', e => e.textContent), 'Sin resultados')
  assert.equal(await d1.$eval('.nb-search input', i => i.getAttribute('aria-expanded')), 'false')
  await d1.keyboard.press('Escape')
  assert.ok(!(await d1.$eval('.nb-search', e => e.textContent)).includes('No encontramos'), 'Escape cierra el aviso')
  assert.equal(await d1.$eval('.nb-search input', i => i.value), 'zzzz', 'el primer Escape no borra el texto')
  await d1.keyboard.press('Escape')
  assert.equal(await d1.$eval('.nb-search input', i => i.value), '', 'el segundo Escape borra el texto')
  await d1.keyboard.type('a')
  await d1.waitForSelector('.nb-search [role="listbox"]')
  const listbox = await d1.evaluate(() => {
    const input = document.querySelector('.nb-search input')
    const options = [...document.querySelectorAll('.nb-search [role="option"]')]
    return { expanded: input.getAttribute('aria-expanded'), controls: input.getAttribute('aria-controls') === document.querySelector('.nb-search [role="listbox"]').id,
      active: input.getAttribute('aria-activedescendant'), ids: options.map(o => o.id), count: options.length,
      hints: options.map(o => o.querySelector('.nb-search-hint')?.textContent ?? ''), heights: options.map(o => Math.round(o.getBoundingClientRect().height)),
      status: document.querySelector('.nb-search [role="status"]').textContent }
  })
  assert.ok(listbox.count >= 2 && listbox.count <= 6, `hasta 6 opciones: ${listbox.count}`)
  assert.equal(listbox.expanded, 'true'); assert.ok(listbox.controls)
  assert.equal(listbox.active, listbox.ids[0], 'la primera opción queda activa')
  assert.ok(listbox.heights.every(height => height >= 44), 'opciones de 44 px')
  assert.equal(listbox.status, `${listbox.count} resultados`)
  assert.ok(listbox.hints.every(hint => hint === '' || /^(\d{2,} casos|[5-9] casos|Menos de 5|Sin casos)$/.test(hint)), `las opciones nunca muestran de 1 a 4 casos ni un total: ${listbox.hints.join(' | ')}`)
  await d1.keyboard.press('ArrowUp')
  assert.equal(await d1.$eval('.nb-search input', i => i.getAttribute('aria-activedescendant')), listbox.ids.at(-1), 'ArrowUp desde la primera da la vuelta a la última')
  await d1.keyboard.press('ArrowDown')
  assert.equal(await d1.$eval('.nb-search input', i => i.getAttribute('aria-activedescendant')), listbox.ids[0], 'ArrowDown desde la última da la vuelta a la primera')
  await d1.keyboard.press('ArrowDown')
  const second = await d1.$eval('.nb-search [role="option"][aria-selected="true"] .nb-search-name', e => e.textContent)
  await d1.keyboard.press('Enter')
  await waitForText(d1, '.nb-card-zone', second)
  assert.equal(await d1.$eval('.nb-search input', i => i.value), second, 'Enter elige la opción activa')
  await emptyInput(d1)
  await d1.keyboard.type('b')
  await d1.waitForSelector('.nb-search [role="listbox"]')
  await d1.keyboard.press('Tab')
  await d1.waitForFunction(() => !document.querySelector('.nb-search [role="listbox"]'))
  assert.equal(await d1.$eval('.nb-search input', i => i.value), second, 'Tab cierra sin elegir y vuelve al barrio elegido')
  assert.ok((await d1.$eval('.nb-card-zone', e => e.textContent)).includes(second))
  // Cantidad en cada opción: «12 casos» para A, «Menos de 5» y «Sin casos» para los otros.
  for (const [entry, hint] of [[entryA, '12 casos'], [entryLow, 'Menos de 5'], [{ name: displayName(entryNone.name) }, 'Sin casos']]) {
    await emptyInput(d1)
    await d1.keyboard.type(fold(entry.name))
    await d1.waitForSelector('.nb-search [role="option"]')
    const found = await d1.$$eval('.nb-search [role="option"]', (nodes, name) => nodes.filter(n => n.querySelector('.nb-search-name').textContent === name).map(n => n.querySelector('.nb-search-hint')?.textContent), entry.name)
    assert.deepEqual(found, [hint], `la opción de «${entry.name}» dice «${hint}»`)
    await d1.keyboard.press('Escape')
  }
  await d1.keyboard.press('Escape')
  checkpoint('3b: el buscador se maneja sólo con teclado (flechas con vuelta, Enter, Escape, Tab); las opciones dicen «N casos», «Menos de 5» o «Sin casos»')

  // Enlaces: período y barrio se restauran; un barrio desconocido o valores inválidos se ignoran; un período despublicado abre el más reciente.
  await d1.goto(`${origin}/mapa?periodo=2026-3&barrio=${entryB.code}`, { waitUntil: 'domcontentloaded' })
  await waitForMap(d1, features)
  await waitForText(d1, '.nb-card-zone', entryB.name)
  assert.equal(await d1.$eval('.nb-period select', s => s.value), '2026-3')
  assert.deepEqual(await rowsSelected(d1), [entryB.name])
  await waitZoom(d1, zoom => zoom > zoomCity, 'aumentó al abrir un enlace con barrio')
  assert.equal(await d1.$('.predictive-moved'), null, 'periodo y barrio no activan el aviso del visor')
  await d1.goto(`${origin}/mapa?periodo=2026-3&barrio=barrio-que-no-existe`, { waitUntil: 'domcontentloaded' })
  await waitForMap(d1, features)
  await waitForText(d1, '.nb-meta', periodDates(public3.period))
  await waitBarrio(d1, '')
  assert.equal(await d1.$eval('.nb-card-zone', e => e.textContent), '', 'un barrio desconocido se ignora')
  assert.equal(addressOf(d1).periodo, '2026-3')
  await d1.goto(`${origin}/mapa?periodo=abc&barrio=%3Cscript%3E`, { waitUntil: 'domcontentloaded' })
  await waitForMap(d1, features)
  await waitForText(d1, '.nb-meta', periodDates(publicNow.period))
  assert.equal(await d1.$eval('.nb-card-zone', e => e.textContent), '', 'valores con otra forma se ignoran')
  assert.equal(await d1.$('.predictive-moved'), null)
  assert.equal(new URL(d1.url()).pathname, '/mapa', 'valores inválidos no llevan al visor predictivo')
  await d1.goto(`${origin}/mapa?periodo=2025-5&barrio=${entryA.code}`, { waitUntil: 'domcontentloaded' })
  await waitForMap(d1, features)
  await waitForText(d1, '.nb-period-status', 'Ese período ya no está publicado.')
  await waitForText(d1, '.nb-meta', periodDates(publicNow.period))
  assert.ok((await d1.$eval('.nb-card-zone', e => e.textContent)).includes(entryA.name), 'con un período despublicado el barrio se conserva')
  await d1.waitForFunction(() => new URL(location.href).searchParams.get('periodo') === '2026-12')
  checkpoint('3b: un enlace restaura período y barrio; un barrio desconocido o valores inválidos se ignoran sin errores; un período despublicado abre el más reciente con su aviso')

  // Una columna: sin desborde a 375 px, controles de 44 px y, al elegir desde el ranking, la tarjeta pasa a la vista.
  await d1.goto(`${origin}/mapa?periodo=2026-3`, { waitUntil: 'domcontentloaded' })
  await waitForMap(d1, features)
  await waitForText(d1, '.nb-meta', periodDates(public3.period))
  for (const width of [375, 390]) {
    await d1.setViewport({ width, height: 800 }); await delay(300)
    assert.ok(await noHorizontalScroll(d1), `/mapa sin desborde horizontal a ${width} px`)
  }
  await d1.setViewport({ width: 375, height: 800 }); await delay(300)
  await d1.evaluate(() => document.querySelector('.nb-ranking').scrollIntoView())
  await chooseByRanking(d1, entryB)
  await d1.waitForFunction(() => { const box = document.querySelector('.nb-card-zone').getBoundingClientRect(); return box.top >= -1 && box.bottom <= innerHeight + 1 }, { timeout: 5000 })
    .catch(async error => { throw new Error(`la tarjeta no pasó a la vista: ${JSON.stringify(await d1.evaluate(() => ({ box: document.querySelector('.nb-card-zone').getBoundingClientRect().toJSON(), scrollY, innerHeight, column: matchMedia('(max-width: 1023.98px)').matches, hidden: document.hidden })))}`, { cause: error }) })
  assert.equal(await d1.evaluate(() => document.activeElement?.classList.contains('nb-rank-row')), true, 'el foco queda en el botón del ranking')
  const small = await d1.$$eval('.nb-search input, .nb-search-clear, .nb-copy, .nb-rank-row', nodes => nodes.filter(n => n.getBoundingClientRect().height < 43.5).map(n => n.className))
  assert.deepEqual(small, [], 'controles de 44 px a 375 px')
  assert.ok(await noHorizontalScroll(d1), 'sin desborde con un barrio elegido a 375 px')
  await shoot(d1, 'd1-public-buscador-barrio')
  await d1.setViewport({ width: 1440, height: 1000 }); await delay(200)
  checkpoint('3b: a 375 px sin desborde, controles de 44 px y la tarjeta pasa a la vista al elegir desde el ranking')

  // ---- 4 · Retirar un caso contado: lo público no cambia; el admin ve «Hay cambios sin publicar»; actualizar lo refleja.
  const withdrawn = await adminCall(apiOn, `/cases/${seed.withdraw_case_id}`, { method: 'PATCH', body: { status: 'retirado' } })
  assert.equal(withdrawn.status, 200, 'caso retirado por la API')
  const topName = names[Object.keys(seed.cases['2026-3'])[0]]
  await openPublic(d1, features)
  await choosePublicBlock(d1, block3)
  assert.equal((await rankingShown(d1))[0], `1 ${displayName(topName)}`)
  assert.equal((await rankingLabels(d1))[0], '12 casos', 'la foto publicada no cambia al retirar un caso')
  await d3.goto(`${origin}/admin/situacion/publico`, { waitUntil: 'domcontentloaded' })
  await d3.waitForSelector('.publico-layout')
  await chooseAdminBlock(d3, block3)
  await waitBadge(d3, 'Hay cambios sin publicar')
  assert.equal(await d3.$eval('.publico-publish', b => b.classList.contains('ui-button-primary')), true, '«Actualizar publicación» como primario si hay cambios')
  await clickButton(d3, 'Actualizar publicación', '.publico-status')
  await waitResult(d3, `Se actualizó la publicación de ${periodLabel(block3)}.`)
  await waitBadge(d3, 'Publicado el ')
  assert.equal(await d3.$eval('.publico-publish', b => b.disabled), false, 'siempre habilitado cuando está publicado')
  await openPublic(d1, features)
  await choosePublicBlock(d1, block3)
  assert.equal((await rankingLabels(d1))[0], '11 casos', 'actualizar refleja el caso retirado')
  checkpoint('4: retirar un caso no cambia lo público; el admin ve «Hay cambios sin publicar»; actualizar lo lleva a /mapa (12 → 11)')

  // ---- 5 · Apagar el ranking, actualizar y comprobar que desaparece de /mapa.
  await d3.goto(`${origin}/admin/situacion/publico`, { waitUntil: 'domcontentloaded' })
  await d3.waitForSelector('.publico-layout')
  await chooseAdminBlock(d3, block3)
  await d3.waitForSelector('.publico-preview .nb-ranking')
  await d3.click('.publico-status .publico-switch span')
  await d3.waitForFunction(() => !document.querySelector('.publico-preview .nb-ranking'))
  await waitBadge(d3, 'Hay cambios sin publicar')
  assert.ok((await d3.$eval(`#${await d3.$eval('.publico-switch input', i => i.getAttribute('aria-describedby'))}`, e => e.textContent)).includes('al publicar o actualizar'), 'ayuda del interruptor')
  await clickButton(d3, 'Actualizar publicación', '.publico-status')
  await waitResult(d3, `Se actualizó la publicación de ${periodLabel(block3)}.`)
  await waitBadge(d3, 'Publicado el ')
  assert.equal((await publicCounts(apiOn, 'epi_year=2026&block=3')).body.show_ranking, false)
  await openPublic(d1, features)
  await choosePublicBlock(d1, block3)
  assert.equal(await d1.$('.nb-ranking'), null, 'sin ranking en /mapa para el bloque 3')
  await choosePublicBlock(d1, block12)
  await d1.waitForSelector('.nb-ranking')
  checkpoint('5: el ranking apagado y actualizado desaparece de /mapa sólo en ese bloque')

  // ---- 6 · Despublicar con confirmación en la misma tarjeta: deja de verse en /mapa.
  await d3.goto(`${origin}/admin/situacion/publico`, { waitUntil: 'domcontentloaded' })
  await d3.waitForSelector('.publico-layout')
  await chooseAdminBlock(d3, block3)
  await clickButton(d3, 'Despublicar', '.publico-status')
  await d3.waitForSelector('.publico-confirm')
  const question = await d3.evaluate(() => ({ text: document.activeElement?.textContent, inside: Boolean(document.activeElement?.closest('.publico-confirm')) }))
  assert.deepEqual(question, { text: `¿Quitar ${periodLabel(block3)} del mapa público?`, inside: true }, 'el foco va a la confirmación')
  assert.equal(await d3.$eval('.publico-withdraw', b => b.getAttribute('aria-expanded')), 'true')
  await clickButton(d3, 'Cancelar', '.publico-confirm')
  await d3.waitForFunction(() => !document.querySelector('.publico-confirm'))
  assert.equal(await d3.evaluate(() => document.activeElement?.classList.contains('publico-withdraw')), true, 'el foco vuelve a «Despublicar» al cancelar')
  await clickButton(d3, 'Despublicar', '.publico-status')
  await d3.waitForSelector('.publico-confirm')
  await shoot(d3, 'd3-admin-confirmar')
  await audit(d3, 'Confirmación')
  await clickButton(d3, 'Sí, despublicar', '.publico-confirm')
  await waitResult(d3, `${periodLabel(block3)} se quitó del mapa público.`)
  await waitBadge(d3, 'No publicado')
  assert.equal(await d3.$$eval('.publico-withdraw, .publico-link', n => n.length), 0)
  assert.equal((await publicCounts(apiOn, 'epi_year=2026&block=3')).status, 404)
  await openPublic(d1, features)
  assert.equal(await d1.$('.nb-period select'), null, 'con un solo bloque el período va como texto')
  assert.ok((await d1.$eval('.nb-period', e => e.textContent)).includes(periodLabel(block12)))
  checkpoint('6: despublicar pide confirmación (foco a la pregunta y de vuelta al cancelar) y el bloque 3 deja de verse en /mapa')

  // ---- 7 · Publicación desactivada: aviso, botón deshabilitado y vista previa visible; /mapa sólo con delimitación.
  const dOff = await openPage(off.port)
  await login(dOff)
  await waitForText(dOff, '.publico-disabled', DISABLED_TEXT)
  assert.equal(await dOff.$eval('.publico-publish', b => b.disabled), true, 'botón de publicar deshabilitado')
  await dOff.waitForSelector('.publico-preview .nb-map')
  assert.equal(await dOff.$$eval('.publico-link', n => n.length), 0)
  checkpoint('7: con la publicación desactivada, aviso y botón deshabilitado; la vista previa se ve')
  await shoot(dOff, 'd3-admin-off')
  await audit(dOff, 'Admin desactivado')
  const dOffPublic = await openPage(off.port)
  await dOffPublic.goto(`${origin}/mapa?ver=barrios`, { waitUntil: 'domcontentloaded' })
  await waitForText(dOffPublic, '.nb-empty', NOT_PUBLISHED_TEXT)
  checkpoint('7: /mapa con la publicación desactivada muestra sólo la delimitación')

  // Enlace desde la pantalla A (encabezado).
  await d3.goto(`${origin}/admin/situacion`, { waitUntil: 'domcontentloaded' })
  await d3.waitForSelector('.situation-actions')
  assert.equal(await d3.$eval('.situation-actions a[href="/admin/situacion/publico"]', a => a.textContent), 'Así lo verá el público')
  checkpoint('A: el encabezado enlaza a «Así lo verá el público»')

  // ---- 8 · Sesión revocada en el servidor: el siguiente pedido vuelve al ingreso.
  await d3.goto(`${origin}/admin/situacion/publico`, { waitUntil: 'domcontentloaded' })
  await d3.waitForSelector('.publico-layout')
  sessionRevoked = true
  const logout = await fetch(`${apiOn}/api/v1/admin/session/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
  assert.equal(logout.status, 204)
  await d3.select('.publico-field select', `${block3.epi_year}-${block3.block}`)
  await d3.waitForSelector('.admin-login')
  await waitForText(d3, 'body', REVOKED)
  assert.equal(await d3.evaluate(() => sessionStorage.getItem('sigard_admin_token')), null)
  checkpoint('8: sesión revocada: el siguiente pedido vuelve al ingreso con el aviso')

  assert.deepEqual(errors, [], 'sin errores de consola ni de página')
  assert.deepEqual([...new Set(external)], [], 'sin peticiones externas')
  assert.deepEqual(radioRequests, [], '/mapa no pide datos por radio')
  checkpoint('/mapa no pidió territorial_context.geojson, experimental_spatial_history.geojson ni /api/v1/public/weeks')
  const receipt = {
    status: 'passed', label, source: 'generated_fictional_only', sqlite: true, postgis: false,
    modes: { publication: 'on', disabled: 'off' }, checks, expected_misses: expectedMisses.length, browser_errors: errors,
  }
  await writeFile(resolve(output, 'receipt.private.json'), JSON.stringify(receipt, null, 2))
  console.log(JSON.stringify(receipt, null, 2))
} finally {
  await browser?.close()
  await fixtureOn?.stop()
  await fixtureOff?.stop()
  await vite?.stop().catch(error => { console.error('Owned Vite cleanup:', error.message) })
}
