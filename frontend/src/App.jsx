import { useEffect, useState } from 'react'
import { BrowserRouter, Navigate, NavLink, Route, Routes, Link, useLocation } from 'react-router-dom'
import { DATA_ERROR_MESSAGE, formatDate, loadSigardData } from './services/sigardData'
import { localResearchEnabled } from './services/localResearch'
import { demoMode } from './services/demoMode'
import Dashboard from './pages/Dashboard'
import Mapa from './pages/Mapa'
import Prevencion from './pages/Prevencion'
import AdminArea from './pages/AdminArea'
import { adminSessionActive, hasViewerParams, PREDICTIVE_ROUTE, readSession } from './services/adminSession.mjs'
import Actividad from './pages/Actividad'
import EmergencyChip from './components/EmergencyChip'
import StaffHeader from './components/StaffHeader'
import { loadActivity } from './services/publicActivity.mjs'
import './App.css'

function EpidemiologicalRoute({ data, error, selectedCutoffDate, children }) {
  if (error) return <main><div className="error-state" role="alert"><h2>{DATA_ERROR_MESSAGE}</h2></div></main>
  if (!data || !selectedCutoffDate) return <main><div className="loading-state"><span className="spinner" />Cargando datos SIGARD…</div></main>
  return <main>{children}</main>
}

