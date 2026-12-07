import { useEffect, useState } from 'react'

// Una carga asociada a su función: el resultado sólo cuenta si pertenece a la carga actual, así un
// resultado viejo nunca pisa datos nuevos. `load` null significa «no hay nada que pedir».
// Compartido por las pantallas de Situación actual (mapa y carga de casos).
export function useLoad(load) {
  const [result, setResult] = useState({ owner: null, data: null, error: null })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!load) return undefined
    const controller = new AbortController()
    load(controller.signal)
      .then(data => { if (!controller.signal.aborted) setResult({ owner: load, data, error: null }) })
      .catch(error => { if (!controller.signal.aborted) setResult({ owner: load, data: null, error }) })
    return () => controller.abort()
  }, [load, attempt])
  const current = Boolean(load) && result.owner === load
  return {
    data: current ? result.data : null,
    error: current ? result.error : null,
    loading: Boolean(load) && !current,
    reload: () => setAttempt(value => value + 1),
  }
}
