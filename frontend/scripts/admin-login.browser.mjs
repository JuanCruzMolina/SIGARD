// Browser check of the staff login (design «Login SIGARD v2») at 1440 and 390 px.
// Owns its Vite (5179) and the disposable public-content fixture API (versioned prevention guidance,
// for the Emergencias chip). POST /api/v1/admin/session never reaches a server: the page request is
// answered here (401 like the API for an unknown email or a wrong password, or held to see «cargando»),
// so no account, token or database is involved. Screenshots go to frontend/.tmp/admin-login-review/<label>/.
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
import { LOGIN_MESSAGES, LOGIN_PREVIEWS } from '../src/services/adminLogin.mjs'

const require = createRequire(import.meta.url)
const puppeteer = require(process.env.SIGARD_BROWSER_MODULE || 'puppeteer')
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outputBase = resolve(root, 'frontend/.tmp/admin-login-review')
const origin = 'http://127.0.0.1:5179'
const delay = ms => new Promise(r => setTimeout(r, ms))
const report = { checks: [], pageErrors: [], external: [], sessionRequests: [], accessibility: [] }
const check = async (name, run) => { await run(); report.checks.push(name); console.log(`ok - ${name}`) }
const DESKTOP = { width: 1440, height: 1000 }, PHONE = { width: 390, height: 844 }
const SCOPE = '.app-shell'

function startApi() {
  const child = spawn(resolve(root, 'backend/.venv/Scripts/python.exe'), ['-B', 'backend/tests/browser_activity_fixture.py', '--prevention'],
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
  return { ready, async stop() { child.stdin.end('stop\n'); if (!await Promise.race([closed.then(() => true), delay(5000).then(() => false)])) child.kill() } }
}

// How the fake session endpoint answers: { status, holdMs }.
let sessionAnswer = { status: 401, holdMs: 0 }
async function openPage(browser, apiPort) {
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', e => report.pageErrors.push(e.message))
  await page.setRequestInterception(true)
  page.on('request', async request => {
    const url = new URL(request.url())
    if (ADMIN_API_PORTS.includes(url.port) && url.pathname === '/api/v1/admin/session') {
      if (request.method() === 'OPTIONS') return request.respond({ status: 204, headers: { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST', 'access-control-allow-headers': 'content-type' } })
      const body = JSON.parse(request.postData() || '{}')
      report.sessionRequests.push({ email: body.email, hasPassword: Boolean(body.password) })
      const { status, holdMs } = sessionAnswer
      if (holdMs) await delay(holdMs)
      // Same body the API gives for an unknown email and for a wrong password.
      return request.respond({ status, contentType: 'application/json', headers: { 'access-control-allow-origin': origin }, body: JSON.stringify({ detail: 'Credenciales inválidas' }) }).catch(() => {})
    }
    if (ADMIN_API_PORTS.includes(url.port) && url.pathname.startsWith('/api/v1/')) return proxyRequest(request, `http://127.0.0.1:${apiPort}${url.pathname}${url.search}`)
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) && url.protocol.startsWith('http')) { report.external.push(url.origin); return request.abort() }
    return request.continue()
  })
  return page
}

const open = async (page, viewport, query = '') => {
  await page.setViewport(viewport)
  await page.goto(`${origin}/admin/inicio${query}`, { waitUntil: 'networkidle0' })
  await page.waitForSelector('.admin-login')
}
const focused = page => page.evaluate(() => { const e = document.activeElement; return e?.id || e?.className || e?.tagName })
const value = (page, selector) => page.$eval(selector, e => e.value)

// Layout and readability: no horizontal scroll, text >= 16 px, 44 px targets, AA contrast, named controls.
async function layout(page, context) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `desborde horizontal (${context})`)
  const small = await page.evaluate(scope => [...document.querySelectorAll(`${scope} *`)]
    .filter(e => !e.closest('svg') && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && e.getClientRects().length && parseFloat(getComputedStyle(e).fontSize) < 16)
    .map(e => `${e.tagName}.${e.className}: ${getComputedStyle(e).fontSize}`).slice(0, 5), SCOPE)
  assert.deepEqual(small, [], `texto menor a 16 px (${context})`)
  const targets = await page.evaluate(() => [...document.querySelectorAll('.staff-header a, .login-page a, .login-page button, .login-page input, .footer-staff-link')]
    .filter(e => e.getClientRects().length).map(e => { const r = e.getBoundingClientRect(); return { e: e.className || e.id, w: Math.round(r.width), h: Math.round(r.height) } })
    .filter(t => t.h < 44 || t.w < 44))
  assert.deepEqual(targets, [], `áreas táctiles menores a 44 px (${context})`)
  const audit = await auditAccessibility(page, SCOPE)
  report.accessibility.push({ context, unnamed: audit.unnamed.length, lowContrast: audit.lowContrast })
  assert.deepEqual(audit.unnamed, [], `controles sin nombre (${context})`)
  assert.deepEqual(audit.lowContrast, [], `contraste insuficiente (${context})`)
}

