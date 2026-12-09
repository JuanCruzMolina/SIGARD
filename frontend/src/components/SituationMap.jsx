import { useCallback, useEffect, useId, useRef, useState } from 'react'
import L from 'leaflet'
import { CircleMarker, GeoJSON, MapContainer, Pane, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import { neighborhoodAt, pinStyle, YEAR_CASE_LABEL, YEAR_POINT_STYLE } from '../services/situation.mjs'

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
// Barrio marcado con un clic: borde continuo y más grueso, además del relleno.
const MARKED_STYLE = { color: '#0b4f4b', weight: 4, dashArray: null, fillColor: '#0b4f4b', fillOpacity: 0.15 }
// Sin contorno de foco, una forma SVG no puede ser parada de Tab: el acceso por teclado está en el filtro
// «Barrio» y en la lista de casos.
const skipTab = layer => layer.getElement()?.setAttribute('tabindex', '-1')

// Los barrios van en un pane propio, bajo los casos (overlayPane, 400): si compartieran el SVG, al volver a encender
// la capa quedarían dibujados encima de los pines.
const NEIGHBORHOOD_PANE = 'situation-neighborhoods'
// Panes de la vista anual, por encima: el canvas de puntos y, sobre él, el caso elegido.
const YEAR_PANE = 'situation-year-points'
const SELECTED_PANE = 'situation-year-selected'
const NO_CASES = []

function caseLabel(item) {
  return `Caso #${item.id}${item.neighborhood ? ` · ${item.neighborhood.name}` : ''}`
}

// Pines de casos (CircleMarker): forma y trazo distinguen el estado; el halo marca el seleccionado.
// `year` y `renderer` son del caso elegido en la vista anual (sin ventana, con su propio SVG).
function CasePin({ item, selected, onSelect, year = false, renderer }) {
  const style = pinStyle({ inWindow: item.in_window, selected, year })
  const own = renderer ? { renderer } : {}
  const center = [item.latitude, item.longitude]
  return <>
    {style.halo && <CircleMarker {...own} center={center} radius={style.halo.radius} interactive={false}
      pathOptions={{ color: style.halo.color, weight: style.halo.weight, fill: false, className: 'situation-halo' }}/>}
    <CircleMarker {...own} center={center} radius={style.radius} className="situation-pin-marker" bubblingMouseEvents={false}
      pathOptions={{
        className: `situation-pin situation-pin-${style.kind}`, color: style.color, weight: style.weight,
        fillColor: style.fillColor, fillOpacity: style.fillOpacity, dashArray: style.dashArray,
      }}
      eventHandlers={{ click: () => onSelect(item.id), add: event => skipTab(event.target) }}>
      <Tooltip>{caseLabel(item)} · {style.label}</Tooltip>
    </CircleMarker>
  </>
}

// Vista anual: miles de puntos en un canvas, sin un componente de React por punto. El grupo sólo se rearma cuando
// cambia la lista de casos (`items`); elegir uno no lo toca.
function YearPoints({ items, onSelect }) {
  const map = useMap()
  const select = useRef(onSelect)
  useEffect(() => { select.current = onSelect })
  useEffect(() => {
    const renderer = L.canvas({ pane: YEAR_PANE, tolerance: 6 })
    const group = L.layerGroup(items.map(item => L.circleMarker([item.latitude, item.longitude], { ...YEAR_POINT_STYLE, pane: YEAR_PANE, renderer, bubblingMouseEvents: false })
      .bindTooltip(`${caseLabel(item)} · ${YEAR_CASE_LABEL}`)
      .on('click', () => select.current(item.id))))
    group.addTo(map)
    // El canvas cubre el mapa y Leaflet no le aplica su supresión de contorno: sin esto, cada clic enmarcaría el mapa
    // entero. Es la misma función de Leaflet, que devuelve el foco visible con la primera tecla.
    const hideOutline = () => L.DomUtil.preventOutline(map.getContainer())
    map.on('mousedown', hideOutline)
    return () => {
      map.off('mousedown', hideOutline)
      group.remove()
      renderer.remove()
    }
  }, [map, items])
  return null
}

// El pin elegido usa un SVG propio de su pane, que se quita con él.
function YearSelected({ item, onSelect }) {
  const [renderer] = useState(() => L.svg({ pane: SELECTED_PANE }))
  useEffect(() => () => { renderer.remove() }, [renderer])
  return item ? <CasePin key={item.id} item={item} selected year renderer={renderer} onSelect={onSelect}/> : null
}

// Un solo clic del mapa busca el barrio: en la vista anual el canvas de puntos cubre los polígonos y ellos no lo
// reciben. Los casos no propagan su clic. Sin la capa de barrios (`geometry` null) no se marca nada.
function NeighborhoodPick({ geometry, onPick }) {
  useMapEvents({ click: ({ latlng }) => { if (geometry) onPick(neighborhoodAt(geometry, latlng.lat, latlng.lng)) } })
  return null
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

// `yearKey` (año y barrio) indica la vista de año completo: sus casos no traen ventana y no se filtran por ella.
export default function SituationMap({ cases, neighborhoods, selectedId, onSelect, layers, onLayerChange, fictitious, yearKey = null }) {
  const pins = yearKey ? cases : cases.filter(item => item.in_window || layers.outside)
  const visiblePins = layers.cases ? pins : NO_CASES
  const geometry = layers.neighborhoods && neighborhoods ? neighborhoods : null
  const selectedPin = visiblePins.find(item => item.id === selectedId)
  // La marca es sólo visual: no filtra, no mueve el mapa ni va a la URL.
  const [markedId, setMarkedId] = useState(null)
  const toggleMark = useCallback(id => setMarkedId(current => (current === id ? null : id)), [])
  // Identidad estable: react-leaflet vuelve a aplicar el estilo sólo cuando cambia la marca, sin remontar la capa.
  const boundaryStyle = useCallback(feature => (feature.properties.id === markedId ? MARKED_STYLE : BOUNDARY_STYLE), [markedId])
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
  const casesKey = yearKey ? `anio:${yearKey}:${visiblePins.length > 0}` : visiblePins.map(item => item.id).join(',')
  const fitKey = `${casesKey}|${geometry ? 'barrios' : '-'}|${narrow ? 'angosta' : 'ancha'}`
  return <div className="situation-map-wrap">
    <MapContainer center={SITUATION_CENTER} zoom={SITUATION_ZOOM} scrollWheelZoom={false} className="situation-map"
      attributionControl={BASEMAP_ENABLED} aria-label="Mapa de situación actual">
      {BASEMAP_ENABLED && <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION}/>}
      {/* El pane queda montado con la capa apagada: Leaflet conserva un SVG por pane y no debe perderlo. */}
      <Pane name={NEIGHBORHOOD_PANE} style={{ zIndex: 390 }}>
        {geometry && <GeoJSON data={geometry} style={boundaryStyle}
          onEachFeature={(feature, layer) => layer.bindTooltip(feature.properties.name, { sticky: true }).on('add', () => skipTab(layer))}/>}
      </Pane>
      <NeighborhoodPick geometry={geometry} onPick={toggleMark}/>
      {yearKey ? <>
        <Pane name={YEAR_PANE} style={{ zIndex: 450 }}><YearPoints items={visiblePins} onSelect={onSelect}/></Pane>
        <Pane name={SELECTED_PANE} style={{ zIndex: 460 }}><YearSelected item={selectedPin} onSelect={onSelect}/></Pane>
      </> : visiblePins.map(item => <CasePin key={item.id} item={item} selected={item.id === selectedId} onSelect={onSelect}/>)}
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
          {!yearKey && <label className="situation-switch"><input type="checkbox" role="switch" checked={layers.outside} onChange={event => onLayerChange('outside', event.target.checked)}/><span>Fuera de ventana</span></label>}
        </fieldset>
        <div className="situation-legend" aria-label="Leyenda">
          <strong>Leyenda</strong>
          {yearKey
            ? <span><svg width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r={YEAR_POINT_STYLE.radius} fill={YEAR_POINT_STYLE.fillColor} fillOpacity={YEAR_POINT_STYLE.fillOpacity} stroke={YEAR_POINT_STYLE.color} strokeWidth={YEAR_POINT_STYLE.weight}/></svg>{YEAR_CASE_LABEL}</span>
            : <>
              <span><svg width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="6" fill="#087b75" stroke="#fffefa" strokeWidth="2"/></svg>Caso en ventana de transmisión</span>
              <span><svg width="18" height="18" aria-hidden="true"><circle cx="9" cy="9" r="5" fill="#fffefa" stroke="#123a3d" strokeWidth="2" strokeDasharray="3 3"/></svg>Fuera de ventana (oculto por defecto)</span>
            </>}
          <span><svg width="18" height="18" aria-hidden="true"><line x1="1" y1="9" x2="17" y2="9" stroke="#123a3d" strokeWidth="1.5" strokeDasharray="6 4"/></svg>Límite de barrio</span>
          {fictitious && <span className="situation-legend-note">Ubicaciones ficticias de prueba</span>}
        </div>
      </div>
    </div>
  </div>
}
