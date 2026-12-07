import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import AdminLayout, { Icon } from '../components/AdminLayout'
import AdminLoginForm from '../components/AdminLoginForm'
import { Badge, Card, Notice, ScreenHeader, UiButton } from '../components/AdminUI'
import SituationLocationMap from '../components/SituationLocationMap'
import { useLoad } from '../components/useLoad'
import { endSession, readEmail, readSession, sessionExpired } from '../services/adminSession.mjs'
import { apiRequest } from '../services/citizenReports'
import { parseCoordinates, parseCoordinateValue } from '../services/coordinates.mjs'
import {
  argentinaToday, caseChanges, caseMapPath, cleanAddress, createSituationApi, epiWeekKey, formatDate, hasPersonalData, isSessionError,
  keyLabel, NO_BARRIO, originText, recentEpiWeeks, serverFieldErrors, validateCase, visibleUntil, WINDOW_DAYS,
} from '../services/situation.mjs'
import './AdminSituacion.css'
import './AdminSituacionCargar.css'

// Administración · Situación actual, carga manual (Iteración B, pantallas B1–B3) y edición de un caso (A2 → «Editar»).
// Sólo consume /api/v1/admin/situation. Las reglas de validación están en situation.mjs (mismas que la API).
const api = createSituationApi(apiRequest)
const EXPIRED = 'La sesión venció. Ingresá nuevamente.'
const REVOKED = 'La sesión venció, fue revocada o ya no tiene permisos. Ingresá nuevamente.'
const SUGGEST_WAIT_MS = 400
const FORM_FIELDS = ['latitude', 'longitude', 'address', 'neighborhood_id', 'confirmed_on', 'epi_week']
// Sufijo del id de cada campo del formulario (el id completo lleva el prefijo único de la pantalla).
const FIELD_IDS = { latitude: 'latitud', longitude: 'longitud', address: 'address', neighborhood_id: 'barrio', confirmed_on: 'fecha', epi_week: 'semana' }
const EMPTY_FORM = { latitude: '', longitude: '', pasteText: '', address: '', neighborhoodChoice: null, confirmedOn: '', weekKey: '', weekEdited: false }
const CHECK = 'M5 12l5 5 9-10'
const WARNING = 'M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01'
const PLUS = 'M12 5v14M5 12h14'
const CROSSHAIR = 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3M12 19v3M2 12h3M19 12h3'
const EYE = 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'
const SHIELD = 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z'
const PENCIL = 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z'

export default function AdminSituacionCargar({ editing = false }) {
  const [token, setToken] = useState(() => { const stored = readSession(); return stored && !sessionExpired(stored) ? stored : '' })
  const [notice, setNotice] = useState(() => readSession() && !token ? EXPIRED : '')
  useEffect(() => { if (!token && readSession()) endSession() }, [token])
  const leave = useCallback(message => { endSession(); setToken(''); setNotice(message) }, [])
  if (!token) return <AdminLoginForm title={editing ? 'Editar caso' : 'Cargar caso confirmado'} description="Acceso restringido a personal autorizado. La ubicación de los casos es sólo para uso interno."
    notice={notice} onLogin={value => { setNotice(''); setToken(value) }}/>
  return <AdminLayout active="situacion" token={token} onLogout={() => leave('')} onExpire={() => leave(EXPIRED)}>
    <CaseScreen key={token} token={token} editing={editing} onSessionError={leave}/>
  </AdminLayout>
}

// Espera antes de consultar el barrio: cada cambio de ubicación cancela la espera y la consulta anterior.
function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms)
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Cancelado', 'AbortError')) }, { once: true })
  })
}

function formFromCase(item) {
  return {
    latitude: String(item.latitude), longitude: String(item.longitude), pasteText: '', address: item.address,
    neighborhoodChoice: item.neighborhood ? String(item.neighborhood.id) : NO_BARRIO,
    confirmedOn: item.confirmed_on, weekKey: `${item.epi_year}-${item.epi_week}`, weekEdited: false,
  }
}

