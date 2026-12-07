import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import RestrictedMarkdown from '../components/RestrictedMarkdown'
import LineIcon from '../components/LineIcons'
import { PhoneIcon } from '../components/InfoIcons'
import { HeaderPhoto, PlacesStrip, ProtectionCard, ReportPhoto } from '../components/HomePhotos'
import { loadPreventionData } from '../services/preventionData'
import { INTRO_SLUGS, PAGE_SLUGS, sectionsBySlug } from '../services/preventionContent.mjs'
import { hashId } from '../services/preventionPage.mjs'
import { REPORT_PRIVACY, REPORT_SCOPE, TRACKING_CODE_FORMAT } from '../services/citizenReportValidation.mjs'
import { ALARM_SLUG, alarmLine, CARE_SLUGS, contactGroups, emergencyContact, EMPTY, illustratedItems, officialSources, pickSections, PREVENTION_SLUG, PREVENTION_SLUGS, sourcesLine } from '../services/publicHome.mjs'
import '../PublicHome.css'

// Public home page (Inicio): all the health content of the public site (prevention, symptoms, more
// preventive information and phones, complete), the citizen report access and the official channels.
// Health text, phone numbers and sources come from published content (Administración → Contenido
// preventivo). No figures, prediction, simulation, radio ranking or model name is shown here.
// Sources are named once, in the line after the prevention cards (SourcesLine), never per card.

const SOURCES_ID = 'fuentes-oficiales'
// Line icon of each prevention card (they are not steps, so no numbers).
const TIP_ICONS = { prevencion: 'check', 'control-vectorial': 'info' }
const CARE_ICONS = { sintomas: 'thermometer', 'consejos-medicos': 'circle-help', [ALARM_SLUG]: 'circle-alert' }

function Empty({ children, link }) {
  return <div className="home-empty" role="status"><p>{children}</p>{link}</div>
}

// Published sections as cards, each with its complete body; `children` (e.g. the protection card)
// join the same grid. `inserts` adds a published block between a card's title and its body, `omit`
// leaves out items already shown elsewhere on the page and `icons` puts a line icon over a card title.
function PublishedSections({ prevention, slugs, className = '', inserts = {}, omit = {}, icons = {}, children }) {
  if (prevention.status === 'loading') return <Empty>Cargando contenido…</Empty>
  if (prevention.status !== 'ready') return <Empty>{EMPTY.contentError}</Empty>
  const sections = pickSections(sectionsBySlug(prevention.data.sections), slugs)
  if (!sections.length) return <Empty>{EMPTY.content}</Empty>
  return <div className={`home-cards ${className}`}>
    {sections.map(section => <article key={section.slug} data-slug={section.slug} className={section.slug === ALARM_SLUG ? 'alarm' : undefined}>
      {icons[section.slug] && <span className="home-tile" aria-hidden="true"><LineIcon name={icons[section.slug]} /></span>}
      <h3>{section.title}</h3>
      {inserts[section.slug]}
      <RestrictedMarkdown text={section.body} omit={omit[section.slug]} />
    </article>)}
    {children}
  </div>
}

// Published intro text (reserved slug) under a section title; nothing when it is not published.
function SectionIntro({ section }) {
  if (!section) return null
  return <div className="home-intro" data-slug={section.slug}><RestrictedMarkdown text={section.body} /></div>
}

// Highlighted sentence inside the prevention card: the published title, with its body below.
function PreventionPrinciple({ section }) {
  if (!section) return null
  return <div className="home-principle" data-slug={section.slug}>
    <p className="home-principle-title">{section.title}</p>
    <RestrictedMarkdown text={section.body} />
  </div>
}

