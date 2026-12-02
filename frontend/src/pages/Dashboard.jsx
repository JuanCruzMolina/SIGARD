import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import RestrictedMarkdown, { SectionSource } from '../components/RestrictedMarkdown'
import { ChartIcon, PhoneIcon } from '../components/InfoIcons'
import { HeaderPhoto, PlacesStrip, ProtectionCard, ReportPhoto } from '../components/HomePhotos'
import { loadPreventionData } from '../services/preventionData'
import { sectionsBySlug } from '../services/preventionContent.mjs'
import { EXCLUDED_YEAR_TEXT, loadActivity } from '../services/publicActivity.mjs'
import { REPORT_PRIVACY, REPORT_SCOPE, TRACKING_CODE_FORMAT } from '../services/citizenReportValidation.mjs'
import { activityState, ALARM_SLUG, alarmLine, barWidth, calendarPeaks, CARE_SLUGS, contactGroups, emergencyContact, EMPTY, FICTIONAL_NOTICE,
  isFictional, longDate, pickSections, cityNumbers, shortDate, PREVENTION_SLUG, PREVENTION_SLUGS, previewLimit, recentWeeks, seasonCalendar, weeklyTrend } from '../services/publicHome.mjs'
import '../PublicHome.css'

// Public home page (Situación actual): prevention, care, citizen report and observed aggregates only.
// Health text, phone numbers and sources come from published content; figures from the authorized
// activity package. No prediction, simulation, radio ranking or model name is shown here.

function Empty({ children, link }) {
  return <div className="home-empty" role="status"><p>{children}</p>{link}</div>
}

// "La ciudad en números" without an authorized package (or while loading): one tidy card, no figures.
function DataEmpty({ children }) {
  return <div className="home-data-empty">
    <span className="home-data-empty-icon" aria-hidden="true"><ChartIcon className="home-icon" /></span>
    <div className="home-empty" role="status"><p>{children}</p></div>
  </div>
}

function FictionalNotice() {
  return <p className="home-fictional" role="note" data-testid="fictional-notice"><strong>{FICTIONAL_NOTICE}.</strong> No corresponden a registros reales.</p>
}

function DataDate({ activity }) {
  return <p className="home-date" data-testid="data-date"><strong>Datos hasta el {longDate(activity.period.end)}.</strong> Es una reconstrucción histórica: no muestra la situación actual.</p>
}

// Horizontal bars (calendar) or columns (recent weeks). Every value is written out, so protected
// weeks read "Menos de 5" and the light bars never carry the figure alone; the list is the table view.
function Bars({ rows, max, caption, columns = false }) {
  return <ol className={`home-bars${columns ? ' columns' : ''}`} aria-label={caption}>
    {rows.map(row => <li key={row.key} className={row.known ? '' : 'protected'} style={columns && row.known ? { '--ratio': barWidth(row.value, max) / 100 } : undefined}>
      <span className="bar-label">{columns ? <><span aria-hidden="true">{row.short}</span><span className="sr-only">{row.label}</span></> : row.label}</span>
      <span className="bar-track" aria-hidden="true">{row.known && <span className="bar-fill" style={columns ? undefined : { width: `${barWidth(row.value, max)}%` }} />}</span>
      <span className="bar-value">{columns && row.known ? row.value : row.text}</span>
    </li>)}
  </ol>
}

function Figures({ data }) {
  const numbers = cityNumbers(data)
  if (!numbers) return null
  const tiles = [['Última semana con datos', numbers.last], ['Últimas 4 semanas', numbers.four], ['Tendencia', numbers.trend], ['Semanas con datos', numbers.weeks]]
  return <ul className="home-figures" data-testid="city-figures">
    {tiles.map(([label, figure]) => <li key={label} className={figure.known ? '' : 'unknown'}>
      <span>{label}</span><strong>{figure.value}</strong><small>{figure.note}</small>
    </li>)}
  </ul>
}

function ProtectionNote({ activity }) {
  return <div className="home-notes">
    <p>Un registro no siempre es un caso confirmado. Las cifras menores a 5 se muestran como «Menos de 5» para proteger la identidad de las personas.</p>
    <p>{EXCLUDED_YEAR_TEXT}</p>
    <p>Fuente: {activity.source?.label || 'paquete de actividad autorizado'}.</p>
  </div>
}

