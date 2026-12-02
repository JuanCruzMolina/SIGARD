import { Link } from 'react-router-dom'
import EmergencyChip from './EmergencyChip'
import LineIcon from './LineIcons'
import './AdminLogin.css'

// Reduced header of the staff access (/admin without a session): brand, Emergencias 107 and
// «Volver al sitio». No menu and no «Reportar criadero». The brand is not a link, so the focus
// order starts at Emergencias 107.
export default function StaffHeader() {
  return <header className="staff-header">
    <div className="staff-brand"><span className="brand-mark" aria-hidden="true">S</span><span><strong>SIGARD</strong><small>Vigilancia territorial del dengue</small></span></div>
    <div className="staff-actions">
      <EmergencyChip/>
      <Link className="login-back" to="/"><LineIcon name="arrow-left"/>Volver al sitio</Link>
    </div>
  </header>
}
