import { withBasePath } from '@/lib/routePath'
import { useBrandingStore } from '@/stores/branding'
import { useState } from 'react'

// A site logo and its tab icon are independent. Only a decoded custom
// logo can enable the branded sign-in layout. A replacement, even with
// the same file name, gets a new version and another chance to load.
export function useSiteLogo() {
  const { siteName, logoFile, logoVersion } = useBrandingStore()
  const [loaded, setLoaded] = useState('')
  const [failed, setFailed] = useState('')
  const url = logoFile
    ? withBasePath('/branding/' + logoFile) + '?v=' + logoVersion
    : ''
  const custom = !!url && url !== failed
  return {
    siteName,
    custom,
    branded: custom && url === loaded,
    logo: {
      src: custom ? url : withBasePath('/favicon.svg'),
      alt: custom ? siteName : '',
      onLoad: custom ? () => setLoaded(url) : undefined,
      onError: custom ? () => setFailed(url) : undefined,
    },
  }
}
