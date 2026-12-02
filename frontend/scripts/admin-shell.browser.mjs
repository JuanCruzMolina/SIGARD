// Administración v2 (F4): side menu and top bar around the existing screens. Inicio's own content
// (F5) is checked by scripts/admin-home.browser.mjs.
// Owns its environment like test:alerts:browser: Vite (5173) + the local administrative API (8767)
// in session mode (disposable SQLite, generated admin kept in memory, fictional alerts source).
// The predictive viewer is fed by the generated fixture (intercepted), never by real aggregates.
//   default: menu tests (navigation, active item, keyboard, 390 px, session bar, context box,
//            counters) + screenshots of every Administración screen.
//   --capture-only --label antes: screenshots only, navigating the pre-F4 panels by their buttons.
// Screenshots (private): data/interim/official/ux-admin-v2-f4/<label>/<screen>-<desktop|mobile>.private.png
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { finalFixtureResponse } from '../security/predictive.fixture.mjs'
import { auditAccessibility } from './browser-a11y.mjs'
import { alertsRuntime, ALERTS_API } from './dev-alerts.mjs'
import { portAvailable, startDevelopment } from './dev.mjs'
import { newRunDirectory, runLabel } from './private-output.mjs'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.SIGARD_BROWSER_MODULE || 'puppeteer')
const argument = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined
const captureOnly = process.argv.includes('--capture-only')
// --real: only the «Datos hasta» check against the real local predictive service (read-only, no screenshots).
const real = process.argv.includes('--real')
// A new folder per run label (--label or SIGARD_SHOTS_LABEL; timestamp by default); never overwritten.
const label = runLabel(argument('--label'))
const frontendRoot = fileURLToPath(new URL('..', import.meta.url))
const outputBase = resolve(frontendRoot, '..', 'data/interim/official/ux-admin-v2-f4')
let output
const origin = 'http://127.0.0.1:5173'
for (const port of [5173, 8767]) assert.ok(await portAvailable(port), `Port ${port} must be free; no existing service will be stopped`)

// Independent epidemiological-week calculation (Sunday–Saturday, week 1 holds 4 January).
function expectedWeek(iso) {
  const [y, m, d] = iso.split('-').map(Number), day = Date.UTC(y, m - 1, d)
  for (let year = y + 1; year >= y - 1; year--) {
    const jan4 = new Date(Date.UTC(year, 0, 4)), start = jan4.getTime() - jan4.getUTCDay() * 86400000
    if (start <= day) return `SE ${Math.floor((day - start) / 604800000) + 1}/${year}`
  }
}

