// Helpers of /prevencion (Prevención y ayuda).
// «En esta página»: which section the index marks as current (aria-current).
// `tops` lists [id, top of the section relative to the viewport] in page order; a section becomes
// current once its top passes `threshold` (the bottom of the sticky header and index plus a margin).
// At the end of the page the last section is current even if it never reaches the threshold.
export function activeSection(tops, threshold, atPageEnd = false) {
  if (!tops.length) return null
  if (atPageEnd) return tops.at(-1)[0]
  let current = tops[0][0]
  for (const [id, top] of tops) if (top <= threshold) current = id
  return current
}

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
// 2026-08-19 → 19/08/2026 and «19 de agosto de 2026»; anything else is shown as received.
export const shortDate = date => ISO_DATE.test(date || '') ? date.split('-').reverse().join('/') : date
export function longDate(date) {
  if (!ISO_DATE.test(date || '')) return date
  const [year, month, day] = date.split('-').map(Number)
  return `${day} de ${MONTHS[month - 1]} de ${year}`
}

// Phone cards: consecutive contacts with the same label and no category (the municipal
// switchboards) share one card; the first number is the main one and the rest go under «También».
// Emergency lines keep the order of the content (107 first); lines whose validity is still to be
// confirmed go after the published ones. No contact is dropped.
export function contactCards(contacts) {
  const cards = []
  for (const contact of contacts) {
    const last = cards.at(-1)
    if (last && !contact.category && !last.main.category && last.main.label === contact.label) last.extra.push(contact)
    else cards.push({ main: contact, extra: [] })
  }
  const rank = ({ main }) => main.category === 'emergencia' ? 0 : main.status === 'publicado' ? 1 : 2
  return cards.map((card, index) => [card, index]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([card]) => card)
}
