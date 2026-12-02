import { useEffect, useState } from 'react'
import { loadPublicContent } from '../services/preventionData'
import { emergencyContact } from '../services/publicHome.mjs'

// Emergency access of the public header. The number is never written here: it comes from the
// published content and follows the contacts rule (shown only when its contact is published).
export default function EmergencyChip() {
  const [contact, setContact] = useState(null)
  useEffect(() => {
    let live = true
    loadPublicContent().then(content => { if (live) setContact(emergencyContact(content)) }, () => {})
    return () => { live = false }
  }, [])
  if (!contact) return null
  return <a className="header-emergency" data-testid="header-emergency" href={`tel:${contact.number_tel}`} aria-label={`${contact.label}: llamar al ${contact.number_display}`}>Emergencias {contact.number_display}
  </a>
}
