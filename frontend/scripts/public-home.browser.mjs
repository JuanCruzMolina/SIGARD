// Browser check of the public home page (Inicio) and of Ayuda y reportes (/prevencion) at 390 px
// and desktop. Owns its Vite (5175) and two disposable loopback APIs, both with the versioned public
// prevention guidance: one with the generated fictional activity package and a disabled one (404);
// Inicio must look the same in both (it shows no figures).
// Screenshots go to frontend/.tmp/public-home-review/<label>/ (ignored by Git); data/ is never written.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN_API_PORTS, proxyRequest } from './browser-proxy.mjs'
import { newRunDirectory, runLabel } from './private-output.mjs'
import { auditAccessibility } from './browser-a11y.mjs'
import { spawnOwned } from './dev.mjs'
import { blockItemCount, CONTENT_PENDING, INTRO_SLUGS, parseRestrictedMarkdown } from '../src/services/preventionContent.mjs'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.SIGARD_BROWSER_MODULE || 'puppeteer')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputBase = resolve(root, 'frontend/.tmp/public-home-review')
const origin = 'http://127.0.0.1:5175'
const delay = ms => new Promise(r => setTimeout(r, ms))
const report = { checks: [], pageErrors: [], external: [], accessibility: [], fold: [], images: [], layout: [], fixture: 'generated fictional activity package + versioned public prevention guidance (+ fictional intro/extra sections in one check)' }
const check = async (name, run) => { await run(); report.checks.push(name) }

function startApi(fixture) {
  const args = ['-B', 'backend/tests/browser_activity_fixture.py', '--prevention', ...(fixture ? ['--fixture'] : [])]
  const child = spawn(resolve(root, 'backend/.venv/Scripts/python.exe'), args,
    { cwd: root, env: { ...process.env, SIGARD_BROWSER_FRONTEND_URL: origin }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  let errors = ''
  child.stderr.on('data', d => { errors += d })
  const closed = new Promise(r => child.once('exit', r))
  const ready = new Promise((resolveReady, reject) => {
    let out = ''
    const timer = setTimeout(() => reject(new Error('No inició la API ficticia')), 30000)
    child.stdout.on('data', d => { out += d; if (out.includes('\n')) { clearTimeout(timer); resolveReady(JSON.parse(out.split('\n')[0])) } })
    child.once('exit', () => { clearTimeout(timer); reject(new Error(`La API ficticia terminó: ${errors}`)) })
  })
  return { ready, errors: () => errors, async stop() { child.stdin.end('stop\n'); if (!await Promise.race([closed.then(() => true), delay(5000).then(() => false)])) child.kill() } }
}

async function openPage(browser, port) {
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', e => report.pageErrors.push(e.message))
  await page.setRequestInterception(true)
  page.on('request', request => {
    const url = new URL(request.url())
    if (ADMIN_API_PORTS.includes(url.port) && addExtra && url.pathname === '/api/v1/public/prevention' && request.method() === 'GET') return preventionWithExtra(request, port)
    if (ADMIN_API_PORTS.includes(url.port) && url.pathname.startsWith('/api/v1/')) return proxyRequest(request, `http://127.0.0.1:${port}${url.pathname}${url.search}`)
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) && url.protocol.startsWith('http')) { report.external.push(url.origin); return request.abort() }
    return request.continue()
  })
  return page
}

