import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import AdminLayout from '../components/AdminLayout'
import AdminLoginForm from '../components/AdminLoginForm'
import { Badge, Card, Notice, ScreenHeader, UiButton } from '../components/AdminUI'
import SituationMap from '../components/SituationMap'
import SituationWeatherDialog from '../components/SituationWeatherDialog'
import { useLoad } from '../components/useLoad'
import { endSession, readSession, sessionExpired } from '../services/adminSession.mjs'
import { apiRequest } from '../services/citizenReports'
import {
  addDays, argentinaToday, calendarNoticeText, casesInNeighborhood, casesText, countText, createSituationApi, decimalText, epiLabel,
  formatArgentinaDateTime, formatDate, formatRange, formatShortDate, inWindowOn, isSessionError, mapSelectionFrom, originText,
  WEEK_OUTSIDE_CALENDAR, weekSummary, wholeYearLabel, WINDOW_DAYS, yearIndicators, yearOptions, yearWeekOptions,
} from '../services/situation.mjs'
import './AdminSituacion.css'

// Administración · Situación actual (Iteración A, pantallas A1–A4; enlaces a la carga de B). Sólo consume /api/v1/admin/situation.
const api = createSituationApi(apiRequest)
const EXPIRED = 'La sesión venció. Ingresá nuevamente.'
const REVOKED = 'La sesión venció, fue revocada o ya no tiene permisos. Ingresá nuevamente.'
// `wholeYear`: año cuya vista completa está abierta (null = vista de una semana).
const DEFAULT_FILTERS = { wholeYear: null, epiKey: '', confirmedFrom: '', confirmedTo: '', windowDays: WINDOW_DAYS.default, neighborhoodId: '' }
const DEFAULT_LAYERS = { cases: true, neighborhoods: true, outside: false }
const WINDOW_OPTIONS = [8, 9, 10, 11, 12]
const NO_ITEMS = []
const WEEK_ONLY = 'Se aplica al elegir una semana'
const ALL_WEEKS = 'todas'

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
  // Llegada desde la carga (B3 «Ver en el mapa», edición guardada): ?caso=ID&se=AAAA-SE, y aviso por estado de navegación.
  // ?anio=AAAA abre el año completo.
  const [searchParams] = useSearchParams()
  const { state: navigationState } = useLocation()
  const [arrival] = useState(() => ({ ...mapSelectionFrom(searchParams), saved: navigationState?.saved || '' }))
  const [filters, setFilters] = useState(() => ({ ...DEFAULT_FILTERS, epiKey: arrival.epiKey, wholeYear: arrival.year }))
  const [layers, setLayers] = useState(DEFAULT_LAYERS)
  const [selectedId, setSelectedId] = useState(arrival.caseId)
  const [savedNotice, setSavedNotice] = useState(arrival.saved)
  const [confirming, setConfirming] = useState(false)
  const [withdrawing, setWithdrawing] = useState(false)
  const [withdrawError, setWithdrawError] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  // Posición de la lista del panel (ref de la página) y clave de los filtros que la definen: si cambian, la lista empieza arriba.
  const listScroll = useRef({ key: '', top: 0 })
  const saveListScroll = useCallback((key, top) => { listScroll.current = { key, top } }, [])
  const savedListScroll = useCallback(key => (listScroll.current.key === key ? listScroll.current.top : 0), [])

  // Semana actual (sin filtros): punto de partida del selector de SE.
  const bootLoad = useCallback(signal => api.summary(token, {}, { signal }), [token])
  const boot = useLoad(bootLoad)
  const booted = Boolean(boot.data)
  const current = boot.data?.current_epi_week
  const { wholeYear } = filters
  const listKey = [wholeYear ?? '', filters.epiKey, filters.confirmedFrom, filters.confirmedTo, filters.windowDays, filters.neighborhoodId, layers.outside].join('|')
  const selectedKey = wholeYear ? '' : filters.epiKey || (current ? `${current.epi_year}-${current.epi_week}` : '')
  const [selectedYear, selectedNumber] = selectedKey ? selectedKey.split('-').map(Number) : [null, null]
  const invalidDates = Boolean(filters.confirmedFrom && filters.confirmedTo && filters.confirmedFrom > filters.confirmedTo)
  // Con «Hasta» (y fechas válidas), la fecha manda: el backend toma la SE de esa fecha (acotada a hoy) y el selector queda fijo.
  const byDate = Boolean(filters.confirmedTo) && !invalidDates
  const today = argentinaToday()

  // Sin SE (la fecha de hoy quedó fuera del calendario validado) los casos se piden por fecha.
  // En la vista anual no se pide el período. Depende de `booted` y no de los datos del resumen inicial, para que
  // recargarlo (al quitar un caso) no vacíe el mapa.
  const periodFilters = useMemo(() => (!booted || wholeYear || invalidDates ? null : {
    ...(selectedYear && !byDate ? { epi_year: selectedYear, epi_week: selectedNumber } : {}),
    window_days: filters.windowDays, confirmed_from: filters.confirmedFrom, confirmed_to: filters.confirmedTo,
  }), [booted, wholeYear, selectedYear, selectedNumber, byDate, invalidDates, filters.windowDays, filters.confirmedFrom, filters.confirmedTo])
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
  const weeksLoad = useCallback(signal => api.weeks(token, { signal }), [token])
  const yearLoad = useCallback(signal => api.yearCases(token, wholeYear, { signal }), [token, wholeYear])
  const weeks = useLoad(weeksLoad)
  const year = useLoad(wholeYear ? yearLoad : null)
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

  const sessionFailed = [boot.error, weeks.error, year.error, summary.error, cases.error, neighborhoods.error, weather.error, detail.error].some(isSessionError)
  useEffect(() => { if (sessionFailed) onSessionError(REVOKED) }, [sessionFailed, onSessionError])

  // El caso elegido se conserva al cambiar filtros: su detalle sigue disponible aunque salga de la lista.
  function changeFilters(patch) {
    setFilters(value => ({ ...value, ...patch }))
    setConfirming(false); setWithdrawError('')
  }
  function showYear(value) {
    changeFilters({ wholeYear: value, epiKey: '', confirmedFrom: '', confirmedTo: '' })
  }
  function showWeek(key) {
    changeFilters({ wholeYear: null, epiKey: key })
  }
  function selectCase(id) {
    setSelectedId(id); setConfirming(false); setWithdrawError('')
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
      cases.reload(); summary.reload(); boot.reload(); weeks.reload(); year.reload()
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

  // Año completo: el barrio filtra en el cliente el mapa y el resumen; los indicadores son de toda la ciudad.
  const yearItems = year.data?.items ?? NO_ITEMS
  const yearShown = useMemo(() => casesInNeighborhood(yearItems, filters.neighborhoodId), [yearItems, filters.neighborhoodId])
  const indicators = year.data ? yearIndicators(yearItems) : null

  const items = cases.data?.items ?? []
  const inWindow = items.filter(item => item.in_window)
  const outsideItems = items.filter(item => !item.in_window)
  const reference = cases.data?.reference_date ?? summary.data?.reference_date
  const windowDays = filters.windowDays
  // Selectores: con «Hasta» quedan fijos en la SE de esa fecha.
  const yearValue = byDate ? shownYear : wholeYear ?? selectedYear
  const weekList = weeks.data?.items ?? null
  const years = yearOptions(weekList, current?.epi_year, yearValue)
  const weekChoices = yearValue ? yearWeekOptions(weekList, yearValue, current, selectedNumber) : []
  const weekRange = summaryData?.current_epi_week ? formatRange(summaryData.current_epi_week.start, summaryData.current_epi_week.end) : ''
  const neighborhoodItems = neighborhoods.data?.items ?? []
  const fictitious = (wholeYear ? yearItems : items).some(item => item.is_fictitious)
  const detailItem = selectedId ? detail.data : null
  const detailInWindow = detailItem && reference ? inWindowOn(detailItem.confirmed_on, reference, windowDays) : null
  const lastSummary = wholeYear ? boot.data : summaryData
  const lastLoad = lastSummary?.last_load
  const mapLoading = wholeYear ? year.loading : cases.loading
  const weekHelp = byDate
    ? (weekRange ? `Según «Hasta»: ${weekRange}` : summary.loading ? 'Cargando…' : 'Según «Hasta»: fuera del calendario validado')
    : wholeYear ? `Año epidemiológico ${wholeYear} completo`
    : weekRange || (boot.data && !current ? WEEK_OUTSIDE_CALENDAR : 'Cargando semanas…')

  return <main className="admin-page admin-situacion">
    <ScreenHeader className="situation-header" breadcrumb={[{ label: 'Operación' }, { label: 'Situación actual' }]} title="Mapa de situación actual"
      subtitle="Casos confirmados cargados por el equipo, visibles durante su ventana de transmisión. Uso interno: la ubicación de casos nunca se publica."
      crumbAside={fictitious && <Badge tone="warn" className="situation-fictitious">Datos ficticios</Badge>}
      aside={<span className="situation-actions">
        <UiButton to="/admin/situacion/publico">Así lo verá el público</UiButton>
        <UiButton to="/admin/situacion/excel">Subir Excel SISA</UiButton>
        <UiButton variant="primary" to="/admin/situacion/cargar">Cargar caso</UiButton>
      </span>}/>

    {savedNotice && <Notice tone="info" icon={null} role="status" className="situation-error">
      <p>{savedNotice}</p><UiButton onClick={() => setSavedNotice('')}>Cerrar aviso</UiButton>
    </Notice>}
    {(boot.error && !isSessionError(boot.error)) && <Notice tone="danger" icon={null} role="alert" className="situation-error">
      <p>No pudimos cargar el resumen: {boot.error.message}</p><UiButton onClick={retryAll}>Reintentar</UiButton>
    </Notice>}
    {boot.data && !boot.data.current_epi_week && <Notice tone="warn" icon={null} role="status" className="situation-error">
      <p>{calendarNoticeText(boot.data.calendar_limit)}</p>
    </Notice>}

    {weeks.error && !isSessionError(weeks.error) && <Notice tone="danger" icon={null} role="alert" className="situation-error">
      <p>No pudimos cargar las semanas con casos: {weeks.error.message}</p><UiButton onClick={weeks.reload}>Reintentar</UiButton>
    </Notice>}

    <section className="situation-kpis" aria-label="Indicadores">
      {wholeYear ? <>
        <Kpi label="Casos del año" value={indicators ? countText(indicators.cases) : null} loading={year.loading} note={`Año epidemiológico ${wholeYear}`}/>
        <Kpi label="Semanas con casos" value={indicators ? indicators.weeks : null} loading={year.loading} note={`Semanas epidemiológicas de ${wholeYear}`} wide/>
        <Kpi label="Barrios con casos" value={indicators ? indicators.neighborhoods : null} loading={year.loading}
          note={boot.data ? `de ${boot.data.neighborhoods_total} barrios de la capa` : ' '}/>
      </> : <>
      <Kpi label="Casos activos en ventana" value={summaryData ? summaryData.active_in_window : null} loading={summary.loading}
        note={summaryData ? `Confirmados en los últimos ${summaryData.window_days} días` : 'Confirmados en la ventana elegida'}/>
      <Kpi label="Semana epidemiológica" value={summaryData ? (summaryData.current_epi_week ? `SE ${summaryData.current_epi_week.epi_week}` : 'Sin SE') : null}
        loading={summary.loading} note={weekRange || 'Fuera del calendario validado'} wide/>
      <Kpi label="Barrios con casos" value={summaryData ? summaryData.neighborhoods_with_cases : null} loading={summary.loading}
        note={summaryData ? `de ${summaryData.neighborhoods_total} barrios de la capa` : ' '}/>
      </>}
      <Kpi label="Última carga" value={lastLoad ? formatArgentinaDateTime(lastLoad.at) : lastSummary ? 'Sin cargas' : null} loading={wholeYear ? boot.loading : summary.loading}
        note={lastLoad ? (lastLoad.origin === 'excel_sisa' ? `Excel SISA${lastLoad.rows != null ? ` · ${lastLoad.rows} filas válidas` : ''}` : 'Carga manual') : ' '}/>
    </section>

    <Card as="section" className="situation-filters" aria-label="Filtros del mapa">
      <div className="situation-filter-grid">
        <div className="situation-field">
          <label>
            <span>Año</span>
            <select id="situation-year" value={yearValue ?? ''} disabled={!boot.data || byDate} onChange={event => { if (event.target.value) showYear(Number(event.target.value)) }}>
              {!yearValue && (byDate ? <option value="">{summary.loading ? 'Cargando…' : 'Sin SE'}</option> : <option value="">Elegí un año</option>)}
              {(byDate ? (shownYear ? [shownYear] : []) : years).map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
          <label>
            <span>Semana epidemiológica</span>
            <select id="situation-week" value={byDate ? shownKey : wholeYear ? ALL_WEEKS : selectedKey} disabled={!boot.data || byDate || !yearValue} aria-describedby="situation-week-help"
              onChange={event => { if (event.target.value === ALL_WEEKS) showYear(yearValue); else showWeek(event.target.value) }}>
              {byDate
                ? <option value={shownKey}>{shownWeek ? epiLabel(shownWeek.epi_year, shownWeek.epi_week) : summary.loading ? 'Cargando…' : 'Sin SE'}</option>
                : yearValue ? <>
                  <option value={ALL_WEEKS}>{wholeYearLabel(weekList, yearValue)}</option>
                  {weekChoices.map(week => <option key={week.key} value={week.key}>{week.label}</option>)}
                </> : boot.data && <option value="">Sin SE</option>}
            </select>
          </label>
          <small>{weekHelp}</small>
        </div>
        <p id="situation-week-help" className="situation-quantities">Cantidades: casos propios de cada semana en toda la ciudad. El mapa semanal usa la ventana.</p>

        <fieldset className="situation-field situation-dates">
          <legend>Confirmados entre</legend>
          <div className="situation-date-pair">
            <label>Desde<input type="date" value={filters.confirmedFrom} max={today} disabled={Boolean(wholeYear)} onChange={event => changeFilters({ confirmedFrom: event.target.value })}/></label>
            <label>Hasta<input type="date" value={filters.confirmedTo} min={filters.confirmedFrom || undefined} max={today} disabled={Boolean(wholeYear)} onChange={event => changeFilters({ confirmedTo: event.target.value })}/></label>
          </div>
          <small aria-live="polite">{wholeYear ? WEEK_ONLY : invalidDates ? 'La fecha Desde no puede ser posterior a Hasta.' : filters.confirmedTo ? `Hasta ${formatDate(filters.confirmedTo)}` : 'Vacío: se usa la SE elegida.'}</small>
        </fieldset>

        <fieldset className="situation-field situation-window">
          <legend>Ventana de transmisión (días) <Badge tone="warn" className="situation-validate">A validar</Badge></legend>
          <div className="situation-segmented" role="group" aria-label="Ventana de transmisión en días">
            {WINDOW_OPTIONS.map(days => <button key={days} type="button" aria-pressed={windowDays === days} disabled={Boolean(wholeYear)} onClick={() => changeFilters({ windowDays: days })}>{days}</button>)}
          </div>
          <small>{wholeYear ? WEEK_ONLY : `Por defecto ${WINDOW_DAYS.default} · rango a chequear ${WINDOW_DAYS.min}–${WINDOW_DAYS.max}`}</small>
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
          <UiButton className="situation-clear" onClick={clearFilters}>Limpiar filtros</UiButton>
        </div>
      </div>
    </Card>

    {cases.error && !isSessionError(cases.error) && <Notice tone="danger" icon={null} role="alert" className="situation-error">
      <p>No pudimos cargar los casos: {cases.error.message}</p><UiButton onClick={retryAll}>Reintentar</UiButton>
    </Notice>}
    {wholeYear && year.error && !isSessionError(year.error) && <Notice tone="danger" icon={null} role="alert" className="situation-error">
      <p>No pudimos cargar los casos de {wholeYear}: {year.error.message}</p><UiButton onClick={year.reload}>Reintentar</UiButton>
    </Notice>}
    {invalidDates && <Notice tone="warn" icon={null} role="alert" className="situation-error"><p>Revisá las fechas: «Desde» no puede ser posterior a «Hasta».</p></Notice>}

    <div className="situation-layout">
      <section className="situation-map-card" aria-busy={mapLoading} aria-label="Mapa">
        {mapLoading && <p role="status" className="situation-status">Cargando casos…</p>}
        <SituationMap cases={wholeYear ? yearShown : items} neighborhoods={neighborhoods.data?.geojson} selectedId={selectedId} onSelect={selectCase}
          layers={layers} onLayerChange={changeLayers} fictitious={fictitious} yearKey={wholeYear ? `${wholeYear}|${filters.neighborhoodId}` : null}/>
        {wholeYear && year.data && <p className="situation-map-count" role="status">{casesText(layers.cases ? yearShown.length : 0)} en el mapa</p>}
      </section>

      <aside className="situation-side" aria-label="Clima y casos">
        {wholeYear ? <Card as="section" className="situation-weather" title="Clima" titleId="situation-weather-title" level={2}>
          <p className="situation-muted">Ciudad de La Rioja · por semana, no por caso</p>
          <p className="situation-empty-line">Elegí una semana para ver su clima</p>
        </Card> : <Card as="section" className="situation-weather" title={shownNumber ? `Clima · SE ${shownNumber}` : 'Clima'} titleId="situation-weather-title" level={2}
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
        </Card>}

        {detailItem || selectedId ? <CaseDetailCard
          item={detailItem} loading={detail.loading} error={detail.error && !isSessionError(detail.error) ? detail.error.message : ''}
          windowDays={windowDays} inWindow={detailInWindow} yearView={Boolean(wholeYear)}
          confirming={confirming} withdrawing={withdrawing} withdrawError={withdrawError}
          onClose={() => { setSelectedId(null); setConfirming(false); setWithdrawError('') }}
          onAsk={() => setConfirming(true)} onCancel={() => setConfirming(false)} onConfirm={withdraw}/>
          : wholeYear ? <WeekSummaryCard year={wholeYear} rows={weekSummary(yearShown)} inNeighborhood={Boolean(filters.neighborhoodId)} loaded={Boolean(year.data)} loading={year.loading} listKey={listKey} saveScroll={saveListScroll} savedScroll={savedListScroll}
            onSelect={key => { showWeek(key); document.getElementById('situation-week')?.focus() }}/>
          : <CaseListCard items={inWindow} outside={layers.outside ? outsideItems : []} loading={cases.loading} windowDays={windowDays} listKey={listKey} saveScroll={saveListScroll} savedScroll={savedListScroll}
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

// Barra propia de una lista del panel. Al montarse (al cerrar un caso) recupera su posición sólo si la clave de los filtros
// no cambió; si cambió, empieza arriba. Cada desplazamiento la guarda con la clave actual (saveScroll), así también
// sirve cuando el caso se elige en el mapa.
function useListScroll(ref, key, savedScroll, saveScroll) {
  useLayoutEffect(() => {
    const top = savedScroll(key)
    saveScroll(key, top)
    if (ref.current) ref.current.scrollTop = top
  }, [ref, key, savedScroll, saveScroll])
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
// Las filas y esa sección van en un solo contenedor con barra propia; el título y el estado vacío quedan afuera.
function CaseListCard({ items, outside, loading, windowDays, listKey, saveScroll, savedScroll, onSelect }) {
  const title = useId()
  const outsideTitle = useId()
  const listRef = useRef(null)
  useListScroll(listRef, listKey, savedScroll, saveScroll)
  return <Card as="section" className="situation-cases" title={`Casos en la ventana (${items.length})`} titleId={title} level={2}>
    <p className="situation-muted">Ordenados por fecha de confirmación</p>
    {!loading && items.length === 0 && <div className="situation-empty" role="status">
      <h3>No hay casos confirmados en los últimos {windowDays} días.</h3>
      <p>Cargá un caso o subí un Excel SISA. Si esperabas ver casos, revisá la semana y la ventana elegidas.</p>
      <div className="situation-empty-actions">
        <UiButton variant="primary" to="/admin/situacion/cargar">Cargar caso</UiButton>
        <UiButton to="/admin/situacion/excel">Subir Excel SISA</UiButton>
      </div>
    </div>}
    {(items.length > 0 || outside.length > 0) && <div className="situation-list-scroll" ref={listRef} onScroll={event => saveScroll(listKey, event.currentTarget.scrollTop)}>
      {items.length > 0 && <ul className="situation-case-list" aria-label="Casos en la ventana">
        {items.map(item => <CaseRow key={item.id} item={item} inWindow onSelect={onSelect}/>)}
      </ul>}
      {outside.length > 0 && <section className="situation-outside" aria-labelledby={outsideTitle}>
        <h3 id={outsideTitle}>Fuera de ventana ({outside.length})</h3>
        <ul className="situation-case-list" aria-label="Casos fuera de ventana">
          {outside.map(item => <CaseRow key={item.id} item={item} inWindow={false} onSelect={onSelect}/>)}
        </ul>
      </section>}
    </div>}
  </Card>
}

// Vista anual: una fila (botón) por semana; al elegirla se abre la vista de esa semana.
function WeekSummaryCard({ year, rows, inNeighborhood, loaded, loading, listKey, saveScroll, savedScroll, onSelect }) {
  const title = useId()
  const listRef = useRef(null)
  useListScroll(listRef, listKey, savedScroll, saveScroll)
  return <Card as="section" className="situation-cases situation-weeks" title="Casos por semana" titleId={title} level={2}>
    <p className="situation-muted">De la más reciente a la más antigua</p>
    {loading && <p role="status">Cargando casos…</p>}
    {loaded && (rows.length === 0 ? <div className="situation-empty" role="status"><h3>No hay casos confirmados en {year}{inNeighborhood ? ' en este barrio' : ''}.</h3></div>
      : <div className="situation-list-scroll" ref={listRef} onScroll={event => saveScroll(listKey, event.currentTarget.scrollTop)}>
        <ul className="situation-case-list" aria-label="Casos por semana">
          {rows.map(row => <li key={row.key}>
            <button type="button" className="situation-case-item" onClick={() => onSelect(row.key)}>
              <span className="situation-case-title">SE {row.epi_week}</span>
              <span className="situation-case-meta mono">{formatRange(row.start, row.end)}</span>
              <span className="situation-case-badges"><Badge tone="neutral">{casesText(row.cases)}</Badge></span>
            </button>
          </li>)}
        </ul>
      </div>)}
  </Card>
}

// A2: detalle del caso seleccionado, con «Quitar del mapa» y confirmación antes del PATCH.
// En la vista anual (`yearView`) no hay insignia ni textos sobre la ventana.
function CaseDetailCard({ item, loading, error, windowDays, inWindow, yearView, confirming, withdrawing, withdrawError, onClose, onAsk, onCancel, onConfirm }) {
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
      {!yearView && inWindow !== null && <Badge tone={inWindow ? 'ok' : 'neutral'}>{inWindow ? 'En ventana' : 'Fuera de ventana'}</Badge>}
      <Badge tone={item.origin === 'excel_sisa' ? 'info' : 'neutral'}>{item.origin === 'excel_sisa' ? 'Excel SISA' : 'Manual'}</Badge>
    </div>
    <dl className="situation-facts">
      <div><dt>Dirección</dt><dd>{item.address}</dd></div>
      <div><dt>Barrio</dt><dd>{item.neighborhood ? item.neighborhood.name : 'Sin barrio'}</dd></div>
      <div><dt>Coordenadas</dt><dd className="mono">{item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}</dd></div>
      <div><dt>Confirmación</dt><dd className="mono">{formatDate(item.confirmed_on)} · SE {item.epi_week}</dd></div>
      {!yearView && <div><dt>Fin de ventana</dt><dd className="mono">{formatDate(windowEnd)} ({windowDays} días)</dd></div>}
      <div><dt>Clasificación</dt><dd>{item.classification === 'confirmado' ? 'Confirmado' : item.classification}</dd></div>
      <div><dt>Origen</dt><dd>{originText(item)}</dd></div>
    </dl>
    {!yearView && inWindow === false && <p className="situation-muted">Está fuera de la ventana elegida: no cuenta en los indicadores.</p>}
    {confirming ? <div className="situation-confirm" role="group" aria-label="Confirmar quitar del mapa">
      <p>¿Quitar el caso #{item.id} del mapa?{yearView ? '' : ' Deja de contarse en la ventana.'} El registro queda guardado y auditado.</p>
      <div className="situation-empty-actions">
        <UiButton className="situation-danger" onClick={onConfirm} disabled={withdrawing}>{withdrawing ? 'Quitando…' : 'Sí, quitar del mapa'}</UiButton>
        <UiButton onClick={onCancel} disabled={withdrawing}>Cancelar</UiButton>
      </div>
    </div> : <div className="situation-empty-actions">
      <UiButton to={`/admin/situacion/casos/${item.id}/editar`}>Editar</UiButton>
      <button type="button" className="situation-withdraw" onClick={onAsk}>Quitar del mapa</button>
    </div>}
    {withdrawError && <Notice tone="danger" icon={null} role="alert"><p>{withdrawError}</p></Notice>}
  </Card>
}
