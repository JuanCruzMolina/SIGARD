import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import AdminLayout from '../components/AdminLayout'
import AdminLoginForm from '../components/AdminLoginForm'
import HistoricalBacktest from '../components/HistoricalBacktest'
import { Badge, ScreenHeader } from '../components/AdminUI'
import { clearBacktestCache } from '../services/backtestResults'
import { adminSessionActive, endSession, readSession, ROLE_REQUIRED, SESSION_CLOSED, SESSION_REQUIRED, sessionExpired } from '../services/adminSession.mjs'
import { localResearchEnabled } from '../services/localResearch'
import '../Prevention.css'

// F3: the predictive viewer inside Administración. Only a usable administrator session
// renders it; otherwise the login is shown here and, once logged in, the same URL (with its
// anio/se/vista/metodo/capa/radio/modelo state) opens the viewer. The API still checks every request.
// F4: the viewer is shown inside AdminLayout; «Cerrar sesión» is in its top bar.
export default function AdminPredictivo() {
  const [token, setToken] = useState(readSession)
  const [notice, setNotice] = useState(() => {
    const stored = readSession()
    return stored && sessionExpired(stored) ? SESSION_CLOSED : stored && !adminSessionActive(stored) ? ROLE_REQUIRED : SESSION_REQUIRED
  })
  const leave = useCallback(message => { endSession(); clearBacktestCache(); setToken(''); setNotice(message) }, [])
  const active = localResearchEnabled() && adminSessionActive(token)

  // An unusable token found on arrival is cleared so it is never sent.
  useEffect(() => { if (token && sessionExpired(token)) endSession() }, [token])

  if (!localResearchEnabled()) return <main className="admin-page"><header className="admin-header"><div><h1>Módulo predictivo</h1><p>El visor predictivo sólo está disponible en el entorno local de investigación (npm run dev).</p></div><div><Link className="secondary-button" to="/admin">Volver a Administración</Link></div></header></main>
  if (!active) return <AdminLoginForm key={token || 'no-session'} notice={notice === SESSION_REQUIRED ? '' : notice} onLogin={value => { clearBacktestCache(); setToken(value); setNotice(adminSessionActive(value) ? SESSION_REQUIRED : ROLE_REQUIRED) }}/>

  // F6.1: header, cards and side list follow docs/diseno/admin-v2/Predictivo.dc.html (presentation only).
  return <AdminLayout active="predictivo" token={token} onLogout={message => leave(message || SESSION_REQUIRED)}><main className="admin-page pv-page">
    <ScreenHeader breadcrumb={[{ label: 'Inicio', to: '/admin/inicio' }, { label: 'Módulo predictivo' }]} title="Predicción semanal de dengue por radio censal"
      subtitle="Elegí una semana y mirá dónde y cuántos registros se esperaban, comparados con lo que ocurrió."
      aside={<Badge tone="warn" className="pv-badge">Prototipo experimental — reconstrucción histórica, no uso operativo</Badge>} />
    <HistoricalBacktest onSessionError={leave} />
  </main></AdminLayout>
}
