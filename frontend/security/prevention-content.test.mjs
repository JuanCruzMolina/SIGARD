// Pure checks for the editable prevention content (no API, browser or private data).
import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import test from 'node:test'
import {
  INTRO_SLUGS, KNOWN_SLUGS, legacySections, PAGE_SLUGS, parseRestrictedMarkdown, publicSectionsFrom,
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

// --- Ayuda y reportes (/prevencion): the health blocks moved to Inicio, complete. Their former
// components are gone and the page keeps only facilities, the report and its follow-up.
test('Ayuda y reportes renders no health block; the published health content lives on Inicio', async () => {
  for (const file of ['frontend/src/components/PreventionGuide.jsx', 'frontend/src/components/SymptomsAlert.jsx']) {
    await assert.rejects(access(new URL(file, root)), { code: 'ENOENT' }, `${file} was removed`)
  }
  const page = await readFile(new URL('frontend/src/pages/Prevencion.jsx', root), 'utf8')
  assert.doesNotMatch(page, /PreventionGuide|SymptomsAlert|RestrictedMarkdown|PAGE_SLUGS|extraSections|id="(contactos|mas-informacion|prevenir|sintomas)"|source-section|contactCards/)
  assert.doesNotMatch(page, /fiebre|dolor|descacharreo|síntoma|automedic/i, 'no health sentence written in the page')
  assert.match(page, /<p className="prv-eyebrow">Ayuda y reportes<\/p>/)
  assert.match(page, /<h1 id="prevention-page-title">Atención cerca tuyo y un canal para avisar<\/h1>/)
  assert.match(page, /<p>Encontrá centros públicos de salud, avisá en forma anónima sobre un posible criadero y consultá cómo avanza tu reporte\.<\/p>/)
  assert.match(page, /<h1>Ayuda y reportes<\/h1>/)
  assert.match(page, /Cargando centros de salud…/)
  // Facilities and the emergency number still come from the published content loader.
  assert.match(page, /loadPreventionData\(\)/)
  // Inicio shows the intro texts and the extra sections with the same rule as the former page.
  assert.ok(Object.values(INTRO_SLUGS).every(slug => PAGE_SLUGS.includes(slug)))
  assert.deepEqual(PAGE_SLUGS.slice(0, KNOWN_SLUGS.length), KNOWN_SLUGS)
  const home = await readFile(new URL('frontend/src/pages/Dashboard.jsx', root), 'utf8')
  assert.match(home, /sections\.filter\(section => !PAGE_SLUGS\.includes\(section\.slug\)\)/)
  for (const key of Object.keys(INTRO_SLUGS)) assert.match(home, new RegExp(`INTRO_SLUGS\\.${key}`), key)
  assert.doesNotMatch(home, /CONTENT_PENDING/, 'Inicio never shows the pending text for intro sections')
})

// --- /prevencion page: index, old anchors and wording (no API, browser or real data).
const { activeSection, hashId, legacyAnchorTarget } = await import('../src/services/preventionPage.mjs')
const PAGE_FILES = ['pages/Prevencion.jsx', 'components/HealthFacilitiesMap.jsx', 'components/CitizenReportForm.jsx', 'components/ReportStatusLookup.jsx', 'PreventionPage.css'].map(file => `frontend/src/${file}`)

test('«En esta página» marks the section whose top passed the threshold; the last one at the end of the page', () => {
  const tops = [['centros', -900], ['reportar', -40], ['seguimiento', 1400]]
  assert.equal(activeSection(tops, 200), 'reportar')
  assert.equal(activeSection([['centros', 500], ['reportar', 900]], 200), 'centros', 'before the first section the first chip stays current')
  assert.equal(activeSection(tops, 200, true), 'seguimiento')
  assert.equal(activeSection([], 200), null)
})

test('index chips: always the same three, aria-current and the 44 px targets', async () => {
  const page = await readFile(new URL('frontend/src/pages/Prevencion.jsx', root), 'utf8')
  assert.match(page, /const INDEX_ITEMS = \[\['centros', 'Centros de salud'\], \['reportar', 'Reportar'\], \['seguimiento', 'Seguimiento'\]\]/)
  assert.match(page, /<PageIndex items=\{INDEX_ITEMS\} \/>/)
  assert.match(page, /aria-current=\{current === id \? 'location' : undefined\}/)
  const css = await readFile(new URL('frontend/src/PreventionPage.css', root), 'utf8')
  assert.match(css, /\.section-nav a \{ min-height: 44px;/)
  assert.match(css, /\.section-nav a\[aria-current\] \{ background: var\(--sg-mint\)/)
})

test('old /prevencion anchors of the health blocks redirect to Inicio; report anchors stay', async () => {
  assert.equal(legacyAnchorTarget('#prevenir'), '/#hoy')
  assert.equal(legacyAnchorTarget('#sintomas'), '/#sintomas')
  assert.equal(legacyAnchorTarget('#contactos'), '/#contactos')
  assert.equal(legacyAnchorTarget('#mas-informacion'), '/#mas-informacion')
  assert.equal(legacyAnchorTarget('#sintomas?x=1'), '/#sintomas', 'only the part before «?» is compared')
  for (const hash of ['', '#', '#centros', '#reportar', '#seguimiento', '#seguimiento?codigo=SGD-RPT-ABC123', '#prevenir-no', '#constructor', '#%E0%A4%A']) {
    assert.equal(legacyAnchorTarget(hash), null, hash)
  }
  const page = await readFile(new URL('frontend/src/pages/Prevencion.jsx', root), 'utf8')
  assert.match(page, /const legacyTarget = legacyAnchorTarget\(hash\)/)
  assert.match(page, /if \(legacyTarget\) navigate\(legacyTarget, \{ replace: true \}\)/)
})

test('anchor ids are decoded without throwing: a malformed link never blanks Inicio or /prevencion', async () => {
  assert.equal(hashId('#sintomas'), 'sintomas')
  assert.equal(hashId('#m%C3%A1s'), 'más')
  assert.equal(hashId(''), '')
  for (const hash of ['#%', '#%E0%A4%A', '#100%']) assert.equal(hashId(hash), hash.slice(1), hash)
  for (const file of ['pages/Dashboard.jsx', 'pages/Prevencion.jsx']) {
    const source = await readFile(new URL(`frontend/src/${file}`, root), 'utf8')
    assert.doesNotMatch(source, /decodeURIComponent/, `${file} decodes anchors through hashId`)
    assert.match(source, /hashId\(/, file)
  }
})

test('/prevencion wording: no technical or prototype text, no text glyphs as icons', async () => {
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
