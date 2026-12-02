import { useEffect, useState } from 'react'
import CitizenReportForm from '../components/CitizenReportForm'
import HealthFacilitiesMap from '../components/HealthFacilitiesMap'
import LineIcon from '../components/LineIcons'
import PreventionGuide from '../components/PreventionGuide'
import RestrictedMarkdown, { SectionSource } from '../components/RestrictedMarkdown'
import ReportStatusLookup from '../components/ReportStatusLookup'
import SymptomsAlert from '../components/SymptomsAlert'
import { loadPreventionData, PREVENTION_DATA_ERROR } from '../services/preventionData'
import { PAGE_SLUGS, sectionsBySlug } from '../services/preventionContent.mjs'
import { activeSection, contactCards, longDate, shortDate } from '../services/preventionPage.mjs'
import '../Prevention.css'
import '../PreventionPage.css'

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

  useEffect(() => {
    loadPreventionData().then(setData).catch(() => setError(PREVENTION_DATA_ERROR))
  }, [])

  // Links such as /prevencion#reportar (home page accesses) arrive before the sections exist:
  // scroll to the anchor once the content is rendered.
  useEffect(() => {
    const id = data && decodeURIComponent(window.location.hash.slice(1))
    if (id) document.getElementById(id)?.scrollIntoView()
  }, [data])

  if (error) {
    return <main className="error-state" role="alert"><h1>Prevención y ayuda</h1><p>{error}</p></main>
  }
  if (!data) {
    return <main className="loading-state"><span className="spinner" />Cargando información sanitaria…</main>
  }

  const { content, facilities, sections, sectionsSource } = data
  const bySlug = sectionsBySlug(sections)
  const extraSections = sections.filter(section => !PAGE_SLUGS.includes(section.slug))
  const hasPrevention = bySlug.prevencion || bySlug['control-vectorial']
  const hasSymptoms = bySlug.sintomas || bySlug['consejos-medicos'] || bySlug['signos-alarma']
  const indexItems = [
    hasPrevention && ['prevenir', 'Prevención'],
    hasSymptoms && ['sintomas', 'Síntomas'],
    extraSections.length > 0 && ['mas-informacion', 'Más información'],
    ['centros', 'Centros de salud'],
    ['contactos', 'Teléfonos'],
    ['reportar', 'Reportar'],
    ['seguimiento', 'Seguimiento'],
  ].filter(Boolean)
  const emergency = content.emergency_number
  return (
    <main className="prevention-page" data-sections-source={sectionsSource}>
      <section className="prevention-hero" aria-labelledby="prevention-page-title">
        <div className="hero-content">
          <p className="prv-eyebrow">Prevención y ayuda</p>
          <h1 id="prevention-page-title">Cuidarnos del dengue empieza en cada casa y cada barrio</h1>
          <p>Encontrá acciones claras, centros públicos de salud y un canal anónimo para avisar sobre problemas que requieran evaluación.</p>
        </div>
        <aside className="emergency-panel" aria-labelledby="emergency-panel-title">
          <div><span className="prv-alert-icon"><LineIcon name="circle-alert"/></span><p><span>Ante signos de alarma</span><strong id="emergency-panel-title">No esperes. Buscá atención urgente.</strong></p></div>
          <a href={`tel:${emergency}`}>Llamar al {emergency}</a>
        </aside>
      </section>

      <PageIndex items={indexItems} />

      <div className="prevention-content">
        <PreventionGuide sections={bySlug} />
        <SymptomsAlert sections={bySlug} emergencyNumber={emergency} />
        {extraSections.length > 0 && <section id="mas-informacion" className="info-section extra-sections" aria-labelledby="extra-title">
          <div className="info-section-heading"><p className="prv-eyebrow">Prevención</p><h2 id="extra-title">Más información preventiva</h2></div>
          <div className="extra-section-list">{extraSections.map(section => <article key={section.slug} className="prv-card" data-slug={section.slug}><h3>{section.title}</h3><RestrictedMarkdown text={section.body} listClassName="prv-dots"/><SectionSource section={section}/></article>)}</div>
        </section>}
        <HealthFacilitiesMap collection={facilities} />

        <section id="contactos" className="info-section contact-section" aria-labelledby="contacts-title">
          <div className="info-section-heading">
            <p className="prv-eyebrow">Contacto</p>
            <h2 id="contacts-title">Teléfonos útiles</h2>
            {content.reviewed_at && <p className="prv-badge">Revisados el {shortDate(content.reviewed_at)}</p>}
          </div>
          <ul className="contact-list">
            {contactCards(content.contacts).map(({ main, extra }) => (
              <li key={main.id} className={main.number_tel === emergency ? 'contact-alarm' : main.category === 'emergencia' ? 'contact-emergency' : undefined}>
                <h3>{main.label}</h3>
                <p>{main.purpose}</p>
                <p className={`contact-number${main.number_display.length > 9 ? ' long' : ''}`}>{main.number_display}</p>
                {extra.length > 0 && <p className="contact-extra">También: {extra.map((contact, index) => <span key={contact.id}>{index > 0 && ' · '}<a href={`tel:${contact.number_tel}`}>{contact.number_display}</a></span>)}</p>}
                <a className="contact-call" href={`tel:${main.number_tel}`}>Llamar<span className="sr-only"> al {main.number_display}, {main.label}</span></a>
              </li>
            ))}
          </ul>
        </section>

        <div className="report-band">
          <CitizenReportForm />
          <ReportStatusLookup />
        </div>

        <section className="source-section" aria-labelledby="source-title">
          <div>
            <p className="prv-eyebrow">Fuentes</p>
            <h2 id="source-title">Información de fuentes oficiales</h2>
            <p>Todo el contenido de esta página se basa en estas fuentes. Revisado el {longDate(content.reviewed_at)}.</p>
          </div>
          <ul>
            {content.sources.map((source) => (
              <li key={source.url}>
                <a href={source.url} target="_blank" rel="noreferrer">{source.title}<span className="sr-only"> (enlace externo, se abre en otra pestaña)</span><LineIcon name="external-link" className="external-icon"/></a>
                <span>{source.publisher}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  )
}