function coordinatesText(lat, lng) {
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`.replace(/-/g, '−')
}

// Estado corto de un error para el panel «Antes de guardar» (el color no es el único canal: va con texto).
function shortState(message) {
  return /Fuera de la ciudad/.test(message) ? 'Fuera de rango' : 'Falta completar o corregir'
}

// Pantalla: carga los datos comunes (SE actual, barrios, casos recientes o el caso a editar) y monta el formulario.
function CaseScreen({ token, editing, onSessionError }) {
  const { id } = useParams()
  const caseId = editing ? Number(id) : null
  const validCase = !editing || (Number.isInteger(caseId) && caseId > 0)
  const boot = useLoad(useCallback(signal => api.summary(token, {}, { signal }), [token]))
  const neighborhoods = useLoad(useCallback(signal => api.neighborhoods(token, { signal }), [token]))
  // Casos recientes (incluye los 30 días previos, sin filtro de SE): sirven para la insignia «Datos ficticios», como en A.
  const recentLoad = useCallback(signal => api.cases(token, { include_outside_window: true }, { signal }), [token])
  const detailLoad = useCallback(signal => api.caseDetail(token, caseId, { signal }), [token, caseId])
  const recent = useLoad(editing ? null : recentLoad)
  const detail = useLoad(editing && validCase ? detailLoad : null)
  const sessionFailed = [boot.error, neighborhoods.error, recent.error, detail.error].some(isSessionError)
  useEffect(() => { if (sessionFailed) onSessionError(REVOKED) }, [sessionFailed, onSessionError])

  const failed = [boot, neighborhoods, detail].find(result => result.error && !isSessionError(result.error))
  const current = boot.data?.current_epi_week ?? null
  const fictitious = editing ? Boolean(detail.data?.is_fictitious) : Boolean(recent.data?.items?.some(item => item.is_fictitious))
  const ready = validCase && boot.data && neighborhoods.data && (!editing || detail.data)
  const title = editing ? `Editar caso #${caseId}` : 'Cargar caso confirmado'
  const subtitle = editing
    ? 'Corregí la dirección, el barrio o las fechas. La ubicación queda como se cargó.'
    : 'Un caso por vez. Para varios casos usá la carga de Excel SISA.'
  const retry = () => { boot.reload(); neighborhoods.reload(); recent.reload(); detail.reload() }

  return <main className="admin-page admin-situacion carga-page">
    <ScreenHeader className="carga-header" breadcrumb={[
      { label: 'Operación' },
      { label: 'Situación actual', to: '/admin/situacion' },
      { label: editing ? `Editar caso #${caseId}` : 'Cargar caso' },
    ]} title={title} subtitle={subtitle}
      crumbAside={fictitious && <Badge tone="warn" className="situation-fictitious">Datos ficticios</Badge>}
      aside={!editing && <UiButton to="/admin/situacion/excel">Subir Excel SISA</UiButton>}/>

    {!validCase && <Notice tone="danger" icon={null} role="alert" className="situation-error"><p>El caso indicado no es válido.</p></Notice>}
    {failed && <Notice tone="danger" icon={null} role="alert" className="situation-error">
      <p>No pudimos cargar los datos: {failed.error.message}</p><UiButton onClick={retry}>Reintentar</UiButton>
    </Notice>}
    {boot.data && !current && <Notice tone="warn" icon={null} role="status" className="situation-error">
      <p>El calendario epidemiológico validado llega hasta el {formatDate(boot.data.calendar_limit?.verified_until)}; no se pueden cargar casos con fechas posteriores hasta incorporar el calendario oficial 2027.</p>
    </Notice>}
    {ready ? <CaseForm key={editing ? caseId : 'new'} token={token} editing={editing} caseId={caseId}
      original={editing ? detail.data : null} current={current} verifiedUntil={boot.data?.calendar_limit?.verified_until ?? null}
      neighborhoodsData={neighborhoods.data} onSessionError={onSessionError}/>
      : (validCase && !failed) && <p role="status" className="situation-status">Cargando datos del caso…</p>}
  </main>
}

