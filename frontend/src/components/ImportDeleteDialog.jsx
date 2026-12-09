import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './AdminLayout'
import { Notice, UiButton } from './AdminUI'
import { countText, formatArgentinaDateTime, withdrawalWeeksText } from '../services/situation.mjs'

// Borrar una carga de Excel (C7): modal accesible con el mismo patrón que SituationWeatherDialog (rol dialog,
// foco atrapado, Escape cierra, el foco vuelve al botón que lo abrió). Sin lógica de red: la página inyecta
// `onLoad` (resumen de lo que se retira) y `onConfirm` (DELETE), y recibe el lote borrado en `onDone`.
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])'
const CLOSE_ICON = 'M6 6l12 12M18 6L6 18'
const TRASH = 'M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'
const EXPLAIN = 'Los casos se retiran del mapa y quedan auditados: no se borran de la base. La carga queda en «Últimas cargas» como «Borrada».'
const UNDO = 'No se puede deshacer. Para recuperar la carga, volvé a subir el archivo.'

export default function ImportDeleteDialog({ batch, onLoad, onConfirm, onDone, onClose }) {
  const [summary, setSummary] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const base = useId()
  const title = `${base}-title`, description = `${base}-description`

  // Mientras el diálogo está abierto, la aplicación (contenedor #root) queda inerte: no recibe foco ni clics.
  // Al cerrar, se quita el atributo y el foco vuelve al botón que abrió el diálogo (el de la fila).
  // El resumen se pide una sola vez, al abrir; el foco inicial va a «Cancelar».
  useEffect(() => {
    const opener = document.activeElement
    const app = document.getElementById('root')
    let active = true
    app?.setAttribute('inert', '')
    document.getElementById(`${base}-dialog`)?.querySelector('[data-initial-focus]')?.focus()
    onLoad().then(
      data => { if (active) setSummary(data) },
      error => { if (active) setLoadError(error.message || 'No se pudo leer el resumen de la carga.') },
    )
    return () => {
      active = false
      app?.removeAttribute('inert')
      opener?.focus?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- una sola lectura al abrir; onLoad cambia en cada render de la página.
  }, [])

  // Escape y Tab se escuchan en document: funcionan aunque el foco haya quedado en body.
  useEffect(() => {
    const dialog = document.getElementById(`${base}-dialog`)
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!deleting) onClose()
        return
      }
      if (event.key !== 'Tab' || !dialog) return
      const items = [...dialog.querySelectorAll(FOCUSABLE)]
      const first = items[0], last = items[items.length - 1]
      if (!first) return
      if (!dialog.contains(document.activeElement)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault(); last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault(); first.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [base, deleting, onClose])

  async function confirm() {
    if (deleting || !summary) return
    setDeleting(true)
    setDeleteError('')
    try {
      onDone(await onConfirm())
    } catch (error) {
      setDeleteError(error.message || 'No se pudo borrar la carga.')
      setDeleting(false)
    }
  }

  // En un portal sobre body: el fondo inerte de #root no alcanza al diálogo.
  return createPortal(<div className="situation-dialog-backdrop">
    <div className="situation-dialog excel-delete-dialog" id={`${base}-dialog`} role="dialog" aria-modal="true"
      aria-labelledby={title} aria-describedby={description} aria-busy={deleting}>
      <header className="situation-dialog-head">
        <div>
          <h2 id={title}>¿Borrar esta carga?</h2>
          <p id={description}>
            Archivo <strong className="mono excel-delete-file">{batch.file_name}</strong>, subido <span className="mono">{formatArgentinaDateTime(batch.created_at)}</span>.
          </p>
        </div>
        <button type="button" className="situation-dialog-close" aria-label="Cerrar" onClick={onClose} disabled={deleting}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d={CLOSE_ICON}/></svg>
        </button>
      </header>
      <p className="excel-note excel-delete-explain">{EXPLAIN}</p>

      {summary && <dl className="situation-facts excel-delete-summary">
        <div><dt>Casos que se retiran</dt><dd>{countText(summary.active_cases)}</dd></div>
        <div><dt>Semanas con casos</dt><dd>{withdrawalWeeksText(summary.first_epi, summary.last_epi)}</dd></div>
        {summary.edited_cases > 0 && <div><dt>Editados a mano</dt><dd>{countText(summary.edited_cases)}</dd></div>}
      </dl>}
      {!summary && !loadError && <p role="status" className="excel-muted">Cargando el resumen…</p>}
      {loadError && <Notice tone="danger" icon={null} role="alert"><p>{loadError}</p></Notice>}
      <Notice tone="info" icon={null}><p>{UNDO}</p></Notice>
      {deleteError && <Notice tone="danger" icon={null} role="alert" className="excel-delete-error"><p>{deleteError}</p></Notice>}

      <footer className="situation-dialog-actions">
        <UiButton onClick={onClose} disabled={deleting} data-initial-focus>Cancelar</UiButton>
        <UiButton variant="danger" onClick={confirm} disabled={!summary || deleting}>
          <Icon d={TRASH} size={16}/>{deleting ? 'Borrando…' : 'Borrar carga'}
        </UiButton>
      </footer>
    </div>
  </div>, document.body)
}
