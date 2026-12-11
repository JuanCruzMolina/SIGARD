import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { MapContainer, TileLayer, ZoomControl, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  BELOW_THRESHOLD_FILL, BOUNDARY_ATTRIBUTION, FICTITIOUS_TEXT, MENOS_DEL_UMBRAL, NOT_PUBLISHED_TEXT, NO_CASE_FILL, RANKING_LIMIT, RANKING_NOTE,
  RANKING_SUBTITLE, RANKING_TITLE, REVIEW_NOTE, casesWithCount, classLabel, classStyle, hasBelowThreshold, itemCasesText, legendEntries,
  partialText, periodLabel, periodText, rankingEntries, tableRows, tooltipHtml, updatedText,
} from '../services/publicNeighborhoods.mjs'
import './NeighborhoodMap.css'

// Mapa por barrio: delimitación, calor por clase (con trama para «Sin casos» y puntos para «Menos de U»), ranking por
// cantidad, tabla accesible y aviso metodológico. Tooltip, detalle, tabla y ranking muestran la cantidad publicada
// (desde el umbral) o «Menos de U»; la leyenda y los colores siguen por clase. Sin puntos individuales ni total de la
// ciudad. Sin `counts` (nada publicado, publicación apagada o API no disponible) muestra sólo la delimitación.
// Lo usan /mapa (PublicNeighborhoods) y la vista previa del admin, con la misma forma de datos.
// Calle base: OpenStreetMap, igual que el resto de los mapas. VITE_SIGARD_BASEMAP=off la quita (pruebas).
const BASEMAP_ENABLED = import.meta.env.VITE_SIGARD_BASEMAP !== 'off'
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
const CITY_CENTER = [-29.418, -66.856]
const CITY_ZOOM = 13
const BASE_STROKE = { color: '#123a3d', weight: 1, opacity: 0.85 }
const SELECTED_STROKE = { color: '#0b4f4b', weight: 3, opacity: 1 }
const NO_HEAT = { fillColor: '#ffffff', fillOpacity: 0.02 }

function styleOf(code, paint, selected) {
  return { ...(paint[code] ?? NO_HEAT), ...(code === selected ? SELECTED_STROKE : BASE_STROKE) }
}

// Polígonos de barrio. El layer se rehace al cambiar el calor o la selección; el tooltip del barrio elegido
// se abre también desde el selector (teclado), no sólo al pasar el cursor.
function BoundaryLayer({ boundaries, paint, tooltips, selected, onSelect }) {
  const map = useMap()
  const layers = useRef(new Map())
  useEffect(() => {
    const byCode = new Map()
    const layer = L.geoJSON(boundaries, {
      style: feature => styleOf(feature.properties.code, paint, selected),
      onEachFeature: (feature, leaflet) => {
        const code = feature.properties.code
        byCode.set(code, leaflet)
        leaflet.bindTooltip(tooltips[code], { sticky: true, direction: 'top' })
        leaflet.on('click', () => onSelect(code))
        // Con 296 polígonos sería una parada de Tab por barrio: el selector «Consultar un barrio» da el acceso por teclado.
        leaflet.on('add', () => leaflet.getElement()?.setAttribute('tabindex', '-1'))
      },
    }).addTo(map)
    layers.current = byCode
    map.attributionControl?.addAttribution(BOUNDARY_ATTRIBUTION)
    return () => {
      layer.remove()
      map.attributionControl?.removeAttribution(BOUNDARY_ATTRIBUTION)
      layers.current = new Map()
    }
  }, [map, boundaries, paint, tooltips, selected, onSelect])
  useEffect(() => {
    if (selected) layers.current.get(selected)?.openTooltip()
  }, [selected, paint])
  return null
}

