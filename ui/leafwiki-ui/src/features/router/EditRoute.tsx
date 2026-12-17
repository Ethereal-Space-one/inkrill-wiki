import { useConfigStore } from '@/stores/config'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { useLocation, useParams, Navigate } from 'react-router'
import { PageEditor } from './lazy-routes'

// Old editor bookmarks resolve to the same editable page, including sections.
export function EditRoute() {
  const inline = useConfigStore((s) => s.enableInlineEditing)
  const { '*': path = '' } = useParams()
  const { search, hash } = useLocation()
  if (!inline) return <PageEditor />
  return (
    <Navigate
      replace
      to={{ pathname: normalizeWikiRoutePath(path), search, hash }}
    />
  )
}
