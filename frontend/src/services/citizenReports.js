import { demoMode } from './demoMode'
import { fetchRead } from './readRetry.mjs'

const API_URL = (demoMode ? 'http://127.0.0.1:8766' : import.meta.env.VITE_API_URL || 'http://localhost:8000').replace(/\/$/, '')

export async function apiRequest(path, options = {}) {
  let response
  try {
    // GETs get one retry on a network failure or 5xx; writes are sent exactly once.
    response = await fetchRead(`${API_URL}${path}`, {
      ...options, cache: 'no-store', credentials: 'omit',
      headers: { 'Content-Type': 'application/json', ...options.headers },
    })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('No pudimos conectar con el servicio. Revisá la conexión e intentá nuevamente.', { cause: error })
  }
  const contentType = response.headers.get('content-type') || ''
  const body = contentType.includes('application/json') ? await response.json() : null
  if (!response.ok) {
    const detail = body?.detail
    const message = Array.isArray(detail)
      ? detail.map((item) => item.msg).join(' · ')
      : detail || 'No se pudo completar la operación.'
    const error = new Error(message)
    error.status = response.status
    // Detalle tal como lo envía la API (p. ej. errores por campo de la carga de casos).
    error.detail = detail
    throw error
  }
  return body
}

export function createCitizenReport(payload, idempotencyKey) {
  return apiRequest('/api/v1/citizen-reports', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(payload),
  })
}

export function getCitizenReportStatus(trackingCode, options = {}) {
  return apiRequest(`/api/v1/citizen-reports/status/${encodeURIComponent(trackingCode.trim().toUpperCase())}`, options)
}

export function geocodeAddress(addressReference, options = {}) {
  return apiRequest('/api/v1/geocoding/address', {
    ...options, method: 'POST',
    body: JSON.stringify({ address_reference: addressReference }),
  })
}

export function adminLogin(credentials, options = {}) {
  return apiRequest('/api/v1/admin/session', { ...options, method: 'POST', body: JSON.stringify(credentials) })
}

// Closes every session of the account on the server (the token has no expiry).
export function adminLogout(token, options = {}) {
  return apiRequest('/api/v1/admin/session/logout', { ...options, method: 'POST', headers: adminHeaders(token) })
}

export function demoWorkspaceRequest(token, path, options = {}) {
  if (!demoMode) return Promise.reject(new Error('Este espacio ficticio sólo funciona con npm run dev:demo.'))
  return apiRequest(`/api/v1/admin/demo${path}`, { ...options, headers: adminHeaders(token) })
}

function adminHeaders(token) {
  return { Authorization: `Bearer ${token}` }
}

function filterQuery(filters) {
  const query = new URLSearchParams()
  Object.entries(filters).forEach(([key, value]) => value && query.set(key, value))
  return query
}

export function listAdminReports(token, filters = {}, options = {}) {
  return apiRequest(`/api/v1/admin/citizen-reports?${filterQuery(filters)}`, { ...options, headers: adminHeaders(token) })
}

export function getAdminReport(token, reportId, options = {}) {
  return apiRequest(`/api/v1/admin/citizen-reports/${reportId}`, { ...options, headers: adminHeaders(token) })
}

export function updateAdminReport(token, reportId, changes, options = {}) {
  return apiRequest(`/api/v1/admin/citizen-reports/${reportId}`, {
    ...options, method: 'PATCH', headers: adminHeaders(token), body: JSON.stringify(changes),
  })
}

// Auditoría (F6.6): read-only, local administrative API only. `query` comes from adminAudit.apiQuery.
export function listAdminAudit(token, query, options = {}) {
  return apiRequest(`/api/v1/admin/audit?${query}`, { ...options, headers: adminHeaders(token) })
}

export function listAdminAccounts(token, page = 1) {
  return apiRequest(`/api/v1/admin/users?page=${page}`, { headers: adminHeaders(token) })
}

export function createAdminAccount(token, payload) {
  return apiRequest('/api/v1/admin/users', {
    method: 'POST', headers: adminHeaders(token), body: JSON.stringify(payload),
  })
}

export function deactivateAdminAccount(token, id, payload) {
  return apiRequest(`/api/v1/admin/users/${id}/deactivate`, {
    method: 'POST', headers: adminHeaders(token), body: JSON.stringify(payload),
  })
}

export function rotateAdminPassword(token, id, payload) {
  return apiRequest(`/api/v1/admin/users/${id}/password`, {
    method: 'POST', headers: adminHeaders(token), body: JSON.stringify(payload),
  })
}

