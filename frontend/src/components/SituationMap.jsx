import { useCallback, useEffect, useId, useRef, useState } from 'react'
import L from 'leaflet'
import { CircleMarker, GeoJSON, MapContainer, TileLayer, Tooltip, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { pinStyle } from '../services/situation.mjs'

// Street base map: the same OpenStreetMap source and attribution as the other maps of the site.
// VITE_SIGARD_BASEMAP=off leaves only the plain background (offline checks and the browser test).
const BASEMAP_ENABLED = import.meta.env.VITE_SIGARD_BASEMAP !== 'off'
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
const SITUATION_CENTER = [-29.418, -66.856]
const SITUATION_ZOOM = 13
const FIT_PADDING = [40, 40]
const FIT_MAX_ZOOM = 15
// Distancia del panel de capas al borde derecho del mapa (12 px) más un margen: el encuadre deja esa franja libre.
const PANEL_EDGE = 20
const NARROW_QUERY = '(max-width: 767px)'
// Límite de barrio: trazo discontinuo y nombre al pasar el cursor (la forma, no sólo el color).
const BOUNDARY_STYLE = { color: '#123a3d', weight: 1.5, dashArray: '6 4', fillColor: '#123a3d', fillOpacity: 0.03 }

function caseLabel(item) {
  return `Caso #${item.id}${item.neighborhood ? ` · ${item.neighborhood.name}` : ''}`
}

// Pines de casos (CircleMarker): forma y trazo distinguen el estado; el halo marca el seleccionado.
function CasePin({ item, selected, onSelect }) {
  const style = pinStyle({ inWindow: item.in_window, selected })
  const center = [item.latitude, item.longitude]
  return <>
    {style.halo && <CircleMarker center={center} radius={style.halo.radius} interactive={false}
      pathOptions={{ color: style.halo.color, weight: style.halo.weight, fill: false, className: 'situation-halo' }}/>}
    <CircleMarker center={center} radius={style.radius} className="situation-pin-marker"
      pathOptions={{
        className: `situation-pin situation-pin-${style.kind}`, color: style.color, weight: style.weight,
        fillColor: style.fillColor, fillOpacity: style.fillOpacity, dashArray: style.dashArray,
      }}
      eventHandlers={{ click: () => onSelect(item.id) }}>
      <Tooltip>{caseLabel(item)} · {style.label}</Tooltip>
    </CircleMarker>
  </>
}

// Encuadre. Con casos visibles, la vista se ajusta a sus límites (zoom máximo 15); sin casos, a los barrios;
// si no hay nada, al centro fijo. Sólo se reencuadra cuando cambia el conjunto visible (`fitKey`): elegir un
// caso no mueve el mapa, salvo un centrado suave cuando el caso queda fuera de la vista.
function MapFraming({ points, geometry, selected, selectedId, fitKey, panelRef }) {
  const map = useMap()
  // Las efectos de abajo leen los datos actuales sin depender de sus identidades (cambian en cada render).
  const latest = useRef(null)
  useEffect(() => { latest.current = { points, geometry, selected } })
  // `programmatic`: hay un movimiento propio en curso (encuadre o centrado) hasta su `moveend`. `userMoved`: el
  // usuario desplazó o acercó el mapa desde el último encuadre; entonces un cambio de tamaño no le quita su vista.
  const motion = useRef({ programmatic: false, userMoved: false })
  // Con el panel abierto, su ancho real queda libre a la derecha (paddingBottomRight): ningún pin queda debajo.
  const frame = useCallback(() => {
    const { points: visible, geometry: areas } = latest.current
    const bounds = visible.length ? L.latLngBounds(visible) : areas ? L.geoJSON(areas).getBounds() : null
    motion.current = { programmatic: true, userMoved: false }
    if (bounds?.isValid()) {
      const panel = panelRef.current
      const reserved = panel && !panel.hidden ? panel.offsetWidth + PANEL_EDGE : 0
      map.fitBounds(bounds, { padding: FIT_PADDING, paddingBottomRight: [FIT_PADDING[0] + reserved, FIT_PADDING[1]], maxZoom: FIT_MAX_ZOOM })
    } else map.setView(SITUATION_CENTER, SITUATION_ZOOM)
  }, [map, panelRef])
  // Datos, filtros o breakpoint de 768 px nuevos (`fitKey`): siempre se reencuadra.
  useEffect(() => { frame() }, [frame, fitKey])
  // Leaflet conserva el centro al cambiar el tamaño y no siempre lo registra (p. ej. con pantalla completa): sin
  // reencuadrar, los pines podían quedar bajo el panel. Al cambiar la ventana se actualiza el tamaño del mapa y se
  // reencuadra sólo si el usuario todavía no movió el mapa: en móvil, ocultar la barra de direcciones cambia el alto
  // de la ventana y no debe perderse el zoom o el desplazamiento elegidos.
  useEffect(() => {
    const onMoveStart = () => { if (!motion.current.programmatic) motion.current.userMoved = true }
    const onMoveEnd = () => { motion.current.programmatic = false }
    const reframe = () => { if (!motion.current.userMoved) frame() }
    const onWindowResize = () => { map.invalidateSize({ animate: false, pan: false }); reframe() }
    map.on('movestart zoomstart', onMoveStart)
    map.on('moveend', onMoveEnd)
    map.on('resize', reframe)
    window.addEventListener('resize', onWindowResize)
    return () => {
      map.off('movestart zoomstart', onMoveStart)
      map.off('moveend', onMoveEnd)
      map.off('resize', reframe)
      window.removeEventListener('resize', onWindowResize)
    }
  }, [map, frame])
  useEffect(() => {
    const target = latest.current.selected
    if (target && !map.getBounds().contains(target)) { motion.current.programmatic = true; map.panTo(target) }
  }, [map, selectedId])
  return null
}

function isNarrow() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.(NARROW_QUERY).matches)
}

