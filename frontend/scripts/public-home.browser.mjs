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
import { blockItemCount, blockItemTexts, CONTENT_PENDING, INTRO_SLUGS, parseRestrictedMarkdown } from '../src/services/preventionContent.mjs'
import { illustratedItems } from '../src/services/publicHome.mjs'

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
  // Every published item of every card, nothing cut; the prevention card leaves out the items that
  // the photo strip and the protection card already show.
  for (const slug of ['prevencion', 'control-vectorial', 'sintomas', 'consejos-medicos', 'signos-alarma']) {
    const section = published.find(item => item.slug === slug)
    const total = parseRestrictedMarkdown(section.body).reduce((sum, block) => sum + (block.type === 'list' ? block.items.length : 0), 0)
    const shownElsewhere = slug === 'prevencion' ? illustratedItems(section).length : 0
    assert.equal(await page.$$eval(`article[data-slug="${slug}"] > ul > li`, n => n.length), total - shownElsewhere, `${slug} completo`)
  }
  // No published item twice (the alarm strip, an urgent summary of the alarm signs, aside).
  const visible = await page.$eval('.public-home', e => { const copy = e.cloneNode(true); copy.querySelector('.home-alarm')?.remove(); return copy.textContent })
  for (const section of published) for (const item of blockItemTexts(parseRestrictedMarkdown(section.body))) {
    assert.equal(visible.split(item).length - 1, 1, `consejo una sola vez: ${item}`)
  }
  // Sources: none per card, never a version number, one line after the prevention cards.
  assert.equal(await page.$$eval('.public-home .section-source', n => n.length), 0)
  assert.doesNotMatch(await page.evaluate(() => document.body.textContent), /versi[oó]n \d/i)
  assert.equal(await page.$$eval('[data-testid="sources-line"]', n => n.length), 1)
  assert.match(await page.$eval('[data-testid="sources-line"]', e => e.textContent), /^Información basada en las guías del Ministerio de Salud de la Nación\. Revisado el \d{1,2} de [a-z]+ de \d{4}\.$/)
  assert.equal(await page.$eval('[data-testid="sources-line"]', e => e.closest('section').id), 'hoy')
  assert.deepEqual(await page.$eval('[data-testid="sources-line"]', e => { const c = getComputedStyle(e); return [c.fontSize, c.color, c.fontFamily.split(',')[0].replace(/["']/g, '')] }), ['16px', 'rgb(91, 107, 105)', 'Inter'])
  // Line icons on a mint tile instead of numbers.
  const tiles = await page.$$eval('#hoy .home-cards.tips .home-tile', n => n.map(e => { const c = getComputedStyle(e); const r = e.getBoundingClientRect()
    return [Math.round(r.width), Math.round(r.height), c.borderTopLeftRadius, c.backgroundColor, Boolean(e.querySelector('svg'))] }))
  assert.deepEqual(tiles, Array(3).fill([44, 44, '12px', 'rgb(221, 241, 234)', true]))
  assert.deepEqual(await page.$$eval('#hoy .home-cards.tips > article', n => n.map(e => getComputedStyle(e, '::before').content)), ['none', 'none', 'none'], 'sin números')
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
  assert.equal(await page.$$eval('[data-testid="contacts-reviewed"]', n => n.length), 0)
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

// Card layout of the design. 1440 px: prevention, vector control and personal protection as three
// equal cards in one row (same height), the three care cards of the same height. 390 px: one column.
async function cardLayout(page, width) {
  const boxes = await page.evaluate(() => {
    const box = e => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top + scrollY), width: Math.round(r.width), height: Math.round(r.height) } }
    return { grid: box(document.querySelector('#hoy .home-cards.tips')), tips: [...document.querySelectorAll('#hoy .home-cards.tips > article')].map(box),
      care: [...document.querySelectorAll('.home-cards.care > article')].map(box) }
  })
  report.layout.push({ width, ...boxes })
  const { grid, tips, care } = boxes
  assert.equal(tips.length, 3, 'prevención, control vectorial y protección personal')
  if (width === 1440) {
    assert.equal(new Set(tips.map(card => card.top)).size, 1, 'tres tarjetas de prevención en una fila')
    assert.equal(new Set(tips.map(card => card.height)).size, 1, 'misma altura')
    assert.ok(Math.max(...tips.map(c => c.width)) - Math.min(...tips.map(c => c.width)) <= 1 && tips[0].width < grid.width / 2.5, 'tres columnas iguales')
    assert.ok(tips[0].left < tips[1].left && tips[1].left < tips[2].left, 'en orden')
    assert.equal(new Set(care.map(card => card.top)).size, 1, 'tarjetas de síntomas en una fila')
    assert.equal(new Set(care.map(card => card.height)).size, 1, 'tarjetas de síntomas de igual altura')
  } else {
    for (const card of tips) assert.deepEqual([card.left, card.width], [grid.left, grid.width], 'una columna en el celular')
    assert.ok(tips[0].top < tips[1].top && tips[1].top < tips[2].top, 'tarjetas apiladas')
    assert.equal(new Set(care.map(card => card.left)).size, 1, 'síntomas apilados')
  }
}

// Icons, phone sources and colors: every decorative mark is a line icon (no text hidden from screen
// readers and no CSS content characters but the report step numbers), no «ver fuente» per phone card nor
// review line, every «Llamar» in a non-yellow button style and yellow only on the report accesses.
async function iconAndPhoneChecks(page) {
  const marks = await page.evaluate(() => {
    const hiddenText = [...document.querySelectorAll('.public-home [aria-hidden="true"]')]
      .filter(e => e.tagName.toLowerCase() !== 'svg' && !e.closest('svg') && e.textContent.trim()).map(e => e.textContent.trim())
    const pseudo = [...document.querySelectorAll('.public-home *')].flatMap(e => ['::before', '::after'].map(p => getComputedStyle(e, p).content))
      .filter(c => c && c !== 'none' && c !== 'normal' && c !== '""')
    return { hiddenText, pseudo }
  })
  assert.deepEqual(marks.hiddenText, [], 'ningún carácter usado como ícono')
  // Only the 1-2-3 step numbers of the report (a CSS counter).
  assert.deepEqual([...new Set(marks.pseudo)], ['counter(step)'])
  assert.equal(await page.$$eval('.home-sources summary svg', n => n.length), 2)
  const phones = await page.$eval('#contactos', e => e.textContent)
  assert.doesNotMatch(phones, /ver fuente|Revisado /)
  assert.equal(await page.$$eval('#contactos .home-phones ~ *', n => n.map(e => e.tagName).join()), 'DETAILS', 'debajo de los teléfonos, sólo «Fuentes oficiales»')
  const calls = await page.$$eval('#contactos a', n => n.filter(e => e.textContent.trim() === 'Llamar').map(e => { const c = getComputedStyle(e)
    const card = getComputedStyle(e.closest('li')).backgroundColor; return [card, c.backgroundColor, c.color] }))
  const RED = 'rgb(180, 35, 42)', DARK = 'rgb(11, 59, 60)', WHITE = 'rgb(255, 255, 255)', GREEN = 'rgb(14, 107, 92)'
  for (const [card, background, color] of calls) {
    if (card === RED) assert.deepEqual([background, color], [WHITE, RED], 'Llamar blanco sobre rojo')
    else if (card === DARK) assert.deepEqual([background, color], [WHITE, DARK], 'Llamar blanco sobre verde oscuro')
    else assert.deepEqual([background, color], [GREEN, WHITE], 'Llamar verde sobre fondo claro')
  }
  assert.ok(calls.length >= 4)
  // Yellow (#f4b740) only as the background of the report accesses.
  const yellow = await page.$$eval('.public-home *', n => n.filter(e => getComputedStyle(e).backgroundColor === 'rgb(244, 183, 64)').map(e => e.textContent.trim()))
  assert.ok(yellow.length >= 1 && yellow.every(text => /^Reportar/.test(text)), `amarillo sólo para reportar: ${JSON.stringify(yellow)}`)
}

// Photos: every image has alt text or is marked decorative (alt="" inside aria-hidden), all load lazily
// (the header photo is hidden up to 600 px and never downloaded there), none in the alarm strip or signs,
// all served by the site itself; total weight of the photos shown is reported.
async function photoChecks(page, width) {
  const images = await page.$$eval('.public-home img', n => n.map(e => ({ src: e.currentSrc || e.src, alt: e.getAttribute('alt'),
    hidden: Boolean(e.closest('[aria-hidden="true"]')), loading: e.getAttribute('loading'), header: Boolean(e.closest('header')),
    alarm: Boolean(e.closest('.home-alarm, article.alarm')), shown: e.getClientRects().length > 0 })))
  // Baldes and tambores share one published item, so they share one card and one photo.
  assert.equal(images.length, 9, 'nueve fotos en la portada')
  assert.equal(images.find(image => image.header).shown, width > 600, 'foto del encabezado sólo por encima de 600 px')
  for (const image of images) {
    assert.ok(image.alt !== null, `atributo alt en ${image.src}`)
    assert.ok(image.alt ? !image.hidden : image.hidden, `alt o decorativa oculta: ${image.src}`)
    assert.equal(image.loading, 'lazy', `carga diferida de ${image.src}`)
    assert.equal(image.alarm, false, 'sin imagen en signos de alarma')
    assert.equal(new URL(image.src).origin, origin, `imagen local: ${image.src}`)
  }
  assert.deepEqual(await page.$$eval('.home-places .home-place-label', n => n.map(e => e.textContent)),
    ['Baldes y tambores', 'Bebederos de animales', 'Canaletas', 'Tanques', 'Piletas'])
  // Wide screen: the cards fill the row, without an empty column.
  if (width === 1440) assert.ok(await page.$eval('.home-places ul', u => { const r = u.getBoundingClientRect(), last = u.lastElementChild.getBoundingClientRect(), first = u.firstElementChild.getBoundingClientRect()
    return first.top === last.top && Math.abs(last.right - r.right) <= 1 }), 'tira de lugares en una fila completa')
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
  assert.equal(unique.length, width > 600 ? 9 : 8)
  const totalKB = +(unique.reduce((sum, r) => sum + r.bytes, 0) / 1024).toFixed(1)
  report.images.push({ width, files: unique.length, totalKB, largestKB: +(Math.max(...unique.map(r => r.bytes)) / 1024).toFixed(1) })
  assert.ok(unique.every(r => r.bytes > 0 && r.bytes < 150 * 1024), 'cada imagen pesa menos de 150 KB')
}

// Fictional intro and extra sections added to the published API answer, to check the blocks that
// the versioned guidance does not publish (intro texts and «Más información preventiva»).
const FICTIONAL_EXTRA = [
  ...Object.values(INTRO_SLUGS).map((slug, i) => ({ slug, title: `Título ficticio de ${slug}`, body: `Texto ficticio de prueba para ${slug}.`, position: 900 + i,
    source_label: 'Guía ficticia · Organismo ficticio de prueba', source_url: 'https://example.org/fuente-ficticia', version: 1 })),
  ...['a', 'b', 'c'].map((letter, i) => ({ slug: `extra-ficticia-${letter}`, title: `Sección extra ficticia ${letter.toUpperCase()}`,
    body: `Párrafo ficticio de la sección ${letter}.\n\n- Primer ítem ficticio.\n- Segundo ítem ficticio.`, position: 950 + i,
    source_label: 'Guía ficticia · Organismo ficticio de prueba', source_url: 'https://example.org/fuente-ficticia', version: 1 })),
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
      await iconAndPhoneChecks(page)
      assert.doesNotMatch(await page.$eval('.public-home', e => e.textContent), /predic|simulaci|percentil|ranking|modelo|<5/i)
      assert.equal(await page.$$eval('[data-slug]', n => n.length), 5)
      assert.match(await page.$eval('[data-testid="emergency-call"]', e => e.getAttribute('href')), /^tel:/)
      await photoChecks(page, width)
      await layout(page, `portada-${width}`)
      await page.screenshot({ path: resolve(output, `portada-${width}.png`), fullPage: true })
      // The link of the sources line opens «Fuentes oficiales» at the end of the page and scrolls to it.
      await page.click('[data-testid="sources-line"] a')
      await page.waitForFunction(() => { const d = document.querySelector('#fuentes-oficiales'); const r = d.getBoundingClientRect(); return d.open && r.top < innerHeight && r.bottom > 0 })
      assert.equal(await page.evaluate(() => location.hash), '#fuentes-oficiales')
      // Inline link: green text, 44 px touch area (vertical padding) without moving the line.
      const link = await page.$eval('[data-testid="sources-line"] a', e => { const r = e.getBoundingClientRect(); return [getComputedStyle(e).color, Math.round(r.height)] })
      assert.equal(link[0], 'rgb(14, 107, 92)')
      assert.ok(link[1] >= 44, `área táctil del enlace a las fuentes: ${link[1]} px`)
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
      assert.match(await page.$eval('#hoy .home-head .home-intro[data-slug="prevencion-resumen"]', e => e.textContent), /^Texto ficticio de prueba para prevencion-resumen\.$/)
      // Principle between the card title and the list, without a source of its own.
      const principle = await page.$eval('article[data-slug="prevencion"]', a => [...a.children].map(e => e.className || e.tagName))
      assert.deepEqual(principle.slice(0, 4), ['home-tile', 'H3', 'home-principle', 'UL'])
      // Fictional sources of another publisher: the one line names the ministry and that publisher too.
      assert.match(await page.$eval('[data-testid="sources-line"]', e => e.textContent), /^Información basada en las guías del Ministerio de Salud de la Nación y del .+\. Revisado el /)
      assert.doesNotMatch(text, /versi[oó]n \d|Fuente:/i)
      assert.equal(await page.$eval('.home-principle-title', e => e.textContent), 'Título ficticio de prevencion-principio')
      assert.deepEqual(await page.$$eval('#sintomas .home-head > div > *', n => n.map(e => e.className || e.tagName)), ['home-eyebrow', 'H2', 'home-intro', 'home-diagnosis'])
      assert.equal(await page.$eval('#home-care-title', e => e.textContent), 'Síntomas y cuándo consultar')
      // «Más información preventiva»: inside «hoy», after the cards; reserved slugs never repeated.
      assert.equal(await page.$eval('#mas-informacion', e => e.closest('section').id), 'hoy')
      assert.equal(await page.$eval('#mas-informacion > h3', e => e.textContent), 'Más información preventiva')
      assert.deepEqual(await page.$$eval('#mas-informacion article', n => n.map(e => e.dataset.slug)), ['extra-ficticia-a', 'extra-ficticia-b', 'extra-ficticia-c'])
      assert.deepEqual(await page.$$eval('#mas-informacion article', n => n.map(e => e.querySelectorAll('li').length)), [2, 2, 2])
      assert.equal(await page.$$eval('#mas-informacion .section-source', n => n.length), 0)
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
