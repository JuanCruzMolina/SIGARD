import { useCallback, useEffect, useId, useRef, useState } from 'react'
import AdminLayout from '../components/AdminLayout'
import AdminLoginForm from '../components/AdminLoginForm'
import { Badge, Card, Notice, ScreenHeader, UiButton, UiTable } from '../components/AdminUI'
import { NeighborhoodMap } from '../components/NeighborhoodMap'
import { useLoad } from '../components/useLoad'
import { endSession, readSession, sessionExpired } from '../services/adminSession.mjs'
import { apiRequest } from '../services/citizenReports'
import { blockQuery, loadBoundaries, periodLabel } from '../services/publicNeighborhoods.mjs'
import {
  blockKey, casesText, createSituationApi, initialBlockKey, isSessionError, publicationBlockLabel, publicationState, replaceBlock,
} from '../services/situation.mjs'
import './AdminSituacionPublico.css'

// Administración · Situación actual, «Así lo verá el público». El admin elige un bloque de 4 SE, ve la vista previa
// con el mismo componente de /mapa y lo publica, actualiza o despublica (/api/v1/admin/situation/publications).
// Las cantidades exactas por debajo del umbral sólo aparecen en la tarjeta «Sólo para el equipo».
const api = createSituationApi(apiRequest)
const EXPIRED = 'La sesión venció. Ingresá nuevamente.'
const REVOKED = 'La sesión venció, fue revocada o ya no tiene permisos. Ingresá nuevamente.'
const DISABLED_TEXT = 'La publicación está desactivada en este entorno'
const PREVIEW_CAPTION = 'Vista previa: así se verá este bloque en el mapa público al publicarlo o actualizarlo.'
const PUBLIC_MAP = '/mapa'

export default function AdminSituacionPublico() {
  const [token, setToken] = useState(() => { const stored = readSession(); return stored && !sessionExpired(stored) ? stored : '' })
  const [notice, setNotice] = useState(() => readSession() && !token ? EXPIRED : '')
  useEffect(() => { if (!token && readSession()) endSession() }, [token])
  const leave = useCallback(message => { endSession(); setToken(''); setNotice(message) }, [])
  if (!token) return <AdminLoginForm title="Así lo verá el público" description="Acceso restringido a personal autorizado."
    notice={notice} onLogin={value => { setNotice(''); setToken(value) }}/>
  return <AdminLayout active="situacion" token={token} onLogout={() => leave('')} onExpire={() => leave(EXPIRED)}>
    <PublicPreviewScreen key={token} token={token} onSessionError={leave}/>
  </AdminLayout>
}