export function NeighborhoodMap({ boundaries, counts, countsLoading = false, preview = false, showRanking = true, fictitious = false, caption }) {
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '')
  const hatchId = `nb-hatch-${uid}`
  const dotsId = `nb-dots-${uid}`
  const tableId = `nb-table-${uid}`
  const selectId = `nb-select-${uid}`
  const rankingId = `nb-ranking-${uid}`
  const rankingListId = `nb-ranking-list-${uid}`
  const legendId = `nb-legend-${uid}`
  const [selected, setSelected] = useState('')
  const [heat, setHeat] = useState(true)
  const [limits, setLimits] = useState(true)
  const [tableOpen, setTableOpen] = useState(false)
  const [rankingOpen, setRankingOpen] = useState(false)
  const published = Boolean(counts)
  const classes = useMemo(() => counts?.classes ?? [], [counts])
  const period = counts?.period
  const itemByCode = useMemo(() => new Map((counts?.items ?? []).map(item => [item.code, item])), [counts])
  const names = useMemo(() => (boundaries?.features ?? [])
    .map(feature => ({ code: feature.properties.code, name: feature.properties.name }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es')), [boundaries])
  const bounds = useMemo(() => (boundaries ? L.geoJSON(boundaries).getBounds() : null), [boundaries])
  const review = useMemo(() => new Set((boundaries?.features ?? []).filter(feature => feature.properties.review_status === 'dudoso').map(feature => feature.properties.code)), [boundaries])
  const tooltips = useMemo(() => Object.fromEntries(names.map(({ code, name }) => [code, tooltipHtml(name, itemByCode.get(code), classes, period, review.has(code))])), [names, itemByCode, classes, period, review])
  const paint = useMemo(() => Object.fromEntries(names.map(({ code }) => {
    const item = itemByCode.get(code)
    if (!published || !heat || !item) return [code, NO_HEAT]
    const style = classStyle(item.class, classes)
    const fill = style.pattern === 'hatch' ? `url(#${hatchId})` : style.pattern === 'dots' ? `url(#${dotsId})` : style.fill
    return [code, { fillColor: fill, fillOpacity: 0.9 }]
  })), [names, itemByCode, classes, published, heat, hatchId, dotsId])

  if (!boundaries) return <p role="status" className="nb-status">Cargando delimitación de barrios…</p>

  const withCases = published ? casesWithCount(counts.items) : 0
  const ranking = published && showRanking ? rankingEntries(counts.items, classes, rankingOpen ? Infinity : RANKING_LIMIT) : []
  const rankedEntries = ranking.filter(entry => entry.rank !== null)
  const belowEntries = ranking.filter(entry => entry.rank === null)
  const belowLabel = classLabel(classes, MENOS_DEL_UMBRAL)
  const partial = published ? partialText(period) : ''
  const selectedName = names.find(({ code }) => code === selected)?.name ?? ''
  const selectedItem = published ? itemByCode.get(selected) : undefined
  const selectedText = !selected ? ''
    : selectedItem ? `${selectedName}: ${itemCasesText(selectedItem, classes)}. ${periodLabel(period)}.`
      : `${selectedName}.`
  const legend = published && heat ? legendEntries(classes) : []

  return <section className={`nb${preview ? ' nb-preview' : ''}`} aria-label={published ? 'Casos registrados por barrio' : 'Delimitación de barrios'}>
    <svg className="nb-patterns" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <pattern id={hatchId} patternUnits="userSpaceOnUse" width="7" height="7" patternTransform="rotate(45)">
          <rect width="7" height="7" fill={NO_CASE_FILL} /><line x1="0" y1="0" x2="0" y2="7" stroke="#5f6f6b" strokeWidth="1.6" />
        </pattern>
        <pattern id={dotsId} patternUnits="userSpaceOnUse" width="6" height="6">
          <rect width="6" height="6" fill={BELOW_THRESHOLD_FILL} /><circle cx="3" cy="3" r="1.3" fill="#7a6326" />
        </pattern>
      </defs>
    </svg>

    <div className="nb-notice" role="note">
      <strong>{published ? 'Casos registrados por barrio' : 'Delimitación de barrios'}</strong>
      {published && <p>Datos agregados por barrio a partir de casos registrados por el equipo de salud, según el barrio asignado a cada caso. No muestran domicilios ni ubicaciones de personas.</p>}
      {published && <p>Período {periodText(period)}. Actualizado el {updatedText(counts.updated_at)}.</p>}
      {partial && <p className="nb-partial" role="note"><strong>{partial}</strong>. El bloque todavía no había terminado cuando se publicó.</p>}
      <p>Los límites de barrio son aproximados ({BOUNDARY_ATTRIBUTION}).</p>
      {caption && <p className="nb-caption">{caption}</p>}
      {fictitious && <p className="nb-fictitious" role="note"><strong>{FICTITIOUS_TEXT}</strong>. Los casos y los conteos de esta capa no son reales.</p>}
    </div>

    <div className="nb-layout">
      <div className="nb-map-frame">
        <MapContainer {...(bounds?.isValid() ? { bounds, boundsOptions: { padding: [12, 12] } } : { center: CITY_CENTER, zoom: CITY_ZOOM })} zoomControl={false} scrollWheelZoom={false} className="nb-map" aria-label={published ? 'Mapa de casos registrados por barrio' : 'Mapa de delimitación de barrios'}>
          {/* Controles arriba a la derecha: el tooltip del barrio elegido (abierto desde el selector) no los tapa. */}
          <ZoomControl position="topright" />
          {BASEMAP_ENABLED && <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} referrerPolicy="strict-origin" />}
          {limits && <BoundaryLayer boundaries={boundaries} paint={paint} tooltips={tooltips} selected={selected} onSelect={setSelected} />}
        </MapContainer>
      </div>

      <aside className="nb-side" aria-label="Capas, consulta y ranking">
        {published && !preview && <fieldset className="nb-layers">
          <legend>Capas del mapa</legend>
          <label className="nb-switch"><input type="checkbox" role="switch" checked={limits} onChange={event => setLimits(event.target.checked)} /><span>Delimitación de barrios</span></label>
          <label className="nb-switch"><input type="checkbox" role="switch" checked={heat} onChange={event => setHeat(event.target.checked)} /><span>Calor por barrio (casos)</span></label>
        </fieldset>}

        <div className="nb-select">
          <label htmlFor={selectId}>Consultar un barrio</label>
          <select id={selectId} value={selected} onChange={event => setSelected(event.target.value)} aria-describedby={`${selectId}-detail`}>
            <option value="">Seleccioná un barrio</option>
            {names.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
          </select>
          <p id={`${selectId}-detail`} className="nb-detail" aria-live="polite">{selectedText}</p>
        </div>

        {!published && <p className="nb-neutral" role="status">{countsLoading ? 'Consultando casos por barrio…' : NOT_PUBLISHED_TEXT}</p>}

        <div className="nb-legend" role="group" aria-labelledby={legendId}>
          <strong id={legendId}>{published && heat ? 'Casos registrados por barrio' : 'Leyenda'}</strong>
          {legend.map(entry => <span key={entry.code}>
            <i className={`nb-swatch${entry.style.pattern === 'hatch' ? ' nb-swatch-hatch' : entry.style.pattern === 'dots' ? ' nb-swatch-dots' : ''}`}
              style={entry.style.pattern === 'none' ? { backgroundColor: entry.style.fill } : undefined} aria-hidden="true" />
            {entry.label}
          </span>)}
          <span><i className="nb-swatch nb-swatch-line" aria-hidden="true" />Límite de barrio (aproximado)</span>
        </div>

        {published && showRanking && <section className="nb-ranking" aria-labelledby={rankingId}>
          {fictitious && <p className="nb-fictitious-note" role="note"><strong>{FICTITIOUS_TEXT}</strong></p>}
          <h3 id={rankingId}>{RANKING_TITLE}</h3>
          <p className="nb-muted">{periodLabel(period)} · {RANKING_SUBTITLE}</p>
          {ranking.length === 0
            ? <p>Ningún barrio tiene casos registrados en este período.</p>
            : <div id={rankingListId} className="nb-ranking-list">
              {rankedEntries.length > 0 && <ol>
                {rankedEntries.map(entry => <li key={entry.code}>
                  <span className="nb-rank-name"><span className="nb-rank-pos">{entry.rank}.</span> {entry.name}</span>
                  <span className="nb-rank-class">{entry.label}</span>
                  <span className="nb-bar" aria-hidden="true"><span style={{ width: `${entry.share}%` }} /></span>
                </li>)}
              </ol>}
              {belowEntries.length > 0 && <ul className="nb-rank-below" aria-label={`Barrios con ${belowLabel.toLowerCase()} casos`}>
                {belowEntries.map(entry => <li key={entry.code}>
                  <span className="nb-rank-name">{entry.name}</span>
                  <span className="nb-rank-class">{entry.label}</span>
                </li>)}
              </ul>}
            </div>}
          {hasBelowThreshold(counts.items) && <p className="nb-muted">Los barrios con {belowLabel.toLowerCase()} casos van al final, por orden alfabético.</p>}
          {withCases > RANKING_LIMIT && <button type="button" className="nb-ranking-toggle" aria-expanded={rankingOpen} aria-controls={rankingListId}
            onClick={() => setRankingOpen(open => !open)}>{rankingOpen ? 'Ver menos' : 'Ver ranking completo'}</button>}
          {withCases > 0 && <p className="nb-muted">Mostrando {ranking.length} de {withCases} barrios con casos registrados.</p>}
          <p className="nb-note">{RANKING_NOTE}</p>
        </section>}
      </aside>
    </div>

    {published && <div className="nb-table-block">
      <button type="button" className="nb-table-toggle" aria-expanded={tableOpen} aria-controls={tableId} onClick={() => setTableOpen(open => !open)}>Ver como tabla</button>
      <div id={tableId} className="nb-table-scroll" hidden={!tableOpen} tabIndex={tableOpen ? 0 : undefined} role={tableOpen ? 'region' : undefined} aria-label={tableOpen ? 'Tabla de casos registrados por barrio' : undefined}>
        <table className="nb-table">
          <caption>Casos registrados por barrio · {periodLabel(period)}</caption>
          <thead><tr><th scope="col">Barrio</th><th scope="col">Casos registrados</th></tr></thead>
          <tbody>{tableRows(counts.items, classes, review).map(row => <tr key={row.code}>
            <th scope="row">{row.name}{row.review && <small className="nb-review"> · {REVIEW_NOTE}</small>}</th><td>{row.label}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>}
  </section>
}
