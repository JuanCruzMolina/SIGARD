// Pure checks for the editable prevention content (no API, browser or private data).
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { transformWithOxc } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  CONTENT_PENDING, INTRO_SLUGS, KNOWN_SLUGS, legacySections, PAGE_SLUGS, parseRestrictedMarkdown, publicSectionsFrom,
  safeUrl, sectionsBySlug, validateSection, validateSectionField,
} from '../src/services/preventionContent.mjs'

const root = new URL('../../', import.meta.url)
const content = JSON.parse(await readFile(new URL('frontend/public/data/prevention_content.json', root), 'utf8'))

test('static fallback maps the published JSON to the same sections as the backend seed', async () => {
  const sections = legacySections(content)
  assert.deepEqual(sections.map(section => section.slug), KNOWN_SLUGS)
  const seed = await readFile(new URL('backend/app/prevention_seed.py', root), 'utf8')
  for (const section of sections) {
    const title = section.slug === 'control-vectorial' ? 'vector["title"]' : `"${section.title}"`
    assert.ok(seed.includes(`("${section.slug}", ${title},`), `${section.slug} has the same slug/title in the backend seed`)
    assert.ok(safeUrl(section.source_url), `${section.slug} keeps an https health source`)
    assert.deepEqual(validateSection(section), {}, `${section.slug} passes the same validation as admin edits`)
  }
  const prevention = parseRestrictedMarkdown(sectionsBySlug(sections).prevencion.body)
  assert.equal(prevention[0].type, 'list')
  assert.equal(prevention[0].items.length, content.prevention.length)
  const advice = parseRestrictedMarkdown(sectionsBySlug(sections)['consejos-medicos'].body)
  assert.equal(advice.filter(block => block.type === 'paragraph').length, content.medical_advice.length)
})

test('restricted Markdown yields text tokens only and drops unsafe links', () => {
  const blocks = parseRestrictedMarkdown('Primer **párrafo** con [guía](https://example.test/a).\n\n- uno\n- [mal](javascript:alert(1))\n\n<script>x</script>')
  assert.deepEqual(blocks[0].inline.map(token => token.type), ['text', 'strong', 'text', 'link', 'text'])
  assert.equal(blocks[0].inline[3].href, 'https://example.test/a')
  assert.equal(blocks[1].type, 'list')
  assert.ok(blocks[1].items[1].every(token => token.type === 'text'))
  assert.equal(blocks[1].items[1].map(token => token.text).join(''), '[mal](javascript:alert(1))')
  // Raw markup stays inert text; React escapes it when rendering.
  assert.deepEqual(blocks[2], { type: 'paragraph', inline: [{ type: 'text', text: '<script>x</script>' }] })
  assert.equal(safeUrl('http://example.test'), null)
  assert.equal(safeUrl('https://example.test/"onmouseover=x'), null)
})

test('client validation mirrors server rules for HTML, schemes, limits and personal data', () => {
  for (const value of ['<b>x</b>', 'a &lt;b&gt;', '[x](javascript:alert(1))', 'java\nscript:alert(1)', 'x'.repeat(4001), '[x](http://e.test)', 'mail persona@example.test', 'DNI 30.123.456', 'oculto \u0007']) {
    assert.notEqual(validateSectionField('body', value), '', value)
  }
  assert.equal(validateSectionField('body', '- Fiebre de 38 °C o más.\n- Llamá al 107.'), '')
  assert.notEqual(validateSectionField('source_url', 'javascript:alert(1)'), '')
  assert.notEqual(validateSectionField('title', '', { required: true }), '')
  assert.equal(validateSectionField('source_label', ''), '')
})

test('public API payload is accepted only when initialized and well formed', () => {
  const section = { slug: 'b', title: 'B', body: 'x', position: 20, version: 1 }
  const ok = { schema_version: 'prevention-sections/1', initialized: true, sections: [section, { ...section, slug: 'a', position: 10 }] }
  assert.deepEqual(publicSectionsFrom(ok).map(item => item.slug), ['a', 'b'])
  assert.deepEqual(publicSectionsFrom({ ...ok, sections: [] }), [], 'unpublished content stays hidden, no fallback')
  assert.equal(publicSectionsFrom({ ...ok, initialized: false }), null)
  assert.equal(publicSectionsFrom({ ...ok, schema_version: 'other' }), null)
  assert.equal(publicSectionsFrom({ ...ok, sections: [{ ...section, slug: 'Bad Slug' }] }), null)
  assert.equal(publicSectionsFrom(null), null)
})

