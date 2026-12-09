import { useCallback, useEffect, useId, useRef, useState } from 'react'
import AdminLayout, { Icon } from '../components/AdminLayout'
import AdminLoginForm from '../components/AdminLoginForm'
import { Badge, Card, Notice, ScreenHeader, UiButton, UiTable } from '../components/AdminUI'
import ImportDeleteDialog from '../components/ImportDeleteDialog'
import { useLoad } from '../components/useLoad'
import { endSession, readSession, sessionExpired } from '../services/adminSession.mjs'
import { apiDownload, apiRequest, apiUpload } from '../services/citizenReports'
import {
  batchBadgeLabel, batchTone, coordsText, createSituationApi, epiWeekNumber, errorsFileName, FIS_NOTE, fileMetaText, filterRows,
  formatArgentinaDateTime, formatDate, ignoredLabels, ignoredText, importButtonLabel, importCounts, importMapPath, importProblem,
  IMPORT_TABS, isSessionError, mappingChoice, mappingPatch, mappingStatus, referenceDateOf, ROW_STATUS_LABELS, rowsCaption,
  saveBlob, sampleRowsText, sheetOptions, TEMPLATE_FILE_NAME, tabCount, unusedLabels, validateImportFile, withdrawalDoneText,
} from '../services/situation.mjs'
import './AdminSituacion.css'
import './AdminSituacionExcel.css'

// Administración · Situación actual, importación de Excel SISA (Iteración C, pantallas C1–C5).
// Sólo consume /api/v1/admin/situation. El archivo se sube tal cual (multipart): el navegador no lo lee ni lo guarda,
// y ninguna respuesta trae valores de columnas de identidad.
const api = createSituationApi(apiRequest, { upload: apiUpload, download: apiDownload })
const EXPIRED = 'La sesión venció. Ingresá nuevamente.'
const REVOKED = 'La sesión venció, fue revocada o ya no tiene permisos. Ingresá nuevamente.'
const STEPS = ['Subir archivo', 'Revisar columnas y filas', 'Confirmar importación']
const STEP_NUMBER = { upload: 1, review: 2, importing: 3, done: 4 }
const IDENTITY_STEP_ONE = ['apellido', 'nombre', 'dni', 'telefono', 'fecha de nacimiento']
const USED_COLUMNS = [
  { label: 'Coordenadas: latitud y longitud, en columnas separadas o en una columna «lat, lng»', required: true },
  { label: 'Domicilio: calle y número, o dirección normalizada', required: true },
  { label: 'Fecha de inicio de síntomas (FIS) o fecha de toma de muestra', required: true, badge: 'FIS o toma de muestra' },
  { label: 'Semana Epi FIS (opcional)', required: false },
  { label: 'Clasificación del caso (opcional)', required: false },
]
const CHECK = 'M5 12l5 5 9-10'
const WARNING = 'M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01'
const UPLOAD = 'M12 16V4M7 9l5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3'
const FILE = 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6'
const DOWNLOAD = 'M12 3v12M7 10l5 5 5-5M5 21h14'
const LOCK = 'M6 10h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM8 10V7a4 4 0 0 1 8 0v3'
const SHIELD = 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'
const PIN = 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'
const PLUS = 'M12 5v14M5 12h14'
const TRASH = 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'
const ARROW_LEFT = 'M19 12H5M12 19l-7-7 7-7'
const ARROW_RIGHT = 'M5 12h14M12 5l7 7-7 7'
const ROW_TONE = { valida: 'ok', error: 'alert', duplicada: 'warn' }

export default function AdminSituacionExcel() {
  const [token, setToken] = useState(() => { const stored = readSession(); return stored && !sessionExpired(stored) ? stored : '' })
  const [notice, setNotice] = useState(() => readSession() && !token ? EXPIRED : '')
  useEffect(() => { if (!token && readSession()) endSession() }, [token])
  const leave = useCallback(message => { endSession(); setToken(''); setNotice(message) }, [])
  if (!token) return <AdminLoginForm title="Cargar casos desde Excel SISA" description="Acceso restringido a personal autorizado. La ubicación de los casos es sólo para uso interno."
    notice={notice} onLogin={value => { setNotice(''); setToken(value) }}/>
  return <AdminLayout active="situacion" token={token} onLogout={() => leave('')} onExpire={() => leave(EXPIRED)}>
    <ImportScreen key={token} token={token} onSessionError={leave}/>
  </AdminLayout>
}