// Layout and readability at one width: no horizontal scroll, nothing cut, body text >= 16 px, AA contrast.
async function layout(page, context) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `desborde horizontal (${context})`)
  const clipped = await page.evaluate(() => [...document.querySelectorAll('.public-home *')]
    .filter(e => !e.closest('svg') && e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.className || e.tagName).slice(0, 5))
  assert.deepEqual(clipped, [], `elementos cortados (${context})`)
  const small = await page.evaluate(() => [...document.querySelectorAll('.public-home p, .public-home li, .public-home a, .public-home small, .public-home span, .public-home button')]
    .filter(e => !e.closest('svg') && e.textContent.trim() && e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < 16)
    .map(e => `${e.tagName}.${e.className}: ${getComputedStyle(e).fontSize}`).slice(0, 5))
  assert.deepEqual(small, [], `texto menor a 16 px (${context})`)
  const audit = await auditAccessibility(page, '.public-home')
  report.accessibility.push({ context, unnamed: audit.unnamed.length, lowContrast: audit.lowContrast })
  assert.deepEqual(audit.unnamed, [], `controles sin nombre (${context})`)
  assert.deepEqual(audit.lowContrast, [], `contraste insuficiente (${context})`)
}

const inViewport = (page, selector) => page.$eval(selector, e => { const r = e.getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 })
// Entirely inside the first screen, without scrolling, leaving `margin` px free below it.
const aboveFold = async (page, selector, margin = 0) => {
  const box = await page.$eval(selector, e => { const r = e.getBoundingClientRect(); return { scrollY, top: Math.round(r.top), bottom: Math.round(r.bottom), width: innerWidth, height: innerHeight } })
  report.fold.push({ selector, margin, ...box })
  return box.scrollY === 0 && box.top >= 0 && box.bottom <= box.height - margin
}
const PHONE = { width: 390, height: 844 }
// 390×844 keeps at least 24 px free under the alarm strip; the smaller phones only need it to fit.
const PHONE_MARGIN = 24
const SMALL_PHONES = [{ width: 360, height: 740 }, { width: 375, height: 667 }]
const viewport = width => (width === 390 ? PHONE : { width, height: 900 })

// Small phones: alarm strip and emergency call without scrolling, the three accesses kept and the
// header photo hidden (up to 600 px).
async function smallPhoneChecks(page, label, { call }) {
  for (const size of SMALL_PHONES) {
    await page.setViewport(size)
    await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('[data-testid="alarm-strip"]')
    const where = `${size.width}×${size.height} (${label})`
    assert.equal(await page.$$eval('nav[aria-label="Accesos principales"] a', n => n.filter(e => e.getClientRects().length).length), 3, `tres accesos en ${where}`)
    assert.equal(await page.$eval('.home-photo-header', e => getComputedStyle(e).display), 'none', `sin foto de encabezado en ${where}`)
    assert.ok(await aboveFold(page, '[data-testid="alarm-strip"]'), `franja de alarma sin scroll en ${where}: ${JSON.stringify(report.fold.at(-1))}`)
    if (call) assert.ok(await aboveFold(page, '[data-testid="alarm-call"]'), `botón de emergencia sin scroll en ${where}: ${JSON.stringify(report.fold.at(-1))}`)
    await layout(page, `${label}-${size.width}x${size.height}`)
  }
}

