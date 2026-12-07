import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Notice, UiButton } from './AdminUI'
import { epiLabel, meanOf, parseDecimal, validateWeather, weatherFormFrom, weatherFormPayload } from '../services/situation.mjs'

// A4 «Cargar clima»: modal accesible (rol dialog, foco atrapado, Escape cierra). Validación en el cliente
// con las mismas reglas que la API; los errores del servidor se muestran junto al formulario.
const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled])'
const CLOSE_ICON = 'M6 6l12 12M18 6L6 18'
const MEAN_EDITED_HINT = 'Editada a mano: se guarda este valor.'
const MEAN_HINT = 'Calculada; editable.'
const SOURCE_HINT = 'Registrar la estación o servicio meteorológico'
const RAIN_DAYS_HINT = '1 a 7 días si hubo lluvia'

// Campo con etiqueta visible, ayuda o error enlazados por id (aria-describedby en el control).
function Field({ id, label, hint, error, wide, children }) {
  return <div className={wide ? 'situation-field situation-field-wide' : 'situation-field'}>
    <label htmlFor={id}>{label}</label>
    {children}
    {error ? <p id={`${id}-error`} className="situation-field-error">{error}</p>
      : hint && <small id={`${id}-hint`}>{hint}</small>}
  </div>
}

// Atributos del control: error (prioritario) o ayuda, ambos referidos por aria-describedby.
function controlProps(id, hint, error) {
  const described = error ? `${id}-error` : hint ? `${id}-hint` : undefined
  return { id, name: id, 'aria-invalid': Boolean(error), 'aria-describedby': described }
}

