// dev:demo flow for editable prevention content: real FastAPI + disposable SQLite,
// session-only admin. Edits are fictitious text; credentials stay in memory only.
// Screenshots go to frontend/.tmp/prevention-admin (ignored by Git).
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { access, mkdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { auditAccessibility, tabReaches } from './browser-a11y.mjs'
import { demoRuntime } from './dev-demo.mjs'
import { portAvailable, startDevelopment } from './dev.mjs'
import { CONTENT_PENDING, INTRO_SLUGS } from '../src/services/preventionContent.mjs'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.SIGARD_BROWSER_MODULE || 'puppeteer')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const output = resolve(root, 'frontend/.tmp/prevention-admin')
const origin = 'http://127.0.0.1:5173'
const api = 'http://127.0.0.1:8766'
const editedTitle = 'Prevenir en casa: revisión ficticia de demostración'
const draftMarker = 'Paso ficticio agregado sólo para la demostración.'
const principleTitle = 'Principio ficticio publicado sólo para la prueba'
for (const port of [5173, 5174, 8766]) assert.ok(await portAvailable(port), `Port ${port} must be free; no existing service will be stopped`)

let session, service, browser
const errors = [], unexpectedRequests = []
const checkpoint = name => console.log(`✔ ${name}`)
try {
  await mkdir(output, { recursive: true })
  const runtime = demoRuntime()
  const original = runtime.startCompanion
  runtime.startCompanion = () => { service = original(); return service }
  runtime.announce = () => {}
  session = await startDevelopment(runtime)
  const directory = service.directory
  await access(resolve(directory, 'demo.sqlite3'))

  const initial = await (await fetch(`${api}/api/v1/public/prevention`)).json()
  assert.equal(initial.initialized, true)
  assert.equal(initial.sections.length, 5)
  assert.equal((await fetch(`${api}/api/v1/admin/prevention`)).status, 401)
  assert.equal((await fetch(`${api}/api/v1/admin/prevention`, { headers: { Authorization: 'Bearer invalid' } })).status, 401)
  checkpoint('Demo API seeded 5 published sections from the static JSON; admin routes reject anonymous access')

  browser = await puppeteer.launch({ headless: true })
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', error => errors.push(error.message))
  let blockPreventionApi = false
  await page.setRequestInterception(true)
  page.on('request', request => {
    const url = new URL(request.url())
    if (blockPreventionApi && url.pathname === '/api/v1/public/prevention') return request.abort()
    if (['data:', 'blob:'].includes(url.protocol) || url.hostname === '127.0.0.1' && ['5173', '5174', '8766'].includes(url.port)) return request.continue()
    unexpectedRequests.push(`${url.protocol}//${url.hostname}:${url.port}`)
    return request.abort()
  })
  const fill = async (selector, value) => {
    await page.click(selector)
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control')
    await page.keyboard.press('Backspace'); if (value) await page.type(selector, value)
  }
  const clickText = async text => {
    await page.waitForFunction(text => [...document.querySelectorAll('button')].some(button => button.textContent === text && !button.disabled), {}, text)
    await page.evaluate(text => [...document.querySelectorAll('button')].find(button => button.textContent === text && !button.disabled).click(), text)
  }
  const noHorizontalScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
  const shoot = async (name) => {
    for (const [label, width] of [['desktop', 1440], ['mobile', 390]]) {
      await page.setViewport({ width, height: 1000 })
      await new Promise(done => setTimeout(done, 150))
      assert.ok(await noHorizontalScroll(), `${name} ${label} without horizontal scroll`)
      await page.screenshot({ path: resolve(output, `${name}-${label}.png`), fullPage: true })
    }
    await page.setViewport({ width: 1440, height: 1000 })
  }
  // The published health content is shown on Inicio (/); /prevencion (Ayuda y reportes) keeps the
  // facilities, the report and its follow-up.
  const PREVENTION_TITLE = 'article[data-slug="prevencion"] > h3'
  const openPublic = async () => {
    await page.goto(origin + '/', { waitUntil: 'networkidle0' })
    await page.waitForSelector('#home-care-title')
    await page.waitForFunction(() => document.querySelector('.public-home')?.dataset.sectionsSource)
  }

  await page.setViewport({ width: 1440, height: 1000 })
  await openPublic()
  assert.equal(await page.$eval('.public-home', node => node.dataset.sectionsSource), 'api')
  assert.equal(await page.$eval(PREVENTION_TITLE, node => node.textContent), 'Prevenir empieza por eliminar criaderos')
  assert.equal(await page.$$eval('article[data-slug="prevencion"] > ul > li', nodes => nodes.length), 7)
  checkpoint('Inicio renders the published API sections, complete')
  // Intro texts not yet published: nothing is shown on Inicio, never a sentence written in the code nor the pending text.
  assert.equal(await page.$('.home-intro, .home-principle'), null)
  assert.ok(!(await page.$eval('.public-home', node => node.textContent)).includes(CONTENT_PENDING))
  assert.equal(await page.$eval('#home-care-title', node => node.textContent), 'Síntomas y cuándo consultar')
  assert.equal(await page.$('#mas-informacion'), null)
  checkpoint('Unpublished intro texts are not shown on Inicio')

  // Ayuda y reportes: text of at least 16 px, 44 px targets, contrast, names, no horizontal
  // scroll, and the index marking the visible section (aria-current).
  await page.goto(origin + '/prevencion', { waitUntil: 'networkidle0' })
  await page.waitForSelector('#prevention-page-title')
  const TARGETS = '.section-nav a, .emergency-panel a, .facility-actions a, .facility-list summary, .location-help button, .address-search, .submit-report, .status-submit'
  for (const width of [1440, 390]) {
    await page.setViewport({ width, height: 1000 })
    await new Promise(done => setTimeout(done, 150))
    assert.ok(await noHorizontalScroll(), `/prevencion ${width}px without horizontal scroll`)
    const audit = await auditAccessibility(page, '.prevention-page')
    assert.deepEqual(audit.unnamed, [], `/prevencion controles sin nombre (${width}px)`)
    assert.deepEqual(audit.lowContrast, [], `/prevencion contraste insuficiente (${width}px)`)
    const small = await page.evaluate(() => {
      const out = []
      const walker = document.createTreeWalker(document.querySelector('.prevention-page'), NodeFilter.SHOW_TEXT, { acceptNode: n => n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT })
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const e = node.parentElement
        if (!e || e.closest('.leaflet-container, .sr-only')) continue
        const size = parseFloat(getComputedStyle(e).fontSize)
        if (size < 16 && e.getBoundingClientRect().width > 0) out.push(`${node.textContent.trim().slice(0, 30)} (${size}px)`)
      }
      return out
    })
    assert.deepEqual(small, [], `/prevencion texto menor a 16 px (${width}px)`)
    const tiny = await page.$$eval(TARGETS, nodes => nodes.filter(n => n.getBoundingClientRect().width > 0)
      .filter(n => { const r = n.getBoundingClientRect(); return r.width < 44 || r.height < 43.5 }).map(n => `${n.textContent.trim()} ${Math.round(n.getBoundingClientRect().width)}×${Math.round(n.getBoundingClientRect().height)}`))
    assert.deepEqual(tiny, [], `/prevencion áreas táctiles menores a 44 px (${width}px)`)
    assert.deepEqual(await page.$$eval('.prevention-page h1', nodes => nodes.length), 1)
    assert.equal(await page.$$eval('input[placeholder], textarea[placeholder]', nodes => nodes.length), 0)
  }
  await page.setViewport({ width: 1440, height: 1000 })
  const current = () => page.$eval('.section-nav a[aria-current]', node => node.getAttribute('href'))
  assert.deepEqual(await page.$$eval('.section-nav a', nodes => nodes.map(node => node.getAttribute('href'))), ['#centros', '#reportar', '#seguimiento'])
  assert.equal(await current(), '#centros')
  await page.click('.section-nav a[href="#reportar"]')
  await page.waitForFunction(() => document.querySelector('.section-nav a[aria-current]')?.getAttribute('href') === '#reportar')
  assert.equal(await page.$$eval('.section-nav a[aria-current]', nodes => nodes.length), 1)
  assert.equal(await page.$eval('.emergency-panel a', node => node.getAttribute('href')), 'tel:107')
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  await page.waitForFunction(() => document.querySelector('.section-nav a[aria-current]')?.getAttribute('href') === '#seguimiento')
  await page.evaluate(() => window.scrollTo(0, 0))
  await shoot('public-v2')
  checkpoint('Ayuda y reportes: 16 px text, 44 px targets, contrast, index aria-current, 1440/390 without horizontal scroll')

  await page.goto(origin + '/admin/reportes', { waitUntil: 'networkidle0' })
  await fill('.admin-login input[type="email"]', service.credentials.email)
  await fill('.admin-login input[type="password"]', service.credentials.password)
  await clickText('Ingresar')
  await (await page.waitForSelector('.admin-nav a[href="/admin/contenido"]')).click()
  await page.waitForSelector('.prevention-section-list li button')
  assert.equal(await page.$$eval('.prevention-section-list li button', nodes => nodes.length), 5)
  await page.click('.prevention-section-list li button')
  await page.waitForFunction(() => document.querySelector('.prevention-history li')?.textContent.includes('Carga inicial'))
  for (const width of [1440, 390]) {
    await page.setViewport({ width, height: 1000 })
    const audit = await auditAccessibility(page, 'main')
    assert.deepEqual(audit.unnamed, [], `controles sin nombre (${width}px)`)
    assert.deepEqual(audit.lowContrast, [], `contraste insuficiente (${width}px)`)
  }
  await page.setViewport({ width: 1440, height: 1000 })
  assert.ok(await tabReaches(page, '.prevention-form input[name="title"]'), 'el título se alcanza con Tab')
  assert.ok(await tabReaches(page, '.prevention-form textarea[name="body"]'), 'el cuerpo se alcanza con Tab')
  checkpoint('Admin prevention editor: names, contrast and keyboard reachability')
  await fill('.prevention-form input[name="title"]', editedTitle)
  await page.$eval('.prevention-form textarea[name="body"]', textarea => textarea.focus())
  await page.$eval('.prevention-form textarea[name="body"]', textarea => textarea.setSelectionRange(textarea.value.length, textarea.value.length))
  await page.keyboard.type(`\n- ${draftMarker}`)
  await page.waitForFunction(marker => document.querySelector('.prevention-preview')?.textContent.includes(marker), {}, draftMarker)
  // Unsafe text is blocked before reaching the API and leaves the draft untouched.
  await page.keyboard.type(' <script>')
  await clickText('Guardar borrador')
  await page.waitForSelector('.prevention-form .field-error')
  await page.$eval('.prevention-form textarea[name="body"]', textarea => { textarea.focus(); textarea.setSelectionRange(textarea.value.length, textarea.value.length) })
  for (let i = 0; i < ' <script>'.length; i += 1) await page.keyboard.press('Backspace')
  await clickText('Guardar borrador')
  await page.waitForFunction(() => document.querySelector('.admin-prevention .account-notice')?.textContent.includes('Borrador guardado'))
  assert.match(await page.$eval('.prevention-editor .prevention-state', node => node.textContent), /cambios sin publicar/)
  await shoot('admin-editor')
  checkpoint('Admin saved a draft with preview; HTML was rejected client-side')

  const draftState = await (await fetch(`${api}/api/v1/public/prevention`)).text()
  assert.ok(!draftState.includes(editedTitle) && !draftState.includes(draftMarker), 'draft must stay private')
  const adminPage = page
  const publicPage = await browser.newPage()
  await publicPage.goto(origin + '/', { waitUntil: 'networkidle0' })
  await publicPage.waitForSelector(PREVENTION_TITLE)
  assert.equal(await publicPage.$eval(PREVENTION_TITLE, node => node.textContent), 'Prevenir empieza por eliminar criaderos')
  await publicPage.close()
  checkpoint('Inicio and API keep showing the published version while the draft is pending')

  await clickText('Publicar')
  await adminPage.waitForSelector('.prevention-confirm[role="alertdialog"]')
  assert.match(await page.$eval('.prevention-confirm h3', node => node.textContent), /versión 2/)
  await shoot('admin-confirm')
  await clickText('Confirmar publicación')
  await page.waitForFunction(() => document.querySelector('.admin-prevention .account-notice')?.textContent.includes('Versión 2 publicada'))
  await page.waitForFunction(() => document.querySelector('.prevention-history li strong')?.textContent === 'Publicada')
  const historyText = await page.$eval('.prevention-history', node => node.textContent)
  assert.ok(historyText.includes(service.credentials.email) && /Borrador editado/.test(historyText) && /Carga inicial/.test(historyText))
  checkpoint('Confirmation dialog published version 2; history shows author, dates and edits')

  await openPublic()
  assert.equal(await page.$eval(PREVENTION_TITLE, node => node.textContent), editedTitle)
  assert.ok((await page.$eval('article[data-slug="prevencion"]', node => node.textContent)).includes(draftMarker))
  assert.match(await page.$eval('article[data-slug="prevencion"] > .section-source', node => node.textContent), /versión 2/)
  await shoot('public-published')
  checkpoint('Inicio shows the newly published version')

  // A reserved intro section (fictional text) published from Administración appears on Inicio.
  await page.goto(origin + '/admin/reportes', { waitUntil: 'networkidle0' })
  await (await page.waitForSelector('.admin-nav a[href="/admin/contenido"]')).click()
  await page.waitForSelector('.prevention-section-list li button')
  await clickText('Nueva sección')
  await fill('.prevention-form input[name="slug"]', INTRO_SLUGS.preventionPrinciple)
  await fill('.prevention-form input[name="title"]', principleTitle)
  await fill('.prevention-form textarea[name="body"]', 'Texto ficticio de prueba del principio.')
  await fill('.prevention-form input[name="source_label"]', 'Fuente ficticia de prueba')
  await fill('.prevention-form input[name="source_url"]', 'https://example.org/fuente-ficticia')
  await clickText('Guardar borrador')
  await page.waitForFunction(() => document.querySelector('.admin-prevention .account-notice')?.textContent.includes('Borrador guardado'))
  await clickText('Publicar')
  await page.waitForSelector('.prevention-confirm[role="alertdialog"]')
  await clickText('Confirmar publicación')
  await page.waitForFunction(() => /publicada/.test(document.querySelector('.admin-prevention .account-notice')?.textContent || ''))
  await openPublic()
  assert.equal(await page.$eval('article[data-slug="prevencion"] .home-principle-title', node => node.textContent), principleTitle)
  assert.match(await page.$eval('.home-principle .section-source', node => node.textContent), /Fuente ficticia de prueba/)
  assert.equal(await page.$('.home-intro'), null, 'unpublished intro sections stay hidden')
  assert.ok(!(await page.$eval('.public-home', node => node.textContent)).includes(CONTENT_PENDING))
  assert.equal(await page.$('#mas-informacion'), null, 'reserved sections are not repeated under Más información')
  checkpoint('Published reserved intro section appears inside the prevention card on Inicio')

  await page.goto(origin + '/admin/reportes', { waitUntil: 'networkidle0' })
  await (await page.waitForSelector('.admin-nav a[href="/admin/contenido"]')).click()
  await page.waitForSelector('.prevention-section-list li button')
  await page.click('.prevention-section-list li button')
  await clickText('Despublicar')
  await clickText('Confirmar despublicación')
  await page.waitForFunction(() => document.querySelector('.admin-prevention .account-notice')?.textContent.includes('dejó de mostrarse'))
  await openPublic()
  assert.equal(await page.$('article[data-slug="prevencion"]'), null, 'unpublished section is hidden, not replaced by static fallback')
  assert.notEqual(await page.$('#hoy article[data-slug="control-vectorial"]'), null, 'vector control card stays in «Qué podés hacer hoy»')
  checkpoint('Unpublished section disappears from Inicio')

  blockPreventionApi = true
  await openPublic()
  assert.equal(await page.$eval('.public-home', node => node.dataset.sectionsSource), 'static')
  assert.equal(await page.$eval(PREVENTION_TITLE, node => node.textContent), 'Prevenir empieza por eliminar criaderos')
  assert.equal(await page.$('[role="alert"]'), null)
  await shoot('public-static-fallback')
  blockPreventionApi = false
  checkpoint('API unavailable: static JSON fallback without visible errors')

  assert.deepEqual(errors, [])
  assert.deepEqual(unexpectedRequests, [])
  await page.goto('about:blank')
  await session.stop(); assert.equal(await session.closed, 0); session = undefined
  await assert.rejects(access(directory), { code: 'ENOENT' })
  assert.ok(await portAvailable(8766)); assert.ok(await portAvailable(5173))
  checkpoint('Demo stopped; disposable SQLite and listeners removed')
  console.log(`Capturas: ${output}`)
} finally {
  await browser?.close()
  if (session) { await session.stop(); await session.closed }
}