function PublicPreviewScreen({ token, onSessionError }) {
  const uid = useId()
  const listLoad = useCallback(signal => api.publications(token, { signal }), [token])
  const list = useLoad(listLoad)
  // Filas reemplazadas con la respuesta de cada acción; null = las de la última lectura de la lista.
  const [rows, setRows] = useState(null)
  const blocks = rows ?? list.data?.blocks ?? null
  const enabled = Boolean(list.data?.enabled)
  const [selectedKey, setSelectedKey] = useState('')
  const currentKey = blocks?.some(row => blockKey(row) === selectedKey) ? selectedKey : initialBlockKey(blocks ?? [])
  const row = blocks?.find(item => blockKey(item) === currentKey) ?? null
  // Interruptor del ranking: la elección vale para el bloque en que se hizo; al cambiar de bloque toma el valor de ese bloque.
  const [rankingChoice, setRankingChoice] = useState({ key: '', value: true })
  const showRanking = rankingChoice.key === currentKey ? rankingChoice.value : row?.publication?.show_ranking ?? true

  const previewLoad = useCallback(signal => {
    const [epiYear, block] = currentKey.split('-').map(Number)
    return api.neighborhoodPreview(token, blockQuery(epiYear, block), { signal })
  }, [token, currentKey])
  const preview = useLoad(currentKey ? previewLoad : null)
  const boundariesLoad = useCallback(() => loadBoundaries(), [])
  const boundaries = useLoad(boundariesLoad)
  const data = preview.data

  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState('')
  const [failure, setFailure] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const questionRef = useRef(null)
  const withdrawRef = useRef(null)
  const selectRef = useRef(null)
  const focusAfter = useRef(null)
  useEffect(() => { if (confirming) questionRef.current?.focus() }, [confirming])
  useEffect(() => { if (!busy && focusAfter.current) { focusAfter.current.current?.focus(); focusAfter.current = null } }, [busy])

  const sessionFailed = [list.error, preview.error, boundaries.error].some(isSessionError)
  useEffect(() => { if (sessionFailed) onSessionError(REVOKED) }, [sessionFailed, onSessionError])

  const label = row ? periodLabel(row) : ''
  const state = publicationState(row, showRanking)
  const published = Boolean(row?.publication)

  const chooseBlock = key => { setSelectedKey(key); setConfirming(false); setFailure(null); setResult('') }
  const cancelWithdraw = () => { setConfirming(false); withdrawRef.current?.focus() }

  async function run(kind) {
    if (!row) return
    setBusy(true); setFailure(null); setResult(''); setConfirming(false)
    try {
      const updated = kind === 'withdraw'
        ? await api.withdrawBlock(token, row.epi_year, row.block)
        : await api.publishBlock(token, { epi_year: row.epi_year, block: row.block, show_ranking: showRanking })
      setRows(replaceBlock(blocks, updated))
      setRankingChoice({ key: '', value: true })
      preview.reload()
      setResult(kind === 'withdraw' ? `${label} se quitó del mapa público.`
        : kind === 'update' ? `Se actualizó la publicación de ${label}.` : `${label} se publicó en el mapa público.`)
      // El botón «Despublicar» desaparece: el foco pasa al selector cuando vuelve a estar habilitado.
      if (kind === 'withdraw') focusAfter.current = selectRef
    } catch (error) {
      if (isSessionError(error)) { onSessionError(REVOKED); return }
      if (kind === 'withdraw' && error.status === 404) {
        // Ya no estaba publicado (otra sesión lo quitó): se vuelve a pedir la lista.
        setRows(null); list.reload(); preview.reload()
        setResult(`${label} ya no estaba publicado. Se actualizó la lista de bloques.`)
        return
      }
      setFailure({ kind, message: error.message || 'Error desconocido' })
    } finally {
      setBusy(false)
    }
  }

  const loadError = [list.error, preview.error].find(error => error && !isSessionError(error))
  const dudoso = boundaries.data?.features.filter(feature => feature.properties.review_status === 'dudoso').length ?? 0
  const selectId = `${uid}-block`
  const rankingId = `${uid}-ranking`
  const rankingHelpId = `${uid}-ranking-help`
  const publishHelpId = `${uid}-publish-help`
  const confirmId = `${uid}-confirm`
  const questionId = `${uid}-confirm-question`
  const publishKind = published ? 'update' : 'publish'
  const publishVariant = !published || state.changes ? 'primary' : 'secondary'

  return <main className="admin-page admin-situacion-publico">
    <ScreenHeader className="publico-header" breadcrumb={[{ label: 'Operación' }, { label: 'Situación actual', to: '/admin/situacion' }, { label: 'Vista pública' }]}
      title="Así lo verá el público" subtitle="Elegí un bloque de 4 semanas, revisá la vista previa y publicalo en el mapa público por barrio."
      aside={<UiButton to="/admin/situacion">Volver al mapa interno</UiButton>}/>

    {list.data && !enabled && <Notice tone="warn" icon={null} className="publico-disabled"><p><strong>{DISABLED_TEXT}</strong>. La vista previa y «Despublicar» siguen disponibles.</p></Notice>}

    {loadError && <Notice tone="danger" icon={null} role="alert" className="publico-error">
      <p>No pudimos cargar {list.error ? 'los bloques' : 'la vista previa'}: {loadError.message}</p>
      <UiButton onClick={() => (list.error ? list.reload() : preview.reload())}>Reintentar</UiButton>
    </Notice>}

    {list.loading && !blocks && <p role="status" className="publico-muted">Cargando bloques…</p>}
    {blocks && blocks.length === 0 && <Notice tone="info" icon={null} className="publico-empty">
      <p>Todavía no hay bloques para publicar: no hay casos cargados y hoy no hay un bloque en curso en el calendario validado.</p>
    </Notice>}

    {row && <div className="publico-layout">
      <Card as="section" className="publico-preview" title="Vista previa pública" titleId={`${uid}-preview`} level={2}>
        <p className="publico-muted">Lo mismo que verá la ciudadanía en /mapa: cantidades por barrio desde el umbral, sin puntos ni domicilios.</p>
        {preview.loading && !data && <p role="status" className="publico-muted">Cargando vista previa…</p>}
        {data && boundaries.data && <NeighborhoodMap boundaries={boundaries.data} counts={data} preview showRanking={showRanking} fictitious={data.fictitious} caption={PREVIEW_CAPTION}/>}
        {boundaries.error && !isSessionError(boundaries.error) && <Notice tone="danger" icon={null} role="alert"><p>No pudimos cargar la delimitación de barrios.</p></Notice>}
        {data && dudoso > 0 && <p className="publico-muted">{dudoso} barrios tienen un límite aproximado en revisión (review_status «dudoso»). En la vista pública llevan la nota «Límite aproximado en revisión».</p>}
      </Card>

      <aside className="publico-side" aria-label="Bloque y publicación">
        <Card as="section" className="publico-block" title="Bloque a publicar" titleId={`${uid}-block-title`} level={2}>
          <div className="publico-field">
            <label htmlFor={selectId}>Bloque a publicar</label>
            <select id={selectId} ref={selectRef} value={currentKey} disabled={busy} onChange={event => chooseBlock(event.target.value)}>
              {blocks.map(item => <option key={blockKey(item)} value={blockKey(item)}>{publicationBlockLabel(item)}</option>)}
            </select>
            <small className="publico-muted">Bloques fijos de 4 semanas epidemiológicas, del más reciente al más antiguo.</small>
          </div>
        </Card>

        <Card as="section" className="publico-status" title="Publicación" titleId={`${uid}-status`} level={2}
          actions={<Badge tone={state.tone}>{state.label}</Badge>}>
          <label className="publico-switch" htmlFor={rankingId}>
            <input id={rankingId} type="checkbox" role="switch" checked={showRanking} disabled={busy} aria-describedby={rankingHelpId}
              onChange={event => setRankingChoice({ key: currentKey, value: event.target.checked })}/>
            <span>Mostrar ranking de barrios</span>
          </label>
          <small id={rankingHelpId} className="publico-muted">Cambia la vista previa al instante; en el mapa público se aplica al publicar o actualizar.</small>

          <div className="publico-actions">
            <UiButton variant={publishVariant} className="publico-publish" disabled={busy || !enabled} aria-describedby={publishHelpId} onClick={() => run(publishKind)}>
              {published ? 'Actualizar publicación' : 'Publicar en el mapa público'}
            </UiButton>
            {published && <UiButton ref={withdrawRef} className="publico-withdraw" disabled={busy} aria-expanded={confirming}
              aria-controls={confirming ? confirmId : undefined} onClick={() => setConfirming(true)}>Despublicar</UiButton>}
          </div>
          <p id={publishHelpId} className="publico-muted">{!enabled ? `${DISABLED_TEXT}.`
            : published ? 'Actualizar reemplaza la foto publicada con los casos de hoy y la elección del ranking.'
              : 'Publicar guarda una foto de este bloque con los casos de hoy. Si después cambian, el mapa público no cambia hasta que actualices la publicación.'}</p>

          {confirming && <div id={confirmId} className="publico-confirm" role="group" aria-labelledby={questionId}>
            <p id={questionId} ref={questionRef} tabIndex={-1}>¿Quitar {label} del mapa público?</p>
            <div className="publico-actions">
              <UiButton variant="danger" disabled={busy} onClick={() => run('withdraw')}>Sí, despublicar</UiButton>
              <UiButton disabled={busy} onClick={cancelWithdraw}>Cancelar</UiButton>
            </div>
          </div>}

          {published && enabled && <UiButton to={`${PUBLIC_MAP}?periodo=${currentKey}`} className="publico-link">Ver en el mapa público</UiButton>}

          {failure && <Notice tone="danger" icon={null} role="alert" className="publico-error">
            <p>No se pudo {failure.kind === 'withdraw' ? 'despublicar' : failure.kind === 'update' ? 'actualizar la publicación' : 'publicar'}: {failure.message}</p>
            <UiButton disabled={busy} onClick={() => run(failure.kind)}>Reintentar</UiButton>
          </Notice>}
          <p role="status" className="publico-result">{busy ? 'Enviando…' : result}</p>
        </Card>

        {data && <Card as="section" className="publico-team" title="Sólo para el equipo" titleId={`${uid}-team-title`} level={2}>
          <p className="publico-muted">Estos números exactos no se publican: el mapa público muestra «{data.classes?.find(item => item.code === 'menos_del_umbral')?.label ?? 'Menos del umbral'}» por debajo del umbral.</p>
          <p className="publico-totals">Total con barrio: <strong>{casesText(data.total_cases)}</strong>. Sin barrio (no se incluyen en el mapa): <strong>{casesText(data.unassigned_cases)}</strong>.</p>
          {data.internal_counts.length > 0
            ? <UiTable className="publico-team-table" caption={`Barrios con casos en ${label}`}>
              <thead><tr><th scope="col">Barrio</th><th scope="col">Casos</th></tr></thead>
              <tbody>{data.internal_counts.map(item => <tr key={item.code}><th scope="row">{item.name}</th><td>{item.cases}</td></tr>)}</tbody>
            </UiTable>
            : <p className="publico-muted">Ningún barrio tiene casos en este bloque.</p>}
        </Card>}
      </aside>
    </div>}
  </main>
}
