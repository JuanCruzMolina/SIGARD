import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { MapContainer, TileLayer, ZoomControl, useMap } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  BOUNDARY_ATTRIBUTION, FICTITIOUS_TEXT, MENOS_DEL_UMBRAL, NOT_PUBLISHED_TEXT, RANKING_LIMIT, RANKING_NOTE, RANKING_TITLE, REVIEW_NOTE, SIN_CASOS,
  BELOW_THRESHOLD_FILL, casesWithCount, classLabel, classStyle, displayName, itemCasesText, legendEntries,
  partialText, periodDates, periodLabel, rankingEntries, tableRows, tooltipHtml, updatedText,
} from '../services/publicNeighborhoods.mjs'
import NeighborhoodSearch from './NeighborhoodSearch'
import './NeighborhoodMap.css'

// Mapa por barrio: delimitación, color por clase («Menos de U» con puntos, «Sin casos» liso), tarjeta del barrio
// elegido, ranking por cantidad, notas y tabla accesible. Lo usan /mapa (PublicNeighborhoods) y la vista previa del
// admin, con la misma forma de datos. Sin `counts` (nada publicado, publicación apagada o API no disponible) muestra
// sólo la delimitación. Nunca muestra una cantidad de 1 a U−1 ni el total de la ciudad.
// Calle base: OpenStreetMap, igual que el resto de los mapas. VITE_SIGARD_BASEMAP=off la quita (pruebas).
const BASEMAP_ENABLED = import.meta.env.VITE_SIGARD_BASEMAP !== 'off'
const TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
const TILE_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
const CITY_CENTER = [-29.418, -66.856]
const CITY_ZOOM = 13
const BOUNDS_OPTIONS = { padding: [16, 16] }
const UNPUBLISHED = { fillColor: '#ffffff', fillOpacity: 0.7, color: '#5f7f7c', weight: 1, opacity: 1 }
const SELECTED = { color: '#082b2e', weight: 3.5, opacity: 1 }
const COLUMN_QUERY = '(max-width: 1023.98px)'
const COPIED_MS = 3000

const reducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)

// Estilo de un barrio con datos: «Sin casos» tenue y con borde claro; con casos, más opaco y con borde marrón.
function caseStyle(item, classes, dotsId) {
  const code = item?.class ?? SIN_CASOS
  const style = classStyle(code, classes)
  const fillColor = style.pattern === 'dots' ? `url(#${dotsId})` : style.fill
  if (code === SIN_CASOS) return { fillColor, fillOpacity: 0.85, color: '#a9bcb7', weight: 0.8, opacity: 1 }
  return { fillColor, fillOpacity: 0.94, color: '#6b4a2a', weight: 1, opacity: 1 }
}

function styleOf(code, paint, selected) {
  const base = paint[code] ?? UNPUBLISHED
  return code === selected ? { ...base, ...SELECTED } : base
}

// Polígonos de barrio. El layer se rehace al cambiar el color o la selección. El globo del barrio aparece sólo al pasar
// el cursor; el barrio elegido se lleva al frente para que su borde no quede tapado por los vecinos.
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
        // Con 296 polígonos sería una parada de Tab por barrio: el buscador «Buscá tu barrio» da el acceso por teclado.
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
    if (selected) layers.current.get(selected)?.bringToFront()
  }, [selected, paint])
  return null
}

// Acercamiento: al elegir un barrio, el mapa se ajusta a sus límites (máximo zoom 15); al limpiar, vuelve a la ciudad.
// Sin animación si el sistema pide movimiento reducido. La primera vista sin barrio la fija el MapContainer.
function FocusSelected({ boundaries, selected, cityBounds }) {
  const map = useMap()
  const hadSelection = useRef(false)
  const zooming = useRef(false)
  // Leaflet descarta un setView pedido en medio de una animación de zoom: se espera a que termine.
  useEffect(() => {
    const start = () => { zooming.current = true }
    const end = () => { zooming.current = false }
    map.on('zoomanim', start)
    map.on('zoomend', end)
    return () => { map.off('zoomanim', start); map.off('zoomend', end) }
  }, [map])
  useEffect(() => {
    const animate = !reducedMotion()
    let fit = null
    if (selected) {
      const feature = boundaries.features.find(item => item.properties.code === selected)
      const target = feature ? L.geoJSON(feature).getBounds() : null
      if (!target?.isValid()) return undefined
      hadSelection.current = true
      fit = () => map.fitBounds(target, { maxZoom: 15, padding: [24, 24], animate })
    } else if (hadSelection.current) {
      hadSelection.current = false
      if (cityBounds?.isValid()) fit = () => map.fitBounds(cityBounds, { ...BOUNDS_OPTIONS, animate })
    }
    if (!fit) return undefined
    if (!zooming.current) { fit(); return undefined }
    map.once('zoomend', fit)
    return () => { map.off('zoomend', fit) }
  }, [map, boundaries, selected, cityBounds])
  return null
}