// Shared by both API states: alarm strip above the fold on a phone, every section complete (no
// preview, no «Ver todo»), the scope sentence of the symptoms block, no figures block, folded
// sources and a footer without MVP texts.
async function commonChecks(page, width, published, { call }) {
  const order = await page.$$eval('.public-home > section', n => n.map(e => e.id))
  // "Sobre SIGARD" lives in the site footer; "La ciudad en números" was removed.
  assert.deepEqual(order, ['hoy', 'sintomas', 'reporte', 'contactos'])
  assert.equal(await page.$('#datos'), null, 'sin bloque «La ciudad en números»')
  assert.doesNotMatch(await page.$eval('.public-home', e => e.textContent), /La ciudad en números|Datos ficticios de demostración|Calendario de temporada/)
  assert.equal(await page.$eval('[data-testid="home-subtitle"]', e => e.textContent), 'Cómo prevenirlo, qué síntomas observar y cómo avisar sobre un posible criadero.')
  assert.equal(await page.$eval('.public-home > header + aside', e => e.dataset.testid), 'alarm-strip')
  const strip = await page.$eval('[data-testid="alarm-strip"]', e => e.textContent)
  const alarm = published.find(section => section.slug === 'signos-alarma')
  assert.ok(strip.startsWith(`${alarm.title}:`), 'franja con el título publicado')
  if (call) {
    assert.match(await page.$eval('[data-testid="alarm-call"]', e => e.getAttribute('href')), /^tel:\d+$/)
    if (width === 390) assert.ok(await aboveFold(page, '[data-testid="alarm-call"]', PHONE_MARGIN), `botón de emergencia visible sin scroll en 390 px: ${JSON.stringify(report.fold.at(-1))}`)
  }
  if (width === 390) assert.ok(await aboveFold(page, '[data-testid="alarm-strip"]', PHONE_MARGIN), `franja de alarma visible sin scroll en 390 px, con ${PHONE_MARGIN} px libres: ${JSON.stringify(report.fold.at(-1))}`)
  // Every published item of every card, nothing cut.
  for (const slug of ['prevencion', 'control-vectorial', 'sintomas', 'consejos-medicos', 'signos-alarma']) {
    const section = published.find(item => item.slug === slug)
    const total = parseRestrictedMarkdown(section.body).reduce((sum, block) => sum + (block.type === 'list' ? block.items.length : 0), 0)
    assert.equal(await page.$$eval(`article[data-slug="${slug}"] > ul > li`, n => n.length), total, `${slug} completo`)
  }
  assert.ok(blockItemCount(parseRestrictedMarkdown(published.find(section => section.slug === 'prevencion').body)) > 3, 'la prevención tiene más de 3 ítems')
  assert.equal(await page.$$eval('[data-testid="see-all"]', n => n.length), 0)
  assert.doesNotMatch(await page.$eval('.public-home', e => e.textContent), /Ver todo/)
  assert.equal(await page.$eval('#sintomas [data-testid="diagnosis-note"]', e => e.textContent), 'SIGARD brinda orientación general; no realiza diagnósticos.')
  assert.match(await page.$eval('[data-testid="diagnosis-note"]', e => getComputedStyle(e).fontWeight), /^(600|700)$/)
  // The versioned guidance publishes no intro sections: nothing is shown, never the pending text.
  assert.equal(await page.$('.home-intro, .home-principle, #mas-informacion'), null)
  assert.ok(!(await page.$eval('.public-home', e => e.textContent)).includes(CONTENT_PENDING))
  assert.match(await page.$eval('details.home-sources summary', e => e.textContent), /^Fuentes oficiales \(\d+\)$/)
  assert.equal(await page.$eval('details.home-sources', e => e.open), false)
  assert.equal(await page.$$eval('[data-testid="contacts-reviewed"]', n => n.length), 1)
  assert.ok((await page.$$eval('[data-testid="urgent-contacts"] a.home-call', n => n.length)) >= 1)
  const footer = await page.$eval('.site-footer', e => e.textContent)
  assert.doesNotMatch(footer, /Último corte epidemiológico disponible|Fuente técnica|respaldo estático local/)
  assert.match(footer, /No es un servicio oficial del Municipio ni del Ministerio de Salud y no reemplaza la consulta médica./)
  assert.doesNotMatch(await page.evaluate(() => document.body.textContent), /prototipo|Demostración local|Prototipo académico/i)
  assert.equal(await page.$$eval('.public-home h2', n => n.filter(e => e.previousElementSibling?.classList.contains('home-eyebrow')).length), 4)
  // Section backgrounds of the design: page, mint band (symptoms), white band (report), page.
  const backgrounds = await page.$$eval('.public-home > section', n => n.map(e => getComputedStyle(e).backgroundColor))
  assert.deepEqual(backgrounds, ['rgba(0, 0, 0, 0)', 'rgb(234, 244, 240)', 'rgb(255, 255, 255)', 'rgba(0, 0, 0, 0)'])
}