// «Más información preventiva»: published sections outside the reserved page slugs, complete.
function ExtraSections({ sections }) {
  if (!sections.length) return null
  return <div id="mas-informacion" className="home-extra" aria-labelledby="home-extra-title">
    <h3 id="home-extra-title">Más información preventiva</h3>
    <div className="home-cards extra">
      {sections.map(section => <article key={section.slug} data-slug={section.slug}>
        <h3>{section.title}</h3>
        <RestrictedMarkdown text={section.body} />
      </article>)}
    </div>
  </div>
}

// The only sources mention of the home: the organisms of every published section and the content
// review date (omitted when there is none). The link opens «Fuentes oficiales» at the end of the page.
function openSources() {
  const details = document.getElementById(SOURCES_ID)
  if (details) details.open = true
}

function SourcesLine({ prevention }) {
  if (prevention.status !== 'ready') return null
  const { content, sections } = prevention.data
  const line = sourcesLine(sections, content)
  if (!line) return null
  const guides = content.sources?.length ? <a href={`#${SOURCES_ID}`} onClick={openSources}>{line.guides}</a> : line.guides
  return <p className="home-sources-line" data-testid="sources-line">Información basada en las {guides}.{line.reviewed && ` ${line.reviewed}`}</p>
}

function EmergencyCall({ prevention, testId = 'emergency-call' }) {
  const contact = prevention.status === 'ready' ? emergencyContact(prevention.data.content) : null
  if (!contact) return null
  return <a className="home-call" data-testid={testId} href={`tel:${contact.number_tel}`}><PhoneIcon className="home-icon" />{contact.label}: {contact.number_display}</a>
}

// Alarm strip under the accesses: the published alarm signs in one line and the published emergency
// number. Without a confirmed number, a link to the symptoms block instead.
function AlarmStrip({ prevention }) {
  if (prevention.status !== 'ready') return null
  const line = alarmLine(sectionsBySlug(prevention.data.sections)[ALARM_SLUG])
  const hasCall = Boolean(emergencyContact(prevention.data.content))
  if (!line && !hasCall) return null
  return <aside className="home-alarm" data-testid="alarm-strip" aria-label="Signos de alarma">
    {line && <p><span className="home-alarm-icon" aria-hidden="true"><LineIcon name="circle-alert" /></span><span><strong>{line.title}:</strong> {line.text}</span></p>}
    {hasCall ? <EmergencyCall prevention={prevention} testId="alarm-call" /> : <a className="home-alarm-link" data-testid="alarm-link" href="#sintomas">Ver síntomas y signos de alarma</a>}
  </aside>
}

// Floating card over the header photo: the published emergency number only, never written here.
function HeroAlarmCard({ prevention }) {
  const contact = prevention.status === 'ready' ? emergencyContact(prevention.data.content) : null
  if (!contact) return null
  return <a className="home-hero-card" data-testid="hero-call" href={`tel:${contact.number_tel}`}>
    <span className="home-hero-card-icon" aria-hidden="true"><LineIcon name="circle-alert" size={22} /></span>
    <span><small>¿Signos de alarma?</small><strong>Llamá al {contact.number_display}</strong></span>
  </a>
}

// Redesigned section heading: small label over the title, optional intro under it and optional
// content on the right.
function SectionHead({ id, eyebrow, title, intro, children }) {
  return <div className="home-head">
    <div><p className="home-eyebrow">{eyebrow}</p><h2 id={id}>{title}</h2>{intro}</div>
    {children}
  </div>
}

