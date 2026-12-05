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

// Contacts marked as emergency in the content are highlighted with a call button; the remaining
// published contacts are grouped by name in a compact list. Same publication rule for both.
export function contactGroups(content) {
  const contacts = publishedContacts(content)
  const urgent = contact => contact.category === EMERGENCY_CATEGORY
  const groups = new Map()
  for (const contact of contacts.filter(contact => !urgent(contact))) {
    if (!groups.has(contact.label)) groups.set(contact.label, { label: contact.label, purpose: contact.purpose, contacts: [], sources: [] })
    const group = groups.get(contact.label)
    group.contacts.push(contact)
    if (contact.source_url && !group.sources.includes(contact.source_url)) group.sources.push(contact.source_url)
  }
  return { urgent: contacts.filter(urgent), groups: [...groups.values()], reviewed: reviewedLabel(contacts) }
}

export function reviewedLabel(contacts) {
  const dates = [...new Set(contacts.map(contact => contact.reviewed_at).filter(Boolean))].sort()
  if (!dates.length) return ''
  if (dates.length === 1) return `Revisado el ${longDate(dates[0])}.`
  return `Revisado entre el ${longDate(dates[0])} y el ${longDate(dates.at(-1))}.`
}
