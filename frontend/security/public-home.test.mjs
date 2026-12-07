// Public home page (Inicio): helpers and server render with generated fictional data only.
// No activity package or cartography is read here; the versioned public prevention guidance is read once,
// only to confirm that every place of the photo strip is backed by its published text and source.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile, stat } from 'node:fs/promises'
import { transformWithOxc } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import {
  alarmLine, contactGroups, emergencyContact, EMPTY, HOME_PLACES, illustratedItems, longDate, placeCards, protectionItem, officialSources, PHONE_SOURCE_TITLE, publishedContacts, publishedPlaces, sourcesLine,
} from '../src/services/publicHome.mjs'
import { TRACKING_CODE_FORMAT } from '../src/services/citizenReportValidation.mjs'
import { blockItemTexts, CONTENT_PENDING, INTRO_SLUGS, legacySections, omitItems, parseRestrictedMarkdown } from '../src/services/preventionContent.mjs'

const fictionalContent = (emergencyStatus = 'publicado') => ({
  emergency_number: '0000',
  contacts: [
    { id: 'fict-emergency', category: 'emergencia', label: 'Emergencia ficticia', number_display: '0000', number_tel: '0000', purpose: 'Contacto ficticio.', source_url: 'https://example.org/a', reviewed_at: '2030-01-01', status: emergencyStatus },
    { id: 'fict-office', label: 'Oficina ficticia', number_display: '(0000) 000-001', number_tel: '+00000000001', purpose: 'Consultas ficticias.', source_url: 'https://example.org/b', reviewed_at: '2030-01-02', status: 'publicado' },
    { id: 'fict-office-2', label: 'Oficina ficticia', number_display: '(0000) 000-002', number_tel: '+00000000002', purpose: 'Alternativa ficticia.', source_url: 'https://example.org/b', reviewed_at: '2030-01-02', status: 'publicado' },
    { id: 'fict-short', label: 'Línea corta ficticia', number_display: '00', number_tel: '00', purpose: 'Código corto ficticio.', source_url: 'https://example.org/d', reviewed_at: '2030-01-02', status: 'confirmado' },
    { id: 'fict-pending', label: 'Línea ficticia por confirmar', number_display: '0800-000-0000', number_tel: '08000000000', purpose: 'Sin confirmar.', source_url: 'https://example.org/c', reviewed_at: '2030-01-03', status: 'vigencia_por_confirmar' },
  ],
  sources: [{ title: 'Fuente ficticia', publisher: 'Editor ficticio', url: 'https://example.org/fuente' }],
})
// Five fictional items per section: the home shows every one of them (no preview cut).
const ITEMS = 5
const body = slug => Array.from({ length: ITEMS }, (_, i) => `- Ítem ficticio ${i + 1} de ${slug}.`).join('\n')
const section = (slug, position) => ({ slug, title: `Título ficticio ${slug}`, body: body(slug), position, source_label: 'Fuente ficticia', source_url: 'https://example.org/fuente', version: 1 })
const ALL_SLUGS = ['prevencion', 'control-vectorial', 'sintomas', 'consejos-medicos', 'signos-alarma']
const prevention = ({ slugs = ALL_SLUGS, emergencyStatus, extra = [] } = {}) => ({ status: 'ready',
  data: { content: fictionalContent(emergencyStatus), sections: [...slugs.map((slug, i) => section(slug, i)), ...extra] } })
// Reserved intro sections and sections outside the page slugs, all fictional.
const intro = slug => ({ ...section(slug, 50), body: `Texto ficticio de ${slug}.` })
const INTROS = Object.values(INTRO_SLUGS).map(intro)
const EXTRAS = [{ ...section('extra-ficticia-a', 60), title: 'Extra ficticia A' }, { ...section('extra-ficticia-b', 61), title: 'Extra ficticia B' }]

test('review dates are plain language', () => {
  assert.equal(longDate('2024-06-15'), '15 de junio de 2024')
})

test('contacts and the emergency number are shown only when published or confirmed', () => {
  assert.deepEqual(publishedContacts(fictionalContent()).map(c => c.id), ['fict-emergency', 'fict-office', 'fict-office-2', 'fict-short'])
  assert.equal(emergencyContact(fictionalContent('publicado')).number_display, '0000')
  assert.equal(emergencyContact(fictionalContent('confirmado')).number_display, '0000')
  assert.equal(emergencyContact(fictionalContent('vigencia_por_confirmar')), null)
  assert.equal(emergencyContact({ ...fictionalContent(), emergency_number: '9999' }), null)
  assert.equal(emergencyContact({}), null)
})