// «Copiar enlace a este barrio»: copia con el portapapeles y lo confirma 3 s; si falla o no hay portapapeles, muestra
// la dirección en un campo de sólo lectura, ya seleccionada.
function CopyLink({ url }) {
  const [state, setState] = useState('idle')
  const field = useRef(null)
  useEffect(() => {
    if (state !== 'copied') return undefined
    const timer = setTimeout(() => setState('idle'), COPIED_MS)
    return () => clearTimeout(timer)
  }, [state])
  useEffect(() => { if (state === 'manual') field.current?.select() }, [state])
  async function copy() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('sin portapapeles')
      await navigator.clipboard.writeText(url)
      setState('copied')
    } catch {
      setState('manual')
    }
  }
  return <div className="nb-copy-block">
    <button type="button" className="nb-copy" onClick={copy}>
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1" /></svg>
      <span>{state === 'copied' ? 'Enlace copiado' : 'Copiar enlace a este barrio'}</span>
    </button>
    <span className="nb-sr" role="status">{state === 'copied' ? 'Enlace copiado' : ''}</span>
    {state === 'manual' && <label className="nb-copy-manual">Copiá este enlace
      <input ref={field} type="text" readOnly value={url} onFocus={event => event.target.select()} />
    </label>}
  </div>
}

// Tarjeta del barrio elegido: nombre, cantidad (o «Menos de U» / «Sin casos»), período y, si corresponde, la nota de
// revisión del límite. Sin publicaciones dice que todavía no hay un período publicado.
function NeighborhoodCard({ name, item, classes, period, published, review, shareUrl }) {
  return <div className="nb-card">
    <p className="nb-card-name">{name}</p>
    {!published
      ? <>
        <p className="nb-card-title">Sin datos publicados</p>
        <p className="nb-card-meta">Todavía no hay un período publicado.</p>
      </>
      : <>
        {item?.cases > 0
          ? <p className="nb-card-count"><strong>{item.cases}</strong> <span>{item.cases === 1 ? 'caso registrado' : 'casos registrados'}</span></p>
          : <p className="nb-card-title">{item ? itemCasesText(item, classes) : ''}</p>}
        <p className="nb-card-meta">{periodLabel(period)}{partialText(period) ? ' · datos parciales' : ''}</p>
        {review && <p className="nb-card-review">{REVIEW_NOTE}</p>}
      </>}
    {shareUrl && <CopyLink key={shareUrl} url={shareUrl} />}
  </div>
}

