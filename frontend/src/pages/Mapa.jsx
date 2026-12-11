import { Link } from 'react-router-dom'
import { PageIntro } from '../components/SigardComponents'
import PublicNeighborhoods from '../components/PublicNeighborhoods'

// /mapa muestra sólo los casos por barrio; cualquier valor de `ver` (incluido `ver=barrios`) abre esta pantalla.
// `predictiveLink` llega sólo con un enlace viejo del visor predictivo y apunta a Administración, conservando su estado.
export default function Mapa({ predictiveLink }) {
  const intro = <PageIntro title="Casos de dengue por barrio"><p>Casos registrados por el equipo de salud, sumados por barrio. No se muestran domicilios ni datos de personas.</p></PageIntro>
  return <div className="content-wrap">
    {predictiveLink && <p className="predictive-moved" role="note"><Link to={predictiveLink}>El módulo predictivo está en Administración</Link></p>}
    <PublicNeighborhoods intro={intro} />
  </div>
}