// Card layout of the design. 1440 px: prevention card on the whole row with its list in three
// columns, vector control and personal protection side by side below (same height), the three care
// cards of the same height. 390 px: one column everywhere.
async function cardLayout(page, width) {
  const boxes = await page.evaluate(() => {
    const box = selector => { const e = document.querySelector(selector); if (!e) return null; const r = e.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height) } }
    const columns = selector => getComputedStyle(document.querySelector(selector)).gridTemplateColumns.split(' ').length
    return { grid: box('#hoy .home-cards.numbered'), prevention: box('article[data-slug="prevencion"]'), vector: box('article[data-slug="control-vectorial"]'),
      protection: box('#hoy .home-protection'), listColumns: columns('article[data-slug="prevencion"] > ul'),
      care: [...document.querySelectorAll('.home-cards.care > article')].map(e => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top + scrollY), height: Math.round(r.height) } }) }
  })
  report.layout.push({ width, ...boxes })
  const { grid, prevention, vector, protection, care } = boxes
  assert.ok(protection, 'tarjeta «Protección personal» presente')
  assert.equal(prevention.width, grid.width, `prevención a todo el ancho (${width})`)
  if (width === 1440) {
    assert.equal(boxes.listColumns, 3, 'lista de prevención en 3 columnas')
    assert.ok(vector.top > prevention.top + prevention.height - 1 && protection.top === vector.top, 'control vectorial y protección en la fila de abajo')
    assert.ok(protection.left > vector.left + vector.width - 1, 'protección a la derecha del control vectorial')
    assert.equal(vector.height, protection.height, 'misma altura en la fila de dos')
    assert.ok(Math.abs(vector.width - protection.width) <= 1 && vector.width < grid.width / 2, 'dos columnas iguales')
    assert.equal(new Set(care.map(card => card.top)).size, 1, 'tarjetas de síntomas en una fila')
    assert.equal(new Set(care.map(card => card.height)).size, 1, 'tarjetas de síntomas de igual altura')
  } else {
    assert.equal(boxes.listColumns, 1, 'lista de prevención en 1 columna')
    for (const card of [vector, protection]) assert.deepEqual([card.left, card.width], [grid.left, grid.width], 'una columna en el celular')
    assert.ok(vector.top > prevention.top && protection.top > vector.top, 'tarjetas apiladas')
    assert.equal(new Set(care.map(card => card.left)).size, 1, 'síntomas apilados')
  }
}