test('public loader falls back silently and production without API never probes localhost', async () => {
  const loader = await readFile(new URL('frontend/src/services/preventionData.js', root), 'utf8')
  assert.match(loader, /if \(apiConfigured\)/)
  assert.match(loader, /AbortSignal\.timeout\(4000\)/)
  assert.match(loader, /catch \{/)
  assert.match(loader, /legacySections\(content\)/)
  assert.match(loader, /apiConfigured = demoMode \|\| import\.meta\.env\.DEV \|\| Boolean\(import\.meta\.env\.VITE_API_URL\)/)
  for (const file of ['frontend/src/components/RestrictedMarkdown.jsx', 'frontend/src/components/AdminPrevention.jsx', 'frontend/src/pages/Prevencion.jsx']) {
    assert.doesNotMatch(await readFile(new URL(file, root), 'utf8'), /dangerouslySetInnerHTML/, file)
  }
})

test('emergency contacts are marked in the content itself and only those', () => {
  const marked = content.contacts.filter(contact => contact.category === 'emergencia').map(contact => contact.id)
  assert.deepEqual(marked, ['medical-emergency', 'general-emergency'])
  assert.ok(content.contacts.every(contact => contact.category === undefined || contact.category === 'emergencia'))
})

// --- /prevencion: PreventionGuide and SymptomsAlert carry no health sentence of their own.
const COMPONENTS = ['frontend/src/components/PreventionGuide.jsx', 'frontend/src/components/SymptomsAlert.jsx']
// Only labels (section eyebrows, the action counter), the SIGARD scope disclaimer and the call
// action; every health sentence is published content.
const ALLOWED_TEXT = new Set(['Prevención', 'Síntomas', 'Salud', 'acción', 'SIGARD brinda orientación general; no realiza diagnósticos.', 'Llamar al'])

function writtenTexts(source) {
  const code = source.split('\n').filter(line => !/^\s*(import|\/\/)/.test(line)).join('\n')
  const jsxText = [...code.matchAll(/>([^<>{}]+)</g)].map(m => m[1].trim())
  const literals = [...code.matchAll(/(['"`])((?:(?!\1)[^\n\\])*)\1/g)].map(m => m[2].trim())
    .filter(text => /\s/.test(text) && !/^[\w-]+( [\w-]+)*$/.test(text) || /[áéíóúñ¿¡]/i.test(text))
  return [...jsxText, ...literals].filter(text => /[A-Za-zÁÉÍÓÚáéíóúñ]/.test(text))
}

test('PreventionGuide and SymptomsAlert write no health sentences in the code', async () => {
  for (const file of COMPONENTS) {
    const source = await readFile(new URL(file, root), 'utf8')
    const extra = writtenTexts(source).filter(text => !ALLOWED_TEXT.has(text))
    assert.deepEqual(extra, [], `${file} has text written in the code; publish it from Administración`)
    assert.doesNotMatch(source, /mosquito|criadero|agua|descacharreo|fiebre|dolor|actuá|revisá|consult|urgente|semana/i, file)
  }
  // The guard itself catches a sentence written in the code (regression for this check).
  assert.deepEqual(writtenTexts('<p>Revisá tu casa cada semana.</p>'), ['Revisá tu casa cada semana.'])
  assert.deepEqual(writtenTexts("const x = 'Sin agua acumulada, no hay ciclo.'"), ['Sin agua acumulada, no hay ciclo.'])
})

// Server render of the two components with generated fictional sections only.
const dataUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
async function loadComponent(file) {
  const target = new URL(file, root)
  let source = (await transformWithOxc(await readFile(target, 'utf8'), target.pathname, { jsx: { runtime: 'automatic' } })).code
  for (const [spec, url] of [
    ['./LineIcons', new URL('frontend/src/components/LineIcons.jsx', root)],
    ['./RestrictedMarkdown', new URL('frontend/src/components/RestrictedMarkdown.jsx', root)],
  ]) {
    const code = (await transformWithOxc(await readFile(url, 'utf8'), url.pathname, { jsx: { runtime: 'automatic' } })).code
      .replace(/from\s*(['"])\.\.\/services\/preventionContent\.mjs\1/, `from ${JSON.stringify(new URL('frontend/src/services/preventionContent.mjs', root).href)}`)
      .replace(/from\s*(['"])react\/jsx-runtime\1/, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)
    source = source.replace(new RegExp(`from\\s*(['"])${spec.replace('.', '\\.')}\\1`), `from ${JSON.stringify(dataUrl(code))}`)
  }
  source = source.replace(/from\s*(['"])\.\.\/services\/preventionContent\.mjs\1/, `from ${JSON.stringify(new URL('frontend/src/services/preventionContent.mjs', root).href)}`)
    .replace(/from\s*(['"])react\/jsx-runtime\1/, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`)
  return (await import(dataUrl(source))).default
}
const fictional = (slug, title = `Título ficticio ${slug}`) => ({ slug, title, body: `Texto ficticio de ${slug}.`, position: 1, source_label: 'Fuente ficticia', source_url: 'https://example.org/f', version: 1 })
const base = Object.fromEntries(KNOWN_SLUGS.map(slug => [slug, fictional(slug)]))

test('/prevencion intro texts: published sections are used; otherwise the pending state', async () => {
  const PreventionGuide = await loadComponent('frontend/src/components/PreventionGuide.jsx')
  const SymptomsAlert = await loadComponent('frontend/src/components/SymptomsAlert.jsx')
  const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props))
  const pendingGuide = render(PreventionGuide, { sections: base })
  assert.equal(pendingGuide.split(CONTENT_PENDING).length - 1, 1)
  assert.match(pendingGuide, /<div class="prevention-principle"><p class="content-pending" role="status">[^<]*<\/p><\/div>/)
  // The action counter of the card counts the published list items (none in this fixture).
  assert.doesNotMatch(pendingGuide, /prv-count/)
  const listed = render(PreventionGuide, { sections: { ...base, prevencion: { ...base.prevencion, body: '- Uno ficticio.\n- Dos ficticio.\n- Tres ficticio.' } } })
  assert.match(listed, /<span class="prv-count">3 acciones<\/span>/)
  assert.equal(listed.match(/<li>/g).length, 3)
  assert.match(render(PreventionGuide, { sections: { ...base, prevencion: { ...base.prevencion, body: '- Uno ficticio.' } } }), /<span class="prv-count">1 acción<\/span>/)
  const pendingSymptoms = render(SymptomsAlert, { sections: base, emergencyNumber: '0000' })
  assert.match(pendingSymptoms, /<h2 id="symptoms-title">Síntomas<\/h2>/)
  assert.equal(pendingSymptoms.split(CONTENT_PENDING).length - 1, 1)

  const sections = { ...base, ...Object.fromEntries(Object.values(INTRO_SLUGS).map(slug => [slug, fictional(slug)])) }
  const guide = render(PreventionGuide, { sections })
  assert.ok(!guide.includes(CONTENT_PENDING))
  assert.match(guide, /<div class="section-intro" data-slug="prevencion-resumen"><p><span>Texto ficticio de prevencion-resumen\.<\/span><\/p><small class="section-source">/)
  assert.match(guide, /<h3 id="prevention-principle-title">Título ficticio prevencion-principio<\/h3><p><span>Texto ficticio de prevencion-principio\.<\/span><\/p><small class="section-source">Fuente: /)
  const symptoms = render(SymptomsAlert, { sections, emergencyNumber: '0000' })
  assert.ok(!symptoms.includes(CONTENT_PENDING))
  assert.match(symptoms, /<h2 id="symptoms-title">Título ficticio sintomas-encabezado<\/h2>/)
  assert.match(symptoms, /Texto ficticio de sintomas-encabezado\.<\/span><\/p><small class="section-source">/)
  // Reserved intro slugs are not repeated as extra sections on the page.
  assert.ok(Object.values(INTRO_SLUGS).every(slug => PAGE_SLUGS.includes(slug)))
  assert.deepEqual(PAGE_SLUGS.slice(0, KNOWN_SLUGS.length), KNOWN_SLUGS)
  const page = await readFile(new URL('frontend/src/pages/Prevencion.jsx', root), 'utf8')
  assert.match(page, /sections\.filter\(section => !PAGE_SLUGS\.includes\(section\.slug\)\)/)
})

// --- /prevencion v2 page: index, phones, dates and wording (no API, browser or real data).
const { activeSection, contactCards, longDate, shortDate } = await import('../src/services/preventionPage.mjs')
const PAGE_FILES = ['pages/Prevencion.jsx', 'components/PreventionGuide.jsx', 'components/SymptomsAlert.jsx', 'components/HealthFacilitiesMap.jsx',
  'components/CitizenReportForm.jsx', 'components/ReportStatusLookup.jsx', 'PreventionPage.css'].map(file => `frontend/src/${file}`)

test('«En esta página» marks the section whose top passed the threshold; the last one at the end of the page', () => {
  const tops = [['prevenir', -900], ['sintomas', -40], ['centros', 300], ['seguimiento', 1400]]
  assert.equal(activeSection(tops, 200), 'sintomas')
  assert.equal(activeSection(tops, 320), 'centros')
  assert.equal(activeSection([['prevenir', 500], ['sintomas', 900]], 200), 'prevenir', 'before the first section the first chip stays current')
  assert.equal(activeSection(tops, 200, true), 'seguimiento')
  assert.equal(activeSection([], 200), null)
})

test('index chips: conditional entries, aria-current and the 44 px targets', async () => {
  const page = await readFile(new URL('frontend/src/pages/Prevencion.jsx', root), 'utf8')
  for (const [id, label] of [['prevenir', 'Prevención'], ['sintomas', 'Síntomas'], ['mas-informacion', 'Más información'], ['centros', 'Centros de salud'], ['contactos', 'Teléfonos'], ['reportar', 'Reportar'], ['seguimiento', 'Seguimiento']]) {
    assert.ok(page.includes(`['${id}', '${label}']`), label)
  }
  assert.match(page, /hasPrevention && \['prevenir'/)
  assert.match(page, /extraSections\.length > 0 && \['mas-informacion'/)
  assert.match(page, /aria-current=\{current === id \? 'location' : undefined\}/)
  const css = await readFile(new URL('frontend/src/PreventionPage.css', root), 'utf8')
  assert.match(css, /\.section-nav a \{ min-height: 44px;/)
  assert.match(css, /\.section-nav a\[aria-current\] \{ background: var\(--sg-mint\)/)
})

test('phone cards: 107 first, municipal switchboards grouped, review dates readable', () => {
  const cards = contactCards(content.contacts)
  assert.equal(cards[0].main.number_tel, content.emergency_number)
  assert.deepEqual(cards.map(card => card.main.id), ['medical-emergency', 'general-emergency', 'health-ministry', 'municipality-1', 'coe'])
  assert.deepEqual(cards[3].extra.map(contact => contact.id), ['municipality-2', 'municipality-3'])
  assert.equal(cards.flatMap(card => [card.main, ...card.extra]).length, content.contacts.length, 'no contact is dropped')
  assert.deepEqual(contactCards([{ id: 'a', label: 'X', category: 'emergencia' }, { id: 'b', label: 'X', category: 'emergencia' }]).length, 2)
  assert.equal(shortDate('2030-01-05'), '05/01/2030')
  assert.equal(longDate('2030-01-05'), '5 de enero de 2030')
  assert.equal(longDate('sin fecha'), 'sin fecha')
})

test('/prevencion wording: no technical or prototype text, no text glyphs as icons, external sources marked', async () => {
  for (const file of PAGE_FILES) {
    const source = await readFile(new URL(file, root), 'utf8')
    const visible = source.split('\n').filter(line => !/^\s*(\/\/|\/\*|\*)/.test(line) && !line.includes('demoMode &&') && !line.includes("demoMode) return")).join('\n')
    assert.doesNotMatch(visible, /prototipo|demostración|experimental|respaldo estático|versión estática|content-origin|cortes? de datos/i, file)
    assert.doesNotMatch(source, /[✓✔▾▼●◆↗→+]\s*</, `${file} uses a text glyph as an icon`)
    assert.doesNotMatch(source, /content:\s*["'][^"']+["']/, `${file} draws an icon with a CSS character`)
    assert.doesNotMatch(source, /placeholder=/, `${file} keeps an example inside a field`)
    assert.doesNotMatch(source, /linear-gradient|radial-gradient/, `${file} uses a gradient`)
  }
  const page = await readFile(new URL('frontend/src/pages/Prevencion.jsx', root), 'utf8')
  assert.match(page, /data-sections-source=\{sectionsSource\}/)
  assert.match(page, /\(enlace externo, se abre en otra pestaña\)<\/span><LineIcon name="external-link"/)
  assert.match(page, /href=\{`tel:\$\{main\.number_tel\}`\}>Llamar<span className="sr-only"> al /)
  assert.doesNotMatch(page, /No se encontró un celular municipal|replaceAll\('_'/)
  // One h1 in the rendered page (the error state, shown instead of the page, has its own).
  assert.equal((page.match(/<h1 id=/g) || []).length, 1)
  assert.equal((page.match(/<h1[ >]/g) || []).length, 2)
})

test('facility finder and lookup: visible labels tied to their fields, maps as labelled regions', async () => {
  const map = await readFile(new URL('frontend/src/components/HealthFacilitiesMap.jsx', root), 'utf8')
  for (const id of ['facility-search', 'facility-type', 'facility-neighborhood']) assert.match(map, new RegExp(`<label htmlFor="${id}">[^<]+</label><(input|select) id="${id}"`), id)
  assert.match(map, /role="region" aria-label="Mapa de centros de salud" aria-describedby="facility-map-help"/)
  assert.match(map, /<summary>Ver listado completo \(\{filtered\.length\}\)/)
  const lookup = await readFile(new URL('frontend/src/components/ReportStatusLookup.jsx', root), 'utf8')
  assert.match(lookup, /<label htmlFor="tracking-code">Código de seguimiento<\/label>\s*<p id="tracking-code-help" className="field-help">Es el código que recibiste al enviar el reporte\.<\/p>/)
  assert.match(lookup, /pattern="SGD-RPT-\[A-Z0-9\]\{6\}"[^>]*aria-describedby="tracking-code-help"/)
  assert.match(lookup, />\{loading \? 'Consultando…' : 'Consultar'\}<\/button>/)
})