export default function SituationWeatherDialog({ epiYear, epiWeek, initial, onClose, onSave }) {
  const [form, setForm] = useState(() => weatherFormFrom(initial))
  // Con un registro existente se conserva su media; sin registro la media se calcula y puede editarse.
  const [meanEdited, setMeanEdited] = useState(() => initial != null)
  const [errors, setErrors] = useState({})
  const [serverError, setServerError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const dialog = useRef(null)
  const base = useId()
  const title = `${base}-title`, description = `${base}-description`
  const idFor = name => `${base}-${name}`

  // Mientras el diálogo está abierto, la aplicación (contenedor #root) queda inerte: no recibe foco ni clics.
  // Al cerrar, se quita el atributo y el foco vuelve al botón que abrió el diálogo.
  useEffect(() => {
    const opener = document.activeElement
    const app = document.getElementById('root')
    app?.setAttribute('inert', '')
    dialog.current?.querySelector('input')?.focus()
    return () => {
      app?.removeAttribute('inert')
      opener?.focus?.()
    }
  }, [])

  // Escape y Tab se escuchan en document: funcionan aunque el foco haya quedado en body.
  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!submitting) onClose()
        return
      }
      if (event.key !== 'Tab' || !dialog.current) return
      const items = [...dialog.current.querySelectorAll(FOCUSABLE)]
      const first = items[0], last = items[items.length - 1]
      if (!first) return
      if (!dialog.current.contains(document.activeElement)) {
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
  }, [submitting, onClose])

  function update(field, value) {
    setForm(current => {
      const next = { ...current, [field]: value }
      if (!meanEdited && (field === 'tempMax' || field === 'tempMin')) {
        const max = parseDecimal(next.tempMax), min = parseDecimal(next.tempMin)
        next.tempMean = max !== null && min !== null ? String(meanOf(max, min)).replace('.', ',') : ''
      }
      return next
    })
  }

  function focusField(name) {
    document.getElementById(idFor(name))?.focus()
  }

  async function submit(event) {
    event.preventDefault()
    if (submitting) return
    const found = validateWeather(form)
    setErrors(found)
    setServerError('')
    const firstInvalid = Object.keys(found)[0]
    if (firstInvalid) {
      focusField(firstInvalid)
      return
    }
    setSubmitting(true)
    try {
      await onSave(weatherFormPayload(form, epiYear, epiWeek))
    } catch (error) {
      setServerError(error.message || 'No se pudo guardar el clima.')
    } finally {
      setSubmitting(false)
    }
  }

  const errorEntries = Object.entries(errors)
  const meanHint = meanEdited ? MEAN_EDITED_HINT : MEAN_HINT

  // En un portal sobre body: el fondo inerte de #root no alcanza al diálogo.
  return createPortal(<div className="situation-dialog-backdrop">
    <div className="situation-dialog" role="dialog" aria-modal="true" aria-labelledby={title} aria-describedby={description} ref={dialog}>
      <header className="situation-dialog-head">
        <div>
          <h2 id={title}>Cargar clima · {epiLabel(epiYear, epiWeek)}</h2>
          <p id={description}>Un registro por semana epidemiológica para la ciudad. Se muestra como contexto del mapa; no se asocia a casos.</p>
        </div>
        <button type="button" className="situation-dialog-close" aria-label="Cerrar" onClick={onClose} disabled={submitting}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d={CLOSE_ICON}/></svg>
        </button>
      </header>
      <form className="situation-weather-form" onSubmit={submit} noValidate aria-busy={submitting}>
        {errorEntries.length > 0 && <Notice tone="danger" icon={null} role="alert" className="situation-form-summary">
          <p><strong>Revisá los campos marcados antes de guardar.</strong></p>
          <ul>{errorEntries.map(([name, message]) => <li key={name}><button type="button" className="situation-link-button" onClick={() => focusField(name)}>{message}</button></li>)}</ul>
        </Notice>}
        <fieldset className="situation-form-grid" disabled={submitting}>
          <Field id={idFor('tempMax')} label="Temp. máxima (°C)" error={errors.tempMax}>
            <input {...controlProps(idFor('tempMax'), undefined, errors.tempMax)} inputMode="decimal" autoComplete="off" value={form.tempMax} onChange={event => update('tempMax', event.target.value)}/>
          </Field>
          <Field id={idFor('tempMin')} label="Temp. mínima (°C)" error={errors.tempMin}>
            <input {...controlProps(idFor('tempMin'), undefined, errors.tempMin)} inputMode="decimal" autoComplete="off" value={form.tempMin} onChange={event => update('tempMin', event.target.value)}/>
          </Field>
          <Field id={idFor('tempMean')} label="Temp. media (°C)" error={errors.tempMean} hint={meanHint}>
            <input {...controlProps(idFor('tempMean'), meanHint, errors.tempMean)} inputMode="decimal" autoComplete="off" value={form.tempMean}
              onChange={event => { setMeanEdited(true); setForm(current => ({ ...current, tempMean: event.target.value })) }}/>
          </Field>
          <Field id={idFor('humidity')} label="Humedad relativa media (%)" error={errors.humidity} hint="0 a 100">
            <input {...controlProps(idFor('humidity'), '0 a 100', errors.humidity)} inputMode="decimal" autoComplete="off" value={form.humidity} onChange={event => update('humidity', event.target.value)}/>
          </Field>
          <fieldset className="situation-field situation-rain">
            <legend>Precipitación en la semana</legend>
            <div className="situation-segmented">
              <label><input type="radio" name={idFor('rain')} value="si" checked={form.rain} onChange={() => update('rain', true)}/><span>Sí</span></label>
              <label><input type="radio" name={idFor('rain')} value="no" checked={!form.rain} onChange={() => update('rain', false)}/><span>No</span></label>
            </div>
            {form.rain && <Field id={idFor('rainDays')} label="Días con lluvia (opcional)" error={errors.rainDays} hint={RAIN_DAYS_HINT}>
              <input {...controlProps(idFor('rainDays'), RAIN_DAYS_HINT, errors.rainDays)} inputMode="numeric" autoComplete="off" value={form.rainDays} onChange={event => update('rainDays', event.target.value)}/>
            </Field>}
          </fieldset>
          <Field id={idFor('source')} label="Fuente del dato" error={errors.source} hint={SOURCE_HINT} wide>
            <input {...controlProps(idFor('source'), SOURCE_HINT, errors.source)} maxLength={120} autoComplete="off" value={form.source} onChange={event => update('source', event.target.value)}/>
          </Field>
        </fieldset>
        {serverError && <Notice tone="danger" icon={null} role="alert" className="situation-form-summary"><p>{serverError}</p></Notice>}
        <footer className="situation-dialog-actions">
          <UiButton onClick={onClose} disabled={submitting}>Cancelar</UiButton>
          <UiButton variant="primary" type="submit" disabled={submitting}>{submitting ? 'Guardando…' : 'Guardar clima'}</UiButton>
        </footer>
      </form>
    </div>
  </div>, document.body)
}