const runtime = alertsRuntime({ mode: 'session', source: real ? 'local-research' : 'fictional' }); runtime.announce = () => {}
let environment = await startDevelopment(runtime)
const browser = await puppeteer.launch({ headless: true })
const errors = [], external = [], checks = []
const checkpoint = name => { checks.push(name); console.log(`✔ ${name}`) }
try {
  output = await newRunDirectory(outputBase, label)
  const { email, password } = runtime.service.credentials
  const page = await browser.newPage(); page.setDefaultTimeout(30000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()) })
  await page.setRequestInterception(true)
  // Session checks: requests carrying a script-made token are held without an answer (never 401,
  // never data), so only the frame itself could end the session (it must not: no expiry by time).
  const heldTokens = new Set(), held = []
  page.on('request', r => {
    const u = new URL(r.url())
    if (!['http:', 'https:'].includes(u.protocol)) return r.continue()
    const bearer = (r.headers().authorization || '').replace(/^Bearer /, '')
    if (heldTokens.has(bearer)) { held.push(r); return }
    if (/^[abc]\.tile\.openstreetmap\.org$/.test(u.hostname)) return r.abort() // offline map, as predictive.browser
    if (u.hostname !== '127.0.0.1' || !['5173', '8767'].includes(u.port)) { external.push(u.origin); return r.abort() }
    if (!real && u.pathname.startsWith('/api/v1/research/predictive/')) {
      const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, X-Sigard-Research', 'Access-Control-Allow-Methods': 'GET' }
      if (r.method() === 'OPTIONS') return r.respond({ status: 200, headers: cors })
      if (!(r.headers().authorization || '').startsWith('Bearer ')) return r.respond({ status: 401, contentType: 'application/json', headers: cors, body: '{"detail":"Autenticación administrativa requerida"}' })
      return r.respond({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify(finalFixtureResponse(u.href)) })
    }
    return r.continue()
  })
  const settle = () => new Promise(done => setTimeout(done, 400))
  const noHorizontalScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
  const shoot = async name => {
    for (const [kind, width] of [['desktop', 1440], ['mobile', 390]]) {
      await page.setViewport({ width, height: 1000 }); await settle()
      assert.ok(await noHorizontalScroll(), `${name} ${kind}: sin scroll horizontal`)
      await page.screenshot({ path: resolve(output, `${name}-${kind}.private.png`), fullPage: true })
    }
    await page.setViewport({ width: 1440, height: 1000 })
  }
  const clickButton = async text => {
    await page.waitForFunction(text => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === text && !b.disabled), {}, text)
    await page.evaluate(text => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text && !b.disabled).click(), text)
  }
  const heading = text => page.waitForFunction(text => document.querySelector('.admin-header h1')?.textContent === text, {}, text)
  const viewerReady = () => page.waitForFunction(() => document.querySelector('.pv')?.dataset.state === 'ready')
  const login = async () => {
    await page.waitForSelector('.admin-login')
    await page.type('.admin-login input[type="email"]', email)
    await page.type('.admin-login input[type="password"]', password)
    await clickButton('Ingresar')
  }
  const alertsReady = () => page.waitForSelector('.alerts-tabs')
  await page.setViewport({ width: 1440, height: 1000 })

  // «Datos hasta» = the last week the viewer can show with data: read the same /calendar, compare
  // with the menu, check the SE independently from the date and open the viewer on that week.
  const checkViewerWeek = async () => {
    const token = await page.evaluate(() => sessionStorage.getItem('sigard_admin_token'))
    const calendar = await page.evaluate(async token => (await fetch('http://127.0.0.1:8767/api/v1/research/predictive/calendar',
      { headers: { 'X-Sigard-Research': 'local-read', Authorization: `Bearer ${token}` }, cache: 'no-store' })).json(), token)
    const available = calendar.weeks.filter(w => w.availability_status === 'available').sort((a, b) => a.target_week.localeCompare(b.target_week))
    const last = available.at(-1), expected = `SE ${last.target_epi_week}/${last.target_year}`
    assert.equal(expectedWeek(last.target_week), expected, 'SE del calendario coherente con su fecha')
    const menuWeek = () => page.waitForFunction(() => /visor/.test(document.querySelector('.admin-context [data-week]')?.dataset.weekSource || ''))
      .then(() => page.$eval('.admin-context [data-week]', e => e.textContent))
    assert.equal(await menuWeek(), expected, 'el menú muestra la última semana evaluable del visor')
    await page.goto(`${origin}/admin/predictivo?anio=${last.target_year}&se=${last.target_epi_week}`, { waitUntil: 'domcontentloaded' }); await viewerReady()
    assert.equal(await page.$eval('.pv', e => e.dataset.week), last.target_week, 'el visor abre esa semana')
    assert.equal(await menuWeek(), expected)
    return { expected, available: available.length }
  }

  if (real) {
    await page.goto(`${origin}/admin/inicio`, { waitUntil: 'networkidle0' }); await login(); await heading('Inicio')
    const week = await checkViewerWeek()
    checkpoint(`--real: «Datos hasta» ${week.expected} = última semana evaluable del visor (${week.available} semanas evaluables)`)
  } else if (captureOnly) {
    // Pre-F4 navigation: panels of /admin/reportes opened with their header buttons.
    await page.goto(`${origin}/admin/reportes`, { waitUntil: 'networkidle0' })
    await shoot('ingreso')
    await login(); await heading('Reportes ciudadanos'); await shoot('reportes')
    for (const [button, title, name, ready] of [['Alertas internas', 'Alertas internas', 'alertas', alertsReady],
      ['Contenido preventivo', 'Contenido preventivo', 'contenido'], ['Gestionar cuentas', 'Cuentas administrativas', 'cuentas']]) {
      await clickButton(button); await heading(title); if (ready) await ready(); await shoot(name)
      await clickButton('Volver a reportes'); await heading('Reportes ciudadanos')
    }
    await page.goto(`${origin}/admin/predictivo`, { waitUntil: 'domcontentloaded' }); await viewerReady(); await shoot('predictivo')
    checkpoint(`capturas ${label}`)
  } else {
    const nav = '.admin-nav'
    const activeItems = () => page.$$eval(`${nav} [aria-current="page"]`, items => items.map(item => item.getAttribute('href')))
    const SECTIONS = [
      ['/admin/inicio', 'Inicio', 'inicio'], ['/admin/predictivo', null, 'predictivo'], ['/admin/alertas', 'Alertas internas', 'alertas'],
      ['/admin/reportes', 'Reportes ciudadanos', 'reportes'], ['/admin/contenido', 'Contenido preventivo', 'contenido'],
      ['/admin/cuentas', 'Cuentas administrativas', 'cuentas'], ['/admin/auditoria', 'Auditoría', 'auditoria'],
    ]
    const ready = async (path, title) => {
      await page.waitForFunction(path => location.pathname === path, {}, path)
      if (path === '/admin/predictivo') await viewerReady(); else await heading(title)
      if (path === '/admin/alertas') await alertsReady()
    }

    // /admin → /admin/inicio; without a session the login (outside the frame) is shown.
    await page.goto(`${origin}/admin`, { waitUntil: 'networkidle0' })
    assert.equal(new URL(page.url()).pathname, '/admin/inicio')
    assert.equal(await page.$(nav), null, 'sin sesión no hay menú de Administración')
    await shoot('ingreso')
    await login(); await ready('/admin/inicio', 'Inicio')
    checkpoint('/admin lleva a /admin/inicio y el ingreso abre el marco')

    // Top bar: restricted area, the administrator's email and logout (no expiry: 01/12/2026).
    const bar = await page.$eval('.admin-topbar', e => e.textContent)
    assert.match(bar, /Área con acceso restringido/)
    assert.doesNotMatch(bar, /vence/)
    assert.ok(bar.includes(email), 'el correo del administrador aparece en la barra superior')
    assert.equal(await page.$eval('.admin-topbar .admin-logout', e => getComputedStyle(e).display !== 'none'), true, 'en escritorio «Cerrar sesión» sigue en la barra')
    assert.equal(await page.$eval('.admin-nav-logout', e => getComputedStyle(e).display), 'none')
    checkpoint('barra superior: acceso restringido, correo y cerrar sesión (sin vencimiento)')

    // Context box: environment, disclosure and «Datos hasta» = the viewer's last evaluable week.
    const context = await page.$eval('.admin-context', e => e.textContent)
    assert.match(context, /Entorno\s*Local/); assert.match(context, /Divulgación\s*Protegida/)
    assert.equal(await page.$eval('.admin-context [data-week]', e => getComputedStyle(e).fontFamily.includes('IBM Plex Mono')), true)
    const week = await checkViewerWeek()
    await page.goto(`${origin}/admin/inicio`, { waitUntil: 'networkidle0' }); await heading('Inicio')
    checkpoint(`caja de contexto: entorno, divulgación y «Datos hasta» ${week.expected} = última semana evaluable del visor`)

    // Groups and items, in the design's order; every section opens its own screen.
    assert.deepEqual(await page.$$eval(`${nav} .admin-nav-group-title`, e => e.map(x => x.textContent)), ['Operación', 'Gestión'])
    assert.deepEqual(await page.$$eval(`${nav} a.admin-nav-item`, e => e.map(x => x.getAttribute('href'))), SECTIONS.map(s => s[0]))
    assert.match(await page.$eval('main', e => e.textContent), /Requiere tu atención/, 'Inicio tiene pantalla propia desde F5')
    assert.equal(await page.$('.admin-header a[href="/admin/predictivo"]'), null, 'el botón «Módulo predictivo» del encabezado ya no existe')
    await shoot('inicio')

    // Mouse navigation: each item opens its screen and is the only aria-current item.
    for (const [path, title, name] of SECTIONS.slice(1)) {
      await page.click(`${nav} a[href="${path}"]`); await ready(path, title)
      assert.deepEqual(await activeItems(), [path], `ítem activo en ${path}`)
      const style = await page.$eval(`${nav} a[href="${path}"]`, e => getComputedStyle(e).backgroundColor)
      assert.equal(style, 'rgb(220, 238, 231)', 'ítem activo en menta (#dceee7)')
      // F6.6: Auditoría has its own read-only screen (it replaced the «Próximamente» placeholder).
      if (path === '/admin/auditoria') {
        await page.waitForFunction(() => document.querySelector('.audit-results')?.getAttribute('aria-busy') === 'false')
        assert.match(await page.$eval('main', e => e.textContent), /Sólo se muestran acciones y metadatos/)
      }
      const audit = await auditAccessibility(page, '.admin-shell')
      assert.deepEqual(audit.unnamed, [], `${path}: controles con nombre`); assert.deepEqual(audit.lowContrast, [], `${path}: contraste AA`)
      await shoot(name)
    }
    checkpoint('navegación del menú, ítem activo (aria-current) y contraste AA en cada pantalla')

    // One subtitle style on every screen (F4 adjustment): same size, ≥ 14 px at 390 px.
    const subtitle = () => page.$eval('.admin-content .admin-header p, .admin-content .page-intro p:not(.pv-badge)', e => { const c = getComputedStyle(e); return `${c.fontSize} ${c.fontWeight} ${c.color}` })
    for (const [width, kind] of [[1440, 'escritorio'], [390, 'móvil']]) {
      await page.setViewport({ width, height: 1000 }); await settle()
      const styles = new Map()
      for (const [path, title] of SECTIONS) {
        await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' }); await ready(path, title)
        styles.set(path, await subtitle())
      }
      assert.equal(new Set(styles.values()).size, 1, `subtítulo uniforme en ${kind}: ${JSON.stringify([...styles])}`)
      const size = parseFloat([...styles.values()][0])
      if (width === 390) assert.ok(size >= 14, `subtítulo ≥ 14 px en móvil: ${size}`)
    }
    await page.setViewport({ width: 1440, height: 1000 })
    checkpoint('subtítulo de las pantallas con el mismo estilo (≥ 14 px en móvil)')

    // Fluid container: every screen at 390, 1280, 1366, 1440, 1920 and 2560 px. The content uses the
    // whole frame (right of the menu) with equal side margins; past 1600 px it stops and is centred.
    // At 1920 px the left and right margins differ by ≤ 48 px. Prose stays ≤ 75ch a line.
    const WIDTHS = [390, 1280, 1366, 1440, 1920, 2560], widthReport = []
    const measure = () => page.evaluate(() => {
      const frame = document.querySelector('.admin-frame').getBoundingClientRect(), main = document.querySelector('.admin-content .admin-page')
      const box = main.getBoundingClientRect(), style = getComputedStyle(main)
      const left = box.left + parseFloat(style.paddingLeft), right = box.right - parseFloat(style.paddingRight)
      // The widest block of the screen reaches the right edge of the content (no dead strip).
      const reach = Math.max(...[...main.children].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect().right))
      const topbar = document.querySelector('.admin-topbar').getBoundingClientRect()
      // .pv-context is a row of facts (model, period, …), not prose.
      const prose = [...main.querySelectorAll('p:not(.pv-context)')].filter(p => p.getClientRects().length && p.textContent.trim().length > 80).map(p => {
        const probe = document.createElement('span'); probe.style.cssText = 'position:absolute;visibility:hidden;width:76ch'; p.append(probe)
        const limit = probe.getBoundingClientRect().width; probe.remove()
        return { text: p.textContent.trim().slice(0, 40), width: Math.round(p.getBoundingClientRect().width), limit: Math.round(limit) }
      }).filter(p => p.width > p.limit)
      return { content: Math.round(right - left), marginLeft: Math.round(left - frame.left), marginRight: Math.round(frame.right - right),
        reachGap: Math.round(right - reach), topbar: [Math.round(topbar.left - frame.left), Math.round(frame.right - topbar.right)], prose,
        scroll: document.documentElement.scrollWidth <= innerWidth + 1 }
    })
    for (const width of WIDTHS) {
      await page.setViewport({ width, height: 1000 }); await settle()
      for (const [path, title, name] of SECTIONS) {
        await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' }); await ready(path, title); await settle()
        const m = await measure()
        widthReport.push({ width, screen: name, ...m })
        assert.ok(m.scroll, `${name} ${width}: sin scroll horizontal`)
        assert.ok(Math.abs(m.marginLeft - m.marginRight) <= 2, `${name} ${width}: márgenes laterales parejos ${JSON.stringify(m)}`)
        if (width === 1920) assert.ok(Math.abs(m.marginLeft - m.marginRight) <= 48, `${name} 1920: márgenes a ≤ 48 px ${JSON.stringify(m)}`)
        assert.ok(m.content <= 1601, `${name} ${width}: contenido con tope de 1600 px (${m.content})`)
        if (width >= 1280) assert.ok(m.marginLeft <= 48 || m.content >= 1599, `${name} ${width}: sólo se centra cuando supera el tope ${JSON.stringify(m)}`)
        assert.ok(m.reachGap <= 2, `${name} ${width}: el contenido llega al borde derecho ${JSON.stringify(m)}`)
        assert.deepEqual(m.topbar, [0, 0], `${name} ${width}: barra superior de lado a lado`)
        assert.deepEqual(m.prose, [], `${name} ${width}: párrafos ≤ 75 caracteres por línea`)
        await page.screenshot({ path: resolve(output, `ancho-${name}-${width}.private.png`), fullPage: true })
      }
    }
    await writeFile(resolve(output, 'anchos.private.json'), JSON.stringify(widthReport, null, 2))
    await page.setViewport({ width: 1440, height: 1000 })
    const at1920 = widthReport.filter(r => r.width === 1920), at2560 = widthReport.filter(r => r.width === 2560)
    checkpoint(`contenedor fluido en ${SECTIONS.length} pantallas × ${WIDTHS.length} anchos: a 1920 px contenido ${at1920[0].content} px con márgenes ${at1920[0].marginLeft}/${at1920[0].marginRight}; a 2560 px ${at2560[0].content} px centrado (${at2560[0].marginLeft}/${at2560[0].marginRight}); párrafos ≤ 75ch`)

    // Sticky side navigation on desktop (> 900 px): stays pinned while content scrolls, and scrolls
    // internally when the viewport is shorter than the menu items.
    await page.goto(`${origin}/admin/predictivo`, { waitUntil: 'domcontentloaded' }); await viewerReady()
    await page.setViewport({ width: 1440, height: 700 }); await settle()
    const stickyScroll = await page.evaluate(() => {
      window.scrollTo(0, 500)
      const navInner = document.querySelector('.admin-nav-inner')
      const topbar = document.querySelector('.admin-topbar')
      return {
        scrollY: Math.round(window.scrollY),
        navPosition: getComputedStyle(navInner).position,
        navTop: Math.round(navInner.getBoundingClientRect().top),
        topbarTop: Math.round(topbar.getBoundingClientRect().top),
      }
    })
    assert.ok(stickyScroll.scrollY >= 300, `la vista larga scrollea: ${stickyScroll.scrollY}`)
    assert.equal(stickyScroll.navPosition, 'sticky', 'barra lateral sticky en escritorio')
    assert.ok(Math.abs(stickyScroll.navTop) <= 1, `barra lateral fija en top=0 al scrollear: ${stickyScroll.navTop}`)
    assert.ok(stickyScroll.topbarTop < 0, `la barra superior y el contenido scrollean normalmente: ${stickyScroll.topbarTop}`)
    await page.screenshot({ path: resolve(output, 'predictivo-scrolled-desktop.private.png') })
    await page.setViewport({ width: 1440, height: 480 }); await settle()
    const innerScroll = await page.evaluate(() => {
      const navInner = document.querySelector('.admin-nav-inner')
      const maxScroll = navInner.scrollHeight - navInner.clientHeight
      navInner.scrollTop = maxScroll
      const contextBottom = Math.round(document.querySelector('.admin-context').getBoundingClientRect().bottom)
      return { maxScroll, scrollTop: Math.round(navInner.scrollTop), contextBottom, clientHeight: navInner.clientHeight }
    })
    assert.ok(innerScroll.maxScroll > 0 && innerScroll.scrollTop > 0, `barra lateral scrollea internamente en viewport bajo: ${JSON.stringify(innerScroll)}`)
    assert.ok(innerScroll.contextBottom <= innerScroll.clientHeight + 2, `caja de contexto visible al scrollear el menú: ${JSON.stringify(innerScroll)}`)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.setViewport({ width: 1440, height: 1000 })
    checkpoint('barra lateral fija al scrollear en escritorio y con scroll interno en viewports bajos')

    // Counters: only numbers the API returns (/alerts/status «pending», total of received reports).
    const token = await page.evaluate(() => sessionStorage.getItem('sigard_admin_token'))
    const api = (path, options = {}) => fetch(`${ALERTS_API}/api/v1/admin${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } })
      .then(async response => { assert.ok(response.ok, `${path}: ${response.status}`); return response.json() })
    const badge = href => page.$eval(`${nav} a[href="${href}"]`, e => e.querySelector('.admin-nav-badge')?.textContent ?? null)
    const status = await api('/alerts/status')
    assert.equal(status.pending, 0); assert.equal(await badge('/admin/alertas'), null, 'sin candidatas no hay número')
    // Fictional source only: a rule over two generated radios and manual evaluations create pending candidates.
    const model = status.models.find(m => m.capability === 'quantity').id
    await api('/alerts/rules', { method: 'POST', body: JSON.stringify({ name: 'Contador ficticio', capability: 'quantity', model, radio_ids: ['FX0000001', 'FX0000002'], threshold: 5, consecutive_weeks: 1, enabled: true }) })
    for (const week of status.weeks.slice(-6)) {
      await api('/alerts/evaluations', { method: 'POST', body: JSON.stringify({ target_week: week.target_week }) })
      if ((await api('/alerts/status')).pending > 0) break
    }
    const pending = (await api('/alerts/status')).pending
    assert.ok(pending > 0, 'la fuente ficticia generó candidatas pendientes')
    const received = (await api('/citizen-reports?status=recibido&page_size=1')).total
    await page.click(`${nav} a[href="/admin/reportes"]`); await ready('/admin/reportes', 'Reportes ciudadanos')
    await page.waitForFunction((nav, n) => document.querySelector(`${nav} a[href="/admin/alertas"] .admin-nav-badge`)?.textContent === String(n), {}, nav, pending)
    assert.match(await page.$eval(`${nav} a[href="/admin/alertas"] .admin-nav-badge`, e => e.getAttribute('aria-label')), new RegExp(`^${pending} pendientes de revisión$`))
    assert.equal(await page.$eval(`${nav} a[href="/admin/alertas"] .admin-nav-badge`, e => getComputedStyle(e).backgroundColor), 'rgb(166, 74, 18)', 'contador en naranja (#a64a12)')
    assert.equal(await badge('/admin/reportes'), received ? String(received) : null)
    for (const href of ['/admin/inicio', '/admin/predictivo', '/admin/contenido', '/admin/cuentas', '/admin/auditoria']) assert.equal(await badge(href), null)
    await shoot('contadores')
    checkpoint(`contadores de la API (alertas pendientes ${pending}, reportes recibidos ${received}); sin número cuando la API da 0`)

    // Keyboard: Tab reaches the menu with a visible focus ring; Enter opens the item.
    await page.goto(`${origin}/admin/reportes`, { waitUntil: 'networkidle0' }); await heading('Reportes ciudadanos')
    await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0) })
    let reached = false
    for (let i = 0; i < 40 && !reached; i++) {
      await page.keyboard.press('Tab')
      reached = await page.evaluate(() => document.activeElement?.getAttribute('href') === '/admin/cuentas')
    }
    assert.ok(reached, 'Tab llega a «Cuentas» en el menú')
    const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement); return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) } })
    assert.ok(ring.style !== 'none' && ring.width >= 2, `foco visible: ${JSON.stringify(ring)}`)
    await page.keyboard.press('Enter'); await ready('/admin/cuentas', 'Cuentas administrativas')
    assert.deepEqual(await activeItems(), ['/admin/cuentas'])
    checkpoint('teclado: Tab con foco visible y Enter abren el ítem')

    // Mobile 390 px: collapsible menu (button with aria-expanded), 44 px targets, no horizontal scroll.
    await page.setViewport({ width: 390, height: 900 }); await settle()
    assert.ok(await noHorizontalScroll())
    const toggle = '.admin-nav-toggle'
    assert.equal(await page.$eval(toggle, e => e.getAttribute('aria-expanded')), 'false')
    assert.equal(await page.$eval(`${nav} .admin-nav-items`, e => getComputedStyle(e).display), 'none', 'menú plegado en móvil')
    await page.click(toggle)
    assert.equal(await page.$eval(toggle, e => e.getAttribute('aria-expanded')), 'true')
    const sizes = await page.$$eval(`${nav} a.admin-nav-item, ${toggle}, ${nav} .admin-nav-logout`, e => e.map(x => [x.textContent.trim(), Math.round(x.getBoundingClientRect().height), Math.round(x.getBoundingClientRect().width)]))
    for (const [name, height, width] of sizes) assert.ok(height >= 44 && width >= 44, `área táctil de 44 px: ${name} ${width}×${height}`)
    assert.ok(await noHorizontalScroll())
    // Compact top bar (F4 adjustment): one line with lock and email; «Cerrar sesión» is the
    // last control of the drop-down menu and the top-bar button is hidden.
    const compact = await page.evaluate(() => {
      const bar = document.querySelector('.admin-topbar'), visible = e => e && getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0
      const tops = [...bar.querySelectorAll('.admin-restricted svg, .admin-email')].map(e => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2))
      const controls = [...document.querySelectorAll('#admin-nav-items a, #admin-nav-items button')].filter(visible)
      return { height: bar.getBoundingClientRect().height, centers: tops, barLogout: visible(bar.querySelector('.admin-logout')), last: controls.at(-1)?.textContent.trim(), text: bar.innerText }
    })
    assert.ok(compact.height <= 56, `barra superior compacta en 390 px: ${compact.height} px`)
    assert.ok(Math.max(...compact.centers) - Math.min(...compact.centers) <= 4, `una sola línea: ${compact.centers}`)
    assert.equal(compact.barLogout, false, 'en móvil «Cerrar sesión» no está en la barra')
    assert.equal(compact.last, 'Cerrar sesión', '«Cerrar sesión» es el último control del menú desplegable')
    assert.doesNotMatch(compact.text, /vence/)
    await page.screenshot({ path: resolve(output, 'menu-movil-abierto-mobile.private.png'), fullPage: true })
    await page.click(`${nav} a[href="/admin/contenido"]`); await ready('/admin/contenido', 'Contenido preventivo')
    assert.equal(await page.$eval(toggle, e => e.getAttribute('aria-expanded')), 'false', 'el menú se pliega al navegar')
    await page.screenshot({ path: resolve(output, 'barra-compacta-mobile.private.png'), clip: { x: 0, y: 0, width: 390, height: 260 } })
    await page.setViewport({ width: 1440, height: 1000 })
    checkpoint('móvil 390 px: menú desplegable, áreas táctiles de 44 px y sin scroll horizontal')

    // Old and direct routes; logout from the top bar (also inside the viewer).
    await page.goto(`${origin}/admin/reportes`, { waitUntil: 'networkidle0' }); await heading('Reportes ciudadanos')
    await page.goto(`${origin}/admin/predictivo?anio=2024&se=12`, { waitUntil: 'domcontentloaded' }); await viewerReady()
    assert.equal(new URL(page.url()).search, '?anio=2024&se=12')
    assert.deepEqual(await activeItems(), ['/admin/predictivo'])
    const closed = await page.evaluate(() => sessionStorage.getItem('sigard_admin_token'))
    await page.click('.admin-topbar .admin-logout')
    await page.waitForSelector('.admin-login'); assert.equal(await page.$(nav), null)
    assert.equal(await page.evaluate(() => sessionStorage.getItem('sigard_admin_token') ?? sessionStorage.getItem('sigard_admin_email')), null)
    assert.equal(new URL(page.url()).pathname, '/admin/predictivo')
    assert.doesNotMatch(await page.$eval('.admin-login', e => e.textContent), /servidor no lo confirmó/)
    // The server closed it too: the copied token is now rejected (token_version changed).
    const after = (await fetch(`${ALERTS_API}/api/v1/admin/users`, { headers: { Authorization: `Bearer ${closed}` } })).status
    assert.equal(after, 401, 'tras «Cerrar sesión» el mismo token copiado ya no sirve')
    checkpoint('/admin/reportes y /admin/predictivo directos; «Cerrar sesión» limpia la sesión y la revoca en el servidor')

    // No expiry by time: a token without `exp` keeps the frame open in every section (its requests
    // are held, see heldTokens, so no screen ends it). A token issued before 01/12/2026 with a past
    // `exp` is cleared on arrival. Unsigned script-made tokens (never valid on the server).
    const fakeToken = exp => `e30.${Buffer.from(JSON.stringify({ sub: '0', role: 'admin', exp })).toString('base64url')}.FICTIONAL`
    const stored = () => page.evaluate(() => [sessionStorage.getItem('sigard_admin_token'), sessionStorage.getItem('sigard_admin_email')])
    const plant = (token, mail) => page.evaluate((token, mail) => { sessionStorage.setItem('sigard_admin_token', token); sessionStorage.setItem('sigard_admin_email', mail) }, token, mail)
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' })
    const lasting = fakeToken(undefined); heldTokens.add(lasting)
    for (const [path] of SECTIONS) {
      await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' })
      await plant(lasting, 'sigue@example.test')
      await page.goto(`${origin}${path}`, { waitUntil: 'domcontentloaded' }); await page.waitForSelector(nav)
      await new Promise(done => setTimeout(done, 1500))
      assert.ok(await page.$(nav), `${path}: el marco sigue abierto`)
      assert.equal(await page.$('.admin-login'), null, `${path}: sin vuelta al ingreso`)
      assert.deepEqual(await stored(), [lasting, 'sigue@example.test'], `${path}: token y correo intactos`)
    }
    const expired = fakeToken(Math.floor(Date.now() / 1000) - 60); heldTokens.add(expired)
    await plant(expired, 'vencido@example.test')
    await page.goto(`${origin}/admin/auditoria`, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('.admin-login')
    await page.waitForFunction(() => sessionStorage.getItem('sigard_admin_email') === null)
    assert.deepEqual(await stored(), [null, null], 'un token vencido al llegar se borra con el correo')
    // A token the API rejects (401) on Inicio ends the session too: token and email removed.
    await plant(fakeToken(undefined) + 'X', 'rechazado@example.test')
    await page.goto(`${origin}/admin/inicio`, { waitUntil: 'domcontentloaded' }); await page.waitForSelector('.admin-login')
    await page.waitForFunction(() => sessionStorage.getItem('sigard_admin_token') === null)
    assert.deepEqual(await stored(), [null, null], 'un token rechazado por la API en Inicio se borra con el correo')
    assert.match(await page.$eval('.admin-login', e => e.textContent), /revocada/)
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' })
    for (const request of held.splice(0)) await request.abort().catch(() => {}) // already gone with its page
    checkpoint(`sin vencimiento: el marco sigue abierto en las ${SECTIONS.length} secciones; token viejo vencido al llegar y token rechazado en Inicio se borran con el correo`)

    // Public chrome (login v2): the public menu has no /admin link; staff enter by the footer.
    await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded' })
    assert.equal(new URL(page.url()).pathname, '/')
    assert.equal(await page.$('.main-nav a[href="/admin"]'), null, 'sin «Administración» en el menú público')
    assert.equal(await page.$eval('.site-footer a.footer-staff-link[href="/admin"]', e => e.textContent), 'Acceso para personal')
    checkpoint('/ es la portada pública y el personal entra por «Acceso para personal» del pie')
  }
  assert.deepEqual(errors, []); assert.deepEqual([...new Set(external)], [])
  const receipt = { status: 'passed', label, capture_only: captureOnly, source: 'generated_fictional_only', checks, browser_errors: errors }
  await writeFile(resolve(output, 'receipt.private.json'), JSON.stringify(receipt, null, 2))
  console.log(JSON.stringify(receipt, null, 2))
} finally {
  await browser.close()
  if (environment) { await environment.stop(); await environment.closed; environment = undefined }
}
