import LineIcon from './LineIcons'
import { placeCards, protectionItem } from '../services/publicHome.mjs'
import header from '../assets/portada/encabezado-patio-tanques.webp'
import balde from '../assets/portada/lugar-balde.webp'
import tambor from '../assets/portada/lugar-tambor.webp'
import bebedero from '../assets/portada/lugar-bebedero.webp'
import canaleta from '../assets/portada/lugar-canaleta.webp'
import tanque from '../assets/portada/lugar-tanque.webp'
import pileta from '../assets/portada/lugar-pileta.webp'
import mosquitero from '../assets/portada/proteccion-mosquitero.webp'
import repelente from '../assets/portada/proteccion-repelente.webp'
import report from '../assets/portada/reporte-celular.webp'

// Photos of the public home, bundled with the site (credits in src/assets/portada/CREDITOS.md).
// They illustrate published text only. Informative photos carry alt text; decorative ones use
// alt="" and are hidden from screen readers. All load lazily: below the first screen they wait for
// the scroll, and the header photo (hidden up to 600 px) is never downloaded on a phone.

const PLACE_PHOTOS = {
  balde: { src: balde, alt: 'Balde de metal lleno de agua bajo una canilla' },
  tambor: { src: tambor, alt: 'Barril de madera con agua estancada y hojas secas' },
  bebedero: { src: bebedero, alt: 'Plato de mascota con agua, en el piso junto a una pared' },
  canaleta: { src: canaleta, alt: 'Canaleta de un techo tapada con hojas secas' },
  tanque: { src: tanque, alt: 'Tanque de agua sobre la terraza de un edificio' },
  pileta: { src: pileta, alt: 'Pileta en un patio rodeado de árboles' },
}

function Photo({ src, alt = '', width, height, className = '' }) {
  return <span className={`home-photo ${className}`} aria-hidden={alt ? undefined : 'true'}>
    <img src={src} alt={alt} width={width} height={height} loading="lazy" decoding="async" />
  </span>
}

export function HeaderPhoto() {
  return <Photo className="home-photo-header" src={header} width={1200} height={800} />
}

export function ReportPhoto() {
  return <Photo className="home-photo-report" src={report} width={800} height={600} />
}

// Places that share one published item (e.g. baldes and tambores) share one card, so the item is
// shown once; the card carries the first place's photo.
export function PlacesStrip({ section }) {
  const cards = placeCards(section).filter(card => PLACE_PHOTOS[card.id])
  if (!cards.length) return null
  // No count in the title: places that share a card (baldes y tambores) would not match the cards shown.
  return <div className="home-places" data-testid="places-strip">
    <h3>Revisá estos lugares</h3>
    {/* One column per card on a wide screen (CSS --places). */}
    <ul style={{ '--places': cards.length }}>
      {cards.map(card => <li key={card.id} data-place={card.places.map(place => place.id).join(' ')}>
        <Photo src={PLACE_PHOTOS[card.id].src} alt={PLACE_PHOTOS[card.id].alt} width={480} height={480} />
        <span className="home-place-label">{card.label}</span>
        <p>{card.item}</p>
      </li>)}
    </ul>
  </div>
}

export function ProtectionCard({ section }) {
  const item = protectionItem(section)
  if (!item) return null
  return <article className="home-protection" data-testid="protection-card">
    <span className="home-tile" aria-hidden="true"><LineIcon name="shield-check" /></span>
    <h3>Protección personal</h3>
    <p>{item}</p>
    <ul>
      <li><Photo src={mosquitero} alt="Cama cubierta con un mosquitero" width={600} height={600} /><span>Mosquitero</span></li>
      <li><Photo src={repelente} alt="Frasco con atomizador para aplicar repelente" width={600} height={600} /><span>Repelente</span></li>
    </ul>
  </article>
}
