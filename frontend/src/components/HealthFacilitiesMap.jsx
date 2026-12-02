import { useEffect, useMemo, useState } from 'react'
import L from 'leaflet'
import { MapContainer, Marker, TileLayer, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import LineIcon from './LineIcons'
import { demoMode } from '../services/demoMode'

const center = [-29.418, -66.856]
const normalize = (value) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
// Hospital marker: Lucide «plus» drawn as a line icon (no text characters inside the marker).
const PLUS = '<svg class="marker-plus" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14M12 5v14"/></svg>'

function markerIcon(type, selected) {
  return L.divIcon({
    className: '',
    html: `<span class="facility-marker ${type} ${selected ? 'selected' : ''}">${type === 'hospital' ? PLUS : ''}<span class="sr-only">${type === 'caps' ? 'CAPS' : 'Hospital'}</span></span>`,
    iconSize: [30, 36], iconAnchor: [15, 32],
  })
}

function FocusMarker({ feature }) {
  const map = useMap()
  useEffect(() => {
    if (feature) map.flyTo([feature.geometry.coordinates[1], feature.geometry.coordinates[0]], 15, { duration: .45 })
  }, [feature, map])
  return null
}

const reviewed = date => /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date.split('-').reverse().join('/') : date

export default function HealthFacilitiesMap({ collection }) {
  const [query, setQuery] = useState('')
  const [type, setType] = useState('all')
  const [neighborhood, setNeighborhood] = useState('all')
  const [selectedId, setSelectedId] = useState(null)
  const features = collection.features
  const neighborhoods = useMemo(() => [...new Set(features.map((item) => item.properties.neighborhood).filter(Boolean))].sort(), [features])
  const caps = features.filter(({ properties }) => properties.type === 'caps').length
  const hospitals = features.length - caps
  const filtered = useMemo(() => features.filter((feature) => {
    const properties = feature.properties
    const haystack = normalize(`${properties.name} ${properties.address} ${properties.neighborhood}`)
    return (type === 'all' || properties.type === type) &&
      (neighborhood === 'all' || properties.neighborhood === neighborhood) &&
      (!query || haystack.includes(normalize(query)))
  }), [features, neighborhood, query, type])
  const selected = filtered.find(({ properties }) => properties.id === selectedId) || filtered[0] || null

  return <section id="centros" className="info-section facilities-section" aria-labelledby="facilities-title">
    <div className="info-section-heading"><p className="prv-eyebrow">Atención</p><h2 id="facilities-title">Centros de salud cerca tuyo</h2><p>{caps} CAPS públicos y {hospitals} hospitales de referencia. Confirmá los horarios antes de trasladarte.</p></div>
    <div className="prv-card facility-card">
      <div className="facility-controls">
        <div className="prv-field search-control"><label htmlFor="facility-search">Buscar por nombre o domicilio</label><input id="facility-search" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" /></div>
        <div className="prv-field"><label htmlFor="facility-type">Tipo</label><select id="facility-type" value={type} onChange={(event) => setType(event.target.value)}><option value="all">Todos</option><option value="caps">CAPS públicos</option><option value="hospital">Hospitales</option></select></div>
        <div className="prv-field"><label htmlFor="facility-neighborhood">Barrio o zona</label><select id="facility-neighborhood" value={neighborhood} onChange={(event) => setNeighborhood(event.target.value)}><option value="all">Todos</option>{neighborhoods.map((item) => <option key={item}>{item}</option>)}</select></div>
      </div>
      <div className="facility-legend"><ul aria-label="Referencias del mapa"><li><i className="legend-caps" aria-hidden="true"/>CAPS</li><li><i className="legend-hospital" aria-hidden="true"/>Hospital</li></ul><p role="status">{filtered.length} establecimientos</p></div>
      <div className="facility-explorer">
        <div className="facility-map-wrap" role="region" aria-label="Mapa de centros de salud" aria-describedby="facility-map-help">
          <p id="facility-map-help" className="sr-only">Con teclado, recorré los centros con Tab y pulsá Enter para ver su ficha. El listado completo, debajo del mapa, tiene la misma información.</p>
          <MapContainer center={center} zoom={12} scrollWheelZoom={false} className="facility-map">
            {!demoMode && <TileLayer attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" referrerPolicy="strict-origin" />}
            {filtered.map((feature) => <Marker
              key={feature.properties.id}
              position={[feature.geometry.coordinates[1], feature.geometry.coordinates[0]]}
              icon={markerIcon(feature.properties.type, feature.properties.id === selected?.properties.id)}
              eventHandlers={{ click: () => setSelectedId(feature.properties.id) }}
              title={feature.properties.name}
              alt={feature.properties.name}
            />)}
            <FocusMarker feature={selectedId ? selected : null}/>
          </MapContainer>
        </div>
        <aside className="facility-detail" aria-label="Centro seleccionado" aria-live="polite">{selected ? <>
          <span className={`type-label ${selected.properties.type}`}>{selected.properties.type === 'caps' ? 'CAPS público' : 'Hospital de referencia'}</span>
          <h3>{selected.properties.name}</h3>
          <p className="facility-address">{selected.properties.address}</p>
          <dl><div><dt>Barrio o zona</dt><dd>{selected.properties.neighborhood}</dd></div><div><dt>Horario</dt><dd>{selected.properties.published_hours}</dd></div><div><dt>Servicios</dt><dd>{selected.properties.services}</dd></div></dl>
          <div className="facility-actions"><a className="prv-button primary" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/dir/?api=1&destination=${selected.geometry.coordinates[1]},${selected.geometry.coordinates[0]}`}>Cómo llegar<span className="sr-only"> a {selected.properties.name} (se abre en otra pestaña)</span></a>{selected.properties.phone_tel && <a className="prv-button outline" href={`tel:${selected.properties.phone_tel}`}>Llamar<span className="sr-only"> a {selected.properties.name}</span></a>}</div>
          <p className="source-caption">Fuente: <a href={selected.properties.source_url} target="_blank" rel="noreferrer">{selected.properties.source_name}<span className="sr-only"> (se abre en otra pestaña)</span></a> · revisado el {reviewed(selected.properties.reviewed_at)}.</p>
        </> : <p>No hay resultados para los filtros seleccionados.</p>}</aside>
      </div>
      <details className="facility-list"><summary>Ver listado completo ({filtered.length})<LineIcon name="arrow-right" className="summary-icon"/></summary><div>{filtered.map((feature) => <button type="button" key={feature.properties.id} aria-pressed={feature.properties.id === selected?.properties.id} onClick={() => setSelectedId(feature.properties.id)}><strong>{feature.properties.name}</strong><span>{feature.properties.address} · {feature.properties.neighborhood}</span></button>)}</div></details>
    </div>
    <p className="directory-notice">{collection.notice}</p>
  </section>
}
