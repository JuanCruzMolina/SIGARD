import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import CitizenReportForm from '../components/CitizenReportForm'
import HealthFacilitiesMap from '../components/HealthFacilitiesMap'
import LineIcon from '../components/LineIcons'
import ReportStatusLookup from '../components/ReportStatusLookup'
import { loadPreventionData, PREVENTION_DATA_ERROR } from '../services/preventionData'
import { activeSection, hashId, legacyAnchorTarget } from '../services/preventionPage.mjs'
import '../Prevention.css'
import '../PreventionPage.css'

// Ayuda y reportes (/prevencion): health facilities, the anonymous report and its follow-up. The
// health content (prevention, symptoms, more information and phones) lives on Inicio only; the
// published content is still loaded here for the facilities directory and the emergency number.
const INDEX_ITEMS = [['centros', 'Centros de salud'], ['reportar', 'Reportar'], ['seguimiento', 'Seguimiento']]

// «En esta página»: chips of the sections present, the current one marked with aria-current.
function PageIndex({ items }) {
  const [current, setCurrent] = useState(items[0]?.[0])
  const ids = items.map(([id]) => id).join(' ')
  useEffect(() => {
    let frame = 0
    const update = () => {
      frame = 0
      // Below the sticky header and index (whichever is lower), plus a margin.
      const bottom = selector => Math.max(document.querySelector(selector)?.getBoundingClientRect().bottom || 0, 0)
      const threshold = Math.max(bottom('#page-index'), bottom('.site-header')) + 96
      const tops = ids.split(' ').map(id => [id, document.getElementById(id)?.getBoundingClientRect().top ?? Infinity])
      const atPageEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
      setCurrent(activeSection(tops, threshold, atPageEnd))
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => { window.removeEventListener('scroll', schedule); window.removeEventListener('resize', schedule); cancelAnimationFrame(frame) }
  }, [ids])
  return <nav id="page-index" className="section-nav" aria-labelledby="page-index-label">
    <span id="page-index-label">En esta página</span>
    <ul>{items.map(([id, label]) => <li key={id}><a href={`#${id}`} aria-current={current === id ? 'location' : undefined} onClick={() => setCurrent(id)}>{label}</a></li>)}</ul>
  </nav>
}

export default function Prevencion() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const { hash } = useLocation()
  // Old anchors of the health blocks (#prevenir, #sintomas, #contactos, #mas-informacion) now live on Inicio.
  const legacyTarget = legacyAnchorTarget(hash)
  useEffect(() => {
    if (legacyTarget) navigate(legacyTarget, { replace: true })
  }, [legacyTarget, navigate])

  useEffect(() => {
    loadPreventionData().then(setData).catch(() => setError(PREVENTION_DATA_ERROR))
  }, [])

  // Links such as /prevencion#reportar (home page accesses) arrive before the sections exist:
  // scroll to the anchor once the content is rendered.
  useEffect(() => {
    const id = data && hashId(window.location.hash)
    if (id) document.getElementById(id)?.scrollIntoView()
  }, [data])

  if (error) {
    return <main className="error-state" role="alert"><h1>Ayuda y reportes</h1><p>{error}</p></main>
  }
  if (!data || legacyTarget) {
    return <main className="loading-state"><span className="spinner" />Cargando centros de salud…</main>
  }

  const { content, facilities, sectionsSource } = data
  const emergency = content.emergency_number
  return (
    <main className="prevention-page" data-sections-source={sectionsSource}>
      <section className="prevention-hero" aria-labelledby="prevention-page-title">
        <div className="hero-content">
          <p className="prv-eyebrow">Ayuda y reportes</p>
          <h1 id="prevention-page-title">Atención cerca tuyo y un canal para avisar</h1>
          <p>Encontrá centros públicos de salud, avisá en forma anónima sobre un posible criadero y consultá cómo avanza tu reporte.</p>
        </div>
        <aside className="emergency-panel" aria-labelledby="emergency-panel-title">
          <div><span className="prv-alert-icon"><LineIcon name="circle-alert"/></span><p><span>Ante signos de alarma</span><strong id="emergency-panel-title">No esperes. Buscá atención urgente.</strong></p></div>
          <a href={`tel:${emergency}`}>Llamar al {emergency}</a>
        </aside>
      </section>

      <PageIndex items={INDEX_ITEMS} />

      <div className="prevention-content">
        <HealthFacilitiesMap collection={facilities} />

        <div className="report-band">
          <CitizenReportForm />
          <ReportStatusLookup />
        </div>
      </div>
    </main>
  )
}
