import { useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { getDisclaimer, getExperimentalCollection, getSelectedPrediction, getSelectedWeek } from '../services/sigardData'
import { MethodNotice, PageIntro, TemporalControls, TerritorialMap } from '../components/SigardComponents'
import PublicNeighborhoods from '../components/PublicNeighborhoods'

// Capas de /mapa: las dos por radio (por defecto, la simulación) y «Barrios» (casos por barrio, Situación actual D).
const MAP_VIEWS = [
  { key: 'context', label: 'Contexto territorial' },
  { key: 'simulation', label: 'Simulación espacial' },
  { key: 'neighborhoods', label: 'Barrios' },
]

// /mapa?ver=barrios abre directamente la capa «Barrios». No se usa `capa`: es un parámetro del visor predictivo y,
// con sesión de admin, redirige allí. Cualquier otro valor de `ver` abre la capa por defecto.
function initialMapView(search) {
  return new URLSearchParams(search).get('ver') === 'barrios' ? 'neighborhoods' : 'simulation'
}

const SYNTHETIC_NOTICE = 'Distribución territorial sintética, construida sólo para ilustrar cómo se vería una estimación repartida en el territorio. No representa casos observados, ubicaciones reales ni una predicción espacial validada.'

// F3: /mapa is always the public map. In local development the predictive viewer moved to
// Administración; `predictiveLink` (given only there) points to it, keeping any viewer state.
export default function Mapa({ data, selectedCutoffDate, onCutoffChange, predictiveLink }) {
  const { search } = useLocation()
  const [territorialView, setTerritorialView] = useState(() => initialMapView(search))
  const byNeighborhood = territorialView === 'neighborhoods'
  const selectedWeek = getSelectedWeek(data, selectedCutoffDate)
  getSelectedPrediction(data, selectedCutoffDate)
  const simulation = useMemo(() => getExperimentalCollection(data, selectedCutoffDate), [data, selectedCutoffDate])
  const geojson = territorialView === 'context' ? data.territorialContext : simulation
  // The synthetic-layer warning is written here (same text with API or static data): the published
  // metadata text still carries an older wording.
  const disclaimer = territorialView === 'context' ? getDisclaimer(data.metadata, 'territorial_context') : SYNTHETIC_NOTICE
  return <div className="content-wrap">
    {predictiveLink && <p className="predictive-moved" role="note"><Link to={predictiveLink}>El módulo predictivo está en Administración</Link></p>}
    <PageIntro title="Mapa público agregado"><p>Explorá el contexto territorial, la simulación espacial semanal o los casos registrados por barrio sin exponer coordenadas individuales ni datos personales.</p></PageIntro>
    <TemporalControls weeks={data.availableWeeks.weeks} selectedCutoffDate={selectedCutoffDate} onCutoffChange={onCutoffChange} selectedWeek={selectedWeek} territorialView={territorialView} onViewChange={setTerritorialView} views={MAP_VIEWS} showWeek={!byNeighborhood} />
    {byNeighborhood
      ? <PublicNeighborhoods />
      : <><MethodNotice title="Privacidad y alcance">{disclaimer}</MethodNotice><TerritorialMap geojson={geojson} view={territorialView} disclaimer={disclaimer} /></>}
  </div>
}