function Contacts({ prevention }) {
  if (prevention.status !== 'ready') return <Empty>{prevention.status === 'loading' ? 'Cargando teléfonos…' : EMPTY.contentError}</Empty>
  const { content } = prevention.data
  const { urgent, groups } = contactGroups(content)
  const sources = officialSources(content)
  return <>
    {urgent.length + groups.length === 0 && <Empty>{EMPTY.contacts}</Empty>}
    {/* One row of cards: emergency contacts first (red, dark green), then the other published groups. */}
    <div className="home-phones">
      {urgent.length > 0 && <ul className="home-urgent" data-testid="urgent-contacts">
        {urgent.map(contact => <li key={contact.id}>
          <strong>{contact.label}</strong>
          <span>{contact.purpose}</span>
          <span className="home-phone-number">{contact.number_display}</span>
          <span className="home-phone-actions">
            <a className="home-call" href={`tel:${contact.number_tel}`} aria-label={`Llamar a ${contact.label}: ${contact.number_display}`}>Llamar</a>
          </span>
        </li>)}
      </ul>}
      {groups.length > 0 && <ul className="home-contacts" data-testid="contact-list">
        {groups.map(group => {
          const [first, ...others] = group.contacts
          return <li key={group.label}>
            <strong>{group.label}</strong>
            <span>{group.purpose}</span>
            <a className="home-phone-number" href={`tel:${first.number_tel}`}>{first.number_display}</a>
            {others.length > 0 && <span className="home-numbers">También: {others.map((contact, index) => <span key={contact.id}>{index > 0 && ' · '}<a href={`tel:${contact.number_tel}`}>{contact.number_display}</a></span>)}</span>}
            <span className="home-phone-actions">
              <a className="home-dial" href={`tel:${first.number_tel}`} aria-label={`Llamar a ${group.label}: ${first.number_display}`}>Llamar</a>
            </span>
          </li>
        })}
      </ul>}
    </div>
    {/* Phone sources live only here: the published list plus any phone source it lacks. */}
    {sources.length > 0 && <details className="home-sources" id={SOURCES_ID}>
      <summary><LineIcon name="chevron-right" size={20} className="home-chevron-closed" /><LineIcon name="chevron-down" size={20} className="home-chevron-open" />Fuentes oficiales ({sources.length})</summary>
      <ul>{sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer noopener">{source.title}</a>{source.publisher && ` · ${source.publisher}`}</li>)}</ul>
    </details>}
  </>
}

export function HomeView({ prevention }) {
  const ready = prevention.status === 'ready'
  const bySlug = ready ? sectionsBySlug(prevention.data.sections) : {}
  const preventionSection = bySlug[PREVENTION_SLUG] || null
  // Same rule as the former /prevencion «Más información»: published sections outside the reserved slugs.
  const extraSections = ready ? prevention.data.sections.filter(section => !PAGE_SLUGS.includes(section.slug)) : []
  return <div className="public-home" data-sections-source={ready ? prevention.data.sectionsSource : undefined}>
    <header className="home-hero">
      <div className="home-hero-text">
        <p className="home-chip"><span aria-hidden="true" />Dengue en La Rioja Capital</p>
        <h1>Frenemos el dengue juntos, empezando por casa.</h1>
        <p data-testid="home-subtitle">Cómo prevenirlo, qué síntomas observar y cómo avisar sobre un posible criadero.</p>
        <nav className="home-actions" aria-label="Accesos principales">
          <Link className="home-cta-primary" to="/prevencion#reportar">Reportar un posible criadero</Link>
          <a className="home-cta-secondary" href="#hoy">Cómo prevenir</a>
          <Link className="home-cta-link" to="/mapa">Ver el mapa <LineIcon name="arrow-right" size={20} /></Link>
        </nav>
      </div>
      <div className="home-hero-visual">
        <HeaderPhoto />
        <HeroAlarmCard prevention={prevention} />
      </div>
    </header>

    <AlarmStrip prevention={prevention} />

    <section className="home-band" id="hoy" aria-labelledby="home-today-title">
      <SectionHead id="home-today-title" eyebrow="Prevención" title="Qué podés hacer hoy" intro={<SectionIntro section={bySlug[INTRO_SLUGS.preventionSummary]} />} />
      <PlacesStrip section={preventionSection} />
      <PublishedSections prevention={prevention} slugs={PREVENTION_SLUGS} className="tips" icons={TIP_ICONS}
        inserts={{ [PREVENTION_SLUG]: <PreventionPrinciple section={bySlug[INTRO_SLUGS.preventionPrinciple]} /> }}
        omit={{ [PREVENTION_SLUG]: illustratedItems(preventionSection) }}>
        <ProtectionCard section={preventionSection} />
      </PublishedSections>
      <ExtraSections sections={extraSections} />
      <SourcesLine prevention={prevention} />
    </section>

    <section className="home-band tint" id="sintomas" aria-labelledby="home-care-title">
      <SectionHead id="home-care-title" eyebrow="Salud" title="Síntomas y cuándo consultar" intro={<>
        <SectionIntro section={bySlug[INTRO_SLUGS.symptomsHeading]} />
        <p className="home-diagnosis" data-testid="diagnosis-note">SIGARD brinda orientación general; no realiza diagnósticos.</p>
      </>} />
      <PublishedSections prevention={prevention} slugs={CARE_SLUGS} className="care" icons={CARE_ICONS} />
      <div className="home-links">
        <EmergencyCall prevention={prevention} />
        <Link className="home-outline" to="/prevencion#centros">Buscar un centro de salud</Link>
      </div>
    </section>

    <section className="home-band plain" id="reporte" aria-labelledby="home-report-title">
      <div className="home-report">
        <div className="home-report-text">
          <SectionHead id="home-report-title" eyebrow="Participación" title="Avisá sobre un posible criadero" />
          <p className="home-lead">Podés avisar sobre agua acumulada, chatarra, microbasurales u otros lugares donde se puede criar el mosquito.</p>
          <ol className="home-steps">
            <li><strong>Contá qué viste.</strong> Elegí una categoría y describilo en pocas palabras, sin datos personales.</li>
            <li><strong>Marcá el lugar.</strong> Indicá en el mapa la ubicación aproximada.</li>
            <li><strong>Guardá tu código.</strong> Con el código de seguimiento podés consultar cómo avanza tu reporte.</li>
          </ol>
          <div className="home-privacy"><span className="home-privacy-icon" aria-hidden="true"><LineIcon name="shield-check" /></span><p><strong>{REPORT_PRIVACY.lead}</strong> {REPORT_PRIVACY.body}</p></div>
          <div className="home-links"><Link className="home-button" to="/prevencion#reportar">Hacer un reporte</Link><Link className="home-outline" to="/prevencion#seguimiento">Consultar un reporte</Link></div>
          <p className="home-muted">{REPORT_SCOPE}</p>
        </div>
        <div className="home-report-visual">
          <ReportPhoto />
          {/* Only the shape of a tracking code (the lookup placeholder), never a real or invented code. */}
          <div className="home-code-card" data-testid="code-format">
            <small>Tu código de seguimiento</small>
            <strong>{TRACKING_CODE_FORMAT}</strong>
            <span>Formato del código</span>
          </div>
        </div>
      </div>
    </section>

    <section className="home-band contacts" id="contactos" aria-labelledby="home-contacts-title">
      <SectionHead id="home-contacts-title" eyebrow="Contacto" title="Teléfonos y canales oficiales" />
      <Contacts prevention={prevention} />
    </section>

  </div>
}

export default function Dashboard() {
  const [prevention, setPrevention] = useState({ status: 'loading' })
  const { hash } = useLocation()
  useEffect(() => {
    let live = true
    loadPreventionData().then(data => { if (live) setPrevention({ status: 'ready', data }) }, () => { if (live) setPrevention({ status: 'error' }) })
    return () => { live = false }
  }, [])
  // Links such as /#sintomas (or the old /prevencion anchors, redirected here) arrive before the
  // published content exists: scroll to the anchor once it has loaded.
  const loading = prevention.status === 'loading'
  useEffect(() => {
    const id = !loading && hashId(hash)
    if (id === SOURCES_ID) openSources()
    if (id) document.getElementById(id)?.scrollIntoView()
  }, [loading, hash])
  return <HomeView prevention={prevention} />
}
