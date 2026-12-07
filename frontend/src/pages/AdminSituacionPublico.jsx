import { useCallback, useEffect, useId, useState } from 'react'
import AdminLayout from '../components/AdminLayout'
import AdminLoginForm from '../components/AdminLoginForm'
import { Badge, Card, Notice, ScreenHeader, UiButton } from '../components/AdminUI'
import { NeighborhoodMap } from '../components/NeighborhoodMap'
import { useLoad } from '../components/useLoad'
import { endSession, readSession, sessionExpired } from '../services/adminSession.mjs'
import { apiRequest } from '../services/citizenReports'
import { blockOptions, blockQuery, loadBoundaries } from '../services/publicNeighborhoods.mjs'
import { createSituationApi, isSessionError } from '../services/situation.mjs'
import './AdminSituacionPublico.css'

// Administración · Situación actual, pantalla D3 «Así lo verá el público». Sólo lectura: la vista previa usa
// /api/v1/admin/situation/public-preview y nunca publica. El botón «Publicar» queda deshabilitado.
const api = createSituationApi(apiRequest)
const EXPIRED = 'La sesión venció. Ingresá nuevamente.'
const REVOKED = 'La sesión venció, fue revocada o ya no tiene permisos. Ingresá nuevamente.'
// Pendiente que la API no informa: el SPEC §13 lo deja abierto con el área de comunicación.
const EXTRA_PENDING = 'Redacción no estigmatizante del ranking revisada con el área de comunicación.'
const FLAG_TEXT = {
  off: 'Apagado en este entorno: la ruta pública responde 404 y la ciudadanía no ve la capa.',
  fixture: 'Activo con conteos ficticios de prueba en este entorno. Eso no equivale a publicar.',
}
const PREVIEW_CAPTION = 'Vista previa interna: así se vería la capa si se publicara. Todavía no está publicada.'

export default function AdminSituacionPublico() {
  const [token, setToken] = useState(() => { const stored = readSession(); return stored && !sessionExpired(stored) ? stored : '' })
  const [notice, setNotice] = useState(() => readSession() && !token ? EXPIRED : '')
  useEffect(() => { if (!token && readSession()) endSession() }, [token])
  const leave = useCallback(message => { endSession(); setToken(''); setNotice(message) }, [])
  if (!token) return <AdminLoginForm title="Así lo verá el público" description="Acceso restringido a personal autorizado. La vista previa es interna y no se publica desde aquí."
    notice={notice} onLogin={value => { setNotice(''); setToken(value) }}/>
  return <AdminLayout active="situacion" token={token} onLogout={() => leave('')} onExpire={() => leave(EXPIRED)}>
    <PublicPreviewScreen key={token} token={token} onSessionError={leave}/>
  </AdminLayout>
}