let browser, vite, api, output
try {
  vite = spawnOwned(process.execPath, ['frontend/node_modules/vite/bin/vite.js', 'frontend', '--host', '127.0.0.1', '--port', '5179', '--strictPort'],
    { cwd: root, env: { ...process.env, VITE_API_URL: 'http://localhost:8000' }, silent: true })
  for (let i = 0; i < 60; i++) { if (await fetch(origin).then(r => r.ok, () => false)) break; await delay(500) }
  api = startApi()
  const { port } = await api.ready
  output = await newRunDirectory(outputBase, runLabel())
  browser = await puppeteer.launch({ headless: true })
  const page = await openPage(browser, port)

  await check('estructura: un solo h1, encabezado reducido, sin menú público y acceso sólo en el pie', async () => {
    await open(page, DESKTOP)
    assert.deepEqual(await page.$$eval('h1', n => n.map(e => e.textContent)), ['Ingresar'])
    assert.equal(await page.$('.main-nav'), null); assert.equal(await page.$('.header-report'), null)
    await page.waitForSelector('.staff-header .header-emergency')
    assert.equal(await page.$eval('.footer-staff-link', e => [e.textContent, e.getAttribute('href')].join(' ')), 'Acceso para personal /admin')
    const text = await page.$eval(SCOPE, e => e.innerText)
    assert.doesNotMatch(text, /prototipo|demostraci|experimental|Olvidaste|Recordarme|Google|Administración/i)
    assert.equal(await page.$$eval('input[placeholder]', n => n.length), 0)
    assert.deepEqual(await page.$eval('#correo', e => ['type', 'autocomplete', 'inputmode', 'autocapitalize', 'spellcheck'].map(a => e.getAttribute(a))), ['email', 'username', 'email', 'off', 'false'])
    assert.deepEqual(await page.$eval('#clave', e => [e.type, e.autocomplete]), ['password', 'current-password'])
    assert.deepEqual(await page.$$eval('label', n => n.map(e => [e.htmlFor, e.textContent])), [['correo', 'Correo institucional'], ['clave', 'Contraseña']])
    assert.equal(await page.$eval('.login-submit', e => e.disabled), false, 'el botón no se deshabilita de antemano')
    assert.ok(await page.$$eval('.login-page svg, .staff-header svg', n => n.every(e => e.getAttribute('aria-hidden') === 'true')), 'íconos decorativos')
    await layout(page, 'normal-1440')
  })

  await check('orden de foco: Emergencias → Volver al sitio → correo → contraseña → Mostrar → Ingresar → pie', async () => {
    await page.evaluate(() => { document.activeElement?.blur(); window.scrollTo(0, 0) })
    const order = []
    for (let i = 0; i < 7; i++) { await page.keyboard.press('Tab'); order.push(await page.evaluate(() => document.activeElement.id || document.activeElement.textContent.trim())) }
    assert.deepEqual(order, [await page.$eval('.header-emergency', e => e.textContent.trim()), 'Volver al sitio', 'correo', 'clave', 'Mostrar', 'Ingresar', 'Acceso para personal'])
  })

  await check('validación: mensajes, aria-invalid/aria-describedby, foco en el primer error y error que se quita al corregir', async () => {
    await open(page, DESKTOP)
    await page.click('.login-submit')
    assert.equal(await focused(page), 'correo')
    assert.deepEqual(await page.$$eval('.login-field-error', n => n.map(e => e.textContent)), [LOGIN_MESSAGES.emailRequired, LOGIN_MESSAGES.passwordRequired])
    for (const [id, message] of [['correo', LOGIN_MESSAGES.emailRequired], ['clave', LOGIN_MESSAGES.passwordRequired]]) {
      assert.equal(await page.$eval(`#${id}`, e => e.getAttribute('aria-invalid')), 'true')
      assert.equal(await page.$eval(`#${id}`, e => document.getElementById(e.getAttribute('aria-describedby')).textContent), message)
    }
    assert.equal(report.sessionRequests.length, 0, 'no se envía con errores')
    await page.screenshot({ path: resolve(output, 'escritorio-3-error-de-campos.png'), fullPage: true })
    await page.type('#correo', 'persona')
    assert.equal(await page.$eval('#correo-error', e => e.textContent), LOGIN_MESSAGES.emailFormat)
    await page.type('#correo', '@ejemplo.test')
    assert.equal(await page.$('#correo-error'), null); assert.equal(await page.$eval('#correo', e => e.getAttribute('aria-invalid')), null)
    await page.click('.login-submit')
    assert.equal(await focused(page), 'clave', 'el foco va al primer campo con error')
    await page.type('#clave', 'x')
    assert.equal(await page.$('#clave-error'), null)
    await page.click('#correo', { clickCount: 3 }); await page.type('#correo', 'persona@')
    await page.click('.login-submit')
    assert.equal(await page.$eval('#correo-error', e => e.textContent), LOGIN_MESSAGES.emailFormat)
    assert.equal(report.sessionRequests.length, 0)
  })

  await check('Mostrar / Ocultar', async () => {
    await open(page, DESKTOP)
    await page.type('#clave', 'ficticia')
    assert.deepEqual(await page.$eval('.login-toggle', e => [e.type, e.getAttribute('aria-controls'), e.getAttribute('aria-pressed'), e.textContent]), ['button', 'clave', 'false', 'Mostrar'])
    await page.click('.login-toggle')
    assert.deepEqual(await page.$eval('.login-toggle', e => [e.getAttribute('aria-pressed'), e.textContent]), ['true', 'Ocultar'])
    assert.equal(await page.$eval('#clave', e => e.type), 'text')
    await page.click('.login-toggle')
    assert.equal(await page.$eval('#clave', e => e.type), 'password')
    assert.equal(await value(page, '#clave'), 'ficticia', 'el valor no cambia')
  })

  await check('cargando: aria-busy, campos de sólo lectura, Mostrar inactivo y un solo envío', async () => {
    await open(page, DESKTOP)
    sessionAnswer = { status: 401, holdMs: 2500 }
    const before = report.sessionRequests.length
    await page.type('#correo', 'persona@ejemplo.test'); await page.type('#clave', 'ficticia')
    await page.click('.login-submit')
    await page.waitForSelector('form[aria-busy="true"]')
    assert.deepEqual(await page.$$eval('.login-control input', n => n.map(e => [e.readOnly, e.disabled])), [[true, false], [true, false]])
    assert.equal(await page.$eval('.login-control', e => getComputedStyle(e).backgroundColor), 'rgb(245, 248, 246)', 'fondo del diseño mientras se envía')
    assert.equal(await page.$eval('.login-control input', e => getComputedStyle(e).color), 'rgb(16, 32, 31)', 'el texto sigue en tinta')
    assert.equal(await page.$eval('.login-toggle', e => getComputedStyle(e).color), 'rgb(91, 107, 105)', 'Mostrar en gris del diseño')
    assert.equal(await page.$eval('.login-toggle', e => e.disabled), true)
    assert.deepEqual(await page.$eval('.login-submit', e => [e.disabled, e.textContent]), [true, 'Ingresando…'])
    assert.deepEqual(await page.$$eval('.login-submit, .login-toggle', n => n.map(e => getComputedStyle(e).opacity)), ['1', '1'], 'legibles mientras se envía')
    await page.screenshot({ path: resolve(output, 'escritorio-4-cargando.png'), fullPage: true })
    await page.$eval('.admin-login', form => form.requestSubmit())
    await page.waitForSelector('[role="alert"]')
    assert.equal(report.sessionRequests.length - before, 1, 'sin doble envío')
    sessionAnswer = { status: 401, holdMs: 0 }
  })

  await check('error de credenciales: mismo mensaje para correo inexistente y contraseña incorrecta, foco en el aviso, correo conservado y contraseña vacía', async () => {
    const seen = []
    for (const [email, password] of [['inexistente@ejemplo.test', 'cualquiera'], ['persona@ejemplo.test', 'equivocada']]) {
      await open(page, DESKTOP)
      await page.type('#correo', email); await page.type('#clave', password)
      await page.click('.login-toggle') // visible password: it is hidden again after the failure
      await page.click('.login-submit')
      await page.waitForSelector('.login-notice-error')
      const notice = await page.$eval('.login-notice-error', e => [e.getAttribute('role'), e.getAttribute('tabindex'), e.textContent])
      assert.deepEqual(notice.slice(0, 2), ['alert', '-1'])
      seen.push(notice[2])
      await page.waitForFunction(() => document.activeElement?.classList.contains('login-notice-error'))
      assert.equal(await value(page, '#correo'), email); assert.equal(await value(page, '#clave'), '')
      assert.equal(await page.$eval('#clave', e => e.type), 'password')
      assert.equal(await page.$$eval('[aria-invalid="true"], .login-control.invalid, .login-field-error', n => n.length), 0, 'ningún campo en rojo')
    }
    assert.deepEqual(seen, [LOGIN_MESSAGES.credentials, LOGIN_MESSAGES.credentials])
    await page.screenshot({ path: resolve(output, 'escritorio-5-error-de-credenciales.png'), fullPage: true })
    await layout(page, 'credenciales-1440')
  })

  await check('vistas de desarrollo (?estado=) y capturas a 1440 y 390 px', async () => {
    for (const [viewport, prefix] of [[DESKTOP, 'escritorio'], [PHONE, 'celular']]) {
      for (const [index, name] of LOGIN_PREVIEWS.entries()) {
        await open(page, viewport, name === 'normal' ? '' : `?estado=${name}`)
        if (name === 'foco') await page.waitForFunction(() => document.activeElement?.id === 'clave')
        await layout(page, `${name}-${viewport.width}`)
        await page.screenshot({ path: resolve(output, `vista-${prefix}-${index + 1}-${name}.png`), fullPage: true })
      }
    }
  })

  await check('celular: formulario primero, panel reducido debajo, «Volver al sitio» en la tarjeta y sin desplazamiento horizontal', async () => {
    await open(page, PHONE)
    const boxes = await page.evaluate(() => Object.fromEntries(['.login-form-side', '.login-panel'].map(s => [s, document.querySelector(s).getBoundingClientRect().top])))
    assert.ok(boxes['.login-form-side'] < boxes['.login-panel'])
    assert.equal(await page.$eval('.staff-header .login-back', e => getComputedStyle(e).display), 'none')
    assert.notEqual(await page.$eval('.login-back-card', e => getComputedStyle(e).display), 'none')
    assert.equal(await page.$eval('.login-audit', e => getComputedStyle(e).display), 'none')
    assert.notEqual(await page.$eval('.login-kicker-text', e => getComputedStyle(e).display), 'none')
    assert.equal(await page.$eval('meta[name="viewport"]', e => e.content).then(c => /user-scalable=no|maximum-scale=1(?!\d)/.test(c)), false, 'zoom permitido')
  })

  assert.deepEqual(report.pageErrors, [], 'errores de página')
  assert.deepEqual(report.external, [], 'sin conexiones externas')
  console.log(`\n${report.checks.length} comprobaciones aprobadas. Capturas: ${output}`)
} finally {
  if (output) await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2))
  await browser?.close()
  await api?.stop()
  await vite?.stop()
}