// Formulario de carga (B1–B2) o edición, y la vista de éxito (B3) cuando se guardó un caso nuevo.
function CaseForm({ token, editing, caseId, original, current, verifiedUntil, neighborhoodsData, onSessionError }) {
  const navigate = useNavigate()
  const base = useId()
  const fieldId = name => `${base}-${name}`
  const [values, setValues] = useState(() => (original ? formFromCase(original) : EMPTY_FORM))
  const [touched, setTouched] = useState({})
  const [submitted, setSubmitted] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [serverFields, setServerFields] = useState({})
  const [general, setGeneral] = useState('')
  const [pasteError, setPasteError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(null)
  const summaryRef = useRef(null)
  // Tras un envío fallido el foco va al resumen de errores (y desde ahí a cada campo).
  useEffect(() => { if (attempt) summaryRef.current?.focus() }, [attempt])

  const today = argentinaToday()
  const lat = parseCoordinateValue(values.latitude), lng = parseCoordinateValue(values.longitude)
  // Punto usable: números dentro del rango del mundo (el de la ciudad lo valida el formulario).
  const inReach = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
  const pinLat = inReach ? lat : null, pinLng = inReach ? lng : null

  // Barrio sugerido: sólo al cargar, con el punto válido. El resultado vale sólo para la ubicación actual.
  const locateLoad = useCallback(signal => pause(SUGGEST_WAIT_MS, signal)
    .then(() => api.locateNeighborhood(token, pinLat, pinLng, { signal })), [token, pinLat, pinLng])
  const locate = useLoad(!editing && inReach ? locateLoad : null)
  useEffect(() => { if (isSessionError(locate.error)) onSessionError(REVOKED) }, [locate.error, onSessionError])
  let suggestion = { status: 'none' }
  if (!editing && inReach) {
    if (locate.error) suggestion = { status: 'error' }
    else if (!locate.data) suggestion = { status: 'loading' }
    else if (!locate.data.inside_city) suggestion = { status: 'outside' }
    else if (!locate.data.neighborhood) suggestion = { status: 'no_polygon' }
    else suggestion = { status: 'found', neighborhood: locate.data.neighborhood }
  }
  const suggestedId = suggestion.neighborhood ? String(suggestion.neighborhood.id) : ''
  const neighborhoodId = values.neighborhoodChoice ?? suggestedId
  const neighborhoodItems = neighborhoodsData.items
  const weekKey = values.weekEdited ? values.weekKey : epiWeekKey(values.confirmedOn)
  const computedKey = epiWeekKey(values.confirmedOn)
  const form = {
    latitude: values.latitude, longitude: values.longitude, address: values.address, neighborhoodId,
    confirmedOn: values.confirmedOn, weekKey: values.weekKey, weekEdited: values.weekEdited,
  }
  const barriosAvailable = neighborhoodItems.length > 0
  const errors = validateCase(form, { today, verifiedUntil, mode: editing ? 'edit' : 'create', barriosAvailable })
  const shown = {}
  for (const field of FORM_FIELDS) {
    const message = serverFields[field] || ((touched[field] || submitted) ? errors[field] : undefined)
    if (message) shown[field] = message
  }
  const summaryItems = [...Object.entries(shown).map(([field, message]) => ({ field, message })), ...(general ? [{ field: null, message: general }] : [])]
  const fieldCount = Object.keys(shown).length

  const weekOptions = current ? recentEpiWeeks(current.start, 8).map(week => ({ key: week.key, label: week.label })) : []
  for (const key of [weekKey, computedKey]) {
    if (key && !weekOptions.some(option => option.key === key)) weekOptions.push({ key, label: keyLabel(key) })
  }

  function change(patch) {
    setValues(currentValues => ({ ...currentValues, ...patch }))
    setServerFields({})
    setGeneral('')
  }
  // Un cambio de ubicación (texto, enlace, mapa o pin) vuelve a sugerir el barrio, salvo en la edición.
  function moveTo(latitude, longitude) {
    change({ latitude, longitude, ...(editing ? {} : { neighborhoodChoice: null }) })
  }
  function touch(field) {
    setTouched(currentTouched => ({ ...currentTouched, [field]: true }))
  }
  function extractPaste() {
    const result = parseCoordinates(values.pasteText)
    if (!result.ok) return setPasteError(result.reason)
    setPasteError('')
    moveTo(String(result.lat), String(result.lng))
  }
  function focusField(field) {
    document.getElementById(fieldId(FIELD_IDS[field]))?.focus()
  }

  async function submit(event) {
    event.preventDefault()
    if (saving) return
    setSubmitted(true)
    setGeneral('')
    if (Object.keys(errors).length) return setAttempt(count => count + 1)
    setSaving(true)
    try {
      if (editing) {
        const changes = caseChanges(original, form)
        if (Object.keys(changes).length === 0) {
          setGeneral('No hay cambios para guardar. Cambiá algún campo o volvé al mapa.')
          return setAttempt(count => count + 1)
        }
        const updated = await api.updateCase(token, caseId, changes)
        navigate(caseMapPath(updated.id, `${updated.epi_year}-${updated.epi_week}`), { state: { saved: `Caso #${updated.id} actualizado.` } })
        return
      }
      const [epiYear, epiWeek] = values.weekKey.split('-').map(Number)
      const created = await api.createCase(token, {
        latitude: pinLat, longitude: pinLng, address: cleanAddress(values.address), neighborhood_id: /^\d+$/.test(neighborhoodId) ? Number(neighborhoodId) : null,
        confirmed_on: values.confirmedOn, classification: 'confirmado',
        ...(values.weekEdited ? { epi_year: epiYear, epi_week: epiWeek } : {}),
      })
      setSaved(created)
    } catch (error) {
      if (isSessionError(error)) return onSessionError(REVOKED)
      if (error.status === 422) {
        const found = serverFieldErrors(error.detail)
        setServerFields(found.fields)
        setGeneral(found.general || 'Revisá los campos marcados antes de guardar.')
      } else {
        setGeneral(error.message || 'No se pudo guardar el caso. Conservamos lo que escribiste para reintentar.')
      }
      setAttempt(count => count + 1)
    } finally {
      setSaving(false)
    }
  }

  if (saved) return <CaseSaved item={saved} geojson={neighborhoodsData.geojson}
    onView={() => navigate(caseMapPath(saved.id, `${saved.epi_year}-${saved.epi_week}`))}
    onAgain={() => { setSaved(null); setValues(EMPTY_FORM); setTouched({}); setSubmitted(false); setServerFields({}); setGeneral(''); setPasteError('') }}/>

  const neighborhoodName = neighborhoodItems.find(item => String(item.id) === neighborhoodId)?.name
  const cancelTo = editing ? caseMapPath(caseId) : '/admin/situacion'
  const until = visibleUntil(values.confirmedOn)
  const locationOk = editing || (!errors.latitude && !errors.longitude)
  const checks = [
    {
      label: editing ? 'Ubicación sin cambios' : 'Ubicación dentro de La Rioja',
      ok: locationOk,
      detail: locationOk && pinLat !== null ? coordinatesText(pinLat, pinLng) : shortState(errors.latitude || errors.longitude || ''),
    },
    {
      label: 'Barrio asignado',
      ok: !errors.neighborhood_id,
      detail: errors.neighborhood_id ? 'Falta elegir el barrio'
        : neighborhoodId === NO_BARRIO || !barriosAvailable ? 'Sin barrio'
          : `${neighborhoodName ?? ''}${suggestedId && neighborhoodId === suggestedId ? ' (sugerido)' : ''}`,
    },
    {
      label: 'Fecha de confirmación válida',
      ok: !errors.confirmed_on && !errors.epi_week,
      detail: errors.confirmed_on || errors.epi_week ? (errors.confirmed_on || errors.epi_week) : `${formatDate(values.confirmedOn)} · ${keyLabel(weekKey)}`,
    },
    {
      label: 'Sin datos identificatorios',
      ok: !hasPersonalData(values.address),
      detail: hasPersonalData(values.address) ? 'La dirección tiene datos personales' : 'Sólo variables del mapa',
    },
  ]

  const addressHint = 'Calle y número, sin datos personales'
  const suggestionHint = {
    none: 'Ubicá el caso para sugerir el barrio.',
    loading: 'Buscando el barrio de la ubicación…',
    found: 'Sugerido por la ubicación · podés cambiarlo',
    outside: 'La ubicación está fuera de la ciudad: no hay barrio sugerido.',
    no_polygon: 'Ningún barrio contiene este punto: elegí uno.',
    error: 'No pudimos sugerir el barrio: elegilo a mano.',
  }[suggestion.status]
  const barrioHint = !barriosAvailable
    ? 'No hay barrios cargados en esta base: el caso se guarda sin barrio. Importá la capa para asignarlo.'
    : editing ? 'Podés cambiarlo. «Sin barrio» se guarda al confirmar.' : suggestionHint
  const weekHint = !values.confirmedOn ? 'Se calcula al elegir la fecha.'
    : values.weekEdited ? 'Elegida a mano: se guarda esta SE.' : 'Calculada desde la fecha · editable'

  return <>
    {summaryItems.length > 0 && <div ref={summaryRef} tabIndex={-1} className="carga-summary" role="alert" aria-labelledby={fieldId('resumen')}>
      <p id={fieldId('resumen')} className="carga-summary-title">
        <Icon d={WARNING} size={18}/>
        {fieldCount > 0 ? `Revisá ${fieldCount} ${fieldCount === 1 ? 'campo' : 'campos'} antes de guardar.` : 'No se pudo guardar.'}
      </p>
      <ul>{summaryItems.map(item => <li key={item.field || item.message}>
        {item.field ? <button type="button" className="situation-link-button" onClick={() => focusField(item.field)}>{item.message}</button> : item.message}
      </li>)}</ul>
    </div>}

    <div className="carga-layout">
      <form className="carga-form" onSubmit={submit} noValidate aria-busy={saving}>
        <fieldset className="carga-fieldset" disabled={saving}>
        <section className="ui-card carga-section" aria-labelledby={fieldId('s1')}>
          <StepHead number={1} id={fieldId('s1')} title="Ubicación del caso" badge="Obligatorio"/>
          <p className="situation-muted">{editing ? 'La ubicación no se edita: queda como se cargó.'
            : 'Tres formas sincronizadas: marcar en el mapa, pegar un enlace o escribir las coordenadas.'}</p>
          <div className={editing ? 'carga-location carga-location-readonly' : 'carga-location'}>
            <SituationLocationMap lat={pinLat} lng={pinLng} readOnly={editing} invalid={!locationOk} boundaries={neighborhoodsData.geojson}
              onPick={(pickedLat, pickedLng) => moveTo(pickedLat.toFixed(6), pickedLng.toFixed(6))} label="Mapa de ubicación del caso"/>
            {!editing && <div className="carga-paste">
              <FieldFrame id={fieldId('pegar')} label="Pegar enlace o coordenadas" error={pasteError}
                hint="Google Maps u OpenStreetMap. También acepta «-29.41, -66.85»." wide>
                <input {...control(fieldId('pegar'), 'Google Maps u OpenStreetMap. También acepta «-29.41, -66.85».', pasteError, 'pegar')} type="text" inputMode="url" autoComplete="off"
                  value={values.pasteText} placeholder="https://maps.google.com/…"
                  onChange={event => { change({ pasteText: event.target.value }); setPasteError('') }}
                  onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); extractPaste() } }}/>
              </FieldFrame>
              <UiButton onClick={extractPaste} className="carga-extract"><Icon d={CROSSHAIR} size={16}/>Extraer coordenadas</UiButton>
            </div>}
          </div>
          <div className="carga-coords">
            <FieldFrame id={fieldId('latitud')} label="Latitud" error={shown.latitude} hint="Grados decimales (WGS84)">
              <input {...control(fieldId('latitud'), 'Grados decimales (WGS84)', shown.latitude, 'latitude')} inputMode="decimal" autoComplete="off"
                readOnly={editing} value={values.latitude} onBlur={() => touch('latitude')}
                onChange={event => moveTo(event.target.value, values.longitude)}/>
            </FieldFrame>
            <FieldFrame id={fieldId('longitud')} label="Longitud" error={shown.longitude} hint="Grados decimales (WGS84)">
              <input {...control(fieldId('longitud'), 'Grados decimales (WGS84)', shown.longitude, 'longitude')} inputMode="decimal" autoComplete="off"
                readOnly={editing} value={values.longitude} onBlur={() => touch('longitude')}
                onChange={event => moveTo(values.latitude, event.target.value)}/>
            </FieldFrame>
          </div>
        </section>

        <section className="ui-card carga-section" aria-labelledby={fieldId('s2')}>
          <StepHead number={2} id={fieldId('s2')} title="Domicilio y barrio" badge="Obligatorio"/>
          <p className="situation-muted">La dirección ayuda a revisar el punto. El barrio se sugiere a partir de la ubicación.</p>
          <div className="carga-two">
            <FieldFrame id={fieldId('address')} label="Dirección" error={shown.address} hint={addressHint}>
              <input {...control(fieldId('address'), addressHint, shown.address, 'address')} autoComplete="off" value={values.address}
                onBlur={() => touch('address')} onChange={event => change({ address: event.target.value })}/>
            </FieldFrame>
            <FieldFrame id={fieldId('barrio')} label="Barrio" error={shown.neighborhood_id} hint={barrioHint}>
              <select {...control(fieldId('barrio'), barrioHint, shown.neighborhood_id, 'neighborhood_id')} value={neighborhoodId}
                disabled={neighborhoodsData.items.length === 0}
                onBlur={() => touch('neighborhood_id')} onChange={event => change({ neighborhoodChoice: event.target.value })}>
                <option value="" disabled>Elegí un barrio</option>
                {editing
                  ? <option value={NO_BARRIO}>Sin barrio</option>
                  : <option value={NO_BARRIO} disabled>Sin barrio (no se admite al cargar)</option>}
                {neighborhoodItems.map(item => <option key={item.id} value={String(item.id)}>{item.name}</option>)}
              </select>
            </FieldFrame>
          </div>
        </section>

        <section className="ui-card carga-section" aria-labelledby={fieldId('s3')}>
          <StepHead number={3} id={fieldId('s3')} title="Fechas" badge="Obligatorio"/>
          <p className="situation-muted">Definen la semana epidemiológica y hasta cuándo el caso se ve en el mapa.</p>
          <div className="carga-dates">
            <FieldFrame id={fieldId('fecha')} label="Fecha de confirmación" error={shown.confirmed_on} hint="Fecha del resultado positivo">
              <input {...control(fieldId('fecha'), 'Fecha del resultado positivo', shown.confirmed_on, 'confirmed_on')} type="date" max={today}
                value={values.confirmedOn} onBlur={() => touch('confirmed_on')} onChange={event => change({ confirmedOn: event.target.value })}/>
            </FieldFrame>
            <FieldFrame id={fieldId('semana')} label="Semana epidemiológica" error={shown.epi_week} hint={weekHint}>
              <select {...control(fieldId('semana'), weekHint, shown.epi_week, 'epi_week')} value={values.confirmedOn ? weekKey : ''}
                onBlur={() => touch('epi_week')} onChange={event => change({ weekKey: event.target.value, weekEdited: true })}>
                <option value="" disabled>Elegí la fecha</option>
                {weekOptions.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
              </select>
            </FieldFrame>
            <FieldFrame id={fieldId('clasif')} label="Clasificación" hint="Sólo confirmados se muestran">
              <select id={fieldId('clasif')} name={fieldId('clasif')} value="confirmado" disabled aria-describedby={fieldId('clasif-hint')}>
                <option value="confirmado">Confirmado</option>
              </select>
            </FieldFrame>
          </div>
          <div className="carga-preview" role="status">
            <Icon d={EYE} size={18}/>
            <p>{until
              ? <>Visible en el mapa de situación actual hasta el <strong>{formatDate(until)}</strong> (ventana de {WINDOW_DAYS.default} días).</>
              : 'Ingresá la fecha para ver hasta cuándo se muestra en el mapa.'}</p>
          </div>
        </section>

        <footer className="carga-footer">
          <p className="situation-muted">No se cargan nombre, DNI, teléfono ni fecha de nacimiento.</p>
          <div className="carga-footer-actions">
            <UiButton to={cancelTo}>Cancelar</UiButton>
            <UiButton variant="primary" type="submit" disabled={saving}><Icon d={CHECK} size={16}/>{saving ? 'Guardando…' : editing ? 'Guardar cambios' : 'Guardar caso'}</UiButton>
          </div>
        </footer>
        </fieldset>
      </form>

      <aside className="carga-side" aria-label="Antes de guardar">
        <Card as="section" className="carga-checklist" title="Antes de guardar" titleId={fieldId('antes')} level={2}>
          <ul>
            {checks.map(check => <li key={check.label} className={check.ok ? 'carga-check carga-check-ok' : 'carga-check carga-check-pending'}>
              <Icon d={check.ok ? CHECK : WARNING} size={18}/>
              <span>
                <strong><span className="carga-sr">{check.ok ? 'Listo: ' : 'Pendiente: '}</span>{check.label}</strong>
                <small>{check.detail}</small>
              </span>
            </li>)}
          </ul>
        </Card>
        <Card as="section" className="carga-internal" title="Uso interno" titleId={fieldId('interno')} level={2}>
          <p><Icon d={SHIELD} size={16}/> El punto exacto sólo se ve en este módulo. El mapa público muestra totales por barrio, nunca ubicaciones.</p>
        </Card>
      </aside>
    </div>
  </>
}