// Pantalla: subir (C1–C2), revisar (C3), importar (C4) y resultado (C5). Un lote por vez.
function ImportScreen({ token, onSessionError }) {
  const base = useId()
  const inputRef = useRef(null)
  // El archivo elegido se conserva sólo en memoria (no en estado ni en almacenamiento) para reenviarlo al cambiar de hoja.
  const fileRef = useRef(null)
  const [step, setStep] = useState('upload')
  const [fileName, setFileName] = useState('')
  const [preview, setPreview] = useState(null)      // {batch, mapping, counts, rows}: respuesta de subir o de remapear
  const [result, setResult] = useState(null)        // {batch, mapping, counts}: respuesta de confirmar
  const [problem, setProblem] = useState(null)      // C2: el archivo no se pudo usar
  const [notice, setNotice] = useState(null)        // avisos de la revisión, la importación o una descarga
  const [busy, setBusy] = useState('')              // preview | mapping | import
  const [tab, setTab] = useState('todas')
  const tabRefs = useRef({})
  const [withdrawing, setWithdrawing] = useState(null) // carga que se va a borrar: el diálogo está abierto
  const [withdrawn, setWithdrawn] = useState(null)     // lote borrado (respuesta del DELETE): aviso de éxito
  const withdrawnRef = useRef(null)

  // Pestañas (WAI-ARIA): flechas izquierda y derecha dan la vuelta; Inicio y Fin van al primero y al último.
  function moveTab(event, index) {
    const last = IMPORT_TABS.length - 1
    const target = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[event.key]
    if (target === undefined) return
    event.preventDefault()
    const { key } = IMPORT_TABS[target]
    setTab(key)
    tabRefs.current[key]?.focus()
  }

  const latest = useLoad(useCallback(signal => api.listImports(token, { signal }), [token]))
  // Casos de los 30 días previos: sirven para la insignia «Datos ficticios», con el mismo criterio que A y B.
  const recent = useLoad(useCallback(signal => api.cases(token, { include_outside_window: true }, { signal }), [token]))
  const sessionFailed = [latest.error, recent.error].some(isSessionError)
  useEffect(() => { if (sessionFailed) onSessionError(REVOKED) }, [sessionFailed, onSessionError])
  const fictitious = Boolean(recent.data?.items?.some(item => item.is_fictitious))
  // Tras borrar, el aviso recibe el foco: el botón de la fila ya no existe y así el lector anuncia el resultado.
  useEffect(() => { if (withdrawn) withdrawnRef.current?.focus() }, [withdrawn])

  function reset() {
    fileRef.current = null
    setStep('upload'); setFileName(''); setPreview(null); setResult(null)
    setProblem(null); setNotice(null); setTab('todas'); setBusy(''); setWithdrawn(null)
    latest.reload()
  }

  async function chooseFile(candidate) {
    setNotice(null)
    setProblem(null)
    setFileName(candidate.name)
    fileRef.current = null
    const check = validateImportFile(candidate)
    if (check) return setProblem(importProblem({ message: check }))
    fileRef.current = candidate
    await previewFile(candidate, '', false)
  }

  // Lee el libro (o la hoja elegida) y crea un lote nuevo. Un error en la revisión se muestra como aviso, no como C2.
  async function previewFile(candidate, sheet, inReview) {
    setBusy('preview')
    try {
      const payload = await api.previewImport(token, candidate, sheet ? { sheet } : {})
      setPreview(payload)
      setTab('todas')
      setStep('review')
      latest.reload()
    } catch (error) {
      if (isSessionError(error)) return onSessionError(REVOKED)
      if (inReview) setNotice(importProblem(error))
      else setProblem(importProblem(error))
    } finally {
      setBusy('')
    }
  }

  function changeSheet(name) {
    if (fileRef.current && name !== preview.sheet) previewFile(fileRef.current, name, true)
  }

  function onFileInput(event) {
    const [candidate] = event.target.files
    event.target.value = ''
    if (candidate) chooseFile(candidate)
  }

  function onDrop(event) {
    event.preventDefault()
    const [candidate] = event.dataTransfer.files
    if (candidate) chooseFile(candidate)
  }

  async function changeMapping(entry, value) {
    setBusy('mapping'); setNotice(null)
    try {
      // El PATCH no repite la hoja ni las hojas del libro: se mezcla con la revisión anterior.
      const payload = await api.updateImportMapping(token, preview.batch.id, mappingPatch(entry, value))
      setPreview(previous => ({ ...previous, ...payload }))
    } catch (error) {
      if (isSessionError(error)) return onSessionError(REVOKED)
      setNotice({ title: 'No se pudo cambiar la columna', message: error.message })
    } finally {
      setBusy('')
    }
  }

  async function importBatch() {
    setBusy('import'); setNotice(null); setStep('importing')
    try {
      setResult(await api.confirmImport(token, preview.batch.id))
      setStep('done')
      latest.reload()
    } catch (error) {
      if (isSessionError(error)) return onSessionError(REVOKED)
      setStep('review')
      setNotice(importProblem(error))
      latest.reload()
    } finally {
      setBusy('')
    }
  }

  async function download(action, name) {
    setNotice(null)
    try {
      saveBlob(await action(), name)
    } catch (error) {
      if (isSessionError(error)) return onSessionError(REVOKED)
      setNotice({ title: 'No se pudo descargar el archivo', message: error.message })
    }
  }

  // Borrar una carga: el diálogo pide el resumen y confirma el DELETE. Sesión vencida: flujo de la página; 409: recarga la lista.
  function withdrawalFailed(error) {
    if (isSessionError(error)) onSessionError(REVOKED)
    else if (error.status === 409) latest.reload()
    throw error
  }

  function openWithdrawal(item) {
    setWithdrawn(null)
    setWithdrawing(item)
  }

  const current = STEP_NUMBER[step]
  const batch = (result ?? preview)?.batch
  const counts = importCounts(preview?.counts)

  // Subir: zona de arrastre, «Elegir archivo» (botón con teclado), error de archivo (C2) y las últimas cargas.
  const renderUpload = () => <div className="excel-layout">
    <div className="excel-main">
      {fileName && <FileCard name={fileName} error={problem ? 'No se pudo usar este archivo.' : ''}
        action={<UiButton onClick={() => inputRef.current?.click()} disabled={busy !== ''}><Icon d={UPLOAD} size={16}/>Cambiar archivo</UiButton>}/>}
      <section className={problem ? 'excel-drop excel-drop-error' : 'excel-drop'} onDragOver={event => event.preventDefault()} onDrop={onDrop}
        aria-labelledby={`${base}-drop`} aria-busy={busy === 'preview'}>
        <span className="excel-drop-icon" aria-hidden="true"><Icon d={UPLOAD} size={22}/></span>
        <h2 id={`${base}-drop`} className="excel-drop-title">Arrastrá el archivo .xlsx acá</h2>
        <p className="excel-muted">o elegí desde tu computadora</p>
        <UiButton variant="primary" onClick={() => inputRef.current?.click()} disabled={busy !== ''} aria-describedby={`${base}-limits`}>
          <Icon d={FILE} size={16}/>Elegir archivo
        </UiButton>
        <input ref={inputRef} id={`${base}-file`} type="file" accept=".xlsx" hidden onChange={onFileInput} tabIndex={-1}/>
        <p id={`${base}-limits`} className="excel-muted excel-limits">Hasta 10 MB · se usa la hoja con coordenadas (o la que elijas) · se detecta la fila de encabezado · estructura SISA</p>
        {busy === 'preview' && <p role="status" className="excel-status">Leyendo el archivo en el servidor…</p>}
      </section>
      {problem && <ProblemNotice problem={problem}/>}
      {notice && <ProblemNotice problem={notice}/>}
      {withdrawn && <div className="ui-notice excel-withdrawn" role="status" tabIndex={-1} ref={withdrawnRef}>
        <Icon d={CHECK} size={18}/><div><p>{withdrawalDoneText(withdrawn)}</p></div>
      </div>}
      <Card as="section" className="excel-loads-card" title="Últimas cargas" titleId={`${base}-loads`} level={2}>
        {renderLatest()}
      </Card>
    </div>
    <aside className="excel-side" aria-label="Columnas y datos identificatorios">
      <Card as="section" title="Columnas que se usan" titleId={`${base}-used`} level={2}>
        <p className="excel-muted">Se reconocen por nombre, aunque varíen tildes o mayúsculas.</p>
        <ul className="excel-check-list">
          {USED_COLUMNS.map(column => <li key={column.label}>
            <Icon d={CHECK} size={16}/><span>{column.label}</span>
            {column.required && <Badge tone="neutral">{column.badge ?? 'Obligatoria'}</Badge>}
          </li>)}
        </ul>
        <p className="excel-note">{FIS_NOTE}</p>
        <UiButton onClick={() => download(() => api.downloadTemplate(token), TEMPLATE_FILE_NAME)}><Icon d={DOWNLOAD} size={16}/>Descargar plantilla .xlsx</UiButton>
      </Card>
      <IgnoredCard names={IDENTITY_STEP_ONE} titleId={`${base}-ignored`}/>
    </aside>
  </div>

  function renderLatest() {
    if (latest.error && !isSessionError(latest.error)) return <p role="alert" className="excel-muted">No pudimos cargar las últimas cargas: {latest.error.message}</p>
    if (latest.loading) return <p role="status" className="excel-muted">Cargando las últimas cargas…</p>
    const items = latest.data?.items ?? []
    if (!items.length) return <p className="excel-muted">Todavía no hay cargas.</p>
    // Sólo las cargas importadas tienen el botón de borrar; las demás reservan su ancho. La borrada queda en su lugar.
    return <ul className="excel-loads">
      {items.map(item => <li key={item.id} className={item.status === 'borrado' ? 'excel-load excel-load-withdrawn' : 'excel-load'}>
        <span className="excel-load-name">{item.file_name}</span>
        <span className="excel-load-date mono">{formatArgentinaDateTime(item.created_at)}</span>
        <Badge tone={batchTone(item.status)}>{batchBadgeLabel(item)}</Badge>
        <span className="excel-load-action">
          {item.status === 'importado' && <UiButton className="excel-load-delete" aria-label={`Borrar ${item.file_name}`}
            title={`Borrar ${item.file_name}`} onClick={() => openWithdrawal(item)}>
            <Icon d={TRASH} size={18}/>
          </UiButton>}
        </span>
      </li>)}
    </ul>
  }

  // Revisar: archivo, mapeo editable, contadores, pestañas y filas (C3).
  const renderReview = () => {
    const rows = preview.rows ?? []
    const mappingRows = preview.mapping.filter(entry => mappingChoice(entry))
    const visible = filterRows(rows, tab)
    const busyMapping = busy === 'mapping'
    const sampleNote = sampleRowsText(preview.batch.rows_sample)
    return <>
      <FileCard name={preview.batch.file_name} meta={fileMetaText(preview.batch, preview.sheet)}
        action={<>
          {preview.sheets?.length > 1 && <label className="excel-sheet"><span>Hoja</span>
            <select className="excel-select" aria-label="Hoja del libro" value={preview.sheet} disabled={busy !== ''}
              onChange={event => changeSheet(event.target.value)}>
              {sheetOptions(preview.sheets).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select></label>}
          <UiButton onClick={reset}><Icon d={UPLOAD} size={16}/>Cambiar archivo</UiButton>
        </>}/>
      {notice && <ProblemNotice problem={notice}/>}
      <div className="excel-review">
        <Card as="section" className="excel-mapping" title="Mapeo de columnas" titleId={`${base}-map`} level={2}>
          <p className="excel-muted">Columna del archivo → variable de SIGARD. Podés corregir la asignación.</p>
          <div aria-busy={busyMapping}>
            <UiTable aria-label="Mapeo de columnas del archivo">
              <thead><tr><th scope="col">Columna del archivo</th><th scope="col">Variable SIGARD</th><th scope="col">Estado</th></tr></thead>
              <tbody>{mappingRows.map(entry => {
                const choice = mappingChoice(entry)
                const status = mappingStatus(entry)
                return <tr key={entry.column}>
                  <td className="mono">{entry.source}</td>
                  <td>
                    <select className="excel-select" aria-label={`Variable SIGARD para ${entry.source}`} value={choice.value} disabled={busyMapping}
                      onChange={event => changeMapping(entry, event.target.value)}>
                      {choice.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                  </td>
                  <td><Badge tone={status.tone}>{status.label}</Badge></td>
                </tr>
              })}</tbody>
            </UiTable>
          </div>
        </Card>
        <div className="excel-side">
          <IgnoredCard names={preview.batch.ignored_columns} titleId={`${base}-ignored-review`}/>
          <UnusedCard names={unusedLabels(preview.unused_columns)} titleId={`${base}-unused`}/>
        </div>
      </div>

      <Card as="section" className="excel-validation" title="Validación de filas" titleId={`${base}-validation`} level={2}>
        <p className="excel-muted mono">{preview.batch.file_name} · hoja: {preview.sheet || 'primera'} · lote {preview.batch.code}</p>
        <p className="excel-note">{FIS_NOTE}</p>
        {sampleNote && <p className="excel-note">{sampleNote}</p>}
        <div className="excel-counters">
          <Counter label="filas leídas" value={counts.read} tone="neutral"/>
          <Counter label="válidas" value={counts.valid} tone="ok"/>
          <Counter label="con error" value={counts.error} tone="alert"/>
          <Counter label="duplicadas" value={counts.duplicate} tone="warn"/>
        </div>
        <div role="tablist" aria-label="Filas por estado" className="excel-tabs">
          {IMPORT_TABS.map((item, index) => <button key={item.key} type="button" role="tab" id={`${base}-tab-${item.key}`}
            ref={node => { tabRefs.current[item.key] = node }} tabIndex={tab === item.key ? 0 : -1}
            aria-selected={tab === item.key} aria-controls={`${base}-rows`} onClick={() => setTab(item.key)}
            onKeyDown={event => moveTab(event, index)}>
            {item.label} ({tabCount(item.key, counts)})
          </button>)}
        </div>
        <div id={`${base}-rows`} role="tabpanel" aria-labelledby={`${base}-tab-${tab}`}>
          <UiTable aria-label="Filas revisadas">
            <thead><tr>
              <th scope="col">Fila</th><th scope="col">Dirección</th><th scope="col">Barrio</th><th scope="col">Coordenadas</th>
              <th scope="col">Fecha</th><th scope="col">SE</th><th scope="col">Estado</th><th scope="col">Motivo</th>
            </tr></thead>
            <tbody>{visible.map(row => <tr key={row.source_row} className={`excel-row excel-row-${row.status}`}>
              <td className="mono">{row.source_row}</td>
              <td>{row.address || '—'}</td>
              <td>{row.neighborhood?.name || '—'}</td>
              <td className="mono">{coordsText(row.latitude, row.longitude)}</td>
              <td>
                <span className="mono">{formatDate(referenceDateOf(row))}</span>
                {row.reference_source === 'muestra' && <div className="excel-date-source"><Badge tone="neutral">Toma de muestra</Badge></div>}
              </td>
              <td className="mono">{epiWeekNumber(referenceDateOf(row))}</td>
              <td><Badge tone={ROW_TONE[row.status]}>{ROW_STATUS_LABELS[row.status]}</Badge></td>
              <td>{row.reason || '—'}</td>
            </tr>)}</tbody>
          </UiTable>
          {visible.length === 0 && <p className="excel-muted excel-empty-tab">No hay filas en esta pestaña.</p>}
        </div>
        <p className="excel-muted">{rowsCaption(rows.length, counts.read)} Las filas con error o duplicadas no se importan; podés corregirlas en el archivo y volver a subirlo.</p>
      </Card>

      <footer className="excel-actions">
        <UiButton onClick={reset}><Icon d={ARROW_LEFT} size={16}/>Volver</UiButton>
        <p className="excel-muted">{counts.valid === 0 ? 'No hay filas válidas para importar.' : counts.valid === 1 ? 'Se importará 1 caso.' : `Se importarán ${counts.valid} casos.`}</p>
        <UiButton variant="primary" disabled={counts.valid === 0 || busy !== ''} onClick={importBatch}>
          {importButtonLabel(counts.valid)}<Icon d={ARROW_RIGHT} size={16}/>
        </UiButton>
      </footer>
    </>
  }

  // Importar (C4): la importación es síncrona, así que el progreso es indeterminado hasta la respuesta.
  const renderImporting = () => <section className="ui-card excel-importing" aria-busy="true" aria-labelledby={`${base}-importing`}>
    <h2 id={`${base}-importing`}>Importando casos…</h2>
    <p className="excel-muted">No cierres esta pantalla mientras se importa.</p>
    <div role="progressbar" aria-label="Progreso de la importación" aria-valuetext="Importando…" className="excel-progress"><span/></div>
    <dl className="situation-facts">
      <div><dt>Archivo</dt><dd>{batch.file_name}</dd></div>
      <div><dt>Lote</dt><dd className="mono">{batch.code}</dd></div>
      <div><dt>Casos a importar</dt><dd>{counts.valid}</dd></div>
      <div><dt>Filas descartadas</dt><dd>{counts.rejected} ({counts.error} con error · {counts.duplicate} duplicadas)</dd></div>
    </dl>
    <div><UiButton disabled>Importando…</UiButton></div>
  </section>

  // Resultado (C5): lo importado, lo rechazado y las acciones posteriores.
  const renderDone = () => {
    const done = importCounts(result.counts)
    return <section className="ui-card excel-result" aria-labelledby={`${base}-result`}>
      <header className="excel-result-head">
        <span className="excel-result-icon" aria-hidden="true"><Icon d={CHECK} size={20}/></span>
        <div>
          <h2 id={`${base}-result`}>{done.valid === 1 ? '1 caso importado' : `${done.valid} casos importados`}</h2>
          <p>Ya están en el mapa de situación actual con origen «Excel SISA».</p>
          <p className="excel-note">{FIS_NOTE}</p>
        </div>
      </header>
      <div className="excel-kpis">
        <Counter label="importados" value={done.valid} tone="ok"/>
        <Counter label="rechazados" value={done.rejected} tone="alert"/>
        <Counter label="filas leídas" value={done.read} tone="neutral"/>
      </div>
      <dl className="situation-facts">
        <div><dt>Lote</dt><dd className="mono">{result.batch.code}</dd></div>
        <div><dt>Datos identificatorios</dt><dd>{ignoredText(result.batch.ignored_columns.length)}</dd></div>
      </dl>
      {notice && <ProblemNotice problem={notice}/>}
      <div className="excel-actions excel-result-actions">
        <UiButton variant="primary" to={importMapPath(result.latest_epi_year)}><Icon d={PIN} size={16}/>Ver en el mapa</UiButton>
        <UiButton onClick={() => download(() => api.downloadErrorsCsv(token, result.batch.id), errorsFileName(result.batch.code))}>
          <Icon d={DOWNLOAD} size={16}/>Descargar reporte de errores (.csv)
        </UiButton>
        <UiButton onClick={reset}><Icon d={UPLOAD} size={16}/>Subir otro archivo</UiButton>
      </div>
    </section>
  }

  return <main className="admin-page admin-situacion excel-page">
    <ScreenHeader className="excel-header" breadcrumb={[
      { label: 'Operación' },
      { label: 'Situación actual', to: '/admin/situacion' },
      { label: 'Subir Excel SISA' },
    ]} title="Cargar casos desde Excel SISA"
      subtitle="Varios casos a la vez. Se toman sólo las variables del mapa; los datos identificatorios se descartan al leer el archivo."
      crumbAside={fictitious && <Badge tone="warn" className="situation-fictitious">Datos ficticios</Badge>}
      aside={<UiButton to="/admin/situacion/cargar"><Icon d={PLUS} size={16}/>Cargar un caso a mano</UiButton>}/>

    <Stepper current={current}/>
    {step === 'upload' && renderUpload()}
    {step === 'review' && preview && renderReview()}
    {step === 'importing' && preview && renderImporting()}
    {step === 'done' && result && renderDone()}
    {withdrawing && <ImportDeleteDialog batch={withdrawing}
      onLoad={() => api.importWithdrawal(token, withdrawing.id).catch(withdrawalFailed)}
      onConfirm={() => api.deleteImport(token, withdrawing.id).catch(withdrawalFailed)}
      onDone={deleted => { setWithdrawing(null); setWithdrawn(deleted); latest.reload() }}
      onClose={() => setWithdrawing(null)}/>}
  </main>
}

// Pasos de la importación. El paso actual lleva aria-current y el estado va escrito, no sólo en color.
function Stepper({ current }) {
  return <nav aria-label="Pasos de la importación">
    <ol className="excel-stepper">
      {STEPS.map((label, index) => {
        const number = index + 1
        const state = number < current ? 'done' : number === current ? 'current' : 'todo'
        const text = { done: 'Completado', current: 'Paso actual', todo: 'Pendiente' }[state]
        return <li key={label} className={`excel-step excel-step-${state}`} aria-current={state === 'current' ? 'step' : undefined}>
          <span className="excel-step-dot" aria-hidden="true">{state === 'done' ? <Icon d={CHECK} size={14}/> : number}</span>
          <span className="excel-step-text"><strong>{label}</strong><small>{text}</small></span>
        </li>
      })}
    </ol>
  </nav>
}

function Counter({ label, value, tone }) {
  return <div className={`excel-counter excel-counter-${tone}`}>
    <strong className="mono">{value}</strong>
    <span>{label}</span>
  </div>
}

// Tarjeta del archivo elegido. El nombre tiene un punto de corte antes de la extensión: no se parte en «.xlsx» si cabe.
function FileCard({ name, meta, error, action }) {
  const dot = name.lastIndexOf('.')
  return <section className={error ? 'excel-file excel-file-error' : 'excel-file'} aria-label="Archivo elegido">
    <Icon d={FILE} size={20}/>
    <div className="excel-file-name">
      <strong className="mono">{dot > 0 ? <>{name.slice(0, dot)}<wbr/>{name.slice(dot)}</> : name}</strong>
      {error ? <small>{error}</small> : meta && <small>{meta}</small>}
    </div>
    {action && <div className="excel-file-actions">{action}</div>}
  </section>
}

// Aviso con título, mensaje del servidor y cómo resolverlo (C2). El texto va siempre visible.
function ProblemNotice({ problem }) {
  return <Notice tone="danger" icon={WARNING} role="alert" className="excel-problem">
    <div>
      {problem.title && <p className="excel-problem-title">{problem.title}</p>}
      {problem.message && <p>{problem.message}</p>}
      {problem.hint && <p>{problem.hint}</p>}
    </div>
  </Notice>
}

// Datos identificatorios que no se leen: sólo sus nombres, nunca valores.
function IgnoredCard({ names, titleId }) {
  return <Card as="section" className="excel-ignored" title="Se ignoran al importar" titleId={titleId} level={2}>
    <p className="excel-muted"><Icon d={SHIELD} size={16}/> Los datos identificatorios no se leen ni se guardan. El mapa sólo necesita ubicación, barrio y fechas.</p>
    {names.length
      ? <ul className="excel-chips" aria-label="Columnas que se ignoran">
        {ignoredLabels(names).map(label => <li key={label}><Icon d={LOCK} size={14}/>{label}</li>)}
      </ul>
      : <p className="excel-muted">Ninguna columna de identidad en el archivo.</p>}
  </Card>
}

// Columnas que el archivo trae y la importación no usa. Separada de la identidad, que sólo se descarta.
function UnusedCard({ names, titleId }) {
  return <Card as="section" className="excel-unused" title="No se usan" titleId={titleId} level={2}>
    <p className="excel-muted">Columnas del archivo que la importación no lee.</p>
    {names.length
      ? <ul className="excel-chips" aria-label="Columnas que no se usan">
        {names.map(name => <li key={name}>{name}</li>)}
      </ul>
      : <p className="excel-muted">Todas las columnas del archivo se usan o se descartan como identidad.</p>}
  </Card>
}
