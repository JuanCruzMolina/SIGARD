// Pure helpers of the public home page (Inicio). Shared by the page and node tests.
// Rule: health text, phone numbers and sources come from published content, never from this module.
import { blockItemTexts, CONTENT_PENDING, parseRestrictedMarkdown } from './preventionContent.mjs'

export const PUBLISHED_CONTACT_STATUSES = new Set(['publicado', 'confirmado'])
// Contacts highlighted with a call button: only those marked as emergency in the content itself.
export const EMERGENCY_CATEGORY = 'emergencia'
export const PREVENTION_SLUGS = ['prevencion', 'control-vectorial']
export const CARE_SLUGS = ['sintomas', 'consejos-medicos', 'signos-alarma']
export const ALARM_SLUG = 'signos-alarma'

export const EMPTY = {
  content: CONTENT_PENDING,
  contentError: 'No pudimos cargar el contenido preventivo. Intentá nuevamente más tarde.',
  contacts: 'Todavía no hay teléfonos confirmados para mostrar. Consultá las fuentes oficiales.',
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']

export function longDate(iso) {
  const [year, month, day] = String(iso).split('-').map(Number)
  return `${day} de ${MONTHS[month - 1]} de ${year}`
}

export function publishedContacts(content) {
  return (content?.contacts || []).filter(contact => PUBLISHED_CONTACT_STATUSES.has(contact.status) && contact.number_tel && contact.number_display)
}

// The emergency number follows the contacts rule: shown only when its contact is published.
export function emergencyContact(content) {
  if (!content?.emergency_number) return null
  return publishedContacts(content).find(contact => contact.number_tel === content.emergency_number) || null
}

export function pickSections(bySlug, slugs) {
  return slugs.map(slug => bySlug?.[slug]).filter(Boolean)
}

// One line for the alarm strip, built only from the published section: its title and every item, verbatim.
export function alarmLine(section) {
  const items = section ? blockItemTexts(parseRestrictedMarkdown(section.body)) : []
  if (!items.length) return null
  return { title: section.title, text: items.join(' ') }
}

// Photo strip "Revisá estos lugares": each place is shown only when its word appears in an item of
// the published prevention section, so the images illustrate that text and never add advice.
// Tires and vases are left out until the published content (with its official source) mentions them.
export const PREVENTION_SLUG = 'prevencion'
export const HOME_PLACES = [
  { id: 'balde', label: 'Baldes', term: 'baldes' },
  { id: 'tambor', label: 'Tambores', term: 'tambores' },
  { id: 'bebedero', label: 'Bebederos de animales', term: 'bebederos de animales' },
  { id: 'canaleta', label: 'Canaletas', term: 'canaletas' },
  { id: 'tanque', label: 'Tanques', term: 'tanques' },
  { id: 'pileta', label: 'Piletas', term: 'piletas' },
]
export const PROTECTION_TERMS = ['repelente', 'mosquiteros']

const hasWord = (text, term) => new RegExp(`(^|[^\\p{L}])${term}([^\\p{L}]|$)`, 'iu').test(text)
const itemsOf = section => (section && section.source_url ? blockItemTexts(parseRestrictedMarkdown(section.body)) : [])

// Places backed by the published section (which must carry its source), in HOME_PLACES order.
export function publishedPlaces(section, places = HOME_PLACES) {
  const items = itemsOf(section)
  return places.filter(place => items.some(item => hasWord(item, place.term)))
}

// Each published place with the published item that names it, verbatim (the card text of the strip).
export function placeItems(section, places = HOME_PLACES) {
  const items = itemsOf(section)
  return publishedPlaces(section, places).map(place => ({ ...place, item: items.find(item => hasWord(item, place.term)) }))
}

// The published personal-protection item, verbatim, or null if the section no longer mentions it.
export function protectionItem(section) {
  return itemsOf(section).find(item => PROTECTION_TERMS.every(term => hasWord(item, term))) || null
}

// Photo cards of the strip: places that share the same published item become one card (its labels
// joined, the first place's photo), so every item is shown once.
export function placeCards(section, places = HOME_PLACES) {
  const cards = []
  for (const place of placeItems(section, places)) {
    const card = cards.find(other => other.item === place.item)
    if (card) card.places.push(place)
    else cards.push({ id: place.id, item: place.item, places: [place] })
  }
  return cards.map(card => ({ ...card, label: joinLabels(card.places.map(place => place.label)) }))
}

function joinLabels(labels) {
  const [first, ...rest] = labels
  if (!rest.length) return first
  const lower = rest.map(label => label.toLowerCase())
  return `${[first, ...lower.slice(0, -1)].join(', ')} y ${lower.at(-1)}`
}

// Items of the prevention section already shown by the photo strip or the protection card: the
// prevention card leaves them out of its list.
export function illustratedItems(section) {
  const shown = placeItems(section).map(place => place.item)
  const protection = protectionItem(section)
  return [...new Set(protection ? [...shown, protection] : shown)]
}

// One sources line for the whole home: the organisms of the published sections (from the published
// sources list by URL, else the publisher part of the section label) and the content review date.
export const NATION_HEALTH = 'Ministerio de Salud de la Nación'

export function sectionPublishers(sections, content) {
  const byUrl = new Map((content?.sources || []).map(source => [source.url, source.publisher]))
  const publishers = []
  for (const section of sections || []) {
    if (!section?.source_url) continue
    const publisher = byUrl.get(section.source_url) || String(section.source_label || '').split(' · ').at(-1).trim()
    if (publisher && !publishers.includes(publisher)) publishers.push(publisher)
  }
  return publishers.sort((a, b) => (b === NATION_HEALTH) - (a === NATION_HEALTH))
}

// "del Ministerio …", "de la Municipalidad …": the article follows the first word of the name.
function withArticle(name) {
  const first = name.split(' ')[0].toLowerCase()
  if (['la', 'el', 'los', 'las'].includes(first)) return `de ${name}`
  return /(a|dad|ción|sión)$/.test(first) ? `de la ${name}` : `del ${name}`
}

export function sourcesLine(sections, content) {
  const publishers = sectionPublishers(sections, content)
  if (!publishers.length) return null
  const named = publishers.map(withArticle)
  const guides = `guías ${named.length > 1 ? `${named.slice(0, -1).join(', ')} y ${named.at(-1)}` : named[0]}`
  return { guides, reviewed: content?.reviewed_at ? `Revisado el ${longDate(content.reviewed_at)}.` : '' }
}

// Contacts marked as emergency in the content are highlighted with a call button; the remaining
// published contacts are grouped by name in a compact list. Same publication rule for both.
export function contactGroups(content) {
  const contacts = publishedContacts(content)
  const urgent = contact => contact.category === EMERGENCY_CATEGORY
  const groups = new Map()
  for (const contact of contacts.filter(contact => !urgent(contact))) {
    if (!groups.has(contact.label)) groups.set(contact.label, { label: contact.label, purpose: contact.purpose, contacts: [] })
    groups.get(contact.label).contacts.push(contact)
  }
  return { urgent: contacts.filter(urgent), groups: [...groups.values()] }
}

// «Fuentes oficiales»: the published sources plus the source of every published phone that the list
// lacks (phone cards carry no source link). The added entry takes its publisher from a published
// source of the same site; without one it shows only its title.
export const PHONE_SOURCE_TITLE = 'Teléfonos de contacto'

export function officialSources(content) {
  const sources = [...(content?.sources || [])]
  const host = url => { try { return new URL(url).host } catch { return null } }
  for (const contact of publishedContacts(content)) {
    if (!contact.source_url || sources.some(source => source.url === contact.source_url)) continue
    const sameSite = (content?.sources || []).find(source => host(source.url) && host(source.url) === host(contact.source_url))
    sources.push({ title: PHONE_SOURCE_TITLE, publisher: sameSite?.publisher || '', url: contact.source_url })
  }
  return sources
}