test('contacts: only those marked as emergency are highlighted; the rest grouped by name', () => {
  const { urgent, groups } = contactGroups(fictionalContent())
  assert.deepEqual(urgent.map(c => c.id), ['fict-emergency'])
  // A short number that is not marked as emergency stays in the compact list.
  assert.deepEqual(groups.map(g => [g.label, g.contacts.map(c => c.id)]),
    [['Oficina ficticia', ['fict-office', 'fict-office-2']], ['Línea corta ficticia', ['fict-short']]])
  // Without the mark nothing is highlighted, even the emergency number or a short code.
  const unmarked = { ...fictionalContent(), contacts: fictionalContent().contacts.map(({ category, ...contact }) => contact) }
  assert.deepEqual(contactGroups(unmarked).urgent, [])
  assert.ok(!JSON.stringify(contactGroups(fictionalContent())).includes('fict-pending'))
})

test('«Fuentes oficiales» adds the source of every published phone that the list lacks, once', () => {
  const sources = officialSources(fictionalContent())
  assert.deepEqual(sources.map(s => [s.title, s.publisher, s.url]), [
    ['Fuente ficticia', 'Editor ficticio', 'https://example.org/fuente'],
    // Same site as a published source: its publisher. The pending phone's source is not added.
    [PHONE_SOURCE_TITLE, 'Editor ficticio', 'https://example.org/a'],
    [PHONE_SOURCE_TITLE, 'Editor ficticio', 'https://example.org/b'],
    [PHONE_SOURCE_TITLE, 'Editor ficticio', 'https://example.org/d'],
  ])
  // Another site: only the title; a phone source already listed is not repeated.
  const other = { ...fictionalContent(), sources: [{ title: 'B ficticia', publisher: 'Editor B', url: 'https://example.org/b' }], contacts: [
    { id: 'x', label: 'X', number_display: '1', number_tel: '1', source_url: 'https://otro.example.net/', status: 'publicado' },
    { id: 'y', label: 'Y', number_display: '2', number_tel: '2', source_url: 'https://example.org/b', status: 'publicado' }] }
  assert.deepEqual(officialSources(other).map(s => [s.title, s.publisher]), [['B ficticia', 'Editor B'], [PHONE_SOURCE_TITLE, '']])
  assert.deepEqual(officialSources({}), [])
})

test('alarm strip line: published title and every item, verbatim', () => {
  assert.deepEqual(alarmLine(section('signos-alarma', 0)), { title: 'Título ficticio signos-alarma',
    text: Array.from({ length: ITEMS }, (_, i) => `Ítem ficticio ${i + 1} de signos-alarma.`).join(' ') })
  assert.deepEqual(alarmLine({ title: 'T', body: '**Uno** ficticio con [enlace](https://example.org/x).' }), { title: 'T', text: 'Uno ficticio con enlace.' })
  assert.equal(alarmLine(undefined), null)
})

