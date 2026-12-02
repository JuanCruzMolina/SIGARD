import LineIcon from './LineIcons'
import RestrictedMarkdown, { SectionSource } from './RestrictedMarkdown'
import { CONTENT_PENDING, INTRO_SLUGS, parseRestrictedMarkdown } from '../services/preventionContent.mjs'

const listItemCount = text => parseRestrictedMarkdown(text).reduce((total, block) => total + (block.type === 'list' ? block.items.length : 0), 0)

// Every health sentence comes from a published section (Administración → Contenido preventivo).
export default function PreventionGuide({ sections }) {
  const prevention = sections.prevencion
  const vector = sections['control-vectorial']
  const summary = sections[INTRO_SLUGS.preventionSummary]
  const principle = sections[INTRO_SLUGS.preventionPrinciple]
  if (!prevention && !vector) return null
  const count = prevention ? listItemCount(prevention.body) : 0
  return <section id="prevenir" className="info-section prevention-section" aria-labelledby="prevention-title">
    <div className="info-section-heading"><p className="prv-eyebrow">Prevención</p><h2 id="prevention-title">{prevention?.title || 'Prevención'}</h2>{summary && <div className="section-intro" data-slug={summary.slug}><RestrictedMarkdown text={summary.body}/><SectionSource section={summary}/></div>}</div>
    <div className="prevention-layout">
      {prevention && <article className="prv-card prevention-actions" aria-labelledby={principle ? 'prevention-principle-title' : undefined}>
        <div className="prevention-principle" data-slug={principle ? principle.slug : undefined}>{principle
          ? <div><h3 id="prevention-principle-title">{principle.title}</h3><RestrictedMarkdown text={principle.body}/><SectionSource section={principle}/></div>
          : <p className="content-pending" role="status">{CONTENT_PENDING}</p>}
          {count > 0 && <span className="prv-count">{count} {count === 1 ? 'acción' : 'acciones'}</span>}</div>
        <div className="section-body"><RestrictedMarkdown text={prevention.body} listClassName="action-list" itemAsParagraph/><SectionSource section={prevention}/></div>
      </article>}
      {vector && <aside className="vector-note" aria-labelledby="vector-title"><span className="prv-tile solid"><LineIcon name="info"/></span><h3 id="vector-title">{vector.title}</h3><RestrictedMarkdown text={vector.body}/><SectionSource section={vector}/></aside>}
    </div>
  </section>
}
