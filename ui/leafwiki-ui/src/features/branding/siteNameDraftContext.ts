import { createContext, type Dispatch, type SetStateAction } from 'react'

export const SiteNameDraftContext = createContext<
  [string | undefined, Dispatch<SetStateAction<string | undefined>>] | null
>(null)