// Encabezado numerado de cada sección (1, 2, 3), como en el diseño.
function StepHead({ number, id, title, badge }) {
  return <div className="carga-step-head">
    <span className="carga-step-number" aria-hidden="true">{number}</span>
    <h2 id={id}>{title}</h2>
    {badge && <Badge tone="neutral">{badge}</Badge>}
  </div>
}

// Campo con etiqueta visible; el error reemplaza a la ayuda y ambos quedan enlazados al control.
function FieldFrame({ id, label, hint, error, wide, children }) {
  return <div className={wide ? 'situation-field carga-wide' : 'situation-field'}>
    <label htmlFor={id}>{label}</label>
    {children}
    {error ? <p id={`${id}-error`} className="situation-field-error">{error}</p>
      : hint && <small id={`${id}-hint`}>{hint}</small>}
  </div>
}

// Atributos del control: id, nombre, aria-invalid y aria-describedby (error prioritario, luego ayuda).
function control(id, hint, error, name) {
  const described = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return { id, name: name || id, 'aria-invalid': Boolean(error), 'aria-describedby': described }
}

// B3: caso guardado con su resumen, la mini-ubicación y las acciones.
function CaseSaved({ item, geojson, onView, onAgain }) {
  const titleId = useId()
  const email = readEmail()
  const today = argentinaToday()
  const inWindow = visibleUntil(item.confirmed_on) >= today
  const barrio = item.neighborhood ? item.neighborhood.name : null
  return <>
    <div className="carga-saved" role="status">
      <Icon d={CHECK} size={18}/>
      <div>
        <strong>Guardado</strong>
        <p>El caso se registró con origen «Manual». Podés deshacerlo desde la ficha del caso.</p>
      </div>
    </div>
    <section className="ui-card carga-result" aria-labelledby={titleId}>
      <header className="carga-result-head">
        <span className="carga-result-icon" aria-hidden="true"><Icon d={CHECK} size={20}/></span>
        <div>
          <h2 id={titleId}>Caso #{item.id} guardado</h2>
          <p>{inWindow
            ? `Ya aparece en el mapa de situación actual y suma al total ${barrio ? `del ${barrio}` : 'de la ciudad'}.`
            : 'Queda fuera de la ventana de hoy: no suma a los indicadores del mapa.'}</p>
        </div>
      </header>
      <div className="carga-result-body">
        <dl className="situation-facts">
          <div><dt>Dirección</dt><dd>{item.address}</dd></div>
          <div><dt>Barrio</dt><dd>{barrio ?? 'Sin barrio'}</dd></div>
          <div><dt>Coordenadas</dt><dd className="mono">{coordinatesText(item.latitude, item.longitude)}</dd></div>
          <div><dt>Confirmación</dt><dd className="mono">{formatDate(item.confirmed_on)} · SE {item.epi_week}</dd></div>
          <div><dt>Visible hasta</dt><dd className="mono">{formatDate(visibleUntil(item.confirmed_on))}</dd></div>
          <div><dt>Origen</dt><dd>{originText(item)}{email ? ` · ${email}` : ''}</dd></div>
        </dl>
        <SituationLocationMap lat={item.latitude} lng={item.longitude} readOnly boundaries={geojson} label="Ubicación del caso guardado"/>
      </div>
      <div className="situation-empty-actions carga-result-actions">
        <UiButton variant="primary" onClick={onView}><Icon d={EYE} size={16}/>Ver en el mapa</UiButton>
        <UiButton onClick={onAgain}><Icon d={PLUS} size={16}/>Cargar otro caso</UiButton>
        <UiButton to={`/admin/situacion/casos/${item.id}/editar`}><Icon d={PENCIL} size={16}/>Editar</UiButton>
      </div>
    </section>
  </>
}
