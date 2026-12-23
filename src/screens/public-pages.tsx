import { Requirements } from './requirements'
import { Offer } from './offer'
import { Agreement } from './agreement'
import { Privacy } from './privacy'
import { Contacts } from './contacts'
import { Help } from './help'
import { Pricing } from './pricing'
import type { View } from '../workspace-navigation'

export function PublicPages({ view, identityReady, openTemplates, proAction }: {
  view: View
  identityReady: boolean
  openTemplates: () => void
  proAction: React.ReactNode
}) {
  return <>
    {view === 'requirements' && <Requirements />}
    {view === 'offer' && <Offer />}
    {view === 'agreement' && <Agreement />}
    {view === 'privacy' && <Privacy />}
    {view === 'contacts' && <Contacts />}
    {view === 'help' && <Help openTemplates={openTemplates} />}
    {view === 'pricing' && <Pricing identityReady={identityReady} proAction={proAction} />}
  </>
}
