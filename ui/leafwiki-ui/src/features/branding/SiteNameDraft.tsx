import { useState, type ReactNode } from 'react'
import { SiteNameDraftContext } from './siteNameDraftContext'

// This draft lives only for one administrator's visit to Settings.
export function SiteNameDraft({ children }: { children: ReactNode }) {
  const value = useState<string>()
  return (
    <SiteNameDraftContext.Provider value={value}>
      {children}
    </SiteNameDraftContext.Provider>
  )
}