// Photos: every image has alt text or is marked decorative (alt="" inside aria-hidden), all load lazily
// (the header photo is hidden up to 600 px and never downloaded there), none in the alarm strip or signs,
// all served by the site itself; total weight of the photos shown is reported.
async function photoChecks(page, width) {
  const images = await page.$$eval('.public-home img', n => n.map(e => ({ src: e.currentSrc || e.src, alt: e.getAttribute('alt'),
    hidden: Boolean(e.closest('[aria-hidden="true"]')), loading: e.getAttribute('loading'), header: Boolean(e.closest('header')),
    alarm: Boolean(e.closest('.home-alarm, article.alarm')), shown: e.getClientRects().length > 0 })))
  assert.equal(images.length, 10, 'diez fotos en la portada')
  assert.equal(images.find(image => image.header).shown, width > 600, 'foto del encabezado sólo por encima de 600 px')
  for (const image of images) {
    assert.ok(image.alt !== null, `atributo alt en ${image.src}`)
    assert.ok(image.alt ? !image.hidden : image.hidden, `alt o decorativa oculta: ${image.src}`)
    assert.equal(image.loading, 'lazy', `carga diferida de ${image.src}`)
    assert.equal(image.alarm, false, 'sin imagen en signos de alarma')
    assert.equal(new URL(image.src).origin, origin, `imagen local: ${image.src}`)
  }
  assert.deepEqual(await page.$$eval('.home-places .home-place-label', n => n.map(e => e.textContent)),
    ['Baldes', 'Tambores', 'Bebederos de animales', 'Canaletas', 'Tanques', 'Piletas'])
  // Same corner radius everywhere and one aspect ratio per block.
  const shapes = await page.$$eval('.public-home .home-photo', n => n.map(e => { const r = e.getBoundingClientRect()
    return { block: e.closest('header') ? 'header' : e.closest('.home-places') ? 'places' : e.closest('.home-protection') ? 'protection' : 'report',
      radius: getComputedStyle(e).borderTopLeftRadius, ratio: +(r.width / r.height).toFixed(2) } }))
  // One corner radius and one aspect ratio per block (the design uses different shapes per block).
  for (const block of ['places', 'protection']) {
    assert.equal(new Set(shapes.filter(x => x.block === block).map(x => x.radius)).size, 1, `mismo radio en ${block}`)
    assert.equal(new Set(shapes.filter(x => x.block === block).map(x => x.ratio)).size, 1, `misma proporción en ${block}`)
  }
  // Scroll through the page so lazy photos load, then add up what was downloaded.
  for (let y = 0; y < await page.evaluate(() => document.body.scrollHeight); y += 600) { await page.evaluate(top => scrollTo(0, top), y); await delay(60) }
  await page.waitForFunction(() => [...document.querySelectorAll('.public-home img')].filter(e => e.getClientRects().length).every(e => e.complete && e.naturalWidth > 0))
  if (width <= 600) assert.equal(await page.$eval('.home-photo-header img', e => e.complete && e.naturalWidth > 0), false, 'el celular no descarga la foto oculta')
  await page.evaluate(() => scrollTo(0, 0))
  // Bytes of the photos shown, as served by the site (the browser cache would hide them on the second width).
  const shown = images.filter(image => image.shown)
  const unique = await Promise.all([...new Set(shown.map(image => image.src))]
    .map(async src => ({ name: new URL(src).pathname.split('/').at(-1), bytes: (await (await fetch(src)).arrayBuffer()).byteLength })))
  assert.equal(unique.length, width > 600 ? 10 : 9)
  const totalKB = +(unique.reduce((sum, r) => sum + r.bytes, 0) / 1024).toFixed(1)
  report.images.push({ width, files: unique.length, totalKB, largestKB: +(Math.max(...unique.map(r => r.bytes)) / 1024).toFixed(1) })
  assert.ok(unique.every(r => r.bytes > 0 && r.bytes < 150 * 1024), 'cada imagen pesa menos de 150 KB')
}

// Fictional intro and extra sections added to the published API answer, to check the blocks that
// the versioned guidance does not publish (intro texts and «Más información preventiva»).
const FICTIONAL_EXTRA = [
  ...Object.values(INTRO_SLUGS).map((slug, i) => ({ slug, title: `Título ficticio de ${slug}`, body: `Texto ficticio de prueba para ${slug}.`, position: 900 + i,
    source_label: 'Fuente ficticia de prueba', source_url: 'https://example.org/fuente-ficticia', version: 1 })),
  ...['a', 'b', 'c'].map((letter, i) => ({ slug: `extra-ficticia-${letter}`, title: `Sección extra ficticia ${letter.toUpperCase()}`,
    body: `Párrafo ficticio de la sección ${letter}.\n\n- Primer ítem ficticio.\n- Segundo ítem ficticio.`, position: 950 + i,
    source_label: 'Fuente ficticia de prueba', source_url: 'https://example.org/fuente-ficticia', version: 1 })),
]
let addExtra = false
// Same answer as the fixture API (headers included, as proxyRequest does) with the fictional sections added.
async function preventionWithExtra(request, port) {
  try {
    const headers = { ...request.headers() }
    delete headers.host
    const response = await fetch(`http://127.0.0.1:${port}${new URL(request.url()).pathname}`, { headers })
    const payload = await response.json()
    payload.sections = [...payload.sections, ...FICTIONAL_EXTRA]
    const responseHeaders = {}
    response.headers.forEach((value, key) => { if (!['content-length', 'content-encoding', 'transfer-encoding', 'connection'].includes(key)) responseHeaders[key] = value })
    await request.respond({ status: response.status, headers: responseHeaders, body: JSON.stringify(payload) })
  } catch {
    await request.abort('failed').catch(() => {})
  }
}

