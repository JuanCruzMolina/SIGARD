import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import LineIcon from './LineIcons'
import { adminLogin } from '../services/citizenReports'
import { EMAIL_KEY, SESSION_KEY } from '../services/adminSession.mjs'
import { afterFailure, loginErrorMessage, loginPreview, recheckField, validateLogin } from '../services/adminLogin.mjs'
import './AdminLogin.css'

// Staff panel login (design «Login SIGARD v2»), shared by every /admin screen. It stores the
// session token in sessionStorage with the email used to log in (top bar) and hands the token to
// the page that rendered it, so the page stays on its own route after logging in.
// The only writer of the session: the token and, for the top bar, the email used to log in.
function keep(token, email) {
  sessionStorage.setItem(SESSION_KEY, token)
  try { if (email) sessionStorage.setItem(EMAIL_KEY, email); else sessionStorage.removeItem(EMAIL_KEY) } catch { /* The email is optional. */ }
}

// Development only: ?estado=foco|campos|cargando|credenciales shows that state without a request.
// import.meta.env.DEV is false in a build, so the previews never reach production.
function preview() {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null
  return loginPreview(new URLSearchParams(window.location.search).get('estado'))
}

const FEATURES = [
  ['clipboard-list', 'Revisá y gestioná los reportes ciudadanos.'],
  ['trending-up', 'Seguí la actividad registrada y el panel predictivo.'],
  ['users', 'Administrá cuentas y consultá la auditoría.'],
]

// `notice`: information the page needs to give (for example, the account was deactivated or the
// password changed). It is shown until the next attempt.
export default function AdminLoginForm({ notice, onLogin }) {
  const [initial] = useState(preview)
  const [credentials, setCredentials] = useState(initial?.credentials || { email: '', password: '' })
  const [errors, setErrors] = useState(initial?.errors || {})
  const [failure, setFailure] = useState(initial?.failure || '')
  const [loading, setLoading] = useState(Boolean(initial?.loading))
  const [visible, setVisible] = useState(false)
  const [attempted, setAttempted] = useState(false)
  const request = useRef(null), emailInput = useRef(null), passwordInput = useRef(null), failureNotice = useRef(null)
  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => { if (initial?.focus === 'password') passwordInput.current?.focus() }, [initial])
  // The error notice takes the focus so it is read and the person can go on from there.
  useEffect(() => { if (failure) failureNotice.current?.focus() }, [failure])

  function change(field, value) {
    setCredentials(current => ({ ...current, [field]: value }))
    setErrors(current => recheckField(current, field, value))
  }

  async function login(event) {
    event.preventDefault()
    if (loading) return
    const found = validateLogin(credentials)
    setErrors(found); setFailure(''); setAttempted(true)
    if (found.email) return emailInput.current?.focus()
    if (found.password) return passwordInput.current?.focus()
    request.current?.abort()
    const current = new AbortController(); request.current = current
    setLoading(true)
    try {
      const result = await adminLogin({ email: credentials.email.trim(), password: credentials.password }, { signal: current.signal })
      if (current.signal.aborted) return
      keep(result.access_token, credentials.email.trim())
      setCredentials({ email: '', password: '' })
      onLogin(result.access_token)
    } catch (requestError) {
      if (current.signal.aborted) return
      setCredentials(afterFailure)
      setVisible(false)
      setFailure(loginErrorMessage(requestError))
    } finally {
      if (!current.signal.aborted) setLoading(false)
    }
  }

  const describedBy = field => (errors[field] ? `${field === 'email' ? 'correo' : 'clave'}-error` : undefined)
  return <main className="login-page">
    <div className="login-card">
      <section className="login-form-side" aria-labelledby="login-title">
        <div className="login-kicker"><span className="login-tile login-lock"><LineIcon name="lock"/></span><span className="login-kicker-text">Acceso para personal</span></div>
        <div className="login-heading">
          <h1 id="login-title">Ingresar</h1>
          <p>Usá tu correo institucional y tu contraseña.</p>
        </div>
        <form className="admin-login" onSubmit={login} noValidate aria-busy={loading ? 'true' : undefined}>
          {failure && <div className="login-notice login-notice-error" role="alert" tabIndex="-1" ref={failureNotice}><LineIcon name="circle-alert"/><p>{failure}</p></div>}
          {notice && !attempted && !failure && <div className="login-notice login-notice-info" role="status"><LineIcon name="info"/><p>{notice}</p></div>}
          <div className="login-field">
            <label htmlFor="correo">Correo institucional</label>
            <div className={`login-control${errors.email ? ' invalid' : ''}`}>
              <input id="correo" ref={emailInput} type="email" inputMode="email" autoComplete="username" autoCapitalize="off" spellCheck="false" maxLength="150"
                value={credentials.email} onChange={event => change('email', event.target.value)} readOnly={loading}
                aria-invalid={errors.email ? 'true' : undefined} aria-describedby={describedBy('email')}/>
            </div>
            {errors.email && <p className="login-field-error" id="correo-error"><LineIcon name="circle-alert"/>{errors.email}</p>}
          </div>
          <div className="login-field">
            <label htmlFor="clave">Contraseña</label>
            <div className={`login-control with-toggle${errors.password ? ' invalid' : ''}`}>
              <input id="clave" ref={passwordInput} type={visible ? 'text' : 'password'} autoComplete="current-password" maxLength="200"
                value={credentials.password} onChange={event => change('password', event.target.value)} readOnly={loading}
                aria-invalid={errors.password ? 'true' : undefined} aria-describedby={describedBy('password')}/>
              <button type="button" className="login-toggle" aria-controls="clave" aria-pressed={visible} disabled={loading} onClick={() => setVisible(value => !value)}>
                <LineIcon name={visible ? 'eye-off' : 'eye'}/>{visible ? 'Ocultar' : 'Mostrar'}
              </button>
            </div>
            {errors.password && <p className="login-field-error" id="clave-error"><LineIcon name="circle-alert"/>{errors.password}</p>}
          </div>
          <button type="submit" className="login-submit" disabled={loading}>
            {loading ? <><span className="login-spinner" aria-hidden="true"/>Ingresando…</> : 'Ingresar'}
          </button>
        </form>
        <p className="login-help">¿No tenés acceso? Pedíselo al administrador de SIGARD.</p>
        <Link className="login-back login-back-card" to="/"><LineIcon name="arrow-left"/>Volver al sitio</Link>
      </section>
      <section className="login-panel" aria-labelledby="login-panel-title">
        <p className="login-eyebrow">Acceso para personal</p>
        <h2 id="login-panel-title">Panel de gestión de SIGARD</h2>
        <p className="login-panel-text">Exclusivo para el personal autorizado que coordina la vigilancia del dengue en La Rioja Capital.</p>
        <ul className="login-features">
          {FEATURES.map(([icon, text]) => <li key={icon}><span className="login-tile"><LineIcon name={icon}/></span><span>{text}</span></li>)}
        </ul>
        <p className="login-audit"><LineIcon name="shield-check"/><span>Tus acciones dentro del panel quedan registradas en la auditoría.</span></p>
      </section>
    </div>
  </main>
}
