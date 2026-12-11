import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { NeighborhoodMap } from './NeighborhoodMap'
import {
  PERIOD_ERROR_TEXT, applyPeriodOutcome, latestOnly, loadBoundaries, loadNeighborhoodCounts, periodKey, publishedOptions, resolvePeriodChange,
} from '../services/publicNeighborhoods.mjs'

// /mapa (casos por barrio). `intro` es el encabezado de la página: se muestra siempre, también mientras carga y si
// falla la delimitación. La delimitación es estática y siempre se intenta; los casos aparecen sólo si la API sirve un
// bloque publicado (SIGARD_PUBLIC_NEIGHBORHOOD_COUNTS=on y una publicación). Sin API, con la publicación apagada o sin
// bloques publicados, queda sólo la delimitación.
// El selector «Período» lista los bloques publicados; cambiar de período no recarga la página, conserva el barrio
// elegido y deja visible el mapa anterior mientras carga. Sólo la última elección aplica su respuesta.
export default function PublicNeighborhoods({ intro }) {
  const periodId = `nb-period-${useId().replace(/[^A-Za-z0-9_-]/g, '')}`
  const [state, setState] = useState({ boundaries: null, boundaryError: false, status: 'loading', counts: null, pending: null, notice: '', failedKey: null })
  const latest = useRef(latestOnly())
  useEffect(() => {
    let active = true
    loadBoundaries()
      .then(boundaries => { if (active) setState(current => ({ ...current, boundaries })) })
      .catch(() => { if (active) setState(current => ({ ...current, boundaryError: true })) })
    latest.current(() => loadNeighborhoodCounts())
      .then(result => { if (active && result) setState(current => ({ ...current, status: result.status, counts: result.counts ?? null })) })
    return () => { active = false }
  }, [])

  const choose = useCallback(key => {
    setState(current => ({ ...current, pending: key, notice: '', failedKey: null }))
    latest.current(() => resolvePeriodChange(key, query => loadNeighborhoodCounts({ query })))
      .then(outcome => { if (outcome) setState(current => applyPeriodOutcome(current, outcome, key)) })
  }, [])

  const options = useMemo(() => publishedOptions(state.counts), [state.counts])
  const currentKey = state.counts ? periodKey(state.counts.period) : ''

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
      showRanking={Boolean(state.counts?.show_ranking)} fictitious={Boolean(state.counts?.fictitious)} />
  </>
}
