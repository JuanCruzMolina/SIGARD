import { useEffect } from 'react'
import L from 'leaflet'
import { GeoJSON, MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'

// Mini-mapa de la carga y la edición de casos (B1, B3). Mismo fondo, centro y zoom que el mapa de situación
// (SituationMap.jsx). Clic o pin arrastrable mueven el punto; `readOnly` lo deja fijo (edición y B3).
// Los límites de barrio se dibujan como en el mapa de situación: trazo discontinuo y nombre al pasar el cursor.
const BASEMAP_ENABLED = import.meta.env.VITE_SIGARD_BASEMAP !== 'off'
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
const CENTER = [-29.418, -66.856]
const ZOOM = 13
const BOUNDARY_STYLE = { color: '#123a3d', weight: 1.5, dashArray: '6 4', fillColor: '#123a3d', fillOpacity: 0.03 }
const PIN_ICON = L.divIcon({ className: '', html: '<span class="carga-pin" aria-hidden="true"></span>', iconSize: [24, 24], iconAnchor: [12, 12] })

function PickEvents({ disabled, onPick }) {
  useMapEvents({ click: event => { if (!disabled) onPick(event.latlng.lat, event.latlng.lng) } })
  return null
}

// Centra el mapa en el punto cuando cambia por el campo de texto, el enlace o el pin (sin animación).
function Follow({ lat, lng }) {
  const map = useMap()
  useEffect(() => { if (lat !== null && lng !== null) map.panTo([lat, lng], { animate: false }) }, [map, lat, lng])
  return null
}

export default function SituationLocationMap({ lat, lng, onPick, readOnly = false, invalid = false, boundaries = null, label }) {
  const hasPoint = lat !== null && lng !== null
  return <div className={invalid ? 'carga-map-wrap carga-map-invalid' : 'carga-map-wrap'}>
    <MapContainer center={CENTER} zoom={ZOOM} scrollWheelZoom={false} className="carga-map" attributionControl={BASEMAP_ENABLED}
      aria-label={label}>
      {BASEMAP_ENABLED && <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION}/>}
      {boundaries && <GeoJSON data={boundaries} style={() => BOUNDARY_STYLE}
        // Sin contorno de foco, los barrios no pueden ser paradas de Tab: se ubica con el pin o con los campos.
        onEachFeature={(feature, layer) => layer.bindTooltip(feature.properties.name, { sticky: true })
          .on('add', () => layer.getElement()?.setAttribute('tabindex', '-1'))}/>}
      <PickEvents disabled={readOnly} onPick={onPick}/>
      {hasPoint && <Marker position={[lat, lng]} icon={PIN_ICON} title="Ubicación del caso" draggable={!readOnly}
        eventHandlers={{ dragend: event => { const point = event.target.getLatLng(); onPick(point.lat, point.lng) } }}/>}
      <Follow lat={hasPoint ? lat : null} lng={hasPoint ? lng : null}/>
    </MapContainer>
    {!readOnly && <p className="carga-map-hint">Hacé clic en el mapa o arrastrá el pin para ajustar</p>}
  </div>
}
