// Administrator session as seen by the predictive viewer (F2/F3). The token is the one the
// Administración login keeps in sessionStorage; this module only reads it or removes it when the
// server says it is no longer valid. Sessions do not expire by time (01/12/2026): the server closes
// them with «Cerrar sesión», a password rotation or a deactivation. F4: the login form also keeps the email the
// person typed (EMAIL_KEY), only to show it in the top bar; this module reads it and removes both.
export const SESSION_KEY = 'sigard_admin_token'
export const EMAIL_KEY = 'sigard_admin_email'
export const PREDICTIVE_ROUTE = '/admin/predictivo'
export const SESSION_REQUIRED = 'Iniciá sesión con una cuenta de Administración para consultar el visor predictivo.'
export const SESSION_CLOSED = 'La sesión de Administración fue cerrada o revocada. Ingresá nuevamente para volver al visor predictivo.'
export const LOGOUT_UNCONFIRMED = 'Cerraste la sesión en este navegador, pero el servidor no lo confirmó. Si creés que otra persona usa tu cuenta, pedí que roten tu contraseña.'
export const ROLE_REQUIRED = 'Tu cuenta no tiene rol de administrador; el visor predictivo exige una cuenta de Administración.'
// Viewer state kept in the URL (predictiveView.mjs): an old /mapa link carrying any of them was a viewer link.
export const VIEWER_PARAMS = ['anio', 'se', 'vista', 'metodo', 'capa', 'radio', 'modelo']

export function readSession(storage = globalThis.sessionStorage) {
  try { return storage.getItem(SESSION_KEY) || '' } catch { return '' }
}
export function readEmail(storage = globalThis.sessionStorage) {
  try { return storage.getItem(EMAIL_KEY) || '' } catch { return '' }
}
export function endSession(storage = globalThis.sessionStorage) {
  try { storage.removeItem(SESSION_KEY); storage.removeItem(EMAIL_KEY) } catch { /* Storage unavailable: nothing to clear. */ }
}
// Reads the claims of the token without verifying it: the server always validates it.
function claims(token) {
  try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) } catch { return null }
}
// Unusable token: unreadable, or issued before 01/12/2026 with an `exp` already past. New tokens
// carry no `exp` and stay usable until the server rejects them (401).
export function sessionExpired(token, now = Date.now()) {
  const value = claims(token)
  if (!value || typeof value !== 'object') return true
  return value.exp !== undefined && (typeof value.exp !== 'number' || value.exp * 1000 <= now)
}
// Interface gate only (the API enforces the role): usable token declaring the admin role.
export function adminSessionActive(token, now = Date.now()) {
  return Boolean(token) && !sessionExpired(token, now) && claims(token)?.role === 'admin'
}
export const hasViewerParams = params => VIEWER_PARAMS.some(name => params.has(name))
export function sessionError(message) { const error = new Error(message); error.session = true; return error }