// `initialSelected` (código) abre con un barrio elegido si existe en la delimitación; `onSelectedChange(código | '')` avisa
// cada elección o limpieza; `shareUrl(código)` da la dirección del botón «Copiar enlace» (sin ella, no hay botón).
export function NeighborhoodMap({ boundaries, counts, countsLoading = false, preview = false, showRanking = true, fictitious = false, caption, initialSelected = '', onSelectedChange, shareUrl }) {
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '')
  const dotsId = `nb-dots-${uid}`
  const tableId = `nb-table-${uid}`
  const cardId = `nb-card-${uid}`
  const rankingId = `nb-ranking-${uid}`
  const rankingListId = `nb-ranking-list-${uid}`
  const legendId = `nb-legend-${uid}`
  const notesId = `nb-notes-${uid}`
  const emptyId = `nb-empty-${uid}`
  const [selected, setSelected] = useState(initialSelected || '')
  const cardRef = useRef(null)
  const notify = useRef(onSelectedChange)
  useEffect(() => { notify.current = onSelectedChange })
  // Elegir desde el buscador, el ranking o el mapa hace siempre lo mismo.
  const select = useCallback(code => {
    setSelected(code)
    notify.current?.(code)
  }, [])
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
  // Un código que no está en la delimitación (por ejemplo, de un enlace viejo) se descarta.
  const known = !selected || names.some(({ code }) => code === selected)
  useEffect(() => {
    if (boundaries && !known) notify.current?.('')
  }, [boundaries, known])
  const paint = useMemo(() => Object.fromEntries(names.map(({ code }) => [code, published ? caseStyle(itemByCode.get(code), classes, dotsId) : UNPUBLISHED])), [names, itemByCode, classes, published, dotsId])

  if (!boundaries) return <div className={`nb-loading${preview ? ' nb-loading-preview' : ''}`} role="status">Cargando delimitación de barrios…</div>

  const withCases = published ? casesWithCount(counts.items) : 0
  const ranking = published && showRanking ? rankingEntries(counts.items, classes, rankingOpen ? Infinity : RANKING_LIMIT) : []
  const rankedEntries = ranking.filter(entry => entry.rank !== null)
  const belowEntries = ranking.filter(entry => entry.rank === null)
  const belowLabel = classLabel(classes, MENOS_DEL_UMBRAL)
  const below = published ? classes.find(item => item.code === MENOS_DEL_UMBRAL) : undefined
  const partial = published ? partialText(period) : ''
  const legend = published ? legendEntries(classes) : []
  const selectedName = displayName(names.find(({ code }) => code === selected)?.name ?? '')
  const selectedItem = published ? itemByCode.get(selected) : undefined
  // Con panel debajo (ranking o aviso), la tarjeta y ese panel forman una sola tarjeta en escritorio.
  const joined = !published || showRanking
  // Niveles de título: en /mapa, h2 bajo el h1 de la página; en la vista previa del admin, un nivel más abajo.
  const Title = preview ? 'h3' : 'h2'
  const Sub = preview ? 'h4' : 'h3'
  const rowProps = code => (code === selected ? { className: 'nb-rank-row is-selected', 'aria-current': 'true' } : { className: 'nb-rank-row' })
  // En una columna, la tarjeta queda arriba del mapa: si elegir desde el ranking la deja fuera de vista, se desplaza a ella.
  function chooseFromRanking(code) {
    select(code)
    if (!window.matchMedia?.(COLUMN_QUERY).matches) return
    requestAnimationFrame(() => {
      const card = cardRef.current
      if (!card) return
      const box = card.getBoundingClientRect()
      if (box.top < 0 || box.bottom > window.innerHeight) card.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
    })
  }
  const share = known && selected && shareUrl ? shareUrl(selected) : null

  return <section className={`nb${preview ? ' nb-preview' : ''}${published ? '' : ' nb-unpublished'}`} aria-label={published ? 'Casos registrados por barrio' : 'Delimitación de barrios'}>
    <svg className="nb-patterns" width="0" height="0" aria-hidden="true" focusable="false">
      <defs>
        <pattern id={dotsId} patternUnits="userSpaceOnUse" width="6" height="6">
          <rect width="6" height="6" fill={BELOW_THRESHOLD_FILL} /><circle cx="3" cy="3" r="1.3" fill="#7a6326" />
        </pattern>
      </defs>
    </svg>

    {published && <div className="nb-meta">
      <span className="nb-meta-period">{periodDates(period)}</span>
      <span>Actualizado el {updatedText(counts.updated_at)}</span>
      {partial && <span className="nb-partial">{partial}<span className="nb-sr">. El período no estaba completo a esa fecha.</span></span>}
      {fictitious && <span className="nb-fictitious" role="note">{FICTITIOUS_TEXT}</span>}
      {caption && <span className="nb-caption">{caption}</span>}
    </div>}

    <div className="nb-layout">
      {!published && (countsLoading
        ? <p className="nb-empty nb-empty-loading" role="status">Consultando casos por barrio…</p>
        : <section className="nb-empty" aria-labelledby={emptyId}>
          <div className="nb-empty-box">
            <Title id={emptyId} className="nb-title">{NOT_PUBLISHED_TEXT}</Title>
            <p>Cuando el equipo de salud publique un período, acá vas a ver los casos por barrio. Mientras tanto podés buscar tu barrio en el mapa.</p>
            <Link className="nb-empty-link" to="/prevencion">Ver ayuda y reportes</Link>
          </div>
        </section>)}

      <div className={`nb-top${joined ? ' nb-top-joined' : ''}${published ? '' : ' nb-top-empty'}`}>
        <NeighborhoodSearch names={names} itemByCode={itemByCode} classes={classes} published={published} selected={known ? selected : ''}
          selectedName={selectedName} onSelect={select} onClear={() => select('')} describedBy={cardId} />
        <div id={cardId} ref={cardRef} className="nb-card-zone" aria-live="polite">
          {selected && known && <NeighborhoodCard name={selectedName} item={selectedItem} classes={classes} period={period} published={published} review={review.has(selected)} shareUrl={share} />}
        </div>
      </div>

      <div className="nb-map-frame">
        <MapContainer {...(bounds?.isValid() ? { bounds, boundsOptions: BOUNDS_OPTIONS } : { center: CITY_CENTER, zoom: CITY_ZOOM })} zoomSnap={0.25} zoomControl={false} scrollWheelZoom={false} className="nb-map" aria-label={published ? 'Mapa de casos registrados por barrio' : 'Mapa de delimitación de barrios'}>
          {/* Controles arriba a la derecha: la leyenda va arriba a la izquierda, en escritorio. */}
          <ZoomControl position="topright" />
          {BASEMAP_ENABLED && <TileLayer url={TILE_URL} attribution={TILE_ATTRIBUTION} referrerPolicy="strict-origin" />}
          <FocusSelected boundaries={boundaries} selected={known ? selected : ''} cityBounds={bounds} />
          <BoundaryLayer boundaries={boundaries} paint={paint} tooltips={tooltips} selected={selected} onSelect={select} />
        </MapContainer>
        {legend.length > 0 && <div className="nb-legend" role="group" aria-labelledby={legendId}>
          <strong id={legendId} className="nb-legend-title">Casos registrados</strong>
          {legend.map(entry => <span key={entry.code} className="nb-legend-item">
            <i className={`nb-swatch${entry.style.pattern === 'dots' ? ' nb-swatch-dots' : ''}`}
              style={entry.style.pattern === 'dots' ? undefined : { backgroundColor: entry.style.fill }} aria-hidden="true" />
            {entry.label}
          </span>)}
        </div>}
      </div>

      {published && showRanking && <section className="nb-ranking" aria-labelledby={rankingId}>
        <div className="nb-ranking-head">
          <Title id={rankingId} className="nb-title">{RANKING_TITLE}</Title>
          <p className="nb-muted">{withCases} de {names.length} barrios tienen casos registrados</p>
        </div>
        {ranking.length === 0
          ? <p className="nb-muted">Ningún barrio tiene casos registrados en este período.</p>
          : <div id={rankingListId} className="nb-ranking-list" role="region" aria-label="Barrios con casos registrados" tabIndex={0}>
            {rankedEntries.length > 0 && <ol>
              {rankedEntries.map(entry => <li key={entry.code}>
                <button type="button" {...rowProps(entry.code)} onClick={() => chooseFromRanking(entry.code)}>
                  <span className="nb-rank-pos">{entry.rank}</span>
                  <span className="nb-rank-name">{entry.name}</span>
                  <span className="nb-rank-num">{entry.cases}<span className="nb-sr">{entry.cases === 1 ? ' caso' : ' casos'}</span></span>
                  <span className="nb-bar" aria-hidden="true"><span style={{ width: `${entry.share}%`, background: entry.fill }} /></span>
                </button>
              </li>)}
            </ol>}
            {belowEntries.length > 0 && <ul className="nb-rank-below" aria-label={`Barrios con ${belowLabel.toLowerCase()} casos`}>
              {belowEntries.map(entry => <li key={entry.code}>
                <button type="button" {...rowProps(entry.code)} onClick={() => chooseFromRanking(entry.code)}>
                  <span className="nb-rank-name">{entry.name}</span>
                  <span className="nb-rank-class">{entry.label}</span>
                </button>
              </li>)}
            </ul>}
          </div>}
        <div className="nb-ranking-foot">
          {belowEntries.length > 0 && <p className="nb-muted">Los barrios con {belowLabel.toLowerCase()} casos van al final, por orden alfabético.</p>}
          {withCases > RANKING_LIMIT && <button type="button" className="nb-ranking-toggle" aria-expanded={rankingOpen} aria-controls={rankingListId}
            onClick={() => setRankingOpen(open => !open)}>{rankingOpen ? 'Ver menos' : 'Ver ranking completo'}</button>}
        </div>
      </section>}
    </div>

    {published && <section className="nb-notes" aria-labelledby={notesId}>
      <div className="nb-notes-head">
        <Title id={notesId} className="nb-title">Sobre estos datos</Title>
        <button type="button" className="nb-table-toggle" aria-expanded={tableOpen} aria-controls={tableId} onClick={() => setTableOpen(open => !open)}>Ver como tabla</button>
      </div>
      <div className="nb-notes-grid">
        <div>
          <Sub className="nb-sub">Qué muestra</Sub>
          <p>Casos registrados por el equipo de salud, según el barrio asignado a cada caso.{below && ` De ${below.min} a ${below.max} casos se muestra «${below.label}».`}</p>
        </div>
        <div>
          <Sub className="nb-sub">Cómo leerlo</Sub>
          <p>{RANKING_NOTE}</p>
        </div>
        <div>
          <Sub className="nb-sub">Límites de barrio</Sub>
          <p>Son aproximados (DGEyC 2025).{review.size > 0 && ' Algunos están en revisión.'}</p>
        </div>
      </div>
      <div className="nb-table-block">
        <div id={tableId} className="nb-table-scroll" hidden={!tableOpen} tabIndex={tableOpen ? 0 : undefined} role={tableOpen ? 'region' : undefined} aria-label={tableOpen ? 'Tabla de casos registrados por barrio' : undefined}>
          <table className="nb-table">
            <caption>Casos registrados por barrio · {periodLabel(period)}</caption>
            <thead><tr><th scope="col">Barrio</th><th scope="col">Casos registrados</th></tr></thead>
            <tbody>{tableRows(counts.items, classes, review).map(row => <tr key={row.code}>
              <th scope="row">{row.name}{row.review && <small className="nb-review"> · {REVIEW_NOTE}</small>}</th><td>{row.label}</td>
            </tr>)}</tbody>
          </table>
        </div>
      </div>
    </section>}
  </section>
}
