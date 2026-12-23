import { useIsReadOnly } from '@/lib/useIsReadOnly'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { useConfigStore } from '@/stores/config'
import { Navigate, useLocation } from 'react-router'
import { PageEditor } from './lazy-routes'

// Keep the original document and section when a bookmark points to an
// unavailable screen. The router already stripped the deployment base path.
export function DocumentRedirect() {
  const { pathname, search, hash } = useLocation()
  const documentPath = normalizeWikiRoutePath(
    pathname.replace(/^\/[^/]+\/*/, '/'),
  )
  return <Navigate replace to={{ pathname: documentPath, search, hash }} />
}

export function EditRoute() {
  const inline = useConfigStore((s) => s.enableInlineEditing)
  const readOnly = useIsReadOnly()
  if (inline || readOnly) return <DocumentRedirect />
  return <PageEditor />
}
