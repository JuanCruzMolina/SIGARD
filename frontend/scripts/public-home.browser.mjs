// Browser check of the public home page (Situación actual) at 390 px and desktop.
// Owns its Vite (5175) and two disposable loopback APIs: the generated fictional activity package
// (plus the versioned public prevention guidance) and a disabled one (404) for the empty state.
// Screenshots go to frontend/.tmp/public-home-review/<label>/ (ignored by Git); data/ is never written.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ADMIN_API_PORTS, proxyRequest } from './browser-proxy.mjs'
import { newRunDirectory, runLabel } from './private-output.mjs'
import { auditAccessibility, tabReaches } from './browser-a11y.mjs'
import { spawnOwned } from './dev.mjs'
import { EMPTY, FICTIONAL_NOTICE, PREVIEW_ITEMS } from '../src/services/publicHome.mjs'
import { blockItemCount, parseRestrictedMarkdown } from '../src/services/preventionContent.mjs'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.SIGARD_BROWSER_MODULE || 'puppeteer')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputBase = resolve(root, 'frontend/.tmp/public-home-review')
const origin = 'http://127.0.0.1:5175'
const delay = ms => new Promise(r => setTimeout(r, ms))
const report = { checks: [], pageErrors: [], external: [], accessibility: [], fold: [], images: [], fixture: 'generated fictional activity package + versioned public prevention guidance' }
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