export default function SituationMap({ cases, neighborhoods, selectedId, onSelect, layers, onLayerChange, fictitious }) {
  const pins = cases.filter(item => item.in_window || layers.outside)
  const visiblePins = layers.cases ? pins : []
  const geometry = layers.neighborhoods && neighborhoods ? neighborhoods : null
  const selectedPin = visiblePins.find(item => item.id === selectedId)
  const [narrow, setNarrow] = useState(isNarrow)
  const [panelOpen, setPanelOpen] = useState(() => !isNarrow())
  const panelRef = useRef(null)
  const panelId = useId()
  // Al cruzar el breakpoint el panel se colapsa en pantallas angostas y el mapa se reencuadra (ver fitKey).
  useEffect(() => {
    const query = window.matchMedia?.(NARROW_QUERY)
    if (!query) return undefined
    const onChange = () => { setNarrow(query.matches); setPanelOpen(!query.matches) }
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])
  const fitKey = `${visiblePins.map(item => item.id).join(',')}|${geometry ? 'barrios' : '-'}|${narrow ? 'angosta' : 'ancha'}`
  return <div className="situation-map-wrap">
    <MapContainer center={SITUATION_CENTER} zoom={SITUATION_ZOOM} scrollWheelZoom={false} className="situation-map"
      attributionControl={BASEMAP_ENABLED} aria-label="Mapa de situación actual">
      {BASEMAP_ENABLED && <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION}/>}
      {geometry && <GeoJSON data={geometry} style={() => BOUNDARY_STYLE}
        onEachFeature={(feature, layer) => layer.bindTooltip(feature.properties.name, { sticky: true })}/>}
      {visiblePins.map(item => <CasePin key={item.id} item={item} selected={item.id === selectedId} onSelect={onSelect}/>)}
      <MapFraming points={visiblePins.map(item => [item.latitude, item.longitude])} geometry={geometry}
        selected={selectedPin ? [selectedPin.latitude, selectedPin.longitude] : null} selectedId={selectedId} fitKey={fitKey} panelRef={panelRef}/>
    </MapContainer>
    {/* Capas y leyenda van en un panel colapsable: en pantallas angostas no tapan el mapa. */}
    <div className="situation-overlay">
      <button type="button" className="situation-overlay-toggle" aria-expanded={panelOpen} aria-controls={panelId}
        onClick={() => setPanelOpen(open => !open)}>Capas y leyenda</button>
      <div id={panelId} ref={panelRef} className="situation-overlay-panel" hidden={!panelOpen}>
        <fieldset className="situation-layers">
          <legend>Capas</legend>
          <label className="situation-switch"><input type="checkbox" role="switch" checked={layers.cases} onChange={event => onLayerChange('cases', event.target.checked)}/><span>Casos (puntos)</span></label>
          <label className="situation-switch"><input type="checkbox" role="switch" checked={layers.neighborhoods} onChange={event => onLayerChange('neighborhoods', event.target.checked)}/><span>Delimitación de barrios</span></label>
          <label className="situation-switch"><input type="checkbox" role="switch" checked={layers.outside} onChange={event => onLayerChange('outside', event.target.checked)}/><span>Fuera de ventana</span></label>
        </fieldset>
        <div className="situation-legend" aria-label="Leyenda">
          <strong>Leyenda</strong>
          <span><svg width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="6" fill="#087b75" stroke="#fffefa" strokeWidth="2"/></svg>Caso en ventana de transmisión</span>
          <span><svg width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="5" fill="#fffefa" stroke="#123a3d" strokeWidth="2" strokeDasharray="3 3"/></svg>Fuera de ventana (oculto por defecto)</span>
          <span><svg width="18" height="18" aria-hidden="true"><line x1="1" y1="9" x2="17" y2="9" stroke="#123a3d" strokeWidth="1.5" strokeDasharray="6 4"/></svg>Límite de barrio</span>
          {fictitious && <span className="situation-legend-note">Ubicaciones ficticias de prueba</span>}
        </div>
      </div>
    </div>
  </div>
}
