import { useId, useMemo, useRef, useState } from 'react'
import { searchNeighborhoods, shortCasesText } from '../services/publicNeighborhoods.mjs'

// Buscador de barrio (combobox ARIA 1.2). Un solo punto de Tab para todos los barrios; hasta 6 resultados que flotan
// sobre lo de abajo. Con un barrio elegido el campo muestra su nombre y un botón lo limpia.
// `names` es [{code, name}] con el nombre original; `itemByCode` y `classes` dan la cantidad de cada opción (sin
// publicaciones, sólo el nombre). La elección vive en el padre: `selected` (código) y `selectedName` (para mostrar).
export default function NeighborhoodSearch({ names, itemByCode, classes, published, selected, selectedName, onSelect, onClear, describedBy }) {
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '')
  const inputId = `nb-search-${uid}`
  const listId = `nb-search-list-${uid}`
  const optionId = index => `nb-search-opt-${uid}-${index}`
  const inputRef = useRef(null)
  // `text` es lo que se está escribiendo; null muestra el nombre del barrio elegido.
  const [text, setText] = useState(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const typed = text ?? ''
  const results = useMemo(() => searchNeighborhoods(names, typed), [names, typed])
  const searching = typed.trim() !== ''
  const listOpen = open && results.length > 0
  const empty = open && searching && results.length === 0
  const status = !open || !searching ? '' : results.length === 0 ? 'Sin resultados' : `${results.length} ${results.length === 1 ? 'resultado' : 'resultados'}`

  function choose(code) {
    onSelect(code)
    setText(null)
    setOpen(false)
    inputRef.current?.focus()
  }
  function clear() {
    onClear()
    setText(null)
    setOpen(false)
    inputRef.current?.focus()
  }
  function onKeyDown(event) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!searching) return
      event.preventDefault()
      if (!open) { setOpen(true); return }
      if (results.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((active + step + results.length) % results.length)
    } else if (event.key === 'Enter') {
      if (listOpen && results[active]) { event.preventDefault(); choose(results[active].code) }
    } else if (event.key === 'Escape') {
      if (open) { event.preventDefault(); setOpen(false) } else if (typed) { event.preventDefault(); setText('') }
    } else if (event.key === 'Tab') {
      // Tab cierra sin elegir, aunque el foco siga dentro (el botón de limpiar).
      setOpen(false)
      setText(null)
    }
  }
  // Tocar fuera cierra sin elegir y vuelve a mostrar el barrio elegido.
  function onBlur(event) {
    if (event.currentTarget.contains(event.relatedTarget)) return
    setOpen(false)
    setText(null)
  }

  return <div className="nb-search" onBlur={onBlur}>
    <label htmlFor={inputId}>Buscá tu barrio</label>
    <div className="nb-search-field">
      <svg className="nb-search-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></svg>
      <input id={inputId} ref={inputRef} type="text" role="combobox" autoComplete="off" autoCorrect="off" spellCheck={false}
        placeholder="Escribí el nombre del barrio" value={text ?? selectedName}
        aria-expanded={listOpen} aria-controls={listId} aria-autocomplete="list" aria-describedby={describedBy}
        aria-activedescendant={listOpen && results[active] ? optionId(active) : undefined}
        onChange={event => { setText(event.target.value); setOpen(true); setActive(0) }}
        onKeyDown={onKeyDown} />
      {selected && <button type="button" className="nb-search-clear" aria-label="Limpiar búsqueda" onClick={clear}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18" /></svg>
      </button>}
    </div>
    <p className="nb-sr" role="status" aria-live="polite">{status}</p>
    {listOpen && <div className="nb-search-pop">
      {/* El mouse no debe quitarle el foco al campo antes del clic. */}
      <ul id={listId} role="listbox" aria-label="Barrios" onMouseDown={event => event.preventDefault()}>
        {results.map((result, index) => {
          const hint = published ? shortCasesText(itemByCode.get(result.code), classes) : ''
          return <li key={result.code} id={optionId(index)} role="option" aria-selected={index === active}
            className={index === active ? 'is-active' : undefined} onClick={() => choose(result.code)} onMouseMove={() => active !== index && setActive(index)}>
            <span className="nb-search-name">{result.name}</span>
            {hint && <span className="nb-search-hint">{hint}</span>}
          </li>
        })}
      </ul>
    </div>}
    {empty && <div className="nb-search-pop nb-search-none">
      <strong>No encontramos ese barrio</strong>
      <span>Probá con otra parte del nombre o elegilo en el mapa.</span>
    </div>}
  </div>
}
