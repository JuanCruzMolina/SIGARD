import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { NeighborhoodMap } from './NeighborhoodMap'
import {
  PERIOD_ERROR_TEXT, applyPeriodOutcome, latestOnly, loadBoundaries, loadNeighborhoodCounts, periodKey, publishedOptions, readMapParams,
  resolvePeriodChange, writeMapParams,
} from '../services/publicNeighborhoods.mjs'

// /mapa (casos por barrio). `intro` es el encabezado de la página: se muestra siempre, también mientras carga y si
// falla la delimitación. La delimitación es estática y siempre se intenta; los casos aparecen sólo si la API sirve un
// bloque publicado (SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on y una publicación). Sin API, con la publicación apagada o sin
// bloques publicados, queda sólo la delimitación.
// El selector «Período» lista los bloques publicados; cambiar de período no recarga la página, conserva el barrio
// elegido y deja visible el mapa anterior mientras carga. Sólo la última elección aplica su respuesta.
// Es la única que lee y escribe la dirección: /mapa?periodo=2026-3&barrio=<código> abre ese período y ese barrio, y cada
// elección reemplaza la dirección (sin recargar y sin sumar entradas al historial).
export default function PublicNeighborhoods({ intro }) {
  const periodId = `nb-period-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  const { search } = useLocation()
  const navigate = useNavigate()
  const [state, setState] = useState({ boundaries: null, boundaryError: false, status: 'loading', counts: null, pending: null, notice: '', failedKey: null })
  const [initial] = useState(() => readMapParams(search))
  const latest = useRef(latestOnly())
  // Última dirección y período, para los manejadores y efectos que escriben la dirección.
  const live = useRef({ search, currentKey: '' })
  const barrioRef = useRef(initial.barrio ?? '')
  // La dirección lleva el período desde que el enlace lo trae o el visitante lo cambia; con un enlace sin período no se toca.
  const periodInUrl = useRef(Boolean(initial.periodo))
  useEffect(() => {
    let active = true
    loadBoundaries()
      .then(boundaries => { if (active) setState(current => ({ ...current, boundaries })) })
      .catch(() => { if (active) setState(current => ({ ...current, boundaryError: true })) })
    const first = initial.periodo
    latest.current(() => (first ? resolvePeriodChange(first, query => loadNeighborhoodCounts({ query })) : loadNeighborhoodCounts()))
      .then(result => {
        if (!active || !result) return
        if (!first) setState(current => ({ ...current, status: result.status, counts: result.counts ?? null }))
        else if (result.kind === 'error') setState(current => ({ ...current, status: 'unavailable', counts: null }))
        else setState(current => applyPeriodOutcome(current, result, first))
      })
    return () => { active = false }
  }, [initial])

  const replaceAddress = useCallback((periodo, barrio) => {
    const next = writeMapParams(live.current.search, { periodo, barrio })
    if (next !== live.current.search) navigate({ search: next }, { replace: true })
  }, [navigate])

  const choose = useCallback(key => {
    periodInUrl.current = true
    setState(current => ({ ...current, pending: key, notice: '', failedKey: null }))
    latest.current(() => resolvePeriodChange(key, query => loadNeighborhoodCounts({ query })))
      .then(outcome => { if (outcome) setState(current => applyPeriodOutcome(current, outcome, key)) })
  }, [])

  const options = useMemo(() => publishedOptions(state.counts), [state.counts])
  const currentKey = state.counts ? periodKey(state.counts.period) : ''
  useEffect(() => { live.current = { search, currentKey } })
  // Con otro período (o uno de reemplazo si el del enlace ya no está publicado), la dirección lo sigue y conserva el barrio.
  useEffect(() => {
    if (currentKey && periodInUrl.current) replaceAddress(currentKey, barrioRef.current)
  }, [currentKey, replaceAddress])
  // Mientras carga el período, la dirección conserva el que ya traía.
  const onSelectedChange = useCallback(code => {
    barrioRef.current = code
    const periodo = live.current.currentKey || readMapParams(live.current.search).periodo
    if (periodo) periodInUrl.current = true
    replaceAddress(periodo, code)
  }, [replaceAddress])
  const shareUrl = useCallback(code => `${window.location.origin}/mapa${writeMapParams('', { periodo: currentKey, barrio: code })}`, [currentKey])

  if (state.boundaryError) return <>
    {intro}
    <div className="error-state" role="alert"><h2>No fue posible cargar la delimitación de barrios.</h2></div>
  </>

  const periodBlock = (options.length > 0 || state.notice) && <div className="nb-period">
    {options.length > 1
      ? <>
        <label htmlFor={periodId}>Período</label>
        <select id={periodId} value={state.pending ?? currentKey} onChange={event => choose(event.target.value)}>
          {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
        </select>
      </>
      : options.length === 1 && <p><span className="nb-period-label">Período:</span> {options[0].label}</p>}
    <p className="nb-period-status" role="status" aria-live="polite">{state.pending ? 'Cargando el período elegido…' : state.notice}</p>
    {state.failedKey && <div className="nb-period-error" role="alert">
      <span>{PERIOD_ERROR_TEXT}</span>
      <button type="button" onClick={() => choose(state.failedKey)}>Reintentar</button>
    </div>}
  </div>

  return <>
    <div className="nb-head">
      {intro}
      {periodBlock}
    </div>
    <NeighborhoodMap boundaries={state.boundaries} counts={state.counts} countsLoading={state.status === 'loading'}
      showRanking={Boolean(state.counts?.show_ranking)} fictitious={Boolean(state.counts?.fictitious)}
      initialSelected={initial.barrio ?? ''} onSelectedChange={onSelectedChange} shareUrl={shareUrl} />
  </>
}
