import LineIcon from './LineIcons'
import RestrictedMarkdown, { SectionSource } from './RestrictedMarkdown'
import { CONTENT_PENDING, INTRO_SLUGS } from '../services/preventionContent.mjs'

// One source line per distinct published source, under the cards.
const distinctSources = items => items.filter((section, index) => section?.source_url && items.findIndex(other =>
  other?.source_url === section.source_url && other?.source_label === section.source_label && other?.version === section.version) === index)

// Every health sentence comes from a published section (Administración → Contenido preventivo).
export default function SymptomsAlert({ sections, emergencyNumber }) {
  const symptoms = sections.sintomas
  const advice = sections['consejos-medicos']
  const warning = sections['signos-alarma']
  const heading = sections[INTRO_SLUGS.symptomsHeading]
  if (!symptoms && !advice && !warning) return null
  return <section id="sintomas" className="info-section symptoms-section" aria-labelledby="symptoms-title">
    <div className="info-section-heading"><p className="prv-eyebrow">Salud</p><h2 id="symptoms-title">{heading?.title || 'Síntomas'}</h2><div className="section-intro" data-slug={heading ? heading.slug : undefined}>{heading
      ? <><RestrictedMarkdown text={heading.body}/><SectionSource section={heading}/></>
      : <p className="content-pending" role="status">{CONTENT_PENDING}</p>}<p>SIGARD brinda orientación general; no realiza diagnósticos.</p></div></div>
    <div className="symptom-columns">
      {(symptoms || advice) && <article className="prv-card symptom-card">
        {symptoms && <div className="symptom-block"><span className="prv-tile"><LineIcon name="thermometer"/></span><h3>{symptoms.title}</h3><RestrictedMarkdown text={symptoms.body} listClassName="prv-dots"/></div>}
        {advice && <div className="care-advice"><span className="prv-tile"><LineIcon name="circle-help"/></span><h3>{advice.title}</h3><RestrictedMarkdown text={advice.body} listClassName="prv-dots"/></div>}
      </article>}
      <article className="alarm-panel"><span className="prv-tile alarm"><LineIcon name="circle-alert"/></span>{warning && <><h3>{warning.title}</h3><RestrictedMarkdown text={warning.body} listClassName="prv-dots"/></>}<a className="emergency-call" href={`tel:${emergencyNumber}`}>Llamar al {emergencyNumber}</a></article>
    </div>
    <div className="symptom-sources">{distinctSources([symptoms, advice, warning]).map(section => <SectionSource key={section.slug} section={section}/>)}</div>
  </section>
}