// --- Server render of the real page component, with only the data loader stubbed.
const dataUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
const stubs = { '../services/preventionData': dataUrl('export const loadPreventionData=()=>new Promise(()=>{});') }
const loaded = new Map()
async function load(file) {
  if (loaded.has(file.href)) return loaded.get(file.href)
  let source = await readFile(file, 'utf8')
  if (file.pathname.endsWith('.jsx')) source = (await transformWithOxc(source, file.pathname, { jsx: { runtime: 'automatic' } })).code
  const pattern = /((?:from|import)\s*)(['"])([^'"]+)\2/g
  const targets = {}
  for (const [, , , spec] of source.matchAll(pattern)) {
    if (spec in targets) continue
    if (stubs[spec]) targets[spec] = stubs[spec]
    else if (!spec.startsWith('.')) targets[spec] = import.meta.resolve(spec)
    else if (spec.endsWith('.css')) targets[spec] = dataUrl('')
    else if (spec.endsWith('.webp')) targets[spec] = dataUrl(`export default ${JSON.stringify(`/assets/${spec.split('/').at(-1)}`)};`)
    else {
      const target = new URL(/\.[a-z]+$/.test(spec) ? spec : `${spec}.jsx`, file)
      targets[spec] = target.pathname.endsWith('.jsx') ? await load(target) : target.href
    }
  }
  const url = dataUrl(source.replace(pattern, (match, prefix, quote, spec) => prefix + JSON.stringify(targets[spec])))
  loaded.set(file.href, url)
  return url
}
const { HomeView } = await import(await load(new URL('../src/pages/Dashboard.jsx', import.meta.url)))
const render = props => renderToStaticMarkup(React.createElement(MemoryRouter, null, React.createElement(HomeView, props)))
const count = (html, text) => html.split(text).length - 1

const sectionOrder = html => [...html.matchAll(/<section[^>]*id="([a-z]+)"/g)].map(m => m[1])
const items = (html, slug) => (html.match(new RegExp(`<article data-slug="${slug}"[^>]*>.*?</article>`))?.[0].match(/<li>/g) || []).length

test('home: accesses, alarm strip and blocks in the new order, without figures, prediction, simulation, ranking or model names', () => {
  const html = render({ prevention: prevention() })
  // "Sobre SIGARD" lives in the site footer (App.jsx); "La ciudad en números" was removed: four blocks after the hero.
  assert.deepEqual(sectionOrder(html), ['hoy', 'sintomas', 'reporte', 'contactos'])
  assert.doesNotMatch(html, /id="datos"|La ciudad en números|city-figures|fictional-notice|data-date|home-bars|calendario|situacion/)
  assert.match(html, /<\/nav><\/div><div class="home-hero-visual"><span class="home-photo home-photo-header"[^>]*><img [^>]*><\/span>/, 'header photo after the accesses')
  assert.match(html, /<\/header><aside class="home-alarm"/, 'alarm strip right after the hero')
  // Floating card over the photo: the published emergency number only.
  assert.match(html, /<a class="home-hero-card" data-testid="hero-call" href="tel:0000">.*?Llamá al 0000<\/strong>/)
  assert.ok(html.indexOf('data-testid="alarm-strip"') < html.indexOf('id="hoy"'))
  // Fixed subtitle (the long variant that depended on the figures is gone).
  assert.match(html, /data-testid="home-subtitle">Cómo prevenirlo, qué síntomas observar y cómo avisar sobre un posible criadero\.</)
  // Complete content: every item of every section, no "Ver todo" and no link to the old /prevencion anchors.
  for (const slug of ALL_SLUGS) assert.equal(items(html, slug), ITEMS, slug)
  assert.doesNotMatch(html, /data-testid="see-all"|Ver todo/)
  assert.doesNotMatch(html, /\/prevencion#(prevenir|sintomas|contactos|mas-informacion)/)
  // Alarm strip: published title and every item, plus the published emergency call.
  const strip = html.match(/<aside class="home-alarm".*?<\/aside>/)[0]
  assert.ok(strip.includes(`<strong>Título ficticio signos-alarma:</strong> ${alarmLine(section('signos-alarma', 0)).text}`))
  assert.match(strip, /data-testid="alarm-call" href="tel:0000"/)
  // Every block has its small label over the title.
  assert.equal(count(html, 'class="home-eyebrow"'), 4)
  assert.match(html, /<a class="home-cta-secondary" href="#hoy">Cómo prevenir<\/a>/)
  assert.match(html, /<a [^>]*href="\/prevencion#reportar"[^>]*>Reportar un posible criadero<\/a>/)
  assert.match(html, /<a [^>]*href="\/mapa"[^>]*>Ver el mapa <svg[^>]*aria-hidden="true"[^>]*><path d="M5 12h14"><\/path><path d="m12 5 7 7-7 7"><\/path><\/svg><\/a>/)
  assert.match(html, /<a [^>]*href="\/prevencion#centros"[^>]*>Buscar un centro de salud<\/a>/)
  // The tracking card shows only the shape of a code, never a real or invented one.
  assert.match(html, new RegExp(`data-testid="code-format">.*?<strong>${TRACKING_CODE_FORMAT}</strong>`))
  assert.ok([...html.matchAll(/SGD[^<"]*/g)].every(m => m[0] === TRACKING_CODE_FORMAT))
  assert.doesNotMatch(html, /predic|simulaci|percentil|ranking|rf_|modelo|Random|radio censal/i)
  for (const slug of ALL_SLUGS) assert.match(html, new RegExp(`data-slug="${slug}"`))
  // No source per card: one line after the prevention cards names the publisher and links to the folded list.
  assert.equal(count(html, 'Fuente:'), 0)
  assert.match(html.match(/<section class="home-band" id="hoy".*?<\/section>/)[0], /<p class="home-sources-line" data-testid="sources-line">Información basada en las <a href="#fuentes-oficiales">guías del Editor ficticio<\/a>\.<\/p><\/section>$/)
  assert.match(html, /<details class="home-sources" id="fuentes-oficiales"><summary><svg[^>]*class="home-chevron-closed"[^]*?<\/svg><svg[^>]*class="home-chevron-open"[^]*?<\/svg>Fuentes oficiales \(4\)<\/summary>/)
  assert.doesNotMatch(html, /prototipo|demostraci|Información del Ministerio|Información clara y oficial/i)
})

test('home layout: prevention, vector control and personal protection in one row; care cards complete', () => {
  const sections = [{ ...section('prevencion', 0), body: `${body('prevencion')}\n- Usá repelente ficticio y mosquiteros ficticios.` }, ...ALL_SLUGS.slice(1).map((slug, i) => section(slug, i + 1))]
  const html = render({ prevention: { status: 'ready', data: { content: fictionalContent(), sections } } })
  const cards = html.match(/<div class="home-cards tips">.*?<\/section>/)[0]
  assert.deepEqual([...cards.matchAll(/<article (?:data-slug="([a-z-]+)"|class="home-protection")/g)].map(m => m[1] || 'proteccion'), ['prevencion', 'control-vectorial', 'proteccion'])
  // The protection item lives in its own card, not again in the prevention list.
  assert.equal(items(html, 'prevencion'), ITEMS, 'prevention list without the protection item')
  // Line icons on a mint tile instead of numbers 1, 2, 3.
  assert.equal(count(cards, '<span class="home-tile" aria-hidden="true"><svg'), 3)
  assert.match(html, /<div class="home-cards care">/)
  assert.equal(items(html, 'signos-alarma'), ITEMS)
  // Care cards: thermometer, help and alert line icons on the tile, no characters.
  const care = html.match(/<div class="home-cards care">.*?<\/section>/)[0]
  assert.deepEqual([...care.matchAll(/<article data-slug="([a-z-]+)"[^>]*><span class="home-tile" aria-hidden="true"><svg[^>]*>(.*?)<\/svg>/g)].map(m => [m[1], ['M14 4v10.54', 'M9.09 9', 'M12 8v4'].find(d => m[2].includes(d))]),
    [['sintomas', 'M14 4v10.54'], ['consejos-medicos', 'M9.09 9'], ['signos-alarma', 'M12 8v4']])
  // The CSS: three equal cards in one row, stretched to the same height; one column up to 1080 px.
  return readFile(new URL('../src/PublicHome.css', import.meta.url), 'utf8').then(css => {
    assert.match(css, /\.home-cards:is\(\.tips, \.care, \.extra\) \{ gap: 24px; align-items: stretch;/)
    assert.match(css, /\.home-cards\.tips \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/)
    assert.match(css, /\.home-cards\.extra \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\); \}/)
    assert.doesNotMatch(css, /article\[data-slug="prevencion"\]/, 'no card on the whole row')
    assert.match(css, /@media \(max-width: 1080px\) \{[^]*\.home-cards:is\(\.tips, \.care\) \{ grid-template-columns: 1fr; \}/)
  })
})

test('home symptoms: fixed scope sentence always; intro texts only when published, never the pending text', () => {
  const plain = render({ prevention: prevention() })
  const care = plain.match(/<section class="home-band tint" id="sintomas".*?<\/section>/)[0]
  assert.match(care, /<h2 id="home-care-title">Síntomas y cuándo consultar<\/h2><p class="home-diagnosis" data-testid="diagnosis-note">SIGARD brinda orientación general; no realiza diagnósticos\.<\/p>/)
  assert.equal(count(plain, 'SIGARD brinda orientación general; no realiza diagnósticos.'), 1)
  assert.doesNotMatch(plain, /home-intro|home-principle|prevencion-resumen|prevencion-principio|sintomas-encabezado/)
  assert.ok(!plain.includes(CONTENT_PENDING), 'no pending text for unpublished intro sections')

  const html = render({ prevention: prevention({ extra: INTROS }) })
  assert.ok(!html.includes(CONTENT_PENDING))
  // Summary under «Qué podés hacer hoy», without a source line of its own.
  assert.match(html, /<h2 id="home-today-title">Qué podés hacer hoy<\/h2><div class="home-intro" data-slug="prevencion-resumen"><p><span>Texto ficticio de prevencion-resumen\.<\/span><\/p><\/div>/)
  // Principle inside the prevention card, between the card title and the list.
  assert.match(html, /<article data-slug="prevencion"><span class="home-tile"[^]*?<\/span><h3>Título ficticio prevencion<\/h3><div class="home-principle" data-slug="prevencion-principio"><p class="home-principle-title">Título ficticio prevencion-principio<\/p><p><span>Texto ficticio de prevencion-principio\.<\/span><\/p><\/div><ul>/)
  // Symptoms heading body first, then the fixed sentence; the section title does not change.
  assert.match(html, /<h2 id="home-care-title">Síntomas y cuándo consultar<\/h2><div class="home-intro" data-slug="sintomas-encabezado"><p><span>Texto ficticio de sintomas-encabezado\.<\/span><\/p><\/div><p class="home-diagnosis"/)
  assert.doesNotMatch(html, /Título ficticio sintomas-encabezado|Título ficticio prevencion-resumen/)
  // Reserved intro slugs never reappear under «Más información preventiva».
  assert.doesNotMatch(html, /id="mas-informacion"/)
})

test('home «Más información preventiva»: published sections outside the page slugs, complete, after the cards', () => {
  const html = render({ prevention: prevention({ extra: [...INTROS, ...EXTRAS] }) })
  const today = html.match(/<section class="home-band" id="hoy".*?<\/section>/)[0]
  assert.equal(count(html, 'id="mas-informacion"'), 1)
  assert.ok(today.indexOf('<div class="home-cards tips">') < today.indexOf('id="mas-informacion"'), 'after the prevention cards, inside «hoy»')
  const block = today.match(/<div id="mas-informacion".*$/)[0]
  assert.match(block, /^<div id="mas-informacion" class="home-extra" aria-labelledby="home-extra-title"><h3 id="home-extra-title">Más información preventiva<\/h3><div class="home-cards extra">/)
  assert.deepEqual([...block.matchAll(/<article data-slug="([a-z-]+)"><h3>([^<]+)<\/h3>/g)].map(m => [m[1], m[2]]), [['extra-ficticia-a', 'Extra ficticia A'], ['extra-ficticia-b', 'Extra ficticia B']])
  for (const slug of ['extra-ficticia-a', 'extra-ficticia-b']) assert.equal(items(html, slug), ITEMS, `${slug} complete`)
  assert.equal(count(block, 'Fuente:'), 0)
  assert.doesNotMatch(block, /tips|data-slug="(prevencion-resumen|prevencion-principio|sintomas-encabezado)"/)
  // Without extra sections the block is not rendered.
  assert.doesNotMatch(render({ prevention: prevention({ extra: INTROS }) }), /mas-informacion|Más información preventiva/)
})

test('home empty states: no API, no published content, loading', () => {
  const empty = render({ prevention: prevention({ slugs: [] }) })
  assert.equal(count(empty, EMPTY.content), 2)
  assert.doesNotMatch(empty, /mas-informacion|home-intro|Ir a Prevención y ayuda|href="\/prevencion"/)
  assert.match(empty, /data-testid="diagnosis-note"/)
  const unavailable = render({ prevention: { status: 'error' } })
  assert.doesNotMatch(unavailable, /data-testid="alarm-strip"/)
  assert.equal(count(unavailable, EMPTY.contentError), 3)
  assert.doesNotMatch(unavailable, /data-testid="emergency-call"/)
  const loading = render({ prevention: { status: 'loading' } })
  assert.equal(count(loading, 'Cargando contenido…'), 2)
  assert.match(loading, /Cargando teléfonos…/)
})

test('home emergency number follows the contacts rule', () => {
  const published = render({ prevention: prevention({ emergencyStatus: 'publicado' }) })
  assert.match(published, /<a class="home-call" data-testid="emergency-call" href="tel:0000">/)
  assert.match(published, /Oficina ficticia/)
  assert.doesNotMatch(published, /Línea ficticia por confirmar|0800-000-0000/)
  // Highlighted calls, a compact grouped list (one row, two numbers), no source per card or review line, folded sources.
  const urgent = published.match(/<ul class="home-urgent".*?<\/ul>/)[0]
  assert.equal(count(urgent, '<li>'), 1)
  assert.match(urgent, /<span class="home-phone-number">0000<\/span>/)
  assert.match(urgent, /<a class="home-call" href="tel:0000" aria-label="Llamar a Emergencia ficticia: 0000">Llamar<\/a>/)
  assert.doesNotMatch(urgent, /tel:00"/)
  const list = published.match(/<ul class="home-contacts".*?<\/ul>/)[0]
  assert.equal(count(list, '<li>'), 2)
  // Every call in the list goes to a published number (first number, "También" and the Llamar button).
  assert.deepEqual([...new Set([...list.matchAll(/href="tel:([^"]+)"/g)].map(m => m[1]))].sort(), ['+00000000001', '+00000000002', '00'])
  assert.match(list, /Línea corta ficticia.*href="tel:00"/)
  assert.doesNotMatch(list, /class="home-call"/)
  const phones = published.match(/<div class="home-phones">.*?<\/details>/)[0]
  assert.doesNotMatch(phones, /ver fuente|home-source"|contacts-reviewed|Revisado /)
  // Under the phones, only the folded «Fuentes oficiales» (published sources plus the phone sources).
  assert.match(phones, /<\/ul><\/div><details class="home-sources" id="fuentes-oficiales"><summary><svg[^>]*class="home-chevron-closed"[^]*?<\/svg><svg[^>]*class="home-chevron-open"[^]*?<\/svg>Fuentes oficiales \(4\)<\/summary>/)
  const pending = render({ prevention: prevention({ emergencyStatus: 'vigencia_por_confirmar' }) })
  assert.doesNotMatch(pending, /data-testid="(emergency-call|alarm-call)"|tel:0000"|Emergencia ficticia/)
  // Without a confirmed number the strip keeps the text and links to the symptoms block.
  const strip = pending.match(/<aside class="home-alarm".*?<\/aside>/)[0]
  assert.match(strip, /Título ficticio signos-alarma:/)
  assert.match(strip, /<a class="home-alarm-link" data-testid="alarm-link" href="#sintomas">/)
  assert.doesNotMatch(strip, /tel:/)
  const none = render({ prevention: { status: 'ready', data: { content: { ...fictionalContent(), contacts: [] }, sections: [] } } })
  assert.ok(none.includes(EMPTY.contacts))
})

test('home source writes no health advice, phone numbers or MVP layers', async () => {
  for (const path of ['../src/pages/Dashboard.jsx', '../src/services/publicHome.mjs', '../src/components/HomePhotos.jsx']) {
    const source = await readFile(new URL(path, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /fiebre|aspirina|ibuprofeno|paracetamol|dolor|vómito|sangrado|automedic|\b107\b|\b911\b|\d{3}-\d{4}/i, path)
    assert.doesNotMatch(source, /sigardData|SigardComponents|TopRadios|StatCard|predicted_cases|percentile|temporal_predictions|experimental_spatial/, path)
  }
})

test('home footer omits the MVP cutoff and technical source; /mapa keeps them', async () => {
  const app = await readFile(new URL('../src/App.jsx', import.meta.url), 'utf8')
  assert.match(app, /const homeRoute = pathname === '\/' \|\| \(localResearch && pathname === '\/dashboard'\)/)
  assert.match(app, /homeRoute \? null : <>\{selectedCutoffDate && <span>Último corte epidemiológico disponible/)
  assert.match(app, /Fuente técnica: \{data\.dataSource === 'api'.*'respaldo estático local'/)
})

// --- Photos: the strip and the protection card only illustrate published text.
const placesBody = ['- Da vuelta los baldes y tambores ficticios.', '- Limpiá canaletas ficticias.', '- Usá repelente ficticio y mosquiteros ficticios.'].join('\n')
const placesSection = (extra = {}) => ({ ...section('prevencion', 0), body: placesBody, ...extra })

test('photo strip shows only places named in the published section, which must carry its source', () => {
  assert.deepEqual(publishedPlaces(placesSection()).map(p => p.id), ['balde', 'tambor', 'canaleta'])
  assert.deepEqual(publishedPlaces(placesSection({ source_url: null })), [])
  assert.deepEqual(publishedPlaces(null), [])
  // Whole words only: "baldeo" or "tanquero" do not back a place.
  assert.deepEqual(publishedPlaces(placesSection({ body: '- Baldeo y tanquero ficticios.' })), [])
  assert.equal(protectionItem(placesSection()), 'Usá repelente ficticio y mosquiteros ficticios.')
  assert.equal(protectionItem(placesSection({ body: '- Usá repelente ficticio.' })), null)
  assert.ok(HOME_PLACES.every(p => !/neum|florer|espiral|tableta/i.test(p.term + p.label)), 'sin lugares no publicados')
})

test('every place of the strip and the protection card are backed by the published guidance and its source', async () => {
  const content = JSON.parse(await readFile(new URL('../public/data/prevention_content.json', import.meta.url), 'utf8'))
  const published = legacySections(content).find(s => s.slug === 'prevencion')
  assert.ok(published.source_url, 'la sección publicada tiene fuente')
  assert.deepEqual(publishedPlaces(published).map(p => p.id), HOME_PLACES.map(p => p.id))
  assert.equal(HOME_PLACES.length, 6)
  assert.ok(content.prevention.includes(protectionItem(published)))
})

test('home render: strip with alt text, protection card, decorative header/report photos, all lazy', () => {
  const sections = [placesSection(), ...ALL_SLUGS.slice(1).map((slug, i) => section(slug, i + 1))]
  const html = render({ prevention: { status: 'ready', data: { content: fictionalContent(), sections } } })
  const strip = html.match(/<div class="home-places".*?<\/div>/)[0]
  // Baldes and tambores share one published item, so they share one card: the item is shown once.
  assert.match(strip, /<h3>Revisá estos lugares<\/h3>/)
  assert.deepEqual([...strip.matchAll(/data-place="([a-z ]+)"/g)].map(m => m[1]), ['balde tambor', 'canaleta'])
  assert.match(strip, /<span class="home-place-label">Baldes y tambores<\/span><p>Da vuelta los baldes y tambores ficticios\.<\/p>/)
  assert.equal(count(strip, 'Da vuelta los baldes'), 1)
  assert.equal(count(strip, 'loading="lazy"'), 2)
  for (const alt of [...strip.matchAll(/alt="([^"]*)"/g)].map(m => m[1])) assert.ok(alt.length > 10, 'texto alternativo')
  assert.doesNotMatch(strip, /Fuente:/)
  assert.match(strip, /data-place="canaleta">.*?<span class="home-place-label">Canaletas<\/span><p>Limpiá canaletas ficticias\.<\/p>/)
  const card = html.match(/<article class="home-protection".*?<\/article>/)[0]
  assert.match(card, /<p>Usá repelente ficticio y mosquiteros ficticios\.<\/p>/)
  assert.equal(count(card, 'alt="'), 2)
  assert.doesNotMatch(card, /alt=""/)
  // Header photo: decorative, inside the header after the accesses; lazy, so a phone (where it is hidden) never downloads it.
  assert.match(html, /<\/nav><\/div><div class="home-hero-visual"><span class="home-photo home-photo-header" aria-hidden="true"><img src="\/assets\/encabezado-patio-tanques\.webp" alt="" width="1200" height="800" loading="lazy"/)
  assert.match(html, /<span class="home-photo home-photo-report" aria-hidden="true"><img src="\/assets\/reporte-celular\.webp" alt=""[^>]*loading="lazy"/)
  // No photo in the alarm strip or the alarm signs; every image is local.
  assert.doesNotMatch(html.match(/<aside class="home-alarm".*?<\/aside>/)[0], /<img/)
  assert.doesNotMatch(html.match(/<article data-slug="signos-alarma".*?<\/article>/)[0], /<img/)
  assert.ok([...html.matchAll(/<img src="([^"]+)"/g)].every(m => m[1].startsWith('/assets/')))
  // Without those words in the published text, neither the strip nor the card is rendered.
  const plain = render({ prevention: prevention() })
  assert.doesNotMatch(plain, /home-places|home-protection/)
})

test('home strip groups places that share an item; the prevention card omits items shown elsewhere', () => {
  assert.deepEqual(placeCards(placesSection()).map(c => [c.label, c.places.map(p => p.id)]), [['Baldes y tambores', ['balde', 'tambor']], ['Canaletas', ['canaleta']]])
  assert.deepEqual(illustratedItems(placesSection()), ['Da vuelta los baldes y tambores ficticios.', 'Limpiá canaletas ficticias.', 'Usá repelente ficticio y mosquiteros ficticios.'])
  assert.deepEqual(illustratedItems(null), [])
  const blocks = parseRestrictedMarkdown('Párrafo ficticio.\n\n- Uno ficticio.\n- **Dos** ficticio.')
  assert.deepEqual(blockItemTexts(omitItems(blocks, ['Dos ficticio.'])), ['Párrafo ficticio.', 'Uno ficticio.'])
  assert.deepEqual(omitItems(blocks, ['Uno ficticio.', 'Dos ficticio.', 'Párrafo ficticio.']), [])
  assert.equal(omitItems(blocks), blocks)
})

test('sources line: publishers of the published sections, national ministry first, review date only when present', () => {
  const content = { reviewed_at: '2030-03-04', sources: [{ url: 'https://example.org/n', publisher: 'Ministerio de Salud de la Nación' }, { url: 'https://example.org/m', publisher: 'Municipalidad ficticia' }] }
  const nation = { source_url: 'https://example.org/n' }
  assert.deepEqual(sourcesLine([nation, nation], content), { guides: 'guías del Ministerio de Salud de la Nación', reviewed: 'Revisado el 4 de marzo de 2030.' })
  // Another organism is named too: by URL, else the publisher part of the published label.
  assert.equal(sourcesLine([{ source_url: 'https://example.org/m' }, nation, { source_url: 'https://example.org/x', source_label: 'Guía ficticia · Secretaría ficticia' }], content).guides,
    'guías del Ministerio de Salud de la Nación, de la Municipalidad ficticia y de la Secretaría ficticia')
  // Without a review date the sentence is left out; without sources, no line.
  assert.equal(sourcesLine([nation], { ...content, reviewed_at: null }).reviewed, '')
  assert.equal(sourcesLine([{ source_url: null }], content), null)
  assert.equal(sourcesLine([], content), null)
})

test('home with the published guidance: no «versión», one sources line, no advice shown twice', async () => {
  const content = JSON.parse(await readFile(new URL('../public/data/prevention_content.json', import.meta.url), 'utf8'))
  // Sections as the API serves them (with a version number), built from the published guidance.
  const sections = legacySections(content).map(s => ({ ...s, version: 3 }))
  const html = render({ prevention: { status: 'ready', data: { content, sections } } })
  assert.doesNotMatch(html, /versi[oó]n/i)
  assert.equal(count(html, 'data-testid="sources-line"'), 1)
  assert.equal(count(html, 'Información basada en las'), 1)
  assert.equal(count(html, 'Fuente:'), 0)
  assert.match(html, /<p class="home-sources-line" data-testid="sources-line">Información basada en las <a href="#fuentes-oficiales">guías del Ministerio de Salud de la Nación<\/a>\. Revisado el 19 de agosto de 2026\.<\/p>/)
  // Every published item once. The alarm strip (an urgent summary of the alarm signs) is left out of the count.
  const page = html.replace(/<aside class="home-alarm".*?<\/aside>/, '')
  for (const s of sections) for (const item of blockItemTexts(parseRestrictedMarkdown(s.body))) assert.equal(count(page, item), 1, item)
  for (const item of content.prevention) assert.equal(count(page, item), 1, item)
})

test('home: no character used as an icon, no source link per card, yellow only on the report buttons', async () => {
  const content = JSON.parse(await readFile(new URL('../public/data/prevention_content.json', import.meta.url), 'utf8'))
  const html = render({ prevention: { status: 'ready', data: { content, sections: [...legacySections(content), ...INTROS] } } })
  // Every decorative mark is an SVG line icon: no element hidden from screen readers holds text.
  for (const m of html.matchAll(/<(span|div|small)[^>]*aria-hidden="true"[^>]*>([^<]+)</g)) assert.fail(`carácter usado como ícono: «${m[2]}»`)
  assert.doesNotMatch(html, /[!✓✔▸▾►▼→←•★✚]/)
  assert.equal(count(html, 'ver fuente'), 0)
  assert.equal(count(html, 'class="home-source"'), 0)
  // CSS: no character drawn with content:, except the 1-2-3 counter of the report steps (real steps).
  const css = await readFile(new URL('../src/PublicHome.css', import.meta.url), 'utf8')
  const contents = [...css.matchAll(/(?<![-\w])content:\s*([^;}]+)/g)].map(m => m[1].trim())
  assert.deepEqual([...new Set(contents)].sort(), ['""', 'counter(step)'])
  // Yellow (--pc-yellow) only as the background of the «Reportar» access (and as a focus outline).
  const yellow = [...css.matchAll(/([^{}\n]+)\{[^}]*background: var\(--pc-yellow\)/g)].map(m => m[1].trim())
  assert.deepEqual(yellow, ['.public-home .home-actions .home-cta-primary'])
  assert.equal(count(css, '#f4b740'), 1, 'sólo la definición de --pc-yellow')
})

test('home photos are local WebP under 150 KB with credits for each file', async () => {
  const folder = new URL('../src/assets/portada/', import.meta.url)
  const files = (await readdir(folder)).filter(name => name.endsWith('.webp'))
  assert.equal(files.length, 10)
  const credits = await readFile(new URL('CREDITOS.md', folder), 'utf8')
  for (const name of files) {
    assert.ok((await stat(new URL(name, folder))).size < 150 * 1024, name)
    assert.ok(credits.includes(name), `créditos de ${name}`)
  }
  const source = await readFile(new URL('../src/components/HomePhotos.jsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /https?:\/\//, 'sin imágenes de otros dominios')
})
