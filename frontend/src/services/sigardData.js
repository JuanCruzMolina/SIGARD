export function formatNumber(value, digits = 1) {
  if (value === undefined || value === null || Number.isNaN(Number(value))) return '—'
  return new Intl.NumberFormat('es-AR', { maximumFractionDigits: digits }).format(value)
}
