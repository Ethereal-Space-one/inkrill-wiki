import { useEffect, useState } from 'react'
import { useConfigStore } from '@/stores/config'
import { getPageByPath } from '@/lib/api/pages'
import { normalizeWikiRoutePath } from '@/lib/wikiPath'
import { useLocation, useParams, Navigate } from 'react-router'
import { PageEditor } from './lazy-routes'

// Only sections still use the old form in an inline installation. Resolve
// bookmarked editor links before mounting any editor or restoring its draft.
export function EditRoute() {
  const inline = useConfigStore((s) => s.enableInlineEditing)
  const { '*': path = '' } = useParams()
  const { search, hash } = useLocation()
  const [resolved, setResolved] = useState<{ path: string; section: boolean }>()
  useEffect(() => {
    if (!inline) return
    const controller = new AbortController()
    void getPageByPath(path, controller.signal).then(
      (page) => {
        if (!controller.signal.aborted)
          setResolved({ path, section: page.kind === 'section' })
      },
      () => {
        if (!controller.signal.aborted) setResolved({ path, section: false })
      },
    )
    return () => controller.abort()
  }, [inline, path])
  if (!inline) return <PageEditor />
  if (resolved?.path !== path) return null
  return resolved.section ? (
    <PageEditor />
  ) : (
    <Navigate
      replace
      to={{ pathname: normalizeWikiRoutePath(path), search, hash }}
    />
  )
}