function RecentWeeks({ data }) {
  const weeks = recentWeeks(data)
  const trend = weeklyTrend(weeks)
  const max = Math.max(0, ...weeks.map(week => (Number.isInteger(week.value) ? week.value : 0)))
  return <div id="situacion" className="home-subblock home-chart">
    <div className="home-chart-head"><h3>Las últimas {weeks.length} semanas con datos</h3><span className="home-pill">Registros por semana</span></div>
    <Bars columns caption="Registros por semana en la ciudad" max={max} rows={weeks.map(week => ({ key: week.start, short: shortDate(week.start), ...week }))} />
    <div className={`home-trend ${trend.kind}`} data-testid="trend">{trend.title && <strong>{trend.title}</strong>}<p>{trend.text}</p></div>
  </div>
}

function Calendar({ data }) {
  const [chosen, setChosen] = useState(null)
  const calendar = seasonCalendar(data)
  const year = calendar.years.find(item => item.year === chosen) || calendar.years.at(-1)
  if (!year) return null
  const peaks = calendarPeaks(calendar)
  return <div id="calendario" className="home-subblock home-calendar">
    <h3>Calendario de temporada</h3>
    <p>Cómo se distribuyeron los registros a lo largo del año en años anteriores.</p>
    {peaks && <p className="home-peaks" data-testid="peaks">{peaks}</p>}
    <div className="home-years" role="group" aria-label="Elegí un año">
      {calendar.years.map(item => <button key={item.year} type="button" aria-pressed={item.year === year.year} onClick={() => setChosen(item.year)}>{item.year}</button>)}
    </div>
    <h4 data-testid="calendar-year">Registros cada 4 semanas en {year.year}</h4>
    <Bars caption={`Registros cada 4 semanas en ${year.year}`} max={calendar.max}
      rows={year.periods.map(period => ({ key: period.id, label: period.label, value: period.total, known: period.total !== null, text: period.text }))} />
    <p className="home-scale">Todas las barras usan la misma escala, para comparar entre años.</p>
  </div>
}

// Registros and Calendario in one block. Without an authorized package: one compact message.
export function CityData({ activity }) {
  if (activity.status === 'loading') return <DataEmpty>Cargando los datos de la ciudad…</DataEmpty>
  if (activity.status !== 'ready') return <DataEmpty>{activity.status === 'unavailable' ? EMPTY.activityUnavailable : EMPTY.activityDisabled}</DataEmpty>
  const data = activity.activity
  return <>
    {isFictional(data) && <FictionalNotice />}
    <DataDate activity={data} />
    <Figures data={data} />
    <div className="home-data-grid">
      <RecentWeeks data={data} />
      <Calendar data={data} />
    </div>
    <ProtectionNote activity={data} />
  </>
}

// Published sections as cards; `children` (e.g. the protection card) join the same grid.
function PublishedSections({ prevention, slugs, className = '', children }) {
  if (prevention.status === 'loading') return <Empty>Cargando contenido…</Empty>
  if (prevention.status !== 'ready') return <Empty link={<Link to="/prevencion">Ir a Prevención y ayuda</Link>}>{EMPTY.contentError}</Empty>
  const sections = pickSections(sectionsBySlug(prevention.data.sections), slugs)
  if (!sections.length) return <Empty link={<Link to="/prevencion">Ir a Prevención y ayuda</Link>}>{EMPTY.content}</Empty>
  return <div className={`home-cards ${className}`}>
    {sections.map(section => <article key={section.slug} data-slug={section.slug} className={section.slug === ALARM_SLUG ? 'alarm' : undefined}>
      <h3>{section.title}</h3>
      <RestrictedMarkdown text={section.body} limit={previewLimit(section)} />
      <SectionSource section={section} />
    </article>)}
    {children}
  </div>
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
    {line && <p><span className="home-alarm-icon" aria-hidden="true" /><span><strong>{line.title}:</strong> {line.text}</span></p>}
    {hasCall ? <EmergencyCall prevention={prevention} testId="alarm-call" /> : <a className="home-alarm-link" data-testid="alarm-link" href="#sintomas">Ver síntomas y signos de alarma</a>}
  </aside>
}

// Floating card over the header photo: the published emergency number only, never written here.
function HeroAlarmCard({ prevention }) {
  const contact = prevention.status === 'ready' ? emergencyContact(prevention.data.content) : null
  if (!contact) return null
  return <a className="home-hero-card" data-testid="hero-call" href={`tel:${contact.number_tel}`}>
    <span className="home-hero-card-icon" aria-hidden="true">!</span>
    <span><small>¿Signos de alarma?</small><strong>Llamá al {contact.number_display}</strong></span>
  </a>
}

// Redesigned section heading: small label over the title, optional link on the right.
function SectionHead({ id, eyebrow, title, children }) {
  return <div className="home-head">
    <div><p className="home-eyebrow">{eyebrow}</p><h2 id={id}>{title}</h2></div>
    {children}
  </div>
}