function AppContent() {
  const [data, setData] = useState(null)
  const [selectedCutoffDate, setSelectedCutoffDate] = useState('')
  const [error, setError] = useState(null)
  const { pathname, search } = useLocation()
  const localResearch = localResearchEnabled()
  // F3: the predictive viewer lives in Administración; /mapa is always the public map. An old
  // /mapa link with viewer state, opened with an administrator session, goes to the viewer.
  const legacyViewerRedirect = localResearch && pathname === '/mapa' && hasViewerParams(new URLSearchParams(search)) && adminSessionActive(readSession())
  const adminRoute = pathname === '/admin' || pathname.startsWith('/admin/')
  // The home page footer omits the MVP cutoff and technical source (they belong to /mapa).
  const homeRoute = pathname === '/' || (localResearch && pathname === '/dashboard')
  // Only the public map uses the MVP publication; the home page reads prevention content and the activity package.
  const needsEpidemiologicalData = pathname === '/mapa' && !legacyViewerRedirect
  // The activity link appears only when the API serves an authorized (or fictional fixture) package.
  const [activityEnabled, setActivityEnabled] = useState(false)
  useEffect(() => { if (!demoMode) loadActivity().then(result => setActivityEnabled(result.enabled)) }, [])
  // F4: inside the Administración frame (side menu + top bar) the public header and footer are hidden.
  const [adminFrame, setAdminFrame] = useState(false)
  const framed = adminRoute && adminFrame

  useEffect(() => {
    if (!needsEpidemiologicalData || data || error) return
    loadSigardData().then((loaded) => {
      setData(loaded)
      setSelectedCutoffDate(loaded.availableWeeks.default_cutoff_date)
    }).catch(() => setError(DATA_ERROR_MESSAGE))
  }, [data, error, needsEpidemiologicalData])

  // Phone menu (up to 640 px): logo, Emergencias and a "Menú" button stay visible; the links and
  // "Reportar criadero" fold. Escape closes it and returns the focus to the button; any link closes it.
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => {
    if (!menuOpen) return
    const onKey = event => { if (event.key === 'Escape') { setMenuOpen(false); document.getElementById('menu-toggle')?.focus() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])
  const closeOnLink = event => { if (event.target.closest('a')) setMenuOpen(false) }

  const shared = data ? { data, selectedCutoffDate, onCutoffChange: setSelectedCutoffDate } : null
  return <div className="app-shell">
    {demoMode && <aside className="demo-notice" aria-label="Demostración ficticia y temporal"><strong>Demo integral · entorno ficticio y temporal</strong><p>Reportes, consulta por radio, ingestión y alertas usan ejemplos inventados. Se eliminan al cerrar. Los resultados privados A/B y V1/V2/V3 no se cargan aquí. Prevención y cartografía pública conservan su procedencia; mapas sin fondo externo.</p><Link to="/prevencion#reportar">Crear reporte ficticio</Link>{' · '}<Link to="/prevencion#seguimiento">Seguimiento</Link>{' · '}<Link to="/admin/reportes">Administración demo</Link></aside>}
    {/* Staff access (/admin without a session): reduced header, no menu. */}
    {!framed && adminRoute && <StaffHeader />}
    {!adminRoute && <header className={`site-header${menuOpen ? ' menu-open' : ''}`} onClick={closeOnLink}><Link to="/" className="brand" aria-label="SIGARD, inicio"><span className="brand-mark" aria-hidden="true">S</span><span><strong>SIGARD</strong><small>Vigilancia territorial del dengue</small></span></Link><button type="button" id="menu-toggle" className="menu-toggle" aria-expanded={menuOpen} aria-controls="main-nav" onClick={() => setMenuOpen(open => !open)}><span className="menu-toggle-icon" aria-hidden="true" />{menuOpen ? 'Cerrar' : 'Menú'}</button><nav className="main-nav" id="main-nav" aria-label="Navegación principal"><NavLink to="/" end>Inicio</NavLink><NavLink to="/mapa">Mapa público</NavLink>{activityEnabled && <NavLink to="/actividad">Actividad registrada</NavLink>}<NavLink to="/prevencion">Ayuda y reportes</NavLink><NavLink to="/admin">Administración</NavLink></nav><div className="header-actions"><EmergencyChip /><Link className="header-report" to="/prevencion#reportar">Reportar criadero</Link></div></header>}
    <Routes>
      <Route path="/prevencion" element={<Prevencion />} />
      <Route path="/admin/*" element={<AdminArea onFrameChange={setAdminFrame} />} />
      <Route path="/actividad" element={<Actividad />} />
      <Route path="/" element={<main><Dashboard /></main>} />
      {localResearch && <Route path="/dashboard" element={<main><Dashboard /></main>} />}
      <Route path="/mapa" element={legacyViewerRedirect ? <Navigate to={`${PREDICTIVE_ROUTE}${search}`} replace /> : <EpidemiologicalRoute data={data} error={error} selectedCutoffDate={selectedCutoffDate}>{shared && <Mapa {...shared} predictiveLink={localResearch ? `${PREDICTIVE_ROUTE}${search}` : null} />}</EpidemiologicalRoute>} />
      {/* The Validación and Cómo funciona pages were removed; their old URLs go to the home page. */}
      <Route path="/validacion" element={<Navigate to="/" replace />} />
      <Route path="/metodologia" element={<Navigate to="/" replace />} />
      <Route path="*" element={<Prevencion />} />
    </Routes>
    {/* The staff access is only in the footer («Acceso para personal»), never in the public menu. */}
    {!framed && <footer className={`site-footer${adminRoute ? ' footer-staff' : ''}`}>
      <div className="footer-main">
        <div className="footer-about">
          <span className="footer-brand"><span className="brand-mark" aria-hidden="true">S</span><strong>SIGARD</strong></span>
          <p>SIGARD reúne información para la vigilancia territorial del dengue en La Rioja Capital: prevención, síntomas, reportes ciudadanos y canales oficiales. No es un servicio oficial del Municipio ni del Ministerio de Salud y no reemplaza la consulta médica.</p>
        </div>
        <div className="footer-privacy">
          <strong>Privacidad</strong>
          <p>Los registros se muestran sumados para toda la ciudad o por barrio, nunca por persona ni por domicilio. Los reportes ciudadanos son anónimos y su ubicación no se publica.</p>
        </div>
      </div>
      <div className="footer-legal"><span><strong>SIGARD</strong> · La Rioja Capital</span>{adminRoute || homeRoute ? null : <>{selectedCutoffDate && <span>Último corte epidemiológico disponible: {formatDate(selectedCutoffDate)}</span>}{data && <span>Fuente técnica: {data.dataSource === 'api' ? `API ${data.availableWeeks.publication?.version || 'versionada'}` : 'respaldo estático local'}</span>}</>}<span className="footer-legal-end"><span>Información orientativa · No reemplaza indicaciones sanitarias oficiales</span><Link className="footer-staff-link" to="/admin">Acceso para personal</Link></span></div>
    </footer>}
  </div>
}

function App() {
  return <BrowserRouter><AppContent /></BrowserRouter>
}
export default App
