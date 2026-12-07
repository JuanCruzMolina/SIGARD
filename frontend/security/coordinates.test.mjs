// Situación actual (admin, Iteración B): parser de coordenadas del alta manual. Sin red: los enlaces cortos
// se rechazan, nunca se resuelven.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NO_COORDINATES, parseCoordinates, parseCoordinateValue, SHORT_LINK, UNKNOWN_TEXT } from '../src/services/coordinates.mjs'

const RIOJA = { lat: -29.4126, lng: -66.8488 }
const VALID = [
  ['Google Maps con @lat,lng,zoom en un lugar', 'https://www.google.com/maps/place/La+Rioja/@-29.4126,-66.8488,17z'],
  ['Google Maps con @lat,lng en la ruta /maps', 'https://www.google.com/maps/@-29.4126,-66.8488,15z'],
  ['Google Maps ?q=lat,lng', 'https://maps.google.com/?q=-29.4126,-66.8488'],
  ['Google Maps de búsqueda con query=lat,lng', 'https://www.google.com/maps/search/?api=1&query=-29.4126,-66.8488'],
  ['Google Maps ?ll=lat,lng', 'https://maps.google.com/?ll=-29.4126,-66.8488'],
  ['OpenStreetMap #map=zoom/lat/lng', 'https://www.openstreetmap.org/#map=17/-29.4126/-66.8488'],
  ['OpenStreetMap ?mlat=&mlon=', 'https://www.openstreetmap.org/?mlat=-29.4126&mlon=-66.8488'],
  ['texto «lat, lng» con punto decimal', '-29.4126, -66.8488'],
  ['texto con signo menos tipográfico (U+2212)', '−29.4126, −66.8488'],
  ['texto «lat lng» separado por espacio', '-29.4126 -66.8488'],
  ['texto con espacios alrededor', '   -29.4126,-66.8488   '],
  ['enlace sin «https://» y con @lat,lng', 'maps.google.com/maps/@-29.4126,-66.8488,17z'],
]

test('formatos válidos: enlaces de Google Maps y OSM, y texto lat, lng (al menos 8)', () => {
  assert.ok(VALID.length >= 8)
  for (const [name, input] of VALID) {
    const result = parseCoordinates(input)
    assert.equal(result.ok, true, `${name}: ${JSON.stringify(result)}`)
    assert.ok(Math.abs(result.lat - RIOJA.lat) < 1e-9, `${name}: latitud`)
    assert.ok(Math.abs(result.lng - RIOJA.lng) < 1e-9, `${name}: longitud`)
  }
})

test('formatos inválidos con motivo legible (al menos 5)', () => {
  assert.equal(parseCoordinates('').reason, 'Pegá un enlace o escribí las coordenadas.')
  assert.equal(parseCoordinates('   ').reason, 'Pegá un enlace o escribí las coordenadas.')
  assert.equal(parseCoordinates('hola').reason, UNKNOWN_TEXT)
  assert.equal(parseCoordinates('-29,4126, -66,8488').reason, UNKNOWN_TEXT, 'la coma decimal no se admite en el texto del enlace')
  assert.match(parseCoordinates('-91, -66.8').reason, /latitud debe estar entre −90 y 90/)
  assert.match(parseCoordinates('-29.4, 200').reason, /longitud debe estar entre −180 y 180/)
  assert.equal(parseCoordinates('https://www.google.com/maps/place/La+Rioja').reason, NO_COORDINATES)
  assert.equal(parseCoordinates('https://maps.google.com/?q=Calle+Ficticia+1234').reason, NO_COORDINATES, 'una dirección no es un punto')
  assert.equal(parseCoordinates('https://www.google.com/maps/@abc,def').reason, NO_COORDINATES)
})

test('enlaces cortos: sin coordenadas en el enlace, sin resolver por red', () => {
  for (const input of ['https://maps.app.goo.gl/ficticio', 'https://goo.gl/maps/abc123', 'maps.app.goo.gl/XyZ']) {
    const result = parseCoordinates(input)
    assert.equal(result.ok, false)
    assert.equal(result.reason, SHORT_LINK)
    assert.match(result.reason, /sin coordenadas en el enlace/i)
  }
})

test('rango de latitud y longitud: los límites del mundo son válidos, más allá no', () => {
  assert.equal(parseCoordinates('90, 180').ok, true)
  assert.equal(parseCoordinates('-90, -180').ok, true)
  assert.equal(parseCoordinates('90.0001, 0').ok, false)
  assert.equal(parseCoordinates('0, -180.5').ok, false)
  assert.equal(parseCoordinates('https://maps.google.com/?q=-95,-66').ok, false, 'el rango también aplica a enlaces')
})

test('campos de latitud y longitud: coma o punto decimal, signo menos tipográfico, nada que no sea número', () => {
  assert.equal(parseCoordinateValue('-29,4126'), -29.4126)
  assert.equal(parseCoordinateValue('−66.8488'), -66.8488)
  assert.equal(parseCoordinateValue(' 12 '), 12)
  assert.equal(parseCoordinateValue(''), null)
  assert.equal(parseCoordinateValue('abc'), null)
  assert.equal(parseCoordinateValue('1,2,3'), null)
  assert.equal(parseCoordinateValue('1e5'), null)
  assert.equal(parseCoordinateValue(undefined), null)
})
