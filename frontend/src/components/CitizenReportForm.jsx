import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import { MapContainer, Marker, Rectangle, TileLayer, useMapEvents } from 'react-leaflet'
import { createCitizenReport, geocodeAddress } from '../services/citizenReports'
import ReportConfirmation from './ReportConfirmation'
import LineIcon from './LineIcons'
import { demoMode } from '../services/demoMode'
import { insideReportArea, normalizeReportText, REPORT_BOUNDS as bounds, REPORT_CENTER as center, REPORT_PRIVACY, REPORT_SCOPE } from '../services/citizenReportValidation.mjs'

const categories = [
  ['agua_acumulada', 'Recipientes o agua acumulada'],
  ['neumaticos_chatarra', 'Neumáticos, chatarra u objetos voluminosos'],
  ['microbasural', 'Microbasural'],
  ['criadero_espacio_publico', 'Posible criadero en un espacio público'],
  ['alta_presencia_mosquitos', 'Alta presencia de mosquitos'],
  ['evaluacion_control_vectorial', 'Pedir que evalúen fumigar la zona'],
  ['otro', 'Otro problema relacionado'],
]
const DESCRIPTION_MAX = 600
const reportIcon = L.divIcon({ className: '', html: '<span class="report-marker"></span>', iconSize: [32, 38], iconAnchor: [16, 34] })

function LocationPicker({ position, onChange, disabled }) {
  const map = useMapEvents({
    click: (event) => { if (!disabled) onChange([event.latlng.lat, event.latlng.lng]) },
    keypress: (event) => {
      if (!disabled && event.originalEvent.key === 'Enter' && event.originalEvent.target === map.getContainer()) {
        const point = map.getCenter()
        onChange([point.lat, point.lng])
      }
    },
  })
  useEffect(() => { if (position) map.panTo(position, { animate: false }) }, [map, position])
  return position ? <Marker position={position} icon={reportIcon} title="Ubicación seleccionada del reporte" draggable={!disabled} eventHandlers={{ dragend: (event) => { const point = event.target.getLatLng(); onChange([point.lat, point.lng]) } }} /> : null
}