export async function downloadAdminExport(token, filters = {}, options = {}) {
  const response = await fetch(`${API_URL}/api/v1/admin/citizen-reports/export.csv?${filterQuery(filters)}`, {
    ...options, headers: adminHeaders(token), cache: 'no-store', credentials: 'omit',
  })
  if (!response.ok) {
    const error = new Error('No se pudo descargar la exportación.')
    error.status = response.status
    throw error
  }
  const blob = await response.blob()
  options.signal?.throwIfAborted()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'sigard-reportes.csv'
  anchor.click()
  URL.revokeObjectURL(url)
}

export function getPublicPrevention(options = {}) {
  return apiRequest('/api/v1/public/prevention', options)
}

export function listPreventionSections(token, options = {}) {
  return apiRequest('/api/v1/admin/prevention', { ...options, headers: adminHeaders(token) })
}

export function createPreventionSection(token, payload) {
  return apiRequest('/api/v1/admin/prevention', { method: 'POST', headers: adminHeaders(token), body: JSON.stringify(payload) })
}

export function updatePreventionSection(token, id, payload) {
  return apiRequest(`/api/v1/admin/prevention/${id}`, { method: 'PATCH', headers: adminHeaders(token), body: JSON.stringify(payload) })
}

export function transitionPreventionSection(token, id, action, revision) {
  if (!['publish', 'unpublish'].includes(action)) return Promise.reject(new Error('Acción no permitida'))
  return apiRequest(`/api/v1/admin/prevention/${id}/${action}`, { method: 'POST', headers: adminHeaders(token), body: JSON.stringify({ revision }) })
}

export function getPreventionHistory(token, id, options = {}) {
  return apiRequest(`/api/v1/admin/prevention/${id}/history`, { ...options, headers: adminHeaders(token) })
}

// Internal alerts (module 4). Only GET/POST/PATCH under /api/v1/admin/alerts; the
// citizen publication route is never called from the interface.
const ALERT_PATHS = /^\/(status|rules|rules\/preview|rules\/\d+|evaluations|candidates(\?status=[a-z_]+)?|candidates\/\d+\/(approve|discard)|audit(\?limit=\d+)?)$/
export function alertsRequest(token, path, options = {}) {
  if (!ALERT_PATHS.test(path)) return Promise.reject(new Error('Operación de alertas no permitida'))
  return apiRequest(`/api/v1/admin/alerts${path}`, { ...options, headers: adminHeaders(token) })
}

export async function downloadAlertsExport(token) {
  const response = await fetch(`${API_URL}/api/v1/admin/alerts/candidates/export.csv`, {
    headers: adminHeaders(token), cache: 'no-store', credentials: 'omit',
  })
  if (!response.ok) {
    const error = new Error('No se pudo descargar la exportación.')
    error.status = response.status
    throw error
  }
  const url = URL.createObjectURL(await response.blob())
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'sigard-alertas-internas.csv'
  anchor.click()
  URL.revokeObjectURL(url)
}

// Variantes de apiRequest para la carga de archivos (multipart) y las descargas binarias (Situación actual,
// Iteración C). Mismo transporte y mismos errores que apiRequest, pero sin Content-Type JSON: el navegador
// pone el suyo (con el límite del multipart).
async function rawRequest(path, options) {
  try {
    return await fetchRead(`${API_URL}${path}`, { ...options, cache: 'no-store', credentials: 'omit' })
  } catch (error) {
    if (error.name === 'AbortError') throw error
    throw new Error('No pudimos conectar con el servicio. Revisá la conexión e intentá nuevamente.', { cause: error })
  }
}

async function failureOf(response) {
  const contentType = response.headers.get('content-type') || ''
  const body = contentType.includes('application/json') ? await response.json().catch(() => null) : null
  const detail = body?.detail
  const message = Array.isArray(detail)
    ? detail.map((item) => item.msg).join(' · ')
    : detail || 'No se pudo completar la operación.'
  const error = new Error(message)
  error.status = response.status
  error.detail = detail
  return error
}

export async function apiUpload(path, options = {}) {
  const response = await rawRequest(path, { method: 'POST', ...options })
  if (!response.ok) throw await failureOf(response)
  return response.json()
}

export async function apiDownload(path, options = {}) {
  const response = await rawRequest(path, { method: 'GET', ...options })
  if (!response.ok) throw await failureOf(response)
  return response.blob()
}
