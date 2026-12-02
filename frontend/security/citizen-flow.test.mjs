import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { insideReportArea, normalizeReportText, REPORT_BOUNDS } from '../src/services/citizenReportValidation.mjs'

const source = (await readFile(new URL('../src/services/citizenReports.js', import.meta.url), 'utf8'))
  .replace("import { demoMode } from './demoMode'", 'const demoMode = false')
  .replaceAll('import.meta.env.VITE_API_URL', 'undefined')
  // A data: module cannot resolve relative imports; point the retry helper at its file.
  .replace("from './readRetry.mjs'", `from '${new URL('../src/services/readRetry.mjs', import.meta.url).href}'`)
const api = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)

test('report area accepts only finite city coordinates and preserves boundary points', () => {
  for (const point of [REPORT_BOUNDS[0], REPORT_BOUNDS[1], [-29.418, -66.856]]) assert.ok(insideReportArea(point))
  for (const point of [null, [], [NaN, 0], [-30, -66.856], [-29.418, -70], ['-29.4', -66.8]]) assert.equal(insideReportArea(point), false)
  assert.equal(normalizeReportText('  Agua   acumulada\n cerca de la plaza  '), 'Agua acumulada cerca de la plaza')
  assert.equal(normalizeReportText(' '.repeat(20)), '')
})

test('status request normalizes the code, propagates cancellation and avoids browser cache/credentials', async t => {
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith('/status/SGD-RPT-ABC123'))
    assert.equal(options.signal, controller.signal)
    assert.equal(options.cache, 'no-store')
    assert.equal(options.credentials, 'omit')
    return new Response(JSON.stringify({ tracking_code: 'SGD-RPT-ABC123', status: 'recibido' }), { headers: { 'Content-Type': 'application/json' } })
  })
  assert.equal((await api.getCitizenReportStatus('  sgd-rpt-abc123 ', { signal: controller.signal })).status, 'recibido')
})

test('network errors offer recovery while intentional cancellation stays silent to callers', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('network') })
  await assert.rejects(api.getCitizenReportStatus('SGD-RPT-ABC123'), /Revisá la conexión/)
  fetch.mock.mockImplementation(async () => { throw new DOMException('cancelled', 'AbortError') })
  await assert.rejects(api.getCitizenReportStatus('SGD-RPT-ABC123'), { name: 'AbortError' })
})

test('filtered export sends the same filters as the listing and preserves authentication errors', async t => {
  const filters = { category: 'agua_acumulada', neighborhood: 'Zona Ficticia', date_from: '2030-01-01', date_to: '' }
  const urls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    urls.push(url)
    assert.equal(options.headers.Authorization, 'Bearer fictitious-token')
    return new Response('{}', { status: 403, headers: { 'Content-Type': 'application/json' } })
  })
  await assert.rejects(api.listAdminReports('fictitious-token', filters), error => error.status === 403)
  await assert.rejects(api.downloadAdminExport('fictitious-token', filters), error => error.status === 403)
  assert.equal(new URL(urls[0]).search, new URL(urls[1]).search)
  assert.equal(new URL(urls[1]).searchParams.get('neighborhood'), 'Zona Ficticia')
})

// --- Report form v2 (static source checks; the browser suite exercises the real form).
const form = await readFile(new URL('../src/components/CitizenReportForm.jsx', import.meta.url), 'utf8')
const { REPORT_PRIVACY } = await import('../src/services/citizenReportValidation.mjs')

test('report form: visible labels and help text, optional marks, no examples inside the fields', () => {
  assert.doesNotMatch(form, /placeholder=/)
  for (const [id, label, help] of [
    ['report-description', 'Descripción del problema', 'Describí qué observaste, sin nombres, teléfonos, DNI ni información de salud.'],
    ['address-reference', 'Dirección o referencia (opcional)', 'Por ejemplo: una esquina o una plaza.'],
    ['report-neighborhood', 'Barrio (opcional)', 'Por ejemplo: Vargas.'],
  ]) {
    assert.ok(form.includes(`<label htmlFor="${id}">${label}</label><p id="${id}-help" className="field-help">${help}</p>`), label)
    assert.match(form, new RegExp(`id="${id}"[^>]*aria-describedby="${id}-help`), `${label} describes the field`)
  }
  for (const step of ['¿Qué observaste?', 'Contanos brevemente', 'Marcá la ubicación aproximada']) assert.ok(form.includes(`</span>${step}</legend>`), step)
})

test('report form: 600-character counter tied to the field and announced when typing pauses', () => {
  assert.match(form, /const DESCRIPTION_MAX = 600/)
  assert.match(form, /aria-describedby="report-description-help report-description-count"/)
  assert.match(form, /<p id="report-description-count" className="char-count">\{form\.description\.length\}\/\{DESCRIPTION_MAX\} caracteres<\/p>/)
  assert.match(form, /<p className="sr-only" role="status">\{counterAnnouncement\}<\/p>/)
  assert.match(form, /setCounterAnnouncement\(length \? `\$\{length\} de \$\{DESCRIPTION_MAX\} caracteres` : ''\)/)
})

test('report form: categories keep their values; location only on request; privacy wording', () => {
  assert.ok(form.includes(`['evaluacion_control_vectorial', 'Pedir que evalúen fumigar la zona']`))
  for (const value of ['agua_acumulada', 'neumaticos_chatarra', 'microbasural', 'criadero_espacio_publico', 'alta_presencia_mosquitos', 'otro']) assert.ok(form.includes(`['${value}', `), value)
  assert.equal((form.match(/navigator\.geolocation\.getCurrentPosition/g) || []).length, 1)
  assert.match(form, /function useMyLocation\(\) \{/)
  assert.match(form, /onClick=\{useMyLocation\}/)
  assert.match(REPORT_PRIVACY.body, /solo lo ve el personal autorizado y se borra pasado un tiempo/)
  assert.match(form, /className="submit-report"/)
})