// Changes shared by both states: alarm strip above the fold on a phone, complete alarm signs,
// 3-item previews with "Ver todo", one data block, folded sources and a footer without MVP texts.
async function commonChecks(page, width, published, { call }) {
  const order = await page.$$eval('.public-home > section', n => n.map(e => e.id))
  // "Sobre SIGARD" lives in the site footer now.
  assert.deepEqual(order, ['hoy', 'sintomas', 'reporte', 'datos', 'contactos'])
  assert.equal(await page.$eval('.public-home > header + aside', e => e.dataset.testid), 'alarm-strip')
  const strip = await page.$eval('[data-testid="alarm-strip"]', e => e.textContent)
  const alarm = published.find(section => section.slug === 'signos-alarma')
  assert.ok(strip.startsWith(`${alarm.title}:`), 'franja con el título publicado')
  if (call) {
    assert.match(await page.$eval('[data-testid="alarm-call"]', e => e.getAttribute('href')), /^tel:\d+$/)
    if (width === 390) assert.ok(await aboveFold(page, '[data-testid="alarm-call"]', PHONE_MARGIN), `botón de emergencia visible sin scroll en 390 px: ${JSON.stringify(report.fold.at(-1))}`)
  }
  if (width === 390) assert.ok(await aboveFold(page, '[data-testid="alarm-strip"]', PHONE_MARGIN), `franja de alarma visible sin scroll en 390 px, con ${PHONE_MARGIN} px libres: ${JSON.stringify(report.fold.at(-1))}`)
  assert.equal(await page.$$eval('article[data-slug="signos-alarma"] li', n => n.length), blockItemCount(parseRestrictedMarkdown(alarm.body)), 'signos de alarma completos')
  for (const slug of ['prevencion', 'sintomas']) {
    const total = blockItemCount(parseRestrictedMarkdown(published.find(section => section.slug === slug).body))
    assert.ok(total > PREVIEW_ITEMS, `${slug} tiene más ítems que la vista previa`)
    assert.equal(await page.$$eval(`article[data-slug="${slug}"] li`, n => n.length), PREVIEW_ITEMS, slug)
  }
  assert.deepEqual(await page.$$eval('[data-testid="see-all"]', n => n.map(e => [e.textContent, e.getAttribute('href'), e.closest('section').id])),
    [['Ver todo', '/prevencion#prevenir', 'hoy'], ['Ver todo', '/prevencion#sintomas', 'sintomas']])
  assert.equal(await page.$$eval('#datos', n => n.length), 1)
  assert.match(await page.$eval('details.home-sources summary', e => e.textContent), /^Fuentes oficiales \(\d+\)$/)
  assert.equal(await page.$eval('details.home-sources', e => e.open), false)
  assert.equal(await page.$$eval('[data-testid="contacts-reviewed"]', n => n.length), 1)
  assert.ok((await page.$$eval('[data-testid="urgent-contacts"] a.home-call', n => n.length)) >= 1)
  const footer = await page.$eval('.site-footer', e => e.textContent)
  assert.doesNotMatch(footer, /Último corte epidemiológico disponible|Fuente técnica|respaldo estático local/)
  assert.match(footer, /No es un servicio oficial del Municipio ni del Ministerio de Salud y no reemplaza la consulta médica./)
  assert.doesNotMatch(await page.evaluate(() => document.body.textContent), /prototipo|Demostración local|Prototipo académico/i)
  assert.equal(await page.$$eval('.public-home h2', n => n.filter(e => e.previousElementSibling?.classList.contains('home-eyebrow')).length), 5)
  // Section backgrounds of the design: page, mint band (symptoms), white band (report), page, page.
  const backgrounds = await page.$$eval('.public-home > section', n => n.map(e => getComputedStyle(e).backgroundColor))
  assert.deepEqual(backgrounds, ['rgba(0, 0, 0, 0)', 'rgb(234, 244, 240)', 'rgb(255, 255, 255)', 'rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0)'])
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
    await check(`paquete ficticio a ${width} px: aviso visible, fecha del dato, tendencia y calendario`, async () => {
      await page.setViewport(viewport(width))
      await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
      await page.waitForSelector('[data-testid="trend"]')
      await page.waitForSelector('.home-cards article')
      const notices = await page.$$eval('[data-testid="fictional-notice"]', n => n.map(e => ({ text: e.textContent, visible: e.getBoundingClientRect().height > 0, section: e.closest('section').id })))
      assert.deepEqual(notices.map(n => n.section), ['datos'])
      assert.ok(notices.every(n => n.visible && n.text.startsWith(`${FICTIONAL_NOTICE}.`)))
      assert.match(await page.$eval('#datos [data-testid="data-date"]', e => e.textContent), /^Datos hasta el \d+ de [a-z]+ de 2024\. Es una reconstrucción histórica/)
      assert.match(await page.$eval('[data-testid="home-subtitle"]', e => e.textContent), /y cómo fueron los registros en años anteriores\.$/)
      assert.ok(await page.$('#datos #situacion') && await page.$('#datos #calendario'), 'registros y calendario dentro de Datos de la ciudad')
      await commonChecks(page, width, published, { call: true })
      assert.equal(await page.$$eval('#situacion .home-bars li', n => n.length), 8)
      const calendarText = await page.$eval('#calendario', e => e.textContent)
      assert.doesNotMatch(calendarText, /\bSE\b|[Bb]loque \d/)
      assert.doesNotMatch(await page.$eval('.public-home', e => e.textContent), /predic|simulaci|percentil|ranking|modelo|<5/i)
      assert.equal(await page.$$eval('[data-slug]', n => n.length), 5)
      assert.match(await page.$eval('[data-testid="emergency-call"]', e => e.getAttribute('href')), /^tel:/)
      await photoChecks(page, width)
      await layout(page, `ficticio-${width}`)
      await page.screenshot({ path: resolve(output, `portada-ficticia-${width}.png`), fullPage: true })
    })
  }

  await check('paquete ficticio en 360×740 y 375×667: franja de alarma y 107 sin scroll, tres accesos, sin foto de encabezado', async () => {
    await smallPhoneChecks(page, 'ficticio', { call: true })
  })

  await check('calendario: los botones de año cambian el período mostrado, con teclado', async () => {
    await page.setViewport(viewport(1440))
    await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
    await page.waitForSelector('#calendario')
    const years = await page.$$eval('.home-years button', n => n.map(e => e.textContent))
    assert.deepEqual(years, ['2020', '2021', '2023', '2024'])
    assert.ok(await tabReaches(page, '.home-years button'), 'botón de año alcanzable con Tab')
    await page.click('.home-years button:first-child')
    await page.waitForFunction(() => document.querySelector('#calendario [data-testid="calendar-year"]')?.textContent.endsWith('2020'))
    assert.equal(await page.$eval('.home-years button:first-child', e => e.getAttribute('aria-pressed')), 'true')
    assert.equal(await page.$$eval('#calendario .home-bars li', n => n.length), 13)
    assert.ok((await page.$$eval('#calendario .home-bars li.protected', n => n.length)) > 0)
    assert.equal(await page.$$eval('.home-bars li.protected .bar-fill', n => n.length), 0)
    assert.doesNotMatch(await page.$eval('[data-testid="peaks"]', e => e.textContent), /de (\d{4}) de \d{4}/)
  })

  await check('los tres accesos llevan a su destino', async () => {
    await page.setViewport({ width: 390, height: 900 })
    for (const [label, path, anchor] of [['Cómo prevenir', '/prevencion', '#prevenir'], ['Reportar un posible criadero', '/prevencion', '#reportar']]) {
      await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
      const [link] = await page.$$(`xpath/.//nav[@aria-label="Accesos principales"]//a[contains(., "${label}")]`)
      await link.click()
      await page.waitForFunction(p => location.pathname === p, {}, path)
      await page.waitForSelector(anchor)
      await page.waitForFunction(s => { const r = document.querySelector(s).getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0 }, {}, anchor)
      assert.ok(await inViewport(page, anchor), `${anchor} visible`)
    }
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

  disabledApi = startApi(false)
  const off = await disabledApi.ready
  assert.equal((await fetch(`http://127.0.0.1:${off.port}/api/v1/public/activity`)).status, 404)
  const offPublished = (await (await fetch(`http://127.0.0.1:${off.port}/api/v1/public/prevention`)).json()).sections
  page = await openPage(browser, off.port)
  for (const width of [390, 1440]) {
    await check(`estado vacío a ${width} px: sin paquete autorizado, sin aviso ficticio ni cifras`, async () => {
      await page.setViewport(viewport(width))
      await page.goto(`${origin}/`, { waitUntil: 'networkidle0' })
      await page.waitForSelector('#datos .home-empty')
      await page.waitForSelector('.home-cards article')
      assert.deepEqual(await page.$$eval('#datos .home-empty', n => n.map(e => e.textContent)), [EMPTY.activityDisabled])
      assert.equal(await page.$('#situacion, #calendario'), null)
      assert.equal(await page.$('[data-testid="fictional-notice"]'), null)
      assert.equal(await page.$('.home-bars'), null)
      assert.equal(await page.$eval('[data-testid="home-subtitle"]', e => e.textContent), 'Cómo prevenirlo, qué síntomas observar y cómo avisar sobre un posible criadero.')
      await commonChecks(page, width, offPublished, { call: true })
      await layout(page, `vacio-${width}`)
      await page.screenshot({ path: resolve(output, `portada-vacia-${width}.png`), fullPage: true })
    })
  }
  await check('estado vacío en 360×740 y 375×667: franja de alarma y 107 sin scroll, tres accesos, sin foto de encabezado', async () => {
    await smallPhoneChecks(page, 'vacio', { call: true })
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