function PublicPreviewScreen({ token, onSessionError }) {
  const uid = useId()
  const [selectedKey, setSelectedKey] = useState('')
  const [showRanking, setShowRanking] = useState(true)
  // Sin parámetros, la API responde el último bloque cerrado; las opciones salen de él (bloques anteriores).
  const bootLoad = useCallback(signal => api.neighborhoodPreview(token, '', { signal }), [token])
  const boot = useLoad(bootLoad)
  const options = boot.data ? blockOptions(boot.data.period) : []
  const currentKey = selectedKey || options[0]?.key || ''
  const chosenQuery = selectedKey ? blockQuery(...selectedKey.split('-').map(Number)) : null
  const chosenLoad = useCallback(signal => api.neighborhoodPreview(token, chosenQuery, { signal }), [token, chosenQuery])
  const chosen = useLoad(chosenQuery ? chosenLoad : null)
  const boundariesLoad = useCallback(() => loadBoundaries(), [])
  const boundaries = useLoad(boundariesLoad)
  const preview = chosenQuery ? chosen : boot
  const data = preview.data

  const sessionFailed = [boot.error, chosen.error, boundaries.error].some(isSessionError)
  useEffect(() => { if (sessionFailed) onSessionError(REVOKED) }, [sessionFailed, onSessionError])

  const previewError = [boot.error, chosen.error].find(error => error && !isSessionError(error))
  const dudoso = boundaries.data?.features.filter(feature => feature.properties.review_status === 'dudoso').length ?? 0
  const pending = [...(data?.pending ?? []).map(item => item.label), EXTRA_PENDING]
  const unassigned = data?.unassigned_cases ?? 0
  const selectId = `${uid}-block`
  const rankingId = `${uid}-ranking`
  const publishId = `${uid}-publish`

  return <main className="admin-page admin-situacion-publico">
    <ScreenHeader className="publico-header" breadcrumb={[{ label: 'Operación' }, { label: 'Situación actual', to: '/admin/situacion' }, { label: 'Vista pública' }]}
      title="Así lo verá el público" subtitle="Vista previa del mapa público por barrio generado con los casos cargados en este módulo. Uso interno: esta pantalla no publica nada."
      aside={<UiButton to="/admin/situacion">Volver al mapa interno</UiButton>}/>

    {previewError && <Notice tone="danger" icon={null} role="alert" className="publico-error">
      <p>No pudimos cargar la vista previa: {previewError.message}</p>
      <UiButton onClick={() => { boot.reload(); chosen.reload() }}>Reintentar</UiButton>
    </Notice>}

    <div className="publico-layout">
      <Card as="section" className="publico-preview" title="Vista previa pública" titleId={`${uid}-preview`} level={2}>
        <p className="publico-muted">Exactamente lo que verá la ciudadanía: totales por barrio, sin puntos.</p>
        {preview.loading && !data && <p role="status" className="publico-muted">Cargando vista previa…</p>}
        {data && boundaries.data && <NeighborhoodMap boundaries={boundaries.data} counts={data} preview showRanking={showRanking} fictitious={data.fictitious} caption={PREVIEW_CAPTION}/>}
        {boundaries.error && !isSessionError(boundaries.error) && <Notice tone="danger" icon={null} role="alert"><p>No pudimos cargar la delimitación de barrios.</p></Notice>}
        {data && dudoso > 0 && <p className="publico-muted">{dudoso} barrios tienen un límite aproximado en revisión (review_status «dudoso»). En la vista pública llevan la nota «Límite aproximado en revisión».</p>}
      </Card>

      <aside className="publico-side" aria-label="Estado y publicación">
        <Card as="section" className="publico-status" title="Estado" titleId={`${uid}-status`} level={2}
          actions={<Badge tone="neutral">{data?.published ? 'Publicado' : 'No publicado'}</Badge>}>
          {data && <p className="publico-muted">{FLAG_TEXT[data.flag] ?? `Flag: ${data.flag}`}</p>}
        </Card>

        <Card as="section" className="publico-block" title="Bloque a publicar" titleId={`${uid}-block-title`} level={2}>
          <div className="publico-field">
            <label htmlFor={selectId}>Bloque a publicar</label>
            <select id={selectId} value={currentKey} disabled={options.length === 0} onChange={event => setSelectedKey(event.target.value)}>
              {options.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
            </select>
            <small className="publico-muted">Bloques fijos de 4 semanas.</small>
          </div>
        </Card>

        <Card as="section" className="publico-ranking-card" title="Ranking" titleId={`${uid}-ranking-title`} level={2}>
          <label className="publico-switch" htmlFor={rankingId}>
            <input id={rankingId} type="checkbox" role="switch" checked={showRanking} onChange={event => setShowRanking(event.target.checked)}/>
            <span>Mostrar ranking de barrios</span>
          </label>
          <small className="publico-muted">Sólo cambia esta vista previa; no cambia lo que se publica.</small>
        </Card>

        <Card as="section" className="publico-publish-card" title="Publicación" titleId={`${uid}-publish-title`} level={2}>
          <UiButton className="publico-publish" disabled aria-describedby={publishId}>Publicar en el mapa público</UiButton>
          <p id={publishId} className="publico-muted">Se habilita cuando estén resueltos los pendientes de abajo. Esta versión no implementa la publicación.</p>
        </Card>

        <Card as="section" className="publico-pending" title="Pendiente antes de publicar" titleId={`${uid}-pending-title`} level={2}>
          <ul className="publico-pending-list">
            {pending.map(label => <li key={label}>{label}</li>)}
          </ul>
        </Card>

        {data && <Card as="section" className="publico-unassigned" title="Casos del período" titleId={`${uid}-unassigned-title`} level={2}>
          <p>{unassigned === 0 ? 'Todos los casos del período tienen barrio asignado.' : `${unassigned} ${unassigned === 1 ? 'caso sin barrio no se incluye' : 'casos sin barrio no se incluyen'} en el mapa.`}</p>
        </Card>}
      </aside>
    </div>
  </main>
}
