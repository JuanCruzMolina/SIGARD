import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import AdminLayout from '../components/AdminLayout'
import AdminLoginForm from '../components/AdminLoginForm'
import { Badge, Card, Notice, ScreenHeader, UiButton } from '../components/AdminUI'
import SituationMap from '../components/SituationMap'
import SituationWeatherDialog from '../components/SituationWeatherDialog'
import { endSession, readSession, sessionExpired } from '../services/adminSession.mjs'
import { apiRequest } from '../services/citizenReports'
import {
  addDays, argentinaToday, calendarNoticeText, createSituationApi, decimalText, epiLabel, formatArgentinaDateTime, formatDate, formatRange,
  formatShortDate, inWindowOn, isSessionError, originText, recentEpiWeeks, WEEK_OUTSIDE_CALENDAR, WINDOW_DAYS,
} from '../services/situation.mjs'
import './AdminSituacion.css'

// Administración · Situación actual (Iteración A, pantallas A1–A4). Sólo consume /api/v1/admin/situation.
const api = createSituationApi(apiRequest)
const EXPIRED = 'La sesión venció. Ingresá nuevamente.'
const REVOKED = 'La sesión venció, fue revocada o ya no tiene permisos. Ingresá nuevamente.'
const SOON = 'Disponible en la próxima iteración'
const DEFAULT_FILTERS = { epiKey: '', confirmedFrom: '', confirmedTo: '', windowDays: WINDOW_DAYS.default, neighborhoodId: '' }
const DEFAULT_LAYERS = { cases: true, neighborhoods: true, outside: false }
const WINDOW_OPTIONS = [8, 9, 10, 11, 12]

