// Login of the staff panel: client validation, messages and the development-only previews.
// Pure functions (no React, no browser) so node --test covers them directly.

export const LOGIN_MESSAGES = {
  emailRequired: 'Ingresá tu correo institucional.',
  emailFormat: 'Revisá el formato del correo.',
  passwordRequired: 'Ingresá tu contraseña.',
  // One message for an unknown email and for a wrong password: it never says which one failed.
  credentials: 'El correo o la contraseña no son correctos. Revisalos e intentá de nuevo.',
  tooMany: 'Hiciste demasiados intentos. Esperá unos minutos e intentá de nuevo.',
  role: 'Tu cuenta no tiene acceso al panel de gestión.',
  unavailable: 'No pudimos conectar con el servicio. Revisá la conexión e intentá de nuevo.',
}

// Same shape the API accepts (backend/app/schemas.py AdminLogin): something@something.something, no spaces.
const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function emailError(value) {
  const email = String(value ?? '').trim()
  if (!email) return LOGIN_MESSAGES.emailRequired
  return EMAIL_PATTERN.test(email) ? '' : LOGIN_MESSAGES.emailFormat
}
export const passwordError = value => (String(value ?? '') ? '' : LOGIN_MESSAGES.passwordRequired)

// Errors to show after pressing «Ingresar»: { email?, password? }; empty object when the form can be sent.
export function validateLogin({ email, password }) {
  const errors = {}
  const forEmail = emailError(email), forPassword = passwordError(password)
  if (forEmail) errors.email = forEmail
  if (forPassword) errors.password = forPassword
  return errors
}

// While a field shows an error, typing re-checks only that field: the error goes away as soon as
// the value is valid. Fields without an error are not checked until the next submit.
export function recheckField(errors, field, value) {
  if (!errors[field]) return errors
  const message = field === 'email' ? emailError(value) : passwordError(value)
  const next = { ...errors }
  if (message) next[field] = message; else delete next[field]
  return next
}

// Message of the error notice for a failed request. 401 (unknown email, wrong password or inactive
// account) and 422 (a value the API rejects) share the credentials message, so the answer never
// tells whether the email exists.
export function loginErrorMessage(error) {
  const status = error?.status
  if (status === 401 || status === 422) return LOGIN_MESSAGES.credentials
  if (status === 429) return LOGIN_MESSAGES.tooMany
  if (status === 403) return LOGIN_MESSAGES.role
  return LOGIN_MESSAGES.unavailable
}

// After a failed request the email stays and the password is emptied.
export const afterFailure = credentials => ({ email: credentials.email, password: '' })

// Development-only previews of the states (?estado=… under `vite dev`; never in a build, where the
// caller does not ask for them). Fictional values only.
export const LOGIN_PREVIEWS = ['normal', 'foco', 'campos', 'cargando', 'credenciales']
const PREVIEW_EMAIL = 'persona@ejemplo.test'
export function loginPreview(name) {
  switch (name) {
    case 'foco': return { credentials: { email: PREVIEW_EMAIL, password: 'ficticia' }, focus: 'password' }
    case 'campos': return { credentials: { email: '', password: '' }, errors: validateLogin({ email: '', password: '' }) }
    case 'cargando': return { credentials: { email: PREVIEW_EMAIL, password: 'ficticia' }, loading: true }
    case 'credenciales': return { credentials: { email: PREVIEW_EMAIL, password: '' }, failure: LOGIN_MESSAGES.credentials }
    default: return null
  }
}