let browser, vite, fixtureApi, disabledApi, output
try {
  vite = spawnOwned(process.execPath, ['frontend/node_modules/vite/bin/vite.js', 'frontend', '--host', '127.0.0.1', '--port', '5175', '--strictPort'],
    { cwd: root, env: { ...process.env, VITE_API_URL: 'http://localhost:8000' }, silent: true })
  for (let attempt = 0; attempt < 100; attempt++) {
    try { if ((await fetch(origin)).ok) break } catch { /* owned Vite starting */ }
    await delay(100)
  }
  fixtureApi = startApi(true)
  const { port } = await fixtureApi.ready
  const fixture = await (await fetch(`http://127.0.0.1:${port}/api/v1/public/activity`)).json()
  assert.equal(fixture.source.fictional, true)
  const published = (await (await fetch(`http://127.0.0.1:${port}/api/v1/public/prevention`)).json()).sections
  output = await newRunDirectory(outputBase, runLabel())
  browser = await puppeteer.launch({ headless: true })
  let page = await openPage(browser, port)

  for (const width of [390, 1440]) {
    await check(`portada a ${width} px con un paquete de actividad autorizado: sin cifras, contenido completo y disposición del diseño`, async () => {
      await page.setViewport(viewport(width))
      await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
      await page.waitForSelector('.home-cards article')
      await commonChecks(page, width, published, { call: true })
      await cardLayout(page, width)
      assert.doesNotMatch(await page.$eval('.public-home', e => e.textContent), /predic|simulaci|percentil|ranking|modelo|<5/i)
      assert.equal(await page.$$eval('[data-slug]', n => n.length), 5)
      assert.match(await page.$eval('[data-testid="emergency-call"]', e => e.getAttribute('href')), /^tel:/)
      await photoChecks(page, width)
      await layout(page, `portada-${width}`)
      await page.screenshot({ path: resolve(output, `portada-${width}.png`), fullPage: true })
    })
  }

  await check('portada en 360×740 y 375×667: franja de alarma y 107 sin scroll, tres accesos, sin foto de encabezado', async () => {
    await smallPhoneChecks(page, 'portada', { call: true })
  })

  addExtra = true
  for (const width of [1440, 390]) {
    await check(`textos de introducción y «Más información preventiva» publicados (ficticios) a ${width} px`, async () => {
      await page.setViewport(viewport(width))
      await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
      await page.waitForSelector('#mas-informacion')
      const text = await page.$eval('.public-home', e => e.textContent)
      assert.ok(!text.includes(CONTENT_PENDING))
      assert.match(await page.$eval('#hoy .home-head .home-intro[data-slug="prevencion-resumen"]', e => e.textContent), /^Texto ficticio de prueba para prevencion-resumen\.Fuente: Fuente ficticia de prueba · versión 1$/)
      // Principle between the card title and the list, with its source.
      const principle = await page.$eval('article[data-slug="prevencion"]', a => [...a.children].map(e => e.className || e.tagName))
      assert.deepEqual(principle.slice(0, 3), ['H3', 'home-principle', 'UL'])
      assert.equal(await page.$eval('.home-principle-title', e => e.textContent), 'Título ficticio de prevencion-principio')
      assert.deepEqual(await page.$$eval('#sintomas .home-head > div > *', n => n.map(e => e.className || e.tagName)), ['home-eyebrow', 'H2', 'home-intro', 'home-diagnosis'])
      assert.equal(await page.$eval('#home-care-title', e => e.textContent), 'Síntomas y cuándo consultar')
      // «Más información preventiva»: inside «hoy», after the cards; reserved slugs never repeated.
      assert.equal(await page.$eval('#mas-informacion', e => e.closest('section').id), 'hoy')
      assert.equal(await page.$eval('#mas-informacion > h3', e => e.textContent), 'Más información preventiva')
      assert.deepEqual(await page.$$eval('#mas-informacion article', n => n.map(e => e.dataset.slug)), ['extra-ficticia-a', 'extra-ficticia-b', 'extra-ficticia-c'])
      assert.deepEqual(await page.$$eval('#mas-informacion article', n => n.map(e => e.querySelectorAll('li').length)), [2, 2, 2])
      assert.equal(await page.$$eval('#mas-informacion .section-source', n => n.length), 3)
      const columns = await page.$eval('#mas-informacion .home-cards', e => getComputedStyle(e).gridTemplateColumns.split(' ').length)
      assert.equal(columns, width === 1440 ? 2 : 1)
      assert.equal(await page.$eval('#mas-informacion article', e => getComputedStyle(e, '::before').content), 'none', 'sin número')
      await layout(page, `introducciones-${width}`)
      await page.screenshot({ path: resolve(output, `portada-introducciones-${width}.png`), fullPage: true })
    })
  }

  await check('anclas viejas de /prevencion: redirigen a Inicio y se desplazan al bloque; #seguimiento?codigo= no se redirige', async () => {
    await page.setViewport(viewport(1440))
    for (const [from, hash] of [['#prevenir', '#hoy'], ['#sintomas', '#sintomas'], ['#contactos', '#contactos'], ['#mas-informacion', '#mas-informacion']]) {
      await page.goto(`${origin}/prevencion${from}`, { waitUntil: 'networkidle0' })
      await page.waitForFunction(h => location.pathname === '/' && location.hash === h, {}, hash)
      await page.waitForSelector(hash)
      await page.waitForFunction(s => { const r = document.querySelector(s).getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 && scrollY > 0 }, {}, hash)
    }
    await page.goto(`${origin}/prevencion#seguimiento?codigo=SGD-RPT-ABC123`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('#tracking-code')
    assert.equal(await page.evaluate(() => location.pathname + location.hash), '/prevencion#seguimiento?codigo=SGD-RPT-ABC123')
    assert.equal(await page.$eval('#tracking-code', e => e.value), 'SGD-RPT-ABC123')
    for (const anchor of ['#reportar', '#centros']) {
      await page.goto(`${origin}/prevencion${anchor}`, { waitUntil: 'networkidle0' })
      await page.waitForSelector(anchor)
      assert.equal(await page.evaluate(() => location.pathname + location.hash), `/prevencion${anchor}`)
    }
  })
  addExtra = false

  for (const width of [1440, 390]) {
    await check(`Ayuda y reportes a ${width} px: sólo centros, reporte y seguimiento`, async () => {
      await page.setViewport(viewport(width))
      await page.goto(`${origin}/prevencion`, { waitUntil: 'networkidle0' })
      await page.waitForSelector('.facility-marker')
      assert.equal(await page.$eval('.prevention-hero .prv-eyebrow', e => e.textContent), 'Ayuda y reportes')
      assert.equal(await page.$eval('#prevention-page-title', e => e.textContent), 'Atención cerca tuyo y un canal para avisar')
      assert.deepEqual(await page.$$eval('.section-nav a', n => n.map(e => [e.getAttribute('href'), e.textContent])), [['#centros', 'Centros de salud'], ['#reportar', 'Reportar'], ['#seguimiento', 'Seguimiento']])
      assert.equal(await page.$('#prevenir, #sintomas, #contactos, #mas-informacion, .source-section, .contact-list'), null)
      assert.ok(await page.$('#centros') && await page.$('#reportar') && await page.$('#seguimiento'))
      assert.match(await page.$eval('.emergency-panel a', e => e.getAttribute('href')), /^tel:\d+$/)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `desborde horizontal en Ayuda y reportes (${width})`)
      assert.deepEqual(await page.$$eval('.main-nav a', n => n.map(e => e.textContent).filter(t => t !== 'Actividad registrada')), ['Inicio', 'Mapa público', 'Ayuda y reportes', 'Administración'])
      await page.screenshot({ path: resolve(output, `ayuda-y-reportes-${width}.png`), fullPage: true })
    })
  }

  await check('los tres accesos llevan a su destino', async () => {
    await page.setViewport({ width: 390, height: 900 })
    await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('.home-cards article')
    await page.click('nav[aria-label="Accesos principales"] a[href="#hoy"]')
    await page.waitForFunction(() => location.pathname === '/' && location.hash === '#hoy')
    await page.waitForFunction(() => { const r = document.querySelector('#hoy').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 && scrollY > 0 })
    await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
    const [link] = await page.$$('xpath/.//nav[@aria-label="Accesos principales"]//a[contains(., "Reportar un posible criadero")]')
    await link.click()
    await page.waitForFunction(() => location.pathname === '/prevencion')
    await page.waitForSelector('#reportar')
    await page.waitForFunction(s => { const r = document.querySelector(s).getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 }, {}, '#reportar')
    assert.ok(await inViewport(page, '#reportar'), '#reportar visible')
    await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
    await page.click('nav[aria-label="Accesos principales"] a[href="/mapa"]')
    await page.waitForFunction(() => location.pathname === '/mapa' && document.querySelector('.page-intro h1')?.textContent === 'Mapa público agregado')
    // /mapa keeps the MVP cutoff and technical source in its footer.
    await page.waitForFunction(() => /Último corte epidemiológico disponible/.test(document.querySelector('.site-footer')?.textContent))
    assert.match(await page.$eval('.site-footer', e => e.textContent), /Fuente técnica:/)
    // Going back home (data already loaded) hides them again; on a phone the links sit in the menu.
    await page.click('#menu-toggle')
    assert.equal(await page.$eval('#menu-toggle', e => e.getAttribute('aria-expanded')), 'true')
    await page.click('.main-nav a[href="/"]')
    assert.equal(await page.$eval('#menu-toggle', e => e.getAttribute('aria-expanded')), 'false')
    await page.waitForSelector('[data-testid="alarm-strip"]')
    assert.doesNotMatch(await page.$eval('.site-footer', e => e.textContent), /Último corte|Fuente técnica/)
  })
  await page.close()
  await fixtureApi.stop()

  // Without an authorized activity package (404) Inicio is the same: it never depended on it.
  disabledApi = startApi(false)
  const off = await disabledApi.ready
  assert.equal((await fetch(`http://127.0.0.1:${off.port}/api/v1/public/activity`)).status, 404)
  const offPublished = (await (await fetch(`http://127.0.0.1:${off.port}/api/v1/public/prevention`)).json()).sections
  page = await openPage(browser, off.port)
  for (const width of [390, 1440]) {
    await check(`sin paquete autorizado a ${width} px: la misma portada, sin cifras ni avisos de datos`, async () => {
      await page.setViewport(viewport(width))
      await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
      await page.waitForSelector('.home-cards article')
      await commonChecks(page, width, offPublished, { call: true })
      await cardLayout(page, width)
      await layout(page, `sin-paquete-${width}`)
      await page.screenshot({ path: resolve(output, `portada-sin-paquete-${width}.png`), fullPage: true })
    })
  }
  await check('sin paquete autorizado en 360×740 y 375×667: franja de alarma y 107 sin scroll, tres accesos, sin foto de encabezado', async () => {
    await smallPhoneChecks(page, 'sin-paquete', { call: true })
  })
  assert.deepEqual(report.pageErrors, [])
  assert.equal(disabledApi.errors(), '')
  await writeFile(resolve(output, 'browser-result.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify({ output, checks: report.checks, pageErrors: report.pageErrors, external: [...new Set(report.external)], accessibility: report.accessibility.map(a => ({ context: a.context, unnamed: a.unnamed, lowContrast: a.lowContrast.length })), fold: report.fold, images: report.images }, null, 1))
} finally {
  await browser?.close()
  await fixtureApi?.stop()
  await disabledApi?.stop()
  await vite?.stop()
}
