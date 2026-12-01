// Situación actual (admin, Iteración B): parser puro de coordenadas para la carga manual de un caso.
// Sin red: los enlaces cortos (maps.app.goo.gl, goo.gl) no se resuelven y se rechazan con su motivo.
// No ubica en la ciudad: eso lo valida el formulario con los límites de citizenReportValidation.mjs,
// que son los de CITY_BOUNDS en backend/app/reports.py.

const NUMBER = '[-+]?\\d+(?:\\.\\d+)?'
const TEXT_PAIR = new RegExp(`^(${NUMBER})\\s*[,;]?\\s*(${NUMBER})$`)
const PAIR_VALUE = new RegExp(`^\\s*(${NUMBER})\\s*,\\s*(${NUMBER})\\s*$`)
const AT_PAIR = new RegExp(`@(${NUMBER}),(${NUMBER})`)
const OSM_HASH = new RegExp(`map=\\d+/(${NUMBER})/(${NUMBER})`)
const LINK_START = /^(https?:\/\/|www\.|[\w-]+(\.[\w-]+)*\.[a-z]{2,}(\/|\?|#|$))/i
const SHORT_HOSTS = ['goo.gl', 'maps.app.goo.gl']

export const EMPTY_INPUT = 'Pegá un enlace o escribí las coordenadas.'
export const NO_COORDINATES = 'Sin coordenadas en el enlace. Probá con «Compartir › Copiar coordenadas».'
export const SHORT_LINK = 'Sin coordenadas en el enlace: los enlaces cortos no se resuelven desde SIGARD. Abrilo y copiá la URL completa, o pegá lat, lng.'
export const UNKNOWN_TEXT = 'No reconocemos coordenadas en el texto. Usá «lat, lng» con punto decimal, por ejemplo -29.4126, -66.8488.'

const fail = reason => ({ ok: false, reason })
const toNumber = text => (/^[-+]?\d+(\.\d+)?$/.test(text) ? Number(text) : null)
// El signo menos tipográfico (U+2212) se trata como «-» en todo el texto.
const normalize = value => String(value ?? '').replace(/\u2212/g, '-').trim()

// Número de un campo (latitud o longitud escritas a mano): admite coma o punto decimal. null si no es número.
export function parseCoordinateValue(value) {
  return toNumber(normalize(value).replace(',', '.'))
}

// Par de números o null (sin coordenadas). El rango se valida después, igual para enlace y texto.
function pair(latText, lngText) {
  const lat = toNumber(latText), lng = toNumber(lngText)
  return lat === null || lng === null ? null : { lat, lng }
}

function inRange(found) {
  if (found.lat < -90 || found.lat > 90) return fail('La latitud debe estar entre −90 y 90.')
  if (found.lng < -180 || found.lng > 180) return fail('La longitud debe estar entre −180 y 180.')
  return { ok: true, lat: found.lat, lng: found.lng }
}

// Coordenadas que trae un enlace de Google Maps u OpenStreetMap: @lat,lng; #map=z/lat/lng; mlat/mlon; q, ll o query «lat,lng».
function fromUrl(url, decoded) {
  const at = AT_PAIR.exec(decoded)
  if (at) return pair(at[1], at[2])
  const hash = OSM_HASH.exec(url.hash)
  if (hash) return pair(hash[1], hash[2])
  const mlat = url.searchParams.get('mlat'), mlon = url.searchParams.get('mlon')
  if (mlat !== null && mlon !== null) return pair(normalize(mlat), normalize(mlon))
  for (const key of ['q', 'll', 'query']) {
    const match = PAIR_VALUE.exec(normalize(url.searchParams.get(key) ?? ''))
    if (match) return pair(match[1], match[2])
  }
  return null
}

function fromLink(text) {
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`
  let url, decoded
  try {
    url = new URL(withScheme)
    decoded = decodeURIComponent(withScheme)
  } catch {
    return fail(NO_COORDINATES)
  }
  const host = url.hostname.toLowerCase()
  if (SHORT_HOSTS.includes(host) || host.endsWith('.goo.gl')) return fail(SHORT_LINK)
  const found = fromUrl(url, decoded)
  return found ? inRange(found) : fail(NO_COORDINATES)
}

function fromText(text) {
  const match = TEXT_PAIR.exec(text)
  if (!match) return fail(UNKNOWN_TEXT)
  const found = pair(match[1], match[2])
  return found ? inRange(found) : fail(UNKNOWN_TEXT)
}

// Resultado: {ok: true, lat, lng} o {ok: false, reason} con el motivo en español.
export function parseCoordinates(input) {
  const text = normalize(input)
  if (!text) return fail(EMPTY_INPUT)
  return LINK_START.test(text) ? fromLink(text) : fromText(text)
}