export default function CitizenReportForm() {
  const [form, setForm] = useState({ category: '', description: '', address_reference: '', neighborhood: '', privacy_accepted: false })
  const [position, setPosition] = useState(null)
  const [addressSearchAccepted, setAddressSearchAccepted] = useState(false)
  const [locationState, setLocationState] = useState('idle')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const submission = useRef(null)
  const locationRequest = useRef(null)
  const submittingRef = useRef(false)
  // The visible counter is linked to the field; screen readers also hear it once typing pauses.
  const [counterAnnouncement, setCounterAnnouncement] = useState('')
  const counterTimer = useRef(null)
  useEffect(() => () => { locationRequest.current?.abort(); clearTimeout(counterTimer.current) }, [])
  const update = (event) => {
    setError('')
    if (event.target.name === 'description') {
      const length = event.target.value.length
      clearTimeout(counterTimer.current)
      counterTimer.current = setTimeout(() => setCounterAnnouncement(length ? `${length} de ${DESCRIPTION_MAX} caracteres` : ''), 900)
    }
    setForm((current) => ({ ...current, [event.target.name]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }))
  }

  function selectPosition(point) {
    locationRequest.current?.abort()
    if (!insideReportArea(point)) {
      setLocationState('idle')
      setError('Elegí un punto dentro del área marcada de la Ciudad de La Rioja.')
      return
    }
    setPosition(point); setLocationState('ready'); setError('')
  }

  function useMyLocation() {
    if (demoMode) return setError('Demo ficticia: marcá una ubicación manual; no uses tu ubicación real.')
    if (!navigator.geolocation) return setLocationState('unsupported')
    locationRequest.current?.abort()
    const request = new AbortController()
    locationRequest.current = request
    setLocationState('loading')
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => { if (!request.signal.aborted) selectPosition([coords.latitude, coords.longitude]) },
      () => { if (!request.signal.aborted) setLocationState('denied') },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  }

  async function findAddress() {
    if (demoMode) return setError('Demo ficticia: la búsqueda externa está deshabilitada. Marcá el punto manualmente.')
    if (!form.address_reference.trim()) return setError('Escribí una dirección o referencia para buscarla.')
    if (!addressSearchAccepted) return setError('Confirmá el uso del geocodificador antes de buscar la dirección.')
    locationRequest.current?.abort()
    const request = new AbortController()
    locationRequest.current = request
    setLocationState('geocoding'); setError('')
    try {
      const match = await geocodeAddress(form.address_reference, { signal: request.signal })
      if (!request.signal.aborted) selectPosition([match.latitude, match.longitude])
    } catch (searchError) {
      if (!request.signal.aborted) { setLocationState('idle'); setError(searchError.message) }
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (submittingRef.current) return
    setError('')
    if (!position) return setError('Marcá la ubicación aproximada del problema en el mapa.')
    if (!insideReportArea(position)) return setError('Elegí un punto dentro del área marcada de la Ciudad de La Rioja.')
    const description = normalizeReportText(form.description)
    if (description.length < 20) return setError('La descripción debe tener al menos 20 caracteres, sin contar espacios repetidos.')
    const payload = { ...form, description, latitude: position[0], longitude: position[1], privacy_notice_version: '2026-08-19' }
    const signature = JSON.stringify(payload)
    if (submission.current?.signature !== signature) submission.current = { signature, key: crypto.randomUUID() }
    locationRequest.current?.abort()
    submittingRef.current = true
    setSubmitting(true)
    try {
      const created = await createCitizenReport(payload, submission.current.key)
      setResult(created)
    } catch (requestError) {
      setError(`${requestError.message} Conservamos lo que escribiste para que puedas corregirlo o reintentar.`)
    } finally { submittingRef.current = false; setSubmitting(false) }
  }

  const resetForm = () => { submission.current = null; setCounterAnnouncement(''); setLocationState('idle'); setError(''); setResult(null); setPosition(null); setAddressSearchAccepted(false); setForm({ category: '', description: '', address_reference: '', neighborhood: '', privacy_accepted: false }) }
  const privacy = <aside className="report-privacy" aria-labelledby="report-privacy-title"><span className="prv-tile solid"><LineIcon name="shield-check"/></span><h3 id="report-privacy-title">Tu reporte es anónimo</h3><p>{REPORT_PRIVACY.lead} {REPORT_PRIVACY.body}</p></aside>

  return <section id="reportar" className="info-section report-section" aria-labelledby="report-title">
    <div className="info-section-heading"><p className="prv-eyebrow">Participación</p><h2 id="report-title">Reportá un problema de forma anónima</h2><p>Avisá sobre agua acumulada, chatarra, microbasurales u otros lugares donde se puede criar el mosquito.</p></div>
    {demoMode && <p className="report-demo-note" role="note">Demo: inventá el contenido y elegí un punto manual en el mapa. La búsqueda externa y tu geolocalización están deshabilitadas. El reporte se elimina al finalizar esta sesión local.</p>}
    {result ? <ReportConfirmation result={result} onNewReport={resetForm} /> : <div className="report-layout">
    {privacy}
    <form className="prv-card report-form" onSubmit={submit} aria-busy={submitting}>
      <fieldset disabled={submitting}><legend><span className="step-number" aria-hidden="true">1</span><span className="sr-only">Paso 1: </span>¿Qué observaste?</legend><div className="category-options">{categories.map(([value, label]) => <label key={value}><input type="radio" name="category" value={value} checked={form.category === value} onChange={update} required/><span>{label}</span></label>)}</div></fieldset>
      <fieldset disabled={submitting}><legend><span className="step-number" aria-hidden="true">2</span><span className="sr-only">Paso 2: </span>Contanos brevemente</legend>
        <div className="prv-field"><label htmlFor="report-description">Descripción del problema</label><p id="report-description-help" className="field-help">Describí qué observaste, sin nombres, teléfonos, DNI ni información de salud.</p><textarea id="report-description" name="description" value={form.description} onChange={update} minLength="20" maxLength={DESCRIPTION_MAX} required aria-describedby="report-description-help report-description-count"/><p id="report-description-count" className="char-count">{form.description.length}/{DESCRIPTION_MAX} caracteres</p><p className="sr-only" role="status">{counterAnnouncement}</p></div>
        <div className="two-fields">
          <div className="prv-field"><label htmlFor="address-reference">Dirección o referencia (opcional)</label><p id="address-reference-help" className="field-help">Por ejemplo: una esquina o una plaza.</p><input id="address-reference" name="address_reference" value={form.address_reference} onChange={update} maxLength="200" aria-describedby="address-reference-help"/></div>
          <div className="prv-field"><label htmlFor="report-neighborhood">Barrio (opcional)</label><p id="report-neighborhood-help" className="field-help">Por ejemplo: Vargas.</p><input id="report-neighborhood" name="neighborhood" value={form.neighborhood} onChange={update} maxLength="100" aria-describedby="report-neighborhood-help"/></div>
        </div>
        <div className="address-lookup"><label className="geocoder-consent"><input type="checkbox" disabled={demoMode} checked={addressSearchAccepted} onChange={(event) => setAddressSearchAccepted(event.target.checked)}/><span>Acepto enviar esta referencia a OpenStreetMap mediante SIGARD sólo para ubicarla.</span></label><button className="prv-button outline address-search" type="button" onClick={findAddress} disabled={demoMode || locationState === 'geocoding' || !addressSearchAccepted}>{locationState === 'geocoding' ? 'Buscando…' : 'Buscar en el mapa'}</button><p className="field-help">La búsqueda se hace desde SIGARD: OpenStreetMap no recibe la IP de tu navegador. También podés marcar el punto sin escribir una dirección.</p></div>
      </fieldset>
      <fieldset disabled={submitting}><legend><span className="step-number" aria-hidden="true">3</span><span className="sr-only">Paso 3: </span>Marcá la ubicación aproximada</legend><div className="location-help"><p id="report-location-help">Tocá el mapa o mové el marcador. No hace falta la dirección exacta.<span className="sr-only"> Con teclado, enfocá el mapa, desplazalo con las flechas y pulsá Enter para marcar su centro.</span></p><button className="prv-button outline" type="button" onClick={useMyLocation} disabled={demoMode || submitting || locationState === 'loading'}>{locationState === 'loading' ? 'Buscando ubicación…' : 'Usar mi ubicación'}</button></div>{locationState === 'denied' && <p className="field-message">No se obtuvo permiso. Podés marcar el punto manualmente.</p>}{locationState === 'unsupported' && <p className="field-message">Tu navegador no ofrece geolocalización. Usá el mapa manualmente.</p>}<div className="report-map-wrap" role="region" aria-label="Mapa para marcar la ubicación del reporte"><MapContainer center={center} zoom={12} scrollWheelZoom={false} className="report-map" whenReady={({ target }) => { const element = target.getContainer(); element.setAttribute("role", "group"); element.setAttribute("aria-label", "Ubicación aproximada del reporte"); element.setAttribute("aria-describedby", "report-location-help") }}>{!demoMode && <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" referrerPolicy="strict-origin"/>}<Rectangle bounds={bounds} pathOptions={{ color: '#0e6b5c', weight: 2, fillOpacity: .04 }}/><LocationPicker position={position} onChange={selectPosition} disabled={submitting}/></MapContainer></div><p className="coordinate-readout" aria-live="polite">{position ? `Punto seleccionado: ${position[0].toFixed(5)}, ${position[1].toFixed(5)}` : 'Todavía no seleccionaste un punto.'}</p></fieldset>
      <label className="privacy-check"><input type="checkbox" name="privacy_accepted" disabled={submitting} checked={form.privacy_accepted} onChange={update} required/><span>Acepto que la ubicación y la descripción se usen solo para gestionar este reporte, y confirmo que no incluí datos personales.</span></label>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="submit-row"><button className="submit-report" type="submit" disabled={submitting} aria-describedby="submit-report-help">{submitting ? 'Enviando de forma segura…' : 'Enviar reporte anónimo'}</button><p id="submit-report-help">Al enviarlo vas a recibir un código de seguimiento.</p></div>
    </form>
    <aside className="prv-card report-next" aria-labelledby="report-next-title"><h3 id="report-next-title">¿Qué pasa después?</h3><ul className="prv-dots"><li>El equipo revisa el reporte.</li><li>Si corresponde, se deriva al área responsable.</li><li>Con tu código podés consultar el estado.</li></ul><p>{REPORT_SCOPE}</p></aside>
    </div>}
  </section>
}
