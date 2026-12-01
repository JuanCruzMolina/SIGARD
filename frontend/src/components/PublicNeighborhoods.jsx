import { useEffect, useState } from 'react'
import { NeighborhoodMap } from './NeighborhoodMap'
import { loadBoundaries, loadNeighborhoodCounts } from '../services/publicNeighborhoods.mjs'

// /mapa · capa «Barrios». La delimitación es estática y siempre se intenta; el calor y el ranking sólo aparecen
// si la API publica conteos (flag `fixture` en el entorno local). Sin API, o con el flag apagado, queda la delimitación.
export default function PublicNeighborhoods() {
  const [state, setState] = useState({ boundaries: null, boundaryError: false, status: 'loading', counts: null })
  useEffect(() => {
    let active = true
    loadBoundaries()
      .then(boundaries => { if (active) setState(current => ({ ...current, boundaries })) })
      .catch(() => { if (active) setState(current => ({ ...current, boundaryError: true })) })
    loadNeighborhoodCounts()
      .then(result => { if (active) setState(current => ({ ...current, status: result.status, counts: result.counts ?? null })) })
    return () => { active = false }
  }, [])
  if (state.boundaryError) return <div className="error-state" role="alert"><h2>No fue posible cargar la delimitación de barrios.</h2></div>
  // Con conteos ficticios (flag `fixture`), el aviso de ficticio va visible junto al aviso metodológico y al ranking.
  return <NeighborhoodMap boundaries={state.boundaries} counts={state.counts} countsLoading={state.status === 'loading'} fictitious={Boolean(state.counts?.fictitious)} />
}