function Contacts({ prevention }) {
  if (prevention.status !== 'ready') return <Empty>{prevention.status === 'loading' ? 'Cargando teléfonos…' : EMPTY.contentError}</Empty>
  const { content } = prevention.data
  const { urgent, groups, reviewed } = contactGroups(content)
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
            <a className="home-source" href={contact.source_url} target="_blank" rel="noreferrer noopener">ver fuente</a>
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
              {group.sources.map(url => <a key={url} className="home-source" href={url} target="_blank" rel="noreferrer noopener">ver fuente</a>)}
            </span>
          </li>
        })}
      </ul>}
    </div>
    {reviewed && <p className="home-reviewed" data-testid="contacts-reviewed">{reviewed}</p>}
    {content.sources?.length > 0 && <details className="home-sources">
      <summary>Fuentes oficiales ({content.sources.length})</summary>
      <ul>{content.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer noopener">{source.title}</a> · {source.publisher}</li>)}</ul>
    </details>}
  </>
}

export function HomeView({ prevention, activity }) {
  const withData = activity.status === 'ready'
  const preventionSection = prevention.status === 'ready' ? sectionsBySlug(prevention.data.sections)[PREVENTION_SLUG] : null
  return <div className="public-home">
    <header className="home-hero">
      <div className="home-hero-text">
        <p className="home-chip"><span aria-hidden="true" />Dengue en La Rioja Capital</p>
        <h1>Frenemos el dengue juntos, empezando por casa.</h1>
        <p data-testid="home-subtitle">{withData
          ? 'Cómo prevenirlo, qué síntomas observar, cómo avisar sobre un posible criadero y cómo fueron los registros en años anteriores.'
          : 'Cómo prevenirlo, qué síntomas observar y cómo avisar sobre un posible criadero.'}</p>
        <nav className="home-actions" aria-label="Accesos principales">
          <Link className="home-cta-primary" to="/prevencion#reportar">Reportar un posible criadero</Link>
          <Link className="home-cta-secondary" to="/prevencion#prevenir">Cómo prevenir</Link>
          <Link className="home-cta-link" to="/mapa">Ver el mapa <span aria-hidden="true">→</span></Link>
        </nav>
      </div>
      <div className="home-hero-visual">
        <HeaderPhoto />
        <HeroAlarmCard prevention={prevention} />
      </div>
    </header>

    <AlarmStrip prevention={prevention} />

    <section className="home-band" id="hoy" aria-labelledby="home-today-title">
      <SectionHead id="home-today-title" eyebrow="Prevención" title="Qué podés hacer hoy">
        <Link className="home-more home-arrow" data-testid="see-all" to="/prevencion#prevenir" aria-describedby="home-today-title">Ver todo</Link>
      </SectionHead>
      <PlacesStrip section={preventionSection} />
      <PublishedSections prevention={prevention} slugs={PREVENTION_SLUGS} className="numbered">
        <ProtectionCard section={preventionSection} />
      </PublishedSections>
    </section>

    <section className="home-band tint" id="sintomas" aria-labelledby="home-care-title">
      <SectionHead id="home-care-title" eyebrow="Salud" title="Síntomas y cuándo consultar">
        <Link className="home-more home-arrow" data-testid="see-all" to="/prevencion#sintomas" aria-describedby="home-care-title">Ver todo</Link>
      </SectionHead>
      <PublishedSections prevention={prevention} slugs={CARE_SLUGS} className="care" />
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
          <div className="home-privacy"><span className="home-privacy-icon" aria-hidden="true">✓</span><p><strong>{REPORT_PRIVACY.lead}</strong> {REPORT_PRIVACY.body}</p></div>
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

    <section className="home-band data" id="datos" aria-labelledby="home-data-title">
      <SectionHead id="home-data-title" eyebrow="Situación" title="La ciudad en números" />
      <CityData activity={activity} />
    </section>

    <section className="home-band contacts" id="contactos" aria-labelledby="home-contacts-title">
      <SectionHead id="home-contacts-title" eyebrow="Contacto" title="Teléfonos y canales oficiales" />
      <Contacts prevention={prevention} />
    </section>

  </div>
}

export default function Dashboard() {
  const [prevention, setPrevention] = useState({ status: 'loading' })
  const [activity, setActivity] = useState({ status: 'loading' })
  useEffect(() => {
    let live = true
    loadPreventionData().then(data => { if (live) setPrevention({ status: 'ready', data }) }, () => { if (live) setPrevention({ status: 'error' }) })
    loadActivity().then(result => { if (live) setActivity(activityState(result)) })
    return () => { live = false }
  }, [])
  return <HomeView prevention={prevention} activity={activity} />
}