// Una carga asociada a su función: el resultado sólo cuenta si pertenece a la carga actual, así un
// resultado viejo nunca pisa filtros nuevos. `load` null significa «no hay nada que pedir».
function useLoad(load) {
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

export default function AdminSituacion() {
  const [token, setToken] = useState(() => { const stored = readSession(); return stored && !sessionExpired(stored) ? stored : '' })
  const [notice, setNotice] = useState(() => readSession() && !token ? EXPIRED : '')
  useEffect(() => { if (!token && readSession()) endSession() }, [token])
  const leave = useCallback(message => { endSession(); setToken(''); setNotice(message) }, [])
  if (!token) return <AdminLoginForm title="Mapa de situación actual" description="Acceso restringido a personal autorizado. La ubicación de los casos es sólo para uso interno." notice={notice} onLogin={value => { setNotice(''); setToken(value) }}/>
  return <AdminLayout active="situacion" token={token} onLogout={() => leave('')} onExpire={() => leave(EXPIRED)}>
    <SituationScreen key={token} token={token} onSessionError={leave}/>
  </AdminLayout>
}

function SituationScreen({ token, onSessionError }) {
  const [filters, setFilters] = useState(DEFAULT_FILTERS)
  const [layers, setLayers] = useState(DEFAULT_LAYERS)
  const [selectedId, setSelectedId] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const [withdrawing, setWithdrawing] = useState(false)
  const [withdrawError, setWithdrawError] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)

  // Semana actual (sin filtros): punto de partida del selector de SE.
  const bootLoad = useCallback(signal => api.summary(token, {}, { signal }), [token])
  const boot = useLoad(bootLoad)
  const current = boot.data?.current_epi_week
  const selectedKey = filters.epiKey || (current ? `${current.epi_year}-${current.epi_week}` : '')
  const [selectedYear, selectedNumber] = selectedKey ? selectedKey.split('-').map(Number) : [null, null]
  const invalidDates = Boolean(filters.confirmedFrom && filters.confirmedTo && filters.confirmedFrom > filters.confirmedTo)
  // Con «Hasta» (y fechas válidas), la fecha manda: el backend toma la SE de esa fecha (acotada a hoy) y el selector queda fijo.
  const byDate = Boolean(filters.confirmedTo) && !invalidDates
  const today = argentinaToday()

  // Sin SE (la fecha de hoy quedó fuera del calendario validado) los casos se piden por fecha.
  const periodFilters = useMemo(() => (!boot.data || invalidDates ? null : {
    ...(selectedYear && !byDate ? { epi_year: selectedYear, epi_week: selectedNumber } : {}),
    window_days: filters.windowDays, confirmed_from: filters.confirmedFrom, confirmed_to: filters.confirmedTo,
  }), [boot.data, selectedYear, selectedNumber, byDate, invalidDates, filters.windowDays, filters.confirmedFrom, filters.confirmedTo])
  const caseFilters = useMemo(() => (periodFilters ? {
    ...periodFilters,
    neighborhood_id: filters.neighborhoodId ? Number(filters.neighborhoodId) : '',
    status: 'activo',
    include_outside_window: layers.outside,
  } : null), [periodFilters, filters.neighborhoodId, layers.outside])

  const summaryLoad = useCallback(signal => api.summary(token, periodFilters, { signal }), [token, periodFilters])
  const casesLoad = useCallback(signal => api.cases(token, caseFilters, { signal }), [token, caseFilters])
  const neighborhoodsLoad = useCallback(signal => api.neighborhoods(token, { signal }), [token])
  const detailLoad = useCallback(signal => api.caseDetail(token, selectedId, { signal }), [token, selectedId])
  const summary = useLoad(periodFilters ? summaryLoad : null)
  const cases = useLoad(caseFilters ? casesLoad : null)
  const neighborhoods = useLoad(neighborhoodsLoad)
  const detail = useLoad(selectedId ? detailLoad : null)

  // SE que muestran el selector, el clima y el KPI: la elegida, o con «Hasta» la SE de la referencia efectiva.
  const summaryData = summary.data
  const shownWeek = byDate ? (summaryData?.current_epi_week ?? null) : (selectedYear ? { epi_year: selectedYear, epi_week: selectedNumber } : null)
  const shownKey = shownWeek ? `${shownWeek.epi_year}-${shownWeek.epi_week}` : ''
  const shownYear = shownWeek?.epi_year ?? null
  const shownNumber = shownWeek?.epi_week ?? null
  const weatherLoad = useCallback(signal => api.weather(token, shownYear, shownNumber, { signal }), [token, shownYear, shownNumber])
  const weather = useLoad(shownYear ? weatherLoad : null)

  const sessionFailed = [boot.error, summary.error, cases.error, neighborhoods.error, weather.error, detail.error].some(isSessionError)
  useEffect(() => { if (sessionFailed) onSessionError(REVOKED) }, [sessionFailed, onSessionError])

  // El caso elegido se conserva al cambiar filtros: su detalle sigue disponible aunque salga de la lista.
  function changeFilters(patch) {
    setFilters(value => ({ ...value, ...patch }))
    setConfirming(false); setWithdrawError('')
  }
  function changeLayers(name, value) {
    setLayers(state => ({ ...state, [name]: value }))
  }
  function clearFilters() {
    setFilters(DEFAULT_FILTERS); setLayers(DEFAULT_LAYERS)
    setConfirming(false); setWithdrawError('')
  }
  function retryAll() {
    boot.reload(); summary.reload(); cases.reload()
  }

  async function withdraw() {
    setWithdrawing(true); setWithdrawError('')
    try {
      await api.withdrawCase(token, selectedId)
      setSelectedId(null); setConfirming(false)
      cases.reload(); summary.reload()
    } catch (error) {
      if (isSessionError(error)) onSessionError(REVOKED)
      else setWithdrawError(error.message)
    } finally {
      setWithdrawing(false)
    }
  }

  async function saveWeather(payload) {
    try {
      await api.saveWeather(token, payload)
    } catch (error) {
      if (isSessionError(error)) onSessionError(REVOKED)
      throw error
    }
    setDialogOpen(false)
    weather.reload()
  }

  const items = cases.data?.items ?? []
  const inWindow = items.filter(item => item.in_window)
  const outsideItems = items.filter(item => !item.in_window)
  const reference = cases.data?.reference_date ?? summary.data?.reference_date
  const windowDays = filters.windowDays
  const weekOptions = useMemo(() => recentEpiWeeks(current?.start, 8), [current?.start])
  const weekRange = summaryData?.current_epi_week ? formatRange(summaryData.current_epi_week.start, summaryData.current_epi_week.end) : ''
  const neighborhoodItems = neighborhoods.data?.items ?? []
  const fictitious = items.some(item => item.is_fictitious)
  const detailItem = selectedId ? detail.data : null
  const detailInWindow = detailItem && reference ? inWindowOn(detailItem.confirmed_on, reference, windowDays) : null
  const lastLoad = summaryData?.last_load

  return <main className="admin-page admin-situacion">
    <ScreenHeader className="situation-header" breadcrumb={[{ label: 'Operación' }, { label: 'Situación actual' }]} title="Mapa de situación actual"
      subtitle="Casos confirmados cargados por el equipo, visibles durante su ventana de transmisión. Uso interno: la ubicación de casos nunca se publica."
      crumbAside={fictitious && <Badge tone="warn" className="situation-fictitious">Datos ficticios</Badge>}
      aside={<>
        <span className="situation-soon">
          <UiButton disabled title={SOON}>Subir Excel SISA</UiButton>
          <UiButton variant="primary" disabled title={SOON}>Cargar caso</UiButton>
          <small>Carga manual y Excel SISA: próximas iteraciones.</small>
        </span>
      </>}/>

    {(boot.error && !isSessionError(boot.error)) && <Notice tone="danger" icon={null} role="alert" className="situation-error">
      <p>No pudimos cargar el resumen: {boot.error.message}</p><UiButton onClick={retryAll}>Reintentar</UiButton>
    </Notice>}
    {boot.data && !boot.data.current_epi_week && <Notice tone="warn" icon={null} role="status" className="situation-error">
      <p>{calendarNoticeText(boot.data.calendar_limit)}</p>
    </Notice>}

    <section className="situation-kpis" aria-label="Indicadores">
      <Kpi label="Casos activos en ventana" value={summaryData ? summaryData.active_in_window : null} loading={summary.loading}
        note={summaryData ? `Confirmados en los últimos ${summaryData.window_days} días` : 'Confirmados en la ventana elegida'}/>
      <Kpi label="Semana epidemiológica" value={summaryData ? (summaryData.current_epi_week ? `SE ${summaryData.current_epi_week.epi_week}` : 'Sin SE') : null}
        loading={summary.loading} note={weekRange || 'Fuera del calendario validado'} wide/>
      <Kpi label="Barrios con casos" value={summaryData ? summaryData.neighborhoods_with_cases : null} loading={summary.loading}
        note={summaryData ? `de ${summaryData.neighborhoods_total} barrios de la capa` : ' '}/>
      <Kpi label="Última carga" value={lastLoad ? formatArgentinaDateTime(lastLoad.at) : summaryData ? 'Sin cargas' : null} loading={summary.loading}
        note={lastLoad ? (lastLoad.origin === 'excel_sisa' ? `Excel SISA${lastLoad.rows != null ? ` · ${lastLoad.rows} filas válidas` : ''}` : 'Carga manual') : ' '}/>
    </section>

    <Card as="section" className="situation-filters" aria-label="Filtros del mapa"
      actions={<UiButton onClick={clearFilters}>Limpiar filtros</UiButton>}>
      <div className="situation-filter-grid">
          <div className="situation-field">
          <label>
            <span>Semana epidemiológica</span>
            <select value={byDate ? shownKey : selectedKey} disabled={!current || byDate} onChange={event => changeFilters({ epiKey: event.target.value })}>
              {byDate
                ? <option value={shownKey}>{shownWeek ? epiLabel(shownWeek.epi_year, shownWeek.epi_week) : summary.loading ? 'Cargando…' : 'Sin SE'}</option>
                : <>
                  {weekOptions.map(week => <option key={week.key} value={week.key}>{week.label}</option>)}
                  {selectedKey && !weekOptions.some(week => week.key === selectedKey) && <option value={selectedKey}>{epiLabel(selectedYear, selectedNumber)}</option>}
                </>}
            </select>
          </label>
          <small>{byDate
            ? (weekRange ? `Según «Hasta»: ${weekRange}` : summary.loading ? 'Cargando…' : 'Según «Hasta»: fuera del calendario validado')
            : (weekRange || (boot.data && !current ? WEEK_OUTSIDE_CALENDAR : 'Cargando semanas…'))}</small>
        </div>

        <fieldset className="situation-field situation-dates">
          <legend>Confirmados entre</legend>
          <div className="situation-date-pair">
            <label>Desde<input type="date" value={filters.confirmedFrom} max={today} onChange={event => changeFilters({ confirmedFrom: event.target.value })}/></label>
            <label>Hasta<input type="date" value={filters.confirmedTo} min={filters.confirmedFrom || undefined} max={today} onChange={event => changeFilters({ confirmedTo: event.target.value })}/></label>
          </div>
          <small aria-live="polite">{invalidDates ? 'La fecha Desde no puede ser posterior a Hasta.' : filters.confirmedTo ? `Hasta ${formatDate(filters.confirmedTo)}` : 'Vacío: se usa la SE elegida.'}</small>
        </fieldset>

        <fieldset className="situation-field situation-window">
          <legend>Ventana de transmisión (días) <Badge tone="warn" className="situation-validate">A validar</Badge></legend>
          <div className="situation-segmented" role="group" aria-label="Ventana de transmisión en días">
            {WINDOW_OPTIONS.map(days => <button key={days} type="button" aria-pressed={windowDays === days} onClick={() => changeFilters({ windowDays: days })}>{days}</button>)}
          </div>
          <small>Por defecto {WINDOW_DAYS.default} · rango a chequear {WINDOW_DAYS.min}–{WINDOW_DAYS.max}</small>
        </fieldset>

        <div className="situation-field">
          <label>
            <span>Barrio</span>
            <select value={filters.neighborhoodId} disabled={neighborhoods.loading} onChange={event => changeFilters({ neighborhoodId: event.target.value })}>
              <option value="">Todos los barrios</option>
              {neighborhoodItems.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <small>{neighborhoods.error ? 'No pudimos cargar los barrios.' : `${neighborhoodItems.length} barrios en la capa`}</small>
        </div>
      </div>
    </Card>

    {cases.error && !isSessionError(cases.error) && <Notice tone="danger" icon={null} role="alert" className="situation-error">
      <p>No pudimos cargar los casos: {cases.error.message}</p><UiButton onClick={retryAll}>Reintentar</UiButton>
    </Notice>}
    {invalidDates && <Notice tone="warn" icon={null} role="alert" className="situation-error"><p>Revisá las fechas: «Desde» no puede ser posterior a «Hasta».</p></Notice>}

    <div className="situation-layout">
      <section className="situation-map-card" aria-busy={cases.loading} aria-label="Mapa">
        {cases.loading && <p role="status" className="situation-status">Cargando casos…</p>}
        <SituationMap cases={items} neighborhoods={neighborhoods.data?.geojson} selectedId={selectedId} onSelect={id => { setSelectedId(id); setConfirming(false); setWithdrawError('') }}
          layers={layers} onLayerChange={changeLayers} fictitious={fictitious}/>
      </section>

      <aside className="situation-side" aria-label="Clima y casos">
        <Card as="section" className="situation-weather" title={shownNumber ? `Clima · SE ${shownNumber}` : 'Clima'} titleId="situation-weather-title" level={2}
          actions={shownYear ? <UiButton onClick={() => setDialogOpen(true)}>Cargar clima</UiButton> : null}>
          <p className="situation-muted">Ciudad de La Rioja · por semana, no por caso</p>
          {weather.error && !isSessionError(weather.error) && <Notice tone="danger" icon={null} role="alert"><p>No pudimos cargar el clima: {weather.error.message}</p></Notice>}
          {!shownYear ? (byDate && summary.loading ? <p role="status">Cargando clima…</p> : <p className="situation-empty-line">Sin semana epidemiológica validada: el clima se carga por SE.</p>)
            : weather.loading ? <p role="status">Cargando clima…</p>
            : weather.data ? <dl className="situation-weather-values">
              <div><dt><WeatherIcon name="temp"/>Temp. máx / mín</dt><dd className="mono">{decimalText(weather.data.temp_max)}° / {decimalText(weather.data.temp_min)}°</dd></div>
              <div><dt><WeatherIcon name="temp"/>Temp. media</dt><dd className="mono">{decimalText(weather.data.temp_mean)} °C</dd></div>
              <div><dt><WeatherIcon name="rain"/>Precipitación</dt><dd className="mono">{weather.data.rain ? `Sí${weather.data.rain_days != null ? ` · ${weather.data.rain_days} días` : ''}` : 'No'}</dd></div>
              <div><dt><WeatherIcon name="humidity"/>Humedad media</dt><dd className="mono">{decimalText(weather.data.humidity_mean)} %</dd></div>
              <div className="situation-weather-source"><dt>Fuente</dt><dd>{weather.data.source}</dd></div>
            </dl>
            : !weather.error && <p className="situation-empty-line">Sin datos de clima para esta SE.</p>}
        </Card>

        {detailItem || selectedId ? <CaseDetailCard
          item={detailItem} loading={detail.loading} error={detail.error && !isSessionError(detail.error) ? detail.error.message : ''}
          windowDays={windowDays} inWindow={detailInWindow}
          confirming={confirming} withdrawing={withdrawing} withdrawError={withdrawError}
          onClose={() => { setSelectedId(null); setConfirming(false); setWithdrawError('') }}
          onAsk={() => setConfirming(true)} onCancel={() => setConfirming(false)} onConfirm={withdraw}/>
          : <CaseListCard items={inWindow} outside={layers.outside ? outsideItems : []} loading={cases.loading} windowDays={windowDays}
            onSelect={id => { setSelectedId(id); setConfirming(false) }}/>}
      </aside>
    </div>

    {dialogOpen && shownYear && <SituationWeatherDialog epiYear={shownYear} epiWeek={shownNumber} initial={weather.data}
      onClose={() => setDialogOpen(false)} onSave={saveWeather}/>}
  </main>
}

function Kpi({ label, value, note, loading, wide }) {
  return <section className={wide ? 'ui-card situation-kpi situation-kpi-wide' : 'ui-card situation-kpi'} aria-label={label}>
    <p className="situation-kpi-label">{label}</p>
    <p className="situation-kpi-value mono">{loading && value == null ? '…' : value ?? '—'}</p>
    <p className="situation-muted">{note}</p>
  </section>
}

// Iconos de trazo para la tarjeta de clima (sin emojis). Decorativos: el texto de cada dato ya los nombra.
const WEATHER_ICON_PATHS = {
  temp: ['M14 14.76V3.5a2.5 2.5 0 0 0-5 0v11.26a4.5 4.5 0 1 0 5 0z'],
  rain: ['M16 13v8', 'M8 13v8', 'M12 15v8', 'M20 16.58A5 5 0 0 0 18 7h-1.26A8 8 0 1 0 4 15.25'],
  humidity: ['M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z'],
}
function WeatherIcon({ name }) {
  return <svg className="situation-weather-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {WEATHER_ICON_PATHS[name].map(d => <path key={d} d={d}/>)}
  </svg>
}

// Una fila de la lista con su punto de estado (activo o fuera de ventana: forma y color, y texto en la insignia).
function CaseRow({ item, inWindow, onSelect }) {
  return <li>
    <button type="button" className="situation-case-item" onClick={() => onSelect(item.id)}>
      <span className="situation-case-title"><span className={`situation-dot ${inWindow ? 'situation-dot-active' : 'situation-dot-outside'}`} aria-hidden="true"/>Caso #{item.id} · {item.neighborhood ? item.neighborhood.name : 'Sin barrio'}</span>
      <span className="situation-case-meta mono">Conf. {formatShortDate(item.confirmed_on)} · SE {item.epi_week} · hasta {formatShortDate(item.window_ends_on)}</span>
      <span className="situation-case-badges">
        {!inWindow && <Badge tone="neutral">Fuera de ventana</Badge>}
        <Badge tone={item.origin === 'excel_sisa' ? 'info' : 'neutral'}>{item.origin === 'excel_sisa' ? 'Excel SISA' : 'Manual'}</Badge>
      </span>
    </button>
  </li>
}

// A1: casos en la ventana, ordenados por fecha de confirmación (los da la API). A3: estado vacío.
// Con «mostrar fuera de ventana» esos casos van en su propia sección, alcanzables por teclado.
function CaseListCard({ items, outside, loading, windowDays, onSelect }) {
  const title = useId()
  const outsideTitle = useId()
  return <Card as="section" className="situation-cases" title={`Casos en la ventana (${items.length})`} titleId={title} level={2}>
    <p className="situation-muted">Ordenados por fecha de confirmación</p>
    {!loading && items.length === 0 ? <div className="situation-empty" role="status">
      <h3>No hay casos confirmados en los últimos {windowDays} días.</h3>
      <p>Cargá un caso o subí un Excel SISA. Si esperabas ver casos, revisá la semana y la ventana elegidas.</p>
      <div className="situation-empty-actions">
        <UiButton disabled title={SOON}>Cargar caso</UiButton>
        <UiButton disabled title={SOON}>Subir Excel SISA</UiButton>
      </div>
    </div> : <ul className="situation-case-list" aria-label="Casos en la ventana">
      {items.map(item => <CaseRow key={item.id} item={item} inWindow onSelect={onSelect}/>)}
    </ul>}
    {outside.length > 0 && <section className="situation-outside" aria-labelledby={outsideTitle}>
      <h3 id={outsideTitle}>Fuera de ventana ({outside.length})</h3>
      <ul className="situation-case-list" aria-label="Casos fuera de ventana">
        {outside.map(item => <CaseRow key={item.id} item={item} inWindow={false} onSelect={onSelect}/>)}
      </ul>
    </section>}
  </Card>
}

// A2: detalle del caso seleccionado, con «Quitar del mapa» y confirmación antes del PATCH.
function CaseDetailCard({ item, loading, error, windowDays, inWindow, confirming, withdrawing, withdrawError, onClose, onAsk, onCancel, onConfirm }) {
  const title = useId()
  if (loading && !item) return <Card as="section" className="situation-detail" title="Caso" titleId={title} level={2}><p role="status">Cargando detalle del caso…</p></Card>
  if (error) return <Card as="section" className="situation-detail" title="Caso" titleId={title} level={2}>
    <Notice tone="danger" icon={null} role="alert"><p>No pudimos cargar el caso: {error}</p></Notice>
    <UiButton onClick={onClose}>Volver a la lista</UiButton>
  </Card>
  if (!item) return null
  const windowEnd = addDays(item.confirmed_on, windowDays)
  return <Card as="section" className="situation-detail" aria-labelledby={title} titleId={title} level={2}
    title={`Caso #${item.id}`}
    actions={<button type="button" className="situation-dialog-close" aria-label="Cerrar detalle" onClick={onClose}>×</button>}>
    <p className="situation-muted">Seleccionado en el mapa</p>
    <div className="situation-badges">
      {inWindow !== null && <Badge tone={inWindow ? 'ok' : 'neutral'}>{inWindow ? 'En ventana' : 'Fuera de ventana'}</Badge>}
      <Badge tone={item.origin === 'excel_sisa' ? 'info' : 'neutral'}>{item.origin === 'excel_sisa' ? 'Excel SISA' : 'Manual'}</Badge>
    </div>
    <dl className="situation-facts">
      <div><dt>Dirección</dt><dd>{item.address}</dd></div>
      <div><dt>Barrio</dt><dd>{item.neighborhood ? item.neighborhood.name : 'Sin barrio'}</dd></div>
      <div><dt>Coordenadas</dt><dd className="mono">{item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}</dd></div>
      <div><dt>Confirmación</dt><dd className="mono">{formatDate(item.confirmed_on)} · SE {item.epi_week}</dd></div>
      <div><dt>Fin de ventana</dt><dd className="mono">{formatDate(windowEnd)} ({windowDays} días)</dd></div>
      <div><dt>Clasificación</dt><dd>{item.classification === 'confirmado' ? 'Confirmado' : item.classification}</dd></div>
      <div><dt>Origen</dt><dd>{originText(item)}</dd></div>
    </dl>
    {inWindow === false && <p className="situation-muted">Está fuera de la ventana elegida: no cuenta en los indicadores.</p>}
    {confirming ? <div className="situation-confirm" role="group" aria-label="Confirmar quitar del mapa">
      <p>¿Quitar el caso #{item.id} del mapa? Deja de contarse en la ventana. El registro queda guardado y auditado.</p>
      <div className="situation-empty-actions">
        <UiButton className="situation-danger" onClick={onConfirm} disabled={withdrawing}>{withdrawing ? 'Quitando…' : 'Sí, quitar del mapa'}</UiButton>
        <UiButton onClick={onCancel} disabled={withdrawing}>Cancelar</UiButton>
      </div>
    </div> : <div className="situation-empty-actions">
      <button type="button" className="situation-withdraw" onClick={onAsk}>Quitar del mapa</button>
    </div>}
    {withdrawError && <Notice tone="danger" icon={null} role="alert"><p>{withdrawError}</p></Notice>}
  </Card>
}
