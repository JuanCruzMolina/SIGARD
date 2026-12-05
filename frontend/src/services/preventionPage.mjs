// Helpers of /prevencion (Ayuda y reportes).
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

// The id an anchor names («#sintomas» → «sintomas»), decoded. A malformed escape such as «#%»
// is returned as received instead of throwing, so a mistyped link never breaks the page.
export function hashId(hash) {
  const id = String(hash || '').replace(/^#/, '')
  try { return decodeURIComponent(id) } catch { return id }
}

// Anchors of the health blocks that moved from /prevencion to Inicio. Only the part of the hash
// before «?» is compared, so «#seguimiento?codigo=…» (and #reportar, #centros) stay on this page.
export const LEGACY_ANCHORS = { prevenir: 'hoy', sintomas: 'sintomas', contactos: 'contactos', 'mas-informacion': 'mas-informacion' }
export function legacyAnchorTarget(hash) {
  const id = hashId(String(hash || '').split('?')[0])
  return Object.hasOwn(LEGACY_ANCHORS, id) ? `/#${LEGACY_ANCHORS[id]}` : null
}
